//! The Windows engine: a tab's WebView2 driven over the Chrome DevTools
//! Protocol.
//!
//! WebView2 exposes CDP on the live view itself —
//! `ICoreWebView2::CallDevToolsProtocolMethod` for commands and
//! `GetDevToolsProtocolEventReceiver` for events — so no port is opened and no
//! remote-debugging flag is set. This file is only that transport
//! ([`WebView2`], a `astral_mcp::cdp::Channel`) plus per-tab bookkeeping;
//! everything the protocol does (isolated world, scripts, history,
//! screenshots, trusted input) is `astral_mcp::cdp::Session`, shared with the
//! external-Chrome backend to come and unit-tested on every OS.
//!
//! ## Differences from macOS
//!
//! * **Site data** is cleared per *origin* (`Storage.clearDataForOrigin`)
//!   plus every cookie the browser would send to the host
//!   (`Network.getCookies` → `deleteCookies`), not per registrable-domain
//!   record as WebKit does. A tab's profile is its own WebView2 user data
//!   folder, so a clear never reaches another profile.
//! * **Native input** goes through `Input.dispatch*Event`, which is trusted
//!   input to the page and needs neither focus nor a visible window. The
//!   report's `appActive`/`windowKey`/`onScreen` come from Tauri's window.
//! * **Video** stays the animated-PNG fallback (`video.rs` is macOS-only).

// Product names (WebView2, WebKit) are prose here.
#![allow(clippy::doc_markdown)]

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock, Mutex, PoisonError};
use std::time::Duration;

use astral_mcp::cdp::{self, Channel, Session, SessionState};
use astral_mcp::input::{NativeInput, NativeReport};
use serde_json::Value;
use tauri::Manager;
use webview2_com::{take_pwstr, CallDevToolsProtocolMethodCompletedHandler, DevToolsProtocolEventReceivedEventHandler};
use windows_core::{HSTRING, PWSTR};

use super::{History, World};
use crate::commands::browser_site_data::SiteDataKind;

type Reply = Arc<Mutex<Option<tokio::sync::oneshot::Sender<Result<Value, String>>>>>;

fn reply(r: &Reply, v: Result<Value, String>) {
    if let Some(tx) = r.lock().ok().and_then(|mut g| g.take()) {
        let _ = tx.send(v);
    }
}

/// CDP over one tab's WebView2.
#[derive(Clone)]
pub struct WebView2(tauri::Webview);

impl Channel for WebView2 {
    async fn call(&self, method: &str, params: Value) -> Result<Value, String> {
        let (tx, rx) = tokio::sync::oneshot::channel();
        let tx: Reply = Arc::new(Mutex::new(Some(tx)));
        let tx_main = Arc::clone(&tx);
        let (method, params) = (HSTRING::from(method), HSTRING::from(params.to_string()));
        self.0
            .with_webview(move |platform| {
                // Runs on the UI thread, where every ICoreWebView2 call must
                // be made and where the completion handler is invoked.
                let tx_done = Arc::clone(&tx_main);
                let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |result: windows_core::Result<()>, json: String| {
                    let v = match result {
                        Ok(()) => serde_json::from_str::<Value>(&json).map_err(|e| format!("WebView2 returned malformed JSON: {e}")),
                        Err(_) => Err(cdp::protocol_error_text(&json)),
                    };
                    reply(&tx_done, v);
                    Ok(())
                }));
                // SAFETY: COM calls on the UI thread (inside `with_webview`)
                // on the controller wry owns for as long as the webview
                // exists; the strings and the handler outlive the call (the
                // handler is AddRef'd by WebView2 until it is invoked).
                let sent = unsafe { platform.controller().CoreWebView2().and_then(|core| core.CallDevToolsProtocolMethod(&method, &params, &handler)) };
                if let Err(e) = sent {
                    reply(&tx_main, Err(format!("WebView2 refused the DevTools call: {e}")));
                }
            })
            .map_err(|e| format!("could not reach the tab: {e}"))?;
        rx.await.map_err(|_| "the tab went away".to_owned())?
    }
}

/// What we keep per tab between calls.
#[derive(Default)]
struct Tab {
    state: Arc<SessionState>,
    /// Serialises install/uninstall, which are several protocol calls each.
    scripts: tokio::sync::Mutex<()>,
    /// The `Page.frameNavigated` receiver is registered.
    subscribed: AtomicBool,
}

static TABS: LazyLock<Mutex<HashMap<String, Arc<Tab>>>> = LazyLock::new(Mutex::default);

