//! Saved tests at work (#32): which projects a session (or the user) may
//! use, the `test_*` / `astral_project_info` MCP tools, replaying a saved
//! test (from an agent's `test_run` or the user's ▶ in Astral), and the
//! controls of a replay (slow motion, pause, step, stop) with its live
//! events.
//!
//! Storage is `saved.rs`; config, secrets and roots are `project.rs`; what
//! a replay records is `testexec.rs` (the same `astral.test` machinery as
//! any `run_script`).

use std::collections::VecDeque;
use std::fmt::Write as _;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Map, Value};

use crate::approvals::ReadOnlyTrust;
use crate::capture::clean_text;
use crate::policy::{self, Settings, ToolGroup};
use crate::project::{self, env_from_url, EnvConfig, ProjectConfig};
use crate::saved::{self, Author, Meta, SavedTest, TestBrief};
use crate::server::{arg_bool, arg_str, arg_u64, now_ms, require, Handler, Host, McpServer, Out, ToolOut};
use crate::testrun::{self, RecordMode};

/// Delay before each action of a run started from Astral's Tests panel.
pub const UI_SLOW_MO_MS: u64 = 600;
pub const MAX_SLOW_MO_MS: u64 = 5000;
/// A run from the panel may be paused for a long time; Stop ends it sooner.
pub const UI_TIMEOUT: Duration = Duration::from_mins(30);
pub const RUN_TIMEOUT_MS: u64 = 120_000;
pub const MAX_RUN_TIMEOUT_MS: u64 = 600_000;
const STOPPED: &str = "stopped by the user";

// ── The project of a run ─────────────────────────────────────────────────────

/// What a script may know of its project: env and credential names.
/// Secret values are resolved only when typed (`testexec.rs`).
#[derive(Debug, Clone)]
pub struct ProjectCtx {
    /// `None` for a temporary test with only a base URL.
    pub root: Option<PathBuf>,
    pub config: ProjectConfig,
    pub env: Option<EnvConfig>,
}

impl ProjectCtx {
    /// The sandbox's `astral.env()` / `astral.credential()` data.
    #[must_use]
    pub fn context_json(&self) -> Value {
        let creds: Map<String, Value> = self
            .config
            .credentials
            .values()
            .map(|c| {
                let mut o = Map::new();
                o.insert("name".into(), json!(c.name));
                if let Some(u) = &c.username {
                    o.insert("username".into(), json!(u));
                }
                o.insert("fields".into(), json!(c.field_names()));
                (c.name.clone(), Value::Object(o))
            })
            .collect();
        json!({
            "env": self.env.as_ref().map(|e| json!({ "name": e.name, "baseUrl": e.base_url.as_str() })),
            "credentials": creds,
        })
    }
}

/// A run that replays a saved test.
#[derive(Clone)]
pub(crate) struct SavedCtx {
    pub(crate) test_id: String,
    pub(crate) ticket: Option<String>,
    pub(crate) env_name: Option<String>,
    /// The record mode the user or agent asked for, over the script's own.
    pub(crate) record: Option<RecordMode>,
    pub(crate) control: Arc<RunControl>,
    /// The collection run this replay is part of (#36).
    pub(crate) collection_run: Option<String>,
    /// The viewport this replay runs at, as the host applied it (#39).
    pub(crate) viewport: Option<crate::layout::ViewportRun>,
    /// Check the layout once the test's steps pass (#39).
    pub(crate) layout_check: bool,
    /// The language of this replay's guide: its texts from the test's
    /// `<id>.guide.json`.
    pub(crate) guide_plan: Option<Arc<crate::guide_i18n::LangPlan>>,
    /// The language asked for, also the browser's locale.
    pub(crate) lang: Option<crate::guide::Lang>,
    /// Said in the report when the engine could not apply the locale.
    pub(crate) locale_note: Option<String>,
    /// The protection this run keeps while it navigates (#115).
    pub(crate) nav_guard: Option<Arc<NavGuard>>,
}

/// What a replay needs to re-apply the protected-env rule to the page it is
/// on, before each acting call and after each navigation (#115): a redirect,
/// the test's own `astral.navigate` or a concurrent navigation can leave the
/// origin `prepare` checked. The first refusal is kept: a script that
/// swallows the error is refused again at every later acting call.
pub(crate) struct NavGuard {
    cfg: ProjectConfig,
    test_id: String,
    read_only: bool,
    claim: project::ReadOnlyClaim,
    refused: std::sync::Mutex<Option<String>>,
}

impl NavGuard {
    /// The refusal already issued to this run, if any.
    pub(crate) fn sticky(&self) -> Option<String> {
        self.refused.lock().ok().and_then(|g| g.clone())
    }

    /// Is `url` on a protected origin of this project?
    pub(crate) fn protects(&self, url: &str) -> bool {
        url_is_protected(&self.cfg, url)
    }

    /// Re-check `url` (the tab's current one, or a destination) for this run.
    /// A refusal is remembered.
    pub(crate) fn check(&self, url: &str, sv: &SavedCtx, destination: bool) -> Result<(), String> {
        let names = sv.lang.zip(sv.guide_plan.as_deref()).map(|(l, p)| (p, l));
        let refuse = |m: String| {
            if let Ok(mut g) = self.refused.lock() {
                g.get_or_insert_with(|| m.clone());
            }
            m
        };
        if destination {
            // The URL the way the tool will open it (a bare host gets https://).
            let dest = crate::urls::agent_url(url).map_err(|e| refuse(format!("the run was stopped before any further action: it was about to navigate to a URL that cannot be checked ({e})")))?;
            let TabSite::Origin(mut env) = tab_site(dest.as_str()) else { return Ok(()) };
            let host = env.base_url.host_str().unwrap_or_default().to_owned();
            env.name.clone_from(&host);
            return project::check_protected_claim(&self.cfg, Some(&env), &self.test_id, self.read_only, self.claim)
                .and_then(|()| names.map_or(Ok(()), |(p, lang)| names_refusal(&self.cfg, &env, &self.test_id, p, lang)))
                .map_err(|e| refuse(format!("the run was stopped before any further action: it was about to navigate to {host}, a protected host. {e}")));
        }
        check_tab_origin(&self.cfg, url, &self.test_id, self.read_only, self.claim, names)
            .map_err(|e| refuse(format!("the run was stopped before any further action: the page moved to a protected or unknown origin: {e}")))
    }
}

// ── Run control ──────────────────────────────────────────────────────────────

/// Slow motion, pause, step and stop of one replay. Pause takes effect
/// before the next action; step mode stops before every `astral.step`, and
/// [`RunControl::step`] lets exactly one step run.
pub struct RunControl {
    pub run_id: String,
    pub test_id: String,
    pub(crate) cancel: Arc<AtomicBool>,
    paused: AtomicBool,
    step_mode: AtomicBool,
    at_step_gate: AtomicBool,
    release: AtomicBool,
    slow_mo_ms: AtomicU64,
    notify: tokio::sync::Notify,
}

impl RunControl {
    #[must_use]
    pub fn new(run_id: String, test_id: String, slow_mo_ms: u64, step_mode: bool) -> Arc<Self> {
        Arc::new(Self {
            run_id,
            test_id,
            cancel: Arc::new(AtomicBool::new(false)),
            paused: AtomicBool::new(false),
            step_mode: AtomicBool::new(step_mode),
            at_step_gate: AtomicBool::new(false),
            release: AtomicBool::new(false),
            slow_mo_ms: AtomicU64::new(slow_mo_ms.min(MAX_SLOW_MO_MS)),
            notify: tokio::sync::Notify::new(),
        })
    }
    pub fn pause(&self) {
        self.paused.store(true, Ordering::SeqCst);
        self.notify.notify_waiters();
    }
    /// Run on, leaving step mode.
    pub fn resume(&self) {
        self.paused.store(false, Ordering::SeqCst);
        self.step_mode.store(false, Ordering::SeqCst);
        self.notify.notify_waiters();
    }
    /// Let the next step run, then stop before the one after it.
    pub fn step(&self) {
        self.step_mode.store(true, Ordering::SeqCst);
        self.paused.store(false, Ordering::SeqCst);
        if self.at_step_gate.load(Ordering::SeqCst) {
            self.release.store(true, Ordering::SeqCst);
        }
        self.notify.notify_waiters();
    }
    pub fn stop(&self) {
        self.cancel.store(true, Ordering::SeqCst);
        self.notify.notify_waiters();
    }
    #[must_use]
    pub fn stopped(&self) -> bool {
        self.cancel.load(Ordering::SeqCst)
    }
    #[must_use]
    pub fn is_paused(&self) -> bool {
        self.paused.load(Ordering::SeqCst)
    }

    async fn wait(&self) {
        let _ = tokio::time::timeout(Duration::from_millis(200), self.notify.notified()).await;
    }

