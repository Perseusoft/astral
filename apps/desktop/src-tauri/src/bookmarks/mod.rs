//! Local-first bookmarks (issue #35, `docs/Astral_Bookmarks.md`).
//!
//! Everything lives on the device: one SQLite file,
//! `<data dir>/astral/bookmarks.sqlite`, opened through `sqlx` (already in the
//! binary for the sentinel cache). Nothing here touches the network and there
//! is no account. The data is shaped for a future sync anyway: every row has a
//! stable UUID, an `updatedAt` that moves on every change, and deletes are
//! tombstones (`deletedAt`) kept for [`TOMBSTONE_RETENTION_MS`] before they are
//! purged, so a later sync can tell "deleted here" from "never seen".
//!
//! Imports read other browsers' files and never write them: Chromium-family
//! `Bookmarks` JSON, Firefox `places.sqlite` (through a private temporary
//! copy — the original is never opened by SQLite), Safari `Bookmarks.plist`,
//! and Netscape HTML files. Export writes Netscape HTML.
//!
//! The IPC layer is `commands/bookmarks.rs`; this module holds no Tauri types.
//!
//! ## Contract for the frontend
//!
//! All commands are main-window only. Arguments are camelCase. Times are epoch
//! milliseconds. A rejected `invoke` carries a JSON string
//! `{"error": BookmarkErrorCode, "message": string}` (`JSON.parse` it).
//!
//! ```ts
//! type BookmarkKind = 'bookmark' | 'folder';
//! type BookmarkSource = 'chrome' | 'edge' | 'brave' | 'arc' | 'opera' | 'opera_gx' | 'vivaldi' | 'firefox' | 'safari' | 'html' | 'astral';
//! interface Bookmark {
//!   id: string;                 // UUID, stable forever (also across a future sync)
//!   parentId: string | null;    // null only for the two roots
//!   kind: BookmarkKind;
//!   title: string;
//!   url: string | null;         // null for folders; the parsed URL (not the normalized key)
//!   position: number;           // sort key among siblings (fractional; compare, don't display)
//!   createdAt: number;
//!   updatedAt: number;          // bumped on every change, including delete
//!   deletedAt: number | null;   // tombstone; only ever non-null in bookmarks_list({ sinceUpdatedAt })
//!   source: BookmarkSource;     // where it came from ('astral' = created here)
//!   faviconUrl: string | null;
//! }
//! interface BookmarkNode extends Bookmark { children: BookmarkNode[] }  // folders only have children
//! const BOOKMARKS_BAR_ID = '00000000-0000-4000-8000-000000000001';      // root "Bookmarks bar"
//! const OTHER_BOOKMARKS_ID = '00000000-0000-4000-8000-000000000002';    // root "Other bookmarks"
//!
//! // Reading
//! await invoke<BookmarkNode[]>('bookmarks_tree');                        // [bar, other], live rows only
//! await invoke<Bookmark[]>('bookmarks_list', { sinceUpdatedAt? });       // flat; with since: changed rows incl. tombstones
//! await invoke<Bookmark[]>('bookmarks_search', { query, limit? });       // title/url, case- and accent-insensitive, every word must match; default limit 50
//! await invoke<boolean>('bookmarks_is_bookmarked', { url });             // by normalized URL
//! await invoke<Bookmark[]>('bookmarks_by_url', { url });                 // every live bookmark with that normalized URL
//!
//! // Writing (each emits `bookmarks:changed`)
//! interface NewBookmark { kind?: BookmarkKind; title: string; url?: string; parentId?: string; index?: number; faviconUrl?: string }
//! await invoke<Bookmark>('bookmarks_add', { input: NewBookmark });       // parentId default: Other bookmarks; index default: append
//! interface BookmarkPatch { title?: string; url?: string; faviconUrl?: string; parentId?: string; index?: number }  // faviconUrl '' clears it
//! await invoke<Bookmark>('bookmarks_update', { id, patch: BookmarkPatch });
//! await invoke<Bookmark>('bookmarks_move', { id, parentId, index? });    // index among the new parent's live children; default: append
//! await invoke<string[]>('bookmarks_delete', { id });                    // tombstones it and, for a folder, everything inside; returns the ids
//!
//! // Import / export
//! type ImportUnavailableReason = 'needs_full_disk_access' | 'unreadable' | 'empty';
//! interface ImportSource {
//!   id: string;                 // opaque ('chrome:Default'; 'edge:*' = folder the OS refused); pass back to bookmarks_import as-is
//!   browser: Exclude<BookmarkSource, 'html' | 'astral'>;
//!   profile: string | null;     // the profile's display name; null for Safari and for a refused folder
//!   label: string;              // 'Brave (Personal)'; no paths are ever returned
//!   countEstimate: number | null;  // bookmarks (not folders) found, null if it could not be read
//!   available: boolean;
//!   reason?: ImportUnavailableReason;
//! }
//! await invoke<ImportSource[]>('bookmarks_import_sources');
//! interface ImportReport { added: number; skippedDuplicates: number; skippedUnsupported: number; folders: number; folderId: string | null }
//! await invoke<ImportReport>('bookmarks_import', { source });            // an ImportSource.id
//! await invoke<ImportReport>('bookmarks_import', { htmlPath });          // a Netscape HTML file (from the open dialog), .html/.htm
//! await invoke<number>('bookmarks_export_html', { path });               // path from the save dialog, .html/.htm; returns bookmarks written
//!
//! // Event, to the main window, after every write above
//! type BookmarksChangedReason = 'add' | 'update' | 'move' | 'delete' | 'import';
//! listen<{ reason: BookmarksChangedReason; ids: string[] }>('bookmarks:changed', …);  // ids: rows touched (import: the new folder's id)
//!
//! type BookmarkErrorCode =
//!   | 'forbidden'               // not the main window
//!   | 'not_found'               // no live bookmark with that id
//!   | 'invalid_input'           // empty title, bad/unsupported URL, bad path, both or neither of source/htmlPath
//!   | 'root_immutable'          // the two roots cannot be edited, moved or deleted
//!   | 'not_a_folder'            // parentId is a bookmark
//!   | 'invalid_move'            // a folder into itself or one of its descendants
//!   | 'unknown_source'          // the source id is not (or no longer) detected
//!   | 'needs_full_disk_access'  // macOS refused the read (Safari always; other browsers' data on recent macOS): grant Full Disk Access, or export HTML from the browser and import that
//!   | 'source_unreadable'       // the browser's file could not be read
//!   | 'parse_error'             // the file is not in the expected format
//!   | 'io'                      // reading/writing a user-chosen file failed
//!   | 'storage';                // the local database failed
//! ```
//!
//! Imports land in a new folder "Imported from <Browser> (<profile>)" under
//! Other bookmarks, keeping the source's structure. URLs already bookmarked
//! (live, by normalized URL) are skipped, as are repeats inside the import;
//! folders left empty by that are not created, and when nothing is added no
//! folder is created at all (`folderId: null`). Only `http`, `https`, `file`
//! and `ftp` URLs are kept: `javascript:` bookmarklets, `place:` queries and
//! the like count as `skippedUnsupported`.

