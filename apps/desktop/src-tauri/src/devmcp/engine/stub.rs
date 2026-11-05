//! Platforms without an engine yet (Linux: WebKitGTK's script worlds are #34
//! phase 5). Every call says so; nothing is attempted.

use std::time::Duration;

use astral_mcp::input::{NativeInput, NativeReport};

use super::{History, World};
use crate::commands::browser_site_data::SiteDataKind;

const UNSUPPORTED: &str = "Developer mode page access is not supported on this platform yet: macOS (WebKit) and Windows (WebView2) only. Linux will use WebKitGTK's script worlds.";

/// [`super::Engine`] that refuses everything.
pub struct Stub;

impl super::Engine for Stub {
    async fn call_js(_: &tauri::Webview, _: World, _: String, _: Vec<(&'static str, String)>, _: Duration) -> Result<Option<String>, String> {
        Err(UNSUPPORTED.into())
    }

    fn install(_: &tauri::Webview, _: &str, _: &str) -> Result<(), String> {
        Err(UNSUPPORTED.into())
    }

    fn uninstall(_: &tauri::Webview) -> Result<(), String> {
        Err(UNSUPPORTED.into())
    }

    async fn title(_: &tauri::Webview) -> Result<String, String> {
        Err(UNSUPPORTED.into())
    }

    async fn history(_: &tauri::Webview, _: History) -> Result<(), String> {
        Err(UNSUPPORTED.into())
    }

    async fn page_state(_: &tauri::Webview) -> Result<(String, bool), String> {
        Err(UNSUPPORTED.into())
    }

    async fn native_input(_: &tauri::Webview, _: NativeInput) -> Result<NativeReport, String> {
        Err("native input is not supported on this platform yet; synthetic events are used".into())
    }

    async fn snapshot(_: &tauri::Webview, _: Option<f64>) -> Result<Vec<u8>, String> {
        Err(UNSUPPORTED.into())
    }

    async fn hard_reload(_: &tauri::Webview) -> Result<(), String> {
        Err("Hard reload is not supported on this platform yet (macOS and Windows only)".into())
    }

    async fn clear_site_data(_: &tauri::Webview, _: String, _: Vec<SiteDataKind>) -> Result<Vec<String>, String> {
        Err("Clearing site data is not supported on this platform yet (macOS and Windows only)".into())
    }
}
