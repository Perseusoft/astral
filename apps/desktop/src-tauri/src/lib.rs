//! Shared library for the Astral desktop application.
//!
//! Contains Tauri command modules exposed to the frontend via IPC.

pub mod adblock;
pub mod agent_runtime;
pub mod apireq;
pub mod bookmarks;
pub mod changelog;
pub mod commands;
pub mod devmcp;
pub mod default_browser;
pub mod device;
pub mod embed;
pub mod gateway_auth;
pub mod history;
#[cfg(target_os = "linux")]
pub mod linux_panels;
pub mod localsvc;
pub mod os_media;
pub mod passwords;
pub mod pip;
pub mod reports;
pub mod sentinel;
pub mod tabwin;
pub mod webview_url;
