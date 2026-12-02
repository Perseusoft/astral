//! `astrald`, the background service (#160): what the bridge, the app and the
//! service itself share.
//!
//! * [`HEADLESS_TOOLS`]: the tools the service answers while Astral is closed.
//! * [`route`]: where the bridge sends a request when the app is not connected.
//! * [`daemon_paths`]: the service's socket (named pipe on Windows), in the same
//!   dev directory and with the same token as the app's.
//! * The service's state file: crash accounting ([`account_start`]) and the
//!   status Settings → Developer shows ([`status`]).
//! * [`supervisor`]: installing it under launchd / systemd / Task Scheduler.
//! * [`client`]: the bridge's side of one call to the service.
//!
//! See `docs/Astral_Developer.md`, "Servicio en segundo plano `astrald`".

pub mod client;
pub mod supervisor;

use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::transport::DevPaths;

/// What the background service runs without the app: saved tests,
/// collections and their history. Nothing that needs a tab of the user's.
pub const HEADLESS_TOOLS: &[&str] = &["test_list", "test_get", "test_run", "collections_list", "collection_run", "test_runs_list", "test_run_get", "test_history"];

/// How `ranBy` names the service in a result.
pub const RAN_BY: &str = "background service";

/// No connection for this long: the service exits (code 0) and the supervisor's
/// socket starts it again on the next connection (on Windows, the bridge's
/// `schtasks /Run`, see `client::connect`). Every OS.
pub const IDLE_EXIT: Duration = Duration::from_mins(5);

/// This many unclean exits within [`CRASH_WINDOW`] and the service gives up.
pub const CRASH_LIMIT: usize = 5;
/// See [`CRASH_LIMIT`].
pub const CRASH_WINDOW: Duration = Duration::from_mins(5);

/// The service's binary name (next to `astral-mcp` in the installed app).
#[cfg(windows)]
pub const BINARY_NAME: &str = "astrald.exe";
/// The service's binary name (next to `astral-mcp` in the installed app).
#[cfg(not(windows))]
pub const BINARY_NAME: &str = "astrald";

/// Is `name` one of [`HEADLESS_TOOLS`]?
#[must_use]
pub fn is_headless_tool(name: &str) -> bool {
    HEADLESS_TOOLS.contains(&name)
}

/// Is this JSON-RPC request a `tools/call` of a [`HEADLESS_TOOLS`] tool?
#[must_use]
pub fn is_headless_call(request: &Value) -> bool {
    request.get("method").and_then(Value::as_str) == Some("tools/call") && request.pointer("/params/name").and_then(Value::as_str).is_some_and(is_headless_tool)
}

/// Where the bridge sends a request that needs more than the bridge itself.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Route {
    /// Developer mode is off: answer with how to enable it, open nothing.
    Refuse,
    /// Astral: forward to it, or open it and wait (#159).
    App,
    /// The background service.
    Background,
}

/// The decision table. `app_up`: Astral's socket answers. `headless`: the
/// request is a [`HEADLESS_TOOLS`] call. `background_up`: the service accepted
/// the connection and the token.
#[must_use]
#[allow(clippy::fn_params_excessive_bools)] // a decision table over four facts
pub fn route(developer_mode_on: bool, app_up: bool, headless: bool, background_up: bool) -> Route {
    if !developer_mode_on {
        Route::Refuse
    } else if app_up {
        Route::App
    } else if headless && background_up {
        Route::Background
    } else {
        Route::App
    }
}

/// The service's endpoint: `astrald.sock` in the dev directory, or on Windows a
/// named pipe derived from it. Token, epoch and directory are the app's.
#[must_use]
pub fn daemon_paths(dev: &DevPaths) -> DevPaths {
    let mut p = dev.clone();
    p.socket = socket_path(&dev.dir);
    p
}

/// See [`daemon_paths`].
#[must_use]
pub fn socket_path(dir: &Path) -> PathBuf {
    if cfg!(windows) {
        PathBuf::from(crate::transport::pipe_name_for(dir).replace("astral-dev-mcp-", "astral-astrald-"))
    } else {
        dir.join("astrald.sock")
    }
}

