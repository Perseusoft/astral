//! Folders, order and moves of saved requests (#212).
//!
//! A folder is a directory of `.astral/requests/` (one level). The order the
//! panel shows is kept in `.astral/requests/_order.json`:
//!
//! ```json
//! { "version": 1, "folders": ["orders", "users"], "items": { "": ["ping"], "orders": ["orders/create", "orders/list"] } }
//! ```
//!
//! `items` is keyed by folder (`""` for requests at the top) and lists full
//! ids. [`order_get`] never returns a stale file: ids and folders that no
//! longer exist are dropped, ones the file does not know are appended (sorted),
//! so an order edited by hand or by a `git pull` cannot hide a request.
//! Renames, moves and deletes keep the file in step, and rewrite the items of
//! request collections ([`super::collections`]) that pointed at a moved id.
//!
//! Every name goes through [`model::valid_segment`] and every path through the
//! same no-symlink checks as the request files. Blocking: call from
//! `spawn_blocking`.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use super::tools::{plain_dir, saved_ids};
use super::{collections, model, MAX_REQUESTS};
use crate::testrun;

/// The order file, inside `.astral/requests/`. Not a valid request id (`_`), so no listing sees it.
pub const ORDER_FILE: &str = "_order.json";
/// At most this many folders per project.
pub const MAX_FOLDERS: usize = 100;
/// The order file is at most this large.
const MAX_ORDER_BYTES: u64 = 256 * 1024;

/// The saved order of folders and requests.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Order {
    #[serde(default = "one")]
    pub version: u32,
    /// Folder names, in the order to show them.
    #[serde(default)]
    pub folders: Vec<String>,
    /// Full ids per folder (`""` is the top level), in the order to show them.
    #[serde(default)]
    pub items: BTreeMap<String, Vec<String>>,
}

fn one() -> u32 {
    1
}

impl Default for Order {
    fn default() -> Self {
        Self { version: 1, folders: Vec::new(), items: BTreeMap::new() }
    }
}

fn requests_dir(root: &Path) -> Result<PathBuf, String> {
    plain_dir(root, None)
}

/// The folders that exist on disk (plain directories with a valid name), sorted.
///
/// # Errors
///
/// A link or a non-folder on the way.
pub fn folder_dirs(root: &Path) -> Result<Vec<String>, String> {
    let base = requests_dir(root)?;
    let Ok(rd) = std::fs::read_dir(&base) else { return Ok(Vec::new()) };
    let mut out: Vec<String> = rd
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| model::valid_segment(n))
        .collect();
    out.sort();
    Ok(out)
}

fn order_path(root: &Path) -> Result<PathBuf, String> {
    Ok(requests_dir(root)?.join(ORDER_FILE))
}

/// The file as written: `None` when there is none or it cannot be used (a
/// damaged order file never breaks the panel; the default order applies).
fn read_raw(root: &Path) -> Option<Order> {
    let path = order_path(root).ok()?;
    let m = std::fs::symlink_metadata(&path).ok()?;
    if !m.is_file() || m.len() > MAX_ORDER_BYTES {
        return None;
    }
    let raw: Order = serde_json::from_str(&std::fs::read_to_string(&path).ok()?).ok()?;
    (raw.version == 1).then_some(raw)
}

fn dedup_keep_first(v: &mut Vec<String>) {
    let mut seen = BTreeSet::new();
    v.retain(|s| seen.insert(s.clone()));
}

/// `raw` made consistent with what exists: known first (in the file's order),
/// the rest appended sorted. `""` and every existing folder have an entry.
fn reconcile(raw: &Order, disk_folders: &[String], ids: &[String]) -> Order {
    let mut folders: Vec<String> = raw.folders.iter().filter(|f| disk_folders.contains(f)).cloned().collect();
    dedup_keep_first(&mut folders);
    let rest: Vec<String> = disk_folders.iter().filter(|f| !folders.contains(f)).cloned().collect();
    folders.extend(rest);
    let mut items = BTreeMap::new();
    for key in std::iter::once(String::new()).chain(folders.iter().cloned()) {
        let here = |id: &str| model::split_id(id).0.unwrap_or("") == key;
        let mut list: Vec<String> = raw.items.get(&key).map(|l| l.iter().filter(|id| ids.contains(id) && here(id)).cloned().collect()).unwrap_or_default();
        dedup_keep_first(&mut list);
        let rest: Vec<String> = ids.iter().filter(|id| here(id) && !list.contains(id)).cloned().collect();
        list.extend(rest);
        items.insert(key, list);
    }
    Order { version: 1, folders, items }
}