pub mod chromium;
pub mod firefox;
pub mod netscape;
pub mod safari;
pub mod sources;
pub mod store;
pub mod url_key;

use serde::{Deserialize, Serialize};

pub use store::BookmarkStore;

/// Stable id of the "Bookmarks bar" root.
pub const BOOKMARKS_BAR_ID: &str = "00000000-0000-4000-8000-000000000001";
/// Stable id of the "Other bookmarks" root.
pub const OTHER_BOOKMARKS_ID: &str = "00000000-0000-4000-8000-000000000002";
/// The two roots, with their titles, in display order.
pub const ROOTS: [(&str, &str); 2] = [(BOOKMARKS_BAR_ID, "Bookmarks bar"), (OTHER_BOOKMARKS_ID, "Other bookmarks")];

/// How long a tombstone is kept before it is purged (90 days).
pub const TOMBSTONE_RETENTION_MS: i64 = 90 * 24 * 60 * 60 * 1000;

/// Bookmark or folder.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Bookmark,
    Folder,
}

impl Kind {
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Kind::Bookmark => "bookmark",
            Kind::Folder => "folder",
        }
    }

    fn parse(s: &str) -> Self {
        if s == "folder" {
            Kind::Folder
        } else {
            Kind::Bookmark
        }
    }
}

/// Where a bookmark came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Source {
    Chrome,
    Edge,
    Brave,
    Arc,
    Opera,
    OperaGx,
    Vivaldi,
    Firefox,
    Safari,
    Html,
    Astral,
}

impl Source {
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Source::Chrome => "chrome",
            Source::Edge => "edge",
            Source::Brave => "brave",
            Source::Arc => "arc",
            Source::Opera => "opera",
            Source::OperaGx => "opera_gx",
            Source::Vivaldi => "vivaldi",
            Source::Firefox => "firefox",
            Source::Safari => "safari",
            Source::Html => "html",
            Source::Astral => "astral",
        }
    }

    /// Display name used in "Imported from …".
    #[must_use]
    pub fn display_name(self) -> &'static str {
        match self {
            Source::Chrome => "Chrome",
            Source::Edge => "Edge",
            Source::Brave => "Brave",
            Source::Arc => "Arc",
            Source::Opera => "Opera",
            Source::OperaGx => "Opera GX",
            Source::Vivaldi => "Vivaldi",
            Source::Firefox => "Firefox",
            Source::Safari => "Safari",
            Source::Html => "HTML",
            Source::Astral => "Astral",
        }
    }

    #[must_use]
    pub fn parse(s: &str) -> Option<Self> {
        Some(match s {
            "chrome" => Source::Chrome,
            "edge" => Source::Edge,
            "brave" => Source::Brave,
            "arc" => Source::Arc,
            "opera" => Source::Opera,
            "opera_gx" => Source::OperaGx,
            "vivaldi" => Source::Vivaldi,
            "firefox" => Source::Firefox,
            "safari" => Source::Safari,
            "html" => Source::Html,
            "astral" => Source::Astral,
            _ => return None,
        })
    }
}

