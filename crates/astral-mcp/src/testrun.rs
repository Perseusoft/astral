//! Test runs: what `astral.test` / `astral.step` / `astral.expect` record,
//! and how a run is written to disk, listed, read back and pruned.
//!
//! A run is a folder `<root>/<id>/` where `root` is
//! `<data_dir>/astral/test-runs` in the app and `id` is
//! `YYYYMMDD-HHMMSS-<slug>` (UTC, sortable):
//!
//! * `report.json` — the [`Report`], rewritten after every step so a run cut
//!   short still leaves what it did;
//! * `report.html` — a self-contained page for a person (`report_html.rs`);
//! * `NN-<step>.png` — the evidence screenshots.
//!
//! Everything written goes through [`Report::sealed`]: credential-shaped
//! values are redacted and every value typed into a password or other
//! sensitive field during the run is replaced by a mask, wherever it appears.
//! Pages already arrive redacted (`capture.rs`); this is the last pass over
//! what a script itself may have put in names, messages and actions.
//!
//! The functions here are synchronous file I/O; the async side
//! (`testexec.rs`) calls them through `spawn_blocking`.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::redact;

/// Format version of `report.json`.
pub const REPORT_VERSION: u32 = 1;
/// Steps recorded per run; more is an error.
pub const MAX_STEPS: usize = 100;
/// Screenshot names listed in the markdown summary.
const MAX_LISTED_SHOTS: usize = 10;

/// Screenshots saved per run (automatic and explicit).
pub const MAX_SCREENSHOTS: usize = 60;
/// Actions remembered per step.
pub const MAX_ACTIONS_PER_STEP: usize = 50;
/// Assertions remembered per step.
pub const MAX_ASSERTIONS_PER_STEP: usize = 50;
/// What replaces a typed secret in a report.
pub const MASK: &str = "••••••";
/// Typed secrets shorter than this are masked in actions but not searched
/// for in the rest of the report (a one-letter "secret" would mask every
/// word that contains it).
pub const MIN_SCRUB_CHARS: usize = 3;
/// Run folders looked at when listing.
const MAX_LISTED: usize = 1000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    Running,
    Passed,
    Failed,
}

impl Status {
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Running => "running",
            Self::Passed => "passed",
            Self::Failed => "failed",
        }
    }
}

/// What a run records (`record` option of `astral.test`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum RecordMode {
    /// No automatic screenshots except when a step fails; no action markers.
    Off,
    /// A screenshot at the end of every step (and on failure); actions are
    /// marked on the page.
    #[default]
    Steps,
    /// `Steps`, plus a screenshot after every action (click, type, select,
    /// key, navigation), taken while its marker is on screen.
    Actions,
    /// `Actions`, plus frames of the tab at [`VIDEO_FPS`] assembled into an
    /// animated PNG (`recording.png`) and a frame player in the report.
    Video,
}

impl RecordMode {
    #[must_use]
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "off" | "never" => Some(Self::Off),
            "steps" | "always" => Some(Self::Steps),
            "actions" => Some(Self::Actions),
            "video" => Some(Self::Video),
            _ => None,
        }
    }

    /// Mark actions on the page.
    #[must_use]
    pub fn marks(self) -> bool {
        self != Self::Off
    }

    /// A screenshot after every action.
    #[must_use]
    pub fn action_shots(self) -> bool {
        matches!(self, Self::Actions | Self::Video)
    }
}

/// Frames per second of `record: 'video'`.
pub const VIDEO_FPS: u64 = 4;
/// Longest recording; frames stop after it.
pub const VIDEO_MAX_MS: u64 = 5 * 60 * 1000;
/// Most bytes of frames per run; frames stop after it.
pub const VIDEO_MAX_BYTES: u64 = 200 * 1024 * 1024;

/// Where an action happened on the page (CSS pixels of the viewport).
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Point {
    pub x: f64,
    pub y: f64,
    /// Viewport size when it was marked, to place the marker on a thumbnail.
    pub vw: f64,
    pub vh: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bw: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bh: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bx: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub by: Option<f64>,
}

/// One recorded frame of `record: 'video'`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Frame {
    /// Path relative to the run folder (`frames/000001.png`).
    pub file: String,
    pub ts: i64,
}

/// The recording of a `record: 'video'` run.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Video {
    /// The animated PNG (plays in any browser), when it could be assembled.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file: Option<String>,
    /// A native video (H.264 `.mp4`) when the host could encode one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mp4: Option<String>,
    pub frames: Vec<Frame>,
    pub fps: u64,
    pub duration_ms: u64,
    pub bytes: u64,
    /// Stopped early at [`VIDEO_MAX_MS`] or [`VIDEO_MAX_BYTES`].
    #[serde(default)]
    pub truncated: bool,
    #[serde(default)]
    pub notes: Vec<String>,
}

/// One check made by `astral.expect.*`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Assertion {
    /// `visible` | `text` | `url` | `request` | `noErrors`.
    pub kind: String,
    /// What was asserted, in one line.
    pub description: String,
    pub pass: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expected: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub actual: Option<String>,
    /// Why it failed (or the evidence it passed on).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    pub ts: i64,
}

/// One `astral.*` tool call made during a step.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Action {
    pub tool: String,
    /// What it acted on: a locator, a ref, a URL, a key.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<String>,
    /// For `type`: the text, or [`MASK`] for a sensitive field.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    pub ok: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    pub ms: u64,
    #[serde(default)]
    pub ts: i64,
    /// The caption shown on the page (`click «Sign in»`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub caption: Option<String>,
    /// Where it was marked, when the target was found on the page.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub point: Option<Point>,
    /// The screenshot taken after it (`record: 'actions'`), file name.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shot: Option<String>,
    /// The action navigated (the marker belongs to the page before it).
    #[serde(default)]
    pub navigated: bool,
    /// Guide mode: the screenshot taken before a page-changing action, while
    /// the marker shows its target; the guide uses it for that instruction.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub guide_shot: Option<String>,
    /// Guide mode: the instruction for a secret field (`escribe tu contraseña
    /// en «Password»`); the value is never in it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub guide_caption: Option<String>,
}

