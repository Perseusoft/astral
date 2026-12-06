//! `astral-test run`: the run, start to end.
//!
//! 1. Parse, find the project, select tests, check the env (exit 2 on any
//!    mistake, before a browser starts).
//! 2. Start the engine (exit 3 if none).
//! 3. Per test, in order: protected-env rule, a fresh browser context, the
//!    replay through `astral_mcp::headless` (same code path as `test_run` in
//!    the app), a DOM excerpt on failure, the artifacts moved to
//!    `<out>/<testId>/`, `test_end`.
//! 4. `junit.xml`, then `run_end` with the exit code.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use astral_mcp::guide::Lang;
use astral_mcp::headless::{HeadlessRequest, HeadlessRunner, Stage};
use astral_mcp::layout::Viewport;
use astral_mcp::savedexec::TestProgress;
use astral_mcp::testrun::{self, Status};
use serde_json::{json, Value};

use crate::cli::RunArgs;
use crate::engine::{self, discover, Engine};
use crate::events::{
    EnvRef, Event, Failure, FailureKind, ProjectRef, RunEnd, RunError, RunErrorKind, RunStart, RunStatus, Runner, StepEnd, StepStart, StepStatus, TestEnd, TestStart, TestStatus, Totals, ViewportRef,
};
use crate::failure;
use crate::guides;
use crate::host::BrowserHost;
use crate::project::{self, Project, Selected, TestEntry};
use crate::report::{self, Emitter};
use crate::{Exit, Fatal, RUNNER, VERSION};

/// Steps seen live for the running test, to emit each start/end once.
#[derive(Default)]
struct Tracker {
    test: String,
    /// The viewport of the run (one test × viewport cell at a time).
    viewport: Option<String>,
    lang: Option<String>,
    started: HashMap<usize, (String, Instant)>,
    ended: HashSet<usize>,
    secrets: Vec<String>,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

fn ms(d: Duration) -> u64 {
    u64::try_from(d.as_millis()).unwrap_or(u64::MAX)
}

/// The progress callback: `tests:progress` of the replay → step events.
fn on_progress(tracker: &Mutex<Tracker>, emitter: &Emitter, p: &TestProgress) {
    if p.step_index == 0 {
        return;
    }
    let ev = {
        let mut t = lock(tracker);
        if p.test_id != t.test {
            return;
        }
        match p.status {
            "running" if p.action.is_none() && !t.started.contains_key(&p.step_index) => {
                t.started.insert(p.step_index, (p.step_name.clone(), Instant::now()));
                Some(Event::StepStart(StepStart { test_id: p.test_id.clone(), step: p.step_index, name: p.step_name.clone(), viewport: t.viewport.clone(), lang: t.lang.clone() }))
            }
            "passed" | "failed" if !t.ended.contains(&p.step_index) => {
                t.ended.insert(p.step_index);
                let duration_ms = t.started.get(&p.step_index).map_or(0, |(_, i)| ms(i.elapsed()));
                Some(Event::StepEnd(StepEnd {
                    test_id: p.test_id.clone(),
                    step: p.step_index,
                    name: p.step_name.clone(),
                    status: if p.status == "passed" { StepStatus::Passed } else { StepStatus::Failed },
                    duration_ms,
                    error: p.error.as_deref().map(|e| failure::scrub(e, &t.secrets)),
                    viewport: t.viewport.clone(),
                    lang: t.lang.clone(),
                }))
            }
            _ => None,
        }
    };
    if let Some(e) = ev {
        emitter.emit(&e);
    }
}

/// `p` made absolute and without `.`/`..` (lexically: it may not exist yet).
#[must_use]
pub fn absolute(p: &Path) -> PathBuf {
    use std::path::Component;
    let joined = if p.is_absolute() { p.to_path_buf() } else { std::env::current_dir().map_or_else(|_| p.to_path_buf(), |c| c.join(p)) };
    let mut out = PathBuf::new();
    for c in joined.components() {
        match c {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            other => out.push(other.as_os_str()),
        }
    }
    out
}

/// Run, report and return the exit code. Never panics on bad input: every
/// problem becomes a `run_end` with its exit code.
pub async fn run(args: RunArgs) -> Exit {
    let t0 = Instant::now();
    let out = absolute(&args.out);
    let emitter = Arc::new(Emitter::new(report::build(&args.reporters(), &out)));
    // Boxed: the future is over clippy's large_futures limit on Windows (#34).
    match Box::pin(run_inner(&args, &emitter, &out, t0, &discover::process_env)).await {
        Ok(exit) => exit,
        Err(f) => {
            emit_fatal(&emitter, &f, t0, Totals::default(), None);
            f.exit
        }
    }
}

/// `run_end` for a run that could not go on.
pub fn emit_fatal(emitter: &Emitter, f: &Fatal, t0: Instant, totals: Totals, out: Option<&Path>) {
    let kind = match f.exit {
        Exit::Engine => RunErrorKind::Engine,
        _ if f.message.contains("config.json") => RunErrorKind::Config,
        _ => RunErrorKind::Usage,
    };
    let (files, _) = emitter.finish();
    emitter.emit(&Event::RunEnd(RunEnd {
        status: RunStatus::Error,
        exit_code: f.exit.code(),
        totals,
        duration_ms: ms(t0.elapsed()),
        out: out.map(|o| o.display().to_string()),
        junit: files.iter().find(|p| p.ends_with("junit.xml")).map(|p| p.display().to_string()),
        error: Some(RunError { kind, message: f.message.clone(), hint: f.hint.clone() }),
    }));
}

/// Resolves when the user (Ctrl-C) or a supervisor (SIGTERM on Unix: CI
/// cancelling a job, `docker stop`, `kill`) asks the run to stop. `false` when
/// no signal handler could be installed.
async fn termination() -> bool {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{signal, SignalKind};
        let Ok(mut term) = signal(SignalKind::terminate()) else {
            return tokio::signal::ctrl_c().await.is_ok();
        };
        tokio::select! {
            r = tokio::signal::ctrl_c() => r.is_ok(),
            _ = term.recv() => true,
        }
    }
    #[cfg(not(unix))]
    {
        tokio::signal::ctrl_c().await.is_ok()
    }
}

