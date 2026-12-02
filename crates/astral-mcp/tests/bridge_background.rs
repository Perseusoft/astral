//! With Astral closed, the bridge sends saved-test calls to the background
//! service (#160) and everything else to the app, as before. A fake service
//! plays `astrald` on the real transport (its socket in the dev directory, the
//! app's token); `ASTRAL_APP_LAUNCH` records whether the bridge tried to open
//! Astral instead.

#![cfg(unix)]

use std::path::{Path, PathBuf};
use std::time::Duration;

use astral_mcp::bridge::{self, Backoff};
use astral_mcp::daemon;
use astral_mcp::transport::{self, Accepted, DevPaths};
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines};

/// `ASTRAL_APP_LAUNCH` is process-wide: tests take turns.
static ENV: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

struct Client {
    to_bridge: tokio::io::DuplexStream,
    from_bridge: Lines<BufReader<tokio::io::DuplexStream>>,
}

impl Client {
    async fn send(&mut self, v: Value) {
        self.to_bridge.write_all(format!("{v}\n").as_bytes()).await.unwrap();
    }
    async fn recv(&mut self) -> Value {
        let line = tokio::time::timeout(Duration::from_secs(10), self.from_bridge.next_line()).await.expect("the bridge answers").unwrap().expect("stdout open");
        serde_json::from_str(&line).unwrap()
    }
    async fn call(&mut self, id: i64, tool: &str) -> Value {
        self.send(json!({"jsonrpc":"2.0","id":id,"method":"tools/call","params":{"name":tool,"arguments":{}}})).await;
        self.recv().await
    }
}

fn dir() -> (tempfile::TempDir, DevPaths) {
    // Short: a Unix socket path has to fit in 104 bytes.
    let tmp = tempfile::Builder::new().prefix("bg").tempdir_in("/tmp").unwrap();
    let paths = DevPaths::in_dir(tmp.path().join("dev"));
    transport::prepare_dir(&paths).unwrap();
    (tmp, paths)
}

fn start(paths: DevPaths) -> Client {
    let (to_bridge, bridge_in) = tokio::io::duplex(1 << 20);
    let (bridge_out, from_bridge) = tokio::io::duplex(1 << 20);
    let backoff = Backoff { initial: Duration::from_millis(20), max: Duration::from_millis(60), replay_timeout: Duration::from_secs(5), app_wait: Duration::from_millis(400) };
    tokio::spawn(async move { bridge::run_with(&paths, bridge_in, bridge_out, backoff).await });
    Client { to_bridge, from_bridge: BufReader::new(from_bridge).lines() }
}

/// How the fake service answers a `tools/call`.
#[derive(Clone, Copy, PartialEq)]
enum Mode {
    /// "ran <name>".
    Answer,
    /// Never (to be killed or cancelled mid-call).
    Hang,
    /// Ask the client `roots/list` first, then "roots <first uri>".
    Roots,
}

/// A fake `astrald`: answers `initialize`, then each `tools/call` with "ran <name>".
/// `hang`: never answers the call (to be killed mid-call).
fn fake_service(paths: &DevPaths, token: String, hang: bool) -> tokio::task::JoinHandle<()> {
    fake_service_with(paths, token, if hang { Mode::Hang } else { Mode::Answer }, None)
}

