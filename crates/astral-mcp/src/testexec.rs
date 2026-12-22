//! Test runs, the async side: what `astral.test` / `astral.step` /
//! `astral.expect.*` / `astral.screenshot` do inside `run_script`, the action
//! markers and recordings, and the `test_runs_list` / `test_run_get` tools.
//!
//! The sandbox reaches these through `__test:<op>` calls on the same channel
//! as tool calls (`script.rs`). One [`TestSession`] lives for one
//! `run_script` call and holds at most one active run. Everything a run
//! captures goes through the same checks as a tool call: the `tests` group
//! for the run itself, and per piece of evidence the group it needs
//! (screenshot, network, console/errors) and the tab's reachability, read
//! fresh each time. Evidence captures are audited as `run_script:<what>` with
//! `via: run_script:<runId>`.

use std::fmt::Write as _;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde_json::{json, Map, Value};

use crate::guide::Lang;
use crate::capture::{clean_text, redact_url, ConsoleLevel};
use crate::hub::{is_failed, ConsoleQuery, NetworkQuery};
use crate::listing;
use crate::policy::{self, Settings, ToolGroup};
use crate::project::FieldSource;
use crate::savedexec::{ProgressAction, ProjectCtx, SavedCtx, TestFinished};
use crate::server::{arg_bool, arg_u64, now_ms, refresh_capture, Handler, Host, Out, TabInfo, ToolOut};
use crate::testrun::{
    self, Action, Assertion, ConsoleLine, ErrorLine, Evidence, Frame, NetEvidence, Point, RecordMode, Report, Shot, Status, Step, Video,
    MASK,
};

/// Tools whose calls a run records as actions (and marks on the page).
const ACTING: &[&str] = &["navigate", "back", "forward", "reload", "hard_reload", "open_tab", "click", "type", "select", "press_key", "scroll", "wait_for", "batch", "evaluate", "page_fetch", "upload", "stream_send", "request_run"];
/// …and of those, the ones marked on the page and photographed in `actions` mode.
const MARKED: &[&str] = &["navigate", "back", "forward", "reload", "hard_reload", "click", "type", "select", "press_key"];
/// Runs per `run_script` call.
const MAX_RUNS_PER_SCRIPT: usize = 10;
/// How long a marker stays on screen before the action runs.
const MARK_LEAD: Duration = Duration::from_millis(150);
/// The name of a screenshot taken because a step failed (also what makes
/// [`Handler::capture`] add `errorDetails` and `debug`).
const FAILED_SHOT: &str = "failure";
const SHOT_TIMEOUT: Duration = Duration::from_secs(8);
/// Drawing and clearing the layout outlines.
const LAYOUT_PAGE_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Debug, Clone, Copy, Default)]
struct Cursors {
    /// Network/console `seq` (one counter for both).
    seq: u64,
    /// The tab's Error Inbox `seq`.
    errors: u64,
}

struct OpenStep {
    step: Step,
    cursors: Cursors,
}

struct Recorder {
    stop: Arc<AtomicBool>,
    handle: tokio::task::JoinHandle<Video>,
}

struct ActiveRun {
    report: Report,
    dir: PathBuf,
    root: PathBuf,
    /// Typed into sensitive fields during the run: masked wherever they appear.
    secrets: Vec<String>,
    tab: Option<String>,
    /// Where the last step ended (or the run started): evidence of a failure
    /// outside a step starts here.
    cursors: Cursors,
    step: Option<OpenStep>,
    shots: usize,
    /// Notes already given once (a group that is off).
    noted: Vec<String>,
    recorder: Option<Recorder>,
    started: Instant,
    /// When `report.json` was last rewritten for an action in progress
    /// ([`LIVE_WRITE_EVERY`]).
    last_live_write: Option<Instant>,
}

/// The live `report.json` of a step in progress is rewritten at most this
/// often. A step's end and the run's end always write.
const LIVE_WRITE_EVERY: Duration = Duration::from_millis(500);

impl ActiveRun {
    /// Is a live rewrite due? Marks it as done when so.
    fn live_write_due(&mut self) -> bool {
        let due = self.last_live_write.is_none_or(|t| t.elapsed() >= LIVE_WRITE_EVERY);
        if due {
            self.last_live_write = Some(Instant::now());
        }
        due
    }

    fn note_once(&mut self, ev: &mut Evidence, note: String) {
        if !self.noted.contains(&note) {
            self.noted.push(note.clone());
            ev.notes.push(note);
        }
    }
}

/// The test state of one `run_script` call.
#[derive(Default)]
pub(crate) struct TestSession {
    active: Option<ActiveRun>,
    /// Briefs of the runs finished in this call, for the script's result.
    pub(crate) finished: Vec<Value>,
    /// The project and env of this script (credentials, `astral.env()`).
    pub(crate) project: Option<Arc<ProjectCtx>>,
    /// Set when this script replays a saved test (`savedexec.rs`).
    pub(crate) saved: Option<SavedCtx>,
    /// Guide runs waiting for their subtitles and video, built once the script is over.
    pub(crate) pending_media: Vec<PendingMedia>,
}

/// A finished guide run whose report is written and whose media are not built yet.
pub(crate) struct PendingMedia {
    dir: PathBuf,
    report: Report,
    secrets: Vec<String>,
}

impl TestSession {
    pub(crate) fn new(project: Option<Arc<ProjectCtx>>, saved: Option<SavedCtx>) -> Self {
        Self { active: None, finished: Vec::new(), project, saved, pending_media: Vec::new() }
    }
    /// The tab a test named, which tool calls in it default to.
    pub(crate) fn default_tab(&self) -> Option<&str> {
        self.active.as_ref().and_then(|a| a.tab.as_deref())
    }
    pub(crate) fn is_active(&self) -> bool {
        self.active.is_some()
    }
}

fn s_of(v: &Value, k: &str) -> Option<String> {
    v.get(k).and_then(Value::as_str).map(str::to_owned)
}

fn ms_since(t: Instant) -> u64 {
    u64::try_from(t.elapsed().as_millis()).unwrap_or(u64::MAX)
}

/// `role "name"`, `text "…"` or `ref e12`: how an action's target is shown.
fn target_desc(args: &Value) -> Option<String> {
    if let Some(r) = args.get("ref").and_then(Value::as_str) {
        return Some(format!("ref {}", clean_text(r, 20, false)));
    }
    let loc = args.get("locator")?;
    let mut parts = Vec::new();
    if let Some(r) = loc.get("role").and_then(Value::as_str) {
        parts.push(clean_text(r, 40, false));
    }
    if let Some(n) = loc.get("name").and_then(Value::as_str) {
        parts.push(format!("\"{}\"", clean_text(n, 80, false)));
    }
    if let Some(t) = loc.get("text").and_then(Value::as_str) {
        parts.push(format!("text \"{}\"", clean_text(t, 80, false)));
    }
    if let Some(c) = loc.get("css").and_then(Value::as_str) {
        parts.push(format!("css \"{}\"", clean_text(c, 80, false)));
    }
    if let Some(n) = loc.get("nth").and_then(Value::as_u64) {
        parts.push(format!("nth {n}"));
    }
    (!parts.is_empty()).then(|| parts.join(" "))
}

/// The name a caption quotes: the locator's name/text, else the ref.
fn caption_name(args: &Value, result: Option<&Value>) -> String {
    let from_result = result.and_then(|r| r.pointer("/target/name")).and_then(Value::as_str).filter(|s| !s.is_empty());
    let loc = args.get("locator");
    let n = loc
        .and_then(|l| l.get("name").or_else(|| l.get("text")))
        .and_then(Value::as_str)
        .or(from_result)
        .or_else(|| args.get("ref").and_then(Value::as_str))
        .unwrap_or("");
    clean_text(n, 60, false)
}

/// The caption shown on the page before an action. `{text}` is replaced
/// page-side by what is typed, or a mask for a sensitive field.
fn caption_for(tool: &str, args: &Value, lang: Lang) -> String {
    caption_with(tool, args, lang, None)
}

/// [`caption_for`], naming a ref-targeted element from the call's result.
fn caption_with(tool: &str, args: &Value, lang: Lang, result: Option<&Value>) -> String {
    use crate::guide::fill;
    let name = caption_name(args, result);
    let t = lang.strings();
    match tool {
        "click" => {
            let double = args.get("doubleClick").and_then(Value::as_bool) == Some(true);
            fill(if double { t.double_click } else { t.click }, &[("name", &name)])
        }
        // `{text}` stays: the page fills in what is typed.
        "type" => fill(t.type_into, &[("name", &name)]),
        "select" => {
            let vals: Vec<String> = args.get("values").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).map(|v| clean_text(v, 30, false)).collect()).unwrap_or_default();
            fill(t.select, &[("values", &vals.join(", ")), ("name", &name)])
        }
        "press_key" => {
            let key = args.get("key").and_then(Value::as_str).map(|k| clean_text(k, 30, false)).unwrap_or_default();
            fill(if name.is_empty() { t.press } else { t.press_in }, &[("key", &key), ("name", &name)])
        }
        "navigate" => {
            let url = args.get("url").and_then(Value::as_str).map(redact_url).map(|u| clean_text(&u, 100, false)).unwrap_or_default();
            fill(t.go_to, &[("url", &url)])
        }
        // Not localised: a request is a technical step, and the path is all it shows.
        "page_fetch" => {
            let method = args.get("method").and_then(Value::as_str).map_or_else(|| "GET".to_owned(), |m| clean_text(&m.to_ascii_uppercase(), 10, false));
            let url = args.get("url").and_then(Value::as_str).map(crate::pagefetch::shown_arg).map(|u| clean_text(&u, 100, false)).unwrap_or_default();
            format!("fetch {method} {url}")
        }
        // Not localised, like fetch: names and sizes only, never a path.
        "upload" => {
            let n = args.get("paths").and_then(Value::as_array).map_or(0, Vec::len);
            format!("upload {n} file{}", if n == 1 { "" } else { "s" })
        }
        // Not localised: what the agent injected into a live socket, by kind and size.
        "stream_send" => {
            let binary = args.get("binary").and_then(Value::as_bool) == Some(true);
            format!("send a {} message on a WebSocket", if binary { "binary" } else { "text" })
        }
        "back" => t.back.into(),
        "forward" => t.forward.into(),
        "reload" | "hard_reload" => t.reload.into(),
        other => other.to_owned(),
    }
}

/// Screenshots a guide keeps free for step finals and failure shots.
const GUIDE_SHOT_RESERVE: usize = 5;

/// Is there room for a guide's before-action shot?
fn pre_shot_room(taken: usize) -> bool {
    testrun::MAX_SCREENSHOTS.saturating_sub(taken) >= GUIDE_SHOT_RESERVE
}

/// Does a field name say it is a password (rather than another secret)?
fn names_password(name: &str) -> bool {
    let l = name.to_lowercase();
    // The words of every language: a field's name may be in the page's language
    // rather than the guide's.
    Lang::ALL.iter().flat_map(|g| g.strings().password_words).any(|k| l.contains(k))
}

/// Does an `astral.type`/`fill` call type a secret? Conservative: the page
/// said the field is sensitive, its name says so, the script said so, or the
/// call failed (a refused password field included).
fn typed_secret(args: &Value, orig: &Value, result: &Result<Value, String>, marked_sensitive: bool) -> bool {
    if marked_sensitive || args.get("secret").and_then(Value::as_bool) == Some(true) || result.is_err() {
        return true;
    }
    if let Ok(v) = result {
        if v.get("sensitive").and_then(Value::as_bool) == Some(true) {
            return true;
        }
        let fp = v.get("target").map(Value::to_string).unwrap_or_default();
        if testrun::names_a_secret(&fp) {
            return true;
        }
    }
    target_desc(args).is_some_and(|d| testrun::names_a_secret(&d)) || target_desc(orig).is_some_and(|d| testrun::names_a_secret(&d))
}

/// An error as a person reads it in the report: the untrusted-content
/// envelope around quoted page text (`untrusted::wrap`, meant for agents)
/// replaced by the quoted text itself. The report labels page data as such.
fn plain(s: &str) -> String {
    const OPEN: &str = "<<<UNTRUSTED_PAGE_CONTENT ";
    const CLOSE: &str = "<<<END_UNTRUSTED_PAGE_CONTENT ";
    let mut out = String::new();
    let mut rest = s;
    while let Some(i) = rest.find(OPEN) {
        let lead = rest[..i].rfind("The block below is").unwrap_or(i);
        let Some(body_at) = rest[i..].find(">>>").map(|k| i + k + 3) else { break };
        let Some(end) = rest[body_at..].find(CLOSE).map(|k| body_at + k) else { break };
        let after = rest[end..].find(">>>").map_or(rest.len(), |k| end + k + 3);
        out.push_str(&rest[..lead]);
        out.push_str(rest[body_at..end].trim());
        rest = &rest[after..];
    }
    out.push_str(rest);
    out
}

fn assertion_from(v: &Value) -> Option<Assertion> {
    let kind = s_of(v, "kind")?;
    Some(Assertion {
        kind: clean_text(&kind, 30, false),
        description: clean_text(&s_of(v, "description").unwrap_or_default(), 300, false),
        pass: v.get("pass").and_then(Value::as_bool).unwrap_or(false),
        expected: s_of(v, "expected").map(|s| clean_text(&s, 300, false)),
        actual: s_of(v, "actual").map(|s| clean_text(&s, 600, true)),
        message: s_of(v, "message").map(|s| clean_text(&s, 600, true)),
        ts: now_ms(),
    })
}

/// The HTTP status a "Failed to load resource: … status of 401 (…)" style
/// message names.
fn status_in_message(msg: &str) -> Option<u16> {
    let i = msg.find("status of ")? + "status of ".len();
    msg[i..].split(|c: char| !c.is_ascii_digit()).next()?.parse().ok()
}

/// Should `expect.noErrors` ignore this Error Inbox group?
fn ignored(group: &Value, statuses: &[u16], substrings: &[String]) -> bool {
    let msg = group.get("message").and_then(Value::as_str).unwrap_or_default();
    let status = group.pointer("/request/status").and_then(Value::as_u64).and_then(|s| u16::try_from(s).ok()).or_else(|| status_in_message(msg));
    status.is_some_and(|s| statuses.contains(&s)) || substrings.iter().any(|x| !x.is_empty() && msg.to_lowercase().contains(&x.to_lowercase()))
}

impl<H: Host> Handler<H> {
    fn tests_allowed(settings: &Settings) -> Result<(), String> {
        if !settings.enabled || !settings.groups.allows(ToolGroup::Tests) {
            return Err("test runs are turned off by the user (Astral → Settings → Developer: scripts and tests)".into());
        }
        Ok(())
    }

