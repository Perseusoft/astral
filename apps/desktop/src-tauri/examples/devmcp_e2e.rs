//! End-to-end check of Developer mode against a real WKWebView panel.
//!
//! Not a `cargo test`: it needs a window server and a local HTTP server, so it
//! is run by hand (macOS):
//!
//! ```text
//! python3 crates/astral-mcp/tests/fixtures/server.py 18765 &   # the test page, on 18765 and (cross-origin) 18766
//! cargo build -p astral-mcp
//! HOME=$(mktemp -d) ASTRAL_DEV_DIR=$(mktemp -d)/dev \
//!   DEVMCP_E2E_PORT=18765 DEVMCP_E2E_BRIDGE=target/debug/astral-mcp \
//!   cargo run -p astral-desktop --example devmcp_e2e
//! ```
//!
//! `HOME` is overridden so the settings file and audit log go to a scratch
//! directory, never the user's. The example writes settings (enabled, scope
//! `browser`, evaluate on), opens a panel through the real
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

    let snap = text(&mcp.call("snapshot", json!({"tabId": "panel-e2e"})).await);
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
    check("wait_for networkIdle", idle.contains("\"met\": true"), &idle);

    let net = text(&mcp.call("network_requests", json!({"tabId": "panel-e2e", "includeBodies": true})).await);
    check("network_requests: fetch + XHR captured", net.contains("data.json?x=1") && net.contains("\"xhr\""), &net);
    check("network_requests: credentials redacted", !net.contains("Bearer SECRET") && net.contains("[redacted]"), &net);
    check("network_requests: API calls carry resource timing", net.contains("\"ttfb\""), &net);
    check("network_requests: cross-origin timing reported as withheld", net.contains("\"detailed\": false"), &net);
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

    drop(mcp);
    let _ = child.kill().await;
    println!("ALL PASS");
    astral_desktop::devmcp::shutdown();
    app.exit(0);
}

fn main() {
    let dir = std::env::var("HOME").expect("HOME");
    let settings_dir = std::path::Path::new(&dir).join("Library/Application Support/astral");
    std::fs::create_dir_all(&settings_dir).unwrap();
    std::fs::write(
        settings_dir.join("devmcp-settings.json"),
        r#"{"enabled":true,"scope":"browser","groups":{"evaluate":true}}"#,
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
                tokio::time::sleep(Duration::from_secs(120)).await;
                println!("FAIL timeout");
                astral_desktop::devmcp::shutdown();
                std::process::exit(1);
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error running the e2e app");
}
