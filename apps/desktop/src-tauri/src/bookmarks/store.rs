//! The bookmarks table and every operation on it.
//!
//! ## Storage
//!
//! One table, one row per bookmark or folder, tombstones included. `url_key`
//! (the normalized URL, see [`super::url_key`]) and `search_key` (folded title
//! and URL) are derived columns kept in step on every write, so lookups and
//! accent-insensitive search are plain indexed/`LIKE` queries.
//!
//! ## Ordering
//!
//! `position` is a fractional sort key among live siblings. Inserting at an
//! index takes the midpoint of its neighbours, so a move touches one row; when
//! two neighbours get too close the siblings are renumbered `1, 2, 3…` (and
//! their `updated_at` bumped, since their position did change).
//!
//! ## Time
//!
//! Every write stamps the rows it touches with one value from a clock that is
//! strictly increasing within the process. So `list(Some(t))` — "rows with
//! `updated_at > t`" — never misses a change made in the same millisecond as
//! the last one a caller saw.

use std::collections::{HashMap, HashSet};
use std::fmt::Write as _;
use std::path::Path;
use std::sync::atomic::{AtomicI64, Ordering};
use std::time::Duration;

use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteRow};
use sqlx::{Row, SqliteConnection, SqlitePool};

use super::url_key::{self, fold, search_key};
use super::{
    now_ms, Bookmark, BookmarkError, BookmarkNode, BookmarkPatch, ImportNode, ImportReport, Kind, NewBookmark, Result,
    Source, BOOKMARKS_BAR_ID, OTHER_BOOKMARKS_ID, ROOTS, TOMBSTONE_RETENTION_MS,
};

const COLUMNS: &str =
    "id, parent_id, kind, title, url, position, created_at, updated_at, deleted_at, source, favicon_url";

const MAX_TITLE_CHARS: usize = 1024;
const MAX_URL_BYTES: usize = 8192;
/// Below this gap between neighbours the siblings are renumbered.
const MIN_GAP: f64 = 1e-6;
const DEFAULT_SEARCH_LIMIT: usize = 50;
const MAX_SEARCH_LIMIT: usize = 500;

const SCHEMA_V1: &str = "
CREATE TABLE IF NOT EXISTS bookmarks (
    id          TEXT PRIMARY KEY NOT NULL,
    parent_id   TEXT,
    kind        TEXT NOT NULL CHECK (kind IN ('bookmark', 'folder')),
    title       TEXT NOT NULL,
    url         TEXT,
    url_key     TEXT,
    search_key  TEXT NOT NULL,
    position    REAL NOT NULL,
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL,
    deleted_at  INTEGER,
    source      TEXT NOT NULL,
    favicon_url TEXT
);
CREATE INDEX IF NOT EXISTS bookmarks_by_parent ON bookmarks (parent_id, position);
CREATE INDEX IF NOT EXISTS bookmarks_by_url_key ON bookmarks (url_key);
CREATE INDEX IF NOT EXISTS bookmarks_by_updated ON bookmarks (updated_at);
PRAGMA user_version = 1;
";

/// The local bookmarks database.
pub struct BookmarkStore {
    pool: SqlitePool,
    last_stamp: AtomicI64,
}

