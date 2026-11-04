//! The broker against the reference Node mock (`tools/mock-plugins/music/
//! server.mjs`, SDK §10.3), so this crate and the mock cannot drift apart.
//!
//! Ignored by default: it needs `node` ≥ 20 and the mock. Run with
//!
//! ```sh
//! cargo test -p astral-plugins --test node_mock -- --ignored
//! ```
//!
//! `ASTRAL_MOCK_MUSIC=/path/to/server.mjs` overrides the default location
//! (`<repo>/tools/mock-plugins/music/server.mjs`).

use astral_plugins::broker::{BrokerConfig, BrokerEvent, PluginStatus};
use astral_plugins::vault::{MemoryVault, TokenVault};
use astral_plugins::{GapKind, PluginBroker, PluginError, PluginType};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, BufReader};

fn mock_path() -> PathBuf {
    std::env::var_os("ASTRAL_MOCK_MUSIC").map_or_else(
        || PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../tools/mock-plugins/music/server.mjs"),
        PathBuf::from,
    )
}

/// One UI action, paced: the mock counts every authenticated request toward
/// 20/s (SDK C1), including cover fetches and the stream, as a real plugin may.
async fn act(broker: &PluginBroker, action: &str, params: Value) -> Result<Value, PluginError> {
    tokio::time::sleep(Duration::from_millis(80)).await;
    broker.action("nodemusic", action, params, "ui").await
}

async fn wait_for(broker: &PluginBroker, events: &mut tokio::sync::broadcast::Receiver<BrokerEvent>, id: &str, status: PluginStatus) {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
    while broker.summary(id).map(|s| s.status).ok() != Some(status) {
        if tokio::time::timeout_at(deadline, events.recv()).await.is_err() {
            panic!("{id} never became {status:?}: {:?}", broker.summary(id).map(|s| s.status));
        }
    }
}

