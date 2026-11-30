//! Browsers a crashed service left behind.
//!
//! A browser runs in its own process group so that ending a run ends all of its
//! helpers; `kill -9` of the service skips that cleanup. So the service writes
//! each browser's pid to `astrald-browsers` in the dev directory when it starts
//! one and removes it when the browser is closed, and a service that starts
//! after a crash ends the groups still listed. A pid is only signalled when
//! its command line is still one of ours (a headless browser on a DevTools
//! port, or Lightpanda), so a pid reused by another program is left alone.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

static FILE: Mutex<()> = Mutex::new(());

/// `astrald-browsers` in the dev directory.
#[must_use]
pub fn path(dir: &Path) -> PathBuf {
    dir.join("astrald-browsers")
}

fn read(dir: &Path) -> Vec<u32> {
    std::fs::read_to_string(path(dir)).map(|s| s.lines().filter_map(|l| l.trim().parse().ok()).collect()).unwrap_or_default()
}

fn write(dir: &Path, pids: &[u32]) {
    if pids.is_empty() {
        let _ = std::fs::remove_file(path(dir));
    } else {
        let body = pids.iter().map(u32::to_string).collect::<Vec<_>>().join("\n") + "\n";
        let _ = std::fs::write(path(dir), body);
    }
}

/// A browser was started.
pub fn record(dir: &Path, pid: u32) {
    let _g = FILE.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let mut v = read(dir);
    v.push(pid);
    write(dir, &v);
}

/// A browser was closed.
pub fn forget(dir: &Path, pid: u32) {
    let _g = FILE.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let v: Vec<u32> = read(dir).into_iter().filter(|p| *p != pid).collect();
    write(dir, &v);
}

/// Is `command` (a process's command line) a browser this service starts?
#[must_use]
pub fn is_ours(command: &str) -> bool {
    (command.contains("--headless") && command.contains("--remote-debugging-port=0")) || command.contains("lightpanda")
}

/// End the browsers a crashed service left (called at start, after a crash).
/// Returns the pids that were signalled.
pub fn reap(dir: &Path) -> Vec<u32> {
    let _g = FILE.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let mut done = Vec::new();
    for pid in read(dir) {
        if command_of(pid).is_some_and(|c| is_ours(&c)) && kill_group(pid) {
            done.push(pid);
        }
    }
    write(dir, &[]);
    done
}

#[cfg(unix)]
fn command_of(pid: u32) -> Option<String> {
    let out = std::process::Command::new("ps").args(["-o", "command=", "-p", &pid.to_string()]).output().ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).trim().to_owned()).filter(|c| !c.is_empty())
}

#[cfg(not(unix))]
fn command_of(_pid: u32) -> Option<String> {
    // Not on Windows: a browser there is not in a group of its own to end.
    None
}

#[cfg(unix)]
fn kill_group(pid: u32) -> bool {
    let Ok(p) = i32::try_from(pid) else { return false };
    if p <= 1 {
        return false;
    }
    // SAFETY: kill(2) with a negative pid signals the process group the browser
    // leads (it was spawned with `process_group(0)`, so its pgid is its pid);
    // it touches no memory of ours.
    unsafe { libc::kill(-p, libc::SIGKILL) == 0 }
}

#[cfg(not(unix))]
fn kill_group(_pid: u32) -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_list_follows_starts_and_closes() {
        let tmp = tempfile::tempdir().unwrap();
        record(tmp.path(), 11);
        record(tmp.path(), 12);
        assert_eq!(read(tmp.path()), vec![11, 12]);
        forget(tmp.path(), 11);
        assert_eq!(read(tmp.path()), vec![12]);
        forget(tmp.path(), 12);
        assert!(!path(tmp.path()).exists());
    }

    #[test]
    fn only_our_browsers_are_recognised() {
        assert!(is_ours("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome --headless=new --remote-debugging-port=0 --user-data-dir=/x"));
        assert!(is_ours("/usr/local/bin/lightpanda serve --host 127.0.0.1"));
        assert!(!is_ours("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"));
        assert!(!is_ours("/usr/bin/vim notes.txt"));
    }

    #[cfg(unix)]
    #[test]
    fn a_reused_pid_is_not_signalled() {
        let tmp = tempfile::tempdir().unwrap();
        // This test process is not a browser: listed, but left alone.
        record(tmp.path(), std::process::id());
        assert!(reap(tmp.path()).is_empty());
        assert!(!path(tmp.path()).exists(), "the list is cleared either way");
    }
}
