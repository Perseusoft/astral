//! Run history of saved API requests (#173, D3).
//!
//! Every run that finishes is stored on this machine only, never in the repo:
//!
//! - `<data_dir>/astral/request-runs/<runId>/run.json` (folder 0700, file
//!   0600): a [`StoredRun`], the run's [`RunOutcome`] plus who/when/where;
//! - `<data_dir>/astral/request-history.jsonl` (0600): one small line per
//!   run, so a request's history is one file read.
//!
//! The newest `keep` runs are kept (default [`DEFAULT_KEEP`], the
//! `requestRunsKeep` setting); older folders and their index lines go.
//!
//! The outcome is already free of secrets. Defense in depth: before it is
//! written, every string (and key) is scrubbed again with the run's literal
//! secrets, and a store that would still hold one is refused. A run id is a
//! test-run id (`YYYYMMDD-HHMMSS-slug`) so [`crate::testrun`]'s helpers apply.

use std::fmt::Write as _;
use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use super::exec::RunOutcome;
use super::model::SavedRequest;
use crate::gitstate::GitState;
use crate::testrun::{self, MIN_SCRUB_CHARS};

/// Runs kept when the setting is not given.
pub const DEFAULT_KEEP: usize = 200;
/// The `requestRunsKeep` values honoured.
pub const KEEP_RANGE: std::ops::RangeInclusive<usize> = 10..=2000;
pub const RUNS_DIR: &str = "request-runs";
pub const HISTORY_FILE: &str = "request-history.jsonl";
pub const RUN_FILE: &str = "run.json";
/// Most entries a history query returns.
pub const MAX_LIMIT: usize = 200;
/// A `run.json` larger than this is not read back.
const MAX_RUN_BYTES: u64 = 8 * 1024 * 1024;

/// Appends, prunes and rewrites of this process, one at a time.
static LOCK: Mutex<()> = Mutex::new(());

/// `requestRunsKeep` clamped to [`KEEP_RANGE`].
#[must_use]
pub fn clamp_keep(n: u32) -> usize {
    (n as usize).clamp(*KEEP_RANGE.start(), *KEEP_RANGE.end())
}

/// `<astral_dir>/request-runs`, `astral_dir` being `<data_dir>/astral`.
#[must_use]
pub fn runs_root(astral_dir: &Path) -> PathBuf {
    astral_dir.join(RUNS_DIR)
}

/// The index next to the runs folder.
#[must_use]
pub fn history_path(runs_root: &Path) -> PathBuf {
    runs_root.parent().unwrap_or(runs_root).join(HISTORY_FILE)
}

/// Who a run belongs to and where it ran.
#[derive(Debug, Clone, Default)]
pub struct RunMeta<'a> {
    /// The saved request's id (`orders/create-order`); `None` for a run of a request that was not saved.
    pub request_id: Option<&'a str>,
    /// The saved request as written (variables unresolved): the Replay curl
    /// is built from it, never from the resolved one.
    pub template: Option<&'a SavedRequest>,
    /// The project folder, for the git commit.
    pub project_root: Option<&'a Path>,
    /// When the run started, epoch ms.
    pub at: i64,
    /// The scenario that was run (#212); `None` is the request itself.
    pub scenario: Option<&'a str>,
}

/// What `run.json` holds.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredRun {
    pub version: u32,
    pub run_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub request_id: Option<String>,
    /// The canonical root of the project the run was made in: an evidence
    /// export goes only there.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project: Option<String>,
    /// The request's name (untrusted text from a file).
    pub name: String,
    /// `Perseusoft/astral#173`, from the saved request.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ticket: Option<String>,
    /// The scenario that was run, when not the request itself (#212).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scenario: Option<String>,
    /// When it started, epoch ms (UTC).
    pub at: i64,
    pub astral_version: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub git: Option<GitState>,
    pub passed: bool,
    /// [`RunOutcome::headline`].
    pub headline: String,
    /// [`RunOutcome::repeat_line`].
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub repeat_line: Option<String>,
    /// `curl` of the saved request with its `{{variables}}` unresolved.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub curl: Option<String>,
    /// The [`RunOutcome`], as JSON.
    pub outcome: Value,
}