/// The order to show, consistent with the files on disk.
///
/// # Errors
///
/// A link on the way.
pub fn order_get(root: &Path) -> Result<Order, String> {
    let raw = read_raw(root).unwrap_or_default();
    Ok(reconcile(&raw, &folder_dirs(root)?, &saved_ids(root, None)?))
}

/// Save the order the panel arranged. Names that are not valid are refused;
/// folders and ids that do not exist, and ids listed under the wrong folder,
/// are dropped. Returns what was stored (as [`order_get`] would).
///
/// # Errors
///
/// A bad folder name or id, too many entries, a link on the way, I/O.
pub fn order_set(root: &Path, order: &Order) -> Result<Order, String> {
    if order.version != 1 {
        return Err(format!("unsupported order version {} (this Astral reads 1)", order.version));
    }
    if order.folders.len() > MAX_FOLDERS || order.items.len() > MAX_FOLDERS + 1 || order.items.values().map(Vec::len).sum::<usize>() > MAX_REQUESTS * 2 {
        return Err("the order has too many entries".into());
    }
    if let Some(f) = order.folders.iter().find(|f| !model::valid_segment(f)) {
        return Err(format!("{:?} is not a folder name: 1-64 of a-z, 0-9, -", super::cap_chars(f, 64)));
    }
    for (k, ids) in &order.items {
        if !k.is_empty() && !model::valid_segment(k) {
            return Err(format!("{:?} is not a folder name: 1-64 of a-z, 0-9, -", super::cap_chars(k, 64)));
        }
        if let Some(id) = ids.iter().find(|i| !model::valid_id(i)) {
            return Err(format!("{:?} is not a request id", super::cap_chars(id, 130)));
        }
    }
    let stored = reconcile(order, &folder_dirs(root)?, &saved_ids(root, None)?);
    write_order(root, &stored)?;
    Ok(stored)
}

fn write_order(root: &Path, order: &Order) -> Result<(), String> {
    let path = order_path(root)?;
    match std::fs::symlink_metadata(&path) {
        Ok(m) if !m.is_file() => return Err(format!("{ORDER_FILE} is not a plain file: Astral does not write there")),
        _ => {}
    }
    let dir = path.parent().ok_or("no requests folder")?;
    std::fs::create_dir_all(dir).map_err(|e| format!("could not create the requests folder: {e}"))?;
    requests_dir(root)?;
    let mut text = serde_json::to_string_pretty(order).map_err(|e| e.to_string())?;
    text.push('\n');
    testrun::write_private(&path, text.as_bytes()).map_err(|e| format!("could not save the order: {e}"))
}

/// Edit the order file in place, when there is one (a project that never
/// ordered anything does not get a new file out of a rename).
fn update_order(root: &Path, edit: impl FnOnce(&mut Order)) -> Result<(), String> {
    let Some(mut raw) = read_raw(root) else { return Ok(()) };
    edit(&mut raw);
    write_order(root, &reconcile(&raw, &folder_dirs(root)?, &saved_ids(root, None)?))
}

/// Drop `id` from the saved order (after a delete).
///
/// # Errors
///
/// A link on the way, I/O.
pub fn forget_id(root: &Path, id: &str) -> Result<(), String> {
    update_order(root, |o| o.items.values_mut().for_each(|l| l.retain(|i| i != id)))
}

// ── folders ──────────────────────────────────────────────────────────────────

