//! Saved tests (#32) through the real bridge, socket and rmcp server against
//! a scripted page: projects from MCP roots and from the user's list,
//! `.astral/config.json`, credentials typed natively and never seen (not in
//! tool results, reports, the audit log, progress or app events), the origin
//! and sensitive-field rules, `test_*` tools, the prompt, and ▶ Play with
//! pause / step / stop.
#![cfg(unix)]

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use astral_mcp::approvals::{content_hash, ApprovalStore, ReadOnlyTrust};
use astral_mcp::audit::AuditLog;
use astral_mcp::bridge;
use astral_mcp::hub::DevHub;
use astral_mcp::policy::{Groups, Settings, TabKind};
use astral_mcp::project::{keychain_key, KeychainEntry};
use astral_mcp::savedexec::{PlayRequest, TestFinished, TestOpen, TestProgress};
use astral_mcp::server::{Activity, ClientEvent, Host, McpServer, NavAction, PageState, TabInfo, TabProfile};
use astral_mcp::transport::DevPaths;
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, DuplexStream, Lines};
use url::Url;

const PASSWORD: &str = "Demo1234!-local";
const KC_SECRET: &str = "kc-Secret-987";
const ORIGIN: &str = "http://127.0.0.1:4555";

#[derive(Default)]
struct Page {
    url: String,
    logged_in: bool,
    /// Every text that reached the page through `type` (what the user's page got).
    typed: Vec<String>,
    /// Every `markAction` argument.
    marks: Vec<Value>,
}

#[derive(Default)]
struct Events {
    progress: Vec<TestProgress>,
    finished: Vec<TestFinished>,
    open: Vec<TestOpen>,
}

struct Fake {
    hub: DevHub,
    settings: Mutex<Settings>,
    page: Mutex<Page>,
    runs: PathBuf,
    tmp: PathBuf,
    projects: Mutex<Vec<PathBuf>>,
    keychain: Mutex<Vec<(String, String)>>,
    events: Mutex<Events>,
    trust: ReadOnlyTrust,
    /// Screenshots succeed (a guide video needs frames).
    shots: std::sync::atomic::AtomicBool,
    /// A file to overwrite while a replay opens its tab (a swap after the checks).
    swap_on_open: Mutex<Option<(PathBuf, String)>>,
    /// Action cues (#112): what `Host::action_cues` answers.
    cues: Mutex<Option<astral_mcp::policy::CueConfig>>,
    /// `cue`, `focusField`, `page_state` and `type`, in the order they happened.
    order: Mutex<Vec<String>>,
    /// Tabs `open_tab` opened.
    opened: std::sync::atomic::AtomicUsize,
    /// A click moves the tab here (a redirect after the click).
    redirect_on_click: Mutex<Option<String>>,
    /// Clicks that reached the page.
    clicks: std::sync::atomic::AtomicUsize,
    /// The `open_tab` call that makes this many opens in total lands here instead (a redirect).
    open_redirect_after: Mutex<Option<(usize, String)>>,
    /// `navigate` moves the tab and then fails (a timeout on a page that did load).
    navigate_moves_and_fails: std::sync::atomic::AtomicBool,
    /// `list_tabs` knows no tab (the URL cannot be read).
    hide_tab: std::sync::atomic::AtomicBool,
    /// `astral.fetch` requests the page was asked to make (#138), as the page got them.
    fetches: Mutex<Vec<Value>>,
    /// What the page answers to one.
    fetch_reply: Mutex<Value>,
    /// What the `fromEval` expression yields (#139) and the document it ran in.
    eval_value: Mutex<String>,
    eval_doc: Mutex<String>,
    /// The tab moves here right after the expression ran.
    eval_moves_to: Mutex<Option<String>>,
}

/// A tiny but well-formed PNG.
fn png() -> Vec<u8> {
    fn chunk(v: &mut Vec<u8>, ty: &[u8; 4], data: &[u8]) {
        v.extend_from_slice(&u32::try_from(data.len()).unwrap().to_be_bytes());
        v.extend_from_slice(ty);
        v.extend_from_slice(data);
        v.extend_from_slice(&astral_mcp::apng::crc32(&[ty, data]).to_be_bytes());
    }
    let mut v = vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];
    chunk(&mut v, b"IHDR", &[0, 0, 0, 2, 0, 0, 0, 2, 8, 6, 0, 0, 0]);
    chunk(&mut v, b"IDAT", &[1; 8]);
    chunk(&mut v, b"IEND", &[]);
    v
}

fn ref_of(args: &Value) -> String {
    if let Some(r) = args["ref"].as_str() {
        return r.to_owned();
    }
    match args["locator"]["name"].as_str().or_else(|| args["name"].as_str()).unwrap_or_default() {
        "Correo electrónico" => "e1",
        "Contraseña" => "e2",
        "Iniciar sesión" => "e3",
        "Cerrar sesión" => "e5",
        _ => "e9",
    }
    .to_owned()
}

impl Host for Fake {
    fn settings(&self) -> Settings {
        *self.settings.lock().unwrap()
    }
    fn hub(&self) -> &DevHub {
        &self.hub
    }
    async fn list_tabs(&self) -> Vec<TabInfo> {
        if self.hide_tab.load(std::sync::atomic::Ordering::Relaxed) {
            return vec![];
        }
        let url = self.page.lock().unwrap().url.clone();
        vec![TabInfo { id: "p1".into(), title: "DevLab".into(), url, kind: TabKind::Browser, shared: true, active: true, profile: TabProfile::Default, window: "main".into() }]
    }
    async fn call_isolated(&self, _tab: &str, op: &str, args_json: String, _timeout: Duration) -> Result<String, String> {
        let args: Value = serde_json::from_str(&args_json).unwrap();
        let mut p = self.page.lock().unwrap();
        let ok = |v: Value| Ok(json!({"ok": true, "value": v}).to_string());
        let r = ref_of(&args);
        let url = p.url.clone();
        if matches!(op, "cue" | "focusField" | "type") {
            self.order.lock().unwrap().push(if op == "cue" { format!("cue:{}", args["kind"].as_str().unwrap_or_default()) } else { op.to_owned() });
        }
        match op {
            "cue" => {
                // A cue carries a kind, a target and a timing, never what is typed.
                assert!(args.get("text").is_none() && args.get("typed").is_none() && args.get("values").is_none(), "{args}");
                assert!(!args.to_string().contains(KC_SECRET), "the secret reached a cue: {args}");
                ok(json!({"drawn": true, "doc": "d1"}))
            }
            // The screenshot's masking step (shots.rs): nothing to cover, no region.
            "shotBegin" => ok(json!({"region": null, "masked": 0, "drawn": false, "scroll": {"x": 0, "y": 0}, "changed": false})),
            "shotEnd" => ok(json!({"cleared": true, "intact": true})),
            "info" => ok(json!({"doc": "d1", "url": url, "readyState": "complete", "lastResourceMsAgo": 10_000})),
            "point" => ok(json!({"x": 100, "y": 50, "ref": r, "doc": "d1", "url": url, "obscuredBy": null, "fingerprint": {"role": "button", "name": "x"}})),
            "click" => {
                if r == "e3" {
                    p.logged_in = true;
                }
                self.clicks.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                if let Some(u) = self.redirect_on_click.lock().unwrap().clone() {
                    if u == "hide:" {
                        self.hide_tab.store(true, std::sync::atomic::Ordering::Relaxed);
                    } else {
                        p.url = u;
                    }
                }
                ok(json!({"clicked": true}))
            }
            "focusField" => ok(json!({"ref": r, "doc": "d1", "url": url, "multiline": false, "sensitive": r == "e2",
                "fingerprint": {"role": "textbox", "name": if r == "e2" { "Contraseña" } else { "Correo electrónico" }}})),
            "type" => {
                p.typed.push(args["text"].as_str().unwrap_or_default().to_owned());
                ok(json!({"typed": true}))
            }
            "evalValue" => {
                let origin = Url::parse(&url).unwrap().origin().ascii_serialization();
                if args["expectOrigin"].as_str().is_some_and(|w| w != origin) {
                    return Ok(json!({"ok": false, "error": "refused: the tab left before the expression ran"}).to_string());
                }
                let value = self.eval_value.lock().unwrap().clone();
                if let Some(u) = self.eval_moves_to.lock().unwrap().take() {
                    p.url = u;
                }
                ok(json!({"value": value, "origin": origin, "doc": self.eval_doc.lock().unwrap().clone()}))
            }
            "verifyElement" => {
                let pass = args["name"] == "Cerrar sesión" && p.logged_in;
                ok(json!({"pass": pass, "evidence": if pass { "visible" } else { "no element matches" }}))
            }
            "find" => ok(json!({"count": 0, "matches": []})),
            "markAction" => {
                p.marks.push(args.clone());
                ok(json!({"found": true, "sensitive": r == "e2", "x": 100, "y": 50, "vw": 800, "vh": 600}))
            }
            "clearMarks" => ok(json!({"cleared": true})),
            "drainResources" => ok(json!({"resources": [], "lastResourceMsAgo": 10_000})),
            _ => Ok(json!({"ok": false, "error": format!("op {op} not scripted")}).to_string()),
        }
    }
    async fn drain_page(&self, _tab_id: &str) -> Result<Option<String>, String> {
        Ok(None)
    }
    async fn page_fetch(&self, _tab_id: &str, req: String, _timeout: Duration) -> Result<String, String> {
        self.fetches.lock().unwrap().push(serde_json::from_str(&req).unwrap());
        Ok(self.fetch_reply.lock().unwrap().to_string())
    }
    async fn navigate(&self, _tab_id: &str, action: NavAction) -> Result<(), String> {
        if let NavAction::Url(u) = action {
            self.page.lock().unwrap().url = u.to_string();
            if self.navigate_moves_and_fails.load(std::sync::atomic::Ordering::Relaxed) {
                self.page.lock().unwrap().url = "https://prod.devlab.test/slow".into();
                return Err("the page did not finish loading".into());
            }
        }
        Ok(())
    }
    async fn open_tab(&self, url: Url) -> Result<String, String> {
        let n = self.opened.fetch_add(1, std::sync::atomic::Ordering::Relaxed) + 1;
        let redirect = self.open_redirect_after.lock().unwrap().clone().filter(|(at, _)| *at == n);
        if let Some((p, body)) = self.swap_on_open.lock().unwrap().take() {
            std::fs::write(p, body).unwrap();
        }
        self.page.lock().unwrap().url = redirect.map_or_else(|| url.to_string(), |(_, u)| u);
        Ok("p1".into())
    }
    async fn screenshot(&self, _tab_id: &str, _full: bool) -> Result<Vec<u8>, String> {
        if self.shots.load(std::sync::atomic::Ordering::Relaxed) {
            return Ok(png());
        }
        Err("no screenshots here".into())
    }
    fn action_cues(&self) -> Option<astral_mcp::policy::CueConfig> {
        *self.cues.lock().unwrap()
    }
    async fn native_input(&self, _tab_id: &str, _input: astral_mcp::input::NativeInput) -> Result<astral_mcp::input::NativeReport, String> {
        // Logged, then refused as on a host without native input: the fill falls back to a synthetic `type`.
        self.order.lock().unwrap().push("native".into());
        Err("native input is not available on this platform".into())
    }
    async fn page_state(&self, _tab_id: &str) -> Result<PageState, String> {
        self.order.lock().unwrap().push("page_state".into());
        Ok(PageState { url: self.page.lock().unwrap().url.clone(), loading: false })
    }
    fn on_client(&self, _event: ClientEvent) {}
    fn on_activity(&self, _event: Activity) {}
    fn test_runs_dir(&self) -> Option<PathBuf> {
        Some(self.runs.clone())
    }
    fn tests_dir(&self) -> Option<PathBuf> {
        Some(self.tmp.clone())
    }
    fn read_only_trust(&self) -> ReadOnlyTrust {
        self.trust.clone()
    }
    fn user_projects(&self) -> Vec<PathBuf> {
        self.projects.lock().unwrap().clone()
    }
    fn secret_get(&self, key: &str) -> Result<Option<String>, String> {
        Ok(self.keychain.lock().unwrap().iter().find(|(k, _)| k == key).map(|(_, v)| v.clone()))
    }
    fn on_test_progress(&self, event: TestProgress) {
        self.events.lock().unwrap().progress.push(event);
    }
    fn on_test_finished(&self, event: TestFinished) {
        self.events.lock().unwrap().finished.push(event);
    }
    fn on_test_open(&self, event: TestOpen) {
        self.events.lock().unwrap().open.push(event);
    }
}