/// One line of the index.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    pub run_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub request_id: Option<String>,
    /// The canonical root of the project the run was made in.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project: Option<String>,
    pub name: String,
    /// The scenario that was run, when not the request itself (#212).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scenario: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub env: Option<String>,
    pub at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<u16>,
    /// Median ms.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ms: Option<f64>,
    pub passed: bool,
    /// How many repeats ran.
    pub repeats: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub git_head: Option<String>,
}

// ── scrubbing ────────────────────────────────────────────────────────────────

fn scrub_value(v: &Value, secrets: &[String]) -> Value {
    match v {
        Value::String(s) => Value::String(testrun::scrub(s, secrets)),
        Value::Array(a) => Value::Array(a.iter().map(|x| scrub_value(x, secrets)).collect()),
        Value::Object(m) => Value::Object(m.iter().map(|(k, x)| (testrun::scrub(k, secrets), scrub_value(x, secrets))).collect::<Map<_, _>>()),
        other => other.clone(),
    }
}

/// Does `text` still hold one of `secrets`?
pub(crate) fn holds_secret(text: &str, secrets: &[String]) -> bool {
    secrets.iter().any(|s| s.chars().count() >= MIN_SCRUB_CHARS && text.contains(s.as_str()))
}

// ── the Replay curl ──────────────────────────────────────────────────────────

fn sh(s: &str) -> String {
    format!("'{}'", s.replace('\'', "'\\''"))
}

/// Percent-encode a query or form part, leaving `{{variables}}` readable.
fn enc(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~' | b'{' | b'}' | b'$') {
            out.push(b as char);
        } else {
            let _ = write!(out, "%{b:02X}");
        }
    }
    out
}

/// A `curl` for the saved request, built from the template: variables stay as
/// `{{name}}`. A header, query value or body that holds a literal which looks
/// like a credential is replaced by `[redacted]` / left out: the Replay must
/// never carry a secret, not even one somebody typed into the file.
#[must_use]
pub fn curl_for(req: &SavedRequest) -> String {
    use super::model::Body;
    let lits = req.secret_literals();
    let hidden = |what: &str, k: &str| lits.iter().any(|l| l == &format!("{what} {k}"));
    let mut url = req.url.clone();
    if !req.query.is_empty() {
        let q: Vec<String> = req.query.iter().map(|(k, v)| format!("{}={}", enc(k), if hidden("query", k) { "[redacted]".to_owned() } else { enc(v) })).collect();
        url.push(if url.contains('?') { '&' } else { '?' });
        url.push_str(&q.join("&"));
    }
    let mut parts = vec![format!("curl -X {} {}", req.method, sh(&url))];
    for (k, v) in &req.headers {
        let v = if hidden("header", k) { "[redacted]" } else { v.as_str() };
        parts.push(format!("-H {}", sh(&format!("{k}: {v}"))));
    }
    let has_ct = req.headers.contains_key("content-type");
    let body_hidden = lits.iter().any(|l| l.starts_with("body"));
    let note = "[body left out: it holds a literal that looks like a credential]";
    match &req.body {
        Body::None => {}
        Body::Json { json } => {
            if !has_ct {
                parts.push(format!("-H {}", sh("content-type: application/json")));
            }
            parts.push(format!("-d {}", sh(&if body_hidden { note.to_owned() } else { json.to_string() })));
        }
        Body::Text { text, content_type } => {
            if let (false, Some(ct)) = (has_ct, content_type) {
                parts.push(format!("-H {}", sh(&format!("content-type: {ct}"))));
            }
            parts.push(format!("-d {}", sh(&if body_hidden { note.to_owned() } else { text.clone() })));
        }
        Body::Form { form } => {
            let f: Vec<String> = form.iter().map(|(k, v)| format!("{}={}", enc(k), enc(v))).collect();
            parts.push(format!("-d {}", sh(&if body_hidden { note.to_owned() } else { f.join("&") })));
        }
    }
    let mut out = parts.join(" \\\n  ");
    if out.len() > 8 * 1024 {
        out.truncate(out.floor_char_boundary(8 * 1024));
        out.push_str("\n# … (cut)");
    }
    out
}

// ── record ───────────────────────────────────────────────────────────────────