impl BookmarkStore {
    /// Open (or create) the database file at `path`, migrate it, make sure the
    /// two roots exist, and purge tombstones older than the retention window.
    ///
    /// # Errors
    /// `Storage` if SQLite cannot open or migrate the file.
    pub async fn open(path: &Path) -> Result<Self> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(|e| BookmarkError::Io(e.to_string()))?;
        }
        let options = SqliteConnectOptions::new()
            .filename(path)
            .create_if_missing(true)
            .journal_mode(SqliteJournalMode::Wal)
            .busy_timeout(Duration::from_secs(5));
        // One connection: every write is a short transaction and a single
        // writer means no SQLITE_BUSY between our own commands.
        let pool = SqlitePoolOptions::new().max_connections(1).connect_with(options).await?;
        Self::init(pool).await
    }

    /// A private in-memory database (tests).
    ///
    /// # Errors
    /// `Storage` if SQLite cannot be initialised.
    #[cfg(test)]
    pub async fn open_in_memory() -> Result<Self> {
        let options = SqliteConnectOptions::new().in_memory(true);
        // The database lives as long as its connection: never let the pool
        // close it.
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .idle_timeout(None)
            .max_lifetime(None)
            .connect_with(options)
            .await?;
        Self::init(pool).await
    }

    async fn init(pool: SqlitePool) -> Result<Self> {
        let version: i64 = sqlx::query_scalar("PRAGMA user_version").fetch_one(&pool).await?;
        if version < 1 {
            sqlx::raw_sql(SCHEMA_V1).execute(&pool).await?;
        }
        let store = Self { pool, last_stamp: AtomicI64::new(0) };
        store.ensure_roots().await?;
        store.purge_tombstones(now_ms() - TOMBSTONE_RETENTION_MS).await?;
        Ok(store)
    }

    async fn ensure_roots(&self) -> Result<()> {
        let now = self.stamp();
        for (i, (id, title)) in ROOTS.iter().enumerate() {
            sqlx::query(
                "INSERT INTO bookmarks (id, parent_id, kind, title, search_key, position, created_at, updated_at, source)
                 VALUES (?1, NULL, 'folder', ?2, ?3, ?4, ?5, ?5, 'astral')
                 ON CONFLICT(id) DO NOTHING",
            )
            .bind(id)
            .bind(title)
            .bind(fold(title))
            .bind(f64::from(u8::try_from(i).unwrap_or(0)) + 1.0)
            .bind(now)
            .execute(&self.pool)
            .await?;
        }
        Ok(())
    }

    /// A timestamp strictly greater than any this store handed out before.
    fn stamp(&self) -> i64 {
        let now = now_ms();
        let mut prev = self.last_stamp.load(Ordering::Relaxed);
        loop {
            let next = now.max(prev + 1);
            match self.last_stamp.compare_exchange_weak(prev, next, Ordering::Relaxed, Ordering::Relaxed) {
                Ok(_) => return next,
                Err(actual) => prev = actual,
            }
        }
    }

    // ── Reading ─────────────────────────────────────────────────────────────

    /// Live rows ordered by parent and position, or — with `since` — every row
    /// (tombstones included) with `updated_at > since`, oldest change first.
    ///
    /// # Errors
    /// `Storage`.
    pub async fn list(&self, since: Option<i64>) -> Result<Vec<Bookmark>> {
        let rows = match since {
            Some(t) => {
                sqlx::query(&format!("SELECT {COLUMNS} FROM bookmarks WHERE updated_at > ?1 ORDER BY updated_at, id"))
                    .bind(t)
                    .fetch_all(&self.pool)
                    .await?
            }
            None => {
                sqlx::query(&format!(
                    "SELECT {COLUMNS} FROM bookmarks WHERE deleted_at IS NULL ORDER BY parent_id, position, id"
                ))
                .fetch_all(&self.pool)
                .await?
            }
        };
        Ok(rows.iter().map(row_to_bookmark).collect())
    }

    /// The live tree: `[Bookmarks bar, Other bookmarks]` with their contents.
    ///
    /// # Errors
    /// `Storage`.
    pub async fn tree(&self) -> Result<Vec<BookmarkNode>> {
        let rows = self.list(None).await?;
        let mut by_parent: HashMap<String, Vec<Bookmark>> = HashMap::new();
        let mut roots: HashMap<String, Bookmark> = HashMap::new();
        for b in rows {
            match &b.parent_id {
                Some(p) => by_parent.entry(p.clone()).or_default().push(b),
                None => {
                    roots.insert(b.id.clone(), b);
                }
            }
        }
        Ok(ROOTS.iter().filter_map(|(id, _)| roots.remove(*id)).map(|r| build(r, &mut by_parent)).collect())
    }

    /// A live row by id.
    ///
    /// # Errors
    /// `NotFound`, `Storage`.
    #[cfg(test)]
    pub async fn get(&self, id: &str) -> Result<Bookmark> {
        let mut conn = self.pool.acquire().await?;
        get_live(&mut conn, id).await
    }

    /// Live bookmarks and folders whose title or URL contains every word of
    /// `query`, ignoring case and accents. Bookmarks first, then by title.
    ///
    /// # Errors
    /// `Storage`.
    pub async fn search(&self, query: &str, limit: Option<usize>) -> Result<Vec<Bookmark>> {
        let terms: Vec<String> = fold(query).split_whitespace().map(like_pattern).collect();
        if terms.is_empty() {
            return Ok(Vec::new());
        }
        let limit = limit.unwrap_or(DEFAULT_SEARCH_LIMIT).clamp(1, MAX_SEARCH_LIMIT);
        let mut sql = format!("SELECT {COLUMNS} FROM bookmarks WHERE deleted_at IS NULL AND parent_id IS NOT NULL");
        for i in 1..=terms.len() {
            let _ = write!(sql, " AND search_key LIKE ?{i} ESCAPE '\\'");
        }
        let _ = write!(sql, " ORDER BY kind = 'folder', title COLLATE NOCASE, id LIMIT {limit}");
        let mut q = sqlx::query(&sql);
        for t in &terms {
            q = q.bind(t);
        }
        Ok(q.fetch_all(&self.pool).await?.iter().map(row_to_bookmark).collect())
    }

    /// Live bookmarks with the same normalized URL as `url`. Empty for a URL
    /// that is not a supported one (`about:blank`, …) rather than an error.
    ///
    /// # Errors
    /// `Storage`.
    pub async fn by_url(&self, url: &str) -> Result<Vec<Bookmark>> {
        let Some(key) = url_key::normalize(url) else { return Ok(Vec::new()) };
        let rows = sqlx::query(&format!(
            "SELECT {COLUMNS} FROM bookmarks WHERE url_key = ?1 AND deleted_at IS NULL ORDER BY created_at, id"
        ))
        .bind(key)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows.iter().map(row_to_bookmark).collect())
    }

    // ── Writing ─────────────────────────────────────────────────────────────

    /// Create a bookmark or folder.
    ///
    /// # Errors
    /// `InvalidInput`, `NotFound` / `NotAFolder` for the parent, `Storage`.
    pub async fn add(&self, input: NewBookmark) -> Result<Bookmark> {
        let kind = input.kind.unwrap_or(Kind::Bookmark);
        let title = clean_title(&input.title)?;
        let (url, key) = match (kind, input.url.as_deref()) {
            (Kind::Bookmark, Some(raw)) => {
                let (u, k) = clean_url(raw)?;
                (Some(u), Some(k))
            }
            (Kind::Bookmark, None) => return Err(BookmarkError::InvalidInput("a bookmark needs a url".into())),
            (Kind::Folder, Some(_)) => return Err(BookmarkError::InvalidInput("a folder has no url".into())),
            (Kind::Folder, None) => (None, None),
        };
        if kind == Kind::Folder && title.is_empty() {
            return Err(BookmarkError::InvalidInput("a folder needs a title".into()));
        }
        let favicon = clean_favicon(input.favicon_url.as_deref());
        let parent = input.parent_id.unwrap_or_else(|| OTHER_BOOKMARKS_ID.to_owned());
        let id = uuid::Uuid::new_v4().to_string();
        let now = self.stamp();

        let mut tx = self.pool.begin().await?;
        require_folder(&mut tx, &parent).await?;
        let position = position_for(&mut tx, &parent, input.index, None, now).await?;
        sqlx::query(
            "INSERT INTO bookmarks (id, parent_id, kind, title, url, url_key, search_key, position, created_at, updated_at, source, favicon_url)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9, 'astral', ?10)",
        )
        .bind(&id)
        .bind(&parent)
        .bind(kind.as_str())
        .bind(&title)
        .bind(url.as_deref())
        .bind(key.as_deref())
        .bind(search_key(&title, url.as_deref()))
        .bind(position)
        .bind(now)
        .bind(favicon.as_deref())
        .execute(&mut *tx)
        .await?;
        let created = get_live(&mut tx, &id).await?;
        tx.commit().await?;
        Ok(created)
    }

    /// Edit title / URL / favicon, and optionally move (`parentId`, `index`).
    ///
    /// # Errors
    /// `RootImmutable`, `NotFound`, `InvalidInput`, the move errors, `Storage`.
    pub async fn update(&self, id: &str, patch: BookmarkPatch) -> Result<Bookmark> {
        refuse_root(id)?;
        let now = self.stamp();
        let mut tx = self.pool.begin().await?;
        let mut b = get_live(&mut tx, id).await?;

        if let Some(t) = patch.title.as_deref() {
            let t = clean_title(t)?;
            if b.kind == Kind::Folder && t.is_empty() {
                return Err(BookmarkError::InvalidInput("a folder needs a title".into()));
            }
            b.title = t;
        }
        let mut key = b.url.as_deref().and_then(url_key::normalize);
        if let Some(raw) = patch.url.as_deref() {
            if b.kind == Kind::Folder {
                return Err(BookmarkError::InvalidInput("a folder has no url".into()));
            }
            let (u, k) = clean_url(raw)?;
            b.url = Some(u);
            key = Some(k);
        }
        if let Some(f) = patch.favicon_url.as_deref() {
            b.favicon_url = clean_favicon(Some(f));
        }
        sqlx::query(
            "UPDATE bookmarks SET title = ?2, url = ?3, url_key = ?4, search_key = ?5, favicon_url = ?6, updated_at = ?7
             WHERE id = ?1",
        )
        .bind(id)
        .bind(&b.title)
        .bind(b.url.as_deref())
        .bind(key.as_deref())
        .bind(search_key(&b.title, b.url.as_deref()))
        .bind(b.favicon_url.as_deref())
        .bind(now)
        .execute(&mut *tx)
        .await?;

        if patch.parent_id.is_some() || patch.index.is_some() {
            let parent = patch.parent_id.or(b.parent_id).unwrap_or_else(|| OTHER_BOOKMARKS_ID.to_owned());
            move_in(&mut tx, id, &parent, patch.index, now).await?;
        }
        let updated = get_live(&mut tx, id).await?;
        tx.commit().await?;
        Ok(updated)
    }

    /// Move into `parent_id` at `index` among its live children (append when
    /// `None`).
    ///
    /// # Errors
    /// `RootImmutable`, `NotFound`, `NotAFolder`, `InvalidMove`, `Storage`.
    pub async fn move_to(&self, id: &str, parent_id: &str, index: Option<usize>) -> Result<Bookmark> {
        refuse_root(id)?;
        let now = self.stamp();
        let mut tx = self.pool.begin().await?;
        get_live(&mut tx, id).await?;
        move_in(&mut tx, id, parent_id, index, now).await?;
        let moved = get_live(&mut tx, id).await?;
        tx.commit().await?;
        Ok(moved)
    }

    /// Tombstone `id` and, for a folder, every live row inside it. Returns the
    /// ids tombstoned.
    ///
    /// # Errors
    /// `RootImmutable`, `NotFound`, `Storage`.
    pub async fn delete(&self, id: &str) -> Result<Vec<String>> {
        refuse_root(id)?;
        let now = self.stamp();
        let mut tx = self.pool.begin().await?;
        get_live(&mut tx, id).await?;
        let ids: Vec<String> = sqlx::query_scalar(
            "WITH RECURSIVE sub(id) AS (
                 SELECT ?1
                 UNION ALL
                 SELECT b.id FROM bookmarks b JOIN sub ON b.parent_id = sub.id WHERE b.deleted_at IS NULL
             )
             SELECT id FROM sub",
        )
        .bind(id)
        .fetch_all(&mut *tx)
        .await?;
        for chunk in ids.chunks(500) {
            let marks = vec!["?"; chunk.len()].join(",");
            let sql = format!("UPDATE bookmarks SET deleted_at = ?, updated_at = ? WHERE id IN ({marks})");
            let mut q = sqlx::query(&sql).bind(now).bind(now);
            for i in chunk {
                q = q.bind(i);
            }
            q.execute(&mut *tx).await?;
        }
        tx.commit().await?;
        Ok(ids)
    }

    /// Hard-delete tombstones older than `cutoff` (epoch ms). Returns how many.
    ///
    /// # Errors
    /// `Storage`.
    pub async fn purge_tombstones(&self, cutoff: i64) -> Result<u64> {
        let done = sqlx::query("DELETE FROM bookmarks WHERE deleted_at IS NOT NULL AND deleted_at < ?1")
            .bind(cutoff)
            .execute(&self.pool)
            .await?;
        Ok(done.rows_affected())
    }

    // ── Import / export ─────────────────────────────────────────────────────

    /// Import `nodes` into a new folder `folder_title` under Other bookmarks.
    ///
    /// URLs already live here, repeats within the import and unsupported URLs
    /// are skipped; folders left empty are not created; if nothing is left, no
    /// folder at all. `folders` in the report counts the import folder too.
    ///
    /// # Errors
    /// `Storage`.
    pub async fn import(&self, folder_title: &str, source: Source, nodes: &[ImportNode]) -> Result<ImportReport> {
        let mut seen: HashSet<String> = sqlx::query_scalar(
            "SELECT url_key FROM bookmarks WHERE deleted_at IS NULL AND url_key IS NOT NULL",
        )
        .fetch_all(&self.pool)
        .await?
        .into_iter()
        .collect();
        let mut report = ImportReport::default();
        let prepared = prepare(nodes, &mut seen, &mut report);
        if prepared.is_empty() {
            return Ok(report);
        }

        let now = self.stamp();
        let mut tx = self.pool.begin().await?;
        let top = uuid::Uuid::new_v4().to_string();
        let position = position_for(&mut tx, OTHER_BOOKMARKS_ID, None, None, now).await?;
        let title = truncate_chars(folder_title.trim(), MAX_TITLE_CHARS);
        insert_row(&mut tx, &NewRow { id: &top, parent: OTHER_BOOKMARKS_ID, kind: Kind::Folder, title: &title, url: None, key: None, position, created: now, now, source, icon: None }).await?;
        report.folders = 1;

        // Iterative, so a deeply nested file cannot overflow the stack.
        let mut stack: Vec<(String, &[Prepared])> = vec![(top.clone(), &prepared)];
        while let Some((parent, items)) = stack.pop() {
            for (i, item) in items.iter().enumerate() {
                let position = f64::from(u32::try_from(i).unwrap_or(u32::MAX)) + 1.0;
                let id = uuid::Uuid::new_v4().to_string();
                match item {
                    Prepared::Folder { title, added_at, children } => {
                        let created = sane_time(*added_at, now);
                        insert_row(&mut tx, &NewRow { id: &id, parent: &parent, kind: Kind::Folder, title, url: None, key: None, position, created, now, source, icon: None }).await?;
                        report.folders += 1;
                        stack.push((id, children));
                    }
                    Prepared::Link { title, url, key, added_at, icon } => {
                        let created = sane_time(*added_at, now);
                        insert_row(&mut tx, &NewRow { id: &id, parent: &parent, kind: Kind::Bookmark, title, url: Some(url), key: Some(key), position, created, now, source, icon: icon.as_deref() }).await?;
                        report.added += 1;
                    }
                }
            }
        }
        tx.commit().await?;
        report.folder_id = Some(top);
        Ok(report)
    }

    /// The live tree as a Netscape bookmark file, and how many bookmarks it holds.
    ///
    /// # Errors
    /// `Storage`.
    pub async fn export_html(&self) -> Result<(String, usize)> {
        let tree = self.tree().await?;
        Ok(super::netscape::write(&tree))
    }
}

