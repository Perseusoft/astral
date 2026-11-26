//! Local browsing history over IPC (issue #132). The store, the filters and the
//! ranking are in `src/history/mod.rs`.
//!
//! Main window only: every command re-checks the caller's label. Errors are
//! strings prefixed `history: `. **Nothing here is reachable by an agent**: no
//! MCP tool and no `astral-mcp` path reads the history, and nothing is sent
//! over the network.
//!
//! TypeScript contract (camelCase):
//!
//! ```text
//! history_query({ text, limit? })   -> { url, title, visitCount, lastVisitMs, source: 'history' | 'bookmark' }[]
//!                                      empty text -> []; limit default 6, max 20; local bookmarks merged, deduped by url
//! history_note_typed({ url })       -> void   the user submitted this URL from an address bar; counted as typed
//!                                      if the page loads within ~30 s (a URL that never loads creates no row)
//! history_remove({ url })           -> void
//! history_clear()                   -> void   deletes every row and vacuums
//! history_enabled_get()             -> boolean   default true
//! history_enabled_set({ enabled })  -> void   off keeps existing rows, stops recording
//! ```
//!
//! Visits are recorded from Rust, on `PageLoadEvent::Finished` of a browser
//! panel ([`on_page_finished`]), never from TypeScript.

#![allow(clippy::missing_errors_doc)] // errors are listed once, above
#![allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values

use std::sync::OnceLock;
use std::time::{Duration, Instant};

use tokio::sync::OnceCell;

use super::browser::MAIN_WINDOW;
use crate::history::{self, BookmarkHit, HistoryStore, Suggestion, TypedPending};

static STORE: OnceCell<HistoryStore> = OnceCell::const_new();
static PENDING: OnceLock<TypedPending> = OnceLock::new();

fn pending() -> &'static TypedPending {
    PENDING.get_or_init(TypedPending::default)
}

fn e(err: history::HistoryError) -> String {
    tracing::warn!(error = %err, "history: storage error");
    "history: storage error".into()
}

async fn store() -> Result<&'static HistoryStore, String> {
    STORE
        .get_or_try_init(|| async {
            let path = dirs::data_dir()
                .map(|d| d.join("astral").join("history.sqlite"))
                .ok_or_else(|| history::HistoryError::Io("no data directory".into()))?;
            HistoryStore::open(&path).await
        })
        .await
        .map_err(e)
}

fn main_only(webview: &tauri::Webview) -> Result<(), String> {
    if webview.label() == MAIN_WINDOW {
        Ok(())
    } else {
        Err("history: only available to Astral's main window".into())
    }
}

#[tauri::command]
pub async fn history_query(webview: tauri::Webview, text: String, limit: Option<usize>) -> Result<Vec<Suggestion>, String> {
    main_only(&webview)?;
    if text.trim().is_empty() {
        return Ok(Vec::new());
    }
    let limit = history::clamp_limit(limit);
    let now = history::now_ms();
    let hist = store().await?.query(&text, history::MAX_LIMIT, now).await.map_err(e)?;
    let bookmarks = match super::bookmarks::shared_store().await {
        Ok(b) => match b.search(&text, Some(history::MAX_LIMIT)).await {
            Ok(found) => found
                .into_iter()
                .filter_map(|b| b.url.map(|url| BookmarkHit { url, title: b.title }))
                .collect(),
            Err(_) => Vec::new(),
        },
        Err(_) => Vec::new(),
    };
    Ok(history::merge_bookmarks(hist, &bookmarks, limit))
}

#[tauri::command]
pub async fn history_note_typed(webview: tauri::Webview, url: String) -> Result<(), String> {
    main_only(&webview)?;
    pending().note(&url, Instant::now());
    Ok(())
}

#[tauri::command]
pub async fn history_remove(webview: tauri::Webview, url: String) -> Result<(), String> {
    main_only(&webview)?;
    store().await?.remove(&url).await.map_err(e)
}

#[tauri::command]
pub async fn history_clear(webview: tauri::Webview) -> Result<(), String> {
    main_only(&webview)?;
    pending().clear();
    store().await?.clear().await.map_err(e)
}

#[tauri::command]
pub async fn history_enabled_get(webview: tauri::Webview) -> Result<bool, String> {
    main_only(&webview)?;
    store().await?.enabled().await.map_err(e)
}

#[tauri::command]
pub async fn history_enabled_set(webview: tauri::Webview, enabled: bool) -> Result<(), String> {
    main_only(&webview)?;
    if !enabled {
        pending().clear();
    }
    store().await?.set_enabled(enabled).await.map_err(e)
}

/// Whether a panel's visits may be recorded: a normal user tab on the default
/// profile. Never a private (ephemeral) one, a project profile, a tab Astral's
/// chat or an MCP agent opened (`panel-chat-*`, `panel-mcp-*`), or one Rust has
/// no profile record of.
fn recordable_tab(tab_id: &str) -> bool {
    !tab_id.starts_with("panel-chat-")
        && !tab_id.starts_with("panel-mcp-")
        && super::browser_profile::known_profile_of(tab_id) == Some(astral_mcp::server::TabProfile::Default)
}

/// A page finished loading in a browser panel: record the visit. Called from
/// `browser_tab_open`'s `on_page_load`. Errors are logged, never surfaced: a
/// history failure must not disturb browsing.
pub fn on_page_finished(wv: tauri::Webview, tab_id: String, url: String) {
    if !recordable_tab(&tab_id) || history::sanitize_url(&url).is_none() {
        return;
    }
    tauri::async_runtime::spawn(async move {
        // Brief delay so document.title is populated by the page.
        tokio::time::sleep(Duration::from_millis(60)).await;
        let Ok(store) = store().await else { return };
        if !store.enabled().await.unwrap_or(false) || !recordable_tab(&tab_id) {
            return;
        }
        let title = crate::devmcp::engine::title(&wv).await.unwrap_or_default();
        let typed = history::sanitize_url(&url).is_some_and(|(u, _)| pending().take(&u, Instant::now()));
        if let Err(err) = store.record_visit(&url, &title, typed, history::now_ms()).await {
            tracing::warn!(error = %err, "history: could not record a visit");
        }
    });
}
