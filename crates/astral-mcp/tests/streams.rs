//! `streams_list`, `stream_messages`, `stream_wait` and `stream_send` (#161)
//! through the real bridge, socket and rmcp server, against a fake page that
//! answers the capture's `streams` calls: what the tools shape and redact,
//! the cursor, the wait, and every refusal of the opt-in send.
#![cfg(unix)]

use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use astral_mcp::bridge;
use astral_mcp::hub::DevHub;
use astral_mcp::policy::{Groups, Settings, TabKind};
use astral_mcp::server::{Activity, ClientEvent, Host, McpServer, NavAction, PageState, StreamSendNotice, TabInfo, TabProfile};
use astral_mcp::transport::DevPaths;
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, DuplexStream, Lines};
use url::Url;

#[derive(Default)]
struct Sim {
    /// `(stream id, message)` in arrival order; the message carries `n`, `ts`, `dir`, …
    msgs: Vec<(String, Value)>,
    /// Ops the page was asked, in order.
    ops: Vec<String>,
    /// What was sent through `send`.
    sent: Vec<Value>,
}

struct Fake {
    hub: DevHub,
    settings: Mutex<Settings>,
    sim: Mutex<Sim>,
    url: Mutex<String>,
    shared: Mutex<bool>,
    bodies: Mutex<bool>,
    activity: Mutex<Vec<Activity>>,
    notices: Mutex<Vec<StreamSendNotice>>,
    projects: Mutex<Vec<std::path::PathBuf>>,
}

fn streams() -> Vec<Value> {
    vec![
        json!({ "id": "ws1-ab12", "kind": "websocket", "url": "wss://fake.test/echo?token=FAKE-TOKEN-FOR-REDACTION-TEST&room=7", "state": "open", "openedAt": 1000, "canSend": true,
            "messages": 0, "sent": 0, "received": 0, "bytes": 0, "buffered": 0, "dropped": 0, "next": 0, "protocols": ["chat"] }),
        json!({ "id": "es1-ab12", "kind": "eventsource", "url": "https://fake.test/sse", "state": "open", "openedAt": 1001, "canSend": false, "messages": 0, "sent": 0, "received": 0, "bytes": 0, "buffered": 0, "dropped": 0, "next": 0 }),
        json!({ "id": "fx1-ab12", "kind": "fetch", "url": "https://fake.test/stream", "state": "closed", "openedAt": 1002, "method": "POST", "status": 200, "contentType": "application/x-ndjson", "messages": 0, "sent": 0, "received": 0, "bytes": 0, "buffered": 0, "dropped": 0, "next": 0 }),
    ]
}

