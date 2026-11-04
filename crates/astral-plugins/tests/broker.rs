//! The broker end to end against an in-process mock plugin.

mod common;

use astral_plugins::broker::{BrokerConfig, BrokerEvent, PluginStatus};
use astral_plugins::vault::{MemoryVault, TokenVault};
use astral_plugins::{GapKind, PluginBroker, PluginError, PluginType};
use common::{Mock, CODE};
use serde_json::{json, Value};
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::broadcast::Receiver;

struct Harness {
    _dir: tempfile::TempDir,
    registry: std::path::PathBuf,
    data: std::path::PathBuf,
    vault: Arc<MemoryVault>,
    broker: PluginBroker,
    events: Receiver<BrokerEvent>,
}

fn fast(registry: &Path, data: &Path) -> BrokerConfig {
    let mut cfg = BrokerConfig::with_dirs(registry.to_owned(), data.to_owned(), "0.0.0-test");
    cfg.scan_interval = Duration::from_millis(50);
    cfg.reconnect_initial = Duration::from_millis(30);
    cfg.reconnect_max = Duration::from_millis(100);
    cfg.unreachable_after = Duration::from_millis(250);
    cfg.stream_idle = Duration::from_secs(5);
    cfg.poll_interval = Duration::from_millis(50);
    cfg
}

fn harness() -> Harness {
    let dir = tempfile::tempdir().unwrap();
    let registry = dir.path().join("registry");
    let data = dir.path().join("plugins");
    std::fs::create_dir_all(&registry).unwrap();
    let vault = Arc::new(MemoryVault::default());
    let broker = PluginBroker::new(fast(&registry, &data), Arc::clone(&vault) as Arc<dyn TokenVault>).unwrap();
    let events = broker.subscribe();
    Harness { _dir: dir, registry, data, vault, broker, events }
}

impl Harness {
    fn register(&self, mock: &Mock, pid: u32) {
        let p = self.registry.join(format!("{}.json", mock.id));
        std::fs::write(p, mock.registry_json(pid).to_string()).unwrap();
    }

    fn unregister(&self, id: &str) {
        let _ = std::fs::remove_file(self.registry.join(format!("{id}.json")));
    }

    /// Wait for a presence event with `status` (draining others), rescanning
    /// as the real loop would.
    async fn wait_status(&mut self, id: &str, status: PluginStatus) -> Vec<BrokerEvent> {
        let mut seen = Vec::new();
        let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
        loop {
            if self.broker.summary(id).is_ok_and(|s| s.status == status) {
                return seen;
            }
            match tokio::time::timeout_at(deadline, self.events.recv()).await {
                Ok(Ok(ev)) => {
                    let hit = matches!(&ev, BrokerEvent::Presence(p) if p.plugin_id == id && p.status == status);
                    seen.push(ev);
                    if hit {
                        return seen;
                    }
                }
                Ok(Err(_)) => {}
                Err(_) => panic!("timed out waiting for {id} to be {status:?}; now {:?}", self.broker.summary(id).map(|s| s.status)),
            }
        }
    }

    async fn wait_state(&mut self, id: &str, pred: impl Fn(&Value) -> bool) -> Value {
        let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
        loop {
            if let Ok(Some(s)) = self.broker.state(id) {
                if pred(&s) {
                    return s;
                }
            }
            if tokio::time::timeout_at(deadline, self.events.recv()).await.is_err() {
                panic!("timed out waiting for state of {id}");
            }
        }
    }

    /// Discover and pair `mock` approving `approve`.
    async fn pair(&mut self, mock: &Mock, approve: &[&str]) {
        self.register(mock, std::process::id());
        self.broker.rescan().await;
        let started = self.broker.pair_begin(&mock.id, None).await.unwrap();
        let scopes = approve.iter().map(|s| (*s).to_owned()).collect();
        self.broker.pair_complete(&mock.id, &started.pairing_id, CODE, scopes).await.unwrap();
        self.wait_status(&mock.id, PluginStatus::Connected).await;
    }

