//! The run as events: what `--reporter json` prints, one JSON object per
//! line (NDJSON), and what every other reporter is built from.
//!
//! Every line has `type`, `schemaVersion` and `ts` (epoch ms). Order:
//!
//! ```text
//! run_start
//!   test_start            (per test, in run order)
//!     step_start/step_end (per astral.step, live)
//!   test_end              (status, steps, failure, artifacts)
//! run_end                 (always the last line, also after a usage or engine error)
//! ```
//!
//! Field names are camelCase like `report.json`. Additive changes keep
//! [`SCHEMA_VERSION`]; renaming or removing a field bumps it. Viewports
//! (#39) were additive: with a test × viewport matrix each run of a test has
//! its own `test_start` … `test_end`, both with `viewport`, and step events
//! carry the viewport's name; `test_end` may carry `layout` checks.

use astral_mcp::layout::{Emulation, LayoutCheck, Viewport};
use serde::Serialize;

/// Version of the event schema.
pub const SCHEMA_VERSION: u32 = 1;

// Events are built once and written at once: their size does not matter.
#[allow(clippy::large_enum_variant)]
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Event {
    RunStart(RunStart),
    TestStart(TestStart),
    StepStart(StepStart),
    StepEnd(StepEnd),
    TestEnd(TestEnd),
    RunEnd(RunEnd),
}

/// One NDJSON line: the event with its envelope.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Line<'a> {
    pub schema_version: u32,
    pub ts: i64,
    #[serde(flatten)]
    pub event: &'a Event,
}