#[tokio::test]
#[ignore = "needs node >= 20 and tools/mock-plugins (run with --ignored)"]
async fn the_broker_drives_the_reference_node_mock() {
    let script = mock_path();
    assert!(script.is_file(), "mock not found at {}; set ASTRAL_MOCK_MUSIC", script.display());
    let dir = tempfile::tempdir().unwrap();
    let registry = dir.path().join("registry");
    let data = dir.path().join("plugins");

    let mut child = tokio::process::Command::new("node")
        .arg(&script)
        .args(["--code", "123456", "--registry-dir"])
        .arg(&registry)
        .args(["--id", "nodemusic", "--tick-ms", "200"])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .expect("node is not installed");
    let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
    let first = tokio::time::timeout(Duration::from_secs(10), lines.next_line()).await.unwrap().unwrap().unwrap();
    assert!(first.starts_with("[mock-music] listening on http://127.0.0.1:"), "{first}");
    // Keep draining stdout so the mock never blocks on a full pipe.
    tokio::spawn(async move { while let Ok(Some(_)) = lines.next_line().await {} });
    // The registry file is written once the server listens.
    let file = registry.join("nodemusic.json");
    for _ in 0..100 {
        if file.exists() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }

    let mut cfg = BrokerConfig::with_dirs(registry.clone(), data, "0.0.0-test");
    cfg.reconnect_initial = Duration::from_millis(50);
    cfg.unreachable_after = Duration::from_millis(500);
    let vault = Arc::new(MemoryVault::default());
    let broker = PluginBroker::new(cfg, Arc::clone(&vault) as Arc<dyn TokenVault>).unwrap();
    let mut events = broker.subscribe();
    broker.rescan().await;

    // Discovery and conformance: the full mock is a music plugin with no gap
    // worth reporting.
    let s = broker.summary("nodemusic").unwrap();
    assert_eq!(s.status, PluginStatus::Discovered);
    assert_eq!(s.plugin_type, PluginType::Music);
    assert!(s.gaps.iter().all(|g| !matches!(g.kind, GapKind::MissingOptional | GapKind::MissingOptionalVerb
        | GapKind::MissingRequired | GapKind::ActionWithoutEndpoint)), "{:?}", s.gaps);
    assert_eq!(s.default_scopes, vec!["player:read", "player:control", "queue:write", "library:read"]);

    // Pairing: wrong code first (C3: attempts_left), then the right one,
    // approving less than requested (no queue:write).
    let started = broker.pair_begin("nodemusic", None).await.unwrap();
    let wrong = broker.pair_complete("nodemusic", &started.pairing_id, "000000", vec!["player:read".into()]).await;
    assert!(matches!(wrong, Err(PluginError::Remote { ref code, attempts_left: Some(2), .. }) if code == "code_invalid"), "{wrong:?}");
    let approved = vec!["player:read".to_owned(), "player:control".to_owned(), "library:read".to_owned()];
    let s = broker.pair_complete("nodemusic", &started.pairing_id, "123456", approved.clone()).await.unwrap();
    assert_eq!(s.scopes, approved);
    wait_for(&broker, &mut events, "nodemusic", PluginStatus::Connected).await;

    // State arrives over SSE.
    let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
    while broker.state("nodemusic").unwrap().is_none() {
        tokio::time::timeout_at(deadline, events.recv()).await.expect("no state").ok();
    }
    let state = broker.state("nodemusic").unwrap().unwrap();
    assert_eq!(state["uadp_type"], "uadp:playback_state");
    let was_playing = state["playing"].as_bool().unwrap();
    if !state["item"].is_null() {
        let cover = state["item"]["thumbnail_url"].as_str().unwrap_or("");
        assert!(cover.starts_with("data:image/"), "cover not inlined: {cover:.60}");
    }

    // Control.
    let after = act(&broker, "playback.control", json!({ "action": "toggle" })).await.unwrap();
    assert_eq!(after["playing"].as_bool(), Some(!was_playing));
    act(&broker, "playback.control", json!({ "action": "volume", "value": 0.3 })).await.unwrap();
    act(&broker, "playback.control", json!({ "action": "shuffle", "on": true })).await.unwrap();
    act(&broker, "playback.control", json!({ "action": "repeat", "mode": "off" })).await.unwrap();
    act(&broker, "playback.control", json!({ "action": "seek", "position_s": 1 })).await.unwrap();

    // Lists, paging, path parameters.
    let page = act(&broker, "library.list", json!({ "limit": 5 })).await.unwrap();
    assert_eq!(page["items"].as_array().unwrap().len(), 5);
    let cursor = page["cursor"].as_str().expect("a 50-track library has a second page").to_owned();
    let next = act(&broker, "library.list", json!({ "limit": 5, "cursor": cursor })).await.unwrap();
    assert_ne!(page["items"][0]["id"], next["items"][0]["id"]);
    act(&broker, "queue.list", Value::Null).await.unwrap();
    let lists = act(&broker, "playlist.list", Value::Null).await.unwrap();
    let pl = lists["items"][0]["id"].as_str().unwrap().to_owned();
    let one = act(&broker, "playlist.get", json!({ "id": pl })).await.unwrap();
    assert!(one["items"].is_array());
    let found = act(&broker, "search.catalog", json!({ "q": "a" })).await;
    assert!(matches!(found, Err(PluginError::Remote { status: 422, .. })), "C10: q shorter than min_length: {found:?}");

    // Scope enforcement on our side: queue:write and library:write were not approved.
    for (action, params) in [("queue.add", json!({ "item_id": "x" })), ("playlist.add", json!({ "id": pl, "item_id": "x" }))] {
        let r = act(&broker, action, params).await;
        assert!(matches!(r, Err(PluginError::ScopeMissing { .. })), "{action}: {r:?}");
    }
    let s = broker.summary("nodemusic").unwrap();
    let info = s.endpoints.iter().find(|a| a.action == "playlist.add").unwrap();
    assert!(info.confirm && !info.granted);

    // Revoke on both sides, then pair again with a read-only scope.
    broker.revoke("nodemusic").await.unwrap();
    assert!(vault.get("nodemusic").unwrap().is_none());
    assert!(matches!(act(&broker, "playback.state", Value::Null).await, Err(PluginError::NotPaired(_))));
    let started = broker.pair_begin("nodemusic", Some(vec!["player:read".into()])).await.unwrap();
    broker.pair_complete("nodemusic", &started.pairing_id, "123456", vec!["player:read".into()]).await.unwrap();
    wait_for(&broker, &mut events, "nodemusic", PluginStatus::Connected).await;
    let r = act(&broker, "playback.control", json!({ "action": "pause" })).await;
    assert!(matches!(r, Err(PluginError::ScopeMissing { .. })), "{r:?}");

    // Kill the app outright: no `bye`, the registry file stays behind, the
    // pid is dead — the scan removes the file and the plugin goes absent.
    child.kill().await.unwrap();
    let _ = child.wait().await;
    broker.rescan().await;
    let s = broker.summary("nodemusic").unwrap();
    assert_eq!(s.status, PluginStatus::Absent);
    assert!(s.paired);
    assert!(!file.exists(), "the stale registry file is removed");
    broker.shutdown();
}
