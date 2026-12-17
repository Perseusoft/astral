//! Request collections (#212): an ordered list of saved requests, each with an
//! optional scenario, run one after another like a Postman collection.
//!
//! A collection is `.astral/requests/_collections/<id>.json`:
//!
//! ```json
//! { "version": 1, "name": "Checkout smoke", "stopOnFailure": true,
//!   "items": [ { "id": "orders/create" }, { "id": "orders/create", "scenario": "Empty cart" } ] }
//! ```
//!
//! It holds no request, only ids: a request is read, resolved for its scenario
//! and sent by the caller's own run path ([`run`] takes it as a closure), so a
//! collection run adds no network surface: the same plan, the same protected-env
//! and loopback confirmations, the same secrets and the same history as a
//! single run. File access follows the request files' rules (no links).

use std::future::Future;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::model::{self, MAX_SCENARIO_NAME};
use super::tools::plain_dir;
use super::{cap_chars, MAX_FILE_BYTES};
use crate::testrun;

/// The folder inside `.astral/requests/`. Not a valid folder name (`_`), so no request listing sees it.
pub const COLLECTIONS_DIR: &str = "_collections";
/// At most this many items in a collection.
pub const MAX_ITEMS: usize = 200;
/// At most this many collections per project.
pub const MAX_COLLECTIONS: usize = 100;
/// A collection name is 1 to this many characters.
pub const MAX_NAME: usize = 80;
const MAX_NOTES: usize = 2000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CollectionItem {
    /// A saved request id (`orders/create`).
    pub id: String,
    /// A scenario of that request; absent is the request itself.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scenario: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Collection {
    pub version: u32,
    pub name: String,
    #[serde(default)]
    pub items: Vec<CollectionItem>,
    /// After a failed item, skip the rest.
    #[serde(default)]
    pub stop_on_failure: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
}

impl Collection {
    /// Parse and validate a collection file.
    ///
    /// # Errors
    ///
    /// Too large, not JSON, an unknown key, or [`Collection::normalize`].
    pub fn parse(raw: &str) -> Result<Self, String> {
        if raw.len() > MAX_FILE_BYTES {
            return Err(format!("a collection file is at most {} KB", MAX_FILE_BYTES / 1024));
        }
        let mut c: Self = serde_json::from_str(raw).map_err(|e| format!("not a valid collection: {e}"))?;
        c.normalize()?;
        Ok(c)
    }

    /// A collection from a JSON value the panel or an agent sent: `version`
    /// defaults to 1, unknown keys are refused, the name is made one clean line
    /// and the result is checked ([`Collection::normalize`]).
    ///
    /// # Errors
    ///
    /// Not an object, a mistyped or unknown field, or [`Collection::normalize`].
    pub fn from_value(v: Value) -> Result<Self, String> {
        let Value::Object(mut o) = v else { return Err("collection must be an object: {name, items, stopOnFailure, notes}".into()) };
        o.entry("version").or_insert_with(|| serde_json::json!(1));
        let mut c: Self = serde_json::from_value(Value::Object(o)).map_err(|e| format!("collection is not valid: {e}"))?;
        c.name = crate::capture::clean_text(&c.name, MAX_NAME + 1, false);
        c.normalize()?;
        Ok(c)
    }

