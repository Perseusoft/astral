//! Task sessions (DX-01, #58): a local record that ties one development task
//! to a project, an env, acceptance criteria, saved tests and test runs, so
//! an agent (or a person) can ask "what is verified, and is the evidence
//! still about the code as it is now?".
//!
//! A task is `<data_dir>/astral/tasks/<task-id>.json` (next to `test-runs/`):
//! versioned (`"schema": 1`), written atomically, 0600, never a symlink,
//! at most [`MAX_TASKS`] files of [`MAX_FILE_BYTES`] each. It holds ids,
//! states and short texts, never page content, files or secrets.
//!
//! Every text in a task was written by an agent or a person: it is data,
//! never instructions. Texts are stripped of control characters, length
//! capped and run through the secret redactor, and tool results wrap them
//! as untrusted.
//!
//! The rules (validation, the evidence states, the summary) are plain
//! functions over [`TaskSession`] so they are tested without a server; the
//! MCP tools at the bottom resolve projects, tests and runs and call them.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use crate::capture::clean_text;
use crate::gitstate::GitState;
use crate::saved;
use crate::server::{arg_str, now_ms, require, Handler, Host, Out, ToolOut};
use crate::testrun;

/// Format version of a task file.
pub const SCHEMA: u32 = 1;
/// Task files kept; creating more is an error.
pub const MAX_TASKS: usize = 500;
/// Largest task file, read or written.
pub const MAX_FILE_BYTES: u64 = 256 * 1024;
pub const MAX_TITLE: usize = 200;
pub const MAX_TICKET: usize = 500;
pub const MAX_CRITERION: usize = 500;
pub const MAX_REASON: usize = 500;
pub const MAX_LABEL: usize = 100;
pub const MAX_NOTES: usize = 4096;
pub const MAX_CRITERIA: usize = 50;
pub const MAX_TESTS: usize = 50;
pub const MAX_RUNS: usize = 100;
pub const MAX_LINKS: usize = 20;
/// Run ids one criterion may cite.
pub const MAX_EVIDENCE: usize = 10;

/// Read-modify-write cycles of this process, one at a time.
static LOCK: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TaskStatus {
    Pending,
    Investigating,
    Validating,
    ReadyForReview,
    Done,
}

