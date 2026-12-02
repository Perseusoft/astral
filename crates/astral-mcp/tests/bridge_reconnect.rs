//! The bridge survives the app connection dropping: it answers requests with an
//! error while Astral is away, reconnects, replays the client's handshake, hides
//! the duplicate `initialize` answer and tells the client to refresh its tools.
//! A fake in-process app plays Astral; it uses the real transport and handshake.

#![cfg(unix)]

use std::time::Duration;

use astral_mcp::bridge::{self, Backoff};
use astral_mcp::transport::{self, Accepted, DevPaths};
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines};

type Out = Lines<BufReader<tokio::io::DuplexStream>>;

const FAST: Backoff = Backoff { initial: Duration::from_millis(20), max: Duration::from_millis(60), replay_timeout: Duration::from_secs(5), app_wait: Duration::from_secs(5) };

struct Client {
    to_bridge: tokio::io::DuplexStream,
    from_bridge: Out,
}

impl Client {
    async fn send(&mut self, v: Value) {
        self.to_bridge.write_all(format!("{v}\n").as_bytes()).await.unwrap();
    }
    async fn recv(&mut self) -> Value {
        let line = tokio::time::timeout(Duration::from_secs(10), self.from_bridge.next_line()).await.expect("the bridge answers, never hangs").unwrap().expect("stdout open");
        serde_json::from_str(&line).unwrap()
    }
}

fn start(paths: DevPaths) -> (Client, tokio::task::JoinHandle<Result<(), String>>) {
    let (to_bridge, bridge_in) = tokio::io::duplex(1 << 20);
    let (bridge_out, from_bridge) = tokio::io::duplex(1 << 20);
    let task = tokio::spawn(async move { bridge::run_with(&paths, bridge_in, bridge_out, FAST).await.map_err(|e| e.to_string()) });
    (Client { to_bridge, from_bridge: BufReader::new(from_bridge).lines() }, task)
}

/// One accepted, authenticated app-side connection.
struct AppConn {
    lines: Lines<BufReader<tokio::net::unix::OwnedReadHalf>>,
    write: tokio::net::unix::OwnedWriteHalf,
}

async fn accept_app(listener: &mut tokio::net::UnixListener, token: &str) -> AppConn {
    let Accepted::Peer(stream) = transport::accept(listener).await.unwrap() else { panic!("refused") };
    let (read, mut write) = stream.into_split();
    let reader = transport::accept_handshake(read, &mut write, token).await.unwrap();
    AppConn { lines: reader.lines(), write }
}

impl AppConn {
    async fn recv(&mut self) -> Value {
        let line = tokio::time::timeout(Duration::from_secs(10), self.lines.next_line()).await.expect("the bridge sends").unwrap().expect("bridge open");
        serde_json::from_str(&line).unwrap()
    }
    async fn send(&mut self, v: Value) {
        self.write.write_all(format!("{v}\n").as_bytes()).await.unwrap();
    }
    /// Answer the `tools/list` the bridge sends after a replay, to refresh its offline cache.
    async fn answer_tools_list(&mut self) {
        let r = self.recv().await;
        assert_eq!(r["method"], "tools/list", "{r}");
        assert!(r["id"].as_str().is_some_and(|i| i.starts_with("astral-bridge-tools-")), "{r}");
        self.send(json!({"jsonrpc":"2.0","id":r["id"],"result":{"tools":[{"name":"cached_tool"}]}})).await;
    }
    /// Answer an `initialize` the way the app does, advertising `listChanged`.
    async fn answer_initialize(&mut self) -> Value {
        let init = self.recv().await;
        assert_eq!(init["method"], "initialize", "{init}");
        self.send(json!({"jsonrpc":"2.0","id":init["id"],"result":{"protocolVersion":"2025-06-18","capabilities":{"tools":{"listChanged":true}},"serverInfo":{"name":"astral"}}})).await;
        init
    }
}

