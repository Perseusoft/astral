//! Tauri entry point for the Astral desktop application.
//!
//! Sets up the Tauri runtime, registers IPC command handlers,
//! and launches the application window.

// Prevents additional console window on Windows in release.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod agent_runtime;
mod commands;
mod device;
mod sentinel;

use agent_runtime::commands::{
    agent_get_models, agent_send_design_delta, agent_send_text, agent_set_model,
    uadp_register_domain, uadp_list_services,
};
use agent_runtime::mind::{AstralMind, MindConfig};
use agent_runtime::AgentState;

fn main() {
    // Load .env file for development
    // Try multiple locations: cwd, parent dirs, and the src-tauri dir
    dotenvy::dotenv().ok();
    // Also try apps/desktop/.env (when running from repo root via cargo tauri dev)
    let _ = dotenvy::from_filename("apps/desktop/.env");
    let _ = dotenvy::from_filename("../../apps/desktop/.env");
    // Also try the src-tauri .env
    let _ = dotenvy::from_filename("apps/desktop/src-tauri/.env");
    let _ = dotenvy::from_filename("../../apps/desktop/src-tauri/.env");

    // Load agent configuration from environment variables.
    let config = MindConfig::from_env();

    // Production deployment URLs are baked in at compile time. They are not
    // secrets — they are public service endpoints. Users can still override
    // via env var (`SENTINEL_BASE_URL=...`) for self-hosted deployments.
    const DEFAULT_SENTINEL_BASE_URL: &str = if cfg!(debug_assertions) {
        "http://localhost:4020/v1"
    } else {
        "https://sentinel.perseusoft.tech/v1"
    };
    let sentinel_base = std::env::var("SENTINEL_BASE_URL")
        .unwrap_or_else(|_| DEFAULT_SENTINEL_BASE_URL.to_string());

    // Stable per-installation id: a random UUID v4 kept in the OS keychain.
    // Used both as the sentinel device header and as the gateway's free-tier
    // metering key (`X-Astral-Device-Id`). Resolving it here means the very
    // first run generates and persists it before any request goes out.
    // `device::device_id()` honours `ASTRAL_DEVICE_ID` itself, so there is no
    // separate env lookup here.
    let device_id = device::device_id();

    let sentinel = sentinel::SentinelClient::new(&sentinel_base, &device_id);

    // Create the AstralMind orchestrator.
    let mind = AstralMind::new(config, sentinel);

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(AgentState { mind })
        .invoke_handler(tauri::generate_handler![
            commands::ping::ping,
            commands::fetch_url::fetch_url,
            commands::browser::browser_tab_open,
            commands::browser::browser_tab_hide,
            commands::browser::browser_tabs_hide_all,
            commands::browser::browser_tab_set_bounds,
            commands::browser::browser_tab_navigate,
            commands::browser::browser_tab_close,
            commands::browser::browser_tab_toggle_devtools,
            commands::gateway::gateway_sign,
            commands::secret::secret_set,
            commands::secret::secret_get,
            commands::secret::secret_delete,
            commands::secret::secret_list,
            commands::byok::byok_llm_complete,
            commands::byok::byok_llm_has_key,
            agent_send_text,
            agent_send_design_delta,
            agent_get_models,
            agent_set_model,
            uadp_register_domain,
            uadp_list_services,
        ])
        .run(tauri::generate_context!())
        .expect("error running tauri");
}