// ── Helpers ─────────────────────────────────────────────────────────────────

/// A row and its descendants. `list` already orders siblings by position.
/// Recursion depth is the folder depth, which imports cap.
fn build(b: Bookmark, by_parent: &mut HashMap<String, Vec<Bookmark>>) -> BookmarkNode {
    let children = by_parent.remove(&b.id).unwrap_or_default().into_iter().map(|c| build(c, by_parent)).collect();
    BookmarkNode { bookmark: b, children }
}

fn row_to_bookmark(row: &SqliteRow) -> Bookmark {
    let kind: String = row.get("kind");
    let source: String = row.get("source");
    Bookmark {
        id: row.get("id"),
        parent_id: row.get("parent_id"),
        kind: Kind::parse(&kind),
        title: row.get("title"),
        url: row.get("url"),
        position: row.get("position"),
        created_at: row.get("created_at"),
        updated_at: row.get("updated_at"),
        deleted_at: row.get("deleted_at"),
        source: Source::parse(&source).unwrap_or(Source::Astral),
        favicon_url: row.get("favicon_url"),
    }
}

fn refuse_root(id: &str) -> Result<()> {
    if id == BOOKMARKS_BAR_ID || id == OTHER_BOOKMARKS_ID {
        Err(BookmarkError::RootImmutable)
    } else {
        Ok(())
    }
}

