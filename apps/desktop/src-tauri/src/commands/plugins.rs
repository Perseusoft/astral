//! Local app plugins (`docs/Astral_Plugins.md` §10.5, issue #30).
//!
//! The platform half of `crates/astral-plugins`: one [`PluginBroker`] for the
//! app, its registry scan running in the background, its events forwarded to
//! the main window, and the commands Settings → Plugins, the pill and the
//! panels use. Main window only, like Developer mode: every command re-checks
//! the caller's label.
//!
//! **No command returns a pairing token.** The broker reads it from the OS
//! keychain (`SecretStore`, scope `"plugin"`) at the moment a request is built;
//! nothing here can see it, and `secret_set` / `secret_delete` cannot write
//! that scope from the webview.
//!
//! ## Contract for the frontend
//!
//! Arguments are camelCase (Tauri maps them to the snake_case parameters).
//!
//! ```ts
//! type PluginType = 'music' | 'video' | 'tasks' | 'notes' | 'messaging' | 'generic';
//! type PluginStatus = 'absent' | 'discovered' | 'pairing' | 'connected' | 'unauthorized' | 'unreachable';
//! interface PluginEndpoint {          // one callable action and its route
//!   action: string;                   // what plugin_action takes
//!   path: string; method: 'GET' | 'POST';
//!   scope: string | null;             // the endpoint's declared scope
//!   scopes: string[];                 // every scope Astral requires (profile's + endpoint's)
//!   granted: boolean;                 // all of them held
//!   confirm: boolean;                 // persistent write: confirm in the UI first
//!   deprecated: false;                // deprecated endpoints are not listed
//!   description: string | null;
//!   bodyParams: Record<string, unknown> | null;   // as declared: { action: 'play|pause|…', value: 'number?' }
//! }
//! interface PluginGap {
//!   kind: 'missing_required' | 'missing_optional' | 'missing_required_verb' | 'missing_optional_verb'
//!       | 'action_without_endpoint' | 'no_stream' | 'missing_state_event' | 'unknown_type' | 'category_mismatch';
//!   action?: string;                  // the action, verb or event concerned
//!   required: boolean;                // it downgrades the plugin to 'generic'
//!   message: string;                  // English, for the developer view
//! }
//! interface PluginSummary {
//!   id: string; name: string;
//!   type: PluginType;                 // effective: declared, or 'generic' after a downgrade
//!   declaredType: string;             // plugin.type verbatim
//!   version: string; status: PluginStatus; paired: boolean;
//!   scopes: string[];                 // held by Astral (granted ∩ approved)
//!   offeredScopes: string[]; defaultScopes: string[];   // for the pairing dialog
//!   actions: string[];                // callable action names
//!   endpoints: PluginEndpoint[];      // the same actions, detailed
//!   gaps: PluginGap[];
//!   pairedAt: number | null;          // epoch ms
//!   message?: string;                 // why it cannot be used now, or "shown as a generic plugin"
//!   accent?: string;                  // ai_hints.rendering.accent, #rrggbb
//!   canLaunch: boolean;               // a verified executable is known
//!   options: { pauseAstralVideo?: boolean };  // stored only; the frontend does the pausing
//! }
//! await invoke<PluginSummary[]>('plugins_list');
//! await invoke<{ pairingId: string; expiresIn: number }>('plugin_pair_begin', { pluginId, scopes? });  // default: defaultScopes
//! await invoke<PluginSummary>('plugin_pair_complete', { pluginId, pairingId, code, scopes });         // scopes ⊆ requested
//! await invoke('plugin_revoke', { pluginId });
//! await invoke<unknown | null>('plugin_state', { pluginId });            // last state received; never blocks
//! await invoke<unknown>('plugin_action', { pluginId, action, params? });  // action name, or an endpoint path
//!                                                                         // naming exactly one action; via 'ui'
//! await invoke('plugin_launch', { pluginId });
//! await invoke<{ ts: number /* ms */; plugin: string; tool: string; via: string; ok: boolean; error?: string }[]>(
//!   'plugin_audit', { pluginId, limit? });                               // newest first; limit 1..500, default 50
//! await invoke('plugin_set_option', { pluginId, key: 'pauseAstralVideo', value: boolean });
//!
//! listen<{ pluginId: string; type: PluginType; status: PluginStatus }>('plugin:presence', …);
//! listen<{ pluginId: string; type: PluginType; state: unknown | null }>('plugin:state', …);
//! listen<{ pluginId: string; type: PluginType; queue: { items: unknown[]; cursor: string | null; total?: number } }>(
//!   'plugin:queue', …);                                                   // SSE `queue` (SDK C6)
//! ```
//!
//! Every `thumbnail_url` in a state, queue or action result is either a
//! `data:image/…` URL or `null`: covers behind the plugin's token are fetched
//! and inlined in Rust, anything pointing elsewhere is dropped.
//!
//! Errors are a JSON object serialized as the rejection string, in the SDK
//! §7.1 shape: `{"error": code, "message": string, "attempts_left"?: number,
//! "needed"?: string, "retry_after_ms"?: number}`. `code` is the plugin's own
//! (`code_invalid`, `pairing_expired`, `pairing_in_progress`, `invalid_state`,
//! `not_found`, `rate_limited`, …) or one of Astral's: `unknown_plugin`,
//! `not_running`, `not_paired`, `token_invalid`, `contract`,
//! `unsupported_protocol`, `unknown_action`, `scope_missing`,
//! `invalid_params`, `rate_limited`, `pairing`, `unreachable`, `storage`,
//! `launch`, `forbidden`. `message` is meant for the user.

