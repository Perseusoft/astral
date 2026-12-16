//! Tauri IPC command modules.
//!
//! Each submodule exposes `#[tauri::command]` functions that the
//! frontend can call via `invoke()`.

pub mod adblock;
pub mod bookmarks;
pub mod browser;
pub mod browser_find;
pub mod browser_layers;
pub mod browser_profile;
pub mod browser_site_data;
pub mod byok;
pub mod default_browser;
pub mod fetch_url;
pub mod gateway;
pub mod history;
pub mod local_services;
pub mod page_meta;
pub mod passwords;
pub mod ping;
pub mod plugins;
pub mod prism;
pub mod reader;
pub mod reports;
pub mod requests;
pub mod resources;
pub mod search_suggest;
pub mod secret;
pub mod streaming_app;
pub mod streaming_media;
pub mod update;
pub mod web_session;
pub mod whats_new;