/// A saved PNG.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Shot {
    /// File name inside the run folder.
    pub file: String,
    /// `astral.screenshot({name})`, or `final`/`failure` for automatic ones.
    pub name: String,
    /// Taken by the step machinery rather than asked for.
    pub auto: bool,
    pub bytes: usize,
    pub ts: i64,
    /// Marks were drawn on it (`annotate`).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub annotated: bool,
}

/// What the network did during a step.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NetEvidence {
    pub total: usize,
    pub failed: usize,
    /// Compact lines (`seq METHOD path status duration size initiator`),
    /// failing requests first.
    pub lines: Vec<String>,
    /// Failing requests in detail: method, url, status, duration, error,
    /// redacted headers and capped, redacted bodies.
    pub failing: Vec<Value>,
    /// More requests happened than [`Self::lines`] shows.
    #[serde(default)]
    pub truncated: bool,
}

/// A console error or warning during a step.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConsoleLine {
    pub level: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
}

/// An Error Inbox group that appeared or recurred during a step.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ErrorLine {
    pub id: String,
    pub kind: String,
    pub count: u64,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub action: Option<String>,
}

/// Everything captured at the end of a step (or of a run that failed
/// outside one).
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Evidence {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default)]
    pub screenshots: Vec<Shot>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub network: Option<NetEvidence>,
    #[serde(default)]
    pub console: Vec<ConsoleLine>,
    #[serde(default)]
    pub errors: Vec<ErrorLine>,
    /// On a failed step: `error_detail` of up to 3 of [`Self::errors`]
    /// (exceptions and failed requests first): `{group, samples}`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub error_details: Vec<Value>,
    /// On a failed step: what an agent passes to the MCP tools to dig in
    /// (`tabId`, Error Inbox ids, failing request `seq`s, cursors).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub debug: Option<Value>,
    /// What could not be captured, and why (a group the user turned off, no tab).
    #[serde(default)]
    pub notes: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Step {
    /// 1-based.
    pub index: usize,
    pub name: String,
    pub status: Status,
    pub started_at: i64,
    pub ended_at: i64,
    pub duration_ms: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub failed_assertion: Option<Assertion>,
    #[serde(default)]
    pub assertions: Vec<Assertion>,
    #[serde(default)]
    pub actions: Vec<Action>,
    #[serde(default)]
    pub evidence: Evidence,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub steps: usize,
    pub passed: usize,
    pub failed: usize,
    pub assertions: usize,
    pub assertions_failed: usize,
    pub screenshots: usize,
}

/// Guide mode (`astral.test(..., {guide: {lang, title, intro}})`): the run
/// also writes `guide.md` and `guide.html` next to its report.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GuideInfo {
    /// File names inside the run folder.
    pub md: String,
    pub html: String,
    /// The language the captions are written in (as requested).
    pub lang: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub intro: Option<String>,
    /// The guide's translation of each step title, keyed by the step name as
    /// written in the script (from the test's `<id>.guide.json`); empty for a
    /// guide with no sidecar.
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub step_titles: std::collections::BTreeMap<String, String>,
    /// The video and subtitles written next to the guide, when the run asked
    /// for a language (`--lang` / `lang`) and recorded a video.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub media: Option<GuideMedia>,
    /// Reading-time pacing of the guide video and its subtitles (from the
    /// sidecar's `pace`); `None`: [`Pace::default`].
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pace: Option<Pace>,
}

/// How long the guide video holds each captioned action's frame so that its
/// subtitle can be read: `min_ms + per_char_ms × characters`, capped at
/// `max_ms`. The run itself is never slowed down.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Pace {
    pub min_ms: u64,
    pub per_char_ms: u64,
    pub max_ms: u64,
}

impl Default for Pace {
    fn default() -> Self {
        Self { min_ms: 1200, per_char_ms: 55, max_ms: 8000 }
    }
}

