//! Tauri IPC command modules.
//!
//! Each submodule exposes `#[tauri::command]` functions that the
//! frontend can call via `invoke()`.

pub mod fetch_url;
pub mod ping;