/// `astrald-state.json` in the dev directory.
#[must_use]
pub fn state_path(dir: &Path) -> PathBuf {
    dir.join("astrald-state.json")
}

/// `astrald-last-error` in the dev directory: the service's last fatal error.
#[must_use]
pub fn last_error_path(dir: &Path) -> PathBuf {
    dir.join("astrald-last-error")
}

/// What the service records about itself.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct State {
    /// The process now (or last) running.
    pub pid: u32,
    pub version: String,
    pub started_at: i64,
    /// Set at start, cleared on a clean exit: still set at the next start means
    /// the previous process crashed (or was killed).
    pub running: bool,
    /// When the recent unclean exits were noticed (ms since the epoch).
    pub crashes: Vec<i64>,
    /// [`CRASH_LIMIT`] was reached: the service stays down until Restart.
    pub gave_up: bool,
}

/// Read the state file; anything unreadable is no state.
#[must_use]
pub fn read_state(dir: &Path) -> Option<State> {
    let raw = std::fs::read(state_path(dir)).ok()?;
    if raw.len() > 64 * 1024 {
        return None;
    }
    serde_json::from_slice(&raw).ok()
}

/// Write the state file atomically.
///
/// # Errors
///
/// I/O errors.
pub fn write_state(dir: &Path, state: &State) -> std::io::Result<()> {
    let data = serde_json::to_vec_pretty(state).map_err(std::io::Error::other)?;
    write_atomic(&state_path(dir), ".astrald-state.tmp", &data)
}

/// Record the service's last fatal error (one line, at most 2 KB).
pub fn write_last_error(dir: &Path, message: &str) {
    let mut m: String = message.chars().map(|c| if c.is_control() { ' ' } else { c }).take(2000).collect();
    m.push('\n');
    let _ = write_atomic(&last_error_path(dir), ".astrald-last-error.tmp", m.as_bytes());
}

/// The last fatal error, if one was recorded.
#[must_use]
pub fn read_last_error(dir: &Path) -> Option<String> {
    let raw = std::fs::read_to_string(last_error_path(dir)).ok()?;
    let t: String = raw.trim().chars().take(2000).collect();
    (!t.is_empty()).then_some(t)
}

fn write_atomic(path: &Path, tmp_name: &str, data: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let tmp = path.with_file_name(tmp_name);
    let _ = std::fs::remove_file(&tmp);
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut opts, 0o600);
    let mut f = opts.open(&tmp)?;
    f.write_all(data)?;
    drop(f);
    std::fs::rename(&tmp, path).inspect_err(|_| {
        let _ = std::fs::remove_file(&tmp);
    })
}

/// What a starting service does with the state it found.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum StartDecision {
    /// Serve. The state to write now (running, this pid).
    Run(State),
    /// Too many crashes: write this state (gave up) and exit with code 0, so
    /// launchd's `KeepAlive {SuccessfulExit: false}` stops relaunching.
    GiveUp(State),
}

/// Crash accounting at start. `prev.running` still set means the previous
/// process never exited cleanly: one more crash. Crashes older than
/// [`CRASH_WINDOW`] are forgotten. A state that already gave up stays given up
/// (only Restart, which deletes the state, clears it).
#[must_use]
pub fn account_start(prev: Option<State>, now_ms: i64, pid: u32, version: &str) -> StartDecision {
    let window = i64::try_from(CRASH_WINDOW.as_millis()).unwrap_or(i64::MAX);
    let prev = prev.unwrap_or_default();
    let mut crashes: Vec<i64> = prev.crashes.into_iter().filter(|t| now_ms.saturating_sub(*t) < window).collect();
    if prev.running {
        crashes.push(now_ms);
    }
    let gave_up = prev.gave_up || crashes.len() >= CRASH_LIMIT;
    let state = State { pid, version: version.to_owned(), started_at: now_ms, running: !gave_up, crashes, gave_up };
    if gave_up {
        StartDecision::GiveUp(state)
    } else {
        StartDecision::Run(state)
    }
}

