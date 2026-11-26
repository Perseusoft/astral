//! End-to-end check of Developer mode against a real WKWebView panel.
//!
//! Not a `cargo test`: it needs a window server and a local HTTP server, so it
//! is run by hand (macOS):
//!
//! ```text
//! python3 crates/astral-mcp/tests/fixtures/server.py 18765 &   # the test pages, on 18765 and (cross-origin) 18766
//! cargo build -p astral-mcp
//! HOME=$(mktemp -d) ASTRAL_DEV_DIR=$(mktemp -d)/dev \
//!   DEVMCP_E2E_PORT=18765 DEVMCP_E2E_BRIDGE=target/debug/astral-mcp \
//!   cargo run -p astral-desktop --example devmcp_e2e
//! ```
//!
//! `HOME` is overridden so the settings file and audit log go to a scratch
//! directory, never the user's. Keep `ASTRAL_DEV_DIR` short (`mktemp -d`):
//! the socket path must fit in a Unix socket address (104 bytes on macOS).
//! The second half (`phase_2a`) drives trusted input through the real
//! `devmcp/engine/mac.rs` path: isTrusted seen by a page listener, an obscured
//! target, non-ASCII typing, a click that navigates followed by
//! `wait_for(networkIdle)`, a batch, compact snapshots of an HN-like page, the
//! `read_page` fallback, and a click on a hidden (off-screen) panel.
//!
//! The example writes settings (enabled, scope `browser`, evaluate on),
//! opens a panel through the real
//! `browser_tab_open`, launches the real `astral-mcp` bridge and drives a
//! scripted MCP session through it. Prints one line per check; exits 1 on the
//! first failure.

use std::process::Stdio;
use std::time::Duration;

use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

struct Mcp {
    stdin: tokio::process::ChildStdin,
    lines: tokio::io::Lines<BufReader<tokio::process::ChildStdout>>,
    id: u64,
}

impl Mcp {
    async fn request(&mut self, method: &str, params: Value) -> Value {
        self.id += 1;
        let msg = json!({"jsonrpc": "2.0", "id": self.id, "method": method, "params": params});
        self.stdin.write_all(format!("{msg}\n").as_bytes()).await.unwrap();
        loop {
            let line = tokio::time::timeout(Duration::from_secs(40), self.lines.next_line()).await.expect("timeout").unwrap().expect("bridge closed");
            let v: Value = serde_json::from_str(&line).unwrap();
            if v["id"] == json!(self.id) {
                return v;
            }
        }
    }
    async fn notify(&mut self, method: &str) {
        let msg = json!({"jsonrpc": "2.0", "method": method});
        self.stdin.write_all(format!("{msg}\n").as_bytes()).await.unwrap();
    }
    async fn call(&mut self, tool: &str, args: Value) -> Value {
        self.request("tools/call", json!({"name": tool, "arguments": args})).await["result"].clone()
    }
}

fn text(r: &Value) -> String {
    r["content"].as_array().map(|a| a.iter().filter_map(|c| c["text"].as_str()).collect::<Vec<_>>().join("\n")).unwrap_or_default()
}

fn check(name: &str, ok: bool, detail: &str) {
    println!("{} {name}{}", if ok { "PASS" } else { "FAIL" }, if ok { String::new() } else { format!(": {detail}") });
    if !ok {
        std::process::exit(1);
    }
}

/// The ref of the first snapshot line that contains `needle`.
fn ref_of(tree: &str, needle: &str) -> String {
    tree.lines()
        .find(|l| l.contains(needle))
        .and_then(|l| l.split("[ref=").nth(1))
        .and_then(|r| r.split(']').next())
        .unwrap_or("e0")
        .to_owned()
}