/// The video and subtitle files of a guide run, file names inside the run
/// folder.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GuideMedia {
    /// `guide.mp4`, when `ffmpeg` was available.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub video: Option<String>,
    /// `subtitles.vtt`.
    pub vtt: String,
    /// `subtitles.srt`.
    pub srt: String,
    /// What could not be done (no `ffmpeg`, an encoder failure).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub version: u32,
    pub id: String,
    pub name: String,
    pub status: Status,
    pub started_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ended_at: Option<i64>,
    pub duration_ms: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tab_id: Option<String>,
    pub continue_on_failure: bool,
    pub record: RecordMode,
    pub totals: Summary,
    /// A short markdown summary (pass/fail per step, the failure, the report
    /// and recording paths), ready to paste into an issue comment.
    #[serde(default)]
    pub summary: String,
    /// Why the run failed outside a step (an exception in the test body, the
    /// script's time limit).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub failed_assertion: Option<Assertion>,
    /// `astral.expect.*` called in the test body, outside any step.
    #[serde(default)]
    pub assertions: Vec<Assertion>,
    pub steps: Vec<Step>,
    /// Captured when the run failed outside a step.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub evidence: Option<Evidence>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub video: Option<Video>,
    /// The `run_script` call that recorded it (as in the audit log).
    pub script_run_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub client: Option<String>,
    /// The saved test this run replayed (`saved.rs`), if any.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub test_id: Option<String>,
    /// The saved test's ticket (`owner/repo#123`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ticket: Option<String>,
    /// The env of `.astral/config.json` it ran against.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub env: Option<String>,
    /// The user stopped it (Astral's Tests panel).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub stopped: bool,
    /// Load and render performance of each document the run's tab showed:
    /// the page it started on and every navigation during the run, oldest
    /// first (`perf.rs`; empty when the network group is off).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub performance: Vec<crate::perf::PerfRecord>,
    /// The viewport the run used and how it was applied (#39), when it set one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub viewport: Option<crate::layout::ViewportRun>,
    /// Layout checks made during the run (`astral.expect.layout`,
    /// `layoutCheck`), in order (#39).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub layout: Vec<crate::layout::LayoutCheck>,
    /// Set when the run was asked for a user guide (guide mode).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub guide: Option<GuideInfo>,
    /// The project's git commit and whether its tree had uncommitted
    /// changes when the run started (`gitstate.rs`); absent for a run with
    /// no project, outside a repository, or recorded before this existed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub git: Option<crate::gitstate::GitState>,
    /// [`crate::project::root_id`] of the project the run belonged to, so
    /// evidence is never compared across repositories (`tasks.rs`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_root_id: Option<String>,
    /// Things about the run as a whole that a reader should know: the engine
    /// could not apply the guide's locale, no `ffmpeg` for the guide video.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub notes: Vec<String>,
    /// A masked value (a password, a code) was typed during the run, in a step
    /// or outside one. A guide video shows the forms with what was typed, so an
    /// export that leaves out the pictures of such steps leaves the video out
    /// too when this is set.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub secret_typed: bool,
}

impl Report {
    #[must_use]
    pub fn new(id: String, name: String, started_at: i64, script_run_id: String) -> Self {
        Self {
            version: REPORT_VERSION,
            id,
            name,
            status: Status::Running,
            started_at,
            ended_at: None,
            duration_ms: 0,
            tab_id: None,
            continue_on_failure: false,
            record: RecordMode::Steps,
            totals: Summary::default(),
            summary: String::new(),
            error: None,
            failed_assertion: None,
            assertions: Vec::new(),
            steps: Vec::new(),
            evidence: None,
            video: None,
            script_run_id,
            client: None,
            test_id: None,
            ticket: None,
            env: None,
            stopped: false,
            performance: Vec::new(),
            viewport: None,
            layout: Vec::new(),
            guide: None,
            git: None,
            project_root_id: None,
            notes: Vec::new(),
            secret_typed: false,
        }
    }

    /// Recount [`Report::totals`] from the steps.
    pub fn recount(&mut self) {
        let mut s = Summary { steps: self.steps.len(), ..Summary::default() };
        for st in &self.steps {
            match st.status {
                Status::Passed => s.passed += 1,
                Status::Failed => s.failed += 1,
                Status::Running => {}
            }
            s.assertions += st.assertions.len();
            s.assertions_failed += st.assertions.iter().filter(|a| !a.pass).count();
            s.screenshots += st.evidence.screenshots.len() + st.actions.iter().map(|a| usize::from(a.shot.is_some()) + usize::from(a.guide_shot.is_some())).sum::<usize>();
        }
        s.assertions += self.assertions.len();
        s.assertions_failed += self.assertions.iter().filter(|a| !a.pass).count();
        s.screenshots += self.evidence.as_ref().map_or(0, |e| e.screenshots.len());
        self.totals = s;
    }

    /// Close the run: duration, final status (failed when a step failed or
    /// the run has an error), summary.
    pub fn finish(&mut self, ended_at: i64) {
        self.ended_at = Some(ended_at);
        self.duration_ms = u64::try_from(ended_at.saturating_sub(self.started_at)).unwrap_or(0);
        self.recount();
        let failed = self.error.is_some() || self.totals.failed > 0 || self.assertions.iter().any(|a| !a.pass);
        self.status = if failed { Status::Failed } else { Status::Passed };
    }

    /// The report as it may be written or returned: every string redacted
    /// and every secret masked (see the module docs).
    #[must_use]
    pub fn sealed(&self, secrets: &[String]) -> Report {
        let mut v = serde_json::to_value(self).unwrap_or(Value::Null);
        scrub_value(&mut v, secrets);
        serde_json::from_value(v).unwrap_or_else(|_| self.clone())
    }

