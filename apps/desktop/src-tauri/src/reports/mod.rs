//! Error reports (#94): capture crashes, abnormal exits and MCP trouble, and
//! send them to the gateway **only with the user's consent**.
//!
//! ```text
//! panic hook ─────────────► reports/pending/<uuid>.json   (kind crash)
//! running marker left over ─► same, from the previous log  (kind abnormal_exit)
//! devmcp loop / dropped bridge ─► same                      (kind mcp)
//! Settings → Send a report ──► same, sent at once          (kind manual)
//!
//! consent: ask   → event `error-reports:pending`, the notice offers Send / Always send / Don't send / View
//!          auto  → uploaded now (POST /v1/reports, the signed path of /v1/llm)
//!          never → nothing is stored, pending ones are deleted
//! ```
//!
//! Nothing here reads page content, typed text or tool arguments, and every
//! string passes [`redact`] before it is stored. Spec: `docs/Astral_Error_Reports.md`.

pub mod loops;
pub mod model;
pub mod redact;
pub mod ring;
pub mod share;
pub mod store;

use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use serde::Serialize;
use tauri::Emitter;

use astral_mcp::server::{SessionEnd, ToolCall};
use model::{Kind, Report};
use store::Consent;

/// The gateway route (`docs/Astral_Error_Reports.md`).
const REPORTS_PATH: &str = "/v1/reports";
/// Event the frontend listens to: `{ count }` reports are waiting for a decision.
pub const EVENT_PENDING: &str = "error-reports:pending";
/// An in-process throttle for MCP trouble reports of the same kind.
const MCP_REPORT_EVERY: std::time::Duration = std::time::Duration::from_secs(600);

static SESSION: OnceLock<String> = OnceLock::new();
static APP: OnceLock<tauri::AppHandle> = OnceLock::new();
static CONSENT: Mutex<Option<Consent>> = Mutex::new(None);
static LOOPS: Mutex<Option<loops::LoopDetector>> = Mutex::new(None);
static THROTTLE: Mutex<Option<std::collections::HashMap<String, std::time::Instant>>> = Mutex::new(None);

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// Random per launch.
#[must_use]
pub fn session_id() -> String {
    SESSION.get_or_init(|| uuid::Uuid::new_v4().to_string()).clone()
}

/// `<data dir>/astral`, where the log, the settings and `reports/` live.
#[must_use]
pub fn app_dir() -> Option<PathBuf> {
    dirs::data_dir().map(|d| d.join("astral"))
}

/// The current choice (read from disk once).
#[must_use]
pub fn consent() -> Consent {
    let mut g = lock(&CONSENT);
    *g.get_or_insert_with(|| app_dir().map(|d| store::load_consent(&d)).unwrap_or_default())
}

/// Persist the choice. `never` also deletes what is waiting.
///
/// # Errors
///
/// When the setting cannot be saved.
pub fn set_consent(c: Consent) -> Result<(), String> {
    let dir = app_dir().ok_or("no data directory to save the setting in")?;
    store::save_consent(&dir, c)?;
    *lock(&CONSENT) = Some(c);
    if c == Consent::Never {
        store::delete_all(&dir);
    }
    tracing::info!(?c, "error reports: consent changed");
    Ok(())
}

// ── Submitting ───────────────────────────────────────────────────────────────

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Submitted {
    /// Consent is `never`: nothing was kept.
    Dropped,
    /// The same fault is already waiting.
    Duplicate,
    Stored(String),
}

/// Store a report if consent allows it. Pure with respect to the process: the
/// directory and the consent are arguments, so tests need no app.
///
/// # Errors
///
/// When the report cannot be written.
pub fn submit_in(app_dir: &Path, consent: Consent, report: Report) -> Result<Submitted, String> {
    if consent == Consent::Never {
        return Ok(Submitted::Dropped);
    }
    let report = report.finalize();
    if store::has_fingerprint(app_dir, &report.fingerprint) {
        return Ok(Submitted::Duplicate);
    }
    store::write_pending(app_dir, &report).map(Submitted::Stored)
}