    /// The tab, if `tool` may be used on it right now.
    async fn allowed(&self, tool: &str, tab: &str) -> Result<(Settings, TabInfo), String> {
        let host = &*self.shared.host;
        let settings = host.settings();
        let tabs = host.list_tabs().await;
        let t = tabs.into_iter().find(|t| t.id == tab);
        let facts = t.as_ref().map(|t| policy::TabFacts { kind: t.kind, shared: t.shared, private: t.user_private() });
        policy::authorize(&settings, tool, Some(tab), facts).map_err(|e| e.to_string())?;
        self.shared.guard_tab(self.session, tool, tab)?;
        t.map(|t| (settings, t)).ok_or_else(|| format!("tab {tab} does not exist or is not shared with AI"))
    }

    async fn cursors(&self, tab: Option<&str>) -> Cursors {
        let Some(tab) = tab else { return Cursors::default() };
        if self.allowed("errors", tab).await.is_err() && self.allowed("network_requests", tab).await.is_err() {
            return Cursors::default();
        }
        let host = &*self.shared.host;
        refresh_capture(host, tab).await;
        let (_, seq) = host.hub().network(tab, &NetworkQuery { since: u64::MAX, limit: 1, ..NetworkQuery::default() });
        Cursors { seq, errors: host.hub().errors.list(tab, u64::MAX).next_seq }
    }

    /// One `__test:<op>` from the sandbox.
    pub(crate) async fn test_op(&self, s: &mut TestSession, op: &str, args: Value, default_tab: Option<&str>, run: &str) -> Result<Value, String> {
        let settings = self.shared.host.settings();
        Self::tests_allowed(&settings)?;
        let args = if args.is_object() { args } else { json!({}) };
        match op {
            "begin" => self.test_begin(s, &args, default_tab, run, &settings).await,
            "end" => {
                self.auto_layout_check(s, &args, default_tab, run).await;
                self.test_end(s, &args, run).await
            }
            "assertLayout" => self.assert_layout(s, &args, default_tab, run).await,
            "stepStart" => self.step_start(s, &args).await,
            "stepEnd" => self.step_end(s, &args, run).await,
            "assert" => {
                let a = assertion_from(&args).ok_or("an assertion needs a kind")?;
                if let Some(r) = s.active.as_mut() {
                    push_assertion(r, a);
                }
                Ok(Value::Null)
            }
            "screenshot" => {
                let r = s.active.as_mut().ok_or("astral.screenshot({name}) saves to a test run: call it inside astral.test")?;
                let name = s_of(&args, "name").map_or_else(|| "screenshot".into(), |n| clean_text(&n, 80, false));
                let label = r.step.as_ref().map_or(0, |o| o.step.index);
                let opts = crate::shots::ShotOpts::parse(args.as_object().unwrap_or(&Map::new()))?;
                let shot = self.save_shot(r, label, &name, false, &opts, run).await?;
                let mut out = json!({ "taken": true, "file": shot.file, "bytes": shot.bytes });
                if shot.annotated {
                    out["annotated"] = json!(true);
                }
                match r.step.as_mut() {
                    Some(o) => o.step.evidence.screenshots.push(shot),
                    None => r.report.evidence.get_or_insert_with(Evidence::default).screenshots.push(shot),
                }
                Ok(out)
            }
            "page" => {
                let tab = s.default_tab().or(default_tab).ok_or("no tab: pass tabId to run_script or to astral.test")?.to_owned();
                let (_, t) = self.allowed("verify_url", &tab).await?;
                let url = self.shared.host.page_state(&tab).await.map(|p| p.url).unwrap_or(t.url);
                Ok(json!({ "url": url, "title": t.title }))
            }
            "expectRequest" => self.expect_request(s, &args, default_tab).await,
            "expectNoErrors" => self.expect_no_errors(s, &args, default_tab, &settings).await,
            other => Err(format!("unknown test operation {}", clean_text(other, 30, false))),
        }
    }

    async fn test_begin(&self, s: &mut TestSession, args: &Value, default_tab: Option<&str>, run: &str, settings: &Settings) -> Result<Value, String> {
        if s.active.is_some() {
            return Err("a test is already running: astral.test cannot be nested".into());
        }
        if s.finished.len() >= MAX_RUNS_PER_SCRIPT {
            return Err(format!("at most {MAX_RUNS_PER_SCRIPT} test runs per run_script call"));
        }
        let root = self.shared.host.test_runs_dir().ok_or("this Astral has no folder to save test runs in")?;
        let name = s_of(args, "name").map(|n| clean_text(&n, 120, false)).filter(|n| !n.trim().is_empty()).unwrap_or_else(|| "test".into());
        let record = match args.get("record").and_then(Value::as_str) {
            None => RecordMode::Steps,
            Some(m) => RecordMode::parse(m).ok_or("record must be 'off', 'steps', 'actions' or 'video'")?,
        };
        // A replay's record mode, when the user or agent picked one, wins.
        let record = s.saved.as_ref().and_then(|sv| sv.record).unwrap_or(record);
        let mut guide = crate::guide::parse_option(args.get("guide").unwrap_or(&Value::Null))?;
        // A run in a language: its texts from the test's guide.json over the script's.
        if let (Some(g), Some(plan)) = (guide.as_mut(), s.saved.as_ref().and_then(|sv| sv.guide_plan.clone())) {
            plan.apply(g)?;
        }
        // A run in a language without a sidecar still sets the language of the captions.
        if let (Some(g), Some(sv)) = (guide.as_mut(), s.saved.as_ref()) {
            if let (Some(l), None) = (sv.lang, &sv.guide_plan) {
                l.code().clone_into(&mut g.lang);
            }
        }
        // A guide needs a screenshot per action; a recording stays if asked for.
        let record = if guide.is_some() && !record.action_shots() { RecordMode::Actions } else { record };
        let tab = s_of(args, "tabId").or_else(|| default_tab.map(str::to_owned));
        if let Some(t) = &tab {
            self.allowed("list_tabs", t).await.ok();
            self.shared.guard_tab(self.session, "test_run", t)?;
            let tabs = self.shared.host.list_tabs().await;
            if !tabs.iter().any(|x| &x.id == t && policy::tab_reachable(settings, x.kind, x.shared, x.user_private())) {
                return Err(format!("tab {} does not exist or is not shared with AI", clean_text(t, 80, false)));
            }
        }
        let started_at = now_ms();
        let (root2, name2) = (root.clone(), name.clone());
        let (id, dir) = tokio::task::spawn_blocking(move || testrun::create_run_dir(&root2, started_at, &name2))
            .await
            .map_err(|e| e.to_string())?
            .map_err(|e| format!("could not create the test run folder: {e}"))?;
        let mut report = Report::new(id.clone(), name, started_at, run.to_owned());
        report.tab_id.clone_from(&tab);
        report.continue_on_failure = args.get("continueOnFailure").and_then(Value::as_bool).unwrap_or(false);
        report.record = record;
        report.guide = guide;
        report.client = self.shared.client_name(self.session);
        if let Some(r) = s.project.as_ref().and_then(|p| p.root.clone()) {
            report.project_root_id = Some(crate::project::root_id(&r));
            report.git = tokio::task::spawn_blocking(move || crate::gitstate::snapshot(&r)).await.ok().flatten();
        }
        if let Some(sv) = &s.saved {
            report.test_id = Some(sv.test_id.clone());
            report.ticket.clone_from(&sv.ticket);
            report.env.clone_from(&sv.env_name);
            report.viewport.clone_from(&sv.viewport);
            crate::savedexec::remember_report(&sv.control.run_id, &id);
        }
        let cursors = self.cursors(tab.as_deref()).await;
        let mut active = ActiveRun {
            report,
            dir: dir.clone(),
            root,
            secrets: Vec::new(),
            tab,
            cursors,
            step: None,
            shots: 0,
            noted: Vec::new(),
            recorder: None,
            started: Instant::now(),
            last_live_write: None,
        };
        if record == RecordMode::Video {
            self.start_recorder(&mut active, run).await;
        }
        write_now(&active, false).await;
        self.live(&active, &format!("test «{}» started: run {id} (resource {})", active.report.name, crate::server::test_run_resource_uri(&id)));
        self.record_via("run_script:test", active.tab.clone(), None, Some(&format!("run_script:{run}")));
        if let Some(note) = s.saved.as_ref().and_then(|sv| sv.locale_note.clone()) {
            active.noted.push(note.clone());
            active.report.notes.push(note);
        }
        s.active = Some(active);
        if let Some(sv) = &s.saved {
            self.emit_progress(sv, 0, "", "running", None, None, Some(&id));
        }
        Ok(json!({ "id": id, "dir": dir.display().to_string() }))
    }

    async fn step_start(&self, s: &mut TestSession, args: &Value) -> Result<Value, String> {
        let r = s.active.as_mut().ok_or("astral.step runs inside astral.test(name, async () => {...}) or a run_script call with test: {name}")?;
        if r.step.is_some() {
            return Err("astral.step cannot be nested".into());
        }
        if r.report.steps.len() >= testrun::MAX_STEPS {
            return Err(format!("a test run records at most {} steps", testrun::MAX_STEPS));
        }
        let name = s_of(args, "name").map(|n| clean_text(&n, 120, false)).filter(|n| !n.trim().is_empty()).unwrap_or_else(|| format!("step {}", r.report.steps.len() + 1));
        // A guide in a language has a text for every step: one the guide.json
        // does not know is an error, never another language.
        if let (Some(plan), true) = (s.saved.as_ref().and_then(|sv| sv.guide_plan.as_ref()), r.report.guide.is_some()) {
            plan.check_step(&name)?;
        }
        if let Some(sv) = s.saved.clone() {
            // Step mode (and a pause) stops here, before the step starts.
            let (next, report_id) = (r.report.steps.len() + 1, r.report.id.clone());
            sv.control.step_gate(|| self.emit_progress(&sv, next, &name, "paused", None, None, Some(&report_id))).await?;
        }
        let Some(r) = s.active.as_mut() else { return Err("no test is running".into()) };
        let tab = r.tab.clone();
        let cursors = self.cursors(tab.as_deref()).await;
        let index = r.report.steps.len() + 1;
        let now = now_ms();
        r.step = Some(OpenStep {
            step: Step {
                index,
                name,
                status: Status::Running,
                started_at: now,
                ended_at: now,
                duration_ms: 0,
                error: None,
                failed_assertion: None,
                assertions: Vec::new(),
                actions: Vec::new(),
                evidence: Evidence::default(),
            },
            cursors,
        });
        if let Some(r) = s.active.as_ref() {
            let name = r.step.as_ref().map(|o| o.step.name.clone()).unwrap_or_default();
            self.live(r, &format!("step {index} «{name}» started"));
            if let Some(sv) = &s.saved {
                self.emit_progress(sv, index, &name, "running", None, None, Some(&r.report.id));
            }
        }
        Ok(json!({ "index": index }))
    }

    async fn step_end(&self, s: &mut TestSession, args: &Value, run: &str) -> Result<Value, String> {
        let r = s.active.as_mut().ok_or("no test is running")?;
        let Some(OpenStep { mut step, cursors }) = r.step.take() else { return Err("no step is running".into()) };
        let error = s_of(args, "error").map(|e| clean_text(&plain(&e), 2000, true));
        let thrown = args.get("assertion").and_then(assertion_from);
        let failed = error.is_some() || step.assertions.iter().any(|a| !a.pass);
        step.status = if failed { Status::Failed } else { Status::Passed };
        step.error = error;
        step.failed_assertion = thrown.filter(|a| !a.pass).or_else(|| step.assertions.iter().rev().find(|a| !a.pass).cloned());
        let shot = match r.report.record {
            RecordMode::Off => failed,
            _ => true,
        };
        let label = step.index;
        let mut ev = self.capture(r, cursors, label, if failed { FAILED_SHOT } else { "final" }, shot, run).await;
        // Explicit screenshots taken during the step come first.
        let mut shots = std::mem::take(&mut step.evidence.screenshots);
        shots.append(&mut ev.screenshots);
        ev.screenshots = shots;
        step.evidence = ev;
        step.ended_at = now_ms();
        step.duration_ms = u64::try_from(step.ended_at.saturating_sub(step.started_at)).unwrap_or(0);
        let index = step.index;
        r.report.steps.push(step);
        r.report.recount();
        r.cursors = self.cursors(r.tab.clone().as_deref()).await;
        write_now(r, false).await;
        let stop = failed && !r.report.continue_on_failure;
        if let Some(st) = r.report.steps.last() {
            // Progress messages reach the agent outside the untrusted
            // envelope, so they carry only what the script itself wrote (step
            // names, what an expect checked), never page text: the error and
            // what the page actually showed are in the report.
            let why = st
                .failed_assertion
                .as_ref()
                .map(|a| format!("expect.{} {}", a.kind, a.description))
                .or_else(|| st.error.as_ref().map(|_| format!("it threw (test_run_get {} for the error and evidence)", r.report.id)));
            let msg = match why {
                Some(w) if failed => format!("step {index} «{}» failed after {} ms: {w}{}", st.name, st.duration_ms, if stop { " — stopping" } else { "" }),
                _ => format!("step {index} «{}» passed in {} ms", st.name, st.duration_ms),
            };
            self.live(r, &msg);
            if let Some(sv) = &s.saved {
                let err = failed.then(|| testrun::scrub(&st.failed_assertion.as_ref().map(|a| format!("expect.{} {}{}", a.kind, a.description, a.actual.as_deref().map(|x| format!(" — got {x}")).unwrap_or_default())).or_else(|| st.error.clone()).unwrap_or_default(), &r.secrets));
                self.emit_progress(sv, index, &st.name, if failed { "failed" } else { "passed" }, None, err, Some(&r.report.id));
            }
        }
        Ok(json!({ "index": index, "status": if failed { "failed" } else { "passed" }, "stop": stop }))
    }

    async fn test_end(&self, s: &mut TestSession, args: &Value, run: &str) -> Result<Value, String> {
        let error = if args.get("stepFailed").and_then(Value::as_bool) == Some(true) { None } else { s_of(args, "error").map(|e| clean_text(&plain(&e), 2000, true)) };
        let assertion = args.get("assertion").and_then(assertion_from);
        Ok(self.finish_run(s, error, assertion, run).await)
    }

