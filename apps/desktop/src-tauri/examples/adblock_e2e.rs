//! End-to-end check of the ad blocker (#19, P1, macOS) in a real tab webview,
//! against DevLab's `/__devlab/ads/` fixture:
//!
//! * `ad.js` is blocked (`window.__adRan` stays undefined, the server never serves
//!   it) and the static `.devlab-ad` element is hidden by the cosmetic rule;
//! * turning the site off reloads the tab and the ad runs; turning it back on
//!   blocks again; `adblock:state` carries each change;
//! * a new tab is blocked from its very first request, on every one of several fresh
//!   tabs, and the blank page it starts on leaves no history entry;
//! * a cross-site hop changes the tab's state at commit: into a blocked site the lists
//!   are put on without a reload (and the next document is blocked), out to an unblocked
//!   site the tab reloads once, never inside 10 s of a reload and never on a one-shot URL;
//! * the global switch applies to the next page;
//! * the settings survive reopening the store.
//!
//! The lists are a local file (the debug hook), so nothing is downloaded, and
//! DevLab's loopback address is made blockable (it is exempt in the product).
//!
//! ```text
//! node tools/devlab/server.mjs --port 4571 &
//! cargo build -p astral-desktop --example adblock_e2e
//! HOME=$(mktemp -d) ASTRAL_DEV_DIR=$(mktemp -d /tmp/ae2e.XXXXXX)/dev \
//!   ADBLOCK_E2E_URL=http://127.0.0.1:4571 target/debug/examples/adblock_e2e
//! ```
//!
//! Prints one line per check; exits 1 on the first failure. macOS only: elsewhere
//! the blocker reports itself unsupported and this example says so and exits 0.

use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tauri::{Listener as _, Manager as _};

fn check(name: &str, ok: bool, detail: &str) {
    println!("{} {name}{}", if ok { "PASS" } else { "FAIL" }, if ok { String::new() } else { format!(": {detail}") });
    if !ok {
        std::process::exit(1);
    }
}

/// Run `js` in the tab and return its JSON result.
async fn eval(app: &tauri::AppHandle, tab: &str, js: &str) -> Option<Value> {
    let webview = app.get_webview(&format!("astral-tab-{tab}"))?;
    let (tx, rx) = tokio::sync::oneshot::channel::<String>();
    let tx = Mutex::new(Some(tx));
    webview
        .eval_with_callback(js.to_owned(), move |raw| {
            if let Some(tx) = tx.lock().ok().and_then(|mut g| g.take()) {
                let _ = tx.send(raw);
            }
        })
        .ok()?;
    let raw = tokio::time::timeout(Duration::from_secs(5), rx).await.ok()?.ok()?;
    // The callback value is JSON; a string result arrives as a JSON string holding our JSON.
    let v: Value = serde_json::from_str(&raw).ok()?;
    match v {
        Value::String(s) => serde_json::from_str(&s).ok(),
        other => Some(other),
    }
}

const PROBE: &str = "JSON.stringify({ href: location.href, nav: (performance.getEntriesByType('navigation')[0] || {}).type, histLen: history.length, ready: document.readyState, ran: typeof window.__adRan, dyn: document.querySelectorAll('div.devlab-ad:not(#static-ad)').length, staticDisplay: (document.getElementById('static-ad') ? getComputedStyle(document.getElementById('static-ad')).display : null) })";