use std::sync::{Arc, OnceLock};

use astral_plugins::audit::AuditLine;
use astral_plugins::broker::{BrokerConfig, BrokerEvent};
use astral_plugins::vault::KeychainVault;
use astral_plugins::{valid_plugin_id, PairingStarted, PluginBroker, PluginError, PluginSummary};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, EventTarget};

use crate::commands::browser::MAIN_WINDOW;

/// `plugin:presence`.
pub const EVENT_PRESENCE: &str = "plugin:presence";
/// `plugin:state`.
pub const EVENT_STATE: &str = "plugin:state";
/// `plugin:queue`.
pub const EVENT_QUEUE: &str = "plugin:queue";

/// Default number of audit lines.
const AUDIT_DEFAULT: u32 = 50;
/// Longest action name accepted over IPC.
const ACTION_MAX: usize = 128;

static BROKER: OnceLock<PluginBroker> = OnceLock::new();

/// Called once from `setup`: build the broker, forward its events to the
/// main window, start the registry scan.
pub fn init(app: &AppHandle) {
    let Some(cfg) = BrokerConfig::default_paths(env!("CARGO_PKG_VERSION")) else {
        tracing::warn!("plugins: no data directory; local plugins are disabled");
        return;
    };
    let broker = match PluginBroker::new(cfg, Arc::new(KeychainVault)) {
        Ok(b) => b,
        Err(error) => {
            tracing::warn!(%error, "plugins: broker could not start");
            return;
        }
    };
    if BROKER.set(broker.clone()).is_err() {
        return;
    }
    let mut events = broker.subscribe();
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        use tokio::sync::broadcast::error::RecvError;
        loop {
            match events.recv().await {
                Ok(BrokerEvent::Presence(p)) => {
                    let _ = handle.emit_to(EventTarget::webview(MAIN_WINDOW), EVENT_PRESENCE, p);
                }
                Ok(BrokerEvent::State(s)) => {
                    let _ = handle.emit_to(EventTarget::webview(MAIN_WINDOW), EVENT_STATE, s);
                }
                Ok(BrokerEvent::Queue(q)) => {
                    let _ = handle.emit_to(EventTarget::webview(MAIN_WINDOW), EVENT_QUEUE, q);
                }
                Err(RecvError::Lagged(n)) => tracing::debug!(n, "plugins: event forwarder lagged"),
                Err(RecvError::Closed) => break,
            }
        }
    });
    tauri::async_runtime::spawn(async move { broker.run().await });
}

/// Called when Astral quits: close every plugin stream.
pub fn shutdown() {
    if let Some(b) = BROKER.get() {
        b.shutdown();
    }
}

fn broker() -> Result<&'static PluginBroker, String> {
    BROKER.get().ok_or_else(|| refuse("storage", "local plugins are not available"))
}

fn main_only(webview: &tauri::Webview) -> Result<(), String> {
    if webview.label() == MAIN_WINDOW {
        Ok(())
    } else {
        Err(refuse("forbidden", "plugin commands are only available to Astral's main window"))
    }
}

fn check_id(plugin_id: &str) -> Result<(), String> {
    if valid_plugin_id(plugin_id) {
        Ok(())
    } else {
        Err(refuse("unknown_plugin", "invalid plugin id"))
    }
}

/// The rejection string: `{"error", "message", …}` (SDK §7.1 shape). Never
/// carries a token — no `PluginError` variant can hold one.
fn err(e: &PluginError) -> String {
    let mut body = json!({ "error": e.code(), "message": e.to_string() });
    match e {
        PluginError::Remote { attempts_left, needed, retry_after_ms, .. } => {
            if let Some(n) = attempts_left {
                body["attempts_left"] = json!(n);
            }
            if let Some(n) = needed {
                body["needed"] = json!(n);
            }
            if let Some(n) = retry_after_ms {
                body["retry_after_ms"] = json!(n);
            }
        }
        PluginError::ScopeMissing { needed } => body["needed"] = json!(needed),
        _ => {}
    }
    body.to_string()
}

/// A local refusal in the same shape.
fn refuse(code: &str, message: &str) -> String {
    json!({ "error": code, "message": message }).to_string()
}

