//! Collections of saved tests (#36): run a project's `collections.<id>` in
//! order against one env, in one visible tab, and write a summary report
//! that links every test's own report.
//!
//! The rules (what a collection is, unknown test ids, protected envs) live
//! in `project.rs` so any runner shares them; this is the in-app runner,
//! used by the `collection_run` MCP tool and by ▶ Play on a collection in
//! Astral's Tests panel. On a protected env the tests that are not
//! `readOnly` are skipped, each with the refusal of
//! [`project::check_protected`].
//!
//! Each run leaves `<data_dir>/astral/collection-runs/<id>/report.json` and
//! `report.html` (English, self-contained), next to `test-runs/`.

use std::collections::HashMap;
use std::fmt::Write as _;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use crate::approvals::ReadOnlyTrust;
use crate::capture::clean_text;
use crate::history;
use crate::project::{self, ProjectConfig};
use crate::report_html::esc;
use crate::saved;
use crate::savedexec::{self, PlayRequest, RunControl};
use crate::server::{arg_str, arg_u64, now_ms, require, Handler, Host, Out, ToolOut};
use crate::testrun;

pub const COLLECTION_RUNS_DIR: &str = "collection-runs";
/// Collection run folders kept.
pub const KEEP_RUNS: usize = 50;
pub const REPORT_VERSION: u32 = 1;

/// `<data_dir>/astral/collection-runs`, from the test runs folder.
#[must_use]
pub fn collection_runs_dir(runs_root: &Path) -> PathBuf {
    runs_root.parent().unwrap_or(runs_root).join(COLLECTION_RUNS_DIR)
}

/// One test of a collection run.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CollectionTestResult {
    pub id: String,
    pub name: String,
    pub read_only: bool,
    /// `pending` | `running` | `passed` | `failed` | `stopped` | `skipped`.
    pub status: String,
    /// The run folder id (`test_run_get`), once its report exists.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run_id: Option<String>,
    /// The replay id (`play-…`): `tests:progress` / `tests:finished` and the controls.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub replay_id: Option<String>,
    /// The test's `report.html`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub report_path: Option<String>,
    #[serde(default)]
    pub duration_ms: u64,
    /// Why it was skipped or failed before running (English).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    /// The viewport of this run of the test (#39): one entry per test ×
    /// viewport when the collection or the test lists viewports.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub viewport: Option<String>,
}

impl CollectionTestResult {
    /// `login [mobile]`, or the id alone.
    #[must_use]
    pub fn label(&self) -> String {
        match &self.viewport {
            Some(v) => format!("{} [{v}]", self.id),
            None => self.id.clone(),
        }
    }
}

/// A collection run: the `tests:collection` event, `report.json` and the
/// `collection_run` result.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CollectionRun {
    pub version: u32,
    /// `col-…`: events and stop.
    pub collection_run_id: String,
    /// The report folder id, once written.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub report_id: Option<String>,
    pub collection_id: String,
    pub name: String,
    pub project_root: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub env: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_url: Option<String>,
    pub protected: bool,
    /// `running` | `passed` | `failed` | `stopped` | `skipped` (nothing ran).
    pub status: String,
    /// The tab the tests run in, once open.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tab_id: Option<String>,
    /// 0-based index of the test running now (or the last one).
    pub current: usize,
    pub total: usize,
    pub passed: usize,
    pub failed: usize,
    pub skipped: usize,
    pub per_test: Vec<CollectionTestResult>,
    pub started_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ended_at: Option<i64>,
    pub duration_ms: u64,
    /// Who started it: `Astral` (▶ Play) or the MCP client.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub started_by: Option<String>,
    /// `report.html` of the collection run (`''` until it ends).
    #[serde(default)]
    pub report_html: String,
    #[serde(default)]
    pub report_json: String,
    pub ts: i64,
}

impl CollectionRun {
    fn recount(&mut self) {
        self.passed = self.per_test.iter().filter(|t| t.status == "passed").count();
        self.failed = self.per_test.iter().filter(|t| t.status == "failed").count();
        self.skipped = self.per_test.iter().filter(|t| t.status == "skipped").count();
    }

    /// The overall status once every test is settled.
    #[must_use]
    pub fn final_status(&self, stopped: bool) -> &'static str {
        if stopped || self.per_test.iter().any(|t| t.status == "stopped") {
            "stopped"
        } else if self.failed > 0 {
            "failed"
        } else if self.passed > 0 {
            "passed"
        } else {
            "skipped"
        }
    }

    /// `passed/total` and one line per test, for the agent.
    #[must_use]
    pub fn lines(&self) -> String {
        let mut s = format!(
            "collection {} «{}» on env {}{}: {} — {} passed, {} failed, {} skipped of {}",
            self.collection_id,
            self.name,
            self.env.as_deref().unwrap_or("(test default)"),
            if self.protected { " (protected)" } else { "" },
            self.status,
            self.passed,
            self.failed,
            self.skipped,
            self.total
        );
        for (i, t) in self.per_test.iter().enumerate() {
            let _ = write!(s, "\n{}. {} {} {}ms", i + 1, t.label(), t.status, t.duration_ms);
            if let Some(r) = &t.run_id {
                let _ = write!(s, " run {r}");
            }
            if let Some(r) = &t.reason {
                let _ = write!(s, " — {}", r.chars().take(300).collect::<String>());
            }
        }
        if !self.report_html.is_empty() {
            let _ = write!(s, "\nreport: {}", self.report_html);
        }
        s
    }
}