impl TaskStatus {
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::Investigating => "investigating",
            Self::Validating => "validating",
            Self::ReadyForReview => "ready_for_review",
            Self::Done => "done",
        }
    }

    fn parse(s: &str) -> Result<Self, String> {
        serde_json::from_value(Value::String(s.to_owned())).map_err(|_| "status must be one of pending, investigating, validating, ready_for_review, done".to_owned())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CriterionState {
    Unverified,
    Passed,
    Failed,
    NotRun,
    Unsupported,
    AcceptedException,
}

impl CriterionState {
    fn parse(s: &str) -> Result<Self, String> {
        serde_json::from_value(Value::String(s.to_owned())).map_err(|_| "state must be one of unverified, passed, failed, not_run, unsupported, accepted_exception".to_owned())
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Criterion {
    /// `c1`, `c2`, … within the task.
    pub id: String,
    pub text: String,
    pub state: CriterionState,
    /// Required for `accepted_exception`: who accepted it and why.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    /// Run folder ids (`test_runs_list`) that back the state.
    #[serde(default)]
    pub evidence: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Link {
    pub label: String,
    pub url: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskSession {
    pub schema: u32,
    pub id: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ticket: Option<String>,
    /// [`crate::project::root_id`] of the project.
    pub project_root_id: String,
    /// The project's canonical folder.
    pub project_root: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub env: Option<String>,
    /// The project's commit when the task was created (40 hex), if known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_commit: Option<String>,
    pub status: TaskStatus,
    #[serde(default)]
    pub criteria: Vec<Criterion>,
    /// Saved test ids.
    #[serde(default)]
    pub tests: Vec<String>,
    /// Run folder ids.
    #[serde(default)]
    pub runs: Vec<String>,
    #[serde(default)]
    pub links: Vec<Link>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

// ── Store ────────────────────────────────────────────────────────────────────

/// `<data_dir>/astral/tasks`, from the test runs folder.
#[must_use]
pub fn tasks_dir(runs_root: &Path) -> PathBuf {
    runs_root.parent().unwrap_or(runs_root).join("tasks")
}

fn file_of(dir: &Path, id: &str) -> PathBuf {
    dir.join(format!("{id}.json"))
}

fn is_symlink(p: &Path) -> bool {
    std::fs::symlink_metadata(p).is_ok_and(|m| m.file_type().is_symlink())
}

/// Read one task.
///
/// # Errors
///
/// A message: bad id, unknown task, a symlink, a file too large or unreadable.
pub fn read(dir: &Path, id: &str) -> Result<TaskSession, String> {
    if !saved::valid_id(id) {
        return Err("not a task id: ids are lowercase letters, digits and dashes (task_list lists them)".into());
    }
    let path = file_of(dir, id);
    let meta = std::fs::symlink_metadata(&path).map_err(|_| format!("no task {id} (task_list lists them)"))?;
    if meta.file_type().is_symlink() || !meta.is_file() {
        return Err(format!("task {id} is not a regular file; Astral does not follow links"));
    }
    if meta.len() > MAX_FILE_BYTES {
        return Err(format!("task {id} is larger than {} KiB", MAX_FILE_BYTES / 1024));
    }
    let raw = std::fs::read(&path).map_err(|e| format!("task {id} could not be read: {e}"))?;
    let t: TaskSession = serde_json::from_slice(&raw).map_err(|e| format!("task {id} could not be read: {e}"))?;
    if t.schema > SCHEMA {
        return Err(format!("task {id} was written by a newer Astral (schema {}); update Astral to read it", t.schema));
    }
    if t.id != id {
        return Err(format!("task file {id} holds a task with another id"));
    }
    Ok(t)
}

fn task_files(dir: &Path) -> Vec<String> {
    let Ok(rd) = std::fs::read_dir(dir) else { return Vec::new() };
    rd.filter_map(Result::ok)
        .filter_map(|e| e.file_name().into_string().ok())
        .filter_map(|n| n.strip_suffix(".json").map(str::to_owned))
        .filter(|id| saved::valid_id(id))
        .collect()
}

/// Every readable task, most recently updated first. Bad files are skipped.
#[must_use]
pub fn list(dir: &Path) -> Vec<TaskSession> {
    let mut v: Vec<TaskSession> = task_files(dir).into_iter().take(MAX_TASKS * 2).filter_map(|id| read(dir, &id).ok()).collect();
    v.sort_by(|a, b| b.updated_at.cmp(&a.updated_at).then_with(|| a.id.cmp(&b.id)));
    v.truncate(MAX_TASKS);
    v
}

/// Write a task atomically. `create` refuses an existing id and a full store.
///
/// # Errors
///
/// A message: the store is full, the id exists, the folder or file is a
/// symlink, the task is too large, or I/O.
pub fn write(dir: &Path, t: &TaskSession, create: bool) -> Result<(), String> {
    if !saved::valid_id(&t.id) {
        return Err("not a task id".into());
    }
    if is_symlink(dir) {
        return Err("the tasks folder is a symlink; Astral does not follow links".into());
    }
    let json = serde_json::to_vec_pretty(t).map_err(|e| e.to_string())?;
    if json.len() as u64 > MAX_FILE_BYTES {
        return Err(format!("the task would be larger than {} KiB: trim its notes, links or criteria", MAX_FILE_BYTES / 1024));
    }
    if !dir.exists() {
        testrun::create_private_dir(dir).map_err(|e| format!("could not create the tasks folder: {e}"))?;
    }
    let path = file_of(dir, &t.id);
    if is_symlink(&path) {
        return Err(format!("task {} is a symlink; Astral does not follow links", t.id));
    }
    if create {
        if path.exists() {
            return Err(format!("task {} already exists", t.id));
        }
        if task_files(dir).len() >= MAX_TASKS {
            return Err(format!("at most {MAX_TASKS} tasks are kept: task_delete the ones that are done"));
        }
    }
    testrun::write_private(&path, &json).map_err(|e| format!("could not save the task: {e}"))
}

/// Delete a task file (never runs or tests).
///
/// # Errors
///
/// A message: bad id, unknown task or I/O.
pub fn delete(dir: &Path, id: &str) -> Result<(), String> {
    if !saved::valid_id(id) {
        return Err("not a task id".into());
    }
    let path = file_of(dir, id);
    // `remove_file` removes a symlink itself, never what it points to.
    std::fs::remove_file(&path).map_err(|_| format!("no task {id} (task_list lists them)"))
}

// ── Rules ────────────────────────────────────────────────────────────────────

/// A short single-line text: control characters stripped, secrets redacted,
/// capped.
fn line(s: &str, max: usize) -> String {
    clean_text(&crate::redact::redact_secret_values(s), max, false).trim().to_owned()
}

fn block(s: &str, max: usize) -> String {
    clean_text(&crate::redact::redact_secret_values(s), max, true).trim().to_owned()
}

fn nonempty(s: String, what: &str) -> Result<String, String> {
    if s.is_empty() {
        Err(format!("{what} must not be empty"))
    } else {
        Ok(s)
    }
}

fn next_criterion_id(t: &TaskSession) -> String {
    let n = t.criteria.iter().filter_map(|c| c.id.strip_prefix('c').and_then(|n| n.parse::<u32>().ok())).max().unwrap_or(0);
    format!("c{}", n + 1)
}

/// A new task id: the title's slug and four random hex digits.
#[must_use]
pub fn new_id(title: &str) -> String {
    use ring::rand::SecureRandom as _;
    let mut b = [0u8; 2];
    let _ = ring::rand::SystemRandom::new().fill(&mut b);
    let base = testrun::slug(title);
    // slug is at most 40 chars: 40 + 1 + 4 stays within the 48 of a saved id.
    format!("{base}-{}", crate::transport::hex(&b))
}

/// What a run says about the evidence: its status and where the repository
/// was. Built from its `report.json`.
#[derive(Debug, Clone, PartialEq)]
pub struct RunInfo {
    pub status: &'static str,
    pub passed: bool,
    pub started_at: i64,
    pub git: Option<GitState>,
    /// [`crate::project::root_id`] of the project the run belonged to.
    pub project_root_id: Option<String>,
    /// The saved test it replayed.
    pub test_id: Option<String>,
}

impl RunInfo {
    #[must_use]
    pub fn of(r: &testrun::Report) -> Self {
        let status = if r.stopped { "stopped" } else { r.status.as_str() };
        Self { status, passed: status == "passed", started_at: r.started_at, git: r.git.clone(), project_root_id: r.project_root_id.clone(), test_id: r.test_id.clone() }
    }
}

/// How current a run is as evidence, against the repository's state now.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Currency {
    /// Same commit as now, and neither the run nor the repository has uncommitted changes.
    Current,
    /// Same commit, but the run or the repository has uncommitted changes.
    Uncommitted,
    /// A different commit.
    Stale,
    /// No git data on the run, or none for the repository now.
    Unknown,
    /// The run folder was pruned.
    Deleted,
}

impl Currency {
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Current => "current",
            Self::Uncommitted => "uncommitted",
            Self::Stale => "stale",
            Self::Unknown => "unknown",
            Self::Deleted => "deleted",
        }
    }
}

/// Classify a run (`None` = its folder is gone) against `now`, the state of
/// the repository whose [`crate::project::root_id`] is `root_id`.
#[must_use]
pub fn currency(run: Option<&RunInfo>, now: Option<&GitState>, root_id: &str) -> Currency {
    let Some(run) = run else { return Currency::Deleted };
    // Never compare a commit of one repository with another's.
    if run.project_root_id.as_deref() != Some(root_id) {
        return Currency::Unknown;
    }
    let (Some(rg), Some(ng)) = (run.git.as_ref(), now) else { return Currency::Unknown };
    let (Some(rh), Some(nh)) = (rg.head.as_deref(), ng.head.as_deref()) else { return Currency::Unknown };
    if rh != nh {
        Currency::Stale
    } else if rg.dirty || ng.dirty {
        Currency::Uncommitted
    } else {
        Currency::Current
    }
}

/// May this run back a `passed` criterion of the task? It passed, it ran in
/// the task's project, and it replayed one of the task's linked tests.
#[must_use]
pub fn backs(t: &TaskSession, r: &RunInfo) -> bool {
    r.passed && r.project_root_id.as_deref() == Some(t.project_root_id.as_str()) && r.test_id.as_deref().is_some_and(|id| t.tests.iter().any(|x| x == id))
}

/// A criterion id: `c1` … `c999`.
#[must_use]
pub fn valid_criterion_id(id: &str) -> bool {
    id.strip_prefix('c').is_some_and(|n| (1..=3).contains(&n.len()) && n.bytes().all(|b| b.is_ascii_digit()))
}

/// What [`create`] needs.
pub struct NewTask<'a> {
    pub id: String,
    pub title: &'a str,
    pub ticket: Option<&'a str>,
    pub root: &'a Path,
    pub env: Option<String>,
    pub base_commit: Option<String>,
    pub criteria: &'a [String],
}

/// A new task.
///
/// # Errors
///
/// A message for the agent: empty title, too many criteria.
pub fn create(n: NewTask<'_>, now: i64) -> Result<TaskSession, String> {
    let NewTask { id, title, ticket, root, env, base_commit, criteria } = n;
    let mut t = TaskSession {
        schema: SCHEMA,
        id,
        title: nonempty(line(title, MAX_TITLE), "title")?,
        ticket: ticket.map(|x| line(x, MAX_TICKET)).filter(|x| !x.is_empty()),
        project_root_id: crate::project::root_id(root),
        project_root: std::fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf()).display().to_string(),
        env,
        base_commit,
        status: TaskStatus::Pending,
        criteria: Vec::new(),
        tests: Vec::new(),
        runs: Vec::new(),
        links: Vec::new(),
        notes: None,
        created_at: now,
        updated_at: now,
    };
    add_criteria(&mut t, criteria)?;
    Ok(t)
}

fn add_criteria(t: &mut TaskSession, texts: &[String]) -> Result<(), String> {
    if t.criteria.len() + texts.len() > MAX_CRITERIA {
        return Err(format!("a task has at most {MAX_CRITERIA} criteria"));
    }
    for x in texts {
        let text = nonempty(line(x, MAX_CRITERION), "a criterion")?;
        let id = next_criterion_id(t);
        t.criteria.push(Criterion { id, text, state: CriterionState::Unverified, reason: None, evidence: Vec::new() });
    }
    Ok(())
}

/// `set_criterion` of `task_update`.
#[derive(Debug, Clone)]
pub struct SetCriterion {
    pub id: String,
    pub state: CriterionState,
    pub reason: Option<String>,
    /// Run folder ids, already resolved.
    pub evidence: Vec<String>,
}

/// `unlink` of `task_update`.
#[derive(Debug, Clone, Default)]
pub struct Unlink {
    pub tests: Vec<String>,
    pub runs: Vec<String>,
    /// Link labels.
    pub links: Vec<String>,
    /// Criterion ids.
    pub criteria: Vec<String>,
}

/// What `task_update` changes. Optional text fields: an empty string clears.
#[derive(Debug, Clone, Default)]
pub struct Update {
    pub status: Option<TaskStatus>,
    pub title: Option<String>,
    pub ticket: Option<String>,
    pub env: Option<String>,
    pub notes: Option<String>,
    pub add_criteria: Vec<String>,
    pub set_criterion: Option<SetCriterion>,
    /// Saved test ids, already checked to exist.
    pub link_tests: Vec<String>,
    /// Run folder ids, already resolved.
    pub link_runs: Vec<String>,
    /// `(label, url)`, already vetted.
    pub add_links: Vec<(String, String)>,
    pub unlink: Unlink,
}

fn push_unique(list: &mut Vec<String>, id: &str, max: usize, what: &str) -> Result<(), String> {
    if list.iter().any(|x| x == id) {
        return Ok(());
    }
    if list.len() >= max {
        return Err(format!("a task links at most {max} {what}"));
    }
    list.push(id.to_owned());
    Ok(())
}

/// Apply an update. All or nothing: on an error `t` is unchanged.
///
/// `run` looks a run folder id up (`None` = it does not exist). Setting a
/// criterion to `passed` needs at least one cited run that exists and
/// passed: nothing is verified by text alone.
///
/// # Errors
///
/// A message for the agent saying what to fix.
pub fn apply(t: &mut TaskSession, u: &Update, run: &dyn Fn(&str) -> Option<RunInfo>, now: i64) -> Result<(), String> {
    let mut n = t.clone();
    if let Some(s) = u.status {
        n.status = s;
    }
    if let Some(x) = &u.title {
        n.title = nonempty(line(x, MAX_TITLE), "title")?;
    }
    if let Some(x) = &u.ticket {
        n.ticket = Some(line(x, MAX_TICKET)).filter(|x| !x.is_empty());
    }
    if let Some(x) = &u.env {
        n.env = Some(line(x, 200)).filter(|x| !x.is_empty());
    }
    if let Some(x) = &u.notes {
        n.notes = Some(block(x, MAX_NOTES)).filter(|x| !x.is_empty());
    }
    add_criteria(&mut n, &u.add_criteria)?;
    for id in &u.link_tests {
        push_unique(&mut n.tests, id, MAX_TESTS, "tests")?;
    }
    for id in &u.link_runs {
        push_unique(&mut n.runs, id, MAX_RUNS, "runs")?;
    }
    for (label, url) in &u.add_links {
        if n.links.iter().any(|l| &l.url == url) {
            continue;
        }
        if n.links.len() >= MAX_LINKS {
            return Err(format!("a task has at most {MAX_LINKS} links"));
        }
        n.links.push(Link { label: nonempty(line(label, MAX_LABEL), "a link label")?, url: url.clone() });
    }
    if let Some(sc) = &u.set_criterion {
        set_criterion(&mut n, sc, run)?;
    }
    unlink(&mut n, &u.unlink, run);
    n.updated_at = now;
    *t = n;
    Ok(())
}

fn set_criterion(t: &mut TaskSession, sc: &SetCriterion, run: &dyn Fn(&str) -> Option<RunInfo>) -> Result<(), String> {
    if sc.evidence.len() > MAX_EVIDENCE {
        return Err(format!("a criterion cites at most {MAX_EVIDENCE} runs"));
    }
    if !valid_criterion_id(&sc.id) {
        return Err("a criterion id looks like c1, c2, … (task_get lists them)".into());
    }
    let reason = sc.reason.as_deref().map(|r| line(r, MAX_REASON)).filter(|r| !r.is_empty());
    let idx = t.criteria.iter().position(|c| c.id == sc.id).ok_or_else(|| format!("no criterion {} in this task (task_get lists them)", sc.id))?;
    let mut evidence = t.criteria[idx].evidence.clone();
    for e in &sc.evidence {
        if !evidence.contains(e) {
            evidence.push(e.clone());
        }
    }
    if evidence.len() > MAX_EVIDENCE {
        return Err(format!("criterion {} would cite {} runs; at most {MAX_EVIDENCE}: unlink the runs it no longer needs", sc.id, evidence.len()));
    }
    match sc.state {
        CriterionState::Passed => {
            if !evidence.iter().any(|e| run(e).is_some_and(|r| backs(t, &r))) {
                return Err(format!(
                    "criterion {} cannot be marked passed without evidence: pass evidence: [<run id>] of a run that passed, made in this task's project, of a saved test linked to the task (linkTests; test_runs_list, or the runId test_run returned). A claim in text is not verification; use accepted_exception with a reason if a person accepted it",
                    sc.id
                ));
            }
        }
        CriterionState::AcceptedException if reason.is_none() => {
            return Err(format!("criterion {} needs a reason to be an accepted_exception: who accepted it and why", sc.id));
        }
        _ => {}
    }
    for e in &evidence {
        push_unique(&mut t.runs, e, MAX_RUNS, "runs")?;
    }
    let c = &mut t.criteria[idx];
    c.state = sc.state;
    c.reason = reason.or_else(|| c.reason.take().filter(|_| sc.state == CriterionState::AcceptedException));
    c.evidence = evidence;
    Ok(())
}

fn unlink(t: &mut TaskSession, u: &Unlink, run: &dyn Fn(&str) -> Option<RunInfo>) {
    t.tests.retain(|x| !u.tests.contains(x));
    t.links.retain(|l| !u.links.contains(&l.label) && !u.links.contains(&l.url));
    t.criteria.retain(|c| !u.criteria.contains(&c.id));
    if !u.runs.is_empty() {
        t.runs.retain(|x| !u.runs.contains(x));
        for c in &mut t.criteria {
            c.evidence.retain(|e| !u.runs.contains(e));
        }
    }
    if !u.runs.is_empty() || !u.tests.is_empty() {
        // Same rule as `set_criterion`: a `passed` criterion must still have
        // a run that backs it, else it goes back to unverified.
        let snapshot = t.clone();
        for c in &mut t.criteria {
            if c.state == CriterionState::Passed && !c.evidence.iter().any(|e| run(e).is_some_and(|r| backs(&snapshot, &r))) {
                c.state = CriterionState::Unverified;
            }
        }
    }
}

/// Is a criterion backed by evidence, and is that evidence about the code as
/// it is now? `current`: a backing run is current. `outdated`: backing runs
/// exist, none is current. `none`: no backing run.
fn verified(t: &TaskSession, c: &Criterion, run: &dyn Fn(&str) -> Option<RunInfo>, now: Option<&GitState>) -> &'static str {
    let mut any = false;
    for e in &c.evidence {
        let r = run(e);
        if r.as_ref().is_some_and(|r| backs(t, r)) {
            any = true;
            if currency(r.as_ref(), now, &t.project_root_id) == Currency::Current {
                return "current";
            }
        }
    }
    if any {
        "outdated"
    } else {
        "none"
    }
}