/// Store a finished run and index it; prune to the newest `keep`.
///
/// `secrets` are the run's literal secret values (an optional second line of
/// defense: [`RunOutcome`] has none). Blocking (disk, and `git` for the
/// commit when `meta.project_root` is set): call it from `spawn_blocking`.
///
/// # Errors
///
/// The run folder cannot be written, or the record would still hold a secret
/// after scrubbing (nothing is kept then). Messages carry no secret.
pub fn record(runs_root: &Path, meta: &RunMeta<'_>, outcome: &RunOutcome, secrets: &[String], keep: usize) -> Result<StoredRun, String> {
    let name = meta.template.map(|t| t.name.clone()).or_else(|| meta.request_id.map(str::to_owned)).unwrap_or_else(|| "Ad-hoc request".into());
    let slug_src = meta.request_id.unwrap_or("adhoc").replace('/', "-");
    let git = meta.project_root.and_then(crate::gitstate::snapshot);
    let outcome_json = serde_json::to_value(outcome).map_err(|e| format!("could not store the run: {e}"))?;
    let mut run = StoredRun {
        version: 1,
        run_id: String::new(),
        request_id: meta.request_id.map(str::to_owned),
        project: meta.project_root.map(canonical),
        name,
        ticket: meta.template.and_then(|t| t.ticket.clone()),
        scenario: meta.scenario.map(str::to_owned),
        at: meta.at,
        astral_version: env!("CARGO_PKG_VERSION").to_owned(),
        git,
        passed: outcome.passed(),
        headline: outcome.headline(),
        repeat_line: outcome.repeat_line(),
        curl: meta.template.map(curl_for),
        outcome: outcome_json,
    };
    let _g = LOCK.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let (id, dir) = testrun::create_run_dir(runs_root, meta.at, &slug_src).map_err(|e| format!("could not create the run folder: {e}"))?;
    run.run_id.clone_from(&id);
    let result = write_run(&dir, &run, secrets).and_then(|stored| {
        append(&history_path(runs_root), &entry_of(&stored)).map_err(|e| format!("could not write the history: {e}"))?;
        Ok(stored)
    });
    let stored = match result {
        Ok(s) => s,
        Err(e) => {
            let _ = std::fs::remove_dir_all(&dir);
            return Err(e);
        }
    };
    let removed = testrun::prune(runs_root, keep.clamp(1, *KEEP_RANGE.end()), Some(&id));
    if !removed.is_empty() {
        let _ = drop_entries(&history_path(runs_root), &removed);
    }
    Ok(stored)
}

/// Scrub and write `run.json`; returns what was written.
fn write_run(dir: &Path, run: &StoredRun, secrets: &[String]) -> Result<StoredRun, String> {
    let raw = serde_json::to_value(run).map_err(|e| e.to_string())?;
    let clean = scrub_value(&raw, secrets);
    let text = serde_json::to_string_pretty(&clean).map_err(|e| e.to_string())?;
    if holds_secret(&text, secrets) {
        return Err("refusing to store the run: it would still hold a secret value".into());
    }
    let stored: StoredRun = serde_json::from_value(clean).map_err(|e| e.to_string())?;
    testrun::write_private(&dir.join(RUN_FILE), text.as_bytes()).map_err(|e| format!("could not write {RUN_FILE}: {e}"))?;
    Ok(stored)
}

fn entry_of(r: &StoredRun) -> HistoryEntry {
    let o = &r.outcome;
    HistoryEntry {
        run_id: r.run_id.clone(),
        request_id: r.request_id.clone(),
        project: r.project.clone(),
        name: r.name.clone(),
        scenario: r.scenario.clone(),
        env: o.get("env").and_then(Value::as_str).map(str::to_owned),
        at: r.at,
        status: o.pointer("/response/status").and_then(Value::as_u64).and_then(|s| u16::try_from(s).ok()),
        ms: o.pointer("/stats/stats/median").and_then(Value::as_f64),
        passed: r.passed,
        repeats: o.get("samples").and_then(Value::as_array).map_or(0, Vec::len),
        git_head: r.git.as_ref().and_then(|g| g.head.clone()),
    }
}

// ── index ────────────────────────────────────────────────────────────────────

fn append(path: &Path, entry: &HistoryEntry) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let mut line = serde_json::to_vec(entry).map_err(std::io::Error::other)?;
    line.push(b'\n');
    let mut opts = std::fs::OpenOptions::new();
    opts.create(true).append(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut f = opts.open(path)?;
    f.write_all(&line)?;
    f.flush()
}