/// One stored row, as the frontend sees it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Bookmark {
    pub id: String,
    pub parent_id: Option<String>,
    pub kind: Kind,
    pub title: String,
    pub url: Option<String>,
    pub position: f64,
    pub created_at: i64,
    pub updated_at: i64,
    pub deleted_at: Option<i64>,
    pub source: Source,
    pub favicon_url: Option<String>,
}

/// A live row with its live children, for `bookmarks_tree`.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BookmarkNode {
    #[serde(flatten)]
    pub bookmark: Bookmark,
    pub children: Vec<BookmarkNode>,
}

/// `bookmarks_add` input.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewBookmark {
    #[serde(default)]
    pub kind: Option<Kind>,
    pub title: String,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub parent_id: Option<String>,
    #[serde(default)]
    pub index: Option<usize>,
    #[serde(default)]
    pub favicon_url: Option<String>,
}

/// `bookmarks_update` input. Absent fields are left alone.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookmarkPatch {
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub url: Option<String>,
    /// `""` clears the favicon.
    #[serde(default)]
    pub favicon_url: Option<String>,
    #[serde(default)]
    pub parent_id: Option<String>,
    #[serde(default)]
    pub index: Option<usize>,
}

/// What an importer parsed, before dedupe. Parsers produce this; the store
/// turns it into rows.
#[derive(Debug, Clone, PartialEq)]
pub enum ImportNode {
    Folder {
        title: String,
        /// Epoch ms, when the source recorded it.
        added_at: Option<i64>,
        children: Vec<ImportNode>,
    },
    Link {
        title: String,
        url: String,
        added_at: Option<i64>,
        icon: Option<String>,
    },
}

impl ImportNode {
    /// Links (not folders) in this subtree.
    #[must_use]
    pub fn count_links(nodes: &[ImportNode]) -> usize {
        nodes
            .iter()
            .map(|n| match n {
                ImportNode::Folder { children, .. } => ImportNode::count_links(children),
                ImportNode::Link { .. } => 1,
            })
            .sum()
    }
}

/// `bookmarks_import` result.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    pub added: usize,
    pub skipped_duplicates: usize,
    pub skipped_unsupported: usize,
    pub folders: usize,
    /// The "Imported from …" folder, or `None` when nothing was added.
    pub folder_id: Option<String>,
}

/// Errors of this module. [`BookmarkError::code`] is the wire code.
#[derive(Debug, thiserror::Error)]
pub enum BookmarkError {
    #[error("no bookmark with that id")]
    NotFound,
    #[error("{0}")]
    InvalidInput(String),
    #[error("the root folders cannot be edited, moved or deleted")]
    RootImmutable,
    #[error("the parent is not a folder")]
    NotAFolder,
    #[error("a folder cannot be moved into itself or one of its own folders")]
    InvalidMove,
    #[error("that import source is not available")]
    UnknownSource,
    #[error("macOS does not let Astral read this browser's data: grant Full Disk Access (System Settings → Privacy & Security), or export the bookmarks to an HTML file from the browser and import that file")]
    NeedsFullDiskAccess,
    #[error("could not read the browser's bookmarks: {0}")]
    SourceUnreadable(String),
    #[error("could not parse the bookmarks file: {0}")]
    Parse(String),
    #[error("file error: {0}")]
    Io(String),
    #[error("bookmark storage failed: {0}")]
    Storage(#[from] sqlx::Error),
}

impl BookmarkError {
    /// The stable code the frontend switches on.
    #[must_use]
    pub fn code(&self) -> &'static str {
        match self {
            BookmarkError::NotFound => "not_found",
            BookmarkError::InvalidInput(_) => "invalid_input",
            BookmarkError::RootImmutable => "root_immutable",
            BookmarkError::NotAFolder => "not_a_folder",
            BookmarkError::InvalidMove => "invalid_move",
            BookmarkError::UnknownSource => "unknown_source",
            BookmarkError::NeedsFullDiskAccess => "needs_full_disk_access",
            BookmarkError::SourceUnreadable(_) => "source_unreadable",
            BookmarkError::Parse(_) => "parse_error",
            BookmarkError::Io(_) => "io",
            BookmarkError::Storage(_) => "storage",
        }
    }
}

pub type Result<T> = std::result::Result<T, BookmarkError>;

/// Map a failure to read another browser's file. On macOS a permission
/// refusal there is TCC (Safari's folder, and other apps' data on recent
/// releases): the one case the user can fix, by granting Full Disk Access.
pub(crate) fn source_read_error(e: &std::io::Error) -> BookmarkError {
    if e.kind() == std::io::ErrorKind::PermissionDenied {
        BookmarkError::NeedsFullDiskAccess
    } else {
        BookmarkError::SourceUnreadable(e.kind().to_string())
    }
}

/// Current time in epoch milliseconds.
#[must_use]
pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
}
