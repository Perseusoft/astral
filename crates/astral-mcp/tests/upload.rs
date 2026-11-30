//! `upload` / `astral.upload` (#151) through the real bridge, socket and rmcp
//! server, against a scripted page that records what it was handed.
//!
//! What is checked here is the tool's contract: which folders an agent may
//! read from (the client's project root, the folders the user added), that
//! the page gets names, MIME types and bytes and never a path, the group
//! switch, the protected-env refusal and the order of the calls (nothing is
//! sent to the page for a refused path). The path rules themselves
//! (`..`, symlinks, hidden, .gitignore, caps) are `src/upload.rs`'s unit tests.
#![cfg(unix)]

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use astral_mcp::bridge;
use astral_mcp::hub::DevHub;
use astral_mcp::policy::{CueConfig, Groups, Settings, TabKind};
use astral_mcp::audit::AuditLog;
use astral_mcp::savedexec::{PlayRequest, TestFinished};
use astral_mcp::server::{Activity, ClientEvent, Host, McpServer, NavAction, PageState, TabInfo, TabProfile, UploadNotice};
use astral_mcp::transport::DevPaths;
use astral_mcp::upload::AllowedRoot;
use base64::Engine as _;
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, DuplexStream, Lines};
use url::Url;

#[derive(Default)]
struct Page {
    /// Every op in order.
    ops: Vec<String>,
    /// The label of the last upload cue.
    cue_label: Option<String>,
    /// What `uploadBegin` was told: names, types and sizes.
    declared: Vec<Value>,
    /// The bytes of each file, as the chunks assembled them.
    bytes: Vec<Vec<u8>>,
    chunks: usize,
    /// Everything the page was ever sent, as text: a path would show here.
    wire: String,
    applied: bool,
}

struct Fake {
    hub: DevHub,
    page: Mutex<Page>,
    settings: Mutex<Settings>,
    url: Mutex<String>,
    /// Whether the target takes several files.
    multiple: Mutex<bool>,
    /// The target is not a file input: `uploadTarget` says so.
    not_an_input: Mutex<bool>,
    folders: Mutex<Vec<AllowedRoot>>,
    /// Whether the host draws action cues in the page.
    cues_on: Mutex<bool>,
    /// What the app was told: activity and upload notices.
    activity: Mutex<Vec<Activity>>,
    uploads: Mutex<Vec<UploadNotice>>,
    /// Projects the user added in Astral.
    projects: Mutex<Vec<PathBuf>>,
    /// Where test runs are kept.
    runs: Mutex<Option<PathBuf>>,
    /// The status of every replay that ended.
    finished: Mutex<Vec<&'static str>>,
}

fn upload_settings() -> Settings {
    Settings { enabled: true, groups: Groups { upload: true, script: true, ..Groups::default() }, ..Settings::default() }
}