    /// Trim and check the fields.
    ///
    /// # Errors
    ///
    /// A wrong version, a name or scenario of the wrong length, more than
    /// [`MAX_ITEMS`] items, an id that is not a request id, notes that hold a
    /// credential literal.
    pub fn normalize(&mut self) -> Result<(), String> {
        if self.version != 1 {
            return Err(format!("unsupported collection version {} (this Astral reads 1)", self.version));
        }
        self.name = self.name.trim().to_owned();
        if self.name.is_empty() || self.name.chars().count() > MAX_NAME || self.name.chars().any(char::is_control) {
            return Err(format!("a collection name is 1-{MAX_NAME} characters"));
        }
        if self.items.len() > MAX_ITEMS {
            return Err(format!("a collection has at most {MAX_ITEMS} items"));
        }
        for (i, item) in self.items.iter_mut().enumerate() {
            if !model::valid_id(&item.id) {
                return Err(format!("item {} is not a request id: use name or folder/name, up to 3 folder levels (e.g. orders/admin/create)", i + 1));
            }
            if let Some(s) = &item.scenario {
                let t = s.trim();
                if t.is_empty() {
                    item.scenario = None;
                } else if t.chars().count() > MAX_SCENARIO_NAME || t.chars().any(char::is_control) {
                    return Err(format!("item {} has a scenario name over {MAX_SCENARIO_NAME} characters", i + 1));
                } else {
                    item.scenario = Some(t.to_owned());
                }
            }
        }
        if let Some(n) = &self.notes {
            if n.chars().count() > MAX_NOTES {
                return Err(format!("notes are at most {MAX_NOTES} characters"));
            }
            let places = model::text_secret_places(n, "notes");
            if !places.is_empty() {
                return Err("refused: the notes hold a literal that looks like a credential".into());
            }
        }
        Ok(())
    }
}

/// A collection id is a request-style segment: `smoke`, `checkout-flow`.
#[must_use]
pub fn valid_collection_id(id: &str) -> bool {
    model::valid_segment(id)
}

fn dir(root: &Path) -> Result<PathBuf, String> {
    plain_dir(root, Some(COLLECTIONS_DIR))
}

fn path_for(root: &Path, id: &str) -> Result<PathBuf, String> {
    if !valid_collection_id(id) {
        return Err(format!("{:?} is not a collection id: 1-64 of a-z, 0-9, - (e.g. checkout-smoke)", cap_chars(id, 64)));
    }
    Ok(dir(root)?.join(format!("{id}.json")))
}

/// The ids of the collections of a project, sorted.
///
/// # Errors
///
/// A link or a non-folder on the way.
pub fn collection_ids(root: &Path) -> Result<Vec<String>, String> {
    let d = dir(root)?;
    let Ok(rd) = std::fs::read_dir(&d) else { return Ok(Vec::new()) };
    let mut ids: Vec<String> = rd
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_file()))
        .filter_map(|e| e.file_name().to_string_lossy().strip_suffix(".json").filter(|s| valid_collection_id(s)).map(str::to_owned))
        .collect();
    ids.sort();
    ids.truncate(MAX_COLLECTIONS);
    Ok(ids)
}

/// Read one collection.
///
/// # Errors
///
/// A bad id, a missing, linked, oversized or invalid file.
pub fn read_collection(root: &Path, id: &str) -> Result<Collection, String> {
    let path = path_for(root, id)?;
    let m = std::fs::symlink_metadata(&path).map_err(|_| format!("no collection {id:?} in this project"))?;
    if !m.is_file() {
        return Err(format!("{id} is not a plain file: Astral does not read it"));
    }
    if usize::try_from(m.len()).map_or(true, |n| n > MAX_FILE_BYTES) {
        return Err(format!("{id} is larger than {} KB", MAX_FILE_BYTES / 1024));
    }
    let raw = std::fs::read_to_string(&path).map_err(|e| format!("could not read {id}: {e}"))?;
    Collection::parse(&raw).map_err(|_| match serde_json::from_str::<serde_json::Value>(&raw) {
        Err(e) => format!("{id} is not valid JSON (line {}, column {})", e.line(), e.column()),
        Ok(_) => format!("{id} is not a valid collection: a field is missing, unknown, mistyped or refused by the checks"),
    })
}