fn check_folder(name: &str) -> Result<(), String> {
    if model::valid_segment(name) {
        Ok(())
    } else {
        Err(format!("{:?} is not a folder name: 1-64 of a-z, 0-9, - (e.g. orders)", super::cap_chars(name, 64)))
    }
}

fn is_plain_dir(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok_and(|m| m.is_dir())
}

fn exists(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok()
}

/// Create an empty folder.
///
/// # Errors
///
/// A bad name, an existing folder, the folder cap, a link on the way, I/O.
pub fn folder_create(root: &Path, folder: &str) -> Result<(), String> {
    check_folder(folder)?;
    let dir = plain_dir(root, Some(folder))?;
    if exists(&dir) {
        return Err(format!("the folder {folder} already exists"));
    }
    if folder_dirs(root)?.len() >= MAX_FOLDERS {
        return Err(format!("a project keeps at most {MAX_FOLDERS} request folders"));
    }
    std::fs::create_dir_all(&dir).map_err(|e| format!("could not create the folder {folder}: {e}"))?;
    plain_dir(root, Some(folder))?;
    Ok(())
}

/// Rename a folder: every request in it moves with it, so their ids change
/// (`from/x` becomes `to/x`); collection items and the order follow.
///
/// # Errors
///
/// A bad name, a missing `from`, an existing `to`, a link on the way, I/O.
pub fn folder_rename(root: &Path, from: &str, to: &str) -> Result<(), String> {
    check_folder(from)?;
    check_folder(to)?;
    if from == to {
        return Ok(());
    }
    let (src, dst) = (plain_dir(root, Some(from))?, plain_dir(root, Some(to))?);
    if !is_plain_dir(&src) {
        return Err(format!("no folder {from} in this project"));
    }
    if exists(&dst) {
        return Err(format!("the folder {to} already exists: choose another name, or move the requests one by one"));
    }
    std::fs::rename(&src, &dst).map_err(|e| format!("could not rename the folder: {e}"))?;
    let prefix = format!("{from}/");
    let moved = |id: &str| id.strip_prefix(&prefix).map(|name| format!("{to}/{name}"));
    collections::rewrite_ids(root, &moved)?;
    update_order(root, |o| {
        for f in &mut o.folders {
            if f == from {
                to.clone_into(f);
            }
        }
        if let Some(list) = o.items.remove(from) {
            o.items.insert(to.to_owned(), list.iter().map(|i| moved(i).unwrap_or_else(|| i.clone())).collect());
        }
    })
}

/// Delete a folder. A folder with requests is refused unless
/// `delete_requests`; then each request file goes first and the folder is
/// removed only if nothing else is in it. Returns how many requests were deleted.
/// Collection items that pointed at them stay and fail when the collection runs.
///
/// # Errors
///
/// A bad name, a missing folder, a non-empty folder without `delete_requests`,
/// files that are not requests left in it, a link on the way, I/O.
pub fn folder_delete(root: &Path, folder: &str, delete_requests: bool) -> Result<usize, String> {
    check_folder(folder)?;
    let dir = plain_dir(root, Some(folder))?;
    if !is_plain_dir(&dir) {
        return Err(format!("no folder {folder} in this project"));
    }
    let ids = saved_ids(root, Some(folder))?;
    if !ids.is_empty() && !delete_requests {
        return Err(format!("the folder {folder} holds {} saved request(s): move them out, or delete them with it (deleteRequests)", ids.len()));
    }
    for id in &ids {
        super::tools::delete_saved(root, id)?;
    }
    std::fs::remove_dir(&dir).map_err(|_| format!("the folder {folder} holds files that are not saved requests: Astral removed {} request(s) and left it in place", ids.len()))?;
    update_order(root, |o| {
        o.folders.retain(|f| f != folder);
        o.items.remove(folder);
    })?;
    Ok(ids.len())
}

