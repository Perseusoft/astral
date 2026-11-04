//! Append-only log of plugin actions (§4.2): who did what, never arguments
//! or content.
//!
//! One JSON line per action, in the same spirit (and with the same field
//! names) as `astral_mcp::audit`: `ts`, `tool` (`plugin:<id>:<action>`), `via`
//! (`ui`, `chat`, `mcp:<client>`), `ok`, `error` (a code, never a message —
//! plugin messages are plugin-written text). Plus `plugin`, so one plugin's
//! activity can be read back. Not shared with `astral-mcp` for the reason
//! given in [`crate::untrusted`].

use serde::{Deserialize, Serialize};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

/// The most lines [`AuditLog::read`] returns.
pub const MAX_READ: usize = 500;
/// How much of the file's tail is read back.
const TAIL_BYTES: u64 = 1024 * 1024;

/// One audit line.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditLine {
    /// Epoch milliseconds.
    pub ts: i64,
    /// Plugin id.
    pub plugin: String,
    /// `plugin:<id>:<action>`.
    pub tool: String,
    /// Who asked: `ui`, `chat`, `mcp:<client>`, `astral` (pairing, revoke).
    pub via: String,
    /// Whether it succeeded.
    pub ok: bool,
    /// Error code when it failed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// The log file.
#[derive(Debug, Clone)]
pub struct AuditLog {
    path: PathBuf,
}

impl AuditLog {
    /// A log at `path` (created on first write, `0600`).
    #[must_use]
    pub fn new(path: PathBuf) -> Self {
        Self { path }
    }

    /// The file.
    #[must_use]
    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Append one line. Failures are logged and swallowed: an audit line that
    /// cannot be written must not fail the action it describes.
    pub fn record(&self, line: &AuditLine) {
        let Ok(mut text) = serde_json::to_string(line) else { return };
        text.push('\n');
        if let Some(dir) = self.path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let mut opts = std::fs::OpenOptions::new();
        opts.create(true).append(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        match opts.open(&self.path) {
            Ok(mut f) => {
                if let Err(e) = f.write_all(text.as_bytes()) {
                    tracing::warn!(error = %e, "plugins: could not append to the audit log");
                }
            }
            Err(e) => tracing::warn!(error = %e, "plugins: could not open the audit log"),
        }
    }

    /// The newest `limit` lines for `plugin` (all plugins when `None`), newest
    /// first. Reads only the file's last megabyte.
    #[must_use]
    pub fn read(&self, plugin: Option<&str>, limit: usize) -> Vec<AuditLine> {
        let limit = limit.clamp(1, MAX_READ);
        let Ok(mut f) = std::fs::File::open(&self.path) else { return Vec::new() };
        let len = f.metadata().map_or(0, |m| m.len());
        let start = len.saturating_sub(TAIL_BYTES);
        if f.seek(SeekFrom::Start(start)).is_err() {
            return Vec::new();
        }
        let mut buf = Vec::new();
        if f.read_to_end(&mut buf).is_err() {
            return Vec::new();
        }
        let text = String::from_utf8_lossy(&buf);
        let mut lines = text.lines();
        if start > 0 {
            lines.next(); // the first line may be cut
        }
        let mut out: Vec<AuditLine> = lines
            .filter_map(|l| serde_json::from_str::<AuditLine>(l).ok())
            .filter(|l| plugin.is_none_or(|p| l.plugin == p))
            .collect();
        out.reverse();
        out.truncate(limit);
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn records_and_reads_back_per_plugin_newest_first() {
        let dir = tempfile::tempdir().unwrap();
        let log = AuditLog::new(dir.path().join("sub").join("audit.log"));
        for (i, p) in ["a", "b", "a"].iter().enumerate() {
            log.record(&AuditLine {
                ts: i64::try_from(i).unwrap(),
                plugin: (*p).into(),
                tool: format!("plugin:{p}:playback.control"),
                via: "ui".into(),
                ok: i != 2,
                error: (i == 2).then(|| "invalid_state".into()),
            });
        }
        let a = log.read(Some("a"), 10);
        assert_eq!(a.len(), 2);
        assert_eq!(a[0].ts, 2);
        assert_eq!(a[0].error.as_deref(), Some("invalid_state"));
        assert_eq!(log.read(None, 1).len(), 1);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(log.path()).unwrap().permissions().mode() & 0o777, 0o600);
        }
    }
}
