//! Firefox bookmarks: `profiles.ini` → `<profile>/places.sqlite`.
//!
//! Firefox holds `places.sqlite` open (and recent writes sit in its `-wal`
//! file), so the database and its WAL are first copied into a private
//! temporary directory, and only the copy is opened — read-only. SQLite never
//! opens Firefox's own file, so nothing Astral does can lock, checkpoint or
//! otherwise change it. The copy is deleted when the read ends.
//!
//! `moz_bookmarks` holds the tree (`type` 1 = bookmark, 2 = folder,
//! 3 = separator; `parent`, `position`, `dateAdded` in µs) and `moz_places`
//! the URLs (`moz_bookmarks.fk`). The roots are found by their fixed `guid`s;
//! the tags root is skipped (tags are not folders).

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use sqlx::sqlite::SqliteConnectOptions;
use sqlx::{ConnectOptions, Row};

use super::{BookmarkError, ImportNode, Result};

const MAX_DEPTH: usize = 64;

/// The roots shown to the user, in Firefox's order.
const ROOTS: [(&str, &str); 4] = [
    ("toolbar_____", "Bookmarks Toolbar"),
    ("menu________", "Bookmarks Menu"),
    ("unfiled_____", "Other Bookmarks"),
    ("mobile______", "Mobile Bookmarks"),
];

/// One profile from `profiles.ini`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Profile {
    pub name: String,
    /// The profile directory.
    pub dir: PathBuf,
}

/// The profiles listed in `profiles.ini` (whose directory is `base`).
#[must_use]
pub fn profiles(ini: &str, base: &Path) -> Vec<Profile> {
    let mut out = Vec::new();
    let mut section: Option<String> = None;
    let mut fields: HashMap<String, String> = HashMap::new();
    let mut flush = |section: &Option<String>, fields: &mut HashMap<String, String>| {
        if section.as_deref().is_some_and(|s| s.starts_with("Profile")) {
            if let Some(path) = fields.get("Path") {
                let relative = fields.get("IsRelative").is_none_or(|v| v.trim() == "1");
                let dir = if relative { base.join(path) } else { PathBuf::from(path) };
                let name = fields.get("Name").cloned().unwrap_or_else(|| path.clone());
                out.push(Profile { name, dir });
            }
        }
        fields.clear();
    };
    for line in ini.lines() {
        let line = line.trim();
        if let Some(name) = line.strip_prefix('[').and_then(|l| l.strip_suffix(']')) {
            flush(&section, &mut fields);
            section = Some(name.to_owned());
        } else if let Some((k, v)) = line.split_once('=') {
            fields.insert(k.trim().to_owned(), v.trim().to_owned());
        }
    }
    flush(&section, &mut fields);
    out
}

/// Removes the temporary copy however the read ends.
struct TempCopy(PathBuf);

impl Drop for TempCopy {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// Copy `places` (and its `-wal`) into a fresh private directory.
fn copy_places(places: &Path) -> Result<(TempCopy, PathBuf)> {
    let dir = std::env::temp_dir().join(format!("astral-bookmarks-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&dir).map_err(|e| BookmarkError::Io(e.to_string()))?;
    let guard = TempCopy(dir.clone());
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700));
    }
    let copy = dir.join("places.sqlite");
    std::fs::copy(places, &copy).map_err(|e| super::source_read_error(&e))?;
    let mut wal = places.as_os_str().to_owned();
    wal.push("-wal");
    let wal = PathBuf::from(wal);
    if wal.exists() {
        std::fs::copy(&wal, dir.join("places.sqlite-wal")).map_err(|e| super::source_read_error(&e))?;
    }
    Ok((guard, copy))
}

struct Entry {
    id: i64,
    kind: i64,
    title: String,
    added_us: Option<i64>,
    url: Option<String>,
}

/// Read the bookmarks of the profile whose `places.sqlite` is `places`.
///
/// # Errors
/// `SourceUnreadable` if it cannot be copied or opened, `Parse` if it is not
/// a places database.
pub async fn read(places: &Path) -> Result<Vec<ImportNode>> {
    let places = places.to_owned();
    let (guard, copy) = tokio::task::spawn_blocking(move || copy_places(&places))
        .await
        .map_err(|e| BookmarkError::Io(e.to_string()))??;
    let result = read_copy(&copy).await;
    drop(guard);
    result
}

