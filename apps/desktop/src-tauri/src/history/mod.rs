//! Local browsing history for the address bar's suggestions (issue #132,
//! `docs/Astral_Bookmarks.md`, section "Historial").
//!
//! Everything stays on the device: one SQLite file,
//! `<data dir>/astral/history.sqlite`. Nothing here touches the network, and
//! **no MCP tool and no `astral-mcp` path reads it**: the only readers are the
//! main-window commands in `commands/history.rs`.
//!
//! ## What is recorded
//!
//! [`sanitize_url`] is the single gate: only `http`/`https`, never a URL with
//! userinfo (`user:pass@`, dropped entirely rather than scrubbed), the
//! `#fragment` stripped, absurdly long URLs dropped. Private (ephemeral)
//! panels, agent-opened panels and the "save history" switch are checked by the
//! caller (`commands/history.rs`) before anything gets here.
//!
//! ## Ranking
//!
//! "Frecency": `(visits + 2 * typed) * 0.5^(age / 30 days)`, plus a bonus when
//! the query is a prefix of the host (with or without `www.`). Local bookmarks
//! are merged in by URL and marked `bookmark`.

use std::collections::HashMap;
use std::path::Path;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions};
use sqlx::{Row, SqlitePool};

/// Most rows kept; the oldest by `last_visit_ms` are pruned past it.
pub const MAX_ROWS: i64 = 10_000;
/// A URL longer than this is not recorded.
const MAX_URL_BYTES: usize = 2048;
const MAX_TITLE_CHARS: usize = 300;
/// How long a typed URL waits for its page to load.
pub const TYPED_TTL: Duration = Duration::from_secs(30);
pub const DEFAULT_LIMIT: usize = 6;
pub const MAX_LIMIT: usize = 20;
const MAX_QUERY_CHARS: usize = 200;
/// Candidates pulled from SQLite before ranking.
const CANDIDATES: i64 = 400;
const HALF_LIFE_DAYS: f64 = 30.0;
const HOST_PREFIX_BONUS: f64 = 2.0;
/// Score of a bookmark never visited: below one fresh visit, so history leads.
const BOOKMARK_BASE: f64 = 0.5;
/// Multiplier for a visited page that is also bookmarked.
const BOOKMARK_BOOST: f64 = 1.5;
const DAY_MS: f64 = 86_400_000.0;

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS history (
    url           TEXT PRIMARY KEY NOT NULL,
    title         TEXT NOT NULL,
    host          TEXT NOT NULL,
    search_key    TEXT NOT NULL,
    visit_count   INTEGER NOT NULL,
    typed_count   INTEGER NOT NULL,
    last_visit_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS history_by_last ON history (last_visit_ms);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
";

#[derive(Debug, thiserror::Error)]
pub enum HistoryError {
    #[error("history storage error: {0}")]
    Storage(#[from] sqlx::Error),
    #[error("history: {0}")]
    Io(String),
}

pub type Result<T> = std::result::Result<T, HistoryError>;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    History,
    Bookmark,
}

/// One suggestion, as the frontend receives it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Suggestion {
    pub url: String,
    pub title: String,
    pub visit_count: i64,
    pub last_visit_ms: i64,
    pub source: Source,
    /// Ranking score; never sent to the frontend.
    #[serde(skip)]
    pub score: f64,
}

/// A local bookmark offered to [`merge_bookmarks`].
#[derive(Debug, Clone)]
pub struct BookmarkHit {
    pub url: String,
    pub title: String,
}

#[must_use]
pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
}

/// The one gate on what may be stored. Returns the URL to store and its host,
/// or `None` when it must not be recorded: not http(s), no host, userinfo
/// present, or too long. The fragment is stripped.
#[must_use]
pub fn sanitize_url(raw: &str) -> Option<(String, String)> {
    let mut url = url::Url::parse(raw.trim()).ok()?;
    if !matches!(url.scheme(), "http" | "https") {
        return None;
    }
    if !url.username().is_empty() || url.password().is_some() {
        return None;
    }
    let host = url.host_str()?.to_owned();
    if host.is_empty() {
        return None;
    }
    url.set_fragment(None);
    let s = url.to_string();
    (s.len() <= MAX_URL_BYTES).then_some((s, host))
}

