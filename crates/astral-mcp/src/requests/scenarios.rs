//! `request_get` and `request_scenario` (#212): read one saved request in full,
//! and add, change, rename or delete its scenarios without rewriting the rest
//! of the request.
//!
//! * **Read-modify-write of `scenarios` only.** The file is read once, the
//!   change is made on the parsed request, and the whole request is validated
//!   and written back atomically (temp file and rename, [`super::tools::write_saved`]).
//! * **No silent clobber.** The write is made only when the file still has the
//!   digest of the text that was read; a request edited meanwhile (by the
//!   person in the Requests panel, or by another agent) is an error and nothing
//!   is written. A process-wide lock keeps two agent calls from interleaving.
//! * **Same checks as `request_save`**: names 1-80 characters, at most 50, never
//!   `Default`, no duplicates ignoring case, and no new literal credential.
//! * **A delete asks the person** ([`super::plan::ConfirmKind::Delete`]).
//! * Everything read from the file is untrusted text: it sits inside one
//!   [`crate::untrusted::wrap`] block; our own trailer holds counts only.

use std::fmt::Write as _;
use std::path::Path;
use std::sync::Mutex;

use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};

use super::model::{self, SavedRequest, Scenario, DEFAULT_SCENARIO, MAX_SCENARIOS};
use super::tools::{read_saved_raw, scrub_json, tidy, write_saved};
use crate::server::{arg_str, require, Handler, Host, Out, ToolOut};

/// The fields of a scenario an agent may set (the name is its own argument).
const SCENARIO_FIELDS: &[&str] = &["query", "headers", "body", "expect", "notes"];

/// One read-modify-write at a time in this process.
pub(crate) static WRITE_LOCK: Mutex<()> = Mutex::new(());

/// Does the scenario keep any override of the request's own fields?
fn has_overrides(s: &Scenario) -> bool {
    s.query.is_some() || s.headers.is_some() || s.body.is_some() || s.expect.is_some() || s.notes.is_some()
}

/// Would this update remove every override a scenario had, leaving it an
/// empty copy of the request? `before` and `after` are the request around the
/// change; `name` is the scenario as the agent named it, `shown` as stored.
fn update_empties(before: &SavedRequest, after: &SavedRequest, name: &str, shown: &str) -> bool {
    let old = find(before, name).ok().map(|i| &before.scenarios[i]);
    let new = after.scenarios.iter().find(|s| s.name == shown);
    old.is_some_and(has_overrides) && new.is_some_and(|s| !has_overrides(s))
}

/// What `request_scenario` does.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    Add,
    Update,
    Rename,
    Delete,
}

impl Action {
    /// # Errors
    ///
    /// Not one of the four.
    pub fn parse(s: &str) -> Result<Self, String> {
        match s {
            "add" => Ok(Self::Add),
            "update" => Ok(Self::Update),
            "rename" => Ok(Self::Rename),
            "delete" => Ok(Self::Delete),
            _ => Err("action must be add, update, rename or delete".into()),
        }
    }
}

/// A digest of a request file's text.
#[must_use]
pub fn digest(raw: &str) -> [u8; 32] {
    Sha256::digest(raw.as_bytes()).into()
}

fn find(req: &SavedRequest, name: &str) -> Result<usize, String> {
    let name = name.trim();
    if name.eq_ignore_ascii_case(DEFAULT_SCENARIO) {
        return Err(format!("{DEFAULT_SCENARIO:?} is the request itself, not a scenario: change it with request_save and replace: true"));
    }
    req.scenarios
        .iter()
        .position(|s| s.name == name)
        .or_else(|| req.scenarios.iter().position(|s| s.name.eq_ignore_ascii_case(name)))
        .ok_or_else(|| {
            let have = req.scenario_names().iter().map(|n| format!("{:?}", super::cap_chars(n, model::MAX_SCENARIO_NAME))).collect::<Vec<_>>().join(", ");
            format!("no scenario {:?} in this request; it has: {}", super::cap_chars(name, model::MAX_SCENARIO_NAME), if have.is_empty() { "none".to_owned() } else { have })
        })
}