    /// The markdown [`Report::summary`]: a heading with the verdict, one table
    /// row per step, the first failure, and the run's files by name, relative
    /// to the run folder (never an absolute or home-directory path), so it can
    /// be pasted as is into any ticket tool.
    #[must_use]
    pub fn markdown(&self, _dir: &Path) -> String {
        use std::fmt::Write as _;
        let verdict = match self.status {
            Status::Passed => "PASSED",
            Status::Failed => "FAILED",
            Status::Running => "RUNNING",
        };
        let cell = |s: &str| s.replace('|', "\\|").replace(['\n', '\r'], " ").chars().take(160).collect::<String>();
        #[allow(clippy::cast_precision_loss)]
        let secs = |ms: u64| format!("{:.1} s", ms as f64 / 1000.0);
        let mut m = format!(
            "### Test «{}»: {verdict} ({}/{} steps, {})\n\n",
            cell(&self.name),
            self.totals.passed,
            self.totals.steps,
            secs(self.duration_ms)
        );
        if !self.steps.is_empty() {
            m.push_str("| # | Step | Status | Duration | Detail |\n|---|---|---|---|---|\n");
            for st in &self.steps {
                let detail = st
                    .failed_assertion
                    .as_ref()
                    .map(|a| format!("expect.{}: {}{}", a.kind, a.description, a.actual.as_deref().map(|x| format!(" (actual: {x})")).unwrap_or_default()))
                    .or_else(|| st.error.clone())
                    .unwrap_or_default();
                let _ = writeln!(
                    m,
                    "| {} | {} | {} | {} | {} |",
                    st.index,
                    cell(&st.name),
                    match st.status {
                        Status::Passed => "ok",
                        Status::Failed => "**failed**",
                        Status::Running => "running",
                    },
                    secs(st.duration_ms),
                    cell(&detail)
                );
            }
            m.push('\n');
        }
        if let Some(e) = &self.error {
            let _ = writeln!(m, "**Error outside the steps:** {}\n", cell(e));
        }
        if let Some(f) = self.steps.iter().find(|s| s.status == Status::Failed) {
            let _ = write!(m, "**First failure:** step {} «{}»", f.index, cell(&f.name));
            if let Some(u) = &f.evidence.url {
                let _ = write!(m, " at `{}`", cell(u));
            }
            m.push('\n');
            let failing: Vec<&str> = f.evidence.network.as_ref().map(|n| n.lines.iter().take(f.evidence.network.as_ref().map_or(0, |n| n.failed.min(3))).map(String::as_str).collect()).unwrap_or_default();
            for l in failing {
                let _ = writeln!(m, "- failed request: `{}`", cell(l));
            }
            for g in f.evidence.errors.iter().take(3) {
                let _ = writeln!(m, "- error `{}` {} ×{}: {}", g.id, g.kind, g.count, cell(&g.message));
            }
            m.push('\n');
        }
        if !self.performance.is_empty() {
            m.push_str(&perf_markdown(&self.performance));
        }
        if let Some(v) = &self.viewport {
            let _ = writeln!(m, "- Viewport: {} ({})", cell(&v.viewport.label()), cell(&v.emulation.line()));
        }
        for c in &self.layout {
            let _ = writeln!(m, "- {}", cell(&c.summary(0)));
            for f in c.findings.iter().take(5) {
                let _ = writeln!(m, "  - {}", cell(&f.line()));
            }
        }
        let _ = writeln!(m, "- Report: `report.html` (in the run folder)");
        if let Some(v) = &self.video {
            if let Some(f) = v.mp4.as_ref().or(v.file.as_ref()) {
                let _ = writeln!(m, "- Recording: `{}` (in the run folder)", cell(f));
            }
        }
        let shots = self.screenshot_files();
        if !shots.is_empty() {
            let _ = writeln!(m, "- Screenshots (in the run folder, attach them to the ticket):");
            for f in shots.iter().take(MAX_LISTED_SHOTS) {
                let _ = writeln!(m, "  - `{}`", cell(f));
            }
            if shots.len() > MAX_LISTED_SHOTS {
                let _ = writeln!(m, "  - and {} more", shots.len() - MAX_LISTED_SHOTS);
            }
        }
        if let Some(t) = &self.test_id {
            let _ = writeln!(m, "- Saved test: `{t}`{}", self.env.as_deref().map(|e| format!(" (env `{e}`)")).unwrap_or_default());
        }
        if let Some(t) = &self.ticket {
            let _ = writeln!(m, "- Ticket: {}", cell(t));
        }
        if self.stopped {
            m.push_str("- Stopped by the user\n");
        }
        let _ = writeln!(m, "- Id: `{}` (test_run_get)", self.id);
        m
    }

    /// Screenshot file names, the failed steps' first, without duplicates.
    fn screenshot_files(&self) -> Vec<String> {
        let mut out: Vec<String> = Vec::new();
        let mut push = |f: &str| {
            if !f.is_empty() && !out.iter().any(|o| o == f) {
                out.push(f.to_owned());
            }
        };
        let step_files = |st: &Step| -> Vec<String> {
            st.evidence.screenshots.iter().map(|x| x.file.clone()).chain(st.actions.iter().flat_map(|a| a.guide_shot.clone().into_iter().chain(a.shot.clone()))).collect()
        };
        for st in self.steps.iter().filter(|s| s.status == Status::Failed) {
            for f in step_files(st) {
                push(&f);
            }
        }
        if let Some(e) = &self.evidence {
            for x in &e.screenshots {
                push(&x.file);
            }
        }
        for st in self.steps.iter().filter(|s| s.status != Status::Failed) {
            for f in step_files(st) {
                push(&f);
            }
        }
        out
    }

    /// The short form `test_runs_list`, `run_script` and the app use.
    #[must_use]
    pub fn brief(&self, dir: &Path) -> RunBrief {
        RunBrief {
            id: self.id.clone(),
            name: self.name.clone(),
            status: self.status,
            started_at: self.started_at,
            duration_ms: self.duration_ms,
            totals: self.totals,
            summary: self.summary.clone(),
            error: self.error.clone(),
            test_id: self.test_id.clone(),
            ticket: self.ticket.clone(),
            env: self.env.clone(),
            stopped: self.stopped,
            dir: dir.display().to_string(),
            report_html: dir.join("report.html").display().to_string(),
            report_json: dir.join("report.json").display().to_string(),
            guide: self.guide.clone(),
        }
    }
}

/// A vital as a report cell: `1.20 s (good)`, `n/a` when the engine
/// cannot measure it, `—` when it was not observed.
#[must_use]
pub fn vital_cell(name: crate::perf::VitalName, v: crate::perf::Vital) -> String {
    use crate::perf::MetricStatus;
    match (v.status, v.value) {
        (MetricStatus::Measured, Some(x)) => format!("{}{}", crate::perf::fmt_value(name, x), v.rating.map(|r| format!(" ({})", r.label())).unwrap_or_default()),
        (MetricStatus::Unsupported, _) => "n/a".into(),
        _ => "—".into(),
    }
}