/// Read the private copy.
async fn read_copy(copy: &Path) -> Result<Vec<ImportNode>> {
    let mut conn = SqliteConnectOptions::new()
        .filename(copy)
        .read_only(true)
        .connect()
        .await
        .map_err(|e| BookmarkError::SourceUnreadable(e.to_string()))?;
    let rows = sqlx::query(
        "SELECT b.id, b.parent, b.type, IFNULL(b.title, '') AS title, b.position, b.dateAdded, b.guid, p.url
         FROM moz_bookmarks b LEFT JOIN moz_places p ON p.id = b.fk
         ORDER BY b.parent, b.position, b.id",
    )
    .fetch_all(&mut conn)
    .await
    .map_err(|e| BookmarkError::Parse(e.to_string()))?;
    let _ = sqlx::Connection::close(conn).await;

    let mut by_parent: HashMap<i64, Vec<Entry>> = HashMap::new();
    let mut root_ids: HashMap<String, i64> = HashMap::new();
    for row in &rows {
        let id: i64 = row.try_get("id").map_err(|e| BookmarkError::Parse(e.to_string()))?;
        let parent: Option<i64> = row.try_get("parent").unwrap_or(None);
        let guid: Option<String> = row.try_get("guid").unwrap_or(None);
        if let Some(g) = guid {
            root_ids.insert(g, id);
        }
        by_parent.entry(parent.unwrap_or(0)).or_default().push(Entry {
            id,
            kind: row.try_get("type").unwrap_or(0),
            title: row.try_get("title").unwrap_or_default(),
            added_us: row.try_get("dateAdded").unwrap_or(None),
            url: row.try_get("url").unwrap_or(None),
        });
    }

    let mut visited = HashSet::new();
    let mut out = Vec::new();
    for (guid, title) in ROOTS {
        if let Some(&id) = root_ids.get(guid) {
            visited.insert(id);
            out.push(ImportNode::Folder {
                title: title.to_owned(),
                added_at: None,
                children: children(id, &mut by_parent, &mut visited, 1),
            });
        }
    }
    Ok(out)
}