/// Every plugin: discovered, pairing, connected, and paired-but-closed.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub async fn plugins_list(webview: tauri::Webview) -> Result<Vec<PluginSummary>, String> {
    main_only(&webview)?;
    Ok(broker()?.list())
}

/// Ask the plugin to show a pairing code.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub async fn plugin_pair_begin(
    webview: tauri::Webview,
    plugin_id: String,
    scopes: Option<Vec<String>>,
) -> Result<PairingStarted, String> {
    main_only(&webview)?;
    check_id(&plugin_id)?;
    broker()?.pair_begin(&plugin_id, scopes).await.map_err(|e| err(&e))
}

/// Send the code the user typed. The token goes to the keychain, never here.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub async fn plugin_pair_complete(
    webview: tauri::Webview,
    plugin_id: String,
    pairing_id: String,
    code: String,
    scopes: Vec<String>,
) -> Result<PluginSummary, String> {
    main_only(&webview)?;
    check_id(&plugin_id)?;
    broker()?.pair_complete(&plugin_id, &pairing_id, code.trim(), scopes).await.map_err(|e| err(&e))
}

/// Forget a plugin on both sides.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub async fn plugin_revoke(webview: tauri::Webview, plugin_id: String) -> Result<(), String> {
    main_only(&webview)?;
    check_id(&plugin_id)?;
    broker()?.revoke(&plugin_id).await.map_err(|e| err(&e))
}

/// The last canonical state received. Never waits on the plugin.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub async fn plugin_state(webview: tauri::Webview, plugin_id: String) -> Result<Option<Value>, String> {
    main_only(&webview)?;
    check_id(&plugin_id)?;
    broker()?.state(&plugin_id).map_err(|e| err(&e))
}

/// Run an action from the UI (audited with `via: "ui"`). Confirmation of
/// persistent writes (`PluginActionInfo.confirm`) is the UI's to ask first.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub async fn plugin_action(
    webview: tauri::Webview,
    plugin_id: String,
    action: String,
    params: Option<Value>,
) -> Result<Value, String> {
    main_only(&webview)?;
    check_id(&plugin_id)?;
    if action.is_empty() || action.len() > ACTION_MAX {
        return Err(refuse("unknown_action", "invalid action name"));
    }
    broker()?
        .action(&plugin_id, &action, params.unwrap_or(Value::Null), "ui")
        .await
        .map_err(|e| err(&e))
}

/// Open a paired plugin that is not running, with the executable verified at
/// pairing time.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub async fn plugin_launch(webview: tauri::Webview, plugin_id: String) -> Result<(), String> {
    main_only(&webview)?;
    check_id(&plugin_id)?;
    broker()?.launch(&plugin_id).await.map_err(|e| err(&e))
}

/// Recent activity of a plugin, newest first.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub async fn plugin_audit(webview: tauri::Webview, plugin_id: String, limit: Option<u32>) -> Result<Vec<AuditLine>, String> {
    main_only(&webview)?;
    check_id(&plugin_id)?;
    let limit = usize::try_from(limit.unwrap_or(AUDIT_DEFAULT)).unwrap_or(usize::MAX);
    let b = broker()?.clone();
    tauri::async_runtime::spawn_blocking(move || b.audit_lines(&plugin_id, limit))
        .await
        .map_err(|e| refuse("storage", &e.to_string()))
}

/// Set a per-plugin option (`pauseAstralVideo`).
#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub async fn plugin_set_option(webview: tauri::Webview, plugin_id: String, key: String, value: Value) -> Result<(), String> {
    main_only(&webview)?;
    check_id(&plugin_id)?;
    broker()?.set_option(&plugin_id, &key, value).await.map_err(|e| err(&e))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn errors_are_sdk_shaped_json() {
        let v: Value = serde_json::from_str(&err(&PluginError::NotPaired("homefi".into()))).unwrap();
        assert_eq!(v["error"], "not_paired");
        assert!(v["message"].as_str().unwrap().contains("homefi"));
        let e = PluginError::Remote {
            status: 401,
            code: "code_invalid".into(),
            message: "Wrong code".into(),
            attempts_left: Some(2),
            needed: None,
            retry_after_ms: None,
        };
        let v: Value = serde_json::from_str(&err(&e)).unwrap();
        assert_eq!(v, json!({ "error": "code_invalid", "message": "Wrong code", "attempts_left": 2 }));
        let v: Value = serde_json::from_str(&err(&PluginError::ScopeMissing { needed: "library:read".into() })).unwrap();
        assert_eq!(v["needed"], "library:read");
        let v: Value = serde_json::from_str(&refuse("forbidden", "x")).unwrap();
        assert_eq!(v["error"], "forbidden");
    }

    #[test]
    fn ids_are_checked_before_reaching_the_broker() {
        assert!(check_id("homefi").is_ok());
        for bad in ["", "../x", "HomeFi", "a b"] {
            assert!(check_id(bad).is_err());
        }
    }
}