fn fields_of(scenario: Option<&Value>, what: &str) -> Result<Map<String, Value>, String> {
    let Some(Value::Object(m)) = scenario else { return Err(format!("{what} needs scenario: an object with any of {}", SCENARIO_FIELDS.join(", "))) };
    if let Some(bad) = m.keys().find(|k| !SCENARIO_FIELDS.contains(&k.as_str())) {
        return Err(format!("scenario has no field {:?}: use {} (the name is the `name` argument)", super::cap_chars(bad, 40), SCENARIO_FIELDS.join(", ")));
    }
    Ok(m.clone())
}

/// Apply one action to the scenarios of `req`, validate the result and refuse
/// a credential literal it did not have before. Returns the scenario's name as
/// stored (after the action; for a delete, the one removed).
///
/// # Errors
///
/// A missing or duplicate scenario, a field that does not parse, a limit, a
/// reserved name, a new credential literal.
pub fn apply(req: &mut SavedRequest, action: Action, name: &str, scenario: Option<&Value>, new_name: Option<&str>) -> Result<String, String> {
    // Work on a copy: a refused change leaves `req` as it was.
    let mut work = req.clone();
    let shown = apply_to(&mut work, action, name, scenario, new_name)?;
    *req = work;
    Ok(shown)
}

fn apply_to(req: &mut SavedRequest, action: Action, name: &str, scenario: Option<&Value>, new_name: Option<&str>) -> Result<String, String> {
    let before = req.secret_literals();
    let shown;
    match action {
        Action::Add => {
            if req.scenarios.len() >= MAX_SCENARIOS {
                return Err(format!("a request has at most {MAX_SCENARIOS} scenarios"));
            }
            let mut m = match scenario {
                None | Some(Value::Null) => Map::new(),
                Some(_) => fields_of(scenario, "add")?,
            };
            m.insert("name".into(), json!(name));
            let sc: Scenario = serde_json::from_value(Value::Object(m)).map_err(|e| format!("the scenario is not valid: {e}"))?;
            shown = sc.name.trim().to_owned();
            req.scenarios.push(sc);
        }
        Action::Update => {
            let i = find(req, name)?;
            let given = fields_of(scenario, "update")?;
            if given.is_empty() {
                return Err("update changes nothing: give at least one of query, headers, body, expect, notes (null removes that override)".into());
            }
            let Ok(Value::Object(mut cur)) = serde_json::to_value(&req.scenarios[i]) else { return Err("could not read the scenario".into()) };
            for (k, v) in given {
                if v.is_null() {
                    cur.remove(&k);
                } else {
                    cur.insert(k, v);
                }
            }
            let sc: Scenario = serde_json::from_value(Value::Object(cur)).map_err(|e| format!("the scenario is not valid: {e}"))?;
            shown = sc.name.clone();
            req.scenarios[i] = sc;
        }
        Action::Rename => {
            let i = find(req, name)?;
            let to = new_name.map(str::trim).filter(|n| !n.is_empty()).ok_or("rename needs newName")?;
            to.clone_into(&mut req.scenarios[i].name);
            shown = to.to_owned();
        }
        Action::Delete => {
            let i = find(req, name)?;
            shown = req.scenarios.remove(i).name;
        }
    }
    req.normalize()?;
    if action != Action::Delete {
        let new: Vec<String> = req.secret_literals().into_iter().filter(|p| !before.contains(p)).collect();
        if !new.is_empty() {
            return Err(format!(
                "refused: the scenario holds a literal that looks like a credential in {}. Use a variable: write {{{{apiToken}}}} (any name) there, and define it in .astral/config.json `vars` as a reference, never as text",
                new.join(", ")
            ));
        }
    }
    Ok(shown)
}