/// Write a collection (validated first).
///
/// # Errors
///
/// A bad id or collection, an existing file without `replace`, the collection
/// cap, a link on the way, I/O.
pub fn write_collection(root: &Path, id: &str, c: &Collection, replace: bool) -> Result<String, String> {
    let mut c = c.clone();
    c.normalize()?;
    let path = path_for(root, id)?;
    match std::fs::symlink_metadata(&path) {
        Ok(m) if !m.is_file() => return Err(format!("{id} exists and is not a plain file: Astral does not write there")),
        Ok(_) if !replace => return Err(format!("a collection {id} already exists: pass replace: true to overwrite it, or choose another id")),
        Ok(_) => {}
        Err(_) => {
            if collection_ids(root)?.len() >= MAX_COLLECTIONS {
                return Err(format!("a project keeps at most {MAX_COLLECTIONS} request collections"));
            }
        }
    }
    let mut text = serde_json::to_string_pretty(&c).map_err(|e| format!("could not save the collection: {e}"))?;
    text.push('\n');
    if text.len() > MAX_FILE_BYTES {
        return Err(format!("a collection file is at most {} KB", MAX_FILE_BYTES / 1024));
    }
    std::fs::create_dir_all(dir(root)?).map_err(|e| format!("could not create the collections folder: {e}"))?;
    dir(root)?;
    testrun::write_private(&path, text.as_bytes()).map_err(|e| format!("could not save {id}: {e}"))?;
    Ok(format!("{}/{COLLECTIONS_DIR}/{id}.json", super::model::REQUESTS_REL))
}

/// Delete a collection file (never through a link).
///
/// # Errors
///
/// A bad id, a missing or non-plain file, I/O.
pub fn delete_collection(root: &Path, id: &str) -> Result<(), String> {
    let path = path_for(root, id)?;
    match std::fs::symlink_metadata(&path) {
        Ok(m) if m.is_file() => std::fs::remove_file(&path).map_err(|e| format!("could not delete {id}: {e}")),
        Ok(_) => Err(format!("{id} is not a plain file: Astral does not delete it")),
        Err(_) => Err(format!("no collection {id:?} in this project")),
    }
}

/// Point the items of every collection at the new ids of requests that moved:
/// `moved(old id)` is the new id, or `None` to leave an item alone. A
/// collection that cannot be read or written is left as it is (see
/// [`rewrite_ids_report`] to learn which). Returns how many were rewritten.
///
/// # Errors
///
/// Listing the collections fails (a link on the way, I/O).
pub fn rewrite_ids(root: &Path, moved: &dyn Fn(&str) -> Option<String>) -> Result<usize, String> {
    rewrite_ids_report(root, moved).map(|(changed, _)| changed)
}

/// [`rewrite_ids`] that carries on past a collection it cannot read or write
/// and says which: `(rewritten, skipped)`, each skipped entry a collection id
/// and why. The collection ids are file names (`a-z0-9._-`).
///
/// # Errors
///
/// Listing the collections fails (a link on the way, I/O).
pub fn rewrite_ids_report(root: &Path, moved: &dyn Fn(&str) -> Option<String>) -> Result<(usize, Vec<String>), String> {
    let mut changed = 0;
    let mut skipped = Vec::new();
    for id in collection_ids(root)? {
        let mut c = match read_collection(root, &id) {
            Ok(c) => c,
            Err(e) => {
                skipped.push(format!("collection {id} could not be read, its items were not updated: {}", crate::capture::clean_text(&e, 120, false)));
                continue;
            }
        };
        let mut touched = false;
        for item in &mut c.items {
            if let Some(new) = moved(&item.id) {
                item.id = new;
                touched = true;
            }
        }
        if touched {
            match write_collection(root, &id, &c, true) {
                Ok(_) => changed += 1,
                Err(e) => skipped.push(format!("collection {id} could not be written, its items were not updated: {}", crate::capture::clean_text(&e, 120, false))),
            }
        }
    }
    Ok((changed, skipped))
}

// ── running ──────────────────────────────────────────────────────────────────

/// What one item's run reports back to [`run`].
#[derive(Debug, Clone, Default, PartialEq)]
pub struct ItemOutcome {
    /// The request's name; the item's id when the request could not be read.
    pub name: Option<String>,
    pub run_id: Option<String>,
    pub status: Option<u16>,
    /// It answered and its effective `expect` held (none: status below 400).
    pub passed: bool,
    pub ms: Option<f64>,
    /// The env the run used.
    pub env: Option<String>,
    /// A refusal or a failure, in one line.
    pub error: Option<String>,
}