/// Store a report and act on the consent: upload now (`auto`) or tell the
/// frontend (`ask`). Never panics, never blocks on the network.
pub fn submit(report: Report) {
    let Some(dir) = app_dir() else { return };
    match submit_in(&dir, consent(), report) {
        Ok(Submitted::Stored(id)) => {
            tracing::info!(%id, "error reports: report stored");
            after_store();
        }
        Ok(_) => {}
        Err(e) => tracing::warn!(error = %e, "error reports: could not store a report"),
    }
}

fn after_store() {
    match consent() {
        Consent::Auto => {
            tauri::async_runtime::spawn(async {
                let _ = send(None, None).await;
            });
        }
        Consent::Ask => notify_pending(),
        Consent::Never => {}
    }
}

#[derive(Serialize, Clone)]
struct PendingNotice {
    count: usize,
}

/// Tell the frontend that reports wait for a decision.
pub fn notify_pending() {
    let (Some(app), Some(dir)) = (APP.get(), app_dir()) else { return };
    let count = store::list(&dir).len();
    if count > 0 {
        let _ = app.emit(EVENT_PENDING, PendingNotice { count });
    }
}

fn throttled(key: &str, every: std::time::Duration) -> bool {
    let mut g = lock(&THROTTLE);
    let map = g.get_or_insert_with(Default::default);
    let now = std::time::Instant::now();
    if map.get(key).is_some_and(|t| now.duration_since(*t) < every) {
        return true;
    }
    map.insert(key.to_owned(), now);
    false
}

// ── Crashes ──────────────────────────────────────────────────────────────────

/// Called from the panic hooks: write `reports/pending/<uuid>.json` now, while
/// the process still can. Upload happens on the next launch (or the user's
/// click), never from a dying process.
pub fn capture_panic(message: &str, location: &str, backtrace: Option<&str>) {
    let Some(dir) = app_dir() else { return };
    let consent = consent();
    if consent == Consent::Never {
        return;
    }
    let mut events = ring::snapshot();
    let top: String = backtrace.unwrap_or_default().lines().take(30).collect::<Vec<_>>().join(" | ");
    events.push(model::Event {
        ts: model::rfc3339_now(),
        level: "ERROR".into(),
        target: "panic".into(),
        message: format!("panic at {location}: {message}{}", if top.is_empty() { String::new() } else { format!(" | {top}") }),
    });
    let report = Report::new(Kind::Crash, &format!("panic: {message} at {location}"), events, lock(&LOOPS).as_ref().and_then(loops::LoopDetector::latest_info), None);
    let _ = submit_in(&dir, consent, report);
}

/// The text of a panic payload and where it happened.
#[must_use]
pub fn describe_panic(info: &std::panic::PanicHookInfo<'_>) -> (String, String) {
    let payload = info.payload();
    let message = payload.downcast_ref::<&str>().map(|s| (*s).to_owned()).or_else(|| payload.downcast_ref::<String>().cloned()).unwrap_or_else(|| "panic".to_owned());
    let location = info.location().map_or_else(|| "unknown location".to_owned(), |l| format!("{}:{}", l.file(), l.line()));
    (message, location)
}

// ── Abnormal exit ────────────────────────────────────────────────────────────

/// The reports for sessions that ended without removing their marker. Pure:
/// `previous_log` is the text of the run that died.
#[must_use]
pub fn abnormal_exit_reports(app_dir: &Path, own_session: &str, alive: impl Fn(u32) -> bool, previous_log: &str) -> Vec<Report> {
    store::take_abnormal(app_dir, own_session, alive)
        .into_iter()
        .map(|m| {
            let events = ring::events_from_log(previous_log, 20);
            let last = events.last().map(|e| e.ts.clone());
            let mut r = Report::new(
                Kind::AbnormalExit,
                &format!("the previous session (Astral {}, started {}) ended without a clean exit", m.version, m.started_at),
                events,
                None,
                None,
            );
            r.app_version = m.version;
            r.session_id = m.session_id;
            if let Some(ts) = last {
                r.occurred_at = ts;
            }
            r
        })
        .collect()
}