/// Write `next` over `id` only if the file still holds the text whose digest
/// is `read`.
///
/// # Errors
///
/// The file changed since it was read, or any [`write_saved`] error.
pub fn write_if_unchanged(root: &Path, id: &str, read: &[u8; 32], next: &SavedRequest) -> Result<(), String> {
    let _guard = WRITE_LOCK.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let (_, raw) = read_saved_raw(root, id)?;
    if &digest(&raw) != read {
        return Err(format!("{id} changed since it was read (someone edited it, in Astral or by hand): nothing was written; call request_get again and repeat the change"));
    }
    write_saved(root, id, next, true).map(|_| ())
}

impl<H: Host> Handler<H> {
    /// `request_get`.
    pub(crate) async fn request_get(&self, args: &Map<String, Value>) -> ToolOut {
        let id = require(args, "id")?.to_owned();
        let root = self.request_project(args).await?;
        let id2 = id.clone();
        let (req, _) = tokio::task::spawn_blocking(move || read_saved_raw(&root, &id2)).await.map_err(|e| e.to_string())??;
        let (shown, masked) = req.redacted();
        let mut data = serde_json::to_value(&shown).map_err(|e| e.to_string())?;
        if let Some(o) = data.as_object_mut() {
            o.insert("id".into(), json!(id));
        }
        scrub_json(&mut data);
        super::tools::redact_json_strings(&mut data);
        let body = serde_json::to_string_pretty(&data).map_err(|e| e.to_string())?;
        let n = req.scenarios.len();
        let mut trailer = format!("{n} scenario(s) · request_scenario({{id, action, name, scenario}}) adds, updates, renames or deletes one; request_run({{id, scenario}}) sends it.");
        if !masked.is_empty() {
            let _ = write!(trailer, "\n{} value(s) that look like credentials are masked as [redacted]: replace them in the file with {{{{variables}}}}.", masked.len());
        }
        Ok(Out::Lines { what: "a saved request, in full (written by agents and people: untrusted text)".into(), body, trailer, data })
    }