/// [`fake_service`] with a mode, sending every line it receives (and `"EOF"`
/// when a connection ends) to `seen`.
fn fake_service_with(paths: &DevPaths, token: String, mode: Mode, seen: Option<tokio::sync::mpsc::UnboundedSender<Value>>) -> tokio::task::JoinHandle<()> {
    let mut listener = transport::bind(&daemon::daemon_paths(paths)).unwrap();
    tokio::spawn(async move {
        loop {
            let Ok(Accepted::Peer(s)) = transport::accept(&mut listener).await else { return };
            let token = token.clone();
            let seen = seen.clone();
            tokio::spawn(async move {
                let (r, mut w) = s.into_split();
                let Ok(reader) = transport::accept_handshake(r, &mut w, &token).await else { return };
                let mut lines = reader.lines();
                let mut call_id = Value::Null;
                while let Ok(Some(l)) = lines.next_line().await {
                    let v: Value = serde_json::from_str(&l).unwrap();
                    if let Some(s) = &seen {
                        let _ = s.send(v.clone());
                    }
                    let reply = match v["method"].as_str() {
                        Some("initialize") => json!({"jsonrpc":"2.0","id":v["id"],"result":{"protocolVersion":"2025-06-18","capabilities":{},"serverInfo":{"name":"astral","version":"x"}}}),
                        Some("tools/call") if mode == Mode::Hang => continue,
                        Some("tools/call") if mode == Mode::Roots => {
                            call_id = v["id"].clone();
                            json!({"jsonrpc":"2.0","id":0,"method":"roots/list"})
                        }
                        Some("tools/call") => json!({"jsonrpc":"2.0","id":v["id"],"result":{"content":[{"type":"text","text":format!("ran {}", v["params"]["name"].as_str().unwrap())}],"_meta":{"ranBy":"background service"}}}),
                        // The client's answer to roots/list.
                        None if v["id"] == 0 => json!({"jsonrpc":"2.0","id":call_id,"result":{"content":[{"type":"text","text":format!("roots {}", v["result"]["roots"][0]["uri"].as_str().unwrap_or("none"))}]}}),
                        _ => continue,
                    };
                    w.write_all(format!("{reply}\n").as_bytes()).await.unwrap();
                }
                if let Some(s) = &seen {
                    let _ = s.send(json!("EOF"));
                }
            });
        }
    })
}

/// A fake Astral on the app's socket: answers `initialize` (with `listChanged`),
/// `tools/list` and `tools/call` ("app ran <name>"), and sends every line it
/// receives to `seen`.
fn fake_app(paths: &DevPaths, token: String, seen: tokio::sync::mpsc::UnboundedSender<Value>) -> tokio::task::JoinHandle<()> {
    let mut listener = transport::bind(paths).unwrap();
    tokio::spawn(async move {
        loop {
            let Ok(Accepted::Peer(s)) = transport::accept(&mut listener).await else { return };
            let (token, seen) = (token.clone(), seen.clone());
            tokio::spawn(async move {
                let (r, mut w) = s.into_split();
                let Ok(reader) = transport::accept_handshake(r, &mut w, &token).await else { return };
                let mut lines = reader.lines();
                while let Ok(Some(l)) = lines.next_line().await {
                    let v: Value = serde_json::from_str(&l).unwrap();
                    let _ = seen.send(v.clone());
                    let reply = match v["method"].as_str() {
                        Some("initialize") => json!({"jsonrpc":"2.0","id":v["id"],"result":{"protocolVersion":"2025-06-18","capabilities":{"tools":{"listChanged":true}},"serverInfo":{"name":"astral","version":"x"}}}),
                        Some("tools/list") => json!({"jsonrpc":"2.0","id":v["id"],"result":{"tools":[]}}),
                        Some("tools/call") => json!({"jsonrpc":"2.0","id":v["id"],"result":{"content":[{"type":"text","text":format!("app ran {}", v["params"]["name"].as_str().unwrap())}]}}),
                        _ => continue,
                    };
                    w.write_all(format!("{reply}\n").as_bytes()).await.unwrap();
                }
            });
        }
    })
}

/// The client's next line that is not `notifications/tools/list_changed`.
async fn next_message(c: &mut Client) -> Value {
    loop {
        let v = c.recv().await;
        if v["method"] != "notifications/tools/list_changed" {
            return v;
        }
    }
}

fn launch_recorder(tmp: &Path) -> PathBuf {
    let log = tmp.join("launches");
    std::env::set_var("ASTRAL_APP_LAUNCH", format!("echo launched >> {}", log.display()));
    log
}

fn launches(log: &Path) -> usize {
    std::fs::read_to_string(log).map(|s| s.lines().count()).unwrap_or(0)
}

#[tokio::test]
async fn saved_test_calls_go_to_the_service_and_others_open_the_app() {
    let _g = ENV.lock().await;
    let (tmp, paths) = dir();
    let token = transport::load_credentials(&paths).unwrap();
    let log = launch_recorder(tmp.path());
    let svc = fake_service(&paths, token, false);
    let mut c = start(paths);

    let r = c.call(1, "test_list").await;
    assert_eq!(r["result"]["content"][0]["text"], "ran test_list", "{r}");
    assert_eq!(r["result"]["_meta"]["ranBy"], "background service");
    let r = c.call(2, "collection_run").await;
    assert_eq!(r["result"]["content"][0]["text"], "ran collection_run");
    assert_eq!(launches(&log), 0, "Astral was not opened for saved-test tools");

    // Not a saved-test tool: the bridge opens Astral (#159), which never comes up here.
    let r = c.call(3, "snapshot").await;
    assert!(r.get("error").is_some(), "{r}");
    assert_eq!(launches(&log), 1);
    svc.abort();
    std::env::remove_var("ASTRAL_APP_LAUNCH");
}