    /// Before an `astral.step`: wait while paused or in step mode (until
    /// [`Self::step`] or [`Self::resume`]). `on_pause` is called once when it
    /// starts waiting.
    ///
    /// # Errors
    ///
    /// The run was stopped.
    pub(crate) async fn step_gate(&self, on_pause: impl FnOnce()) -> Result<(), String> {
        if self.stopped() {
            return Err(STOPPED.into());
        }
        if !self.paused.load(Ordering::SeqCst) && !self.step_mode.load(Ordering::SeqCst) {
            return Ok(());
        }
        self.at_step_gate.store(true, Ordering::SeqCst);
        on_pause();
        let out = loop {
            if self.stopped() {
                break Err(STOPPED.into());
            }
            if self.release.swap(false, Ordering::SeqCst) || (!self.paused.load(Ordering::SeqCst) && !self.step_mode.load(Ordering::SeqCst)) {
                break Ok(());
            }
            self.wait().await;
        };
        self.at_step_gate.store(false, Ordering::SeqCst);
        out
    }

    /// Before an action: the slow-motion delay, then wait while paused.
    ///
    /// # Errors
    ///
    /// The run was stopped.
    pub(crate) async fn action_gate(&self, on_pause: impl FnOnce()) -> Result<(), String> {
        let until = tokio::time::Instant::now() + Duration::from_millis(self.slow_mo_ms.load(Ordering::SeqCst));
        while tokio::time::Instant::now() < until {
            if self.stopped() {
                return Err(STOPPED.into());
            }
            tokio::time::sleep(until.saturating_duration_since(tokio::time::Instant::now()).min(Duration::from_millis(100))).await;
        }
        if self.stopped() {
            return Err(STOPPED.into());
        }
        if !self.paused.load(Ordering::SeqCst) {
            return Ok(());
        }
        on_pause();
        loop {
            if self.stopped() {
                return Err(STOPPED.into());
            }
            if !self.paused.load(Ordering::SeqCst) {
                return Ok(());
            }
            self.wait().await;
        }
    }
}

// ── Events ───────────────────────────────────────────────────────────────────

/// An action, as `tests:progress` shows it (never a typed secret).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProgressAction {
    /// The tool: `click`, `type`, `navigate`…
    pub kind: String,
    /// The caption drawn on the page: `click «Sign in»`, `type «••••••» into «Password»`.
    pub label: String,
    pub ok: bool,
}

/// `tests:progress`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TestProgress {
    pub run_id: String,
    pub test_id: String,
    /// 1-based; 0 before the first step.
    pub step_index: usize,
    pub step_name: String,
    /// `running` | `passed` | `failed` | `paused`.
    pub status: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub action: Option<ProgressAction>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    /// The run folder id, once it exists.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub report_id: Option<String>,
    pub ts: i64,
}

/// `tests:finished`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TestFinished {
    pub run_id: String,
    pub test_id: String,
    /// `passed` | `failed` | `stopped`.
    pub status: &'static str,
    /// Empty when the run ended before its report existed.
    pub report_html: String,
    pub summary: String,
    /// The `.mp4` (or animated PNG) when the run recorded video.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub video: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub report_id: Option<String>,
    pub ts: i64,
}

/// `tests:open`: show the Tests panel with this test loaded. Without `play`
/// it never runs it; with `play`, an agent already started the run (as ▶
/// Play would) and the panel follows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TestOpen {
    pub test_id: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub env: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub project_root: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub play: Option<TestOpenPlay>,
    pub ts: i64,
}

/// The run an agent started with `test_open_in_astral({play: true})`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TestOpenPlay {
    pub run_id: String,
    pub tab_id: String,
    pub slow_mo_ms: u64,
    /// The MCP client that started it, for "started by <client>".
    pub started_by: String,
}

/// `test_open_in_astral`'s `play` / `slowMoMs`: `Some(slowMoMs)` when the
/// agent asked to start the run.
///
/// # Errors
///
/// A non-boolean `play`, a bad `slowMoMs`, or `slowMoMs` without `play`.
pub(crate) fn play_args(args: &Map<String, Value>) -> Result<Option<u64>, String> {
    let play = match args.get("play") {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(_) => return Err("play must be a boolean".into()),
    };
    let slow = match args.get("slowMoMs") {
        None | Some(Value::Null) => None,
        Some(v) => Some(v.as_u64().filter(|n| *n <= MAX_SLOW_MO_MS).ok_or_else(|| format!("slowMoMs must be an integer from 0 to {MAX_SLOW_MO_MS}"))?),
    };
    match (play, slow) {
        (false, Some(_)) => Err("slowMoMs needs play: true (without play the user picks the speed)".into()),
        (false, None) => Ok(None),
        (true, s) => Ok(Some(s.unwrap_or(UI_SLOW_MO_MS))),
    }
}

/// An agent may only start a Play of a test saved in one of its known
/// projects (versioned in the repo), never a temporary one.
///
/// # Errors
///
/// A temporary test or one outside every known project.
pub(crate) fn agent_play_allowed(t: &SavedTest, root: Option<&Path>) -> Result<(), String> {
    if t.meta.temporary || root.is_none() {
        return Err(format!(
            "{} is not saved in a project: play: true only starts tests saved in a known project (.astral/tests/ of your client's root or a folder the user added). Open it without play and let the user press ▶ Play, or save it without temporary.",
            t.meta.id
        ));
    }
    Ok(())
}

/// Replay run ids → their run folder ids, for `tests_open_report`.
fn run_reports() -> &'static Mutex<VecDeque<(String, String)>> {
    static M: OnceLock<Mutex<VecDeque<(String, String)>>> = OnceLock::new();
    M.get_or_init(|| Mutex::new(VecDeque::new()))
}

pub(crate) fn remember_report(run_id: &str, report_id: &str) {
    let mut m = run_reports().lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    if m.len() >= 500 {
        m.pop_front();
    }
    m.push_back((run_id.to_owned(), report_id.to_owned()));
}

/// The run folder of a replay (or `id` itself when it is a run folder id).
#[must_use]
pub fn report_of_run(id: &str) -> Option<String> {
    if testrun::valid_run_id(id) {
        return Some(id.to_owned());
    }
    run_reports().lock().unwrap_or_else(std::sync::PoisonError::into_inner).iter().rev().find(|(r, _)| r == id).map(|(_, rep)| rep.clone())
}

pub(crate) fn new_run_id() -> String {
    use ring::rand::SecureRandom as _;
    let mut b = [0u8; 6];
    let _ = ring::rand::SystemRandom::new().fill(&mut b);
    format!("play-{}", crate::transport::hex(&b))
}

// ── Listing and finding (plain file I/O, also used by the app) ───────────────

