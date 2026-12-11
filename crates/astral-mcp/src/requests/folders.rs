//! Folders, order and moves of saved requests (#212).
//!
//! A folder is a directory of `.astral/requests/`; folders nest up to
//! [`model::MAX_FOLDER_DEPTH`] (3) levels, so an id is `a/b/c/name` at most and
//! a folder path is `a`, `a/b` or `a/b/c`. The order the panel shows is kept in
//! `.astral/requests/_order.json`:
//!
//! ```json
//! { "version": 1, "folders": ["orders", "orders/admin", "users"], "items": { "": ["ping"], "orders": ["orders/create"], "orders/admin": ["orders/admin/purge"] } }
//! ```
//!
//! `folders` lists every folder path (a parent before its children is the
//! usual order; the panel groups by parent, so only the order among siblings
//! matters). `items` is keyed by folder path (`""` for requests at the top) and
//! lists full ids. A file written with one level only stays valid. [`order_get`] never returns a stale file: ids and folders that no
//! longer exist are dropped, ones the file does not know are appended (sorted),
//! so an order edited by hand or by a `git pull` cannot hide a request.
//! Renames, moves and deletes keep the file in step, and rewrite the items of
//! request collections ([`super::collections`]) that pointed at a moved id.
//!
//! Every name goes through [`model::valid_segment`] / [`model::valid_folder_path`] and every path through the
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
    /// Folder paths (`a`, `a/b`), in the order to show them.
    #[serde(default)]
    pub folders: Vec<String>,
    /// Full ids per folder path (`""` is the top level), in the order to show them.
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

/// The folder paths that exist on disk (plain directories, valid names, up to
/// three levels), sorted: a parent always comes before its children.
///
/// # Errors
///
/// A link or a non-folder on the way.
pub fn folder_dirs(root: &Path) -> Result<Vec<String>, String> {
    let base = requests_dir(root)?;
    let mut out = Vec::new();
    walk_dirs(&base, None, 1, &mut out);
    out.sort();
    Ok(out)
}

