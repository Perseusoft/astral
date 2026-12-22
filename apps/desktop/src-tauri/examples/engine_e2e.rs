//! End-to-end check of the page-engine calls the other examples leave out,
//! against real tab webviews and DevLab, over MCP (the bridge binary):
//!
//! * an agent opens a tab (`open_tab`), sees it in `list_tabs` and snapshots it;
//! * `page_performance` reports measured Navigation Timing and paint metrics;
//! * `reload` keeps DevLab's cached `/assets/version.js`, `hard_reload`
//!   fetches it again (the engine's cache bypass);
//! * clearing site data (`browser_site_data::clear_webview`, the user action
//!   behind the drawer's button) removes the session cookie and localStorage;
//! * `screenshot` returns a PNG;
//! * `layout_check` at a viewport resizes the panel (DPR, touch and user
//!   agent reported `notEmulated`), finds every fault of DevLab's
//!   `/layout/broken.html`, gives the panel its size back, and passes
//!   `/layout/clean.html` at mobile, tablet and desktop (#39);
//! * the reader (#119): on DevLab's `/article.html`, whose own scripts poison
//!   the page's world first (`Node.prototype.cloneNode`, `JSON.stringify`, a
//!   getter on `document.title`, a `window.__astralReader`), `detect` and
//!   `extract` (what the Reader button calls) and `read_page` (the agent) still
//!   return the real title, byline, text and images, with relative image URLs
//!   made absolute;
//! * a saved test whose password is in the **secret store**
//!   (`identity_broker::SecretStore`) signs in, and its report has the
//!   screenshot it took. By default that store is process memory (#114);
//!   with `ASTRAL_E2E_MEMORY_SECRETS=0` it is the OS keychain (Keychain on
//!   macOS, Credential Manager on Windows, Secret Service on Linux). The run
//!   prints which one it used.
//!
//! Written for #34 phase 5 (WebKitGTK) but platform-neutral. Needs a window
//! server (Xvfb on Linux), DevLab and, on Linux, an unlocked Secret Service:
//!
//! ```text
//! node tools/devlab/server.mjs --port 4555 &
//! cargo build -p astral-mcp
//! HOME=$(mktemp -d) ASTRAL_DEV_DIR=$(mktemp -d)/dev \
//!   ENGINE_E2E_URL=http://127.0.0.1:4555 ENGINE_E2E_BRIDGE=target/debug/astral-mcp \
//!   cargo run -p astral-desktop --example engine_e2e
//! ```
//!
//! `ENGINE_E2E_OUT=<dir>` also writes the screenshot there. Prints one line
//! per check; exits 1 on the first failure.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use astral_desktop::commands::browser_site_data::{clear_webview, SiteDataKind};
use base64::Engine as _;
use serde_json::{json, Value};
use tauri::{Listener as _, Manager as _};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

const PASSWORD: &str = "Demo1234!";
const KEYCHAIN_ID: &str = "devlab.kc.password";

struct Mcp {
    stdin: tokio::process::ChildStdin,
    lines: tokio::io::Lines<BufReader<tokio::process::ChildStdout>>,
    id: u64,
    seen: String,
}

impl Mcp {
    async fn request(&mut self, method: &str, params: Value) -> Value {
        self.id += 1;
        let msg = json!({"jsonrpc": "2.0", "id": self.id, "method": method, "params": params});
        self.stdin.write_all(format!("{msg}\n").as_bytes()).await.unwrap();
        loop {
            let line = tokio::time::timeout(Duration::from_secs(120), self.lines.next_line()).await.expect("timeout").unwrap().expect("bridge closed");
            self.seen.push_str(&line);
            let v: Value = serde_json::from_str(&line).unwrap();
            if v["id"] == json!(self.id) && v.get("method").is_none() {
                return v;
            }
        }
    }
    async fn call(&mut self, tool: &str, args: Value) -> Value {
        self.request("tools/call", json!({"name": tool, "arguments": args})).await["result"].clone()
    }
    async fn eval(&mut self, tab: &str, expression: &str) -> String {
        // The value only: the wrapper's boundary token differs on every call.
        let t = text(&self.call("evaluate", json!({"tabId": tab, "expression": expression})).await);
        let start = t.find(">>>\n").map_or(0, |i| i + 4);
        let end = t.rfind("\n<<<END").unwrap_or(t.len());
        t[start..end].to_owned()
    }
}

fn text(r: &Value) -> String {
    r["content"].as_array().map(|a| a.iter().filter_map(|c| c["text"].as_str()).collect::<Vec<_>>().join("\n")).unwrap_or_default()
}

/// The JSON inside an untrusted-content wrapper.
fn body(r: &Value) -> Value {
    let t = text(r);
    let start = t.find(">>>\n").map_or(0, |i| i + 4);
    let end = t.rfind("\n<<<END").unwrap_or(t.len());
    serde_json::from_str(&t[start..end]).unwrap_or_else(|e| json!({"unparsed": t, "error": e.to_string()}))
}

/// A tool's text without the untrusted-content boundary lines, whose token is random per call.
fn norm(t: &str) -> String {
    t.lines().filter(|l| !l.starts_with("<<<")).collect::<Vec<_>>().join("\n")
}

fn check(name: &str, ok: bool, detail: &str) {
    println!("{} {name}{}", if ok { "PASS" } else { "FAIL" }, if ok { String::new() } else { format!(": {detail}") });
    if !ok {
        std::process::exit(1);
    }
}

/// DevLab's asset version badge (from the cached `/assets/version.js`).
async fn asset_version(mcp: &mut Mcp, tab: &str) -> String {
    // The page's badge: the isolated world sees the DOM, not the page's globals.
    let v = mcp.eval(tab, "document.getElementById('asset-version').textContent").await;
    v.split(|c: char| c.is_whitespace() || c == '"').find(|s| s.starts_with("v-")).unwrap_or_default().to_owned()
}

fn make_project(home: &Path, base: &str) -> PathBuf {
    let root = home.join("devlab-engine");
    std::fs::create_dir_all(root.join(".git")).unwrap();
    std::fs::create_dir_all(root.join(".astral")).unwrap();
    let cfg = json!({
        "project": "devlab",
        "envs": { "local": { "baseUrl": base } },
        "defaultEnv": "local",
        "credentials": { "devlab.kc": { "username": "demo@devlab.test", "password": { "keychain": KEYCHAIN_ID } } }
    });
    std::fs::write(root.join(".astral/config.json"), serde_json::to_vec_pretty(&cfg).unwrap()).unwrap();
    root
}

