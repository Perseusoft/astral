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

const FAST: Backoff = Backoff { initial: Duration::from_millis(20), max: Duration::from_millis(60), replay_timeout: Duration::from_secs(5) };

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
    c.send(json!({"jsonrpc":"2.0","id":3,"method":"tools/list"})).await;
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