    /// Close the active run (normally, or because the script ended or was
    /// stopped): close an open step, capture failure evidence, stop the
    /// recording, write the report, prune old runs. Returns the brief.
    pub(crate) async fn finish_run(&self, s: &mut TestSession, error: Option<String>, assertion: Option<Assertion>, run: &str) -> Value {
        // A protected-host refusal (#115) fails the test even if the script caught it.
        self.nav_guard_final(s).await;
        let error = error.or_else(|| s.saved.as_ref().and_then(|sv| sv.nav_guard.as_ref()).and_then(|g| g.sticky()));
        let Some(mut r) = s.active.take() else { return Value::Null };
        if let Some(OpenStep { mut step, cursors }) = r.step.take() {
            step.status = Status::Failed;
            step.error = Some(error.clone().unwrap_or_else(|| "the test ended while this step was running".into()));
            let label = step.index;
            let mut ev = self.capture(&mut r, cursors, label, FAILED_SHOT, true, run).await;
            let mut shots = std::mem::take(&mut step.evidence.screenshots);
            shots.append(&mut ev.screenshots);
            ev.screenshots = shots;
            step.evidence = ev;
            step.ended_at = now_ms();
            step.duration_ms = u64::try_from(step.ended_at.saturating_sub(step.started_at)).unwrap_or(0);
            r.report.steps.push(step);
        } else if error.is_some() || assertion.as_ref().is_some_and(|a| !a.pass) {
            let cursors = r.cursors;
            let mut ev = self.capture(&mut r, cursors, 0, FAILED_SHOT, true, run).await;
            if let Some(prev) = r.report.evidence.take() {
                let mut shots = prev.screenshots;
                shots.append(&mut ev.screenshots);
                ev.screenshots = shots;
            }
            r.report.evidence = Some(ev);
        }
        let stopped = s.saved.as_ref().is_some_and(|sv| sv.control.stopped());
        r.report.stopped = stopped;
        r.report.error = if stopped { Some("stopped by the user".into()) } else { error };
        r.report.failed_assertion = assertion.filter(|a| !a.pass);
        if let Some(rec) = r.recorder.take() {
            r.report.video = Some(self.stop_recorder(rec, &r.dir).await);
        }
        if let Some(tab) = r.tab.clone() {
            if r.report.record.marks() {
                let _ = tokio::time::timeout(Duration::from_secs(2), self.page(&tab, "clearMarks", json!({}), Duration::from_secs(2))).await;
            }
        }
        r.report.performance = self.run_performance(&r).await;
        if let (Some(vp), Some(tab)) = (r.report.viewport.as_mut(), r.tab.as_deref()) {
            // What the test's last page saw (a page without a meta viewport
            // lays out wider than a mobile viewport, for one).
            if let Ok(v) = self.page(tab, "layoutMeasure", json!({}), LAYOUT_PAGE_TIMEOUT).await {
                if let Some(m) = crate::layout::Measured::of(&v) {
                    vp.emulation.measured = Some(m);
                }
            }
        }
        r.report.finish(now_ms());
        let keep = self.shared.host.settings().test_runs_keep();
        let (dir, root, id, secrets, report) = (r.dir.clone(), r.root.clone(), r.report.id.clone(), r.secrets.clone(), r.report.clone());
        let sealed = tokio::task::spawn_blocking(move || {
            let sealed = testrun::write_report(&dir, &report, &secrets, true);
            testrun::prune(&root, keep, Some(&id));
            sealed
        })
        .await;
        let sealed = match sealed {
            Ok(Ok(rep)) => rep,
            Ok(Err(e)) => {
                tracing::warn!(error = %e, "devmcp: could not write a test report");
                r.report.sealed(&r.secrets)
            }
            Err(_) => r.report.sealed(&r.secrets),
        };
        let mut brief = serde_json::to_value(sealed.brief(&r.dir)).unwrap_or(Value::Null);
        if let (Some(o), Some(f)) = (brief.as_object_mut(), sealed.steps.iter().find(|st| st.status == Status::Failed)) {
            o.insert("firstFailure".into(), json!({ "step": f.index, "name": f.name, "error": f.error, "failedAssertion": f.failed_assertion }));
        }
        crate::server::progress(&format!(
            "test «{}» {}: {}/{} steps passed · {}",
            sealed.name,
            sealed.status.as_str(),
            sealed.totals.passed,
            sealed.totals.steps,
            r.dir.join("report.html").display()
        ));
        self.shared.notify_subscribed(&crate::server::test_run_resource_uri(&sealed.id));
        if let Some(sv) = &s.saved {
            self.record_history(s, if sealed.stopped { "stopped" } else { sealed.status.as_str() }, Some(&sealed.id), sealed.started_at, sealed.duration_ms, sealed.git.as_ref());
            self.shared.host.on_test_finished(TestFinished {
                run_id: sv.control.run_id.clone(),
                test_id: sv.test_id.clone(),
                status: if sealed.stopped { "stopped" } else { sealed.status.as_str() },
                report_html: r.dir.join("report.html").display().to_string(),
                summary: sealed.summary.clone(),
                video: sealed.video.as_ref().and_then(|v| v.mp4.as_ref().or(v.file.as_ref())).map(|f| r.dir.join(f).display().to_string()),
                error: sealed.error.clone(),
                report_id: Some(sealed.id.clone()),
                ts: now_ms(),
            });
        }
        // The report is sealed and on disk. The subtitles and the video are
        // built after the script is done, outside its time limit (`run_job`).
        if s.saved.as_ref().is_some_and(|sv| sv.lang.is_some()) && r.report.guide.is_some() && r.report.record == RecordMode::Video {
            s.pending_media.push(PendingMedia { dir: r.dir.clone(), report: r.report.clone(), secrets: r.secrets.clone() });
        }
        s.finished.push(brief.clone());
        brief
    }

    /// Subtitles (and a video when ffmpeg is there) for the guide runs this
    /// script finished, built from their sealed reports, then the reports (and
    /// guides) are written again with the links and a note for whatever could
    /// not be done. Runs after the script, so a slow encode never costs the
    /// run its report: it was written before this starts.
    pub(crate) async fn build_pending_media(&self, pending: Vec<PendingMedia>, cancel: &Arc<AtomicBool>) {
        // One time limit for every encode of this script run, not one each.
        let deadline = Instant::now() + crate::guide_video::encode_deadline();
        for mut p in pending {
            let (dir, rep, secrets, stop) = (p.dir.clone(), p.report.clone(), p.secrets.clone(), Arc::clone(cancel));
            let media = if cancel.load(Ordering::Relaxed) {
                None
            } else {
                tokio::task::spawn_blocking(move || crate::guide_video::build_with(&rep.sealed(&secrets), &dir, crate::guide_video::find_ffmpeg().as_deref(), deadline, &stop)).await.ok().flatten()
            };
            match media {
                Some(m) => {
                    p.report.notes.extend(m.warnings.iter().cloned());
                    if let Some(g) = p.report.guide.as_mut() {
                        g.media = Some(m);
                    }
                }
                None => p.report.notes.push("no subtitles or guide video: the run was stopped or has no recorded frames (record: 'video' needs an engine that renders pages)".into()),
            }
            let (dir, report, secrets) = (p.dir, p.report, p.secrets);
            match tokio::task::spawn_blocking(move || testrun::write_report(&dir, &report, &secrets, true)).await {
                Ok(Ok(_)) => {}
                Ok(Err(e)) => tracing::warn!(error = %e, "devmcp: could not rewrite a guide report"),
                Err(e) => tracing::warn!(error = %e, "devmcp: could not rewrite a guide report"),
            }
        }
    }

    /// Page performance of the run's tab: the document the run started on
    /// and every document loaded since (only with the network group on).
    async fn run_performance(&self, r: &ActiveRun) -> Vec<crate::perf::PerfRecord> {
        let Some(tab) = r.tab.as_deref() else { return Vec::new() };
        if self.allowed("page_performance", tab).await.is_err() {
            return Vec::new();
        }
        let host = &*self.shared.host;
        refresh_capture(host, tab).await;
        let all = host.hub().perf(tab);
        let start = r.report.started_at;
        let before = all.iter().filter(|p| p.ts < start).max_by_key(|p| p.ts).cloned();
        let mut out: Vec<crate::perf::PerfRecord> = before.into_iter().chain(all.into_iter().filter(|p| p.ts >= start)).collect();
        out.sort_by_key(|p| p.ts);
        out
    }

    /// Add a finished replay to the local run history (#36). Best effort.
    fn record_history(&self, s: &TestSession, status: &str, report_id: Option<&str>, at: i64, duration_ms: u64, git: Option<&crate::gitstate::GitState>) {
        let (Some(sv), Some(runs)) = (&s.saved, self.shared.host.test_runs_dir()) else { return };
        let entry = crate::history::HistoryEntry {
            test_id: sv.test_id.clone(),
            env: sv.env_name.clone(),
            project_root: s.project.as_ref().and_then(|p| p.root.as_ref()).map(|r| r.display().to_string()),
            status: status.to_owned(),
            run_id: sv.control.run_id.clone(),
            report_id: report_id.map(str::to_owned),
            at,
            duration_ms,
            collection_run_id: sv.collection_run.clone(),
            git_head: git.and_then(|g| g.head.clone()),
            git_dirty: git.is_some_and(|g| g.dirty),
        };
        if let Err(e) = crate::history::append(&crate::history::history_path(&runs), &entry) {
            tracing::warn!(error = %e, "devmcp: could not add to the test run history");
        }
    }

    /// A replay that ended without recording a run (the script did not
    /// parse, a tab could not be reached…): tell the app it is over.
    pub(crate) fn finish_unstarted(&self, s: &TestSession, error: Option<String>) {
        let Some(sv) = &s.saved else { return };
        if !s.finished.is_empty() {
            return;
        }
        let stopped = sv.control.stopped();
        let now = now_ms();
        self.record_history(s, if stopped { "stopped" } else { "failed" }, None, now, 0, None);
        self.shared.host.on_test_finished(TestFinished {
            run_id: sv.control.run_id.clone(),
            test_id: sv.test_id.clone(),
            status: if stopped { "stopped" } else { "failed" },
            report_html: String::new(),
            summary: String::new(),
            video: None,
            error: Some(error.unwrap_or_else(|| "the test recorded no run".into())),
            report_id: None,
            ts: now_ms(),
        });
    }

    /// Screenshot, URL/title, requests, console errors and Error Inbox groups
    /// since `cursors`. Each piece only when its group allows it.
    #[allow(clippy::too_many_lines)] // one section per kind of evidence, each gated by its group
    async fn capture(&self, r: &mut ActiveRun, cursors: Cursors, label: usize, shot_name: &str, shot: bool, run: &str) -> Evidence {
        let mut ev = Evidence::default();
        let Some(tab) = r.tab.clone() else {
            r.note_once(&mut ev, "no tab: pass tabId to run_script or astral.test to capture evidence".into());
            return ev;
        };
        let host = &*self.shared.host;
        let Ok((settings, info)) = self.allowed("list_tabs", &tab).await.and_then(|x| if policy::tab_reachable(&x.0, x.1.kind, x.1.shared, x.1.user_private()) { Ok(x) } else { Err(String::new()) }) else {
            r.note_once(&mut ev, format!("tab {tab} is no longer shared or does not exist"));
            return ev;
        };
        let url = host.page_state(&tab).await.map(|p| p.url).unwrap_or(info.url.clone());
        ev.url = Some(clean_text(&redact_url(&url), 500, false));
        ev.title = Some(clean_text(&info.title, 200, false));
        if shot {
            match self.save_shot(r, label, shot_name, true, &crate::shots::ShotOpts::viewport(false), run).await {
                Ok(s) => ev.screenshots.push(s),
                Err(e) => r.note_once(&mut ev, format!("screenshot unavailable: {e}")),
            }
        }
        refresh_capture(host, &tab).await;
        if settings.groups.allows(ToolGroup::Network) {
            let (entries, _) = host.hub().network(&tab, &NetworkQuery { since: cursors.seq, limit: 500, ..NetworkQuery::default() });
            let origin = listing::origin_of(&info.url);
            let mut failing: Vec<_> = entries.iter().filter(|e| is_failed(e)).collect();
            let ok: Vec<_> = entries.iter().filter(|e| !is_failed(e)).collect();
            let mut lines: Vec<String> = failing.iter().chain(ok.iter()).take(40).map(|e| listing::net_line(e, origin.as_deref())).collect();
            lines.truncate(40);
            let n = NetEvidence {
                total: entries.len(),
                failed: failing.len(),
                truncated: entries.len() > lines.len(),
                lines,
                failing: {
                    failing.truncate(10);
                    failing
                        .iter()
                        .map(|e| {
                            json!({
                                "seq": e.seq,
                                "method": e.method.clone().unwrap_or_else(|| "GET".into()),
                                "url": e.url,
                                "status": e.status,
                                "durationMs": (e.duration_ms * 10.0).round() / 10.0,
                                "error": e.error,
                                "requestHeaders": if e.request_headers.is_empty() { Value::Null } else { json!(e.request_headers) },
                                "responseHeaders": if e.response_headers.is_empty() { Value::Null } else { json!(e.response_headers) },
                                "requestBody": e.request_body.as_deref().map(|b| clean_text(b, 2000, true)),
                                "responseBody": e.response_body.as_deref().map(|b| clean_text(b, 2000, true)),
                            })
                        })
                        .collect()
                },
            };
            ev.network = Some(n);
        } else {
            r.note_once(&mut ev, "network: the network tool group is off".into());
        }
        if settings.groups.allows(ToolGroup::Console) {
            let (entries, _) = host.hub().console(&tab, &ConsoleQuery { since: cursors.seq, levels: Some(vec![ConsoleLevel::Error, ConsoleLevel::Warn]), limit: 30, seq: None });
            ev.console = entries
                .iter()
                .map(|c| ConsoleLine {
                    level: serde_json::to_value(c.level).ok().and_then(|v| v.as_str().map(str::to_owned)).unwrap_or_default(),
                    kind: c.kind.clone(),
                    text: clean_text(&c.text, 500, true),
                    source: c.source.as_ref().map(|s| format!("{}:{}:{}", clean_text(&redact_url(s), 200, false), c.line.unwrap_or(0), c.column.unwrap_or(0))),
                })
                .collect();
        } else {
            r.note_once(&mut ev, "console: the console tool group is off".into());
        }
        if settings.groups.allows(ToolGroup::Errors) {
            let data = crate::tools::errors_data(host.hub(), &tab, &settings, cursors.errors, None);
            ev.errors = data["groups"]
                .as_array()
                .map(|gs| {
                    gs.iter()
                        .take(20)
                        .map(|g| ErrorLine {
                            id: s_of(g, "id").unwrap_or_default(),
                            kind: s_of(g, "kind").unwrap_or_default(),
                            count: g.get("count").and_then(Value::as_u64).unwrap_or(0),
                            message: s_of(g, "message").unwrap_or_default(),
                            at: s_of(g, "at"),
                            action: g.get("action").map(|a| {
                                format!("{} \"{}\"", a.get("kind").and_then(Value::as_str).unwrap_or(""), a.get("label").and_then(Value::as_str).unwrap_or(""))
                            }),
                        })
                        .collect()
                })
                .unwrap_or_default();
        }
        if shot_name == FAILED_SHOT {
            // What an agent needs to dig into the failure without searching.
            let mut ids: Vec<(u8, String)> = ev
                .errors
                .iter()
                .map(|g| (match g.kind.as_str() { "exception" | "rejection" => 0, "http" | "network" => 1, _ => 2 }, g.id.clone()))
                .collect();
            ids.sort();
            for (_, id) in ids.iter().take(3) {
                if let Some((group, samples)) = host.hub().errors.detail(&tab, id) {
                    if group.kind.allowed(&settings.groups) {
                        ev.error_details.push(json!({ "group": group, "samples": samples.into_iter().rev().take(2).collect::<Vec<_>>() }));
                    }
                }
            }
            let failing: Vec<Value> = ev
                .network
                .as_ref()
                .map(|n| n.failing.iter().map(|f| json!({ "seq": f["seq"], "method": f["method"], "url": f["url"], "status": f["status"] })).collect())
                .unwrap_or_default();
            ev.debug = Some(json!({
                "tabId": tab,
                "errorIds": ev.errors.iter().map(|g| g.id.clone()).collect::<Vec<_>>(),
                "failingRequests": failing,
                "sinceSeq": cursors.seq,
                "errorsSinceSeq": cursors.errors,
                "next": [
                    format!("error_detail({{tabId: \"{tab}\", id: <errorId>}})"),
                    format!("network_requests({{tabId: \"{tab}\", seq: <seq>, verbose: true}})"),
                    format!("console_messages({{tabId: \"{tab}\", since: {}}})", cursors.seq),
                    format!("errors({{tabId: \"{tab}\", sinceSeq: {}}})", cursors.errors),
                ],
            }));
        }
        self.record_via("run_script:evidence", Some(tab), None, Some(&format!("run_script:{run}")));
        ev
    }