/// The state after a clean exit (idle, or asked to stop).
#[must_use]
pub fn clean_exit(mut state: State) -> State {
    state.running = false;
    state
}

/// What Settings → Developer shows about the service.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// The supervisor's unit is installed.
    pub installed: bool,
    /// `off` (not installed) | `running` | `idle` (stopped; starts when an
    /// agent needs it) | `crashed` (exited uncleanly; see `gaveUp`).
    pub state: &'static str,
    /// The service stopped after repeated crashes and waits for Restart.
    pub gave_up: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_error: Option<String>,
    /// The version of the process now (or last) running.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    /// That version is not this app's.
    pub version_mismatch: bool,
    /// Why the service is not installed when it should be (development build,
    /// binary missing, …).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

/// The status from the state file. `alive` says whether a pid still runs.
#[must_use]
pub fn status(dir: &Path, installed: bool, app_version: &str, alive: impl Fn(u32) -> bool) -> Status {
    let st = read_state(dir);
    let last_error = read_last_error(dir);
    let version = st.as_ref().map(|s| s.version.clone()).filter(|v| !v.is_empty());
    let (state, gave_up) = match &st {
        _ if !installed => ("off", false),
        Some(s) if s.gave_up => ("crashed", true),
        Some(s) if s.running && s.pid != 0 && alive(s.pid) => ("running", false),
        Some(s) if s.running => ("crashed", false),
        _ => ("idle", false),
    };
    Status {
        installed,
        state,
        gave_up,
        last_error: if state == "crashed" { last_error } else { None },
        version_mismatch: installed && state == "running" && version.as_deref().is_some_and(|v| v != app_version),
        version,
        note: None,
    }
}