/// The performance table of the markdown summary.
fn perf_markdown(records: &[crate::perf::PerfRecord]) -> String {
    use std::fmt::Write as _;
    let mut m = String::from("#### Performance per navigation

| navId | Page | TTFB | FCP | LCP | CLS | INP | Load |
|---|---|---|---|---|---|---|---|
");
    for r in records {
        let path = url::Url::parse(&r.url).map_or_else(|_| r.url.clone(), |u| u.path().to_owned());
        let cells: Vec<String> = crate::perf::vitals_list(&r.vitals).iter().map(|(_, n, v)| vital_cell(*n, *v)).collect();
        let load = r.navigation.as_ref().and_then(|n| n.load_ms).map_or_else(|| "—".to_owned(), crate::perf::fmt_ms);
        let _ = writeln!(m, "| {} | `{}` | {} | {load} |", r.nav_id, path.replace('|', "\\|").chars().take(80).collect::<String>(), cells.join(" | "));
    }
    m.push_str("
_n/a: not measured by WebKit; —: not observed yet (INP needs an interaction)._

");
    m
}

/// One run, listed.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunBrief {
    pub id: String,
    pub name: String,
    pub status: Status,
    pub started_at: i64,
    pub duration_ms: u64,
    pub totals: Summary,
    /// A short markdown summary (pass/fail per step, the failure, the report
    /// and recording paths), ready to paste into an issue comment.
    #[serde(default)]
    pub summary: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub test_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ticket: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub env: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub stopped: bool,
    pub dir: String,
    pub report_html: String,
    pub report_json: String,
    /// The guide's files (`guide.md`, `guide.html`) when the run was a guide run.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub guide: Option<GuideInfo>,
}

impl RunBrief {
    /// `id status passed/steps durationMs name` — one line of `test_runs_list`.
    #[must_use]
    pub fn line(&self) -> String {
        format!(
            "{} {} {}/{} {}ms {}",
            self.id,
            self.status.as_str(),
            self.totals.passed,
            self.totals.steps,
            self.duration_ms,
            self.name.chars().take(120).collect::<String>()
        )
    }
}

// ── Redaction ────────────────────────────────────────────────────────────────

/// Mask every secret in `s`, then redact credential-shaped values.
#[must_use]
pub fn scrub(s: &str, secrets: &[String]) -> String {
    let mut out = s.to_owned();
    for sec in secrets {
        if sec.chars().count() >= MIN_SCRUB_CHARS && out.contains(sec.as_str()) {
            out = out.replace(sec.as_str(), MASK);
        }
    }
    redact::redact_secret_values(&out)
}

fn scrub_value(v: &mut Value, secrets: &[String]) {
    match v {
        Value::String(s) => {
            let r = scrub(s, secrets);
            if r != *s {
                *s = r;
            }
        }
        Value::Array(a) => a.iter_mut().for_each(|x| scrub_value(x, secrets)),
        Value::Object(m) => m.values_mut().for_each(|x| scrub_value(x, secrets)),
        _ => {}
    }
}

/// Does a field description (locator name, label, ref fingerprint) name a
/// secret? Used, with the page's own `sensitive` flag, to decide that what
/// was typed must be masked.
#[must_use]
pub fn names_a_secret(s: &str) -> bool {
    // Words of every guide language: a field may be named in the page's language.
    const WORDS: &[&str] = &["pass", "contraseñ", "clave", "secret", "token", "pin", "otp", "cvv", "cvc", "card number", "tarjeta", "código de verificación", "one-time", "hasł", "haslo", "kod", "jednorazow", "numer karty", "sekret"];
    let l = s.to_lowercase();
    WORDS.iter().any(|k| l.contains(k))
        || crate::guide::Lang::ALL.iter().flat_map(|g| g.strings().password_words).any(|k| l.contains(k))
}

// ── Names and folders ────────────────────────────────────────────────────────

/// A folder-safe slug: lowercase ASCII letters and digits joined by `-`,
/// at most 40 characters, `test` when nothing is left.
#[must_use]
pub fn slug(name: &str) -> String {
    let mut out = String::new();
    let mut dash = false;
    for c in name.chars() {
        let c = fold_accent(c);
        if c.is_ascii_alphanumeric() {
            if dash && !out.is_empty() {
                out.push('-');
            }
            dash = false;
            out.push(c.to_ascii_lowercase());
            if out.len() >= 40 {
                break;
            }
        } else {
            dash = true;
        }
    }
    if out.is_empty() {
        "test".into()
    } else {
        out
    }
}

fn fold_accent(c: char) -> char {
    match c {
        'á' | 'à' | 'ä' | 'â' | 'Á' | 'À' | 'Ä' | 'Â' => 'a',
        'é' | 'è' | 'ë' | 'ê' | 'É' | 'È' | 'Ë' | 'Ê' => 'e',
        'í' | 'ì' | 'ï' | 'î' | 'Í' | 'Ì' | 'Ï' | 'Î' => 'i',
        'ó' | 'ò' | 'ö' | 'ô' | 'Ó' | 'Ò' | 'Ö' | 'Ô' => 'o',
        'ú' | 'ù' | 'ü' | 'û' | 'Ú' | 'Ù' | 'Ü' | 'Û' => 'u',
        'ñ' | 'Ñ' => 'n',
        'ç' | 'Ç' => 'c',
        _ => c,
    }
}

/// Days since 1970-01-01 → (year, month, day), proleptic Gregorian.
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    (if m <= 2 { y + 1 } else { y }, m as u32, d as u32)
}

