//! Chromium-family `Bookmarks` files (Chrome, Edge, Brave, Arc, Opera, Opera GX, Vivaldi).
//!
//! One JSON file per profile: `{"roots": {"bookmark_bar": node, "other": node,
//! "synced": node}}`, where a node is `{"type": "folder", "name", "children"}`
//! or `{"type": "url", "name", "url"}` and `date_added` is a string of
//! microseconds since 1601-01-01 (the Windows epoch). `serde_json`'s recursion
//! limit (128) bounds how deep a file can nest.

use std::collections::HashMap;
use std::path::Path;

use serde::Deserialize;

use super::{BookmarkError, ImportNode, Result};

/// Microseconds between 1601-01-01 and 1970-01-01, divided down to ms.
const WINDOWS_EPOCH_OFFSET_MS: i64 = 11_644_473_600_000;

#[derive(Deserialize)]
struct File {
    roots: HashMap<String, serde_json::Value>,
}

#[derive(Deserialize)]
struct Node {
    #[serde(default)]
    name: String,
    #[serde(rename = "type", default)]
    kind: String,
    #[serde(default)]
    url: Option<String>,
    #[serde(default)]
    date_added: Option<String>,
    #[serde(default)]
    children: Vec<Node>,
}

/// The roots in Chromium's display order, with a title for a nameless one.
const KNOWN_ROOTS: [(&str, &str); 3] =
    [("bookmark_bar", "Bookmarks bar"), ("other", "Other bookmarks"), ("synced", "Mobile bookmarks")];

/// Parse a `Bookmarks` file: one folder per root, in display order.
///
/// # Errors
/// `Parse` if it is not Chromium's format.
pub fn parse(json: &str) -> Result<Vec<ImportNode>> {
    let file: File = serde_json::from_str(json).map_err(|e| BookmarkError::Parse(e.to_string()))?;
    let mut roots = file.roots;
    let mut out = Vec::new();
    for (key, fallback) in KNOWN_ROOTS {
        if let Some(value) = roots.remove(key) {
            push_root(&mut out, value, fallback);
        }
    }
    // Anything else under `roots` that is shaped like a folder, in key order.
    let mut rest: Vec<_> = roots.into_iter().collect();
    rest.sort_by(|a, b| a.0.cmp(&b.0));
    for (_, value) in rest {
        push_root(&mut out, value, "Bookmarks");
    }
    Ok(out)
}

/// Read and parse the file at `path`.
///
/// # Errors
/// `NeedsFullDiskAccess` / `SourceUnreadable` if it cannot be read, `Parse`
/// if it is malformed.
pub fn read(path: &Path) -> Result<Vec<ImportNode>> {
    let json = std::fs::read_to_string(path).map_err(|e| super::source_read_error(&e))?;
    parse(&json)
}

fn push_root(out: &mut Vec<ImportNode>, value: serde_json::Value, fallback: &str) {
    let Ok(node) = serde_json::from_value::<Node>(value) else { return };
    if node.kind != "folder" {
        return;
    }
    let title = if node.name.trim().is_empty() { fallback.to_owned() } else { node.name };
    out.push(ImportNode::Folder {
        title,
        added_at: chrome_time(node.date_added.as_deref()),
        children: node.children.into_iter().filter_map(convert).collect(),
    });
}

fn convert(node: Node) -> Option<ImportNode> {
    let added_at = chrome_time(node.date_added.as_deref());
    match node.kind.as_str() {
        "url" => Some(ImportNode::Link { title: node.name, url: node.url?, added_at, icon: None }),
        "folder" => Some(ImportNode::Folder {
            title: node.name,
            added_at,
            children: node.children.into_iter().filter_map(convert).collect(),
        }),
        _ => None,
    }
}

/// Chromium time (µs since 1601, as a decimal string) to epoch ms.
fn chrome_time(raw: Option<&str>) -> Option<i64> {
    let micros: i64 = raw?.parse().ok()?;
    (micros > 0).then(|| micros / 1000 - WINDOWS_EPOCH_OFFSET_MS)
}

