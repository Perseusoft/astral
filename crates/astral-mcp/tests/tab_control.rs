//! `activate_tab` and `close_tab` (#162) through the real bridge, socket and
//! rmcp server: shared tabs only, the agent's own tabs close freely, the
//! user's need the Manage tabs group, the last tab and a half-filled form
//! are never closed silently.
#![cfg(unix)]

use std::sync::{Arc, Mutex};
use std::time::Duration;

use astral_mcp::bridge;
use astral_mcp::hub::DevHub;
use astral_mcp::policy::{Settings, TabKind};
use astral_mcp::server::{Activity, ClientEvent, Host, McpServer, NavAction, OpenTabRequest, TabInfo, TabProfile};
use astral_mcp::transport::DevPaths;
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, DuplexStream, Lines};
use url::Url;

struct Fake {
    hub: DevHub,
    settings: Mutex<Settings>,
    /// Browser tabs that exist, in order; `p1` is shared and the agent's, `p2` shared and the user's, `p3` not shared.
    tabs: Mutex<Vec<(String, bool)>>,
    dirty: Mutex<u64>,
    activated: Mutex<Vec<String>>,
    closed: Mutex<Vec<String>>,
    opened: Mutex<Vec<OpenTabRequest>>,
}

impl Host for Fake {
    fn settings(&self) -> Settings {
        *self.settings.lock().unwrap()
    }
    fn hub(&self) -> &DevHub {
        &self.hub
    }
    async fn list_tabs(&self) -> Vec<TabInfo> {
        let mut v: Vec<TabInfo> = self
            .tabs
            .lock()
            .unwrap()
            .iter()
            .map(|(id, shared)| TabInfo { id: id.clone(), title: id.clone(), url: "http://localhost:4555/".into(), kind: TabKind::Browser, shared: *shared, active: false, profile: TabProfile::Default, window: "main".into() })
            .collect();
        v.push(TabInfo { id: "s1".into(), title: "s1".into(), url: "http://localhost:4555/".into(), kind: TabKind::Streaming, shared: true, active: false, profile: TabProfile::Default, window: "main".into() });
        v
    }
    async fn call_isolated(&self, _tab: &str, op: &str, _args: String, _timeout: Duration) -> Result<String, String> {
        if op == "dirtyForms" {
            return Ok(json!({"ok": true, "value": {"dirty": *self.dirty.lock().unwrap()}}).to_string());
        }
        Ok(json!({"ok": true, "value": {"resources": []}}).to_string())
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
        self.opened.lock().unwrap().push(req);
        Ok("p9".into())
    }
    async fn screenshot(&self, _tab: &str, _full: bool) -> Result<Vec<u8>, String> {
        Err("no".into())
    }
    async fn activate_tab(&self, tab_id: &str) -> Result<(), String> {
        self.activated.lock().unwrap().push(tab_id.to_owned());
        Ok(())
    }
    async fn close_tab(&self, tab_id: &str) -> Result<(), String> {
        self.closed.lock().unwrap().push(tab_id.to_owned());
        self.tabs.lock().unwrap().retain(|(id, _)| id != tab_id);
        Ok(())
    }
    fn opened_by_agent(&self, tab_id: &str) -> bool {
        tab_id == "p1"
    }
    fn on_client(&self, _event: ClientEvent) {}
    fn on_activity(&self, _event: Activity) {}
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
    result["content"].as_array().unwrap().iter().filter_map(|c| c["text"].as_str()).collect::<Vec<_>>().join("\n")
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn activate_and_close_follow_the_sharing_and_the_manage_tabs_group() {
    let dir = tempfile::tempdir().unwrap();
    let host = Arc::new(Fake {
        hub: DevHub::new(),
        settings: Mutex::new(Settings { enabled: true, ..Settings::default() }),
        tabs: Mutex::new(vec![("p1".into(), true), ("p2".into(), true), ("p3".into(), false)]),
        dirty: Mutex::new(0),
        activated: Mutex::default(),
        closed: Mutex::default(),
        opened: Mutex::default(),
    });
    let paths = DevPaths::in_dir(dir.path().join("dev"));
    let _server = McpServer::start(Arc::clone(&host), paths.clone(), None).unwrap();
    let (to_bridge, bridge_in) = tokio::io::duplex(1 << 20);
    let (bridge_out, from_bridge) = tokio::io::duplex(1 << 20);
    tokio::spawn(async move { bridge::run(&paths, bridge_in, bridge_out).await });
    let mut c = Client { to_bridge, from_bridge: BufReader::new(from_bridge).lines(), next_id: 0 };
    c.request("initialize", json!({"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "t", "version": "1"}})).await;
    c.send(&json!({"jsonrpc": "2.0", "method": "notifications/initialized"})).await;

    let list = c.request("tools/list", json!({})).await.to_string();
    assert!(list.contains("\"activate_tab\"") && list.contains("\"close_tab\""), "listed with the navigate group");

    // activate_tab: shared browser tabs only.
    let r = c.call("activate_tab", json!({"tabId": "p2"})).await;
    assert_ne!(r["isError"], true, "{r}");
    assert_eq!(*host.activated.lock().unwrap(), ["p2"]);
    for id in ["p3", "zz"] {
        let r = c.call("activate_tab", json!({"tabId": id})).await;
        assert!(r["isError"] == true && text(&r).contains("not shared with AI"), "{id}: {r}");
    }
    host.settings.lock().unwrap().scope = astral_mcp::policy::Scope::BrowserAndStreaming;
    let r = c.call("activate_tab", json!({"tabId": "s1"})).await;
    assert!(r["isError"] == true && text(&r).contains("streaming"), "{r}");
    host.settings.lock().unwrap().scope = astral_mcp::policy::Scope::Shared;
    assert_eq!(host.activated.lock().unwrap().len(), 1, "a refused call activates nothing");

    // close_tab: the user's tab is refused without the group, then allowed with it.
    let r = c.call("close_tab", json!({"tabId": "p2"})).await;
    assert!(r["isError"] == true && text(&r).contains("Manage tabs"), "{r}");
    assert!(host.closed.lock().unwrap().is_empty());

    // A half-filled form blocks the close until force.
    *host.dirty.lock().unwrap() = 2;
    let r = c.call("close_tab", json!({"tabId": "p1"})).await;
    assert!(r["isError"] == true && text(&r).contains("force: true"), "{r}");
    assert!(!text(&r).contains("secret"));
    assert!(host.closed.lock().unwrap().is_empty());
    // The agent's own tab closes with force.
    let r = c.call("close_tab", json!({"tabId": "p1", "force": true})).await;
    assert_ne!(r["isError"], true, "{r}");
    assert_eq!(*host.closed.lock().unwrap(), ["p1"]);
    *host.dirty.lock().unwrap() = 0;

    // With the group the user's tab closes, but p3 stays (it is unshared: unreachable).
    host.settings.lock().unwrap().groups.tabs_manage = true;
    let r = c.call("close_tab", json!({"tabId": "p3"})).await;
    assert!(r["isError"] == true && text(&r).contains("not shared with AI"), "{r}");
    // p2 and p3 are left: closing p2 is fine, p3 is then the last tab.
    let r = c.call("close_tab", json!({"tabId": "p2"})).await;
    assert_ne!(r["isError"], true, "{r}");
    assert_eq!(*host.closed.lock().unwrap(), ["p1", "p2"]);

    // Never the last tab.
    host.tabs.lock().unwrap().clear();
    host.tabs.lock().unwrap().push(("p1".into(), true));
    let r = c.call("close_tab", json!({"tabId": "p1"})).await;
    assert!(r["isError"] == true && text(&r).contains("last open tab"), "{r}");
    assert_eq!(host.closed.lock().unwrap().len(), 2);

    // The navigate group off turns both off.
    host.settings.lock().unwrap().groups.navigate = false;
    for t in ["activate_tab", "close_tab"] {
        let r = c.call(t, json!({"tabId": "p1"})).await;
        assert!(r["isError"] == true && text(&r).contains("turned off"), "{t}: {r}");
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn open_tab_passes_who_asked_and_validates_window_and_profile() {
    let dir = tempfile::tempdir().unwrap();
    let host = Arc::new(Fake {
        hub: DevHub::new(),
        settings: Mutex::new(Settings { enabled: true, ..Settings::default() }),
        tabs: Mutex::new(vec![("p1".into(), true)]),
        dirty: Mutex::new(0),
        activated: Mutex::default(),
        closed: Mutex::default(),
        opened: Mutex::default(),
    });
    let paths = DevPaths::in_dir(dir.path().join("dev"));
    let _server = McpServer::start(Arc::clone(&host), paths.clone(), None).unwrap();
    let (to_bridge, bridge_in) = tokio::io::duplex(1 << 20);
    let (bridge_out, from_bridge) = tokio::io::duplex(1 << 20);
    tokio::spawn(async move { bridge::run(&paths, bridge_in, bridge_out).await });
    let mut c = Client { to_bridge, from_bridge: BufReader::new(from_bridge).lines(), next_id: 0 };
    c.request("initialize", json!({"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "Claude Code", "version": "1"}})).await;
    c.send(&json!({"jsonrpc": "2.0", "method": "notifications/initialized"})).await;

    let r = c.call("open_tab", json!({"url": "http://localhost:3000/"})).await;
    assert_ne!(r["isError"], true, "{r}");
    let r = c.call("open_tab", json!({"url": "http://localhost:3001/", "window": "new", "profile": "ephemeral"})).await;
    assert_ne!(r["isError"], true, "{r}");
    let r = c.call("open_tab", json!({"url": "http://localhost:3002/", "window": "astral-agentwin-codex-api"})).await;
    assert_ne!(r["isError"], true, "{r}");
    {
        let seen = host.opened.lock().unwrap();
        assert_eq!(seen.len(), 3);
        assert_eq!(seen[0].client.as_deref(), Some("Claude Code"));
        assert_eq!((seen[0].window.clone(), seen[0].profile.clone()), (None, None));
        assert_eq!((seen[1].window.as_deref(), seen[1].profile.clone()), (Some("new"), Some(TabProfile::Ephemeral)));
        assert_eq!(seen[2].window.as_deref(), Some("astral-agentwin-codex-api"));
    }
    for bad in [json!({"window": "../main"}), json!({"window": 3}), json!({"profile": "incognito"}), json!({"profile": {"kind": "project"}})] {
        let mut args = bad;
        args["url"] = json!("http://localhost:3003/");
        let r = c.call("open_tab", args).await;
        assert_eq!(r["isError"], true, "refused: {r}");
    }
    assert_eq!(host.opened.lock().unwrap().len(), 3, "a refused call never reaches the host");
}