// ── Stop ─────────────────────────────────────────────────────────────────────

/// A running collection: stop ends the test running now and skips the rest.
pub struct CollectionControl {
    pub id: String,
    cancel: AtomicBool,
    current: Mutex<Option<Arc<RunControl>>>,
}

impl CollectionControl {
    fn new(id: String) -> Arc<Self> {
        Arc::new(Self { id, cancel: AtomicBool::new(false), current: Mutex::new(None) })
    }
    pub fn stop(&self) {
        self.cancel.store(true, Ordering::SeqCst);
        if let Some(c) = self.current.lock().unwrap_or_else(std::sync::PoisonError::into_inner).as_ref() {
            c.stop();
        }
    }
    #[must_use]
    pub fn stopped(&self) -> bool {
        self.cancel.load(Ordering::SeqCst)
    }
    fn set_current(&self, c: Option<Arc<RunControl>>) {
        *self.current.lock().unwrap_or_else(std::sync::PoisonError::into_inner) = c;
    }
}

fn running() -> &'static Mutex<HashMap<String, Arc<CollectionControl>>> {
    static M: OnceLock<Mutex<HashMap<String, Arc<CollectionControl>>>> = OnceLock::new();
    M.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Stop a running collection.
///
/// # Errors
///
/// No such running collection.
pub fn stop(collection_run_id: &str) -> Result<(), String> {
    let c = running().lock().unwrap_or_else(std::sync::PoisonError::into_inner).get(collection_run_id).cloned();
    c.ok_or_else(|| format!("no running collection {}", clean_text(collection_run_id, 40, false)))?.stop();
    Ok(())
}

fn new_collection_run_id() -> String {
    use ring::rand::SecureRandom as _;
    let mut b = [0u8; 6];
    let _ = ring::rand::SystemRandom::new().fill(&mut b);
    format!("col-{}", crate::transport::hex(&b))
}

// ── Planning (pure) ──────────────────────────────────────────────────────────

/// What a collection run will do, before anything runs.
#[derive(Debug, Clone)]
pub struct Plan {
    pub collection: project::Collection,
    pub env: Option<project::EnvConfig>,
    pub protected: bool,
    /// `(test, skip reason)` in order.
    pub tests: Vec<(saved::SavedTest, Option<String>)>,
    /// Per test (same order): may it run on a protected env, as the host that
    /// planned the run counts it.
    pub read_only: Vec<bool>,
    /// Per test (same order): its viewports (empty: one run at the tab's
    /// own size) and whether its layout is checked (#39).
    pub viewports: Vec<(Vec<crate::layout::Viewport>, bool)>,
}

/// One run of a collection: a test at a viewport.
#[derive(Debug, Clone)]
pub struct Cell {
    /// Index into [`Plan::tests`].
    pub test: usize,
    pub viewport: Option<crate::layout::Viewport>,
    pub layout_check: bool,
}

impl Plan {
    /// The test × viewport matrix, in run order: each test at each of its
    /// viewports before the next test.
    #[must_use]
    pub fn cells(&self) -> Vec<Cell> {
        let mut out = Vec::new();
        for (i, (vps, check)) in self.viewports.iter().enumerate() {
            if vps.is_empty() {
                out.push(Cell { test: i, viewport: None, layout_check: *check });
            }
            for v in vps {
                out.push(Cell { test: i, viewport: Some(v.clone()), layout_check: *check });
            }
        }
        out
    }
}

/// Check a collection against its project and pick the env: unknown
/// collection or test ids are errors; on a protected env, tests that are
/// not `readOnly` get the refusal as their skip reason.
///
/// # Errors
///
/// Unknown collection, unknown test ids, unknown env.
pub fn plan(trust: &ReadOnlyTrust, root: &Path, cfg: &ProjectConfig, collection_id: &str, env: Option<&str>) -> Result<Plan, String> {
    project::check_collections(cfg, root).map_err(|e| format!(".astral/{}: {e}", project::CONFIG_FILE))?;
    let c = cfg.collection(collection_id)?.clone();
    let env = cfg.env(env)?.cloned();
    let protected = env.as_ref().is_some_and(|e| cfg.is_protected(e));
    let dir = saved::project_tests_dir(root);
    let mut tests = Vec::with_capacity(c.tests.len());
    let mut read_only = Vec::with_capacity(c.tests.len());
    let mut viewports = Vec::with_capacity(c.tests.len());
    for id in &c.tests {
        let t = saved::read(&dir, id)?;
        let ro = trust.runs_on_protected(Some(root), &t);
        let skip = project::check_protected_claim(cfg, env.as_ref(), &t.meta.id, ro, trust.claim(&t)).err();
        read_only.push(ro);
        viewports.push(crate::layout::plan_for(cfg, &t.meta, Some(&c))?);
        tests.push((t, skip));
    }
    Ok(Plan { collection: c, env, protected, tests, read_only, viewports })
}

