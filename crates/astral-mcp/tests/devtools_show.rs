//! `devtools_show` through the real bridge, socket and rmcp server: the
//! reachable-tab rule, the read group, argument validation, request
//! resolution against the drawer's log, and the event the app receives.
#![cfg(unix)]

use std::sync::{Arc, Mutex};
use std::time::Duration;

use astral_mcp::bridge;
use astral_mcp::hub::DevHub;
use astral_mcp::policy::{Settings, TabKind};
use astral_mcp::server::{Activity, ClientEvent, Host, McpServer, NavAction, TabInfo, TabProfile};
use astral_mcp::transport::DevPaths;
use astral_mcp::ui::{DevtoolsShow, DevtoolsView};
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, DuplexStream, Lines};
use url::Url;

struct Fake {
    hub: DevHub,
    settings: Mutex<Settings>,
    drains: Mutex<Vec<String>>,
    shown: Mutex<Vec<DevtoolsShow>>,
}

impl Host for Fake {
    fn settings(&self) -> Settings {
        *self.settings.lock().unwrap()
    }
    fn hub(&self) -> &DevHub {
        &self.hub
    }
    async fn list_tabs(&self) -> Vec<TabInfo> {
        let tab = |id: &str, kind, shared| TabInfo { id: id.into(), title: id.into(), url: "http://localhost:4555/".into(), kind, shared, active: true, profile: TabProfile::Default, window: "main".into() };
        vec![tab("p1", TabKind::Browser, true), tab("p2", TabKind::Browser, false), tab("s1", TabKind::Streaming, true)]
    }
    async fn call_isolated(&self, _tab: &str, _op: &str, _args: String, _timeout: Duration) -> Result<String, String> {
        Ok(json!({"ok": true, "value": {"resources": []}}).to_string())
    }
    async fn drain_page(&self, _tab: &str) -> Result<Option<String>, String> {
        Ok(self.drains.lock().unwrap().pop())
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
    fn feed_full(&self, _tab: &str) -> bool {
        true
    }
    fn show_devtools(&self, event: DevtoolsShow) -> Result<(), String> {
        self.shown.lock().unwrap().push(event);
        Ok(())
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
    result["content"].as_array().unwrap().iter().filter_map(|c| c["text"].as_str()).collect::<Vec<_>>().join("\n")
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn devtools_show_opens_the_drawer_of_a_reachable_browser_tab() {
    let dir = tempfile::tempdir().unwrap();
    let t = astral_mcp::server::now_ms();
    let drain = json!({"navs": [{"kind": "load", "url": "http://localhost:4555/", "ts": t - 5000}],
        "net": [{"kind": "fetch", "rid": "a-3", "method": "POST", "url": "http://localhost:4555/api/pay", "ts": t - 4700, "status": 500, "duration": 100}]})
    .to_string();
    let host = Arc::new(Fake {
        hub: DevHub::new(),
        settings: Mutex::new(Settings { enabled: true, ..Settings::default() }),
        drains: Mutex::new(vec![drain]),
        shown: Mutex::default(),
    });
    let paths = DevPaths::in_dir(dir.path().join("dev"));
    let _server = McpServer::start(Arc::clone(&host), paths.clone(), None).unwrap();
    let (to_bridge, bridge_in) = tokio::io::duplex(1 << 20);
    let (bridge_out, from_bridge) = tokio::io::duplex(1 << 20);
    tokio::spawn(async move { bridge::run(&paths, bridge_in, bridge_out).await });
    let mut c = Client { to_bridge, from_bridge: BufReader::new(from_bridge).lines(), next_id: 0 };
    c.request("initialize", json!({"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "t", "version": "1"}})).await;
    c.send(&json!({"jsonrpc": "2.0", "method": "notifications/initialized"})).await;

    let list = c.request("tools/list", json!({})).await;
    assert!(list.to_string().contains("\"devtools_show\""), "listed with the read group");

    // A view.
    let r = c.call("devtools_show", json!({"tabId": "p1", "view": "console"})).await;
    assert_ne!(r["isError"], true, "{r}");
    assert_eq!(serde_json::from_str::<Value>(&text(&r)).unwrap(), json!({"tabId": "p1", "drawer": "open", "view": "console"}));
    assert_eq!(host.shown.lock().unwrap()[0].view, Some(DevtoolsView::Console));

    // A request by seq or id: Network, its Timing tab, the drawer's id.
    let r = c.call("devtools_show", json!({"tabId": "p1", "requestId": "a-3"})).await;
    assert_ne!(r["isError"], true, "{r}");
    let t = text(&r);
    assert!(t.contains("\"view\":\"network\"") && t.contains("/api/pay") && t.contains("\"detailTab\":\"timing\""), "{t}");
    let seq = host.hub.feed.network("p1", 0, None).0.iter().find(|q| q.id == "a-3").unwrap().seq;
    let r = c.call("devtools_show", json!({"tabId": "p1", "view": "network", "requestId": seq})).await;
    assert_ne!(r["isError"], true, "{r}");
    {
        let shown = host.shown.lock().unwrap();
        let last = shown.last().unwrap();
        assert_eq!((last.view, last.request_id.as_deref(), last.detail_tab), (Some(DevtoolsView::Network), Some("a-3"), Some("timing")));
    }
    // The Response tab (Preview is the same tab); Headers cannot be asked for.
    for d in ["response", "preview"] {
        let r = c.call("devtools_show", json!({"tabId": "p1", "requestId": "a-3", "detail": d})).await;
        assert_ne!(r["isError"], true, "{r}");
        assert!(text(&r).contains("\"detailTab\":\"response\""), "{r}");
        assert_eq!(host.shown.lock().unwrap().last().unwrap().detail_tab, Some("response"));
    }
    let r = c.call("devtools_show", json!({"tabId": "p1", "requestId": "a-3", "detail": "headers"})).await;
    assert_eq!(r["isError"], true, "{r}");
    let r = c.call("devtools_show", json!({"tabId": "p1", "requestId": "nope"})).await;
    assert!(r["isError"] == true && text(&r).contains("no such request"), "{r}");

    // Without the network group the agent learns no more than it could read.
    host.settings.lock().unwrap().groups.network = false;
    let r = c.call("devtools_show", json!({"tabId": "p1", "requestId": "a-3"})).await;
    assert!(!text(&r).contains("/api/pay"), "{r}");
    host.settings.lock().unwrap().groups.network = true;

    // Close.
    let r = c.call("devtools_show", json!({"tabId": "p1", "close": true})).await;
    assert_eq!(serde_json::from_str::<Value>(&text(&r)).unwrap(), json!({"tabId": "p1", "drawer": "closed"}));
    assert!(host.shown.lock().unwrap().last().unwrap().close);

    // Refusals: bad arguments, unshared and streaming tabs, the read group off.
    let before = host.shown.lock().unwrap().len();
    for (args, want) in [
        (json!({"tabId": "p1"}), "missing view"),
        (json!({"tabId": "p1", "view": "elements"}), "view must be"),
        (json!({"tabId": "p1", "view": "console", "requestId": 3}), "view: network"),
        (json!({"tabId": "p2", "view": "network"}), "not shared with AI"),
        (json!({"tabId": "zz", "view": "network"}), "not shared with AI"),
    ] {
        let r = c.call("devtools_show", args.clone()).await;
        assert!(r["isError"] == true && text(&r).contains(want), "{args}: {r}");
    }
    host.settings.lock().unwrap().scope = astral_mcp::policy::Scope::BrowserAndStreaming;
    let r = c.call("devtools_show", json!({"tabId": "s1", "view": "network"})).await;
    assert!(text(&r).contains("only for browser tabs"), "{r}");
    host.settings.lock().unwrap().groups.read = false;
    let r = c.call("devtools_show", json!({"tabId": "p1", "view": "network"})).await;
    assert!(text(&r).contains("turned off"), "{r}");
    assert_eq!(host.shown.lock().unwrap().len(), before, "a refused call shows nothing");
}