/// Every readable entry, oldest first. Bad lines are skipped.
#[must_use]
pub fn read_all(path: &Path) -> Vec<HistoryEntry> {
    let Ok(text) = std::fs::read_to_string(path) else { return Vec::new() };
    text.lines().filter(|l| !l.trim().is_empty()).filter_map(|l| serde_json::from_str(l).ok()).collect()
}

fn drop_entries(path: &Path, run_ids: &[String]) -> std::io::Result<()> {
    let mut out = Vec::new();
    for e in read_all(path).iter().filter(|e| !run_ids.contains(&e.run_id)) {
        out.extend(serde_json::to_vec(e).map_err(std::io::Error::other)?);
        out.push(b'\n');
    }
    testrun::write_private(path, &out)
}

/// The canonical form of a project root, as a run stores it.
#[must_use]
pub fn canonical(root: &Path) -> String {
    std::fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf()).display().to_string()
}

/// Is `root` the project a run was made in? A run that records none (made
/// before it was kept) belongs to no project.
#[must_use]
pub fn in_project(project: Option<&str>, root: &Path) -> bool {
    project.is_some_and(|p| p == canonical(root))
}

/// [`query`], keeping only the runs made in one of `roots`.
#[must_use]
pub fn query_in(runs_root: &Path, request_id: Option<&str>, limit: usize, roots: &[PathBuf]) -> Vec<HistoryEntry> {
    let canon: Vec<String> = roots.iter().map(|r| canonical(r)).collect();
    let mut v: Vec<HistoryEntry> = read_all(&history_path(runs_root))
        .into_iter()
        .filter(|e| e.project.as_ref().is_some_and(|p| canon.contains(p)))
        .filter(|e| request_id.is_none_or(|id| e.request_id.as_deref() == Some(id)))
        .filter(|e| runs_root.join(&e.run_id).join(RUN_FILE).is_file())
        .collect();
    v.sort_by(|a, b| b.at.cmp(&a.at).then_with(|| b.run_id.cmp(&a.run_id)));
    v.truncate(limit.clamp(1, MAX_LIMIT));
    v
}

/// The newest `limit` (1..=[`MAX_LIMIT`]) runs, newest first, of one saved
/// request when `request_id` is given (all of them otherwise). Entries whose
/// run folder is gone are left out.
#[must_use]
pub fn query(runs_root: &Path, request_id: Option<&str>, limit: usize) -> Vec<HistoryEntry> {
    let mut v: Vec<HistoryEntry> = read_all(&history_path(runs_root))
        .into_iter()
        .filter(|e| request_id.is_none_or(|id| e.request_id.as_deref() == Some(id)))
        .filter(|e| runs_root.join(&e.run_id).join(RUN_FILE).is_file())
        .collect();
    v.sort_by(|a, b| b.at.cmp(&a.at).then_with(|| b.run_id.cmp(&a.run_id)));
    v.truncate(limit.clamp(1, MAX_LIMIT));
    v
}

/// `20261203-141200-create-order  PASS  201  121 ms  local  orders/create-order`
#[must_use]
pub fn line(e: &HistoryEntry) -> String {
    let status = e.status.map_or_else(|| "---".to_owned(), |s| s.to_string());
    let ms = e.ms.map_or_else(|| "-".to_owned(), |m| format!("{m:.0} ms"));
    format!(
        "{}  {}  {status}  {ms}  {}  {}",
        e.run_id,
        if e.passed { "PASS" } else { "FAIL" },
        e.env.as_deref().unwrap_or("-"),
        e.request_id.as_deref().unwrap_or(&e.name)
    ) + &e.scenario.as_deref().map(|s| format!(" [{s}]")).unwrap_or_default()
}

/// Read one run back.
///
/// # Errors
///
/// Not a run id, no such run, a symlink where a plain file or folder should be, too large, or unreadable.
pub fn read_run(runs_root: &Path, run_id: &str) -> Result<StoredRun, String> {
    if !testrun::valid_run_id(run_id) {
        return Err("not a request run id".into());
    }
    let dir = runs_root.join(run_id);
    let dm = std::fs::symlink_metadata(&dir).map_err(|_| format!("no request run {run_id}"))?;
    if !dm.is_dir() {
        return Err(format!("{run_id} is not a run folder"));
    }
    let file = dir.join(RUN_FILE);
    let fm = std::fs::symlink_metadata(&file).map_err(|_| format!("run {run_id} has no {RUN_FILE}"))?;
    if !fm.is_file() || fm.len() > MAX_RUN_BYTES {
        return Err(format!("{RUN_FILE} of {run_id} is not a readable run file"));
    }
    let text = std::fs::read_to_string(&file).map_err(|e| format!("could not read {RUN_FILE}: {e}"))?;
    serde_json::from_str(&text).map_err(|e| format!("{RUN_FILE} of {run_id} is not valid: {e}"))
}

