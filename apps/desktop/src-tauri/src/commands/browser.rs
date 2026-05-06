//! Astral Browser — single window with two child webviews.
//!
//! Architecture:
//!   - One `Window` with label `"astral-browser"` (never a WebviewWindow).
//!   - Child webview `"astral-browser-chrome"`: local HTML chrome (tabs, URL bar).
//!   - Child webview `"astral-browser-content"`: the actual web content.
//!
//! The chrome and content webviews are stacked vertically:
//!   chrome   → y=0,          h=CHROME_HEIGHT
//!   content  → y=CHROME_HEIGHT, h=window_h - CHROME_HEIGHT
//!
//! On window resize both children are repositioned and resized accordingly.
//!
//! Legacy command aliases (`browser_open_tab`, `browser_close_tab`, …) are kept
//! so the existing TypeScript layer continues to compile during the migration.

use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, WebviewBuilder, WebviewUrl,
    Window, WindowBuilder, WindowEvent,
};

/// Chrome User-Agent — appears as Chrome 131 on macOS to external sites.
const CHROME_UA: &str =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) \
     AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const BROWSER_WINDOW_LABEL: &str = "astral-browser";
const CHROME_WEBVIEW_LABEL: &str = "astral-browser-chrome";
const CONTENT_WEBVIEW_LABEL: &str = "astral-browser-content";

/// Height (logical pixels) of the browser chrome (tabs + address bar).
const CHROME_HEIGHT: f64 = 88.0;

// ── Payload types ─────────────────────────────────────────────────────────────

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct UrlChangedPayload {
    pub url: String,
    pub title: Option<String>,
}

/// Legacy shape kept for TypeScript compatibility.
#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct TabInfo {
    pub label: String,
    pub url: String,
    pub title: Option<String>,
    pub created_at: i64,
}

// ── Internal helpers ──────────────────────────────────────────────────────────

/// Ensure the browser window exists and return it.
/// If it already exists, focus it and return early (no second construction).
fn ensure_browser_window(app: &AppHandle) -> Result<(), String> {
    // Already open — just focus.
    if let Some(w) = app.get_window(BROWSER_WINDOW_LABEL) {
        w.set_focus()
            .map_err(|e| format!("focus failed: {e}"))?;
        return Ok(());
    }

    // Build the bare Window (no webview attached yet — we use `add_child`).
    let window: Window = WindowBuilder::new(app, BROWSER_WINDOW_LABEL)
        .title("Astral Browser")
        .inner_size(1280.0, 820.0)
        .min_inner_size(640.0, 400.0)
        .resizable(true)
        .focused(true)
        .build()
        .map_err(|e| format!("window build failed: {e}"))?;

    // Measure logical size for initial child placement.
    let (logical_w, logical_h) = logical_size(&window)?;

    // ── Chrome child webview (local HTML) ────────────────────────────────────
    //
    // `WebviewUrl::App` resolves against the `frontendDist` / `devUrl` root.
    // In dev: `http://localhost:1420/browser-chrome.html`
    // In prod: `dist/browser-chrome.html` (Vite copies `public/` to `dist/`).
    let chrome_builder =
        WebviewBuilder::new(CHROME_WEBVIEW_LABEL, WebviewUrl::App("browser-chrome.html".into()))
            .auto_resize();

    window
        .add_child(
            chrome_builder,
            LogicalPosition::new(0.0, 0.0),
            LogicalSize::new(logical_w, CHROME_HEIGHT),
        )
        .map_err(|e| format!("chrome webview failed: {e}"))?;

    // ── Content child webview (external sites) ───────────────────────────────
    let google: tauri::Url = "https://www.google.com"
        .parse()
        .expect("hardcoded URL is valid");

    let content_builder = WebviewBuilder::new(
        CONTENT_WEBVIEW_LABEL,
        WebviewUrl::External(google),
    )
    .user_agent(CHROME_UA);

    window
        .add_child(
            content_builder,
            LogicalPosition::new(0.0, CHROME_HEIGHT),
            LogicalSize::new(logical_w, logical_h - CHROME_HEIGHT),
        )
        .map_err(|e| format!("content webview failed: {e}"))?;

    // ── Resize handler: keep children flush with window bounds ───────────────
    let app_h = app.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::Resized(_) = event {
            let Some(w) = app_h.get_window(BROWSER_WINDOW_LABEL) else {
                return;
            };
            let Ok((lw, lh)) = logical_size(&w) else { return };
            if let Some(c) = app_h.get_webview(CHROME_WEBVIEW_LABEL) {
                let _ = c.set_position(LogicalPosition::new(0.0_f64, 0.0_f64));
                let _ = c.set_size(LogicalSize::new(lw, CHROME_HEIGHT));
            }
            if let Some(c) = app_h.get_webview(CONTENT_WEBVIEW_LABEL) {
                let _ = c.set_position(LogicalPosition::new(0.0_f64, CHROME_HEIGHT));
                let _ = c.set_size(LogicalSize::new(lw, lh - CHROME_HEIGHT));
            }
        }
    });

    Ok(())
}

