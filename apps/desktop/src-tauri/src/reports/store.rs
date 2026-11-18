//! What lives on disk: the consent setting, `reports/pending/<uuid>.json`, and
//! the `reports/running/<session>.json` markers that expose an abnormal exit.
//!
//! Every function takes its directory, so the tests use a temp dir and never
//! the real app-support one.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use super::model::{rfc3339_now, Report};

/// Pending reports kept; the oldest go first.
pub const MAX_PENDING: usize = 20;
/// A pending report older than this is dropped at launch.
pub const MAX_AGE_SECS: u64 = 14 * 24 * 3600;

/// `ask` (default) | `auto` | `never`
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Consent {
    #[default]
    Ask,
    Auto,
    Never,
}

#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct SettingsFile {
    #[serde(default)]
    error_reports: Consent,
}

/// `<app dir>/error-reports.json`, next to the other settings files.
#[must_use]
pub fn consent_path(app_dir: &Path) -> PathBuf {
    app_dir.join("error-reports.json")
}

/// The saved choice; a missing or unreadable file is `ask`.
#[must_use]
pub fn load_consent(app_dir: &Path) -> Consent {
    std::fs::read_to_string(consent_path(app_dir)).ok().and_then(|s| serde_json::from_str::<SettingsFile>(&s).ok()).map(|f| f.error_reports).unwrap_or_default()
}

/// # Errors
///
/// When the file cannot be written.
pub fn save_consent(app_dir: &Path, consent: Consent) -> Result<(), String> {
    create_dir(app_dir).map_err(|e| format!("could not save the error-report setting: {e}"))?;
    let json = serde_json::to_string_pretty(&SettingsFile { error_reports: consent }).map_err(|e| e.to_string())?;
    write_private(&consent_path(app_dir), json.as_bytes()).map_err(|e| format!("could not save the error-report setting: {e}"))
}

fn create_dir(dir: &Path) -> std::io::Result<()> {
    let mut b = std::fs::DirBuilder::new();
    b.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        b.mode(0o700);
    }
    b.create(dir)
}

/// Write through a temp file and a rename, `0600` on Unix.
fn write_private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let tmp = path.with_extension("tmp");
    let mut o = std::fs::OpenOptions::new();
    o.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        o.mode(0o600);
    }
    let mut f = o.open(&tmp)?;
    f.write_all(bytes)?;
    f.sync_all()?;
    std::fs::rename(&tmp, path)
}

/// `<app dir>/reports`
#[must_use]
pub fn reports_dir(app_dir: &Path) -> PathBuf {
    app_dir.join("reports")
}

fn pending_dir(app_dir: &Path) -> PathBuf {
    reports_dir(app_dir).join("pending")
}

fn running_dir(app_dir: &Path) -> PathBuf {
    reports_dir(app_dir).join("running")
}

/// An id is what we generated: hex digits and dashes. Anything else (a path a
/// webview made up) is refused before it reaches the file system.
fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_hexdigit() || c == '-')
}

/// A report waiting to be sent.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Pending {
    pub id: String,
    pub report: Report,
}

fn pending_files(app_dir: &Path) -> Vec<(String, std::time::SystemTime)> {
    let Ok(rd) = std::fs::read_dir(pending_dir(app_dir)) else { return Vec::new() };
    let mut v: Vec<(String, std::time::SystemTime)> = rd
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            let id = name.strip_suffix(".json")?.to_owned();
            valid_id(&id).then(|| (id, e.metadata().and_then(|m| m.modified()).unwrap_or(std::time::UNIX_EPOCH)))
        })
        .collect();
    v.sort_by(|a, b| a.1.cmp(&b.1).then_with(|| a.0.cmp(&b.0)));
    v
}

/// Every pending report, newest first. Unreadable files are removed.
#[must_use]
pub fn list(app_dir: &Path) -> Vec<Pending> {
    let mut out: Vec<Pending> = pending_files(app_dir)
        .into_iter()
        .rev()
        .filter_map(|(id, _)| match read(app_dir, &id) {
            Ok(report) => Some(Pending { id, report }),
            Err(_) => {
                let _ = delete(app_dir, &id);
                None
            }
        })
        .collect();
    out.sort_by(|a, b| b.report.occurred_at.cmp(&a.report.occurred_at));
    out
}