    /// Take a screenshot of the run's tab and save it in the run folder.
    async fn save_shot(&self, r: &mut ActiveRun, label: usize, name: &str, auto: bool, opts: &crate::shots::ShotOpts, run: &str) -> Result<Shot, String> {
        let tab = r.tab.clone().ok_or("no tab: pass tabId to run_script or to astral.test")?;
        if r.shots >= testrun::MAX_SCREENSHOTS {
            return Err(format!("a test run saves at most {} screenshots", testrun::MAX_SCREENSHOTS));
        }
        if !self.shared.host.renders() {
            return self.save_dom(r, &tab, label, name, auto, run).await;
        }
        self.allowed("screenshot", &tab).await?;
        // Password fields are masked in every shot (shots.rs).
        let settings = self.shared.host.settings();
        let Ok(taken) = tokio::time::timeout(SHOT_TIMEOUT, self.screenshot_with(&tab, &settings, opts)).await else {
            // The capture was dropped half way: take the cover off the page.
            crate::shots::clear_cover(&*self.shared.host, &tab).await;
            return Err("the screenshot timed out".to_owned());
        };
        let done = taken?;
        let annotated = done.annotated > 0;
        let png = done.png;
        r.shots += 1;
        // File names never carry page or typed text: the step number and a
        // slug of the shot's name (masked first).
        let file = testrun::shot_file(r.shots, label, Some(&testrun::scrub(name, &r.secrets)));
        let path = r.dir.join(&file);
        let bytes = png.len();
        tokio::task::spawn_blocking(move || testrun::write_private(&path, &png)).await.map_err(|e| e.to_string())?.map_err(|e| format!("could not save the screenshot: {e}"))?;
        self.record_via("run_script:screenshot", Some(tab), None, Some(&format!("run_script:{run}")));
        Ok(Shot { file, name: name.to_owned(), auto, bytes, ts: now_ms(), annotated })
    }

    /// On an engine that does not render: the page's accessibility tree,
    /// saved where the screenshot would go (`NN-….dom.txt`), typed secrets
    /// masked.
    async fn save_dom(&self, r: &mut ActiveRun, tab: &str, label: usize, name: &str, auto: bool, run: &str) -> Result<Shot, String> {
        self.allowed("snapshot", tab).await?;
        let v = tokio::time::timeout(SHOT_TIMEOUT, self.page(tab, "snapshot", json!({ "compact": true, "interactive": false, "maxChars": 200_000 }), SHOT_TIMEOUT))
            .await
            .map_err(|_| "the DOM snapshot timed out".to_owned())??;
        let tree = testrun::scrub(v.get("tree").and_then(Value::as_str).unwrap_or_default(), &r.secrets);
        r.shots += 1;
        let file = testrun::dom_file(&testrun::shot_file(r.shots, label, Some(&testrun::scrub(name, &r.secrets))));
        let path = r.dir.join(&file);
        let bytes = tree.len();
        tokio::task::spawn_blocking(move || testrun::write_private(&path, tree.as_bytes()))
            .await
            .map_err(|e| e.to_string())?
            .map_err(|e| format!("could not save the DOM snapshot: {e}"))?;
        self.record_via("run_script:dom_snapshot", Some(tab.to_owned()), None, Some(&format!("run_script:{run}")));
        Ok(Shot { file, name: name.to_owned(), auto, bytes, ts: now_ms(), annotated: false })
    }

    // ── Tool calls inside a run ──────────────────────────────────────────────

    /// A tool call from a script. In a test run, acting calls are marked on
    /// the page first, recorded as actions of the open step, and (record
    /// `actions`/`video`) photographed while the marker is on screen.
    pub(crate) async fn script_call_in_test(&self, s: &mut TestSession, tool: &str, args: Value, default_tab: Option<&str>, run: &str) -> Result<Value, String> {
        // `astral.request` works in the run's project and env unless the call names its own (#173).
        let args = if tool == "request_run" { crate::requests::tools::script_defaults(s.project.as_deref(), args) } else { args };
        let guarded = s.saved.as_ref().filter(|sv| sv.nav_guard.is_some() && ACTING.contains(&if tool == "fill" { "type" } else { tool })).cloned();
        let tab = args.get("tabId").and_then(Value::as_str).map(str::to_owned).or_else(|| s.active.as_ref().and_then(|r| r.tab.clone())).or_else(|| default_tab.map(str::to_owned));
        let result = self.script_call_in_test_inner(s, tool, args, default_tab, run).await;
        // After every acting call, Ok or Err: where did the tab land (a redirect,
        // a navigation the call started, a call that errored on the way)?
        let (Some(sv), Some(g)) = (guarded.as_ref(), guarded.as_ref().and_then(|sv| sv.nav_guard.as_ref())) else { return result };
        let landed = result.as_ref().ok().and_then(|v| v.get("url")).and_then(Value::as_str).map(str::to_owned);
        if let Some(u) = landed {
            g.check(&u, sv, false)?;
        }
        // `open_tab` acted on the tab it opened.
        let tab = if tool == "open_tab" { result.as_ref().ok().and_then(|v| v.get("tabId")).and_then(Value::as_str).map(str::to_owned) } else { tab };
        if tool != "open_tab" || tab.is_some() {
            self.nav_guard_tab(sv, tab.as_deref()).await?;
        }
        result
    }

    /// The tab's current URL (one `list_tabs`, no page round trip).
    async fn tab_url(&self, tab: Option<&str>) -> Option<String> {
        let tab = tab?;
        self.shared.host.list_tabs().await.into_iter().find(|t| t.id == tab).map(|t| t.url)
    }

    /// Where the test ended (a call that timed out, a last redirect). A tab
    /// that cannot be read here is not a refusal: it may be closed.
    async fn nav_guard_final(&self, s: &TestSession) {
        let Some((sv, g)) = s.saved.as_ref().and_then(|sv| sv.nav_guard.as_ref().map(|g| (sv, g))) else { return };
        if g.sticky().is_none() {
            let tab = s.active.as_ref().and_then(|r| r.tab.clone());
            if let Some(url) = self.tab_url(tab.as_deref()).await {
                let _ = g.check(&url, sv, false);
            }
        }
    }

    /// Check the tab a call acts on against the run's protection. A tab whose
    /// URL cannot be read counts as an unknown origin (refused unless readOnly).
    async fn nav_guard_tab(&self, sv: &SavedCtx, tab: Option<&str>) -> Result<(), String> {
        let Some(g) = sv.nav_guard.as_ref() else { return Ok(()) };
        let url = self.tab_url(tab).await.unwrap_or_default();
        g.check(&url, sv, false)
    }

    /// Before an acting call of a saved run: the protected-env rule for the
    /// tab it acts on and, for a navigation, for where it is going (#115).
    pub(crate) async fn nav_guard_before(&self, sv: &SavedCtx, tool: &str, args: &Value, tab: Option<&str>) -> Result<(), String> {
        let Some(g) = sv.nav_guard.as_ref() else { return Ok(()) };
        if let Some(m) = g.sticky() {
            return Err(m);
        }
        if matches!(tool, "navigate" | "open_tab") {
            if let Some(u) = args.get("url").and_then(Value::as_str) {
                g.check(u, sv, true)?;
            }
        }
        if tool != "open_tab" {
            self.nav_guard_tab(sv, tab).await?;
        }
        if tool == "page_fetch" {
            self.fetch_protected_check(&|u: &str| g.protects(u), args, tab).await?;
        }
        if tool == "stream_send" {
            // The direct tool refuses it on every protected env this session knows
            // of; a saved test judges the env it runs in as well.
            let url = match tab {
                Some(t) => self.tab_url_now(t).await.map_err(|e| format!("refused: {e}, so a protected origin cannot be ruled out"))?,
                None => return Err("refused: stream_send on a protected project needs a tab whose address can be read".into()),
            };
            if g.protects(&url) {
                return Err("refused: stream_send never sends messages into a protected env's services".into());
            }
        }
        Ok(())
    }

    /// `astral.fetch` on a protected origin sends only GET or HEAD (#138). The
    /// readOnly rule itself is the one every acting call gets from
    /// [`NavGuard::check`]; this is the extra, method rule.
    async fn fetch_protected_check(&self, protects: &(dyn Fn(&str) -> bool + Sync), args: &Value, tab: Option<&str>) -> Result<(), String> {
        // Fails closed: without a tab, readable arguments, a readable address and
        // a valid plan there is no way to tell what would be sent, so nothing is.
        let (Some(tab), Some(o)) = (tab, args.as_object()) else { return Err("refused: astral.fetch on a protected project needs a tab whose address can be read".into()) };
        let url = self.tab_url_now(tab).await.map_err(|e| format!("refused: {e}, so a protected origin cannot be ruled out"))?;
        let req = crate::pagefetch::plan(o, &url)?;
        // The tool then reads the tab's address again and plans again on its
        // own; it does not compare that plan with this one. If the tab changed
        // origin in between, the new origin is judged only by the direct tool's
        // rule (the projects this session knows), not by this run's envs.
        if protects(&req.origin) {
            crate::pagefetch::check_protected(&req)?;
        }
        Ok(())
    }