/// With several languages every run goes to `<out>/<lang>/<id>`: a test whose
/// id is a language code would share a folder name with a language folder.
fn check_lang_folders(selected: &[Selected<'_>], languages: usize) -> Result<(), Fatal> {
    if languages < 2 {
        return Ok(());
    }
    match selected.iter().find(|s| Lang::ALL.iter().any(|l| l.code() == s.entry.id())) {
        Some(s) => Err(Fatal::usage(format!("the test id {:?} is also a language folder: with several --lang languages the artifacts go to <out>/<lang>/<id>, so rename the test or run it with one language", s.entry.id()))),
        None => Ok(()),
    }
}

/// Every language's texts of every selected guide test, before any browser:
/// all the problems at once (exit 2).
fn check_guide_texts(selected: &[Selected<'_>], langs: &[Option<Lang>]) -> Result<(), Fatal> {
    let langs: Vec<Lang> = langs.iter().flatten().copied().collect();
    if langs.is_empty() {
        return Ok(());
    }
    let mut problems = Vec::new();
    for s in selected.iter().filter(|s| s.skip.is_none()) {
        let t = &s.entry.test;
        if let Err(e) = astral_mcp::guide_i18n::load(&t.path, &t.source, &langs) {
            problems.extend(e);
        }
    }
    if problems.is_empty() {
        Ok(())
    } else {
        Err(Fatal::usage(format!("the guide texts are not ready for --lang {}; nothing was run:\n  {}", langs.iter().map(|l| l.code()).collect::<Vec<_>>().join(","), problems.join("\n  "))).with_hint("write <test-id>.guide.json next to each guide test with a text per language (docs/Astral_Tests.md)"))
    }
}

#[allow(clippy::too_many_lines)] // one sequence: preflight, engine, tests, artifacts
async fn run_inner(args: &RunArgs, emitter: &Arc<Emitter>, out: &Path, t0: Instant, env: discover::Env<'_>) -> Result<Exit, Fatal> {
    args.validate()?;
    let root = project::find_root(&args.path)?;
    let proj = project::load(&root)?;
    let selected = proj.select(&args.tests, args.collection.as_deref(), args.env.as_deref())?;
    let cells = matrix(&proj, &selected, args.collection.as_deref())?;
    // One run per test × viewport × language; no `--lang`: one run, as always.
    let langs: Vec<Option<Lang>> = match args.languages()? {
        l if l.is_empty() => vec![None],
        l => l.into_iter().map(Some).collect(),
    };
    // Every language's texts are checked before a browser starts: all the
    // problems at once, nothing falls back to another language.
    check_guide_texts(&selected, &langs)?;
    check_lang_folders(&selected, langs.len())?;
    let run_env = proj.check_env(args.env.as_deref())?;
    std::fs::create_dir_all(out).map_err(|e| Fatal::usage(format!("could not create --out {}: {e}", out.display())))?;
    let found = discover::find(env);
    let plan = engine::plan(args.engine, args.cdp_url.as_deref(), &found)?;
    let eng = Engine::start(&plan, env).await?;

    let tracker = Arc::new(Mutex::new(Tracker::default()));
    let (tr, em) = (Arc::clone(&tracker), Arc::clone(emitter));
    let host = Arc::new(BrowserHost::new(Arc::clone(&eng.conn), out.to_path_buf(), root.clone(), eng.info.screenshots, Box::new(move |p| on_progress(&tr, &em, &p))).with_fetch(args.allow_fetch).with_upload(args.allow_upload).with_stream_send(args.allow_stream_send));
    let runner = Arc::new(HeadlessRunner::new(Arc::clone(&host), RUNNER));
    let interrupted = Arc::new(AtomicBool::new(false));
    {
        let (r, i) = (Arc::clone(&runner), Arc::clone(&interrupted));
        tokio::spawn(async move {
            if termination().await {
                i.store(true, Ordering::SeqCst);
                r.stop_current();
            }
        });
    }

    emitter.emit(&Event::RunStart(RunStart {
        runner: Runner { name: RUNNER.into(), version: VERSION.into() },
        project: ProjectRef { root: root.display().to_string(), name: proj.name.clone() },
        env: run_env.as_ref().map(|e| EnvRef { name: e.name.clone(), base_url: e.base_url.clone(), protected: e.protected }),
        engine: eng.info.clone(),
        tests: selected.iter().map(|s| s.entry.id().to_owned()).collect(),
        out: out.display().to_string(),
    }));

    let mut totals = Totals::default();
    let mut exit = Exit::Pass;
    let mut stop_reason: Option<String> = None;
    let mut run_dirs: Vec<guides::RunDir> = Vec::new();
    let total = cells.len() * langs.len();
    let multi = langs.len() > 1;
    let runs: Vec<(&Cell<'_>, Option<Lang>)> = cells.iter().flat_map(|c| langs.iter().map(move |l| (c, *l))).collect();
    for (i, (cell, lang)) in runs.iter().enumerate() {
        let (cell, lang) = (*cell, *lang);
        let sel = cell.sel;
        let t = sel.entry;
        if stop_reason.is_none() && interrupted.load(Ordering::SeqCst) {
            stop_reason = Some("interrupted (Ctrl-C or SIGTERM)".into());
        }
        let vp_ref = cell.viewport.as_ref().map(|v| ViewportRef { viewport: v.clone(), emulation: None });
        let start = TestStart {
            test_id: t.id().to_owned(),
            name: t.test.meta.name.clone(),
            file: t.test.path.display().to_string(),
            ticket: t.test.meta.ticket.clone(),
            index: i + 1,
            total,
            viewport: vp_ref.clone(),
            lang: lang.map(|l| l.code().to_owned()),
        };
        if let Some(r) = &stop_reason {
            emitter.emit(&Event::TestStart(start));
            let mut end = skipped(t, r.clone(), vp_ref);
            end.lang = lang.map(|l| l.code().to_owned());
            totals.add(end.status);
            emitter.emit(&Event::TestEnd(end));
            continue;
        }
        if let Some(why) = &sel.skip {
            // Protected env, test not readOnly: the app's refusal as the reason.
            emitter.emit(&Event::TestStart(start));
            let mut end = skipped(t, why.clone(), vp_ref);
            end.lang = lang.map(|l| l.code().to_owned());
            if sel.explicit {
                // Asked for by name: refusing it is a usage error, not a quiet skip.
                end.status = TestStatus::Error;
                end.skip_reason = None;
                end.failure = Some(simple_failure(FailureKind::Config, why.clone(), None));
                exit = exit.worst(Exit::Usage);
            }
            totals.add(end.status);
            emitter.emit(&Event::TestEnd(end));
            continue;
        }
        emitter.emit(&Event::TestStart(start));
        let end = run_one(args, &proj, t, sel.env.clone(), cell, lang.map(|l| (l, multi)), &eng, &host, &runner, &tracker, emitter, out).await;
        let status = end.status;
        let kind = end.failure.as_ref().map(|f| f.kind);
        run_dirs.extend(end.report_dir.as_deref().map(|d| guides::RunDir { test_id: t.id().to_owned(), viewport: cell.viewport.as_ref().map(|v| v.name.clone()), lang: lang.map(|l| l.code().to_owned()), dir: PathBuf::from(d) }));
        totals.add(status);
        emitter.emit(&Event::TestEnd(end));
        match (status, kind) {
            (TestStatus::Failed, _) => exit = exit.worst(Exit::Failure),
            (TestStatus::Error, Some(FailureKind::Engine)) => exit = exit.worst(Exit::Engine),
            (TestStatus::Error, _) => exit = exit.worst(Exit::Usage),
            _ => {}
        }
        if let Some(why) = eng.dead() {
            exit = exit.worst(Exit::Engine);
            stop_reason = Some(format!("the browser is gone: {why}"));
        } else if args.bail && matches!(status, TestStatus::Failed | TestStatus::Error) {
            stop_reason = Some(format!("--bail: {} did not pass", crate::events::label(t.id(), cell.viewport.as_ref().map(|v| ViewportRef { viewport: v.clone(), emulation: None }).as_ref())));
        }
    }

    eng.shutdown().await;
    let (files, errs) = emitter.finish();
    let junit = files.iter().find(|p| p.ends_with("junit.xml")).map(|p| p.display().to_string());
    let mut error = errs.first().map(|e| RunError { kind: RunErrorKind::Usage, message: e.clone(), hint: None });
    if error.is_some() {
        exit = exit.worst(Exit::Usage);
    }
    if let Some(base) = guides::Options::from_args(args, absolute) {
        // One export per language, each into <dir>/<lang>/ when there are several.
        for (lang, runs) in guides::by_language(run_dirs) {
            let opts = match (&lang, multi) {
                (Some(l), true) => base.in_lang_folder(l),
                _ => base.clone(),
            };
            let (dirs, mut notes) = guides::first_viewport(runs);
            match guides::export(&dirs, &opts) {
                Ok(o) => {
                    notes.extend(o.notes);
                    for n in &notes {
                        eprintln!("astral-test: guide export: {n}");
                    }
                    if let Some(e) = &o.exported {
                        eprintln!("astral-test: guide export: {} page(s), {} attachment(s) in {}", e.pages.len(), e.attachments, opts.dir.display());
                    }
                    if let Some(d) = &o.document {
                        eprintln!("astral-test: guide export: {} ({} guide(s), {} step(s), {} picture(s), {} KiB)", d.path.display(), d.pages, d.steps, d.images, d.bytes.div_ceil(1024));
                    }
                }
                Err(e) => {
                    eprintln!("astral-test: guide export to {} failed: {}", opts.dir.display(), e.message);
                    let (err, code) = guides::run_error(error.take(), &e, &opts.dir);
                    exit = exit.worst(code);
                    error = Some(err);
                }
            }
        }
    }
    let status = match exit {
        Exit::Pass => RunStatus::Passed,
        Exit::Failure => RunStatus::Failed,
        Exit::Usage | Exit::Engine => RunStatus::Error,
    };
    emitter.emit(&Event::RunEnd(RunEnd { status, exit_code: exit.code(), totals, duration_ms: ms(t0.elapsed()), out: Some(out.display().to_string()), junit, error }));
    Ok(exit)
}

fn skipped(t: &TestEntry, reason: String, viewport: Option<ViewportRef>) -> TestEnd {
    TestEnd {
        test_id: t.id().to_owned(),
        name: t.test.meta.name.clone(),
        status: TestStatus::Skipped,
        duration_ms: 0,
        steps: vec![],
        failure: None,
        skip_reason: Some(reason),
        report_dir: None,
        report_json: None,
        report_html: None,
        warnings: vec![],
        viewport,
        layout: vec![],
        lang: None,
    }
}

/// One run of the matrix: a selected test at one viewport (or at the
/// engine's own size when it lists none).
pub struct Cell<'a> {
    pub sel: &'a Selected<'a>,
    pub viewport: Option<Viewport>,
    pub layout_check: bool,
}

/// The test × viewport matrix, in run order (each test at each of its
/// viewports before the next test). A collection's `viewports` win over the
/// tests' own (`astral_mcp::layout::plan_for`).
///
/// # Errors
///
/// A test whose `viewports` are invalid (exit 2, before any browser starts).
pub fn matrix<'a>(proj: &Project, selected: &'a [Selected<'a>], collection: Option<&str>) -> Result<Vec<Cell<'a>>, Fatal> {
    let col = collection.and_then(|c| proj.collections.get(c));
    let mut out = Vec::new();
    for sel in selected {
        let (vps, layout_check) = astral_mcp::layout::plan_for(&proj.config, &sel.entry.test.meta, col).map_err(|e| Fatal::usage(e).with_hint("fix the test's viewports (see docs/Astral_Tests.md)"))?;
        if vps.is_empty() {
            out.push(Cell { sel, viewport: None, layout_check });
        }
        for v in vps {
            out.push(Cell { sel, viewport: Some(v), layout_check });
        }
    }
    Ok(out)
}

fn simple_failure(kind: FailureKind, message: String, hint: Option<String>) -> Failure {
    Failure {
        kind,
        hint: hint.or_else(|| failure::hint_for(kind, &message)),
        message,
        step: None,
        step_name: None,
        assertion: None,
        expected: None,
        actual: None,
        target: None,
        url: None,
        title: None,
        dom_excerpt: None,
        console: vec![],
        errors: vec![],
        failing_requests: vec![],
        screenshot: None,
        dom_snapshot: None,
    }
}

/// The page's accessibility tree now (for the excerpt), secrets masked.
async fn final_tree(host: &BrowserHost, tab: &str, secrets: &[String]) -> Option<String> {
    use astral_mcp::server::Host as _;
    let raw = host.call_isolated(tab, "snapshot", json!({ "compact": true, "interactive": false, "maxChars": 60_000 }).to_string(), Duration::from_secs(10)).await.ok()?;
    let v = astral_mcp::scripts::parse_op_result(&raw).ok()?;
    v.get("tree").and_then(Value::as_str).map(|t| failure::scrub(t, secrets))
}

/// Move the run folder to `<out>/<testId>` (replacing an earlier run's
/// folder there, never anything else).
///
/// With several languages the folder is `<out>/<lang>/<testId>`.
fn settle_dir(out: &Path, report_id: &str, test_id: &str, lang_folder: Option<&str>) -> PathBuf {
    let from = out.join(report_id);
    let base = match lang_folder {
        Some(l) => {
            let b = out.join(l);
            if std::fs::create_dir_all(&b).is_err() {
                return from;
            }
            b
        }
        None => out.to_path_buf(),
    };
    let to = base.join(test_id);
    if to.exists() {
        let ours = to.join("report.json").is_file();
        if !ours || std::fs::remove_dir_all(&to).is_err() {
            return from;
        }
    }
    if std::fs::rename(&from, &to).is_ok() {
        to
    } else {
        from
    }
}

#[allow(clippy::too_many_arguments, clippy::too_many_lines)] // one test, its context
async fn run_one(args: &RunArgs, proj: &Project, t: &TestEntry, env: Option<String>, cell: &Cell<'_>, lang: Option<(Lang, bool)>, eng: &Engine, host: &Arc<BrowserHost>, runner: &HeadlessRunner<BrowserHost>, tracker: &Mutex<Tracker>, emitter: &Emitter, out: &Path) -> TestEnd {
    let t0 = Instant::now();
    let secrets = proj.known_secrets();
    {
        let mut tr = lock(tracker);
        *tr = Tracker { test: t.id().to_owned(), viewport: cell.viewport.as_ref().map(|v| v.name.clone()), lang: lang.map(|(l, _)| l.code().to_owned()), secrets: secrets.clone(), ..Tracker::default() };
    }
    let mut warnings = proj.credential_warnings(t);
    host.begin_test().await;
    let req = HeadlessRequest {
        id: t.id().to_owned(),
        project_root: proj.root.clone(),
        env,
        record: args.record.map(|r| r.as_str().to_owned()),
        timeout: Duration::from_millis(args.timeout_ms),
        viewport: cell.viewport.clone(),
        layout_check: cell.layout_check,
        lang: lang.map(|(l, _)| l),
    };
    let outcome = runner.run(&req).await;
    let report = outcome.report_id.as_deref().and_then(|id| testrun::read_report(out, id).ok());
    let failed = report.as_ref().is_none_or(|(r, _)| r.status != Status::Passed || r.stopped) || outcome.result.as_ref().is_ok_and(|v| v.get("ok") == Some(&Value::Bool(false)));
    let tree = match (&outcome.tab_id, failed, eng.dead()) {
        (Some(tab), true, None) => final_tree(host, tab, &secrets).await,
        _ => None,
    };
    host.end_test().await;
    warnings.extend(host.take_notes());

    // Steps the live events missed (a step cut short by the end of the run).
    if let Some((r, _)) = &report {
        let missing: Vec<Event> = {
            let tr = lock(tracker);
            r.steps
                .iter()
                .filter(|s| !tr.ended.contains(&s.index))
                .map(|s| {
                    Event::StepEnd(StepEnd {
                        test_id: t.id().to_owned(),
                        step: s.index,
                        name: s.name.clone(),
                        status: if s.status == Status::Failed { StepStatus::Failed } else { StepStatus::Passed },
                        duration_ms: s.duration_ms,
                        error: s.error.clone(),
                        viewport: cell.viewport.as_ref().map(|v| v.name.clone()),
                        lang: lang.map(|(l, _)| l.code().to_owned()),
                    })
                })
                .collect()
        };
        for mut e in missing {
            if let Event::StepEnd(s) = &mut e {
                s.error = s.error.as_deref().map(|x| failure::scrub(x, &secrets));
            }
            emitter.emit(&e);
        }
    }

    let mut end = TestEnd {
        test_id: t.id().to_owned(),
        name: t.test.meta.name.clone(),
        status: TestStatus::Passed,
        duration_ms: ms(t0.elapsed()),
        steps: vec![],
        failure: None,
        skip_reason: None,
        report_dir: None,
        report_json: None,
        report_html: None,
        warnings,
        viewport: cell.viewport.as_ref().map(|v| ViewportRef { viewport: v.clone(), emulation: report.as_ref().and_then(|(r, _)| r.viewport.as_ref()).map(|r| r.emulation.clone()) }),
        layout: vec![],
        lang: lang.map(|(l, _)| l.code().to_owned()),
    };
    // One folder per test × viewport: <out>/<testId>, or <out>/<testId>@<viewport>.
    let folder = cell.viewport.as_ref().map_or_else(|| t.id().to_owned(), |v| format!("{}@{}", t.id(), v.name));
    let lang_folder = lang.filter(|(_, multi)| *multi).map(|(l, _)| l.code());
    let dir = outcome.report_id.as_deref().filter(|_| report.is_some()).map(|id| settle_dir(out, id, &folder, lang_folder));
    // What the run says about itself (the engine could not apply the locale, no
    // ffmpeg for the guide video): a warning in the report and on the console.
    if let Some((r, _)) = &report {
        for n in &r.notes {
            if !end.warnings.contains(n) {
                end.warnings.push(n.clone());
            }
        }
    }
    if let Some((r, _)) = &report {
        let base = dir.clone().unwrap_or_else(|| out.to_path_buf());
        end.layout = r
            .layout
            .iter()
            .cloned()
            .map(|mut c| {
                c.screenshot = c.screenshot.map(|f| base.join(f).display().to_string());
                c
            })
            .collect();
        for c in r.layout.iter().filter(|c| c.status == astral_mcp::layout::CheckStatus::Skipped) {
            end.warnings.push(format!("layout not checked at {}: {}", c.viewport, c.reason.as_deref().unwrap_or("skipped")));
        }
    }
    if let Some(d) = &dir {
        end.report_dir = Some(d.display().to_string());
        end.report_json = Some(d.join("report.json").display().to_string());
        end.report_html = Some(d.join("report.html").display().to_string());
    }
    match (&report, &outcome.result) {
        (Some((r, _)), result) => {
            let d = dir.clone().unwrap_or_else(|| out.to_path_buf());
            end.steps = failure::steps_of(r);
            for s in &mut end.steps {
                s.error = s.error.as_deref().map(|x| failure::scrub(x, &secrets));
            }
            end.failure = failure::of_report(r, &d);
            if end.failure.is_none() {
                if let Ok(v) = result {
                    if v.get("ok") == Some(&Value::Bool(false)) {
                        let msg = v.get("error").and_then(Value::as_str).unwrap_or("the script failed after its test ended");
                        end.failure = Some(simple_failure(FailureKind::Script, failure::scrub(msg, &secrets), None));
                    }
                }
            }
        }
        (None, Err((Stage::Prepare, e))) => {
            let kind = if eng.dead().is_some() { FailureKind::Engine } else { FailureKind::Config };
            end.failure = Some(simple_failure(kind, failure::scrub(e, &secrets), None));
        }
        (None, Err((Stage::Run, e))) => {
            let kind = if eng.dead().is_some() { FailureKind::Engine } else { failure::kind_of(e, false, false) };
            end.failure = Some(simple_failure(kind, failure::scrub(e, &secrets), None));
        }
        (None, Ok(v)) => {
            // The script ended without recording a run (it threw before
            // astral.test, or never called it).
            let msg = v.get("error").and_then(Value::as_str).unwrap_or("the test recorded no run");
            end.failure = Some(simple_failure(failure::kind_of(msg, false, false), failure::scrub(msg, &secrets), None));
        }
    }
    if let Some(f) = end.failure.as_mut() {
        failure::scrub_failure(f, &secrets);
        if eng.dead().is_some() && f.kind != FailureKind::Engine {
            f.kind = FailureKind::Engine;
            f.hint = failure::hint_for(FailureKind::Engine, &f.message);
        }
        if let Some(tree) = &tree {
            f.dom_excerpt = Some(failure::excerpt(tree, f.target.as_deref().or(f.actual.as_deref())));
            if f.dom_snapshot.is_none() {
                if let Some(d) = &dir {
                    let p = d.join("final.dom.txt");
                    if testrun::write_private(&p, tree.as_bytes()).is_ok() {
                        f.dom_snapshot = Some(p.display().to_string());
                    }
                }
            }
        }
        end.status = match f.kind {
            FailureKind::Config | FailureKind::Engine | FailureKind::Stopped => TestStatus::Error,
            _ => TestStatus::Failed,
        };
    }
    // A layout check this engine could not make is never a pass: a run that
    // otherwise passed is reported skipped, with the reason.
    if end.status == TestStatus::Passed {
        if let Some(c) = end.layout.iter().find(|c| c.status == astral_mcp::layout::CheckStatus::Skipped) {
            end.status = TestStatus::Skipped;
            end.skip_reason = Some(format!("layout not checked at {}: {}", c.viewport, c.reason.as_deref().unwrap_or("skipped")));
        }
    }
    end
}

#[cfg(test)]
mod tests {
    use super::*;

    fn project() -> tempfile::TempDir {
        let d = tempfile::tempdir().unwrap();
        let t = d.path().join(".astral/tests");
        std::fs::create_dir_all(&t).unwrap();
        std::fs::write(
            d.path().join(".astral/config.json"),
            r#"{"envs":{"local":{"baseUrl":"http://127.0.0.1:4555"}},
               "collections":{"rwd":{"name":"RWD","tests":["a-home","b-plain"],"viewports":["mobile","desktop"],"layoutCheck":true}},
               "tests":{"b-plain":{"layoutCheck":true}}}"#,
        )
        .unwrap();
        let h = |id: &str, extra: &str| format!("/* astral-test {{\"version\":1,\"id\":\"{id}\",\"name\":\"{id}\",\"createdAt\":1{extra}}} */\nreturn 1;\n");
        std::fs::write(t.join("a-home.astral.js"), h("a-home", r#","viewports":["mobile",{"width":1024,"height":768,"name":"laptop"},"tablet"]"#)).unwrap();
        std::fs::write(t.join("b-plain.astral.js"), h("b-plain", "")).unwrap();
        d
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn sigterm_stops_a_run_like_ctrl_c() {
        let waiting = tokio::spawn(termination());
        // Let the handler be installed before the signal is raised.
        tokio::time::sleep(Duration::from_millis(200)).await;
        // SAFETY: raising a signal this process has a handler for (installed
        // above by tokio) touches no memory.
        assert_eq!(unsafe { libc::raise(libc::SIGTERM) }, 0);
        assert!(tokio::time::timeout(Duration::from_secs(5), waiting).await.unwrap().unwrap());
    }

    fn names(cells: &[Cell<'_>]) -> Vec<String> {
        cells.iter().map(|c| format!("{}@{}{}", c.sel.entry.id(), c.viewport.as_ref().map_or("-", |v| v.name.as_str()), if c.layout_check { "+layout" } else { "" })).collect()
    }

    #[test]
    fn the_matrix_is_test_by_viewport_in_order_and_a_collection_wins() {
        let d = project();
        let p = project::load(d.path()).unwrap();
        let all = p.select(&[], None, None).unwrap();
        assert_eq!(names(&matrix(&p, &all, None).unwrap()), ["a-home@mobile", "a-home@laptop", "a-home@tablet", "b-plain@-+layout"], "no viewports: one run as before");
        let col = p.select(&[], Some("rwd"), None).unwrap();
        assert_eq!(names(&matrix(&p, &col, Some("rwd")).unwrap()), ["a-home@mobile+layout", "a-home@desktop+layout", "b-plain@mobile+layout", "b-plain@desktop+layout"]);
    }

    #[test]
    fn a_language_has_its_own_folder_only_when_there_are_several() {
        let d = tempfile::tempdir().unwrap();
        for (lang, name) in [(None, "flat"), (Some("pl"), "pl"), (Some("en"), "en")] {
            let id = format!("20261104-153012-{name}");
            std::fs::create_dir_all(d.path().join(&id)).unwrap();
            std::fs::write(d.path().join(&id).join("report.json"), "{}").unwrap();
            let got = settle_dir(d.path(), &id, "signin", lang);
            let want = match lang {
                Some(l) => d.path().join(l).join("signin"),
                None => d.path().join("signin"),
            };
            assert_eq!(got, want);
            assert!(got.join("report.json").is_file() && !d.path().join(&id).exists());
        }
        // A second run of the same test in the same language replaces its own folder.
        std::fs::create_dir_all(d.path().join("20261104-153013-again")).unwrap();
        std::fs::write(d.path().join("20261104-153013-again/report.json"), "{\"n\":2}").unwrap();
        let got = settle_dir(d.path(), "20261104-153013-again", "signin", Some("pl"));
        assert_eq!(std::fs::read_to_string(got.join("report.json")).unwrap(), "{\"n\":2}");
    }

    #[test]
    fn every_missing_guide_text_is_listed_before_a_browser_starts() {
        let d = project();
        let tests = d.path().join(".astral/tests");
        let h = |id: &str| format!("/* astral-test {{\"version\":1,\"id\":\"{id}\",\"name\":\"{id}\",\"createdAt\":1}} */\nawait astral.test('x', async () => {{ await astral.step('Open', async () => {{}}); await astral.step('Pay', async () => {{}}); }}, {{guide: {{lang: 'en'}}}});\n");
        std::fs::write(tests.join("a-home.astral.js"), h("a-home")).unwrap();
        std::fs::write(tests.join("b-plain.astral.js"), h("b-plain")).unwrap();
        std::fs::write(tests.join("a-home.guide.json"), r#"{"version":1,"langs":["en","pl"],"title":{"en":"Home","pl":"Start"},"steps":{"Open":{"en":"Open","pl":"Otwórz"}}}"#).unwrap();
        let p = project::load(d.path()).unwrap();
        let sel = p.select(&[], None, None).unwrap();
        let both = [Some(Lang::En), Some(Lang::Pl)];
        let e = check_guide_texts(&sel, &both).unwrap_err();
        assert_eq!(e.exit, Exit::Usage);
        // a-home lacks "Pay" in both languages; b-plain has no sidecar at all.
        for want in ["a-home.guide.json: en: steps[\"Pay\"].en has no text", "a-home.guide.json: pl: steps[\"Pay\"].pl has no text", "b-plain.guide.json not found"] {
            assert!(e.message.contains(want), "{want} in {}", e.message);
        }
        assert!(check_guide_texts(&sel, &[None]).is_ok(), "no --lang: nothing to check");
    }

    #[test]
    fn a_test_named_like_a_language_cannot_share_a_multi_language_layout() {
        let d = project();
        let t = d.path().join(".astral/tests");
        std::fs::write(t.join("pl.astral.js"), "/* astral-test {\"version\":1,\"id\":\"pl\",\"name\":\"p\",\"createdAt\":1} */\nreturn 1;\n").unwrap();
        let p = project::load(d.path()).unwrap();
        let sel = p.select(&["pl".into()], None, None).unwrap();
        let e = check_lang_folders(&sel, 2).unwrap_err();
        assert_eq!(e.exit, Exit::Usage);
        assert!(e.message.contains("\"pl\" is also a language folder"), "{}", e.message);
        assert!(check_lang_folders(&sel, 1).is_ok(), "one language keeps the flat layout");
        assert!(check_lang_folders(&p.select(&["b-plain".into()], None, None).unwrap(), 2).is_ok());
    }

    #[test]
    fn a_bad_viewport_is_a_usage_error_before_any_browser_starts() {
        let d = project();
        std::fs::write(d.path().join(".astral/tests/a-home.astral.js"), "/* astral-test {\"version\":1,\"id\":\"a-home\",\"name\":\"a\",\"createdAt\":1,\"viewports\":[\"watch\"]} */\nreturn 1;\n").unwrap();
        let p = project::load(d.path()).unwrap();
        let all = p.select(&["a-home".into()], None, None).unwrap();
        let e = matrix(&p, &all, None).err().unwrap();
        assert_eq!(e.exit, Exit::Usage);
        assert!(e.message.contains("unknown viewport preset \"watch\""), "{}", e.message);
    }
}
