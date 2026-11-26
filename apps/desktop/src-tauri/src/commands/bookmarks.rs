//! Bookmarks over IPC (issue #35). The store, the importers and the full
//! TypeScript contract are in `src/bookmarks/mod.rs`.
//!
//! Main window only, like Developer mode and plugins: every command re-checks
//! the caller's label. Errors are `{"error": code, "message"}` JSON strings.
//! Every write emits `bookmarks:changed` to the main window.
//!
//! Two commands take a filesystem path, both chosen by the user in the native
//! dialog: `bookmarks_import { htmlPath }` (read) and `bookmarks_export_html`
//! (write). Both accept only absolute `.html` / `.htm` paths, so the worst a
//! compromised webview can do through them is read an HTML file or write a
//! bookmarks file. Browser sources are never named by path: the webview passes
//! the opaque id from `bookmarks_import_sources` and Rust re-detects it.

// Every command's errors are the codes listed once, in the TS contract.
#![allow(clippy::missing_errors_doc)]

use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::json;
use tauri::{Emitter, EventTarget};
use tokio::sync::OnceCell;

use super::browser::MAIN_WINDOW;
use crate::bookmarks::sources::{self, ImportSource, Locations, Platform};
use crate::bookmarks::{
    netscape, Bookmark, BookmarkError, BookmarkNode, BookmarkPatch, BookmarkStore, ImportReport, NewBookmark, Source,
};

/// The event every write emits.
pub const EVENT_CHANGED: &str = "bookmarks:changed";

/// Largest HTML file `bookmarks_import` reads.
const MAX_HTML_BYTES: u64 = 50 * 1024 * 1024;

static STORE: OnceCell<BookmarkStore> = OnceCell::const_new();

async fn store() -> Result<&'static BookmarkStore, String> {
    STORE
        .get_or_try_init(|| async {
            let path = dirs::data_dir()
                .map(|d| d.join("astral").join("bookmarks.sqlite"))
                .ok_or_else(|| BookmarkError::Io("no data directory".into()))?;
            BookmarkStore::open(&path).await
        })
        .await
        .map_err(|e| err(&e))
}

/// The shared store, for the history suggestions (`commands/history.rs`), which
/// only ever read it.
pub(crate) async fn shared_store() -> Result<&'static BookmarkStore, String> {
    store().await
}

fn err(e: &BookmarkError) -> String {
    if let BookmarkError::Storage(inner) = e {
        tracing::warn!(error = %inner, "bookmarks: storage error");
    }
    json!({ "error": e.code(), "message": e.to_string() }).to_string()
}

fn main_only(webview: &tauri::Webview) -> Result<(), String> {
    if webview.label() == MAIN_WINDOW {
        Ok(())
    } else {
        Err(json!({ "error": "forbidden", "message": "bookmarks are only available to Astral's main window" }).to_string())
    }
}

#[derive(Debug, Clone, Serialize)]
struct Changed<'a> {
    reason: &'a str,
    ids: Vec<String>,
}

fn changed(webview: &tauri::Webview, reason: &str, ids: Vec<String>) {
    let _ = webview.emit_to(EventTarget::webview(MAIN_WINDOW), EVENT_CHANGED, Changed { reason, ids });
}

/// An absolute `.html` / `.htm` path.
fn checked_html_path(raw: &str) -> Result<PathBuf, BookmarkError> {
    let path = PathBuf::from(raw.trim());
    let ext_ok = path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("html") || e.eq_ignore_ascii_case("htm"));
    if !path.is_absolute() || !ext_ok {
        return Err(BookmarkError::InvalidInput("expected an absolute path to an .html or .htm file".into()));
    }
    Ok(path)
}