/// `(YYYY, MM, DD, hh, mm, ss)` in UTC.
#[must_use]
pub fn utc_parts(ms: i64) -> (i64, u32, u32, u32, u32, u32) {
    let secs = ms.div_euclid(1000);
    let (y, mo, d) = civil_from_days(secs.div_euclid(86_400));
    let rem = secs.rem_euclid(86_400);
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let (h, mi, s) = ((rem / 3600) as u32, ((rem % 3600) / 60) as u32, (rem % 60) as u32);
    (y, mo, d, h, mi, s)
}

/// `2026-11-04 15:30:12 UTC`.
#[must_use]
pub fn utc_string(ms: i64) -> String {
    let (y, mo, d, h, mi, s) = utc_parts(ms);
    format!("{y:04}-{mo:02}-{d:02} {h:02}:{mi:02}:{s:02} UTC")
}

/// `20261104-153012-<slug>`.
#[must_use]
pub fn run_id_for(started_at: i64, name: &str) -> String {
    let (y, mo, d, h, mi, s) = utc_parts(started_at);
    format!("{y:04}{mo:02}{d:02}-{h:02}{mi:02}{s:02}-{}", slug(name))
}

/// Is this a run folder name we made (and may read or delete)?
#[must_use]
pub fn valid_run_id(id: &str) -> bool {
    let b = id.as_bytes();
    b.len() >= 17
        && b.len() <= 64
        && b[..8].iter().all(u8::is_ascii_digit)
        && b[8] == b'-'
        && b[9..15].iter().all(u8::is_ascii_digit)
        && b[15] == b'-'
        && b[16..].iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'-')
}

/// Create a private directory (0700 on Unix), parents included.
///
/// # Errors
///
/// I/O errors.
pub fn create_private_dir(dir: &Path) -> std::io::Result<()> {
    if let Some(parent) = dir.parent() {
        std::fs::create_dir_all(parent)?;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        std::fs::DirBuilder::new().mode(0o700).create(dir)
    }
    #[cfg(not(unix))]
    {
        std::fs::create_dir(dir)
    }
}

/// Make the folder of a new run under `root`; the id gets `-2`, `-3`, … when
/// a run with the same second and name exists.
///
/// # Errors
///
/// I/O errors (the root cannot be created, the disk is full).
pub fn create_run_dir(root: &Path, started_at: i64, name: &str) -> std::io::Result<(String, PathBuf)> {
    match std::fs::create_dir_all(root) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
        Err(e) => return Err(e),
    }
    // The root may be a folder the user chose (`--out`): its mode is theirs.
    // Only the run's own folder, below, is private (0700).
    let base = run_id_for(started_at, name);
    for n in 1..100 {
        let id = if n == 1 { base.clone() } else { format!("{base}-{n}") };
        let dir = root.join(&id);
        match create_private_dir(&dir) {
            Ok(()) => return Ok((id, dir)),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e),
        }
    }
    Err(std::io::Error::new(std::io::ErrorKind::AlreadyExists, "too many runs with this name in the same second"))
}

/// Write a file atomically (temp + rename), 0600 on Unix.
///
/// # Errors
///
/// I/O errors.
pub fn write_private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write as _;
    let tmp = path.with_extension("tmp");
    let _ = std::fs::remove_file(&tmp);
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut f = opts.open(&tmp)?;
    f.write_all(bytes)?;
    f.flush()?;
    drop(f);
    std::fs::rename(&tmp, path)
}

/// File name for a screenshot: `NN-stepK[-<name slug>].png` (`NN-test…`
/// outside a step). Never the step's name: file names stay free of page and
/// typed text, which the report masks but a file name could not.
#[must_use]
pub fn shot_file(n: usize, step: usize, name: Option<&str>) -> String {
    let base = if step == 0 { format!("{n:02}-test") } else { format!("{n:02}-step{step}") };
    match name.map(slug).filter(|s| s != "test") {
        Some(nm) => format!("{base}-{nm}.png"),
        None => format!("{base}.png"),
    }
}

/// The DOM snapshot file kept in place of a screenshot on an engine that
/// does not render: `NN-stepK-name.png` → `NN-stepK-name.dom.txt`.
#[must_use]
pub fn dom_file(shot_file: &str) -> String {
    format!("{}.dom.txt", shot_file.strip_suffix(".png").unwrap_or(shot_file))
}

/// Write `report.json` (and `report.html` when `html`), sealed.
///
/// # Errors
///
/// I/O errors.
pub fn write_report(dir: &Path, report: &Report, secrets: &[String], html: bool) -> std::io::Result<Report> {
    let mut report = report.clone();
    report.summary = report.markdown(dir);
    let sealed = report.sealed(secrets);
    let json = serde_json::to_vec_pretty(&sealed).map_err(std::io::Error::other)?;
    write_private(&dir.join("report.json"), &json)?;
    if html {
        write_private(&dir.join("report.html"), crate::report_html::render(&sealed).as_bytes())?;
        if sealed.guide.is_some() {
            write_private(&dir.join(crate::guide::GUIDE_MD), crate::guide::markdown(&sealed).as_bytes())?;
            write_private(&dir.join(crate::guide::GUIDE_HTML), crate::guide::html(&sealed).as_bytes())?;
        }
    }
    Ok(sealed)
}

/// Rewrite `report.json` of a run in progress: sealed like [`write_report`],
/// but the markdown `summary` is not rebuilt (it is for finished runs) and no
/// HTML is written. Call it at most a couple of times a second.
///
/// # Errors
///
/// I/O errors.
pub fn write_report_live(dir: &Path, report: &Report, secrets: &[String]) -> std::io::Result<()> {
    let sealed = report.sealed(secrets);
    let json = serde_json::to_vec_pretty(&sealed).map_err(std::io::Error::other)?;
    write_private(&dir.join("report.json"), &json)
}