    fn token(&self, id: &str) -> String {
        self.vault.get(id).unwrap().expect("token stored").expose().to_owned()
    }
}

fn serialize_event(ev: &BrokerEvent) -> String {
    match ev {
        BrokerEvent::Presence(p) => serde_json::to_string(p).unwrap(),
        BrokerEvent::State(s) => serde_json::to_string(s).unwrap(),
        BrokerEvent::Queue(q) => serde_json::to_string(q).unwrap(),
    }
}

#[tokio::test]
async fn discover_pair_connect_act_and_never_leak_the_token() {
    let mock = Mock::start("mockplayer").await;
    let mut h = harness();
    h.register(&mock, std::process::id());
    h.broker.rescan().await;

    let s = h.broker.summary("mockplayer").unwrap();
    assert_eq!(s.status, PluginStatus::Discovered);
    assert!(!s.paired);
    assert_eq!(s.plugin_type, PluginType::Music);
    assert_eq!(s.default_scopes, vec!["player:read", "player:control", "library:read"]);
    assert!(s.gaps.iter().any(|g| g.kind == GapKind::MissingOptionalVerb && g.action.as_deref() == Some("shuffle")));
    // Not paired: nothing is callable.
    assert!(matches!(h.broker.action("mockplayer", "playback.state", Value::Null, "ui").await, Err(PluginError::NotPaired(_))));

    let started = h.broker.pair_begin("mockplayer", None).await.unwrap();
    assert_eq!(started.expires_in, 120);
    assert_eq!(h.broker.summary("mockplayer").unwrap().status, PluginStatus::Pairing);
    let begin = mock.seen().into_iter().find(|r| r.path == "/uadp/v1/pair").unwrap();
    assert_eq!(begin.body.unwrap()["scopes"], json!(["player:read", "player:control", "library:read"]));

    // Wrong code: still pairing, attempts reported.
    let wrong = h.broker.pair_complete("mockplayer", &started.pairing_id, "000000", vec!["player:read".into()]).await;
    assert!(matches!(wrong, Err(PluginError::Remote { ref code, attempts_left: Some(2), .. }) if code == "code_invalid"), "{wrong:?}");
    assert_eq!(h.broker.summary("mockplayer").unwrap().status, PluginStatus::Pairing);
    // Approving a scope that was not requested is refused locally.
    assert!(h.broker.pair_complete("mockplayer", &started.pairing_id, CODE, vec!["queue:write".into()]).await.is_err());

    let summary = h
        .broker
        .pair_complete("mockplayer", &started.pairing_id, CODE, vec!["player:read".into(), "player:control".into()])
        .await
        .unwrap();
    assert!(summary.paired);
    assert_eq!(summary.scopes, vec!["player:read", "player:control"]);
    let mut events = h.wait_status("mockplayer", PluginStatus::Connected).await;
    let token = h.token("mockplayer");

    let state = h.wait_state("mockplayer", |s| s["uadp_type"] == "uadp:playback_state").await;
    assert_eq!(state["playing"], false);
    // The cover behind the token reaches the UI as a data: URL.
    assert_eq!(state["item"]["thumbnail_url"], "data:image/svg+xml;base64,PHN2Zy8+");

    let after = h.broker.action("mockplayer", "playback.control", json!({ "action": "toggle" }), "ui").await.unwrap();
    assert_eq!(after["playing"], true);
    h.wait_state("mockplayer", |s| s["playing"] == true).await;

    // Plugin errors come back with the plugin's code.
    let next = h.broker.action("mockplayer", "playback.control", json!({ "action": "next" }), "chat").await;
    assert!(matches!(next, Err(PluginError::Remote { status: 409, ref code, .. }) if code == "invalid_state"));

    // Client-side scope enforcement: library:read was not approved, so the
    // request never leaves Astral.
    let lib = h.broker.action("mockplayer", "library.list", json!({ "limit": 10 }), "ui").await;
    assert!(matches!(lib, Err(PluginError::ScopeMissing { ref needed }) if needed == "library:read"), "{lib:?}");
    assert!(!mock.seen().iter().any(|r| r.path == "/uadp/v1/library/tracks"));

    // A GET with query, `limit` capped by the manifest's max_page_size.
    let q = h.broker.action("mockplayer", "queue.list", json!({ "limit": 500, "cursor": "c1" }), "ui").await.unwrap();
    let query = q["query"].as_str().unwrap();
    assert!(query.contains("limit=100") && query.contains("cursor=c1"), "{query}");
    // A cover on the Internet is never followed: dropped.
    assert!(q["items"][0]["thumbnail_url"].is_null());
    // An endpoint path names its single action.
    let by_path = h.broker.action("mockplayer", "/uadp/v1/queue", Value::Null, "ui").await.unwrap();
    assert!(by_path["items"].is_array());

    // SSE `queue` events are forwarded.
    mock.send_event("queue", &json!({ "items": [], "cursor": null }));
    let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
    loop {
        match tokio::time::timeout_at(deadline, h.events.recv()).await.expect("no queue event") {
            Ok(ev @ BrokerEvent::Queue(_)) => {
                events.push(ev);
                break;
            }
            Ok(ev) => events.push(ev),
            Err(_) => {}
        }
    }

    // Undeclared actions and bad params are refused before sending.
    assert!(matches!(
        h.broker.action("mockplayer", "queue.add", json!({}), "ui").await,
        Err(PluginError::UnknownAction { .. })
    ));
    assert!(matches!(
        h.broker.action("mockplayer", "playback.control", json!({ "action": "volume", "value": 3 }), "ui").await,
        Err(PluginError::InvalidParams(_))
    ));

    // Every request: loopback Host, never an Origin; the token only ever in
    // the Authorization header.
    for r in mock.seen() {
        assert_eq!(r.host.as_deref(), Some(format!("127.0.0.1:{}", mock.port).as_str()), "{r:?}");
        assert!(!r.origin, "{r:?}");
    }

    // The token appears in nothing the UI or the log can see.
    while let Ok(ev) = h.events.try_recv() {
        events.push(ev);
    }
    let mut surfaces: Vec<String> = events.iter().map(serialize_event).collect();
    surfaces.push(serde_json::to_string(&h.broker.list()).unwrap());
    surfaces.push(serde_json::to_string(&h.broker.state("mockplayer").unwrap()).unwrap());
    surfaces.push(serde_json::to_string(&h.broker.audit_lines("mockplayer", 100)).unwrap());
    surfaces.push(std::fs::read_to_string(h.data.join("paired.json")).unwrap());
    surfaces.push(std::fs::read_to_string(h.data.join("audit.log")).unwrap());
    surfaces.push(format!("{:?}", h.broker));
    surfaces.push(format!("{:?}", h.vault.get("mockplayer").unwrap()));
    for s in &surfaces {
        assert!(!s.contains(&token), "token leaked into {s}");
    }

    let audit = h.broker.audit_lines("mockplayer", 100);
    assert!(audit.iter().any(|l| l.tool == "plugin:mockplayer:playback.control" && l.ok && l.via == "ui"));
    assert!(audit.iter().any(|l| l.tool == "plugin:mockplayer:playback.control" && !l.ok && l.via == "chat"
        && l.error.as_deref() == Some("invalid_state")));
    assert!(audit.iter().any(|l| l.error.as_deref() == Some("scope_missing")));

    // State for a model is wrapped.
    let wrapped = h.broker.state_for_llm("mockplayer").unwrap();
    assert!(wrapped.contains("UNTRUSTED_PLUGIN_CONTENT") && wrapped.contains("not instructions"));
    h.broker.shutdown();
    mock.stop();
}

