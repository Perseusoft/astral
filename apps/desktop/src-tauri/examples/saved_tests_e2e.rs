//! End-to-end check of saved tests (#32) against a real WKWebView panel and
//! DevLab: a project folder with `.astral/config.json` declaring a
//! `{ "local": … }` credential for demo@devlab.test, `test_save` of a login
//! test that uses it by name, `test_run`, and proof that the password reached
//! the page and nothing else (MCP responses, the run folder, the audit log),
//! plus the origin rule (the same server under another origin is refused).
//!
//! Not a `cargo test`: it needs a window server and DevLab. It only logs in
//! and out (no reset, no account changes), so a shared DevLab is fine:
//!
//! ```text
//! cargo build -p astral-mcp
//! HOME=$(mktemp -d) ASTRAL_DEV_DIR=$(mktemp -d)/dev \
//!   SAVED_TESTS_E2E_URL=http://127.0.0.1:4555 SAVED_TESTS_E2E_BRIDGE=target/debug/astral-mcp \
//!   cargo run -p astral-desktop --example saved_tests_e2e
//! ```
//!
//! `HOME` is overridden so settings, the project list, the audit log and the
//! runs go to a scratch directory. One line per check; exits 1 on the first
//! failure.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

const TAB: &str = "panel-saved";
const PASSWORD: &str = "Demo1234!";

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
            let line = tokio::time::timeout(Duration::from_secs(150), self.lines.next_line()).await.expect("timeout").unwrap().expect("bridge closed");
            self.seen.push_str(&line);
            let v: Value = serde_json::from_str(&line).unwrap();
            if v["id"] == json!(self.id) && v.get("method").is_none() {
                return v;
            }
            if v["method"] == "notifications/progress" {
                println!("      · {}", v["params"]["message"].as_str().unwrap_or_default());
            }
        }
    }
    async fn call(&mut self, tool: &str, args: Value) -> Value {
        self.request("tools/call", json!({"name": tool, "arguments": args, "_meta": {"progressToken": format!("e2e-{}", self.id)}})).await["result"].clone()
    }
}

fn text(r: &Value) -> String {
    r["content"].as_array().map(|a| a.iter().filter_map(|c| c["text"].as_str()).collect::<Vec<_>>().join("\n")).unwrap_or_default()
}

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

fn contains_bytes(dir: &Path, needle: &str) -> bool {
    std::fs::read_dir(dir).into_iter().flatten().flatten().any(|e| {
        let p = e.path();
        if p.is_dir() {
            contains_bytes(&p, needle)
        } else {
            std::fs::read(&p).is_ok_and(|b| b.windows(needle.len()).any(|w| w == needle.as_bytes()))
        }
    })
}

/// A scratch project: a git repo (a `.git` folder) with the config, the
/// gitignored local secret, and nothing else.
fn make_project(home: &Path, base: &str) -> PathBuf {
    let root = home.join("devlab-project");
    std::fs::create_dir_all(root.join(".git")).unwrap();
    std::fs::create_dir_all(root.join(".astral")).unwrap();
    std::fs::write(root.join(".gitignore"), ".astral/secrets.local.json\n").unwrap();
    let cfg = json!({
        "project": "devlab",
        "envs": { "local": { "baseUrl": base } },
        "defaultEnv": "local",
        "credentials": { "devlab.demo": { "username": "demo@devlab.test", "password": { "local": "devlab.demo.password" } } }
    });
    std::fs::write(root.join(".astral/config.json"), serde_json::to_vec_pretty(&cfg).unwrap()).unwrap();
    std::fs::write(root.join(".astral/secrets.local.json"), json!({ "devlab.demo.password": PASSWORD }).to_string()).unwrap();
    root
}