impl Host for Fake {
    fn settings(&self) -> Settings {
        *self.settings.lock().unwrap()
    }
    fn hub(&self) -> &DevHub {
        &self.hub
    }
    async fn list_tabs(&self) -> Vec<TabInfo> {
        let url = self.url.lock().unwrap().clone();
        vec![TabInfo { id: "p1".into(), title: "Fake".into(), url, kind: TabKind::Browser, shared: true, active: true, profile: TabProfile::Default, window: "main".into() }]
    }
    async fn call_isolated(&self, _tab: &str, op: &str, args_json: String, _timeout: Duration) -> Result<String, String> {
        let args: Value = serde_json::from_str(&args_json).unwrap();
        let mut p = self.page.lock().unwrap();
        let ok = |v: Value| Ok(json!({"ok": true, "value": v}).to_string());
        if matches!(op, "cue" | "uploadTarget" | "uploadBegin" | "uploadChunk" | "uploadApply" | "uploadAbort") {
            p.ops.push(op.to_owned());
        }
        if op.starts_with("upload") || op == "cue" {
            p.wire.push_str(&args_json);
        }
        match op {
            "info" => ok(json!({"doc": "d1", "url": self.url.lock().unwrap().clone(), "readyState": "complete", "lastResourceMsAgo": 10_000})),
            "drainResources" => ok(json!({"resources": [], "lastResourceMsAgo": 10_000})),
            "cue" => {
                p.cue_label = args["label"].as_str().map(str::to_owned);
                assert_eq!(args["kind"], "upload");
                ok(json!({"drawn": true, "doc": "d1"}))
            }
            "uploadTarget" => {
                if *self.not_an_input.lock().unwrap() {
                    return Ok(json!({"ok": false, "error": "the target is button \"Attach\" [ref=e3], not a file input, and it does not wrap exactly one: target the <input type=file> itself"}).to_string());
                }
                ok(json!({"ref": "e7", "doc": "d1", "url": self.url.lock().unwrap().clone(), "multiple": *self.multiple.lock().unwrap(), "accept": "image/*", "via": null,
                    "fingerprint": {"tag": "input", "css": "#file", "nth": 0, "count": 1}}))
            }
            "uploadBegin" => {
                p.declared = args["files"].as_array().unwrap().clone();
                p.bytes = vec![vec![]; p.declared.len()];
                ok(json!({"staged": p.declared.len()}))
            }
            "uploadChunk" => {
                let i = args["i"].as_u64().unwrap() as usize;
                let raw = base64::engine::general_purpose::STANDARD.decode(args["data"].as_str().unwrap()).unwrap();
                p.bytes[i].extend(raw);
                p.chunks += 1;
                ok(json!({"got": p.bytes[i].len()}))
            }
            "uploadApply" => {
                p.applied = true;
                let attached: Vec<Value> = p.declared.iter().map(|d| json!({"name": d["name"], "size": d["size"], "type": d["type"]})).collect();
                ok(json!({"attached": attached, "ref": "e7", "doc": "d1", "url": self.url.lock().unwrap().clone(), "fingerprint": {"tag": "input", "css": "#file"}}))
            }
            "uploadAbort" => ok(json!({"aborted": true})),
            _ => Ok(json!({"ok": false, "error": format!("op {op} not scripted")}).to_string()),
        }
    }
    async fn drain_page(&self, _tab_id: &str) -> Result<Option<String>, String> {
        Ok(None)
    }
    async fn navigate(&self, _tab_id: &str, _action: NavAction) -> Result<(), String> {
        Ok(())
    }
    async fn open_tab(&self, _url: Url) -> Result<String, String> {
        Err("no".into())
    }
    async fn screenshot(&self, _tab_id: &str, _full: bool) -> Result<Vec<u8>, String> {
        Err("no".into())
    }
    async fn page_state(&self, _tab_id: &str) -> Result<PageState, String> {
        Ok(PageState { url: self.url.lock().unwrap().clone(), loading: false })
    }
    fn action_cues(&self) -> Option<CueConfig> {
        (*self.cues_on.lock().unwrap()).then_some(CueConfig { move_ms: 0 })
    }
    fn upload_folders(&self) -> Vec<AllowedRoot> {
        self.folders.lock().unwrap().clone()
    }
    fn user_projects(&self) -> Vec<PathBuf> {
        self.projects.lock().unwrap().clone()
    }
    fn tests_dir(&self) -> Option<PathBuf> {
        None
    }
    fn on_client(&self, _event: ClientEvent) {}
    fn on_activity(&self, event: Activity) {
        self.activity.lock().unwrap().push(event);
    }
    fn on_upload(&self, event: UploadNotice) {
        self.uploads.lock().unwrap().push(event);
    }
    fn on_test_finished(&self, event: TestFinished) {
        self.finished.lock().unwrap().push(event.status);
    }
    fn test_runs_dir(&self) -> Option<PathBuf> {
        self.runs.lock().unwrap().clone()
    }
}

struct Client {
    to_bridge: DuplexStream,
    from_bridge: Lines<BufReader<DuplexStream>>,
    next_id: u64,
    roots: Vec<String>,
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
            if v["method"] == "roots/list" {
                let roots: Vec<Value> = self.roots.iter().map(|u| json!({"uri": u, "name": "repo"})).collect();
                self.send(&json!({"jsonrpc": "2.0", "id": v["id"], "result": {"roots": roots}})).await;
                continue;
            }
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
    result["content"].as_array().unwrap().iter().filter_map(|c| c["text"].as_str()).collect::<Vec<_>>().join("\n")
}