/// Read one run's report.
///
/// # Errors
///
/// A message for the agent or the app: unknown id, unreadable report.
pub fn read_report(root: &Path, id: &str) -> Result<(Report, PathBuf), String> {
    if !valid_run_id(id) {
        return Err("not a test run id: ids look like 20261104-153012-login (test_runs_list lists them)".into());
    }
    let dir = root.join(id);
    let raw = std::fs::read(dir.join("report.json")).map_err(|_| format!("no test run {id} (it may have been deleted to keep the newest runs)"))?;
    let report: Report = serde_json::from_slice(&raw).map_err(|e| format!("the report of {id} could not be read: {e}"))?;
    Ok((report, dir))
}

/// Run folder names under `root`, newest first.
fn run_dirs(root: &Path) -> Vec<String> {
    let Ok(rd) = std::fs::read_dir(root) else { return Vec::new() };
    let mut ids: Vec<String> = rd
        .filter_map(Result::ok)
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| valid_run_id(n))
        .collect();
    ids.sort_unstable_by(|a, b| b.cmp(a));
    ids.truncate(MAX_LISTED);
    ids
}

/// The newest `limit` runs that have a readable report.
#[must_use]
pub fn list_runs(root: &Path, limit: usize) -> Vec<RunBrief> {
    run_dirs(root)
        .into_iter()
        .filter_map(|id| read_report(root, &id).ok())
        .take(limit)
        .map(|(r, dir)| r.brief(&dir))
        .collect()
}

/// The newest `limit` runs of a saved test.
#[must_use]
pub fn list_runs_of_test(root: &Path, test_id: &str, limit: usize) -> Vec<RunBrief> {
    run_dirs(root)
        .into_iter()
        .filter_map(|id| read_report(root, &id).ok())
        .filter(|(r, _)| r.test_id.as_deref() == Some(test_id))
        .take(limit)
        .map(|(r, dir)| r.brief(&dir))
        .collect()
}