async fn get_live(conn: &mut SqliteConnection, id: &str) -> Result<Bookmark> {
    sqlx::query(&format!("SELECT {COLUMNS} FROM bookmarks WHERE id = ?1 AND deleted_at IS NULL"))
        .bind(id)
        .fetch_optional(conn)
        .await?
        .as_ref()
        .map(row_to_bookmark)
        .ok_or(BookmarkError::NotFound)
}

async fn require_folder(conn: &mut SqliteConnection, id: &str) -> Result<()> {
    match get_live(conn, id).await?.kind {
        Kind::Folder => Ok(()),
        Kind::Bookmark => Err(BookmarkError::NotAFolder),
    }
}

/// Move `id` under `parent` at `index`. Caller has checked `id` is live and
/// not a root.
async fn move_in(conn: &mut SqliteConnection, id: &str, parent: &str, index: Option<usize>, now: i64) -> Result<()> {
    require_folder(conn, parent).await?;
    // Walk up from the new parent: meeting `id` means a folder into its own
    // subtree.
    let mut cursor = Some(parent.to_owned());
    while let Some(current) = cursor {
        if current == id {
            return Err(BookmarkError::InvalidMove);
        }
        cursor = sqlx::query_scalar::<_, Option<String>>("SELECT parent_id FROM bookmarks WHERE id = ?1")
            .bind(&current)
            .fetch_optional(&mut *conn)
            .await?
            .flatten();
    }
    let position = position_for(conn, parent, index, Some(id), now).await?;
    sqlx::query("UPDATE bookmarks SET parent_id = ?2, position = ?3, updated_at = ?4 WHERE id = ?1")
        .bind(id)
        .bind(parent)
        .bind(position)
        .bind(now)
        .execute(&mut *conn)
        .await?;
    Ok(())
}

