//! Tab ownership (#165) through the real socket and rmcp server: a tab an agent
//! opened belongs to it; another agent is refused (acting, and reading unless
//! the person shared the tab); the person's tabs stay shared as before; a
//! reconnected bridge keeps its tabs.
#![cfg(unix)]

use std::collections::HashSet;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use astral_mcp::bridge;
use astral_mcp::hub::DevHub;
use astral_mcp::policy::{Settings, TabKind};
use astral_mcp::server::{Activity, ClientEvent, Host, McpServer, NavAction, OpenTabRequest, TabInfo, TabProfile};
use astral_mcp::transport::{self, DevPaths};
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines};
use url::Url;

/// `p1` is the person's own shared tab; agents open `a1`, `a2`, ... (shared, as the app does).
struct Fake {
    hub: DevHub,
    settings: Mutex<Settings>,
    tabs: Mutex<Vec<(String, bool)>>,
    by_person: Mutex<HashSet<String>>,
    n: Mutex<u32>,
    closed: Mutex<Vec<String>>,
    /// When set, `open_tab_with` hands the new id to the test once the tab is
    /// listed, and waits to be released: the window in which the tab exists
    /// but `open_tab` has not returned.
    reached: Mutex<Option<tokio::sync::oneshot::Sender<String>>>,
    release: tokio::sync::Notify,
}

impl Fake {
    fn new() -> Arc<Self> {
        Arc::new(Self {
            hub: DevHub::new(),
            settings: Mutex::new(Settings { enabled: true, ..Settings::default() }),
            tabs: Mutex::new(vec![("p1".into(), true)]),
            by_person: Mutex::default(),
            n: Mutex::new(0),
            closed: Mutex::default(),
            reached: Mutex::default(),
            release: tokio::sync::Notify::new(),
        })
    }
}

impl Host for Fake {
    fn settings(&self) -> Settings {
        *self.settings.lock().unwrap()
    }
    fn hub(&self) -> &DevHub {
        &self.hub
    }
    async fn list_tabs(&self) -> Vec<TabInfo> {
        self.tabs
            .lock()
            .unwrap()
            .iter()
            .map(|(id, shared)| TabInfo {
                id: id.clone(),
                title: format!("title of {id}"),
                url: format!("http://localhost:4569/{id}"),
                kind: TabKind::Browser,
                shared: *shared,
                active: false,
                profile: TabProfile::Default,
                window: if id.starts_with('a') { "astral-agentwin-x".into() } else { "main".into() },
            })
            .collect()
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
    async fn open_tab_with(&self, _url: Url, req: OpenTabRequest) -> Result<String, String> {
        let id = {
            let mut n = self.n.lock().unwrap();
            *n += 1;
            format!("a{n}")
        };
        // Like the app: the caller is recorded as the owner before the tab can be reached.
        req.owner.claim(&id);
        self.tabs.lock().unwrap().push((id.clone(), true));
        let tx = self.reached.lock().unwrap().take();
        if let Some(tx) = tx {
            let _ = tx.send(id.clone());
            self.release.notified().await;
        }
        Ok(id)
    }
    async fn screenshot(&self, _tab: &str, _full: bool) -> Result<Vec<u8>, String> {
        Err("no".into())
    }
    async fn activate_tab(&self, _tab: &str) -> Result<(), String> {
        Ok(())
    }
    async fn close_tab(&self, tab_id: &str) -> Result<(), String> {
        self.closed.lock().unwrap().push(tab_id.to_owned());
        self.tabs.lock().unwrap().retain(|(id, _)| id != tab_id);
        Ok(())
    }
    fn opened_by_agent(&self, tab_id: &str) -> bool {
        tab_id.starts_with('a')
    }
    fn shared_by_person(&self, tab_id: &str) -> bool {
        self.by_person.lock().unwrap().contains(tab_id)
    }
    fn on_client(&self, _event: ClientEvent) {}
    fn on_activity(&self, _event: Activity) {}
}

struct Client {
    to_server: Box<dyn tokio::io::AsyncWrite + Unpin + Send>,
    from_server: Lines<BufReader<Box<dyn tokio::io::AsyncRead + Unpin + Send>>>,
    next_id: u64,
}

impl Client {
    async fn send(&mut self, v: &Value) {
        let mut s = v.to_string();
        s.push('\n');
        self.to_server.write_all(s.as_bytes()).await.unwrap();
    }
    async fn request(&mut self, method: &str, params: Value) -> Value {
        self.next_id += 1;
        let id = self.next_id;
        self.send(&json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params})).await;
        loop {
            let line = tokio::time::timeout(Duration::from_secs(30), self.from_server.next_line()).await.expect("timed out").unwrap().expect("closed");
            let v: Value = serde_json::from_str(&line).unwrap();
            if v.get("id") == Some(&json!(id)) && v.get("method").is_none() {
                return v;
            }
        }
    }
    async fn handshake(&mut self, name: &str) {
        self.request("initialize", json!({"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": name, "version": "1"}})).await;
        self.send(&json!({"jsonrpc": "2.0", "method": "notifications/initialized"})).await;
    }
    async fn call(&mut self, tool: &str, args: Value) -> Value {
        self.request("tools/call", json!({"name": tool, "arguments": args})).await["result"].clone()
    }
    /// The tool's text, and whether it was refused for ownership.
    async fn try_tool(&mut self, tool: &str, args: Value) -> (String, bool) {
        let r = self.call(tool, args).await;
        let t = text(&r);
        let refused = t.contains("belongs to another agent");
        (t, refused)
    }
}