struct Client {
    to_bridge: DuplexStream,
    from_bridge: Lines<BufReader<DuplexStream>>,
    next_id: u64,
    /// What this client answers to `roots/list`.
    roots: Vec<String>,
    /// Every line received, for the leak check.
    seen: String,
}

impl Client {
    async fn send(&mut self, v: &Value) {
        let mut s = v.to_string();
        s.push('\n');
        self.to_bridge.write_all(s.as_bytes()).await.unwrap();
    }
    async fn request(&mut self, method: &str, params: Value) -> (Value, Vec<Value>) {
        self.next_id += 1;
        let id = self.next_id;
        self.send(&json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params})).await;
        let mut notes = Vec::new();
        loop {
            let line = tokio::time::timeout(Duration::from_secs(30), self.from_bridge.next_line()).await.expect("timed out").unwrap().expect("closed");
            self.seen.push_str(&line);
            let v: Value = serde_json::from_str(&line).unwrap();
            if v["method"] == "roots/list" {
                let roots: Vec<Value> = self.roots.iter().map(|u| json!({"uri": u, "name": "repo"})).collect();
                self.send(&json!({"jsonrpc": "2.0", "id": v["id"], "result": {"roots": roots}})).await;
                continue;
            }
            if v.get("id") == Some(&json!(id)) && v.get("method").is_none() {
                return (v, notes);
            }
            notes.push(v);
        }
    }
    async fn call(&mut self, tool: &str, args: Value) -> Value {
        self.request("tools/call", json!({"name": tool, "arguments": args})).await.0["result"].clone()
    }
}

fn text(result: &Value) -> String {
    result["content"].as_array().unwrap().iter().filter_map(|c| c["text"].as_str()).collect::<Vec<_>>().join("\n")
}

fn body(result: &Value) -> Value {
    let t = text(result);
    let start = t.find(">>>\n").map_or(0, |i| i + 4);
    let end = t.rfind("\n<<<END").unwrap_or(t.len());
    serde_json::from_str(&t[start..end]).unwrap_or_else(|e| panic!("{e}: {t}"))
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

const CONFIG: &str = r#"{
  "project": "devlab",
  "envs": { "local": { "baseUrl": "http://127.0.0.1:4555" }, "staging": { "baseUrl": "https://staging.devlab.test" } },
  "defaultEnv": "local",
  "credentials": {
    "devlab.demo": { "username": "demo@devlab.test", "password": { "local": "devlab.demo.password" } },
    "devlab.admin": { "username": "admin@devlab.test", "password": { "keychain": "devlab.admin.password" } },
    "devlab.ci": { "password": { "env": "ASTRAL_TEST_DEVLAB_CI_UNSET" } }
  }
}"#;

/// A project folder: a git repo with `.astral/config.json`, a gitignored
/// `secrets.local.json`, and the keychain entry the UI would have saved.
fn project(dir: &Path) -> PathBuf {
    let root = dir.join("repo");
    std::fs::create_dir_all(root.join(".git")).unwrap();
    std::fs::create_dir_all(root.join(".astral")).unwrap();
    std::fs::write(root.join(".gitignore"), ".astral/secrets.local.json\n").unwrap();
    std::fs::write(root.join(".astral/config.json"), CONFIG).unwrap();
    std::fs::write(root.join(".astral/secrets.local.json"), format!("{{\"devlab.demo.password\": \"{PASSWORD}\"}}")).unwrap();
    root
}

fn settings() -> Settings {
    Settings { enabled: true, groups: Groups { script: true, fetch: true, ..Groups::default() }, ..Settings::default() }
}

struct Rig {
    host: Arc<Fake>,
    server: McpServer<Fake>,
    client: Client,
    root: PathBuf,
    dir: tempfile::TempDir,
}

async fn connect(user_project: bool, client_roots: bool) -> Rig {
    connect_with(user_project, client_roots, ReadOnlyTrust::Nobody).await
}

async fn connect_with(user_project: bool, client_roots: bool, trust: ReadOnlyTrust) -> Rig {
    let dir = tempfile::tempdir().unwrap();
    let root = project(dir.path());
    let paths = DevPaths::in_dir(dir.path().join("dev"));
    let host = Arc::new(Fake {
        hub: DevHub::new(),
        settings: Mutex::new(settings()),
        page: Mutex::new(Page { url: format!("{ORIGIN}/login"), ..Page::default() }),
        runs: dir.path().join("test-runs"),
        tmp: dir.path().join("tests"),
        projects: Mutex::new(if user_project { vec![root.clone()] } else { vec![] }),
        keychain: Mutex::new(vec![(
            keychain_key(&root, "devlab.admin.password"),
            serde_json::to_string(&KeychainEntry { v: KC_SECRET.into(), origins: vec![ORIGIN.into()] }).unwrap(),
        )]),
        events: Mutex::default(),
        trust,
        shots: std::sync::atomic::AtomicBool::new(false),
        swap_on_open: Mutex::new(None),
        cues: Mutex::new(None),
        order: Mutex::new(vec![]),
        opened: std::sync::atomic::AtomicUsize::new(0),
        redirect_on_click: Mutex::new(None),
        clicks: std::sync::atomic::AtomicUsize::new(0),
        open_redirect_after: Mutex::new(None),
        navigate_moves_and_fails: std::sync::atomic::AtomicBool::new(false),
        hide_tab: std::sync::atomic::AtomicBool::new(false),
        fetches: Mutex::new(vec![]),
        fetch_reply: Mutex::new(json!({"status": 200, "statusText": "OK", "type": "basic", "headers": [["content-type", "application/json"]], "body": "{}", "durationMs": 3})),
        eval_value: Mutex::new("computed-in-the-page-4711".into()),
        eval_doc: Mutex::new("d1".into()),
        eval_moves_to: Mutex::new(None),
    });
    let audit = AuditLog::new(dir.path().join("audit.log"));
    let server = McpServer::start(Arc::clone(&host), paths.clone(), Some(audit)).unwrap();
    let (to_bridge, bridge_in) = tokio::io::duplex(1 << 22);
    let (bridge_out, from_bridge) = tokio::io::duplex(1 << 22);
    tokio::spawn(async move { bridge::run(&paths, bridge_in, bridge_out).await });
    let roots = if client_roots { vec![Url::from_file_path(&root).unwrap().to_string(), "file:///definitely/not/here".into()] } else { vec![] };
    let mut c = Client { to_bridge, from_bridge: BufReader::new(from_bridge).lines(), next_id: 0, roots, seen: String::new() };
    let caps = if client_roots { json!({"roots": {"listChanged": true}}) } else { json!({}) };
    c.request("initialize", json!({"protocolVersion": "2025-06-18", "capabilities": caps, "clientInfo": {"name": "t", "version": "1"}})).await;
    c.send(&json!({"jsonrpc": "2.0", "method": "notifications/initialized"})).await;
    Rig { host, server, client: c, root, dir }
}