/// The run's starting state: every test × viewport pending (or skipped).
fn initial(plan: &Plan, id: &str, root: &Path, started_by: Option<String>) -> CollectionRun {
    let per_test = plan
        .cells()
        .iter()
        .map(|cell| {
            let (t, skip) = &plan.tests[cell.test];
            CollectionTestResult {
                id: t.meta.id.clone(),
                name: t.meta.name.clone(),
                read_only: plan.read_only[cell.test],
                status: if skip.is_some() { "skipped" } else { "pending" }.into(),
                run_id: None,
                replay_id: None,
                report_path: None,
                duration_ms: 0,
                reason: skip.clone(),
                viewport: cell.viewport.as_ref().map(|v| v.name.clone()),
            }
        })
        .collect::<Vec<_>>();
    let now = now_ms();
    let mut r = CollectionRun {
        version: REPORT_VERSION,
        collection_run_id: id.to_owned(),
        report_id: None,
        collection_id: plan.collection.id.clone(),
        name: plan.collection.name.clone(),
        project_root: root.display().to_string(),
        env: plan.env.as_ref().map(|e| e.name.clone()),
        base_url: plan.env.as_ref().map(|e| e.base_url.to_string()),
        protected: plan.protected,
        status: "running".into(),
        tab_id: None,
        current: 0,
        total: per_test.len(),
        passed: 0,
        failed: 0,
        skipped: 0,
        per_test,
        started_at: now,
        ended_at: None,
        duration_ms: 0,
        started_by,
        report_html: String::new(),
        report_json: String::new(),
        ts: now,
    };
    r.recount();
    r
}

// ── Report ───────────────────────────────────────────────────────────────────

