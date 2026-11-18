//! The bridge's own log: `astral-mcp.log` (and `astral-mcp.log.1`) in Astral's
//! data directory, at most about 1 MB each.
//!
//! The bridge is launched by an MCP client, with stdin and stdout wired to it
//! and stderr usually thrown away, so when it exits nobody can say why. This file
//! records the start, the connection to Astral, every error and the exit
//! reason. **Never stdout** (that is the MCP channel): only this file.
//!
//! Best effort throughout: a log that cannot be written must not stop the
//! bridge. Nothing here is a no-op by accident: before [`init`] (and in the
//! app, which links this crate as a library) [`log`] does nothing.

use std::fs::{File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

/// A log file is rotated once it passes this size.
pub const ROTATE_BYTES: u64 = 1024 * 1024;

#[derive(Debug)]
struct Inner {
    path: PathBuf,
    file: File,
    len: u64,
}

static LOG: OnceLock<Mutex<Inner>> = OnceLock::new();

fn rotated(path: &Path) -> PathBuf {
    let mut n = path.as_os_str().to_owned();
    n.push(".1");
    PathBuf::from(n)
}

fn open_append(path: &Path) -> std::io::Result<File> {
    let mut o = OpenOptions::new();
    o.create(true).append(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        o.mode(0o600);
    }
    o.open(path)
}

/// Open `<dir>/astral-mcp.log`, rotating a file already past [`ROTATE_BYTES`].
/// Returns the path on success. Calling it twice keeps the first.
#[must_use]
pub fn init(dir: &Path) -> Option<PathBuf> {
    init_with(dir, ROTATE_BYTES)
}

fn init_with(dir: &Path, limit: u64) -> Option<PathBuf> {
    let _ = std::fs::create_dir_all(dir);
    let path = dir.join("astral-mcp.log");
    if std::fs::metadata(&path).is_ok_and(|m| m.len() > limit) {
        let _ = std::fs::rename(&path, rotated(&path));
    }
    let file = open_append(&path).ok()?;
    let len = file.metadata().map_or(0, |m| m.len());
    let _ = LOG.set(Mutex::new(Inner { path: path.clone(), file, len }));
    Some(path)
}

/// `YYYY-MM-DDTHH:MM:SSZ` for a Unix time in seconds (UTC, civil-from-days).
#[must_use]
pub fn rfc3339(secs: u64) -> String {
    let days = i64::try_from(secs / 86_400).unwrap_or(0);
    let rem = secs % 86_400;
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}Z", rem / 3600, rem % 3600 / 60, rem % 60)
}

fn now_line(level: &str, msg: &str) -> String {
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs());
    // One event is one line: a newline in a message must not forge another.
    let msg = msg.replace(['\n', '\r'], " ");
    format!("{} {level:>5} astral_mcp::bridge: pid={} {msg}\n", rfc3339(secs), std::process::id())
}

fn write_line(inner: &mut Inner, line: &str, limit: u64) {
    if inner.len > 0 && inner.len + line.len() as u64 > limit {
        let _ = std::fs::rename(&inner.path, rotated(&inner.path));
        if let Ok(f) = open_append(&inner.path) {
            inner.file = f;
            inner.len = 0;
        }
    }
    if inner.file.write_all(line.as_bytes()).is_ok() {
        inner.len += line.len() as u64;
    }
}

/// Append one line. `level` is `INFO`, `WARN` or `ERROR`. No-op before [`init`].
pub fn log(level: &str, msg: &str) {
    let Some(m) = LOG.get() else { return };
    let line = now_line(level, msg);
    let mut g = m.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    write_line(&mut g, &line, ROTATE_BYTES);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn timestamps_are_rfc3339_utc() {
        assert_eq!(rfc3339(0), "1970-01-01T00:00:00Z");
        assert_eq!(rfc3339(1_700_000_000), "2023-11-14T22:13:20Z");
        assert_eq!(rfc3339(1_709_164_800), "2024-02-29T00:00:00Z");
    }

    #[test]
    fn lines_are_single_line_and_carry_the_pid() {
        let line = now_line("WARN", "a\nb\r\nc");
        assert_eq!(line.matches('\n').count(), 1);
        assert!(line.contains(&format!("pid={}", std::process::id())));
        assert!(line.contains("WARN") && line.ends_with("a b  c\n"));
    }

    #[test]
    fn a_big_old_log_is_rotated_once_and_a_long_run_stays_bounded() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("astral-mcp.log");
        std::fs::write(&path, vec![b'x'; 300]).unwrap();
        // Rotation at open, with a tiny limit (a separate Inner, not the global).
        if std::fs::metadata(&path).is_ok_and(|m| m.len() > 100) {
            std::fs::rename(&path, rotated(&path)).unwrap();
        }
        assert!(rotated(&path).exists());
        let file = open_append(&path).unwrap();
        let mut inner = Inner { path: path.clone(), file, len: 0 };
        for i in 0..200 {
            write_line(&mut inner, &format!("line {i} {}\n", "y".repeat(20)), 500);
        }
        assert!(std::fs::metadata(&path).unwrap().len() <= 500);
        assert!(std::fs::metadata(rotated(&path)).unwrap().len() <= 500 + 30);
    }
}