/// # Errors
///
/// An invalid id, a missing file or a file that is not a report.
pub fn read(app_dir: &Path, id: &str) -> Result<Report, String> {
    let path = path_of(app_dir, id).ok_or_else(|| if valid_id(id) { "no such report".to_owned() } else { "invalid report id".to_owned() })?;
    let raw = std::fs::read(path).map_err(|_| "no such report".to_owned())?;
    serde_json::from_slice(&raw).map_err(|e| format!("unreadable report: {e}"))
}

/// Where a report lives: `pending/` (waiting for a decision) or `manual/` (the
/// user is reviewing it; see [`write_manual`]).
fn path_of(app_dir: &Path, id: &str) -> Option<PathBuf> {
    if !valid_id(id) {
        return None;
    }
    [pending_dir(app_dir), manual_dir(app_dir)].into_iter().map(|d| d.join(format!("{id}.json"))).find(|p| p.is_file())
}

/// Is there a report (pending or under review) with this id?
#[must_use]
pub fn exists(app_dir: &Path, id: &str) -> bool {
    path_of(app_dir, id).is_some()
}

fn manual_dir(app_dir: &Path) -> PathBuf {
    reports_dir(app_dir).join("manual")
}

/// Store a report the user wrote and is reviewing. It is **not** pending: no
/// listing, `send(None)` sweep or notice sees it until the user confirms (the
/// send names its id) or it is moved to pending after a failed send. Returns its id.
///
/// # Errors
///
/// When the file cannot be written.
pub fn write_manual(app_dir: &Path, report: &Report) -> Result<String, String> {
    let dir = manual_dir(app_dir);
    create_dir(&dir).map_err(|e| e.to_string())?;
    let id = uuid::Uuid::new_v4().to_string();
    let json = serde_json::to_vec_pretty(report).map_err(|e| e.to_string())?;
    write_private(&dir.join(format!("{id}.json")), &json).map_err(|e| e.to_string())?;
    Ok(id)
}

/// A reviewed report whose send could not complete becomes an ordinary pending one (kept, retried later).
pub fn promote_manual(app_dir: &Path, id: &str) {
    if valid_id(id) {
        let from = manual_dir(app_dir).join(format!("{id}.json"));
        if from.is_file() {
            let _ = create_dir(&pending_dir(app_dir));
            let _ = std::fs::rename(from, pending_dir(app_dir).join(format!("{id}.json")));
        }
    }
}

/// Reports left under review (the app closed mid-review) are deleted at launch.
pub fn delete_manual_all(app_dir: &Path) {
    if let Ok(rd) = std::fs::read_dir(manual_dir(app_dir)) {
        for e in rd.flatten() {
            let _ = std::fs::remove_file(e.path());
        }
    }
}

/// Store a finalized report; keeps at most [`MAX_PENDING`]. Returns its id.
///
/// # Errors
///
/// When the file cannot be written.
pub fn write_pending(app_dir: &Path, report: &Report) -> Result<String, String> {
    let dir = pending_dir(app_dir);
    create_dir(&dir).map_err(|e| e.to_string())?;
    let id = uuid::Uuid::new_v4().to_string();
    let json = serde_json::to_vec_pretty(report).map_err(|e| e.to_string())?;
    write_private(&dir.join(format!("{id}.json")), &json).map_err(|e| e.to_string())?;
    let files = pending_files(app_dir);
    for (old, _) in files.iter().take(files.len().saturating_sub(MAX_PENDING)) {
        let _ = delete(app_dir, old);
    }
    Ok(id)
}

/// Replace a pending report's user note (and re-finalize it).
///
/// # Errors
///
/// A bad id or an unwritable file.
pub fn set_note(app_dir: &Path, id: &str, note: Option<String>) -> Result<Report, String> {
    let mut r = read(app_dir, id)?;
    r.note = note;
    let r = r.finalize();
    let json = serde_json::to_vec_pretty(&r).map_err(|e| e.to_string())?;
    let path = path_of(app_dir, id).ok_or("no such report")?;
    write_private(&path, &json).map_err(|e| e.to_string())?;
    Ok(r)
}

/// # Errors
///
/// An invalid id or a file that cannot be removed.
pub fn delete(app_dir: &Path, id: &str) -> Result<(), String> {
    if !valid_id(id) {
        return Err("invalid report id".into());
    }
    for dir in [pending_dir(app_dir), manual_dir(app_dir)] {
        match std::fs::remove_file(dir.join(format!("{id}.json"))) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.to_string()),
        }
    }
    Ok(())
}

