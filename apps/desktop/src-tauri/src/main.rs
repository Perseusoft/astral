//! Tauri entry point for the Astral desktop application.
//!
//! Sets up the Tauri runtime, registers IPC command handlers,
//! and launches the application window.

// Prevents additional console window on Windows in release.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod agent_runtime;
mod commands;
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

    // Create clients for sentinel and UADP.
    let sentinel_base = std::env::var("SENTINEL_BASE_URL").unwrap_or_else(|_| {
        #[cfg(not(debug_assertions))]
        panic!("SENTINEL_BASE_URL must be set in release builds");
        #[cfg(debug_assertions)]
        "http://localhost:4020/v1".to_string()
    });
    let device_id = std::env::var("ASTRAL_DEVICE_ID").unwrap_or_else(|_| {
        #[cfg(not(debug_assertions))]
        panic!("ASTRAL_DEVICE_ID must be set in release builds");
        #[cfg(debug_assertions)]
        "dev-device".to_string()
    });

    let sentinel = sentinel::SentinelClient::new(&sentinel_base, &device_id);

    // Create the AstralMind orchestrator.
    let mind = AstralMind::new(config, sentinel);

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(AgentState { mind })
        .invoke_handler(tauri::generate_handler![
            commands::ping::ping,
            commands::fetch_url::fetch_url,
            commands::browser::browser_open,
            commands::browser::browser_content_navigate,
            commands::browser::browser_content_reload,
            commands::browser::browser_content_back,
            commands::browser::browser_content_forward,
            commands::browser::browser_window_close,
            commands::browser::browser_request_new_tab,
            commands::browser::browser_toggle_devtools,
            // Legacy aliases — keep during TS migration
            commands::browser::browser_open_tab,
            commands::browser::browser_close_tab,
            commands::browser::browser_focus_tab,
            commands::browser::browser_navigate_tab,
            commands::browser::browser_list_tabs,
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
