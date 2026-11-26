//! End-to-end check of `astral.fetch` (#138) and `type`/`fill` with `fromEval`
//! (#139) against a real tab webview and DevLab, over MCP (the bridge binary).
//!
//! `astral.fetch`: a same-origin request goes out with the tab's session (DevLab
//! sees the session cookie), shows up in `network_requests` with its bodies
//! redacted, comes back to the script redacted, and is refused for another
//! origin, a credential header and a method outside the list; a redirect is not
//! followed. `fromEval`: a value computed in the page is typed into a field
//! (native input) without appearing in a tool result, the run's report folder
//! or the audit log; a value copied from a password field is refused.
//!
//! Needs a window server (Xvfb on Linux) and DevLab on a free port:
//!
//! ```text
//! node tools/devlab/server.mjs --port 4571 &
//! cargo build -p astral-mcp
//! cargo build -p astral-desktop --example script_io_e2e
//! HOME=$(mktemp -d) ASTRAL_DEV_DIR=$(mktemp -d /tmp/ae2e.XXXXXX)/dev \
//!   SCRIPT_IO_E2E_URL=http://127.0.0.1:4571 SCRIPT_IO_E2E_BRIDGE=$PWD/target/debug/astral-mcp \
//!   target/debug/examples/script_io_e2e
//! ```
//!
//! `HOME` is overridden so the settings file and audit log go to a scratch
//! directory. Prints one line per check; exits 1 on the first failure.

use std::path::Path;
use std::process::Stdio;
use std::time::Duration;

use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

const TAB: &str = "panel-io";