/// Poll the tab until `done` accepts the probe (or fail after 20 s).
async fn wait_for(app: &tauri::AppHandle, tab: &str, what: &str, done: impl Fn(&Value) -> bool) -> Value {
    let end = Instant::now() + Duration::from_secs(20);
    let mut last = Value::Null;
    while Instant::now() < end {
        if let Some(v) = eval(app, tab, PROBE).await {
            if v["ready"] == "complete" && v["href"].as_str().is_some_and(|h| h.contains("/__devlab/ads/page.html")) && done(&v) {
                return v;
            }
            last = v;
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    check(what, false, &format!("timed out; last probe {last}"));
    last
}

async fn ad_js_served(base: &str) -> u64 {
    let body: Value = reqwest::get(format!("{base}/__devlab/ads/hits")).await.expect("DevLab").json().await.expect("hits json");
    body["adJs"].as_u64().unwrap_or(u64::MAX)
}

async fn open(app: &tauri::AppHandle, tab: &str, url: &str) {
    astral_desktop::commands::browser::browser_tab_open(app.clone(), tab.to_owned(), Some(url.to_owned()), 0.0, 40.0, 1000.0, 700.0, None).await.expect("browser_tab_open");
}

#[allow(clippy::too_many_lines)] // one scenario, one check per line
async fn scenario(app: tauri::AppHandle) {
    use astral_desktop::commands::adblock::{adblock_refresh_lists, adblock_set_enabled, adblock_set_site, adblock_site_state, adblock_status};
    let base = std::env::var("ADBLOCK_E2E_URL").unwrap_or_else(|_| "http://127.0.0.1:4571".into());
    let page = format!("{base}/__devlab/ads/page.html");
    let tab = "adblock-e2e";

    if !cfg!(target_os = "macos") {
        let st = adblock_status().await.unwrap();
        check("a platform without blocking says so", !st.supported && st.lists.iter().all(|l| l.state == "unsupported"), &format!("{st:?}"));
        println!("adblock_e2e: not supported on this platform, nothing more to check");
        std::process::exit(0);
    }

    let events: Arc<Mutex<Vec<Value>>> = Arc::default();
    let sink = Arc::clone(&events);
    app.listen_any("adblock:state", move |e| {
        if let Ok(v) = serde_json::from_str::<Value>(e.payload()) {
            sink.lock().unwrap().push(v);
        }
    });

    // The local list compiles in the background; wait for it.
    let started = Instant::now();
    let end = Instant::now() + Duration::from_secs(120);
    let mut st = adblock_status().await.unwrap();
    while !st.ready && Instant::now() < end {
        tokio::time::sleep(Duration::from_millis(250)).await;
        st = adblock_status().await.unwrap();
    }
    check("the local list compiled into WebKit rule lists", st.ready && st.supported && st.enabled, &format!("{st:?}"));
    println!("      lists ready after {:?}", started.elapsed());
    check("status lists the local list as ready with its rules", !st.lists.is_empty() && st.lists.iter().all(|l| l.state == "ready") && st.lists.last().is_some_and(|l| l.rule_count == 2), &format!("{:?}", st.lists));
    check("a refresh with a local list downloads nothing and succeeds", adblock_refresh_lists(app.clone()).await.is_ok(), "");

    // ── First load: blocked from the first request ──
    // DevLab keeps its counter between runs: count from here. A fresh tab each time, so
    // every round is a first load; the lists must already be on the webview at its first request.
    let served0 = ad_js_served(&base).await;
    let mut v = Value::Null;
    for round in 0..6 {
        if round > 0 {
            astral_desktop::commands::browser::browser_tab_close(app.clone(), tab.to_owned()).await.expect("browser_tab_close");
        }
        open(&app, tab, &page).await;
        v = wait_for(&app, tab, "the fixture page loads", |_| true).await;
        tokio::time::sleep(Duration::from_millis(300)).await;
        v = eval(&app, tab, PROBE).await.unwrap_or(v);
        check(&format!("fresh tab {round}: ad.js is blocked from the first request (nothing ran, nothing served)"), v["ran"] == "undefined" && v["dyn"] == 0 && ad_js_served(&base).await == served0, &v.to_string());
        check(&format!("fresh tab {round}: the blank start page left no history entry"), v["histLen"] == 1, &v.to_string());
    }
    check("ad.js is blocked: window.__adRan is undefined and no ad was inserted", v["ran"] == "undefined" && v["dyn"] == 0, &v.to_string());
    check("the cosmetic rule hides the static .devlab-ad element", v["staticDisplay"] == "none", &v.to_string());
    check("the server never served ad.js (the request did not leave)", ad_js_served(&base).await == served0, "");

    let site = adblock_site_state(page.clone()).await.unwrap();
    check("site state: on, decided by the global switch, not exempt", site.enabled && !site.exempt && format!("{:?}", site.set_by) == "Global" && site.host == "127.0.0.1", &format!("{site:?}"));

    // ── Site off: the tab reloads and the ad runs ──
    let off = adblock_set_site(app.clone(), "127.0.0.1".into(), "off".into()).await.unwrap();
    check("adblock_set_site off answers off, decided by the site", !off.enabled && format!("{:?}", off.set_by) == "Site", &format!("{off:?}"));
    let v = wait_for(&app, tab, "the tab reloads after the site is turned off", |v| v["ran"] == "boolean").await;
    check("site off: ad.js runs and inserts its ad", v["ran"] == "boolean" && v["dyn"] == 1, &v.to_string());
    check("site off: the static ad is shown again", v["staticDisplay"] != "none", &v.to_string());
    check("site off: the server served ad.js once", ad_js_served(&base).await == served0 + 1, "");

    // ── Site on again: blocked again ──
    adblock_set_site(app.clone(), "127.0.0.1".into(), "inherit".into()).await.unwrap();
    let v = wait_for(&app, tab, "the tab reloads after the site goes back to inherit", |v| v["ran"] == "undefined").await;
    check("site back to inherit: blocked again", v["dyn"] == 0 && v["staticDisplay"] == "none", &v.to_string());
    check("site back to inherit: ad.js was not requested again", ad_js_served(&base).await == served0 + 1, "");
    let seen = events.lock().unwrap().clone();
    check(
        "adblock:state carried the tab turning off and on",
        seen.contains(&json!({"tabId": tab, "enabled": false})) && seen.contains(&json!({"tabId": tab, "enabled": true})),
        &format!("{seen:?}"),
    );

    // ── Cross-site hops: the state changes when the page commits ──
    // 127.0.0.1 is turned off and `localhost` (the same server, another site) stays on, so
    // each hop between them flips the tab's state at commit, as a hop between an exempt
    // site and a blocked one does in the product. WebKit does not apply a list change to
    // the document already loading, so: into a blocked site nothing reloads (that first
    // page is not blocked, the next one is); out to an unblocked site the tab reloads once.
    let other = page.replace("127.0.0.1", "localhost");
    let one_shot = format!("{page}?code=single-use");
    adblock_set_site(app.clone(), "127.0.0.1".into(), "off".into()).await.unwrap();
    wait_for(&app, tab, "the tab reloads with 127.0.0.1 off", |v| v["ran"] == "boolean").await;
    let hop = |url: String, host: &'static str| {
        let app = app.clone();
        async move {
            eval(&app, tab, &format!("(location.href = {url:?}, 'ok')")).await;
            let v = wait_for(&app, tab, "the hop loads", |v| v["href"].as_str().is_some_and(|h| h.contains(host))).await;
            // Let a late reload (if any) settle before judging.
            tokio::time::sleep(Duration::from_millis(1800)).await;
            eval(&app, tab, PROBE).await.unwrap_or(v)
        }
    };

    let s0 = ad_js_served(&base).await;
    let v = hop(other.clone(), "//localhost:").await;
    println!("      hop into the blocked site: {v}");
    check("hop into a blocked site: no reload at commit (a normal navigation)", v["nav"] == "navigate", &v.to_string());
    check("hop into a blocked site: its first page is the documented gap, loaded once", ad_js_served(&base).await == s0 + 1, &v.to_string());
    eval(&app, tab, "(location.reload(), 'ok')").await;
    let v = wait_for(&app, tab, "the blocked site reloads", |v| v["href"].as_str().is_some_and(|h| h.contains("//localhost:")) && v["nav"] == "reload").await;
    check("hop into a blocked site: the next document of the tab is blocked", v["ran"] == "undefined" && v["dyn"] == 0 && ad_js_served(&base).await == s0 + 1, &v.to_string());

    let v = hop(page.clone(), "//127.0.0.1:").await;
    println!("      hop out to the unblocked site: {v}");
    check("hop out to an unblocked site: the tab reloaded once, so the ad runs", v["nav"] == "reload" && v["ran"] == "boolean" && v["dyn"] == 1, &v.to_string());
    check("hop out to an unblocked site: the blocked first load never reached the server", ad_js_served(&base).await == s0 + 2, "");

    // Straight back in and out again, inside 10 s of that reload: no second reload.
    hop(other.clone(), "//localhost:").await;
    let v = hop(page.clone(), "//127.0.0.1:").await;
    println!("      second hop out inside 10 s: {v}");
    check("a second hop out within 10 s of a reload does not reload again", v["nav"] == "navigate" && v["ran"] == "undefined", &v.to_string());

    // After the rest, a one-shot URL (an OAuth callback) is never reloaded.
    hop(other.clone(), "//localhost:").await;
    tokio::time::sleep(Duration::from_secs(10)).await;
    let v = hop(one_shot.clone(), "//127.0.0.1:").await;
    println!("      hop out to a one-shot URL: {v}");
    check("a hop out to a URL with a one-use code is not reloaded", v["nav"] == "navigate" && v["href"].as_str().is_some_and(|h| h.contains("code=single-use")), &v.to_string());
    adblock_set_site(app.clone(), "127.0.0.1".into(), "inherit".into()).await.unwrap();
    // The site came back on while on a one-shot URL: no reload either, the next page is blocked.
    tokio::time::sleep(Duration::from_millis(800)).await;
    let v = eval(&app, tab, PROBE).await.unwrap_or(Value::Null);
    check("turning a site on while its page is a one-shot URL does not reload it", v["nav"] == "navigate", &v.to_string());
    open(&app, tab, &page).await;
    wait_for(&app, tab, "the tab settles after the hops", |v| v["ran"] == "undefined").await;

    // ── Global switch: applies to the next page ──
    let st = adblock_set_enabled(app.clone(), false).await.unwrap();
    check("global off", !st.enabled, &format!("{st:?}"));
    open(&app, tab, &page).await;
    let v = wait_for(&app, tab, "the page loads with blocking globally off", |v| v["ran"] == "boolean").await;
    check("global off: the next page's ad runs", v["dyn"] == 1, &v.to_string());
    adblock_set_enabled(app.clone(), true).await.unwrap();
    open(&app, tab, &page).await;
    let v = wait_for(&app, tab, "the page loads with blocking back on", |v| v["ran"] == "undefined").await;
    check("global on: the next page's ad is blocked", v["dyn"] == 0, &v.to_string());
    check("global switch events had no tab id", events.lock().unwrap().iter().any(|e| e.get("tabId").is_none() && e["enabled"] == false), "");

    // ── Input checks ──
    check("an unknown state is refused", adblock_set_site(app.clone(), "example.com".into(), "maybe".into()).await.is_err(), "");

    // ── Persistence ──
    adblock_set_site(app.clone(), "www.example.co.uk".into(), "off".into()).await.unwrap();
    adblock_set_enabled(app.clone(), false).await.unwrap();
    let path: PathBuf = dirs::data_dir().expect("data dir").join("astral").join("adblock-settings.json");
    let reopened = astral_desktop::adblock::settings::Store::open(Some(path.clone())).snapshot();
    check("settings survive reopening the store: global off, site keyed by registrable domain", !reopened.enabled && reopened.sites.contains_key("example.co.uk") && !reopened.sites.contains_key("127.0.0.1"), &format!("{reopened:?} in {}", path.display()));

    println!("adblock_e2e: all checks passed");
    astral_desktop::devmcp::shutdown();
    std::process::exit(0);
}

fn main() {
    astral_desktop::gateway_auth::keep_examples_offline();
    let data = dirs::data_dir().expect("a data directory under HOME").join("astral");
    std::fs::create_dir_all(&data).unwrap();
    // A run starts from the defaults even in a reused HOME.
    let _ = std::fs::remove_file(data.join("adblock-settings.json"));
    // The product never blocks loopback; DevLab lives there.
    astral_desktop::adblock::examples_block_loopback();
    let list = data.join("adblock-e2e-list.txt");
    std::fs::write(&list, "! Title: adblock e2e\n/__devlab/ads/ad.js$script\n##.devlab-ad\n").unwrap();
    let lists = match std::env::var("ADBLOCK_E2E_LISTS") {
        // Optional: real list files, to time and size a full compile.
        Ok(paths) => paths.split(',').map(PathBuf::from).chain(std::iter::once(list)).collect(),
        Err(_) => vec![list],
    };
    astral_desktop::adblock::examples_use_local_lists(lists);

    tauri::Builder::default()
        .setup(move |app| {
            astral_desktop::adblock::init(app.handle());
            let h = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_secs(1)).await;
                scenario(h).await;
            });
            tauri::async_runtime::spawn(async {
                tokio::time::sleep(Duration::from_secs(240)).await;
                println!("FAIL timeout");
                std::process::exit(1);
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error running the e2e app");
}