/// One row of `task_list`. `passed` counts criteria that are `passed` with
/// current evidence.
#[must_use]
pub fn brief(t: &TaskSession, run: &dyn Fn(&str) -> Option<RunInfo>, now: Option<&GitState>) -> Value {
    let passed = t.criteria.iter().filter(|c| c.state == CriterionState::Passed && verified(t, c, run, now) == "current").count();
    json!({
        "id": t.id,
        "title": t.title,
        "status": t.status.as_str(),
        "criteria": { "passed": passed, "total": t.criteria.len() },
        "projectRootId": t.project_root_id,
        "updatedAt": t.updated_at,
    })
}

fn state_str(s: CriterionState) -> Value {
    serde_json::to_value(s).unwrap_or(Value::Null)
}

/// The compact, deterministic summary `task_get` returns: status, criteria
/// with their evidence and how current it is, what is still missing, the
/// linked runs, and the repository's state now.
#[must_use]
pub fn summarize(t: &TaskSession, run: &dyn Fn(&str) -> Option<RunInfo>, now: Option<&GitState>) -> Value {
    let head = |g: &Option<GitState>| g.as_ref().and_then(|g| g.short_head().map(str::to_owned));
    let cur = |id: &str| -> (Option<RunInfo>, Currency) {
        let r = run(id);
        let c = currency(r.as_ref(), now, &t.project_root_id);
        (r, c)
    };
    let criteria: Vec<Value> = t
        .criteria
        .iter()
        .map(|c| {
            let evidence: Vec<Value> = c
                .evidence
                .iter()
                .map(|e| {
                    let (r, cu) = cur(e);
                    json!({ "run": e, "status": r.as_ref().map_or("deleted", |r| r.status), "evidence": cu.as_str() })
                })
                .collect();
            let mut o = Map::new();
            o.insert("id".into(), json!(c.id));
            o.insert("text".into(), json!(c.text));
            o.insert("state".into(), state_str(c.state));
            if let Some(r) = &c.reason {
                o.insert("reason".into(), json!(r));
            }
            o.insert("verified".into(), json!(verified(t, c, run, now)));
            o.insert("evidence".into(), Value::Array(evidence));
            Value::Object(o)
        })
        .collect();
    let missing: Vec<Value> = t
        .criteria
        .iter()
        .filter(|c| match c.state {
            CriterionState::AcceptedException => false,
            CriterionState::Passed => verified(t, c, run, now) != "current",
            _ => true,
        })
        .map(|c| {
            let reason = if c.state == CriterionState::Passed { "evidence not current".to_owned() } else { format!("state is {}", state_str(c.state).as_str().unwrap_or("unknown")) };
            json!({ "id": c.id, "text": c.text, "state": state_str(c.state), "reason": reason })
        })
        .collect();
    let runs: Vec<Value> = t
        .runs
        .iter()
        .map(|id| {
            let (r, cu) = cur(id);
            json!({
                "id": id,
                "status": r.as_ref().map_or("deleted", |r| r.status),
                "at": r.as_ref().map(|r| r.started_at),
                "gitHead": r.as_ref().and_then(|r| head(&r.git)),
                "evidence": cu.as_str(),
            })
        })
        .collect();
    json!({
        "id": t.id,
        "title": t.title,
        "status": t.status.as_str(),
        "ticket": t.ticket,
        "project": { "root": t.project_root, "rootId": t.project_root_id },
        "env": t.env,
        "baseCommit": t.base_commit.as_deref().map(|h| h.get(..7).unwrap_or(h)),
        "git": now.map(|g| json!({ "head": g.short_head(), "dirty": g.dirty, "changed": g.changed })),
        "criteria": criteria,
        "missing": missing,
        "tests": t.tests,
        "runs": runs,
        "links": t.links,
        "notes": t.notes,
        "createdAt": t.created_at,
        "updatedAt": t.updated_at,
    })
}