fn body(result: &Value) -> Value {
    let t = text(result);
    let start = t.find(">>>\n").map_or(0, |i| i + 4);
    let end = t.rfind("\n<<<END").unwrap_or(t.len());
    serde_json::from_str(&t[start..end]).unwrap_or_else(|e| panic!("{e}: {t}"))
}

struct Rig {
    host: Arc<Fake>,
    server: McpServer<Fake>,
    c: Client,
    /// The project: a git repo the client advertises as its root.
    root: PathBuf,
    dir: tempfile::TempDir,
}

fn write(p: &Path, bytes: &[u8]) {
    std::fs::create_dir_all(p.parent().unwrap()).unwrap();
    std::fs::write(p, bytes).unwrap();
}

async fn connect(settings: Settings, client_roots: bool, config: Option<&str>) -> Rig {
    connect_with(settings, client_roots, config, None).await
}

/// `connect`, with an audit log at `audit` when given.
async fn connect_with(settings: Settings, client_roots: bool, config: Option<&str>, audit: Option<&str>) -> Rig {
    let dir = tempfile::tempdir().unwrap();
    let base = std::fs::canonicalize(dir.path()).unwrap();
    let paths = DevPaths::in_dir(base.join("dev"));
    let root = base.join("repo");
    std::fs::create_dir_all(root.join(".git")).unwrap();
    write(&root.join(".gitignore"), b"private/\n*.secret\n");
    write(&root.join("shot.png"), &[0x89, b'P', b'N', b'G', 1, 2, 3]);
    write(&root.join("docs/notes.txt"), b"hello notes");
    write(&root.join("docs/second.txt"), b"second");
    write(&root.join(".env"), b"TOKEN=hunter2");
    write(&root.join(".git/HEAD"), b"ref: refs/heads/main");
    write(&root.join("private/plan.txt"), b"private");
    write(&root.join("a.secret"), b"s");
    if let Some(c) = config {
        write(&root.join(".astral/config.json"), c.as_bytes());
    }
    let host = Arc::new(Fake {
        hub: DevHub::new(),
        page: Mutex::default(),
        settings: Mutex::new(settings),
        url: Mutex::new("https://fake.test/".into()),
        multiple: Mutex::new(true),
        not_an_input: Mutex::new(false),
        folders: Mutex::default(),
        cues_on: Mutex::new(true),
        activity: Mutex::default(),
        uploads: Mutex::default(),
        projects: Mutex::default(),
        runs: Mutex::new(Some(base.join("runs"))),
        finished: Mutex::default(),
    });
    let log = audit.map(|a| AuditLog::new(base.join(a)));
    let server = McpServer::start(Arc::clone(&host), paths.clone(), log).unwrap();
    let (to_bridge, bridge_in) = tokio::io::duplex(1 << 22);
    let (bridge_out, from_bridge) = tokio::io::duplex(1 << 22);
    tokio::spawn(async move { bridge::run(&paths, bridge_in, bridge_out).await });
    let roots = if client_roots { vec![Url::from_file_path(&root).unwrap().to_string()] } else { vec![] };
    let mut c = Client { to_bridge, from_bridge: BufReader::new(from_bridge).lines(), next_id: 0, roots };
    let caps = if client_roots { json!({"roots": {"listChanged": true}}) } else { json!({}) };
    c.request("initialize", json!({"protocolVersion": "2025-06-18", "capabilities": caps, "clientInfo": {"name": "t", "version": "1"}})).await;
    c.send(&json!({"jsonrpc": "2.0", "method": "notifications/initialized"})).await;
    Rig { host, server, c, root, dir }
}

