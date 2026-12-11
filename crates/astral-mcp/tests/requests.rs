//! Saved API requests (#173) through the real bridge, socket and rmcp server,
//! against a fake host whose `http_request` echoes what it was sent: the five
//! tools, `astral.request` in a script, the protected-env confirmation, the
//! group switch and that no secret value reaches any output.
#![cfg(unix)]

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use astral_mcp::bridge;
use astral_mcp::hub::DevHub;
use astral_mcp::policy::{Groups, Settings, TabKind};
use astral_mcp::requests::plan::{ConfirmNotice, HttpRequest, HttpResponse, HttpSample, Timings};
use astral_mcp::server::{Activity, ClientEvent, Host, McpServer, NavAction, TabInfo, TabProfile};
use astral_mcp::transport::DevPaths;
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, DuplexStream, Lines};
use url::Url;

/// A fake value, only for these tests.
const SECRET: &str = "fake-token-requests-test-5513";
const BASE: &str = "http://127.0.0.1:4561";
const GUARDED: &str = "http://127.0.0.1:4562";

struct Fake {
    hub: DevHub,
    settings: Mutex<Settings>,
    root: PathBuf,
    runs: PathBuf,
    /// What `confirm_request` answers.
    confirm: AtomicBool,
    confirms: Mutex<Vec<ConfirmNotice>>,
    sent: Mutex<Vec<(String, String, Vec<(String, String)>)>>,
}

impl Host for Fake {
    fn settings(&self) -> Settings {
        *self.settings.lock().unwrap()
    }
    fn hub(&self) -> &DevHub {
        &self.hub
    }
    async fn list_tabs(&self) -> Vec<TabInfo> {
        vec![TabInfo { id: "p1".into(), title: "Fake".into(), url: "https://fake.test/".into(), kind: TabKind::Browser, shared: true, active: true, profile: TabProfile::Default, window: "main".into() }]
    }
    async fn call_isolated(&self, _tab: &str, _op: &str, _args: String, _timeout: Duration) -> Result<String, String> {
        Ok(json!({"ok": true, "value": {}}).to_string())
    }
    async fn drain_page(&self, _tab: &str) -> Result<Option<String>, String> {
        Ok(None)
    }
    async fn navigate(&self, _tab: &str, _action: NavAction) -> Result<(), String> {
        Ok(())
    }
    async fn open_tab(&self, _url: Url) -> Result<String, String> {
        Err("no".into())
    }
    async fn screenshot(&self, _tab: &str, _full: bool) -> Result<Vec<u8>, String> {
        Err("no".into())
    }
    fn on_client(&self, _event: ClientEvent) {}
    fn on_activity(&self, _event: Activity) {}
    fn test_runs_dir(&self) -> Option<PathBuf> {
        Some(self.runs.join("test-runs"))
    }
    fn user_projects(&self) -> Vec<PathBuf> {
        vec![self.root.clone()]
    }
    fn secret_get(&self, _key: &str) -> Result<Option<String>, String> {
        Ok(Some(serde_json::to_string(&astral_mcp::project::KeychainEntry { v: SECRET.into(), origins: vec![BASE.into()] }).unwrap()))
    }
    async fn confirm_request(&self, notice: ConfirmNotice) -> bool {
        self.confirms.lock().unwrap().push(notice);
        self.confirm.load(Ordering::SeqCst)
    }
    /// Answers 201 with the Authorization header it was sent echoed in the
    /// body, as a careless server would.
    async fn http_request(&self, req: HttpRequest) -> Result<Vec<HttpSample>, String> {
        self.sent.lock().unwrap().push((req.method().to_owned(), req.url().to_string(), req.headers().to_vec()));
        let auth = req.headers().iter().find(|(k, _)| k.eq_ignore_ascii_case("authorization")).map(|(_, v)| v.clone()).unwrap_or_default();
        let body = json!({"id": 7, "status": "pending", "echoedAuthorization": auth}).to_string();
        let one = HttpResponse {
            status: 201,
            headers: vec![("content-type".into(), "application/json".into())],
            size: body.len(),
            body: body.into_bytes(),
            timings: Timings { dns_ms: 1.0, ttfb_ms: 12.0, download_ms: 1.0, total_ms: 14.0 },
            ..HttpResponse::default()
        };
        Ok((0..req.repeat()).map(|_| Ok(one.clone())).collect())
    }
}

struct Client {
    to_bridge: DuplexStream,
    from_bridge: Lines<BufReader<DuplexStream>>,
    next_id: u64,
}