    #[allow(clippy::too_many_lines, clippy::many_single_char_names)] // mark, act, record, photograph: one sequence
    async fn script_call_in_test_inner(&self, s: &mut TestSession, tool: &str, args: Value, default_tab: Option<&str>, run: &str) -> Result<Value, String> {
        // A run in a language: accessible names the guide.json translates.
        let mut args = args;
        // What the script wrote: the secret checks look at it as well as at the
        // translated name (a field called "Hasło" in Polish, "Password" in the script).
        let orig = args.clone();
        if let Some(plan) = s.saved.as_ref().and_then(|sv| sv.guide_plan.as_ref()) {
            crate::guide_i18n::localize_names(&plan.names, tool, &mut args);
        }
        let tool_name = if tool == "fill" { "type" } else { tool };
        let cred = tool_name == "type" && args.get("credential").is_some();
        // A value computed in the page (#139): treated as a secret from here on.
        let from_eval = tool_name == "type" && !cred && args.get("fromEval").is_some();
        if tool_name == "page_fetch" && s.saved.as_ref().and_then(|sv| sv.nav_guard.as_ref()).is_none() {
            // A protected origin only ever gets a read (#138). A saved run asks the
            // same of `nav_guard_before`, which also records the refusal as an action.
            let cfg = s.project.as_ref().map(|p| p.config.clone());
            let tab = args.get("tabId").and_then(Value::as_str).map(str::to_owned).or_else(|| s.active.as_ref().and_then(|r| r.tab.clone())).or_else(|| default_tab.map(str::to_owned));
            if let Some(cfg) = cfg {
                self.fetch_protected_check(&|u: &str| crate::savedexec::url_is_protected(&cfg, u), &args, tab.as_deref()).await?;
            }
        }
        if let Some(sv) = s.saved.clone() {
            if ACTING.contains(&tool_name) {
                let (index, name, rid) = s.active.as_ref().map_or((0, String::new(), None), |r| {
                    r.step.as_ref().map_or((r.report.steps.len(), String::new(), Some(r.report.id.clone())), |o| (o.step.index, o.step.name.clone(), Some(r.report.id.clone())))
                });
                sv.control.action_gate(|| self.emit_progress(&sv, index, &name, "paused", None, None, rid.as_deref())).await?;
            }
        }
        let Some(r) = s.active.as_mut() else {
            if cred {
                return self.credential_type(s.project.clone(), args, default_tab, run).await.result;
            }
            if from_eval {
                return self.type_value_from_eval(args, default_tab, run).await.result;
            }
            return self.script_call(tool, args, default_tab, run).await;
        };
        // What a credential fill shows: the username or a plain field as is,
        // a secret as a mask (decided from the config, before typing).
        let cred_shown = (cred || from_eval).then(|| credential_shown(s.project.as_deref(), &args));
        let call_tab = args.get("tabId").and_then(Value::as_str).map(str::to_owned).or_else(|| r.tab.clone()).or_else(|| default_tab.map(str::to_owned));
        let default = r.tab.clone().or_else(|| default_tab.map(str::to_owned));
        if !ACTING.contains(&tool_name) {
            return self.script_call(tool, args, default.as_deref(), run).await;
        }
        let marked = MARKED.contains(&tool_name) && r.report.record.marks();
        let lang = r.report.guide.as_ref().map_or(Lang::En, |g| Lang::from_code(&g.lang));
        let caption = caption_for(tool_name, &args, lang);
        let mut point = None;
        let mut sensitive = false;
        let mut page_password = false;
        let mut guide_shot = None;
        let guided = r.report.guide.is_some();
        let field = caption_name(&args, None);
        let orig_field = caption_name(&orig, None);
        // A secret known before the page answers (the script said so, the field's
        // name says so, or it is a secret credential): its text never reaches the page.
        let known_secret = tool_name == "type"
            && (from_eval || matches!(cred_shown, Some((true, _))) || args.get("secret").and_then(Value::as_bool) == Some(true) || target_desc(&args).is_some_and(|d| testrun::names_a_secret(&d)) || target_desc(&orig).is_some_and(|d| testrun::names_a_secret(&d)));
        let caption = if guided && known_secret {
            crate::guide::secret_caption(lang, names_password(&field) || names_password(&orig_field), &field)
        } else {
            caption
        };
        if marked {
            if let Some(tab) = call_tab.as_deref() {
                if self.allowed(tool_name, tab).await.is_ok() {
                    let mut m = crate::tools::target(args.as_object().unwrap_or(&Map::new()), false).unwrap_or_default();
                    m.insert("caption".into(), json!(caption));
                    if guided {
                        m.insert("secretCaptions".into(), json!({"password": crate::guide::secret_caption(lang, true, &field), "other": crate::guide::secret_caption(lang, false, &field)}));
                    }
                    if tool_name == "type" {
                        let typed = match &cred_shown {
                            _ if known_secret => json!(MASK),
                            Some((true, _)) => json!(MASK),
                            Some((false, shown)) => json!(shown),
                            None => args.get("text").cloned().unwrap_or(Value::Null),
                        };
                        m.insert("typed".into(), typed);
                    }
                    if let Ok(Ok(v)) = tokio::time::timeout(Duration::from_secs(3), self.page(tab, "markAction", Value::Object(m), Duration::from_secs(3))).await {
                        sensitive = v.get("sensitive").and_then(Value::as_bool) == Some(true);
                        page_password = v.get("password").and_then(Value::as_bool) == Some(true);
                        if v.get("found").and_then(Value::as_bool) == Some(true) {
                            let f = |k: &str| v.get(k).and_then(Value::as_f64);
                            let b = |k: &str| v.pointer(&format!("/box/{k}")).and_then(Value::as_f64);
                            if let (Some(x), Some(y), Some(vw), Some(vh)) = (f("x"), f("y"), f("vw"), f("vh")) {
                                point = Some(Point { x, y, vw, vh, bx: b("x"), by: b("y"), bw: b("w"), bh: b("h") });
                            }
                        }
                        tokio::time::sleep(MARK_LEAD).await;
                        // Guide mode: an action that changes the page is photographed
                        // before it runs, while the marker shows its target.
                        if guided && r.report.record.action_shots() && matches!(tool_name, "click" | "press_key" | "select") && pre_shot_room(r.shots) {
                            let label = r.step.as_ref().map_or(0, |o| o.step.index);
                            if let Ok(sh) = self.save_shot(r, label, &format!("{tool_name}-before"), true, &crate::shots::ShotOpts::viewport(false), run).await {
                                guide_shot = Some(sh.file);
                            }
                        }
                    }
                }
            }
        }
        let t0 = Instant::now();
        let ts = now_ms();
        // The protected-env check sits right before the dispatch (#115), after the
        // mark, its lead time and the guide photograph, which let the page move.
        let refused = match s.saved.clone() {
            Some(sv) => self.nav_guard_before(&sv, tool_name, &args, call_tab.as_deref()).await.err(),
            None => None,
        };
        let batch_guard = s.saved.clone().filter(|sv| sv.nav_guard.is_some() && tool_name == "batch").map(|sv| NavStepGuard { handler: self, sv, tab: call_tab.clone() });
        // What this action spent waiting for its cue (#112) is not the action's time.
        let ((result, cred_value), cue_ms) = crate::server::CUE_WAITED
            .scope(std::cell::Cell::new(0), async {
                let out = if let Some(e) = refused {
                    (Err(e), None)
                } else if cred {
                    let c = self.credential_type(s.project.clone(), args.clone(), default.as_deref(), run).await;
                    (c.result, c.secret_value)
                } else if from_eval {
                    let c = self.type_value_from_eval(args.clone(), default.as_deref(), run).await;
                    (c.result, c.secret_value)
                } else {
                    (self.script_call_guarded(tool, args.clone(), default.as_deref(), run, batch_guard.as_ref().map(|g| g as &dyn crate::tools::StepGuard)).await, None)
                };
                (out, crate::server::CUE_WAITED.with(std::cell::Cell::get))
            })
            .await;
        let Some(r) = s.active.as_mut() else { return result };
        let mut detail = None;
        let mut secret = false;
        if let Some((is_secret, shown)) = &cred_shown {
            secret = *is_secret || cred_value.is_some();
            if let Some(v) = cred_value {
                // Whatever reached the page is masked wherever it turns up.
                if !v.is_empty() && !r.secrets.contains(&v) {
                    r.secrets.push(v);
                }
            }
            detail = Some(if secret { MASK.to_owned() } else { clean_text(shown, 200, false) });
        } else if tool_name == "stream_send" {
            // What the agent injected, as the message list shows it: redacted, short.
            let binary = args.get("binary").and_then(Value::as_bool) == Some(true);
            let size = result.as_ref().ok().and_then(|v| v.get("size")).and_then(Value::as_u64);
            let sent = args.get("data").and_then(Value::as_str).filter(|_| !binary).map(|d| crate::capture::redact_body_capped(d, 120).0);
            detail = Some(clean_text(&format!("initiator agent, {}{}{}", if binary { "binary" } else { "text" }, size.map_or(String::new(), |n| format!(" {n} bytes")), sent.map_or(String::new(), |d| format!(": {d}"))), 200, false));
        } else if tool_name == "upload" {
            // The names and sizes the page took, never the paths asked for.
            let names: Vec<String> = result
                .as_ref()
                .ok()
                .and_then(|v| v.get("uploaded"))
                .and_then(Value::as_array)
                .map(|a| a.iter().filter_map(|f| f.get("name").and_then(Value::as_str)).map(str::to_owned).collect())
                .unwrap_or_default();
            if !names.is_empty() {
                detail = Some(clean_text(&names.join(", "), 200, false));
            }
        } else if tool_name == "type" {
            let text = args.get("text").and_then(Value::as_str).unwrap_or_default().to_owned();
            secret = typed_secret(&args, &orig, &result, sensitive);
            if secret {
                // Only text that reached the page can turn up elsewhere in the
                // report; a failed call is masked in its action but not hunted.
                if result.is_ok() && !text.is_empty() && !r.secrets.contains(&text) {
                    r.secrets.push(text);
                }
                detail = Some(MASK.to_owned());
            } else {
                detail = Some(clean_text(&text, 200, false));
            }
        }
        // Whether or not a step is open: the run typed a masked value.
        r.report.secret_typed |= secret;
        if r.step.is_none() {
            return result;
        }
        let navigated = result.as_ref().ok().and_then(|v| v.get("navigated")).and_then(Value::as_bool) == Some(true);
        let mut shot = None;
        if marked && r.report.record.action_shots() && result.is_ok() {
            let label = r.step.as_ref().map_or(0, |o| o.step.index);
            if let Ok(sh) = self.save_shot(r, label, tool_name, true, &crate::shots::ShotOpts::viewport(false), run).await {
                shot = Some(sh.file);
            }
        }
        let shown_caption = if tool_name == "type" {
            let n = caption_name(&args, result.as_ref().ok());
            let shown = if secret { MASK.to_owned() } else { detail.clone().unwrap_or_default() };
            Some(crate::guide::fill(lang.strings().type_into, &[("text", &shown), ("name", &n)]))
        } else if marked {
            Some(caption)
        } else {
            None
        };
        let target = target_desc(&args).or_else(|| match tool_name {
            "navigate" | "open_tab" => args.get("url").and_then(Value::as_str).map(|u| clean_text(&redact_url(u), 200, false)),
            "press_key" => args.get("key").and_then(Value::as_str).map(|k| format!("key {}", clean_text(k, 30, false))),
            "stream_send" => args.get("streamId").and_then(Value::as_str).map(|i| clean_text(&format!("stream {i}"), 80, false)),
            "request_run" => Some(args.get("id").and_then(Value::as_str).map_or_else(|| "pasted request".to_owned(), |i| clean_text(i, 100, false))),
            "page_fetch" => args.get("url").and_then(Value::as_str).map(|u| {
                let m = args.get("method").and_then(Value::as_str).map_or_else(|| "GET".to_owned(), |m| clean_text(&m.to_ascii_uppercase(), 10, false));
                clean_text(&format!("{m} {}", crate::pagefetch::shown_arg(u)), 200, false)
            }),
            _ => None,
        });
        let action = Action {
            tool: tool_name.to_owned(),
            target,
            detail,
            ok: result.is_ok() && !result.as_ref().is_ok_and(crate::tools::step_failed),
            error: result.as_ref().err().map(|e| clean_text(&plain(e), 500, true)),
            ms: ms_since(t0).saturating_sub(cue_ms),
            ts,
            caption: shown_caption,
            point,
            shot,
            navigated,
            guide_shot,
            guide_caption: if !guided {
                None
            } else if tool_name == "type" && secret {
                let n = caption_name(&args, result.as_ref().ok());
                Some(crate::guide::secret_caption(lang, page_password || names_password(&n) || names_password(&orig_field), &n))
            } else if tool_name != "type" && marked && args.get("ref").is_some() {
                // A ref says nothing to a reader: name the element from the result.
                Some(caption_with(tool_name, &args, lang, result.as_ref().ok()))
            } else {
                None
            },
        };
        // From the script's own arguments only (see `step_end`).
        let typed = if secret { MASK.to_owned() } else { action.detail.clone().unwrap_or_default() };
        let msg = format!("  {} {}", caption_for(tool_name, &args, lang).replace("{text}", &typed), if action.ok { "ok" } else { "FAILED" });
        if let Some(o) = r.step.as_mut() {
            if o.step.actions.len() < testrun::MAX_ACTIONS_PER_STEP {
                o.step.actions.push(action);
            }
        }
        // The live report shows the step in progress with its actions.
        // At most twice a second: each write seals (scrubs) the whole report.
        if r.live_write_due() {
            let mut live = r.report.clone();
            if let Some(o) = r.step.as_ref() {
                live.steps.push(o.step.clone());
            }
            write_report_now(&r.dir, live, &r.secrets).await;
        }
        self.live(r, &msg);
        if let Some(sv) = &s.saved {
            if let Some(r) = s.active.as_ref() {
                let (index, name) = r.step.as_ref().map_or((0, String::new()), |o| (o.step.index, o.step.name.clone()));
                let label = testrun::scrub(caption_for(tool_name, &args, lang).replace("{text}", &typed).trim(), &r.secrets);
                let ok = r.step.as_ref().and_then(|o| o.step.actions.last()).is_none_or(|a| a.ok);
                self.emit_progress(sv, index, &name, "running", Some(ProgressAction { kind: tool_name.to_owned(), label, ok }), None, Some(&r.report.id));
            }
        }
        result
    }

    /// Tell whoever watches the run: `notifications/progress` on the
    /// `run_script` call (when the client asked), and
    /// `notifications/resources/updated` for `astral://test-runs/<id>`.
    fn live(&self, r: &ActiveRun, message: &str) {
        crate::server::progress(&testrun::scrub(message, &r.secrets));
        self.shared.notify_subscribed(&crate::server::test_run_resource_uri(&r.report.id));
    }

    // ── expect.* evaluated here ──────────────────────────────────────────────

    fn since_of(s: &TestSession) -> (Cursors, bool) {
        match s.active.as_ref() {
            Some(r) => (r.step.as_ref().map_or(r.cursors, |o| o.cursors), true),
            None => (Cursors::default(), false),
        }
    }