impl ItemOutcome {
    /// A finished run as a collection step: its verdict ([`RunOutcome::step_passed`]),
    /// status, median time and run id. A failed one carries why.
    #[must_use]
    pub fn from_run(outcome: &super::exec::RunOutcome, name: Option<String>, run_id: Option<String>) -> Self {
        let error = outcome.step_failure().map(|why| {
            let detail = outcome.error.as_deref().map_or_else(String::new, |e| format!(": {e}"));
            crate::capture::clean_text(&format!("{why}{detail}"), 300, false)
        });
        Self { name, run_id, status: outcome.response.as_ref().map(|r| r.status), passed: error.is_none(), ms: outcome.ms(), env: outcome.env.clone(), error }
    }
}

/// One item of a finished run.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemResult {
    pub id: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub scenario: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub run_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<u16>,
    pub passed: bool,
    /// Not run: an earlier item failed with `stopOnFailure`, or the run was cancelled.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub skipped: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ms: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// The result of running a collection.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CollectionRun {
    /// The collection's id.
    pub collection: String,
    pub name: String,
    pub env: Option<String>,
    /// Epoch ms.
    pub started_at: i64,
    pub total_ms: u64,
    pub passed: usize,
    pub failed: usize,
    pub skipped: usize,
    /// Somebody cancelled it: the items after the cancel are skipped.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub cancelled: bool,
    pub items: Vec<ItemResult>,
}

impl CollectionRun {
    /// `Checkout smoke: 3 passed, 1 failed, 2 skipped in 1240 ms`
    #[must_use]
    pub fn headline(&self) -> String {
        format!("{}: {}", self.name, self.counts())
    }

    /// `3 passed, 1 failed, 2 skipped in 1240 ms`: numbers only, so a caller
    /// can put it in its own words without the collection's (file) name.
    #[must_use]
    pub fn counts(&self) -> String {
        format!("{} passed, {} failed, {} skipped in {} ms", self.passed, self.failed, self.skipped, self.total_ms)
    }
}

