//! Append-only audit log of agent tool calls.
//!
//! One JSON line per call: when, which session and client, which tool, which
//! tab, ok or the error. Never arguments, never page content, never URLs typed
//! by the agent — the log says *what was done*, not *what was seen*. The one
//! exception is `detail`, which a tool that writes files on the user's disk
//! (`guide_export`) fills with where it wrote and which files.

use std::fs::File;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde::Serialize;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditRecord<'a> {
    pub ts: i64,
    pub session: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub client: Option<&'a str>,
    pub tool: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tab_id: Option<&'a str>,
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<&'a str>,
    /// The tool call this one was made from, e.g. `run_script:3fa2c19b`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub via: Option<&'a str>,
    /// What a file-writing tool did: folder, overwrite, files created and replaced.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<&'a serde_json::Value>,
}

/// The log is rotated once it passes this size: the current file becomes
/// `<name>.1` (replacing the previous one) and a new one starts, so the log
/// holds at most about twice this.
pub const ROTATE_BYTES: u64 = 4 * 1024 * 1024;

/// The open file and how big it is.
#[derive(Debug)]
struct Open {
    file: File,
    len: u64,
}

#[derive(Debug, Clone)]
pub struct AuditLog {
    path: PathBuf,
    /// Opened on the first record and kept: one call is one `write`, not an
    /// open + write + close. Shared by clones.
    open: Arc<Mutex<Option<Open>>>,
    rotate_at: u64,
}

fn open_append(path: &Path) -> std::io::Result<Open> {
    let mut opts = std::fs::OpenOptions::new();
    opts.create(true).append(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let file = opts.open(path)?;
    let len = file.metadata().map_or(0, |m| m.len());
    Ok(Open { file, len })
}

impl AuditLog {
    #[must_use]
    pub fn new(path: PathBuf) -> Self {
        Self { path, open: Arc::new(Mutex::new(None)), rotate_at: ROTATE_BYTES }
    }

    /// As [`Self::new`], rotating at `bytes` (tests).
    #[must_use]
    pub fn with_rotation(path: PathBuf, bytes: u64) -> Self {
        Self { rotate_at: bytes.max(1), ..Self::new(path) }
    }

    /// `<path>.1`, where the previous log goes when it is rotated.
    #[must_use]
    pub fn rotated_path(&self) -> PathBuf {
        let mut n = self.path.clone().into_os_string();
        n.push(".1");
        PathBuf::from(n)
    }

    #[must_use]
    pub fn path(&self) -> &std::path::Path {
        &self.path
    }

    /// Append one record. Failures are logged and swallowed: an audit line
    /// that cannot be written must not fail the call it describes.
    pub fn record(&self, rec: &AuditRecord<'_>) {
        let Ok(mut line) = serde_json::to_string(rec) else { return };
        line.push('\n');
        let mut guard = self.open.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        // Rotate before writing when this line would pass the limit. A file
        // that already holds more than the limit when first opened rotates on
        // that first write too.
        if guard.is_none() {
            match open_append(&self.path) {
                Ok(o) => *guard = Some(o),
                Err(e) => {
                    tracing::warn!(error = %e, path = %self.path.display(), "devmcp: could not open the audit log");
                    return;
                }
            }
        }
        if guard.as_ref().is_some_and(|o| o.len > 0 && o.len + line.len() as u64 > self.rotate_at) {
            *guard = None;
            if let Err(e) = std::fs::rename(&self.path, self.rotated_path()) {
                tracing::warn!(error = %e, "devmcp: could not rotate the audit log");
            }
            match open_append(&self.path) {
                Ok(o) => *guard = Some(o),
                Err(e) => {
                    tracing::warn!(error = %e, path = %self.path.display(), "devmcp: could not open the audit log");
                    return;
                }
            }
        }
        let Some(o) = guard.as_mut() else { return };
        match o.file.write_all(line.as_bytes()) {
            Ok(()) => o.len += line.len() as u64,
            Err(e) => {
                tracing::warn!(error = %e, "devmcp: could not append to the audit log");
                // Open it again on the next record.
                *guard = None;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rec(n: u64) -> AuditRecord<'static> {
        AuditRecord { ts: 1, session: n, client: None, tool: "click", tab_id: None, ok: true, error: None, via: None, detail: None }
    }

    #[test]
    fn rotates_by_size_keeping_one_previous_file_and_shares_the_handle_between_clones() {
        let dir = tempfile::tempdir().unwrap();
        let log = AuditLog::with_rotation(dir.path().join("audit.log"), 300);
        for n in 0..40 {
            log.record(&rec(n));
        }
        let current = std::fs::read_to_string(log.path()).unwrap();
        let old = std::fs::read_to_string(log.rotated_path()).unwrap();
        assert!(current.len() <= 300 && old.len() <= 300, "{} {}", current.len(), old.len());
        // Nothing is half-written, and the newest line is in the current file.
        for l in current.lines().chain(old.lines()) {
            serde_json::from_str::<serde_json::Value>(l).unwrap();
        }
        assert!(current.lines().last().unwrap().contains("\"session\":39"));
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 2, "only audit.log and audit.log.1");
        let twin = log.clone();
        twin.record(&rec(99));
        assert!(std::fs::read_to_string(log.path()).unwrap().contains("\"session\":99"));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(log.rotated_path()).unwrap().permissions().mode() & 0o777, 0o600);
            assert_eq!(std::fs::metadata(log.path()).unwrap().permissions().mode() & 0o777, 0o600);
        }
    }

    #[test]
    fn appends_one_line_per_call_without_content() {
        let dir = tempfile::tempdir().unwrap();
        let log = AuditLog::new(dir.path().join("audit.log"));
        for ok in [true, false] {
            log.record(&AuditRecord { ts: 1, session: 2, client: Some("claude-code"), tool: "click", tab_id: Some("p1"), ok, error: (!ok).then_some("stale ref"), via: ok.then_some("run_script:00ff"), detail: None });
        }
        let text = std::fs::read_to_string(log.path()).unwrap();
        let lines: Vec<_> = text.lines().collect();
        assert_eq!(lines.len(), 2);
        let v: serde_json::Value = serde_json::from_str(lines[1]).unwrap();
        assert_eq!(v["tool"], "click");
        assert_eq!(v["ok"], false);
        assert_eq!(v["tabId"], "p1");
        assert!(v.get("via").is_none());
        let first: serde_json::Value = serde_json::from_str(lines[0]).unwrap();
        assert_eq!(first["via"], "run_script:00ff");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(log.path()).unwrap().permissions().mode() & 0o777, 0o600);
        }
    }
}
