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

/// A fake `astrald`: answers `initialize`, then each `tools/call` with "ran <name>".
/// `hang`: never answers the call (to be killed mid-call).
fn fake_service(paths: &DevPaths, token: String, hang: bool) -> tokio::task::JoinHandle<()> {
    let mut listener = transport::bind(&daemon::daemon_paths(paths)).unwrap();
    tokio::spawn(async move {
        loop {
            let Ok(Accepted::Peer(s)) = transport::accept(&mut listener).await else { return };
            let token = token.clone();
            tokio::spawn(async move {
                let (r, mut w) = s.into_split();
                let Ok(reader) = transport::accept_handshake(r, &mut w, &token).await else { return };
                let mut lines = reader.lines();
                while let Ok(Some(l)) = lines.next_line().await {
                    let v: Value = serde_json::from_str(&l).unwrap();
                    let reply = match v["method"].as_str() {
                        Some("initialize") => json!({"jsonrpc":"2.0","id":v["id"],"result":{"protocolVersion":"2025-06-18","capabilities":{},"serverInfo":{"name":"astral","version":"x"}}}),
                        Some("tools/call") if hang => continue,
                        Some("tools/call") => json!({"jsonrpc":"2.0","id":v["id"],"result":{"content":[{"type":"text","text":format!("ran {}", v["params"]["name"].as_str().unwrap())}],"_meta":{"ranBy":"background service"}}}),
                        _ => continue,
                    };
                    w.write_all(format!("{reply}\n").as_bytes()).await.unwrap();
                }
            });
        }
    })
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
