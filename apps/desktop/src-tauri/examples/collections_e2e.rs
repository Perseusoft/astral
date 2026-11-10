//! End-to-end check of collections, protected envs and run history (#36)
//! against real WKWebView panels and DevLab, over MCP (the bridge binary):
//!
//! * a project with two envs on two origins of the same DevLab: `local`
//!   (`127.0.0.1`) and `prod` (`localhost`, `"protected": true`), and a
//!   collection `smoke` of a readOnly test and a test that is not;
//! * `collection_run` on `local` runs both in order in one tab and writes a
//!   collection report linking each test's report;
//! * on `prod` a readOnly test counts only once a person approved it (the
//!   approval store, outside the project; MCP cannot approve). The example
//!   plays that person through `astral_mcp::approvals`, the same store file
//!   the app reads under this `HOME`: before the approval the test is listed
//!   as not approved and refused on `prod`; after it, it runs; re-saving it
//!   over MCP drops the approval. The non-readOnly test is skipped with the
//!   refusal, and `test_run` of it is refused — also through a bare URL on
//!   prod's origin;
//! * `test_history` lists the runs per env; an unknown test id in a
//!   collection is an error.
//!
//! Not a `cargo test`: it needs a window server and DevLab. Read-only
//! against DevLab (it only opens the login page):
//!
//! ```text
//! cargo build -p astral-mcp
//! HOME=$(mktemp -d) ASTRAL_DEV_DIR=$(mktemp -d)/dev \
//!   SAVED_TESTS_E2E_URL=http://127.0.0.1:4555 SAVED_TESTS_E2E_BRIDGE=target/debug/astral-mcp \
//!   cargo run -p astral-desktop --example collections_e2e
//! ```
//!
//! Tabs an agent opens are normally created by the UI; here the example
//! answers `devmcp:open-tab-request` itself.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use serde_json::{json, Value};
use tauri::Listener as _;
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
            let line = tokio::time::timeout(Duration::from_secs(200), self.lines.next_line()).await.expect("timeout").unwrap().expect("bridge closed");
            let v: Value = serde_json::from_str(&line).unwrap();
            if v["id"] == json!(self.id) && v.get("method").is_none() {
                return v;
            }
        }
    }
    async fn call(&mut self, tool: &str, args: Value) -> Value {
        self.request("tools/call", json!({"name": tool, "arguments": args})).await["result"].clone()
    }
}

fn text(r: &Value) -> String {
    r["content"].as_array().map(|a| a.iter().filter_map(|c| c["text"].as_str()).collect::<Vec<_>>().join("\n")).unwrap_or_default()
}

/// The JSON inside an untrusted-content wrapper.
fn data(r: &Value) -> Value {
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

/// The approval store the app reads under this `HOME` (`devmcp::saved_tests::approval_store`).
fn store() -> astral_mcp::approvals::ApprovalStore {
    astral_mcp::approvals::ApprovalStore::new(dirs::data_dir().expect("a data directory under HOME").join("astral").join(astral_mcp::approvals::STORE_FILE))
}

/// What a person does in the Tests panel: approve the test as it is now.
fn approve_as_person(root: &Path, id: &str) {
    let t = astral_mcp::saved::read(&astral_mcp::saved::project_tests_dir(root), id).expect("the saved test");
    store().approve(Some(root), id, &astral_mcp::approvals::content_hash(&t)).expect("write the approval");
}

fn make_project(home: &Path, base: &str) -> PathBuf {
    let root = home.join("devlab-collections");
    std::fs::create_dir_all(root.join(".git")).unwrap();
    std::fs::create_dir_all(root.join(".astral")).unwrap();
    let prod = base.replace("127.0.0.1", "localhost");
    let cfg = json!({
        "project": "devlab",
        "envs": { "local": { "baseUrl": base }, "prod": { "baseUrl": prod, "protected": true } },
        "defaultEnv": "local",
    });
    std::fs::write(root.join(".astral/config.json"), serde_json::to_vec_pretty(&cfg).unwrap()).unwrap();
    root
}

fn set_collections(root: &Path, collections: &Value) {
    let p = root.join(".astral/config.json");
    let mut cfg: Value = serde_json::from_slice(&std::fs::read(&p).unwrap()).unwrap();
    cfg["collections"] = collections.clone();
    std::fs::write(&p, serde_json::to_vec_pretty(&cfg).unwrap()).unwrap();
}

const OPEN_LOGIN: &str = r"return await astral.test('Login page loads', async () => {
  await astral.step('Open the login page', async () => {
    await astral.navigate({url: astral.url('/login')});
    await astral.expect.visible({role: 'heading', name: 'Sign in'});
  });
});";

