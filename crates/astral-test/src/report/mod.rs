//! Reporters: each turns the run's [`Event`]s into one output.
//!
//! | reporter | where | for |
//! |---|---|---|
//! | [`json::Ndjson`] | stdout, one event per line, flushed per line | agents, scripts |
//! | [`pretty::Pretty`] | stdout (stderr when `json` also writes stdout); colors only on a terminal without `NO_COLOR` | people |
//! | [`junit::Junit`] | `<out>/junit.xml` | CI test tabs (GitHub Actions, GitLab) |
//!
//! `report.json` / `report.html` per test are written by `astral_mcp`
//! whatever the reporters.

pub mod json;
pub mod junit;
pub mod pretty;

use std::io::{IsTerminal as _, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};

use crate::cli::ReporterKind;
use crate::events::Event;

pub trait Reporter: Send {
    fn event(&mut self, ts: i64, e: &Event);
    /// Write files, before `run_end` (which names them). Returns the file
    /// written, if any.
    ///
    /// # Errors
    ///
    /// The file could not be written.
    fn finish(&mut self) -> Result<Option<PathBuf>, String> {
        Ok(None)
    }
}

/// Fans events out to every reporter. Shared with the host's progress
/// callback, so it locks.
pub struct Emitter {
    reporters: Mutex<Vec<Box<dyn Reporter>>>,
}

impl Emitter {
    #[must_use]
    pub fn new(reporters: Vec<Box<dyn Reporter>>) -> Self {
        Self { reporters: Mutex::new(reporters) }
    }

    pub fn emit(&self, e: &Event) {
        let ts = astral_mcp::server::now_ms();
        for r in self.reporters.lock().unwrap_or_else(PoisonError::into_inner).iter_mut() {
            r.event(ts, e);
        }
    }

    /// Let every reporter write its files; the paths written, and the
    /// errors.
    pub fn finish(&self) -> (Vec<PathBuf>, Vec<String>) {
        let mut files = Vec::new();
        let mut errs = Vec::new();
        for r in self.reporters.lock().unwrap_or_else(PoisonError::into_inner).iter_mut() {
            match r.finish() {
                Ok(Some(p)) => files.push(p),
                Ok(None) => {}
                Err(e) => errs.push(e),
            }
        }
        (files, errs)
    }
}

/// Colors on, for a stream that is a terminal and no `NO_COLOR`.
#[must_use]
pub fn colors_for(is_terminal: bool) -> bool {
    is_terminal && std::env::var_os("NO_COLOR").is_none_or(|v| v.is_empty()) && std::env::var("TERM").map_or(true, |t| t != "dumb")
}

/// The reporters for `kinds`, writing `junit.xml` into `out`.
#[must_use]
pub fn build(kinds: &[ReporterKind], out: &Path) -> Vec<Box<dyn Reporter>> {
    let json_on_stdout = kinds.contains(&ReporterKind::Json);
    let mut v: Vec<Box<dyn Reporter>> = Vec::new();
    for k in kinds {
        match k {
            ReporterKind::Json => v.push(Box::new(json::Ndjson::new(Box::new(std::io::stdout())))),
            ReporterKind::Pretty => {
                let (w, tty): (Box<dyn Write + Send>, bool) =
                    if json_on_stdout { (Box::new(std::io::stderr()), std::io::stderr().is_terminal()) } else { (Box::new(std::io::stdout()), std::io::stdout().is_terminal()) };
                v.push(Box::new(pretty::Pretty::new(w, colors_for(tty), tty)));
            }
            ReporterKind::Junit => v.push(Box::new(junit::Junit::new(out.join("junit.xml")))),
        }
    }
    v
}

#[cfg(test)]
pub(crate) mod testkit {
    //! A shared, inspectable writer and a small run, for reporter tests.
    use std::io::Write;
    use std::sync::{Arc, Mutex};

    use crate::events::*;

    #[derive(Clone, Default)]
    pub struct Buf(pub Arc<Mutex<Vec<u8>>>);