fn host_without_www(host: &str) -> &str {
    host.strip_prefix("www.").unwrap_or(host)
}

fn clean_title(t: &str) -> String {
    t.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(MAX_TITLE_CHARS).collect()
}

fn like_pattern(term: &str) -> String {
    let mut out = String::from("%");
    for c in term.chars() {
        if matches!(c, '%' | '_' | '\\') {
            out.push('\\');
        }
        out.push(c);
    }
    out.push('%');
    out
}

/// Recency-decayed visits, typed visits counting double.
#[must_use]
pub fn frecency(visit_count: i64, typed_count: i64, last_visit_ms: i64, now: i64) -> f64 {
    #[allow(clippy::cast_precision_loss)]
    let weight = (visit_count + 2 * typed_count) as f64;
    #[allow(clippy::cast_precision_loss)]
    let age_days = ((now - last_visit_ms).max(0) as f64) / DAY_MS;
    weight * 0.5_f64.powf(age_days / HALF_LIFE_DAYS)
}

/// URLs the user typed that have not loaded yet (see [`TypedPending`]).
#[derive(Default)]
pub struct TypedPending {
    map: Mutex<HashMap<String, Instant>>,
}

impl TypedPending {
    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<String, Instant>> {
        self.map.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// The user submitted `url`; it counts as typed if it loads within the TTL.
    /// A URL that would not be recorded is not held.
    pub fn note(&self, url: &str, now: Instant) {
        let Some((url, _)) = sanitize_url(url) else { return };
        let mut map = self.lock();
        map.retain(|_, t| now.saturating_duration_since(*t) < TYPED_TTL);
        if map.len() >= 64 {
            return;
        }
        map.insert(url, now);
    }

    /// Whether `url` was typed (and still fresh); consumes the mark.
    pub fn take(&self, url: &str, now: Instant) -> bool {
        self.lock().remove(url).is_some_and(|t| now.saturating_duration_since(t) < TYPED_TTL)
    }

    pub fn clear(&self) {
        self.lock().clear();
    }
}

pub struct HistoryStore {
    pool: SqlitePool,
}

impl HistoryStore {
    /// Open (or create) the database file at `path`.
    ///
    /// # Errors
    /// `Io` if the directory cannot be created, `Storage` if SQLite fails.
    pub async fn open(path: &Path) -> Result<Self> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(|e| HistoryError::Io(e.to_string()))?;
        }
        let options = SqliteConnectOptions::new()
            .filename(path)
            .create_if_missing(true)
            .journal_mode(SqliteJournalMode::Wal)
            .busy_timeout(Duration::from_secs(5));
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
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .idle_timeout(None)
            .max_lifetime(None)
            .connect_with(options)
            .await?;
        Self::init(pool).await
    }

    async fn init(pool: SqlitePool) -> Result<Self> {
        sqlx::raw_sql(SCHEMA).execute(&pool).await?;
        Ok(Self { pool })
    }

    /// Record one visit. Returns `false` when `raw_url` is not recordable.
    /// An empty `title` keeps the stored one. Prunes past [`MAX_ROWS`].
    ///
    /// # Errors
    /// `Storage`.
    pub async fn record_visit(&self, raw_url: &str, title: &str, typed: bool, now: i64) -> Result<bool> {
        self.record_visit_capped(raw_url, title, typed, now, MAX_ROWS).await
    }

    async fn record_visit_capped(&self, raw_url: &str, title: &str, typed: bool, now: i64, max_rows: i64) -> Result<bool> {
        let Some((url, host)) = sanitize_url(raw_url) else { return Ok(false) };
        let title = clean_title(title);
        let key = format!("{} {}", url.to_lowercase(), title.to_lowercase());
        sqlx::query(
            "INSERT INTO history (url, title, host, search_key, visit_count, typed_count, last_visit_ms)
             VALUES (?1, ?2, ?3, ?4, 1, ?5, ?6)
             ON CONFLICT(url) DO UPDATE SET
                 title = CASE WHEN excluded.title = '' THEN history.title ELSE excluded.title END,
                 search_key = CASE WHEN excluded.title = '' THEN history.search_key ELSE excluded.search_key END,
                 visit_count = history.visit_count + 1,
                 typed_count = history.typed_count + excluded.typed_count,
                 last_visit_ms = excluded.last_visit_ms",
        )
        .bind(&url)
        .bind(&title)
        .bind(host.to_lowercase())
        .bind(key)
        .bind(i64::from(typed))
        .bind(now)
        .execute(&self.pool)
        .await?;
        self.prune(max_rows).await?;
        Ok(true)
    }

    /// Keep at most `max_rows` rows, dropping the oldest by `last_visit_ms`.
    ///
    /// # Errors
    /// `Storage`.
    pub async fn prune(&self, max_rows: i64) -> Result<()> {
        sqlx::query(
            "DELETE FROM history WHERE url IN (
                 SELECT url FROM history ORDER BY last_visit_ms ASC, url ASC
                 LIMIT MAX((SELECT COUNT(*) FROM history) - ?1, 0))",
        )
        .bind(max_rows)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Ranked history matches for `text` (every word must appear in the URL or
    /// title, case-insensitively). Empty text gives nothing.
    ///
    /// # Errors
    /// `Storage`.
    pub async fn query(&self, text: &str, limit: usize, now: i64) -> Result<Vec<Suggestion>> {
        let text: String = text.trim().chars().take(MAX_QUERY_CHARS).collect::<String>().to_lowercase();
        let terms: Vec<&str> = text.split_whitespace().collect();
        if terms.is_empty() {
            return Ok(Vec::new());
        }
        let mut sql = String::from("SELECT url, title, host, visit_count, typed_count, last_visit_ms FROM history WHERE 1=1");
        for i in 1..=terms.len() {
            sql.push_str(&format!(" AND search_key LIKE ?{i} ESCAPE '\\'"));
        }
        sql.push_str(&format!(" ORDER BY last_visit_ms DESC LIMIT {CANDIDATES}"));
        let mut q = sqlx::query(&sql);
        for t in &terms {
            q = q.bind(like_pattern(t));
        }
        let first = terms[0];
        let mut rows: Vec<Suggestion> = q
            .fetch_all(&self.pool)
            .await?
            .iter()
            .map(|r| {
                let host: String = r.get("host");
                let (visits, typed, last): (i64, i64, i64) = (r.get("visit_count"), r.get("typed_count"), r.get("last_visit_ms"));
                let mut score = frecency(visits, typed, last, now);
                if host.starts_with(first) || host_without_www(&host).starts_with(first) {
                    score *= HOST_PREFIX_BONUS;
                }
                Suggestion { url: r.get("url"), title: r.get("title"), visit_count: visits, last_visit_ms: last, source: Source::History, score }
            })
            .collect();
        rank(&mut rows);
        rows.truncate(limit);
        Ok(rows)
    }

    /// Forget one URL.
    ///
    /// # Errors
    /// `Storage`.
    pub async fn remove(&self, raw_url: &str) -> Result<()> {
        let url = sanitize_url(raw_url).map_or_else(|| raw_url.to_owned(), |(u, _)| u);
        sqlx::query("DELETE FROM history WHERE url = ?1").bind(url).execute(&self.pool).await?;
        Ok(())
    }

    /// Delete every row and compact the file.
    ///
    /// # Errors
    /// `Storage`.
    pub async fn clear(&self) -> Result<()> {
        sqlx::query("DELETE FROM history").execute(&self.pool).await?;
        sqlx::query("VACUUM").execute(&self.pool).await?;
        Ok(())
    }

    pub async fn count(&self) -> Result<i64> {
        Ok(sqlx::query_scalar("SELECT COUNT(*) FROM history").fetch_one(&self.pool).await?)
    }

    /// "Save history" switch; on by default.
    ///
    /// # Errors
    /// `Storage`.
    pub async fn enabled(&self) -> Result<bool> {
        let v: Option<String> = sqlx::query_scalar("SELECT value FROM meta WHERE key = 'enabled'").fetch_optional(&self.pool).await?;
        Ok(v.as_deref() != Some("0"))
    }

    /// Turning it off keeps the existing rows.
    ///
    /// # Errors
    /// `Storage`.
    pub async fn set_enabled(&self, enabled: bool) -> Result<()> {
        sqlx::query("INSERT INTO meta (key, value) VALUES ('enabled', ?1) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
            .bind(if enabled { "1" } else { "0" })
            .execute(&self.pool)
            .await?;
        Ok(())
    }
}

/// Merge bookmark matches into ranked history results, deduped by URL (a page
/// both visited and bookmarked keeps its history counts, is marked `bookmark`
/// and ranks higher). A bookmark whose URL is not recordable (`javascript:`,
/// userinfo, …) is dropped. `history` must be the ranked list from
/// [`HistoryStore::query`], ideally fetched with a larger limit than `limit`.
#[must_use]
pub fn merge_bookmarks(history: Vec<Suggestion>, bookmarks: &[BookmarkHit], limit: usize) -> Vec<Suggestion> {
    let mut all = history;
    for b in bookmarks {
        let Some((url, _)) = sanitize_url(&b.url) else { continue };
        if let Some(s) = all.iter_mut().find(|s| s.url == url) {
            s.source = Source::Bookmark;
            s.score *= BOOKMARK_BOOST;
        } else {
            all.push(Suggestion {
                url,
                title: clean_title(&b.title),
                visit_count: 0,
                last_visit_ms: 0,
                source: Source::Bookmark,
                score: BOOKMARK_BASE,
            });
        }
    }
    rank(&mut all);
    all.truncate(limit);
    all
}

fn rank(rows: &mut [Suggestion]) {
    rows.sort_by(|a, b| b.score.total_cmp(&a.score).then_with(|| a.url.cmp(&b.url)));
}

/// Clamp a caller's limit to `1..=MAX_LIMIT`, default [`DEFAULT_LIMIT`].
#[must_use]
pub fn clamp_limit(limit: Option<usize>) -> usize {
    limit.unwrap_or(DEFAULT_LIMIT).clamp(1, MAX_LIMIT)
}

#[cfg(test)]
mod tests {
    use super::*;

    const DAY: i64 = 86_400_000;
    const NOW: i64 = 1_700_000_000_000;

    async fn store() -> HistoryStore {
        HistoryStore::open_in_memory().await.unwrap()
    }

    #[test]
    fn sanitize_filters_scheme_userinfo_and_fragment() {
        assert_eq!(sanitize_url("https://example.com/a#frag").unwrap().0, "https://example.com/a");
        assert_eq!(sanitize_url("http://example.com").unwrap().1, "example.com");
        assert!(sanitize_url("file:///etc/passwd").is_none());
        assert!(sanitize_url("about:blank").is_none());
        assert!(sanitize_url("javascript:alert(1)").is_none());
        assert!(sanitize_url("data:text/html,hi").is_none());
        assert!(sanitize_url("https://user:pw@example.com/").is_none());
        assert!(sanitize_url("https://user@example.com/").is_none());
        assert!(sanitize_url("not a url").is_none());
        assert!(sanitize_url(&format!("https://e.com/{}", "a".repeat(3000))).is_none());
    }

    #[tokio::test]
    async fn unrecordable_urls_create_no_row() {
        let s = store().await;
        assert!(!s.record_visit("https://u:p@example.com/", "t", false, NOW).await.unwrap());
        assert!(!s.record_visit("chrome://settings", "t", false, NOW).await.unwrap());
        assert_eq!(s.count().await.unwrap(), 0);
    }

    #[tokio::test]
    async fn upsert_counts_and_strips_fragment() {
        let s = store().await;
        s.record_visit("https://example.com/a#one", "Old", false, NOW).await.unwrap();
        s.record_visit("https://example.com/a#two", "New", true, NOW + 5).await.unwrap();
        s.record_visit("https://example.com/a", "", false, NOW + 9).await.unwrap();
        assert_eq!(s.count().await.unwrap(), 1);
        let r = s.query("example", 6, NOW + 10).await.unwrap();
        assert_eq!(r.len(), 1);
        assert_eq!(r[0].visit_count, 3);
        assert_eq!(r[0].title, "New", "an empty title keeps the stored one");
        assert_eq!(r[0].last_visit_ms, NOW + 9);
        let typed: i64 = sqlx::query_scalar("SELECT typed_count FROM history").fetch_one(&s.pool).await.unwrap();
        assert_eq!(typed, 1);
    }

    #[tokio::test]
    async fn matching_is_case_insensitive_on_host_url_and_title_words() {
        let s = store().await;
        s.record_visit("https://www.GitHub.com/rust-lang/rust", "The Rust Programming Language", false, NOW).await.unwrap();
        for q in ["GIT", "github", "www.git", "rust-lang", "programming", "RUST language", "  git  "] {
            assert_eq!(s.query(q, 6, NOW).await.unwrap().len(), 1, "query {q:?}");
        }
        assert!(s.query("gitlab", 6, NOW).await.unwrap().is_empty());
        assert!(s.query("", 6, NOW).await.unwrap().is_empty());
        assert!(s.query("   ", 6, NOW).await.unwrap().is_empty());
        // LIKE wildcards are literal.
        assert!(s.query("%", 6, NOW).await.unwrap().is_empty());
        assert!(s.query("_", 6, NOW).await.unwrap().is_empty());
    }

    #[test]
    fn frecency_decays_and_weighs_typed_visits() {
        assert!(frecency(1, 0, NOW, NOW) > frecency(1, 0, NOW - 60 * DAY, NOW));
        assert!(frecency(1, 1, NOW, NOW) > frecency(2, 0, NOW, NOW));
        assert!((frecency(4, 0, NOW - 30 * DAY, NOW) - 2.0).abs() < 1e-9);
    }

    #[tokio::test]
    async fn ranking_orders_by_frecency_and_host_prefix() {
        let s = store().await;
        // Often visited, long ago.
        for _ in 0..3 {
            s.record_visit("https://old.example.com/", "Old", false, NOW - 120 * DAY).await.unwrap();
        }
        // Visited once, today.
        s.record_visit("https://new.example.com/", "New", false, NOW).await.unwrap();
        // Typed twice, today.
        s.record_visit("https://typed.example.com/", "Typed", true, NOW - 1000).await.unwrap();
        s.record_visit("https://typed.example.com/", "Typed", true, NOW).await.unwrap();
        let r = s.query("example", 6, NOW).await.unwrap();
        let urls: Vec<_> = r.iter().map(|x| x.url.as_str()).collect();
        assert_eq!(urls, ["https://typed.example.com/", "https://new.example.com/", "https://old.example.com/"]);

        // A host prefix match outranks an equally fresh title-only match.
        s.record_visit("https://other.org/", "all about docs", false, NOW).await.unwrap();
        s.record_visit("https://docs.rs/", "Docs", false, NOW).await.unwrap();
        let r = s.query("docs", 6, NOW).await.unwrap();
        assert_eq!(r[0].url, "https://docs.rs/");
        // www. is ignored for the host prefix.
        s.record_visit("https://www.zeta.com/", "z", false, NOW).await.unwrap();
        s.record_visit("https://a.com/zeta-page", "z", false, NOW).await.unwrap();
        assert_eq!(s.query("zeta", 6, NOW).await.unwrap()[0].url, "https://www.zeta.com/");
    }

    #[tokio::test]
    async fn limit_is_respected_and_clamped() {
        let s = store().await;
        for i in 0..30 {
            s.record_visit(&format!("https://site{i}.com/"), "", false, NOW + i).await.unwrap();
        }
        assert_eq!(s.query("site", clamp_limit(None), NOW + 40).await.unwrap().len(), 6);
        assert_eq!(s.query("site", clamp_limit(Some(100)), NOW + 40).await.unwrap().len(), 20);
        assert_eq!(clamp_limit(Some(0)), 1);
    }

    #[test]
    fn typed_pending_expires_and_is_consumed() {
        let p = TypedPending::default();
        let t0 = Instant::now();
        p.note("https://example.com/#x", t0);
        assert!(p.take("https://example.com/", t0 + Duration::from_secs(5)));
        assert!(!p.take("https://example.com/", t0 + Duration::from_secs(6)), "consumed");
        p.note("https://example.com/", t0);
        assert!(!p.take("https://example.com/", t0 + TYPED_TTL + Duration::from_secs(1)), "expired");
        p.note("https://u:p@example.com/", t0);
        p.note("javascript:alert(1)", t0);
        assert!(p.lock().is_empty(), "unrecordable URLs are not held");
        // A URL that never loads creates no row: the pending mark alone writes nothing.
    }

    #[tokio::test]
    async fn prune_drops_the_oldest_by_last_visit() {
        let s = store().await;
        for i in 0..10 {
            s.record_visit_capped(&format!("https://s{i}.com/"), "", false, NOW + i, 5).await.unwrap();
        }
        assert_eq!(s.count().await.unwrap(), 5);
        let r = s.query("s", 20, NOW + 100).await.unwrap();
        let mut urls: Vec<_> = r.into_iter().map(|x| x.url).collect();
        urls.sort();
        assert_eq!(urls, ["https://s5.com/", "https://s6.com/", "https://s7.com/", "https://s8.com/", "https://s9.com/"]);
    }

    #[tokio::test]
    async fn remove_clear_and_enabled() {
        let s = store().await;
        s.record_visit("https://a.com/x#f", "A", false, NOW).await.unwrap();
        s.record_visit("https://b.com/", "B", false, NOW).await.unwrap();
        s.remove("https://a.com/x#other").await.unwrap();
        assert_eq!(s.count().await.unwrap(), 1);
        assert!(s.enabled().await.unwrap(), "on by default");
        s.set_enabled(false).await.unwrap();
        assert!(!s.enabled().await.unwrap());
        assert_eq!(s.count().await.unwrap(), 1, "turning it off keeps rows");
        s.set_enabled(true).await.unwrap();
        assert!(s.enabled().await.unwrap());
        s.clear().await.unwrap();
        assert_eq!(s.count().await.unwrap(), 0);
    }

    fn bm(url: &str, title: &str) -> BookmarkHit {
        BookmarkHit { url: url.into(), title: title.into() }
    }

    #[tokio::test]
    async fn bookmarks_merge_dedupes_by_url_and_marks_source() {
        let s = store().await;
        s.record_visit("https://example.com/a", "A", false, NOW).await.unwrap();
        s.record_visit("https://example.com/b", "B", false, NOW).await.unwrap();
        let hist = s.query("example", 20, NOW).await.unwrap();
        let merged = merge_bookmarks(
            hist,
            &[
                bm("https://example.com/b#frag", "B bookmark"),
                bm("https://example.com/c", "C"),
                bm("javascript:alert(1)", "bad"),
                bm("https://u:p@example.com/d", "userinfo"),
            ],
            6,
        );
        let find = |u: &str| merged.iter().find(|x| x.url == u).unwrap_or_else(|| panic!("{u} missing"));
        assert_eq!(merged.len(), 3, "deduped, unsafe bookmarks dropped: {merged:?}");
        assert_eq!(find("https://example.com/a").source, Source::History);
        let b = find("https://example.com/b");
        assert_eq!((b.source, b.visit_count), (Source::Bookmark, 1), "history counts kept");
        let c = find("https://example.com/c");
        assert_eq!((c.source, c.visit_count), (Source::Bookmark, 0));
        // Bookmarked + visited outranks visited only.
        assert_eq!(merged[0].url, "https://example.com/b");
        assert_eq!(merge_bookmarks(Vec::new(), &[bm("https://x.com/", "X"), bm("https://y.com/", "Y")], 1).len(), 1);
    }

    #[tokio::test]
    async fn merges_with_the_real_bookmarks_store() {
        use crate::bookmarks::{BookmarkStore, NewBookmark};
        let b = BookmarkStore::open_in_memory().await.unwrap();
        b.add(NewBookmark { title: "Example docs".into(), url: Some("https://example.com/docs".into()), ..Default::default() })
            .await
            .unwrap();
        let hits: Vec<BookmarkHit> = b
            .search("example", Some(20))
            .await
            .unwrap()
            .into_iter()
            .filter_map(|x| x.url.map(|url| BookmarkHit { url, title: x.title }))
            .collect();
        let merged = merge_bookmarks(Vec::new(), &hits, 6);
        assert_eq!(merged.len(), 1);
        assert_eq!(merged[0].source, Source::Bookmark);
    }
}