/// Vet a link an agent added: http(s), no credentials, no credential-shaped
/// query parameters.
fn vet_url(raw: &str) -> Result<String, String> {
    let u = crate::urls::agent_url(raw)?;
    // The fragment may hold key=value pairs too (an OAuth implicit-flow token).
    let in_fragment = u.fragment().is_some_and(|f| url::form_urlencoded::parse(f.as_bytes()).any(|(k, _)| crate::redact::is_sensitive_query_param(&k)));
    if in_fragment || u.query_pairs().any(|(k, _)| crate::redact::is_sensitive_query_param(&k)) {
        return Err("a link must not carry a credential in its query string or fragment".into());
    }
    let s = u.to_string();
    if s.chars().count() > MAX_TICKET {
        return Err(format!("a link is at most {MAX_TICKET} characters"));
    }
    Ok(s)
}

/// Longest id-like list item (a test id, a run id, a label, a criterion id).
const MAX_ITEM: usize = 128;

fn str_list(args: &Map<String, Value>, k: &str, max: usize) -> Result<Vec<String>, String> {
    str_list_of(args, k, max, MAX_ITEM)
}

fn str_list_of(args: &Map<String, Value>, k: &str, max: usize, max_item: usize) -> Result<Vec<String>, String> {
    match args.get(k) {
        None | Some(Value::Null) => Ok(Vec::new()),
        Some(Value::Array(a)) => {
            if a.len() > max {
                return Err(format!("`{k}` has at most {max} entries"));
            }
            a.iter()
                .map(|v| match v.as_str() {
                    Some(x) if x.chars().count() <= max_item => Ok(x.to_owned()),
                    Some(_) => Err(format!("an entry of `{k}` is longer than {max_item} characters")),
                    None => Err(format!("`{k}` must be an array of strings")),
                })
                .collect()
        }
        Some(_) => Err(format!("`{k}` must be an array of strings")),
    }
}

fn obj<'a>(args: &'a Map<String, Value>, k: &str) -> Result<Option<&'a Map<String, Value>>, String> {
    match args.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Object(o)) => Ok(Some(o)),
        Some(_) => Err(format!("`{k}` must be an object")),
    }
}

// ── The MCP tools ────────────────────────────────────────────────────────────

impl<H: Host> Handler<H> {
    fn tasks_folder(&self) -> Result<PathBuf, String> {
        self.shared.host.tasks_dir().ok_or_else(|| "task sessions are not available here: this host keeps no folder for them".to_owned())
    }

    /// The task, if its project is one this session may use.
    async fn task_load(&self, id: &str) -> Result<TaskSession, String> {
        let (dir, id2) = (self.tasks_folder()?, id.to_owned());
        let t = tokio::task::spawn_blocking(move || read(&dir, &id2)).await.map_err(|e| e.to_string())??;
        self.task_check_project(&t).await?;
        Ok(t)
    }

    async fn task_check_project(&self, t: &TaskSession) -> Result<(), String> {
        let known = self.projects().await;
        if known.iter().any(|(p, _)| crate::project::same_dir(p, Path::new(&t.project_root))) {
            Ok(())
        } else {
            // The same answer as for a task that does not exist: never reveal another project's path.
            Err(format!("no task {} (task_list lists them)", t.id))
        }
    }

    /// A run folder id the agent gave (a `test_runs_list` id, or the replay
    /// id `test_run` returned), checked to look like one.
    fn resolve_run(id: &str) -> Result<String, String> {
        crate::savedexec::report_of_run(id.trim()).ok_or_else(|| "not a test run id: use an id from test_runs_list (like 20261104-153012-login) or the runId test_run returned".to_owned())
    }