fn text(result: &Value) -> String {
    result["content"].as_array().map(|a| a.iter().filter_map(|c| c["text"].as_str()).collect::<Vec<_>>().join("\n")).unwrap_or_default()
}

/// A client behind a real bridge (its own process id for Astral).
fn via_bridge(paths: &DevPaths) -> Client {
    let (to_bridge, bridge_in) = tokio::io::duplex(1 << 20);
    let (bridge_out, from_bridge) = tokio::io::duplex(1 << 20);
    let paths = paths.clone();
    tokio::spawn(async move { bridge::run(&paths, bridge_in, bridge_out).await });
    let from: Box<dyn tokio::io::AsyncRead + Unpin + Send> = Box::new(from_bridge);
    Client { to_server: Box::new(to_bridge), from_server: BufReader::new(from).lines(), next_id: 0 }
}

/// A client on the socket itself, announcing `bridge_id` (a reconnecting bridge announces the same one).
async fn direct(paths: &DevPaths, bridge_id: &str) -> Client {
    let token = transport::read_credentials(paths).unwrap().token;
    let mut stream = tokio::net::UnixStream::connect(&paths.socket).await.unwrap();
    transport::client_handshake_as(&mut stream, &token, Some(bridge_id)).await.unwrap();
    let (r, w) = stream.into_split();
    let from: Box<dyn tokio::io::AsyncRead + Unpin + Send> = Box::new(r);
    Client { to_server: Box::new(w), from_server: BufReader::new(from).lines(), next_id: 0 }
}

fn start(host: &Arc<Fake>) -> (tempfile::TempDir, DevPaths, McpServer<Fake>) {
    let dir = tempfile::tempdir().unwrap();
    let paths = DevPaths::in_dir(dir.path().join("dev"));
    let server = McpServer::start(Arc::clone(host), paths.clone(), None).unwrap();
    (dir, paths, server)
}