/// Launch: mark this session as running, report the one that died, and apply
/// the consent to what is waiting. Call after logging has started (the previous
/// log is `astral.log.1` by then).
pub fn init(app: &tauri::AppHandle) {
    let _ = APP.set(app.clone());
    *lock(&LOOPS) = Some(loops::LoopDetector::default());
    let Some(dir) = app_dir() else { return };
    let session = session_id();
    store::prune_old(&dir);
    // A debug build is a developer's: Ctrl-C on `cargo tauri dev` is not a crash.
    if !cfg!(debug_assertions) {
        let previous = std::fs::read_to_string(dir.join("astral.log.1")).unwrap_or_default();
        for r in abnormal_exit_reports(&dir, &session, store::process_alive, &previous) {
            tracing::warn!("error reports: the previous session ended without a clean exit");
            if let Err(e) = submit_in(&dir, consent(), r) {
                tracing::warn!(error = %e, "error reports: could not store the abnormal-exit report");
            }
        }
    }
    if let Err(e) = store::mark_running(&dir, &session, std::process::id()) {
        tracing::warn!(error = %e, "error reports: could not write the running marker");
    }
    match consent() {
        Consent::Never => {
            store::delete_all(&dir);
        }
        Consent::Auto => {
            tauri::async_runtime::spawn(async {
                let _ = send(None, None).await;
            });
        }
        Consent::Ask => {
            // Give the window time to subscribe; it also asks on its own at start.
            tauri::async_runtime::spawn(async {
                tokio::time::sleep(std::time::Duration::from_secs(4)).await;
                notify_pending();
            });
        }
    }
}

/// A clean exit: remove the running marker.
pub fn on_exit() {
    if let Some(dir) = app_dir() {
        store::clear_running(&dir, &session_id());
    }
}

// ── MCP ──────────────────────────────────────────────────────────────────────

/// A client introduced itself.
pub fn mcp_client_connected(session: u64, name: Option<String>) {
    if let Some(d) = lock(&LOOPS).as_mut() {
        d.client_connected(session, name);
    }
}

/// A tool call finished: loop detection and the call list.
pub fn mcp_tool_call(call: &ToolCall) {
    let verdict = {
        let mut g = lock(&LOOPS);
        let Some(d) = g.as_mut() else { return };
        d.record(call)
    };
    if verdict.warn {
        tracing::warn!(session = call.session_id, tool = %call.tool, count = verdict.count, "possible agent loop: the same tool with the same arguments, repeatedly");
    }
    if verdict.report {
        let info = lock(&LOOPS).as_ref().and_then(|d| d.info(call.session_id));
        let client = call.client.as_deref().unwrap_or("an MCP client");
        let summary = format!("possible agent loop: {} called {} times with identical arguments within {} s by {client}", call.tool, verdict.count, loops::WINDOW_MS / 1000);
        submit(Report::new(Kind::Mcp, &summary, ring::snapshot(), info, None));
    }
}

/// A session ended. A bridge that connected but never introduced itself, with
/// Astral not having closed it, is what a bridge killed on first spawn looks
/// like from here (the bridge cannot log its own SIGKILL).
pub fn mcp_session_end(end: &SessionEnd) {
    let calls = lock(&LOOPS).as_mut().map_or(0, |d| d.end(end.session_id));
    tracing::info!(session = end.session_id, client = ?end.client, duration_ms = end.duration_ms, calls, by_app = end.by_app, "devmcp: MCP session ended");
    if !end.initialized && !end.by_app {
        tracing::warn!(session = end.session_id, duration_ms = end.duration_ms, "devmcp: bridge session ended without goodbye (it connected but never completed initialize; a bridge killed at spawn looks like this)");
        if !throttled("mcp-no-goodbye", MCP_REPORT_EVERY) {
            submit(Report::new(Kind::Mcp, "an MCP bridge connected and vanished before it introduced itself (ended without goodbye)", ring::snapshot(), None, None));
        }
    }
}