/// The position for a row placed at `index` among `parent`'s live children
/// (`moving` excluded), renumbering them if the gap is exhausted.
async fn position_for(
    conn: &mut SqliteConnection,
    parent: &str,
    index: Option<usize>,
    moving: Option<&str>,
    now: i64,
) -> Result<f64> {
    let siblings: Vec<(String, f64)> = sqlx::query_as(
        "SELECT id, position FROM bookmarks
         WHERE parent_id = ?1 AND deleted_at IS NULL AND id != ?2
         ORDER BY position, id",
    )
    .bind(parent)
    .bind(moving.unwrap_or(""))
    .fetch_all(&mut *conn)
    .await?;

    let len = siblings.len();
    let index = index.unwrap_or(len).min(len);
    if len == 0 {
        return Ok(1.0);
    }
    if index == len {
        return Ok(siblings[len - 1].1 + 1.0);
    }
    if index == 0 {
        return Ok(siblings[0].1 - 1.0);
    }
    let (before, after) = (siblings[index - 1].1, siblings[index].1);
    if after - before > MIN_GAP {
        return Ok(f64::midpoint(before, after));
    }
    for (i, (sid, _)) in siblings.iter().enumerate() {
        sqlx::query("UPDATE bookmarks SET position = ?2, updated_at = ?3 WHERE id = ?1")
            .bind(sid)
            .bind(usize_to_f64(i) + 1.0)
            .bind(now)
            .execute(&mut *conn)
            .await?;
    }
    // Between the renumbered `index` (at `index`) and `index + 1`.
    Ok(usize_to_f64(index) + 0.5)
}

fn usize_to_f64(n: usize) -> f64 {
    f64::from(u32::try_from(n).unwrap_or(u32::MAX))
}

fn clean_title(raw: &str) -> Result<String> {
    let t = raw.trim();
    if t.chars().count() > MAX_TITLE_CHARS {
        return Err(BookmarkError::InvalidInput(format!("title longer than {MAX_TITLE_CHARS} characters")));
    }
    Ok(t.to_owned())
}

fn clean_url(raw: &str) -> Result<(String, String)> {
    if raw.len() > MAX_URL_BYTES {
        return Err(BookmarkError::InvalidInput("url too long".into()));
    }
    let url = url_key::parse_supported(raw)
        .ok_or_else(|| BookmarkError::InvalidInput("not a supported url (http, https, file or ftp)".into()))?;
    let key = url_key::key_of(&url);
    Ok((url.into(), key))
}

/// Only http(s) favicons are kept: `data:` icons from HTML exports can be
/// large and are a cache, not data.
fn clean_favicon(raw: Option<&str>) -> Option<String> {
    let raw = raw?.trim();
    let url = url::Url::parse(raw).ok()?;
    (matches!(url.scheme(), "http" | "https") && raw.len() <= MAX_URL_BYTES).then(|| url.into())
}

fn truncate_chars(s: &str, max: usize) -> String {
    s.chars().take(max).collect()
}

fn like_pattern(term: &str) -> String {
    let mut p = String::with_capacity(term.len() + 2);
    p.push('%');
    for c in term.chars() {
        if matches!(c, '%' | '_' | '\\') {
            p.push('\\');
        }
        p.push(c);
    }
    p.push('%');
    p
}

/// A source timestamp, unless it is missing, before 1990 or in the future.
fn sane_time(t: Option<i64>, now: i64) -> i64 {
    const Y1990: i64 = 631_152_000_000;
    t.filter(|t| (Y1990..=now).contains(t)).unwrap_or(now)
}

enum Prepared {
    Folder { title: String, added_at: Option<i64>, children: Vec<Prepared> },
    Link { title: String, url: String, key: String, added_at: Option<i64>, icon: Option<String> },
}

/// Dedupe and validate an import tree, dropping folders left empty.
fn prepare(nodes: &[ImportNode], seen: &mut HashSet<String>, report: &mut ImportReport) -> Vec<Prepared> {
    let mut out = Vec::new();
    for node in nodes {
        match node {
            ImportNode::Folder { title, added_at, children } => {
                let children = prepare(children, seen, report);
                if !children.is_empty() {
                    let title = match truncate_chars(title.trim(), MAX_TITLE_CHARS) {
                        t if t.is_empty() => "Untitled folder".to_owned(),
                        t => t,
                    };
                    out.push(Prepared::Folder { title, added_at: *added_at, children });
                }
            }
            ImportNode::Link { title, url, added_at, icon } => {
                let Ok((url, key)) = clean_url(url) else {
                    report.skipped_unsupported += 1;
                    continue;
                };
                if !seen.insert(key.clone()) {
                    report.skipped_duplicates += 1;
                    continue;
                }
                out.push(Prepared::Link {
                    title: truncate_chars(title.trim(), MAX_TITLE_CHARS),
                    url,
                    key,
                    added_at: *added_at,
                    icon: clean_favicon(icon.as_deref()),
                });
            }
        }
    }
    out
}

struct NewRow<'a> {
    id: &'a str,
    parent: &'a str,
    kind: Kind,
    title: &'a str,
    url: Option<&'a str>,
    key: Option<&'a str>,
    position: f64,
    created: i64,
    now: i64,
    source: Source,
    icon: Option<&'a str>,
}