fn read_html(path: &Path) -> Result<String, BookmarkError> {
    let meta = std::fs::metadata(path).map_err(|e| BookmarkError::Io(e.kind().to_string()))?;
    if !meta.is_file() {
        return Err(BookmarkError::InvalidInput("not a file".into()));
    }
    if meta.len() > MAX_HTML_BYTES {
        return Err(BookmarkError::InvalidInput("file larger than 50 MB".into()));
    }
    let bytes = std::fs::read(path).map_err(|e| BookmarkError::Io(e.kind().to_string()))?;
    // Old exports are sometimes Windows-1252; a lossy read keeps the URLs.
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// Write-then-rename in the target's directory, so a failed export never
/// leaves a truncated file where a good one was.
fn write_atomically(path: &Path, contents: &str) -> Result<(), BookmarkError> {
    let dir = path.parent().ok_or_else(|| BookmarkError::InvalidInput("no parent directory".into()))?;
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let tmp = dir.join(format!(".{name}.astral-tmp"));
    std::fs::write(&tmp, contents).map_err(|e| BookmarkError::Io(e.kind().to_string()))?;
    std::fs::rename(&tmp, path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        BookmarkError::Io(e.kind().to_string())
    })
}

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, BookmarkError> + Send + 'static,
) -> Result<T, String> {
    tokio::task::spawn_blocking(f)
        .await
        .map_err(|e| err(&BookmarkError::Io(e.to_string())))?
        .map_err(|e| err(&e))
}

// ── Reading ─────────────────────────────────────────────────────────────────

/// The live tree: `[Bookmarks bar, Other bookmarks]`.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub async fn bookmarks_tree(webview: tauri::Webview) -> Result<Vec<BookmarkNode>, String> {
    main_only(&webview)?;
    store().await?.tree().await.map_err(|e| err(&e))
}

/// Flat list: live rows, or every row changed after `sinceUpdatedAt`
/// (tombstones included).
#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub async fn bookmarks_list(webview: tauri::Webview, since_updated_at: Option<i64>) -> Result<Vec<Bookmark>, String> {
    main_only(&webview)?;
    store().await?.list(since_updated_at).await.map_err(|e| err(&e))
}

/// Title/URL search, case- and accent-insensitive.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub async fn bookmarks_search(webview: tauri::Webview, query: String, limit: Option<usize>) -> Result<Vec<Bookmark>, String> {
    main_only(&webview)?;
    store().await?.search(&query, limit).await.map_err(|e| err(&e))
}

/// Whether `url` (normalized) is bookmarked: the star in the URL bar.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub async fn bookmarks_is_bookmarked(webview: tauri::Webview, url: String) -> Result<bool, String> {
    main_only(&webview)?;
    Ok(!store().await?.by_url(&url).await.map_err(|e| err(&e))?.is_empty())
}

/// Every live bookmark of `url` (normalized).
#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub async fn bookmarks_by_url(webview: tauri::Webview, url: String) -> Result<Vec<Bookmark>, String> {
    main_only(&webview)?;
    store().await?.by_url(&url).await.map_err(|e| err(&e))
}

// ── Writing ─────────────────────────────────────────────────────────────────

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub async fn bookmarks_add(webview: tauri::Webview, input: NewBookmark) -> Result<Bookmark, String> {
    main_only(&webview)?;
    let b = store().await?.add(input).await.map_err(|e| err(&e))?;
    changed(&webview, "add", vec![b.id.clone()]);
    Ok(b)
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub async fn bookmarks_update(webview: tauri::Webview, id: String, patch: BookmarkPatch) -> Result<Bookmark, String> {
    main_only(&webview)?;
    let b = store().await?.update(&id, patch).await.map_err(|e| err(&e))?;
    changed(&webview, "update", vec![b.id.clone()]);
    Ok(b)
}

#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub async fn bookmarks_move(
    webview: tauri::Webview,
    id: String,
    parent_id: String,
    index: Option<usize>,
) -> Result<Bookmark, String> {
    main_only(&webview)?;
    let b = store().await?.move_to(&id, &parent_id, index).await.map_err(|e| err(&e))?;
    changed(&webview, "move", vec![b.id.clone()]);
    Ok(b)
}