/// Convert a physical window size to logical pixels using the current scale factor.
fn logical_size(window: &Window) -> Result<(f64, f64), String> {
    let phys = window.inner_size().map_err(|e| e.to_string())?;
    let scale = window.scale_factor().map_err(|e| e.to_string())?;
    Ok((
        phys.width as f64 / scale,
        phys.height as f64 / scale,
    ))
}

fn normalize_url(input: &str) -> Result<tauri::Url, String> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Err("URL is empty".into());
    }
    let candidate = if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        trimmed.to_string()
    } else if trimmed.contains('.') && !trimmed.contains(' ') {
        format!("https://{trimmed}")
    } else {
        format!(
            "https://www.google.com/search?q={}",
            urlencoding::encode(trimmed)
        )
    };
    tauri::Url::parse(&candidate).map_err(|e| format!("Invalid URL: {e}"))
}

// ── Public Tauri commands ─────────────────────────────────────────────────────

/// Open the Astral Browser window (or focus it if already open).
/// The chrome webview will open Google by default.
#[tauri::command]
pub async fn browser_open(app: AppHandle) -> Result<(), String> {
    ensure_browser_window(&app)
}

/// Navigate the content webview to the given URL.
#[tauri::command]
pub async fn browser_content_navigate(app: AppHandle, url: String) -> Result<(), String> {
    ensure_browser_window(&app)?;
    let parsed = normalize_url(&url)?;
    match app.get_webview(CONTENT_WEBVIEW_LABEL) {
        Some(content) => content
            .navigate(parsed)
            .map_err(|e| format!("navigate failed: {e}")),
        None => Err("content webview not found".into()),
    }
}

/// Reload the content webview.
#[tauri::command]
pub async fn browser_content_reload(app: AppHandle) -> Result<(), String> {
    if let Some(c) = app.get_webview(CONTENT_WEBVIEW_LABEL) {
        c.eval("location.reload()").map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Navigate back in the content webview's history.
#[tauri::command]
pub async fn browser_content_back(app: AppHandle) -> Result<(), String> {
    if let Some(c) = app.get_webview(CONTENT_WEBVIEW_LABEL) {
        c.eval("history.back()").map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Navigate forward in the content webview's history.
#[tauri::command]
pub async fn browser_content_forward(app: AppHandle) -> Result<(), String> {
    if let Some(c) = app.get_webview(CONTENT_WEBVIEW_LABEL) {
        c.eval("history.forward()").map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Close the browser window entirely (triggered when all tabs are closed).
#[tauri::command]
pub async fn browser_window_close(app: AppHandle) -> Result<(), String> {
    if let Some(w) = app.get_window(BROWSER_WINDOW_LABEL) {
        w.close().map_err(|e| format!("close failed: {e}"))?;
    }
    Ok(())
}

/// Emit a `browser:new-tab` event to the chrome webview so it adds a new tab.
/// Called by the shell when the user presses Cmd+T.
#[tauri::command]
pub async fn browser_request_new_tab(app: AppHandle) -> Result<(), String> {
    ensure_browser_window(&app)?;
    // Emit to the specific chrome webview label so only that webview receives it.
    app.emit_to(CHROME_WEBVIEW_LABEL, "browser:new-tab", ())
        .map_err(|e| format!("emit failed: {e}"))?;
    Ok(())
}

// ── Legacy command aliases ────────────────────────────────────────────────────
//
// The TypeScript layer still calls these.  They forward to the new architecture
// so there are no breaking changes during the transition.

#[tauri::command]
pub async fn browser_open_tab(app: AppHandle, url: String) -> Result<TabInfo, String> {
    ensure_browser_window(&app)?;
    browser_content_navigate(app.clone(), url.clone()).await?;
    Ok(TabInfo {
        label: BROWSER_WINDOW_LABEL.to_string(),
        url,
        title: None,
        created_at: 0,
    })
}

#[tauri::command]
pub async fn browser_close_tab(app: AppHandle, _label: String) -> Result<(), String> {
    browser_window_close(app).await
}

#[tauri::command]
pub async fn browser_focus_tab(app: AppHandle, _label: String) -> Result<(), String> {
    if let Some(w) = app.get_window(BROWSER_WINDOW_LABEL) {
        w.set_focus().map_err(|e| format!("focus failed: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
pub async fn browser_navigate_tab(
    app: AppHandle,
    _label: String,
    url: String,
) -> Result<(), String> {
    browser_content_navigate(app, url).await
}

#[tauri::command]
pub async fn browser_list_tabs(app: AppHandle) -> Result<Vec<TabInfo>, String> {
    if app.get_window(BROWSER_WINDOW_LABEL).is_some() {
        Ok(vec![TabInfo {
            label: BROWSER_WINDOW_LABEL.to_string(),
            url: String::new(),
            title: Some("Astral Browser".into()),
            created_at: 0,
        }])
    } else {
        Ok(vec![])
    }
}