/// Remove every pending report; returns how many.
pub fn delete_all(app_dir: &Path) -> usize {
    pending_files(app_dir).iter().filter(|(id, _)| delete(app_dir, id).is_ok()).count()
}

/// Drop pending reports older than [`MAX_AGE_SECS`].
pub fn prune_old(app_dir: &Path) {
    let now = std::time::SystemTime::now();
    for (id, modified) in pending_files(app_dir) {
        if now.duration_since(modified).is_ok_and(|age| age.as_secs() > MAX_AGE_SECS) {
            let _ = delete(app_dir, &id);
        }
    }
}

/// Is a report with this fingerprint already waiting?
#[must_use]
pub fn has_fingerprint(app_dir: &Path, fingerprint: &str) -> bool {
    list(app_dir).iter().any(|p| p.report.fingerprint == fingerprint)
}

// ── The `running` marker ─────────────────────────────────────────────────────

/// Written at launch, removed by a clean exit.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Marker {
    pub session_id: String,
    pub pid: u32,
    pub version: String,
    pub started_at: String,
    /// Unix milliseconds. A marker older than the last boot belongs to a process
    /// that cannot exist any more, whatever a recycled pid says.
    #[serde(default)]
    pub started_ms: i64,
}

/// # Errors
///
/// When the marker cannot be written.
pub fn mark_running(app_dir: &Path, session_id: &str, pid: u32) -> Result<(), String> {
    let dir = running_dir(app_dir);
    create_dir(&dir).map_err(|e| e.to_string())?;
    let m = Marker { session_id: session_id.to_owned(), pid, version: env!("CARGO_PKG_VERSION").to_owned(), started_at: rfc3339_now(), started_ms: super::model::now_ms() };
    let json = serde_json::to_vec(&m).map_err(|e| e.to_string())?;
    write_private(&dir.join(format!("{session_id}.json")), &json).map_err(|e| e.to_string())
}

/// The clean exit: remove this session's marker.
pub fn clear_running(app_dir: &Path, session_id: &str) {
    if valid_id(session_id) {
        let _ = std::fs::remove_file(running_dir(app_dir).join(format!("{session_id}.json")));
    }
}

/// When the machine last booted, in Unix milliseconds, where the OS says.
#[must_use]
pub fn boot_time_ms() -> Option<i64> {
    #[cfg(target_os = "macos")]
    {
        let mut mib = [libc::CTL_KERN, libc::KERN_BOOTTIME];
        // SAFETY: an all-zero `timeval` is a valid value (two integers).
        let mut tv: libc::timeval = unsafe { std::mem::zeroed() };
        let mut size = std::mem::size_of::<libc::timeval>();
        // SAFETY: `mib` names two ints as `sysctl` expects, `tv` is a writable
        // `timeval` and `size` is its exact size; no new value is passed.
        let r = unsafe { libc::sysctl(mib.as_mut_ptr(), 2, std::ptr::addr_of_mut!(tv).cast(), &mut size, std::ptr::null_mut(), 0) };
        (r == 0).then(|| tv.tv_sec * 1000 + i64::from(tv.tv_usec) / 1000)
    }
    #[cfg(target_os = "linux")]
    {
        let up: f64 = std::fs::read_to_string("/proc/uptime").ok()?.split_whitespace().next()?.parse().ok()?;
        // Truncation is fine: millisecond precision of a boot time.
        #[allow(clippy::cast_possible_truncation)]
        Some(super::model::now_ms() - (up * 1000.0) as i64)
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        None
    }
}

/// Markers left by sessions that are gone: not ours and `is_alive(pid)` false.
/// They are removed as they are returned. A marker whose process is still alive
/// belongs to another running Astral (a second dev build) and is left alone,
/// unless it is older than `boot_ms` (a reboot, not a crash: dropped silently).
pub fn take_abnormal(app_dir: &Path, own_session: &str, boot_ms: Option<i64>, is_alive: impl Fn(u32) -> bool) -> Vec<Marker> {
    let Ok(rd) = std::fs::read_dir(running_dir(app_dir)) else { return Vec::new() };
    let mut out = Vec::new();
    for e in rd.flatten() {
        let path = e.path();
        if path.extension().and_then(|x| x.to_str()) != Some("json") {
            continue;
        }
        let Some(m) = std::fs::read(&path).ok().and_then(|b| serde_json::from_slice::<Marker>(&b).ok()) else {
            let _ = std::fs::remove_file(&path);
            continue;
        };
        if m.session_id == own_session {
            continue;
        }
        if boot_ms.is_some_and(|b| m.started_ms > 0 && m.started_ms < b) {
            let _ = std::fs::remove_file(&path);
            continue;
        }
        if is_alive(m.pid) {
            continue;
        }
        let _ = std::fs::remove_file(&path);
        out.push(m);
    }
    out.sort_by(|a, b| a.started_at.cmp(&b.started_at));
    out
}

