//! Browser tabs — open URLs as native Tauri WebviewWindows.
//!
//! Each tab is a real WebView (WKWebView/WebView2/WebKitGTK) with browser
//! User-Agent, full cookie/storage support, and proper navigation.

use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

static TAB_COUNTER: AtomicU64 = AtomicU64::new(1);

const CHROME_UA: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) \
    AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct TabInfo {
    pub label: String,
    pub url: String,
    pub title: Option<String>,
    pub created_at: i64,
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn normalize_url(input: &str) -> Result<tauri::Url, String> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Err("URL is empty".into());
    }
    let candidate = if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        trimmed.to_string()
    } else if trimmed.contains('.') && !trimmed.contains(' ') {
        // Looks like a bare domain — prepend https
        format!("https://{trimmed}")
    } else {
        // Treat as a search query
        format!(
            "https://www.google.com/search?q={}",
            urlencoding::encode(trimmed)
        )
    };
    tauri::Url::parse(&candidate).map_err(|e| format!("Invalid URL: {e}"))
}

/// Open a new native browser tab for the given URL (or bare domain / search
/// query). Returns [`TabInfo`] with the window label so the frontend can
/// track and close the tab later.
#[tauri::command]
pub async fn browser_open_tab(app: AppHandle, url: String) -> Result<TabInfo, String> {
    let parsed = normalize_url(&url)?;
    let n = TAB_COUNTER.fetch_add(1, Ordering::Relaxed);
    let label = format!("astral-tab-{n}");

    let title = parsed.host_str().unwrap_or("New Tab").to_string();

    WebviewWindowBuilder::new(&app, &label, WebviewUrl::External(parsed.clone()))
        .user_agent(CHROME_UA)
        .title(&title)
        .inner_size(1200.0, 800.0)
        .min_inner_size(600.0, 400.0)
        .resizable(true)
        .focused(true)
        .build()
        .map_err(|e| format!("Failed to create webview window: {e}"))?;

    Ok(TabInfo {
        label,
        url: parsed.to_string(),
        title: Some(title),
        created_at: now_ms(),
    })
}

/// Close the tab identified by `label`. No-ops silently when the label does
/// not exist (e.g. user already closed it manually).
#[tauri::command]
pub async fn browser_close_tab(app: AppHandle, label: String) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(&label) {
        window
            .close()
            .map_err(|e| format!("Failed to close: {e}"))?;
    }
    Ok(())
}

/// Bring the tab identified by `label` to the foreground.
#[tauri::command]
pub async fn browser_focus_tab(app: AppHandle, label: String) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(&label) {
        window
            .set_focus()
            .map_err(|e| format!("Failed to focus: {e}"))?;
    }
    Ok(())
}

/// Navigate an existing tab to a new URL (or bare domain / search query).
/// Returns an error when the label does not exist.
#[tauri::command]
pub async fn browser_navigate_tab(
    app: AppHandle,
    label: String,
    url: String,
) -> Result<(), String> {
    let parsed = normalize_url(&url)?;
    match app.get_webview_window(&label) {
        Some(window) => window
            .navigate(parsed)
            .map_err(|e| format!("Navigation failed: {e}")),
        None => Err(format!("Tab not found: {label}")),
    }
}

/// Return metadata for every open `astral-tab-*` window.
#[tauri::command]
pub async fn browser_list_tabs(app: AppHandle) -> Result<Vec<TabInfo>, String> {
    let mut tabs = Vec::new();
    for (label, window) in app.webview_windows() {
        if !label.starts_with("astral-tab-") {
            continue;
        }
        let url = window
            .url()
            .ok()
            .map(|u| u.to_string())
            .unwrap_or_default();
        let title = window.title().ok();
        tabs.push(TabInfo {
            label: label.clone(),
            url,
            title,
            created_at: 0,
        });
    }
    Ok(tabs)
}