impl Fake {
    fn push(&self, sid: &str, dir: &str, ty: &str, data: &str) {
        let mut s = self.sim.lock().unwrap();
        let n = s.msgs.iter().filter(|(i, _)| i == sid).count() as u64 + 1;
        s.msgs.push((sid.into(), json!({ "stream": sid, "n": n, "ts": 1_800_000_000_000u64 + n, "dir": dir, "type": ty, "size": data.len(), "data": data })));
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
        let url = self.url.lock().unwrap().clone();
        vec![TabInfo { id: "p1".into(), title: "Fake".into(), url, kind: TabKind::Browser, shared: *self.shared.lock().unwrap(), active: true, profile: TabProfile::Default, window: "main".into() }]
    }
    async fn call_isolated(&self, _tab: &str, op: &str, _args: String, _timeout: Duration) -> Result<String, String> {
        match op {
            "info" => Ok(json!({"ok": true, "value": {"doc": "d1", "url": self.url.lock().unwrap().clone(), "readyState": "complete", "lastResourceMsAgo": 10_000}}).to_string()),
            _ => Ok(json!({"ok": true, "value": {"resources": [], "lastResourceMsAgo": 10_000}}).to_string()),
        }
    }
    async fn drain_page(&self, _tab: &str) -> Result<Option<String>, String> {
        Ok(None)
    }
    async fn page_streams(&self, _tab: &str, req: String, _timeout: Duration) -> Result<String, String> {
        let r: Value = serde_json::from_str(&req).unwrap();
        let op = r["op"].as_str().unwrap().to_owned();
        let mut sim = self.sim.lock().unwrap();
        sim.ops.push(op.clone());
        match op.as_str() {
            "list" => Ok(json!({ "doc": "d1", "streams": streams() }).to_string()),
            "messages" => {
                let id = r["id"].as_str();
                if let Some(i) = id {
                    if !streams().iter().any(|s| s["id"] == i) {
                        return Err(format!("no such stream: {i}"));
                    }
                }
                let dir = r["dir"].as_str();
                let limit = r["limit"].as_u64().unwrap_or(100) as usize;
                let from = |sid: &str| if r["since"].is_object() { r["since"][sid].as_u64().unwrap_or(0) } else { r["since"].as_u64().unwrap_or(0) };
                let all: Vec<&Value> = sim.msgs.iter().filter(|(sid, m)| id.is_none_or(|i| i == sid) && m["n"].as_u64().unwrap() > from(sid) && dir.is_none_or(|d| m["dir"] == d)).map(|(_, m)| m).collect();
                let shown: Vec<Value> = all.iter().take(limit).map(|m| (*m).clone()).collect();
                let mut cursors = serde_json::Map::new();
                for s in streams() {
                    let sid = s["id"].as_str().unwrap();
                    cursors.insert(sid.into(), json!(shown.iter().filter(|m| m["stream"] == sid).filter_map(|m| m["n"].as_u64()).max().unwrap_or(from(sid))));
                }
                Ok(json!({ "messages": shown, "cursors": cursors, "more": all.len() > limit }).to_string())
            }
            "send" => {
                if r["expectOrigin"] != "https://fake.test" {
                    return Err("refused: the tab left the origin before the message was sent".into());
                }
                sim.sent.push(r.clone());
                let sid = r["id"].as_str().unwrap().to_owned();
                let n = sim.msgs.iter().filter(|(i, _)| *i == sid).count() as u64 + 1;
                let data = r["data"].as_str().unwrap().to_owned();
                sim.msgs.push((sid.clone(), json!({ "stream": sid, "n": n, "ts": 1_800_000_000_000u64 + n, "dir": "out", "type": "text", "size": data.len(), "data": data, "initiator": "agent" })));
                Ok(json!({ "sent": true, "stream": sid, "n": n, "type": "text", "size": data.len() }).to_string())
            }
            _ => Err("unknown op".into()),
        }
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
    async fn page_state(&self, _tab: &str) -> Result<PageState, String> {
        Ok(PageState { url: self.url.lock().unwrap().clone(), loading: false })
    }
    fn capture_bodies(&self, _tab: &str) -> bool {
        *self.bodies.lock().unwrap()
    }
    fn user_projects(&self) -> Vec<std::path::PathBuf> {
        self.projects.lock().unwrap().clone()
    }
    fn on_client(&self, _event: ClientEvent) {}
    fn on_activity(&self, event: Activity) {
        self.activity.lock().unwrap().push(event);
    }
    fn on_stream_send(&self, event: StreamSendNotice) {
        self.notices.lock().unwrap().push(event);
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

/// The JSON inside the untrusted wrapper.
fn body(result: &Value) -> Value {
    let t = text(result);
    let start = t.find(">>>\n").map_or(0, |i| i + 4);
    let end = t.rfind("\n<<<END").unwrap_or(t.len());
    serde_json::from_str(&t[start..end]).unwrap_or_else(|e| panic!("{e}: {t}"))
}

/// What a script returned (run through `run_script`, which keeps the structured result).
async fn script(c: &mut Client, code: &str) -> Value {
    let r = c.call("run_script", json!({ "code": code })).await;
    assert_ne!(r["isError"], true, "{}", text(&r));
    body(&r)["result"].clone()
}

fn settings(send: bool) -> Settings {
    Settings { enabled: true, groups: Groups { stream_send: send, script: true, ..Groups::default() }, ..Settings::default() }
}

async fn connect(settings: Settings, config: Option<&str>) -> (Arc<Fake>, Client, tempfile::TempDir, McpServer<Fake>) {
    let dir = tempfile::tempdir().unwrap();
    let base = std::fs::canonicalize(dir.path()).unwrap();
    let paths = DevPaths::in_dir(base.join("dev"));
    let root = base.join("repo");
    std::fs::create_dir_all(root.join(".git")).unwrap();
    if let Some(c) = config {
        write(&root.join(".astral/config.json"), c.as_bytes());
    }
    let host = Arc::new(Fake {
        hub: DevHub::new(),
        settings: Mutex::new(settings),
        sim: Mutex::default(),
        url: Mutex::new("https://fake.test/".into()),
        shared: Mutex::new(true),
        bodies: Mutex::new(true),
        activity: Mutex::default(),
        notices: Mutex::default(),
        projects: Mutex::new(vec![root.clone()]),
    });
    let server = McpServer::start(Arc::clone(&host), paths.clone(), None).unwrap();
    let (to_bridge, bridge_in) = tokio::io::duplex(1 << 22);
    let (bridge_out, from_bridge) = tokio::io::duplex(1 << 22);
    tokio::spawn(async move { bridge::run(&paths, bridge_in, bridge_out).await });
    let mut c = Client { to_bridge, from_bridge: BufReader::new(from_bridge).lines(), next_id: 0 };
    c.request("initialize", json!({"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "t", "version": "1"}})).await;
    c.send(&json!({"jsonrpc": "2.0", "method": "notifications/initialized"})).await;
    (host, c, dir, server)
}

fn write(p: &Path, bytes: &[u8]) {
    std::fs::create_dir_all(p.parent().unwrap()).unwrap();
    std::fs::write(p, bytes).unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_three_kinds_are_listed_with_their_url_redacted() {
    let (_host, mut c, _dir, _s) = connect(settings(false), None).await;
    let list = c.request("tools/list", json!({})).await.to_string();
    for t in ["streams_list", "stream_messages", "stream_wait"] {
        assert!(list.contains(&format!("\"{t}\"")), "{t} is in the network group");
    }
    assert!(!list.contains("\"stream_send\""), "stream_send is off by default and not listed");
    let r = c.call("streams_list", json!({"tabId": "p1"})).await;
    assert_ne!(r["isError"], true, "{r}");
    let v = body(&r);
    let kinds: Vec<&str> = v["streams"].as_array().unwrap().iter().map(|s| s["kind"].as_str().unwrap()).collect();
    assert_eq!(kinds, ["websocket", "eventsource", "fetch"]);
    let url = v["streams"][0]["url"].as_str().unwrap();
    assert!(url.contains("room=7") && !url.contains("FAKE-TOKEN-FOR"), "{url}");
    assert_eq!(v["streams"][0]["canSend"], true);
    assert_eq!(v["streams"][1]["canSend"], false);
    assert!(text(&r).contains("untrusted"), "page data is wrapped as untrusted");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn messages_come_both_ways_with_a_cursor_and_redacted() {
    let (host, mut c, _dir, _s) = connect(settings(false), None).await;
    host.push("ws1-ab12", "out", "text", r#"{"subscribe":"prices"}"#);
    host.push("ws1-ab12", "in", "text", r#"{"event":"price","token":"FAKE-TOKEN-FOR-REDACTION-TEST","px":10}"#);
    host.push("ws1-ab12", "in", "text", r#"{"event":"price","px":11}"#);
    let r = c.call("stream_messages", json!({"tabId": "p1", "streamId": "ws1-ab12"})).await;
    let all = text(&r);
    assert!(all.contains("1 ") && all.contains(" out text") && all.contains("subscribe") && all.contains("nextSince=3"), "{all}");
    assert!(!all.contains("FAKE-TOKEN-FOR"), "a token in a message is redacted: {all}");
    // Only the newer ones, only one direction, and a limit that does not skip.
    let one = text(&c.call("stream_messages", json!({"tabId": "p1", "streamId": "ws1-ab12", "since": 2})).await);
    assert!(one.contains("1 shown") && one.contains("\"px\":11"), "{one}");
    let out = text(&c.call("stream_messages", json!({"tabId": "p1", "streamId": "ws1-ab12", "direction": "out"})).await);
    assert!(out.contains("1 shown") && out.contains("subscribe"), "{out}");
    let cut = text(&c.call("stream_messages", json!({"tabId": "p1", "streamId": "ws1-ab12", "limit": 2})).await);
    assert!(cut.contains("2 shown") && cut.contains("nextSince=2") && cut.contains("more are buffered"), "{cut}");
    // The structured form, as a script gets it.
    let v = script(&mut c, "return await astral.streams.messages({tabId: 'p1', streamId: 'ws1-ab12', since: 1});").await;
    assert_eq!((v["messages"].as_array().unwrap().len(), v["nextSince"].clone()), (2, json!(3)));
    assert_eq!(v["messages"][0]["data"], r#"{"event":"price","px":10,"token":"[redacted]"}"#);
    // Errors say what is wrong.
    assert!(text(&c.call("stream_messages", json!({"tabId": "p1", "streamId": "ws9-zzzz"})).await).contains("no such stream"));
    assert!(text(&c.call("stream_messages", json!({"tabId": "p1", "streamId": "../x"})).await).contains("not a stream id"));
    assert!(text(&c.call("stream_messages", json!({"tabId": "p1"})).await).contains("streamId"));
    assert!(text(&c.call("stream_messages", json!({"tabId": "p1", "streamId": "ws1-ab12", "direction": "up"})).await).contains("direction"));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn without_bodies_the_data_is_not_returned_and_a_match_cannot_be_made() {
    let (host, mut c, _dir, _s) = connect(settings(false), None).await;
    host.push("ws1-ab12", "in", "text", "secret payload");
    *host.bodies.lock().unwrap() = false;
    let r = c.call("stream_messages", json!({"tabId": "p1", "streamId": "ws1-ab12"})).await;
    assert!(!text(&r).contains("secret payload") && text(&r).contains("14B") && text(&r).contains("Network group"), "{}", text(&r));
    let v = script(&mut c, "return await astral.streams.messages({tabId: 'p1', streamId: 'ws1-ab12'});").await;
    assert!(v["messages"][0].get("data").is_none() && v["messages"][0]["size"] == 14, "{v}");
    let r = c.call("stream_wait", json!({"tabId": "p1", "match": {"text": "secret"}})).await;
    assert_eq!(r["isError"], true);
    assert!(text(&r).contains("no message bodies"), "{}", text(&r));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn wait_finds_a_buffered_message_a_pushed_one_and_times_out_without_an_error() {
    let (host, mut c, _dir, _s) = connect(settings(false), None).await;
    host.push("es1-ab12", "in", "event", r#"{"event":"hello","id":1}"#);
    // Buffered, over every stream.
    let r = c.call("stream_wait", json!({"tabId": "p1", "match": {"jsonPath": "$.event", "equals": "hello"}, "timeoutMs": 500})).await;
    let v = body(&r);
    assert_eq!((v["matched"].clone(), v["stream"].clone()), (json!(true), json!("es1-ab12")), "{v}");
    // Pushed after the wait started.
    let h2 = Arc::clone(&host);
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(500)).await;
        h2.push("ws1-ab12", "in", "text", r#"{"event":"tick","n":7}"#);
    });
    let started = std::time::Instant::now();
    let r = c.call("stream_wait", json!({"tabId": "p1", "streamId": "ws1-ab12", "match": {"regex": r#""n":\s*7"#}, "timeoutMs": 5000})).await;
    let v = body(&r);
    assert_eq!(v["matched"], true, "{v}");
    assert!(started.elapsed() < Duration::from_secs(4), "it did not wait the whole timeout");
    // A later wait with the cursor does not see it again; nothing new, so it times out as data, not as an error.
    let r = c.call("stream_wait", json!({"tabId": "p1", "streamId": "ws1-ab12", "since": v["nextSince"], "match": {"text": "tick"}, "timeoutMs": 300})).await;
    assert_ne!(r["isError"], true, "{r}");
    let v = body(&r);
    assert_eq!((v["matched"].clone(), v["checked"].clone()), (json!(false), json!(0)), "{v}");
    // Direction defaults to in: an outgoing message does not match.
    host.push("ws1-ab12", "out", "text", "only-out");
    assert_eq!(body(&c.call("stream_wait", json!({"tabId": "p1", "match": {"text": "only-out"}, "timeoutMs": 200})).await)["matched"], false);
    assert_eq!(body(&c.call("stream_wait", json!({"tabId": "p1", "match": {"text": "only-out"}, "direction": "out", "timeoutMs": 200})).await)["matched"], true);
    // A match that cannot be built is an error naming it.
    for (m, why) in [(json!({}), "at least one"), (json!({"regex": "("}), "regular expression"), (json!({"equals": 1}), "jsonPath")] {
        let r = c.call("stream_wait", json!({"tabId": "p1", "match": m})).await;
        assert!(r["isError"] == true && text(&r).contains(why), "{m}: {}", text(&r));
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn send_is_off_by_default_everywhere() {
    let (host, mut c, _dir, _s) = connect(settings(false), None).await;
    let r = c.call("stream_send", json!({"tabId": "p1", "streamId": "ws1-ab12", "data": "x"})).await;
    assert_eq!(r["isError"], true);
    assert!(text(&r).contains("stream_send tool is turned off") && text(&r).contains("Send to streams"), "{}", text(&r));
    let r = c.call("run_script", json!({"code": "return await astral.streams.send({tabId: 'p1', streamId: 'ws1-ab12', data: 'x'});"})).await;
    assert!(text(&r).contains("turned off"), "{}", text(&r));
    assert!(host.sim.lock().unwrap().sent.is_empty() && host.notices.lock().unwrap().is_empty());
    // The read tools stay available to a script.
    let r = c.call("run_script", json!({"code": "return (await astral.streams.list({tabId: 'p1'})).streams.length;"})).await;
    assert!(text(&r).contains('3'), "{}", text(&r));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn send_goes_out_marked_agent_and_the_person_is_told_first() {
    let (host, mut c, _dir, _s) = connect(settings(true), None).await;
    let r = c.call("stream_send", json!({"tabId": "p1", "streamId": "ws1-ab12", "data": r#"{"cmd":"ping","token":"FAKE-TOKEN-FOR-REDACTION-TEST"}"#})).await;
    assert_ne!(r["isError"], true, "{r}");
    let v = body(&r);
    assert_eq!((v["sent"].clone(), v["initiator"].clone(), v["size"].clone()), (json!(true), json!("agent"), json!(54)));
    // The notice names the socket (credentials in its URL redacted), the kind, the size and a redacted preview.
    let n = host.notices.lock().unwrap().clone();
    assert_eq!(n.len(), 1);
    assert_eq!((n[0].tab_id.as_str(), n[0].stream_id.as_str(), n[0].kind, n[0].origin.as_str()), ("p1", "ws1-ab12", "text", "https://fake.test"));
    assert!(n[0].url.contains("room=7") && !n[0].url.contains("FAKE-TOKEN-FOR"), "{}", n[0].url);
    assert!(n[0].preview.as_deref().is_some_and(|p| p.contains("ping") && !p.contains("FAKE-TOKEN-FOR")), "{:?}", n[0].preview);
    // The activity list has it too, with no data in it beyond the preview.
    assert!(host.activity.lock().unwrap().iter().any(|a| a.tool == "stream_send_message" && a.detail.is_some()));
    // And the message list shows it as the agent's.
    let r = c.call("stream_messages", json!({"tabId": "p1", "streamId": "ws1-ab12", "direction": "out"})).await;
    assert!(text(&r).contains("out(agent)"), "{}", text(&r));
    let v = script(&mut c, "return await astral.streams.messages({tabId: 'p1', streamId: 'ws1-ab12', direction: 'out'});").await;
    assert_eq!(v["messages"][0]["initiator"], "agent");
    // A script sends and waits for the answer.
    host.push("ws1-ab12", "in", "text", r#"{"pong":true}"#);
    let r = c.call("run_script", json!({"code": "await astral.streams.send({tabId: 'p1', streamId: 'ws1-ab12', data: 'hi'}); const w = await astral.streams.wait({tabId: 'p1', streamId: 'ws1-ab12', match: {jsonPath: '$.pong', equals: true}}); await astral.expect.stream({jsonPath: '$.pong'}, {tabId: 'p1'}); return w.matched;"})).await;
    assert_ne!(r["isError"], true, "{r}");
    assert!(text(&r).contains("true"), "{}", text(&r));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn send_refuses_what_is_not_an_open_websocket_of_a_shared_tab() {
    let (host, mut c, _dir, _s) = connect(settings(true), None).await;
    let send = |id: &str, extra: Value| {
        let mut a = json!({"tabId": "p1", "streamId": id, "data": "x"});
        a.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        a
    };
    for (id, why) in [("es1-ab12", "one-way"), ("fx1-ab12", "one-way"), ("ws9-zzzz", "no such stream"), ("nws1", "DevTools protocol")] {
        let r = c.call("stream_send", send(id, json!({}))).await;
        assert!(r["isError"] == true && text(&r).contains(why), "{id}: {}", text(&r));
    }
    let r = c.call("stream_send", send("ws1-ab12", json!({"data": "x".repeat(1024 * 1024 + 1)}))).await;
    assert!(r["isError"] == true && text(&r).contains("at most"), "{}", text(&r));
    let r = c.call("stream_send", send("ws1-ab12", json!({"binary": true, "data": "not base64!"}))).await;
    assert!(r["isError"] == true && text(&r).contains("base64"), "{}", text(&r));
    // An unshared tab (reachable by the scope) is not sent to.
    host.settings.lock().unwrap().scope = astral_mcp::policy::Scope::Browser;
    *host.shared.lock().unwrap() = false;
    let r = c.call("stream_send", send("ws1-ab12", json!({}))).await;
    assert!(r["isError"] == true && text(&r).contains("not shared with AI"), "{}", text(&r));
    *host.shared.lock().unwrap() = true;
    // Not an http(s) page.
    *host.url.lock().unwrap() = "about:blank".into();
    assert!(text(&c.call("stream_send", send("ws1-ab12", json!({}))).await).contains("http(s)"));
    assert!(host.sim.lock().unwrap().sent.is_empty() && host.notices.lock().unwrap().is_empty(), "nothing went out and nobody was told of a send that did not happen");
}

const PROTECTED: &str = r#"{ "project": "shop", "envs": { "prod": { "baseUrl": "https://fake.test", "protected": true }, "dev": { "baseUrl": "http://127.0.0.1:4555" } }, "defaultEnv": "dev" }"#;

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn send_is_refused_on_a_protected_env_and_when_that_cannot_be_ruled_out() {
    let (host, mut c, _dir, _s) = connect(settings(true), Some(PROTECTED)).await;
    let r = c.call("stream_send", json!({"tabId": "p1", "streamId": "ws1-ab12", "data": "x"})).await;
    assert!(r["isError"] == true && text(&r).contains("protected env"), "{}", text(&r));
    // Reading is fine there.
    assert_ne!(c.call("streams_list", json!({"tabId": "p1"})).await["isError"], true);
    assert!(host.sim.lock().unwrap().sent.is_empty() && host.notices.lock().unwrap().is_empty());
    // A page on a free origin (dev) whose socket goes to the protected env is refused too: the socket's own env counts.
    *host.url.lock().unwrap() = "http://127.0.0.1:4555/".into();
    let r = c.call("stream_send", json!({"tabId": "p1", "streamId": "ws1-ab12", "data": "x"})).await;
    assert!(r["isError"] == true && text(&r).contains("socket") && text(&r).contains("protected env"), "{}", text(&r));
    assert!(host.sim.lock().unwrap().sent.is_empty() && host.notices.lock().unwrap().is_empty());
    let (_h, mut c2, _d2, _s2) = connect(settings(true), Some("{ not json")).await;
    let r = c2.call("stream_send", json!({"tabId": "p1", "streamId": "ws1-ab12", "data": "x"})).await;
    assert!(r["isError"] == true && text(&r).contains("could not be read"), "{}", text(&r));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_unshared_tab_is_refused_like_any_other_tool() {
    let (_host, mut c, _dir, _s) = connect(settings(false), None).await;
    let r = c.call("streams_list", json!({"tabId": "nope"})).await;
    assert!(r["isError"] == true && text(&r).contains("not shared with AI"), "{}", text(&r));
}