/// Profile directories with a display name, from `Local State`
/// (`profile.info_cache.<dir>.name`). Empty if the file is missing or odd.
#[must_use]
pub fn profile_names(local_state: &str) -> HashMap<String, String> {
    let Ok(value) = serde_json::from_str::<serde_json::Value>(local_state) else { return HashMap::new() };
    value
        .pointer("/profile/info_cache")
        .and_then(serde_json::Value::as_object)
        .map(|cache| {
            cache
                .iter()
                .filter_map(|(dir, info)| {
                    let name = info.get("name")?.as_str()?.trim();
                    (!name.is_empty()).then(|| (dir.clone(), name.to_owned()))
                })
                .collect()
        })
        .unwrap_or_default()
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// Trimmed from a real Chrome profile's `Bookmarks` (values replaced).
    pub(crate) const FIXTURE: &str = r#"{
   "checksum": "0123456789abcdef0123456789abcdef",
   "roots": {
      "bookmark_bar": {
         "children": [ {
            "date_added": "13340000000000000",
            "guid": "8b4e3b8e-0000-4000-8000-000000000001",
            "id": "5",
            "name": "Example",
            "type": "url",
            "url": "https://example.com/"
         }, {
            "children": [ {
               "date_added": "13340000001000000",
               "id": "7",
               "name": "Rust",
               "type": "url",
               "url": "https://www.rust-lang.org/"
            } ],
            "date_added": "13340000000500000",
            "date_modified": "0",
            "id": "6",
            "name": "Dev",
            "type": "folder"
         } ],
         "date_added": "13339999999000000",
         "id": "1",
         "name": "Bookmarks bar",
         "type": "folder"
      },
      "other": {
         "children": [ {
            "date_added": "13340000002000000",
            "id": "8",
            "name": "News",
            "type": "url",
            "url": "https://news.ycombinator.com/"
         } ],
         "date_added": "13339999999000000",
         "id": "2",
         "name": "",
         "type": "folder"
      },
      "synced": {
         "children": [ ],
         "id": "3",
         "name": "Mobile bookmarks",
         "type": "folder"
      }
   },
   "sync_metadata": "ignored",
   "version": 1
}"#;

    #[test]
    fn parses_roots_in_order_with_structure_and_dates() {
        let roots = parse(FIXTURE).unwrap();
        let names: Vec<_> = roots
            .iter()
            .map(|r| match r {
                ImportNode::Folder { title, .. } => title.as_str(),
                ImportNode::Link { .. } => "link",
            })
            .collect();
        assert_eq!(names, ["Bookmarks bar", "Other bookmarks", "Mobile bookmarks"]);
        assert_eq!(ImportNode::count_links(&roots), 3);

        let ImportNode::Folder { children, .. } = &roots[0] else { panic!() };
        let ImportNode::Link { url, added_at, .. } = &children[0] else { panic!() };
        assert_eq!(url, "https://example.com/");
        // 13340000000000000 µs since 1601 = 1695526400000 ms since 1970.
        assert_eq!(*added_at, Some(1_695_526_400_000));
        let ImportNode::Folder { title, children: dev, .. } = &children[1] else { panic!() };
        assert_eq!((title.as_str(), dev.len()), ("Dev", 1));
    }

    #[test]
    fn rejects_other_json() {
        assert!(matches!(parse(r#"{"hello": 1}"#), Err(BookmarkError::Parse(_))));
        assert!(matches!(parse("not json"), Err(BookmarkError::Parse(_))));
    }

    #[test]
    fn reads_profile_names_from_local_state() {
        let names = profile_names(r#"{"profile":{"info_cache":{"Default":{"name":"Personal"},"Profile 2":{"name":"Work"},"Profile 3":{}}}}"#);
        assert_eq!(names.get("Default").map(String::as_str), Some("Personal"));
        assert_eq!(names.get("Profile 2").map(String::as_str), Some("Work"));
        assert!(!names.contains_key("Profile 3"));
        assert!(profile_names("garbage").is_empty());
    }
}