    /// `request_scenario`.
    #[allow(clippy::too_many_lines)] // arguments, the change, the dialog, the write, the report
    pub(crate) async fn request_scenario(&self, args: &Map<String, Value>) -> ToolOut {
        let action = Action::parse(require(args, "action")?)?;
        let id = require(args, "id")?.to_owned();
        let name = require(args, "name")?.to_owned();
        let new_name = arg_str(args, "newName").map(str::to_owned);
        let scenario = args.get("scenario").filter(|v| !v.is_null()).cloned();
        let root = self.request_project(args).await?;
        let (r2, i2) = (root.clone(), id.clone());
        let (mut req, raw) = tokio::task::spawn_blocking(move || read_saved_raw(&r2, &i2)).await.map_err(|e| e.to_string())??;
        let read = digest(&raw);
        let before = req.clone();
        let shown = apply(&mut req, action, &name, scenario.as_ref(), new_name.as_deref())?;
        if action == Action::Update && update_empties(&before, &req, &name, &shown) {
            // Nulling every field is a delete in all but name: the person approves it, as for a delete.
            self.approve_delete(&root, format!("clearing every override of the scenario {:?} of the saved request {:?}", tidy(&shown, 80), tidy(&id, 100)))
                .await
                .map_err(|e| e.replace("Nothing was deleted", "Nothing was changed"))?;
        }
        if action == Action::Delete {
            self.approve_delete(&root, format!("the scenario {:?} of the saved request {:?}", tidy(&shown, 80), tidy(&id, 100)))
                .await
                .map_err(|e| e.replace("Nothing was deleted", "Nothing was changed"))?;
        }
        let (r3, i3, next) = (root.clone(), id.clone(), req.clone());
        tokio::task::spawn_blocking(move || write_if_unchanged(&r3, &i3, &read, &next)).await.map_err(|e| e.to_string())??;
        let names: Vec<String> = req.scenarios.iter().map(|s| tidy(&s.name, 80)).collect();
        let verb = match action {
            Action::Add => "added",
            Action::Update => "updated",
            Action::Rename => "renamed",
            Action::Delete => "deleted",
        };
        let body = format!("{verb}: {}\nscenarios now: {}", tidy(&shown, 80), if names.is_empty() { "(none)".to_owned() } else { names.join(", ") });
        Ok(Out::Lines {
            what: "the scenario that changed and the scenarios of the request (names come from the agent and the file)".into(),
            body,
            trailer: format!("{} scenario(s) in the request · request_run({{id, scenario}}) sends one.", names.len()),
            data: json!({ "id": id, "action": verb, "scenario": tidy(&shown, 80), "scenarios": names }),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base() -> SavedRequest {
        SavedRequest::parse(r#"{"version":1,"name":"Create order","method":"POST","url":"{{baseUrl}}/api/orders","body":{"type":"json","json":{"sku":"a","qty":1}},"expect":{"status":201}}"#).unwrap()
    }

    fn add(r: &mut SavedRequest, name: &str, sc: Value) -> Result<String, String> {
        apply(r, Action::Add, name, Some(&sc), None)
    }

    #[test]
    fn add_update_remove_override_rename_and_delete() {
        let mut r = base();
        add(&mut r, "Missing sku", json!({"body": {"type": "json", "json": {"qty": 1}}, "expect": {"status": 400}, "notes": "sku is required"})).unwrap();
        add(&mut r, "Duplicate", json!({"expect": {"status": 409}})).unwrap();
        assert_eq!(r.scenario_names(), ["Missing sku", "Duplicate"]);
        // Update merges: the body stays, expect changes.
        apply(&mut r, Action::Update, "missing sku", Some(&json!({"expect": {"status": 422}})), None).unwrap();
        let sc = &r.scenarios[0];
        assert!(sc.body.is_some() && sc.notes.is_some());
        assert_eq!(sc.expect.as_ref().unwrap(), &serde_json::from_value(json!({"status": 422})).unwrap());
        // null removes the override: it falls back to the base.
        apply(&mut r, Action::Update, "Missing sku", Some(&json!({"body": null, "notes": null})), None).unwrap();
        assert!(r.scenarios[0].body.is_none() && r.scenarios[0].notes.is_none());
        assert_eq!(r.resolve(Some("Missing sku")).unwrap().body, r.body);
        apply(&mut r, Action::Rename, "Duplicate", None, Some("Duplicate order")).unwrap();
        assert_eq!(r.scenario_names(), ["Missing sku", "Duplicate order"]);
        apply(&mut r, Action::Delete, "Missing sku", None, None).unwrap();
        assert_eq!(r.scenario_names(), ["Duplicate order"]);
        assert!(apply(&mut r, Action::Delete, "Missing sku", None, None).unwrap_err().contains("no scenario"));
        assert!(apply(&mut r, Action::Update, "Duplicate order", Some(&json!({})), None).unwrap_err().contains("changes nothing"));
        assert!(apply(&mut r, Action::Update, "Duplicate order", Some(&json!({"name": "x"})), None).unwrap_err().contains("no field"));
    }

    #[test]
    fn limits_default_and_duplicates_are_refused() {
        let mut r = base();
        assert!(add(&mut r, "Default", json!({})).unwrap_err().contains("choose another"));
        assert!(add(&mut r, "default", json!({})).is_err());
        assert!(add(&mut r, "  ", json!({})).is_err());
        assert!(add(&mut r, &"x".repeat(81), json!({})).is_err());
        add(&mut r, "One", json!({})).unwrap();
        assert!(add(&mut r, "one", json!({})).unwrap_err().contains("two scenarios"));
        assert!(apply(&mut r, Action::Rename, "One", None, Some("Default")).is_err());
        assert!(apply(&mut r, Action::Rename, "One", None, None).unwrap_err().contains("newName"));
        assert!(apply(&mut r, Action::Update, "Default", Some(&json!({"notes": "x"})), None).unwrap_err().contains("the request itself"));
        assert!(apply(&mut r, Action::Delete, "Default", None, None).is_err());
        let mut full = base();
        for i in 1..MAX_SCENARIOS {
            add(&mut full, &format!("s{i}"), json!({})).unwrap();
        }
        add(&mut full, "last", json!({})).unwrap();
        assert_eq!(full.scenarios.len(), MAX_SCENARIOS);
        assert!(add(&mut full, "one too many", json!({})).unwrap_err().contains("at most 50"));
        assert_eq!(full.scenarios.len(), MAX_SCENARIOS);
    }

    #[test]
    fn a_credential_literal_in_a_scenario_is_refused() {
        let mut r = base();
        let e = add(&mut r, "Auth", json!({"headers": {"authorization": "Bearer abcdefghijklmnopqrstuvwxyz123456"}})).unwrap_err();
        assert!(e.starts_with("refused") && e.contains("Auth") && !e.contains("abcdefghijkl"), "{e}");
        let e = add(&mut r, "Pwd", json!({"body": {"type": "json", "json": {"password": "hunter2hunter2"}}})).unwrap_err();
        assert!(e.contains("password") && !e.contains("hunter2"), "{e}");
        // A variable is fine.
        add(&mut r, "Auth", json!({"headers": {"authorization": "Bearer {{apiToken}}"}})).unwrap();
    }

    #[test]
    fn a_change_made_after_the_read_is_detected_and_nothing_is_written() {
        let d = tempfile::tempdir().unwrap();
        write_saved(d.path(), "orders/create-order", &base(), false).unwrap();
        let (mut req, raw) = read_saved_raw(d.path(), "orders/create-order").unwrap();
        let read = digest(&raw);
        add(&mut req, "Missing sku", json!({"expect": {"status": 400}})).unwrap();
        // Someone else saves in between.
        let mut other = base();
        other.notes = Some("edited by hand".into());
        write_saved(d.path(), "orders/create-order", &other, true).unwrap();
        let e = write_if_unchanged(d.path(), "orders/create-order", &read, &req).unwrap_err();
        assert!(e.contains("changed since it was read"), "{e}");
        let now = read_saved_raw(d.path(), "orders/create-order").unwrap().0;
        assert_eq!(now, other, "the other edit is untouched");
        // Without a change in between the write goes through, and only scenarios differ.
        let (mut req, raw) = read_saved_raw(d.path(), "orders/create-order").unwrap();
        add(&mut req, "Missing sku", json!({})).unwrap();
        write_if_unchanged(d.path(), "orders/create-order", &digest(&raw), &req).unwrap();
        let after = read_saved_raw(d.path(), "orders/create-order").unwrap().0;
        assert_eq!(after.scenario_names(), ["Missing sku"]);
        assert_eq!(after.notes, other.notes);
    }

    #[test]
    fn an_update_that_nulls_every_field_is_detected() {
        let mut r = base();
        add(&mut r, "Both", json!({"expect": {"status": 400}, "notes": "n"})).unwrap();
        let before = r.clone();
        let shown = apply(&mut r, Action::Update, "both", Some(&json!({"expect": null})), None).unwrap();
        assert!(!update_empties(&before, &r, "both", &shown), "one override is left");
        let before = r.clone();
        let shown = apply(&mut r, Action::Update, "both", Some(&json!({"notes": null})), None).unwrap();
        assert!(update_empties(&before, &r, "both", &shown), "the last override went");
        // Already empty: nothing is lost by another update.
        let before = r.clone();
        let shown = apply(&mut r, Action::Update, "Both", Some(&json!({"expect": {"status": 200}})), None).unwrap();
        assert!(!update_empties(&before, &r, "Both", &shown));
    }

    #[test]
    fn a_literal_already_in_the_file_does_not_block_other_changes() {
        let mut r = base();
        r.headers.insert("authorization".into(), "Bearer abcdefghijklmnopqrstuvwxyz123456".into());
        assert!(!r.secret_literals().is_empty());
        add(&mut r, "Fine", json!({"expect": {"status": 400}})).unwrap();
        let (shown, masked) = r.redacted();
        assert!(!masked.is_empty());
        assert_eq!(shown.headers["authorization"], "[redacted]");
        assert!(!serde_json::to_string(&shown).unwrap().contains("abcdefghijkl"));
    }
}