fn walk_dirs(dir: &Path, prefix: Option<&str>, depth: usize, out: &mut Vec<String>) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if !e.file_type().is_ok_and(|t| t.is_dir()) || !model::valid_segment(&name) {
            continue;
        }
        let path = prefix.map_or_else(|| name.clone(), |p| format!("{p}/{name}"));
        if depth < model::MAX_FOLDER_DEPTH {
            walk_dirs(&e.path(), Some(&path), depth + 1, out);
        }
        out.push(path);
    }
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
    for f in &order.folders {
        model::check_folder_path(f)?;
    }
    for (k, ids) in &order.items {
        if !k.is_empty() {
            model::check_folder_path(k)?;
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

fn check_folder(path: &str) -> Result<(), String> {
    model::check_folder_path(path)
}

/// How many directories of `path` do not exist yet.
fn missing_levels(root: &Path, path: &str) -> usize {
    let mut p = root.join(model::REQUESTS_REL);
    let mut missing = 0;
    for seg in path.split('/') {
        p.push(seg);
        if missing > 0 || !exists(&p) {
            missing += 1;
        }
    }
    missing
}

fn check_cap(root: &Path, path: &str) -> Result<(), String> {
    let missing = missing_levels(root, path);
    if missing > 0 && folder_dirs(root)?.len() + missing > MAX_FOLDERS {
        return Err(format!("a project keeps at most {MAX_FOLDERS} request folders"));
    }
    Ok(())
}

fn under(path: &str, parent: &str) -> bool {
    path.strip_prefix(parent).is_some_and(|r| r.starts_with('/'))
}

/// `path` with its `from` prefix (itself or an ancestor) replaced by `to`.
fn rebase(path: &str, from: &str, to: &str) -> Option<String> {
    if path == from {
        Some(to.to_owned())
    } else {
        path.strip_prefix(from).and_then(|r| r.strip_prefix('/')).map(|r| format!("{to}/{r}"))
    }
}

fn is_plain_dir(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok_and(|m| m.is_dir())
}

fn exists(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok()
}

/// Create an empty folder, and the parents that do not exist (`a/b/c` makes `a`, `a/b` and `a/b/c`).
///
/// # Errors
///
/// A bad path (more than 3 levels: "folders nest at most 3 levels"), an
/// existing folder, the folder cap, a link on the way, I/O.
pub fn folder_create(root: &Path, folder: &str) -> Result<(), String> {
    check_folder(folder)?;
    let dir = plain_dir(root, Some(folder))?;
    if exists(&dir) {
        return Err(format!("the folder {folder} already exists"));
    }
    check_cap(root, folder)?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("could not create the folder {folder}: {e}"))?;
    plain_dir(root, Some(folder))?;
    Ok(())
}

/// Rename a folder, or move it (with its subfolders) under another parent:
/// every request in the subtree moves with it, so their ids change
/// (`from/x` becomes `to/x`, `from/sub/y` becomes `to/sub/y`); collection items
/// and the order follow. Missing parents of `to` are created.
///
/// # Errors
///
/// A bad path, a missing `from`, an existing `to`, `to` inside `from`, a move
/// that would put a subfolder deeper than 3 levels, the folder cap, a link on
/// the way, I/O on the rename itself. Once the folder has moved the rest is
/// best effort: the `Ok` list says which collections or order could not follow.
pub fn folder_rename(root: &Path, from: &str, to: &str) -> Result<Vec<String>, String> {
    check_folder(from)?;
    check_folder(to)?;
    if from == to {
        return Ok(Vec::new());
    }
    let (src, dst) = (plain_dir(root, Some(from))?, plain_dir(root, Some(to))?);
    if !is_plain_dir(&src) {
        return Err(format!("no folder {from} in this project"));
    }
    if under(to, from) {
        return Err(format!("cannot move the folder {from} into itself ({to})"));
    }
    if exists(&dst) {
        return Err(format!("the folder {to} already exists: choose another name, or move the requests one by one"));
    }
    let deepest = folder_dirs(root)?.iter().filter(|f| under(f, from)).map(|f| model::folder_depth(f) - model::folder_depth(from)).max().unwrap_or(0);
    if model::folder_depth(to) + deepest > model::MAX_FOLDER_DEPTH {
        return Err(format!("folders nest at most {} levels: moving {from} to {to} would put its subfolders at level {}", model::MAX_FOLDER_DEPTH, model::folder_depth(to) + deepest));
    }
    // The destination's parent: no link on its way, then created if it is new.
    let parent = to.rsplit_once('/').map(|(p, _)| p);
    if let Some(p) = parent {
        check_cap(root, p)?;
        std::fs::create_dir_all(plain_dir(root, Some(p))?).map_err(|e| format!("could not create the folder {p}: {e}"))?;
        plain_dir(root, Some(p))?;
    }
    std::fs::rename(&src, &dst).map_err(|e| format!("could not rename the folder: {e}"))?;
    let moved = |id: &str| rebase(id, from, to);
    // The folder has moved: what follows is best effort, and what it could not do is reported.
    let mut skipped = Vec::new();
    match collections::rewrite_ids_report(root, &moved) {
        Ok((_, s)) => skipped.extend(s),
        Err(e) => skipped.push(format!("the collections were not updated: {}", super::cap_chars(&e, 160))),
    }
    let order = update_order(root, |o| {
        for f in &mut o.folders {
            if let Some(n) = rebase(f, from, to) {
                *f = n;
            }
        }
        o.items = std::mem::take(&mut o.items)
            .into_iter()
            .map(|(k, list)| (rebase(&k, from, to).unwrap_or(k), list.into_iter().map(|i| moved(&i).unwrap_or(i)).collect()))
            .collect();
    });
    if let Err(e) = order {
        skipped.push(format!("the saved order was not updated: {}", super::cap_chars(&e, 160)));
    }
    Ok(skipped)
}

/// Delete a folder and its subfolders. A tree with requests is refused unless
/// `delete_requests`; then each request file goes first and every directory is
/// removed only if nothing else is in it (a file that is not a request keeps
/// its directory and the ones above it). Returns how many requests were
/// deleted. Collection items that pointed at them stay and fail when the
/// collection runs.
///
/// # Errors
///
/// A bad path, a missing folder, requests in the tree without `delete_requests`,
/// files that are not requests left in it, a link on the way, I/O.
pub fn folder_delete(root: &Path, folder: &str, delete_requests: bool) -> Result<usize, String> {
    folder_delete_approved(root, folder, delete_requests, None)
}

/// Does the folder exist as a plain directory of the project?
///
/// # Errors
///
/// A bad path, a link on the way, no such folder.
pub fn folder_exists(root: &Path, folder: &str) -> Result<(), String> {
    check_folder(folder)?;
    if is_plain_dir(&plain_dir(root, Some(folder))?) {
        Ok(())
    } else {
        Err(format!("no folder {folder} in this project"))
    }
}

/// [`folder_delete`] for a caller that asked the person first: `approved` are
/// the request ids the person agreed to lose. If the tree holds other ids now
/// (a request was added or removed while the dialog was open) nothing is
/// deleted and the error says so.
///
/// # Errors
///
/// The errors of [`folder_delete`], and a tree that is not the approved one.
pub fn folder_delete_approved(root: &Path, folder: &str, delete_requests: bool, approved: Option<&[String]>) -> Result<usize, String> {
    check_folder(folder)?;
    let dir = plain_dir(root, Some(folder))?;
    if !is_plain_dir(&dir) {
        return Err(format!("no folder {folder} in this project"));
    }
    let ids = saved_ids(root, Some(folder))?;
    if !ids.is_empty() && !delete_requests {
        return Err(format!("the folder {folder} (with its subfolders) holds {} saved request(s): move them out, or delete them with it (deleteRequests)", ids.len()));
    }
    if let Some(a) = approved {
        let (mut a, mut now) = (a.to_vec(), ids.clone());
        a.sort();
        now.sort();
        if a != now {
            return Err(format!("refused: the folder {folder} changed while the user was being asked (they approved {} saved request(s), it holds {} now). Nothing was deleted: ask again", a.len(), now.len()));
        }
    }
    for id in &ids {
        super::tools::delete_saved(root, id)?;
    }
    // Deepest first: a child sorts after its parent.
    let mut tree: Vec<String> = folder_dirs(root)?.into_iter().filter(|f| under(f, folder)).collect();
    tree.push(folder.to_owned());
    tree.sort();
    let mut kept = false;
    for f in tree.iter().rev() {
        if std::fs::remove_dir(plain_dir(root, Some(f))?).is_err() {
            kept = true;
        }
    }
    update_order(root, |o| {
        o.folders.retain(|f| f != folder && !under(f, folder));
        o.items.retain(|k, _| k != folder && !under(k, folder));
    })?;
    if kept {
        return Err(format!("the folder {folder} holds files that are not saved requests: Astral removed {} request(s) and left those folders in place", ids.len()));
    }
    Ok(ids.len())
}

/// Move a request into `folder` (a folder path; `None`: the top level). Returns
/// the new id. Collection items and the order follow it.
///
/// # Errors
///
/// A bad id or folder, a missing request, an existing request with that name
/// in the destination, the folder cap, a link on the way, I/O.
pub fn move_request(root: &Path, id: &str, folder: Option<&str>) -> Result<String, String> {
    if !model::valid_id(id) {
        return Err(format!("{:?} is not a request id", super::cap_chars(id, 200)));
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
        check_cap(root, f)?;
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
    fn a_folder_delete_that_was_approved_for_other_requests_deletes_nothing() {
        let d = project(&["a/x", "a/y"]);
        assert!(folder_exists(d.path(), "a").is_ok() && folder_exists(d.path(), "nope").unwrap_err().contains("no folder"));
        // The person approved one request; two are there now.
        let e = folder_delete_approved(d.path(), "a", true, Some(&["a/x".to_owned()])).unwrap_err();
        assert!(e.contains("changed while the user was being asked"), "{e}");
        assert_eq!(saved_ids(d.path(), Some("a")).unwrap(), ["a/x", "a/y"]);
        // The same set (in any order) goes through.
        assert_eq!(folder_delete_approved(d.path(), "a", true, Some(&["a/y".to_owned(), "a/x".to_owned()])).unwrap(), 2);
        assert!(!d.path().join(".astral/requests/a").exists());
    }

    #[test]
    fn a_rename_that_cannot_update_a_collection_still_succeeds_and_says_which() {
        let d = project(&["a/x"]);
        collection(d.path(), &["a/x"]);
        std::fs::write(d.path().join(".astral/requests/_collections/broken.json"), "not json").unwrap();
        let skipped = folder_rename(d.path(), "a", "b").unwrap();
        assert!(d.path().join(".astral/requests/b/x.json").is_file());
        assert_eq!(item_ids(d.path()), ["b/x"], "the readable collection followed");
        assert!(skipped.len() == 1 && skipped[0].contains("broken") && skipped[0].contains("not updated"), "{skipped:?}");
        assert!(folder_rename(d.path(), "b", "c").unwrap().iter().any(|s| s.contains("broken")));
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
        for bad in [Order { version: 1, folders: vec!["../x".into()], items: BTreeMap::new() }, Order { version: 1, folders: vec!["a/b/c/d".into()], items: BTreeMap::new() }, Order { version: 1, folders: vec![], items: [("a/b/c/d".to_owned(), vec![])].into() }, Order { version: 1, folders: vec![], items: [(String::new(), vec!["A".to_owned()])].into() }, Order { version: 2, ..Order::default() }] {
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

    fn rel(d: &Path, p: &str) -> PathBuf {
        d.join(".astral/requests").join(p)
    }

    #[test]
    fn listing_walks_three_levels_and_ignores_the_rest() {
        let d = project(&["top", "a/x", "a/b/y", "a/b/c/z"]);
        // Level 4 on disk, a bad folder name and the reserved names: all ignored, no error.
        std::fs::create_dir_all(rel(d.path(), "a/b/c/d")).unwrap();
        std::fs::write(rel(d.path(), "a/b/c/d/deep.json"), serde_json::to_string(&req("deep")).unwrap()).unwrap();
        std::fs::create_dir_all(rel(d.path(), "Bad/x")).unwrap();
        std::fs::write(rel(d.path(), "Bad/x/n.json"), "{}").unwrap();
        order_set(d.path(), &Order::default()).unwrap();
        assert_eq!(saved_ids(d.path(), None).unwrap(), ["a/b/c/z", "a/b/y", "a/x", "top"]);
        assert_eq!(saved_ids(d.path(), Some("a/b")).unwrap(), ["a/b/c/z", "a/b/y"], "a folder filter includes its subfolders");
        assert_eq!(saved_ids(d.path(), Some("a/b/c")).unwrap(), ["a/b/c/z"]);
        assert_eq!(folder_dirs(d.path()).unwrap(), ["a", "a/b", "a/b/c"]);
        assert!(saved_ids(d.path(), Some("a/b/c/d")).unwrap_err().contains("folders nest at most 3 levels"));
        let o = order_get(d.path()).unwrap();
        assert_eq!(o.items["a/b"], ["a/b/y"]);
        assert_eq!(o.items["a/b/c"], ["a/b/c/z"]);
    }

    #[test]
    fn create_makes_the_parents_and_refuses_depth_four() {
        let d = project(&["ping"]);
        folder_create(d.path(), "a/b/c").unwrap();
        assert_eq!(folder_dirs(d.path()).unwrap(), ["a", "a/b", "a/b/c"]);
        assert!(folder_create(d.path(), "a/b").unwrap_err().contains("already exists"));
        folder_create(d.path(), "a/other").unwrap();
        assert!(folder_create(d.path(), "a/b/c/d").unwrap_err().contains("folders nest at most 3 levels"));
        assert!(folder_create(d.path(), "a//b").is_err() && folder_create(d.path(), "a/../b").is_err() && folder_create(d.path(), "/a").is_err());
        assert!(!rel(d.path(), "a/b/c/d").exists());
        // A request saved three levels down creates its folders too; four is refused.
        write_saved(d.path(), "x/y/z/name", &req("n"), false).unwrap();
        assert!(write_saved(d.path(), "x/y/z/w/name", &req("n"), false).is_err());
        assert_eq!(move_request(d.path(), "ping", Some("m/n")).unwrap(), "m/n/ping");
        assert!(move_request(d.path(), "m/n/ping", Some("a/b/c/d")).unwrap_err().contains("at most 3 levels"));
    }

    #[test]
    fn a_folder_moves_with_its_subtree_and_everything_follows() {
        let d = project(&["orders/a", "orders/admin/b", "orders/admin/deep/c", "users/u"]);
        collection(d.path(), &["orders/admin/deep/c", "users/u", "orders/a", "orders/admin/b"]);
        let mut o = Order { folders: vec!["users".into(), "orders".into(), "orders/admin".into(), "orders/admin/deep".into()], ..Order::default() };
        o.items.insert("orders/admin".into(), vec!["orders/admin/b".into()]);
        order_set(d.path(), &o).unwrap();
        // Move orders/admin (2 levels of its own) under users: users/admin/deep is level 3.
        folder_rename(d.path(), "orders/admin", "users/admin").unwrap();
        assert_eq!(saved_ids(d.path(), None).unwrap(), ["orders/a", "users/admin/b", "users/admin/deep/c", "users/u"]);
        assert_eq!(item_ids(d.path()), ["users/admin/deep/c", "users/u", "orders/a", "users/admin/b"]);
        let o = order_get(d.path()).unwrap();
        assert_eq!(o.folders, ["users", "orders", "users/admin", "users/admin/deep"]);
        assert_eq!(o.items["users/admin"], ["users/admin/b"]);
        assert_eq!(o.items["users/admin/deep"], ["users/admin/deep/c"]);
        assert!(!o.items.contains_key("orders/admin"));
        // Promote to the top level, then a plain rename of a nested folder.
        folder_rename(d.path(), "users/admin", "admin").unwrap();
        assert_eq!(item_ids(d.path()), ["admin/deep/c", "users/u", "orders/a", "admin/b"]);
        folder_rename(d.path(), "admin/deep", "admin/inner").unwrap();
        assert_eq!(read_saved(d.path(), "admin/inner/c").unwrap().name, "orders/admin/deep/c");
        assert_eq!(order_get(d.path()).unwrap().items["admin/inner"], ["admin/inner/c"]);
        // New parents are created for the destination.
        folder_rename(d.path(), "admin", "x/y").unwrap();
        assert!(saved_ids(d.path(), None).unwrap().contains(&"x/y/inner/c".to_owned()));
    }

    #[test]
    fn a_folder_move_is_refused_into_itself_on_depth_overflow_and_on_collision() {
        let d = project(&["a/b/c/x", "z/y", "p/q/r/s"]);
        let before = saved_ids(d.path(), None).unwrap();
        let e = folder_rename(d.path(), "a", "a/b/new").unwrap_err();
        assert!(e.contains("into itself"), "{e}");
        let e = folder_rename(d.path(), "a/b", "a/b/e").unwrap_err();
        assert!(e.contains("into itself"), "{e}");
        // a has b and c below: a at z/ would put c at level 4.
        let e = folder_rename(d.path(), "a", "z/a").unwrap_err();
        assert!(e.contains("folders nest at most 3 levels"), "{e}");
        let e = folder_rename(d.path(), "p/q", "a/b/c/q").unwrap_err();
        assert!(e.contains("folders nest at most 3 levels"), "{e}");
        assert!(folder_rename(d.path(), "z", "a/b").unwrap_err().contains("already exists"));
        assert!(folder_rename(d.path(), "z", "a/b/c/d/e").unwrap_err().contains("at most 3 levels"));
        assert!(folder_rename(d.path(), "nope/x", "k").unwrap_err().contains("no folder"));
        assert_eq!(saved_ids(d.path(), None).unwrap(), before, "nothing moved");
        // A subtree that fits is fine: a/b/c (level 3, no children) goes to the top.
        folder_rename(d.path(), "a/b/c", "c").unwrap();
        assert!(saved_ids(d.path(), None).unwrap().contains(&"c/x".to_owned()));
    }

    #[test]
    fn deleting_a_folder_counts_and_removes_the_subtree() {
        let d = project(&["orders/a", "orders/admin/b", "orders/admin/deep/c", "keep"]);
        let e = folder_delete(d.path(), "orders", false).unwrap_err();
        assert!(e.contains("3 saved request"), "{e}");
        assert_eq!(saved_ids(d.path(), None).unwrap().len(), 4);
        collection(d.path(), &["orders/admin/b"]);
        order_set(d.path(), &Order::default()).unwrap();
        assert_eq!(folder_delete(d.path(), "orders/admin", true).unwrap(), 2);
        assert!(!rel(d.path(), "orders/admin").exists() && rel(d.path(), "orders/a.json").is_file());
        let o = order_get(d.path()).unwrap();
        assert_eq!(o.folders, ["orders"]);
        assert!(!o.items.contains_key("orders/admin"));
        assert_eq!(item_ids(d.path()), ["orders/admin/b"], "dangling collection items stay");
        // An empty tree needs no deleteRequests.
        folder_create(d.path(), "e/f/g").unwrap();
        assert_eq!(folder_delete(d.path(), "e", false).unwrap(), 0);
        assert!(!rel(d.path(), "e").exists());
        // A file that is not a request keeps its directory and the ones above it.
        write_saved(d.path(), "k/l/m", &req("m"), false).unwrap();
        write_saved(d.path(), "k/n", &req("n"), false).unwrap();
        std::fs::write(rel(d.path(), "k/l/notes.txt"), "mine").unwrap();
        let e = folder_delete(d.path(), "k", true).unwrap_err();
        assert!(e.contains("not saved requests") && e.contains("2 request"), "{e}");
        assert!(rel(d.path(), "k/l/notes.txt").is_file() && !rel(d.path(), "k/n.json").exists() && !rel(d.path(), "k/l/m.json").exists());
    }

    #[test]
    fn a_request_moves_to_a_nested_folder() {
        let d = project(&["ping", "a/b/c/x"]);
        collection(d.path(), &["ping"]);
        order_set(d.path(), &Order::default()).unwrap();
        assert_eq!(move_request(d.path(), "ping", Some("a/b")).unwrap(), "a/b/ping");
        assert_eq!(item_ids(d.path()), ["a/b/ping"]);
        assert_eq!(order_get(d.path()).unwrap().items["a/b"], ["a/b/ping"]);
        assert_eq!(move_request(d.path(), "a/b/c/x", Some("a/b")).unwrap(), "a/b/x");
        assert_eq!(move_request(d.path(), "a/b/x", None).unwrap(), "x");
    }

    #[test]
    fn an_order_file_written_with_one_level_still_loads() {
        let d = project(&["ping", "orders/b", "orders/a", "users/u"]);
        let old = r#"{ "version": 1, "folders": ["users", "orders"], "items": { "": ["ping"], "orders": ["orders/b", "orders/a"] } }"#;
        std::fs::write(rel(d.path(), "_order.json"), old).unwrap();
        let o = order_get(d.path()).unwrap();
        assert_eq!(o.folders, ["users", "orders"]);
        assert_eq!(o.items["orders"], ["orders/b", "orders/a"]);
        assert_eq!(o.items["users"], ["users/u"]);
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