/// Whether a process exists (signal 0). `false` where we cannot tell.
#[must_use]
pub fn process_alive(pid: u32) -> bool {
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    {
        let Ok(pid) = libc::pid_t::try_from(pid) else { return false };
        // SAFETY: `kill` with signal 0 sends nothing; it only reports whether
        // the pid exists. It takes plain integers and touches no memory.
        let r = unsafe { libc::kill(pid, 0) };
        r == 0 || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM)
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        let _ = pid;
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::reports::model::{Event, Kind};

    fn report(msg: &str) -> Report {
        Report::new(Kind::Crash, msg, vec![Event { ts: "2026-11-18T10:00:00Z".into(), level: "ERROR".into(), target: "t".into(), message: msg.into() }], None, None).finalize()
    }

    #[test]
    fn consent_defaults_to_ask_persists_and_survives_garbage() {
        let d = tempfile::tempdir().unwrap();
        assert_eq!(load_consent(d.path()), Consent::Ask);
        for c in [Consent::Auto, Consent::Never, Consent::Ask] {
            save_consent(d.path(), c).unwrap();
            assert_eq!(load_consent(d.path()), c);
        }
        save_consent(d.path(), Consent::Auto).unwrap();
        assert!(std::fs::read_to_string(consent_path(d.path())).unwrap().contains("\"errorReports\": \"auto\""));
        std::fs::write(consent_path(d.path()), "{nope").unwrap();
        assert_eq!(load_consent(d.path()), Consent::Ask);
        std::fs::write(consent_path(d.path()), r#"{"errorReports":"sometimes"}"#).unwrap();
        assert_eq!(load_consent(d.path()), Consent::Ask);
    }

    #[test]
    fn pending_reports_round_trip_and_are_capped_at_twenty() {
        let d = tempfile::tempdir().unwrap();
        let mut first = String::new();
        for i in 0..25 {
            let id = write_pending(d.path(), &report(&format!("boom {i}"))).unwrap();
            if i == 0 {
                first = id;
            }
            // Distinct mtimes so "oldest" is defined on a fast file system.
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        let all = list(d.path());
        assert_eq!(all.len(), MAX_PENDING);
        assert!(all.iter().all(|p| p.id != first), "the oldest went first");
        assert_eq!(read(d.path(), &all[0].id).unwrap(), all[0].report);
        assert_eq!(delete_all(d.path()), MAX_PENDING);
        assert!(list(d.path()).is_empty());
    }

    #[test]
    fn ids_cannot_escape_the_folder_and_corrupt_files_are_dropped() {
        let d = tempfile::tempdir().unwrap();
        assert!(read(d.path(), "../../etc/passwd").is_err());
        assert!(delete(d.path(), "..").is_err());
        let id = write_pending(d.path(), &report("x")).unwrap();
        std::fs::write(pending_dir(d.path()).join(format!("{id}.json")), "not json").unwrap();
        assert!(list(d.path()).is_empty());
        assert!(!pending_dir(d.path()).join(format!("{id}.json")).exists());
    }

    #[test]
    fn a_note_is_attached_redacted_and_the_fingerprint_lookup_works() {
        let d = tempfile::tempdir().unwrap();
        let r = report("same fault");
        let id = write_pending(d.path(), &r).unwrap();
        assert!(has_fingerprint(d.path(), &r.fingerprint));
        assert!(!has_fingerprint(d.path(), "nope"));
        let r2 = set_note(d.path(), &id, Some("mail me at a@b.io".into())).unwrap();
        assert_eq!(r2.note.as_deref(), Some("mail me at [email]"));
        assert_eq!(read(d.path(), &id).unwrap().note.as_deref(), Some("mail me at [email]"));
    }

    #[test]
    fn a_leftover_marker_is_an_abnormal_exit_and_a_clean_exit_leaves_none() {
        let d = tempfile::tempdir().unwrap();
        // Previous session died (pid 1111 gone).
        mark_running(d.path(), "aaaa-1111", 1111).unwrap();
        // Another instance still running (pid 2222 alive).
        mark_running(d.path(), "bbbb-2222", 2222).unwrap();
        // A previous session that exited cleanly.
        mark_running(d.path(), "cccc-3333", 3333).unwrap();
        clear_running(d.path(), "cccc-3333");
        // Ours.
        mark_running(d.path(), "dddd-4444", 4444).unwrap();
        let found = take_abnormal(d.path(), "dddd-4444", None, |pid| pid == 2222 || pid == 4444);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].session_id, "aaaa-1111");
        // Taken once: not reported again on the next launch.
        assert!(take_abnormal(d.path(), "dddd-4444", None, |pid| pid == 2222 || pid == 4444).is_empty());
        assert!(take_abnormal(d.path(), "eeee", None, |_| false).iter().all(|m| m.session_id != "cccc-3333"));
    }

    #[test]
    fn a_marker_older_than_the_last_boot_is_dropped_not_reported() {
        let d = tempfile::tempdir().unwrap();
        mark_running(d.path(), "aaaa-0001", 4242).unwrap();
        let now = super::super::model::now_ms();
        // Booted after the marker was written: the pid may have been recycled, so it is ignored either way.
        assert!(take_abnormal(d.path(), "own", Some(now + 10_000), |_| true).is_empty());
        assert!(take_abnormal(d.path(), "own", None, |_| false).is_empty(), "and the marker is gone");
    }

    #[test]
    fn the_boot_time_is_in_the_past() {
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        {
            let b = boot_time_ms().expect("boot time");
            assert!(b > 0 && b < super::super::model::now_ms());
        }
    }

    #[test]
    fn a_report_under_review_is_invisible_to_listings_until_promoted_and_dies_at_launch() {
        let d = tempfile::tempdir().unwrap();
        let id = write_manual(d.path(), &report("my own words")).unwrap();
        assert!(list(d.path()).is_empty() && delete_all(d.path()) == 0 && !has_fingerprint(d.path(), &report("my own words").fingerprint));
        assert!(exists(d.path(), &id) && read(d.path(), &id).is_ok());
        let r = set_note(d.path(), &id, Some("hello".into())).unwrap();
        assert_eq!(r.note.as_deref(), Some("hello"));
        assert!(list(d.path()).is_empty(), "a note edit must not copy it into pending");
        promote_manual(d.path(), &id);
        assert_eq!(list(d.path()).len(), 1);
        let id2 = write_manual(d.path(), &report("another")).unwrap();
        delete_manual_all(d.path());
        assert!(!exists(d.path(), &id2) && exists(d.path(), &id));
        delete(d.path(), &id).unwrap();
        assert!(!exists(d.path(), &id));
    }

    #[test]
    fn our_own_process_is_alive() {
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        assert!(process_alive(std::process::id()));
    }
}

