//! The bridge never fails at startup, opens Astral on demand and survives its
//! restarts (#159). A fake in-process app plays Astral on the real transport;
//! `ASTRAL_APP_LAUNCH` points at a shell command that records each launch and the
//! test then brings the fake app up, as the command would start the real one.

#![cfg(unix)]

use std::path::{Path, PathBuf};
use std::time::Duration;

use astral_mcp::bridge::{self, Backoff};
use astral_mcp::transport::{self, Accepted, DevPaths};
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines};

type Task = tokio::task::JoinHandle<Result<(), String>>;

/// `ASTRAL_APP_LAUNCH` is process-wide: tests that read or set it take turns.
static ENV: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

fn fast(app_wait: Duration) -> Backoff {
    Backoff { initial: Duration::from_millis(20), max: Duration::from_millis(60), replay_timeout: Duration::from_secs(5), app_wait }
}

struct Client {
    to_bridge: tokio::io::DuplexStream,
    from_bridge: Lines<BufReader<tokio::io::DuplexStream>>,
}

impl Client {
    async fn send(&mut self, v: Value) {
        self.to_bridge.write_all(format!("{v}\n").as_bytes()).await.unwrap();
    }
    async fn recv(&mut self) -> Value {
        let line = tokio::time::timeout(Duration::from_secs(10), self.from_bridge.next_line()).await.expect("the bridge answers, never hangs").unwrap().expect("stdout open");
        serde_json::from_str(&line).unwrap()
    }
    async fn handshake(&mut self) -> Value {
        self.send(json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"test-client","version":"1"}}})).await;
        let init = self.recv().await;
        self.send(json!({"jsonrpc":"2.0","method":"notifications/initialized"})).await;
        init
    }
}

fn start(paths: DevPaths, backoff: Backoff) -> (Client, Task) {
    let (to_bridge, bridge_in) = tokio::io::duplex(1 << 20);
    let (bridge_out, from_bridge) = tokio::io::duplex(1 << 20);
    let task = tokio::spawn(async move { bridge::run_with(&paths, bridge_in, bridge_out, backoff).await.map_err(|e| e.to_string()) });
    (Client { to_bridge, from_bridge: BufReader::new(from_bridge).lines() }, task)
}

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

/// Like `accept_app`, but a connection that fails the handshake (the bridge
/// still holds the old token) is refused and the next one is awaited, as the real server does.
async fn accept_app_after_refusals(listener: &mut tokio::net::UnixListener, token: &str) -> (AppConn, usize) {
    let mut refused = 0;
    loop {
        let Accepted::Peer(stream) = transport::accept(listener).await.unwrap() else { panic!("refused") };
        let (read, mut write) = stream.into_split();
        match transport::accept_handshake(read, &mut write, token).await {
            Ok(reader) => return (AppConn { lines: reader.lines(), write }, refused),
            Err(_) => refused += 1,
        }
    }
}

impl AppConn {
    async fn recv(&mut self) -> Value {
        let line = tokio::time::timeout(Duration::from_secs(10), self.lines.next_line()).await.expect("the bridge sends").unwrap().expect("bridge open");
        serde_json::from_str(&line).unwrap()
    }
    async fn send(&mut self, v: Value) {
        self.write.write_all(format!("{v}\n").as_bytes()).await.unwrap();
    }
    async fn answer_initialize(&mut self) -> Value {
        let init = self.recv().await;
        assert_eq!(init["method"], "initialize", "{init}");
        self.send(json!({"jsonrpc":"2.0","id":init["id"],"result":{"protocolVersion":"2025-06-18","capabilities":{"tools":{"listChanged":true}},"serverInfo":{"name":"astral"}}})).await;
        init
    }
    async fn answer_tools_list(&mut self, tool: &str) {
        let r = self.recv().await;
        assert_eq!(r["method"], "tools/list", "{r}");
        self.send(json!({"jsonrpc":"2.0","id":r["id"],"result":{"tools":[{"name":tool}]}})).await;
    }
    /// The replay of a client that already completed its handshake.
    async fn accept_replay(&mut self, tool: &str) -> Value {
        let init = self.answer_initialize().await;
        assert_eq!(self.recv().await["method"], "notifications/initialized");
        self.answer_tools_list(tool).await;
        init
    }
}