async fn scenario(app: tauri::AppHandle) {
    let port = std::env::var("DEVMCP_E2E_PORT").unwrap_or_else(|_| "18765".into());
    let bridge = std::env::var("DEVMCP_E2E_BRIDGE").expect("DEVMCP_E2E_BRIDGE");
    let base = format!("http://127.0.0.1:{port}");

    astral_desktop::commands::browser::browser_tab_open(app.clone(), "panel-e2e".into(), Some(format!("{base}/page.html")), 0.0, 40.0, 900.0, 700.0, None)
        .await
        .expect("browser_tab_open");
    tokio::time::sleep(Duration::from_secs(3)).await;

    let mut child = tokio::process::Command::new(&bridge).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().expect("bridge");
    let mut mcp = Mcp { stdin: child.stdin.take().unwrap(), lines: BufReader::new(child.stdout.take().unwrap()).lines(), id: 0 };

    let init = mcp.request("initialize", json!({"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "devmcp-e2e", "version": "1"}})).await;
    check("initialize through the real bridge and socket", init["result"]["serverInfo"]["name"] == "astral", &init.to_string());
    mcp.notify("notifications/initialized").await;

    let list = mcp.request("tools/list", json!({})).await;
    let n = list["result"]["tools"].as_array().map_or(0, Vec::len);
    check("tools/list includes evaluate (enabled in settings)", list.to_string().contains("\"evaluate\"") && n >= 18, &list.to_string());

    let tabs = text(&mcp.call("list_tabs", json!({})).await);
    check("list_tabs shows the panel with its WebKit title", tabs.contains("panel-e2e") && tabs.contains("Harness Page"), &tabs);
    check("list_tabs never lists the main window", !tabs.contains("\"id\": \"main\""), &tabs);

    let snap = text(&mcp.call("snapshot", json!({"tabId": "panel-e2e", "compact": false})).await);
    check("snapshot returns a tree with refs (isolated world)", snap.contains("[ref=e") && snap.contains("button \"Do it\""), &snap);
    check("snapshot hides password values", snap.contains("[password]") && !snap.contains("hunter2"), &snap);
    check("snapshot inlines the same-origin iframe and marks the cross-origin one", snap.contains("Inner button") && snap.contains("cross-origin: opaque"), &snap);

    let email = ref_of(&snap, "textbox \"Email\"");
    let pw = ref_of(&snap, "[password]");
    let doit = ref_of(&snap, "button \"Do it\"");

    let r = mcp.call("type", json!({"tabId": "panel-e2e", "ref": email, "text": "agent@example.com"})).await;
    check("type into the email field", r["isError"] != true, &r.to_string());
    let r = mcp.call("type", json!({"tabId": "panel-e2e", "ref": pw, "text": "x"})).await;
    check("type into a password field is refused by default", r["isError"] == true && text(&r).contains("password"), &r.to_string());

    let r = mcp.call("click", json!({"tabId": "panel-e2e", "ref": doit})).await;
    check("click", r["isError"] != true, &r.to_string());
    let v = text(&mcp.call("evaluate", json!({"tabId": "panel-e2e", "expression": "[document.body.dataset.clicked, document.getElementById('email').value, document.body.dataset.reactChange]"})).await);
    check("click and type reached the page", v.contains("yes") && v.contains("agent@example.com") && v.contains("fired:agent@example.com"), &v);

    let r = mcp.call("evaluate", json!({"tabId": "panel-e2e", "expression": "document.cookie"})).await;
    check("evaluate cannot read document.cookie", text(&r).contains("not available"), &r.to_string());

    let idle = text(&mcp.call("wait_for", json!({"tabId": "panel-e2e", "networkIdle": true, "timeoutMs": 5000})).await);
    check("wait_for networkIdle", idle.contains("\"met\":true"), &idle);

    let net = text(&mcp.call("network_requests", json!({"tabId": "panel-e2e", "includeBodies": true})).await);
    check("network_requests: fetch + XHR captured", net.contains("data.json?x=1") && net.contains("\"xhr\""), &net);
    check("network_requests: credentials redacted", !net.contains("Bearer SECRET") && net.contains("[redacted]"), &net);
    check("network_requests: API calls carry resource timing", net.contains("\"ttfb\""), &net);
    check("network_requests: cross-origin timing reported as withheld", net.contains("\"detailed\":false"), &net);
    check("network_requests: text bodies captured", net.contains("hello"), &net);

    let stats = text(&mcp.call("network_stats", json!({"tabId": "panel-e2e"})).await);
    check("network_stats", stats.contains("p95Ms"), &stats);

    let con = text(&mcp.call("console_messages", json!({"tabId": "panel-e2e"})).await);
    check("console: log, uncaught error and unhandled rejection", con.contains("hello from page") && con.contains("nonexistentFn") && con.contains("boom-rejection"), &con);

    let page = text(&mcp.call("read_page", json!({"tabId": "panel-e2e"})).await);
    check("read_page runs Prism on the live DOM", page.contains("uadp:article") && page.contains("Harness headline"), &page);
    check("read_page never carries password or csrf values", !page.contains("hunter2") && !page.contains("CSRFSECRET"), &page);

    let shot = mcp.call("screenshot", json!({"tabId": "panel-e2e"})).await;
    check("screenshot is a PNG", shot["content"][0]["mimeType"] == "image/png" && shot["content"][0]["data"].as_str().is_some_and(|d| d.starts_with("iVBORw0KGgo")), &shot.to_string()[..200.min(shot.to_string().len())]);
    let full = mcp.call("screenshot", json!({"tabId": "panel-e2e", "fullPage": true})).await;
    check("full-page screenshot", full["content"][0]["mimeType"] == "image/png", "no image");

    let r = mcp.call("navigate", json!({"tabId": "panel-e2e", "url": "file:///etc/passwd"})).await;
    check("navigate refuses file:", r["isError"] == true, &r.to_string());
    let r = mcp.call("navigate", json!({"tabId": "panel-e2e", "url": format!("{base}/csp.html")})).await;
    check("navigate", r["isError"] != true, &r.to_string());
    tokio::time::sleep(Duration::from_secs(2)).await;
    let r = mcp.call("click", json!({"tabId": "panel-e2e", "ref": doit})).await;
    check("refs are stale after navigation", r["isError"] == true && text(&r).contains("stale"), &r.to_string());
    let snap2 = text(&mcp.call("snapshot", json!({"tabId": "panel-e2e"})).await);
    check("snapshot works under a strict CSP page", snap2.contains("button \"Do it\""), &snap2);
    let v = text(&mcp.call("evaluate", json!({"tabId": "panel-e2e", "expression": "1 + 1"})).await);
    check("evaluate works under the page's CSP (isolated world)", v.contains('2'), &v);
    let con2 = text(&mcp.call("console_messages", json!({"tabId": "panel-e2e"})).await);
    check("capture re-installs itself on the new document", con2.matches("hello from page").count() >= 2, &con2);
    let r = mcp.call("back", json!({"tabId": "panel-e2e"})).await;
    check("back", r["isError"] != true, &r.to_string());

    let r = mcp.call("snapshot", json!({"tabId": "main"})).await;
    check("the main window is never a target", r["isError"] == true, &r.to_string());

    phase_2a(&mut mcp, &app, &base).await;
    phase_tabs(&mut mcp, &app, &base).await;
    if let Ok(devlab) = std::env::var("DEVMCP_E2E_DEVLAB") {
        phase_devlab(&mut mcp, &devlab).await;
    }
    phase_errors(&mut mcp, &app, &base).await;

    drop(mcp);
    let _ = child.kill().await;
    println!("ALL PASS");
    astral_desktop::devmcp::shutdown();
    app.exit(0);
}

/// #135: a tab keeps its id across reloads and navigations, `list_tabs({url})`
/// looks at shared tabs only, and a shared tab's own 401 after a 2xx says the
/// session looks expired.
async fn phase_tabs(mcp: &mut Mcp, app: &tauri::AppHandle, base: &str) {
    const T: &str = "panel-e2e";
    let ids = |t: &str| -> Vec<String> { serde_json::from_str::<Value>(t.split("\n<<<END").next().unwrap_or("").split(">>>\n").nth(1).unwrap_or("{}")).ok().and_then(|v| v["tabs"].as_array().map(|a| a.iter().filter_map(|t| t["id"].as_str().map(str::to_owned)).collect())).unwrap_or_default() };
    let before = text(&mcp.call("list_tabs", json!({})).await);
    check("the tab is listed before the reload", ids(&before).contains(&T.to_owned()), &before);
    for (tool, args) in [("reload", json!({"tabId": T})), ("hard_reload", json!({"tabId": T})), ("navigate", json!({"tabId": T, "url": format!("{base}/page.html?again=1")}))] {
        let r = mcp.call(tool, args).await;
        check(&format!("{tool} succeeds"), r["isError"] != true, &r.to_string());
        let after = text(&mcp.call("list_tabs", json!({})).await);
        check(&format!("the tab id survives {tool}"), ids(&after).contains(&T.to_owned()) && ids(&after).len() == ids(&before).len(), &after);
    }
    astral_desktop::devmcp::set_shared_for_test(T, false).expect("unshare");
    let r = text(&mcp.call("list_tabs", json!({"url": base})).await);
    check("list_tabs({url}) never matches an unshared tab", ids(&r).is_empty() && r.contains("No shared tab matches") && !r.contains("Harness Page"), &r);
    astral_desktop::devmcp::set_shared_for_test(T, true).expect("share");
    let r = text(&mcp.call("list_tabs", json!({"url": base})).await);
    check("list_tabs({url: origin}) finds the shared tab", ids(&r) == [T], &r);
    let r = text(&mcp.call("list_tabs", json!({"url": format!("{base}/page.html")})).await);
    check("list_tabs({url: prefix}) finds the shared tab", ids(&r) == [T], &r);
    let r = text(&mcp.call("list_tabs", json!({"url": "http://127.0.0.1:1"})).await);
    check("list_tabs({url}) with no match says to ask the user", ids(&r).is_empty() && r.contains("No shared tab matches"), &r);

    mcp.call("navigate", json!({"tabId": T, "url": format!("{base}/page.html")})).await;
    tokio::time::sleep(Duration::from_secs(2)).await;
    // From the page's own world, so the capture sees the status codes.
    use tauri::Manager as _;
    let wv = app.get_webview(&format!("astral-tab-{T}")).expect("panel webview");
    wv.eval("fetch('/api/auth-ok').then(function () { return fetch('/api/auth-denied'); })").expect("eval");
    tokio::time::sleep(Duration::from_millis(800)).await;
    let net = text(&mcp.call("network_requests", json!({"tabId": T})).await);
    check("a 401 after a 2xx adds the session-expired hint", net.contains("session looks expired"), &net);
    // Back to how the later phases expect the panel: not shared.
    astral_desktop::devmcp::set_shared_for_test(T, false).expect("unshare");
}

/// Trusted input, navigation settle, compact snapshots, diff, verify, batch.
#[allow(clippy::too_many_lines, clippy::many_single_char_names)] // a script of checks
async fn phase_2a(mcp: &mut Mcp, app: &tauri::AppHandle, base: &str) {
    const T: &str = "panel-e2e";
    let r = text(&mcp.call("navigate", json!({"tabId": T, "url": format!("{base}/native.html")})).await);
    check("navigate waits for the load and says where it landed", r.contains("\"navigated\":true") && r.contains("native.html") && r.contains("\"settled\":true"), &r);

    let r = text(&mcp.call("click", json!({"tabId": T, "locator": {"role": "button", "name": "Trust me"}})).await);
    check("click by locator goes out as native input", r.contains("\"input\":\"native\"") && r.contains("\"navigated\":false"), &r);
    check("click results carry the target fingerprint", r.contains("\"textHash\"") && r.contains("\"css\":\"#trust\""), &r);
    let v = text(&mcp.call("evaluate", json!({"tabId": T, "expression": "document.body.dataset.trust"})).await);
    check("the page saw a trusted click (isTrusted === true, page listener)", v.contains("mousedown:true:trust") && v.contains("click:true:trust"), &v);

    let r = text(&mcp.call("click", json!({"tabId": T, "locator": {"role": "button", "name": "Covered"}})).await);
    check("a covered target is not clicked and the cover is named", r.contains("\"clicked\":false") && r.contains("Cookie banner") && r.contains("\"ref\":\"e"), &r);

    let r = text(&mcp.call("type", json!({"tabId": T, "locator": {"role": "textbox", "name": "Name"}, "text": "Héllo 日本 😀"})).await);
    check("type goes out as native key strokes", r.contains("\"input\":\"native\"") && !r.contains("valueMatches"), &r);
    let v = text(&mcp.call("evaluate", json!({"tabId": T, "expression": "[document.getElementById('name').value, document.body.dataset.trust]"})).await);
    check("non-ASCII text typed natively lands exactly, with trusted keydowns", v.contains("Héllo 日本 😀") && v.contains("keydown:true:name"), &v);

    let snap = text(&mcp.call("snapshot", json!({"tabId": T})).await);
    check("snapshot is compact by default", snap.contains("mode: compact") && snap.contains("button \"Trust me\""), &snap);
    let r = text(&mcp.call("type", json!({"tabId": T, "locator": {"role": "textbox", "name": "Name"}, "text": "changed"})).await);
    check("type replaces the content", r.contains("\"input\":\"native\""), &r);
    let d = text(&mcp.call("snapshot_diff", json!({"tabId": T})).await);
    check("snapshot_diff shows only what changed", d.contains("changed") && d.contains("\"changed\"") && !d.contains("Trust me"), &d);

    let f = text(&mcp.call("find", json!({"tabId": T, "role": "link", "name": "go next"})).await);
    check("find resolves a role+name locator to a ref", f.contains("\"count\":1") && f.contains("\"ref\":\"e"), &f);

    // The HN bug: a click that navigates, then wait_for(networkIdle).
    let r = text(&mcp.call("click", json!({"tabId": T, "locator": {"role": "link", "name": "Go next"}})).await);
    check("a click that navigates waits for the new page and says so", r.contains("\"navigated\":true") && r.contains("next.html?from=native") && r.contains("\"newDocument\":true"), &r);
    let idle = text(&mcp.call("wait_for", json!({"tabId": T, "networkIdle": true, "timeoutMs": 5000})).await);
    check("wait_for(networkIdle) after it is about the new page", idle.contains("\"met\":true"), &idle);
    let snap = text(&mcp.call("snapshot", json!({"tabId": T})).await);
    check("the next snapshot is the new page", snap.contains("Next page"), &snap);
    let w = text(&mcp.call("wait_for", json!({"tabId": T, "navigation": true, "timeoutMs": 3000})).await);
    check("wait_for(navigation) is met at once after an action that navigated", w.contains("\"met\":true"), &w);

    let r = text(&mcp.call("back", json!({"tabId": T})).await);
    check("back waits and reports", r.contains("\"navigated\":true") && r.contains("native.html"), &r);
    // hard_reload (reloadFromOrigin) settles like reload: a new document at the
    // same URL, waited for.
    let r = text(&mcp.call("hard_reload", json!({"tabId": T})).await);
    check(
        "hard_reload waits for the new document and reports",
        r.contains("\"navigated\":true") && r.contains("\"newDocument\":true") && r.contains("\"settled\":true") && r.contains("native.html"),
        &r,
    );

    let b = text(
        &mcp.call(
            "batch",
            json!({"tabId": T, "steps": [
                {"tool": "verify_text_visible", "args": {"text": "We use cookies"}},
                {"tool": "verify_element", "args": {"role": "button", "name": "Trust me", "state": "enabled"}},
                {"tool": "type", "args": {"locator": {"role": "textbox", "name": "Search"}, "text": "q1", "submit": true}},
                {"tool": "verify_url", "args": {"pattern": "*/next.html?q=q1"}},
                {"tool": "verify_text_visible", "args": {"text": "Next page", "timeoutMs": 2000}},
                {"tool": "verify_text_visible", "args": {"text": "this text is not there"}},
                {"tool": "click", "args": {"locator": {"role": "link", "name": "never runs"}}}
            ]}),
        )
        .await,
    );
    check("batch runs steps in order, submits natively and stops at the first failure", b.contains("\"completed\":5") && b.contains("\"stoppedAt\":5") && b.contains("next.html?q=q1") && !b.contains("never runs\""), &b);

    let r = text(&mcp.call("navigate", json!({"tabId": T, "url": format!("{base}/hn.html")})).await);
    check("navigate to an HN-like page", r.contains("\"navigated\":true"), &r);
    let snap = text(&mcp.call("snapshot", json!({"tabId": T})).await);
    check("layout tables collapse (no table/row/cell)", !snap.contains("- table") && !snap.contains("- row") && !snap.contains("- cell") && snap.contains("link \"Story number 1 about something\""), &snap[..snap.len().min(1500)]);
    let page = text(&mcp.call("read_page", json!({"tabId": T})).await);
    check("read_page falls back to readable text and links when Prism finds no type", page.contains("\"readable\"") && page.contains("Story number 1 about something") && page.contains("\"links\""), &page[..page.len().min(1500)]);
    let r = text(&mcp.call("snapshot", json!({"tabId": T, "maxChars": 1000})).await);
    check("a truncated snapshot says where it was cut and that the rest has no refs yet", r.contains("truncated: true") && r.contains("no refs yet"), &r);
    let r = mcp.call("click", json!({"tabId": T, "ref": "e9999"})).await;
    check("a ref never issued explains itself", r["isError"] == true && text(&r).contains("never issued"), &r.to_string());

    // A hidden panel (parked off-screen, as Astral hides tabs) still gets trusted input.
    let r = text(&mcp.call("navigate", json!({"tabId": T, "url": format!("{base}/native.html")})).await);
    check("back to the native page", r.contains("\"navigated\":true"), &r);
    astral_desktop::commands::browser::browser_tab_hide(app.clone(), T.into()).await.expect("browser_tab_hide");
    tokio::time::sleep(Duration::from_millis(500)).await;
    let r = text(&mcp.call("click", json!({"tabId": T, "locator": {"role": "button", "name": "Trust me"}})).await);
    check("a hidden panel is clicked natively and the result says it is off-screen", r.contains("\"input\":\"native\"") && r.contains("\"onScreen\":false"), &r);
    let v = text(&mcp.call("evaluate", json!({"tabId": T, "expression": "document.body.dataset.trust"})).await);
    check("the hidden page saw a trusted click", v.contains("click:true:trust"), &v);
}

/// Optional: the Error Inbox against the DevLab fixture app
/// (`node tools/devlab/server.mjs`, then `DEVMCP_E2E_DEVLAB=http://127.0.0.1:4555`).
async fn phase_devlab(mcp: &mut Mcp, devlab: &str) {
    const T: &str = "panel-e2e";
    let r = text(&mcp.call("navigate", json!({"tabId": T, "url": devlab})).await);
    check("navigate to DevLab", r.contains("\"navigated\":true"), &r);
    for name in ["Pay", "View profile", "Rejected promise", "Console error", "Search (slow)"] {
        let r = mcp.call("click", json!({"tabId": T, "locator": {"role": "button", "name": name, "exact": true}})).await;
        check(&format!("DevLab: click {name}"), r["isError"] != true, &r.to_string());
        tokio::time::sleep(Duration::from_millis(300)).await;
    }
    tokio::time::sleep(Duration::from_secs(4)).await;
    let errs = text(&mcp.call("errors", json!({"tabId": T})).await);
    println!("{errs}");
    let line = |needle: &str| errs.lines().find(|l| l.contains(needle)).unwrap_or_default().to_owned();
    check("DevLab: Pay → 500 linked to the click", line("/api/checkout → 500").contains("\"Pay\""), &errs);
    check("DevLab: Pay's TypeError", errs.lines().any(|l| l.contains(" exception ") && l.contains("TypeError")), &errs);
    check("DevLab: View profile → 401", line("/api/profile → 401").contains("\"View profile\""), &errs);
    check("DevLab: slow search", line("/api/search").contains("slow") && line("/api/search").contains("Search (slow)"), &errs);
    check("DevLab: rejection and console error", errs.contains(" rejection ") && errs.contains(" console "), &errs);
    measure_listings(mcp).await;
    phase_run_script(mcp, devlab).await;
}

/// Tokens ≈ chars / 4.
fn toks(s: &str) -> usize {
    s.chars().count().div_ceil(4)
}

/// Compact vs full network/console listings of the DevLab session above. The
/// pre-compact `network_requests` answer (pretty-printed full entries) is
/// rebuilt from the verbose entries, which carry the same fields.
async fn measure_listings(mcp: &mut Mcp) {
    const T: &str = "panel-e2e";
    let compact = text(&mcp.call("network_requests", json!({"tabId": T})).await);
    let verbose = text(&mcp.call("network_requests", json!({"tabId": T, "verbose": true})).await);
    let entries: Vec<Value> = verbose.lines().filter_map(|l| serde_json::from_str::<Value>(l).ok()).filter(|v| v.get("seq").is_some()).collect();
    let old = serde_json::to_string_pretty(&json!({"entries": entries, "nextSince": 0, "notes": "durationMs/timing in ms. timing.detailed=false means a cross-origin resource without Timing-Allow-Origin: the browser withholds its phases. status 0 on resource entries means unknown (WebKit does not expose it). Credentials in headers, URLs and bodies are redacted."})).unwrap();
    let failed = text(&mcp.call("network_requests", json!({"tabId": T, "status": "error"})).await);
    let slow = text(&mcp.call("network_requests", json!({"tabId": T, "kind": "api", "minDurationMs": 1000})).await);
    check("network_requests: compact lines name the failures", compact.contains("POST /api/checkout 500") && failed.contains("/api/profile 401"), &compact);
    check("network_requests: the slow filter finds the search", slow.contains("/api/search") && !slow.contains("/api/checkout"), &slow);
    let con = text(&mcp.call("console_messages", json!({"tabId": T})).await);
    let con_v = text(&mcp.call("console_messages", json!({"tabId": T, "verbose": true})).await);
    println!("MEASURE network_requests entries={} old-format={}B (~{} tok) verbose={}B (~{} tok) compact={}B (~{} tok) status=error={}B (~{} tok) slow-api={}B (~{} tok)",
        entries.len(), old.len(), toks(&old), verbose.len(), toks(&verbose), compact.len(), toks(&compact), failed.len(), toks(&failed), slow.len(), toks(&slow));
    println!("MEASURE console_messages verbose={}B (~{} tok) compact={}B (~{} tok)", con_v.len(), toks(&con_v), con.len(), toks(&con));
}

/// run_script against DevLab: click three buttons and bring back only the
/// new errors and the slow/failed calls, compared with doing it tool by tool.
async fn phase_run_script(mcp: &mut Mcp, devlab: &str) {
    const T: &str = "panel-e2e";
    const BUTTONS: [&str; 3] = ["Pay", "View profile", "Search (slow)"];
    // Tool by tool, the way an agent did it before code mode.
    let r = text(&mcp.call("navigate", json!({"tabId": T, "url": devlab})).await);
    check("run_script: reload DevLab", r.contains("\"navigated\":true"), &r);
    let mut clicks = String::new();
    let errs_before = text(&mcp.call("errors", json!({"tabId": T})).await);
    let cursor = errs_before.split("nextSeq=").nth(1).and_then(|s| s.split_whitespace().next()).and_then(|n| n.parse::<u64>().ok()).unwrap_or(0);
    for name in BUTTONS {
        clicks.push_str(&text(&mcp.call("click", json!({"tabId": T, "locator": {"role": "button", "name": name, "exact": true}})).await));
    }
    tokio::time::sleep(Duration::from_millis(3500)).await;
    // Before: the errors list and every API call in full (the old default).
    let mut raw = clicks.clone();
    raw.push_str(&text(&mcp.call("errors", json!({"tabId": T, "sinceSeq": cursor})).await));
    raw.push_str(&text(&mcp.call("network_requests", json!({"tabId": T, "kind": "api", "verbose": true})).await));
    // With the new filters, still tool by tool.
    let filtered = {
        let mut s = clicks.clone();
        s.push_str(&text(&mcp.call("errors", json!({"tabId": T, "sinceSeq": cursor})).await));
        s.push_str(&text(&mcp.call("network_requests", json!({"tabId": T, "kind": "api", "status": "error"})).await));
        s.push_str(&text(&mcp.call("network_requests", json!({"tabId": T, "kind": "api", "minDurationMs": 1000})).await));
        s
    };

    // The same in one script.
    let r = text(&mcp.call("navigate", json!({"tabId": T, "url": devlab})).await);
    check("run_script: reload DevLab again", r.contains("\"navigated\":true"), &r);
    let code = r"
        const before = (await astral.errors()).nextSeq;
        const since = (await astral.network({limit: 1})).nextSince;
        for (const name of ['Pay', 'View profile', 'Search (slow)']) await astral.click({locator: {role: 'button', name, exact: true}});
        await astral.sleep(3500);
        const errors = (await astral.errors({sinceSeq: before})).groups.map(g => `${g.kind} x${g.count} ${g.message}${g.action ? ' after ' + g.action.label : ''}`);
        const slow = (await astral.network({since, kind: 'api', minDurationMs: 1000})).entries.map(e => `${e.method} ${e.url} ${e.durationMs}ms`);
        const failed = (await astral.network({since, status: 'error'})).entries.map(e => `${e.method} ${e.url} ${e.status}`);
        console.log('clicked', 3);
        return {errors, slow, failed};
    ";
    let r = mcp.call("run_script", json!({"tabId": T, "code": code})).await;
    let out = text(&r);
    check("run_script: runs against a real panel", r["isError"] != true && out.contains("\"ok\":true"), &out);
    check("run_script: the 500 after Pay", out.contains("/api/checkout") && out.contains("after Pay"), &out);
    check("run_script: the 401 after View profile", out.contains("/api/profile 401"), &out);
    check("run_script: the slow search", out.contains("/api/search") && out.contains("ms\""), &out);
    check("run_script: wrapped as untrusted page data, once", out.matches("<<<UNTRUSTED_PAGE_CONTENT").count() == 1, &out);
    println!("{out}");
    println!(
        "MEASURE devlab-3-clicks tools+full-network={}B (~{} tok, 5 calls) tools+filters={}B (~{} tok, 6 calls) run_script={}B (~{} tok, 1 call)",
        raw.len(),
        toks(&raw),
        filtered.len(),
        toks(&filtered),
        out.len(),
        toks(&out)
    );

    // A refused inner call throws inside the script (screenshot comes back as a note, not an image).
    let r = text(&mcp.call("run_script", json!({"tabId": T, "code": "const s = await astral.screenshot(); return s.taken && s.bytes > 1000;"})).await);
    check("run_script: screenshot inside a script is a note, not an image", r.contains("\"result\":true"), &r);
}

/// Error Inbox: grouped errors with their action, a source-mapped exception,
/// redacted previews, the `devtools:errors` event, errors-only capture on an
/// unshared panel, and nothing at all once Developer mode is off.
#[allow(clippy::too_many_lines)] // a script of checks
async fn phase_errors(mcp: &mut Mcp, app: &tauri::AppHandle, base: &str) {
    use tauri::{Listener, Manager};
    const T: &str = "panel-e2e";
    let events = std::sync::Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
    let sink = std::sync::Arc::clone(&events);
    app.listen_any("devtools:errors", move |e| sink.lock().unwrap().push(e.payload().to_owned()));

    let r = text(&mcp.call("navigate", json!({"tabId": T, "url": format!("{base}/errors.html")})).await);
    check("navigate to the errors fixture", r.contains("\"navigated\":true"), &r);
    for name in ["Pagar", "Buscar (lento)", "Imagen rota", "Promesa rechazada", "Error en consola"] {
        let r = mcp.call("click", json!({"tabId": T, "locator": {"role": "button", "name": name}})).await;
        check(&format!("click {name}"), r["isError"] != true, &r.to_string());
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    tokio::time::sleep(Duration::from_millis(1500)).await;
    let errs = text(&mcp.call("errors", json!({"tabId": T})).await);
    let line = |needle: &str| errs.lines().find(|l| l.contains(needle)).unwrap_or_default().to_owned();
    check("errors: the 500 is grouped with the click that caused it", line("POST /api/fail → 500").contains("after click \"Pagar\" (button)"), &errs);
    check("errors: the uncaught TypeError resolves through the source map", line("exception").contains("at src/checkout.ts:3:3"), &errs);
    check("errors: the slow call links to its click", line("GET /api/slow took").contains("Buscar (lento)"), &errs);
    check("errors: the broken image", errs.contains("<img> failed to load: /missing.png"), &errs);
    check("errors: the unhandled rejection", line("rejection").contains("boom-rejection-inbox"), &errs);
    check("errors: console.error", line("console").contains("order 1234 failed"), &errs);
    let id_of = |l: String| l.split_whitespace().next().unwrap_or_default().to_owned();
    let d = text(&mcp.call("error_detail", json!({"tabId": T, "id": id_of(line("POST /api/fail"))})).await);
    check("error_detail: redacted preview, Server-Timing, redacted Authorization", d.contains("card declined") && !d.contains("tok_live_SECRET") && d.contains("\"charge\"") && !d.contains("Bearer SECRET"), &d);
    let d = text(&mcp.call("error_detail", json!({"tabId": T, "id": id_of(line("exception"))})).await);
    check("error_detail: original source snippet", d.contains("return order.total.amount;") && d.contains("\"snippetStart\":2"), &d);
    let again = text(&mcp.call("errors", json!({"tabId": T, "sinceSeq": errs.split("nextSeq=").nth(1).and_then(|s| s.split_whitespace().next()).and_then(|n| n.parse::<u64>().ok()).unwrap_or(0)})).await);
    check("errors(sinceSeq) returns nothing new", again.contains("no new or recurring errors"), &again);
    let evs = events.lock().unwrap().clone();
    check("devtools:errors reached the app, with counts and the latest group", evs.iter().any(|e| e.contains("\"tabId\":\"panel-e2e\"") && e.contains("\"unseen\"") && e.contains("\"latest\"")), &format!("{evs:?}"));

    // Scope back to shared: the panel is no longer an agent's, but the inbox keeps working.
    let mut settings = astral_mcp::policy::Settings { enabled: true, ..Default::default() };
    settings.groups.evaluate = true;
    astral_desktop::devmcp::apply_settings(settings).await.expect("apply_settings");
    tokio::time::sleep(Duration::from_millis(500)).await;
    let wv = app.get_webview(&format!("astral-tab-{T}")).expect("panel webview");
    wv.eval("console.error('unshared-inbox-check'); fetch('/api/fail', {method: 'POST'})").expect("eval");
    tokio::time::sleep(Duration::from_secs(4)).await;
    let inbox = astral_desktop::devmcp::errors_of(T).expect("inbox");
    let msgs: Vec<&str> = inbox.groups.iter().map(|g| g.message.as_str()).collect();
    check("an unshared panel is still captured for the inbox", msgs.iter().any(|m| m.contains("unshared-inbox-check")), &format!("{msgs:?}"));
    let r = mcp.call("errors", json!({"tabId": T})).await;
    check("…but its inbox is not an agent's", r["isError"] == true, &r.to_string());

    // Developer mode off: no capture, nothing kept.
    astral_desktop::devmcp::apply_settings(astral_mcp::policy::Settings::default()).await.expect("apply_settings");
    tokio::time::sleep(Duration::from_millis(500)).await;
    let _ = wv.eval("console.error('after-off')");
    tokio::time::sleep(Duration::from_secs(3)).await;
    let inbox = astral_desktop::devmcp::errors_of(T).expect("inbox");
    check("Developer mode off keeps no errors", inbox.groups.is_empty(), &format!("{:?}", inbox.groups));
}

fn main() {
    // No gateway or Sentinel call of an example may leave this machine.
    astral_desktop::gateway_auth::keep_examples_offline();
    assert!(std::env::var_os("HOME").is_some(), "run with a scratch HOME");
    let settings_dir = dirs::data_dir().expect("a data directory under HOME").join("astral");
    std::fs::create_dir_all(&settings_dir).unwrap();
    std::fs::write(
        settings_dir.join("devmcp-settings.json"),
        r#"{"enabled":true,"scope":"browser","groups":{"evaluate":true,"script":true},"slowApiMs":300}"#,
    )
    .unwrap();

    tauri::Builder::default()
        .setup(|app| {
            astral_desktop::devmcp::init(app.handle());
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                // Give the socket a moment to come up.
                tokio::time::sleep(Duration::from_secs(1)).await;
                scenario(handle).await;
            });
            tauri::async_runtime::spawn(async {
                tokio::time::sleep(Duration::from_secs(360)).await;
                println!("FAIL timeout");
                astral_desktop::devmcp::shutdown();
                std::process::exit(1);
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error running the e2e app");
}