    impl Write for Buf {
        fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
            self.0.lock().unwrap().extend_from_slice(b);
            Ok(b.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    impl Buf {
        pub fn text(&self) -> String {
            String::from_utf8(self.0.lock().unwrap().clone()).unwrap()
        }
    }

    /// run_start, a passing and a failing test (with a step each), a
    /// skipped one, run_end.
    pub fn run() -> Vec<Event> {
        let start = RunStart {
            runner: Runner { name: "astral-test".into(), version: "0.1.10".into() },
            project: ProjectRef { root: "/p/devlab".into(), name: "DevLab".into() },
            env: Some(EnvRef { name: "local".into(), base_url: "http://127.0.0.1:4555/".into(), protected: false }),
            engine: EngineRef { kind: "cdp".into(), product: "HeadlessChrome/142.0.0.0".into(), launched: true, binary: None, start_ms: 412, screenshots: true },
            tests: vec!["home".into(), "login".into(), "prod-only".into()],
            out: "/out".into(),
        };
        let ok_step = StepBrief { step: 1, name: "Open the home page".into(), status: StepStatus::Passed, duration_ms: 120, error: None };
        let bad_step = StepBrief { step: 1, name: "Sign in".into(), status: StepStatus::Failed, duration_ms: 900, error: Some("URL contains \"/account\" & <more>".into()) };
        vec![
            Event::RunStart(start),
            Event::TestStart(TestStart { test_id: "home".into(), name: "Home".into(), file: "/p/devlab/.astral/tests/home.astral.js".into(), ticket: None, index: 1, total: 3 }),
            Event::StepStart(StepStart { test_id: "home".into(), step: 1, name: "Open the home page".into() }),
            Event::StepEnd(StepEnd { test_id: "home".into(), step: 1, name: "Open the home page".into(), status: StepStatus::Passed, duration_ms: 120, error: None }),
            Event::TestEnd(TestEnd {
                test_id: "home".into(),
                name: "Home".into(),
                status: TestStatus::Passed,
                duration_ms: 1500,
                steps: vec![ok_step],
                failure: None,
                skip_reason: None,
                report_dir: Some("/out/home".into()),
                report_json: Some("/out/home/report.json".into()),
                report_html: Some("/out/home/report.html".into()),
                warnings: vec![],
            }),
            Event::TestStart(TestStart { test_id: "login".into(), name: "Login".into(), file: "/p/devlab/.astral/tests/login.astral.js".into(), ticket: Some("Perseusoft/astral#31".into()), index: 2, total: 3 }),
            Event::TestEnd(TestEnd {
                test_id: "login".into(),
                name: "Login".into(),
                status: TestStatus::Failed,
                duration_ms: 2250,
                steps: vec![bad_step],
                failure: Some(Failure {
                    kind: FailureKind::Assertion,
                    message: "the URL is http://127.0.0.1:4555/login".into(),
                    step: Some(1),
                    step_name: Some("Sign in".into()),
                    assertion: Some("url: URL contains \"/account\"".into()),
                    expected: Some("/account".into()),
                    actual: Some("http://127.0.0.1:4555/login".into()),
                    target: Some("button \"Sign in\"".into()),
                    url: Some("http://127.0.0.1:4555/login".into()),
                    title: None,
                    dom_excerpt: Some("> - button \"Sign in\" [ref=e5]".into()),
                    console: vec![ConsoleBrief { level: "error".into(), text: "Login failed\u{1}".into(), source: None }],
                    errors: vec![],
                    failing_requests: vec![RequestBrief { method: "POST".into(), url: "http://127.0.0.1:4555/api/auth/login".into(), status: Some(401) }],
                    screenshot: Some("/out/login/03-step1-failure.png".into()),
                    dom_snapshot: None,
                    hint: None,
                }),
                skip_reason: None,
                report_dir: Some("/out/login".into()),
                report_json: Some("/out/login/report.json".into()),
                report_html: Some("/out/login/report.html".into()),
                warnings: vec![],
            }),
            Event::TestEnd(TestEnd {
                test_id: "prod-only".into(),
                name: "Prod only".into(),
                status: TestStatus::Skipped,
                duration_ms: 0,
                steps: vec![],
                failure: None,
                skip_reason: Some("env \"prod\" is protected".into()),
                report_dir: None,
                report_json: None,
                report_html: None,
                warnings: vec![],
            }),
            Event::RunEnd(RunEnd {
                status: RunStatus::Failed,
                exit_code: 1,
                totals: Totals { tests: 3, passed: 1, failed: 1, skipped: 1, errors: 0 },
                duration_ms: 4100,
                out: Some("/out".into()),
                junit: Some("/out/junit.xml".into()),
                error: None,
            }),
        ]
    }
}
