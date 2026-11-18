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

/// The consent without ever blocking (a panic hook may fire while the lock is
/// held by the very thread that is panicking): the cached value, else the file.
fn consent_nonblocking() -> Consent {
    match CONSENT.try_lock() {
        Ok(g) => g.unwrap_or_else(|| app_dir().map(|d| store::load_consent(&d)).unwrap_or_default()),
        Err(std::sync::TryLockError::Poisoned(p)) => p.into_inner().unwrap_or_default(),
        Err(std::sync::TryLockError::WouldBlock) => app_dir().map(|d| store::load_consent(&d)).unwrap_or_default(),
    }
}

/// Persist the choice. `never` also deletes what is waiting; switching to
/// `auto` sends what is waiting now (the settings hint says so).
///
/// # Errors
///
/// When the setting cannot be saved.
pub fn set_consent(c: Consent) -> Result<(), String> {
    let dir = app_dir().ok_or("no data directory to save the setting in")?;
    let before = consent();
    store::save_consent(&dir, c)?;
    *lock(&CONSENT) = Some(c);
    if c == Consent::Never {
        store::delete_all(&dir);
    }
    if c == Consent::Auto && before != Consent::Auto {
        tauri::async_runtime::spawn(async {
            let _ = send(None, None).await;
        });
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
/// frontend (`ask`). Never panics, never blocks on the network, and the file
/// work runs on a blocking thread when called from the async runtime.
pub fn submit(report: Report) {
    match tokio::runtime::Handle::try_current() {
        Ok(h) => {
            h.spawn_blocking(move || submit_blocking(report));
        }
        Err(_) => submit_blocking(report),
    }
}

fn submit_blocking(report: Report) {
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
/// the process still can. `events` is the ring as the hook snapshotted it
/// *before* logging the panic. Upload happens on the next launch (or the user's
/// click), never from a dying process.
///
/// Nothing in here may panic or block: locks are `try_lock`ed, the OS version
/// is only read if already known, and the whole body runs under `catch_unwind`.
pub fn capture_panic(message: &str, location: &str, backtrace: Option<&str>, events: Vec<model::Event>) {
    let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let Some(dir) = app_dir() else { return };
        let consent = consent_nonblocking();
        if consent == Consent::Never {
            return;
        }
        let mut events = events;
        let top: String = backtrace.unwrap_or_default().lines().take(30).collect::<Vec<_>>().join(" | ");
        events.push(model::Event {
            ts: model::rfc3339_now(),
            level: "ERROR".into(),
            target: "panic".into(),
            message: format!("panic at {location}: {message}{}", if top.is_empty() { String::new() } else { format!(" | {top}") }),
        });
        let mcp = LOOPS.try_lock().ok().and_then(|g| g.as_ref().and_then(loops::LoopDetector::latest_info));
        let report = Report::new(Kind::Crash, &format!("panic: {message} at {location}"), events, mcp, None);
        let _ = submit_in(&dir, consent, report);
    }));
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
pub fn abnormal_exit_reports(app_dir: &Path, own_session: &str, boot_ms: Option<i64>, alive: impl Fn(u32) -> bool, previous_log: &str) -> Vec<Report> {
    // A session that already left a crash report is not reported a second time.
    let crashed: std::collections::HashSet<String> = store::list(app_dir).into_iter().filter(|p| p.report.kind == Kind::Crash).map(|p| p.report.session_id).collect();
    store::take_abnormal(app_dir, own_session, boot_ms, alive)
        .into_iter()
        .filter(|m| !crashed.contains(&m.session_id))
        .map(|m| {
            let events = ring::events_from_log(previous_log);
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
    store::delete_manual_all(&dir);
    // The OS version is a process spawn: ask now, off this thread, so no report
    // (least of all one from a panic hook) has to.
    std::thread::spawn(model::warm_os_version);
    // A debug build is a developer's: Ctrl-C on `cargo tauri dev` is not a
    // crash, so it neither leaves a marker nor looks for one.
    if !cfg!(debug_assertions) {
        let previous = std::fs::read_to_string(dir.join("astral.log.1")).unwrap_or_default();
        for r in abnormal_exit_reports(&dir, &session, store::boot_time_ms(), store::process_alive, &previous) {
            tracing::warn!("error reports: the previous session ended without a clean exit");
            if let Err(e) = submit_in(&dir, consent(), r) {
                tracing::warn!(error = %e, "error reports: could not store the abnormal-exit report");
            }
        }
    }
    if !cfg!(debug_assertions) {
        if let Err(e) = store::mark_running(&dir, &session, std::process::id()) {
            tracing::warn!(error = %e, "error reports: could not write the running marker");
        }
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

/// The app did not exit after all (a failed update install): mark it running again.
pub fn resume_running() {
    if cfg!(debug_assertions) {
        return;
    }
    if let Some(dir) = app_dir() {
        let _ = store::mark_running(&dir, &session_id(), std::process::id());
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
    /// Not now (offline, 401/403, 429, 5xx): keep it and stop; the next launch retries.
    Retry,
    /// 404: this gateway does not have the route. Keep it and stop until the app is another version.
    NotDeployed,
}

#[must_use]
pub fn disposition(status: Option<u16>) -> Disposition {
    match status {
        Some(200..=299) => Disposition::Sent,
        Some(400 | 413) => Disposition::Rejected,
        Some(404) => Disposition::NotDeployed,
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

/// One send at a time: two clicks, or a click during the launch upload, must not post a report twice.
static SEND_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// Send the reports named in `ids` (`None`: every report pending now; only the
/// launch and `auto` paths use that). `note`, when given, is attached to each
/// first. It stops at the first report that cannot be delivered right now (no
/// point hammering a gateway that is down), keeping it and the rest.
pub async fn send(ids: Option<Vec<String>>, note: Option<String>) -> SendOutcome {
    let Some(dir) = app_dir() else { return SendOutcome { error: Some("no data directory".into()), ..SendOutcome::default() } };
    send_in(&dir, ids, note, crate::commands::secret::ensure_byok_literals).await
}

/// [`send`] against an explicit directory (the tests use a temp one).
///
/// `load_literals` registers the user's stored keys for redaction (production:
/// `ensure_byok_literals`). It is awaited only once there is a report to redact (#40).
pub async fn send_in<F, Fut>(dir: &Path, ids: Option<Vec<String>>, note: Option<String>, load_literals: F) -> SendOutcome
where
    F: FnOnce() -> Fut,
    Fut: std::future::Future<Output = ()>,
{
    let dir = dir.to_path_buf();
    let _one_at_a_time = SEND_LOCK.lock().await;
    let version = env!("CARGO_PKG_VERSION");
    if store::is_blocked(&dir, version) {
        // A report the user confirmed was not sent: keep it (pending) and say so, per id.
        let failed = ids.as_ref().map_or(0, |ids| {
            for id in ids {
                store::promote_manual(&dir, id);
            }
            ids.len()
        });
        return SendOutcome { failed, remaining: store::list(&dir).len(), error: Some("the gateway does not accept reports yet; they are kept and sending resumes after the next update".into()), ..SendOutcome::default() };
    }
    // What to send: the named ids that still exist (a report already sent or
    // dismissed is not an error), or everything pending (the `None` sweep never
    // sees a report the user is still reviewing: those live in `manual/`).
    let ids: Vec<String> = match ids {
        Some(ids) => ids.into_iter().filter(|id| store::exists(&dir, id)).collect(),
        None => store::list(&dir).into_iter().map(|p| p.id).collect(),
    };
    let mut out = SendOutcome::default();
    // Nothing to send, nothing to redact: do not touch the keychain (#40). The
    // user's stored keys are read only when a report is actually about to be
    // finalized, so a key echoed into a log line is masked whatever its shape.
    if ids.is_empty() {
        out.remaining = store::list(&dir).len();
        return out;
    }
    load_literals().await;
    for (index, id) in ids.iter().enumerate() {
        let id = id.clone();
        let report = match note.clone().filter(|n| !n.trim().is_empty()) {
            Some(n) => store::set_note(&dir, &id, Some(n)),
            None => store::read(&dir, &id).map(Report::finalize),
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
            Disposition::NotDeployed => {
                tracing::warn!("error reports: the gateway has no /v1/reports (404); not trying again until the next app version");
                ids[index..].iter().for_each(|rest| store::promote_manual(&dir, rest));
                let _ = store::block_until_next_version(&dir, version);
                out.failed += ids.len() - index;
                out.error = Some("the gateway does not accept reports yet; they are kept and sending resumes after the next update".into());
                break;
            }
            Disposition::Retry => {
                ids[index..].iter().for_each(|rest| store::promote_manual(&dir, rest));
                out.failed += ids.len() - index;
                if out.error.is_none() {
                    out.error = Some(format!("the gateway answered {}", status.unwrap_or(0)));
                }
                break;
            }
        }
    }
    out.remaining = store::list(&dir).len();
    out
}

/// A report the user asked for, stored under review (`reports/manual/`) and
/// **not sent**: the caller shows the exact JSON and sends (naming its id) or
/// dismisses it on the user's word. Leftovers are deleted at launch.
///
/// # Errors
///
/// An empty note, or a report that cannot be stored.
pub async fn prepare_manual(note: String) -> Result<(String, String), String> {
    let dir = app_dir().ok_or("no data directory")?;
    if note.trim().is_empty() {
        return Err("write a few words about what went wrong".into());
    }
    // There is always a note and a ring to redact here, and the user asked.
    crate::commands::secret::ensure_byok_literals().await;
    let info = lock(&LOOPS).as_ref().and_then(loops::LoopDetector::latest_info);
    let report = Report::new(Kind::Manual, "manual report from the user", ring::snapshot(), info, Some(note)).finalize();
    // Under review, not pending: the auto sweep and the notice never see it.
    let id = store::write_manual(&dir, &report)?;
    let json = serde_json::to_string_pretty(&report).map_err(|e| e.to_string())?;
    Ok((id, json))
}

/// The exact JSON that [`send`] would post for `id`.
///
/// # Errors
///
/// An unknown id.
pub async fn view(id: &str) -> Result<String, String> {
    let dir = app_dir().ok_or("no data directory")?;
    let report = store::read(&dir, id)?;
    // Only now is there something to redact.
    crate::commands::secret::ensure_byok_literals().await;
    let r = report.finalize();
    serde_json::to_string_pretty(&r).map_err(|e| e.to_string())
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
    fn a_crash_report_for_the_same_session_suppresses_the_abnormal_exit_report() {
        let d = tempfile::tempdir().unwrap();
        store::mark_running(d.path(), "abcd-1234", 99_999_999).unwrap();
        let mut crash = rep(Kind::Crash, "boom");
        crash.session_id = "abcd-1234".into();
        submit_in(d.path(), Consent::Ask, crash).unwrap();
        assert!(abnormal_exit_reports(d.path(), "own", None, |_| false, "").is_empty());
        // A different dead session is still reported.
        store::mark_running(d.path(), "beef-0000", 99_999_998).unwrap();
        assert_eq!(abnormal_exit_reports(d.path(), "own", None, |_| false, "").len(), 1);
    }

    /// A loader that records whether it was called, standing in for the keychain read.
    fn probe() -> (std::sync::Arc<std::sync::atomic::AtomicBool>, impl FnOnce() -> std::future::Ready<()>) {
        let called = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let flag = called.clone();
        (called, move || {
            flag.store(true, std::sync::atomic::Ordering::SeqCst);
            std::future::ready(())
        })
    }

    #[tokio::test]
    async fn an_empty_send_does_not_load_the_keys_and_never_sweeps_a_report_under_review() {
        let d = tempfile::tempdir().unwrap();
        let review = store::write_manual(d.path(), &rep(Kind::Manual, "typed by the user").finalize()).unwrap();
        // The auto sweep with nothing pending, and a named id that no longer exists: no work, no error.
        let (called, load) = probe();
        let out = send_in(d.path(), None, None, load).await;
        assert_eq!((out.sent, out.failed, out.remaining, out.error), (0, 0, 0, None));
        let (called2, load2) = probe();
        let out = send_in(d.path(), Some(vec!["0000-dead".into()]), None, load2).await;
        assert_eq!((out.sent, out.failed, out.error), (0, 0, None));
        assert!(!called.load(std::sync::atomic::Ordering::SeqCst) && !called2.load(std::sync::atomic::Ordering::SeqCst), "no report to redact: the BYOK keys must not be read (#40)");
        assert!(store::exists(d.path(), &review), "the report under review is untouched by the sweep");
        assert!(store::list(d.path()).is_empty());
    }

    #[tokio::test]
    async fn a_confirmed_manual_report_is_never_reported_sent_when_the_gateway_is_known_not_to_have_the_route() {
        let d = tempfile::tempdir().unwrap();
        store::block_until_next_version(d.path(), env!("CARGO_PKG_VERSION")).unwrap();
        let id = store::write_manual(d.path(), &rep(Kind::Manual, "typed by the user").finalize()).unwrap();
        let (called, load) = probe();
        let out = send_in(d.path(), Some(vec![id.clone()]), None, load).await;
        assert_eq!((out.sent, out.failed), (0, 1));
        assert!(out.error.is_some());
        assert_eq!(store::list(d.path()).iter().map(|p| p.id.clone()).collect::<Vec<_>>(), vec![id], "kept as a pending report");
        assert!(!called.load(std::sync::atomic::Ordering::SeqCst));
        // The auto sweep, blocked, claims no failure of its own.
        assert_eq!(send_in(d.path(), None, None, probe().1).await.failed, 0);
    }

    #[test]
    fn upload_outcomes_map_to_keep_or_delete() {
        assert_eq!(disposition(Some(202)), Disposition::Sent);
        for s in [400, 413] {
            assert_eq!(disposition(Some(s)), Disposition::Rejected);
        }
        assert_eq!(disposition(Some(404)), Disposition::NotDeployed);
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
        let reports = abnormal_exit_reports(d.path(), "own-session", None, |pid| pid == 1, log);
        assert_eq!(reports.len(), 1);
        let r = reports[0].clone().finalize();
        assert_eq!(r.kind, Kind::AbnormalExit);
        assert_eq!(r.session_id, "abcd-1234");
        assert_eq!(r.occurred_at, "2026-11-18T10:05:00.000000Z");
        assert!(r.summary.contains("without a clean exit"));
        assert_eq!(r.events.len(), 1, "only WARN/ERROR lines");
        assert_eq!(r.events[0].level, "WARN");
        // The marker is consumed: the next launch reports nothing.
        assert!(abnormal_exit_reports(d.path(), "own-session", None, |pid| pid == 1, log).is_empty());
        // And a clean exit leaves nothing to find.
        store::mark_running(d.path(), "1111-2222", 99_999_998).unwrap();
        store::clear_running(d.path(), "1111-2222");
        assert!(abnormal_exit_reports(d.path(), "own-session", None, |_| false, log).iter().all(|r| r.session_id != "1111-2222"));
    }
}