// ── Sending ──────────────────────────────────────────────────────────────────

/// What to do with a pending report after an upload attempt.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Disposition {
    /// Accepted (202): delete it.
    Sent,
    /// Refused for good (400 schema, 413 size): it would never be accepted, delete it.
    Rejected,
    /// Not now (offline, 401/403, 429, 5xx): keep it for the next launch.
    Retry,
}

#[must_use]
pub fn disposition(status: Option<u16>) -> Disposition {
    match status {
        Some(200..=299) => Disposition::Sent,
        Some(400 | 413) => Disposition::Rejected,
        _ => Disposition::Retry,
    }
}

/// How the commands report a send.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SendOutcome {
    pub sent: usize,
    pub failed: usize,
    pub remaining: usize,
    pub error: Option<String>,
}

async fn post(body: Vec<u8>) -> Result<u16, String> {
    let http = reqwest::Client::builder().timeout(std::time::Duration::from_secs(20)).build().map_err(|e| e.to_string())?;
    let base = crate::agent_runtime::mind::AstralMind::gateway_base_url();
    // The signed path every gateway call takes: app proof, install token, install proof.
    let reply = crate::gateway_auth::global().post_json(&http, &base, REPORTS_PATH, body, &[], Some(std::time::Duration::from_secs(20))).await.map_err(|e| e.to_string())?;
    Ok(reply.status().as_u16())
}

/// Send one pending report (`Some(id)`) or all of them (`None`). `note`, when
/// given, is attached to each first. A failure keeps the report for later.
pub async fn send(id: Option<String>, note: Option<String>) -> SendOutcome {
    let Some(dir) = app_dir() else { return SendOutcome { error: Some("no data directory".into()), ..SendOutcome::default() } };
    let ids: Vec<String> = match id {
        Some(id) => vec![id],
        None => store::list(&dir).into_iter().map(|p| p.id).collect(),
    };
    let mut out = SendOutcome::default();
    for id in ids {
        let report = match note.clone().filter(|n| !n.trim().is_empty()) {
            Some(n) => store::set_note(&dir, &id, Some(n)),
            None => store::read(&dir, &id),
        };
        let body = match report.and_then(|r| r.to_body()) {
            Ok(b) => b,
            Err(e) => {
                out.failed += 1;
                out.error = Some(e);
                continue;
            }
        };
        let status = match post(body).await {
            Ok(s) => Some(s),
            Err(e) => {
                tracing::warn!(error = %e, "error reports: upload failed, will retry on the next launch");
                out.error = Some(e);
                None
            }
        };
        match disposition(status) {
            Disposition::Sent => {
                let _ = store::delete(&dir, &id);
                out.sent += 1;
            }
            Disposition::Rejected => {
                tracing::warn!(?status, "error reports: the gateway refused a report for good; dropped");
                let _ = store::delete(&dir, &id);
                out.failed += 1;
                out.error = Some(format!("the gateway refused the report ({})", status.unwrap_or(0)));
            }
            Disposition::Retry => {
                out.failed += 1;
                if out.error.is_none() {
                    out.error = Some(format!("the gateway answered {}", status.unwrap_or(0)));
                }
            }
        }
    }
    out.remaining = store::list(&dir).len();
    out
}

