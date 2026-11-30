//! The page engine Developer mode drives: one trait, one backend per OS.
//!
//! | backend | OS | how |
//! |---|---|---|
//! | [`mac`] | macOS | `WKWebView`: `callAsyncJavaScript` in a `WKContentWorld`, `WKUserScript`s, `NSEvent`s to the view, `takeSnapshotWithConfiguration` |
//! | `cdp` | Windows | WebView2's DevTools protocol (`CallDevToolsProtocolMethod`), driven by `astral_mcp::cdp` |
//! | `gtk` | Linux | WebKitGTK: `call_async_javascript_function` in a named script world, `WebKitUserScript`s, `GdkEvent`s to the view, `webkit_web_view_get_snapshot` |
//! | `stub` | other Unix (BSDs) | "not supported" |
//!
//! Callers use the free functions below; they dispatch to [`Current`]. Every
//! function reaches the platform view through `with_webview` (the UI thread)
//! and answers through a oneshot, so async callers never block the UI.
//!
//! Hidden-tab scheduling (`keep_active`, #162): WebKit pauses or slows timers,
//! `requestAnimationFrame` and animations of a view it thinks nobody sees.
//! macOS sets `WKPreferences.inactiveSchedulingPolicy = .none` (macOS 14+);
//! WebView2 sends `Emulation.setFocusEmulationEnabled` and
//! `Page.setWebLifecycleState active`; WebKitGTK has no such API, and says so.
//!
//! Video recording is not part of the engine: `video.rs` encodes MP4 on macOS
//! and every other OS keeps the animated-PNG fallback.

// Product names (WebKit, WebView2, WebKitGTK) are prose here.
#![allow(clippy::doc_markdown)]

use std::future::Future;
use std::time::Duration;

use astral_mcp::input::{NativeInput, NativeReport};

use crate::commands::browser_site_data::SiteDataKind;

#[cfg(target_os = "macos")]
pub mod mac;

#[cfg(windows)]
pub mod cdp;

#[cfg(target_os = "linux")]
pub mod gtk;

#[cfg(not(any(target_os = "macos", windows, target_os = "linux")))]
pub mod stub;

/// Which JS world a call runs in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum World {
    /// The page's own world (only for the capture script).
    Page,
    /// `astral_mcp::scripts::ISOLATED_WORLD`: Developer mode's world, where the
    /// MCP `evaluate` tool also runs. Nothing that touches a password may run
    /// here: use [`World::Passwords`].
    Isolated,
    /// [`PASSWORDS_WORLD`]: a world only the password manager's own scripts
    /// run in (capture, fill, read, probe). No agent tool ever runs code there.
    Passwords,
}

/// The name of [`World::Passwords`].
pub const PASSWORDS_WORLD: &str = "astral-passwords";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum History {
    Back,
    Forward,
    Reload,
}

/// Does this build drive tab pages (Developer mode tools, the DevTools
/// drawer's capture, trusted input)?
pub const PLATFORM_SUPPORTED: bool = cfg!(any(target_os = "macos", windows, target_os = "linux"));

/// [`PLATFORM_SUPPORTED`], and on Linux also a WebKitGTK new enough to run
/// the engine (2.40, checked at run time: see `gtk.rs`).
#[must_use]
pub fn platform_supported() -> bool {
    #[cfg(target_os = "linux")]
    {
        gtk::supported_at_runtime()
    }
    #[cfg(not(target_os = "linux"))]
    {
        PLATFORM_SUPPORTED
    }
}