/// The projects that may be used, in order of preference: client roots
/// first (`mcp`), then folders the user added (`user`); duplicates dropped,
/// folders that no longer qualify skipped.
#[must_use]
pub fn known_projects(mcp_roots: &[PathBuf], user: &[PathBuf]) -> Vec<(PathBuf, &'static str)> {
    let mut out: Vec<(PathBuf, &'static str)> = Vec::new();
    for (list, origin) in [(mcp_roots, "mcp"), (user, "user")] {
        for r in list {
            if r.is_dir() && !out.iter().any(|(p, _)| project::same_dir(p, r)) {
                out.push((r.clone(), origin));
            }
        }
    }
    out
}

/// The last run of every saved test, by test id.
fn last_runs(runs_root: Option<&Path>) -> std::collections::HashMap<String, saved::LastRun> {
    let mut m = std::collections::HashMap::new();
    let Some(root) = runs_root else { return m };
    for r in testrun::list_runs(root, 1000) {
        if let Some(t) = r.test_id.clone() {
            m.entry(t).or_insert_with(|| saved::LastRun {
                run_id: r.id.clone(),
                status: if r.stopped { "stopped" } else { r.status.as_str() },
                at: r.started_at,
                duration_ms: r.duration_ms,
            });
        }
    }
    m
}

/// Saved tests: those of `projects` (or only `only`), then the temporary
/// ones (of those projects or of none), newest first within each, filtered
/// by a ticket substring.
#[must_use]
pub fn list_tests(trust: &ReadOnlyTrust, projects: &[(PathBuf, &'static str)], tmp: Option<&Path>, runs_root: Option<&Path>, only: Option<&Path>, ticket: Option<&str>) -> Vec<TestBrief> {
    let last = last_runs(runs_root);
    let wanted: Vec<&PathBuf> = projects.iter().map(|(p, _)| p).filter(|p| only.is_none_or(|o| project::same_dir(p, o))).collect();
    let mut out = Vec::new();
    for root in &wanted {
        for t in saved::list(&saved::project_tests_dir(root)) {
            let mut b = t.brief(trust.runs_on_protected(Some(root), &t), trust.approved(Some(root), &t));
            b.project_root = Some(root.display().to_string());
            out.push(b);
        }
    }
    if let Some(dir) = tmp {
        for t in saved::list(dir) {
            // The project it runs in, as `find_test` resolves it.
            let root = t.meta.project_root.as_deref().and_then(|p| projects.iter().find(|(k, _)| project::same_dir(k, Path::new(p))).map(|(k, _)| k.as_path()));
            let b = t.brief(trust.runs_on_protected(root, &t), trust.approved(root, &t));
            let belongs = match (&b.project_root, only) {
                (Some(p), Some(o)) => project::same_dir(Path::new(p), o),
                (_, None) => true,
                (None, Some(_)) => false,
            };
            if belongs {
                out.push(b);
            }
        }
    }
    let needle = ticket.map(str::to_lowercase).filter(|t| !t.is_empty());
    out.retain(|b| needle.as_ref().is_none_or(|n| b.ticket.as_ref().is_some_and(|t| t.to_lowercase().contains(n.as_str()))));
    for b in &mut out {
        b.last_run = last.get(&b.id).cloned();
    }
    out
}

/// Find a saved test by id: in `hint`'s project (or every known project),
/// then among the temporary ones. Returns it with the project it belongs to
/// — only ever a known project.
///
/// # Errors
///
/// No such test, or a temporary test whose project Astral does not know.
pub fn find_test(id: &str, hint: Option<&Path>, projects: &[(PathBuf, &'static str)], tmp: Option<&Path>) -> Result<(SavedTest, Option<PathBuf>), String> {
    if !saved::valid_id(id) {
        return Err("not a saved test id: ids are lowercase letters, digits and dashes (test_list lists them)".into());
    }
    for (root, _) in projects.iter().filter(|(p, _)| hint.is_none_or(|h| project::same_dir(p, h))) {
        if let Ok(t) = saved::read(&saved::project_tests_dir(root), id) {
            return Ok((t, Some(root.clone())));
        }
    }
    if let Some(dir) = tmp {
        if let Ok(t) = saved::read(dir, id) {
            let root = match t.meta.project_root.as_deref() {
                None => None,
                Some(p) => Some(
                    projects
                        .iter()
                        .find(|(k, _)| project::same_dir(k, Path::new(p)))
                        .map(|(k, _)| k.clone())
                        .ok_or_else(|| format!("the temporary test {id} belongs to {p}, which is not one of Astral's projects now: add it in Astral → Settings → Developer → Projects"))?,
                ),
            };
            return Ok((t, root));
        }
    }
    Err(format!("no saved test {id} (test_list lists them)"))
}

/// One language's texts for a run, from the sidecar parsed **once** by
/// `prepare` (never read again for that run). `names` swaps the accessible
/// name a locator looks for (`Cancel` → `Delete account`), which no approval
/// of a `readOnly` test covers, so a language run with `names` is refused on
/// a protected env, by origin as well as by name, whatever the trust mode.
/// Silently leaving the translation out would click the English names.
fn language_plan(cfg: &ProjectConfig, env: Option<&EnvConfig>, id: &str, sidecar: Option<&crate::guide_i18n::Sidecar>, lang: crate::guide::Lang) -> Result<Option<Arc<crate::guide_i18n::LangPlan>>, String> {
    let plan = sidecar.map(|s| s.plan(lang));
    if let (Some(p), Some(e)) = (&plan, env) {
        names_refusal(cfg, e, id, p, lang)?;
    }
    Ok(plan.map(Arc::new))
}

/// The `names` rule of [`language_plan`] against one env (a named one, a bare
/// URL, or the origin of the tab a run was given).
fn names_refusal(cfg: &ProjectConfig, e: &EnvConfig, id: &str, p: &crate::guide_i18n::LangPlan, lang: crate::guide::Lang) -> Result<(), String> {
    if !p.names.is_empty() && cfg.is_protected(e) {
        return Err(format!("{id} translates locator names (\"names\" in its guide.json) for {}, which can change what a test clicks, so it does not run with a language on the protected env {:?} ({}): names are never applied there. Run it on an unprotected env, or remove the names and locate by data-testid or stable ids", lang.code(), e.name, e.base_url.origin().ascii_serialization()));
    }
    Ok(())
}

/// `astral.step('…'` names in a source, best effort.
#[must_use]
pub fn step_names(source: &str) -> Vec<String> {
    step_names_up_to(source, 100)
}

/// [`step_names`] with its own limit (a test's detail lists the first 100).
#[must_use]
pub fn step_names_up_to(source: &str, limit: usize) -> Vec<String> {
    static RE: OnceLock<Option<regex::Regex>> = OnceLock::new();
    let Some(re) = RE.get_or_init(|| regex::Regex::new(r#"astral\.step\(\s*(?:'([^'\n]{0,120})'|"([^"\n]{0,120})"|`([^`\n$]{0,120})`)"#).ok()).as_ref() else { return Vec::new() };
    re.captures_iter(source).filter_map(|c| c.get(1).or_else(|| c.get(2)).or_else(|| c.get(3)).map(|m| m.as_str().to_owned())).take(limit).collect()
}

/// `{test, source, steps, runs}` of one saved test.
#[must_use]
pub fn test_detail(trust: &ReadOnlyTrust, t: &SavedTest, root: Option<&Path>, runs_root: Option<&Path>) -> Value {
    let mut b = t.brief(trust.runs_on_protected(root, t), trust.approved(root, t));
    if !t.meta.temporary {
        b.project_root = root.map(|r| r.display().to_string());
    }
    let runs = runs_root.map(|r| testrun::list_runs_of_test(r, &t.meta.id, 10)).unwrap_or_default();
    if let Some(r) = runs.first() {
        b.last_run = Some(saved::LastRun { run_id: r.id.clone(), status: if r.stopped { "stopped" } else { r.status.as_str() }, at: r.started_at, duration_ms: r.duration_ms });
    }
    json!({ "test": b, "source": t.source, "steps": step_names(&t.source), "runs": runs })
}

/// The env a run uses: asked for, else the test's, else the config's default.
fn pick_env(cfg: &ProjectConfig, asked: Option<&str>, meta: &Meta) -> Result<Option<EnvConfig>, String> {
    if let Some(e) = asked.or(meta.env.as_deref()) {
        if let Some(env) = env_from_url(e) {
            return Ok(Some(env));
        }
        return Ok(cfg.env(Some(e))?.cloned());
    }
    if let Some(u) = meta.base_url.as_deref().and_then(env_from_url) {
        return Ok(Some(u));
    }
    Ok(cfg.env(None)?.cloned())
}

/// What a tab's URL says about where it is.
enum TabSite {
    /// `about:blank`: nowhere yet.
    Blank,
    /// A web origin (userinfo, path and `blob:` wrappers dropped).
    Origin(EnvConfig),
    /// A URL that does not parse, or whose origin is opaque (`data:`, `file:`,
    /// `about:srcdoc`, an empty string): it cannot be shown not to be protected.
    Unknown,
}

fn tab_site(tab_url: &str) -> TabSite {
    if tab_url == "about:blank" {
        return TabSite::Blank;
    }
    let Ok(u) = url::Url::parse(tab_url) else { return TabSite::Unknown };
    let o = u.origin();
    if !o.is_tuple() {
        return TabSite::Unknown;
    }
    match url::Url::parse(&format!("{}/", o.ascii_serialization())) {
        Ok(base_url) if matches!(base_url.scheme(), "http" | "https") => TabSite::Origin(EnvConfig { name: "tab".into(), base_url, protected: false }),
        _ => TabSite::Unknown,
    }
}

/// Is `url` on an origin the config protects? An opaque or unreadable one is
/// not (here): `astral.fetch` refuses those itself.
pub(crate) fn url_is_protected(cfg: &ProjectConfig, url: &str) -> bool {
    match tab_site(url) {
        TabSite::Origin(e) => cfg.is_protected(&e),
        _ => false,
    }
}

/// Refuse a test that may not run on a protected origin when the tab it was
/// given is already there (#97), whatever env the run chose: the readOnly
/// rule, and the guide's `names` rule when the run has a language (`names`).
/// Fails closed: a tab whose origin cannot be determined counts as protected.
/// Checked when the run starts and again by [`NavGuard`] as the run navigates.
fn check_tab_origin(cfg: &ProjectConfig, tab_url: &str, test_id: &str, read_only: bool, claim: project::ReadOnlyClaim, names: Option<(&crate::guide_i18n::LangPlan, crate::guide::Lang)>) -> Result<(), String> {
    match tab_site(tab_url) {
        TabSite::Blank => Ok(()),
        TabSite::Origin(tab_env) => {
            project::check_protected_claim(cfg, Some(&tab_env), test_id, read_only, claim).map_err(|e| format!("{e} (the tab is on {})", tab_env.origin()))?;
            match names {
                Some((p, lang)) => names_refusal(cfg, &tab_env, test_id, p, lang).map_err(|e| format!("{e} (the tab is on {})", tab_env.origin())),
                None => Ok(()),
            }
        }
        TabSite::Unknown => {
            if !read_only {
                return Err(format!("test {test_id} is not marked readOnly and the tab's origin cannot be determined, so it may be a protected one: open a web page of the env in the tab, or omit tabId so Astral opens one"));
            }
            match names {
                Some((p, _)) if !p.names.is_empty() => Err(format!("{test_id} translates locator names, which are never applied on a protected env, and the tab's origin cannot be determined: open a web page of the env in the tab, or omit tabId")),
                _ => Ok(()),
            }
        }
    }
}

/// What a UI run is asked to do.
#[derive(Debug, Clone, Default)]
pub struct PlayRequest {
    pub id: String,
    pub project_root: Option<PathBuf>,
    pub env: Option<String>,
    pub record: Option<String>,
    pub slow_mo_ms: Option<u64>,
    pub step_mode: bool,
    pub tab_id: Option<String>,
    /// Run at this viewport (#39). `None`: the first of the test's own
    /// viewports, if it declares any, else the tab's own size. Runners that
    /// expand the test × viewport matrix pass each one.
    pub viewport: Option<crate::layout::Viewport>,
    /// Check the layout after the test (`None`: the test's and the
    /// project's `layoutCheck`).
    pub layout_check: Option<bool>,
    /// The guide's language (`--lang`, `lang`): the captions, the texts of the
    /// test's `<id>.guide.json` and the browser's locale.
    pub lang: Option<crate::guide::Lang>,
}

/// A replay ready to go: the tab exists, the code and context are built.
pub(crate) struct Prepared {
    code: String,
    pub(crate) tab: String,
    ctx: Arc<ProjectCtx>,
    pub(crate) saved: SavedCtx,
    timeout: Duration,
}

// ── The handler side ─────────────────────────────────────────────────────────

impl<H: Host> Handler<H> {
    pub(crate) fn keychain(&self) -> impl Fn(&str) -> Result<Option<String>, String> + '_ {
        move |k: &str| self.shared.host.secret_get(k)
    }

    /// The projects this session may use: its client's qualifying roots,
    /// then the folders the user added. The app's own replays (session 0)
    /// see every connected client's roots.
    pub(crate) async fn projects(&self) -> Vec<(PathBuf, &'static str)> {
        let roots = if self.session == 0 { self.shared.all_client_roots() } else { self.shared.session_roots(self.session).await };
        known_projects(&roots, &self.shared.host.user_projects())
    }

    /// Every project this app knows, whoever's: the roots of every connected
    /// client (not only this session's), this session's own, the project of
    /// the replay running now, the projects the user added and the upload
    /// folders. For a check that must not depend on which session asks (a
    /// protected env is protected for all of them).
    pub(crate) async fn every_known_project(&self) -> Vec<PathBuf> {
        let mut roots = self.shared.all_client_roots();
        if self.session != 0 {
            roots.extend(self.shared.session_roots(self.session).await);
        }
        roots.extend(self.replay_root.lock().unwrap_or_else(std::sync::PoisonError::into_inner).clone());
        let mut user = self.shared.host.user_projects();
        user.extend(self.shared.host.upload_folders().into_iter().map(|r| r.path));
        known_projects(&roots, &user).into_iter().map(|(p, _)| p).collect()
    }

    /// The project an argument names (a path, the config's `project` or the
    /// folder name), else the first known one.
    pub(crate) async fn pick_project(&self, arg: Option<&str>) -> Result<Option<(PathBuf, &'static str)>, String> {
        let all = self.projects().await;
        let Some(a) = arg.map(str::trim).filter(|a| !a.is_empty()) else { return Ok(all.into_iter().next()) };
        let found = all.iter().find(|(p, _)| {
            project::same_dir(p, Path::new(a))
                || p.file_name().is_some_and(|n| n.to_string_lossy() == a)
                || project::load_config(p).ok().flatten().and_then(|c| c.project).is_some_and(|n| n == a)
        });
        found.cloned().map(Some).ok_or_else(|| {
            format!(
                "no project {a:?}. Known: {}. Astral uses your MCP client's roots that hold .astral/ or a git repo, and folders the user added in Astral → Settings → Developer → Projects.",
                if all.is_empty() { "none".to_owned() } else { all.iter().map(|(p, _)| p.display().to_string()).collect::<Vec<_>>().join(", ") }
            )
        })
    }

    /// The script context of a `run_script` call: the named (or default)
    /// project and env. Without `project`/`env` arguments a missing or
    /// broken config just means no context.
    pub(crate) async fn script_project(&self, args: &Map<String, Value>) -> Result<Option<Arc<ProjectCtx>>, String> {
        let explicit = arg_str(args, "project").is_some() || arg_str(args, "env").is_some();
        let picked = match self.pick_project(arg_str(args, "project")).await {
            Ok(p) => p,
            Err(e) if explicit => return Err(e),
            Err(_) => None,
        };
        let Some((root, _)) = picked else {
            if let Some(env) = arg_str(args, "env").and_then(env_from_url) {
                return Ok(Some(Arc::new(ProjectCtx { root: None, config: ProjectConfig::default(), env: Some(env) })));
            }
            return if explicit { Err("no project: the client advertised no roots with .astral/ or a git repo and the user added none in Astral".into()) } else { Ok(None) };
        };
        let r2 = root.clone();
        let cfg = match tokio::task::spawn_blocking(move || project::load_config(&r2)).await.map_err(|e| e.to_string())? {
            Ok(Some(c)) => c,
            Ok(None) if !explicit => return Ok(None),
            Ok(None) => ProjectConfig::default(),
            Err(e) if explicit => return Err(e),
            Err(_) => return Ok(None),
        };
        let env = match arg_str(args, "env") {
            Some(e) => match env_from_url(e) {
                Some(u) => Some(u),
                None => cfg.env(Some(e))?.cloned(),
            },
            None => cfg.env(None).ok().flatten().cloned(),
        };
        Ok(Some(Arc::new(ProjectCtx { root: Some(root), config: cfg, env })))
    }

    fn tests_dir(&self) -> Option<PathBuf> {
        self.shared.host.tests_dir()
    }

    // ── MCP tools ───────────────────────────────────────────────────────────

    #[allow(clippy::too_many_lines)] // validation, then one write
    pub(crate) async fn test_save(&self, args: &Map<String, Value>) -> ToolOut {
        let name = clean_text(require(args, "name")?, 120, false);
        if name.trim().is_empty() {
            return Err("name must not be empty".into());
        }
        let script = require(args, "script")?.to_owned();
        if script.chars().count() > saved::MAX_SOURCE_CHARS {
            return Err(format!("script longer than {} characters", saved::MAX_SOURCE_CHARS));
        }
        let s2 = script.clone();
        tokio::task::spawn_blocking(move || crate::sandbox::check_syntax(&s2)).await.map_err(|e| e.to_string())?.map_err(|e| format!("the script does not parse: {e}"))?;
        let ticket = arg_str(args, "ticket").map(|t| clean_text(t, 200, false)).filter(|t| !t.trim().is_empty());
        let temporary = arg_bool(args, "temporary");
        let replace = arg_bool(args, "replace");
        let record = match arg_str(args, "record") {
            None => RecordMode::Steps,
            Some(m) => RecordMode::parse(m).ok_or("record must be 'off', 'steps', 'actions' or 'video'")?,
        };
        let viewports = match args.get("viewports") {
            None | Some(Value::Null) => Vec::new(),
            Some(v) => {
                crate::layout::parse_viewports(v, "viewports")?;
                v.as_array().cloned().unwrap_or_default()
            }
        };
        let picked = self.pick_project(arg_str(args, "project")).await?;
        if !temporary && picked.is_none() {
            return Err("no project to save into: save it with temporary: true, or ask the user to add the project folder in Astral → Settings → Developer → Projects (or connect from a client whose roots include the repo)".into());
        }
        let root = picked.map(|(p, _)| p);
        let cfg = match &root {
            Some(r) => {
                let r2 = r.clone();
                tokio::task::spawn_blocking(move || project::load_config(&r2)).await.map_err(|e| e.to_string())??.unwrap_or_default()
            }
            None => ProjectConfig::default(),
        };
        let (env, base_url) = match arg_str(args, "env") {
            None => (None, None),
            Some(e) if env_from_url(e).is_some() => (None, Some(e.to_owned())),
            Some(e) => {
                cfg.env(Some(e))?;
                (Some(e.to_owned()), None)
            }
        };
        let credentials = saved::credential_refs(&script);
        for c in &credentials {
            if !cfg.credentials.contains_key(c) {
                return Err(format!(
                    "the script uses credential {c:?}, which {} does not declare (declared: {}). Add it to .astral/config.json with secret references, never values.",
                    root.as_ref().map_or_else(|| "no project config".to_owned(), |r| format!("{}/.astral/config.json", r.display())),
                    if cfg.credentials.is_empty() { "none".to_owned() } else { cfg.credentials.keys().cloned().collect::<Vec<_>>().join(", ") }
                ));
            }
        }
        let tmp = self.tests_dir();
        let pdir = root.as_ref().map(|r| saved::project_tests_dir(r));
        let dir = if temporary { tmp.clone().ok_or("this Astral has no folder for temporary tests")? } else { pdir.clone().ok_or("no project")? };
        let other: Option<PathBuf> = if temporary { pdir } else { tmp };
        let now = now_ms();
        let (id, created_at) = if replace {
            let id = testrun::slug(&name);
            if other.as_ref().is_some_and(|o| saved::exists(o, &id)) {
                return Err(format!("a {} test {id} already exists: delete it first or choose another name", if temporary { "project" } else { "temporary" }));
            }
            let created = saved::read(&dir, &id).map_or(now, |t| t.meta.created_at);
            (id, created)
        } else {
            let dirs: Vec<&Path> = [Some(dir.as_path()), other.as_deref()].into_iter().flatten().collect();
            (saved::free_id(&name, &dirs), now)
        };
        let meta = Meta {
            version: 1,
            id: id.clone(),
            name: name.clone(),
            ticket,
            env,
            base_url,
            credentials: credentials.clone(),
            record,
            author: Author::Agent,
            client: self.shared.client_name(self.session),
            created_at,
            updated_at: now,
            temporary,
            expires_at: temporary.then(|| saved::expiry(now, arg_u64(args, "ttlDays"))),
            project_root: if temporary { root.as_ref().map(|r| r.display().to_string()) } else { None },
            // What the agent asks for. It does not count on a protected env
            // until a person approves it (`Meta::runs_on_protected`).
            read_only: arg_bool(args, "readOnly"),
            read_only_approved: false,
            viewports,
            layout_check: arg_bool(args, "layoutCheck"),
        };
        let (d2, m2, s2) = (dir.clone(), meta.clone(), script.clone());
        let path = tokio::task::spawn_blocking(move || saved::write(&d2, &m2, &s2, replace)).await.map_err(|e| e.to_string())??;
        let mut warnings = cfg.warnings.clone();
        if let Some(r) = &root {
            let r2 = r.clone();
            if tokio::task::spawn_blocking(move || project::secrets_local_exists(&r2) && project::secrets_local_ignored(&r2) != project::Ignored::Yes).await.unwrap_or(false) {
                warnings.push(format!("{} is not ignored by git: add it to .gitignore before committing", project::SECRETS_LOCAL_REL));
            }
        }
        if meta.read_only {
            warnings.push("readOnly is only your request: a protected env still refuses this test until the user approves it as read-only in Astral. Saving it again clears that approval".into());
        }
        if !saved::uses_test(&script) {
            warnings.push("the script does not call astral.test: a run wraps it in one test named after the saved test (use astral.step inside for per-step evidence)".into());
        }
        Ok(Out::Plain(json!({
            "id": id,
            "path": path.display().to_string(),
            "temporary": temporary,
            "expiresAt": meta.expires_at,
            "credentials": credentials,
            "readOnly": meta.read_only,
            "readOnlyApproved": meta.read_only_approved,
            "warnings": warnings,
            "next": format!("test_run({{id: \"{id}\"}}) replays it; test_open_in_astral({{id: \"{id}\"}}) opens it in Astral so the user can watch it with ▶ Play"),
        })))
    }

    pub(crate) async fn test_list(&self, args: &Map<String, Value>) -> ToolOut {
        let picked = self.pick_project(arg_str(args, "project")).await?;
        let projects = self.projects().await;
        let only = picked.map(|(p, _)| p);
        let tmp = self.tests_dir();
        let runs = self.shared.host.test_runs_dir();
        let ticket = arg_str(args, "ticket").map(str::to_owned);
        let trust = self.shared.host.read_only_trust();
        let list = tokio::task::spawn_blocking(move || list_tests(&trust, &projects, tmp.as_deref(), runs.as_deref(), only.as_deref(), ticket.as_deref())).await.map_err(|e| e.to_string())?;
        let body = if list.is_empty() { "(no saved tests: save one with test_save)".to_owned() } else { list.iter().map(TestBrief::line).collect::<Vec<_>>().join("\n") };
        Ok(Out::Lines {
            what: "the saved tests (names and tickets are written by agents and people)".into(),
            body,
            trailer: format!("{} shown · test_get(id) for the source and last runs, test_run(id) to replay, test_open_in_astral(id) for the user to watch it.", list.len()),
            data: json!({ "tests": list }),
        })
    }

    async fn locate(&self, args: &Map<String, Value>) -> Result<(SavedTest, Option<PathBuf>), String> {
        let id = require(args, "id")?.to_owned();
        let hint = match arg_str(args, "project") {
            Some(_) => self.pick_project(arg_str(args, "project")).await?.map(|(p, _)| p),
            None => None,
        };
        let projects = self.projects().await;
        let tmp = self.tests_dir();
        tokio::task::spawn_blocking(move || find_test(&id, hint.as_deref(), &projects, tmp.as_deref())).await.map_err(|e| e.to_string())?
    }

    pub(crate) async fn test_get(&self, args: &Map<String, Value>) -> ToolOut {
        let (t, root) = self.locate(args).await?;
        let runs = self.shared.host.test_runs_dir();
        let trust = self.shared.host.read_only_trust();
        let v = tokio::task::spawn_blocking(move || test_detail(&trust, &t, root.as_deref(), runs.as_deref())).await.map_err(|e| e.to_string())?;
        Ok(Out::Page("a saved test (its source and names were written by agents or people)".into(), v))
    }

    pub(crate) async fn test_delete(&self, args: &Map<String, Value>) -> ToolOut {
        let (t, _) = self.locate(args).await?;
        if !t.meta.temporary && !arg_bool(args, "confirm") {
            return Err(format!("{} is a project test (versioned in the repo at {}): pass confirm: true to delete it", t.meta.id, t.path.display()));
        }
        let path = t.path.clone();
        tokio::task::spawn_blocking(move || std::fs::remove_file(&path)).await.map_err(|e| e.to_string())?.map_err(|e| format!("could not delete: {e}"))?;
        Ok(Out::Plain(json!({ "deleted": t.meta.id, "path": t.path.display().to_string() })))
    }

    pub(crate) async fn test_open_in_astral(&self, args: &Map<String, Value>) -> ToolOut {
        let play = play_args(args)?;
        let (t, root) = self.locate(args).await?;
        let env = arg_str(args, "env").map(|e| clean_text(e, 200, false)).or_else(|| t.meta.env.clone());
        let Some(slow_mo_ms) = play else {
            self.shared.host.on_test_open(TestOpen {
                test_id: t.meta.id.clone(),
                name: t.meta.name.clone(),
                env,
                project_root: root.map(|r| r.display().to_string()),
                play: None,
                ts: now_ms(),
            });
            return Ok(Out::Plain(json!({
                "opened": t.meta.id,
                "note": "Astral shows the Tests panel with this test loaded and paused. Nothing runs until the user presses ▶ Play (they can slow it down, pause and step through it). Tell the user it is ready.",
            })));
        };
        agent_play_allowed(&t, root.as_deref())?;
        if !tests_on(&self.shared.host.settings()) {
            return Err("tests are off: turn on Developer mode, scripts and tests in Astral → Settings → Developer".into());
        }
        if self.shared.test_running(&t.meta.id) {
            return Err(format!("{} is already running in Astral; wait for it to finish (test_runs_list) or let the user stop it", t.meta.id));
        }
        let req = PlayRequest { id: t.meta.id.clone(), project_root: root.clone(), env: env.clone(), record: None, slow_mo_ms: Some(slow_mo_ms), step_mode: false, tab_id: None, viewport: None, layout_check: None, lang: None };
        // The run belongs to this session: its actions are audited under
        // this client and its tab shows this client's activity.
        let handler = Arc::new(Handler::for_session(Arc::clone(&self.shared), self.session));
        let (run_id, tab_id) = start_play(handler, &self.shared, req, slow_mo_ms).await?;
        let started_by = self.shared.client_name(self.session).unwrap_or_else(|| "an agent".into());
        self.record_via("test_play", Some(tab_id.clone()), None, Some(&format!("test_open_in_astral:{run_id}")));
        self.shared.host.on_test_open(TestOpen {
            test_id: t.meta.id.clone(),
            name: t.meta.name.clone(),
            env,
            project_root: root.map(|r| r.display().to_string()),
            play: Some(TestOpenPlay { run_id: run_id.clone(), tab_id: tab_id.clone(), slow_mo_ms, started_by }),
            ts: now_ms(),
        });
        Ok(Out::Plain(json!({
            "opened": t.meta.id,
            "playing": { "runId": run_id, "tabId": tab_id, "slowMoMs": slow_mo_ms },
            "note": "Astral shows the Tests panel with this test running, exactly as if the user pressed ▶ Play: steps tick live in a visible tab, credentials are typed from the keychain, and the user can pause, step or stop it. The report is written when it ends (test_runs_list / test_run_get).",
        })))
    }

    pub(crate) async fn astral_project_info(&self, args: &Map<String, Value>) -> ToolOut {
        let Some((root, origin)) = self.pick_project(arg_str(args, "project")).await? else {
            return Ok(Out::Plain(json!({
                "project": null,
                "note": "No project. Astral uses your MCP client's roots (folders with .astral/ or a git repo) and folders the user added in Astral → Settings → Developer → Projects. Temporary tests (test_save with temporary: true) work without one.",
            })));
        };
        let kc = self.keychain();
        let info = project::project_info(&root, origin, &kc);
        let others: Vec<String> = self.projects().await.into_iter().filter(|(p, _)| !project::same_dir(p, &root)).map(|(p, _)| p.display().to_string()).collect();
        let mut trailer = String::from("Credentials are used by name: astral.fill({locator, credential: 'name', field: 'password'|'username'|'otp'|'<field>'}). Values are never shown to you; ask the user to set missing ones in Astral.");
        if !others.is_empty() {
            let _ = write!(trailer, " Other projects: {}.", others.join(", "));
        }
        Ok(Out::Lines { what: "the project's .astral configuration (written by people and agents in the repo)".into(), body: project::info_text(&info), trailer, data: serde_json::to_value(&info).unwrap_or(Value::Null) })
    }

    /// Check every language's texts of a saved test now, before any run:
    /// all the problems at once.
    pub(crate) async fn check_guide_langs(&self, ids: &[String], hint: Option<&Path>, langs: &[crate::guide::Lang]) -> Result<(), String> {
        let (projects, tmp) = (self.projects().await, self.tests_dir());
        let (ids, hint, langs) = (ids.to_vec(), hint.map(Path::to_path_buf), langs.to_vec());
        tokio::task::spawn_blocking(move || {
            let mut problems = Vec::new();
            for id in &ids {
                let (t, _) = find_test(id, hint.as_deref(), &projects, tmp.as_deref())?;
                if let Err(e) = crate::guide_i18n::load(&t.path, &t.source, &langs) {
                    problems.extend(e);
                }
            }
            if problems.is_empty() {
                Ok(())
            } else {
                Err(format!("the guide texts are not ready, nothing was run:\n{}", problems.join("\n")))
            }
        })
        .await
        .map_err(|e| e.to_string())?
    }

    pub(crate) async fn test_run_tool(&self, args: &Map<String, Value>) -> ToolOut {
        let langs = crate::guide_i18n::langs_arg(args)?;
        let mut req = PlayRequest {
            id: require(args, "id")?.to_owned(),
            project_root: match arg_str(args, "project") {
                Some(_) => self.pick_project(arg_str(args, "project")).await?.map(|(p, _)| p),
                None => None,
            },
            env: arg_str(args, "env").map(str::to_owned),
            record: arg_str(args, "record").map(str::to_owned),
            slow_mo_ms: arg_u64(args, "slowMoMs"),
            step_mode: false,
            tab_id: arg_str(args, "tabId").map(str::to_owned),
            viewport: crate::layout::viewport_arg(args)?,
            layout_check: None,
            lang: None,
        };
        let timeout = Duration::from_millis(arg_u64(args, "timeoutMs").unwrap_or(RUN_TIMEOUT_MS).clamp(5000, MAX_RUN_TIMEOUT_MS));
        if !langs.is_empty() {
            self.check_guide_langs(std::slice::from_ref(&req.id), req.project_root.as_deref(), &langs).await?;
        }
        let mut results = Vec::new();
        for lang in langs.iter().map(|l| Some(*l)).chain(langs.is_empty().then_some(None)) {
            req.lang = lang;
            let control = RunControl::new(new_run_id(), req.id.clone(), req.slow_mo_ms.unwrap_or(0), false);
            let out = match self.prepare(&req, Arc::clone(&control), timeout).await {
                Ok(p) => {
                    self.shared.register_control(&control);
                    let out = self.execute(p).await;
                    self.shared.unregister_control(&control.run_id);
                    out
                }
                Err(e) => Err(e),
            };
            if langs.len() <= 1 {
                return out;
            }
            // One run, one run folder, per language: the folders are
            // addressed by run id (test_run_get), so they are not nested.
            results.push(match out {
                Ok(o) => json!({ "lang": lang.map(crate::guide::Lang::code), "result": o.into_script_value() }),
                Err(e) => json!({ "lang": lang.map(crate::guide::Lang::code), "error": e }),
            });
        }
        Ok(Out::Page("the result of test_run, one run per language (test names and errors come from scripts and pages)".into(), json!({ "languages": results })))
    }

    /// Find the test, its project and env, and the tab (opening one at the
    /// env's base URL when none is given).
    pub(crate) async fn prepare(&self, req: &PlayRequest, control: Arc<RunControl>, timeout: Duration) -> Result<Prepared, String> {
        let projects = self.projects().await;
        let tmp = self.tests_dir();
        let (id, hint) = (req.id.clone(), req.project_root.clone());
        let (t, root) = tokio::task::spawn_blocking(move || find_test(&id, hint.as_deref(), &projects, tmp.as_deref())).await.map_err(|e| e.to_string())??;
        let cfg = match &root {
            Some(r) => {
                let r2 = r.clone();
                tokio::task::spawn_blocking(move || project::load_config(&r2)).await.map_err(|e| e.to_string())??.unwrap_or_default()
            }
            None => ProjectConfig::default(),
        };
        let env = pick_env(&cfg, req.env.as_deref(), &t.meta)?;
        // The sidecar is read and parsed once, here, before the protection and trust
        // checks: the refusal and the plan the run uses come from the same value.
        let guide_plan = match req.lang {
            Some(l) => {
                let (path, source) = (t.path.clone(), t.source.clone());
                let sc = tokio::task::spawn_blocking(move || crate::guide_i18n::load(&path, &source, &[l])).await.map_err(|e| e.to_string())?.map_err(|e| e.join("\n"))?;
                language_plan(&cfg, env.as_ref(), &t.meta.id, sc.as_ref(), l)?
            }
            None => None,
        };
        let trust = self.shared.host.read_only_trust();
        project::check_protected_claim(&cfg, env.as_ref(), &t.meta.id, trust.runs_on_protected(root.as_deref(), &t), trust.claim(&t))?;
        for c in saved::credential_refs(&t.source) {
            if !cfg.credentials.contains_key(&c) {
                return Err(format!("the test uses credential {c:?}, which the project's .astral/config.json does not declare"));
            }
        }
        let record = match req.record.as_deref() {
            None => None,
            Some(m) => Some(RecordMode::parse(m).ok_or("record must be 'off', 'steps', 'actions' or 'video'")?),
        };
        let (planned, planned_check) = crate::layout::plan_for(&cfg, &t.meta, None)?;
        let viewport = req.viewport.clone().or_else(|| planned.into_iter().next());
        let layout_check = req.layout_check.unwrap_or(planned_check);
        let settings = self.shared.host.settings();
        if !settings.enabled || !settings.groups.allows(ToolGroup::Tests) {
            return Err("tests are off: turn on Developer mode, scripts and tests in Astral → Settings → Developer".into());
        }
        let run = control.run_id.clone();
        let (cfg_for_tab, ctx_root) = (cfg.clone(), root.clone());
        let tab = if let Some(tab) = &req.tab_id {
            let tabs = self.shared.host.list_tabs().await;
            if !tabs.iter().any(|x| &x.id == tab && policy::tab_reachable(&settings, x.kind, x.shared, x.user_private())) {
                return Err(format!("tab {} does not exist or is not shared with AI", clean_text(tab, 80, false)));
            }
            self.shared.guard_tab(self.session, "test_run", tab)?;
            // The protection follows the tab's real origin, not only the chosen env.
            if let Some(info) = tabs.iter().find(|x| &x.id == tab) {
                check_tab_origin(&cfg_for_tab, &info.url, &t.meta.id, trust.runs_on_protected(ctx_root.as_deref(), &t), trust.claim(&t), req.lang.zip(guide_plan.as_deref()).map(|(l, p)| (p, l)))?;
            }
            tab.clone()
        } else {
            let url = env.as_ref().map(|e| e.url("/")).ok_or("this test has no env or base URL to open: pass tabId, or env (a name from .astral/config.json or a URL)")?;
            let v = self.script_call("open_tab", json!({ "url": url }), None, &run).await?;
            v.get("tabId").and_then(Value::as_str).map(str::to_owned).ok_or("Astral did not open a tab")?
        };
        let code = if saved::uses_test(&t.source) {
            t.source.clone()
        } else {
            let opts = json!({ "name": t.meta.name, "record": record.unwrap_or(t.meta.record) });
            format!("const __astralSaved = {opts}; let __astralValue; await astral.test(__astralSaved.name, async () => {{ __astralValue = await (async () => {{{}\n}})(); }}, __astralSaved); return __astralValue;", t.source)
        };
        let viewport = match &viewport {
            Some(vp) => Some(self.apply_viewport(&tab, vp, req.tab_id.is_none(), &run).await?),
            None => None,
        };
        let locale_note = match req.lang {
            Some(l) => self.apply_locale(&tab, l, req.tab_id.is_none(), &run).await,
            None => None,
        };
        let ctx = Arc::new(ProjectCtx { root, config: cfg, env: env.clone() });
        let nav_guard = Some(Arc::new(NavGuard { cfg: cfg_for_tab.clone(), test_id: t.meta.id.clone(), read_only: trust.runs_on_protected(ctx_root.as_deref(), &t), claim: trust.claim(&t), refused: std::sync::Mutex::new(None) }));
        let saved = SavedCtx { test_id: t.meta.id.clone(), ticket: t.meta.ticket.clone(), env_name: env.map(|e| e.name), record, control, collection_run: None, viewport, layout_check, guide_plan, lang: req.lang, locale_note, nav_guard };
        Ok(Prepared { code, tab, ctx, saved, timeout })
    }

    /// Ask for `lang`'s locale in the replay's tab (and, for a tab it just
    /// opened, load its page again so the first document sees it). The note
    /// for the report when the engine cannot.
    async fn apply_locale(&self, tab: &str, lang: crate::guide::Lang, opened: bool, run: &str) -> Option<String> {
        if let Err(e) = self.shared.host.set_locale(tab, Some(lang.code())).await {
            return Some(format!("locale not applied on this engine ({e}): the app under test renders in its own language, only the guide's texts are in {}", lang.strings().name));
        }
        if opened {
            if let Err(e) = self.script_call("reload", json!({ "tabId": tab }), None, run).await {
                tracing::debug!(error = %e, "devmcp: reload after setting the locale");
            }
        }
        None
    }

    /// Size the replay's tab to `vp` (and, for a tab it just opened, load
    /// its page again so the first document sees the viewport's size and
    /// user agent).
    async fn apply_viewport(&self, tab: &str, vp: &crate::layout::Viewport, opened: bool, run: &str) -> Result<crate::layout::ViewportRun, String> {
        let emulation = self.shared.host.set_viewport(tab, Some(vp)).await.map_err(|e| format!("could not set viewport {}: {e}", vp.label()))?;
        if opened {
            if let Err(e) = self.script_call("reload", json!({ "tabId": tab }), None, run).await {
                tracing::debug!(error = %e, "devmcp: reload after setting the viewport");
            }
        }
        Ok(crate::layout::ViewportRun { viewport: vp.clone(), emulation })
    }

    pub(crate) async fn execute(&self, p: Prepared) -> ToolOut {
        let control = Arc::clone(&p.saved.control);
        // Session 0's uploads read from this test's project, not from every client's.
        self.replay_root.lock().unwrap_or_else(std::sync::PoisonError::into_inner).clone_from(&p.ctx.root);
        let sized = p.saved.viewport.is_some().then(|| p.tab.clone());
        let localized = (p.saved.lang.is_some() && p.saved.locale_note.is_none()).then(|| p.tab.clone());
        let job = crate::script::ScriptJob {
            code: p.code,
            timeout: p.timeout,
            default_tab: Some(p.tab),
            project: Some(p.ctx),
            saved: Some(p.saved),
            cancel: Arc::clone(&control.cancel),
            run: control.run_id.clone(),
        };
        let out = self.run_job(job).await;
        *self.replay_root.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = None;
        if let Some(tab) = localized {
            if let Err(e) = self.shared.host.set_locale(&tab, None).await {
                tracing::debug!(error = %e, "devmcp: resetting the locale");
            }
        }
        if let Some(tab) = sized {
            // Give the tab back its own size (the next test of a collection
            // sets its own).
            if let Err(e) = self.shared.host.set_viewport(&tab, None).await {
                tracing::debug!(error = %e, "devmcp: resetting the viewport");
            }
        }
        out
    }

    /// `tests:progress` for a replay.
    #[allow(clippy::too_many_arguments)] // one event, its fields
    pub(crate) fn emit_progress(&self, sv: &SavedCtx, step_index: usize, step_name: &str, status: &'static str, action: Option<ProgressAction>, error: Option<String>, report_id: Option<&str>) {
        self.shared.host.on_test_progress(TestProgress {
            run_id: sv.control.run_id.clone(),
            test_id: sv.test_id.clone(),
            step_index,
            step_name: step_name.to_owned(),
            status,
            action,
            error,
            report_id: report_id.map(str::to_owned),
            ts: now_ms(),
        });
    }
}

// ── The app's side: replays started by the user ─────────────────────────────

/// A handle on a running server for the app's Tests panel: ▶ Play and the
/// controls. Cheap to clone; usable without holding whatever lock guards
/// the server.
pub struct Player<H: Host> {
    pub(crate) shared: Arc<crate::server::Shared<H>>,
}

impl<H: Host> Clone for Player<H> {
    fn clone(&self) -> Self {
        Self { shared: Arc::clone(&self.shared) }
    }
}

impl<H: Host> McpServer<H> {
    #[must_use]
    pub fn player(&self) -> Player<H> {
        Player { shared: Arc::clone(&self.shared) }
    }

    /// See [`Player::play`].
    ///
    /// # Errors
    ///
    /// As [`Player::play`].
    pub async fn play(&self, req: PlayRequest) -> Result<(String, String), String> {
        self.player().play(req).await
    }

    /// See [`Player::control`].
    ///
    /// # Errors
    ///
    /// As [`Player::control`].
    pub fn control(&self, run_id: &str, what: &str) -> Result<(), String> {
        self.player().control(run_id, what)
    }
}

impl<H: Host> Player<H> {
    /// The roots of every connected client that qualify as projects.
    #[must_use]
    pub fn client_roots(&self) -> Vec<PathBuf> {
        self.shared.all_client_roots()
    }

    /// [`Player::client_roots`] with the name of the client each root belongs to.
    #[must_use]
    pub fn client_roots_named(&self) -> Vec<(String, PathBuf)> {
        self.shared.client_roots_named()
    }

    /// ▶ Play from Astral: open a tab at the env's base URL (unless `tab_id`),
    /// then replay the test in the background with slow motion (default
    /// [`UI_SLOW_MO_MS`]) and the controls. Returns `(runId, tabId)`; progress
    /// arrives through [`Host::on_test_progress`] and
    /// [`Host::on_test_finished`].
    ///
    /// # Errors
    ///
    /// Unknown test, tests turned off, no tab could be opened.
    pub async fn play(&self, req: PlayRequest) -> Result<(String, String), String> {
        let handler = Arc::new(Handler::for_app(Arc::clone(&self.shared)));
        let slow = req.slow_mo_ms.unwrap_or(UI_SLOW_MO_MS);
        start_play(handler, &self.shared, req, slow).await
    }

    /// Pause, resume, step or stop a replay (`what`).
    ///
    /// # Errors
    ///
    /// An unknown run (it may have finished) or action.
    pub fn control(&self, run_id: &str, what: &str) -> Result<(), String> {
        let c = self.shared.control_of(run_id).ok_or_else(|| format!("no running test {}", clean_text(run_id, 40, false)))?;
        match what {
            "pause" => c.pause(),
            "resume" => c.resume(),
            "step" => c.step(),
            "stop" => c.stop(),
            other => return Err(format!("unknown control {other:?}")),
        }
        Ok(())
    }
}

/// Start a replay in the background as ▶ Play does, on `handler`'s session
/// (0 = the user's ▶, an agent's for `test_open_in_astral({play: true})`).
/// Returns `(runId, tabId)` once the tab is open and the run registered.
async fn start_play<H: Host>(handler: Arc<Handler<H>>, shared: &Arc<crate::server::Shared<H>>, req: PlayRequest, slow_mo_ms: u64) -> Result<(String, String), String> {
    let control = RunControl::new(new_run_id(), req.id.clone(), slow_mo_ms, req.step_mode);
    let p = handler.prepare(&req, Arc::clone(&control), UI_TIMEOUT).await?;
    let tab = p.tab.clone();
    shared.register_control(&control);
    let shared = Arc::clone(shared);
    let run_id = control.run_id.clone();
    tokio::spawn(async move {
        let out = handler.execute(p).await;
        if let Err(e) = out {
            tracing::warn!(error = %e, "devmcp: a replay failed to run");
        }
        shared.unregister_control(&control.run_id);
    });
    Ok((run_id, tab))
}

/// `settings` allows the test tools at all.
#[must_use]
pub fn tests_on(settings: &Settings) -> bool {
    settings.enabled && settings.groups.allows(ToolGroup::Tests)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn step_mode_lets_one_step_through_and_pause_waits_before_actions() {
        let c = RunControl::new("play-1".into(), "t".into(), 0, true);
        // Step mode: the first step waits until step().
        let c2 = Arc::clone(&c);
        let paused = Arc::new(AtomicBool::new(false));
        let p2 = Arc::clone(&paused);
        let gate = tokio::spawn(async move { c2.step_gate(move || p2.store(true, Ordering::SeqCst)).await });
        tokio::time::sleep(Duration::from_millis(80)).await;
        assert!(paused.load(Ordering::SeqCst) && !gate.is_finished());
        c.step();
        assert!(gate.await.unwrap().is_ok());
        // Still in step mode: the next step waits again.
        let c3 = Arc::clone(&c);
        let gate = tokio::spawn(async move { c3.step_gate(|| {}).await });
        tokio::time::sleep(Duration::from_millis(80)).await;
        assert!(!gate.is_finished());
        // Actions inside the released step are not held by step mode.
        assert!(tokio::time::timeout(Duration::from_millis(100), c.action_gate(|| {})).await.unwrap().is_ok());
        c.resume();
        assert!(gate.await.unwrap().is_ok());
        // Pause holds the next action; resume releases it.
        c.pause();
        let c4 = Arc::clone(&c);
        let act = tokio::spawn(async move { c4.action_gate(|| {}).await });
        tokio::time::sleep(Duration::from_millis(80)).await;
        assert!(!act.is_finished());
        c.resume();
        assert!(act.await.unwrap().is_ok());
        // Stop ends a wait with an error.
        c.pause();
        let c5 = Arc::clone(&c);
        let act = tokio::spawn(async move { c5.action_gate(|| {}).await });
        tokio::time::sleep(Duration::from_millis(50)).await;
        c.stop();
        assert_eq!(act.await.unwrap().unwrap_err(), STOPPED);
        assert!(c.step_gate(|| {}).await.is_err());
    }

    #[tokio::test]
    async fn slow_motion_delays_each_action() {
        let c = RunControl::new("play-2".into(), "t".into(), 150, false);
        let t0 = std::time::Instant::now();
        c.action_gate(|| {}).await.unwrap();
        assert!(t0.elapsed() >= Duration::from_millis(140));
    }

    #[test]
    fn a_tab_on_a_protected_origin_refuses_a_test_that_is_not_read_only() {
        use project::ReadOnlyClaim::Undeclared;
        let cfg = project::parse_config(r#"{"envs":{"local":{"baseUrl":"http://127.0.0.1:4555"},"prod":{"baseUrl":"https://app.example.com","protected":true}},"defaultEnv":"local"}"#).unwrap();
        let chk = |url: &str, ro: bool| check_tab_origin(&cfg, url, "pay", ro, Undeclared, None);
        let e = chk("https://app.example.com/account", false).unwrap_err();
        assert!(e.contains("pay") && e.contains("https://app.example.com"), "{e}");
        // The same origin written another way: trailing dot, default port, userinfo, a blob: wrapper.
        for u in ["https://app.example.com.:443/", "https://user:pw@app.example.com/", "https://APP.example.com", "blob:https://app.example.com/6f1c-uuid"] {
            assert!(chk(u, false).is_err(), "{u}");
        }
        // An origin that cannot be determined fails closed.
        for u in ["", "not a url", "data:text/html,hi", "file:///tmp/x.html", "about:srcdoc"] {
            assert!(chk(u, false).is_err(), "{u:?}");
        }
        // readOnly tests, other origins and a blank tab run.
        assert!(chk("https://app.example.com/", true).is_ok());
        assert!(chk("", true).is_ok());
        assert!(chk("http://127.0.0.1:4555/", false).is_ok());
        assert!(chk("about:blank", false).is_ok());
    }

    #[test]
    fn a_tab_on_a_protected_origin_refuses_translated_names_of_a_read_only_test() {
        use crate::guide::Lang;
        use project::ReadOnlyClaim::Undeclared;
        let cfg = project::parse_config(r#"{"envs":{"local":{"baseUrl":"http://127.0.0.1:4555"},"prod":{"baseUrl":"https://app.example.com","protected":true}},"defaultEnv":"local"}"#).unwrap();
        let sc = |names: &str| crate::guide_i18n::parse(&format!(r#"{{"version":1,"langs":["en","pl"],"title":{{"en":"A","pl":"B"}},"names":{names}}}"#)).unwrap();
        let with = sc(r#"{"Cancel":{"pl":"Usuń konto"}}"#).plan(Lang::Pl);
        let without = sc("{}").plan(Lang::Pl);
        let chk = |url: &str, p: &crate::guide_i18n::LangPlan| check_tab_origin(&cfg, url, "t", true, Undeclared, Some((p, Lang::Pl)));
        // readOnly, unprotected env chosen, tab on the protected origin: refused with names only.
        let e = chk("https://app.example.com./", &with).unwrap_err();
        assert!(e.contains("names are never applied there") && e.contains("the tab is on https://app.example.com"), "{e}");
        assert!(chk("https://app.example.com/", &without).is_ok());
        assert!(chk("http://127.0.0.1:4555/", &with).is_ok());
        assert!(chk("data:text/html,hi", &with).is_err());
        assert!(chk("data:text/html,hi", &without).is_ok());
    }

    #[test]
    fn names_never_apply_on_a_protected_origin_by_name_or_by_bare_url() {
        use crate::guide::Lang;
        let cfg = project::parse_config(r#"{"envs":{"local":{"baseUrl":"http://127.0.0.1:4555"},"prod":{"baseUrl":"https://app.example.com","protected":true}},"defaultEnv":"local"}"#).unwrap();
        let sc = |names: &str| crate::guide_i18n::parse(&format!(r#"{{"version":1,"langs":["en","pl"],"title":{{"en":"A","pl":"B"}},"names":{names}}}"#)).unwrap();
        let with = sc(r#"{"Cancel":{"pl":"Usuń konto"}}"#);
        let named = cfg.env(Some("prod")).unwrap().cloned();
        let local = cfg.env(Some("local")).unwrap().cloned();
        // A named protected env, and a bare URL of its origin (env_from_url says protected: false).
        let bare = env_from_url("https://app.example.com/some/path");
        assert!(bare.as_ref().is_some_and(|e| !e.protected));
        for env in [&named, &bare] {
            let e = language_plan(&cfg, env.as_ref(), "t", Some(&with), Lang::Pl).unwrap_err();
            assert!(e.contains("names are never applied there") && e.contains("https://app.example.com"), "{e}");
        }
        // Not silently dropped, and no other trust mode changes it: it is the config, not the trust.
        // An unprotected env applies them; a language with no entry has nothing to refuse.
        let p = language_plan(&cfg, local.as_ref(), "t", Some(&with), Lang::Pl).unwrap().unwrap();
        assert_eq!(p.names["Cancel"], "Usuń konto");
        assert!(language_plan(&cfg, named.as_ref(), "t", Some(&with), Lang::En).unwrap().unwrap().names.is_empty(), "en has no names: it runs");
        assert!(language_plan(&cfg, named.as_ref(), "t", Some(&sc("{}")), Lang::Pl).is_ok());
        assert!(language_plan(&cfg, named.as_ref(), "t", None, Lang::Pl).unwrap().is_none());
        assert!(language_plan(&cfg, bare.as_ref(), "t", Some(&with), Lang::Pl).is_err());
        // An unprotected bare URL.
        assert!(language_plan(&cfg, env_from_url("http://127.0.0.1:4555").as_ref(), "t", Some(&with), Lang::Pl).is_ok());
    }

    #[test]
    fn listing_finding_and_step_names() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("repo");
        std::fs::create_dir_all(root.join(".git")).unwrap();
        let tmp = dir.path().join("tmp");
        let meta = |id: &str, ticket: &str, temporary: bool, project_root: Option<&Path>| Meta {
            version: 1,
            id: id.into(),
            name: id.into(),
            ticket: Some(ticket.into()),
            env: None,
            base_url: None,
            credentials: vec![],
            record: RecordMode::Steps,
            author: Author::Agent,
            client: None,
            created_at: 1,
            updated_at: 1,
            temporary,
            expires_at: None,
            project_root: project_root.map(|p| p.display().to_string()),
            read_only: false,
            read_only_approved: false,
            viewports: vec![],
            layout_check: false,
        };
        saved::write(&saved::project_tests_dir(&root), &meta("login", "Perseusoft/astral#31", false, None), "await astral.step('Sign in', async () => {});\nawait astral.step(\"Pay\", () => 1);", false).unwrap();
        saved::write(&tmp, &meta("scratch", "Perseusoft/astral#32", true, Some(&root)), "1", false).unwrap();
        saved::write(&tmp, &meta("orphan", "x#1", true, Some(Path::new("/nowhere"))), "1", false).unwrap();
        let projects = known_projects(std::slice::from_ref(&root), std::slice::from_ref(&root));
        assert_eq!(projects.len(), 1, "a folder known twice counts once");
        let all = list_tests(&ReadOnlyTrust::Header, &projects, Some(&tmp), None, None, None);
        assert_eq!(all.len(), 3);
        let p = list_tests(&ReadOnlyTrust::Header, &projects, Some(&tmp), None, Some(&root), Some("ASTRAL#3"));
        assert_eq!(p.iter().map(|b| b.id.as_str()).collect::<Vec<_>>(), ["login", "scratch"]);
        assert_eq!(p[0].project_root.as_deref(), Some(root.display().to_string().as_str()));
        let (t, r) = find_test("login", None, &projects, Some(&tmp)).unwrap();
        assert_eq!(r.as_deref(), Some(root.as_path()));
        assert_eq!(step_names(&t.source), ["Sign in", "Pay"]);
        assert_eq!(find_test("scratch", None, &projects, Some(&tmp)).unwrap().1.as_deref(), Some(root.as_path()));
        assert!(find_test("orphan", None, &projects, Some(&tmp)).unwrap_err().contains("not one of Astral's projects"), "never reads a project it does not know");
        assert!(find_test("../x", None, &projects, Some(&tmp)).is_err());
        let d = test_detail(&ReadOnlyTrust::Header, &t, Some(&root), None);
        assert_eq!(d["test"]["slug"], "login");
        assert_eq!(d["steps"], json!(["Sign in", "Pay"]));
    }

    #[test]
    fn report_ids_are_found_from_run_ids() {
        remember_report("play-abc", "20261104-120000-login");
        assert_eq!(report_of_run("play-abc").as_deref(), Some("20261104-120000-login"));
        assert_eq!(report_of_run("20261104-120000-x").as_deref(), Some("20261104-120000-x"));
        assert!(report_of_run("play-nope").is_none());
    }
}