#[allow(clippy::too_many_lines)] // one scenario, one check per line
async fn scenario(home: PathBuf) {
    let base = std::env::var("SAVED_TESTS_E2E_URL").unwrap_or_else(|_| "http://127.0.0.1:4555".into());
    let bridge = std::env::var("SAVED_TESTS_E2E_BRIDGE").expect("SAVED_TESTS_E2E_BRIDGE");
    let root = make_project(&home, &base);
    let data_dir = dirs::data_dir().expect("a data directory under HOME").join("astral");
    std::fs::write(data_dir.join("projects.json"), json!([{ "root": root.display().to_string(), "addedAt": 1 }]).to_string()).unwrap();

    let mut child = tokio::process::Command::new(&bridge).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().expect("bridge");
    let mut mcp = Mcp { stdin: child.stdin.take().unwrap(), lines: BufReader::new(child.stdout.take().unwrap()).lines(), id: 0 };
    let init = mcp.request("initialize", json!({"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "collections-e2e", "version": "1"}})).await;
    check("initialize", init["result"]["serverInfo"]["name"] == "astral", &init.to_string());
    mcp.stdin.write_all(b"{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}\n").await.unwrap();
    let list = mcp.request("tools/list", json!({})).await.to_string();
    check("tools/list has the collection tools", ["collections_list", "collection_run", "test_history"].iter().all(|t| list.contains(&format!("\"{t}\""))), &list);

    let s = mcp.call("test_save", json!({"name": "Login page loads", "script": OPEN_LOGIN, "readOnly": true, "replace": true})).await;
    check("test_save with readOnly", text(&s).contains("\"readOnly\": true") || text(&s).contains("\"readOnly\":true"), &text(&s));
    let s = mcp.call("test_save", json!({"name": "Login page writes", "script": OPEN_LOGIN, "replace": true})).await;
    check("test_save without readOnly", text(&s).contains("login-page-writes"), &text(&s));
    let header = std::fs::read_to_string(root.join(".astral/tests/login-page-loads.astral.js")).unwrap_or_default();
    check("the header says readOnly", header.lines().next().unwrap_or_default().contains("\"readOnly\":true"), &header);

    set_collections(&root, &json!({ "smoke": { "name": "Smoke", "tests": ["login-page-loads", "login-page-writes"] }, "broken": { "name": "Broken", "tests": ["nope"] } }));
    let l = mcp.call("collections_list", json!({})).await;
    check("collections_list shows order, missing ids and protected envs; an unapproved readOnly test is not marked", {
        let t = text(&l);
        t.contains("smoke «Smoke»: login-page-loads → login-page-writes") && t.contains("nope [missing]") && t.contains("env prod (protected") && !t.contains("[readOnly]")
    }, &text(&l));
    let r = mcp.call("collection_run", json!({"id": "smoke"})).await;
    check("an unknown test id in any collection is an error", r["isError"] == true && text(&r).contains("no saved test nope"), &text(&r));
    set_collections(&root, &json!({ "smoke": { "name": "Smoke", "tests": ["login-page-loads", "login-page-writes"] } }));

    let r = mcp.call("collection_run", json!({"id": "smoke"})).await;
    let d = data(&r);
    check("collection_run on local: both pass, in order", d["status"] == "passed" && d["passed"] == 2 && d["skipped"] == 0 && d["perTest"][0]["id"] == "login-page-loads" && d["perTest"][1]["id"] == "login-page-writes", &format!("{}\n{d}", text(&r)));
    check("the tests share one tab", d["tabId"].is_string(), &d.to_string());
    let html_path = PathBuf::from(d["reportHtml"].as_str().unwrap_or_default());
    let html = std::fs::read_to_string(&html_path).unwrap_or_default();
    let first_run = d["perTest"][0]["runId"].as_str().unwrap_or_default().to_owned();
    check("the collection report links each test's report", !first_run.is_empty() && html.contains(&format!("../../test-runs/{first_run}/report.html")) && html.contains("lang=\"en\""), &html_path.display().to_string());
    let linked = html_path.parent().unwrap().join(format!("../../test-runs/{first_run}/report.html"));
    check("the linked test report exists", linked.is_file(), &linked.display().to_string());
    check("each test has its report path", d["perTest"].as_array().is_some_and(|a| a.iter().all(|t| t["reportPath"].as_str().is_some_and(|p| Path::new(p).is_file()))), &d.to_string());
    println!("      report: {}", html_path.display());

    // The readOnly flag the agent saved is only a claim: nobody approved it yet.
    let r = mcp.call("test_run", json!({"id": "login-page-loads", "env": "prod"})).await;
    check("before approval the readOnly test is refused on the protected env", r["isError"] == true && text(&r).contains("marked readOnly but has no current approval"), &text(&r));
    let r = mcp.call("collection_run", json!({"id": "smoke", "env": "prod"})).await;
    check(
        "before approval the collection has nothing to run and says why",
        r["isError"] == true && text(&r).contains("nothing to run") && text(&r).contains("marked readOnly but has no current approval"),
        &text(&r),
    );

    approve_as_person(&root, "login-page-loads");
    let l = mcp.call("collections_list", json!({})).await;
    check("after approval collections_list marks the test readOnly", text(&l).contains("smoke «Smoke»: login-page-loads [readOnly] → login-page-writes"), &text(&l));
    let r = mcp.call("collection_run", json!({"id": "smoke", "env": "prod"})).await;
    let d = data(&r);
    check(
        "on the protected env the approved readOnly test runs and the other is skipped",
        d["protected"] == true && d["passed"] == 1 && d["skipped"] == 1 && d["perTest"][1]["status"] == "skipped" && d["perTest"][1]["reason"].as_str().is_some_and(|w| w.contains("not marked readOnly")),
        &format!("{}\n{d}", text(&r)),
    );
    let r = mcp.call("test_run", json!({"id": "login-page-writes", "env": "prod"})).await;
    check("test_run of a non-readOnly test on a protected env is refused", r["isError"] == true && text(&r).contains("is protected"), &text(&r));
    let prod_url = base.replace("127.0.0.1", "localhost");
    let r = mcp.call("test_run", json!({"id": "login-page-writes", "env": prod_url})).await;
    check("…and through a bare URL on the protected origin", r["isError"] == true && text(&r).contains("is protected"), &text(&r));
    let r = mcp.call("test_run", json!({"id": "login-page-loads", "env": "prod"})).await;
    check("test_run of the readOnly test on the protected env runs", text(&r).contains("\"status\": \"passed\"") || text(&r).contains("\"status\":\"passed\""), &text(&r));

    let h = mcp.call("test_history", json!({"id": "login-page-loads"})).await;
    let lines: Vec<String> = text(&h).lines().filter(|l| l.contains(" UTC ")).map(str::to_owned).collect();
    check("test_history lists every replay, newest first", lines.len() == 3 && lines[0].contains("passed env prod") && lines.iter().all(|l| l.contains("passed")), &text(&h));
    let h = mcp.call("test_history", json!({"id": "login-page-writes", "env": "local"})).await;
    let lines: Vec<String> = text(&h).lines().filter(|l| l.contains(" UTC ")).map(str::to_owned).collect();
    check("test_history per env", lines.len() == 1 && lines[0].contains("(collection col-"), &text(&h));
    check("the history file is in the data folder", data_dir.join("test-history.jsonl").is_file(), "");

    // Saving over MCP changes the content: the approval no longer matches.
    let s = mcp.call("test_save", json!({"name": "Login page loads", "script": OPEN_LOGIN, "readOnly": true, "replace": true})).await;
    check("re-saving the test over MCP", text(&s).contains("login-page-loads"), &text(&s));
    let l = mcp.call("collections_list", json!({})).await;
    check("after a re-save the test is no longer marked readOnly", !text(&l).contains("[readOnly]"), &text(&l));
    let r = mcp.call("test_run", json!({"id": "login-page-loads", "env": "prod"})).await;
    check("after a re-save it is refused on the protected env again", r["isError"] == true && text(&r).contains("marked readOnly but has no current approval"), &text(&r));

    let _ = child.kill().await;
    std::process::exit(0);
}

fn main() {
    // No gateway or Sentinel call of an example may leave this machine.
    astral_desktop::gateway_auth::keep_examples_offline();
    let home = PathBuf::from(std::env::var("HOME").expect("HOME"));
    let settings_dir = dirs::data_dir().expect("a data directory under HOME").join("astral");
    std::fs::create_dir_all(&settings_dir).unwrap();
    std::fs::write(settings_dir.join("devmcp-settings.json"), r#"{"enabled":true,"scope":"browser","groups":{"script":true,"tests":true}}"#).unwrap();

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
            let home = home.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_secs(1)).await;
                scenario(home).await;
            });
            tauri::async_runtime::spawn(async {
                tokio::time::sleep(Duration::from_secs(400)).await;
                println!("FAIL timeout");
                astral_desktop::devmcp::shutdown();
                std::process::exit(1);
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error running the e2e app");
}