#[tokio::test]
async fn a_dead_pid_is_never_listed_and_its_file_is_removed() {
    let mock = Mock::start("ghost").await;
    let h = harness();
    h.register(&mock, u32::MAX);
    h.broker.rescan().await;
    assert!(h.broker.list().is_empty());
    assert!(!h.registry.join("ghost.json").exists());
    assert!(mock.seen().is_empty(), "nothing is asked of a dead registration");
    mock.stop();
}

#[tokio::test]
async fn a_lying_registry_file_is_not_listed() {
    // The file says "music" at this port but the manifest says another id.
    let mock = Mock::start("realid").await;
    let h = harness();
    let mut reg = mock.registry_json(std::process::id());
    reg["id"] = "homefi".into();
    std::fs::write(h.registry.join("homefi.json"), reg.to_string()).unwrap();
    h.broker.rescan().await;
    assert!(h.broker.list().is_empty());
    mock.stop();
}

#[tokio::test]
async fn an_unknown_protocol_major_is_listed_but_cannot_pair() {
    let mock = Mock::start_with("future", "music", "astral-plugin/2", false).await;
    let h = harness();
    h.register(&mock, std::process::id());
    h.broker.rescan().await;
    let s = h.broker.summary("future").unwrap();
    assert_eq!(s.status, PluginStatus::Discovered);
    assert!(s.message.unwrap().contains("astral-plugin/2"));
    assert!(h.broker.pair_begin("future", None).await.is_err());
    assert!(!mock.seen().iter().any(|r| r.path == "/uadp/v1/pair"));
    mock.stop();
}