impl Client {
    async fn send(&mut self, v: &Value) {
        let mut s = v.to_string();
        s.push('\n');
        self.to_bridge.write_all(s.as_bytes()).await.unwrap();
    }
    async fn request(&mut self, method: &str, params: Value) -> Value {
        self.next_id += 1;
        let id = self.next_id;
        self.send(&json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params})).await;
        loop {
            let line = tokio::time::timeout(Duration::from_secs(30), self.from_bridge.next_line()).await.expect("timed out").unwrap().expect("closed");
            let v: Value = serde_json::from_str(&line).unwrap();
            if v.get("id") == Some(&json!(id)) && v.get("method").is_none() {
                return v;
            }
        }
    }
    async fn call(&mut self, tool: &str, args: Value) -> Value {
        self.request("tools/call", json!({"name": tool, "arguments": args})).await["result"].clone()
    }
}

fn text(result: &Value) -> String {
    result["content"].as_array().map(|a| a.iter().filter_map(|c| c["text"].as_str()).collect::<Vec<_>>().join("\n")).unwrap_or_default()
}

struct Rig {
    host: Arc<Fake>,
    c: Client,
    root: PathBuf,
    _server: McpServer<Fake>,
    _dir: tempfile::TempDir,
}

fn write(p: &std::path::Path, bytes: &[u8]) {
    std::fs::create_dir_all(p.parent().unwrap()).unwrap();
    std::fs::write(p, bytes).unwrap();
}