#[tokio::test]
async fn without_the_service_a_saved_test_call_opens_the_app() {
    let _g = ENV.lock().await;
    let (tmp, paths) = dir();
    transport::load_credentials(&paths).unwrap();
    let log = launch_recorder(tmp.path());
    let mut c = start(paths);
    let r = c.call(1, "test_run").await;
    assert!(r.get("error").is_some(), "{r}");
    assert_eq!(launches(&log), 1, "no service: Astral is opened, as in #159");
    std::env::remove_var("ASTRAL_APP_LAUNCH");
}

#[tokio::test]
async fn a_revoked_grant_never_reaches_the_service() {
    let _g = ENV.lock().await;
    let (tmp, paths) = dir();
    let old = transport::load_credentials(&paths).unwrap();
    let log = launch_recorder(tmp.path());
    // The service only knows the token after Stop; the bridge holds the old one.
    let mut c = start(paths.clone());
    c.send(json!({"jsonrpc":"2.0","id":0,"method":"ping"})).await;
    let _ = c.recv().await;
    let fresh = transport::new_token().unwrap();
    transport::write_credentials(&paths, &fresh).unwrap();
    let svc = fake_service(&paths, fresh, false);
    let r = c.call(1, "test_list").await;
    assert!(r.get("error").is_some(), "the old grant is refused by the service: {r}");
    assert_ne!(old, transport::read_token(&paths).unwrap());
    let _ = launches(&log);
    svc.abort();
    std::env::remove_var("ASTRAL_APP_LAUNCH");
}

#[tokio::test]
async fn the_bridge_keeps_answering_during_a_call_and_a_relaunched_service_takes_the_next() {
    let _g = ENV.lock().await;
    let (tmp, paths) = dir();
    let token = transport::load_credentials(&paths).unwrap();
    let log = launch_recorder(tmp.path());
    let svc = fake_service(&paths, token.clone(), true);
    let mut c = start(paths.clone());
    c.send(json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"test_run","arguments":{"id":"x"}}})).await;
    // While the call runs, the bridge still answers.
    c.send(json!({"jsonrpc":"2.0","id":2,"method":"ping"})).await;
    assert_eq!(c.recv().await["id"], 2);
    // The service is replaced (the real kill -9 is in crates/astrald/tests/devlab_e2e.rs).
    tokio::time::sleep(Duration::from_millis(100)).await;
    svc.abort();
    // Aborting the accept loop does not close the connection task: drop it by
    // removing the socket and binding again, as a relaunched process would.
    let _ = std::fs::remove_file(daemon::daemon_paths(&paths).socket);
    let svc2 = fake_service(&paths, token, false);
    let r = c.call(3, "test_get").await;
    assert_eq!(r["result"]["content"][0]["text"], "ran test_get", "the relaunched service takes the next call: {r}");
    assert_eq!(launches(&log), 0);
    svc2.abort();
    std::env::remove_var("ASTRAL_APP_LAUNCH");
}