/// A report the user asked for: store it (whatever the consent: they asked) and send it.
///
/// # Errors
///
/// When the report cannot be stored or the upload fails (it then stays pending).
pub async fn send_manual(note: String) -> Result<SendOutcome, String> {
    let dir = app_dir().ok_or("no data directory")?;
    if note.trim().is_empty() {
        return Err("write a few words about what went wrong".into());
    }
    let info = lock(&LOOPS).as_ref().and_then(loops::LoopDetector::latest_info);
    let report = Report::new(Kind::Manual, "manual report from the user", ring::snapshot(), info, Some(note)).finalize();
    let id = store::write_pending(&dir, &report)?;
    let out = send(Some(id), None).await;
    match out.error.clone().filter(|_| out.sent == 0) {
        Some(e) => Err(format!("could not send the report: {e}. It was kept and will be retried on the next launch (or from the notice).")),
        None => Ok(out),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use model::Event;

    fn rep(kind: Kind, msg: &str) -> Report {
        Report::new(kind, msg, vec![Event { ts: "2026-11-18T10:00:00Z".into(), level: "ERROR".into(), target: "t".into(), message: msg.into() }], None, None)
    }

    #[test]
    fn consent_states_decide_what_is_kept() {
        let d = tempfile::tempdir().unwrap();
        assert_eq!(submit_in(d.path(), Consent::Never, rep(Kind::Crash, "boom")).unwrap(), Submitted::Dropped);
        assert!(store::list(d.path()).is_empty());
        for c in [Consent::Ask, Consent::Auto] {
            let d = tempfile::tempdir().unwrap();
            assert!(matches!(submit_in(d.path(), c, rep(Kind::Crash, "boom")).unwrap(), Submitted::Stored(_)));
            // The same fault again is not stored twice.
            assert_eq!(submit_in(d.path(), c, rep(Kind::Crash, "boom")).unwrap(), Submitted::Duplicate);
            assert_eq!(store::list(d.path()).len(), 1);
        }
    }

    #[test]
    fn switching_to_never_clears_what_waits() {
        let d = tempfile::tempdir().unwrap();
        submit_in(d.path(), Consent::Ask, rep(Kind::Crash, "boom")).unwrap();
        store::save_consent(d.path(), Consent::Never).unwrap();
        // `set_consent` does exactly this pair, against the real directory.
        assert_eq!(store::delete_all(d.path()), 1);
        assert_eq!(store::load_consent(d.path()), Consent::Never);
    }

    #[test]
    fn upload_outcomes_map_to_keep_or_delete() {
        assert_eq!(disposition(Some(202)), Disposition::Sent);
        for s in [400, 413] {
            assert_eq!(disposition(Some(s)), Disposition::Rejected);
        }
        for s in [Some(401), Some(403), Some(429), Some(500), Some(503), None] {
            assert_eq!(disposition(s), Disposition::Retry, "{s:?}");
        }
    }

    #[test]
    fn a_marker_left_behind_becomes_an_abnormal_exit_report_from_the_previous_log() {
        let d = tempfile::tempdir().unwrap();
        store::mark_running(d.path(), "abcd-1234", 99_999_999).unwrap();
        store::mark_running(d.path(), "ffff-0000", 1).unwrap(); // a live instance
        let log = "2026-11-18T10:00:00.000000Z  INFO astral_desktop: astral starting\n2026-11-18T10:05:00.000000Z  WARN astral_desktop::devmcp: devmcp: refused a bridge error=boom\n";
        let reports = abnormal_exit_reports(d.path(), "own-session", |pid| pid == 1, log);
        assert_eq!(reports.len(), 1);
        let r = reports[0].clone().finalize();
        assert_eq!(r.kind, Kind::AbnormalExit);
        assert_eq!(r.session_id, "abcd-1234");
        assert_eq!(r.occurred_at, "2026-11-18T10:05:00.000000Z");
        assert!(r.summary.contains("without a clean exit"));
        assert_eq!(r.events.len(), 2);
        assert_eq!(r.events[1].level, "WARN");
        // The marker is consumed: the next launch reports nothing.
        assert!(abnormal_exit_reports(d.path(), "own-session", |pid| pid == 1, log).is_empty());
        // And a clean exit leaves nothing to find.
        store::mark_running(d.path(), "1111-2222", 99_999_998).unwrap();
        store::clear_running(d.path(), "1111-2222");
        assert!(abnormal_exit_reports(d.path(), "own-session", |_| false, log).iter().all(|r| r.session_id != "1111-2222"));
    }
}