#[allow(clippy::too_many_lines)] // one scenario, one check per line
async fn scenario(app: tauri::AppHandle, home: PathBuf) {
    let base = std::env::var("ENGINE_E2E_URL").unwrap_or_else(|_| "http://127.0.0.1:4555".into());
    let bridge = std::env::var("ENGINE_E2E_BRIDGE").expect("ENGINE_E2E_BRIDGE");
    let out = std::env::var_os("ENGINE_E2E_OUT").map(PathBuf::from);
    let root = make_project(&home, &base);
    let data = dirs::data_dir().expect("a data directory under HOME").join("astral");
    std::fs::write(data.join("projects.json"), json!([{ "root": root.display().to_string(), "addedAt": 1 }]).to_string()).unwrap();

    // The keychain secret, written the way the Tests panel writes it.
    let key = astral_mcp::project::keychain_key(&root, KEYCHAIN_ID);
    let entry = serde_json::to_string(&astral_mcp::project::KeychainEntry { v: PASSWORD.into(), origins: vec![base.clone()] }).unwrap();
    let stored = identity_broker::SecretStore::set(astral_mcp::project::KEYCHAIN_SCOPE, &key, &entry)
        .and_then(|()| identity_broker::SecretStore::get(astral_mcp::project::KEYCHAIN_SCOPE, &key));
    let store = if identity_broker::keystore::memory_store_active() { "in-memory store" } else { "OS keychain" };
    println!("secret store used: {store}");
    check(&format!("the {store} stores and returns the credential"), stored.as_ref().is_ok_and(|v| v.as_deref() == Some(entry.as_str())), &format!("{stored:?}"));

    let mut child = tokio::process::Command::new(&bridge).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().expect("bridge");
    let mut mcp = Mcp { stdin: child.stdin.take().unwrap(), lines: BufReader::new(child.stdout.take().unwrap()).lines(), id: 0, seen: String::new() };
    let init = mcp.request("initialize", json!({"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "engine-e2e", "version": "1"}})).await;
    check("initialize through the real bridge and socket", init["result"]["serverInfo"]["name"] == "astral", &init.to_string());
    mcp.stdin.write_all(b"{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}\n").await.unwrap();

    // ── An agent's tab ──
    let r = mcp.call("open_tab", json!({"url": format!("{base}/")})).await;
    let tab = text(&r).split('"').find(|s| s.starts_with("panel-mcp-")).unwrap_or_default().to_owned();
    check("open_tab opens a tab the agent can reach", r["isError"] != true && !tab.is_empty(), &text(&r));
    let tabs = text(&mcp.call("list_tabs", json!({})).await);
    check("list_tabs shows it with its title", tabs.contains(&tab) && tabs.contains("DevLab"), &tabs);
    let snap = text(&mcp.call("snapshot", json!({"tabId": tab})).await);
    check("snapshot of the agent's tab (isolated world)", snap.contains("[ref=e") && snap.contains("button \"Sign in\""), &snap);
    let idle = text(&mcp.call("wait_for", json!({"tabId": tab, "networkIdle": true, "timeoutMs": 8000})).await);
    check("wait_for networkIdle", idle.contains("\"met\":true"), &idle);

    // ── Performance ──
    let mut perf = String::new();
    for _ in 0..20 {
        perf = text(&mcp.call("page_performance", json!({"tabId": tab})).await);
        if perf.contains("TTFB") && perf.contains("FCP") && !perf.contains("FCP pending") && perf.contains("load ") {
            break;
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
    let vitals = perf.lines().find(|l| l.starts_with("vitals:")).unwrap_or_default().to_owned();
    let navigation = perf.lines().find(|l| l.starts_with("navigation:")).unwrap_or_default().to_owned();
    check(
        "page_performance: TTFB, FCP and LCP measured, Navigation Timing phases",
        ["TTFB", "FCP", "LCP"].iter().all(|m| vitals.contains(&format!("{m} ")) && !vitals.contains(&format!("{m} pending")) && !vitals.contains(&format!("{m} unsupported")))
            && navigation.contains("DOMContentLoaded")
            && navigation.contains("load "),
        &perf,
    );
    println!("      {vitals}");
    println!("      {navigation}");

    // ── Reload vs hard reload ──
    let v1 = asset_version(&mut mcp, &tab).await;
    check("DevLab's cached asset loaded", !v1.is_empty(), &v1);
    let r = text(&mcp.call("reload", json!({"tabId": tab})).await);
    check("reload", r.contains("\"navigated\":true"), &r);
    let v2 = asset_version(&mut mcp, &tab).await;
    println!("      asset after reload: {v2} (before: {v1}){}", if v1 == v2 { ", served from the cache" } else { ", revalidated" });
    let r = text(&mcp.call("hard_reload", json!({"tabId": tab})).await);
    check("hard_reload", r.contains("\"navigated\":true"), &r);
    let v3 = asset_version(&mut mcp, &tab).await;
    check("hard_reload bypassed the cache (a new copy of the asset)", !v3.is_empty() && v3 != v2, &format!("{v2} -> {v3}"));

    // ── Clear site data ──
    // Sign in through DevLab's own form: an HttpOnly session cookie,
    // localStorage keys and IndexedDB, listed by the page's storage panel.
    // (`evaluate` cannot touch storage or cookies itself: it is denied them.)
    let snap = text(&mcp.call("snapshot", json!({"tabId": tab, "compact": false})).await);
    let ref_of = |needle: &str| {
        snap.lines().find(|l| l.contains(needle)).and_then(|l| l.split("[ref=").nth(1)).and_then(|r| r.split(']').next()).unwrap_or("e0").to_owned()
    };
    let (user, pass, submit) = (ref_of("textbox \"Username\""), ref_of("textbox \"Password\""), ref_of("button \"Sign in\""));
    for (r, v) in [(&user, "demo"), (&pass, "demo")] {
        let t = mcp.call("type", json!({"tabId": tab, "ref": r, "text": v})).await;
        check("type into DevLab's sign-in form", t["isError"] != true, &text(&t));
    }
    let c = mcp.call("click", json!({"tabId": tab, "ref": submit})).await;
    check("click Sign in", c["isError"] != true, &text(&c));
    let storage = "document.querySelector('[data-testid=storage-local]').textContent";
    let mut local = String::new();
    for _ in 0..20 {
        local = mcp.eval(&tab, storage).await;
        if local.contains("devlab:user") {
            break;
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    let profile = mcp.eval(&tab, "fetch('/api/profile').then(r => r.status)").await;
    check("signed in: a session cookie and localStorage keys", local.contains("devlab:user") && profile.contains("200"), &format!("{local} / {profile}"));
    let webview = app.webviews().into_iter().find(|(label, _)| label.ends_with(&tab)).map(|(_, w)| w).expect("the tab's webview");
    let cleared = clear_webview(&webview, "127.0.0.1".into(), vec![SiteDataKind::All]).await;
    check("clear site data removes the host's records", cleared.as_ref().is_ok_and(|c| c.iter().any(|n| n == "127.0.0.1")), &format!("{cleared:?}"));
    println!("      cleared: {cleared:?}");
    let r = text(&mcp.call("reload", json!({"tabId": tab})).await);
    check("reload after clearing", r.contains("\"navigated\":true"), &r);
    tokio::time::sleep(Duration::from_millis(500)).await;
    let profile = mcp.eval(&tab, "fetch('/api/profile').then(r => r.status)").await;
    let local = mcp.eval(&tab, storage).await;
    check("the session cookie and the localStorage keys are gone", profile.contains("401") && !local.contains("devlab:user"), &format!("{profile} / {local}"));

    // ── Screenshot ──
    let shot = mcp.call("screenshot", json!({"tabId": tab})).await;
    let png = shot["content"][0]["data"].as_str().and_then(|d| base64::engine::general_purpose::STANDARD.decode(d).ok()).unwrap_or_default();
    check("screenshot is a PNG of the page", shot["content"][0]["mimeType"] == "image/png" && png.starts_with(b"\x89PNG") && png.len() > 2000, &format!("{} bytes", png.len()));
    if let Some(dir) = &out {
        let _ = std::fs::create_dir_all(dir);
        let _ = std::fs::write(dir.join("engine_e2e-screenshot.png"), &png);
    }

    // ── Screenshot evidence (#134, #136, #139): region, scale, caps, masks, drawer ──
    let nav = text(&mcp.call("navigate", json!({"tabId": tab, "url": format!("{base}/login")})).await);
    check("open DevLab's sign-in page", nav.contains("\"navigated\":true"), &nav);
    // A failed sign-in: the page's own fetch (wrapped by the capture) with a JSON error body.
    let snap = text(&mcp.call("snapshot", json!({"tabId": tab, "compact": false})).await);
    let ref_of = |needle: &str| snap.lines().find(|l| l.contains(needle)).and_then(|l| l.split("[ref=").nth(1)).and_then(|r| r.split(']').next()).unwrap_or("e0").to_owned();
    let (email_ref, pass_ref, submit_ref) = (ref_of("textbox \"Email\""), ref_of("textbox \"Password\""), ref_of("button \"Sign in\""));
    for (r, v) in [(&email_ref, "nobody@devlab.test"), (&pass_ref, "not-the-password")] {
        let t = mcp.call("type", json!({"tabId": tab, "ref": r, "text": v})).await;
        check("type into the sign-in form", t["isError"] != true, &text(&t));
    }
    let c = mcp.call("click", json!({"tabId": tab, "ref": submit_ref})).await;
    check("click Sign in (wrong password)", c["isError"] != true, &text(&c));
    tokio::time::sleep(Duration::from_millis(1200)).await;
    // The first image block (an annotated shot has a text block with its counts before it).
    let shot_png = |r: &Value| r["content"].as_array().and_then(|c| c.iter().find_map(|b| b["data"].as_str())).and_then(|d| base64::engine::general_purpose::STANDARD.decode(d).ok()).unwrap_or_default();
    let dims = |p: &[u8]| png::Decoder::new(std::io::Cursor::new(p)).read_info().map(|r| (r.info().width, r.info().height)).unwrap_or((0, 0));
    // Share of pixels that are near-black (the mask boxes are #000).
    let dark = |p: &[u8]| -> f64 {
        let mut reader = match png::Decoder::new(std::io::Cursor::new(p)).read_info() {
            Ok(r) => r,
            Err(_) => return -1.0,
        };
        let mut buf = vec![0; reader.output_buffer_size().unwrap_or(0)];
        let Ok(info) = reader.next_frame(&mut buf) else { return -1.0 };
        let n = info.color_type.samples();
        let px = &buf[..info.buffer_size()];
        let total = px.len() / n;
        px.chunks(n).filter(|c| c[0] < 12 && c[1] < 12 && c[2] < 12).count() as f64 / total.max(1) as f64
    };
    let email = shot_png(&mcp.call("screenshot", json!({"tabId": tab, "selector": "#login-email"})).await);
    check("selector: a region of the page, not the window", dims(&email).0 > 50 && dims(&email).1 > 10 && dims(&email).0 < 800 && dark(&email) < 0.2, &format!("{:?} dark={}", dims(&email), dark(&email)));
    let pass = shot_png(&mcp.call("screenshot", json!({"tabId": tab, "selector": "#login-password"})).await);
    check("a password field is masked without asking (solid box)", dims(&pass).0 > 50 && dark(&pass) > 0.97, &format!("{:?} dark={}", dims(&pass), dark(&pass)));
    let masked = shot_png(&mcp.call("screenshot", json!({"tabId": tab, "selector": "#login-email", "mask": ["#login-email"]})).await);
    check("mask: [selector] covers that element", dark(&masked) > 0.97, &format!("dark={}", dark(&masked)));
    let page = mcp.call("screenshot", json!({"tabId": tab})).await;
    let plain_before = page["content"][0]["data"].as_str().unwrap_or_default().to_owned();
    check("the page is back to normal after a masked shot (no boxes left)", dark(&shot_png(&page)) < 0.5 && plain_before == mcp.call("screenshot", json!({"tabId": tab})).await["content"][0]["data"].as_str().unwrap_or_default(), "the boxes stayed or the page changed");
    let wh = |c: &Value, s: Option<u32>| {
        let mut a = json!({"tabId": tab, "clip": c});
        if let Some(s) = s {
            a["scale"] = json!(s);
        }
        a
    };
    let c = json!({"x": 20, "y": 30, "w": 300, "h": 200});
    for s in [1, 2, 3] {
        let p = shot_png(&mcp.call("screenshot", wh(&c, Some(s))).await);
        check(&format!("clip 300x200 at scale {s} is {}x{} px", 300 * s, 200 * s), dims(&p) == (300 * s, 200 * s), &format!("{:?}", dims(&p)));
    }
    let p = shot_png(&mcp.call("screenshot", wh(&c, None)).await);
    check("a clip without scale is 1 pixel per CSS pixel", dims(&p) == (300, 200), &format!("{:?}", dims(&p)));
    // At 150% page zoom a CSS pixel is 1.5 view points: the region and its output size follow CSS px, not points.
    match app.get_webview(&format!("astral-tab-{tab}")) {
        Some(wv) if wv.set_zoom(1.5).is_ok() => {
            tokio::time::sleep(Duration::from_millis(700)).await;
            for s in [1, 2] {
                let p = shot_png(&mcp.call("screenshot", wh(&c, Some(s))).await);
                check(&format!("at 150% zoom a 300x200 clip at scale {s} is {}x{} px", 300 * s, 200 * s), dims(&p) == (300 * s, 200 * s), &format!("{:?}", dims(&p)));
            }
            let css_w: i64 = mcp.eval(&tab, "Math.round(document.querySelector('#login-email').getBoundingClientRect().width)").await.trim_matches('"').parse().unwrap_or(-1);
            let sel = shot_png(&mcp.call("screenshot", json!({"tabId": tab, "selector": "#login-email"})).await);
            check("at 150% zoom a selector shot is the element's CSS size", (i64::from(dims(&sel).0) - css_w).abs() <= 2 && css_w > 0, &format!("{:?} css width {css_w}", dims(&sel)));
            let _ = wv.set_zoom(1.0);
            tokio::time::sleep(Duration::from_millis(400)).await;
        }
        _ => check("set the tab's zoom to 150%", false, "the tab's webview was not found or refused the zoom"),
    }
    for (what, args) in [
        ("scale over 3", json!({"tabId": tab, "scale": 4})),
        ("a clip over the pixel cap", json!({"tabId": tab, "clip": {"x": 0, "y": 0, "w": 2000, "h": 50}, "scale": 3})),
        ("selector with clip", json!({"tabId": tab, "selector": "#login-email", "clip": c})),
        ("fullPage with a region", json!({"tabId": tab, "selector": "#login-email", "fullPage": true})),
        ("a selector that matches nothing", json!({"tabId": tab, "selector": "#nothing-here"})),
        ("a clip outside the page", json!({"tabId": tab, "clip": {"x": 0, "y": 90000, "w": 10, "h": 10}})),
    ] {
        let r = mcp.call("screenshot", args).await;
        check(&format!("refused: {what}"), r["isError"] == true, &text(&r));
    }
    // The drawer: DevTools-style panel from the redacted capture, gone afterwards.
    let drawer = mcp.call("screenshot", json!({"tabId": tab, "drawer": true})).await;
    let drawer_png = shot_png(&drawer);
    check("drawer: true draws the Network panel over the page", drawer["isError"] != true && drawer_png.starts_with(b"\x89PNG") && drawer_png != shot_png(&page), &text(&drawer));
    let net = text(&mcp.call("network_requests", json!({"tabId": tab, "urlContains": "/api/auth/login"})).await);
    let seq: u64 = net.lines().find(|l| l.contains("/api/auth/login")).and_then(|l| l.split_whitespace().next()).and_then(|n| n.parse().ok()).unwrap_or(0);
    let detail = mcp.call("screenshot", json!({"tabId": tab, "drawer": true, "requestId": seq, "detail": "response"})).await;
    check("drawer with a request's Response tab", detail["isError"] != true && shot_png(&detail) != drawer_png, &format!("seq {seq} from {net:?}: {}", text(&detail)));
    if let Some(dir) = &out {
        let _ = std::fs::write(dir.join("engine_e2e-drawer-response.png"), shot_png(&detail));
        let _ = std::fs::write(dir.join("engine_e2e-masked-field.png"), &pass);
    }
    let bad = mcp.call("screenshot", json!({"tabId": tab, "drawer": true, "requestId": 99999})).await;
    check("drawer: an unknown request is refused", bad["isError"] == true, &text(&bad));
    let after = mcp.call("screenshot", json!({"tabId": tab})).await["content"][0]["data"].as_str().unwrap_or_default().to_owned();
    check("the drawer is gone afterwards", after == plain_before, "the overlay stayed on the page");

    // ── Annotations (#216): shapes drawn over the page for the one shot ──
    let red = |p: &[u8]| -> usize {
        let Ok(mut reader) = png::Decoder::new(std::io::Cursor::new(p)).read_info() else { return 0 };
        let mut buf = vec![0; reader.output_buffer_size().unwrap_or(0)];
        let Ok(info) = reader.next_frame(&mut buf) else { return 0 };
        let n = info.color_type.samples();
        buf[..info.buffer_size()].chunks(n).filter(|c| c[0] > 200 && c[1] < 90 && c[2] < 90).count()
    };
    // One pixel's [r, g, b], where (x, y) are fractions of the image.
    let pixel = |p: &[u8], fx: f64, fy: f64| -> [i32; 3] {
        let Ok(mut reader) = png::Decoder::new(std::io::Cursor::new(p)).read_info() else { return [-1; 3] };
        let mut buf = vec![0; reader.output_buffer_size().unwrap_or(0)];
        let Ok(info) = reader.next_frame(&mut buf) else { return [-1; 3] };
        let n = info.color_type.samples();
        let (x, y) = (((f64::from(info.width) * fx) as usize).min(info.width as usize - 1), ((f64::from(info.height) * fy) as usize).min(info.height as usize - 1));
        let i = (y * info.width as usize + x) * n;
        [i32::from(buf[i]), i32::from(buf[i + 1]), i32::from(buf[i + 2])]
    };
    // Where the fields are, as fractions of the viewport (the screenshot is the viewport).
    let geo: Vec<f64> = mcp.eval(&tab, "(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); const e = r('#login-email'); const p = r('#login-password'); return JSON.stringify([(e.left + e.width * 0.8) / innerWidth, (e.top + e.height / 2) / innerHeight, (p.left + p.width / 2) / innerWidth, (p.top + p.height / 2) / innerHeight]); })()").await
        .trim_matches('"').replace("\\\"", "\"").trim_matches(|c| c == '[' || c == ']').split(',').filter_map(|v| v.trim().parse().ok()).collect();
    let plain_red = red(&shot_png(&page));
    let annotated = shot_png(&mcp.call("screenshot", json!({"tabId": tab, "annotate": [
        {"shape": "arrow", "to": {"css": "#login-email"}, "text": "Type your email here"},
        {"shape": "rect", "target": {"css": "#login-password"}},
        {"shape": "step", "target": {"css": "#login-email"}, "n": 1},
        {"shape": "circle", "target": {"css": "#login-password"}, "color": "blue"},
        {"shape": "text", "at": {"x": 24, "y": 24}, "text": "Sign-in page"}
    ]})).await);
    let added = red(&annotated);
    if let [_, _, px, py] = geo[..] {
        check("annotate: the password field stays black under the marks", pixel(&annotated, px, py).iter().all(|c| *c < 12), &format!("{:?}", pixel(&annotated, px, py)));
    } else {
        check("annotate: locate the fields for the pixel checks", false, &format!("{geo:?}"));
    }
    check("annotate: the shapes are in the picture (red pixels added)", annotated.starts_with(b"\x89PNG") && added > plain_red + 500, &format!("red px {plain_red} -> {added}"));
    let hl = shot_png(&mcp.call("screenshot", json!({"tabId": tab, "annotate": [{"shape": "highlight", "target": {"css": "#login-email"}}]})).await);
    let plain = shot_png(&page);
    if let [ex, ey, ..] = geo[..] {
        // Inside the target (right of the typed text) the pixels are as they were; far away they got darker.
        let (inside_before, inside_after) = (pixel(&plain, ex, ey), pixel(&hl, ex, ey));
        let (far_before, far_after) = (pixel(&plain, 0.05, 0.85), pixel(&hl, 0.05, 0.85));
        let lum = |p: [i32; 3]| p[0] + p[1] + p[2];
        let same = inside_before.iter().zip(inside_after).all(|(a, b)| (a - b).abs() <= 6);
        check("annotate: highlight leaves the target as it was", same, &format!("{inside_before:?} -> {inside_after:?}"));
        check("annotate: highlight dims the rest of the page", lum(far_after) < lum(far_before) && lum(far_before) > 0, &format!("{far_before:?} -> {far_after:?}"));
    } else {
        check("annotate: locate the fields for the highlight check", false, &format!("{geo:?}"));
    }
    let gone = mcp.call("screenshot", json!({"tabId": tab})).await["content"][0]["data"].as_str().unwrap_or_default().to_owned();
    check("annotate: the shapes are gone afterwards", gone == plain_before, "the annotations stayed on the page");
    let missing = mcp.call("screenshot", json!({"tabId": tab, "annotate": [{"shape": "rect", "target": {"css": "#no-such-element"}}]})).await;
    check("annotate: a missing target is refused and names the annotation", missing["isError"] == true && text(&missing).contains("annotate[0]"), &text(&missing));
    let in_script = text(&mcp.call("run_script", json!({"tabId": tab, "code": "const s = await astral.screenshot({annotate: [{shape: 'rect', target: {css: '#login-email'}}]}); return s.taken && s.bytes > 100;"})).await);
    check("astral.screenshot({annotate}) in a script", in_script.contains("\"result\":true"), &in_script);
    if let Some(dir) = &out {
        let _ = std::fs::write(dir.join("engine_e2e-annotated.png"), &annotated);
        let _ = std::fs::write(dir.join("engine_e2e-highlight.png"), &hl);
    }
    let shown = text(&mcp.call("devtools_show", json!({"tabId": tab, "requestId": seq, "detail": "response"})).await);
    check("devtools_show opens the Response tab", shown.contains("\"detailTab\":\"response\""), &shown);
    let _ = mcp.call("devtools_show", json!({"tabId": tab, "close": true})).await;
    // Inside a script: the same options, as a note about the image.
    let r = text(&mcp.call("run_script", json!({"tabId": tab, "code": "const s = await astral.screenshot({selector: '#login-email', scale: 2}); return s.taken && s.bytes > 100;"})).await);
    check("astral.screenshot({selector, scale}) in a script", r.contains("\"result\":true"), &r);

    // ── Layout check at a viewport (#39): the panel is resized, the rest is not emulated ──
    let width_before = mcp.eval(&tab, "innerWidth").await;
    let nav = text(&mcp.call("navigate", json!({"tabId": tab, "url": format!("{base}/layout/broken.html")})).await);
    check("open DevLab's broken layout page", nav.contains("\"navigated\":true"), &nav);
    let r = mcp.call("layout_check", json!({"tabId": tab, "viewport": "mobile", "screenshot": true})).await;
    let v = body(&r);
    let rules: Vec<&str> = v["findings"].as_array().into_iter().flatten().filter_map(|f| f["rule"].as_str()).collect();
    check(
        "layout_check at mobile finds the overflow, overlap, clipped text, tiny button and small text",
        v["status"] == "failed" && ["horizontal-overflow", "overlap", "text-clipped", "tap-target", "small-text"].iter().all(|x| rules.contains(x)),
        &v.to_string(),
    );
    let applied = &v["emulation"]["applied"];
    check(
        "the panel was resized to 390 CSS px and DPR/touch/UA are reported not emulated",
        applied["size"] == "resized" && applied["dpr"] == "notEmulated" && applied["touch"] == "notEmulated" && applied["userAgent"] == "notEmulated" && applied["measured"]["width"] == 390,
        &applied.to_string(),
    );
    let png = r["content"].as_array().into_iter().flatten().find(|c| c["mimeType"] == "image/png").and_then(|c| c["data"].as_str()).and_then(|d| base64::engine::general_purpose::STANDARD.decode(d).ok()).unwrap_or_default();
    check("layout_check returns a screenshot with the findings outlined", png.starts_with(b"\x89PNG"), &format!("{} bytes", png.len()));
    if let Some(dir) = &out {
        let _ = std::fs::write(dir.join("engine_e2e-layout-mobile.png"), &png);
    }
    let width_after = mcp.eval(&tab, "innerWidth").await;
    check("the panel gets its own size back after the check", width_after == width_before, &format!("{width_before} -> {width_after}"));
    let nav = text(&mcp.call("navigate", json!({"tabId": tab, "url": format!("{base}/layout/clean.html")})).await);
    check("open DevLab's clean layout page", nav.contains("\"navigated\":true"), &nav);
    for vp in ["mobile", "tablet", "desktop"] {
        let v = body(&mcp.call("layout_check", json!({"tabId": tab, "viewport": vp})).await);
        check(&format!("the clean page passes layout_check at {vp}"), v["status"] == "passed" && v["errors"] == 0, &v.to_string());
    }

    // ── Action cues (#112): the agent's pointer in a shared tab, invisible to everything but the eye ──
    let cues = |on: bool| {
        serde_json::from_value::<astral_mcp::policy::Settings>(json!({
            "enabled": true, "scope": "browser",
            "groups": {"evaluate": true, "script": true, "tests": true, "passwordFields": true},
            "actionCues": {"enabled": on, "moveMs": 180}
        }))
        .expect("settings")
    };
    let nav = text(&mcp.call("navigate", json!({"tabId": tab, "url": format!("{base}/login")})).await);
    check("open DevLab's login page for the cue checks", nav.contains("\"navigated\":true"), &nav);
    let first = "document.querySelector('input')";
    let geometry = format!(
        "JSON.stringify([...document.querySelectorAll('input,button,a,h1,h2')].map(e => {{ const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round); }}).concat([[document.documentElement.scrollWidth, document.documentElement.scrollHeight]]))"
    );
    let hit = format!("(() => {{ const el = {first}; const b = el.getBoundingClientRect(); return document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2) === el; }})()");
    let host_present = "!!document.querySelector('astral-test-marker')";
    let snap_cues = text(&mcp.call("snapshot", json!({"tabId": tab, "compact": false})).await);
    let email_ref = snap_cues.lines().find(|l| l.contains("textbox")).and_then(|l| l.split("[ref=").nth(1)).and_then(|r| r.split(']').next()).unwrap_or("e0").to_owned();

    // Off: a plain click leaves no marker host, and nothing is waited for.
    astral_desktop::devmcp::apply_settings(cues(false)).await.expect("apply_settings");
    let c = mcp.call("click", json!({"tabId": tab, "ref": email_ref})).await;
    check("click with action cues off", c["isError"] != true, &text(&c));
    check("cues off: no marker host after a plain click", mcp.eval(&tab, host_present).await.contains("false"), "");
    mcp.eval(&tab, "document.activeElement.blur()").await;
    let off_snap = norm(&text(&mcp.call("snapshot", json!({"tabId": tab, "compact": false})).await));
    let off_find = norm(&text(&mcp.call("find", json!({"tabId": tab, "role": "textbox"})).await));
    let off_verify = norm(&text(&mcp.call("verify_element", json!({"tabId": tab, "role": "button", "name": "Sign in"})).await));
    let off_console = norm(&text(&mcp.call("console_messages", json!({"tabId": tab})).await));
    let off_geometry = mcp.eval(&tab, &geometry).await;
    let off_perf = text(&mcp.call("page_performance", json!({"tabId": tab})).await);
    let off_shot = mcp.call("screenshot", json!({"tabId": tab})).await["content"][0]["data"].as_str().unwrap_or_default().to_owned();

    // On: draw a slow cue straight through the page library (1 s glide), then look at everything.
    astral_desktop::devmcp::apply_settings(cues(true)).await.expect("apply_settings");
    let drawn = mcp.eval(&tab, &format!("(async () => JSON.parse(await globalThis.__astralDev.call('cue', JSON.stringify({{kind: 'click', ref: '{email_ref}', moveMs: 1000}}))).value.drawn)()")).await;
    check("a cue is drawn in the tab", drawn.contains("true") && mcp.eval(&tab, host_present).await.contains("true"), &drawn);
    check("elementFromPoint is unchanged while a cue is shown", mcp.eval(&tab, &hit).await.contains("true"), "");
    check("layout geometry is unchanged while a cue is shown", mcp.eval(&tab, &geometry).await == off_geometry, "");
    let on_snap = norm(&text(&mcp.call("snapshot", json!({"tabId": tab, "compact": false})).await));
    check("snapshot is identical with a cue shown", on_snap == off_snap, &on_snap);
    let on_find = norm(&text(&mcp.call("find", json!({"tabId": tab, "role": "textbox"})).await));
    let on_verify = norm(&text(&mcp.call("verify_element", json!({"tabId": tab, "role": "button", "name": "Sign in"})).await));
    check("find and verify_element are identical with a cue shown", on_find == off_find && on_verify == off_verify, &format!("{on_find} / {on_verify}"));
    let on_console = norm(&text(&mcp.call("console_messages", json!({"tabId": tab})).await));
    check("no new console entries from a cue", on_console == off_console, &on_console);
    // The screenshot tool hides the live pointer first, so the pixels are the page's own.
    let on_shot = mcp.call("screenshot", json!({"tabId": tab})).await["content"][0]["data"].as_str().unwrap_or_default().to_owned();
    check("a screenshot taken during a cue has no pointer (same pixels as without)", !on_shot.is_empty() && on_shot == off_shot, &format!("{} vs {} base64 chars", on_shot.len(), off_shot.len()));
    // A real click, with the cue on: the host is there and the action took at least the glide.
    let t0 = std::time::Instant::now();
    let c = mcp.call("click", json!({"tabId": tab, "ref": email_ref})).await;
    check("click with action cues on", c["isError"] != true && t0.elapsed() >= Duration::from_millis(180), &format!("{} in {:?}", text(&c), t0.elapsed()));
    check("cues on: the marker host is there after a click", mcp.eval(&tab, host_present).await.contains("true"), "");
    mcp.eval(&tab, "document.activeElement.blur()").await;
    let on_perf = text(&mcp.call("page_performance", json!({"tabId": tab})).await);
    let cls = |p: &str| p.lines().find(|l| l.starts_with("vitals:")).and_then(|l| l.split("CLS ").nth(1)).map(|r| r.split_whitespace().next().unwrap_or("").to_owned()).unwrap_or_default();
    println!("      CLS off: {} / on: {}", cls(&off_perf), cls(&on_perf));
    check("CLS did not change with cues on (0 where the engine reports it)", cls(&off_perf) == cls(&on_perf), &on_perf);
    // The cue takes itself away when idle: no host left on the page.
    tokio::time::sleep(Duration::from_millis(3000)).await;
    check("the cue host removes itself when idle", mcp.eval(&tab, host_present).await.contains("false"), "");

    // Negative control for the screenshot check: with cues off the screenshot
    // path does not hide the pointer, so a cue drawn by hand must show in the
    // pixels. If it did not, "same pixels" above would prove nothing.
    let draw = |r: &str| format!("(async () => JSON.parse(await globalThis.__astralDev.call('cue', JSON.stringify({{kind: 'click', ref: '{r}', moveMs: 0}}))).value.drawn)()");
    astral_desktop::devmcp::apply_settings(cues(false)).await.expect("apply_settings");
    let drawn = mcp.eval(&tab, &draw(&email_ref)).await;
    let shown_shot = mcp.call("screenshot", json!({"tabId": tab})).await["content"][0]["data"].as_str().unwrap_or_default().to_owned();
    check("negative control: a cue left visible does change the screenshot", drawn.contains("true") && !shown_shot.is_empty() && shown_shot != off_shot, &format!("drawn={drawn}"));
    tokio::time::sleep(Duration::from_millis(2500)).await;

    // A page with a strict CSP (`style-src 'self'`): the overlay must still be styled.
    let nav = text(&mcp.call("navigate", json!({"tabId": tab, "url": format!("{base}/csp/strict.html")})).await);
    check("open DevLab's strict-CSP page", nav.contains("\"navigated\":true"), &nav);
    let csp_snap = text(&mcp.call("snapshot", json!({"tabId": tab, "compact": false})).await);
    let csp_ref = csp_snap.lines().find(|l| l.contains("textbox")).and_then(|l| l.split("[ref=").nth(1)).and_then(|r| r.split(']').next()).unwrap_or("e0").to_owned();
    // The messages, not the feed counter that the click and the evals advance.
    let msgs = |t: &str| t.split("nextSince").next().unwrap_or_default().to_owned();
    let csp_console = msgs(&norm(&text(&mcp.call("console_messages", json!({"tabId": tab})).await)));
    let csp_base = mcp.call("screenshot", json!({"tabId": tab})).await["content"][0]["data"].as_str().unwrap_or_default().to_owned();
    let drawn = mcp.eval(&tab, &draw(&csp_ref)).await;
    let csp_shot = mcp.call("screenshot", json!({"tabId": tab})).await["content"][0]["data"].as_str().unwrap_or_default().to_owned();
    check("under a strict CSP the cue pointer is drawn and styled (visible in a screenshot that does not hide it)", drawn.contains("true") && csp_shot != csp_base, &format!("drawn={drawn}"));
    tokio::time::sleep(Duration::from_millis(2500)).await;
    astral_desktop::devmcp::apply_settings(cues(true)).await.expect("apply_settings");
    let c = mcp.call("click", json!({"tabId": tab, "ref": csp_ref})).await;
    check("a real click with cues on works under a strict CSP", c["isError"] != true && mcp.eval(&tab, host_present).await.contains("true"), &text(&c));
    let after = msgs(&norm(&text(&mcp.call("console_messages", json!({"tabId": tab})).await)));
    let errs = norm(&text(&mcp.call("errors", json!({"tabId": tab})).await));
    check("no new console entries under a strict CSP", after == csp_console, &format!("{csp_console} -> {after} / errors: {errs}"));

    // ── Reader view and clean article text (#119) ──
    let nav = text(&mcp.call("navigate", json!({"tabId": tab, "url": format!("{base}/article.html")})).await);
    check("open DevLab's article page", nav.contains("\"navigated\":true"), &nav);
    let poison = mcp.eval(&tab, "document.documentElement.getAttribute('data-poisoned')").await;
    check("the page poisoned its own world first (cloneNode, title, JSON, __astralReader)", ["clone", "title", "json", "reader"].iter().all(|k| poison.contains(k)), &poison);
    let detect = astral_desktop::commands::reader::run(&app, &tab, "detect").await;
    check("reader detect: the article page looks like an article", detect.as_ref().is_ok_and(|v| v["readerable"] == true), &format!("{detect:?}"));
    let extract = astral_desktop::commands::reader::run(&app, &tab, "extract").await.unwrap_or(Value::Null);
    let art = &extract["article"];
    let (a_title, a_text, a_html) = (art["title"].as_str().unwrap_or_default(), art["text"].as_str().unwrap_or_default(), art["html"].as_str().unwrap_or_default());
    check("reader extract: title, byline and text are the page's, not the poisoned ones", a_title.contains("Last Lighthouse Keeper") && !a_title.contains("POISONED") && a_text.contains("112 steps") && !a_text.contains("POISONED"), &extract.to_string());
    check("reader extract: the byline is there and the menus and footer are not", art["byline"].as_str().unwrap_or_default().contains("Marta Quill") && !a_text.contains("Most read") && !a_text.contains("fixture page"), &extract.to_string());
    check("reader extract: both images are kept, with absolute URLs", a_html.contains(&format!("src=\"{base}/img/harbour.svg\"")) && a_html.contains(&format!("src=\"{base}/img/lamp.svg\"")), a_html);
    check("reader extract: the heading hierarchy survives", a_html.contains("<h2") && a_html.contains("<h3"), a_html);
    let rp = mcp.call("read_page", json!({"tabId": tab})).await;
    let rp_text = text(&rp);
    let rp_body = body(&rp);
    check("read_page: article text for the agent, not poisoned", rp["isError"] != true && rp_body["article"]["text"].as_str().is_some_and(|t| t.contains("112 steps")) && !rp_text.contains("POISONED"), &rp_text);
    check("read_page: the typed shape is kept (uadp_type at the top level, article beside it)", rp_body["uadp_type"] == "uadp:article" && rp_body.get("prism").is_none(), &rp_text);
    println!("      reader: {} chars of text, {} of html, title {a_title:?}", a_text.len(), a_html.len());

    // ── A saved test with the keychain credential ──
    let script = r"return await astral.test('Sign in with a keychain credential', async () => {
  await astral.step('Open the login page', async () => {
    await astral.navigate({url: astral.url('/login')});
    if ((await astral.find({role: 'button', name: 'Sign out'})).count) await astral.click({locator: {role: 'button', name: 'Sign out'}});
    await astral.expect.visible({role: 'heading', name: 'Sign in'});
  });
  await astral.step('Sign in as devlab.kc', async () => {
    await astral.fill({locator: {role: 'textbox', name: 'Email'}, credential: 'devlab.kc', field: 'username'});
    const r = await astral.fill({locator: {role: 'textbox', name: 'Password', exact: true}, credential: 'devlab.kc'});
    if (!r.masked) throw new Error('expected a masked result');
    await astral.click({locator: {role: 'button', name: 'Sign in'}});
    await astral.expect.url(/\/account$/, {timeoutMs: 8000});
    await astral.expect.text('Hi, Demo User');
    await astral.screenshot({name: 'signed-in'});
  });
}, {record: 'actions'});";
    let saved = mcp.call("test_save", json!({"name": "Sign in with a keychain credential", "script": script, "replace": true})).await;
    let s: Value = serde_json::from_str(&text(&saved)).unwrap_or(Value::Null);
    let id = s["id"].as_str().unwrap_or_default().to_owned();
    check("test_save", !id.is_empty(), &text(&saved));
    // DevLab's home page prints its public demo password, which the snapshot
    // above read; what matters is that the run sends nothing of it.
    let seen_before = mcp.seen.len();
    let r = mcp.call("test_run", json!({"id": id, "tabId": tab, "timeoutMs": 90_000})).await;
    let v = body(&r);
    let run = v["testRuns"][0].clone();
    check("test_run with the keychain password passed", run["status"] == "passed", &v.to_string());
    let dir = PathBuf::from(run["dir"].as_str().unwrap_or_default());
    let report: Value = serde_json::from_slice(&std::fs::read(dir.join("report.json")).unwrap_or_default()).unwrap_or(Value::Null);
    let shots: Vec<String> = report["steps"]
        .as_array()
        .into_iter()
        .flatten()
        .flat_map(|s| s["evidence"]["screenshots"].as_array().cloned().unwrap_or_default())
        .filter_map(|x| x["file"].as_str().map(str::to_owned))
        .collect();
    check("the report has the step's screenshot on disk", shots.iter().any(|f| f.contains("signed-in") && dir.join(f).is_file()), &format!("{shots:?} in {}", dir.display()));
    let bytes = std::fs::read_dir(&dir).into_iter().flatten().flatten().filter_map(|e| std::fs::read(e.path()).ok()).flatten().collect::<Vec<u8>>();
    check("the keychain password is nowhere in the run folder", !bytes.windows(PASSWORD.len()).any(|w| w == PASSWORD.as_bytes()), "");
    check("…nor in anything the agent received during the run", !mcp.seen[seen_before..].contains(PASSWORD), "");
    println!("      report: {}", dir.join("report.html").display());

    // ── ▶ Play, started by the agent (the Tests panel's run, in a visible tab) ──
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<Value>();
    app.listen_any("tests:finished", move |e| {
        if let Ok(v) = serde_json::from_str::<Value>(e.payload()) {
            let _ = tx.send(v);
        }
    });
    let o = mcp.call("test_open_in_astral", json!({"id": id, "play": true, "slowMoMs": 50})).await;
    check("test_open_in_astral {play: true} starts a ▶ Play run", o["isError"] != true, &text(&o));
    let finished = tokio::time::timeout(Duration::from_secs(90), async {
        loop {
            match rx.recv().await {
                Some(v) if v["testId"] == id.as_str() => return v,
                Some(_) => {}
                None => return Value::Null,
            }
        }
    })
    .await
    .unwrap_or(Value::Null);
    check("the ▶ Play run passed and wrote its report", finished["status"] == "passed" && finished["reportHtml"].as_str().is_some_and(|p| Path::new(p).is_file()), &finished.to_string());
    println!("      play report: {}", finished["reportHtml"].as_str().unwrap_or_default());

    let _ = identity_broker::SecretStore::delete(astral_mcp::project::KEYCHAIN_SCOPE, &key);
    let _ = child.kill().await;
    std::process::exit(0);
}

fn main() {
    // No gateway or Sentinel call of an example may leave this machine.
    astral_desktop::gateway_auth::keep_examples_offline();
    let home = PathBuf::from(std::env::var("HOME").expect("HOME"));
    let settings_dir = dirs::data_dir().expect("a data directory under HOME").join("astral");
    std::fs::create_dir_all(&settings_dir).unwrap();
    std::fs::write(settings_dir.join("devmcp-settings.json"), r#"{"enabled":true,"scope":"browser","groups":{"evaluate":true,"script":true,"tests":true,"passwordFields":true}}"#).unwrap();

    tauri::Builder::default()
        .setup(move |app| {
            astral_desktop::devmcp::init(app.handle());
            // Stand in for the UI: open the tab an agent asked for.
            let h = app.handle().clone();
            app.handle().listen_any(astral_desktop::devmcp::EVENT_OPEN_TAB_REQUEST, move |e| {
                let Ok(v) = serde_json::from_str::<Value>(e.payload()) else { return };
                let (Some(tab), Some(url)) = (v["tabId"].as_str().map(str::to_owned), v["url"].as_str().map(str::to_owned)) else { return };
                let h = h.clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(err) = astral_desktop::commands::browser::browser_tab_open(h, tab, Some(url), 0.0, 40.0, 1000.0, 760.0, None).await {
                        println!("      (tab open failed: {err})");
                    }
                });
            });
            let (h, home) = (app.handle().clone(), home.clone());
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_secs(1)).await;
                scenario(h, home).await;
            });
            tauri::async_runtime::spawn(async {
                tokio::time::sleep(Duration::from_secs(300)).await;
                println!("FAIL timeout");
                astral_desktop::devmcp::shutdown();
                std::process::exit(1);
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error running the e2e app");
}