/// Tombstone a bookmark, or a folder and everything in it.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub async fn bookmarks_delete(webview: tauri::Webview, id: String) -> Result<Vec<String>, String> {
    main_only(&webview)?;
    let ids = store().await?.delete(&id).await.map_err(|e| err(&e))?;
    changed(&webview, "delete", ids.clone());
    Ok(ids)
}

// ── Import / export ─────────────────────────────────────────────────────────

/// Installed browsers and profiles, with a bookmark count each. No paths.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub async fn bookmarks_import_sources(webview: tauri::Webview) -> Result<Vec<ImportSource>, String> {
    main_only(&webview)?;
    let candidates = blocking(|| Ok(sources::detect(&Locations::system(), Platform::current()))).await?;
    let mut out = Vec::with_capacity(candidates.len());
    for c in &candidates {
        out.push(sources::describe(c).await);
    }
    Ok(out)
}

/// Import from a detected browser (`source`, an id from
/// `bookmarks_import_sources`) or a Netscape HTML file (`htmlPath`).
#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub async fn bookmarks_import(
    webview: tauri::Webview,
    source: Option<String>,
    html_path: Option<String>,
) -> Result<ImportReport, String> {
    main_only(&webview)?;
    let (title, origin, nodes) = match (source, html_path) {
        (Some(id), None) => {
            let candidates = blocking(|| Ok(sources::detect(&Locations::system(), Platform::current()))).await?;
            let c = candidates.into_iter().find(|c| c.id == id).ok_or_else(|| err(&BookmarkError::UnknownSource))?;
            let nodes = sources::read(&c).await.map_err(|e| err(&e))?;
            (sources::import_folder_title(&c), c.browser, nodes)
        }
        (None, Some(raw)) => {
            let path = checked_html_path(&raw).map_err(|e| err(&e))?;
            let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            let nodes = blocking(move || netscape::parse(&read_html(&path)?)).await?;
            (format!("Imported from HTML ({name})"), Source::Html, nodes)
        }
        _ => return Err(err(&BookmarkError::InvalidInput("pass exactly one of source or htmlPath".into()))),
    };
    let report = store().await?.import(&title, origin, &nodes).await.map_err(|e| err(&e))?;
    if let Some(id) = &report.folder_id {
        changed(&webview, "import", vec![id.clone()]);
    }
    tracing::info!(
        source = origin.as_str(),
        added = report.added,
        duplicates = report.skipped_duplicates,
        unsupported = report.skipped_unsupported,
        "bookmarks: imported"
    );
    Ok(report)
}

/// Write every live bookmark to `path` as Netscape HTML. Returns how many.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub async fn bookmarks_export_html(webview: tauri::Webview, path: String) -> Result<usize, String> {
    main_only(&webview)?;
    let path = checked_html_path(&path).map_err(|e| err(&e))?;
    let (html, count) = store().await?.export_html().await.map_err(|e| err(&e))?;
    blocking(move || write_atomically(&path, &html)).await?;
    Ok(count)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_absolute_html_paths_are_accepted() {
        let abs = if cfg!(windows) { r"C:\x\bookmarks.HTML" } else { "/x/bookmarks.HTML" };
        assert!(checked_html_path(abs).is_ok());
        for bad in ["bookmarks.html", "/x/bookmarks.txt", "/x/.zshrc", "/x/bookmarks", ""] {
            assert!(matches!(checked_html_path(bad), Err(BookmarkError::InvalidInput(_))), "{bad}");
        }
    }

    #[test]
    fn errors_are_coded_json() {
        let v: serde_json::Value = serde_json::from_str(&err(&BookmarkError::NeedsFullDiskAccess)).unwrap();
        assert_eq!(v["error"], "needs_full_disk_access");
        assert!(v["message"].as_str().is_some_and(|m| m.contains("Full Disk Access")));
    }

    #[test]
    fn atomic_write_replaces_and_leaves_no_temp_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("out.html");
        std::fs::write(&path, "old").unwrap();
        write_atomically(&path, "new").unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "new");
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
    }
}
