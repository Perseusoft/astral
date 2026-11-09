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

use astral_mcp::headless::{HeadlessRequest, HeadlessRunner, Stage};
use astral_mcp::savedexec::TestProgress;
use astral_mcp::testrun::{self, Status};
use serde_json::{json, Value};

use crate::cli::RunArgs;
use crate::engine::{self, discover, Engine};
use crate::events::{
    EnvRef, Event, Failure, FailureKind, ProjectRef, RunEnd, RunError, RunErrorKind, RunStart, RunStatus, Runner, StepEnd, StepStart, StepStatus, TestEnd, TestStart, TestStatus, Totals,
};
use crate::failure;
use crate::host::BrowserHost;
use crate::project::{self, Project, TestEntry};
use crate::report::{self, Emitter};
use crate::{Exit, Fatal, RUNNER, VERSION};

/// Steps seen live for the running test, to emit each start/end once.
#[derive(Default)]
struct Tracker {
    test: String,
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
                Some(Event::StepStart(StepStart { test_id: p.test_id.clone(), step: p.step_index, name: p.step_name.clone() }))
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
    match run_inner(&args, &emitter, &out, t0, &discover::process_env).await {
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

#[allow(clippy::too_many_lines)] // one sequence: preflight, engine, tests, artifacts
async fn run_inner(args: &RunArgs, emitter: &Arc<Emitter>, out: &Path, t0: Instant, env: discover::Env<'_>) -> Result<Exit, Fatal> {
    args.validate()?;
    let root = project::find_root(&args.path)?;
    let proj = project::load(&root)?;
    let selected = proj.select(&args.tests, args.collection.as_deref())?;
    let run_env = proj.check_env(args.env.as_deref())?;
    std::fs::create_dir_all(out).map_err(|e| Fatal::usage(format!("could not create --out {}: {e}", out.display())))?;
    let found = discover::find(env);
    let plan = engine::plan(args.engine, args.cdp_url.as_deref(), &found)?;
    let eng = Engine::start(&plan, env).await?;

    let tracker = Arc::new(Mutex::new(Tracker::default()));
    let (tr, em) = (Arc::clone(&tracker), Arc::clone(emitter));
    let host = Arc::new(BrowserHost::new(Arc::clone(&eng.conn), out.to_path_buf(), root.clone(), eng.info.screenshots, Box::new(move |p| on_progress(&tr, &em, &p))));
    let runner = Arc::new(HeadlessRunner::new(Arc::clone(&host), RUNNER));
    let interrupted = Arc::new(AtomicBool::new(false));
    {
        let (r, i) = (Arc::clone(&runner), Arc::clone(&interrupted));
        tokio::spawn(async move {
            if tokio::signal::ctrl_c().await.is_ok() {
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
        tests: selected.iter().map(|t| t.id().to_owned()).collect(),
        out: out.display().to_string(),
    }));

    let mut totals = Totals::default();
    let mut exit = Exit::Pass;
    let mut stop_reason: Option<String> = None;
    let total = selected.len();
    for (i, t) in selected.iter().enumerate() {
        if stop_reason.is_none() && interrupted.load(Ordering::SeqCst) {
            stop_reason = Some("interrupted (Ctrl-C)".into());
        }
        let start = TestStart {
            test_id: t.id().to_owned(),
            name: t.test.meta.name.clone(),
            file: t.test.path.display().to_string(),
            ticket: t.test.meta.ticket.clone(),
            index: i + 1,
            total,
        };
        if let Some(r) = &stop_reason {
            emitter.emit(&Event::TestStart(start));
            let end = skipped(t, r.clone());
            totals.add(end.status);
            emitter.emit(&Event::TestEnd(end));
            continue;
        }
        let env_choice = proj.env_for(args.env.as_deref(), t);
        if let Some(e) = env_choice.as_ref().filter(|e| e.protected) {
            if let Err(why) = crate::contract::may_run(&e.name, true, t.read_only) {
                emitter.emit(&Event::TestStart(start));
                let explicit = args.tests.iter().any(|x| x == t.id());
                let mut end = skipped(t, why.clone());
                if explicit {
                    // Asked for by name: refusing it is a usage error, not a quiet skip.
                    end.status = TestStatus::Error;
                    end.skip_reason = None;
                    end.failure = Some(simple_failure(FailureKind::Config, why, None));
                    exit = exit.worst(Exit::Usage);
                }
                totals.add(end.status);
                emitter.emit(&Event::TestEnd(end));
                continue;
            }
        }
        emitter.emit(&Event::TestStart(start));
        let end = run_one(args, &proj, t, &eng, &host, &runner, &tracker, emitter, out).await;
        let status = end.status;
        let kind = end.failure.as_ref().map(|f| f.kind);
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
            stop_reason = Some(format!("--bail: {} did not pass", t.id()));
        }
    }

    eng.shutdown().await;
    let (files, errs) = emitter.finish();
    let junit = files.iter().find(|p| p.ends_with("junit.xml")).map(|p| p.display().to_string());
    let error = errs.first().map(|e| RunError { kind: RunErrorKind::Usage, message: e.clone(), hint: None });
    if error.is_some() {
        exit = exit.worst(Exit::Usage);
    }
    let status = match exit {
        Exit::Pass => RunStatus::Passed,
        Exit::Failure => RunStatus::Failed,
        Exit::Usage | Exit::Engine => RunStatus::Error,
    };
    emitter.emit(&Event::RunEnd(RunEnd { status, exit_code: exit.code(), totals, duration_ms: ms(t0.elapsed()), out: Some(out.display().to_string()), junit, error }));
    Ok(exit)
}

fn skipped(t: &TestEntry, reason: String) -> TestEnd {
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
    }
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
fn settle_dir(out: &Path, report_id: &str, test_id: &str) -> PathBuf {
    let from = out.join(report_id);
    let to = out.join(test_id);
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
async fn run_one(args: &RunArgs, proj: &Project, t: &TestEntry, eng: &Engine, host: &Arc<BrowserHost>, runner: &HeadlessRunner<BrowserHost>, tracker: &Mutex<Tracker>, emitter: &Emitter, out: &Path) -> TestEnd {
    let t0 = Instant::now();
    let secrets = proj.known_secrets();
    {
        let mut tr = lock(tracker);
        *tr = Tracker { test: t.id().to_owned(), secrets: secrets.clone(), ..Tracker::default() };
    }
    let mut warnings = proj.credential_warnings(t);
    host.begin_test().await;
    let req = HeadlessRequest {
        id: t.id().to_owned(),
        project_root: proj.root.clone(),
        env: args.env.clone(),
        record: args.record.map(|r| r.as_str().to_owned()),
        timeout: Duration::from_millis(args.timeout_ms),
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
    };
    let dir = outcome.report_id.as_deref().filter(|_| report.is_some()).map(|id| settle_dir(out, id, t.id()));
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
    end
}