    async fn expect_request(&self, s: &mut TestSession, args: &Value, default_tab: Option<&str>) -> Result<Value, String> {
        let tab = s.default_tab().or(default_tab).ok_or("no tab: pass tabId to run_script or to astral.test")?.to_owned();
        self.allowed("network_requests", &tab).await?;
        let (cursors, _) = Self::since_of(s);
        let mut q = Map::new();
        for k in ["urlContains", "method", "status"] {
            if let Some(v) = args.get(k).filter(|v| !v.is_null()) {
                q.insert(k.into(), v.clone());
            }
        }
        let desc = format!(
            "request {} {} {}",
            q.get("method").and_then(Value::as_str).unwrap_or("*"),
            q.get("urlContains").and_then(Value::as_str).map_or_else(|| "*".to_owned(), |u| format!("«{}»", clean_text(u, 100, false))),
            q.get("status").map_or_else(|| "any status".to_owned(), |v| format!("status {}", v.as_str().map_or_else(|| v.to_string(), str::to_owned)))
        );
        q.insert("since".into(), json!(cursors.seq));
        q.insert("limit".into(), json!(500));
        let (query, _, _) = listing::network_query(&q)?;
        let timeout = Duration::from_millis(arg_u64(args.as_object().unwrap_or(&Map::new()), "timeoutMs").unwrap_or(5000).min(30_000));
        let until = Instant::now() + timeout;
        let host = &*self.shared.host;
        let origin = host.list_tabs().await.into_iter().find(|t| t.id == tab).and_then(|t| listing::origin_of(&t.url));
        loop {
            refresh_capture(host, &tab).await;
            let (found, _) = host.hub().network(&tab, &query);
            if let Some(e) = found.last() {
                let a = Assertion { kind: "request".into(), description: desc, pass: true, expected: None, actual: Some(listing::net_line(e, origin.as_deref())), message: None, ts: now_ms() };
                return Ok(Self::assert_result(s, a));
            }
            if Instant::now() >= until {
                break;
            }
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
        // What did happen, to say why it failed.
        let mut near = Map::new();
        if let Some(u) = q.get("urlContains") {
            near.insert("urlContains".into(), u.clone());
        }
        near.insert("since".into(), json!(cursors.seq));
        near.insert("limit".into(), json!(5));
        let seen = listing::network_query(&near).map(|(nq, _, _)| host.hub().network(&tab, &nq).0).unwrap_or_default();
        let actual = if seen.is_empty() { "no matching request was made".to_owned() } else { seen.iter().map(|e| listing::net_line(e, origin.as_deref())).collect::<Vec<_>>().join("; ") };
        let a = Assertion { kind: "request".into(), description: desc, pass: false, expected: None, actual: Some(actual), message: Some(format!("waited {} ms", timeout.as_millis())), ts: now_ms() };
        Ok(Self::assert_result(s, a))
    }

    async fn expect_no_errors(&self, s: &mut TestSession, args: &Value, default_tab: Option<&str>, settings: &Settings) -> Result<Value, String> {
        let tab = s.default_tab().or(default_tab).ok_or("no tab: pass tabId to run_script or to astral.test")?.to_owned();
        self.allowed("errors", &tab).await?;
        let wait = Duration::from_millis(arg_u64(args.as_object().unwrap_or(&Map::new()), "waitMs").unwrap_or(300).min(5000));
        tokio::time::sleep(wait).await;
        let host = &*self.shared.host;
        refresh_capture(host, &tab).await;
        let (cursors, _) = Self::since_of(s);
        let kinds = match args.get("kinds") {
            None | Some(Value::Null) => None,
            Some(v) => Some(
                v.as_array()
                    .ok_or("kinds must be an array of kind names")?
                    .iter()
                    .map(|k| crate::errors::ErrorKind::parse(k.as_str().unwrap_or_default()).ok_or("unknown kind: use console, exception, rejection, http, network, slow, resource"))
                    .collect::<Result<Vec<_>, _>>()?,
            ),
        };
        let statuses: Vec<u16> = args.get("ignoreStatus").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_u64).filter_map(|n| u16::try_from(n).ok()).collect()).unwrap_or_default();
        let substrings: Vec<String> = args.get("ignore").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).map(str::to_owned).take(20).collect()).unwrap_or_default();
        let data = crate::tools::errors_data(host.hub(), &tab, settings, cursors.errors, kinds.as_deref());
        let groups: Vec<&Value> = data["groups"].as_array().map(|g| g.iter().filter(|g| !ignored(g, &statuses, &substrings)).collect()).unwrap_or_default();
        let mut desc = "no new errors".to_owned();
        if !statuses.is_empty() {
            let _ = write!(desc, " (ignoring status {})", statuses.iter().map(u16::to_string).collect::<Vec<_>>().join(", "));
        }
        let pass = groups.is_empty();
        let actual = (!pass).then(|| {
            groups
                .iter()
                .take(5)
                .map(|g| format!("{} ×{} {}", g["kind"].as_str().unwrap_or(""), g["count"], g["message"].as_str().unwrap_or("")))
                .collect::<Vec<_>>()
                .join("; ")
        });
        let a = Assertion { kind: "noErrors".into(), description: desc, pass, expected: None, actual, message: None, ts: now_ms() };
        Ok(Self::assert_result(s, a))
    }

    // ── Layout (#39) ─────────────────────────────────────────────────────────

    /// `astral.expect.layout()` / `astral.assertLayout()`: the layout probe on
    /// the run's tab, at the replay's viewport. The check goes to
    /// `report.layout` and, when it found something, a full-page screenshot
    /// with the findings outlined to the step. On an engine that does not
    /// lay out pages the check is recorded `skipped` and no assertion is made:
    /// it is never a pass.
    async fn assert_layout(&self, s: &mut TestSession, args: &Value, default_tab: Option<&str>, run: &str) -> Result<Value, String> {
        let tab = s.default_tab().or(default_tab).ok_or("no tab: pass tabId to run_script or to astral.test")?.to_owned();
        self.allowed("layout_check", &tab).await?;
        let opts = crate::layout::CheckOptions::from_args(args)?;
        let cfg = s.project.as_ref().map(|p| p.config.layout.clone()).unwrap_or_default();
        let vp = s.saved.as_ref().and_then(|sv| sv.viewport.as_ref()).map(|v| v.viewport.clone());
        let (mut check, _) = self.layout_probe(&tab, &opts, &cfg, vp.as_ref(), false).await?;
        if let Some(r) = s.active.as_mut() {
            check.step = r.step.as_ref().map_or(0, |o| o.step.index);
            if !check.findings.is_empty() && self.page(&tab, "layoutMarks", check.marks_args(), LAYOUT_PAGE_TIMEOUT).await.is_ok() {
                let shot = self.save_shot(r, check.step, &format!("layout {}", check.viewport), false, &crate::shots::ShotOpts::viewport(true), run).await;
                let _ = self.page(&tab, "layoutClear", json!({}), LAYOUT_PAGE_TIMEOUT).await;
                match shot {
                    Ok(shot) => {
                        check.screenshot = Some(shot.file.clone());
                        match r.step.as_mut() {
                            Some(o) => o.step.evidence.screenshots.push(shot),
                            None => r.report.evidence.get_or_insert_with(Evidence::default).screenshots.push(shot),
                        }
                    }
                    Err(e) => tracing::debug!(error = %e, "devmcp: no outlined layout screenshot"),
                }
            }
            r.report.layout.push(check.clone());
        }
        let text = check.summary(10);
        if check.status == crate::layout::CheckStatus::Skipped {
            return Ok(json!({ "skipped": true, "pass": false, "text": text, "check": check }));
        }
        let actual = (!check.findings.is_empty()).then(|| {
            // Rule and element only: the findings themselves (message, fix,
            // rect) are in `report.layout`.
            let errs: Vec<String> = check.findings.iter().filter(|f| f.severity == crate::layout::Severity::Error).map(|f| format!("{} {}", f.rule, f.selector)).collect();
            let lines = if errs.is_empty() { format!("{} warnings", check.warnings) } else { errs.join("; ") };
            clean_text(&lines, 600, false)
        });
        let a = Assertion {
            kind: "layout".into(),
            description: format!("layout at {} has no errors ({} error{}, {} warning{})", check.viewport, check.errors, if check.errors == 1 { "" } else { "s" }, check.warnings, if check.warnings == 1 { "" } else { "s" }),
            pass: check.status == crate::layout::CheckStatus::Passed,
            expected: None,
            actual,
            message: None,
            ts: now_ms(),
        };
        let mut v = Self::assert_result(s, a);
        if let Some(o) = v.as_object_mut() {
            o.insert("check".into(), serde_json::to_value(&check).unwrap_or(Value::Null));
        }
        Ok(v)
    }

    /// `layoutCheck: true` on a replay: once the test body ends with every
    /// step passed, one more step, `Layout check [<viewport>]`, runs
    /// [`Self::assert_layout`]. A test that already failed is left as it is.
    async fn auto_layout_check(&self, s: &mut TestSession, args: &Value, default_tab: Option<&str>, run: &str) {
        let Some(sv) = s.saved.clone() else { return };
        if !sv.layout_check || sv.control.stopped() {
            return;
        }
        let Some(r) = s.active.as_ref() else { return };
        let threw = args.get("error").is_some_and(|e| !e.is_null()) || args.get("assertion").is_some_and(|a| !a.is_null());
        if threw || r.step.is_some() || r.report.steps.iter().any(|st| st.status == Status::Failed) {
            return;
        }
        let vp = sv.viewport.as_ref().map_or_else(|| "page".to_owned(), |v| v.viewport.name.clone());
        if self.step_start(s, &json!({ "name": format!("Layout check [{vp}]") })).await.is_err() {
            return;
        }
        let end = match self.assert_layout(s, &json!({}), default_tab, run).await {
            Ok(_) => json!({}),
            Err(e) => json!({ "error": e }),
        };
        let _ = self.step_end(s, &end, run).await;
    }

    fn assert_result(s: &mut TestSession, a: Assertion) -> Value {
        let text = if a.pass {
            String::new()
        } else {
            format!("expect.{} failed: {}{}", a.kind, a.description, a.actual.as_deref().map(|x| format!(" — got {x}")).unwrap_or_default())
        };
        let v = json!({ "pass": a.pass, "text": text, "assertion": a });
        if let Some(r) = s.active.as_mut() {
            push_assertion(r, a);
        }
        v
    }

    // ── Recording ────────────────────────────────────────────────────────────

    async fn start_recorder(&self, r: &mut ActiveRun, run: &str) {
        let Some(tab) = r.tab.clone() else {
            r.noted.push("video: no tab".into());
            return;
        };
        if !self.shared.host.renders() {
            r.report.video = Some(Video { fps: testrun::VIDEO_FPS, notes: vec!["no video: this engine does not render pages (each step keeps a DOM snapshot instead)".into()], ..Video::default() });
            return;
        }
        if let Err(e) = self.allowed("screenshot", &tab).await {
            r.report.video = Some(Video { fps: testrun::VIDEO_FPS, notes: vec![format!("no video: {e}")], ..Video::default() });
            return;
        }
        let frames_dir = r.dir.join("frames");
        if testrun::create_private_dir(&frames_dir).is_err() {
            return;
        }
        self.record_via("run_script:record_video", Some(tab.clone()), None, Some(&format!("run_script:{run}")));
        let stop = Arc::new(AtomicBool::new(false));
        let shared = Arc::clone(&self.shared);
        let stop2 = Arc::clone(&stop);
        let handle = tokio::spawn(async move {
            let mut v = Video { fps: testrun::VIDEO_FPS, ..Video::default() };
            let t0 = Instant::now();
            let every = Duration::from_millis(1000 / testrun::VIDEO_FPS);
            let mut next = tokio::time::Instant::now();
            while !stop2.load(Ordering::Relaxed) {
                if ms_since(t0) > testrun::VIDEO_MAX_MS || v.bytes > testrun::VIDEO_MAX_BYTES {
                    v.truncated = true;
                    break;
                }
                // Permissions are read fresh for every frame.
                let settings = shared.host.settings();
                let tabs = shared.host.list_tabs().await;
                let facts = tabs.iter().find(|t| t.id == tab).map(|t| policy::TabFacts { kind: t.kind, shared: t.shared, private: t.user_private() });
                if policy::authorize(&settings, "screenshot", Some(&tab), facts).is_err() || !settings.groups.allows(ToolGroup::Tests) {
                    v.notes.push("recording stopped: the tab or the screenshot tool group became unavailable".into());
                    break;
                }
                if let Ok(png) = crate::shots::masked_screenshot_within(&*shared.host, &tab, false, Duration::from_secs(3)).await {
                    let file = format!("frames/{:06}.png", v.frames.len() + 1);
                    let path = frames_dir.join(format!("{:06}.png", v.frames.len() + 1));
                    v.bytes += png.len() as u64;
                    if tokio::task::spawn_blocking(move || testrun::write_private(&path, &png)).await.is_ok_and(|r| r.is_ok()) {
                        v.frames.push(Frame { file, ts: now_ms() });
                    }
                }
                next += every;
                let now = tokio::time::Instant::now();
                if next < now {
                    next = now;
                }
                tokio::time::sleep_until(next).await;
            }
            v.duration_ms = ms_since(t0);
            v
        });
        r.recorder = Some(Recorder { stop, handle });
    }

    async fn stop_recorder(&self, rec: Recorder, dir: &std::path::Path) -> Video {
        rec.stop.store(true, Ordering::Relaxed);
        let mut v = match tokio::time::timeout(Duration::from_secs(10), rec.handle).await {
            Ok(Ok(v)) => v,
            _ => Video { fps: testrun::VIDEO_FPS, notes: vec!["the recording did not finish in time".into()], ..Video::default() },
        };
        if v.frames.is_empty() {
            v.notes.push("no frames were recorded".into());
            return v;
        }
        let list: Vec<(PathBuf, u64)> = v
            .frames
            .iter()
            .enumerate()
            .map(|(i, f)| {
                let next = v.frames.get(i + 1).map_or(f.ts + 1000 / i64::try_from(testrun::VIDEO_FPS).unwrap_or(4), |n| n.ts);
                (dir.join(&f.file), u64::try_from(next - f.ts).unwrap_or(250))
            })
            .collect();
        let out = dir.join("recording.png");
        match tokio::task::spawn_blocking(move || crate::apng::assemble(&list, &out)).await {
            Ok(Ok(a)) => {
                v.file = Some("recording.png".into());
                if a.skipped > 0 {
                    v.notes.push(format!("{} frames skipped (different size)", a.skipped));
                }
            }
            Ok(Err(e)) => v.notes.push(format!("could not build the animation: {e}")),
            Err(e) => v.notes.push(format!("could not build the animation: {e}")),
        }
        let t0 = v.frames.first().map_or(0, |f| f.ts);
        let frames: Vec<(PathBuf, u64)> = v.frames.iter().map(|f| (dir.join(&f.file), u64::try_from(f.ts - t0).unwrap_or(0))).collect();
        match self.shared.host.encode_video(frames, dir.join("recording.mp4")).await {
            Ok(()) => v.mp4 = Some("recording.mp4".into()),
            Err(e) => tracing::debug!(error = %e, "devmcp: no native video for a test run"),
        }
        v
    }

    // ── MCP tools ───────────────────────────────────────────────────────────

    pub(crate) async fn test_runs_list(&self, args: &Map<String, Value>) -> ToolOut {
        let root = self.shared.host.test_runs_dir().ok_or("this Astral has no test runs folder")?;
        #[allow(clippy::cast_possible_truncation)]
        let limit = arg_u64(args, "limit").unwrap_or(20).clamp(1, 100) as usize;
        let root2 = root.clone();
        let runs = tokio::task::spawn_blocking(move || testrun::list_runs(&root2, limit)).await.map_err(|e| e.to_string())?;
        let body = if runs.is_empty() { "(no test runs yet: run_script with astral.test(...) or test: {name})".to_owned() } else { runs.iter().map(testrun::RunBrief::line).collect::<Vec<_>>().join("\n") };
        let trailer = format!("{} shown · folder {} · test_run_get(id) for steps and evidence; report.html in each run folder is the report for the user.", runs.len(), root.display());
        Ok(Out::Lines { what: "the recorded test runs (names and errors come from scripts and pages)".into(), body, trailer, data: json!({ "runs": runs, "dir": root.display().to_string() }) })
    }

    /// `guide_export`: write guide-mode runs as Azure DevOps Wiki pages, one Word
    /// document or one self-contained HTML page.
    pub(crate) async fn guide_export_tool(&self, args: &Map<String, Value>) -> ToolOut {
        use crate::guide_export as ge;
        let format = crate::server::require(args, "format")?;
        if !ge::FORMATS.contains(&format) {
            return Err(format!("unsupported format {:?}: supported formats are {}", clean_text(format, 40, false), ge::FORMATS.join(", ")));
        }
        let ids: Vec<String> = match args.get("runIds") {
            Some(Value::Array(a)) if (1..=50).contains(&a.len()) => a.iter().map(|v| v.as_str().map(str::to_owned).ok_or("runIds must be strings")).collect::<Result<_, _>>()?,
            _ => return Err("runIds must be an array of 1 to 50 run ids (from test_runs_list or run_script's testRuns), in page order".into()),
        };
        let root = self.shared.host.test_runs_dir().ok_or("this Astral has no test runs folder")?;
        let exports = root.parent().map_or_else(|| root.join("exports"), |p| p.join("exports"));
        std::fs::create_dir_all(&exports).map_err(|e| format!("could not create Astral's exports folder {}: {e}", exports.display()))?;
        let out = if let Some(o) = arg_str_opt(args, "outDir") {
            let projects: Vec<PathBuf> = self.projects().await.into_iter().map(|(p, _)| p).collect();
            ge::resolve_out_dir_for(o, &projects, &exports, format)?
        } else {
            let base = testrun::run_id_for(now_ms(), format);
            (1..1000).map(|n| exports.join(if n == 1 { base.clone() } else { format!("{base}-{n}") })).find(|p| std::fs::symlink_metadata(p).is_err()).ok_or("could not find a free folder name in Astral's exports folder")?
        };
        let wiki_path = arg_str_opt(args, "wikiPath").map(str::to_owned);
        let doc_title = arg_str_opt(args, "title").map(str::to_owned);
        let overwrite = arg_bool(args, "overwrite");
        if format != ge::AZURE_DEVOPS_WIKI && wiki_path.is_some() {
            return Err(format!("wikiPath applies to the azure-devops-wiki format only, not {format}"));
        }
        if format == ge::AZURE_DEVOPS_WIKI && doc_title.is_some() {
            return Err("title applies to the docx and html formats only (a wiki page is named by its guide's title)".into());
        }
        let format_owned = format.to_owned();
        // In a project a person's own index.html or Requirements.docx may sit
        // next to ours: only a file this tool wrote is ever replaced there.
        let rule = if std::fs::canonicalize(&exports).is_ok_and(|e| out.starts_with(e)) { ge::ReplaceRule::AnyFile } else { ge::ReplaceRule::MarkedOnly };
        let out2 = out.clone();
        let exported = tokio::task::spawn_blocking(move || {
            let mut loaded = Vec::new();
            for id in &ids {
                let (report, dir) = testrun::read_report(&root, id).map_err(|e| ge::ExportError::new(ge::ErrorKind::Invalid, e))?;
                loaded.push((id.clone(), report, dir));
            }
            let failed: Vec<String> = loaded.iter().filter(|(_, r, _)| r.status == Status::Failed).map(|(id, _, _)| id.clone()).collect();
            let runs: Vec<ge::RunInput<'_>> = loaded.iter().map(|(id, report, dir)| ge::RunInput { id, dir, report }).collect();
            if format_owned == ge::AZURE_DEVOPS_WIKI {
                ge::export_azure_devops_wiki(&runs, wiki_path.as_deref(), &out2, overwrite).map(|e| (Exported::Wiki(e), failed))
            } else {
                ge::export_document_with(&format_owned, &runs, doc_title.as_deref(), &out2, overwrite, rule).map(|e| (Exported::Document(e), failed))
            }
        })
        .await
        .map_err(|e| e.to_string())?;
        let (exported, failed) = match exported {
            Ok(done) => done,
            // A failed export that had replaced files says which, for the audit log.
            Err(e) if !e.replaced.is_empty() => return Ok(Out::Failed { message: e.message, detail: json!({ "replaced": e.replaced }) }),
            Err(e) => return Err(e.message),
        };
        let warnings: Vec<String> = failed.iter().map(|id| format!("run {id} failed: its guide starts with a warning that the walkthrough did not complete; fix the flow and export a passing run before publishing")).collect();
        Ok(Out::Plain(match exported {
            Exported::Wiki(exported) => {
                let pages: Vec<Value> = exported.pages.iter().map(|p| json!({ "title": p.title, "file": p.file, "runId": p.run_id })).collect();
                json!({
                    "outDir": exported.dir.display().to_string(),
                    "format": format,
                    "pages": pages,
                    "attachments": exported.attachments,
                    "orderFile": exported.order_file,
                    "created": exported.created,
                    "replaced": exported.replaced,
                    "warnings": warnings,
                    "next": "Best: set outDir to a checkout of the <project>.wiki repo that Astral knows as a project (a new or empty folder, or one that already holds the wiki), so .order is merged with the pages already there; then review it, git add, commit and push. A fresh folder copied over the wiki root replaces the wiki's .order files, so merge them by hand in that case. .attachments/ must sit at the wiki root, next to the pages. Or upload the pages and attachments with an Azure DevOps MCP. The pages are regenerated from the runs' reports, not from an edited guide.md, and steps in which something secret was typed carry no screenshots.",
                })
            }
            Exported::Document(e) => {
                let next = if format == ge::DOCX {
                    "Upload the file to a SharePoint document library, OneDrive or the files of a Teams channel (Word online opens it from there). The document is regenerated from the runs' reports, not from an edited guide.md, and steps in which something secret was typed carry no screenshots. Opening it in Word was not verified by Astral; check the pictures before sharing."
                } else {
                    "Open the file in a browser, press Copy and paste into the Loop page (or Notion/Confluence); if the images do not come through, insert them manually from the run's screenshots. How each tool treats pasted inline (data:) images is not verified: Microsoft Loop in particular may drop them. The page is regenerated from the runs' reports, and steps in which something secret was typed carry no screenshots."
                };
                json!({
                    "outDir": e.dir.display().to_string(),
                    "format": format,
                    "file": e.file,
                    "title": e.title,
                    "pages": e.pages,
                    "steps": e.steps,
                    "images": e.images,
                    "media": e.media,
                    "bytes": e.bytes,
                    "created": e.created,
                    "replaced": e.replaced,
                    "warnings": warnings,
                    "next": next,
                })
            }
        }))
    }

    /// `test_run_export`: copy a run's report.html and screenshots into the
    /// project's `.astral/exports/<run-id>/` (see `evidence_export`).
    pub(crate) async fn test_run_export_tool(&self, args: &Map<String, Value>) -> ToolOut {
        let id = crate::server::require(args, "id")?.to_owned();
        let root = self.shared.host.test_runs_dir().ok_or("this Astral has no test runs folder")?;
        let data = root.parent().map_or_else(|| root.clone(), std::path::Path::to_path_buf);
        // The destination is Astral's choice, never the caller's.
        let (base, allowed) = match self.pick_project(crate::server::arg_str(args, "project")).await? {
            Some((project, _)) => (project.join(".astral").join("exports"), project),
            None => (data.join("exports"), data),
        };
        let (report, dir) = {
            let (root, id) = (root.clone(), id.clone());
            tokio::task::spawn_blocking(move || testrun::read_report(&root, &id)).await.map_err(|e| e.to_string())??
        };
        let secret = report.secret_typed || report.steps.iter().any(|s| s.actions.iter().any(|a| a.detail.as_deref() == Some(testrun::MASK)));
        let exported = tokio::task::spawn_blocking(move || crate::evidence_export::export_evidence(&id, &dir, &base, &allowed)).await.map_err(|e| e.to_string())??;
        let mut warnings = Vec::new();
        if report.status == Status::Failed {
            warnings.push("the run failed: the evidence shows a failure, not a passing flow".to_owned());
        }
        if secret {
            warnings.push("a masked value (a password, a code) was typed during this run: the report hides it, but screenshots show the page as it looked; look at them before sharing".to_owned());
        }
        let mut v = serde_json::to_value(&exported).unwrap_or(Value::Null);
        v["warnings"] = json!(warnings);
        v["next"] = json!("Astral uploads nothing. Attach the files in dir to the ticket with your own connector (Asana, Jira, GitHub).");
        Ok(Out::Plain(v))
    }

    pub(crate) async fn test_run_get(&self, args: &Map<String, Value>, settings: &Settings) -> ToolOut {
        let root = self.shared.host.test_runs_dir().ok_or("this Astral has no test runs folder")?;
        let id = crate::server::require(args, "id")?.to_owned();
        let verbose = arg_bool(args, "verbose");
        let want_shot = arg_bool(args, "includeScreenshot");
        if want_shot && !settings.groups.screenshot {
            return Err("includeScreenshot needs the screenshot group, which the user turned off".into());
        }
        let step_pick = arg_u64(args, "step");
        let root2 = root.clone();
        let (report, dir) = tokio::task::spawn_blocking(move || testrun::read_report(&root2, &id)).await.map_err(|e| e.to_string())??;
        let mut v = serde_json::to_value(report.brief(&dir)).unwrap_or(Value::Null);
        let steps: Vec<Value> = report
            .steps
            .iter()
            .map(|st| {
                if verbose || st.status == Status::Failed {
                    let mut o = serde_json::to_value(st).unwrap_or(Value::Null);
                    if !verbose {
                        if let Some(n) = o.pointer_mut("/evidence/network") {
                            if let Some(n) = n.as_object_mut() {
                                n.remove("lines");
                            }
                        }
                    }
                    o
                } else {
                    json!({
                        "index": st.index,
                        "name": st.name,
                        "status": st.status,
                        "durationMs": st.duration_ms,
                        "url": st.evidence.url,
                        "actions": st.actions.len(),
                        "screenshots": st.evidence.screenshots.iter().map(|s| s.file.clone()).chain(st.actions.iter().filter_map(|a| a.shot.clone())).collect::<Vec<_>>(),
                        "requests": st.evidence.network.as_ref().map(|n| json!({"total": n.total, "failed": n.failed})),
                    })
                }
            })
            .collect();
        if let Some(o) = v.as_object_mut() {
            o.insert("record".into(), json!(report.record));
            o.insert("steps".into(), json!(steps));
            if let Some(a) = &report.failed_assertion {
                o.insert("failedAssertion".into(), json!(a));
            }
            if let Some(e) = &report.evidence {
                o.insert("evidence".into(), json!(e));
            }
            if let Some(vid) = &report.video {
                o.insert("video".into(), json!({ "file": vid.file.as_ref().map(|f| dir.join(f).display().to_string()), "mp4": vid.mp4.as_ref().map(|f| dir.join(f).display().to_string()), "frames": vid.frames.len(), "durationMs": vid.duration_ms, "truncated": vid.truncated, "notes": vid.notes }));
            }
        }
        let what = format!("test run {} (step names, errors and evidence come from scripts and pages)", report.id);
        if !want_shot {
            return Ok(Out::Page(what, v));
        }
        let pick = |st: &Step| st.evidence.screenshots.last().map(|s| s.file.clone()).or_else(|| st.actions.iter().rev().find_map(|a| a.shot.clone()));
        let file = match step_pick {
            Some(n) => report.steps.iter().find(|st| st.index as u64 == n).and_then(pick),
            None => report
                .steps
                .iter()
                .find(|st| st.status == Status::Failed)
                .and_then(pick)
                .or_else(|| report.evidence.as_ref().and_then(|e| e.screenshots.last().map(|s| s.file.clone())))
                .or_else(|| report.steps.iter().rev().find_map(pick)),
        };
        let Some(file) = file.filter(|f| !f.contains('/') && !f.contains("..") && std::path::Path::new(f).extension().is_some_and(|e| e == "png")) else {
            return Ok(Out::Page(what, v));
        };
        let path = dir.join(&file);
        let png = tokio::task::spawn_blocking(move || std::fs::read(path)).await.map_err(|e| e.to_string())?.map_err(|e| format!("could not read {file}: {e}"))?;
        if let Some(o) = v.as_object_mut() {
            o.insert("screenshot".into(), json!(file));
        }
        Ok(Out::PageImage { what, value: v, png })
    }
}