/// The tab's bookkeeping; entries of webviews that no longer exist are
/// dropped on the way.
fn tab(webview: &tauri::Webview) -> Arc<Tab> {
    let live = webview.app_handle().webviews();
    let mut tabs = TABS.lock().unwrap_or_else(PoisonError::into_inner);
    tabs.retain(|label, _| live.contains_key(label));
    Arc::clone(tabs.entry(webview.label().to_owned()).or_default())
}

/// Drop a closed webview's entry (called from `browser_tab_close`).
pub fn forget(label: &str) {
    TABS.lock().unwrap_or_else(PoisonError::into_inner).remove(label);
}

/// Forward `Page.frameNavigated` to the session state, so a navigation drops
/// the cached isolated-world context before the next call trips over it.
fn subscribe(webview: &tauri::Webview, state: Arc<SessionState>) -> Result<(), String> {
    const EVENT: &str = "Page.frameNavigated";
    webview
        .with_webview(move |platform| {
            let handler = DevToolsProtocolEventReceivedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let mut json = PWSTR::null();
                // SAFETY: an out-parameter WebView2 fills with a
                // CoTaskMemAlloc'd string, which `take_pwstr` copies and frees.
                if unsafe { args.ParameterObjectAsJson(&raw mut json) }.is_ok() {
                    if let Ok(params) = serde_json::from_str::<Value>(&take_pwstr(json)) {
                        state.on_event(EVENT, &params);
                    }
                }
                Ok(())
            }));
            let mut token = 0i64;
            // SAFETY: UI thread (inside `with_webview`); the receiver and the
            // handler are AddRef'd by WebView2 for as long as the view lives.
            let added = unsafe {
                platform
                    .controller()
                    .CoreWebView2()
                    .and_then(|core| core.GetDevToolsProtocolEventReceiver(&HSTRING::from(EVENT)))
                    .and_then(|rx| rx.add_DevToolsProtocolEventReceived(&handler, &raw mut token))
            };
            if let Err(e) = added {
                tracing::debug!(error = %e, "devmcp: could not subscribe to Page.frameNavigated; stale contexts are retried instead");
            }
        })
        .map_err(|e| format!("could not reach the tab: {e}"))
}

/// A session on the tab, with `Page.enable` sent and navigation events
/// subscribed the first time.
async fn session(webview: &tauri::Webview) -> Result<(Session<WebView2>, Arc<Tab>), String> {
    let t = tab(webview);
    let s = Session::new(WebView2(webview.clone()), Arc::clone(&t.state));
    if !t.subscribed.swap(true, Ordering::AcqRel) && subscribe(webview, Arc::clone(&t.state)).is_err() {
        t.subscribed.store(false, Ordering::Release);
    }
    s.ensure_page_enabled().await?;
    Ok((s, t))
}

async fn within<T>(timeout: Duration, f: impl std::future::Future<Output = Result<T, String>>) -> Result<T, String> {
    tokio::time::timeout(timeout, f).await.unwrap_or_else(|_| Err(format!("the page did not answer within {} s", timeout.as_secs())))
}

fn world(w: World) -> Result<cdp::World, String> {
    match w {
        World::Page => Ok(cdp::World::Page),
        World::Isolated => Ok(cdp::World::Isolated),
        // The password manager does not run on WebView2 yet; never fall back to
        // Developer mode's world for it.
        World::Passwords => Err("the password manager's script world is not available on this platform yet".into()),
    }
}

/// What Tauri knows about the tab's window, for the native-input report.
fn report(webview: &tauri::Webview) -> NativeReport {
    let window = webview.window();
    let app_active = webview.app_handle().windows().values().any(|w| w.is_focused().unwrap_or(false));
    let visible = window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(true);
    // Hidden panels are parked far off-screen (see `list_tabs`).
    let parked = webview.position().is_ok_and(|p| p.x <= -50_000 || p.y <= -50_000);
    NativeReport { app_active, window_key: window.is_focused().unwrap_or(false), on_screen: visible && !parked }
}

/// [`super::Engine`] on WebView2.
pub struct Cdp;