/// Finding 2: the service asks the client for its roots; Astral comes back
/// before the client answers. The answer still goes to the service, never to
/// Astral, and the call completes.
#[tokio::test]
async fn a_roots_answer_reaches_the_service_after_astral_reconnects() {
    let _g = ENV.lock().await;
    let (tmp, paths) = dir();
    let token = transport::load_credentials(&paths).unwrap();
    let log = launch_recorder(tmp.path());
    let svc = fake_service_with(&paths, token.clone(), Mode::Roots, None);
    let mut c = start(paths.clone());
    c.send(json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{"roots":{}},"clientInfo":{"name":"t","version":"1"}}})).await;
    assert_eq!(c.recv().await["id"], 1);

    c.send(json!({"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"test_run","arguments":{}}})).await;
    let ask = c.recv().await;
    assert_eq!(ask["method"], "roots/list", "{ask}");
    let ask_id = ask["id"].clone();
    assert!(ask_id.as_str().unwrap().starts_with("astral-bg-"));

    // Astral starts; the bridge reconnects (proved by a tool call it answers).
    let (app_tx, mut app_rx) = tokio::sync::mpsc::unbounded_channel();
    let app = fake_app(&paths, token, app_tx);
    let mut answered = false;
    for i in 0..50 {
        c.send(json!({"jsonrpc":"2.0","id":100 + i,"method":"tools/call","params":{"name":"snapshot","arguments":{}}})).await;
        let r = next_message(&mut c).await;
        if r["result"]["content"][0]["text"] == "app ran snapshot" {
            answered = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert!(answered, "the bridge reconnected to Astral");

    // Now the client answers the service's roots/list.
    c.send(json!({"jsonrpc":"2.0","id":ask_id,"result":{"roots":[{"uri":"file:///proj"}]}})).await;
    let done = next_message(&mut c).await;
    assert_eq!(done["id"], 2, "{done}");
    assert_eq!(done["result"]["content"][0]["text"], "roots file:///proj");
    while let Ok(v) = app_rx.try_recv() {
        assert_ne!(v["id"], ask_id, "the answer meant for the service never reached Astral: {v}");
    }
    // The next line is not held for nothing: Astral still gets the client's calls.
    c.send(json!({"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"snapshot","arguments":{}}})).await;
    assert_eq!(next_message(&mut c).await["result"]["content"][0]["text"], "app ran snapshot");
    let _ = launches(&log);
    app.abort();
    svc.abort();
    std::env::remove_var("ASTRAL_APP_LAUNCH");
}

/// Finding 2: a cancellation of a background call goes to the service (also
/// while Astral is connected), Astral never sees it, and the call ends without
/// an answer and with its connection closed.
#[tokio::test]
async fn a_cancelled_background_call_is_forwarded_to_the_service() {
    let _g = ENV.lock().await;
    let (tmp, paths) = dir();
    let token = transport::load_credentials(&paths).unwrap();
    let log = launch_recorder(tmp.path());
    let (svc_tx, mut svc_rx) = tokio::sync::mpsc::unbounded_channel();
    let svc = fake_service_with(&paths, token.clone(), Mode::Hang, Some(svc_tx));
    let mut c = start(paths.clone());
    c.send(json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"1"}}})).await;
    assert_eq!(c.recv().await["id"], 1);
    c.send(json!({"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"test_run","arguments":{}}})).await;
    // The call reached the service.
    loop {
        let v = tokio::time::timeout(Duration::from_secs(10), svc_rx.recv()).await.unwrap().unwrap();
        if v["id"] == 7 {
            break;
        }
    }
    let (app_tx, mut app_rx) = tokio::sync::mpsc::unbounded_channel();
    let app = fake_app(&paths, token, app_tx);
    let mut up = false;
    for i in 0..50 {
        c.send(json!({"jsonrpc":"2.0","id":100 + i,"method":"tools/call","params":{"name":"snapshot","arguments":{}}})).await;
        if next_message(&mut c).await["result"]["content"][0]["text"] == "app ran snapshot" {
            up = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert!(up, "the bridge reconnected to Astral");

    c.send(json!({"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":7,"reason":"user"}})).await;
    let mut got_cancel = false;
    loop {
        let v = tokio::time::timeout(Duration::from_secs(10), svc_rx.recv()).await.expect("the service hears of it").unwrap();
        if v["method"] == "notifications/cancelled" {
            assert_eq!(v["params"]["requestId"], 7);
            got_cancel = true;
        }
        if v == json!("EOF") {
            break;
        }
    }
    assert!(got_cancel, "the cancellation was forwarded");
    // No answer to 7: the next line the client gets answers its next request.
    c.send(json!({"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"snapshot","arguments":{}}})).await;
    let next = next_message(&mut c).await;
    assert_eq!(next["id"], 8, "{next}");
    while let Ok(v) = app_rx.try_recv() {
        assert_ne!(v["method"], "notifications/cancelled", "Astral never sees the background call's cancellation");
    }
    let _ = launches(&log);
    app.abort();
    svc.abort();
    std::env::remove_var("ASTRAL_APP_LAUNCH");
}