async fn connect(groups: Groups) -> Rig {
    let dir = tempfile::tempdir().unwrap();
    let base = std::fs::canonicalize(dir.path()).unwrap();
    let paths = DevPaths::in_dir(base.join("dev"));
    let root = base.join("api");
    std::fs::create_dir_all(root.join(".git")).unwrap();
    let cfg = json!({
        "project": "api",
        "envs": { "local": { "baseUrl": BASE }, "prod": { "baseUrl": GUARDED, "protected": true } },
        "defaultEnv": "local",
        "vars": { "apiToken": { "keychain": "api.token" } },
    });
    write(&root.join(".astral/config.json"), cfg.to_string().as_bytes());
    let host = Arc::new(Fake {
        hub: DevHub::new(),
        settings: Mutex::new(Settings { enabled: true, groups, ..Settings::default() }),
        root: root.clone(),
        runs: base.join("astral"),
        confirm: AtomicBool::new(false),
        confirms: Mutex::default(),
        sent: Mutex::default(),
    });
    let server = McpServer::start(Arc::clone(&host), paths.clone(), None).unwrap();
    let (to_bridge, bridge_in) = tokio::io::duplex(1 << 22);
    let (bridge_out, from_bridge) = tokio::io::duplex(1 << 22);
    tokio::spawn(async move { bridge::run(&paths, bridge_in, bridge_out).await });
    let mut c = Client { to_bridge, from_bridge: BufReader::new(from_bridge).lines(), next_id: 0 };
    c.request("initialize", json!({"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "claude-code", "version": "1"}})).await;
    c.send(&json!({"jsonrpc": "2.0", "method": "notifications/initialized"})).await;
    Rig { host, c, root, _server: server, _dir: dir }
}

fn create_order() -> Value {
    json!({
        "name": "Create order", "ticket": "Perseusoft/astral#173", "folder": "orders",
        "request": {
            "method": "POST", "url": "{{baseUrl}}/api/orders",
            "headers": {"content-type": "application/json", "authorization": "Bearer {{apiToken}}"},
            "body": {"type": "json", "json": {"items": [{"productId": "p-1", "qty": 2}]}},
            "expect": {"status": 201, "jsonPath": [{"path": "$.status", "equals": "pending"}]}
        }
    })
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn save_list_run_history_and_evidence_never_show_the_secret() {
    let Rig { host, mut c, root, _dir, _server } = connect(Groups::default()).await;
    let list = c.request("tools/list", json!({})).await.to_string();
    for t in ["request_list", "request_run", "request_save", "request_history", "request_evidence"] {
        assert!(list.contains(&format!("\"{t}\"")), "{t} is listed by default");
    }
    let saved = c.call("request_save", create_order()).await;
    assert_ne!(saved["isError"], true, "{saved}");
    let t = text(&saved);
    assert!(t.contains("\"saved\":\"orders/create-order\"") && t.contains(".astral/requests/orders/create-order.json"), "{t}");
    assert!(root.join(".astral/requests/orders/create-order.json").is_file());
    let file = std::fs::read_to_string(root.join(".astral/requests/orders/create-order.json")).unwrap();
    assert!(file.contains("{{apiToken}}") && !file.contains(SECRET));

    let listed = text(&c.call("request_list", json!({})).await);
    assert!(listed.contains("orders/create-order POST {{baseUrl}}/api/orders expect=201"), "{listed}");
    assert!(listed.contains("untrusted") && listed.contains("1 shown"), "{listed}");

    let run = c.call("request_run", json!({"id": "orders/create-order"})).await;
    let t = text(&run);
    assert_ne!(run["isError"], true, "{t}");
    assert!(t.starts_with("POST [local] 201"), "{t}");
    assert!(t.contains("expects 2/2 PASS") && t.contains("echoedAuthorization"), "{t}");
    assert!(!t.contains(SECRET), "the server echoed the token back: {t}");
    // The server did get the real value.
    let sent = host.sent.lock().unwrap().clone();
    assert_eq!(sent.len(), 1);
    assert!(sent[0].2.iter().any(|(k, v)| k == "authorization" && v == &format!("Bearer {SECRET}")), "{sent:?}");
    // The untrusted block holds what the server wrote; our lines sit outside.
    assert!(t.find("UNTRUSTED_PAGE_CONTENT").unwrap() > t.find("expects").unwrap(), "{t}");
    let run_id = t.lines().find_map(|l| l.strip_prefix("run ")).and_then(|l| l.split(' ').next()).unwrap().to_owned();

    let hist = text(&c.call("request_history", json!({"id": "orders/create-order"})).await);
    assert!(hist.contains(&run_id) && hist.contains("PASS") && hist.contains("201"), "{hist}");

    let ev = c.call("request_evidence", json!({"runId": run_id})).await;
    assert_ne!(ev["isError"], true, "{}", text(&ev));
    let md = std::fs::read_to_string(root.join(".astral/exports/requests").join(&run_id).join("evidence.md")).unwrap();
    assert!(md.contains("Replay") && md.contains("{{apiToken}}"), "{md}");
    let json = std::fs::read_to_string(root.join(".astral/exports/requests").join(&run_id).join("evidence.json")).unwrap();
    let stored = std::fs::read_to_string(host.runs.join("request-runs").join(&run_id).join("run.json")).unwrap();
    for (what, body) in [("evidence.md", &md), ("evidence.json", &json), ("run.json", &stored), ("tool output", &text(&ev))] {
        assert!(!body.contains(SECRET), "{what} holds the secret");
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_pasted_request_runs_without_being_saved_and_a_repeat_prints_the_stats() {
    let Rig { mut c, root, _dir, _server, .. } = connect(Groups::default()).await;
    let r = c.call("request_run", json!({"from": format!("curl {BASE}/api/products"), "repeat": 5, "expect": {"status": 201}})).await;
    let t = text(&r);
    assert!(t.starts_with("GET [local] 201") && t.contains("expects 1/1 PASS"), "{t}");
    assert!(t.contains("repeat 5: min") && t.contains("p95") && t.contains("first cold"), "{t}");
    assert!(!root.join(".astral/requests").exists(), "nothing was saved");
    // A credential in the pasted text is not sent: it became a variable nobody defined.
    let r = c.call("request_run", json!({"from": format!("curl -H 'Authorization: Bearer {SECRET}' {BASE}/api/orders")})).await;
    assert_eq!(r["isError"], true);
    let t = text(&r);
    assert!(t.contains("authToken") && t.contains("were not sent") && !t.contains(SECRET), "{t}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn request_save_refuses_a_literal_credential_and_a_symlinked_folder() {
    let Rig { mut c, root, _dir, _server, .. } = connect(Groups::default()).await;
    let r = c
        .call(
            "request_save",
            json!({"name": "Leaky", "request": {"method": "GET", "url": "{{baseUrl}}/api/me", "headers": {"authorization": format!("Bearer {SECRET}")}}}),
        )
        .await;
    assert_eq!(r["isError"], true);
    let t = text(&r);
    assert!(t.contains("header authorization") && t.contains("{{apiToken}}") && !t.contains(SECRET), "{t}");
    assert!(!root.join(".astral/requests").exists(), "nothing was written");
    // A pasted curl turns the credential into a variable and says so.
    let r = c.call("request_save", json!({"name": "Me", "from": format!("curl -H 'Authorization: Bearer {SECRET}' {BASE}/api/me")})).await;
    let t = text(&r);
    assert_ne!(r["isError"], true, "{t}");
    assert!(t.contains("variablesToDefine") && t.contains("authToken") && !t.contains(SECRET), "{t}");
    let file = std::fs::read_to_string(root.join(".astral/requests/me.json")).unwrap();
    assert!(file.contains("{{baseUrl}}/api/me") && !file.contains(SECRET), "{file}");
    // An existing one needs replace.
    let again = c.call("request_save", json!({"name": "Me", "from": format!("curl {BASE}/api/me")})).await;
    assert_eq!(again["isError"], true);
    assert!(text(&again).contains("replace: true"));
    // Not outside .astral/requests.
    let bad = c.call("request_save", json!({"name": "x", "id": "../../evil", "from": format!("curl {BASE}/a")})).await;
    assert_eq!(bad["isError"], true);
    // A symlinked folder is refused and nothing lands outside.
    let outside = tempfile::tempdir().unwrap();
    std::os::unix::fs::symlink(outside.path(), root.join(".astral/requests/linked")).unwrap();
    let r = c.call("request_save", json!({"name": "Planted", "folder": "linked", "from": format!("curl {BASE}/a")})).await;
    assert_eq!(r["isError"], true);
    assert!(text(&r).contains("symlink"), "{}", text(&r));
    assert!(std::fs::read_dir(outside.path()).unwrap().next().is_none());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_write_on_a_protected_env_asks_and_a_script_never_does() {
    let Rig { host, mut c, _dir, _server, .. } = connect(Groups { script: true, ..Groups::default() }).await;
    c.call("request_save", json!({"name": "Dry order", "request": {"method": "POST", "url": "{{baseUrl}}/api/orders", "body": {"type": "json", "json": {"items": []}}}})).await;
    let r = c.call("request_run", json!({"id": "dry-order", "env": "prod"})).await;
    assert_eq!(r["isError"], true);
    assert!(text(&r).contains("confirmation"), "{}", text(&r));
    assert_eq!(host.confirms.lock().unwrap().len(), 1, "a person was asked");
    assert!(host.sent.lock().unwrap().is_empty(), "nothing was sent");
    host.confirm.store(true, Ordering::SeqCst);
    let r = c.call("request_run", json!({"id": "dry-order", "env": "prod"})).await;
    assert_ne!(r["isError"], true, "{}", text(&r));
    assert_eq!(host.sent.lock().unwrap().len(), 1);
    // A script: refused, and no dialog.
    let asked = host.confirms.lock().unwrap().len();
    let r = c.call("run_script", json!({"code": "return await astral.request('dry-order', {env: 'prod'});"})).await;
    assert_eq!(r["isError"], true, "{}", text(&r));
    assert!(text(&r).contains("never sends one"), "{}", text(&r));
    assert_eq!(host.confirms.lock().unwrap().len(), asked, "a script never opens the dialog");
    assert_eq!(host.sent.lock().unwrap().len(), 1);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn astral_request_in_a_script_returns_the_result_and_no_secret() {
    let Rig { host, mut c, root, _dir, _server, .. } = connect(Groups { script: true, ..Groups::default() }).await;
    c.call("request_save", create_order()).await;
    let code = "const r = await astral.request('orders/create-order', {env: 'local'}); return {status: r.status, ok: r.ok, ms: r.ms, expects: r.expects.length, body: r.body, all: JSON.stringify(r), runId: !!r.runId};";
    let r = c.call("run_script", json!({"code": code})).await;
    let t = text(&r);
    assert_ne!(r["isError"], true, "{t}");
    assert!(t.contains("\"status\":201") && t.contains("\"ok\":true") && t.contains("\"expects\":2"), "{t}");
    assert!(!t.contains(SECRET), "{t}");
    assert_eq!(host.sent.lock().unwrap().len(), 1);
    // From a pasted request, and the other tools through their names.
    let code = "const r = await astral.request({from: 'curl " .to_owned() + BASE + "/api/products'}); const l = await astral.requestList({}); return [r.status, l.requests.length];";
    let t = text(&c.call("run_script", json!({"code": code})).await);
    assert!(t.contains("[201,1]"), "{t}");
    // Evidence and saving are for a person's call only.
    let t = text(&c.call("run_script", json!({"code": "return await astral.call('request_evidence', {runId: 'x'});"})).await);
    assert!(t.contains("cannot run inside a script"), "{t}");
    let before = std::fs::read_dir(root.join(".astral/requests")).map(|d| d.count()).unwrap_or(0);
    let t = text(&c.call("run_script", json!({"code": "return await astral.call('request_save', {name: 'From a script', request: {method: 'GET', url: '{{baseUrl}}/x'}});"})).await);
    assert!(t.contains("request_save cannot run inside a script"), "{t}");
    let t = text(&c.call("run_script", json!({"code": "return await astral.requestSave({name: 'From a script', request: {method: 'GET', url: '{{baseUrl}}/x'}});"})).await);
    assert!(t.contains("cannot run inside a script"), "{t}");
    let after = std::fs::read_dir(root.join(".astral/requests")).map(|d| d.count()).unwrap_or(0);
    assert_eq!(before, after, "a script saved nothing");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_scenario_replaces_fields_is_recorded_and_a_collection_runs_in_order() {
    let Rig { host, mut c, root, _dir, _server } = connect(Groups { script: true, ..Groups::default() }).await;
    let mut order = create_order();
    order["request"]["query"] = json!({"dryRun": "false"});
    order["request"]["scenarios"] = json!([
        {"name": "Dry run", "query": {"dryRun": "true", "mode": "x"}},
        {"name": "Strict", "expect": {"status": 422}}
    ]);
    let saved = c.call("request_save", order).await;
    assert_ne!(saved["isError"], true, "{}", text(&saved));
    // A literal credential inside a scenario is refused like one in the request.
    let mut bad = create_order();
    bad["name"] = json!("Bad scenario");
    bad["request"]["scenarios"] = json!([{"name": "Leaky", "headers": {"authorization": format!("Bearer {SECRET}")}}]);
    let r = c.call("request_save", bad).await;
    assert_eq!(r["isError"], true);
    assert!(text(&r).contains("scenario") && !text(&r).contains(SECRET), "{}", text(&r));

    let listed = c.call("request_list", json!({})).await;
    assert!(text(&listed).contains("scenarios=2"), "{}", text(&listed));
    let via_script = text(&c.call("run_script", json!({"code": "const r = await astral.requestList(); return r.requests[0].scenarios;"})).await);
    assert!(via_script.contains("Dry run") && via_script.contains("Strict"), "{via_script}");

    // The base request, then a scenario that replaces the query, then one that replaces the expect.
    let r = c.call("request_run", json!({"id": "orders/create-order"})).await;
    assert!(text(&r).contains("expects 2/2 PASS"), "{}", text(&r));
    let r = c.call("request_run", json!({"id": "orders/create-order", "scenario": "dry run"})).await;
    assert!(text(&r).contains("expects 2/2 PASS"), "{}", text(&r));
    let r = c.call("request_run", json!({"id": "orders/create-order", "scenario": "Strict"})).await;
    assert!(text(&r).contains("expects 0/1 FAIL"), "{}", text(&r));
    let urls: Vec<String> = host.sent.lock().unwrap().iter().map(|s| s.1.clone()).collect();
    assert!(urls[0].ends_with("?dryRun=false"), "{urls:?}");
    assert!(urls[1].contains("dryRun=true") && urls[1].contains("mode=x") && !urls[1].contains("dryRun=false"), "replaced, not merged: {urls:?}");
    assert!(urls[2].ends_with("?dryRun=false"), "inherited: {urls:?}");
    // An unknown scenario sends nothing and lists the names.
    let before = host.sent.lock().unwrap().len();
    let r = c.call("request_run", json!({"id": "orders/create-order", "scenario": "nope"})).await;
    assert_eq!(r["isError"], true);
    assert!(text(&r).contains("available: Default, Dry run, Strict"), "{}", text(&r));
    assert_eq!(host.sent.lock().unwrap().len(), before);
    // The history says which scenario ran.
    let hist = text(&c.call("request_history", json!({"id": "orders/create-order"})).await);
    assert!(hist.contains("[Dry run]") && hist.contains("[Strict]"), "{hist}");

    // A collection: pass, pass (scenario), fail (assertion), missing request, then a skipped one.
    let coll = json!({"version": 1, "name": "Checkout smoke", "stopOnFailure": true, "items": [
        {"id": "orders/create-order"}, {"id": "orders/create-order", "scenario": "Dry run"},
        {"id": "orders/create-order", "scenario": "Strict"}, {"id": "orders/ghost"}, {"id": "orders/create-order"}]});
    write(&root.join(".astral/requests/_collections/smoke.json"), coll.to_string().as_bytes());
    let l = c.call("request_collections", json!({})).await;
    assert!(text(&l).contains("smoke") && text(&l).contains("5 items") && text(&l).contains("stopOnFailure"), "{}", text(&l));
    let sent_before = host.sent.lock().unwrap().len();
    let r = c.call("request_collection_run", json!({"id": "smoke"})).await;
    let t = text(&r);
    assert_ne!(r["isError"], true, "{t}");
    assert!(t.contains("PASS orders/create-order 201") && t.contains("PASS orders/create-order [Dry run] 201"), "{t}");
    assert!(t.contains("FAIL orders/create-order [Strict] 201"), "{t}");
    assert!(t.contains("SKIP orders/ghost") && t.contains("2 passed, 1 failed, 2 skipped"), "{t}");
    assert_eq!(host.sent.lock().unwrap().len() - sent_before, 3, "the skipped items sent nothing");
    assert!(t.contains("FAIL orders/create-order [Strict] 201 ") && t.contains("failed: status 422"), "{t}");

    // Without stopOnFailure the missing request fails on its own and the run goes on.
    let mut go_on = coll.clone();
    go_on["stopOnFailure"] = json!(false);
    write(&root.join(".astral/requests/_collections/smoke.json"), go_on.to_string().as_bytes());
    let r = c.call("request_collection_run", json!({"id": "smoke"})).await;
    let t = text(&r);
    assert!(t.contains("3 passed, 2 failed, 0 skipped"), "{t}");
    assert!(t.contains("FAIL orders/ghost") && t.contains("no saved request"), "{t}");
    assert!(!t.contains("SKIP"), "{t}");
    // A script may list collections but never run one.
    let r = c.call("run_script", json!({"code": "return await astral.requestCollectionRun({id: 'smoke'});"})).await;
    assert!(text(&r).contains("cannot run inside a script"), "{}", text(&r));
    assert!(!text(&r).contains(SECRET));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_group_off_hides_the_tools_and_refuses_them_by_name_and_in_scripts() {
    let Rig { host, mut c, _dir, _server, .. } = connect(Groups { requests: false, script: true, ..Groups::default() }).await;
    let list = c.request("tools/list", json!({})).await.to_string();
    assert!(!list.contains("\"request_run\"") && !list.contains("\"request_list\""));
    let r = c.call("request_run", json!({"from": format!("curl {BASE}/a")})).await;
    assert_eq!(r["isError"], true);
    assert!(text(&r).contains("turned off by the user"), "{}", text(&r));
    let r = c.call("run_script", json!({"code": "return await astral.request({from: 'curl http://127.0.0.1:4561/a'});"})).await;
    assert!(text(&r).contains("turned off by the user"), "{}", text(&r));
    assert!(host.sent.lock().unwrap().is_empty());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_tab_transport_needs_the_fetch_group_and_a_tab() {
    let Rig { host, mut c, _dir, _server, .. } = connect(Groups::default()).await;
    let r = c.call("request_run", json!({"from": format!("curl {BASE}/a"), "transport": "tab", "tabId": "p1"})).await;
    assert_eq!(r["isError"], true);
    assert!(text(&r).contains("transport tab"), "{}", text(&r));
    let r = c.call("request_run", json!({"from": format!("curl {BASE}/a"), "transport": "tab"})).await;
    assert!(text(&r).contains("needs a tabId"), "{}", text(&r));
    assert!(host.sent.lock().unwrap().is_empty());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn bad_arguments_are_refused_before_anything_is_sent() {
    let Rig { host, mut c, _dir, _server, .. } = connect(Groups::default()).await;
    for args in [
        json!({}),
        json!({"id": "a", "from": "curl http://127.0.0.1:4561/"}),
        json!({"from": format!("curl {BASE}/a"), "repeat": 0}),
        json!({"from": format!("curl {BASE}/a"), "repeat": 51}),
        json!({"from": format!("curl {BASE}/a"), "vars": {"bad name": "x"}}),
        json!({"from": format!("curl {BASE}/a"), "expect": {"nope": 1}}),
        json!({"from": format!("curl {BASE}/a"), "transport": "carrier-pigeon"}),
        json!({"id": "../../etc/passwd"}),
    ] {
        let r = c.call("request_run", args.clone()).await;
        assert_eq!(r["isError"], true, "{args}: {}", text(&r));
    }
    assert!(host.sent.lock().unwrap().is_empty());
}
