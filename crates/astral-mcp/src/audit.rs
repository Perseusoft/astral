//! Append-only audit log of agent tool calls.
//!
//! One JSON line per call: when, which session and client, which tool, which
//! tab, ok or the error. Never arguments, never page content, never URLs typed
//! by the agent — the log says *what was done*, not *what was seen*.

use std::io::Write;
use std::path::PathBuf;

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
}

#[derive(Debug, Clone)]
pub struct AuditLog {
    path: PathBuf,
}

impl AuditLog {
    #[must_use]
    pub fn new(path: PathBuf) -> Self {
        Self { path }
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
        let mut opts = std::fs::OpenOptions::new();
        opts.create(true).append(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        match opts.open(&self.path) {
            Ok(mut f) => {
                if let Err(e) = f.write_all(line.as_bytes()) {
                    tracing::warn!(error = %e, "devmcp: could not append to the audit log");
                }
            }
            Err(e) => tracing::warn!(error = %e, path = %self.path.display(), "devmcp: could not open the audit log"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn appends_one_line_per_call_without_content() {
        let dir = tempfile::tempdir().unwrap();
        let log = AuditLog::new(dir.path().join("audit.log"));
        for ok in [true, false] {
            log.record(&AuditRecord { ts: 1, session: 2, client: Some("claude-code"), tool: "click", tab_id: Some("p1"), ok, error: (!ok).then_some("stale ref"), via: ok.then_some("run_script:00ff") });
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