/// Move a request into `folder` (`None`: the top level). Returns the new id.
/// Collection items and the order follow it.
///
/// # Errors
///
/// A bad id or folder, a missing request, an existing request with that name
/// in the destination, the folder cap, a link on the way, I/O.
pub fn move_request(root: &Path, id: &str, folder: Option<&str>) -> Result<String, String> {
    if !model::valid_id(id) {
        return Err(format!("{:?} is not a request id", super::cap_chars(id, 130)));
    }
    if let Some(f) = folder {
        check_folder(f)?;
    }
    let (old_folder, name) = model::split_id(id);
    let new_id = folder.map_or_else(|| name.to_owned(), |f| format!("{f}/{name}"));
    if new_id == id {
        return Ok(new_id);
    }
    let src = model::path_for(root, id)?;
    plain_dir(root, old_folder)?;
    if !std::fs::symlink_metadata(&src).is_ok_and(|m| m.is_file()) {
        return Err(format!("no saved request {id:?} in this project"));
    }
    let dst = model::path_for(root, &new_id)?;
    let dst_dir = plain_dir(root, folder)?;
    if exists(&dst) {
        return Err(format!("a saved request {new_id} already exists: rename one of them first"));
    }
    if let Some(f) = folder {
        if !exists(&dst_dir) && folder_dirs(root)?.len() >= MAX_FOLDERS {
            return Err(format!("a project keeps at most {MAX_FOLDERS} request folders (cannot create {f})"));
        }
    }
    std::fs::create_dir_all(&dst_dir).map_err(|e| format!("could not create the folder: {e}"))?;
    plain_dir(root, folder)?;
    std::fs::rename(&src, &dst).map_err(|e| format!("could not move {id}: {e}"))?;
    collections::rewrite_ids(root, &|i| (i == id).then(|| new_id.clone()))?;
    let (old, new) = (id.to_owned(), new_id.clone());
    update_order(root, |o| {
        o.items.values_mut().for_each(|l| l.retain(|i| *i != old));
        o.items.entry(folder.unwrap_or("").to_owned()).or_default().push(new);
    })?;
    Ok(new_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::requests::collections::{Collection, CollectionItem};
    use crate::requests::model::SavedRequest;
    use crate::requests::tools::{read_saved, write_saved};

    fn req(name: &str) -> SavedRequest {
        SavedRequest::parse(&format!(r#"{{"version":1,"name":"{name}","method":"GET","url":"{{{{baseUrl}}}}/x"}}"#)).unwrap()
    }

    fn project(ids: &[&str]) -> tempfile::TempDir {
        let d = tempfile::tempdir().unwrap();
        for id in ids {
            write_saved(d.path(), id, &req(id), false).unwrap();
        }
        d
    }

    fn collection(d: &Path, ids: &[&str]) {
        let c = Collection { version: 1, name: "Smoke".into(), items: ids.iter().map(|i| CollectionItem { id: (*i).into(), scenario: Some("Empty".into()) }).collect(), stop_on_failure: false, notes: None };
        collections::write_collection(d, "smoke", &c, false).unwrap();
    }

    fn item_ids(d: &Path) -> Vec<String> {
        collections::read_collection(d, "smoke").unwrap().items.into_iter().map(|i| i.id).collect()
    }

    #[test]
    fn the_order_and_collections_are_not_requests_and_not_listed() {
        let d = project(&["ping", "orders/create"]);
        collection(d.path(), &["ping"]);
        order_set(d.path(), &Order::default()).unwrap();
        assert!(d.path().join(".astral/requests/_order.json").is_file() && d.path().join(".astral/requests/_collections").is_dir());
        assert_eq!(saved_ids(d.path(), None).unwrap(), ["orders/create", "ping"]);
        assert_eq!(folder_dirs(d.path()).unwrap(), ["orders"], "_collections is not a folder");
    }

    #[test]
    fn the_order_drops_unknown_names_and_appends_missing_ones() {
        let d = project(&["a", "b", "orders/x", "orders/y", "users/z"]);
        let mut o = Order { version: 1, folders: vec!["users".into(), "gone".into()], items: BTreeMap::new() };
        o.items.insert("orders".into(), vec!["orders/y".into(), "orders/ghost".into(), "users/z".into(), "orders/y".into()]);
        o.items.insert(String::new(), vec!["b".into()]);
        let stored = order_set(d.path(), &o).unwrap();
        assert_eq!(stored.folders, ["users", "orders"]);
        assert_eq!(stored.items["orders"], ["orders/y", "orders/x"], "ghost and a foreign id dropped, x appended");
        assert_eq!(stored.items[""], ["b", "a"]);
        assert_eq!(stored.items["users"], ["users/z"]);
        assert_eq!(order_get(d.path()).unwrap(), stored);
        // A new request shows up at the end of its folder; a deleted one disappears.
        write_saved(d.path(), "orders/new", &req("n"), false).unwrap();
        crate::requests::tools::delete_saved(d.path(), "orders/y").unwrap();
        assert_eq!(order_get(d.path()).unwrap().items["orders"], ["orders/x", "orders/new"]);
        // Bad names are refused, not stored.
        for bad in [Order { version: 1, folders: vec!["../x".into()], items: BTreeMap::new() }, Order { version: 1, folders: vec![], items: [("a/b".to_owned(), vec![])].into() }, Order { version: 1, folders: vec![], items: [(String::new(), vec!["A".to_owned()])].into() }, Order { version: 2, ..Order::default() }] {
            assert!(order_set(d.path(), &bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn a_damaged_order_file_is_ignored_not_fatal() {
        let d = project(&["b", "a"]);
        std::fs::write(d.path().join(".astral/requests/_order.json"), "{ nope").unwrap();
        assert_eq!(order_get(d.path()).unwrap().items[""], ["a", "b"]);
    }

    #[test]
    fn rename_moves_the_files_and_keeps_the_order_and_collections_in_step() {
        let d = project(&["orders/a", "orders/b", "ping"]);
        collection(d.path(), &["orders/b", "ping", "orders/a"]);
        order_set(d.path(), &Order { version: 1, folders: vec!["orders".into()], items: [("orders".to_owned(), vec!["orders/b".to_owned(), "orders/a".to_owned()])].into() }).unwrap();
        folder_rename(d.path(), "orders", "shop").unwrap();
        assert_eq!(saved_ids(d.path(), None).unwrap(), ["ping", "shop/a", "shop/b"]);
        assert_eq!(item_ids(d.path()), ["shop/b", "ping", "shop/a"]);
        assert_eq!(collections::read_collection(d.path(), "smoke").unwrap().items[0].scenario.as_deref(), Some("Empty"), "the scenario stays");
        let o = order_get(d.path()).unwrap();
        assert_eq!((o.folders, o.items["shop"].clone()), (vec!["shop".to_owned()], vec!["shop/b".to_owned(), "shop/a".to_owned()]));
        assert_eq!(read_saved(d.path(), "shop/a").unwrap().name, "orders/a");
        // Refusals: an existing target, a missing source, bad names.
        write_saved(d.path(), "users/u", &req("u"), false).unwrap();
        assert!(folder_rename(d.path(), "shop", "users").unwrap_err().contains("already exists"));
        assert!(folder_rename(d.path(), "nope", "x").unwrap_err().contains("no folder"));
        assert!(folder_rename(d.path(), "shop", "../x").is_err() && folder_rename(d.path(), "Shop", "x").is_err());
        assert_eq!(saved_ids(d.path(), None).unwrap().len(), 4, "nothing was lost");
    }

    #[test]
    fn rename_does_not_create_an_order_file_for_a_project_that_never_ordered() {
        let d = project(&["a/x"]);
        folder_rename(d.path(), "a", "b").unwrap();
        assert!(!d.path().join(".astral/requests/_order.json").exists());
    }

    #[test]
    fn a_move_changes_the_id_everywhere_and_refuses_a_collision() {
        let d = project(&["ping", "orders/a", "users/ping"]);
        collection(d.path(), &["ping", "orders/a"]);
        order_set(d.path(), &Order::default()).unwrap();
        assert_eq!(move_request(d.path(), "ping", Some("orders")).unwrap(), "orders/ping");
        assert_eq!(item_ids(d.path()), ["orders/ping", "orders/a"]);
        let o = order_get(d.path()).unwrap();
        assert_eq!(o.items["orders"], ["orders/a", "orders/ping"]);
        assert!(o.items[""].is_empty());
        // A same-name request in the destination: refused, both kept.
        let e = move_request(d.path(), "orders/ping", Some("users")).unwrap_err();
        assert!(e.contains("already exists"), "{e}");
        assert!(read_saved(d.path(), "orders/ping").is_ok() && read_saved(d.path(), "users/ping").is_ok());
        // To the top level, to a new folder, to where it already is, and missing.
        assert_eq!(move_request(d.path(), "orders/a", None).unwrap(), "a");
        assert_eq!(move_request(d.path(), "a", Some("fresh")).unwrap(), "fresh/a");
        assert_eq!(move_request(d.path(), "fresh/a", Some("fresh")).unwrap(), "fresh/a");
        assert!(move_request(d.path(), "ghost", Some("fresh")).unwrap_err().contains("no saved request"));
        assert!(move_request(d.path(), "../x", None).is_err() && move_request(d.path(), "fresh/a", Some("../x")).is_err());
        assert_eq!(item_ids(d.path()), ["orders/ping", "fresh/a"]);
    }

    #[test]
    fn deleting_a_folder_needs_it_empty_or_an_explicit_ok() {
        let d = project(&["orders/a", "orders/b", "ping"]);
        let e = folder_delete(d.path(), "orders", false).unwrap_err();
        assert!(e.contains("2 saved request"), "{e}");
        assert_eq!(saved_ids(d.path(), None).unwrap().len(), 3);
        assert_eq!(folder_delete(d.path(), "orders", true).unwrap(), 2);
        assert_eq!(saved_ids(d.path(), None).unwrap(), ["ping"]);
        assert!(!d.path().join(".astral/requests/orders").exists());
        folder_create(d.path(), "empty").unwrap();
        assert!(folder_create(d.path(), "empty").unwrap_err().contains("already exists"));
        assert_eq!(folder_dirs(d.path()).unwrap(), ["empty"]);
        assert_eq!(folder_delete(d.path(), "empty", false).unwrap(), 0);
        assert!(folder_delete(d.path(), "empty", false).unwrap_err().contains("no folder"));
        // A file that is not a request is never deleted.
        write_saved(d.path(), "keep/a", &req("a"), false).unwrap();
        std::fs::write(d.path().join(".astral/requests/keep/notes.txt"), "mine").unwrap();
        assert!(folder_delete(d.path(), "keep", true).unwrap_err().contains("not saved requests"));
        assert!(d.path().join(".astral/requests/keep/notes.txt").is_file());
    }

    #[test]
    fn deleting_a_folder_leaves_collection_items_in_place_and_forgets_the_order() {
        let d = project(&["orders/a", "ping"]);
        collection(d.path(), &["orders/a", "ping"]);
        order_set(d.path(), &Order::default()).unwrap();
        folder_delete(d.path(), "orders", true).unwrap();
        assert_eq!(item_ids(d.path()), ["orders/a", "ping"], "dangling items fail when run, they are not silently removed");
        let o = order_get(d.path()).unwrap();
        assert!(o.folders.is_empty() && !o.items.contains_key("orders"));
        forget_id(d.path(), "ping").unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_linked_folder_is_never_renamed_or_moved_through() {
        let d = project(&["ping"]);
        let outside = tempfile::tempdir().unwrap();
        std::os::unix::fs::symlink(outside.path(), d.path().join(".astral/requests/evil")).unwrap();
        assert!(folder_rename(d.path(), "evil", "x").is_err());
        assert!(folder_delete(d.path(), "evil", true).is_err());
        assert!(move_request(d.path(), "ping", Some("evil")).is_err());
        assert!(outside.path().read_dir().unwrap().next().is_none());
        assert!(!folder_dirs(d.path()).unwrap().contains(&"evil".to_owned()));
    }
}
