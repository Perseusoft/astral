//! Browsers a crashed service left behind.
//!
//! A browser runs in its own process group so that ending a run ends all of its
//! helpers; `kill -9` of the service skips that cleanup. So the service writes
//! each browser it starts to `astrald-browsers` in the dev directory (pid,
//! process start time, profile folder) and removes it when the browser is
//! closed. A service that starts **after a crash** (its previous state still
//! said `running`) ends the groups still listed; after a clean exit the list is
//! only discarded. A pid is signalled only when all of these still hold, so a
//! pid reused by another program is left alone:
//!
//! * the process started at the recorded time (`ps -o lstart`),
//! * its command line is a headless browser on a DevTools pipe or port, or
//!   Lightpanda,
//! * for Chrome, its `--user-data-dir` is the recorded throwaway profile.
//!
//! The profile folder a killed Chrome leaves is then removed, if it is one of
//! ours in the temporary folder.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

static FILE: Mutex<()> = Mutex::new(());

/// `astrald-browsers` in the dev directory.
#[must_use]
pub fn path(dir: &Path) -> PathBuf {
    dir.join("astrald-browsers")
}

/// One browser the service started.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Entry {
    pub pid: u32,
    /// The process's start time as `ps -o lstart` prints it.
    pub started: String,
    /// Chrome's `--user-data-dir`; `None` for Lightpanda.
    pub profile: Option<PathBuf>,
}

impl Entry {
    fn line(&self) -> String {
        let profile = self.profile.as_ref().map_or_else(|| "-".to_owned(), |p| p.display().to_string());
        format!("{}\t{}\t{}", self.pid, self.started, profile)
    }

    fn parse(line: &str) -> Option<Self> {
        let mut parts = line.splitn(3, '\t');
        let pid = parts.next()?.trim().parse().ok()?;
        // A line from an older service (a bare pid) has no start time: never signalled.
        let started = parts.next()?.trim().to_owned();
        let profile = match parts.next()?.trim() {
            "-" | "" => None,
            p => Some(PathBuf::from(p)),
        };
        Some(Self { pid, started, profile })
    }
}

fn read(dir: &Path) -> Vec<Entry> {
    std::fs::read_to_string(path(dir)).map(|s| s.lines().filter_map(Entry::parse).collect()).unwrap_or_default()
}

fn write(dir: &Path, entries: &[Entry]) {
    if entries.is_empty() {
        let _ = std::fs::remove_file(path(dir));
    } else {
        let body = entries.iter().map(Entry::line).collect::<Vec<_>>().join("\n") + "\n";
        let _ = std::fs::write(path(dir), body);
    }
}

/// A browser was started (`profile`: its `--user-data-dir`, `None` for Lightpanda).
pub fn record(dir: &Path, pid: u32, profile: Option<&Path>) {
    let started = started_at(pid).unwrap_or_default();
    let _g = FILE.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let mut v = read(dir);
    v.push(Entry { pid, started, profile: profile.map(Path::to_path_buf) });
    write(dir, &v);
}

/// A browser was closed.
pub fn forget(dir: &Path, pid: u32) {
    let _g = FILE.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let v: Vec<Entry> = read(dir).into_iter().filter(|e| e.pid != pid).collect();
    write(dir, &v);
}

/// Is `command` (a process's command line) a browser this service starts?
#[must_use]
pub fn is_ours(command: &str) -> bool {
    (command.contains("--headless") && (command.contains("--remote-debugging-pipe") || command.contains("--remote-debugging-port=0"))) || command.contains("lightpanda")
}

/// Is the process now at `entry.pid` (with this command line and start time)
/// the browser that was recorded?
#[must_use]
pub fn matches(entry: &Entry, command: &str, started: &str) -> bool {
    if entry.started.is_empty() || entry.started != started || !is_ours(command) {
        return false;
    }
    match &entry.profile {
        Some(p) => command.contains(&format!("--user-data-dir={}", p.display())),
        None => command.contains("lightpanda"),
    }
}

