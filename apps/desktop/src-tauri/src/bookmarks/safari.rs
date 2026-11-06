//! Safari: `~/Library/Safari/Bookmarks.plist` (binary plist).
//!
//! macOS protects `~/Library/Safari` with TCC: without Full Disk Access the
//! read fails with `EPERM`, which is reported as
//! [`BookmarkError::NeedsFullDiskAccess`] so the UI can explain it and offer
//! the alternative (Safari → File → Export → Bookmarks, then import the HTML).
//! Nothing triggers a system prompt; the read simply fails.
//!
//! Shape: nested dictionaries with `WebBookmarkType` `WebBookmarkTypeList`
//! (folder: `Title`, `Children`), `WebBookmarkTypeLeaf` (`URLString`,
//! `URIDictionary.title`, Reading List items carry `ReadingList.DateAdded`) or
//! `WebBookmarkTypeProxy` (the History entry; skipped).

use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use plist::{Dictionary, Value};

use super::{BookmarkError, ImportNode, Result};

const MAX_DEPTH: usize = 64;

/// Read and parse the file at `path`.
///
/// # Errors
/// `NeedsFullDiskAccess` on a permission refusal, `SourceUnreadable` for any
/// other read failure, `Parse` if it is not Safari's format.
pub fn read(path: &Path) -> Result<Vec<ImportNode>> {
    let bytes = std::fs::read(path).map_err(|e| super::source_read_error(&e))?;
    parse(&bytes)
}

/// Parse a Safari bookmarks plist (binary or XML).
///
/// # Errors
/// `Parse` if it is not Safari's format.
pub fn parse(bytes: &[u8]) -> Result<Vec<ImportNode>> {
    let value = Value::from_reader(std::io::Cursor::new(bytes)).map_err(|e| BookmarkError::Parse(e.to_string()))?;
    let root = value.as_dictionary().ok_or_else(|| BookmarkError::Parse("plist root is not a dictionary".into()))?;
    if root.get("WebBookmarkType").and_then(Value::as_string) != Some("WebBookmarkTypeList") {
        return Err(BookmarkError::Parse("not a Safari bookmarks file".into()));
    }
    Ok(children(root, 0))
}

fn children(folder: &Dictionary, depth: usize) -> Vec<ImportNode> {
    let mut out = Vec::new();
    let Some(items) = folder.get("Children").and_then(Value::as_array) else { return out };
    for item in items.iter().filter_map(Value::as_dictionary) {
        match item.get("WebBookmarkType").and_then(Value::as_string) {
            Some("WebBookmarkTypeList") => {
                let raw = item.get("Title").and_then(Value::as_string).unwrap_or_default();
                let title = match raw {
                    "BookmarksBar" => "Favorites",
                    "BookmarksMenu" => "Bookmarks Menu",
                    "com.apple.ReadingList" => "Reading List",
                    other => other,
                };
                let inner = children(item, depth + 1);
                if depth + 1 < MAX_DEPTH {
                    out.push(ImportNode::Folder { title: title.to_owned(), added_at: None, children: inner });
                } else {
                    out.extend(inner);
                }
            }
            Some("WebBookmarkTypeLeaf") => {
                let Some(url) = item.get("URLString").and_then(Value::as_string) else { continue };
                let title = item
                    .get("URIDictionary")
                    .and_then(Value::as_dictionary)
                    .and_then(|d| d.get("title"))
                    .and_then(Value::as_string)
                    .unwrap_or_default();
                let added_at = item
                    .get("ReadingList")
                    .and_then(Value::as_dictionary)
                    .and_then(|d| d.get("DateAdded"))
                    .and_then(Value::as_date)
                    .and_then(|d| SystemTime::from(d).duration_since(UNIX_EPOCH).ok())
                    .and_then(|d| i64::try_from(d.as_millis()).ok());
                out.push(ImportNode::Link { title: title.to_owned(), url: url.to_owned(), added_at, icon: None });
            }
            _ => {}
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const FIXTURE: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>WebBookmarkType</key><string>WebBookmarkTypeList</string>
  <key>Title</key><string></string>
  <key>Children</key><array>
    <dict><key>WebBookmarkType</key><string>WebBookmarkTypeProxy</string><key>Title</key><string>History</string></dict>
    <dict><key>WebBookmarkType</key><string>WebBookmarkTypeList</string><key>Title</key><string>BookmarksBar</string>
      <key>Children</key><array>
        <dict><key>WebBookmarkType</key><string>WebBookmarkTypeLeaf</string>
          <key>URLString</key><string>https://www.apple.com/</string>
          <key>URIDictionary</key><dict><key>title</key><string>Apple</string></dict></dict>
        <dict><key>WebBookmarkType</key><string>WebBookmarkTypeList</string><key>Title</key><string>Work</string>
          <key>Children</key><array>
            <dict><key>WebBookmarkType</key><string>WebBookmarkTypeLeaf</string>
              <key>URLString</key><string>https://example.com/w</string>
              <key>URIDictionary</key><dict><key>title</key><string>W</string></dict></dict>
          </array></dict>
      </array></dict>
    <dict><key>WebBookmarkType</key><string>WebBookmarkTypeList</string><key>Title</key><string>com.apple.ReadingList</string>
      <key>Children</key><array>
        <dict><key>WebBookmarkType</key><string>WebBookmarkTypeLeaf</string>
          <key>URLString</key><string>https://example.com/later</string>
          <key>ReadingList</key><dict><key>DateAdded</key><date>2024-01-02T03:04:05Z</date></dict>
          <key>URIDictionary</key><dict><key>title</key><string>Later</string></dict></dict>
      </array></dict>
  </array>
</dict></plist>"#;

    #[test]
    fn parses_folders_leaves_and_reading_list() {
        let nodes = parse(FIXTURE.as_bytes()).unwrap();
        let summary: Vec<_> = nodes
            .iter()
            .map(|n| match n {
                ImportNode::Folder { title, children, .. } => (title.as_str(), children.len()),
                ImportNode::Link { .. } => ("link", 0),
            })
            .collect();
        assert_eq!(summary, [("Favorites", 2), ("Reading List", 1)]);
        assert_eq!(ImportNode::count_links(&nodes), 3);
        let ImportNode::Folder { children, .. } = &nodes[1] else { panic!() };
        let ImportNode::Link { added_at, title, .. } = &children[0] else { panic!() };
        assert_eq!((title.as_str(), *added_at), ("Later", Some(1_704_164_645_000)));
    }

    #[test]
    fn rejects_other_plists() {
        let other = r#"<?xml version="1.0"?><plist version="1.0"><dict><key>a</key><string>b</string></dict></plist>"#;
        assert!(matches!(parse(other.as_bytes()), Err(BookmarkError::Parse(_))));
    }

    #[cfg(unix)]
    #[test]
    fn a_permission_refusal_asks_for_full_disk_access() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("Bookmarks.plist");
        std::fs::write(&path, FIXTURE).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o000)).unwrap();
        // Root can read a 000 file; only assert when the refusal happened.
        if std::fs::read(&path).is_err() {
            assert!(matches!(read(&path), Err(BookmarkError::NeedsFullDiskAccess)));
        }
    }
}