struct Mcp {
    stdin: tokio::process::ChildStdin,
    lines: tokio::io::Lines<BufReader<tokio::process::ChildStdout>>,
    id: u64,
    /// Every line the agent side received, for the leak checks.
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
    async fn notify(&mut self, method: &str) {
        let msg = json!({"jsonrpc": "2.0", "method": method});
        self.stdin.write_all(format!("{msg}\n").as_bytes()).await.unwrap();
    }
    async fn call(&mut self, tool: &str, args: Value) -> Value {
        self.request("tools/call", json!({"name": tool, "arguments": args})).await["result"].clone()
    }
    /// A `run_script` on the panel: the whole result text.
    async fn script(&mut self, code: &str) -> String {
        text(&self.call("run_script", json!({"code": code, "tabId": TAB, "timeoutMs": 60000})).await)
    }
    /// The `result` of a script that returned a value.
    async fn script_value(&mut self, code: &str) -> Value {
        body(&self.call("run_script", json!({"code": code, "tabId": TAB, "timeoutMs": 60000})).await)["result"].clone()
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

fn check(name: &str, ok: bool, detail: &str) {
    println!("{} {name}{}", if ok { "PASS" } else { "FAIL" }, if ok { String::new() } else { format!(": {detail}") });
    if !ok {
        std::process::exit(1);
    }
}

fn all_text(dir: &Path) -> String {
    let mut out = String::new();
    for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let p = e.path();
        if p.is_dir() {
            out.push_str(&all_text(&p));
        } else {
            out.push_str(&String::from_utf8_lossy(&std::fs::read(&p).unwrap_or_default()));
        }
    }
    out
}

#[allow(clippy::too_many_lines)] // a script of checks
async fn scenario(app: tauri::AppHandle) {
    let base = std::env::var("SCRIPT_IO_E2E_URL").expect("SCRIPT_IO_E2E_URL");
    let bridge = std::env::var("SCRIPT_IO_E2E_BRIDGE").expect("SCRIPT_IO_E2E_BRIDGE");
    let other_origin = base.replace("127.0.0.1", "localhost");
    let data = dirs::data_dir().expect("data dir").join("astral");

    astral_desktop::commands::browser::browser_tab_open(app.clone(), TAB.into(), Some(format!("{base}/")), 0.0, 40.0, 900.0, 700.0, None).await.expect("browser_tab_open");
    tokio::time::sleep(Duration::from_secs(3)).await;

    let mut child = tokio::process::Command::new(&bridge).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().expect("bridge");
    let mut mcp = Mcp { stdin: child.stdin.take().unwrap(), lines: BufReader::new(child.stdout.take().unwrap()).lines(), id: 0, seen: String::new() };
    let init = mcp.request("initialize", json!({"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "script-io-e2e", "version": "1"}})).await;
    check("initialize through the real bridge and socket", init["result"]["serverInfo"]["name"] == "astral", &init.to_string());
    mcp.notify("notifications/initialized").await;
    let list = mcp.request("tools/list", json!({})).await.to_string();
    check("tools/list has page_fetch", list.contains("\"page_fetch\""), &list);

    // ── astral.fetch ──
    // A webview's cookie jar outlives HOME: start signed out, whatever an earlier run left.
    let _ = mcp.script("return await astral.fetch('/api/logout', {method: 'POST'});").await;
    let v = mcp.script_value("const r = await astral.fetch('/api/me'); return {status: r.status, body: r.body};").await;
    check("fetch before signing in: the server sees no session", v["status"] == 200 && v["body"].as_str().is_some_and(|b| b.contains("\"loggedIn\":false")), &v.to_string());

    let v = mcp
        .script_value(
            "const r = await astral.fetch('/api/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({user: 'demo', password: 'demo'})}); return {status: r.status, body: r.body, headers: r.headers};",
        )
        .await;
    let login_body = v["body"].as_str().unwrap_or_default().to_owned();
    check("POST /api/login works from the page", v["status"] == 200 && login_body.contains("\"ok\":true"), &v.to_string());
    check("the token in the response body is redacted for the script", !login_body.contains("fake-token-") && login_body.contains("[redacted]"), &login_body);
    check("Set-Cookie never reaches the script", !v["headers"].to_string().contains("devlab_session="), &v.to_string());

    let v = mcp.script_value("const r = await astral.fetch('/api/me'); return {status: r.status, body: r.body};").await;
    check(
        "the next fetch carries the tab's session (the server saw its cookie)",
        v["body"].as_str().is_some_and(|b| b.contains("\"loggedIn\":true") && b.contains("devlab_session")),
        &v.to_string(),
    );

    // Bodies come as JSON strings inside the entries: unescape the quotes to read them.
    let net = text(&mcp.call("network_requests", json!({"tabId": TAB, "urlContains": "/api/", "includeBodies": true})).await).replace("\\\"", "\"");
    check("the requests are in the Network log like any request", net.contains("/api/login") && net.contains("/api/me") && net.contains("\"method\":\"POST\""), &net);
    check("…with their bodies", net.contains("\"loggedIn\":true") && net.contains("\"user\":\"demo\""), &net);
    check("…redacted: no token and no password in the log", !net.contains("fake-token-") && !net.contains("\"password\":\"demo\"") && net.contains("\"password\":\"[redacted]\""), &net);

    // Refusals: nothing is sent.
    let before = text(&mcp.call("network_requests", json!({"tabId": TAB, "limit": 500})).await).matches("\"seq\"").count();
    for (what, code, why) in [
        ("another origin (same port, another host name)", format!("return await astral.fetch('{other_origin}/api/me');"), "only reaches the tab's own origin"),
        ("an absolute URL on another site", "return await astral.fetch('https://example.com/');".to_owned(), "only reaches the tab's own origin"),
        ("an Authorization header", "return await astral.fetch('/api/me', {headers: {Authorization: 'Bearer abc'}});".to_owned(), "never sets the authorization header"),
        ("a Cookie header", "return await astral.fetch('/api/me', {headers: {Cookie: 'a=b'}});".to_owned(), "never sets the cookie header"),
        ("a method outside the list", "return await astral.fetch('/api/me', {method: 'TRACE'});".to_owned(), "is not one of"),
    ] {
        let t = mcp.script(&code).await;
        check(&format!("refused before sending: {what}"), t.contains(why), &t);
    }
    let after = text(&mcp.call("network_requests", json!({"tabId": TAB, "limit": 500})).await).matches("\"seq\"").count();
    check("the refused requests left no trace in the Network log", before == after, &format!("{before} -> {after}"));

    // ── fromEval ── (the sign-in form is only shown to a signed-out page)
    let _ = mcp.script("return await astral.fetch('/api/logout', {method: 'POST'});").await;
    let r = mcp.call("navigate", json!({"tabId": TAB, "url": format!("{base}/")})).await;
    check("navigate back to the sign-in page", r["isError"] != true, &r.to_string());
    let raw = text(&mcp.call("evaluate", json!({"tabId": TAB, "expression": "document.title + '-9X'"})).await);
    let start = raw.find(">>>\n").map_or(0, |i| i + 4);
    let end = raw.rfind("\n<<<END").unwrap_or(raw.len());
    let value: String = serde_json::from_str(&raw[start..end]).unwrap_or_default();
    check("the expression's value is known to this harness only", value.len() > 4, &raw);
    // From here the harness reads nothing that would echo the value: what it receives is what an agent would.
    mcp.seen.clear();
    let t = mcp.script("return await astral.fill({locator: {role: 'textbox', name: 'Username'}, fromEval: \"document.title + '-9X'\"});").await;
    check("fromEval types a value computed in the page", t.contains("\"typed\":true") && t.contains("\"masked\":true"), &t);
    check("…the result does not carry it", !t.contains(&value), &t.replace(&value, "<value>"));

    // A password never moves through fromEval: the direct copy is refused.
    let _ = mcp.call("evaluate", json!({"tabId": TAB, "expression": "document.getElementById('login-pass').value = 'pw-copy-77Qz'; 1"})).await;
    let t = mcp.script("return await astral.fill({locator: {role: 'textbox', name: 'Username'}, fromEval: \"document.getElementById('login-pass').value\"});").await;
    check("a value copied from a password field is refused", t.contains("password field") && !t.contains("pw-copy-77Qz"), &t);
    let _ = mcp.call("evaluate", json!({"tabId": TAB, "expression": "document.getElementById('login-pass').value = ''; 1"})).await;

    // Inside a test run: the report masks it, and the fetch is a step.
    let code = "return await astral.test('Script io', async () => { await astral.step('Move a value', async () => { \
        await astral.fetch('/api/me?access_token=zzzz-query-token-1234567890'); \
        await astral.fill({locator: {role: 'textbox', name: 'Username'}, fromEval: \"document.title + '-9X'\"}); }); }, {record: 'actions'});";
    let run = mcp.script_value(code).await;
    check("the test run passes", run["status"] == "passed", &run.to_string());
    let dir = std::path::PathBuf::from(run["dir"].as_str().unwrap_or_default());
    let report: Value = serde_json::from_slice(&std::fs::read(dir.join("report.json")).unwrap_or_default()).unwrap_or(Value::Null);
    let actions = report["steps"][0]["actions"].to_string();
    check("the fetch is an action of the step, its query redacted", actions.contains("page_fetch") && !actions.contains("zzzz-query-token"), &actions);
    check("the fill shows a mask", actions.contains("••••••"), &actions);
    check("the value is not in the run folder", !all_text(&dir).contains(&value), "found in the report folder");
    check("the value is not in anything the agent received", !mcp.seen.contains(&value), "found in the MCP traffic");
    let audit = std::fs::read_to_string(data.join("devmcp-audit.log")).unwrap_or_default();
    check("the audit log has the calls and not the value", audit.contains("page_fetch") && !audit.contains(&value), &audit);

    // Only now does the harness look at the page itself, as any agent may.
    let typed = text(&mcp.call("evaluate", json!({"tabId": TAB, "expression": "document.getElementById('login-user').value"})).await);
    check("the field holds the value the page computed", typed.contains(&value), &typed);

    // A redirect is reported, never followed (last: it signs the demo user out).
    let v = mcp.script_value("const r = await astral.fetch('/logout'); return {status: r.status, redirected: r.redirected === true, hasBody: 'body' in r};").await;
    check("a redirect is reported and not followed", v["redirected"] == true && v["hasBody"] == false, &v.to_string());

    drop(mcp);
    let _ = child.kill().await;
    println!("ALL PASS");
    astral_desktop::devmcp::shutdown();
    app.exit(0);
}

fn main() {
    // No gateway or Sentinel call of an example may leave this machine.
    astral_desktop::gateway_auth::keep_examples_offline();
    assert!(std::env::var_os("HOME").is_some(), "run with a scratch HOME");
    let settings_dir = dirs::data_dir().expect("a data directory under HOME").join("astral");
    std::fs::create_dir_all(&settings_dir).unwrap();
    std::fs::write(settings_dir.join("devmcp-settings.json"), r#"{"enabled":true,"scope":"browser","groups":{"evaluate":true,"fetch":true,"script":true},"slowApiMs":1500}"#).unwrap();

    tauri::Builder::default()
        .setup(|app| {
            astral_desktop::devmcp::init(app.handle());
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_secs(1)).await;
                scenario(handle).await;
            });
            tauri::async_runtime::spawn(async {
                tokio::time::sleep(Duration::from_secs(240)).await;
                println!("FAIL timeout");
                astral_desktop::devmcp::shutdown();
                std::process::exit(1);
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error running the e2e app");
}