/// At every start, whatever the state file said (a crash loop that gave up
/// writes `running: false`, and Restart deletes the state): end the browsers a
/// previous process left. Safe on a clean exit too, as the list is then empty
/// and an entry is only signalled when its pid, start time and profile match.
#[must_use]
pub fn on_start(dir: &Path) -> Vec<u32> {
    let reaped = reap(dir);
    if !reaped.is_empty() {
        eprintln!("astrald: ended {} browser(s) left by an earlier run", reaped.len());
    }
    reaped
}

/// End the browsers a previous service left. Returns the pids that were
/// signalled. The list is cleared either way.
pub fn reap(dir: &Path) -> Vec<u32> {
    let _g = FILE.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let mut done = Vec::new();
    for e in read(dir) {
        let (Some(cmd), Some(started)) = (command_of(e.pid), started_at(e.pid)) else { continue };
        if matches(&e, &cmd, &started) && kill_group(e.pid) {
            done.push(e.pid);
            if let Some(p) = &e.profile {
                remove_profile(p);
            }
        }
    }
    write(dir, &[]);
    done
}

/// Forget the list without signalling anything (the previous run exited cleanly).
pub fn discard(dir: &Path) {
    let _g = FILE.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    write(dir, &[]);
}

/// Remove a killed Chrome's profile, only if it is one of ours: directly in the
/// temporary folder, named with astral-test's prefix.
fn remove_profile(p: &Path) {
    let ours = p.file_name().is_some_and(|n| n.to_string_lossy().starts_with(astral_test::engine::launch::PROFILE_PREFIX))
        && p.parent().and_then(|d| d.canonicalize().ok()).zip(std::env::temp_dir().canonicalize().ok()).is_some_and(|(a, b)| a == b);
    if ours {
        let _ = std::fs::remove_dir_all(p);
    }
}

#[cfg(unix)]
fn ps(pid: u32, field: &str) -> Option<String> {
    // `-ww`: never cut the line (the profile folder is near its end).
    let out = std::process::Command::new("ps").args(["-ww", "-o", field, "-p", &pid.to_string()]).output().ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).trim().to_owned()).filter(|c| !c.is_empty())
}

#[cfg(unix)]
fn command_of(pid: u32) -> Option<String> {
    ps(pid, "command=")
}

/// When process `pid` started, as `ps -o lstart` prints it.
#[cfg(unix)]
fn started_at(pid: u32) -> Option<String> {
    ps(pid, "lstart=")
}

#[cfg(not(unix))]
fn command_of(_pid: u32) -> Option<String> {
    // Not on Windows: a browser there is not in a group of its own to end.
    None
}

