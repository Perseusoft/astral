//! End-to-end check of the DevTools drawer feed (#16) against a real panel:
//! history survives a reload, with Developer mode OFF (the drawer's
//! local-only capture) and then ON with the tab shared (same `seq` as the
//! agent's log). Run by hand (macOS, a window server and any local page that
//! answers `/` — DevLab on :4555 by default):
//!
//! ```text
//! HOME=$(mktemp -d) ASTRAL_DEV_DIR=$(mktemp -d)/dev FEED_E2E_URL=http://127.0.0.1:4555/ \
//!   cargo run -p astral-desktop --example devtools_feed_e2e
//! ```
//!
//! `HOME` is overridden so settings go to a scratch directory. Prints one
//! line per check; exits 1 on the first failure.

use std::time::Duration;

use astral_desktop::commands::browser;
use astral_desktop::devmcp;
use tauri::Manager;

const T: &str = "panel-feed";

fn check(name: &str, ok: bool, detail: &str) {
    println!("{} {name}{}", if ok { "PASS" } else { "FAIL" }, if ok { String::new() } else { format!(": {detail}") });
    if !ok {
        std::process::exit(1);
    }
}

async fn scenario(app: tauri::AppHandle) {
    let url = std::env::var("FEED_E2E_URL").unwrap_or_else(|_| "http://127.0.0.1:4555/".into());
    let origin = url.trim_end_matches('/').to_owned();
    browser::browser_tab_open(app.clone(), T.into(), Some(url.clone()), 0.0, 40.0, 900.0, 700.0, None).await.expect("open");
    tokio::time::sleep(Duration::from_secs(2)).await;
    devmcp::watch(T, true).expect("watch");
    tokio::time::sleep(Duration::from_secs(1)).await;
    let wv = app.get_webview(&format!("astral-tab-{T}")).expect("panel");
    wv.eval(format!("console.log('before-reload-marker'); fetch('{origin}/?feed-e2e=1&access_token=SECRET')")).expect("eval");
    tokio::time::sleep(Duration::from_secs(2)).await;
    let (reqs, con, navs) = devmcp::feed_of(T).expect("feed");
    check("dev mode off: the watched panel is captured", reqs.iter().any(|r| r.url.contains("feed-e2e=1")) && con.iter().any(|c| c.text.contains("before-reload-marker")), &format!("{reqs:#?}\n{con:#?}"));
    check("credentials redacted in the URL", reqs.iter().all(|r| !r.url.contains("SECRET")), "");
    let first_nav = navs.last().map_or(0, |n| n.nav_id);

    // Reload the way the UI does.
    browser::browser_tab_navigate(app.clone(), T.into(), url.clone()).await.expect("reload");
    tokio::time::sleep(Duration::from_secs(3)).await;
    let (reqs, con, navs) = devmcp::feed_of(T).expect("feed");
    check("a navigation mark for the reload", navs.iter().any(|n| n.nav_id > first_nav), &format!("{navs:#?}"));
    check("the earlier request survived the reload", reqs.iter().any(|r| r.url.contains("feed-e2e=1") && r.nav_id == first_nav), &format!("{reqs:#?}"));
    check("the earlier console entry survived the reload", con.iter().any(|c| c.text.contains("before-reload-marker")), &format!("{con:#?}"));
    check("the reloaded document has its own rows", reqs.iter().any(|r| r.nav_id > first_nav), &format!("{reqs:#?}"));

    // Developer mode on, tab shared: the agent's log holds the same seq.
    astral_desktop::devmcp::apply_settings(astral_mcp::policy::Settings { enabled: true, ..Default::default() }).await.expect("settings");
    let st_shared = astral_desktop::devmcp::set_shared_for_test(T, true);
    check("tab shared", st_shared.is_ok(), &format!("{st_shared:?}"));
    tokio::time::sleep(Duration::from_millis(500)).await;
    wv.eval(format!("fetch('{origin}/?feed-e2e=2')")).expect("eval");
    tokio::time::sleep(Duration::from_secs(3)).await;
    let (reqs, _, _) = devmcp::feed_of(T).expect("feed");
    let row = reqs.iter().find(|r| r.url.contains("feed-e2e=2") && !r.pending);
    let agent = astral_desktop::devmcp::agent_network_of(T);
    let same = row.is_some_and(|r| agent.iter().any(|e| e.seq == r.seq && e.url == r.url));
    check("the agent's log has the same seq", same, &format!("{row:#?}\n{agent:#?}"));
    std::process::exit(0);
}

fn main() {
    // No gateway or Sentinel call of an example may leave this machine.
    astral_desktop::gateway_auth::keep_examples_offline();
    tauri::Builder::default()
        .setup(|app| {
            devmcp::init(app.handle());
            let h = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_secs(1)).await;
                scenario(h).await;
            });
            tauri::async_runtime::spawn(async {
                tokio::time::sleep(Duration::from_secs(90)).await;
                println!("FAIL timeout");
                std::process::exit(1);
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error running the e2e app");
}