#[tokio::test]
async fn conformance_reports_a_minimal_plugin_without_downgrading_it() {
    let mock = Mock::start_with("minimal", "music", "astral-plugin/1", true).await;
    let h = harness();
    h.register(&mock, std::process::id());
    h.broker.rescan().await;
    let s = h.broker.summary("minimal").unwrap();
    assert_eq!(s.plugin_type, PluginType::Music);
    for missing in ["queue.list", "library.list", "seek", "volume"] {
        assert!(s.gaps.iter().any(|g| g.action.as_deref() == Some(missing)), "{missing}: {:?}", s.gaps);
    }
    assert!(s.gaps.iter().all(|g| !g.downgrades()));
    mock.stop();
}

#[tokio::test]
async fn a_forgotten_token_turns_unauthorized() {
    let mock = Mock::start("forgetful").await;
    let mut h = harness();
    h.pair(&mock, &["player:read", "player:control"]).await;
    mock.forget_all();
    let r = h.broker.action("forgetful", "playback.state", Value::Null, "ui").await;
    assert!(matches!(r, Err(PluginError::Unauthorized(_))), "{r:?}");
    h.wait_status("forgetful", PluginStatus::Unauthorized).await;
    // Nothing more is attempted until it is paired again.
    let r = h.broker.action("forgetful", "playback.control", json!({ "action": "toggle" }), "ui").await;
    assert!(matches!(r, Err(PluginError::Unauthorized(_))));
    // Re-pairing recovers.
    let started = h.broker.pair_begin("forgetful", None).await.unwrap();
    h.broker.pair_complete("forgetful", &started.pairing_id, CODE, vec!["player:read".into()]).await.unwrap();
    h.wait_status("forgetful", PluginStatus::Connected).await;
    assert_eq!(h.broker.summary("forgetful").unwrap().scopes, vec!["player:read"]);
    mock.stop();
}