/// Does process `pid` exist?
#[must_use]
pub fn pid_alive(pid: u32) -> bool {
    #[cfg(unix)]
    {
        let Ok(p) = i32::try_from(pid) else { return false };
        if p <= 0 {
            return false;
        }
        // SAFETY: kill(2) with signal 0 only checks that the process exists and
        // may be signalled; it sends nothing and touches no memory of ours.
        let r = unsafe { libc::kill(p, 0) };
        r == 0 || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM)
    }
    #[cfg(not(unix))]
    {
        // Not checked on Windows: a recorded `running` is taken as running.
        pid != 0
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn routing_decision_table() {
        // (dev mode, app up, headless tool, service up) -> route
        let table = [
            (false, false, false, false, Route::Refuse),
            (false, true, true, true, Route::Refuse),
            (true, true, true, true, Route::App),
            (true, true, false, true, Route::App),
            (true, false, true, true, Route::Background),
            (true, false, true, false, Route::App),
            (true, false, false, true, Route::App),
            (true, false, false, false, Route::App),
        ];
        for (dev, app, headless, bg, want) in table {
            assert_eq!(route(dev, app, headless, bg), want, "dev={dev} app={app} headless={headless} bg={bg}");
        }
    }

    #[test]
    fn only_the_listed_tools_are_headless_calls() {
        assert!(is_headless_call(&json!({"method":"tools/call","params":{"name":"test_run","arguments":{"id":"x"}}})));
        assert!(is_headless_call(&json!({"method":"tools/call","params":{"name":"collection_run"}})));
        assert!(!is_headless_call(&json!({"method":"tools/call","params":{"name":"click"}})));
        assert!(!is_headless_call(&json!({"method":"tools/call","params":{"name":"run_script"}})));
        assert!(!is_headless_call(&json!({"method":"tools/list"})));
        assert!(!is_headless_call(&json!({"method":"tools/call"})));
        assert_eq!(HEADLESS_TOOLS.len(), 8);
        for t in HEADLESS_TOOLS {
            assert!(crate::policy::CATALOG.iter().any(|s| s.name == *t), "{t} is not a tool of the catalogue");
        }
    }

    #[test]
    fn the_service_socket_sits_next_to_the_apps() {
        let dev = DevPaths::in_dir("/x/dev");
        let d = daemon_paths(&dev);
        assert_eq!(d.token, dev.token);
        assert_eq!(d.dir, dev.dir);
        assert_ne!(d.socket, dev.socket);
        if cfg!(windows) {
            assert!(d.socket.to_string_lossy().starts_with(r"\\.\pipe\astral-astrald-"));
        } else {
            assert_eq!(d.socket, PathBuf::from("/x/dev/astrald.sock"));
        }
    }

    #[test]
    fn crashes_are_counted_and_the_service_gives_up_at_the_limit() {
        let t0 = 1_000_000;
        // First start: nothing before.
        let StartDecision::Run(mut s) = account_start(None, t0, 10, "1.0") else { panic!("runs") };
        assert!(s.running && s.crashes.is_empty() && !s.gave_up);
        // A clean exit is not a crash.
        s = clean_exit(s);
        let StartDecision::Run(mut s) = account_start(Some(s), t0 + 1000, 11, "1.0") else { panic!("runs") };
        assert!(s.crashes.is_empty());
        // Four unclean exits in a row: still running.
        for i in 1..CRASH_LIMIT {
            match account_start(Some(s.clone()), t0 + 2000 + i64::try_from(i).unwrap() * 10_000, 20, "1.0") {
                StartDecision::Run(n) => s = n,
                StartDecision::GiveUp(_) => panic!("gave up too early at {i}"),
            }
        }
        assert_eq!(s.crashes.len(), CRASH_LIMIT - 1);
        // The fifth: gives up, and stays given up.
        let StartDecision::GiveUp(g) = account_start(Some(s), t0 + 60_000, 30, "1.0") else { panic!("gives up") };
        assert!(g.gave_up && !g.running);
        assert!(matches!(account_start(Some(g), t0 + 3_600_000, 31, "1.0"), StartDecision::GiveUp(_)));
    }

    #[test]
    fn old_crashes_are_forgotten() {
        let window = i64::try_from(CRASH_WINDOW.as_millis()).unwrap();
        let s = State { running: true, crashes: vec![0, 1, 2, 3], ..State::default() };
        let StartDecision::Run(n) = account_start(Some(s), window + 10, 1, "1") else { panic!("runs") };
        assert_eq!(n.crashes, vec![window + 10], "the four old ones expired, the new one counts");
    }

    #[test]
    fn status_reads_the_state_file() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        assert_eq!(status(d, false, "1", |_| true).state, "off");
        assert_eq!(status(d, true, "1", |_| true).state, "idle");

        write_state(d, &State { pid: 42, version: "1".into(), running: true, ..State::default() }).unwrap();
        let s = status(d, true, "1", |p| p == 42);
        assert_eq!((s.state, s.version_mismatch), ("running", false));
        assert!(status(d, true, "2", |p| p == 42).version_mismatch);

        write_last_error(d, "panicked at x\nsecond line");
        let s = status(d, true, "1", |_| false);
        assert_eq!(s.state, "crashed");
        assert!(!s.gave_up);
        assert_eq!(s.last_error.as_deref(), Some("panicked at x second line"));

        write_state(d, &State { gave_up: true, crashes: vec![1, 2, 3, 4, 5], ..State::default() }).unwrap();
        let s = status(d, true, "1", |_| false);
        assert_eq!((s.state, s.gave_up), ("crashed", true));
        assert!(s.last_error.is_some());

        write_state(d, &clean_exit(State { pid: 42, running: true, ..State::default() })).unwrap();
        let s = status(d, true, "1", |_| true);
        assert_eq!(s.state, "idle");
        assert_eq!(s.last_error, None, "an old error is not shown while the service is fine");
        let json = serde_json::to_value(&s).unwrap();
        assert_eq!(json["gaveUp"], false);
    }

    #[cfg(unix)]
    #[test]
    fn our_own_pid_is_alive() {
        assert!(pid_alive(std::process::id()));
        assert!(!pid_alive(0));
    }
}
