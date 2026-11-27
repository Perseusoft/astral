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
//! history_recent({ limit? })        -> same shape as history_query; the top pages by frecency, one row per url,
//!                                      history only (no bookmarks); limit default 10, max 20; [] when "Save history" is off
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

/// Default `history_recent` limit.
const RECENT_DEFAULT_LIMIT: usize = 10;

static STORE: OnceCell<HistoryStore> = OnceCell::const_new();
static PENDING: OnceLock<TypedPending> = OnceLock::new();
static FLOOD: OnceLock<history::FloodGuard> = OnceLock::new();

fn flood() -> &'static history::FloodGuard {
    FLOOD.get_or_init(history::FloodGuard::default)
}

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

/// Recent and frequent pages, for an address bar focused with no text.
#[tauri::command]
pub async fn history_recent(webview: tauri::Webview, limit: Option<usize>) -> Result<Vec<Suggestion>, String> {
    main_only(&webview)?;
    let limit = history::clamp_limit(Some(limit.unwrap_or(RECENT_DEFAULT_LIMIT)));
    store().await?.recent(limit, history::now_ms()).await.map_err(e)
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
    // Before and after: a visit already in flight must not land in the cleared file.
    history::bump_generation();
    pending().clear();
    let r = store().await?.clear().await.map_err(e);
    history::bump_generation();
    r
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
        history::bump_generation();
        pending().clear();
    }
    store().await?.set_enabled(enabled).await.map_err(e)
}

/// Whether a panel's visits may be recorded, given what is known about it: a
/// normal user tab on the default profile that no agent can reach. Never a
/// private (ephemeral) one, a project profile, a tab Astral's chat or an MCP
/// agent opened (`panel-chat-*`, `panel-mcp-*`), one shared with or held by an
/// agent (same rule as the password manager), or one Rust has no profile
/// record of.
fn recordable(tab_id: &str, profile: Option<astral_mcp::server::TabProfile>, agent_reachable: bool) -> bool {
    !tab_id.starts_with("panel-chat-")
        && !tab_id.starts_with("panel-mcp-")
        && profile == Some(astral_mcp::server::TabProfile::Default)
        && !agent_reachable
}

fn recordable_tab(tab_id: &str) -> bool {
    recordable(tab_id, super::browser_profile::known_profile_of(tab_id), crate::devmcp::tab_reachable_by_agent(tab_id))
}

/// How long to wait for `browser_tab_open` to record the tab's profile: on
/// macOS it runs after a store check that can take several seconds, and the
/// first page may finish loading before it.
const PROFILE_WAIT: Duration = Duration::from_secs(6);
const PROFILE_POLL: Duration = Duration::from_millis(100);

/// A tab closed: forget its flood counter.
pub fn tab_closed(tab_id: &str) {
    flood().forget(tab_id);
}

/// A page finished loading in a browser panel: record the visit. Called from
/// `browser_tab_open`'s `on_page_load`. Errors are logged, never surfaced: a
/// history failure must not disturb browsing.
pub fn on_page_finished(wv: tauri::Webview, tab_id: String, url: String) {
    if tab_id.starts_with("panel-chat-") || tab_id.starts_with("panel-mcp-") || history::sanitize_url(&url).is_none() {
        return;
    }
    // Captured before anything is checked: a clear or a switch-off after this
    // point cancels the visit.
    let generation = history::generation();
    tauri::async_runtime::spawn(async move {
        // Brief delay so document.title is populated by the page.
        tokio::time::sleep(Duration::from_millis(60)).await;
        let Ok(store) = store().await else { return };
        if !store.enabled().await.unwrap_or(false) {
            return;
        }
        let waited = Instant::now();
        while super::browser_profile::known_profile_of(&tab_id).is_none() {
            if waited.elapsed() >= PROFILE_WAIT {
                return;
            }
            tokio::time::sleep(PROFILE_POLL).await;
        }
        if !recordable_tab(&tab_id) || !flood().allow(&tab_id, Instant::now()) {
            return;
        }
        // Not verified on Windows: reading the title there opens a CDP session
        // per load, so it is left empty (the UI falls back to the host).
        #[cfg(windows)]
        let title = {
            let _ = &wv;
            String::new()
        };
        #[cfg(not(windows))]
        let title = crate::devmcp::engine::title(&wv).await.unwrap_or_default();
        let typed = history::sanitize_url(&url).is_some_and(|(u, _)| pending().take(&u, Instant::now()));
        if history::generation() != generation || !recordable_tab(&tab_id) {
            return;
        }
        if let Err(err) = store.record_visit(&url, &title, typed, history::now_ms()).await {
            tracing::warn!(error = %err, "history: could not record a visit");
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use astral_mcp::server::TabProfile;

    #[test]
    fn only_unshared_default_profile_user_tabs_are_recordable() {
        assert!(recordable("panel-1", Some(TabProfile::Default), false));
        assert!(!recordable("panel-1", Some(TabProfile::Default), true), "agent-reachable tab");
        assert!(!recordable("panel-1", Some(TabProfile::Ephemeral), false));
        assert!(!recordable("panel-1", Some(TabProfile::Project { id: "p".into() }), false));
        assert!(!recordable("panel-1", None, false), "unknown tab");
        assert!(!recordable("panel-chat-1", Some(TabProfile::Default), false));
        assert!(!recordable("panel-mcp-1", Some(TabProfile::Default), false));
    }
}