/// A dev directory with a persisted grant, as Astral leaves it, and no socket.
fn dev_dir() -> (tempfile::TempDir, DevPaths, String) {
    let dir = tempfile::tempdir().unwrap();
    let paths = DevPaths::in_dir(dir.path().join("dev"));
    transport::prepare_dir(&paths).unwrap();
    let token = transport::load_credentials(&paths).unwrap();
    (dir, paths, token)
}

fn launch_log(dir: &Path) -> PathBuf {
    dir.join("launches")
}

fn launches(dir: &Path) -> usize {
    std::fs::read_to_string(launch_log(dir)).map_or(0, |s| s.lines().count())
}

fn set_launch(command: &str) {
    std::env::set_var("ASTRAL_APP_LAUNCH", command);
}

fn record_launch_command(dir: &Path) -> String {
    format!("echo launched >> '{}'", launch_log(dir).display())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn without_astral_the_bridge_answers_initialize_and_lists_tools() {
    let _env = ENV.lock().await;
    std::env::remove_var("ASTRAL_APP_LAUNCH");
    let dir = tempfile::tempdir().unwrap();
    let paths = DevPaths::in_dir(dir.path().join("dev"));
    transport::prepare_dir(&paths).unwrap();
    let (mut c, task) = start(paths.clone(), fast(Duration::from_secs(5)));

    let init = c.handshake().await;
    assert_eq!(init["id"], 1, "{init}");
    assert_eq!(init["result"]["serverInfo"]["name"], "astral", "{init}");
    assert_eq!(init["result"]["protocolVersion"], "2025-06-18", "{init}");
    assert_eq!(init["result"]["capabilities"]["tools"]["listChanged"], true, "{init}");

    // No cache yet: the catalogue compiled into the binary.
    c.send(json!({"jsonrpc":"2.0","id":2,"method":"tools/list"})).await;
    let list = c.recv().await;
    assert!(list["result"]["tools"].as_array().unwrap().iter().any(|t| t["name"] == "list_tabs"), "{list}");

    // With a cache from an earlier session, that is what it lists.
    astral_mcp::offline::write_tools_cache(&paths, br#"{"jsonrpc":"2.0","id":9,"result":{"tools":[{"name":"from_the_cache"}]}}"#);
    c.send(json!({"jsonrpc":"2.0","id":3,"method":"tools/list"})).await;
    assert_eq!(c.recv().await["result"]["tools"][0]["name"], "from_the_cache");
    c.send(json!({"jsonrpc":"2.0","id":4,"method":"ping"})).await;
    assert_eq!(c.recv().await["result"], json!({}));

    assert!(!task.is_finished(), "the bridge does not exit because Astral is absent");
    drop(c);
    assert!(task.await.unwrap().is_ok(), "the client hanging up is a clean end");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_tool_call_opens_astral_waits_for_it_and_succeeds() {
    let _env = ENV.lock().await;
    let (dir, paths, token) = dev_dir();
    set_launch(&record_launch_command(dir.path()));
    let (mut c, task) = start(paths.clone(), fast(Duration::from_secs(10)));
    c.handshake().await;

    c.send(json!({"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"list_tabs"}})).await;
    // The command ran (once); only now does "Astral" come up.
    tokio::time::timeout(Duration::from_secs(10), async { while launches(dir.path()) == 0 { tokio::time::sleep(Duration::from_millis(10)).await } }).await.expect("the launch command ran");
    let mut listener = transport::bind(&paths).unwrap();
    let mut app = accept_app(&mut listener, &token).await;
    let replayed = app.accept_replay("fresh_tool").await;
    assert_eq!(replayed["params"]["clientInfo"]["name"], "test-client", "the client's own initialize reaches the new app");

    // The client is told to re-list, then its call arrives and is answered.
    assert_eq!(c.recv().await["method"], "notifications/tools/list_changed");
    let call = app.recv().await;
    assert_eq!((call["id"].clone(), call["method"].clone()), (json!(2), json!("tools/call")), "{call}");
    app.send(json!({"jsonrpc":"2.0","id":2,"result":{"content":[{"type":"text","text":"tabs"}]}})).await;
    assert_eq!(c.recv().await["result"]["content"][0]["text"], "tabs");

    // A second call does not open Astral again, and the real list was cached.
    c.send(json!({"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"list_tabs"}})).await;
    assert_eq!(app.recv().await["id"], 3);
    app.send(json!({"jsonrpc":"2.0","id":3,"result":{"content":[]}})).await;
    c.recv().await;
    assert_eq!(launches(dir.path()), 1);
    assert!(std::fs::read_to_string(astral_mcp::offline::cache_path(&paths)).unwrap().contains("fresh_tool"));

    std::env::remove_var("ASTRAL_APP_LAUNCH");
    drop(c);
    assert!(task.await.unwrap().is_ok());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_astral_restart_with_the_same_token_is_resumed_without_exit() {
    let _env = ENV.lock().await;
    std::env::remove_var("ASTRAL_APP_LAUNCH");
    let (_dir, paths, token) = dev_dir();
    let mut listener = transport::bind(&paths).unwrap();
    let (mut c, task) = start(paths.clone(), fast(Duration::from_secs(5)));
    let mut app = accept_app(&mut listener, &token).await;
    c.send(json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"clientInfo":{"name":"test-client","version":"1"}}})).await;
    app.answer_initialize().await;
    c.recv().await;

    // Astral quits (socket gone; token and epoch stay) and starts again.
    drop(app);
    drop(listener);
    transport::cleanup_socket(&paths);
    let again = transport::load_credentials(&paths).unwrap();
    assert_eq!(again, token, "a plain restart keeps the token");
    let mut listener = transport::bind(&paths).unwrap();
    let mut app = accept_app(&mut listener, &again).await;
    app.answer_initialize().await;
    app.answer_tools_list("t").await;
    assert_eq!(c.recv().await["method"], "notifications/tools/list_changed");
    assert!(!task.is_finished());
    c.send(json!({"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"list_tabs"}})).await;
    assert_eq!(app.recv().await["id"], 5);
    drop(c);
    assert!(task.await.unwrap().is_ok());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn stop_ends_the_bridge_with_the_reason_but_a_recreated_token_does_not() {
    let _env = ENV.lock().await;
    std::env::remove_var("ASTRAL_APP_LAUNCH");

    // Stop: a new token and a new epoch. The old bridge is refused and ends.
    let (_dir, paths, token) = dev_dir();
    let mut listener = transport::bind(&paths).unwrap();
    let (mut c, task) = start(paths.clone(), fast(Duration::from_secs(5)));
    let mut app = accept_app(&mut listener, &token).await;
    c.send(json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"clientInfo":{"name":"x","version":"1"}}})).await;
    app.answer_initialize().await;
    c.recv().await;
    let rotated = transport::new_token().unwrap();
    transport::write_credentials(&paths, &rotated).unwrap();
    drop(app);
    let accepting = tokio::spawn(async move {
        let Accepted::Peer(stream) = transport::accept(&mut listener).await.unwrap() else { panic!("refused") };
        let (read, mut write) = stream.into_split();
        transport::accept_handshake(read, &mut write, &rotated).await.err().expect("the old token is refused")
    });
    accepting.await.unwrap();
    let why = tokio::time::timeout(Duration::from_secs(5), task).await.expect("the bridge ends").unwrap().unwrap_err();
    assert!(why.contains("refused") && why.contains("bad token"), "{why}");
    drop(c);

    // Same epoch, token re-created (the file was lost, nothing was revoked): resumed.
    let (_dir, paths, token) = dev_dir();
    let mut listener = transport::bind(&paths).unwrap();
    let (mut c, task) = start(paths.clone(), fast(Duration::from_secs(5)));
    let mut app = accept_app(&mut listener, &token).await;
    c.send(json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"clientInfo":{"name":"x","version":"1"}}})).await;
    app.answer_initialize().await;
    c.recv().await;
    let recreated = transport::new_token().unwrap();
    transport::write_token(&paths, &recreated).unwrap();
    drop(app);
    drop(listener);
    let mut listener = transport::bind(&paths).unwrap();
    let (mut app, refused) = accept_app_after_refusals(&mut listener, &recreated).await;
    assert_eq!(refused, 1, "first with the old token, then with the re-read one");
    app.answer_initialize().await;
    app.answer_tools_list("t").await;
    assert_eq!(c.recv().await["method"], "notifications/tools/list_changed");
    assert!(!task.is_finished());
    drop(c);
    assert!(task.await.unwrap().is_ok());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn with_developer_mode_off_nothing_is_opened_and_the_error_says_how_to_enable_it() {
    let _env = ENV.lock().await;
    let dir = tempfile::tempdir().unwrap();
    let paths = DevPaths::in_dir(dir.path().join("dev"));
    transport::prepare_dir(&paths).unwrap(); // no token: Developer mode is off
    set_launch(&record_launch_command(dir.path()));
    let (mut c, task) = start(paths, fast(Duration::from_secs(5)));
    c.handshake().await;
    c.send(json!({"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"list_tabs"}})).await;
    let err = c.recv().await;
    assert_eq!(err["error"]["code"], bridge::UNAVAILABLE_CODE, "{err}");
    let msg = err["error"]["message"].as_str().unwrap();
    assert!(msg.contains("Developer mode") && msg.contains("Settings"), "{msg}");
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(launches(dir.path()), 0, "nothing was opened");
    std::env::remove_var("ASTRAL_APP_LAUNCH");
    assert!(!task.is_finished());
    drop(c);
    assert!(task.await.unwrap().is_ok());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_launch_that_never_comes_up_answers_with_an_error_and_the_bridge_keeps_running() {
    let _env = ENV.lock().await;
    let (dir, paths, _token) = dev_dir();
    set_launch(&record_launch_command(dir.path()));
    let (mut c, task) = start(paths.clone(), fast(Duration::from_millis(600)));
    c.handshake().await;
    c.send(json!({"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"list_tabs"}})).await;
    let err = c.recv().await;
    assert_eq!(err["id"], 2, "{err}");
    assert!(err["error"]["message"].as_str().unwrap().contains("did not become ready"), "{err}");

    // Still serving, and a second call within a minute does not launch again.
    c.send(json!({"jsonrpc":"2.0","id":3,"method":"tools/list"})).await;
    assert!(c.recv().await["result"]["tools"].is_array());
    c.send(json!({"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"list_tabs"}})).await;
    assert!(c.recv().await["error"]["message"].as_str().unwrap().contains("did not become ready"));
    assert_eq!(launches(dir.path()), 1, "one launch attempt per minute");
    assert!(!task.is_finished());
    std::env::remove_var("ASTRAL_APP_LAUNCH");
    drop(c);
    assert!(task.await.unwrap().is_ok());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_launch_command_that_fails_is_reported_at_once() {
    let _env = ENV.lock().await;
    let (_dir, paths, _token) = dev_dir();
    set_launch("exit 3");
    let (mut c, task) = start(paths, fast(Duration::from_secs(30)));
    c.handshake().await;
    c.send(json!({"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"list_tabs"}})).await;
    let err = c.recv().await;
    assert!(err["error"]["message"].as_str().unwrap().contains("could not start Astral"), "{err}");
    std::env::remove_var("ASTRAL_APP_LAUNCH");
    assert!(!task.is_finished());
    drop(c);
    assert!(task.await.unwrap().is_ok());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_tool_list_far_over_the_peek_size_is_still_cached_while_it_passes_through() {
    let _env = ENV.lock().await;
    std::env::remove_var("ASTRAL_APP_LAUNCH");
    let (_dir, paths, token) = dev_dir();
    let mut listener = transport::bind(&paths).unwrap();
    let (mut c, task) = start(paths.clone(), fast(Duration::from_secs(5)));
    let mut app = accept_app(&mut listener, &token).await;
    c.send(json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"clientInfo":{"name":"x","version":"1"}}})).await;
    app.answer_initialize().await;
    c.recv().await;
    c.send(json!({"jsonrpc":"2.0","id":2,"method":"tools/list"})).await;
    let req = app.recv().await;
    let pad = "d".repeat(200 * 1024);
    app.send(json!({"jsonrpc":"2.0","id":req["id"],"result":{"tools":[{"name":"big_tool","description":pad}]}})).await;
    let got = c.recv().await;
    assert_eq!(got["result"]["tools"][0]["name"], "big_tool");
    // The bridge writes the cache right after forwarding the line.
    tokio::time::timeout(Duration::from_secs(5), async {
        while !astral_mcp::offline::cache_path(&paths).exists() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("the list was cached");
    assert!(astral_mcp::offline::tools_list_result(&paths)["tools"][0]["name"] == "big_tool");
    drop(c);
    assert!(task.await.unwrap().is_ok());
}