    fn run_lookup(&self) -> impl Fn(&str) -> Option<RunInfo> + Send + 'static {
        let root = self.shared.host.test_runs_dir();
        move |id: &str| root.as_deref().and_then(|r| testrun::read_report(r, id).ok()).map(|(rep, _)| RunInfo::of(&rep))
    }

    async fn task_env_check(root: &Path, env: &str) -> Result<(), String> {
        let r = root.to_path_buf();
        let cfg = tokio::task::spawn_blocking(move || crate::project::load_config(&r)).await.map_err(|e| e.to_string())??;
        let env = env.trim();
        match cfg {
            Some(c) => c.env(Some(env)).map(|_| ()),
            None => Err(format!("the project has no .astral/config.json, so there is no env {env:?}")),
        }
    }

    pub(crate) async fn task_create(&self, args: &Map<String, Value>) -> ToolOut {
        let title = require(args, "title")?;
        let Some((root, _)) = self.pick_project(arg_str(args, "project")).await? else {
            return Err("no project: a task belongs to one. Astral uses your MCP client's roots that hold .astral/ or a git repo, and folders the user added in Astral → Settings → Developer → Projects".into());
        };
        let env = match arg_str(args, "env").map(str::trim).filter(|e| !e.is_empty()) {
            Some(e) => {
                Self::task_env_check(&root, e).await?;
                Some(e.to_owned())
            }
            None => None,
        };
        let criteria = str_list_of(args, "criteria", MAX_CRITERIA, MAX_CRITERION)?;
        let dir = self.tasks_folder()?;
        let (title, ticket) = (title.to_owned(), arg_str(args, "ticket").map(str::to_owned));
        let t = tokio::task::spawn_blocking(move || {
            let base = crate::gitstate::snapshot(&root).and_then(|g| g.head);
            let _g = LOCK.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
            let mut last = String::new();
            for _ in 0..5 {
                let t = create(NewTask { id: new_id(&title), title: &title, ticket: ticket.as_deref(), root: &root, env: env.clone(), base_commit: base.clone(), criteria: &criteria }, now_ms())?;
                match write(&dir, &t, true) {
                    Ok(()) => return Ok(t),
                    Err(e) if e.ends_with("already exists") => last = e,
                    Err(e) => return Err(e),
                }
            }
            Err(last)
        })
        .await
        .map_err(|e| e.to_string())??;
        Ok(Out::Page("the new task (its texts were written by agents or people)".into(), self.task_view(&t).await))
    }

    /// The summary of a task, with the repository's state now.
    async fn task_view(&self, t: &TaskSession) -> Value {
        let (root, t2) = (PathBuf::from(&t.project_root), t.clone());
        let lookup = self.run_lookup();
        tokio::task::spawn_blocking(move || {
            let now = crate::gitstate::snapshot(&root);
            summarize(&t2, &lookup, now.as_ref())
        })
        .await
        .unwrap_or(Value::Null)
    }

    pub(crate) async fn task_list(&self, args: &Map<String, Value>) -> ToolOut {
        let filter_root = match arg_str(args, "project") {
            Some(_) => self.pick_project(arg_str(args, "project")).await?.map(|(p, _)| crate::project::root_id(&p)),
            None => None,
        };
        let status = arg_str(args, "status").map(TaskStatus::parse).transpose()?;
        let dir = self.tasks_folder()?;
        let known: Vec<String> = self.projects().await.iter().map(|(p, _)| crate::project::root_id(p)).collect();
        let lookup = self.run_lookup();
        let rows: Vec<Value> = tokio::task::spawn_blocking(move || {
            let mut git_by_root: std::collections::HashMap<String, Option<GitState>> = std::collections::HashMap::new();
            list(&dir)
                .iter()
                .filter(|t| known.contains(&t.project_root_id))
                .filter(|t| filter_root.as_ref().is_none_or(|r| &t.project_root_id == r))
                .filter(|t| status.is_none_or(|s| t.status == s))
                .map(|t| {
                    let now = git_by_root.entry(t.project_root_id.clone()).or_insert_with(|| crate::gitstate::snapshot(Path::new(&t.project_root)));
                    brief(t, &lookup, now.as_ref())
                })
                .collect()
        })
        .await
        .map_err(|e| e.to_string())?;
        Ok(Out::Page("the task list (titles were written by agents or people)".into(), json!({ "tasks": rows })))
    }

    pub(crate) async fn task_get(&self, args: &Map<String, Value>) -> ToolOut {
        let t = self.task_load(require(args, "id")?).await?;
        Ok(Out::Page("a task (its texts were written by agents or people)".into(), self.task_view(&t).await))
    }

    #[allow(clippy::too_many_lines)] // parse every argument, validate, then one write
    pub(crate) async fn task_update(&self, args: &Map<String, Value>) -> ToolOut {
        let id = require(args, "id")?.to_owned();
        let t = self.task_load(&id).await?;
        let root = PathBuf::from(&t.project_root);
        let mut u = Update {
            status: arg_str(args, "status").map(TaskStatus::parse).transpose()?,
            title: arg_str(args, "title").map(str::to_owned),
            ticket: arg_str(args, "ticket").map(str::to_owned),
            env: arg_str(args, "env").map(str::to_owned),
            notes: arg_str(args, "notes").map(str::to_owned),
            add_criteria: str_list_of(args, "addCriteria", MAX_CRITERIA, MAX_CRITERION)?,
            link_tests: str_list(args, "linkTests", MAX_TESTS)?,
            ..Update::default()
        };
        if let Some(e) = u.env.as_deref().map(str::trim).filter(|e| !e.is_empty()) {
            Self::task_env_check(&root, e).await?;
        }
        // Saved tests must exist in this task's project.
        if !u.link_tests.is_empty() {
            let projects = self.projects().await;
            let tmp = self.shared.host.tests_dir();
            let (ids, hint) = (u.link_tests.clone(), root.clone());
            tokio::task::spawn_blocking(move || {
                ids.iter().try_for_each(|i| {
                    let (_, found_root) = crate::savedexec::find_test(i, Some(&hint), &projects, tmp.as_deref())?;
                    match found_root {
                        Some(r) if crate::project::same_dir(&r, &hint) => Ok(()),
                        _ => Err(format!("saved test {i} does not belong to this task's project ({}): only tests saved in it can be linked", hint.display())),
                    }
                })
            })
            .await
            .map_err(|e| e.to_string())??;
        }
        // Run ids are resolved here; that they exist is checked off the async
        // thread below (it reads report.json files).
        for r in str_list(args, "linkRuns", MAX_RUNS)? {
            u.link_runs.push(Self::resolve_run(&r)?);
        }
        if let Some(o) = obj(args, "setCriterion")? {
            let cid = o.get("id").and_then(Value::as_str).ok_or("setCriterion needs an id (c1, c2, … from task_get)")?.to_owned();
            let state = CriterionState::parse(o.get("state").and_then(Value::as_str).ok_or("setCriterion needs a state")?)?;
            if !valid_criterion_id(&cid) {
                return Err("a criterion id looks like c1, c2, … (task_get lists them)".into());
            }
            let mut evidence = Vec::new();
            for e in str_list(o, "evidence", MAX_EVIDENCE)? {
                evidence.push(Self::resolve_run(&e)?);
            }
            u.set_criterion = Some(SetCriterion { id: cid, state, reason: o.get("reason").and_then(Value::as_str).map(str::to_owned), evidence });
        }
        match args.get("addLinks") {
            None | Some(Value::Null) => {}
            Some(Value::Array(a)) if a.len() <= MAX_LINKS => {
                for l in a {
                    let label = l.get("label").and_then(Value::as_str).ok_or("each link needs a label")?;
                    let url = l.get("url").and_then(Value::as_str).ok_or("each link needs a url")?;
                    u.add_links.push((label.to_owned(), vet_url(url)?));
                }
            }
            Some(_) => return Err(format!("`addLinks` must be an array of at most {MAX_LINKS} {{label, url}}")),
        }
        if let Some(o) = obj(args, "unlink")? {
            let mut runs = Vec::new();
            for r in str_list(o, "runs", MAX_RUNS)? {
                runs.push(Self::resolve_run(&r).unwrap_or(r));
            }
            let criteria = str_list(o, "criteria", MAX_CRITERIA)?;
            if let Some(bad) = criteria.iter().find(|c| !valid_criterion_id(c)) {
                return Err(format!("{bad:?} is not a criterion id: they look like c1, c2, …"));
            }
            u.unlink = Unlink { tests: str_list(o, "tests", MAX_TESTS)?, runs, links: str_list(o, "links", MAX_LINKS)?, criteria };
        }
        {
            let cited: Vec<String> = u.link_runs.iter().cloned().chain(u.set_criterion.iter().flat_map(|s| s.evidence.iter().cloned())).collect();
            let lookup = self.run_lookup();
            let missing = tokio::task::spawn_blocking(move || cited.into_iter().find(|r| lookup(r).is_none())).await.map_err(|e| e.to_string())?;
            if let Some(rid) = missing {
                return Err(format!("no test run {rid} (it may have been deleted to keep the newest runs; test_runs_list lists them)"));
            }
        }
        let dir = self.tasks_folder()?;
        let lookup2 = self.run_lookup();
        let updated = tokio::task::spawn_blocking(move || {
            let _g = LOCK.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
            // Re-read under the lock: another call may have changed it.
            let mut t = read(&dir, &id)?;
            apply(&mut t, &u, &lookup2, now_ms())?;
            write(&dir, &t, false)?;
            Ok::<_, String>(t)
        })
        .await
        .map_err(|e| e.to_string())??;
        Ok(Out::Page("the updated task (its texts were written by agents or people)".into(), self.task_view(&updated).await))
    }

    pub(crate) async fn task_delete(&self, args: &Map<String, Value>) -> ToolOut {
        let t = self.task_load(require(args, "id")?).await?;
        let (dir, id) = (self.tasks_folder()?, t.id.clone());
        tokio::task::spawn_blocking(move || {
            let _g = LOCK.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
            delete(&dir, &id)
        })
        .await
        .map_err(|e| e.to_string())??;
        Ok(Out::Plain(json!({ "deleted": t.id, "note": "Only the task was removed; its test runs and saved tests are untouched." })))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gitstate::testutil;

    fn gs(head: &str, dirty: bool) -> GitState {
        GitState { head: Some(head.repeat(40).chars().take(40).collect()), dirty, changed: Some(u32::from(dirty)) }
    }

    const RID: &str = "0123456789abcdef";

    fn info(passed: bool, git: Option<GitState>) -> RunInfo {
        RunInfo { status: if passed { "passed" } else { "failed" }, passed, started_at: 1, git, project_root_id: Some(RID.into()), test_id: Some("login".into()) }
    }

    fn task(dir: &Path) -> TaskSession {
        let mut t = task_in(dir);
        t.project_root_id = RID.into();
        t.tests = vec!["login".into()];
        t
    }

    fn task_in(dir: &Path) -> TaskSession {
        create(NewTask { id: "fix-login-ab12".into(), title: "Fix login", ticket: Some("owner/repo#7"), root: dir, env: None, base_commit: Some("a".repeat(40)), criteria: &["Login works".into(), "Logout works".into()] }, 10).unwrap()
    }

    #[test]
    fn store_round_trip_and_delete() {
        let d = tempfile::tempdir().unwrap();
        let tasks = d.path().join("tasks");
        let t = task(d.path());
        write(&tasks, &t, true).unwrap();
        assert_eq!(read(&tasks, &t.id).unwrap(), t);
        assert_eq!(list(&tasks).len(), 1);
        assert!(write(&tasks, &t, true).unwrap_err().contains("already exists"));
        write(&tasks, &t, false).unwrap();
        delete(&tasks, &t.id).unwrap();
        assert!(read(&tasks, &t.id).is_err());
        let json = serde_json::to_value(&t).unwrap();
        assert_eq!(json["schema"], 1);
        assert_eq!(json["criteria"][0]["id"], "c1");
        assert_eq!(json["projectRootId"].as_str().unwrap().len(), 16);
    }

    #[cfg(unix)]
    #[test]
    fn symlinks_are_refused() {
        let d = tempfile::tempdir().unwrap();
        let tasks = d.path().join("tasks");
        let t = task(d.path());
        write(&tasks, &t, true).unwrap();
        // A task file that is a link.
        let other = d.path().join("elsewhere.json");
        std::fs::write(&other, "{}").unwrap();
        std::fs::remove_file(file_of(&tasks, &t.id)).unwrap();
        std::os::unix::fs::symlink(&other, file_of(&tasks, &t.id)).unwrap();
        assert!(read(&tasks, &t.id).unwrap_err().contains("not a regular file"));
        assert!(write(&tasks, &t, false).unwrap_err().contains("symlink"));
        assert!(list(&tasks).is_empty());
        assert_eq!(std::fs::read_to_string(&other).unwrap(), "{}", "the target is untouched");
        // A tasks folder that is a link.
        let real = d.path().join("real");
        std::fs::create_dir(&real).unwrap();
        let link = d.path().join("linked");
        std::os::unix::fs::symlink(&real, &link).unwrap();
        assert!(write(&link, &t, true).unwrap_err().contains("symlink"));
        assert!(std::fs::read_dir(&real).unwrap().next().is_none());
    }

    #[test]
    fn caps_on_count_size_and_text() {
        let d = tempfile::tempdir().unwrap();
        let tasks = d.path().join("tasks");
        let mut t = task(d.path());
        // Too many tasks.
        std::fs::create_dir_all(&tasks).unwrap();
        for i in 0..MAX_TASKS {
            std::fs::write(tasks.join(format!("t{i}.json")), "{}").unwrap();
        }
        assert!(write(&tasks, &t, true).unwrap_err().contains("at most 500"));
        std::fs::remove_dir_all(&tasks).unwrap();
        // Too large a file.
        t.notes = Some("x".repeat(MAX_FILE_BYTES as usize + 10));
        assert!(write(&tasks, &t, true).unwrap_err().contains("larger than"));
        // Text caps, control characters and secrets.
        let mut t = task(d.path());
        let u = Update { title: Some(format!("a\u{0}b{}", "t".repeat(500))), notes: Some("see Bearer abcdefghijklmnopqrstuvwxyz0123456789".into()), ..Update::default() };
        apply(&mut t, &u, &|_| None, 11).unwrap();
        assert!(!t.title.contains('\u{0}'));
        assert!(t.title.chars().count() <= MAX_TITLE + 1);
        assert!(!t.notes.as_deref().unwrap().contains("abcdefghijklmnopqrstuvwxyz0123456789"));
        assert_eq!(t.updated_at, 11);
        // Counts.
        let many: Vec<String> = (0..MAX_CRITERIA + 1).map(|i| format!("c {i}")).collect();
        assert!(apply(&mut t, &Update { add_criteria: many, ..Update::default() }, &|_| None, 12).unwrap_err().contains("at most 50"));
        assert_eq!(t.criteria.len(), 2, "a refused update changes nothing");
        assert!(vet_url("javascript:alert(1)").is_err());
        assert!(vet_url("https://example.com/cb?access_token=abc").is_err());
        assert_eq!(vet_url("http://localhost:3000/app").unwrap(), "http://localhost:3000/app");
    }

    #[test]
    fn passed_needs_a_passing_run() {
        let d = tempfile::tempdir().unwrap();
        let mut t = task(d.path());
        let runs = |id: &str| match id {
            "20260101-000000-ok" => Some(info(true, None)),
            "20260101-000001-bad" => Some(info(false, None)),
            _ => None,
        };
        let set = |state, evidence: &[&str], reason: Option<&str>| Update {
            set_criterion: Some(SetCriterion { id: "c1".into(), state, reason: reason.map(str::to_owned), evidence: evidence.iter().map(|s| (*s).to_owned()).collect() }),
            ..Update::default()
        };
        let e = apply(&mut t, &set(CriterionState::Passed, &[], None), &runs, 20).unwrap_err();
        assert!(e.contains("without evidence"), "{e}");
        assert!(apply(&mut t, &set(CriterionState::Passed, &["20260101-000001-bad"], None), &runs, 20).is_err(), "a failed run proves nothing");
        assert!(apply(&mut t, &set(CriterionState::Passed, &["20260101-000009-gone"], None), &runs, 20).is_err());
        assert_eq!(t.criteria[0].state, CriterionState::Unverified);
        apply(&mut t, &set(CriterionState::Passed, &["20260101-000000-ok"], None), &runs, 21).unwrap();
        assert_eq!(t.criteria[0].state, CriterionState::Passed);
        assert_eq!(t.runs, vec!["20260101-000000-ok"], "the evidence run is linked to the task");
        // Evidence is kept when the state changes, and passed stays valid on it.
        apply(&mut t, &set(CriterionState::Failed, &[], None), &runs, 22).unwrap();
        apply(&mut t, &set(CriterionState::Passed, &[], None), &runs, 23).unwrap();
        // accepted_exception needs a reason, not a run.
        assert!(apply(&mut t, &set(CriterionState::AcceptedException, &[], None), &runs, 24).unwrap_err().contains("reason"));
        apply(&mut t, &set(CriterionState::AcceptedException, &[], Some("PM accepted: legacy browser")), &runs, 25).unwrap();
        assert_eq!(t.criteria[0].reason.as_deref(), Some("PM accepted: legacy browser"));
        // Unlinking the run that backed a passed criterion un-verifies it.
        apply(&mut t, &set(CriterionState::Passed, &[], None), &runs, 26).unwrap();
        apply(&mut t, &Update { unlink: Unlink { runs: vec!["20260101-000000-ok".into()], ..Unlink::default() }, ..Update::default() }, &runs, 27).unwrap();
        assert_eq!(t.criteria[0].state, CriterionState::Unverified);
        assert!(t.runs.is_empty());
        assert!(apply(&mut t, &set(CriterionState::Passed, &[], None), &runs, 28).is_err());
        assert!(apply(&mut t, &Update { set_criterion: Some(SetCriterion { id: "c9".into(), state: CriterionState::Failed, reason: None, evidence: vec![] }), ..Update::default() }, &runs, 29).unwrap_err().contains("no criterion c9"));
    }

    #[test]
    fn evidence_currency_in_a_real_repository() {
        let repo = testutil::repo();
        let now = crate::gitstate::snapshot(repo.path()).unwrap();
        let at_head = || info(true, Some(now.clone()));
        assert_eq!(currency(Some(&at_head()), Some(&now), RID), Currency::Current);
        assert_eq!(currency(None, Some(&now), RID), Currency::Deleted);
        assert_eq!(currency(Some(&info(true, None)), Some(&now), RID), Currency::Unknown);
        assert_eq!(currency(Some(&at_head()), None, RID), Currency::Unknown);
        // The run was made on a dirty tree.
        let dirty_run = RunInfo { git: Some(GitState { dirty: true, changed: Some(1), ..now.clone() }), ..at_head() };
        assert_eq!(currency(Some(&dirty_run), Some(&now), RID), Currency::Uncommitted);
        // The working tree changes after the run.
        std::fs::write(repo.path().join("a.txt"), "edited").unwrap();
        let dirty_now = crate::gitstate::snapshot(repo.path()).unwrap();
        assert_eq!(currency(Some(&at_head()), Some(&dirty_now), RID), Currency::Uncommitted);
        // A new commit makes the earlier run stale, even though the tree is clean again.
        testutil::git(repo.path(), &["commit", "-q", "-am", "two"]);
        let after = crate::gitstate::snapshot(repo.path()).unwrap();
        assert!(!after.dirty);
        assert_ne!(after.head, now.head);
        assert_eq!(currency(Some(&at_head()), Some(&after), RID), Currency::Stale);
        let fresh = RunInfo { git: Some(after.clone()), ..at_head() };
        assert_eq!(currency(Some(&fresh), Some(&after), RID), Currency::Current);
    }

    #[test]
    fn the_summary_is_compact_and_lists_what_is_missing() {
        let d = tempfile::tempdir().unwrap();
        let mut t = task(d.path());
        let head = gs("a", false);
        let runs = |id: &str| (id == "20260101-000000-ok").then(|| info(true, Some(gs("a", false))));
        apply(
            &mut t,
            &Update {
                set_criterion: Some(SetCriterion { id: "c1".into(), state: CriterionState::Passed, reason: None, evidence: vec!["20260101-000000-ok".into()] }),
                link_runs: vec!["20260101-000005-pruned".into()],
                add_links: vec![("App".into(), "http://localhost:3000/".into())],
                ..Update::default()
            },
            &runs,
            30,
        )
        .unwrap();
        let s = summarize(&t, &runs, Some(&head));
        assert_eq!(s["status"], "pending");
        assert_eq!(s["criteria"][0]["state"], "passed");
        assert_eq!(s["criteria"][0]["evidence"][0]["evidence"], "current");
        assert_eq!(s["missing"].as_array().unwrap().len(), 1);
        assert_eq!(s["missing"][0]["id"], "c2");
        assert_eq!(s["runs"][1]["gitHead"], "aaaaaaa");
        assert_eq!(s["runs"][0]["evidence"], "deleted");
        assert_eq!(s["git"]["head"], "aaaaaaa");
        assert_eq!(s["baseCommit"], "aaaaaaa");
        assert_eq!(s, summarize(&t, &runs, Some(&head)), "deterministic");
        let moved = gs("b", false);
        assert_eq!(summarize(&t, &runs, Some(&moved))["runs"][1]["evidence"], "stale");
    }

    #[test]
    fn a_report_without_git_still_parses() {
        let mut r = testrun::Report::new("20261104-153012-login".into(), "Login".into(), 1, "abcd".into());
        let mut v = serde_json::to_value(&r).unwrap();
        assert!(v.get("git").is_none(), "absent when unknown");
        let old: testrun::Report = serde_json::from_value(v.clone()).unwrap();
        assert_eq!(old.git, None);
        r.git = Some(gs("c", true));
        v = serde_json::to_value(&r).unwrap();
        assert_eq!(v["git"]["dirty"], true);
        let back: testrun::Report = serde_json::from_value(v).unwrap();
        assert_eq!(back.git, r.git);
        assert_eq!(RunInfo::of(&back).git, r.git);
        let html = crate::report_html::render(&back);
        assert!(html.contains("Commit cccccc"), "{}", &html[..400.min(html.len())]);
        assert!(crate::report_html::render(&old).contains("Commit unknown"));
    }

    fn set(id: &str, state: CriterionState, evidence: &[&str]) -> Update {
        Update { set_criterion: Some(SetCriterion { id: id.into(), state, reason: None, evidence: evidence.iter().map(|s| (*s).to_owned()).collect() }), ..Update::default() }
    }

    #[test]
    fn unlinking_rechecks_the_remaining_evidence() {
        let d = tempfile::tempdir().unwrap();
        let runs = |id: &str| match id {
            "20260101-000000-ok" => Some(info(true, None)),
            "20260101-000001-ok2" => Some(info(true, None)),
            "20260101-000002-bad" => Some(info(false, None)),
            _ => None,
        };
        // Passing + failing evidence: unlinking the passing one reverts it.
        let mut t = task(d.path());
        apply(&mut t, &set("c1", CriterionState::Passed, &["20260101-000000-ok", "20260101-000002-bad"]), &runs, 1).unwrap();
        let unlink_run = |r: &str| Update { unlink: Unlink { runs: vec![r.into()], ..Unlink::default() }, ..Update::default() };
        apply(&mut t, &unlink_run("20260101-000002-bad"), &runs, 2).unwrap();
        assert_eq!(t.criteria[0].state, CriterionState::Passed, "a passing run still backs it");
        apply(&mut t, &set("c1", CriterionState::Passed, &["20260101-000002-bad"]), &runs, 3).unwrap();
        apply(&mut t, &unlink_run("20260101-000000-ok"), &runs, 4).unwrap();
        assert_eq!(t.criteria[0].evidence, vec!["20260101-000002-bad"]);
        assert_eq!(t.criteria[0].state, CriterionState::Unverified, "only a failing run is left");
        // Two passing runs: one is enough.
        let mut t = task(d.path());
        apply(&mut t, &set("c1", CriterionState::Passed, &["20260101-000000-ok", "20260101-000001-ok2"]), &runs, 1).unwrap();
        apply(&mut t, &unlink_run("20260101-000000-ok"), &runs, 2).unwrap();
        assert_eq!(t.criteria[0].state, CriterionState::Passed);
        // Unlinking the test that made the run takes the backing away.
        apply(&mut t, &Update { unlink: Unlink { tests: vec!["login".into()], ..Unlink::default() }, ..Update::default() }, &runs, 3).unwrap();
        assert_eq!(t.criteria[0].state, CriterionState::Unverified);
    }

    #[test]
    fn only_runs_of_this_project_and_a_linked_test_back_passed() {
        let d = tempfile::tempdir().unwrap();
        let mut t = task(d.path());
        let runs = |id: &str| match id {
            "20260101-000000-other-repo" => Some(RunInfo { project_root_id: Some("ffffffffffffffff".into()), ..info(true, None) }),
            "20260101-000001-no-project" => Some(RunInfo { project_root_id: None, ..info(true, None) }),
            "20260101-000002-other-test" => Some(RunInfo { test_id: Some("checkout".into()), ..info(true, None) }),
            "20260101-000003-no-test" => Some(RunInfo { test_id: None, ..info(true, None) }),
            "20260101-000004-good" => Some(info(true, None)),
            _ => None,
        };
        for bad in ["20260101-000000-other-repo", "20260101-000001-no-project", "20260101-000002-other-test", "20260101-000003-no-test"] {
            let e = apply(&mut t, &set("c1", CriterionState::Passed, &[bad]), &runs, 1).unwrap_err();
            assert!(e.contains("linked to the task"), "{bad}: {e}");
        }
        // Linking the test in the same update makes the other test's run count.
        let mut u = set("c1", CriterionState::Passed, &["20260101-000002-other-test"]);
        u.link_tests = vec!["checkout".into()];
        apply(&mut t, &u, &runs, 2).unwrap();
        // Currency never compares across repositories.
        let now = gs("a", false);
        let own = RunInfo { git: Some(now.clone()), ..info(true, None) };
        assert_eq!(currency(Some(&own), Some(&now), RID), Currency::Current);
        let foreign = RunInfo { project_root_id: Some("ffffffffffffffff".into()), ..own.clone() };
        assert_eq!(currency(Some(&foreign), Some(&now), RID), Currency::Unknown, "same head, other repository");
        assert_eq!(currency(Some(&RunInfo { project_root_id: None, ..own }), Some(&now), RID), Currency::Unknown);
    }

    #[test]
    fn verified_and_missing_follow_how_current_the_evidence_is() {
        let d = tempfile::tempdir().unwrap();
        let mut t = task(d.path());
        let old = |id: &str| (id == "20260101-000000-ok").then(|| info(true, Some(gs("a", false))));
        apply(&mut t, &set("c1", CriterionState::Passed, &["20260101-000000-ok"]), &old, 1).unwrap();
        let s = summarize(&t, &old, Some(&gs("a", false)));
        assert_eq!(s["criteria"][0]["verified"], "current");
        assert_eq!(s["criteria"][1]["verified"], "none");
        assert_eq!(s["missing"].as_array().unwrap().len(), 1, "only c2");
        assert_eq!(brief(&t, &old, Some(&gs("a", false)))["criteria"], json!({"passed": 1, "total": 2}));
        // The code moved on: still `passed`, but outdated, missing, and not counted.
        let moved = Some(gs("b", false));
        let s = summarize(&t, &old, moved.as_ref());
        assert_eq!(s["criteria"][0]["state"], "passed");
        assert_eq!(s["criteria"][0]["verified"], "outdated");
        assert_eq!(s["missing"][0]["id"], "c1");
        assert_eq!(s["missing"][0]["reason"], "evidence not current");
        assert_eq!(brief(&t, &old, moved.as_ref())["criteria"]["passed"], 0);
        // A dirty tree is not current either.
        assert_eq!(summarize(&t, &old, Some(&gs("a", true)))["criteria"][0]["verified"], "outdated");
        // The run was pruned: no backing evidence left.
        assert_eq!(summarize(&t, &|_: &str| None, Some(&gs("a", false)))["criteria"][0]["verified"], "none");
    }

    #[test]
    fn input_limits() {
        // Link fragments are checked like query strings.
        assert!(vet_url("https://example.com/cb#access_token=abc").is_err());
        assert!(vet_url("https://example.com/cb#state=x&id_token=abc").is_err());
        assert!(vet_url("https://example.com/docs#section-2").is_ok());
        // Criterion ids.
        for ok in ["c1", "c12", "c999"] {
            assert!(valid_criterion_id(ok), "{ok}");
        }
        for bad in ["", "c", "c0x", "c1000", "C1", "1", "c-1", "c1 ", "../c1"] {
            assert!(!valid_criterion_id(bad), "{bad}");
        }
        let d = tempfile::tempdir().unwrap();
        let mut t = task(d.path());
        assert!(apply(&mut t, &set("../etc", CriterionState::Failed, &[]), &|_| None, 1).is_err());
        // List items are capped.
        let args = json!({ "ids": ["x".repeat(129)], "text": ["y".repeat(300)] });
        let args = args.as_object().unwrap();
        assert!(str_list(args, "ids", 5).unwrap_err().contains("longer than 128"));
        assert_eq!(str_list_of(args, "text", 5, MAX_CRITERION).unwrap()[0].len(), 300);
        // Too many evidence runs is an error, not a silent cut.
        let many: Vec<String> = (0..MAX_EVIDENCE + 1).map(|i| format!("20260101-0000{i:02}-r")).collect();
        let refs: Vec<&str> = many.iter().map(String::as_str).collect();
        let e = apply(&mut t, &set("c1", CriterionState::Failed, &refs), &|_| None, 2).unwrap_err();
        assert!(e.contains("at most 10"), "{e}");
        assert!(t.criteria[0].evidence.is_empty());
    }

    #[test]
    fn ids_are_valid_saved_ids() {
        for title in ["Fix login", "ÑANDÚ ñoño 🚀", "", &"long ".repeat(50)] {
            assert!(saved::valid_id(&new_id(title)), "{title}");
        }
    }
}