/// What `guide_export` wrote.
enum Exported {
    Wiki(crate::guide_export::Exported),
    Document(crate::guide_export::ExportedDoc),
}

/// What typing a credential field shows: `(secret, shown)` — the username
/// or a plain field as is, anything else (or anything unknown) as a mask.
fn credential_shown(p: Option<&ProjectCtx>, args: &Value) -> (bool, String) {
    let name = args.get("credential").and_then(Value::as_str).unwrap_or_default();
    let field = args.get("field").and_then(Value::as_str).unwrap_or("password");
    match p.and_then(|p| p.config.credentials.get(name)).map(|c| c.field(field)) {
        Some(Ok(FieldSource::Plain(v))) => (false, v.to_owned()),
        _ => (true, MASK.to_owned()),
    }
}

/// Replace every occurrence of `secret` in the strings of `v`.
pub(crate) fn mask_value(v: &mut Value, secret: &str) {
    match v {
        Value::String(s) if s.contains(secret) => *s = s.replace(secret, MASK),
        Value::Array(a) => a.iter_mut().for_each(|x| mask_value(x, secret)),
        Value::Object(m) => m.values_mut().for_each(|x| mask_value(x, secret)),
        _ => {}
    }
}

/// The outcome of typing a credential.
pub(crate) struct CredOut {
    pub(crate) result: Result<Value, String>,
    /// The secret that was typed (to mask it in the report), if the field is one.
    pub(crate) secret_value: Option<String>,
}

impl<H: Host> Handler<H> {
    /// `astral.fill/type({credential, field})`: resolve the value here, type
    /// it natively, and give back only that it was typed. Refused unless the
    /// tab is on the env's origin (checked again right before typing) and,
    /// for a secret, the field is a sensitive one. The value is masked in
    /// the result and the error, and never reaches the script, the audit log
    /// or a progress message.
    pub(crate) async fn credential_type(&self, project: Option<Arc<ProjectCtx>>, args: Value, default_tab: Option<&str>, run: &str) -> CredOut {
        let Value::Object(mut a) = args else { return CredOut { result: Err("arguments must be an object".into()), secret_value: None } };
        if !a.contains_key("tabId") {
            if let Some(t) = default_tab {
                a.insert("tabId".into(), json!(t));
            }
        }
        let tab = a.get("tabId").and_then(Value::as_str).map(str::to_owned);
        let mut typed: Option<(String, bool)> = None;
        let result = self.credential_type_inner(project, &mut a, tab.as_deref(), &mut typed).await;
        drop(a);
        let result = match (&typed, result) {
            (Some((v, _)), Err(e)) if !v.is_empty() => Err(e.replace(v.as_str(), MASK)),
            (Some((v, _)), Ok(mut val)) if !v.is_empty() => {
                mask_value(&mut val, v);
                Ok(val)
            }
            (_, r) => r,
        };
        self.record_via("run_script:type", tab, result.as_ref().err().map(String::as_str), Some(&format!("run_script:{run}")));
        CredOut { result, secret_value: typed.filter(|(_, secret)| *secret).map(|(v, _)| v) }
    }

    /// `astral.fill/type({fromEval})` (#139): evaluate the expression in the
    /// tab, type the value natively and give back only that it was typed. The
    /// value is registered as a secret (masked everywhere it could show up) and
    /// never reaches the script, the audit log or a progress message.
    pub(crate) async fn type_value_from_eval(&self, args: Value, default_tab: Option<&str>, run: &str) -> CredOut {
        let Value::Object(mut a) = args else { return CredOut { result: Err("arguments must be an object".into()), secret_value: None } };
        if !a.contains_key("tabId") {
            if let Some(t) = default_tab {
                a.insert("tabId".into(), json!(t));
            }
        }
        let tab = a.get("tabId").and_then(Value::as_str).map(str::to_owned);
        let host = &*self.shared.host;
        let settings = host.settings();
        let allowed = async {
            if !settings.enabled || !settings.groups.script {
                return Err("run_script was turned off by the user (Astral → Settings → Developer)".to_owned());
            }
            let tab = tab.as_deref().ok_or("no tab: pass tabId to run_script or to the call")?;
            let tabs = host.list_tabs().await;
            let facts = tabs.iter().find(|t| t.id == tab).map(|t| policy::TabFacts { kind: t.kind, shared: t.shared, private: t.user_private() });
            policy::authorize(&settings, "type", Some(tab), facts).map_err(|e| e.to_string())?;
            self.shared.guard_tab(self.session, "type", tab)?;
            Ok(tab.to_owned())
        }
        .await;
        let (result, value) = match allowed {
            Err(e) => (Err(e), None),
            Ok(tab) => {
                let (out, value) = self.type_from_eval(&tab, &a, &settings).await;
                let result = out.map(|o| {
                    let mut v = o.into_script_value();
                    if let Some(m) = v.as_object_mut() {
                        m.insert("masked".into(), json!(true));
                    }
                    v
                });
                (result, value)
            }
        };
        self.record_via("run_script:type", tab, result.as_ref().err().map(String::as_str), Some(&format!("run_script:{run}")));
        CredOut { result, secret_value: value.filter(|v| v.chars().count() >= crate::tools::MIN_MASKED_CHARS) }
    }