impl super::Engine for Cdp {
    async fn call_js(webview: &tauri::Webview, w: World, body: String, args: Vec<(&'static str, String)>, timeout: Duration) -> Result<Option<String>, String> {
        within(timeout, async {
            let (s, _) = session(webview).await?;
            s.call_function(world(w)?, &body, &args).await
        })
        .await
    }

    fn install(webview: &tauri::Webview, capture: &str, agent: &str) -> Result<(), String> {
        // Fire and forget, as on macOS; the per-tab lock keeps a later
        // install/uninstall from interleaving with this one.
        let (wv, capture, agent) = (webview.clone(), capture.to_owned(), agent.to_owned());
        tauri::async_runtime::spawn(async move {
            let r = within(Duration::from_secs(10), async {
                let (s, t) = session(&wv).await?;
                let _guard = t.scripts.lock().await;
                s.install(&capture, &agent).await
            })
            .await;
            if let Err(e) = r {
                tracing::warn!(tab = %wv.label(), error = %e, "devmcp: CDP install failed");
            }
        });
        Ok(())
    }

    fn uninstall(webview: &tauri::Webview) -> Result<(), String> {
        let wv = webview.clone();
        tauri::async_runtime::spawn(async move {
            let r = within(Duration::from_secs(10), async {
                let (s, t) = session(&wv).await?;
                let _guard = t.scripts.lock().await;
                s.uninstall().await
            })
            .await;
            if let Err(e) = r {
                tracing::debug!(tab = %wv.label(), error = %e, "devmcp: CDP uninstall failed");
            }
        });
        Ok(())
    }

    async fn title(webview: &tauri::Webview) -> Result<String, String> {
        within(Duration::from_secs(2), async { session(webview).await?.0.title().await }).await
    }

    async fn history(webview: &tauri::Webview, h: History) -> Result<(), String> {
        let h = match h {
            History::Back => cdp::History::Back,
            History::Forward => cdp::History::Forward,
            History::Reload => cdp::History::Reload,
        };
        within(Duration::from_secs(2), async { session(webview).await?.0.history(h).await }).await
    }

    async fn page_state(webview: &tauri::Webview) -> Result<(String, bool), String> {
        within(Duration::from_secs(2), async { session(webview).await?.0.page_state().await }).await
    }

    async fn native_input(webview: &tauri::Webview, input: NativeInput) -> Result<NativeReport, String> {
        within(Duration::from_secs(20), async {
            let (s, _) = session(webview).await?;
            match &input {
                NativeInput::Click { x, y, count } => s.click(*x, *y, *count).await?,
                NativeInput::Keys(strokes) => s.keys(strokes).await?,
            }
            Ok(report(webview))
        })
        .await
    }

    async fn snapshot(webview: &tauri::Webview, full_height: Option<f64>) -> Result<Vec<u8>, String> {
        within(Duration::from_secs(15), async { session(webview).await?.0.screenshot(full_height).await }).await
    }

    async fn snapshot_region(webview: &tauri::Webview, region: astral_mcp::shots::Region, scale: f64) -> Result<Vec<u8>, String> {
        within(Duration::from_secs(15), async { session(webview).await?.0.screenshot_region(region, scale).await }).await
    }

    async fn hard_reload(webview: &tauri::Webview) -> Result<(), String> {
        within(Duration::from_secs(3), async { session(webview).await?.0.hard_reload().await }).await
    }

    async fn keep_active(webview: &tauri::Webview, on: bool) -> Result<(), String> {
        within(Duration::from_secs(3), async { session(webview).await?.0.keep_active(on).await }).await
    }

    async fn clear_site_data(webview: &tauri::Webview, host: String, kinds: Vec<SiteDataKind>) -> Result<Vec<String>, String> {
        let url = crate::webview_url::current_url(webview).ok_or_else(|| "could not read the tab's URL".to_owned())?;
        // The storage origin comes from the tab, so `host` must be the tab's
        // own: a mismatch would clear one site's storage and another's cookies.
        if !super::host_matches_tab(&host, url.host_str()) {
            return Err(format!("the tab is on {}, not {host}", url.host_str().unwrap_or("no host")));
        }
        let origin = url.origin().ascii_serialization();
        within(Duration::from_secs(20), async {
            let (s, _) = session(webview).await?;
            let mut cleared: Vec<String> = Vec::new();
            let all = kinds.contains(&SiteDataKind::All);
            let types: Vec<&str> = super::sorted_unique(kinds.iter().flat_map(|k| k.cdp_storage_types().iter().copied()).collect());
            if !types.is_empty() {
                s.clear_origin(&origin, &types).await?;
                cleared.push(origin.clone());
            }
            if all || kinds.contains(&SiteDataKind::Cookies) {
                for d in s.delete_cookies_for(&[format!("https://{host}/"), format!("http://{host}/")]).await? {
                    if !cleared.contains(&d) {
                        cleared.push(d);
                    }
                }
            }
            if all || kinds.contains(&SiteDataKind::SessionStorage) {
                // Per tab, not per origin: cleared in the page (the isolated
                // world shares the document's storage).
                s.call_function(cdp::World::Isolated, "try { sessionStorage.clear(); } catch (_) {} return null;", &[]).await?;
                if !cleared.contains(&origin) {
                    cleared.push(origin.clone());
                }
            }
            Ok(cleared)
        })
        .await
    }
}
