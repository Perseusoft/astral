//! Astral Browser — webviews embedded inside the main window.
//! Each tab is a child webview of the main window, positioned by the frontend.
//! Only the active tab is visible; inactive tabs are moved off-screen.

use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::{
    AppHandle, Emitter, EventTarget, LogicalPosition, LogicalSize, Manager, WebviewBuilder,
    WebviewUrl, Window,
};

// Present an honest Safari UA: the engine IS WebKit, and claiming Chrome while
// running WebKit is a classic bot-detection signal (UA vs. engine fingerprint
// mismatch) that triggers Google's "verify you're not a robot" interstitials.
const BROWSER_UA: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) \
     AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Safari/605.1.15";
const MAIN_WINDOW: &str = "main";
const TAB_PREFIX: &str = "astral-tab-";
const HIDDEN_X: f64 = -100_000.0;
const HIDDEN_Y: f64 = -100_000.0;

/// Per-tab webview registry. Maps tab_id (frontend-generated) to webview label.
fn registry() -> &'static Mutex<std::collections::HashMap<String, String>> {
    use std::sync::OnceLock;
    static REG: OnceLock<Mutex<std::collections::HashMap<String, String>>> = OnceLock::new();
    REG.get_or_init(|| Mutex::new(std::collections::HashMap::new()))
}

fn label_for(tab_id: &str) -> String {
    format!("{TAB_PREFIX}{tab_id}")
}

fn normalize_url(input: &str) -> Result<url::Url, String> {
    let trimmed = input.trim();
    let candidate = if trimmed.is_empty() {
        "https://www.google.com".to_string()
    } else if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        trimmed.to_string()
    } else if trimmed.contains('.') && !trimmed.contains(' ') {
        format!("https://{trimmed}")
    } else {
        format!(
            "https://www.google.com/search?q={}",
            urlencoding::encode(trimmed)
        )
    };
    url::Url::parse(&candidate).map_err(|e| format!("Invalid URL: {e}"))
}

// ── Payload types ─────────────────────────────────────────────────────────────

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct PageLoadedPayload {
    pub tab_id: String,
    pub url: String,
}

// ── Public Tauri commands ─────────────────────────────────────────────────────

/// Open or focus a tab. Creates the webview if it does not exist yet.
///
/// `x`, `y`, `w`, `h` are in logical pixels relative to the main window's
/// content area. The frontend is responsible for passing the correct bounds
/// (e.g. the canvas area below the topbar).
#[tauri::command]
pub async fn browser_tab_open(
    app: AppHandle,
    tab_id: String,
    url: Option<String>,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
) -> Result<(), String> {
    let target_url = normalize_url(url.as_deref().unwrap_or(""))?;
    let label = label_for(&tab_id);

    if app.get_webview(&label).is_some() {
        // Webview already exists — show it at the requested bounds and
        // optionally navigate to a new URL.
        let webview = app.get_webview(&label).unwrap();
        webview
            .set_position(LogicalPosition::new(x, y))
            .map_err(|e| format!("set_position: {e}"))?;
        webview
            .set_size(LogicalSize::new(w.max(1.0), h.max(1.0)))
            .map_err(|e| format!("set_size: {e}"))?;
        if url.is_some() {
            webview
                .navigate(target_url)
                .map_err(|e| format!("navigate: {e}"))?;
        }
        return Ok(());
    }

    // Webview does not exist — create it as a child of the main window.
    // `add_child` lives on the bare `Window`, not on `WebviewWindow`.
    let main_window: Window<tauri::Wry> = app
        .get_window(MAIN_WINDOW)
        .ok_or("Main window not found")?;

    let tab_id_for_handler = tab_id.clone();
    let app_for_handler = app.clone();

    let builder = WebviewBuilder::new(&label, WebviewUrl::External(target_url))
        .user_agent(BROWSER_UA)
        .auto_resize()
        .on_page_load(move |_webview, payload| {
            use tauri::webview::PageLoadEvent;
            if matches!(payload.event(), PageLoadEvent::Finished) {
                let url = payload.url().to_string();
                let tid = tab_id_for_handler.clone();
                let app = app_for_handler.clone();
                tauri::async_runtime::spawn(async move {
                    // Brief delay so document.title is populated by the page.
                    tokio::time::sleep(std::time::Duration::from_millis(60)).await;
                    let _ = app.emit_to(
                        EventTarget::webview(MAIN_WINDOW),
                        "browser:page-loaded",
                        PageLoadedPayload { tab_id: tid, url },
                    );
                });
            }
        });

    main_window
        .add_child(
            builder,
            LogicalPosition::new(x, y),
            LogicalSize::new(w.max(1.0), h.max(1.0)),
        )
        .map_err(|e| format!("Failed to add child webview: {e}"))?;

    registry()
        .lock()
        .unwrap()
        .insert(tab_id, label);

    Ok(())
}