#[cfg(test)]
pub(crate) mod fixture {
    use super::super::exec::{RunOutcome, SampleOutcome, ShownRequest, ShownResponse, ShownTimings};
    use super::super::expect::ExpectResult;
    use super::super::model::{SavedRequest, Transport};
    use super::super::stats::{RunStats, Sample};

    /// A fake credential used only by tests.
    pub const SEED: &str = "Zq7-fake-seed-value-4471";

    pub fn template() -> SavedRequest {
        SavedRequest::parse(
            r#"{ "version": 1, "name": "Create order", "ticket": "Perseusoft/astral#173",
              "method": "POST", "url": "{{baseUrl}}/api/orders", "query": { "dryRun": "true" },
              "headers": { "authorization": "Bearer {{apiToken}}", "content-type": "application/json" },
              "body": { "type": "json", "json": { "sku": "{{sku}}", "qty": 2 } },
              "expect": { "status": 201 } }"#,
        )
        .unwrap()
    }

    pub fn outcome(body: &str) -> RunOutcome {
        let samples: Vec<Sample> = [190.0, 98.0, 102.0].iter().map(|ms| Sample { ms: *ms, ok: true }).collect();
        let timings = ShownTimings { dns_ms: Some(1.0), ttfb_ms: Some(96.0), download_ms: Some(1.5), total_ms: 98.5 };
        RunOutcome {
            request: ShownRequest {
                method: "POST".into(),
                url: "http://127.0.0.1:4565/api/orders?dryRun=true".into(),
                path: "/api/orders".into(),
                headers: vec![("authorization".into(), "Bearer ••••••".into()), ("content-type".into(), "application/json".into())],
                body: Some(r#"{"sku":"A-1","qty":2}"#.into()),
            },
            env: Some("local".into()),
            transport: Transport::Direct,
            target: "local".into(),
            secret_vars: vec!["apiToken".into()],
            samples: samples.iter().map(|s| SampleOutcome { ms: s.ms, status: Some(201), ok: s.ok, error: None, timings }).collect(),
            response: Some(ShownResponse {
                status: 201,
                headers: vec![("content-type".into(), "application/json".into()), ("x-note".into(), "a|b".into())],
                body: Some(body.to_owned()),
                binary: false,
                truncated: false,
                size: body.len(),
                redirected: false,
                location: None,
                remote_ip: Some("127.0.0.1".into()),
            }),
            timings: Some(timings),
            stats: RunStats::of(&samples),
            expects: vec![
                ExpectResult { check: "status 201".into(), pass: true, detail: "got 201".into() },
                ExpectResult { check: "maxMs 50".into(), pass: false, detail: "median 102 ms > 50 ms".into() },
            ],
            error: None,
            confirmed: false,
            notes: vec!["first repeat was cold".into()],
        }
    }
}

#[cfg(test)]
mod tests {
    use super::fixture::{outcome, template, SEED};
    use super::*;

    const T0: i64 = 1_796_307_120_000; // 2026-12-03 14:12:00 UTC

    fn meta<'a>(t: &'a SavedRequest, id: &'a str, at: i64) -> RunMeta<'a> {
        RunMeta { request_id: Some(id), template: Some(t), project_root: None, at, scenario: None }
    }

    #[test]
    fn history_lists_only_runs_of_the_callers_projects() {
        let d = tempfile::tempdir().unwrap();
        let root = runs_root(d.path());
        let (a, b) = (d.path().join("a"), d.path().join("b"));
        std::fs::create_dir_all(&a).unwrap();
        std::fs::create_dir_all(&b).unwrap();
        let t = template();
        let rec = |p: Option<&Path>, at: i64| {
            let m = RunMeta { request_id: Some("ping"), template: Some(&t), project_root: p, at, scenario: None };
            record(&root, &m, &outcome("{}"), &[], DEFAULT_KEEP).unwrap()
        };
        let ra = rec(Some(&a), T0);
        rec(Some(&b), T0 + 1000);
        rec(None, T0 + 2000);
        assert_eq!(ra.project.as_deref(), Some(canonical(&a).as_str()));
        let seen = query_in(&root, Some("ping"), 10, &[a.clone()]);
        assert_eq!(seen.len(), 1);
        assert_eq!(seen[0].run_id, ra.run_id);
        assert_eq!(query_in(&root, None, 10, &[a, b]).len(), 2, "a run with no project is in nobody's history");
        assert!(query_in(&root, None, 10, &[]).is_empty());
    }