fn no_page_traffic(host: &Fake) {
    let p = host.page.lock().unwrap();
    assert!(!p.ops.iter().any(|o| matches!(o.as_str(), "uploadBegin" | "uploadChunk" | "uploadApply")), "nothing was sent to the page: {:?}", p.ops);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn files_of_the_project_root_reach_the_page_as_bytes_and_never_as_a_path() {
    let Rig { host, mut c, root, dir: _dir, .. } = connect(upload_settings(), true, None).await;
    let r = c.call("upload", json!({"tabId": "p1", "locator": {"css": "input[type=file]"}, "paths": ["shot.png", &root.join("docs/notes.txt").display().to_string()]})).await;
    assert_ne!(r["isError"], true, "{r}");
    let v = body(&r);
    assert_eq!(v["uploaded"], json!([{"name": "shot.png", "size": 7, "type": "image/png"}, {"name": "notes.txt", "size": 11, "type": "text/plain"}]), "{v}");
    assert_eq!(v["bytes"], 18);
    assert_eq!(v["pageHolds"], 2);
    assert_eq!(v["acceptNote"].as_str().is_some_and(|n| n.contains("notes.txt") && !n.contains("shot.png")), true, "{v}");
    assert!(v["next"].as_str().unwrap().contains("click the page's own button"));
    let p = host.page.lock().unwrap();
    assert_eq!(p.ops, ["uploadTarget", "cue", "uploadBegin", "uploadChunk", "uploadChunk", "uploadApply"], "the target is judged before anything is read, then cue, then bytes");
    assert!(p.applied);
    assert_eq!(p.bytes[0], [0x89, b'P', b'N', b'G', 1, 2, 3]);
    assert_eq!(p.bytes[1], b"hello notes");
    // The cue names the files, in the tab's own panel.
    assert_eq!(p.cue_label.as_deref(), Some("shot.png (7 B), notes.txt (11 B)"));
    // No path anywhere the page (or the result) could see it.
    let dir = root.display().to_string();
    assert!(!p.wire.contains(&dir) && !p.wire.contains("docs/"), "{}", p.wire);
    assert!(!text(&r).contains(&dir), "{}", text(&r));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_big_file_goes_in_chunks_and_arrives_whole() {
    let Rig { host, mut c, root, dir: _dir, .. } = connect(upload_settings(), true, None).await;
    let big: Vec<u8> = (0..(7 * 1024 * 1024 + 5)).map(|i| (i % 251) as u8).collect();
    write(&root.join("big.bin"), &big);
    let r = c.call("upload", json!({"tabId": "p1", "ref": "e7", "paths": ["big.bin"]})).await;
    assert_ne!(r["isError"], true, "{r}");
    let p = host.page.lock().unwrap();
    assert_eq!(p.chunks, 3, "7 MB in chunks of 3 MB");
    assert!(p.bytes[0] == big, "every byte, in order");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn refused_paths_send_nothing_to_the_page_and_say_why() {
    let Rig { host, mut c, root, dir, .. } = connect(upload_settings(), true, None).await;
    write(&dir.path().join("elsewhere.txt"), b"x");
    let outside = std::fs::canonicalize(dir.path()).unwrap().join("elsewhere.txt").display().to_string();
    let cases: [(&str, &str); 7] = [
        ("../elsewhere.txt", ".."),
        (".env", "hidden"),
        (".git/HEAD", "hidden"),
        ("private/plan.txt", ".gitignore"),
        ("a.secret", ".gitignore"),
        (&outside, "allowed for uploads"),
        ("docs", "not a regular file"),
    ];
    for (path, why) in cases {
        let r = c.call("upload", json!({"tabId": "p1", "ref": "e7", "paths": [path]})).await;
        assert_eq!(r["isError"], true, "{path}: {r}");
        assert!(text(&r).contains(why), "{path}: {}", text(&r));
        assert!(!text(&r).contains(&root.display().to_string()), "an error never names the root: {}", text(&r));
    }
    // One bad path refuses the whole call: the good one is not sent either.
    let r = c.call("upload", json!({"tabId": "p1", "ref": "e7", "paths": ["shot.png", ".env"]})).await;
    assert_eq!(r["isError"], true);
    no_page_traffic(&host);
    // Too many files, none, and no paths at all.
    let many: Vec<String> = (0..11).map(|i| format!("f{i}")).collect();
    assert_eq!(c.call("upload", json!({"tabId": "p1", "ref": "e7", "paths": many})).await["isError"], true);
    assert_eq!(c.call("upload", json!({"tabId": "p1", "ref": "e7", "paths": []})).await["isError"], true);
    assert_eq!(c.call("upload", json!({"tabId": "p1", "ref": "e7"})).await["isError"], true);
    no_page_traffic(&host);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_symlink_out_of_the_project_is_not_followed() {
    let Rig { host, mut c, root, dir, .. } = connect(upload_settings(), true, None).await;
    write(&dir.path().join("outside/secret.txt"), b"s");
    std::os::unix::fs::symlink(dir.path().join("outside/secret.txt"), root.join("looks-fine.txt")).unwrap();
    std::os::unix::fs::symlink(dir.path().join("outside"), root.join("linked")).unwrap();
    for p in ["looks-fine.txt", "linked/secret.txt"] {
        let r = c.call("upload", json!({"tabId": "p1", "ref": "e7", "paths": [p]})).await;
        assert_eq!(r["isError"], true, "{p}: {r}");
        assert!(text(&r).contains("allowed for uploads"), "{}", text(&r));
    }
    no_page_traffic(&host);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn with_no_client_root_and_no_user_folder_nothing_may_be_uploaded() {
    let Rig { host, mut c, dir: _dir, .. } = connect(upload_settings(), false, None).await;
    let r = c.call("upload", json!({"tabId": "p1", "ref": "e7", "paths": ["shot.png"]})).await;
    assert_eq!(r["isError"], true);
    assert!(text(&r).contains("no folder is allowed for uploads"), "{}", text(&r));
    no_page_traffic(&host);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_folder_the_user_added_is_allowed_and_may_allow_ignored_files() {
    let Rig { host, mut c, dir, .. } = connect(upload_settings(), false, None).await;
    let shots = std::fs::canonicalize(dir.path()).unwrap().join("Screenshots");
    write(&shots.join("one.png"), b"png");
    write(&shots.join("notes.secret"), b"s");
    write(&shots.join(".gitignore"), b"*.secret\n");
    write(&shots.join(".hidden.png"), b"h");
    *host.folders.lock().unwrap() = vec![AllowedRoot { path: shots.clone(), allow_ignored: false }];
    let one = shots.join("one.png").display().to_string();
    // Relative paths start at the first allowed folder when the client has no root.
    for p in [one.as_str(), "one.png"] {
        let r = c.call("upload", json!({"tabId": "p1", "ref": "e7", "paths": [p]})).await;
        assert_ne!(r["isError"], true, "{p}: {r}");
    }
    let r = c.call("upload", json!({"tabId": "p1", "ref": "e7", "paths": ["notes.secret"]})).await;
    assert!(text(&r).contains(".gitignore"), "{}", text(&r));
    let r = c.call("upload", json!({"tabId": "p1", "ref": "e7", "paths": [".hidden.png"]})).await;
    assert!(text(&r).contains("hidden"), "{}", text(&r));
    // The user allows ignored files in this folder: that file goes, the hidden one still does not.
    *host.folders.lock().unwrap() = vec![AllowedRoot { path: shots.clone(), allow_ignored: true }];
    let r = c.call("upload", json!({"tabId": "p1", "ref": "e7", "paths": ["notes.secret"]})).await;
    assert_ne!(r["isError"], true, "{r}");
    assert!(text(&c.call("upload", json!({"tabId": "p1", "ref": "e7", "paths": [".hidden.png"]})).await).contains("hidden"));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_group_is_off_by_default_and_a_script_can_use_it_when_on() {
    let Rig { host, mut c, dir: _dir, .. } = connect(Settings { enabled: true, groups: Groups { script: true, ..Groups::default() }, ..Settings::default() }, true, None).await;
    let r = c.call("upload", json!({"tabId": "p1", "ref": "e7", "paths": ["shot.png"]})).await;
    assert_eq!(r["isError"], true);
    assert!(text(&r).contains("upload tool is turned off"), "{}", text(&r));
    assert!(host.page.lock().unwrap().ops.is_empty(), "the page was not touched");
    // In a script too, and the tool is not listed.
    let r = c.call("run_script", json!({"code": "return await astral.upload({tabId: 'p1', ref: 'e7', paths: ['shot.png']});"})).await;
    assert!(text(&r).contains("turned off"), "{}", text(&r));
    host.settings.lock().unwrap().groups.upload = true;
    let r = c.call("run_script", json!({"code": "const r = await astral.upload({tabId: 'p1', locator: {css: 'input[type=file]'}, paths: ['shot.png']}); return r.uploaded;"})).await;
    assert_ne!(r["isError"], true, "{r}");
    assert!(text(&r).contains("shot.png"), "{}", text(&r));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_target_that_is_not_a_file_input_reads_nothing_from_disk() {
    let Rig { host, mut c, dir: _dir, .. } = connect(upload_settings(), true, None).await;
    *host.not_an_input.lock().unwrap() = true;
    let r = c.call("upload", json!({"tabId": "p1", "locator": {"role": "button", "name": "Attach"}, "paths": ["shot.png"]})).await;
    assert_eq!(r["isError"], true);
    assert!(text(&r).contains("target the <input type=file> itself"), "{}", text(&r));
    assert_eq!(host.page.lock().unwrap().ops, ["uploadTarget"]);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn several_files_need_an_input_with_multiple() {
    let Rig { host, mut c, dir: _dir, .. } = connect(upload_settings(), true, None).await;
    *host.multiple.lock().unwrap() = false;
    let r = c.call("upload", json!({"tabId": "p1", "ref": "e7", "paths": ["shot.png", "docs/notes.txt"]})).await;
    assert_eq!(r["isError"], true);
    assert!(text(&r).contains("no multiple attribute"), "{}", text(&r));
    no_page_traffic(&host);
    assert_ne!(c.call("upload", json!({"tabId": "p1", "ref": "e7", "paths": ["shot.png"]})).await["isError"], true);
}

const PROTECTED: &str = r#"{ "project": "shop", "envs": { "prod": { "baseUrl": "https://fake.test", "protected": true }, "dev": { "baseUrl": "http://127.0.0.1:4555" } }, "defaultEnv": "dev" }"#;

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_protected_env_never_gets_an_upload() {
    let Rig { host, mut c, dir: _dir, .. } = connect(upload_settings(), true, Some(PROTECTED)).await;
    let r = c.call("upload", json!({"tabId": "p1", "ref": "e7", "paths": ["shot.png"]})).await;
    assert_eq!(r["isError"], true);
    assert!(text(&r).contains("protected env") && text(&r).contains("https://fake.test"), "{}", text(&r));
    assert!(host.page.lock().unwrap().ops.is_empty(), "the page was not even asked");
    // The same config does not protect another origin.
    *host.url.lock().unwrap() = "http://127.0.0.1:4555/upload".into();
    assert_ne!(c.call("upload", json!({"tabId": "p1", "ref": "e7", "paths": ["shot.png"]})).await["isError"], true);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_unreadable_config_fails_closed_and_a_non_web_page_is_refused() {
    let Rig { host, mut c, dir: _dir, .. } = connect(upload_settings(), true, Some("{ not json")).await;
    let r = c.call("upload", json!({"tabId": "p1", "ref": "e7", "paths": ["shot.png"]})).await;
    assert_eq!(r["isError"], true);
    assert!(text(&r).contains("could not be read"), "{}", text(&r));
    no_page_traffic(&host);
    *host.url.lock().unwrap() = "about:blank".into();
    let r = c.call("upload", json!({"tabId": "p1", "ref": "e7", "paths": ["shot.png"]})).await;
    assert!(text(&r).contains("http(s)"), "{}", text(&r));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_unshared_tab_is_refused_like_any_other_tool() {
    let Rig { mut c, dir: _dir, .. } = connect(upload_settings(), true, None).await;
    let r = c.call("upload", json!({"tabId": "nope", "ref": "e7", "paths": ["shot.png"]})).await;
    assert_eq!(r["isError"], true);
    assert!(text(&r).contains("does not exist or is not shared"), "{}", text(&r));
}

/// Another MCP client on the same server, rooted at `root`.
async fn extra_client(base: &Path, root: &Path) -> Client {
    let paths = DevPaths::in_dir(base.join("dev"));
    let (to_bridge, bridge_in) = tokio::io::duplex(1 << 22);
    let (bridge_out, from_bridge) = tokio::io::duplex(1 << 22);
    tokio::spawn(async move { bridge::run(&paths, bridge_in, bridge_out).await });
    let mut c = Client { to_bridge, from_bridge: BufReader::new(from_bridge).lines(), next_id: 0, roots: vec![Url::from_file_path(root).unwrap().to_string()] };
    c.request("initialize", json!({"protocolVersion": "2025-06-18", "capabilities": {"roots": {"listChanged": true}}, "clientInfo": {"name": "other", "version": "1"}})).await;
    c.send(&json!({"jsonrpc": "2.0", "method": "notifications/initialized"})).await;
    // Let it answer `roots/list`.
    for _ in 0..4 {
        c.request("tools/list", json!({})).await;
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    c
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_upload_leaves_a_durable_record_and_an_app_notice_even_with_cues_off() {
    let Rig { host, mut c, root, dir, .. } = connect_with(upload_settings(), true, None, Some("audit.log")).await;
    *host.cues_on.lock().unwrap() = false;
    let r = c.call("upload", json!({"tabId": "p1", "ref": "e7", "paths": ["shot.png", "docs/notes.txt"]})).await;
    assert_ne!(r["isError"], true, "the upload does not depend on the in-page cue: {r}");
    {
        let p = host.page.lock().unwrap();
        assert!(p.applied && !p.ops.contains(&"cue".to_owned()), "{:?}", p.ops);
    }
    // The audit log: one line for the files with their names, sizes and the page's origin.
    let log = std::fs::read_to_string(std::fs::canonicalize(dir.path()).unwrap().join("audit.log")).unwrap();
    let line: Value = log.lines().map(|l| serde_json::from_str::<Value>(l).unwrap()).find(|v| v["tool"] == "upload_files").expect("an upload_files line");
    assert_eq!(line["ok"], true);
    assert_eq!(line["tabId"], "p1");
    assert_eq!(line["detail"]["origin"], "https://fake.test");
    assert_eq!(line["detail"]["files"], json!([{"name": "shot.png", "size": 7}, {"name": "notes.txt", "size": 11}]));
    assert_eq!(line["detail"]["bytes"], 18);
    assert!(!log.contains(&root.display().to_string()) && !log.contains("docs/notes.txt"), "no path in the log: {log}");
    // The call itself is in the log too.
    assert!(log.lines().any(|l| l.contains("\"tool\":\"upload\"") && l.contains("\"ok\":true")), "{log}");
    // The activity list and the app notice carry the same facts.
    let acts = host.activity.lock().unwrap();
    let a = acts.iter().find(|a| a.tool == "upload_files").expect("an activity");
    assert_eq!(a.detail.as_ref().unwrap()["origin"], "https://fake.test");
    assert!(acts.iter().filter(|a| a.tool != "upload_files").all(|a| a.detail.is_none()));
    let ups = host.uploads.lock().unwrap();
    assert_eq!(ups.len(), 1);
    assert_eq!((ups[0].tab_id.as_str(), ups[0].origin.as_str(), ups[0].bytes), ("p1", "https://fake.test", 18));
    assert_eq!(ups[0].files.iter().map(|f| (f.name.as_str(), f.size)).collect::<Vec<_>>(), [("shot.png", 7), ("notes.txt", 11)]);
    let wire = serde_json::to_string(&ups[0]).unwrap();
    assert!(wire.contains("\"tabId\":\"p1\"") && !wire.contains(&root.display().to_string()), "{wire}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_refused_upload_leaves_no_files_record() {
    let Rig { host, mut c, dir: _dir, .. } = connect_with(upload_settings(), true, None, Some("audit.log")).await;
    let r = c.call("upload", json!({"tabId": "p1", "ref": "e7", "paths": [".env"]})).await;
    assert_eq!(r["isError"], true);
    assert!(host.uploads.lock().unwrap().is_empty());
    assert!(!host.activity.lock().unwrap().iter().any(|a| a.tool == "upload_files"));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_replay_from_the_app_reads_only_its_tests_project_and_the_settings_folders() {
    // Client A is rooted at `repo` (which holds a-only.txt); the test belongs to project B.
    let Rig { host, server, mut c, root, dir, .. } = connect(upload_settings(), true, None).await;
    let base = std::fs::canonicalize(dir.path()).unwrap();
    write(&root.join("a-only.txt"), b"from client A");
    let b = base.join("project-b");
    write(&b.join("b.txt"), b"from B");
    write(&b.join(".astral/config.json"), br#"{"project": "b", "envs": {"dev": {"baseUrl": "http://127.0.0.1:4555"}}, "defaultEnv": "dev"}"#);
    let shots = base.join("Screenshots");
    write(&shots.join("shot2.png"), b"png");
    *host.projects.lock().unwrap() = vec![b.clone()];
    *host.folders.lock().unwrap() = vec![AllowedRoot { path: shots.clone(), allow_ignored: false }];
    *host.settings.lock().unwrap() = Settings { enabled: true, groups: Groups { upload: true, script: true, tests: true, ..Groups::default() }, ..Settings::default() };
    let play = |id: &str| PlayRequest { id: id.to_owned(), project_root: Some(b.clone()), slow_mo_ms: Some(0), tab_id: Some("p1".into()), ..PlayRequest::default() };
    let run = |name: &'static str, path: String| {
        let script = format!("return await astral.upload({{tabId: 'p1', ref: 'e7', paths: [{path:?}]}});");
        (name, script)
    };
    let mut ids = Vec::new();
    for (name, script) in [
        run("own project", "b.txt".into()),
        run("settings folder", shots.join("shot2.png").display().to_string()),
        run("client A root", root.join("a-only.txt").display().to_string()),
    ] {
        let saved = c.call("test_save", json!({"name": name, "script": script, "project": b.display().to_string()})).await;
        assert_ne!(saved["isError"], true, "{saved}");
        ids.push(name.replace(' ', "-").to_lowercase());
    }
    let mut results = Vec::new();
    for id in &ids {
        let before = host.finished.lock().unwrap().len();
        server.play(play(id)).await.unwrap();
        for _ in 0..400 {
            if host.finished.lock().unwrap().len() > before {
                break;
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
        results.push(*host.finished.lock().unwrap().last().expect("the replay ended"));
    }
    assert_eq!(results, ["passed", "passed", "failed"], "its own project and the Settings folder, never another client's root");
    let p = host.page.lock().unwrap();
    assert_eq!(p.ops.iter().filter(|o| *o == "uploadApply").count(), 2, "{:?}", p.ops);
    assert!(!p.bytes.iter().any(|b| b == b"from client A"));
    assert!(host.uploads.lock().unwrap().len() == 2);
    // The same file through client A's own session is fine: the root is A's.
    drop(p);
    let r = c.call("upload", json!({"tabId": "p1", "ref": "e7", "paths": ["a-only.txt"]})).await;
    assert_ne!(r["isError"], true, "{r}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_protected_env_of_another_clients_project_refuses_the_upload() {
    // Client 1's own project has no protected env; client 2's project protects https://fake.test.
    let Rig { host, mut c, dir, .. } = connect(upload_settings(), true, None).await;
    let base = std::fs::canonicalize(dir.path()).unwrap();
    let other = base.join("other-project");
    write(&other.join(".git/HEAD"), b"ref: refs/heads/main");
    write(&other.join(".astral/config.json"), PROTECTED.as_bytes());
    let _c2 = extra_client(&base, &other).await;
    let r = c.call("upload", json!({"tabId": "p1", "ref": "e7", "paths": ["shot.png"]})).await;
    assert_eq!(r["isError"], true, "{r}");
    assert!(text(&r).contains("protected env"), "{}", text(&r));
    no_page_traffic(&host);
    // A project the user added in Astral counts too.
    let Rig { host, mut c, dir, .. } = connect(upload_settings(), true, None).await;
    let added = std::fs::canonicalize(dir.path()).unwrap().join("added");
    write(&added.join(".astral/config.json"), PROTECTED.as_bytes());
    *host.projects.lock().unwrap() = vec![added];
    let r = c.call("upload", json!({"tabId": "p1", "ref": "e7", "paths": ["shot.png"]})).await;
    assert!(text(&r).contains("protected env"), "{}", text(&r));
    no_page_traffic(&host);
}