// ── "The gateway does not have the route yet" ───────────────────────────────

fn blocked_path(app_dir: &Path) -> PathBuf {
    reports_dir(app_dir).join("blocked-version")
}

/// A 404 on `/v1/reports` means this gateway predates the feature: stop trying
/// until the app is a different version.
///
/// # Errors
///
/// When the marker cannot be written.
pub fn block_until_next_version(app_dir: &Path, version: &str) -> Result<(), String> {
    create_dir(&reports_dir(app_dir)).map_err(|e| e.to_string())?;
    write_private(&blocked_path(app_dir), version.as_bytes()).map_err(|e| e.to_string())
}

/// Is sending stopped for this app version? A marker from another version is removed.
#[must_use]
pub fn is_blocked(app_dir: &Path, version: &str) -> bool {
    match std::fs::read_to_string(blocked_path(app_dir)) {
        Ok(v) if v.trim() == version => true,
        Ok(_) => {
            let _ = std::fs::remove_file(blocked_path(app_dir));
            false
        }
        Err(_) => false,
    }
}

#[cfg(test)]
mod blocked_tests {
    use super::*;

    #[test]
    fn a_404_blocks_sending_until_the_version_changes() {
        let d = tempfile::tempdir().unwrap();
        assert!(!is_blocked(d.path(), "0.2.7"));
        block_until_next_version(d.path(), "0.2.7").unwrap();
        assert!(is_blocked(d.path(), "0.2.7"));
        assert!(!is_blocked(d.path(), "0.2.8"));
        assert!(!is_blocked(d.path(), "0.2.7"), "the stale marker was removed");
    }
}