fn setup() -> (tempfile::TempDir, DevPaths, String, tokio::net::UnixListener) {
    let dir = tempfile::tempdir().unwrap();
    let paths = DevPaths::in_dir(dir.path().join("dev"));
    transport::prepare_dir(&paths).unwrap();
    let token = transport::new_token().unwrap();
    transport::write_token(&paths, &token).unwrap();
    let listener = transport::bind(&paths).unwrap();
    (dir, paths, token, listener)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_dropped_connection_is_resumed_and_the_next_call_works() {
    let (_dir, paths, token, mut listener) = setup();
    let (mut c, task) = start(paths.clone());
    let init_req = json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"test-client","version":"1"}}});

    // First session: the real handshake.
    let mut app = accept_app(&mut listener, &token).await;
    c.send(init_req.clone()).await;
    app.answer_initialize().await;
    let first = c.recv().await;
    assert_eq!(first["id"], 1, "{first}");
    c.send(json!({"jsonrpc":"2.0","method":"notifications/initialized"})).await;
    assert_eq!(app.recv().await["method"], "notifications/initialized");

    // A call that is in flight when the app goes away gets an error, not silence.
    c.send(json!({"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"read_page"}})).await;
    assert_eq!(app.recv().await["id"], 2);
    // The app goes away: no listener, the socket file is left behind.
    drop(app);
    drop(listener);
    let lost = c.recv().await;
    assert_eq!(lost["id"], 2, "{lost}");
    assert_eq!(lost["error"]["code"], bridge::UNAVAILABLE_CODE);
    assert!(lost["error"]["message"].as_str().unwrap().contains("reconnecting"), "{lost}");

    // While it is away a new request is answered at once, with the reason.
    c.send(json!({"jsonrpc":"2.0","id":3,"method":"astral/unsupported"})).await;
    let away = c.recv().await;
    assert_eq!(away["id"], 3, "{away}");
    let msg = away["error"]["message"].as_str().unwrap();
    assert!(msg.contains("not reachable") && msg.contains("reconnecting"), "{msg}");

    // The app comes back with the same token.
    let mut listener = transport::bind(&paths).unwrap();
    let mut app = accept_app(&mut listener, &token).await;
    let replayed = app.answer_initialize().await;
    assert_eq!(replayed["params"]["clientInfo"]["name"], "test-client", "the client's own initialize is replayed");
    assert_ne!(replayed["id"], 1, "under a bridge-owned id");
    assert_eq!(app.recv().await["method"], "notifications/initialized", "initialized is replayed too");
    app.answer_tools_list().await;

    // The client sees only the refresh hint, never a second initialize answer.
    let hint = c.recv().await;
    assert_eq!(hint["method"], "notifications/tools/list_changed", "{hint}");

    // And the next call goes through.
    c.send(json!({"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"read_page"}})).await;
    let call = app.recv().await;
    assert_eq!(call["id"], 4, "{call}");
    app.send(json!({"jsonrpc":"2.0","id":4,"result":{"content":[{"type":"text","text":"ok"}]}})).await;
    let done = c.recv().await;
    assert_eq!(done["id"], 4, "{done}");
    assert_eq!(done["result"]["content"][0]["text"], "ok");

    drop(c);
    assert!(task.await.unwrap().is_ok(), "a client hang-up is still a normal end");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_rotated_token_is_not_picked_up_by_a_reconnect() {
    let (_dir, paths, token, mut listener) = setup();
    let (mut c, task) = start(paths.clone());
    let mut app = accept_app(&mut listener, &token).await;
    c.send(json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"clientInfo":{"name":"x","version":"1"}}})).await;
    app.answer_initialize().await;
    c.recv().await;

    // Stop was pressed: the token file holds a new token and the session is cut.
    let rotated = transport::new_token().unwrap();
    transport::write_token(&paths, &rotated).unwrap();
    drop(app);
    let accepting = tokio::spawn(async move {
        // The bridge reconnects with the token it started with and is refused.
        let Accepted::Peer(stream) = transport::accept(&mut listener).await.unwrap() else { panic!("refused") };
        let (read, mut write) = stream.into_split();
        transport::accept_handshake(read, &mut write, &rotated).await.err().expect("the old token is refused")
    });
    accepting.await.unwrap();

    // The bridge does not retry with the new token: it ends, saying why, so the
    // client restarts the MCP server and gets a fresh one.
    let why = tokio::time::timeout(Duration::from_secs(5), task).await.expect("the bridge ends").unwrap().unwrap_err();
    assert!(why.contains("refused") && why.contains("bad token"), "{why}");
    drop(c);
}

// ── every client request is answered after a drop ───────────────────────────

/// A bridge with a finished handshake and a live app connection.
async fn established() -> (tempfile::TempDir, DevPaths, String, tokio::net::UnixListener, Client, tokio::task::JoinHandle<Result<(), String>>, AppConn) {
    let (dir, paths, token, mut listener) = setup();
    let (mut c, task) = start(paths.clone());
    let mut app = accept_app(&mut listener, &token).await;
    c.send(json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"clientInfo":{"name":"test-client","version":"1"}}})).await;
    app.answer_initialize().await;
    assert_eq!(c.recv().await["id"], 1);
    (dir, paths, token, listener, c, task, app)
}

