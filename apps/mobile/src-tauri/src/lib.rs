//! Tauri mobile entry point for the Astral application.
//!
//! Shared setup between Android and iOS targets.

/// Ping command for verifying IPC on mobile.
#[tauri::command]
fn ping() -> String {
    "pong".to_string()
}

/// Mobile entry point, called by the platform-specific launcher.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![ping])
        .run(tauri::generate_context!())
        .expect("error running tauri mobile app");
}