/// What every backend provides. Associated functions rather than methods: a
/// backend is a set of calls on the platform view, with no state of its own
/// that callers hold.
///
/// Every function fails with a message for the agent or the user: the view
/// unreachable, a timeout, the engine's or the page's error, or "not
/// supported" on a platform without an engine.
#[allow(clippy::missing_errors_doc)] // one shared `# Errors`, above
pub trait Engine {
    /// Run a function body in a tab. Arguments become local variables of the
    /// body; the body returns a string (or nothing).
    fn call_js(
        webview: &tauri::Webview,
        world: World,
        body: String,
        args: Vec<(&'static str, String)>,
        timeout: Duration,
    ) -> impl Future<Output = Result<Option<String>, String>> + Send;

    /// Install the capture (page world) and agent (isolated world) scripts
    /// for every later document, replacing any earlier copy of ours.
    fn install(webview: &tauri::Webview, capture: &str, agent: &str) -> Result<(), String>;

    /// Remove our scripts, leaving everyone else's.
    fn uninstall(webview: &tauri::Webview) -> Result<(), String>;

    /// The page title.
    fn title(webview: &tauri::Webview) -> impl Future<Output = Result<String, String>> + Send;

    /// Back / forward / reload.
    fn history(webview: &tauri::Webview, h: History) -> impl Future<Output = Result<(), String>> + Send;

    /// The engine's URL for the tab (not the page's claim) and whether it is
    /// loading.
    fn page_state(webview: &tauri::Webview) -> impl Future<Output = Result<(String, bool), String>> + Send;

    /// Trusted input (`isTrusted === true` in the page).
    fn native_input(webview: &tauri::Webview, input: NativeInput) -> impl Future<Output = Result<NativeReport, String>> + Send;

    /// PNG of the viewport, or `full_height` CSS px from the top.
    fn snapshot(webview: &tauri::Webview, full_height: Option<f64>) -> impl Future<Output = Result<Vec<u8>, String>> + Send;

    /// PNG of `region` (viewport CSS px, past the viewport allowed like
    /// `full_height`), at `scale` output pixels per CSS pixel. The caller has
    /// range-checked both (`astral_mcp::shots`).
    fn snapshot_region(webview: &tauri::Webview, region: astral_mcp::shots::Region, scale: f64) -> impl Future<Output = Result<Vec<u8>, String>> + Send;

    /// Reload bypassing the cache.
    fn hard_reload(webview: &tauri::Webview) -> impl Future<Output = Result<(), String>> + Send;

    /// Keep the tab rendering as if it were visible while an agent drives it
    /// (`on`), or give it back its normal scheduling (`!on`): timers,
    /// `requestAnimationFrame` and animations of a tab nobody looks at are not
    /// throttled or paused. Best effort: a backend or OS version that cannot
    /// says so and the caller carries on.
    fn keep_active(webview: &tauri::Webview, on: bool) -> impl Future<Output = Result<(), String>> + Send;

    /// Remove `kinds` of site data for `host` from the tab's own store;
    /// returns what was cleared (records, origins or cookie domains).
    fn clear_site_data(webview: &tauri::Webview, host: String, kinds: Vec<SiteDataKind>) -> impl Future<Output = Result<Vec<String>, String>> + Send;
}

/// The backend of this build.
#[cfg(target_os = "macos")]
pub type Current = mac::Mac;
#[cfg(windows)]
pub type Current = cdp::Cdp;
#[cfg(target_os = "linux")]
pub type Current = gtk::Gtk;
#[cfg(not(any(target_os = "macos", windows, target_os = "linux")))]
pub type Current = stub::Stub;

/// See [`Engine::call_js`].
///
/// # Errors
///
/// The engine or JS error, a timeout, or "not supported" on this platform.
pub async fn call_js(
    webview: &tauri::Webview,
    world: World,
    body: String,
    args: Vec<(&'static str, String)>,
    timeout: Duration,
) -> Result<Option<String>, String> {
    Current::call_js(webview, world, body, args, timeout).await
}

/// See [`Engine::install`].
///
/// # Errors
///
/// When the webview cannot be reached, or on an unsupported platform.
pub fn install(webview: &tauri::Webview, capture: &str, agent: &str) -> Result<(), String> {
    Current::install(webview, capture, agent)
}

/// See [`Engine::uninstall`].
///
/// # Errors
///
/// When the webview cannot be reached, or on an unsupported platform.
pub fn uninstall(webview: &tauri::Webview) -> Result<(), String> {
    Current::uninstall(webview)
}

/// See [`Engine::title`].
///
/// # Errors
///
/// When the webview cannot be reached, or on an unsupported platform.
pub async fn title(webview: &tauri::Webview) -> Result<String, String> {
    Current::title(webview).await
}

/// See [`Engine::history`].
///
/// # Errors
///
/// When there is nowhere to go, the webview cannot be reached, or on an
/// unsupported platform.
pub async fn history(webview: &tauri::Webview, h: History) -> Result<(), String> {
    Current::history(webview, h).await
}

/// See [`Engine::page_state`].
///
/// # Errors
///
/// When the webview cannot be reached, or on an unsupported platform.
pub async fn page_state(webview: &tauri::Webview) -> Result<(String, bool), String> {
    Current::page_state(webview).await
}

/// See [`Engine::native_input`].
///
/// # Errors
///
/// When the view is not in a window, the point is outside it, or on an
/// unsupported platform.
pub async fn native_input(webview: &tauri::Webview, input: NativeInput) -> Result<NativeReport, String> {
    Current::native_input(webview, input).await
}

/// See [`Engine::snapshot`].
///
/// # Errors
///
/// When the engine cannot render or encode it, or on an unsupported platform.
pub async fn snapshot(webview: &tauri::Webview, full_height: Option<f64>) -> Result<Vec<u8>, String> {
    Current::snapshot(webview, full_height).await
}

/// See [`Engine::snapshot_region`].
///
/// # Errors
///
/// When the engine cannot render or encode it, or on an unsupported platform.
pub async fn snapshot_region(webview: &tauri::Webview, region: astral_mcp::shots::Region, scale: f64) -> Result<Vec<u8>, String> {
    Current::snapshot_region(webview, region, scale).await
}

/// See [`Engine::hard_reload`].
///
/// # Errors
///
/// Nothing loaded to reload, the tab unreachable, or an unsupported platform.
pub async fn hard_reload(webview: &tauri::Webview) -> Result<(), String> {
    Current::hard_reload(webview).await
}

/// See [`Engine::clear_site_data`].
///
/// # Errors
///
/// The engine not answering, or an unsupported platform.
pub async fn clear_site_data(webview: &tauri::Webview, host: String, kinds: Vec<SiteDataKind>) -> Result<Vec<String>, String> {
    Current::clear_site_data(webview, host, kinds).await
}

/// See [`Engine::keep_active`].
///
/// # Errors
///
/// When this OS or engine cannot, or the webview cannot be reached.
pub async fn keep_active(webview: &tauri::Webview, on: bool) -> Result<(), String> {
    Current::keep_active(webview, on).await
}

/// Drop the engine's per-tab bookkeeping for a closed webview. Only the
/// WebView2 backend keeps any (`cdp::TABS`); the others have nothing to drop.
pub fn forget(label: &str) {
    #[cfg(windows)]
    cdp::forget(label);
    #[cfg(not(windows))]
    let _ = label;
}

/// Sort then remove duplicates (`Vec::dedup` alone only drops *adjacent* ones).
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn sorted_unique<T: Ord>(mut v: Vec<T>) -> Vec<T> {
    v.sort();
    v.dedup();
    v
}

/// Whether the host a caller asked to clear is the host the tab is on.
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn host_matches_tab(asked: &str, tab_host: Option<&str>) -> bool {
    tab_host.is_some_and(|h| h.eq_ignore_ascii_case(asked.trim_end_matches('.')))
}

#[cfg(test)]
mod helper_tests {
    use super::*;

    #[test]
    fn sorted_unique_drops_non_adjacent_duplicates() {
        assert_eq!(sorted_unique(vec!["b", "a", "b", "a"]), vec!["a", "b"]);
    }

    #[test]
    fn host_must_match_the_tab() {
        assert!(host_matches_tab("Example.com", Some("example.com")));
        assert!(host_matches_tab("example.com.", Some("example.com")));
        assert!(!host_matches_tab("evil.com", Some("example.com")));
        assert!(!host_matches_tab("example.com", None));
    }
}
