//! One real turn, against the live services, with every event it emits captured.
//!
//! ## Why this exists, and why it is `#[ignore]`d
//!
//! `AstralMind::process` is the whole agent pipeline, and until now nothing could
//! observe what it emits: every event goes out through `tauri::AppHandle`, which
//! only a running app had. So the unit tests below it assert the *payloads* —
//! `action_result_payload`, the `AgentError` shapes — and the step that actually
//! puts them on the wire was never exercised by anything but a user.
//!
//! That is how two defects shipped together and stayed hidden for a release: a
//! release build with no compiled-in UADP host found none of the fourteen
//! reference services and routed every question to Astral's own landing page, and
//! the reply prompt then described MacBook Pro videos that were not in the data.
//! Both are visible in one run of this test, in the first twenty lines of output.
//!
//! It needs the network — the live UADP services and the gateway — so it is
//! `#[ignore]`d and `cargo test --all` stays offline and green. Run it
//! deliberately:
//!
//! ```sh
//! cargo test -p astral-desktop --test live_turn -- --ignored --nocapture
//! PROBE_QUERY="noticias de hoy" cargo test -p astral-desktop --test live_turn -- --ignored --nocapture
//! ```
//!
//! It asserts the one invariant that was being violated — a turn that reports a
//! result count must have emitted those results — and prints everything else, so
//! it doubles as the diagnostic. The alternative, reproducing a field report by
//! rebuilding the app and typing into it, is what every previous investigation
//! did, and it is why nobody noticed that the harness and the product disagreed.

use std::sync::{Arc, Mutex};

use astral_desktop::agent_runtime::input::{Modality, UnifiedInput};
use astral_desktop::agent_runtime::language::ReplyLanguage;
use astral_desktop::agent_runtime::mind::{AstralMind, MindConfig, TurnOptions};
use astral_desktop::sentinel::SentinelClient;
use tauri::Listener;

/// The registry cache, moved aside for the duration and put back afterwards.
///
/// A cached catalog is not a neutral starting point: it is how this machine kept
/// answering after the compiled host went missing, and a test that reads one
/// cannot tell you what a fresh install does. So the run is cold, and the file
/// the developer's own app uses is restored on the way out — including when an
/// assertion fails, which is why this is a `Drop` guard and not two statements.
struct ColdRegistry {
    registry: std::path::PathBuf,
    parked: std::path::PathBuf,
    parked_exists: bool,
}

impl ColdRegistry {
    fn park() -> Self {
        let registry = dirs::data_dir()
            .expect("a data directory")
            .join("astral")
            .join("uadp_registry.json");
        let parked = registry.with_extension("live-turn-backup");
        let parked_exists = registry.exists() && std::fs::rename(&registry, &parked).is_ok();
        Self { registry, parked, parked_exists }
    }
}

impl Drop for ColdRegistry {
    fn drop(&mut self) {
        if self.parked_exists {
            let _ = std::fs::remove_file(&self.registry);
            let _ = std::fs::rename(&self.parked, &self.registry);
        }
    }
}

/// The result count a turn reported, read off the `agent:response` usage block.
fn reported_result_count(payload: &serde_json::Value) -> Option<u64> {
    payload.get("usage")?.get("result_count")?.as_u64()
}

/// Whether an `agent:action_result` payload carries items for at least one
/// service.
///
/// `data` present but empty is the case that matters: the frontend's
/// `addRawData` returns silently when it finds no items, so an emitted event with
/// nothing in it is indistinguishable from no event at all.
fn carries_items(payload: &serde_json::Value) -> bool {
    payload["results"].as_array().into_iter().flatten().any(|result| {
        let data = &result["data"];
        match data {
            serde_json::Value::Array(items) => !items.is_empty(),
            serde_json::Value::Object(map) => {
                map.values().any(|v| v.as_array().is_some_and(|a| !a.is_empty()))
            }
            _ => false,
        }
    })
}

#[test]
#[ignore = "needs the live UADP services and the gateway"]
fn a_turn_that_reports_results_has_emitted_them() {
    // The installed app has no `.env`, so neither does this. What it resolves is
    // what a user's build resolves — which is the thing that was wrong.
    let _cold = ColdRegistry::park();

    let query = std::env::var("PROBE_QUERY").unwrap_or_else(|_| "videos about macbook pro".into());

    let app = tauri::test::mock_app();
    let handle = app.handle().clone();

    let events: Arc<Mutex<Vec<(String, serde_json::Value)>>> = Arc::new(Mutex::new(Vec::new()));
    for name in [
        "agent:action_result",
        "agent:response",
        "agent:searching",
        "agent:error",
        "agent:discovering",
    ] {
        let sink = Arc::clone(&events);
        let label = name.to_string();
        handle.listen(name, move |event| {
            let parsed = serde_json::from_str(event.payload()).unwrap_or(serde_json::Value::Null);
            sink.lock().expect("the event log").push((label.clone(), parsed));
        });
    }

    let runtime = tokio::runtime::Runtime::new().expect("a tokio runtime");
    runtime.block_on(async {
        let mind = AstralMind::new(
            MindConfig::from_env(),
            SentinelClient::new("https://sentinel.perseusoft.tech/v1", "live-turn-test"),
        );
        let input = UnifiedInput {
            modality: Modality::Text,
            content: query.clone(),
            layer_meta: None,
            timestamp: 0,
        };
        mind.process(
            input,
            "uadp".into(),
            String::new(),
            TurnOptions {
                language: ReplyLanguage::English,
                refresh_manifests: false,
                demo_mode: true,
            },
            handle.clone(),
        )
        .await
        .expect("the turn must not fail outright");

        let catalog: Vec<String> = mind
            .list_services()
            .await
            .iter()
            .map(|service| format!("{}={}", service["id"], service["base_url"]))
            .collect();
        println!("catalog ({}): {catalog:?}", catalog.len());
    });

    // Events are dispatched on another thread; give them a moment to land.
    std::thread::sleep(std::time::Duration::from_millis(500));

    let log = events.lock().expect("the event log").clone();
    for (name, payload) in &log {
        let text = payload.to_string();
        println!("\n--- {name} ({} bytes)\n{}", text.len(), &text[..text.len().min(2000)]);
    }

    let drawn = log
        .iter()
        .filter(|(name, _)| name == "agent:action_result")
        .any(|(_, payload)| carries_items(payload));
    let counted = log
        .iter()
        .filter(|(name, _)| name == "agent:response")
        .filter_map(|(_, payload)| reported_result_count(payload))
        .max()
        .unwrap_or(0);

    // The invariant. A turn may legitimately find nothing — that is reported as
    // `AgentErrorKind::NothingFound` and counts nothing. What it may never do is
    // tell the user it found items while having emitted none, because the reply
    // the user reads is composed from those same items: the gap between these two
    // values is exactly the gap between a confident paragraph and an empty canvas.
    if counted > 0 {
        assert!(
            drawn,
            "the turn reported {counted} results and emitted no `agent:action_result` \
             carrying any items — the reply is built from data the canvas never received"
        );
    }
}