/// Hide a specific tab's webview by moving it off-screen.
#[tauri::command]
pub async fn browser_tab_hide(app: AppHandle, tab_id: String) -> Result<(), String> {
    let label = label_for(&tab_id);
    if let Some(webview) = app.get_webview(&label) {
        webview
            .set_position(LogicalPosition::new(HIDDEN_X, HIDDEN_Y))
            .map_err(|e| format!("set_position: {e}"))?;
    }
    Ok(())
}

/// Hide ALL tab webviews (when the user goes back to canvas mode).
#[tauri::command]
pub async fn browser_tabs_hide_all(app: AppHandle) -> Result<(), String> {
    let labels: Vec<String> = registry().lock().unwrap().values().cloned().collect();
    for label in labels {
        if let Some(webview) = app.get_webview(&label) {
            webview
                .set_position(LogicalPosition::new(HIDDEN_X, HIDDEN_Y))
                .map_err(|e| format!("set_position: {e}"))?;
        }
    }
    Ok(())
}

/// Resize / reposition the active tab to new bounds.
///
/// Called on window resize or layout changes (e.g. sidebar open/close).
#[tauri::command]
pub async fn browser_tab_set_bounds(
    app: AppHandle,
    tab_id: String,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
) -> Result<(), String> {
    let label = label_for(&tab_id);
    if let Some(webview) = app.get_webview(&label) {
        webview
            .set_position(LogicalPosition::new(x, y))
            .map_err(|e| format!("set_position: {e}"))?;
        webview
            .set_size(LogicalSize::new(w.max(1.0), h.max(1.0)))
            .map_err(|e| format!("set_size: {e}"))?;
    }
    Ok(())
}

/// Navigate a tab's webview to a new URL.
#[tauri::command]
pub async fn browser_tab_navigate(app: AppHandle, tab_id: String, url: String) -> Result<(), String> {
    let label = label_for(&tab_id);
    let parsed = normalize_url(&url)?;
    match app.get_webview(&label) {
        Some(webview) => webview
            .navigate(parsed)
            .map_err(|e| format!("navigate: {e}")),
        None => Err(format!("Tab {tab_id} not found")),
    }
}

/// Close a tab — destroys its child webview.
#[tauri::command]
pub async fn browser_tab_close(app: AppHandle, tab_id: String) -> Result<(), String> {
    let label = label_for(&tab_id);
    if let Some(webview) = app.get_webview(&label) {
        let _ = webview.close();
    }
    registry().lock().unwrap().remove(&tab_id);
    Ok(())
}

/// Toggle DevTools on a specific tab's webview.
#[tauri::command]
pub async fn browser_tab_toggle_devtools(app: AppHandle, tab_id: String) -> Result<(), String> {
    let label = label_for(&tab_id);
    if let Some(webview) = app.get_webview(&label) {
        if webview.is_devtools_open() {
            webview.close_devtools();
        } else {
            webview.open_devtools();
        }
    }
    Ok(())
}