    #[test]
    fn a_run_records_its_scenario_and_old_history_files_still_load() {
        let d = tempfile::tempdir().unwrap();
        let root = runs_root(d.path());
        let t = template();
        let m = RunMeta { scenario: Some("Empty cart"), ..meta(&t, "orders/create-order", T0) };
        let run = record(&root, &m, &outcome("{}"), &[], DEFAULT_KEEP).unwrap();
        assert_eq!(run.scenario.as_deref(), Some("Empty cart"));
        let entries = query(&root, Some("orders/create-order"), 5);
        assert_eq!(entries[0].scenario.as_deref(), Some("Empty cart"));
        assert!(line(&entries[0]).ends_with("[Empty cart]"));
        assert_eq!(read_run(&root, &run.run_id).unwrap().scenario.as_deref(), Some("Empty cart"));
        // A run of the request itself writes no `scenario` key; a line from before scenarios existed loads.
        let plain = record(&root, &meta(&t, "ping", T0 + 5000), &outcome("{}"), &[], DEFAULT_KEEP).unwrap();
        assert!(plain.scenario.is_none());
        assert!(!serde_json::to_string(&entry_of(&plain)).unwrap().contains("scenario"));
        let old = r#"{"runId":"20261203-141200-ping","requestId":"ping","name":"Ping","at":1,"passed":true,"repeats":1}"#;
        assert!(serde_json::from_str::<HistoryEntry>(old).unwrap().scenario.is_none());
    }

    #[test]
    fn records_a_private_run_and_an_index_line() {
        let d = tempfile::tempdir().unwrap();
        let root = runs_root(d.path());
        let t = template();
        let run = record(&root, &meta(&t, "orders/create-order", T0), &outcome(r#"{"id":"o1"}"#), &[], DEFAULT_KEEP).unwrap();
        assert_eq!(run.run_id, "20261203-141200-orders-create-order");
        assert_eq!(run.ticket.as_deref(), Some("Perseusoft/astral#173"));
        assert_eq!(run.astral_version, env!("CARGO_PKG_VERSION"));
        assert!(run.curl.as_deref().unwrap().contains("Bearer {{apiToken}}"));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = |p: &Path| std::fs::metadata(p).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode(&root.join(&run.run_id).join(RUN_FILE)), 0o600);
            assert_eq!(mode(&root.join(&run.run_id)), 0o700);
            assert_eq!(mode(&history_path(&root)), 0o600);
        }
        assert_eq!(read_run(&root, &run.run_id).unwrap(), run);
        let q = query(&root, Some("orders/create-order"), 10);
        assert_eq!(q.len(), 1);
        assert_eq!((q[0].status, q[0].repeats, q[0].passed), (Some(201), 3, false));
        assert!(line(&q[0]).contains("FAIL  201  "), "{}", line(&q[0]));
    }