const STYLE: &str = r"
:root{--bg:#0f1115;--card:#171a21;--line:#2a2f3a;--text:#e7e9ee;--muted:#9aa3b2;--ok:#2fb67c;--bad:#e5484d;--run:#d4a72c}
@media (prefers-color-scheme: light){:root{--bg:#f6f7f9;--card:#fff;--line:#e2e5ea;--text:#16181d;--muted:#5d6675}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:14px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif}
main{max-width:1000px;margin:0 auto;padding:24px}h1{font-size:22px;margin:0 0 4px}.meta{color:var(--muted);font-size:13px}
.badge{display:inline-block;padding:2px 10px;border-radius:999px;font-weight:600;font-size:12px;color:#fff;vertical-align:middle;background:var(--muted)}
.passed{background:var(--ok)}.failed{background:var(--bad)}.stopped,.running{background:var(--run)}
.summary{display:flex;gap:12px;flex-wrap:wrap;margin:16px 0 24px}.stat{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:10px 16px;min-width:110px}.stat b{display:block;font-size:20px}
table{border-collapse:collapse;width:100%;background:var(--card);border:1px solid var(--line);border-radius:10px}td,th{border-bottom:1px solid var(--line);padding:8px 10px;text-align:left;vertical-align:top}
th{color:var(--muted);font-size:12px;text-transform:uppercase;letter-spacing:.04em}.why{color:var(--muted);font-size:12px}a{color:inherit}
footer{color:var(--muted);font-size:12px;margin-top:24px}
";

fn ms_label(ms: u64) -> String {
    if ms < 1000 {
        format!("{ms} ms")
    } else {
        #[allow(clippy::cast_precision_loss)]
        let s = ms as f64 / 1000.0;
        format!("{s:.1} s")
    }
}

/// The collection report as one self-contained English page. Each test's
/// report is linked relatively (`../../test-runs/<id>/report.html`), only
/// for run folder ids this crate makes.
#[must_use]
pub fn render_html(r: &CollectionRun) -> String {
    let mut h = String::new();
    let _ = write!(
        h,
        "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>Collection: {}</title><style>{STYLE}</style></head><body><main>",
        esc(&r.name)
    );
    let _ = write!(h, "<h1>{} <span class=\"badge {}\">{}</span></h1>", esc(&r.name), esc(&r.status), esc(&capitalized(&r.status)));
    let _ = write!(
        h,
        "<div class=\"meta\">Collection <code>{}</code> · env {}{} · {} · {}</div>",
        esc(&r.collection_id),
        esc(r.env.as_deref().unwrap_or("(test default)")),
        if r.protected { " (protected: readOnly tests only)" } else { "" },
        esc(&testrun::utc_string(r.started_at)),
        esc(&ms_label(r.duration_ms))
    );
    if let Some(u) = &r.base_url {
        let _ = write!(h, "<div class=\"meta\">Base URL {}</div>", esc(u));
    }
    if let Some(b) = &r.started_by {
        let _ = write!(h, "<div class=\"meta\">Started by {}</div>", esc(b));
    }
    let _ = write!(
        h,
        "<div class=\"summary\"><div class=\"stat\"><b>{}</b>Tests</div><div class=\"stat\"><b>{}</b>Passed</div><div class=\"stat\"><b>{}</b>Failed</div><div class=\"stat\"><b>{}</b>Skipped</div></div>",
        r.total, r.passed, r.failed, r.skipped
    );
    h.push_str("<table><thead><tr><th>#</th><th>Test</th><th>Status</th><th>Duration</th><th>Report</th></tr></thead><tbody>");
    for (i, t) in r.per_test.iter().enumerate() {
        let link = t.run_id.as_deref().filter(|id| testrun::valid_run_id(id)).map_or_else(|| "—".to_owned(), |id| format!("<a href=\"../../test-runs/{id}/report.html\">{id}</a>"));
        let _ = write!(
            h,
            "<tr><td>{}</td><td>{}<div class=\"why\"><code>{}</code>{}</div>{}</td><td><span class=\"badge {}\">{}</span></td><td>{}</td><td>{link}</td></tr>",
            i + 1,
            esc(&t.name),
            esc(&t.label()),
            if t.read_only { " · readOnly" } else { "" },
            t.reason.as_deref().map(|w| format!("<div class=\"why\">{}</div>", esc(w))).unwrap_or_default(),
            esc(&t.status),
            esc(&capitalized(&t.status)),
            esc(&ms_label(t.duration_ms))
        );
    }
    h.push_str("</tbody></table><footer>Written by Astral. Each test links to its own report (steps, screenshots, failing requests).</footer></main></body></html>");
    h
}

fn capitalized(s: &str) -> String {
    let mut c = s.chars();
    c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_default()
}

/// Write `report.json` and `report.html` in a new folder under `root`, and
/// prune old ones. Fills in the report fields of `r`.
///
/// # Errors
///
/// I/O.
pub fn write_report(root: &Path, r: &mut CollectionRun) -> std::io::Result<PathBuf> {
    let (id, dir) = testrun::create_run_dir(root, r.started_at, &r.collection_id)?;
    r.report_id = Some(id.clone());
    r.report_html = dir.join("report.html").display().to_string();
    r.report_json = dir.join("report.json").display().to_string();
    testrun::write_private(&dir.join("report.json"), &serde_json::to_vec_pretty(r).map_err(std::io::Error::other)?)?;
    testrun::write_private(&dir.join("report.html"), render_html(r).as_bytes())?;
    testrun::prune(root, KEEP_RUNS, Some(&id));
    Ok(dir)
}

// ── Running ──────────────────────────────────────────────────────────────────

/// What to run.
#[derive(Debug, Clone)]
pub struct CollectionRequest {
    pub project_root: PathBuf,
    pub collection_id: String,
    pub env: Option<String>,
    pub record: Option<String>,
    pub slow_mo_ms: u64,
    /// The guide's language for every test of this run.
    pub lang: Option<crate::guide::Lang>,
}

impl<H: Host> Handler<H> {
    /// Plan the run (strict config load, protected rule) on a blocking thread.
    async fn plan_collection(&self, req: &CollectionRequest) -> Result<Plan, String> {
        let (root, id, env) = (req.project_root.clone(), req.collection_id.clone(), req.env.clone());
        let trust = self.shared.host.read_only_trust();
        tokio::task::spawn_blocking(move || {
            let cfg = project::load_config(&root)?.ok_or("this project has no .astral/config.json, so no collections")?;
            plan(&trust, &root, &cfg, &id, env.as_deref())
        })
        .await
        .map_err(|e| e.to_string())?
    }

    /// Run a planned collection in order, one test at a time in the same
    /// tab (a new one at the env's base URL for the first test, or when the
    /// user closed it), emitting `tests:collection` on every change. Writes
    /// the report at the end.
    async fn run_planned(&self, plan: Plan, req: CollectionRequest, ctl: Arc<CollectionControl>, per_test: Duration, started_by: Option<String>) -> CollectionRun {
        let mut run = initial(&plan, &ctl.id, &req.project_root, started_by);
        let host = &self.shared.host;
        host.on_collection_progress(run.clone());
        let mut tab: Option<String> = None;
        for (slot, cell) in plan.cells().into_iter().enumerate() {
            let (t, skip) = &plan.tests[cell.test];
            if skip.is_some() {
                continue;
            }
            if ctl.stopped() {
                run.per_test[slot].status = "skipped".into();
                run.per_test[slot].reason = Some("the collection was stopped before this test".into());
                continue;
            }
            if self.shared.test_running(&t.meta.id) {
                run.per_test[slot].status = "skipped".into();
                run.per_test[slot].reason = Some(format!("{} was already running", t.meta.id));
                continue;
            }
            run.current = slot;
            let control = RunControl::new(format!("{}-{}", ctl.id.replace("col-", "play-"), slot + 1), t.meta.id.clone(), req.slow_mo_ms, false);
            let mut preq = PlayRequest {
                id: t.meta.id.clone(),
                project_root: Some(req.project_root.clone()),
                env: plan.env.as_ref().map(|e| e.name.clone()),
                record: req.record.clone(),
                slow_mo_ms: Some(req.slow_mo_ms),
                step_mode: false,
                tab_id: tab.clone(),
                viewport: cell.viewport.clone(),
                layout_check: Some(cell.layout_check),
                lang: req.lang,
            };
            let mut prepared = self.prepare(&preq, Arc::clone(&control), per_test).await;
            // Only a closed tab falls back to a new one; a protected-origin refusal is final.
            if prepared.as_ref().is_err_and(|e| e.contains("does not exist or is not shared with AI")) && preq.tab_id.is_some() {
                // The tab was closed: open a new one.
                preq.tab_id = None;
                prepared = self.prepare(&preq, Arc::clone(&control), per_test).await;
            }
            let mut p = match prepared {
                Ok(p) => p,
                Err(e) => {
                    run.per_test[slot].status = "failed".into();
                    run.per_test[slot].reason = Some(e);
                    run.recount();
                    run.ts = now_ms();
                    host.on_collection_progress(run.clone());
                    continue;
                }
            };
            p.saved.collection_run = Some(ctl.id.clone());
            tab = Some(p.tab.clone());
            run.tab_id = tab.clone();
            run.per_test[slot].status = "running".into();
            run.per_test[slot].replay_id = Some(control.run_id.clone());
            run.ts = now_ms();
            host.on_collection_progress(run.clone());
            self.shared.register_control(&control);
            ctl.set_current(Some(Arc::clone(&control)));
            let out = self.execute(p).await;
            ctl.set_current(None);
            self.shared.unregister_control(&control.run_id);
            let report = savedexec::report_of_run(&control.run_id).and_then(|id| host.test_runs_dir().and_then(|root| testrun::read_report(&root, &id).ok()));
            let slot_r = &mut run.per_test[slot];
            if let Some((rep, dir)) = report {
                slot_r.status = if rep.stopped { "stopped".into() } else { rep.status.as_str().into() };
                slot_r.run_id = Some(rep.id.clone());
                slot_r.report_path = Some(dir.join("report.html").display().to_string());
                slot_r.duration_ms = rep.duration_ms;
                slot_r.reason = rep.error.clone().map(|e| e.chars().take(500).collect());
            } else {
                slot_r.status = if control.stopped() { "stopped".into() } else { "failed".into() };
                slot_r.reason = Some(out.err().unwrap_or_else(|| "the test recorded no report".into()).chars().take(500).collect());
            }
            run.recount();
            run.ts = now_ms();
            host.on_collection_progress(run.clone());
        }
        run.recount();
        run.status = run.final_status(ctl.stopped()).into();
        let now = now_ms();
        run.ended_at = Some(now);
        run.duration_ms = u64::try_from(now.saturating_sub(run.started_at)).unwrap_or(0);
        if let Some(runs) = host.test_runs_dir() {
            let dir = collection_runs_dir(&runs);
            let mut r2 = run.clone();
            match tokio::task::spawn_blocking(move || write_report(&dir, &mut r2).map(|_| r2)).await {
                Ok(Ok(r2)) => run = r2,
                Ok(Err(e)) => tracing::warn!(error = %e, "devmcp: could not write a collection report"),
                Err(e) => tracing::warn!(error = %e, "devmcp: could not write a collection report"),
            }
        }
        run.ts = now_ms();
        host.on_collection_progress(run.clone());
        run
    }

    // ── MCP tools ───────────────────────────────────────────────────────────

    pub(crate) async fn collections_list(&self, args: &Map<String, Value>) -> ToolOut {
        let Some((root, _)) = self.pick_project(arg_str(args, "project")).await? else {
            return Err("no project: collections live in a project's .astral/config.json (your client's root, or a folder the user added in Astral)".into());
        };
        let r2 = root.clone();
        let (cfg, problem, tests) = tokio::task::spawn_blocking(move || -> Result<_, String> {
            let cfg = project::load_config(&r2)?.unwrap_or_default();
            let problem = project::check_collections(&cfg, &r2).err();
            let tests = saved::list(&saved::project_tests_dir(&r2));
            Ok((cfg, problem, tests))
        })
        .await
        .map_err(|e| e.to_string())??;
        let trust = self.shared.host.read_only_trust();
        let ro = |t: &saved::SavedTest| trust.runs_on_protected(Some(&root), t);
        let mut body = String::new();
        for c in cfg.collections.values() {
            let names: Vec<String> = c
                .tests
                .iter()
                .map(|id| match tests.iter().find(|t| &t.meta.id == id) {
                    Some(t) => format!("{id}{}", if ro(t) { " [readOnly]" } else { "" }),
                    None => format!("{id} [missing]"),
                })
                .collect();
            let _ = writeln!(body, "{} «{}»: {}", c.id, c.name, if names.is_empty() { "(empty)".to_owned() } else { names.join(" → ") });
        }
        for e in cfg.envs.values() {
            let _ = writeln!(body, "env {}{}: {}", e.name, if e.protected { " (protected: readOnly tests only)" } else { "" }, e.base_url);
        }
        if let Some(p) = &problem {
            let _ = writeln!(body, "error: {p}");
        }
        if cfg.collections.is_empty() {
            body.push_str("(no collections: add {\"collections\": {\"<id>\": {\"name\": \"…\", \"tests\": [\"<test id>\", …]}}} to .astral/config.json)");
        }
        let data = json!({
            "projectRoot": root.display().to_string(),
            "collections": cfg.collections.values().map(|c| json!({
                "id": c.id, "name": c.name,
                "tests": c.tests.iter().map(|id| json!({"id": id, "readOnly": tests.iter().find(|t| &t.meta.id == id).map(ro), "exists": tests.iter().any(|t| &t.meta.id == id)})).collect::<Vec<_>>(),
            })).collect::<Vec<_>>(),
            "envs": cfg.envs.values().map(|e| json!({"name": e.name, "baseUrl": e.base_url.as_str(), "protected": e.protected})).collect::<Vec<_>>(),
            "defaultEnv": cfg.default_env,
            "error": problem,
        });
        Ok(Out::Lines {
            what: "the project's test collections (.astral/config.json, written by people and agents)".into(),
            body: body.trim_end().to_owned(),
            trailer: "collection_run({id, env}) runs one in order in a visible tab and returns a pass/fail summary with each test's report. On a protected env only readOnly tests run; the others are skipped.".into(),
            data,
        })
    }

    pub(crate) async fn collection_run_tool(&self, args: &Map<String, Value>) -> ToolOut {
        let id = require(args, "id")?.to_owned();
        if !savedexec::tests_on(&self.shared.host.settings()) {
            return Err("tests are off: turn on Developer mode, scripts and tests in Astral → Settings → Developer".into());
        }
        let Some((root, _)) = self.pick_project(arg_str(args, "project")).await? else {
            return Err("no project: collections live in a project's .astral/config.json".into());
        };
        let slow = match arg_u64(args, "slowMoMs") {
            None => 0,
            Some(n) if n <= savedexec::MAX_SLOW_MO_MS => n,
            Some(_) => return Err(format!("slowMoMs must be an integer from 0 to {}", savedexec::MAX_SLOW_MO_MS)),
        };
        if let Some(m) = arg_str(args, "record") {
            testrun::RecordMode::parse(m).ok_or("record must be 'off', 'steps', 'actions' or 'video'")?;
        }
        let langs = crate::guide_i18n::langs_arg(args)?;
        let mut req = CollectionRequest { project_root: root, collection_id: id, env: arg_str(args, "env").map(str::to_owned), record: arg_str(args, "record").map(str::to_owned), slow_mo_ms: slow, lang: None };
        let plan = self.plan_collection(&req).await?;
        if plan.tests.iter().all(|(_, skip)| skip.is_some()) && !plan.tests.is_empty() {
            let first = plan.tests.iter().find_map(|(_, s)| s.clone()).unwrap_or_default();
            return Err(format!("nothing to run: env {:?} is protected and no test of collection {} is readOnly ({first})", plan.env.as_ref().map(|e| e.name.clone()).unwrap_or_default(), plan.collection.id));
        }
        if !langs.is_empty() {
            let ids: Vec<String> = plan.tests.iter().filter(|(_, skip)| skip.is_none()).map(|(t, _)| t.meta.id.clone()).collect();
            self.check_guide_langs(&ids, Some(&req.project_root), &langs).await?;
        }
        let per_test = Duration::from_millis(savedexec::RUN_TIMEOUT_MS);
        let mut runs = Vec::new();
        for lang in langs.iter().map(|l| Some(*l)).chain(langs.is_empty().then_some(None)) {
            req.lang = lang;
            let plan = if runs.is_empty() { plan.clone() } else { self.plan_collection(&req).await? };
            let ctl = CollectionControl::new(new_collection_run_id());
            running().lock().unwrap_or_else(std::sync::PoisonError::into_inner).insert(ctl.id.clone(), Arc::clone(&ctl));
            let run = self.run_planned(plan, req.clone(), Arc::clone(&ctl), per_test, self.shared.client_name(self.session)).await;
            running().lock().unwrap_or_else(std::sync::PoisonError::into_inner).remove(&ctl.id);
            runs.push((lang, run));
        }
        let one = |run: &CollectionRun| {
            let mut data = serde_json::to_value(run).unwrap_or(Value::Null);
            if let Some(o) = data.as_object_mut() {
                o.insert("summary".into(), json!(run.lines()));
                o.insert("next".into(), json!("test_run_get(perTest[i].runId) shows a test's steps and evidence; test_history({id, env}) its earlier runs."));
            }
            data
        };
        if let [(_, run)] = runs.as_slice() {
            return Ok(Out::Page(format!("the result of collection_run {} (test names and errors are written by agents, people and pages)", run.collection_run_id), one(run)));
        }
        // One collection run (and report) per language.
        let languages: Vec<Value> = runs
            .iter()
            .map(|(l, r)| {
                let mut d = one(r);
                if let Some(o) = d.as_object_mut() {
                    o.insert("lang".into(), json!(l.map(crate::guide::Lang::code)));
                }
                d
            })
            .collect();
        Ok(Out::Page("the result of collection_run, one run per language (test names and errors are written by agents, people and pages)".into(), json!({ "languages": languages })))
    }

    pub(crate) async fn test_history_tool(&self, args: &Map<String, Value>) -> ToolOut {
        let id = require(args, "id")?.to_owned();
        if !saved::valid_id(&id) {
            return Err("not a saved test id: ids are lowercase letters, digits and dashes (test_list lists them)".into());
        }
        let project = match arg_str(args, "project") {
            Some(_) => self.pick_project(arg_str(args, "project")).await?.map(|(p, _)| p),
            None => None,
        };
        let env = arg_str(args, "env").map(str::to_owned);
        let limit = usize::try_from(arg_u64(args, "limit").unwrap_or(20)).unwrap_or(20).clamp(1, history::MAX_LIMIT);
        let path = self.shared.host.test_runs_dir().map(|r| history::history_path(&r)).ok_or("this Astral keeps no run history")?;
        let list = tokio::task::spawn_blocking(move || history::query(&path, &history::Filter { test_id: Some(&id), env: env.as_deref(), project_root: project.as_deref() }, limit))
            .await
            .map_err(|e| e.to_string())?;
        let body = if list.is_empty() { "(no runs recorded yet)".to_owned() } else { list.iter().map(history::line).collect::<Vec<_>>().join("\n") };
        let passed = list.iter().filter(|e| e.status == "passed").count();
        Ok(Out::Lines {
            what: "the saved test's run history (kept on this machine only)".into(),
            body,
            trailer: format!("{} runs shown, {passed} passed, newest first. test_run_get(<run>) opens one.", list.len()),
            data: json!({ "runs": list }),
        })
    }
}

// ── The app's side ───────────────────────────────────────────────────────────

impl<H: Host> savedexec::Player<H> {
    /// ▶ Play on a collection: plan it (errors come back at once), then run
    /// it in the background with slow motion (default
    /// [`savedexec::UI_SLOW_MO_MS`]). Returns the collection run id; progress
    /// arrives through [`Host::on_collection_progress`] and each test's
    /// `tests:progress` / `tests:finished`.
    ///
    /// # Errors
    ///
    /// Tests off, no config, unknown collection, test or env, nothing runnable.
    pub async fn play_collection(&self, req: CollectionRequest) -> Result<String, String> {
        let handler = Arc::new(Handler::for_app(Arc::clone(&self.shared)));
        if !savedexec::tests_on(&handler.shared.host.settings()) {
            return Err("tests are off: turn on Developer mode, scripts and tests in Astral → Settings → Developer".into());
        }
        let plan = handler.plan_collection(&req).await?;
        if plan.tests.iter().all(|(_, skip)| skip.is_some()) {
            return Err(if plan.tests.is_empty() {
                format!("collection {} has no tests", plan.collection.id)
            } else {
                format!("nothing to run: env {:?} is protected and no test of collection {} is readOnly", plan.env.as_ref().map(|e| e.name.clone()).unwrap_or_default(), plan.collection.id)
            });
        }
        let ctl = CollectionControl::new(new_collection_run_id());
        running().lock().unwrap_or_else(std::sync::PoisonError::into_inner).insert(ctl.id.clone(), Arc::clone(&ctl));
        let id = ctl.id.clone();
        tokio::spawn(async move {
            let _ = handler.run_planned(plan, req, Arc::clone(&ctl), savedexec::UI_TIMEOUT, Some("Astral".into())).await;
            running().lock().unwrap_or_else(std::sync::PoisonError::into_inner).remove(&ctl.id);
        });
        Ok(id)
    }

    /// Stop a collection run: the test running now stops, the rest are skipped.
    ///
    /// # Errors
    ///
    /// No such running collection.
    pub fn stop_collection(&self, collection_run_id: &str) -> Result<(), String> {
        stop(collection_run_id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::saved::{Author, Meta};
    use crate::testrun::RecordMode;

    fn save(root: &Path, id: &str, read_only: bool) {
        let meta = Meta {
            version: 1,
            id: id.into(),
            name: format!("Test {id}"),
            ticket: None,
            env: None,
            base_url: None,
            credentials: vec![],
            record: RecordMode::Steps,
            author: Author::Agent,
            client: None,
            created_at: 1,
            updated_at: 1,
            temporary: false,
            expires_at: None,
            project_root: None,
            read_only,
            read_only_approved: read_only,
            viewports: vec![],
            layout_check: false,
        };
        saved::write(&saved::project_tests_dir(root), &meta, "1", false).unwrap();
    }

    const CFG: &str = r#"{"envs": {"local": {"baseUrl": "http://127.0.0.1:4555"}, "prod": {"baseUrl": "https://devlab.test", "protected": true}},
        "defaultEnv": "local", "collections": {"smoke": {"name": "Smoke <b>", "tests": ["login", "checkout", "home"]}}}"#;

    #[test]
    fn a_plan_skips_writing_tests_on_a_protected_env() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        save(root, "login", true);
        save(root, "checkout", false);
        let cfg = project::parse_config(CFG).unwrap();
        let e = plan(&ReadOnlyTrust::Header, root, &cfg, "smoke", None).unwrap_err();
        assert!(e.contains("no saved test home"), "unknown ids are an error: {e}");
        save(root, "home", true);
        assert!(plan(&ReadOnlyTrust::Header, root, &cfg, "nope", None).unwrap_err().contains("no collection"));
        assert!(plan(&ReadOnlyTrust::Header, root, &cfg, "smoke", Some("staging")).unwrap_err().contains("no env"));
        let local = plan(&ReadOnlyTrust::Header, root, &cfg, "smoke", None).unwrap();
        assert!(!local.protected && local.tests.iter().all(|(_, s)| s.is_none()));
        assert_eq!(local.env.as_ref().unwrap().name, "local");
        let prod = plan(&ReadOnlyTrust::Header, root, &cfg, "smoke", Some("prod")).unwrap();
        assert!(prod.protected);
        let skips: Vec<bool> = prod.tests.iter().map(|(_, s)| s.is_some()).collect();
        assert_eq!(skips, [false, true, false]);
        assert!(prod.tests[1].1.as_ref().unwrap().contains("checkout is not marked readOnly"));
        let r = initial(&prod, "col-1", root, Some("Astral".into()));
        assert_eq!((r.total, r.skipped, r.passed), (3, 1, 0));
        assert_eq!(r.per_test[1].status, "skipped");
        assert_eq!(r.per_test[0].status, "pending");
    }

    #[test]
    fn the_report_is_english_escaped_and_links_each_test() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        save(root, "login", true);
        save(root, "checkout", false);
        save(root, "home", true);
        let cfg = project::parse_config(CFG).unwrap();
        let p = plan(&ReadOnlyTrust::Header, root, &cfg, "smoke", Some("prod")).unwrap();
        let mut r = initial(&p, "col-abc", root, None);
        r.per_test[0].status = "passed".into();
        r.per_test[0].run_id = Some("20261109-101010-login".into());
        r.per_test[2].status = "failed".into();
        r.per_test[2].run_id = Some("../../etc".into());
        r.recount();
        r.status = r.final_status(false).into();
        assert_eq!((r.status.as_str(), r.passed, r.failed, r.skipped), ("failed", 1, 1, 1));
        let runs = dir.path().join("data/test-runs");
        let out = collection_runs_dir(&runs);
        assert_eq!(out, dir.path().join("data/collection-runs"));
        let folder = write_report(&out, &mut r).unwrap();
        let html = std::fs::read_to_string(folder.join("report.html")).unwrap();
        assert!(html.contains("lang=\"en\"") && html.contains("Smoke &lt;b&gt;") && !html.contains("Smoke <b>"));
        assert!(html.contains("href=\"../../test-runs/20261109-101010-login/report.html\""));
        assert!(!html.contains("href=\"../../test-runs/../../etc"), "only run ids we make are linked");
        assert!(html.contains("protected: readOnly tests only") && html.contains("Skipped"));
        let json: CollectionRun = serde_json::from_slice(&std::fs::read(folder.join("report.json")).unwrap()).unwrap();
        assert_eq!(json.report_id, r.report_id);
        assert!(r.report_html.ends_with("report.html"));
        assert!(r.lines().contains("1 passed, 1 failed, 1 skipped of 3"));
        let wire = serde_json::to_value(&r).unwrap();
        assert!(wire["perTest"][0]["runId"].is_string() && wire["perTest"][0]["reportPath"].is_null() && wire["collectionRunId"] == "col-abc");
    }

    #[test]
    fn the_matrix_expands_test_by_viewport_and_the_collection_wins() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        save(root, "login", true);
        save(root, "home", true);
        // home declares its own viewports in its header.
        let mut t = saved::read(&saved::project_tests_dir(root), "home").unwrap();
        t.meta.viewports = vec![json!("mobile"), json!({"width": 1024, "height": 768})];
        saved::write(&saved::project_tests_dir(root), &t.meta, &t.source, true).unwrap();
        let cfg = project::parse_config(
            r#"{"envs": {"local": {"baseUrl": "http://127.0.0.1:4555"}},
                "collections": {"own": {"name": "Own", "tests": ["login", "home"]},
                                "rwd": {"name": "RWD", "tests": ["login", "home"], "viewports": ["mobile", "tablet", "desktop"], "layoutCheck": true}},
                "tests": {"login": {"layoutCheck": true}}}"#,
        )
        .unwrap();
        let own = plan(&ReadOnlyTrust::Header, root, &cfg, "own", None).unwrap();
        let cells = own.cells();
        let names: Vec<(String, Option<String>, bool)> = cells.iter().map(|c| (own.tests[c.test].0.meta.id.clone(), c.viewport.as_ref().map(|v| v.name.clone()), c.layout_check)).collect();
        assert_eq!(
            names,
            [("login".into(), None, true), ("home".into(), Some("mobile".into()), false), ("home".into(), Some("1024x768".into()), false)],
            "no viewports: one run at the tab's size; a test's own viewports expand; tests.<id> turns on its layout check"
        );
        let rwd = plan(&ReadOnlyTrust::Header, root, &cfg, "rwd", None).unwrap();
        assert_eq!(rwd.cells().len(), 6, "the collection's viewports win over the test's own");
        assert!(rwd.cells().iter().all(|c| c.layout_check));
        let r = initial(&rwd, "col-m", root, None);
        assert_eq!(r.total, 6);
        assert_eq!(r.per_test.iter().map(CollectionTestResult::label).collect::<Vec<_>>(), ["login [mobile]", "login [tablet]", "login [desktop]", "home [mobile]", "home [tablet]", "home [desktop]"]);
        assert_eq!(serde_json::to_value(&r.per_test[0]).unwrap()["viewport"], "mobile");
        assert!(serde_json::to_value(&initial(&own, "col-o", root, None).per_test[0]).unwrap().get("viewport").is_none(), "absent when the run has none");
        assert!(r.lines().contains("1. login [mobile] pending"));
        // A broken header is a plan error, not a silent default.
        t.meta.viewports = vec![json!("phone")];
        saved::write(&saved::project_tests_dir(root), &t.meta, &t.source, true).unwrap();
        assert!(plan(&ReadOnlyTrust::Header, root, &cfg, "own", None).unwrap_err().contains("unknown viewport preset"));
    }

    #[test]
    fn final_status() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        for id in ["login", "checkout", "home"] {
            save(root, id, false);
        }
        let cfg = project::parse_config(CFG).unwrap();
        let p = plan(&ReadOnlyTrust::Header, root, &cfg, "smoke", Some("prod")).unwrap();
        let mut r = initial(&p, "col-x", root, None);
        assert_eq!(r.final_status(false), "skipped", "nothing ran");
        assert_eq!(r.final_status(true), "stopped");
        r.per_test[0].status = "passed".into();
        r.recount();
        assert_eq!(r.final_status(false), "passed");
        assert!(stop("col-unknown").is_err());
    }
}