impl Event {
    /// The event as one NDJSON line (no trailing newline).
    #[must_use]
    pub fn to_line(&self, ts: i64) -> String {
        serde_json::to_string(&Line { schema_version: SCHEMA_VERSION, ts, event: self }).unwrap_or_else(|e| {
            format!("{{\"type\":\"run_end\",\"schemaVersion\":{SCHEMA_VERSION},\"ts\":{ts},\"status\":\"error\",\"exitCode\":3,\"error\":{{\"kind\":\"engine\",\"message\":\"could not serialise an event: {e}\"}}}}")
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Runner {
    pub name: String,
    pub version: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectRef {
    pub root: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvRef {
    pub name: String,
    pub base_url: String,
    /// Only `readOnly` tests run on a protected env.
    pub protected: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineRef {
    /// `lite` | `cdp`.
    pub kind: String,
    /// What the browser says it is (`Browser.getVersion` product), e.g.
    /// `HeadlessChrome/142.0.0.0`.
    pub product: String,
    /// Launched by the runner (`true`) or reached at `--cdp-url`.
    pub launched: bool,
    /// The binary launched, when one was.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub binary: Option<String>,
    /// From launching (or connecting) to the first protocol answer.
    pub start_ms: u64,
    /// Whether the engine renders pixels (screenshots); `lite` does not and
    /// keeps DOM snapshots instead.
    pub screenshots: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunStart {
    pub runner: Runner,
    pub project: ProjectRef,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub env: Option<EnvRef>,
    pub engine: EngineRef,
    /// Test ids, in run order.
    pub tests: Vec<String>,
    /// The artifacts folder.
    pub out: String,
}

/// The viewport of one run of a test (#39): what was asked and, on
/// `test_end`, how the engine applied it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewportRef {
    /// `name`, `width`, `height`, `dpr`, `touch`, `userAgent?`.
    #[serde(flatten)]
    pub viewport: Viewport,
    /// Per part: `emulated` | `resized` | `notEmulated`, and what the page
    /// measured (`test_end` only).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub emulation: Option<Emulation>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TestStart {
    pub test_id: String,
    pub name: String,
    /// The test's source file.
    pub file: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ticket: Option<String>,
    /// 1-based position in the run (each test × viewport × language counts once).
    pub index: usize,
    pub total: usize,
    /// The viewport of this run, when the test or collection lists viewports.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub viewport: Option<ViewportRef>,
    /// The guide language of this run (`--lang`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lang: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StepStart {
    pub test_id: String,
    /// 1-based `astral.step` index.
    pub step: usize,
    pub name: String,
    /// The viewport name of the run, when it has one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub viewport: Option<String>,
    /// The guide language of the run (`--lang`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lang: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum StepStatus {
    Passed,
    Failed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StepEnd {
    pub test_id: String,
    pub step: usize,
    pub name: String,
    pub status: StepStatus,
    pub duration_ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub viewport: Option<String>,
    /// The guide language of the run (`--lang`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lang: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum TestStatus {
    Passed,
    /// The app under test did not do what the test expects.
    Failed,
    /// Not run (protected env and not `readOnly`, or `--bail`).
    Skipped,
    /// The test could not be run as written (config, engine): not a verdict
    /// on the app.
    Error,
}

/// A step as `test_end` lists it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StepBrief {
    pub step: usize,
    pub name: String,
    pub status: StepStatus,
    pub duration_ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum FailureKind {
    /// An `astral.expect.*` did not hold: see `expected` / `actual`.
    Assertion,
    /// An action (`click`, `fill`, `navigate`…) could not be done: see
    /// `target`.
    Action,
    /// The test's own code threw.
    Script,
    /// The test ran out of time (`--timeout-ms`).
    Timeout,
    /// The project config, env or a credential is not usable here.
    Config,
    /// The browser died or stopped answering.
    Engine,
    /// Stopped (Ctrl-C).
    Stopped,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConsoleBrief {
    pub level: String,
    pub text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ErrorBrief {
    pub kind: String,
    pub message: String,
    pub count: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RequestBrief {
    pub method: String,
    pub url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<u64>,
}

/// Why a test failed, with what an agent needs to fix the code. Every text
/// is redacted (credentials, typed secrets) like `report.json`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Failure {
    pub kind: FailureKind,
    pub message: String,
    /// The failing step (1-based); `None` when it failed outside any step.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub step: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub step_name: Option<String>,
    /// The assertion, e.g. `url` / `expect.url('/account')`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub assertion: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expected: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub actual: Option<String>,
    /// The element the failing action targeted (`textbox "Email"`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target: Option<String>,
    /// The page's URL when it failed (the browser's, redacted).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    /// A few lines of the page's accessibility tree around the target (or
    /// its top when the target is not on the page).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dom_excerpt: Option<String>,
    /// Console errors and warnings during the failing step.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub console: Vec<ConsoleBrief>,
    /// Error Inbox groups (exceptions, failed API calls…) during the step.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub errors: Vec<ErrorBrief>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub failing_requests: Vec<RequestBrief>,
    /// The failure screenshot (`cdp` engine).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub screenshot: Option<String>,
    /// The full DOM snapshot file at the failure.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dom_snapshot: Option<String>,
    /// What to do about it, when the runner knows.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hint: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TestEnd {
    pub test_id: String,
    pub name: String,
    pub status: TestStatus,
    pub duration_ms: u64,
    pub steps: Vec<StepBrief>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub failure: Option<Failure>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub skip_reason: Option<String>,
    /// This test's artifacts folder (`report.json`, `report.html`, PNGs or
    /// DOM snapshots).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub report_dir: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub report_json: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub report_html: Option<String>,
    /// Credentials this test uses that cannot be resolved here (named, never
    /// valued).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub warnings: Vec<String>,
    /// The viewport of this run and how the engine applied it (#39).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub viewport: Option<ViewportRef>,
    /// Layout checks of the run (`astral.expect.layout`, `layoutCheck`):
    /// `status` passed | failed | skipped (an engine without layout, with
    /// `reason`), findings with rule, severity, selector, rect, message and
    /// fix; `screenshot` is an absolute path.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub layout: Vec<LayoutCheck>,
    /// The guide language of this run (`--lang`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lang: Option<String>,
}

impl TestEnd {
    /// `login [mobile]`, or the id alone.
    #[must_use]
    pub fn label(&self) -> String {
        with_lang(label(&self.test_id, self.viewport.as_ref()), self.lang.as_deref())
    }
}

impl TestStart {
    #[must_use]
    pub fn label(&self) -> String {
        with_lang(label(&self.test_id, self.viewport.as_ref()), self.lang.as_deref())
    }
}

/// `label [lang]` when the run has a language.
#[must_use]
pub fn with_lang(label: String, lang: Option<&str>) -> String {
    match lang {
        Some(l) => format!("{label} [{l}]"),
        None => label,
    }
}

/// `id [viewport]`.
#[must_use]
pub fn label(id: &str, vp: Option<&ViewportRef>) -> String {
    match vp {
        Some(v) => format!("{id} [{}]", v.viewport.name),
        None => id.to_owned(),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Totals {
    pub tests: usize,
    pub passed: usize,
    pub failed: usize,
    pub skipped: usize,
    pub errors: usize,
}

impl Totals {
    pub fn add(&mut self, s: TestStatus) {
        self.tests += 1;
        match s {
            TestStatus::Passed => self.passed += 1,
            TestStatus::Failed => self.failed += 1,
            TestStatus::Skipped => self.skipped += 1,
            TestStatus::Error => self.errors += 1,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum RunStatus {
    Passed,
    Failed,
    Error,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum RunErrorKind {
    Usage,
    Config,
    Engine,
    /// `--guide-export` could not write its folder.
    Export,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunError {
    pub kind: RunErrorKind,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hint: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunEnd {
    pub status: RunStatus,
    /// The process exit code (0 pass, 1 test failure, 2 usage/config, 3 engine).
    pub exit_code: u8,
    pub totals: Totals,
    pub duration_ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub out: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub junit: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<RunError>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    fn line(e: &Event) -> Value {
        serde_json::from_str(&e.to_line(1_700_000_000_000)).unwrap()
    }

    #[test]
    fn every_line_carries_type_schema_version_and_ts() {
        let e = Event::StepStart(StepStart { test_id: "login".into(), step: 1, name: "Open".into(), viewport: None, lang: None });
        let v = line(&e);
        assert_eq!(v, json!({ "type": "step_start", "schemaVersion": SCHEMA_VERSION, "ts": 1_700_000_000_000_i64, "testId": "login", "step": 1, "name": "Open" }));
        assert!(!e.to_line(0).contains('\n'), "one event, one line");
    }

    #[test]
    fn a_language_is_on_every_test_and_step_event_when_there_is_one() {
        let s = Event::StepStart(StepStart { test_id: "login".into(), step: 1, name: "Open".into(), viewport: None, lang: Some("pl".into()) });
        assert_eq!(line(&s)["lang"], "pl");
        let e = Event::StepEnd(StepEnd { test_id: "login".into(), step: 1, name: "Open".into(), status: StepStatus::Passed, duration_ms: 1, error: None, viewport: None, lang: Some("pl".into()) });
        assert_eq!(line(&e)["lang"], "pl");
        let t = Event::TestStart(TestStart { test_id: "login".into(), name: "Login".into(), file: "f".into(), ticket: None, index: 1, total: 2, viewport: None, lang: Some("pl".into()) });
        assert_eq!(line(&t)["lang"], "pl");
        assert_eq!(match &t { Event::TestStart(x) => x.label(), _ => unreachable!() }, "login [pl]");
    }

    #[test]
    fn a_failure_says_what_and_where_and_omits_what_it_does_not_know() {
        let e = Event::TestEnd(TestEnd {
            test_id: "login".into(),
            name: "Login".into(),
            status: TestStatus::Failed,
            duration_ms: 1200,
            steps: vec![StepBrief { step: 2, name: "Sign in".into(), status: StepStatus::Failed, duration_ms: 900, error: Some("expected url".into()) }],
            failure: Some(Failure {
                kind: FailureKind::Assertion,
                message: "expected the URL to match /account".into(),
                step: Some(2),
                step_name: Some("Sign in".into()),
                assertion: Some("url".into()),
                expected: Some("/account".into()),
                actual: Some("http://127.0.0.1:4555/login".into()),
                target: None,
                url: Some("http://127.0.0.1:4555/login".into()),
                title: None,
                dom_excerpt: Some("- heading \"Sign in\"".into()),
                console: vec![ConsoleBrief { level: "error".into(), text: "boom".into(), source: None }],
                errors: vec![],
                failing_requests: vec![RequestBrief { method: "POST".into(), url: "http://x/api/login".into(), status: Some(401) }],
                screenshot: None,
                dom_snapshot: None,
                hint: None,
            }),
            skip_reason: None,
            report_dir: Some("/out/login".into()),
            report_json: Some("/out/login/report.json".into()),
            report_html: Some("/out/login/report.html".into()),
            warnings: vec![],
            viewport: None,
            layout: vec![],
            lang: None,
        });
        let v = line(&e);
        assert_eq!(v["type"], "test_end");
        assert_eq!(v["status"], "failed");
        let f = &v["failure"];
        assert_eq!((f["kind"].as_str(), f["expected"].as_str(), f["actual"].as_str()), (Some("assertion"), Some("/account"), Some("http://127.0.0.1:4555/login")));
        assert_eq!(f["failingRequests"][0]["status"], 401);
        assert!(f.get("target").is_none() && f.get("errors").is_none() && v.get("skipReason").is_none() && v.get("warnings").is_none());
        assert_eq!(v["steps"][0]["durationMs"], 900);
    }

    #[test]
    fn run_end_has_the_exit_code_and_a_typed_error() {
        let e = Event::RunEnd(RunEnd {
            status: RunStatus::Error,
            exit_code: 3,
            totals: Totals::default(),
            duration_ms: 5,
            out: None,
            junit: None,
            error: Some(RunError { kind: RunErrorKind::Engine, message: "no browser".into(), hint: Some("install Chrome".into()) }),
        });
        let v = line(&e);
        assert_eq!((v["type"].as_str(), v["status"].as_str(), v["exitCode"].as_u64()), (Some("run_end"), Some("error"), Some(3)));
        assert_eq!(v["error"]["kind"], "engine");
        assert_eq!(v["totals"], json!({ "tests": 0, "passed": 0, "failed": 0, "skipped": 0, "errors": 0 }));
    }

    #[test]
    fn totals_count_each_status() {
        let mut t = Totals::default();
        for s in [TestStatus::Passed, TestStatus::Failed, TestStatus::Skipped, TestStatus::Error, TestStatus::Passed] {
            t.add(s);
        }
        assert_eq!(t, Totals { tests: 5, passed: 2, failed: 1, skipped: 1, errors: 1 });
    }
}