    #[test]
    fn a_seeded_secret_is_in_no_file_even_if_it_leaked_into_the_outcome() {
        let d = tempfile::tempdir().unwrap();
        let root = runs_root(d.path());
        let mut t = template();
        // Somebody typed the secret into the saved file as well.
        t.headers.insert("x-api-key".into(), SEED.into());
        let mut o = outcome(&format!(r#"{{"echo":"{SEED}"}}"#));
        o.request.url = format!("http://127.0.0.1/x?k={SEED}");
        o.notes.push(format!("saw {SEED}"));
        let secrets = vec![SEED.to_owned()];
        let run = record(&root, &meta(&t, "orders/create-order", T0), &o, &secrets, DEFAULT_KEEP).unwrap();
        let on_disk = std::fs::read_to_string(root.join(&run.run_id).join(RUN_FILE)).unwrap();
        assert!(!on_disk.contains(SEED), "run.json");
        assert!(on_disk.contains(crate::testrun::MASK));
        assert!(!run.curl.as_deref().unwrap().contains(SEED), "curl");
        assert!(run.curl.as_deref().unwrap().contains("x-api-key: [redacted]"));
        assert!(!std::fs::read_to_string(history_path(&root)).unwrap().contains(SEED));
    }

    #[test]
    fn keep_trims_the_oldest_runs_and_their_index_lines() {
        let d = tempfile::tempdir().unwrap();
        let root = runs_root(d.path());
        let t = template();
        let ids: Vec<String> = (0..5).map(|i| record(&root, &meta(&t, "orders/create-order", T0 + i * 1000), &outcome("{}"), &[], 3).unwrap().run_id).collect();
        let dirs = |r: &Path| std::fs::read_dir(r).unwrap().filter_map(Result::ok).filter(|e| e.path().is_dir()).count();
        assert_eq!(dirs(&root), 3);
        assert!(!root.join(&ids[0]).exists() && !root.join(&ids[1]).exists());
        assert!(root.join(&ids[4]).exists());
        let idx = read_all(&history_path(&root));
        assert_eq!(idx.iter().map(|e| e.run_id.clone()).collect::<Vec<_>>(), ids[2..]);
    }

    #[test]
    fn query_filters_by_request_newest_first_and_limits() {
        let d = tempfile::tempdir().unwrap();
        let root = runs_root(d.path());
        let t = template();
        for i in 0..4 {
            record(&root, &meta(&t, "orders/create-order", T0 + i * 1000), &outcome("{}"), &[], DEFAULT_KEEP).unwrap();
        }
        record(&root, &meta(&t, "orders/list", T0 + 9000), &outcome("{}"), &[], DEFAULT_KEEP).unwrap();
        let q = query(&root, Some("orders/create-order"), 2);
        assert_eq!(q.len(), 2);
        assert!(q[0].at > q[1].at);
        assert_eq!(query(&root, None, 100).len(), 5);
        assert_eq!(query(&root, Some("nope"), 10).len(), 0);
        assert_eq!(query(&root, None, 0).len(), 1, "limit is at least 1");
    }

    #[test]
    fn a_run_without_a_saved_request_has_no_curl_and_an_adhoc_id() {
        let d = tempfile::tempdir().unwrap();
        let root = runs_root(d.path());
        let m = RunMeta { at: T0, ..RunMeta::default() };
        let run = record(&root, &m, &outcome("{}"), &[], DEFAULT_KEEP).unwrap();
        assert!(run.run_id.ends_with("-adhoc") && run.curl.is_none() && run.request_id.is_none());
    }

    #[test]
    fn read_run_refuses_bad_ids_and_links() {
        let d = tempfile::tempdir().unwrap();
        let root = runs_root(d.path());
        for bad in ["..", "../x", "/etc/passwd", "", "20261203-141200-../../x"] {
            assert!(read_run(&root, bad).is_err(), "{bad}");
        }
        #[cfg(unix)]
        {
            let t = template();
            let run = record(&root, &meta(&t, "a", T0), &outcome("{}"), &[], DEFAULT_KEEP).unwrap();
            let f = root.join(&run.run_id).join(RUN_FILE);
            let real = d.path().join("real.json");
            std::fs::rename(&f, &real).unwrap();
            std::os::unix::fs::symlink(&real, &f).unwrap();
            assert!(read_run(&root, &run.run_id).is_err());
        }
    }

    #[test]
    fn curl_keeps_variables_and_hides_literals() {
        let t = template();
        let c = curl_for(&t);
        assert!(c.starts_with("curl -X POST '{{baseUrl}}/api/orders?dryRun=true'"), "{c}");
        assert!(c.contains("-H 'authorization: Bearer {{apiToken}}'") && c.contains(r#"-d '{"qty":2,"sku":"{{sku}}"}'"#), "{c}");
        let mut lit = t;
        lit.body = super::super::model::Body::Json { json: serde_json::json!({ "password": SEED }) };
        let c = curl_for(&lit);
        assert!(!c.contains(SEED) && c.contains("body left out"), "{c}");
    }

    #[test]
    fn clamp_keep_stays_in_range() {
        assert_eq!((clamp_keep(0), clamp_keep(200), clamp_keep(1_000_000)), (10, 200, 2000));
    }
}