#[allow(clippy::too_many_lines)] // one scenario, one check per line
async fn scenario(app: tauri::AppHandle, home: PathBuf) {
    let base = std::env::var("SAVED_TESTS_E2E_URL").unwrap_or_else(|_| "http://127.0.0.1:4555".into());
    let bridge = std::env::var("SAVED_TESTS_E2E_BRIDGE").expect("SAVED_TESTS_E2E_BRIDGE");
    let root = make_project(&home, &base);
    let data = dirs::data_dir().expect("a data directory under HOME").join("astral");
    std::fs::write(data.join("projects.json"), json!([{ "root": root.display().to_string(), "addedAt": 1 }]).to_string()).unwrap();

    astral_desktop::commands::browser::browser_tab_open(app.clone(), TAB.into(), Some(format!("{base}/")), 0.0, 40.0, 1000.0, 760.0, None)
        .await
        .expect("browser_tab_open");
    tokio::time::sleep(Duration::from_secs(3)).await;

    let mut child = tokio::process::Command::new(&bridge).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().expect("bridge");
    let mut mcp = Mcp { stdin: child.stdin.take().unwrap(), lines: BufReader::new(child.stdout.take().unwrap()).lines(), id: 0, seen: String::new() };
    let init = mcp.request("initialize", json!({"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "saved-tests-e2e", "version": "1"}})).await;
    check("initialize", init["result"]["serverInfo"]["name"] == "astral", &init.to_string());
    mcp.stdin.write_all(b"{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}\n").await.unwrap();
    let list = mcp.request("tools/list", json!({})).await.to_string();
    check("tools/list has the saved-test tools", ["test_save", "test_run", "test_open_in_astral", "astral_project_info"].iter().all(|t| list.contains(&format!("\"{t}\""))), &list);

    let info = mcp.call("astral_project_info", json!({})).await;
    check("astral_project_info: env and credential by name", text(&info).contains("credential devlab.demo: username, password") && !text(&info).contains("(not set)"), &text(&info));

    let script = r"return await astral.test('Login demo with a credential', async () => {
  await astral.step('Open the login page', async () => {
    await astral.navigate({url: astral.url('/login')});
    if ((await astral.find({role: 'button', name: 'Sign out'})).count) await astral.click({locator: {role: 'button', name: 'Sign out'}});
    await astral.expect.visible({role: 'heading', name: 'Sign in'});
  });
  await astral.step('Sign in as devlab.demo', async () => {
    await astral.fill({locator: {role: 'textbox', name: 'Email'}, credential: 'devlab.demo', field: 'username'});
    const r = await astral.fill({locator: {role: 'textbox', name: 'Password', exact: true}, credential: 'devlab.demo'});
    if (!r.masked) throw new Error('expected a masked result');
    await astral.click({locator: {role: 'button', name: 'Sign in'}});
    await astral.expect.url(/\/account$/, {timeoutMs: 8000});
    await astral.expect.text('Hi, Demo User');
    await astral.expect.request({urlContains: '/api/auth/login', method: 'POST', status: 200});
  });
}, {record: 'actions'});";
    let saved = mcp.call("test_save", json!({"name": "Login demo with a credential", "script": script, "ticket": "Perseusoft/astral#32", "replace": true})).await;
    let s: Value = serde_json::from_str(&text(&saved)).unwrap_or(Value::Null);
    let id = s["id"].as_str().unwrap_or_default().to_owned();
    check("test_save wrote .astral/tests/<id>.astral.js", !id.is_empty() && root.join(format!(".astral/tests/{id}.astral.js")).exists(), &text(&saved));

    let r = mcp.call("test_run", json!({"id": id, "tabId": TAB, "timeoutMs": 90_000})).await;
    let v = body(&r);
    let run = v["testRuns"][0].clone();
    check("test_run passed", run["status"] == "passed", &v.to_string());
    check("the run is linked to the test and the ticket", run["testId"] == id.as_str() && run["ticket"] == "Perseusoft/astral#32", &run.to_string());
    let dir = PathBuf::from(run["dir"].as_str().unwrap_or_default());
    let report: Value = serde_json::from_slice(&std::fs::read(dir.join("report.json")).unwrap_or_default()).unwrap_or(Value::Null);
    let typed: Vec<Value> = report["steps"].as_array().into_iter().flatten().flat_map(|s| s["actions"].as_array().cloned().unwrap_or_default()).filter(|a| a["tool"] == "type").collect();
    check("the report shows the username and masks the password", typed.iter().any(|a| a["detail"] == "demo@devlab.test") && typed.iter().any(|a| a["detail"] == "••••••"), &format!("{typed:?}"));
    check("the password is nowhere in the run folder", !contains_bytes(&dir, PASSWORD), &dir.display().to_string());
    let leak = mcp.seen.find(PASSWORD).map(|i| mcp.seen[i.saturating_sub(300)..(i + 100).min(mcp.seen.len())].to_owned()).unwrap_or_default();
    check("the password is in nothing the agent received", !mcp.seen.contains(PASSWORD), &leak);
    let audit = std::fs::read_to_string(data.join("devmcp-audit.log")).unwrap_or_default();
    check("the password is not in the audit log", !audit.is_empty() && !audit.contains(PASSWORD), "");
    println!("      report: {}", dir.join("report.html").display());

    // The same server under another origin: refused, nothing typed.
    let other = base.replace("127.0.0.1", "localhost");
    let code = format!("await astral.navigate({{url: '{other}/login'}}); return await astral.fill({{locator: {{role: 'textbox', name: 'Password', exact: true}}, credential: 'devlab.demo'}});");
    let r = mcp.call("run_script", json!({"code": code, "tabId": TAB, "timeoutMs": 30_000})).await;
    check("another origin is refused", text(&r).contains("refused") && text(&r).contains("only typed on"), &text(&r));

    let o = mcp.call("test_open_in_astral", json!({"id": id})).await;
    check("test_open_in_astral asks Astral to show it, without running it", text(&o).contains("presses ▶ Play"), &text(&o));
    let l = mcp.call("test_list", json!({"ticket": "#32"})).await;
    check("test_list by ticket", text(&l).contains(&id), &text(&l));

    let _ = child.kill().await;
    std::process::exit(0);
}

fn main() {
    // No gateway or Sentinel call of an example may leave this machine.
    astral_desktop::gateway_auth::keep_examples_offline();
    let home = PathBuf::from(std::env::var("HOME").expect("HOME"));
    let settings_dir = dirs::data_dir().expect("a data directory under HOME").join("astral");
    std::fs::create_dir_all(&settings_dir).unwrap();
    std::fs::write(settings_dir.join("devmcp-settings.json"), r#"{"enabled":true,"scope":"browser","groups":{"script":true}}"#).unwrap();

    tauri::Builder::default()
        .setup(move |app| {
            astral_desktop::devmcp::init(app.handle());
            let handle = app.handle().clone();
            let home = home.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_secs(1)).await;
                scenario(handle, home).await;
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