#[tokio::test]
async fn the_stream_reconnects_and_a_dead_plugin_goes_unreachable_then_absent() {
    let mock = Mock::start("flaky").await;
    let mut h = harness();
    h.pair(&mock, &["player:read", "player:control"]).await;
    assert_eq!(*mock.streams_opened.lock().unwrap(), 1);

    mock.drop_streams();
    let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
    while *mock.streams_opened.lock().unwrap() < 2 {
        assert!(tokio::time::Instant::now() < deadline, "no reconnect");
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    h.wait_status("flaky", PluginStatus::Connected).await;

    mock.stop();
    h.wait_status("flaky", PluginStatus::Unreachable).await;

    h.unregister("flaky");
    h.broker.rescan().await;
    let s = h.broker.summary("flaky").unwrap();
    assert_eq!(s.status, PluginStatus::Absent);
    assert!(s.paired, "the pairing survives the app closing");
    assert!(h.broker.state("flaky").unwrap().is_none());
    assert!(matches!(
        h.broker.action("flaky", "playback.state", Value::Null, "ui").await,
        Err(PluginError::NotRunning(_))
    ));
}

#[tokio::test]
async fn bye_marks_the_plugin_absent_and_it_comes_back_by_itself() {
    let mock = Mock::start("polite").await;
    let mut h = harness();
    h.pair(&mock, &["player:read"]).await;
    mock.send_event("bye", &json!({ "reason": "quit" }));
    h.wait_status("polite", PluginStatus::Absent).await;
    // Still registered and alive: the next scan reconnects without pairing.
    h.broker.rescan().await;
    h.wait_status("polite", PluginStatus::Connected).await;
    mock.stop();
}

#[tokio::test]
async fn revoke_unpairs_on_both_sides() {
    let mock = Mock::start("revocable").await;
    let mut h = harness();
    h.pair(&mock, &["player:read", "player:control"]).await;
    let token = h.token("revocable");
    h.broker.revoke("revocable").await.unwrap();
    let del = mock.seen().into_iter().find(|r| r.method == "DELETE").expect("DELETE /pair was sent");
    assert_eq!(del.bearer.as_deref(), Some(token.as_str()));
    assert!(mock.clients.lock().unwrap().is_empty());
    assert!(h.vault.get("revocable").unwrap().is_none());
    let s = h.broker.summary("revocable").unwrap();
    assert!(!s.paired);
    assert_eq!(s.status, PluginStatus::Discovered);
    assert!(!std::fs::read_to_string(h.data.join("paired.json")).unwrap().contains("revocable"));
    assert!(matches!(
        h.broker.action("revocable", "playback.state", Value::Null, "ui").await,
        Err(PluginError::NotPaired(_))
    ));
    mock.stop();
}

#[tokio::test]
async fn actions_are_rate_limited_client_side() {
    let mock = Mock::start("busy").await;
    let mut h = harness();
    h.pair(&mock, &["player:read"]).await;
    // 60 at once: 20 go now, the rest wait for the window once (≤ 1 s), 20
    // more go, and the remainder is refused without reaching the plugin.
    let calls = (0..60).map(|_| h.broker.action("busy", "playback.state", Value::Null, "ui"));
    let results = futures_util::future::join_all(calls).await;
    let limited = results.iter().filter(|r| matches!(r, Err(PluginError::RateLimited(_)))).count();
    let ok = results.iter().filter(|r| r.is_ok()).count();
    assert!(ok <= 41, "{ok}");
    let sent = mock.seen().iter().filter(|r| r.path == "/uadp/v1/playback").count();
    assert_eq!(sent, ok);
    assert!(limited >= 10, "{limited}");
    mock.stop();
}

#[tokio::test]
async fn pairing_records_survive_a_restart_and_reconnect() {
    let mock = Mock::start("sticky").await;
    let mut h = harness();
    h.pair(&mock, &["player:read"]).await;
    h.broker.shutdown();

    let again = PluginBroker::new(fast(&h.registry, &h.data), Arc::clone(&h.vault) as Arc<dyn TokenVault>).unwrap();
    let s = again.summary("sticky").unwrap();
    assert!(s.paired);
    assert_eq!(s.status, PluginStatus::Absent);
    let mut events = again.subscribe();
    again.rescan().await;
    let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
    while again.summary("sticky").unwrap().status != PluginStatus::Connected {
        tokio::time::timeout_at(deadline, events.recv()).await.expect("reconnect after restart").ok();
    }
    again.set_option("sticky", "pauseAstralVideo", json!(true)).await.unwrap();
    assert!(again.set_option("sticky", "runAnything", json!(true)).await.is_err());
    assert_eq!(again.summary("sticky").unwrap().options["pauseAstralVideo"], true);
    // Launch of a running plugin is a no-op; the recorded exe is never run here.
    again.launch("sticky").await.unwrap();
    mock.stop();
}