/// Run `items` in order. `run_item` sends one (reading the request, resolving
/// its scenario and going through the caller's run path) and never fails: a
/// missing request, an unknown scenario or a refusal is an [`ItemOutcome`]
/// with `error`. A failed item does not stop the run unless the collection says
/// `stopOnFailure`; `progress(index, total, item)` is called after each item,
/// skipped ones included. `cancel` is checked between items.
pub async fn run<F, Fut>(id: &str, c: &Collection, env: Option<&str>, cancel: &AtomicBool, mut run_item: F, mut progress: impl FnMut(usize, usize, &ItemResult)) -> CollectionRun
where
    F: FnMut(CollectionItem) -> Fut,
    Fut: Future<Output = ItemOutcome>,
{
    let started_at = crate::server::now_ms();
    let t0 = Instant::now();
    let total = c.items.len();
    let mut items: Vec<ItemResult> = Vec::with_capacity(total);
    let (mut stopped, mut cancelled) = (false, false);
    let mut used_env: Option<String> = None;
    for (index, item) in c.items.iter().enumerate() {
        if !stopped && !cancelled && cancel.load(Ordering::SeqCst) {
            cancelled = true;
        }
        let result = if stopped || cancelled {
            ItemResult { id: item.id.clone(), name: item.id.clone(), scenario: item.scenario.clone(), skipped: true, ..ItemResult::default() }
        } else {
            let o = run_item(item.clone()).await;
            if used_env.is_none() {
                used_env.clone_from(&o.env);
            }
            let r = ItemResult {
                id: item.id.clone(),
                name: o.name.unwrap_or_else(|| item.id.clone()),
                scenario: item.scenario.clone(),
                run_id: o.run_id,
                status: o.status,
                passed: o.passed && o.error.is_none(),
                skipped: false,
                ms: o.ms,
                error: o.error,
            };
            if !r.passed && c.stop_on_failure {
                stopped = true;
            }
            r
        };
        progress(index, total, &result);
        items.push(result);
    }
    CollectionRun {
        collection: id.to_owned(),
        name: c.name.clone(),
        env: used_env.or_else(|| env.map(str::to_owned)),
        started_at,
        total_ms: u64::try_from(t0.elapsed().as_millis()).unwrap_or(u64::MAX),
        passed: items.iter().filter(|i| i.passed).count(),
        failed: items.iter().filter(|i| !i.passed && !i.skipped).count(),
        skipped: items.iter().filter(|i| i.skipped).count(),
        cancelled,
        items,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn coll(stop: bool, ids: &[(&str, Option<&str>)]) -> Collection {
        Collection { version: 1, name: "Smoke".into(), items: ids.iter().map(|(i, s)| CollectionItem { id: (*i).into(), scenario: s.map(str::to_owned) }).collect(), stop_on_failure: stop, notes: None }
    }

    fn ok(name: &str) -> ItemOutcome {
        ItemOutcome { name: Some(name.into()), run_id: Some("r".into()), status: Some(200), passed: true, ms: Some(5.0), env: Some("local".into()), error: None }
    }

    /// `ok` for ids that start with `a`, an error for `missing`, a 500 for the rest.
    async fn fake(item: CollectionItem) -> ItemOutcome {
        match item.id.as_str() {
            s if s.starts_with('a') => ok(s),
            "missing" => ItemOutcome { error: Some("no saved request \"missing\" in this project".into()), ..ItemOutcome::default() },
            s => ItemOutcome { name: Some(s.into()), status: Some(500), passed: false, error: Some("failed: status 2xx".into()), ..ItemOutcome::default() },
        }
    }

    #[tokio::test]
    async fn it_counts_passed_failed_and_keeps_going_by_default() {
        let c = coll(false, &[("a1", None), ("bad", None), ("missing", Some("X")), ("a2", Some("Empty"))]);
        let mut seen = Vec::new();
        let r = run("smoke", &c, Some("local"), &AtomicBool::new(false), fake, |i, n, it| seen.push((i, n, it.passed, it.skipped))).await;
        assert_eq!((r.passed, r.failed, r.skipped), (2, 2, 0));
        assert_eq!(seen, [(0, 4, true, false), (1, 4, false, false), (2, 4, false, false), (3, 4, true, false)]);
        assert_eq!(r.items[2].error.as_deref(), Some("no saved request \"missing\" in this project"));
        assert_eq!(r.items[2].name, "missing", "the id stands in for a name");
        assert_eq!(r.items[3].scenario.as_deref(), Some("Empty"));
        assert_eq!((r.collection.as_str(), r.env.as_deref(), r.cancelled), ("smoke", Some("local"), false));
        assert_eq!(r.headline().split(" in ").next().unwrap(), "Smoke: 2 passed, 2 failed, 0 skipped");
    }

    #[tokio::test]
    async fn stop_on_failure_skips_the_rest_and_says_so() {
        let c = coll(true, &[("a1", None), ("bad", None), ("a2", None), ("a3", None)]);
        let r = run("smoke", &c, None, &AtomicBool::new(false), fake, |_, _, _| {}).await;
        assert_eq!((r.passed, r.failed, r.skipped), (1, 1, 2));
        assert!(r.items[2].skipped && !r.items[2].passed && r.items[2].run_id.is_none());
        let j = serde_json::to_value(&r).unwrap();
        assert_eq!(j["items"][2]["skipped"], true);
        assert!(j["items"][0].get("skipped").is_none() && j["items"][0]["runId"] == "r" && j["startedAt"].is_i64() && j["totalMs"].is_u64());
    }

    #[tokio::test]
    async fn a_cancel_flag_is_checked_between_items() {
        let c = coll(false, &[("a1", None), ("a2", None), ("a3", None)]);
        let cancel = AtomicBool::new(false);
        let r = run("smoke", &c, None, &cancel, fake, |i, _, _| if i == 0 { cancel.store(true, Ordering::SeqCst) }).await;
        assert_eq!((r.passed, r.failed, r.skipped, r.cancelled), (1, 0, 2, true));
        assert_eq!(r.env.as_deref(), Some("local"), "the env the first run used");
    }

    #[tokio::test]
    async fn an_empty_collection_runs_to_an_empty_result() {
        let r = run("e", &coll(false, &[]), None, &AtomicBool::new(false), fake, |_, _, _| {}).await;
        assert_eq!((r.passed, r.failed, r.skipped, r.items.len()), (0, 0, 0, 0));
    }

    #[test]
    fn a_collection_round_trips_and_is_validated() {
        let raw = r#"{"version":1,"name":"  Checkout smoke ","items":[{"id":"orders/create"},{"id":"ping","scenario":" Empty cart "}],"stopOnFailure":true,"notes":"after deploy"}"#;
        let c = Collection::parse(raw).unwrap();
        assert_eq!((c.name.as_str(), c.items[1].scenario.as_deref(), c.stop_on_failure), ("Checkout smoke", Some("Empty cart"), true));
        assert_eq!(Collection::parse(&serde_json::to_string(&c).unwrap()).unwrap(), c);
        let defaults = Collection::parse(r#"{"version":1,"name":"n"}"#).unwrap();
        assert!(defaults.items.is_empty() && !defaults.stop_on_failure);
        let many = format!(r#"{{"version":1,"name":"n","items":[{}]}}"#, vec![r#"{"id":"a"}"#; MAX_ITEMS + 1].join(","));
        let long = format!(r#"{{"version":1,"name":"{}"}}"#, "x".repeat(MAX_NAME + 1));
        for bad in [
            r#"{"version":2,"name":"n"}"#,
            r#"{"version":1,"name":" "}"#,
            r#"{"version":1,"name":"n","extra":1}"#,
            r#"{"version":1,"name":"n","items":[{"id":"../x"}]}"#,
            r#"{"version":1,"name":"n","items":[{"id":"a/b/c/d/e"}]}"#,
            r#"{"version":1,"name":"n","items":[{"id":"a","bogus":1}]}"#,
            r#"{"version":1,"name":"n","notes":"use token Zq7-fake-seed-value-4471 for this"}"#,
            many.as_str(),
            long.as_str(),
            "not json",
        ] {
            assert!(Collection::parse(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn collections_are_stored_under_the_requests_folder_with_a_replace_that_is_explicit() {
        let d = tempfile::tempdir().unwrap();
        let c = coll(false, &[("a", None)]);
        assert_eq!(write_collection(d.path(), "smoke", &c, false).unwrap(), ".astral/requests/_collections/smoke.json");
        assert!(write_collection(d.path(), "smoke", &c, false).unwrap_err().contains("replace: true"));
        write_collection(d.path(), "smoke", &coll(true, &[("a", None), ("b", Some("X"))]), true).unwrap();
        assert_eq!(read_collection(d.path(), "smoke").unwrap().items.len(), 2);
        write_collection(d.path(), "other", &c, false).unwrap();
        assert_eq!(collection_ids(d.path()).unwrap(), ["other", "smoke"]);
        assert!(read_collection(d.path(), "../x").is_err() && read_collection(d.path(), "nope").unwrap_err().contains("no collection"));
        delete_collection(d.path(), "smoke").unwrap();
        assert!(delete_collection(d.path(), "smoke").is_err());
        assert_eq!(collection_ids(d.path()).unwrap(), ["other"]);
    }

    #[test]
    fn rewriting_ids_changes_only_the_items_that_moved() {
        let d = tempfile::tempdir().unwrap();
        write_collection(d.path(), "smoke", &coll(false, &[("a/x", Some("S")), ("b", None)]), false).unwrap();
        write_collection(d.path(), "untouched", &coll(false, &[("b", None)]), false).unwrap();
        let n = rewrite_ids(d.path(), &|i| (i == "a/x").then(|| "c/x".to_owned())).unwrap();
        assert_eq!(n, 1);
        let c = read_collection(d.path(), "smoke").unwrap();
        assert_eq!((c.items[0].id.as_str(), c.items[0].scenario.as_deref(), c.items[1].id.as_str()), ("c/x", Some("S"), "b"));
    }

    #[cfg(unix)]
    #[test]
    fn a_linked_collections_folder_is_never_written_through() {
        let d = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(d.path().join(".astral/requests")).unwrap();
        std::os::unix::fs::symlink(outside.path(), d.path().join(".astral/requests/_collections")).unwrap();
        assert!(write_collection(d.path(), "smoke", &coll(false, &[]), false).unwrap_err().contains("symlink"));
        assert!(outside.path().read_dir().unwrap().next().is_none());
    }
}