fn is_unavailable(v: &Value, id: i64) {
    assert_eq!(v["id"], id, "{v}");
    assert_eq!(v["error"]["code"], bridge::UNAVAILABLE_CODE, "{v}");
}

/// A request line longer than the bridge keeps (64 KB), with `id` after the
/// bulk, as an SDK that writes `params` first would.
fn big_request(id: i64, id_first: bool) -> String {
    let pad = "x".repeat(100 * 1024);
    if id_first {
        format!("{{\"jsonrpc\":\"2.0\",\"id\":{id},\"method\":\"tools/call\",\"params\":{{\"name\":\"run_script\",\"arguments\":{{\"code\":\"{pad}\"}}}}}}\n")
    } else {
        format!("{{\"jsonrpc\":\"2.0\",\"params\":{{\"name\":\"run_script\",\"id\":99,\"arguments\":{{\"code\":\"{pad}\"}}}},\"method\":\"tools/call\",\"id\":{id}}}\n")
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_request_over_64kb_in_flight_when_the_app_drops_is_answered() {
    for id_first in [true, false] {
        let (_dir, _paths, _token, listener, mut c, _task, mut app) = established().await;
        c.to_bridge.write_all(big_request(5, id_first).as_bytes()).await.unwrap();
        let got = app.recv().await;
        assert_eq!(got["id"], 5, "the whole line reached the app");
        drop(app);
        drop(listener);
        is_unavailable(&c.recv().await, 5);
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_request_sent_while_reconnecting_is_answered_even_when_oversized() {
    let (_dir, paths, token, listener, mut c, _task, app) = established().await;
    drop(app);
    drop(listener);
    // Let the bridge notice the drop, then send a normal and a huge request.
    c.send(json!({"jsonrpc":"2.0","id":2,"method":"astral/unsupported"})).await;
    is_unavailable(&c.recv().await, 2);
    for (id, id_first) in [(3, true), (4, false)] {
        c.to_bridge.write_all(big_request(id, id_first).as_bytes()).await.unwrap();
        let v = c.recv().await;
        is_unavailable(&v, id);
        assert!(v["error"]["message"].as_str().unwrap().contains("Retry"), "{v}");
    }
    // The app returns and the stream is still in step.
    let mut listener = transport::bind(&paths).unwrap();
    let mut app = accept_app(&mut listener, &token).await;
    app.answer_initialize().await;
    app.answer_tools_list().await;
    assert_eq!(c.recv().await["method"], "notifications/tools/list_changed");
    c.send(json!({"jsonrpc":"2.0","id":6,"method":"tools/list"})).await;
    // The replayed notifications/initialized is not sent (the client never sent one).
    assert_eq!(app.recv().await["id"], 6);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_line_half_sent_to_the_dead_socket_is_answered_when_it_ends() {
    let (_dir, paths, token, listener, mut c, _task, app) = established().await;
    // Half a request goes out, no newline yet.
    let head = "{\"jsonrpc\":\"2.0\",\"id\":7,\"method\":\"tools/call\",\"params\":{\"name\":\"run_script\",\"arguments\":{\"code\":\"";
    c.to_bridge.write_all(head.as_bytes()).await.unwrap();
    c.to_bridge.write_all("y".repeat(10_000).as_bytes()).await.unwrap();
    tokio::time::sleep(Duration::from_millis(150)).await;
    drop(app);
    drop(listener);
    tokio::time::sleep(Duration::from_millis(150)).await;
    // The client finishes the line; it cannot be completed on the old connection.
    c.to_bridge.write_all(b"\"}}}\n").await.unwrap();
    is_unavailable(&c.recv().await, 7);

    // After the app is back the next request flows and nothing stale is sent.
    let mut listener = transport::bind(&paths).unwrap();
    let mut app = accept_app(&mut listener, &token).await;
    app.answer_initialize().await;
    app.answer_tools_list().await;
    assert_eq!(c.recv().await["method"], "notifications/tools/list_changed");
    c.send(json!({"jsonrpc":"2.0","id":8,"method":"tools/list"})).await;
    assert_eq!(app.recv().await["id"], 8, "no remnant of the cut line reached the new connection");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_oversized_request_still_being_written_when_the_app_returns_is_answered() {
    let (_dir, paths, token, listener, mut c, _task, app) = established().await;
    drop(app);
    drop(listener);
    c.send(json!({"jsonrpc":"2.0","id":2,"method":"astral/unsupported"})).await;
    is_unavailable(&c.recv().await, 2);
    // A huge request begins while Astral is away ...
    let line = big_request(9, false);
    let (first, rest) = line.as_bytes().split_at(80 * 1024);
    c.to_bridge.write_all(first).await.unwrap();
    tokio::time::sleep(Duration::from_millis(100)).await;
    // ... Astral comes back ...
    let mut listener = transport::bind(&paths).unwrap();
    let accepting = tokio::spawn(async move {
        let mut app = accept_app(&mut listener, &token).await;
        app.answer_initialize().await;
        app.answer_tools_list().await;
        app
    });
    tokio::time::sleep(Duration::from_millis(200)).await;
    // ... and the client finishes the line.
    c.to_bridge.write_all(rest).await.unwrap();
    is_unavailable(&c.recv().await, 9);
    let mut app = accepting.await.unwrap();
    assert_eq!(c.recv().await["method"], "notifications/tools/list_changed");
    c.send(json!({"jsonrpc":"2.0","id":10,"method":"tools/list"})).await;
    assert_eq!(app.recv().await["id"], 10);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_half_written_response_line_is_ended_before_the_error_lines() {
    let (_dir, _paths, _token, listener, mut c, _task, mut app) = established().await;
    c.send(json!({"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"read_page"}})).await;
    assert_eq!(app.recv().await["id"], 2);
    // The app writes part of its answer and dies.
    app.write.write_all(b"{\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{\"content\":[{\"type\":\"te").await.unwrap();
    tokio::time::sleep(Duration::from_millis(100)).await;
    drop(app);
    drop(listener);
    let broken = tokio::time::timeout(Duration::from_secs(10), c.from_bridge.next_line()).await.unwrap().unwrap().unwrap();
    assert!(broken.ends_with("\"te") && serde_json::from_str::<Value>(&broken).is_err(), "the partial line stays on its own line: {broken}");
    is_unavailable(&c.recv().await, 2);
}