    async fn credential_type_inner(&self, project: Option<Arc<ProjectCtx>>, a: &mut Map<String, Value>, tab: Option<&str>, typed: &mut Option<(String, bool)>) -> Result<Value, String> {
        let name = a.remove("credential").and_then(|v| v.as_str().map(str::to_owned)).ok_or("credential must be a credential name (a string)")?;
        let field = match a.remove("field") {
            None => "password".to_owned(),
            Some(Value::String(f)) => f,
            Some(_) => return Err("field must be a string: username, password, otp or a field of the credential".into()),
        };
        if a.contains_key("text") {
            return Err("pass either text or credential, not both".into());
        }
        let host = &*self.shared.host;
        let settings = host.settings();
        if !settings.enabled || !settings.groups.script {
            return Err("run_script was turned off by the user (Astral → Settings → Developer)".into());
        }
        let p = project.ok_or("no project: credentials are declared in <project>/.astral/config.json. Replay a saved test (test_run) or pass project (and env) to run_script; astral_project_info() shows what is configured")?;
        let cred = p.config.credentials.get(&name).ok_or_else(|| {
            format!(
                "no credential {name:?} in .astral/config.json (declared: {})",
                if p.config.credentials.is_empty() { "none".to_owned() } else { p.config.credentials.keys().cloned().collect::<Vec<_>>().join(", ") }
            )
        })?;
        let env = p.env.as_ref().ok_or("no env: add envs to .astral/config.json, or pass env to run_script / test_run")?;
        let src = cred.field(&field)?;
        let tab = tab.ok_or("no tab: pass tabId to run_script or to the call")?;
        let tabs = host.list_tabs().await;
        let info = tabs.iter().find(|t| t.id == tab);
        let facts = info.map(|t| policy::TabFacts { kind: t.kind, shared: t.shared, private: t.user_private() });
        policy::authorize(&settings, "type", Some(tab), facts).map_err(|e| e.to_string())?;
        self.shared.guard_tab(self.session, "type", tab)?;
        // Where the tab is, as WebKit says — never what the page claims.
        let want = env.origin();
        let origin_of = |u: &str| url::Url::parse(u).ok().map(|u| crate::project::origin_of(&u));
        let now = match host.page_state(tab).await {
            Ok(ps) => origin_of(&ps.url),
            Err(_) => info.and_then(|t| origin_of(&t.url)),
        };
        if now.as_deref() != Some(want.as_str()) {
            return Err(format!(
                "refused: credential «{name}» is only typed on {want} (env {}), and tab {tab} is on {}",
                env.name,
                now.as_deref().unwrap_or("an unknown page")
            ));
        }
        let secret = src.is_secret();
        if secret && p.config.envs.get(&env.name).is_none_or(|e| e.base_url != env.base_url) {
            return Err(format!("refused: secrets are only typed on the envs of .astral/config.json, and {want} is not one of them"));
        }
        let keychain = |k: &str| host.secret_get(k);
        let root = p.root.as_deref();
        let value = match src {
            FieldSource::Plain(v) => v.to_owned(),
            FieldSource::Secret(r) => crate::project::resolve_secret(root.ok_or("this test has no project folder for its secrets")?, r, &want, &keychain)?,
            FieldSource::Otp(r) => {
                let seed = crate::project::resolve_secret(root.ok_or("this test has no project folder for its secrets")?, r, &want, &keychain)?;
                let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs());
                crate::project::totp(&seed, secs)?
            }
        };
        *typed = Some((value.clone(), secret));
        a.insert("text".into(), json!(value));
        let mut s2 = settings;
        if secret {
            // The user configured this secret for this origin: the password
            // switch (which stops agents typing their own text into password
            // fields) does not apply. The field must be a sensitive one.
            s2.groups.password_fields = true;
        }
        let opts = crate::tools::TypeOpts { require_sensitive: secret, origin: Some(&want), hide_count: secret, doc: None };
        let out = self.type_text_with(tab, a, &s2, opts).await?;
        let mut v = out.into_script_value();
        if let Some(o) = v.as_object_mut() {
            o.insert("credential".into(), json!(name));
            o.insert("field".into(), json!(field));
            if secret {
                o.insert("masked".into(), json!(true));
            }
        }
        Ok(v)
    }
}

fn push_assertion(r: &mut ActiveRun, a: Assertion) {
    let list = match r.step.as_mut() {
        Some(o) => &mut o.step.assertions,
        None => &mut r.report.assertions,
    };
    if list.len() < testrun::MAX_ASSERTIONS_PER_STEP {
        list.push(a);
    }
}

/// Rewrite `report.json` from a snapshot of the report while a step runs,
/// best effort, without rebuilding the markdown summary.
async fn write_report_now(dir: &std::path::Path, report: Report, secrets: &[String]) {
    let (dir, secrets) = (dir.to_path_buf(), secrets.to_vec());
    let _ = tokio::task::spawn_blocking(move || testrun::write_report_live(&dir, &report, &secrets)).await;
}

/// Rewrite `report.json` (and the HTML when `html`) now, best effort.
async fn write_now(r: &ActiveRun, html: bool) {
    let (dir, mut report, secrets) = (r.dir.clone(), r.report.clone(), r.secrets.clone());
    report.duration_ms = ms_since(r.started);
    // Only the run's end (html) rebuilds the markdown summary.
    let _ = tokio::task::spawn_blocking(move || {
        if html {
            testrun::write_report(&dir, &report, &secrets, true).map(|_| ())
        } else {
            testrun::write_report_live(&dir, &report, &secrets)
        }
    })
    .await;
}

/// An optional non-empty string argument.
fn arg_str_opt<'a>(args: &'a Map<String, Value>, k: &str) -> Option<&'a str> {
    args.get(k).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn live_report_writes_are_throttled_to_twice_a_second() {
        let mut r = ActiveRun {
            report: Report::new("20261104-153012-x".into(), "X".into(), 1, "abcd1234".into()),
            dir: PathBuf::new(),
            root: PathBuf::new(),
            secrets: Vec::new(),
            tab: None,
            cursors: Cursors::default(),
            step: None,
            shots: 0,
            noted: Vec::new(),
            recorder: None,
            started: Instant::now(),
            last_live_write: None,
        };
        assert!(r.live_write_due(), "the first one is due");
        assert!((0..50).all(|_| !r.live_write_due()), "a burst of actions writes once");
        r.last_live_write = Instant::now().checked_sub(LIVE_WRITE_EVERY);
        assert!(r.live_write_due(), "due again after the interval");
    }

    #[test]
    fn captions_and_targets() {
        assert_eq!(caption_for("click", &json!({"locator": {"role": "button", "name": "Sign in"}}), Lang::En), "click «Sign in»");
        assert_eq!(caption_for("type", &json!({"locator": {"role": "textbox", "name": "Email"}, "text": "a@b.c"}), Lang::En), "type «{text}» into «Email»");
        assert_eq!(caption_for("press_key", &json!({"key": "Enter"}), Lang::En), "press «Enter»");
        assert!(caption_for("navigate", &json!({"url": "https://x.test/?access_token=SECRETSECRET123"}), Lang::En).starts_with("go to https://x.test/"));
        assert!(!caption_for("navigate", &json!({"url": "https://x.test/?access_token=SECRETSECRET123"}), Lang::En).contains("SECRETSECRET123"));
        assert!(!caption_for("navigate", &json!({"url": "https://x.test/?access_token=SECRETSECRET123"}), Lang::Es).contains("SECRETSECRET123"));
    }

    #[test]
    fn guide_keeps_room_for_final_and_failure_shots() {
        assert!(pre_shot_room(0));
        assert!(pre_shot_room(testrun::MAX_SCREENSHOTS - GUIDE_SHOT_RESERVE));
        assert!(!pre_shot_room(testrun::MAX_SCREENSHOTS - GUIDE_SHOT_RESERVE + 1));
        assert!(!pre_shot_room(testrun::MAX_SCREENSHOTS + 10));
    }

    #[test]
    fn a_ref_is_named_from_the_result() {
        let r = json!({"target": {"name": "Create account"}});
        assert_eq!(caption_with("click", &json!({"ref": "e12"}), Lang::Es, Some(&r)), "haz clic en «Create account»");
        assert_eq!(caption_with("click", &json!({"ref": "e12"}), Lang::Es, None), "haz clic en «e12»");
    }

    #[test]
    fn spanish_captions() {
        let l = Lang::Es;
        assert_eq!(caption_for("click", &json!({"locator": {"role": "button", "name": "Guardar"}}), l), "haz clic en «Guardar»");
        assert_eq!(caption_for("click", &json!({"locator": {"name": "Guardar"}, "doubleClick": true}), l), "haz doble clic en «Guardar»");
        assert_eq!(caption_for("type", &json!({"locator": {"name": "Email"}, "text": "a@b.c"}), l), "escribe «{text}» en «Email»");
        assert_eq!(caption_for("press_key", &json!({"key": "Enter"}), l), "pulsa «Enter»");
        assert_eq!(caption_for("press_key", &json!({"key": "Enter", "locator": {"name": "Buscar"}}), l), "pulsa «Enter» en «Buscar»");
        assert_eq!(caption_for("select", &json!({"locator": {"name": "País"}, "values": ["España"]}), l), "selecciona «España» en «País»");
        assert_eq!(caption_for("navigate", &json!({"url": "https://x.test/a"}), l), "ve a https://x.test/a");
        assert_eq!(caption_for("back", &json!({}), l), "vuelve atrás");
        assert_eq!(caption_for("forward", &json!({}), l), "avanza");
        assert_eq!(caption_for("reload", &json!({}), l), "recarga la página");
        assert_eq!(caption_for("type", &json!({"locator": {"name": "Password"}}), l).replace("{text}", MASK), "escribe «••••••» en «Password»");
        assert_eq!(caption_for("type", &json!({"locator": {"name": "Password"}}), Lang::En).replace("{text}", MASK), "type «••••••» into «Password»");
        assert_eq!(target_desc(&json!({"ref": "e12"})).as_deref(), Some("ref e12"));
        assert_eq!(target_desc(&json!({"locator": {"role": "button", "name": "Pay", "nth": 1}})).as_deref(), Some("button \"Pay\" nth 1"));
    }

    #[test]
    fn a_secret_is_recognised_on_the_translated_name_and_on_the_one_the_script_wrote() {
        let ok = Ok(json!({}));
        // The script says Email; the translation is harmless: not a secret.
        assert!(!typed_secret(&json!({"locator": {"name": "E-mail"}, "text": "a"}), &json!({"locator": {"name": "Email"}}), &ok, false));
        // Translated into a Polish password word: a secret even if the script's name is not.
        for pl in ["Hasło", "Wpisz hasło", "Kod SMS", "PIN", "Kod weryfikacyjny", "Jednorazowy kod"] {
            assert!(typed_secret(&json!({"locator": {"name": pl}, "text": "x"}), &json!({"locator": {"name": "Field"}}), &ok, false), "{pl}");
        }
        // Translated to something harmless, but the script's own name says secret.
        assert!(typed_secret(&json!({"locator": {"name": "Pole"}, "text": "x"}), &json!({"locator": {"name": "Password"}}), &ok, false));
        assert!(names_password("Hasło") && names_password("Haslo użytkownika") && !names_password("Email"));
        assert!(testrun::names_a_secret("PIN karty") && testrun::names_a_secret("Numer karty") && !testrun::names_a_secret("Imię"));
    }

    #[test]
    fn what_counts_as_a_typed_secret() {
        let ok = Ok(json!({"typed": 4, "target": {"role": "textbox", "name": "Usuario"}}));
        assert!(!typed_secret(&json!({"locator": {"name": "Usuario"}, "text": "demo"}), &json!({}), &ok, false));
        assert!(typed_secret(&json!({"ref": "e3", "text": "x"}), &json!({}), &ok, true), "the page said sensitive");
        assert!(typed_secret(&json!({"ref": "e3", "text": "x"}), &json!({}), &Ok(json!({"sensitive": true})), false));
        assert!(typed_secret(&json!({"locator": {"name": "Contraseña"}, "text": "x"}), &json!({}), &ok, false));
        assert!(typed_secret(&json!({"ref": "e3", "text": "x", "secret": true}), &json!({}), &ok, false));
        assert!(typed_secret(&json!({"ref": "e3", "text": "x"}), &json!({}), &Err("typing into a password field is off".into()), false), "a failed type is masked");
    }

    #[test]
    fn report_errors_drop_the_agent_envelope() {
        let wrapped = crate::untrusted::wrap("an error from Astral's page library that quotes page content", "no visible element matches role=textbox name~\"Usuario\"");
        assert_eq!(plain(&format!("Error: {wrapped}")), "Error: no visible element matches role=textbox name~\"Usuario\"");
        assert_eq!(plain("plain text"), "plain text");
    }

    #[test]
    fn no_errors_can_ignore_expected_statuses() {
        assert_eq!(status_in_message("Failed to load resource: the server responded with a status of 401 (Unauthorized)"), Some(401));
        let console = json!({"kind": "console", "message": "Failed to load resource: the server responded with a status of 409 (Conflict)"});
        let http = json!({"kind": "http", "message": "POST /api/login → 401", "request": {"status": 401}});
        let boom = json!({"kind": "exception", "message": "TypeError: x is undefined"});
        assert!(ignored(&console, &[401, 409], &[]));
        assert!(ignored(&http, &[401], &[]));
        assert!(!ignored(&http, &[409], &[]));
        assert!(!ignored(&boom, &[401], &[]));
        assert!(ignored(&boom, &[], &["x is UNDEFINED".into()]));
    }
}

/// The [`crate::tools::StepGuard`] of a `batch` in a saved run: each step is
/// checked as a lone acting call is (#115), so a batch cannot navigate onto a
/// protected host and act there in one call.
pub(crate) struct NavStepGuard<'a, H: Host> {
    handler: &'a Handler<H>,
    sv: SavedCtx,
    tab: Option<String>,
}

impl<H: Host> crate::tools::StepGuard for NavStepGuard<'_, H> {
    fn before_step<'a>(&'a self, tool: &'a str, args: &'a Map<String, Value>) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<(), String>> + Send + 'a>> {
        Box::pin(async move {
            let args = Value::Object(args.clone());
            self.handler.nav_guard_before(&self.sv, tool, &args, self.tab.as_deref()).await
        })
    }
}