async fn insert_row(conn: &mut SqliteConnection, r: &NewRow<'_>) -> Result<()> {
    sqlx::query(
        "INSERT INTO bookmarks (id, parent_id, kind, title, url, url_key, search_key, position, created_at, updated_at, source, favicon_url)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
    )
    .bind(r.id)
    .bind(r.parent)
    .bind(r.kind.as_str())
    .bind(r.title)
    .bind(r.url)
    .bind(r.key)
    .bind(search_key(r.title, r.url))
    .bind(r.position)
    .bind(r.created)
    .bind(r.now)
    .bind(r.source.as_str())
    .bind(r.icon)
    .execute(conn)
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn store() -> BookmarkStore {
        BookmarkStore::open_in_memory().await.unwrap()
    }

    fn link(title: &str, url: &str) -> NewBookmark {
        NewBookmark { title: title.into(), url: Some(url.into()), ..NewBookmark::default() }
    }

    fn folder(title: &str, parent: &str) -> NewBookmark {
        NewBookmark { kind: Some(Kind::Folder), title: title.into(), parent_id: Some(parent.into()), ..NewBookmark::default() }
    }

    async fn child_titles(s: &BookmarkStore, parent: &str) -> Vec<String> {
        let mut kids: Vec<Bookmark> =
            s.list(None).await.unwrap().into_iter().filter(|b| b.parent_id.as_deref() == Some(parent)).collect();
        kids.sort_by(|a, b| a.position.total_cmp(&b.position));
        kids.into_iter().map(|b| b.title).collect()
    }

    #[tokio::test]
    async fn starts_with_the_two_stable_roots() {
        let s = store().await;
        let tree = s.tree().await.unwrap();
        let roots: Vec<_> = tree.iter().map(|n| (n.bookmark.id.as_str(), n.bookmark.title.as_str())).collect();
        assert_eq!(roots, [(BOOKMARKS_BAR_ID, "Bookmarks bar"), (OTHER_BOOKMARKS_ID, "Other bookmarks")]);
        assert!(matches!(s.delete(BOOKMARKS_BAR_ID).await, Err(BookmarkError::RootImmutable)));
        assert!(matches!(s.move_to(OTHER_BOOKMARKS_ID, BOOKMARKS_BAR_ID, None).await, Err(BookmarkError::RootImmutable)));
        assert!(matches!(
            s.update(BOOKMARKS_BAR_ID, BookmarkPatch { title: Some("x".into()), ..BookmarkPatch::default() }).await,
            Err(BookmarkError::RootImmutable)
        ));
    }

    #[tokio::test]
    async fn the_database_file_survives_a_reopen() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("astral").join("bookmarks.sqlite");
        let id = {
            let s = BookmarkStore::open(&path).await.unwrap();
            s.add(link("Kept", "https://kept.example")).await.unwrap().id
        };
        let s = BookmarkStore::open(&path).await.unwrap();
        assert_eq!(s.get(&id).await.unwrap().title, "Kept");
        assert_eq!(s.tree().await.unwrap().len(), 2, "roots are not duplicated");
    }

    #[tokio::test]
    async fn add_validates_and_defaults_to_other_bookmarks() {
        let s = store().await;
        let b = s.add(link("  Rust  ", "https://www.rust-lang.org/learn#top")).await.unwrap();
        assert_eq!(b.parent_id.as_deref(), Some(OTHER_BOOKMARKS_ID));
        assert_eq!((b.title.as_str(), b.kind, b.source), ("Rust", Kind::Bookmark, Source::Astral));
        assert_eq!(b.url.as_deref(), Some("https://www.rust-lang.org/learn#top"));
        assert_eq!(b.created_at, b.updated_at);
        assert!(uuid::Uuid::parse_str(&b.id).is_ok());

        for bad in [
            NewBookmark { title: "x".into(), ..NewBookmark::default() },
            link("x", "javascript:alert(1)"),
            link("x", "not a url"),
            NewBookmark { kind: Some(Kind::Folder), title: "f".into(), url: Some("https://a.example".into()), ..NewBookmark::default() },
            NewBookmark { kind: Some(Kind::Folder), title: "  ".into(), ..NewBookmark::default() },
        ] {
            assert!(matches!(s.add(bad).await, Err(BookmarkError::InvalidInput(_))));
        }
        let into_bookmark = NewBookmark { parent_id: Some(b.id.clone()), ..link("y", "https://y.example") };
        assert!(matches!(s.add(into_bookmark).await, Err(BookmarkError::NotAFolder)));
        let into_nothing = NewBookmark { parent_id: Some("nope".into()), ..link("y", "https://y.example") };
        assert!(matches!(s.add(into_nothing).await, Err(BookmarkError::NotFound)));
    }

    #[tokio::test]
    async fn by_url_matches_the_normalized_url() {
        let s = store().await;
        s.add(link("Ex", "https://Example.com:443/path/#frag")).await.unwrap();
        assert_eq!(s.by_url("https://example.com/path").await.unwrap().len(), 1);
        assert_eq!(s.by_url("https://EXAMPLE.com/path/").await.unwrap().len(), 1);
        assert!(s.by_url("https://example.com/other").await.unwrap().is_empty());
        assert!(s.by_url("about:blank").await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn search_ignores_case_and_accents_and_needs_every_word() {
        let s = store().await;
        s.add(link("Café de la Mañana", "https://cafe.example/menu")).await.unwrap();
        s.add(link("Other", "https://example.com/CAFE")).await.unwrap();
        s.add(link("100% real_deal", "https://pct.example")).await.unwrap();
        let titles = |v: Vec<Bookmark>| v.into_iter().map(|b| b.title).collect::<Vec<_>>();
        assert_eq!(titles(s.search("CAFÉ", None).await.unwrap()), ["Café de la Mañana", "Other"]);
        assert_eq!(titles(s.search("cafe manana", None).await.unwrap()), ["Café de la Mañana"]);
        assert_eq!(titles(s.search("100%", None).await.unwrap()), ["100% real_deal"]);
        assert_eq!(titles(s.search("%", None).await.unwrap()), ["100% real_deal"]);
        assert_eq!(titles(s.search("_", None).await.unwrap()), ["100% real_deal"]);
        assert!(s.search("   ", None).await.unwrap().is_empty());
        assert_eq!(s.search("cafe", Some(1)).await.unwrap().len(), 1);
        // Roots are never search results.
        assert!(s.search("bookmarks", None).await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn ordering_inserts_and_moves_by_index() {
        let s = store().await;
        let p = OTHER_BOOKMARKS_ID;
        let a = s.add(link("a", "https://a.example")).await.unwrap();
        s.add(link("c", "https://c.example")).await.unwrap();
        s.add(NewBookmark { index: Some(1), ..link("b", "https://b.example") }).await.unwrap();
        s.add(NewBookmark { index: Some(0), ..link("first", "https://0.example") }).await.unwrap();
        assert_eq!(child_titles(&s, p).await, ["first", "a", "b", "c"]);

        s.move_to(&a.id, p, Some(3)).await.unwrap();
        assert_eq!(child_titles(&s, p).await, ["first", "b", "c", "a"]);
        s.move_to(&a.id, p, None).await.unwrap();
        assert_eq!(child_titles(&s, p).await, ["first", "b", "c", "a"]);
        s.move_to(&a.id, BOOKMARKS_BAR_ID, None).await.unwrap();
        assert_eq!(child_titles(&s, p).await, ["first", "b", "c"]);
        assert_eq!(child_titles(&s, BOOKMARKS_BAR_ID).await, ["a"]);
    }

    #[tokio::test]
    async fn repeated_midpoint_inserts_renumber_instead_of_colliding() {
        let s = store().await;
        s.add(link("x0", "https://x0.example")).await.unwrap();
        s.add(link("end", "https://end.example")).await.unwrap();
        // Always insert right after the first: halves the same gap each time.
        for i in 1..=80 {
            s.add(NewBookmark { index: Some(1), ..link(&format!("x{i}"), &format!("https://x{i}.example")) }).await.unwrap();
        }
        let titles = child_titles(&s, OTHER_BOOKMARKS_ID).await;
        assert_eq!(titles.len(), 82);
        assert_eq!(titles[0], "x0");
        assert_eq!(titles[1], "x80");
        assert_eq!(titles[80], "x1");
        assert_eq!(titles[81], "end");
        let positions: Vec<f64> = s.list(None).await.unwrap().into_iter().filter(|b| b.parent_id.as_deref() == Some(OTHER_BOOKMARKS_ID)).map(|b| b.position).collect();
        let unique: HashSet<u64> = positions.iter().map(|p| p.to_bits()).collect();
        assert_eq!(unique.len(), positions.len(), "positions are distinct");
    }

    #[tokio::test]
    async fn a_folder_cannot_move_into_itself_or_a_descendant() {
        let s = store().await;
        let f = s.add(folder("F", OTHER_BOOKMARKS_ID)).await.unwrap();
        let g = s.add(folder("G", &f.id)).await.unwrap();
        assert!(matches!(s.move_to(&f.id, &f.id, None).await, Err(BookmarkError::InvalidMove)));
        assert!(matches!(s.move_to(&f.id, &g.id, None).await, Err(BookmarkError::InvalidMove)));
        s.move_to(&g.id, BOOKMARKS_BAR_ID, Some(0)).await.unwrap();
        s.move_to(&f.id, &g.id, None).await.unwrap();
    }

    #[tokio::test]
    async fn update_edits_fields_and_can_move() {
        let s = store().await;
        let f = s.add(folder("F", BOOKMARKS_BAR_ID)).await.unwrap();
        let b = s.add(link("old", "https://old.example")).await.unwrap();
        let patch = BookmarkPatch {
            title: Some("new".into()),
            url: Some("https://new.example/".into()),
            favicon_url: Some("https://new.example/favicon.ico".into()),
            parent_id: Some(f.id.clone()),
            index: None,
        };
        let u = s.update(&b.id, patch).await.unwrap();
        assert_eq!((u.title.as_str(), u.url.as_deref(), u.parent_id.as_deref()), ("new", Some("https://new.example/"), Some(f.id.as_str())));
        assert_eq!(u.favicon_url.as_deref(), Some("https://new.example/favicon.ico"));
        assert!(u.updated_at > b.updated_at);
        assert!(s.by_url("https://old.example").await.unwrap().is_empty());
        assert_eq!(s.by_url("https://new.example").await.unwrap().len(), 1);
        assert_eq!(s.search("new", None).await.unwrap().len(), 1);
        let cleared = s.update(&b.id, BookmarkPatch { favicon_url: Some(String::new()), ..BookmarkPatch::default() }).await.unwrap();
        assert_eq!(cleared.favicon_url, None);
        assert!(matches!(
            s.update(&f.id, BookmarkPatch { url: Some("https://x.example".into()), ..BookmarkPatch::default() }).await,
            Err(BookmarkError::InvalidInput(_))
        ));
    }

    #[tokio::test]
    async fn delete_tombstones_recursively_and_since_reports_it() {
        let s = store().await;
        let f = s.add(folder("F", OTHER_BOOKMARKS_ID)).await.unwrap();
        let g = s.add(folder("G", &f.id)).await.unwrap();
        let inner = s.add(NewBookmark { parent_id: Some(g.id.clone()), ..link("in", "https://in.example") }).await.unwrap();
        let keep = s.add(link("keep", "https://keep.example")).await.unwrap();
        let mark = keep.updated_at;

        let mut gone = s.delete(&f.id).await.unwrap();
        gone.sort();
        let mut expected = vec![f.id.clone(), g.id.clone(), inner.id.clone()];
        expected.sort();
        assert_eq!(gone, expected);

        // Live views no longer show them.
        assert!(matches!(s.get(&inner.id).await, Err(BookmarkError::NotFound)));
        assert!(s.by_url("https://in.example").await.unwrap().is_empty());
        assert!(s.search("in.example", None).await.unwrap().is_empty());
        assert_eq!(s.list(None).await.unwrap().len(), 3, "two roots and `keep`");
        assert!(matches!(s.delete(&f.id).await, Err(BookmarkError::NotFound)));

        // The change feed carries the tombstones, newer than anything before.
        let changes = s.list(Some(mark)).await.unwrap();
        assert_eq!(changes.len(), 3);
        assert!(changes.iter().all(|b| b.deleted_at.is_some() && b.updated_at > mark));

        // A re-add of a deleted URL is a new bookmark, not a duplicate.
        s.add(link("again", "https://in.example")).await.unwrap();

        // Purge drops old tombstones only.
        assert_eq!(s.purge_tombstones(0).await.unwrap(), 0);
        assert_eq!(s.purge_tombstones(i64::MAX).await.unwrap(), 3);
        assert!(s.list(Some(0)).await.unwrap().iter().all(|b| b.deleted_at.is_none()));
    }

    #[tokio::test]
    async fn every_write_gets_a_strictly_newer_stamp() {
        let s = store().await;
        let mut last = 0;
        for i in 0..20 {
            let b = s.add(link("t", &format!("https://t{i}.example"))).await.unwrap();
            assert!(b.updated_at > last);
            last = b.updated_at;
        }
    }

    fn sample_import() -> Vec<ImportNode> {
        let l = |t: &str, u: &str| ImportNode::Link { title: t.into(), url: u.into(), added_at: Some(1_600_000_000_000), icon: None };
        vec![
            ImportNode::Folder {
                title: "Bookmarks bar".into(),
                added_at: None,
                children: vec![
                    l("Existing", "https://EXISTING.example/"),
                    l("New", "https://new.example"),
                    ImportNode::Folder { title: "Only dupes".into(), added_at: None, children: vec![l("dup", "https://new.example/#x")] },
                    ImportNode::Folder { title: "Dev".into(), added_at: None, children: vec![l("Rust", "https://rust-lang.org")] },
                ],
            },
            l("Bookmarklet", "javascript:void(0)"),
            ImportNode::Folder { title: "Empty".into(), added_at: None, children: vec![] },
        ]
    }

    #[tokio::test]
    async fn import_dedupes_keeps_structure_and_drops_empty_folders() {
        let s = store().await;
        s.add(link("mine", "https://existing.example")).await.unwrap();

        let r = s.import("Imported from Chrome (Personal)", Source::Chrome, &sample_import()).await.unwrap();
        assert_eq!((r.added, r.skipped_duplicates, r.skipped_unsupported, r.folders), (2, 2, 1, 3));
        let top = r.folder_id.clone().unwrap();
        let top_row = s.get(&top).await.unwrap();
        assert_eq!((top_row.title.as_str(), top_row.parent_id.as_deref()), ("Imported from Chrome (Personal)", Some(OTHER_BOOKMARKS_ID)));
        assert_eq!(child_titles(&s, &top).await, ["Bookmarks bar"]);
        let bar = s.list(None).await.unwrap().into_iter().find(|b| b.parent_id.as_deref() == Some(top.as_str())).unwrap();
        assert_eq!(child_titles(&s, &bar.id).await, ["New", "Dev"]);
        let new = &s.by_url("https://new.example").await.unwrap()[0];
        assert_eq!((new.source, new.created_at), (Source::Chrome, 1_600_000_000_000));

        // Importing the same thing again adds nothing and creates no folder.
        let again = s.import("Imported from Chrome (Personal)", Source::Chrome, &sample_import()).await.unwrap();
        assert_eq!((again.added, again.skipped_duplicates, again.folders, again.folder_id), (0, 4, 0, None));
    }

    #[tokio::test]
    async fn netscape_export_then_import_round_trips() {
        let a = store().await;
        let dev = a.add(folder("Dev & <Tools>", BOOKMARKS_BAR_ID)).await.unwrap();
        a.add(NewBookmark { parent_id: Some(dev.id.clone()), ..link("Rust \"book\"", "https://doc.rust-lang.org/book/") }).await.unwrap();
        a.add(NewBookmark { parent_id: Some(BOOKMARKS_BAR_ID.into()), ..link("Bar link", "https://bar.example/?a=1&b=2") }).await.unwrap();
        a.add(link("Loose — ñ", "https://loose.example")).await.unwrap();
        let nested = a.add(folder("Nested", OTHER_BOOKMARKS_ID)).await.unwrap();
        a.add(NewBookmark { parent_id: Some(nested.id.clone()), ..link("Deep", "https://deep.example") }).await.unwrap();

        let (html, count) = a.export_html().await.unwrap();
        assert_eq!(count, 4);
        assert!(html.starts_with("<!DOCTYPE NETSCAPE-Bookmark-file-1>"));
        assert!(html.contains("PERSONAL_TOOLBAR_FOLDER=\"true\">Bookmarks bar</H3>"));
        assert!(html.contains("Dev &amp; &lt;Tools&gt;") && html.contains("?a=1&amp;b=2"));

        let parsed = super::super::netscape::parse(&html).unwrap();
        let b = store().await;
        let r = b.import("Imported from HTML (x.html)", Source::Html, &parsed).await.unwrap();
        assert_eq!((r.added, r.skipped_duplicates, r.skipped_unsupported), (4, 0, 0));
        let top = r.folder_id.unwrap();
        assert_eq!(child_titles(&b, &top).await, ["Bookmarks bar", "Loose — ñ", "Nested"]);
        let all = b.list(None).await.unwrap();
        // Imported rows only: store `b` has its own "Bookmarks bar" root.
        let find = |t: &str| all.iter().find(|x| x.title == t && x.parent_id.is_some()).unwrap().clone();
        assert_ne!(find("Bookmarks bar").id, BOOKMARKS_BAR_ID);
        assert_eq!(child_titles(&b, &find("Bookmarks bar").id).await, ["Dev & <Tools>", "Bar link"]);
        assert_eq!(child_titles(&b, &find("Dev & <Tools>").id).await, ["Rust \"book\""]);
        assert_eq!(find("Bar link").url.as_deref(), Some("https://bar.example/?a=1&b=2"));
        // ADD_DATE is in seconds: the created time survives to the second.
        let orig = a.by_url("https://deep.example").await.unwrap()[0].created_at;
        assert_eq!(find("Deep").created_at, orig / 1000 * 1000);
    }
}