fn children(
    parent: i64,
    by_parent: &mut HashMap<i64, Vec<Entry>>,
    visited: &mut HashSet<i64>,
    depth: usize,
) -> Vec<ImportNode> {
    let mut out = Vec::new();
    for e in by_parent.remove(&parent).unwrap_or_default() {
        if !visited.insert(e.id) {
            continue;
        }
        let added_at = e.added_us.filter(|t| *t > 0).map(|t| t / 1000);
        match e.kind {
            1 => {
                if let Some(url) = e.url {
                    out.push(ImportNode::Link { title: e.title, url, added_at, icon: None });
                }
            }
            2 if depth < MAX_DEPTH => out.push(ImportNode::Folder {
                title: e.title,
                added_at,
                children: children(e.id, by_parent, visited, depth + 1),
            }),
            // Too deep: keep the contents, drop the extra level.
            2 => out.extend(children(e.id, by_parent, visited, depth)),
            _ => {}
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A tiny places.sqlite with Firefox's real table shapes (the columns this
    /// importer reads, plus `fk`), built with plain SQL.
    async fn fixture(path: &Path) {
        let mut conn = SqliteConnectOptions::new().filename(path).create_if_missing(true).connect().await.unwrap();
        sqlx::raw_sql(
            "CREATE TABLE moz_places (id INTEGER PRIMARY KEY, url LONGVARCHAR, title LONGVARCHAR);
             CREATE TABLE moz_bookmarks (id INTEGER PRIMARY KEY, type INTEGER, fk INTEGER DEFAULT NULL,
                 parent INTEGER, position INTEGER, title LONGVARCHAR, keyword_id INTEGER,
                 folder_type TEXT, dateAdded INTEGER, lastModified INTEGER, guid TEXT, syncStatus INTEGER NOT NULL DEFAULT 0,
                 syncChangeCounter INTEGER NOT NULL DEFAULT 1);
             INSERT INTO moz_places (id, url) VALUES
                 (1, 'https://www.mozilla.org/'), (2, 'https://developer.mozilla.org/en-US/'),
                 (3, 'place:sort=8&maxResults=10'), (4, 'https://example.com/tagged');
             INSERT INTO moz_bookmarks (id, type, fk, parent, position, title, dateAdded, guid) VALUES
                 (1, 2, NULL, 0, 0, '', 0, 'root________'),
                 (2, 2, NULL, 1, 0, 'menu', 0, 'menu________'),
                 (3, 2, NULL, 1, 1, 'toolbar', 0, 'toolbar_____'),
                 (4, 2, NULL, 1, 2, 'tags', 0, 'tags________'),
                 (5, 2, NULL, 1, 3, 'unfiled', 0, 'unfiled_____'),
                 (6, 2, NULL, 1, 4, 'mobile', 0, 'mobile______'),
                 (10, 1, 1, 3, 1, 'Mozilla', 1700000000000000, 'aaaaaaaaaaaa'),
                 (11, 2, NULL, 3, 0, 'Docs', 1700000000000000, 'bbbbbbbbbbbb'),
                 (12, 1, 2, 11, 0, 'MDN', 1700000001000000, 'cccccccccccc'),
                 (13, 3, NULL, 11, 1, NULL, 1700000001000000, 'dddddddddddd'),
                 (14, 1, 3, 2, 0, 'Recent', 1700000001000000, 'eeeeeeeeeeee'),
                 (15, 2, NULL, 4, 0, 'some-tag', 1700000001000000, 'ffffffffffff'),
                 (16, 1, 4, 15, 0, NULL, 1700000001000000, 'gggggggggggg');",
        )
        .execute(&mut conn)
        .await
        .unwrap();
        sqlx::Connection::close(conn).await.unwrap();
    }

    #[tokio::test]
    async fn reads_roots_folders_order_and_skips_tags_and_separators() {
        let dir = tempfile::tempdir().unwrap();
        let places = dir.path().join("places.sqlite");
        fixture(&places).await;
        let before = std::fs::read(&places).unwrap();

        let roots = read(&places).await.unwrap();

        // The original is byte-for-byte untouched.
        assert_eq!(std::fs::read(&places).unwrap(), before);
        let titles: Vec<_> = roots
            .iter()
            .map(|r| match r {
                ImportNode::Folder { title, children, .. } => (title.as_str(), children.len()),
                ImportNode::Link { .. } => ("link", 0),
            })
            .collect();
        assert_eq!(titles, [("Bookmarks Toolbar", 2), ("Bookmarks Menu", 1), ("Other Bookmarks", 0), ("Mobile Bookmarks", 0)]);
        let ImportNode::Folder { children: toolbar, .. } = &roots[0] else { panic!() };
        // Position order: Docs (0) before Mozilla (1).
        let ImportNode::Folder { title, children: docs, added_at } = &toolbar[0] else { panic!() };
        assert_eq!((title.as_str(), docs.len(), *added_at), ("Docs", 1, Some(1_700_000_000_000)));
        let ImportNode::Link { url, .. } = &toolbar[1] else { panic!() };
        assert_eq!(url, "https://www.mozilla.org/");
        // The tag's entry is not imported; the `place:` query is (the store
        // drops it as unsupported).
        assert_eq!(ImportNode::count_links(&roots), 3);
    }

    #[test]
    fn parses_profiles_ini() {
        let ini = "[Install4F96D1932A9F858E]\nDefault=Profiles/abc.default-release\n\n\
                   [Profile1]\nName=default\nIsRelative=1\nPath=Profiles/xyz.default\n\n\
                   [Profile0]\nName=default-release\nIsRelative=1\nPath=Profiles/abc.default-release\nDefault=1\n\n\
                   [Profile2]\nName=elsewhere\nIsRelative=0\nPath=/data/ff\n\n[General]\nVersion=2\n";
        let base = Path::new("/base");
        let p = profiles(ini, base);
        assert_eq!(p.len(), 3);
        assert_eq!(p[0], Profile { name: "default".into(), dir: base.join("Profiles/xyz.default") });
        assert_eq!(p[1].name, "default-release");
        assert_eq!(p[2].dir, PathBuf::from("/data/ff"));
    }
}