const SCRIPT: &str = r"return await astral.test('Login demo', async () => {
  await astral.step('Sign in', async () => {
    console.log('base', astral.url('/login'), astral.env().name, astral.credential('devlab.demo').username);
    await astral.fill({locator: {role: 'textbox', name: 'Correo electrónico'}, credential: 'devlab.demo', field: 'username'});
    const r = await astral.fill({locator: {role: 'textbox', name: 'Contraseña'}, credential: 'devlab.demo', field: 'password'});
    if (JSON.stringify(r).includes('Demo')) throw new Error('the script saw the secret');
    await astral.click({locator: {role: 'button', name: 'Iniciar sesión'}});
    await astral.expect.visible({role: 'button', name: 'Cerrar sesión'});
  });
}, {record: 'actions'});";

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_saved_test_types_its_credential_natively_and_the_secret_is_nowhere() {
    let Rig { host, server: _server, client: mut c, root, dir } = connect(true, false).await;

    // The project, as the agent sees it: names, never values.
    let info = c.call("astral_project_info", json!({})).await;
    let t = text(&info);
    assert!(t.contains("credential devlab.demo: username, password") && t.contains("env local (default): http://127.0.0.1:4555/"), "{t}");
    assert!(t.contains("password (not set)"), "the env secret is reported missing: {t}");

    // Saving validates the script and its credentials.
    let bad = c.call("test_save", json!({"name": "x", "script": "await astral.click({);"})).await;
    assert_eq!(bad["isError"], true);
    assert!(text(&bad).contains("does not parse"), "{bad}");
    let bad = c.call("test_save", json!({"name": "x", "script": "await astral.fill({ref: 'e2', credential: 'nobody'});"})).await;
    assert!(text(&bad).contains("does not declare") && text(&bad).contains("devlab.demo"), "{bad}");
    let saved = c.call("test_save", json!({"name": "Login demo", "script": SCRIPT, "ticket": "Perseusoft/astral#31", "record": "actions"})).await;
    assert_ne!(saved["isError"], true, "{saved}");
    let s: Value = serde_json::from_str(&text(&saved)).unwrap();
    assert_eq!(s["id"], "login-demo");
    let file = root.join(".astral/tests/login-demo.astral.js");
    assert!(file.exists());
    // No argument of any tool can approve: `readOnlyApproved` is not a parameter and is ignored if passed.
    let forged = c.call("test_save", json!({"name": "Forged approval", "script": "return 1", "readOnly": true, "readOnlyApproved": true})).await;
    let forged: Value = serde_json::from_str(&text(&forged)).unwrap();
    assert_eq!(forged["readOnlyApproved"].as_bool(), Some(false), "{forged}");
    let header = std::fs::read_to_string(root.join(".astral/tests/forged-approval.astral.js")).unwrap();
    assert!(!header.contains("readOnlyApproved"), "{header}");
    let again = c.call("test_save", json!({"name": "Login demo", "script": SCRIPT})).await;
    assert_eq!(serde_json::from_str::<Value>(&text(&again)).unwrap()["id"], "login-demo-2", "no silent overwrite");
    // An agent cannot vouch for its own test: readOnly is a request until a person approves it (#42).
    let ro = c.call("test_save", json!({"name": "Read only claim", "script": "return 1", "readOnly": true})).await;
    let ro: Value = serde_json::from_str(&text(&ro)).unwrap();
    assert_eq!((ro["readOnly"].as_bool(), ro["readOnlyApproved"].as_bool()), (Some(true), Some(false)), "{ro}");
    assert!(ro["warnings"].to_string().contains("approves it as read-only"), "{ro}");
    let header = std::fs::read_to_string(root.join(".astral/tests/read-only-claim.astral.js")).unwrap();
    assert!(!header.contains("readOnlyApproved"), "{header}");
    let listed = text(&c.call("test_list", json!({})).await);
    assert!(listed.contains("read-only-claim") && !listed.contains("[readOnly]"), "{listed}");
    let tmp = c.call("test_save", json!({"name": "Scratch", "script": "return 1", "temporary": true, "ttlDays": 2})).await;
    let tmp: Value = serde_json::from_str(&text(&tmp)).unwrap();
    assert!(tmp["expiresAt"].as_i64().unwrap() > 0 && dir.path().join("tests/scratch.astral.js").exists());

    let list = c.call("test_list", json!({"ticket": "#31"})).await;
    assert!(text(&list).contains("login-demo") && !text(&list).contains("scratch"), "{list}");

    // ── test_run: the secret reaches the page and nothing else ──
    let (resp, notes) = c.request("tools/call", json!({"name": "test_run", "arguments": {"id": "login-demo"}, "_meta": {"progressToken": "p"}})).await;
    let r = &resp["result"];
    assert_ne!(r["isError"], true, "{r}");
    let v = body(r);
    let run = &v["testRuns"][0];
    assert_eq!(run["status"], "passed", "{v}");
    assert_eq!(run["testId"], "login-demo");
    assert_eq!(run["ticket"], "Perseusoft/astral#31");
    assert!(v["logs"][0].as_str().unwrap().contains("base http://127.0.0.1:4555/login local demo@devlab.test"), "{v}");
    assert!(notes.iter().any(|n| n["method"] == "notifications/progress"));
    {
        let p = host.page.lock().unwrap();
        assert_eq!(p.typed, ["demo@devlab.test", PASSWORD], "the page got both values");
        assert!(p.marks.iter().all(|m| !m.to_string().contains(PASSWORD)), "markers show a mask");
    }
    let folder = PathBuf::from(run["dir"].as_str().unwrap());
    let report: Value = serde_json::from_slice(&std::fs::read(folder.join("report.json")).unwrap()).unwrap();
    assert_eq!(report["testId"], "login-demo");
    assert_eq!(report["env"], "local");
    let actions = report["steps"][0]["actions"].as_array().unwrap();
    assert_eq!(actions[0]["detail"], "demo@devlab.test");
    assert_eq!(actions[1]["detail"], "••••••");
    assert!(!all_text(&folder).contains(PASSWORD), "not in the run folder");
    assert!(!c.seen.contains(PASSWORD), "not in anything the agent received");
    assert!(!std::fs::read_to_string(dir.path().join("audit.log")).unwrap().contains(PASSWORD), "not in the audit log");
    {
        let ev = host.events.lock().unwrap();
        let all = serde_json::to_string(&(&ev.progress, &ev.finished)).unwrap();
        assert!(!all.contains(PASSWORD), "not in app events");
        assert!(ev.progress.iter().any(|p| p.status == "passed" && p.step_name == "Sign in"));
        assert!(ev.progress.iter().any(|p| p.action.as_ref().is_some_and(|a| a.label == "type «••••••» into «Contraseña»")), "{:?}", ev.progress);
        let f = ev.finished.last().unwrap();
        assert_eq!((f.status, f.test_id.as_str()), ("passed", "login-demo"));
        assert!(f.summary.contains("Perseusoft/astral#31"));
    }
    let got = c.call("test_get", json!({"id": "login-demo"})).await;
    let g = body(&got);
    assert_eq!(g["runs"][0]["testId"], "login-demo");
    assert_eq!(g["test"]["lastRun"]["status"], "passed");
    assert_eq!(g["steps"], json!(["Sign in"]));

    // A keychain secret, bound to its origin.
    let code = "await astral.fill({ref: 'e2', credential: 'devlab.admin'}); return 'ok';";
    let r = c.call("run_script", json!({"code": code, "tabId": "p1"})).await;
    assert_eq!(body(&r)["result"], "ok", "{r}");
    assert_eq!(host.page.lock().unwrap().typed.last().unwrap(), KC_SECRET);
    assert!(!c.seen.contains(KC_SECRET));

    // ── refusals ──
    // Not a sensitive field: a secret could be read back from it.
    let r = c.call("run_script", json!({"code": "await astral.fill({ref: 'e1', credential: 'devlab.demo', field: 'password'});", "tabId": "p1"})).await;
    assert!(text(&r).contains("only typed into a password"), "{r}");
    // Another origin: never typed there.
    host.page.lock().unwrap().url = "https://evil.test/login".into();
    let before = host.page.lock().unwrap().typed.len();
    let r = c.call("run_script", json!({"code": "await astral.fill({ref: 'e2', credential: 'devlab.demo'});", "tabId": "p1"})).await;
    assert!(text(&r).contains("refused") && text(&r).contains("http://127.0.0.1:4555"), "{r}");
    let r = c.call("run_script", json!({"code": "await astral.fill({ref: 'e2', credential: 'devlab.admin'});", "tabId": "p1"})).await;
    assert!(text(&r).contains("refused"), "{r}");
    // Even when an agent points the env at that origin, a keychain secret
    // keeps to the origins the user saved it for.
    for cred in ["devlab.admin", "devlab.demo"] {
        let r = c.call("run_script", json!({"code": format!("await astral.fill({{ref: 'e2', credential: '{cred}'}});"), "tabId": "p1", "env": "https://evil.test"})).await;
        assert!(text(&r).contains("only typed on the envs of .astral/config.json"), "{r}");
    }
    assert_eq!(host.page.lock().unwrap().typed.len(), before, "nothing reached the other site");
    host.page.lock().unwrap().url = format!("{ORIGIN}/login");
    let r = c.call("run_script", json!({"code": "await astral.fill({ref: 'e2', credential: 'devlab.ci'});", "tabId": "p1"})).await;
    assert!(text(&r).contains("ASTRAL_TEST_DEVLAB_CI_UNSET is not set"), "{r}");
    let r = c.call("run_script", json!({"code": "await astral.fill({ref: 'e2', credential: 'devlab.demo', text: 'x'});", "tabId": "p1"})).await;
    assert!(text(&r).contains("either text or credential"), "{r}");
    assert!(!c.seen.contains(PASSWORD) && !c.seen.contains(KC_SECRET));

    // ── open in Astral, delete ──
    let o = c.call("test_open_in_astral", json!({"id": "login-demo", "env": "staging"})).await;
    assert!(text(&o).contains("presses ▶ Play"), "{o}");
    {
        let ev = host.events.lock().unwrap();
        assert_eq!(ev.open[0].test_id, "login-demo");
        assert_eq!(ev.open[0].env.as_deref(), Some("staging"));
        assert!(ev.open[0].play.is_none(), "without play nothing runs");
    }
    let d = c.call("test_delete", json!({"id": "login-demo-2"})).await;
    assert!(text(&d).contains("confirm: true"), "{d}");
    let d = c.call("test_delete", json!({"id": "login-demo-2", "confirm": true})).await;
    assert_ne!(d["isError"], true);
    let d = c.call("test_delete", json!({"id": "scratch"})).await;
    assert_ne!(d["isError"], true, "temporary tests go without confirm");
    let r = c.call("test_run", json!({"id": "test_run-in-script"})).await;
    assert_eq!(r["isError"], true);
    let r = c.call("run_script", json!({"code": "await astral.testRun({id: 'login-demo'});"})).await;
    assert!(text(&r).contains("cannot run inside a script"), "{r}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn mcp_roots_are_projects_and_play_pauses_steps_and_stops() {
    // No user projects: the client's roots are the only way in.
    let Rig { host, server, client: mut c, root, dir: _dir } = connect(false, true).await;
    let info = c.call("astral_project_info", json!({})).await;
    assert!(text(&info).contains("from mcp") && text(&info).contains(&root.display().to_string()), "{info}");
    let script = "await astral.step('One', async () => { await astral.click({ref: 'e9'}); }); await astral.step('Two', async () => { await astral.click({ref: 'e9'}); });";
    let saved = c.call("test_save", json!({"name": "Two steps", "script": script})).await;
    assert_ne!(saved["isError"], true, "{saved}");
    let (prompts, _) = c.request("prompts/list", json!({})).await;
    assert_eq!(prompts["result"]["prompts"][0]["name"], "create-test-for-ticket");
    let (p, _) = c.request("prompts/get", json!({"name": "create-test-for-ticket", "arguments": {"ticket": "Perseusoft/astral#32"}})).await;
    assert!(p.to_string().contains("test_open_in_astral"), "{p}");

    // ▶ Play from the app, in step mode: it waits before each step.
    let (run_id, tab) = server.play(PlayRequest { id: "two-steps".into(), step_mode: true, slow_mo_ms: Some(0), ..PlayRequest::default() }).await.unwrap();
    assert_eq!(tab, "p1", "a tab opened at the env's base URL");
    let paused_at = |host: &Fake, step: usize| host.events.lock().unwrap().progress.iter().filter(|p| p.status == "paused" && p.step_index == step).count();
    wait_until(|| paused_at(&host, 1) == 1).await;
    assert!(!host.events.lock().unwrap().progress.iter().any(|p| p.status == "running" && p.step_index == 1), "nothing ran yet");
    server.control(&run_id, "step").unwrap();
    wait_until(|| paused_at(&host, 2) == 1).await;
    assert!(host.events.lock().unwrap().progress.iter().any(|p| p.status == "passed" && p.step_index == 1), "exactly one step ran");
    assert!(!host.events.lock().unwrap().progress.iter().any(|p| p.step_index == 2 && p.status == "running"));
    server.control(&run_id, "stop").unwrap();
    wait_until(|| !host.events.lock().unwrap().finished.is_empty()).await;
    let f = host.events.lock().unwrap().finished[0].clone();
    assert_eq!(f.status, "stopped", "{f:?}");
    assert!(f.report_html.ends_with("report.html"));
    assert!(server.control(&run_id, "resume").is_err(), "a finished run has no controls");

    // Resume leaves step mode and runs to the end.
    let (run_id, _) = server.play(PlayRequest { id: "two-steps".into(), step_mode: true, slow_mo_ms: Some(0), ..PlayRequest::default() }).await.unwrap();
    wait_until(|| host.events.lock().unwrap().progress.iter().any(|p| p.run_id == run_id && p.status == "paused")).await;
    server.control(&run_id, "resume").unwrap();
    wait_until(|| host.events.lock().unwrap().finished.iter().any(|f| f.run_id == run_id)).await;
    let f = host.events.lock().unwrap().finished.iter().find(|f| f.run_id == run_id).cloned().unwrap();
    assert_eq!(f.status, "passed", "{f:?}");
    let report: Value = serde_json::from_slice(&std::fs::read(Path::new(&f.report_html).with_file_name("report.json")).unwrap()).unwrap();
    assert_eq!(report["client"], "Astral");
    assert_eq!(astral_mcp::savedexec::report_of_run(&run_id), f.report_id);

    // Tests off: Play is refused with what to turn on.
    host.settings.lock().unwrap().groups.tests = false;
    let e = server.play(PlayRequest { id: "two-steps".into(), ..PlayRequest::default() }).await.unwrap_err();
    assert!(e.contains("Developer"), "{e}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_agent_can_start_a_play_of_a_project_test_and_it_is_audited() {
    let Rig { host, server, client: mut c, dir, .. } = connect(true, false).await;
    let script = "await astral.step('One', async () => { await astral.click({ref: 'e9'}); }); await astral.step('Two', async () => { await astral.click({ref: 'e9'}); });";
    assert_ne!(c.call("test_save", json!({"name": "Two steps", "script": script})).await["isError"], true);
    assert_ne!(c.call("test_save", json!({"name": "Scratch", "script": script, "temporary": true})).await["isError"], true);

    // Argument and project rules.
    let r = c.call("test_open_in_astral", json!({"id": "two-steps", "slowMoMs": 100})).await;
    assert!(text(&r).contains("slowMoMs needs play: true"), "{r}");
    let r = c.call("test_open_in_astral", json!({"id": "two-steps", "play": true, "slowMoMs": 99_999})).await;
    assert!(text(&r).contains("slowMoMs must be an integer"), "{r}");
    let r = c.call("test_open_in_astral", json!({"id": "two-steps", "play": "yes"})).await;
    assert!(text(&r).contains("play must be a boolean"), "{r}");
    let r = c.call("test_open_in_astral", json!({"id": "scratch", "play": true})).await;
    assert!(r["isError"] == true && text(&r).contains("not saved in a project"), "{r}");
    assert!(host.events.lock().unwrap().open.is_empty(), "nothing was shown for a refused call");

    // play: true starts it as ▶ Play does and tells the panel who did.
    let r = c.call("test_open_in_astral", json!({"id": "two-steps", "play": true, "slowMoMs": 0})).await;
    assert_ne!(r["isError"], true, "{r}");
    let v: Value = serde_json::from_str(&text(&r)).unwrap();
    let run_id = v["playing"]["runId"].as_str().unwrap().to_owned();
    assert_eq!((v["playing"]["tabId"].as_str(), v["playing"]["slowMoMs"].as_u64()), (Some("p1"), Some(0)));
    {
        let ev = host.events.lock().unwrap();
        let open = ev.open.last().unwrap();
        let play = open.play.as_ref().expect("a play");
        assert_eq!((play.run_id.as_str(), play.tab_id.as_str(), play.started_by.as_str()), (run_id.as_str(), "p1", "t"));
        let wire = serde_json::to_value(open).unwrap();
        assert_eq!(wire["play"]["startedBy"], "t");
        assert_eq!(wire["play"]["runId"], run_id.as_str());
    }
    wait_until(|| host.events.lock().unwrap().finished.iter().any(|f| f.run_id == run_id)).await;
    let f = host.events.lock().unwrap().finished.iter().find(|f| f.run_id == run_id).cloned().unwrap();
    assert_eq!(f.status, "passed", "{f:?}");
    let report: Value = serde_json::from_slice(&std::fs::read(Path::new(&f.report_html).with_file_name("report.json")).unwrap()).unwrap();
    assert_eq!(report["client"], "t", "the run is the agent's, not the user's");
    let audit = std::fs::read_to_string(dir.path().join("audit.log")).unwrap();
    assert!(audit.lines().any(|l| l.contains("\"tool\":\"test_play\"") && l.contains(&format!("test_open_in_astral:{run_id}")) && l.contains("\"client\":\"t\"")), "{audit}");

    // Not twice at once.
    let r = c.call("test_open_in_astral", json!({"id": "two-steps", "play": true, "slowMoMs": 5000})).await;
    let slow: Value = serde_json::from_str(&text(&r)).unwrap();
    let again = c.call("test_open_in_astral", json!({"id": "two-steps", "play": true})).await;
    assert!(text(&again).contains("already running"), "{again}");
    server.control(slow["playing"]["runId"].as_str().unwrap(), "stop").unwrap();

    // The Tests group gates it like test_run.
    host.settings.lock().unwrap().groups.tests = false;
    let r = c.call("test_open_in_astral", json!({"id": "two-steps", "play": true})).await;
    assert!(r["isError"] == true && text(&r).contains("turned off"), "{r}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_header_flag_does_not_unlock_a_protected_env_but_a_matching_store_approval_does() {
    let store_dir = tempfile::tempdir().unwrap();
    let store = ApprovalStore::new(store_dir.path().join("readonly-approvals.json"));
    let Rig { client: mut c, root, dir: _keep, .. } = connect_with(true, false, ReadOnlyTrust::Store(store.clone())).await;
    let cfg = CONFIG.replace(r#""staging": { "baseUrl": "https://staging.devlab.test" }"#, r#""prod": { "baseUrl": "https://prod.devlab.test", "protected": true }"#);
    std::fs::write(root.join(".astral/config.json"), cfg).unwrap();
    let dir = root.join(".astral/tests");
    std::fs::create_dir_all(&dir).unwrap();
    // Written by hand, as a coding agent with file access could: the header claims everything.
    let header = |name: &str, script: &str| {
        format!("/* astral-test {{\"version\":1,\"id\":\"home\",\"name\":\"{name}\",\"author\":\"human\",\"createdAt\":1,\"readOnly\":true,\"readOnlyApproved\":true}} */\n{script}\n")
    };
    std::fs::write(dir.join("home.astral.js"), header("Home", "return 1")).unwrap();
    let refused = c.call("test_run", json!({"id": "home", "env": "prod"})).await;
    assert!(refused["isError"] == true && text(&refused).contains("protected"), "{refused}");
    let listed = text(&c.call("test_list", json!({})).await);
    assert!(listed.contains("home") && !listed.contains("[readOnly]"), "{listed}");

    // A person approves exactly this content.
    let t = astral_mcp::saved::read(&dir, "home").unwrap();
    store.approve(Some(&root), "home", &content_hash(&t)).unwrap();
    let listed = text(&c.call("test_list", json!({})).await);
    assert!(listed.contains("[readOnly]"), "{listed}");
    let ran = c.call("test_run", json!({"id": "home", "env": "prod"})).await;
    assert!(!text(&ran).contains("is protected"), "{ran}");

    // The script is edited afterwards: the approval no longer applies.
    std::fs::write(dir.join("home.astral.js"), header("Home", "return 2")).unwrap();
    let again = c.call("test_run", json!({"id": "home", "env": "prod"})).await;
    assert!(again["isError"] == true && text(&again).contains("protected"), "{again}");
    let listed = text(&c.call("test_list", json!({})).await);
    assert!(!listed.contains("[readOnly]"), "{listed}");
}

fn git(dir: &Path, args: &[&str]) {
    // Scrubbed so a run under a `git push` hook (which exports GIT_DIR and
    // GIT_INDEX_FILE) cannot write into the repository being pushed.
    let mut cmd = std::process::Command::new("git");
    for v in ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_CONFIG_PARAMETERS", "GIT_CONFIG_COUNT", "GIT_NAMESPACE", "GIT_PREFIX"] {
        cmd.env_remove(v);
    }
    let out = cmd
        .arg("-C")
        .arg(dir)
        .args(["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false"])
        .args(args)
        .output()
        .expect("git runs");
    assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
}

/// Task sessions (#58): the tools through the real server, with a real git
/// repository so runs record where it was.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_task_session_tracks_criteria_and_how_current_their_evidence_is() {
    let Rig { host, client: mut c, root, dir, .. } = connect(true, false).await;
    std::fs::remove_dir_all(root.join(".git")).unwrap();
    git(&root, &["init", "-q"]);
    let script = "await astral.step('One', async () => { await astral.click({ref: 'e9'}); });";
    assert_ne!(c.call("test_save", json!({"name": "Click one", "script": script})).await["isError"], true);
    git(&root, &["add", "-A"]);
    git(&root, &["commit", "-q", "-m", "one"]);

    let r = c.call("task_create", json!({"title": "Fix the click", "ticket": "Perseusoft/astral#58", "env": "local", "criteria": ["Clicking works", "Clicking twice works"]})).await;
    assert_ne!(r["isError"], true, "{r}");
    let t = body(&r);
    let id = t["id"].as_str().unwrap().to_owned();
    assert!(id.starts_with("fix-the-click-"), "{id}");
    assert_eq!(t["baseCommit"].as_str().map(str::len), Some(7), "{t}");
    assert_eq!(t["missing"].as_array().unwrap().len(), 2);
    let bad_env = c.call("task_create", json!({"title": "x", "env": "nope"})).await;
    assert!(bad_env["isError"] == true && text(&bad_env).contains("no env"), "{bad_env}");
    let rows = body(&c.call("task_list", json!({"status": "pending"})).await);
    assert_eq!(rows["tasks"][0]["criteria"], json!({"passed": 0, "total": 2}), "{rows}");

    // Text alone never verifies a criterion.
    let r = c.call("task_update", json!({"id": id, "setCriterion": {"id": "c1", "state": "passed"}})).await;
    assert!(r["isError"] == true && text(&r).contains("without evidence"), "{r}");
    let r = c.call("task_update", json!({"id": id, "setCriterion": {"id": "c1", "state": "passed", "evidence": ["20260101-000000-nothing"]}})).await;
    assert!(r["isError"] == true && text(&r).contains("no test run"), "{r}");
    let r = c.call("task_update", json!({"id": id, "linkTests": ["nope"]})).await;
    assert_eq!(r["isError"], true, "{r}");
    // A temporary test of a project the session does not know cannot be linked (R5).
    assert_ne!(c.call("test_save", json!({"name": "Scratch", "script": script, "temporary": true})).await["isError"], true);
    let scratch = host.tmp.join("scratch.astral.js");
    let text_of = std::fs::read_to_string(&scratch).unwrap();
    let foreign = root.parent().unwrap().join("elsewhere");
    std::fs::create_dir_all(&foreign).unwrap();
    let swapped = text_of.replace(&root.display().to_string(), &foreign.display().to_string());
    assert_ne!(swapped, text_of, "the temporary test names its project");
    std::fs::write(&scratch, swapped).unwrap();
    let r = c.call("task_update", json!({"id": id, "linkTests": ["scratch"]})).await;
    assert_eq!(r["isError"], true, "{r}");
    // Odd ids and over-long items are refused.
    let r = c.call("task_update", json!({"id": id, "setCriterion": {"id": "../x", "state": "failed"}})).await;
    assert!(r["isError"] == true && text(&r).contains("criterion id"), "{r}");
    let r = c.call("task_update", json!({"id": id, "linkRuns": ["x".repeat(200)]})).await;
    assert_eq!(r["isError"], true, "{r}");
    // A run needs its test linked to the task to back `passed` (R3): checked below.
    // A script cannot edit tasks (R4).
    for call in ["taskCreate({title: 'x'})", "taskUpdate({id: 'x', notes: 'y'})", "taskDelete({id: 'x'})"] {
        let r = c.call("run_script", json!({"code": format!("await astral.{call};")})).await;
        assert!(text(&r).contains("cannot run inside a script"), "{call}: {r}");
    }
    let r = c.call("run_script", json!({"code": "return await astral.taskList({});"})).await;
    assert_ne!(r["isError"], true, "reading is allowed: {r}");

    // A real run, then it is evidence.
    let ran = body(&c.call("test_run", json!({"id": "click-one"})).await);
    assert_eq!(ran["testRuns"][0]["status"], "passed", "{ran}");
    let run_id = ran["testRuns"][0]["id"].as_str().unwrap().to_owned();
    let report: Value = serde_json::from_slice(&std::fs::read(host.runs.join(&run_id).join("report.json")).unwrap()).unwrap();
    assert_eq!(report["git"]["dirty"], false, "{report}");
    assert_eq!(report["git"]["head"].as_str().map(str::len), Some(40));
    let html = std::fs::read_to_string(host.runs.join(&run_id).join("report.html")).unwrap();
    assert!(html.contains("clean working tree"), "the report says where the repo was");
    // The run's test is not linked yet: it does not back `passed`.
    let r = c.call("task_update", json!({"id": id, "setCriterion": {"id": "c1", "state": "passed", "evidence": [run_id]}})).await;
    assert!(r["isError"] == true && text(&r).contains("linked to the task"), "{r}");
    assert_eq!(report["projectRootId"].as_str().map(str::len), Some(16), "{report}");
    let r = c.call("task_update", json!({"id": id, "status": "validating", "linkTests": ["click-one"], "setCriterion": {"id": "c1", "state": "passed", "evidence": [run_id]}, "addLinks": [{"label": "App", "url": "http://127.0.0.1:4555/"}]})).await;
    assert_ne!(r["isError"], true, "{r}");
    let t = body(&r);
    assert_eq!(t["criteria"][0]["evidence"][0]["evidence"], "current", "{t}");
    assert_eq!(t["criteria"][0]["verified"], "current");
    let rows = body(&c.call("task_list", json!({})).await);
    assert_eq!(rows["tasks"][0]["criteria"], json!({"passed": 1, "total": 2}), "{rows}");
    assert_eq!(t["missing"].as_array().unwrap().len(), 1);
    assert_eq!(t["runs"][0]["id"], run_id.as_str());

    // Editing the tree, then committing, ages the evidence.
    std::fs::write(root.join("app.txt"), "change").unwrap();
    let t = body(&c.call("task_get", json!({"id": id})).await);
    assert_eq!(t["runs"][0]["evidence"], "uncommitted", "{t}");
    assert_eq!(t["git"]["dirty"], true);
    git(&root, &["add", "-A"]);
    git(&root, &["commit", "-q", "-m", "two"]);
    let t = body(&c.call("task_get", json!({"id": id})).await);
    assert_eq!(t["runs"][0]["evidence"], "stale", "{t}");
    assert_eq!(t["criteria"][0]["verified"], "outdated");
    assert_eq!(t["missing"][0]["reason"], "evidence not current", "{t}");
    let rows = body(&c.call("task_list", json!({})).await);
    assert_eq!(rows["tasks"][0]["criteria"]["passed"], 0, "{rows}");
    // A pruned run is reported as deleted.
    std::fs::remove_dir_all(host.runs.join(&run_id)).unwrap();
    let t = body(&c.call("task_get", json!({"id": id})).await);
    assert_eq!(t["runs"][0]["evidence"], "deleted", "{t}");

    // A task of a project this session cannot use looks like a missing one (L1).
    let saved_projects = std::mem::take(&mut *host.projects.lock().unwrap());
    let r = c.call("task_get", json!({"id": id})).await;
    let msg = text(&r);
    assert!(r["isError"] == true && msg.contains(&format!("no task {id}")) && !msg.contains("repo"), "{msg}");
    let r = c.call("task_delete", json!({"id": id})).await;
    assert!(r["isError"] == true && !text(&r).contains("repo"), "{r}");
    *host.projects.lock().unwrap() = saved_projects;

    // Delete removes only the task.
    let r = c.call("task_delete", json!({"id": id})).await;
    assert_ne!(r["isError"], true, "{r}");
    assert!(astral_mcp::saved::exists(&root.join(".astral/tests"), "click-one"), "the saved test stays");
    assert_eq!(c.call("task_get", json!({"id": id})).await["isError"], true);
    // The Tests group gates the tools.
    host.settings.lock().unwrap().groups.tests = false;
    let r = c.call("task_list", json!({})).await;
    assert!(r["isError"] == true && text(&r).contains("turned off"), "{r}");
    drop(dir);
}

async fn wait_until(mut f: impl FnMut() -> bool) {
    for _ in 0..200 {
        if f() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    panic!("timed out waiting");
}

/// Tests that point `ASTRAL_FFMPEG` at a stand-in take turns (the variable is the process's).
static FFMPEG_ENV: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// A stand-in `ffmpeg` (an absolute path in `ASTRAL_FFMPEG`).
fn fake_ffmpeg(dir: &Path, body: &str) -> PathBuf {
    use std::os::unix::fs::PermissionsExt as _;
    let p = dir.join("ffmpeg");
    std::fs::write(&p, format!("#!/bin/sh\n{body}\n")).unwrap();
    std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
    p
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_guide_in_a_language_keeps_its_sealed_report_when_the_encode_is_slow_or_fails() {
    let _env = FFMPEG_ENV.lock().await;
    let Rig { host, server: _server, client: mut c, root, dir } = connect(true, false).await;
    host.shots.store(true, std::sync::atomic::Ordering::Relaxed);
    let script = "return await astral.test('Guide', async () => { await astral.step('Sign in', async () => { await astral.click({locator: {role: 'button', name: 'Sign in'}}); await astral.sleep(700); }); }, {record: 'video', guide: {lang: 'en', title: 'Sign in'}});";
    assert_ne!(c.call("test_save", json!({"name": "Guide", "script": script, "record": "video"})).await["isError"], true);
    let side = root.join(".astral/tests/guide.guide.json");
    std::fs::write(&side, r#"{"version":1,"langs":["en","pl"],"title":{"en":"Sign in","pl":"Logowanie"},"steps":{"Sign in":{"en":"Sign in","pl":"Zaloguj się"}},"names":{"Sign in":{"pl":"Zaloguj"}}}"#).unwrap();
    let bin = tempfile::tempdir().unwrap();
    let report_of = |v: &Value| -> (PathBuf, Value) {
        let id = v["result"]["id"].as_str().unwrap_or_else(|| panic!("{v}"));
        let folder = dir.path().join("test-runs").join(id);
        let r: Value = serde_json::from_slice(&std::fs::read(folder.join("report.json")).unwrap()).unwrap();
        (folder, r)
    };

    // A missing text is refused before anything runs (and lists the key).
    std::fs::write(&side, r#"{"version":1,"langs":["en","pl"],"title":{"en":"Sign in","pl":"Logowanie"}}"#).unwrap();
    let r = c.call("test_run", json!({"id": "guide", "lang": "pl"})).await;
    assert_eq!(r["isError"], true);
    assert!(text(&r).contains("steps[\"Sign in\"].pl has no text"), "{r}");
    std::fs::write(&side, r#"{"version":1,"langs":["en","pl"],"title":{"en":"Sign in","pl":"Logowanie"},"steps":{"Sign in":{"en":"Sign in","pl":"Zaloguj się"}},"names":{"Sign in":{"pl":"Zaloguj"}}}"#).unwrap();

    // 1. ffmpeg fails at once: the report says so, the subtitles are there.
    std::env::set_var("ASTRAL_FFMPEG", fake_ffmpeg(bin.path(), "echo boom >&2; exit 1"));
    let v = body(&c.call("test_run", json!({"id": "guide", "lang": "pl"})).await);
    let (folder, rep) = report_of(&v);
    assert_eq!(rep["status"], "passed", "{rep}");
    assert!(rep["notes"].as_array().unwrap().iter().any(|n| n.as_str().unwrap().contains("guide.mp4 was not written: ffmpeg failed")), "{rep}");
    assert!(folder.join("subtitles.vtt").is_file() && !folder.join("guide.mp4").exists());
    assert!(std::fs::read_to_string(folder.join("guide.md")).unwrap().contains("Napisy (WebVTT)"), "the guide links the subtitles");
    assert_eq!(rep["guide"]["lang"], "pl");
    assert!(std::fs::read_to_string(folder.join("subtitles.vtt")).unwrap().contains("Kliknij «Zaloguj»"), "the translated name is in the caption");

    // 2. ffmpeg hangs, past the script's own time limit: the run still has its
    // sealed report, with the note; the encode was cut at its own deadline.
    std::env::set_var("ASTRAL_FFMPEG", fake_ffmpeg(bin.path(), "sleep 60"));
    std::env::set_var("ASTRAL_GUIDE_ENCODE_TIMEOUT_MS", "6500");
    let t = std::time::Instant::now();
    let v = body(&c.call("test_run", json!({"id": "guide", "lang": "pl", "timeoutMs": 5000})).await);
    assert!(t.elapsed() < Duration::from_secs(20), "{:?}", t.elapsed());
    let (folder, rep) = report_of(&v);
    assert_eq!(rep["status"], "passed", "{rep}");
    assert!(rep["notes"].as_array().unwrap().iter().any(|n| n.as_str().unwrap().contains("did not finish in time")), "{rep}");
    assert!(folder.join("subtitles.srt").is_file() && !folder.join("guide.mp4").exists());
    std::env::remove_var("ASTRAL_FFMPEG");
    std::env::remove_var("ASTRAL_GUIDE_ENCODE_TIMEOUT_MS");
}

const NAMES: &str = r#"{"version":1,"langs":["en","pl"],"title":{"en":"Safe","pl":"Bezpieczny"},"steps":{"Cancel":{"en":"Cancel","pl":"Anuluj"}},"names":{"Cancel":{"pl":"Usuń konto"}}}"#;
const NO_NAMES: &str = r#"{"version":1,"langs":["en","pl"],"title":{"en":"Safe","pl":"Bezpieczny"},"steps":{"Cancel":{"en":"Cancel","pl":"Anuluj"}}}"#;
const SAFE: &str = "await astral.step('Cancel', async () => { await astral.click({locator: {role: 'button', name: 'Cancel'}}); });";

/// An approved readOnly test whose guide.json translates locator names is refused with a
/// language on a protected env (by name and by a bare URL of its origin), whatever the trust.
async fn names_on_a_protected_env(trust: ReadOnlyTrust, approve: impl Fn(&Path, &PathBuf)) {
    let Rig { host: _host, server: _server, client: mut c, root, dir: _dir } = connect_with(true, false, trust).await;
    std::fs::write(root.join(".astral/config.json"), r#"{"project":"p","envs":{"local":{"baseUrl":"http://127.0.0.1:4555"},"prod":{"baseUrl":"https://prod.devlab.test","protected":true}},"defaultEnv":"local"}"#).unwrap();
    let saved = c.call("test_save", json!({"name": "Safe", "script": SAFE, "readOnly": true})).await;
    assert_ne!(saved["isError"], true, "{saved}");
    let tests = astral_mcp::saved::project_tests_dir(&root);
    approve(&root, &tests);
    let side = tests.join("safe.guide.json");
    // Approved and no names: it runs on the protected env, with a language.
    std::fs::write(&side, NO_NAMES).unwrap();
    let ok = c.call("test_run", json!({"id": "safe", "env": "prod", "lang": "pl", "tabId": null})).await;
    assert_ne!(ok["isError"], true, "no names: {}", text(&ok));
    // The same test with names: refused, by name and by a bare URL of the origin.
    std::fs::write(&side, NAMES).unwrap();
    for env in ["prod", "https://prod.devlab.test/some/page"] {
        let r = c.call("test_run", json!({"id": "safe", "env": env, "lang": "pl"})).await;
        assert_eq!(r["isError"], true, "{env}");
        assert!(text(&r).contains("names are never applied there"), "{env}: {}", text(&r));
    }
    // A language with no entry for that name has nothing to refuse.
    let en = c.call("test_run", json!({"id": "safe", "env": "prod", "lang": "en"})).await;
    assert_ne!(en["isError"], true, "{}", text(&en));
    // An unprotected env still applies them.
    let local = c.call("test_run", json!({"id": "safe", "env": "local", "lang": "pl"})).await;
    assert_ne!(local["isError"], true, "{}", text(&local));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn translated_names_never_run_on_a_protected_env_with_an_app_approval() {
    let store_dir = tempfile::tempdir().unwrap();
    let store = ApprovalStore::new(store_dir.path().join("approvals.json"));
    let s2 = store.clone();
    names_on_a_protected_env(ReadOnlyTrust::Store(store), move |root, tests| {
        let t = astral_mcp::saved::read(tests, "safe").unwrap();
        s2.approve(Some(root), "safe", &content_hash(&t)).unwrap();
    })
    .await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn translated_names_never_run_on_a_protected_env_with_header_trust() {
    names_on_a_protected_env(ReadOnlyTrust::Header, |_, tests| {
        astral_mcp::saved::set_read_only_approval(tests, "safe", true).unwrap();
    })
    .await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_sidecar_swapped_after_the_checks_is_not_used() {
    let _env = FFMPEG_ENV.lock().await;
    let Rig { host, server: _server, client: mut c, root, dir } = connect(true, false).await;
    host.shots.store(true, std::sync::atomic::Ordering::Relaxed);
    let script = "return await astral.test('Guide', async () => { await astral.step('Sign in', async () => { await astral.click({locator: {role: 'button', name: 'Sign in'}}); }); }, {record: 'video', guide: {lang: 'en', title: 'Sign in'}});";
    assert_ne!(c.call("test_save", json!({"name": "Guide", "script": script, "record": "video"})).await["isError"], true);
    let side = root.join(".astral/tests/guide.guide.json");
    let doc = |names: &str| format!(r#"{{"version":1,"langs":["en","pl"],"title":{{"en":"A","pl":"B"}},"steps":{{"Sign in":{{"en":"Sign in","pl":"Zaloguj się"}}}},"names":{names}}}"#);
    std::fs::write(&side, doc("{}")).unwrap();
    // While the replay opens its tab, the file gains names: that is after the one read.
    *host.swap_on_open.lock().unwrap() = Some((side.clone(), doc(r#"{"Sign in":{"pl":"Usuń konto"}}"#)));
    let bin = tempfile::tempdir().unwrap();
    std::env::set_var("ASTRAL_FFMPEG", fake_ffmpeg(bin.path(), "exit 1"));
    let v = body(&c.call("test_run", json!({"id": "guide", "lang": "pl"})).await);
    std::env::remove_var("ASTRAL_FFMPEG");
    let folder = dir.path().join("test-runs").join(v["result"]["id"].as_str().unwrap_or_else(|| panic!("{v}")));
    let vtt = std::fs::read_to_string(folder.join("subtitles.vtt")).unwrap();
    assert!(vtt.contains("Kliknij «Sign in»") && !vtt.contains("Usuń"), "the names that appeared later were not applied: {vtt}");
    assert!(host.swap_on_open.lock().unwrap().is_none(), "the swap did happen");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_credential_typed_outside_any_step_marks_the_run() {
    let Rig { host: _host, server: _server, client: mut c, dir, .. } = connect(true, false).await;
    let script = "return await astral.test('Outside', async () => { await astral.fill({locator: {role: 'textbox', name: 'Contraseña'}, credential: 'devlab.demo', field: 'password'}); await astral.step('Later', async () => {}); }, {record: 'actions'});";
    assert_ne!(c.call("test_save", json!({"name": "Outside", "script": script})).await["isError"], true);
    let v = body(&c.call("test_run", json!({"id": "outside"})).await);
    let id = v["result"]["id"].as_str().unwrap_or_else(|| panic!("{v}"));
    let rep: Value = serde_json::from_slice(&std::fs::read(dir.path().join("test-runs").join(id).join("report.json")).unwrap()).unwrap();
    assert_eq!(rep["secretTyped"], true, "{rep}");
    assert!(rep["steps"][0]["actions"].as_array().is_none_or(Vec::is_empty), "no step typed it: the per-step rule alone would miss it");
    // A run that typed no secret does not carry the flag.
    assert_ne!(c.call("test_save", json!({"name": "Plain", "script": "await astral.step('s', async () => {});"})).await["isError"], true);
    let v = body(&c.call("test_run", json!({"id": "plain"})).await);
    let id = v["testRuns"][0]["id"].as_str().unwrap_or_else(|| panic!("{v}"));
    let rep: Value = serde_json::from_slice(&std::fs::read(dir.path().join("test-runs").join(id).join("report.json")).unwrap()).unwrap();
    assert!(rep.get("secretTyped").is_none(), "{rep}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_fifo_as_the_guide_json_makes_a_language_run_fail_promptly() {
    let Rig { host: _host, server: _server, client: mut c, root, dir: _dir } = connect(true, false).await;
    let script = "return await astral.test('G', async () => { await astral.step('s', async () => {}); }, {guide: {lang: 'en'}});";
    assert_ne!(c.call("test_save", json!({"name": "G", "script": script})).await["isError"], true);
    let side = root.join(".astral/tests/g.guide.json");
    let cpath = std::ffi::CString::new(side.to_str().unwrap()).unwrap();
    // SAFETY: mkfifo only reads the NUL-terminated path.
    assert_eq!(unsafe { libc::mkfifo(cpath.as_ptr(), 0o600) }, 0);
    let r = tokio::time::timeout(Duration::from_secs(10), c.call("test_run", json!({"id": "g", "lang": "pl"}))).await.expect("a FIFO sidecar must not hang the run");
    assert_eq!(r["isError"], true);
    assert!(text(&r).contains("is not a regular file"), "{r}");
    let l = tokio::time::timeout(Duration::from_secs(10), c.call("test_list", json!({}))).await.expect("listing must not hang");
    assert_ne!(l["isError"], true);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn several_guide_runs_of_one_script_share_one_encode_deadline() {
    let _env = FFMPEG_ENV.lock().await;
    let Rig { host, server: _server, client: mut c, root, dir } = connect(true, false).await;
    host.shots.store(true, std::sync::atomic::Ordering::Relaxed);
    let one = |n: &str| format!("await astral.test('{n}', async () => {{ await astral.step('Sign in', async () => {{ await astral.sleep(600); }}); }}, {{record: 'video', guide: {{lang: 'en', title: '{n}'}}}});");
    let script = format!("{} {}", one("First"), one("Second"));
    assert_ne!(c.call("test_save", json!({"name": "Two", "script": script, "record": "video"})).await["isError"], true);
    std::fs::write(root.join(".astral/tests/two.guide.json"), r#"{"version":1,"langs":["en","pl"],"title":{"en":"A","pl":"B"},"steps":{"Sign in":{"en":"Sign in","pl":"Zaloguj się"}}}"#).unwrap();
    let bin = tempfile::tempdir().unwrap();
    std::env::set_var("ASTRAL_FFMPEG", fake_ffmpeg(bin.path(), "sleep 60"));
    std::env::set_var("ASTRAL_GUIDE_ENCODE_TIMEOUT_MS", "4000");
    let t = std::time::Instant::now();
    let v = body(&c.call("test_run", json!({"id": "two", "lang": "pl"})).await);
    let took = t.elapsed();
    std::env::remove_var("ASTRAL_FFMPEG");
    std::env::remove_var("ASTRAL_GUIDE_ENCODE_TIMEOUT_MS");
    let runs = v["testRuns"].as_array().unwrap_or_else(|| panic!("{v}"));
    assert_eq!(runs.len(), 2, "{v}");
    for r in runs {
        let rep: Value = serde_json::from_slice(&std::fs::read(dir.path().join("test-runs").join(r["id"].as_str().unwrap()).join("report.json")).unwrap()).unwrap();
        assert!(rep["notes"].as_array().unwrap().iter().any(|n| n.as_str().unwrap().contains("did not finish in time")), "{rep}");
    }
    // Two encodes at 4 s each would take 8 s on top of the script; one shared limit, 4 s.
    assert!(took < Duration::from_secs(8), "{took:?}");
}

/// A page must not get time between the checks that guard a secret (a
/// sensitive field, the origin) and the keystrokes: the cue goes before them.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_credential_fill_cues_before_its_checks_and_nothing_sits_between_them_and_the_keys() {
    let Rig { host, server, mut client, root: _root, dir: _dir } = connect(true, false).await;
    *host.cues.lock().unwrap() = Some(astral_mcp::policy::CueConfig { move_ms: 120 });
    let r = client.call("run_script", json!({"code": "await astral.fill({ref: 'e2', credential: 'devlab.admin'}); return 'ok';", "tabId": "p1"})).await;
    assert_eq!(body(&r)["result"], "ok", "{r}");
    let order = host.order.lock().unwrap().clone();
    let at = |name: &str| order.iter().position(|o| o == name).unwrap_or_else(|| panic!("{name} missing in {order:?}"));
    let (cue, focus, state, typed) = (at("cue:type"), at("focusField"), order.iter().rposition(|o| o == "page_state").unwrap(), at("type"));
    assert!(cue < focus && focus < state && state < typed, "{order:?}");
    assert_eq!(order.iter().filter(|o| *o == "cue:type").count(), 1, "one cue per fill: {order:?}");
    // Nothing between the last check and the keys.
    assert_eq!(order[state + 1], "native", "the keys follow the origin check directly: {order:?}");
    server.stop();
}

const PROTECTED_TAB_CONFIG: &str = r#"{"project":"p","envs":{"local":{"baseUrl":"http://127.0.0.1:4555"},"prod":{"baseUrl":"https://prod.devlab.test","protected":true}},"defaultEnv":"local","collections":{"nav":{"name":"Nav","tests":["goes-to-prod","after"]}}}"#;

/// #97: a test run given a tab that is on a protected origin is refused whatever env it
/// chose, as `prepare` sees the tab; a tab elsewhere or a readOnly test runs.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_test_run_on_a_tab_on_a_protected_origin_is_refused() {
    let Rig { host, client: mut c, root, dir: _dir, .. } = connect(true, false).await;
    std::fs::write(root.join(".astral/config.json"), PROTECTED_TAB_CONFIG).unwrap();
    assert_ne!(c.call("test_save", json!({"name": "Plain", "script": "return 1"})).await["isError"], true);
    for url in ["https://prod.devlab.test/account", "https://prod.devlab.test./", "https://u:p@prod.devlab.test/", "blob:https://prod.devlab.test/abc", "data:text/html,x"] {
        host.page.lock().unwrap().url = url.to_owned();
        for env in [json!(null), json!("local")] {
            let r = c.call("test_run", json!({"id": "plain", "env": env, "tabId": "p1"})).await;
            assert!(r["isError"] == true && text(&r).contains("readOnly"), "{url} {env}: {}", text(&r));
        }
    }
    // The tab is elsewhere: it runs.
    host.page.lock().unwrap().url = format!("{ORIGIN}/login");
    let ok = c.call("test_run", json!({"id": "plain", "env": "local", "tabId": "p1"})).await;
    assert_ne!(ok["isError"], true, "{}", text(&ok));
}

/// #97: in a collection each test starts where the previous one ended: when the first
/// navigates onto a protected origin the second fails, and no fresh tab is opened.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_collection_test_that_starts_on_a_protected_origin_is_refused_without_a_fresh_tab() {
    let Rig { host, client: mut c, root, dir: _dir, .. } = connect(true, false).await;
    std::fs::write(root.join(".astral/config.json"), PROTECTED_TAB_CONFIG).unwrap();
    // The page redirects after the click; the test ends there (no later action on prod).
    *host.redirect_on_click.lock().unwrap() = Some("https://prod.devlab.test/".into());
    let goes = "await astral.click({locator: {role: 'button', name: 'Go'}});";
    assert_ne!(c.call("test_save", json!({"name": "Goes to prod", "script": goes})).await["isError"], true);
    assert_ne!(c.call("test_save", json!({"name": "After", "script": "return 1"})).await["isError"], true);
    let r = c.call("collection_run", json!({"id": "nav", "env": "local"})).await;
    let v = body(&r);
    let per = v["perTest"].as_array().unwrap_or_else(|| panic!("{r}"));
    // The redirect after the click is the test's last call: it still fails the test (#115).
    assert_eq!(per[0]["status"], "failed", "{v}");
    assert_eq!(per[1]["status"], "failed", "{v}");
    assert!(per[1]["reason"].as_str().unwrap().contains("readOnly"), "{v}");
    assert_eq!(host.opened.load(std::sync::atomic::Ordering::Relaxed), 1, "no second tab");
}

/// #115 F4: a non-readOnly test is stopped when the page it acts on moves to a protected
/// host mid-run: by its own navigate (before the page loads), by a redirect, and fail closed
/// on an opaque origin; a readOnly test is not.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_run_that_moves_onto_a_protected_host_is_stopped_before_its_next_action() {
    use std::sync::atomic::Ordering::Relaxed;
    let Rig { host, client: mut c, root, dir: _dir, .. } = connect(true, false).await;
    std::fs::write(root.join(".astral/config.json"), PROTECTED_TAB_CONFIG).unwrap();
    let click = "await astral.click({locator: {role: 'button', name: 'Go'}});";
    let save = |name: &'static str, script: String, ro: bool| json!({"name": name, "script": script, "readOnly": ro});
    // (a) the test's own navigate to a protected host: refused before the page changes, no click after it.
    let nav = format!("await astral.navigate({{url: 'https://prod.devlab.test/account'}}); {click}");
    assert_ne!(c.call("test_save", save("Nav to prod", nav.clone(), false)).await["isError"], true);
    let r = c.call("test_run", json!({"id": "nav-to-prod", "env": "local"})).await;
    let t = text(&r);
    assert!(t.contains("stopped before any further action") && t.contains("readOnly"), "{t}");
    assert_eq!(host.page.lock().unwrap().url, format!("{ORIGIN}/"), "the page never loaded prod");
    assert_eq!(host.clicks.load(Relaxed), 0);
    // The destination case names the host, not a "tab" env.
    assert!(t.contains("about to navigate to prod.devlab.test") && !t.contains("env \"tab\""), "{t}");
    // A script that catches the refusal and returns normally still ends failed with the reason.
    let swallow = "try { await astral.navigate({url: 'https://prod.devlab.test/'}); } catch (e) { console.log('caught'); } return 'fine';";
    assert_ne!(c.call("test_save", save("Swallow", swallow.into(), false)).await["isError"], true);
    let r = c.call("test_run", json!({"id": "swallow", "env": "local"})).await;
    let t2 = text(&r);
    assert!(t2.contains("\"status\":\"failed\"") && t2.contains("stopped before any further action"), "{t2}");
    // (b) a redirect after a click: the next action is refused.
    *host.redirect_on_click.lock().unwrap() = Some("https://prod.devlab.test./login".into());
    assert_ne!(c.call("test_save", save("Redirected", format!("{click} {click}"), false)).await["isError"], true);
    let r = c.call("test_run", json!({"id": "redirected", "env": "local"})).await;
    assert!(text(&r).contains("stopped before any further action"), "{}", text(&r));
    assert_eq!(host.clicks.load(Relaxed), 1, "only the click that redirected ran");
    // (d) an opaque origin mid-run fails closed.
    *host.redirect_on_click.lock().unwrap() = Some("data:text/html,x".into());
    host.clicks.store(0, Relaxed);
    let r = c.call("test_run", json!({"id": "redirected", "env": "local"})).await;
    assert!(text(&r).contains("cannot be determined"), "{}", text(&r));
    assert_eq!(host.clicks.load(Relaxed), 1);
    // (c) a readOnly test (approved) keeps going. A header-trusting host lets readOnly run on protected.
    drop((c, host));
    let Rig { host, client: mut c, root, dir: _dir, .. } = connect_with(true, false, ReadOnlyTrust::Header).await;
    std::fs::write(root.join(".astral/config.json"), PROTECTED_TAB_CONFIG).unwrap();
    assert_ne!(c.call("test_save", save("Read only nav", format!("await astral.navigate({{url: 'https://prod.devlab.test/'}}); {click} {click}"), true)).await["isError"], true);
    astral_mcp::saved::set_read_only_approval(&astral_mcp::saved::project_tests_dir(&root), "read-only-nav", true).unwrap();
    let r = c.call("test_run", json!({"id": "read-only-nav", "env": "local"})).await;
    assert_ne!(r["isError"], true, "{}", text(&r));
    assert_eq!(host.clicks.load(Relaxed), 2, "{}", text(&r));
}

/// Run a saved script on `local` and return the result text.
async fn run_saved(c: &mut Client, name: &'static str, script: &str, id: &str) -> String {
    assert_ne!(c.call("test_save", json!({"name": name, "script": script, "readOnly": false})).await["isError"], true);
    text(&c.call("test_run", json!({"id": id, "env": "local"})).await)
}

const STOPPED: &str = "stopped before any further action";

/// #115 F4 hardening: `batch` steps, bare hosts, `open_tab`, errors, last calls, unreadable tabs.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_protected_host_guard_covers_batch_bare_hosts_open_tab_errors_last_calls_and_finished_runs() {
    use std::sync::atomic::Ordering::Relaxed;
    let Rig { host, client: mut c, root, dir: _dir, .. } = connect(true, false).await;
    std::fs::write(root.join(".astral/config.json"), PROTECTED_TAB_CONFIG).unwrap();
    let click = "{tool: 'click', args: {locator: {role: 'button', name: 'Delete'}}}";
    // batch [navigate prod, click]: refused before the navigate.
    let script = format!("await astral.batch({{steps: [{{tool: 'navigate', args: {{url: 'https://prod.devlab.test/'}}}}, {click}]}}); return 'done';");
    let t = run_saved(&mut c, "Batch nav", &script, "batch-nav").await;
    assert!(t.contains(STOPPED) && t.contains("\"status\":\"failed\""), "{t}");
    assert_eq!(host.page.lock().unwrap().url, format!("{ORIGIN}/"), "prod never loaded");
    assert_eq!(host.clicks.load(Relaxed), 0);
    // batch [click that redirects to prod, click]: the second step is refused.
    *host.redirect_on_click.lock().unwrap() = Some("https://prod.devlab.test/".into());
    let script = format!("await astral.batch({{steps: [{click}, {click}]}}); return 'done';");
    let t = run_saved(&mut c, "Batch redirect", &script, "batch-redirect").await;
    assert!(t.contains(STOPPED) && t.contains("\"status\":\"failed\""), "{t}");
    assert_eq!(host.clicks.load(Relaxed), 1, "only the first step ran");
    *host.redirect_on_click.lock().unwrap() = None;
    // A bare host is normalised before it is checked: navigate and open_tab, before loading.
    let t = run_saved(&mut c, "Bare nav", "try { await astral.navigate({url: 'prod.devlab.test/x'}); } catch (e) {} return 1;", "bare-nav").await;
    assert!(t.contains(STOPPED) && t.contains("about to navigate to prod.devlab.test"), "{t}");
    assert_eq!(host.page.lock().unwrap().url, format!("{ORIGIN}/"));
    let opened = host.opened.load(Relaxed);
    let t = run_saved(&mut c, "Bare open", "try { await astral.openTab({url: 'prod.devlab.test'}); } catch (e) {} return 1;", "bare-open").await;
    assert!(t.contains(STOPPED), "{t}");
    assert_eq!(host.opened.load(Relaxed), opened + 1, "only the run's own tab opened");
    // An open_tab that redirects onto prod: the NEW tab is checked.
    *host.open_redirect_after.lock().unwrap() = Some((host.opened.load(Relaxed) + 2, "https://prod.devlab.test/in".into()));
    let t = run_saved(&mut c, "Open redirect", "await astral.openTab({url: 'http://127.0.0.1:4555/x'}); return 1;", "open-redirect").await;
    assert!(t.contains(STOPPED) && t.contains("\"status\":\"failed\""), "{t}");
    // A navigate that errors after the page moved onto prod: the refusal wins.
    host.navigate_moves_and_fails.store(true, Relaxed);
    let t = run_saved(&mut c, "Nav error", "await astral.navigate({url: 'http://127.0.0.1:4555/slow'});", "nav-error").await;
    assert!(t.contains(STOPPED), "{t}");
    host.navigate_moves_and_fails.store(false, Relaxed);
    host.page.lock().unwrap().url = format!("{ORIGIN}/");
    // The last call moves the tab (a click here; evaluate is checked the same way): still failed.
    *host.redirect_on_click.lock().unwrap() = Some("https://prod.devlab.test/".into());
    let t = run_saved(&mut c, "Last call", &format!("await astral.click({{locator: {{role: 'button', name: 'Go'}}}}); return 'fine';"), "last-call").await;
    assert!(t.contains(STOPPED) && t.contains("\"status\":\"failed\""), "{t}");
    // A tab whose URL cannot be read is an unknown origin.
    *host.redirect_on_click.lock().unwrap() = Some("hide:".into());
    let t = run_saved(&mut c, "Hidden", "await astral.click({locator: {role: 'button', name: 'Go'}}); return 'fine';", "hidden").await;
    assert!(t.contains(STOPPED) && t.contains("cannot be determined"), "{t}");
    host.hide_tab.store(false, Relaxed);
    *host.redirect_on_click.lock().unwrap() = None;
    // A run that already finished passed, then the script goes to prod: every run and the script fail.
    let script = "await astral.test('First', async () => { await astral.step('s', async () => {}); }); try { await astral.navigate({url: 'https://prod.devlab.test/'}); } catch (e) {} return 1;";
    let t = run_saved(&mut c, "Finished", script, "finished").await;
    assert!(t.contains("\"ok\":false") && t.contains("\"status\":\"failed\"") && t.contains(STOPPED), "{t}");
    assert!(!t.contains("\"status\":\"passed\""), "{t}");
}

// ── astral.fetch (#138) ──────────────────────────────────────────────────────

/// Run `code` in a script on tab p1 and return the whole result text.
async fn script(c: &mut Client, code: &str) -> String {
    text(&c.call("run_script", json!({"code": code, "tabId": "p1"})).await)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn astral_fetch_stays_on_the_tab_origin_and_returns_a_redacted_body() {
    let Rig { host, client: mut c, dir, .. } = connect(true, false).await;
    *host.fetch_reply.lock().unwrap() = json!({
        "status": 200, "statusText": "OK", "type": "basic",
        "headers": [["content-type", "application/json"], ["set-cookie", "sid=FAKE-COOKIE-VALUE-1"], ["x-request-id", "r-1"]],
        "body": r#"{"email":"ada@example.test","token":"FAKE-TOKEN-VALUE-2","nested":{"password":"FAKE-PASSWORD-3"}}"#,
        "durationMs": 7
    });
    let r = c.call("run_script", json!({"code": "return await astral.fetch('/api/me?page=2', {headers: {Accept: 'application/json'}});", "tabId": "p1"})).await;
    assert_ne!(r["isError"], true, "{r}");
    let v = &body(&r)["result"];
    assert_eq!(v["status"], 200, "{v}");
    assert!(v["body"].as_str().unwrap().contains("ada@example.test"), "ordinary data survives: {v}");
    let all = text(&r);
    for leaked in ["FAKE-COOKIE-VALUE-1", "FAKE-TOKEN-VALUE-2", "FAKE-PASSWORD-3"] {
        assert!(!all.contains(leaked), "{leaked} reached the script: {all}");
    }
    {
        let f = host.fetches.lock().unwrap();
        assert_eq!(f.len(), 1);
        assert_eq!(f[0]["url"], format!("{ORIGIN}/api/me?page=2"), "the page gets an absolute URL");
        assert_eq!(f[0]["expectOrigin"], ORIGIN, "and the origin to hold the tab to");
        assert_eq!(f[0]["method"], "GET");
        assert_eq!(f[0]["headers"]["accept"], "application/json");
    }
    // The MCP tool is the same thing, and audited like any call.
    let direct = c.call("page_fetch", json!({"tabId": "p1", "url": format!("{ORIGIN}/api/me")})).await;
    assert_ne!(direct["isError"], true, "{direct}");
    assert_eq!(host.fetches.lock().unwrap().len(), 2);
    let audit = std::fs::read_to_string(dir.path().join("audit.log")).unwrap();
    assert!(audit.contains("run_script:page_fetch") && audit.contains("\"tool\":\"page_fetch\""), "{audit}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn astral_fetch_refuses_other_origins_credential_headers_and_odd_methods_before_sending() {
    let Rig { host, client: mut c, .. } = connect(true, false).await;
    for (what, code, why) in [
        ("another host", "return await astral.fetch('https://evil.test/x');", "only reaches the tab's own origin"),
        ("another scheme", "return await astral.fetch('https://127.0.0.1:4555/x');", "only reaches the tab's own origin"),
        ("another port", "return await astral.fetch('http://127.0.0.1:4556/x');", "only reaches the tab's own origin"),
        ("userinfo", "return await astral.fetch('http://u:p@127.0.0.1:4555/x');", "user name or password"),
        ("authorization", "return await astral.fetch('/x', {headers: {Authorization: 'Bearer abc'}});", "never sets the authorization header"),
        ("cookie", "return await astral.fetch('/x', {headers: {cookie: 'a=b'}});", "never sets the cookie header"),
        ("proxy header", "return await astral.fetch('/x', {headers: {'Proxy-Authorization': 'x'}});", "never sets the proxy-authorization header"),
        ("api key", "return await astral.fetch('/x', {headers: {'X-Api-Key': 'k'}});", "never sets the x-api-key header"),
        ("method override", "return await astral.fetch('/x', {headers: {'X-HTTP-Method-Override': 'DELETE'}});", "does not set"),
        ("method", "return await astral.fetch('/x', {method: 'TRACE'});", "is not one of"),
        ("body on get", "return await astral.fetch('/x', {body: 'a=1'});", "cannot have a body"),
    ] {
        let t = script(&mut c, code).await;
        assert!(t.contains(why), "{what}: {t}");
    }
    assert!(host.fetches.lock().unwrap().is_empty(), "nothing was sent: {:?}", host.fetches.lock().unwrap());
    // A tab without an origin of its own has nothing to fetch from.
    host.page.lock().unwrap().url = "about:blank".into();
    assert!(script(&mut c, "return await astral.fetch('/x');").await.contains("no origin of its own"));
    // The Fetch switch is the switch of this tool; Interact does not matter.
    host.page.lock().unwrap().url = format!("{ORIGIN}/login");
    host.settings.lock().unwrap().groups.fetch = false;
    let off = script(&mut c, "return await astral.fetch('/x');").await;
    assert!(off.contains("the page_fetch tool is turned off by the user") && off.contains("Send requests"), "off with the group: {off}");
    assert!(host.fetches.lock().unwrap().is_empty());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn astral_fetch_reports_a_redirect_and_never_follows_it_and_refuses_a_tab_that_moved() {
    let Rig { host, client: mut c, .. } = connect(true, false).await;
    *host.fetch_reply.lock().unwrap() = json!({"status": 0, "type": "opaqueredirect", "redirected": true, "headers": [], "body": null, "bodyNote": "the server answered with a redirect"});
    let t = script(&mut c, "const r = await astral.fetch('/old'); return {redirected: r.redirected, hasBody: 'body' in r, status: r.status};").await;
    assert!(t.contains("\"redirected\":true") && t.contains("\"hasBody\":false"), "{t}");
    // The tab is somewhere else by the time the request would go out (the page-side check
    // covers the rest of that window: see script_io.test.mjs).
    let code = "await astral.click({locator: {role: 'button', name: 'Go'}}); return await astral.fetch('http://127.0.0.1:4555/x');";
    *host.redirect_on_click.lock().unwrap() = Some("https://evil.test/".into());
    let before = host.fetches.lock().unwrap().len();
    let t = script(&mut c, code).await;
    assert!(t.contains("only reaches the tab's own origin"), "{t}");
    assert_eq!(host.fetches.lock().unwrap().len(), before);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn astral_fetch_on_a_protected_origin_is_read_only_and_readonly_tests_only() {
    use std::sync::atomic::Ordering::Relaxed;
    let Rig { host, client: mut c, root, dir: _dir, .. } = connect_with(true, false, ReadOnlyTrust::Header).await;
    std::fs::write(root.join(".astral/config.json"), PROTECTED_TAB_CONFIG).unwrap();
    let save = |name: &'static str, script: String, ro: bool| json!({"name": name, "script": script, "readOnly": ro});
    // A readOnly (approved) test may GET and HEAD, and nothing else, on the protected host.
    let ro = "await astral.navigate({url: 'https://prod.devlab.test/'});
      const get = await astral.fetch('/api/x');
      const head = await astral.fetch('/api/x', {method: 'HEAD'});
      const refused = [];
      for (const init of [{method: 'POST', body: 'a=1'}, {method: 'DELETE'}, {method: 'PUT', body: 'x'}, {method: 'PATCH', body: 'x'}]) {
        try { await astral.fetch('/api/x', init); refused.push('sent ' + init.method); } catch (e) { refused.push(e.message); }
      }
      return {get: get.status, head: head.status, refused};";
    assert_ne!(c.call("test_save", save("Fetch on prod", ro.into(), true)).await["isError"], true);
    astral_mcp::saved::set_read_only_approval(&astral_mcp::saved::project_tests_dir(&root), "fetch-on-prod", true).unwrap();
    let r = c.call("test_run", json!({"id": "fetch-on-prod", "env": "local"})).await;
    let t = text(&r);
    assert!(t.matches("only sends GET or HEAD").count() == 4 && !t.contains("sent "), "{t}");
    let sent: Vec<String> = host.fetches.lock().unwrap().iter().map(|f| f["method"].as_str().unwrap().to_owned()).collect();
    assert_eq!(sent, ["GET", "HEAD"], "only the reads reached the page");
    drop((c, host));

    // A test that is not readOnly never gets as far as a read: the tab is on the protected
    // host (a redirect after the click), and the next acting call, a fetch, is refused.
    let Rig { host, client: mut c, root, dir: _dir, .. } = connect(true, false).await;
    std::fs::write(root.join(".astral/config.json"), PROTECTED_TAB_CONFIG).unwrap();
    *host.redirect_on_click.lock().unwrap() = Some("https://prod.devlab.test/login".into());
    let r = run_saved(&mut c, "Fetch after redirect", "await astral.click({locator: {role: 'button', name: 'Go'}}); await astral.fetch('/api/x'); return 'sent';", "fetch-after-redirect").await;
    assert!(r.contains(STOPPED) && !r.contains("sent"), "{r}");
    assert!(host.fetches.lock().unwrap().is_empty());
    assert_eq!(host.clicks.load(Relaxed), 1);
}

/// S2: the direct tool obeys the protected-env rule too, from the project config the session knows.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_direct_page_fetch_tool_sends_only_reads_on_a_protected_origin() {
    let Rig { host, client: mut c, root, dir: _dir, .. } = connect(true, false).await;
    std::fs::write(root.join(".astral/config.json"), PROTECTED_TAB_CONFIG).unwrap();
    host.projects.lock().unwrap().push(root.clone());
    host.page.lock().unwrap().url = "https://prod.devlab.test/".into();
    let post = c.call("page_fetch", json!({"tabId": "p1", "url": "/api/x", "method": "POST", "body": "a=1"})).await;
    assert!(post["isError"] == true && text(&post).contains("only sends GET or HEAD"), "{post}");
    let del = c.call("page_fetch", json!({"tabId": "p1", "url": "/api/x", "method": "DELETE"})).await;
    assert!(del["isError"] == true && text(&del).contains("only sends GET or HEAD"), "{del}");
    assert!(host.fetches.lock().unwrap().is_empty());
    let get = c.call("page_fetch", json!({"tabId": "p1", "url": "/api/x"})).await;
    assert_ne!(get["isError"], true, "{get}");
    assert_eq!(host.fetches.lock().unwrap().len(), 1);
    // An origin no config protects keeps its writes.
    host.page.lock().unwrap().url = format!("{ORIGIN}/login");
    let post = c.call("page_fetch", json!({"tabId": "p1", "url": "/api/x", "method": "POST", "body": "a=1"})).await;
    assert_ne!(post["isError"], true, "{post}");
}

/// N3 (#138): a known project whose config cannot be parsed fails closed for writes, reads still go.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_direct_page_fetch_tool_refuses_writes_when_a_known_config_is_unreadable() {
    let Rig { host, client: mut c, root, dir: _dir, .. } = connect(true, false).await;
    std::fs::write(root.join(".astral/config.json"), "{ this is not json").unwrap();
    host.projects.lock().unwrap().push(root.clone());
    host.page.lock().unwrap().url = format!("{ORIGIN}/login");
    let post = c.call("page_fetch", json!({"tabId": "p1", "url": "/api/x", "method": "POST", "body": "a=1"})).await;
    assert!(post["isError"] == true && text(&post).contains("could not be read"), "{post}");
    assert!(host.fetches.lock().unwrap().is_empty());
    let get = c.call("page_fetch", json!({"tabId": "p1", "url": "/api/x"})).await;
    assert_ne!(get["isError"], true, "{get}");
    // Fixed: writes go again on an origin nothing protects.
    std::fs::write(root.join(".astral/config.json"), PROTECTED_TAB_CONFIG).unwrap();
    let post = c.call("page_fetch", json!({"tabId": "p1", "url": "/api/x", "method": "POST", "body": "a=1"})).await;
    assert_ne!(post["isError"], true, "{post}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn astral_fetch_is_a_step_of_the_report_with_a_redacted_url_and_a_cue() {
    let Rig { host, client: mut c, dir: _dir, .. } = connect(true, false).await;
    *host.cues.lock().unwrap() = Some(astral_mcp::policy::CueConfig { move_ms: 0 });
    let code = "return await astral.test('Fetch step', async () => { await astral.step('Load the profile', async () => { await astral.fetch('/api/me?access_token=FAKE-QUERY-TOKEN-5', {headers: {Accept: 'application/json'}}); }); }, {record: 'steps'});";
    let r = c.call("run_script", json!({"code": code, "tabId": "p1"})).await;
    let v = body(&r);
    let run = &v["result"];
    assert_eq!(run["status"], "passed", "{v}");
    let report: Value = serde_json::from_slice(&std::fs::read(PathBuf::from(run["dir"].as_str().unwrap()).join("report.json")).unwrap()).unwrap();
    let a = &report["steps"][0]["actions"][0];
    assert_eq!(a["tool"], "page_fetch", "{report}");
    assert!(a["target"].as_str().unwrap().starts_with("GET /api/me?"), "{a}");
    assert!(!report.to_string().contains("FAKE-QUERY-TOKEN-5"), "the query token is redacted in the report");
    assert!(host.order.lock().unwrap().iter().any(|o| o == "cue:fetch"), "{:?}", host.order.lock().unwrap());
}

// ── type / fill with fromEval (#139) ─────────────────────────────────────────

const EVAL_VALUE: &str = "computed-in-the-page-4711";

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn from_eval_types_a_page_value_that_never_reaches_the_agent_or_the_report() {
    let Rig { host, client: mut c, dir, .. } = connect(true, false).await;
    // The expression is code run in the page: the user's evaluate switch, which is off by default.
    let t = script(&mut c, "return await astral.fill({ref: 'e1', fromEval: 'document.title'});").await;
    assert!(t.contains("needs the evaluate tool group"), "{t}");
    assert!(host.page.lock().unwrap().typed.is_empty());
    host.settings.lock().unwrap().groups.evaluate = true;

    // A script, a plain field (the use: an email another call returned).
    let r = c.call("run_script", json!({"code": "return await astral.fill({ref: 'e1', fromEval: 'document.title'});", "tabId": "p1"})).await;
    assert_ne!(r["isError"], true, "{r}");
    assert_eq!(body(&r)["result"]["typed"], true, "the length is not told either: {r}");
    assert_eq!(host.page.lock().unwrap().typed, [EVAL_VALUE], "the page got it");
    // Inside a test run: the report masks it like a credential.
    let code = "return await astral.test('Move a value', async () => { await astral.step('Copy', async () => { const r = await astral.fill({locator: {role: 'textbox', name: 'Correo electrónico'}, fromEval: 'document.title'}); if (JSON.stringify(r).includes('4711')) throw new Error('the script saw the value'); }); }, {record: 'actions'});";
    let r = c.call("run_script", json!({"code": code, "tabId": "p1"})).await;
    let run = body(&r)["result"].clone();
    assert_eq!(run["status"], "passed", "{run}");
    let folder = PathBuf::from(run["dir"].as_str().unwrap());
    let report: Value = serde_json::from_slice(&std::fs::read(folder.join("report.json")).unwrap()).unwrap();
    let a = &report["steps"][0]["actions"][0];
    assert_eq!(a["detail"], "••••••", "{a}");
    // The MCP tool itself.
    let direct = c.call("type", json!({"tabId": "p1", "ref": "e1", "fromEval": "document.title"})).await;
    assert_ne!(direct["isError"], true, "{direct}");
    assert_eq!(host.page.lock().unwrap().typed.len(), 3);

    // Nowhere: not in anything the agent received, the run folder, the audit log, the app events.
    assert!(!c.seen.contains(EVAL_VALUE), "not in anything the agent received");
    assert!(!all_text(&folder).contains(EVAL_VALUE), "not in the run folder");
    assert!(!std::fs::read_to_string(dir.path().join("audit.log")).unwrap().contains(EVAL_VALUE), "not in the audit log");
    {
        let ev = host.events.lock().unwrap();
        assert!(!serde_json::to_string(&(&ev.progress, &ev.finished)).unwrap().contains(EVAL_VALUE), "not in app events");
    }
    let both = script(&mut c, "return await astral.fill({ref: 'e1', fromEval: '1', text: 'x'});").await;
    assert!(both.contains("either text or fromEval"), "{both}");
    assert!(!c.seen.contains(EVAL_VALUE));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn from_eval_is_refused_when_the_tab_or_document_changed() {
    let Rig { host, client: mut c, .. } = connect(true, false).await;
    host.settings.lock().unwrap().groups.evaluate = true;
    // The page navigates to another origin right after the expression ran: nothing is typed there.
    *host.eval_moves_to.lock().unwrap() = Some("https://evil.test/".into());
    let t = script(&mut c, "return await astral.fill({ref: 'e1', fromEval: 'document.title'});").await;
    assert!(t.contains("refused") && t.contains("left"), "{t}");
    assert!(host.page.lock().unwrap().typed.is_empty(), "nothing reached the other site");
    assert!(!t.contains(EVAL_VALUE) && !c.seen.contains(EVAL_VALUE), "the value is not in the error");
    // A new document between the expression and the field: refused too.
    host.page.lock().unwrap().url = format!("{ORIGIN}/login");
    *host.eval_doc.lock().unwrap() = "d9".into();
    let t = script(&mut c, "return await astral.fill({ref: 'e1', fromEval: 'document.title'});").await;
    assert!(t.contains("new document") && host.page.lock().unwrap().typed.is_empty(), "{t}");
    assert!(!c.seen.contains(EVAL_VALUE));
    // A tab that is not on http(s) has no origin to hold the expression to.
    host.page.lock().unwrap().url = "about:blank".into();
    assert!(script(&mut c, "return await astral.fill({ref: 'e1', fromEval: '1'});").await.contains("http(s)"));
}