/// Delete all but the newest `keep` run folders (by name, which sorts by
/// start time). Never touches anything that is not a run folder name, and
/// never `except` (the run being written). Returns the ids removed.
#[allow(clippy::must_use_candidate)] // pruning is the point; the ids are a convenience
pub fn prune(root: &Path, keep: usize, except: Option<&str>) -> Vec<String> {
    let mut removed = Vec::new();
    for id in run_dirs(root).into_iter().skip(keep.max(1)) {
        if Some(id.as_str()) == except {
            continue;
        }
        let dir = root.join(&id);
        // Only a plain directory: never follow a symlink out of the root.
        if std::fs::symlink_metadata(&dir).is_ok_and(|m| m.is_dir() && !m.file_type().is_symlink()) && std::fs::remove_dir_all(&dir).is_ok() {
            removed.push(id);
        }
    }
    removed
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> Report {
        let mut r = Report::new("20261104-153012-login".into(), "Login".into(), 1_793_806_212_000, "abcd1234".into());
        r.tab_id = Some("panel-1".into());
        r.steps.push(Step {
            index: 1,
            name: "Open a tab".into(),
            status: Status::Passed,
            started_at: 1_793_806_212_000,
            ended_at: 1_793_806_212_400,
            duration_ms: 400,
            error: None,
            failed_assertion: None,
            assertions: vec![],
            actions: vec![],
            evidence: Evidence::default(),
        });
        r.steps.push(Step {
            index: 2,
            name: "Sign in".into(),
            status: Status::Failed,
            started_at: 1_793_806_212_400,
            ended_at: 1_793_806_213_400,
            duration_ms: 1000,
            error: Some("expect.text failed: hunter22 Bearer abcdefghijklmnop".into()),
            failed_assertion: Some(Assertion {
                kind: "text".into(),
                description: "text \"Hola\"".into(),
                pass: false,
                expected: Some("Hola".into()),
                actual: Some("Error".into()),
                message: None,
                ts: 0,
            }),
            assertions: vec![],
            actions: vec![Action { tool: "type".into(), target: Some("textbox \"Contraseña\"".into()), detail: Some("hunter22".into()), ok: true, error: None, ms: 30, ts: 0, caption: None, point: None, shot: None, navigated: false, guide_shot: None, guide_caption: None }],
            evidence: Evidence { screenshots: vec![Shot { file: "02-step2-failure.png".into(), name: "failure".into(), auto: true, bytes: 10, ts: 0, annotated: false }], ..Evidence::default() },
        });
        r
    }

    #[test]
    fn summary_has_no_absolute_paths_lists_screenshots_and_stays_scrubbed() {
        let mut r = sample();
        r.finish(1_793_806_214_000);
        let dir = std::path::Path::new("/Users/someone/Library/Application Support/astral/runs/x");
        let md = r.markdown(dir);
        assert!(!md.contains("/Users/") && !md.contains("Application Support"), "{md}");
        assert!(md.contains("`report.html`") && md.contains("`02-step2-failure.png`"), "{md}");
        let sealed = r.sealed(&["hunter22".into()]).markdown(dir);
        assert!(!sealed.contains("hunter22"), "{sealed}");
        // The cap: the failed step's shots come first, then "and N more".
        let mut many = sample();
        many.steps[0].evidence.screenshots = (0..14).map(|i| Shot { file: format!("a{i}.png"), name: "n".into(), auto: false, bytes: 1, ts: 0, annotated: false }).collect();
        many.finish(1_793_806_214_000);
        let md = many.markdown(dir);
        assert!(md.contains("`02-step2-failure.png`") && md.contains("and 5 more") && !md.contains("`a9.png`"), "{md}");
    }

    #[test]
    fn dom_files_take_the_shot_name() {
        assert_eq!(dom_file(&shot_file(3, 2, Some("failure"))), "03-step2-failure.dom.txt");
        assert_eq!(dom_file("x"), "x.dom.txt");
    }

    #[test]
    fn finish_counts_and_fails_when_a_step_failed() {
        let mut r = sample();
        r.finish(1_793_806_214_000);
        assert_eq!(r.status, Status::Failed);
        assert_eq!(r.duration_ms, 2000);
        assert_eq!((r.totals.steps, r.totals.passed, r.totals.failed, r.totals.screenshots), (2, 1, 1, 1));
        let mut ok = sample();
        ok.steps.pop();
        ok.finish(1_793_806_214_000);
        assert_eq!(ok.status, Status::Passed);
        ok.error = Some("boom".into());
        ok.finish(1_793_806_214_000);
        assert_eq!(ok.status, Status::Failed, "an error outside a step fails the run");
    }

    #[test]
    fn sealing_masks_typed_secrets_everywhere_and_redacts_credentials() {
        let r = sample().sealed(&["hunter22".into(), "ab".into()]);
        let text = serde_json::to_string(&r).unwrap();
        assert!(!text.contains("hunter22"), "{text}");
        assert!(text.contains(MASK));
        assert!(!text.contains("abcdefghijklmnop"), "bearer tokens are redacted: {text}");
        assert!(text.contains("Open a tab"), "too-short secrets do not wipe other words");
    }

    #[test]
    fn secret_names() {
        for s in ["textbox \"Contraseña\"", "Password", "#login-pass", "Código PIN", "API token"] {
            assert!(names_a_secret(s), "{s}");
        }
        for s in ["textbox \"Usuario\"", "Email", "Search"] {
            assert!(!names_a_secret(s), "{s}");
        }
    }

    #[test]
    fn ids_slugs_and_times() {
        assert_eq!(slug("Reset password: ñandú / Step 2!"), "reset-password-nandu-step-2");
        assert_eq!(slug("   "), "test");
        assert_eq!(slug(&"x".repeat(100)).len(), 40);
        assert_eq!(utc_string(0), "1970-01-01 00:00:00 UTC");
        assert_eq!(utc_string(951_782_400_000), "2000-02-29 00:00:00 UTC");
        assert_eq!(run_id_for(1_793_806_212_000, "Login flow"), "20261104-153012-login-flow");
        assert!(valid_run_id("20261104-153012-login-flow"));
        assert!(valid_run_id("20261104-153012-login-flow-2"));
        for bad in ["../etc", "20261104-153012-../x", "20261104-153012-Login", "2026110-153012-x", "20261104-153012-a/b", ""] {
            assert!(!valid_run_id(bad), "{bad}");
        }
        assert_eq!(shot_file(3, 2, None), "03-step2.png");
        assert_eq!(shot_file(4, 1, Some("después")), "04-step1-despues.png");
        assert_eq!(shot_file(5, 0, Some("failure")), "05-test-failure.png");
        assert_eq!(shot_file(6, 3, Some("••••••")), "06-step3.png");
    }

    #[cfg(unix)]
    #[test]
    fn a_users_out_folder_keeps_its_mode_and_only_the_run_folder_is_private() {
        use std::os::unix::fs::PermissionsExt as _;
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("artifacts");
        std::fs::create_dir(&root).unwrap();
        std::fs::set_permissions(&root, std::fs::Permissions::from_mode(0o755)).unwrap();
        let (_, dir) = create_run_dir(&root, 1_793_806_212_000, "Login").unwrap();
        let mode = |p: &Path| std::fs::metadata(p).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode(&root), 0o755, "the root is the user's");
        assert_eq!(mode(&dir), 0o700);
    }

    #[test]
    fn write_read_list_and_prune() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("test-runs");
        let mut ids = Vec::new();
        for i in 0..5 {
            let (id, dir) = create_run_dir(&root, 1_793_806_212_000 + i * 1000, "Login").unwrap();
            let mut r = sample();
            r.id.clone_from(&id);
            r.finish(1_793_806_220_000);
            let sealed = write_report(&dir, &r, &["hunter22".into()], true).unwrap();
            assert_eq!(sealed.status, Status::Failed);
            ids.push(id);
        }
        // Same second, same name: a suffix.
        let (dup, _) = create_run_dir(&root, 1_793_806_212_000, "Login").unwrap();
        assert_eq!(dup, "20261104-153012-login-2");
        std::fs::remove_dir(root.join(&dup)).unwrap();

        let html = std::fs::read_to_string(root.join(&ids[0]).join("report.html")).unwrap();
        let json = std::fs::read_to_string(root.join(&ids[0]).join("report.json")).unwrap();
        assert!(!html.contains("hunter22") && !json.contains("hunter22"));

        let list = list_runs(&root, 10);
        assert_eq!(list.iter().map(|b| b.id.clone()).collect::<Vec<_>>(), ids.iter().rev().cloned().collect::<Vec<_>>(), "newest first");
        assert!(list[0].line().contains("failed 1/2"));
        assert!(list[0].report_html.ends_with("report.html"));
        assert!(read_report(&root, "../../etc").is_err());
        assert!(read_report(&root, "20991231-000000-nope").unwrap_err().contains("no test run"));

        // Something that is not a run folder is never touched.
        std::fs::create_dir_all(root.join("notes")).unwrap();
        std::fs::write(root.join("README.txt"), "keep").unwrap();
        let removed = prune(&root, 2, Some(&ids[0]));
        assert_eq!(removed.len(), 2, "{removed:?}");
        assert!(root.join(&ids[0]).exists(), "the excepted run stays even when it is old");
        assert!(root.join(&ids[4]).exists() && root.join(&ids[3]).exists());
        assert!(!root.join(&ids[1]).exists() && !root.join(&ids[2]).exists());
        assert!(root.join("notes").exists() && root.join("README.txt").exists());
    }
}