#[cfg(not(unix))]
fn started_at(_pid: u32) -> Option<String> {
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

    fn entry(pid: u32, started: &str, profile: Option<&str>) -> Entry {
        Entry { pid, started: started.into(), profile: profile.map(PathBuf::from) }
    }

    #[test]
    fn the_list_follows_starts_and_closes() {
        let tmp = tempfile::tempdir().unwrap();
        write(tmp.path(), &[entry(11, "Mon Dec  1 10:00:00 2026", Some("/t/astral-test-chrome-a")), entry(12, "x", None)]);
        assert_eq!(read(tmp.path()), vec![entry(11, "Mon Dec  1 10:00:00 2026", Some("/t/astral-test-chrome-a")), entry(12, "x", None)]);
        forget(tmp.path(), 11);
        assert_eq!(read(tmp.path()).len(), 1);
        forget(tmp.path(), 12);
        assert!(!path(tmp.path()).exists());
        // An older service's bare pid has no start time: never matched.
        std::fs::write(path(tmp.path()), "42\n").unwrap();
        assert!(read(tmp.path()).is_empty());
        discard(tmp.path());
        assert!(!path(tmp.path()).exists());
    }

    #[test]
    fn only_our_browsers_are_recognised() {
        assert!(is_ours("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome --remote-debugging-pipe --headless=new --user-data-dir=/x"));
        assert!(is_ours("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome --headless=new --remote-debugging-port=0 --user-data-dir=/x"));
        assert!(is_ours("/usr/local/bin/lightpanda serve --host 127.0.0.1"));
        assert!(!is_ours("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"));
        assert!(!is_ours("/usr/bin/vim notes.txt"));
    }

    /// Security L4: pid, start time and profile must all match.
    #[test]
    fn a_browser_matches_only_with_its_start_time_and_profile() {
        let chrome = "/opt/chrome --remote-debugging-pipe --headless=new --user-data-dir=/tmp/astral-test-chrome-AB about:blank";
        let e = entry(50, "Mon Dec  1 10:00:00 2026", Some("/tmp/astral-test-chrome-AB"));
        assert!(matches(&e, chrome, "Mon Dec  1 10:00:00 2026"));
        assert!(!matches(&e, chrome, "Mon Dec  1 10:00:01 2026"), "the pid was reused by a later process");
        assert!(!matches(&e, &chrome.replace("-AB", "-CD"), "Mon Dec  1 10:00:00 2026"), "another profile: someone else's browser");
        assert!(!matches(&entry(50, "", Some("/tmp/astral-test-chrome-AB")), chrome, ""), "no recorded start time");
        let lp = entry(51, "t", None);
        assert!(matches(&lp, "/usr/local/bin/lightpanda serve --host 127.0.0.1", "t"));
        assert!(!matches(&lp, chrome, "t"), "a Lightpanda entry never matches a Chrome");
    }

    #[cfg(unix)]
    fn spawn_fake(profile: &str) -> std::process::Child {
        use std::os::unix::process::CommandExt;
        // `; :` keeps the shell (and so these arguments) as the process.
        std::process::Command::new("sh").args(["-c", "sleep 30; :", "--headless", "--remote-debugging-pipe", &format!("--user-data-dir={profile}")]).process_group(0).spawn().unwrap()
    }

    /// A crash loop that gave up leaves `running: false`, and Restart deletes the
    /// state: the browsers it left are still ended at the next start.
    #[cfg(unix)]
    #[test]
    fn browsers_left_by_a_crash_loop_are_reaped_whatever_the_state_says() {
        let tmp = tempfile::tempdir().unwrap();
        let give_up = astral_mcp::daemon::State { running: false, gave_up: true, ..Default::default() };
        astral_mcp::daemon::write_state(tmp.path(), &give_up).unwrap();
        let mut b = spawn_fake("/tmp/astral-test-chrome-loop");
        record(tmp.path(), b.id(), Some(Path::new("/tmp/astral-test-chrome-loop")));
        assert_eq!(on_start(tmp.path()), vec![b.id()]);
        assert!(!b.wait().unwrap().success(), "killed");
        // After Restart (no state at all) too.
        let _ = std::fs::remove_file(astral_mcp::daemon::state_path(tmp.path()));
        let mut c = spawn_fake("/tmp/astral-test-chrome-loop2");
        record(tmp.path(), c.id(), Some(Path::new("/tmp/astral-test-chrome-loop2")));
        assert_eq!(on_start(tmp.path()), vec![c.id()]);
        assert!(!c.wait().unwrap().success());
    }

    #[cfg(unix)]
    #[test]
    fn a_recorded_browser_is_ended_and_a_reused_or_foreign_pid_is_not() {
        let tmp = tempfile::tempdir().unwrap();
        // This test process is not a browser: listed, but left alone.
        record(tmp.path(), std::process::id(), None);
        assert!(reap(tmp.path()).is_empty());
        assert!(!path(tmp.path()).exists(), "the list is cleared either way");

        // A "browser" recorded with another profile: left alone.
        let mut other = spawn_fake("/tmp/astral-test-chrome-other");
        record(tmp.path(), other.id(), Some(Path::new("/tmp/astral-test-chrome-mine")));
        assert!(reap(tmp.path()).is_empty());
        assert!(other.try_wait().unwrap().is_none(), "still running");

        // Recorded with the wrong start time (a reused pid): left alone.
        write(tmp.path(), &[entry(other.id(), "Thu Jan  1 00:00:00 1970", Some("/tmp/astral-test-chrome-other"))]);
        assert!(reap(tmp.path()).is_empty());
        assert!(other.try_wait().unwrap().is_none(), "still running");

        // Recorded as it is: ended.
        record(tmp.path(), other.id(), Some(Path::new("/tmp/astral-test-chrome-other")));
        assert_eq!(reap(tmp.path()), vec![other.id()]);
        let status = other.wait().unwrap();
        assert!(!status.success(), "killed");
    }
}