const ACTING: &[(&str, &str)] = &[
    ("navigate", r#"{"url":"http://localhost:4569/x"}"#),
    ("back", "{}"),
    ("forward", "{}"),
    ("reload", "{}"),
    ("hard_reload", "{}"),
    ("click", r#"{"ref":"e1"}"#),
    ("type", r#"{"ref":"e1","text":"x"}"#),
    ("press_key", r#"{"key":"Enter"}"#),
    ("select", r#"{"ref":"e1","value":"a"}"#),
    ("scroll", r#"{"direction":"down"}"#),
    ("evaluate", r#"{"expression":"1"}"#),
    ("stream_send", r#"{"streamId":"s1","text":"x"}"#),
    ("activate_tab", "{}"),
    ("close_tab", "{}"),
];
const READING: &[&str] = &["snapshot", "read_page", "find", "screenshot", "network_requests", "console_messages", "streams_list", "page_performance"];

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn another_agent_cannot_drive_or_read_a_tab_and_the_person_can_share_it() {
    let host = Fake::new();
    host.settings.lock().unwrap().groups.evaluate = true;
    host.settings.lock().unwrap().groups.stream_send = true;
    let (_dir, paths, _server) = start(&host);
    let (mut alice, mut bob) = (via_bridge(&paths), via_bridge(&paths));
    alice.handshake("Alice").await;
    bob.handshake("Bob").await;

    let opened = alice.call("open_tab", json!({"url": "http://localhost:4569/"})).await;
    assert_ne!(opened["isError"], true, "{opened}");
    let body: Value = serde_json::from_str(&text(&opened)).unwrap();
    let tab = body["tabId"].as_str().unwrap().to_owned();
    assert_eq!(body["window"], "astral-agentwin-x", "open_tab says which window the tab is in: {body}");

    // Bob: refused on every acting tool, and on every reading tool (the person did not share it).
    for (tool, args) in ACTING {
        let mut a: Value = serde_json::from_str(args).unwrap();
        a["tabId"] = json!(tab);
        let (t, refused) = bob.try_tool(tool, a).await;
        assert!(refused, "{tool} must be refused for Bob: {t}");
        assert!(t.contains("Alice") && t.contains("open_tab"), "{tool}: {t}");
    }
    for tool in READING {
        let (t, refused) = bob.try_tool(tool, json!({"tabId": tab})).await;
        assert!(refused && t.contains("not shared"), "{tool} must be refused for Bob: {t}");
    }
    assert!(host.closed.lock().unwrap().is_empty(), "the refused close did nothing");
    // A batch and a script cannot get around it.
    let (t, refused) = bob.try_tool("batch", json!({"tabId": tab, "steps": [{"tool": "snapshot"}]})).await;
    assert!(refused, "batch: {t}");

    // Alice: nothing is refused for ownership.
    for (tool, args) in ACTING.iter().filter(|(t, _)| *t != "close_tab") {
        let mut a: Value = serde_json::from_str(args).unwrap();
        a["tabId"] = json!(tab);
        let (t, refused) = alice.try_tool(tool, a).await;
        assert!(!refused, "{tool} is Alice's: {t}");
    }
    for tool in READING {
        let (t, refused) = alice.try_tool(tool, json!({"tabId": tab})).await;
        assert!(!refused, "{tool} is Alice's: {t}");
    }

    // list_tabs: mine / owner, and what Bob may not read is blanked.
    let alice_list = alice.call("list_tabs", json!({})).await;
    let bob_list = bob.call("list_tabs", json!({})).await;
    let (a, b) = (text(&alice_list), text(&bob_list));
    let find = |s: &str, id: &str| -> Value {
        let start = s.find('{').unwrap();
        let end = s.rfind('}').unwrap();
        let v: Value = serde_json::from_str(&s[start..=end]).unwrap();
        v["tabs"].as_array().unwrap().iter().find(|t| t["id"] == id).cloned().unwrap_or_else(|| panic!("no {id} in {s}"))
    };
    assert_eq!(find(&a, &tab)["mine"], true, "{a}");
    assert!(find(&a, &tab).get("owner").is_none());
    assert_eq!(find(&a, "p1")["mine"], false, "the person's tab is nobody's");
    let theirs = find(&b, &tab);
    assert_eq!((theirs["mine"].clone(), theirs["owner"].clone()), (json!(false), json!("Alice")), "{b}");
    assert_eq!(theirs["url"], "", "Bob does not see where Alice's tab is: {b}");
    assert!(find(&b, "p1").get("owner").is_none());
    assert_eq!(find(&b, "p1")["url"], "http://localhost:4569/p1", "the person's tab is as before");

    // The person's own tab is usable by both, as before.
    for c in [&mut alice, &mut bob] {
        let (t, refused) = c.try_tool("snapshot", json!({"tabId": "p1"})).await;
        assert!(!refused, "{t}");
        let (t, refused) = c.try_tool("click", json!({"tabId": "p1", "ref": "e1"})).await;
        assert!(!refused, "{t}");
    }

    // The person shares Alice's tab explicitly: Bob may read it, still not drive it.
    host.by_person.lock().unwrap().insert(tab.clone());
    for tool in READING {
        let (t, refused) = bob.try_tool(tool, json!({"tabId": tab})).await;
        assert!(!refused, "{tool} is readable once the person shared the tab: {t}");
    }
    let (t, refused) = bob.try_tool("click", json!({"tabId": tab, "ref": "e1"})).await;
    assert!(refused, "{t}");
    assert_eq!(find(&text(&bob.call("list_tabs", json!({})).await), &tab)["url"], format!("http://localhost:4569/{tab}"));

    // Alice closes it; the ownership goes with the tab.
    let (t, refused) = alice.try_tool("close_tab", json!({"tabId": tab})).await;
    assert!(!refused, "{t}");
    assert_eq!(host.closed.lock().unwrap().as_slice(), [tab.clone()]);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_reconnected_bridge_keeps_its_tabs_and_a_new_bridge_does_not() {
    let host = Fake::new();
    let (_dir, paths, _server) = start(&host);
    let bridge_id = "0123456789abcdef0123456789abcdef";
    let mut first = direct(&paths, bridge_id).await;
    first.handshake("Claude Code").await;
    let opened = first.call("open_tab", json!({"url": "http://localhost:4569/"})).await;
    let tab = serde_json::from_str::<Value>(&text(&opened)).unwrap()["tabId"].as_str().unwrap().to_owned();
    drop(first);

    // The connection dropped and the bridge came back: a new session, the same bridge.
    let mut again = direct(&paths, bridge_id).await;
    again.handshake("Claude Code").await;
    let (t, refused) = again.try_tool("click", json!({"tabId": tab, "ref": "e1"})).await;
    assert!(!refused, "the same bridge keeps its tab after a reconnect: {t}");

    // Another client with the very same name (another window of it) is another agent.
    let mut other = direct(&paths, "fedcba9876543210fedcba9876543210").await;
    other.handshake("Claude Code").await;
    let (t, refused) = other.try_tool("click", json!({"tabId": tab, "ref": "e1"})).await;
    assert!(refused, "same clientInfo name, different bridge: {t}");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn without_a_bridge_id_a_connection_is_its_own_agent() {
    let host = Fake::new();
    let (_dir, paths, _server) = start(&host);
    let token = transport::read_credentials(&paths).unwrap().token;
    let connect = || async {
        let mut stream = tokio::net::UnixStream::connect(&paths.socket).await.unwrap();
        transport::client_handshake(&mut stream, &token).await.unwrap();
        let (r, w) = stream.into_split();
        let from: Box<dyn tokio::io::AsyncRead + Unpin + Send> = Box::new(r);
        Client { to_server: Box::new(w), from_server: BufReader::new(from).lines(), next_id: 0 }
    };
    let (mut a, mut b) = (connect().await, connect().await);
    a.handshake("old").await;
    b.handshake("old").await;
    let opened = a.call("open_tab", json!({"url": "http://localhost:4569/"})).await;
    let tab = serde_json::from_str::<Value>(&text(&opened)).unwrap()["tabId"].as_str().unwrap().to_owned();
    assert!(!a.try_tool("click", json!({"tabId": tab, "ref": "e1"})).await.1);
    assert!(b.try_tool("click", json!({"tabId": tab, "ref": "e1"})).await.1);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_new_tab_is_owned_before_open_tab_returns() {
    let host = Fake::new();
    let (_dir, paths, _server) = start(&host);
    let (mut alice, mut bob) = (via_bridge(&paths), via_bridge(&paths));
    alice.handshake("Alice").await;
    bob.handshake("Bob").await;
    let (tx, rx) = tokio::sync::oneshot::channel();
    *host.reached.lock().unwrap() = Some(tx);
    let opening = tokio::spawn(async move {
        let r = alice.call("open_tab", json!({"url": "http://localhost:4569/"})).await;
        (alice, r)
    });
    // The tab is listed and reachable, and Alice's open_tab has not returned yet.
    let tab = tokio::time::timeout(Duration::from_secs(10), rx).await.expect("the host was reached").unwrap();
    let (t, refused) = bob.try_tool("click", json!({"tabId": tab, "ref": "e1"})).await;
    assert!(refused, "Bob must not drive a tab Alice is opening: {t}");
    let (t, refused) = bob.try_tool("snapshot", json!({"tabId": tab})).await;
    assert!(refused, "nor read it: {t}");
    host.release.notify_one();
    let (_alice, r) = opening.await.unwrap();
    assert_ne!(r["isError"], true, "{r}");
}
