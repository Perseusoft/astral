//! Starting a browser as a child process and finding its DevTools endpoint.
//!
//! * **Chrome / Chromium / Edge**: `--headless=new --remote-debugging-port=0`
//!   with a throwaway profile; the endpoint is read from the
//!   `DevTools listening on ws://…` line on stderr. Or, on Unix,
//!   [`chrome_piped`]: `--remote-debugging-pipe`, the protocol on fds 3 and 4,
//!   so no port is opened at all (the background service `astrald` uses it;
//!   the `astral-test` CLI keeps the port).
//! * **Lightpanda**: `lightpanda serve --host 127.0.0.1 --port <free port>`
//!   (extra arguments from `ASTRAL_LIGHTPANDA_ARGS`, default
//!   `--timeout 3600`), telemetry off (`LIGHTPANDA_DISABLE_TELEMETRY=true`);
//!   the endpoint comes from `/json/version`, else the WebSocket at the root.
//!   Lightpanda is AGPL-3.0: it is only ever run as a separate process the
//!   user installed, never linked, bundled or downloaded.
//!
//! The child gets its own process group (Unix) and the whole group is killed
//! when [`Launched`] is dropped, so no helper process outlives the run.

use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use serde_json::Value;
use tokio::io::{AsyncBufReadExt as _, AsyncReadExt as _, AsyncWriteExt as _, BufReader};
use tokio::process::{Child, Command};

/// Extra `lightpanda serve` arguments.
pub const ENV_LIGHTPANDA_ARGS: &str = "ASTRAL_LIGHTPANDA_ARGS";
/// `1` adds `--no-sandbox` to Chrome (containers that run as root need it).
pub const ENV_CHROME_NO_SANDBOX: &str = "ASTRAL_CHROME_NO_SANDBOX";
/// How long a browser may take to open its endpoint.
pub const START_TIMEOUT: Duration = Duration::from_secs(20);
const STDERR_TAIL: usize = 20;

/// A browser this run started.
pub struct Launched {
    child: Child,
    /// Chrome's throwaway profile, removed after the process is gone.
    profile: Option<tempfile::TempDir>,
    pub binary: PathBuf,
    pub ws_url: String,
    tail: Arc<Mutex<VecDeque<String>>>,
}

impl Launched {
    /// The last lines the browser wrote to stderr (for an engine error).
    #[must_use]
    pub fn stderr_tail(&self) -> String {
        self.tail.lock().unwrap_or_else(PoisonError::into_inner).iter().cloned().collect::<Vec<_>>().join("\n")
    }

    #[must_use]
    pub fn pid(&self) -> Option<u32> {
        self.child.id()
    }

    /// Chrome's throwaway profile (`--user-data-dir`); `None` for Lightpanda.
    #[must_use]
    pub fn profile_path(&self) -> Option<&Path> {
        self.profile.as_ref().map(tempfile::TempDir::path)
    }

    /// Wait up to `grace` for the browser to exit on its own (after
    /// `Browser.close`), then kill what is left.
    pub async fn shutdown(mut self, grace: Duration) {
        let _ = tokio::time::timeout(grace, self.child.wait()).await;
        self.kill();
        // Wait for the browser to be gone before its profile is deleted: a
        // process still writing into it makes the removal fail or leave files.
        let _ = tokio::time::timeout(Duration::from_secs(3), self.child.wait()).await;
        if let Some(profile) = self.profile.take() {
            let path = profile.keep();
            if !remove_with_retry(&path, PROFILE_REMOVE_ATTEMPTS, PROFILE_REMOVE_DELAY, |p| std::fs::remove_dir_all(p)).await {
                // stderr: stdout carries the NDJSON stream.
                eprintln!("astral-test: could not remove the browser's temporary profile {}", path.display());
            }
        }
    }

    fn kill(&mut self) {
        #[cfg(unix)]
        if let Some(pid) = self.child.id().and_then(|p| i32::try_from(p).ok()) {
            // SAFETY: `kill(2)` with a negative pid signals the process group
            // the child leads (it was spawned with `process_group(0)`, so its
            // pgid is its pid). It touches no memory of ours; a group already
            // gone just returns ESRCH, which is ignored.
            unsafe {
                libc::kill(-pid, libc::SIGKILL);
            }
        }
        let _ = self.child.start_kill();
    }
}

/// How often, and how far apart, the profile's removal is tried.
const PROFILE_REMOVE_ATTEMPTS: u32 = 10;
const PROFILE_REMOVE_DELAY: Duration = Duration::from_millis(100);

/// Remove `path` with `remove`, trying again after `delay` while it fails (a
/// helper process of the browser may still be closing its files). A path that
/// is already gone counts as removed. `true` when it is gone.
async fn remove_with_retry(path: &Path, attempts: u32, delay: Duration, mut remove: impl FnMut(&Path) -> std::io::Result<()>) -> bool {
    for n in 0..attempts.max(1) {
        match remove(path) {
            Ok(()) => return true,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return true,
            Err(_) if n + 1 < attempts => tokio::time::sleep(delay).await,
            Err(_) => {}
        }
    }
    false
}

impl Drop for Launched {
    fn drop(&mut self) {
        self.kill();
    }
}

/// The ws URL in a Chrome `DevTools listening on ws://…` stderr line.
#[must_use]
pub fn devtools_line(line: &str) -> Option<String> {
    let i = line.find("DevTools listening on ")? + "DevTools listening on ".len();
    let url = line[i..].split_whitespace().next()?;
    (url.starts_with("ws://")).then(|| url.to_owned())
}

/// The prefix of Chrome's throwaway profile folders (in the temporary folder).
pub const PROFILE_PREFIX: &str = "astral-test-chrome-";

/// The arguments Chrome is started with (`profile`: the user data dir).
#[must_use]
pub fn chrome_args(profile: &Path, no_sandbox: bool) -> Vec<String> {
    let mut v = vec!["--remote-debugging-port=0".to_owned(), "--remote-debugging-address=127.0.0.1".to_owned()];
    v.extend(chrome_common_args(profile, no_sandbox));
    v
}

/// The arguments for [`chrome_piped`]: the protocol on fds 3 and 4, no port.
#[must_use]
pub fn chrome_pipe_args(profile: &Path, no_sandbox: bool) -> Vec<String> {
    let mut v = vec!["--remote-debugging-pipe".to_owned()];
    v.extend(chrome_common_args(profile, no_sandbox));
    v
}

fn chrome_common_args(profile: &Path, no_sandbox: bool) -> Vec<String> {
    let mut v: Vec<String> = [
        "--headless=new",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-extensions",
        "--disable-background-networking",
        "--disable-background-timer-throttling",
        "--disable-backgrounding-occluded-windows",
        "--disable-renderer-backgrounding",
        "--disable-component-update",
        "--disable-default-apps",
        "--disable-sync",
        "--disable-features=Translate,OptimizationHints,MediaRouter",
        "--metrics-recording-only",
        "--password-store=basic",
        "--use-mock-keychain",
        "--mute-audio",
        "--hide-scrollbars",
        "--window-size=1280,800",
    ]
    .iter()
    .map(|s| (*s).to_owned())
    .collect();
    v.push(format!("--user-data-dir={}", profile.display()));
    if no_sandbox {
        v.push("--no-sandbox".into());
    }
    v.push("about:blank".into());
    v
}

/// Should Chrome run without its sandbox? Asked for, or root on Linux
/// (Chrome refuses to start as root with it).
#[must_use]
pub fn chrome_needs_no_sandbox(env: crate::engine::discover::Env) -> bool {
    if env(ENV_CHROME_NO_SANDBOX).is_some_and(|v| v == "1" || v.eq_ignore_ascii_case("true")) {
        return true;
    }
    #[cfg(target_os = "linux")]
    {
        // SAFETY: geteuid has no preconditions and cannot fail.
        unsafe { libc::geteuid() == 0 }
    }
    #[cfg(not(target_os = "linux"))]
    {
        false
    }
}

/// `spawn`, retried a few times while the kernel answers "text file busy"
/// (ETXTBSY). That happens when the binary was written an instant ago and a
/// `fork` in another thread still holds the write descriptor until its own
/// `exec` closes it (a freshly written browser stub, an installer finishing).
/// Bounded: 5 tries, 20 ms apart; every other error returns at once. The callers
/// are synchronous (`Command::spawn` is not async), so the wait is a plain
/// thread sleep of at most 100 ms, only on this rare race.
#[cfg(unix)]
fn spawn_cmd(cmd: &mut Command) -> std::io::Result<Child> {
    let mut tries = 0;
    loop {
        match cmd.spawn() {
            Err(e) if e.raw_os_error() == Some(libc::ETXTBSY) && tries < 5 => {
                tries += 1;
                std::thread::sleep(Duration::from_millis(20));
            }
            r => return r,
        }
    }
}

/// No ETXTBSY outside Unix: spawn once.
#[cfg(not(unix))]
fn spawn_cmd(cmd: &mut Command) -> std::io::Result<Child> {
    cmd.spawn()
}

fn spawn(bin: &Path, args: &[String], envs: &[(&str, &str)]) -> Result<Child, String> {
    let mut cmd = Command::new(bin);
    cmd.args(args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped()).kill_on_drop(true);
    for (k, v) in envs {
        cmd.env(k, v);
    }
    #[cfg(unix)]
    cmd.process_group(0);
    spawn_cmd(&mut cmd).map_err(|e| format!("could not start {}: {e}", bin.display()))
}

/// Keep the last stderr lines; send the first DevTools URL seen.
fn drain_stderr(child: &mut Child, tail: Arc<Mutex<VecDeque<String>>>) -> tokio::sync::oneshot::Receiver<String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    if let Some(err) = child.stderr.take() {
        tokio::spawn(async move {
            let mut tx = Some(tx);
            let mut lines = BufReader::new(err).lines();
            while let Ok(Some(l)) = lines.next_line().await {
                if let Some(url) = devtools_line(&l) {
                    if let Some(t) = tx.take() {
                        let _ = t.send(url);
                    }
                }
                let mut q = tail.lock().unwrap_or_else(PoisonError::into_inner);
                if q.len() >= STDERR_TAIL {
                    q.pop_front();
                }
                q.push_back(l.chars().take(300).collect());
            }
        });
    }
    rx
}

/// Start Chrome headless with a fresh profile.
///
/// # Errors
///
/// It did not start, or exited / did not open its endpoint within
/// [`START_TIMEOUT`] (with the end of its stderr).
pub async fn chrome(bin: &Path, no_sandbox: bool) -> Result<Launched, String> {
    let profile = tempfile::Builder::new().prefix(PROFILE_PREFIX).tempdir().map_err(|e| format!("could not create a browser profile folder: {e}"))?;
    let mut child = spawn(bin, &chrome_args(profile.path(), no_sandbox), &[])?;
    let tail = Arc::new(Mutex::new(VecDeque::new()));
    let rx = drain_stderr(&mut child, Arc::clone(&tail));
    let mut l = Launched { child, profile: Some(profile), binary: bin.to_path_buf(), ws_url: String::new(), tail };
    match tokio::time::timeout(START_TIMEOUT, rx).await {
        Ok(Ok(url)) => {
            l.ws_url = url;
            Ok(l)
        }
        Ok(Err(_)) => Err(format!("{} exited before opening its DevTools endpoint:\n{}", bin.display(), l.stderr_tail())),
        Err(_) => Err(format!("{} did not open its DevTools endpoint within {} s:\n{}", bin.display(), START_TIMEOUT.as_secs(), l.stderr_tail())),
    }
}

/// Start Chrome headless with a fresh profile and the DevTools protocol on a
/// pipe pair (`--remote-debugging-pipe`): Chrome reads fd 3 and writes fd 4.
/// No port is opened. Ready when it answers `Browser.getVersion` (the caller's
/// first call), within [`START_TIMEOUT`].
///
/// # Errors
///
/// The pipes or the profile could not be made, or the browser did not start.
#[cfg(unix)]
pub fn chrome_piped(bin: &Path, no_sandbox: bool) -> Result<(Launched, std::sync::Arc<crate::engine::ws::Conn>), String> {
    use std::os::fd::{AsRawFd as _, OwnedFd};
    let profile = tempfile::Builder::new().prefix(PROFILE_PREFIX).tempdir().map_err(|e| format!("could not create a browser profile folder: {e}"))?;
    // Both pipes are close-on-exec; only the copies made in the child (3, 4) survive exec.
    let (child_reads, we_write) = std::io::pipe().map_err(|e| format!("could not create a pipe: {e}"))?;
    let (we_read, child_writes) = std::io::pipe().map_err(|e| format!("could not create a pipe: {e}"))?;
    let (r3, w4) = (child_reads.as_raw_fd(), child_writes.as_raw_fd());
    let mut cmd = Command::new(bin);
    cmd.args(chrome_pipe_args(profile.path(), no_sandbox)).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped()).kill_on_drop(true);
    cmd.process_group(0);
    // SAFETY: the closure runs in the forked child before exec and only calls
    // fcntl, dup2 and close, which are async-signal-safe. It duplicates the
    // child's pipe ends above 9 first, so that putting them on 3 and 4 cannot
    // overwrite one with the other, then onto 3 and 4 (dup2 clears
    // close-on-exec on those), and closes the temporary copies.
    unsafe {
        cmd.pre_exec(move || {
            let a = libc::fcntl(r3, libc::F_DUPFD, 10);
            if a < 0 {
                return Err(std::io::Error::last_os_error());
            }
            let b = libc::fcntl(w4, libc::F_DUPFD, 10);
            if b < 0 {
                return Err(std::io::Error::last_os_error());
            }
            if libc::dup2(a, 3) < 0 || libc::dup2(b, 4) < 0 {
                return Err(std::io::Error::last_os_error());
            }
            libc::close(a);
            libc::close(b);
            Ok(())
        });
    }
    let mut child = spawn_cmd(&mut cmd).map_err(|e| format!("could not start {}: {e}", bin.display()))?;
    // The child has its copies: ours of its ends must go, or the pipes never report its exit.
    drop(child_reads);
    drop(child_writes);
    let tail = Arc::new(Mutex::new(VecDeque::new()));
    drop(drain_stderr(&mut child, Arc::clone(&tail)));
    let sender = tokio::net::unix::pipe::Sender::from_owned_fd(OwnedFd::from(we_write)).map_err(|e| format!("could not use the DevTools pipe: {e}"))?;
    let receiver = tokio::net::unix::pipe::Receiver::from_owned_fd(OwnedFd::from(we_read)).map_err(|e| format!("could not use the DevTools pipe: {e}"))?;
    let conn = crate::engine::ws::Conn::over_pipe(receiver, sender);
    let l = Launched { child, profile: Some(profile), binary: bin.to_path_buf(), ws_url: "pipe:".to_owned(), tail };
    Ok((l, conn))
}

/// A free local TCP port (bound, then released for the child).
///
/// # Errors
///
/// No port could be bound.
pub fn free_port() -> Result<u16, String> {
    let l = std::net::TcpListener::bind("127.0.0.1:0").map_err(|e| format!("no free local port: {e}"))?;
    l.local_addr().map(|a| a.port()).map_err(|e| e.to_string())
}

/// `lightpanda serve` arguments.
#[must_use]
pub fn lightpanda_args(port: u16, extra: Option<&str>) -> Vec<String> {
    let mut v = vec!["serve".to_owned(), "--host".into(), "127.0.0.1".into(), "--port".into(), port.to_string()];
    match extra {
        Some(x) => v.extend(x.split_whitespace().map(str::to_owned)),
        // Lightpanda drops a CDP client idle for 10 s by default; a test
        // waiting on a slow page must not lose its browser.
        None => v.extend(["--timeout".to_owned(), "3600".to_owned()]),
    }
    v
}

/// Start `lightpanda serve` and wait for its endpoint.
///
/// # Errors
///
/// It did not start, exited, or did not answer within [`START_TIMEOUT`].
pub async fn lightpanda(bin: &Path, env: crate::engine::discover::Env<'_>) -> Result<Launched, String> {
    let port = free_port()?;
    let extra = env(ENV_LIGHTPANDA_ARGS);
    let mut child = spawn(bin, &lightpanda_args(port, extra.as_deref()), &[("LIGHTPANDA_DISABLE_TELEMETRY", "true")])?;
    let tail = Arc::new(Mutex::new(VecDeque::new()));
    drop(drain_stderr(&mut child, Arc::clone(&tail)));
    let mut l = Launched { child, profile: None, binary: bin.to_path_buf(), ws_url: String::new(), tail };
    let deadline = tokio::time::Instant::now() + START_TIMEOUT;
    loop {
        if let Ok(Some(status)) = l.child.try_wait() {
            return Err(format!("{} exited ({status}) before serving CDP:\n{}", bin.display(), l.stderr_tail()));
        }
        if let Ok(url) = ws_from_http("127.0.0.1", port).await {
            l.ws_url = url;
            return Ok(l);
        }
        if tokio::net::TcpStream::connect(("127.0.0.1", port)).await.is_ok() {
            // Listening but no /json/version: its CDP WebSocket is the root.
            l.ws_url = format!("ws://127.0.0.1:{port}/");
            return Ok(l);
        }
        if tokio::time::Instant::now() >= deadline {
            return Err(format!("{} did not serve CDP on 127.0.0.1:{port} within {} s:\n{}", bin.display(), START_TIMEOUT.as_secs(), l.stderr_tail()));
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

/// `GET http://host:port/json/version` → `webSocketDebuggerUrl`.
///
/// # Errors
///
/// No answer, not HTTP 200, or no WebSocket URL in it.
pub async fn ws_from_http(host: &str, port: u16) -> Result<String, String> {
    let fut = async {
        let mut s = tokio::net::TcpStream::connect((host, port)).await.map_err(|e| format!("{host}:{port}: {e}"))?;
        let req = format!("GET /json/version HTTP/1.1\r\nHost: {host}:{port}\r\nAccept: application/json\r\nConnection: close\r\n\r\n");
        s.write_all(req.as_bytes()).await.map_err(|e| e.to_string())?;
        let mut buf = Vec::new();
        s.take(256 * 1024).read_to_end(&mut buf).await.map_err(|e| e.to_string())?;
        parse_json_version(&String::from_utf8_lossy(&buf))
    };
    tokio::time::timeout(Duration::from_secs(3), fut).await.map_err(|_| format!("{host}:{port} did not answer /json/version"))?
}

/// The `webSocketDebuggerUrl` of a raw `/json/version` HTTP response.
///
/// # Errors
///
/// Not a 200, or no URL in the body.
pub fn parse_json_version(raw: &str) -> Result<String, String> {
    let status_ok = raw.lines().next().is_some_and(|l| l.split_whitespace().nth(1) == Some("200"));
    if !status_ok {
        return Err(format!("/json/version answered {:?}", raw.lines().next().unwrap_or_default()));
    }
    let body = raw.split_once("\r\n\r\n").map_or(raw, |(_, b)| b);
    let (start, end) = (body.find('{').ok_or("no JSON in /json/version")?, body.rfind('}').ok_or("no JSON in /json/version")?);
    let v: Value = serde_json::from_str(&body[start..=end]).map_err(|e| format!("/json/version is not JSON: {e}"))?;
    v.get("webSocketDebuggerUrl").and_then(Value::as_str).filter(|u| u.starts_with("ws://")).map(str::to_owned).ok_or_else(|| "/json/version has no webSocketDebuggerUrl".to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn the_profile_removal_is_retried_and_a_missing_one_is_fine() {
        let mut calls = 0;
        let ok = remove_with_retry(Path::new("/x"), 5, Duration::from_millis(1), |_| {
            calls += 1;
            if calls < 3 { Err(std::io::Error::other("directory not empty")) } else { Ok(()) }
        })
        .await;
        assert!(ok && calls == 3);
        assert!(!remove_with_retry(Path::new("/x"), 3, Duration::from_millis(1), |_| Err(std::io::Error::other("busy"))).await);
        assert!(remove_with_retry(Path::new("/x"), 3, Duration::from_millis(1), |_| Err(std::io::ErrorKind::NotFound.into())).await);
        // A real folder with content goes.
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("profile");
        std::fs::create_dir_all(p.join("Default")).unwrap();
        std::fs::write(p.join("Default/x"), "1").unwrap();
        assert!(remove_with_retry(&p, 3, Duration::from_millis(1), |p| std::fs::remove_dir_all(p)).await);
        assert!(!p.exists());
    }

    #[test]
    fn devtools_lines() {
        assert_eq!(devtools_line("DevTools listening on ws://127.0.0.1:53211/devtools/browser/0b1c").as_deref(), Some("ws://127.0.0.1:53211/devtools/browser/0b1c"));
        assert_eq!(devtools_line("[1109/120000.1:ERROR] something"), None);
        assert_eq!(devtools_line("DevTools listening on http://x"), None);
    }

    #[test]
    fn the_piped_chrome_opens_no_port() {
        let a = chrome_pipe_args(Path::new("/tmp/p"), false);
        assert!(a.contains(&"--remote-debugging-pipe".to_owned()) && a.contains(&"--headless=new".to_owned()));
        assert!(!a.iter().any(|x| x.starts_with("--remote-debugging-port") || x.starts_with("--remote-debugging-address")));
        assert!(a.contains(&"--user-data-dir=/tmp/p".to_owned()));
    }

    /// A fake Chrome that speaks the pipe protocol on fds 3 and 4 (a shell
    /// script reading one NUL-terminated call and answering it).
    #[cfg(unix)]
    #[tokio::test]
    async fn a_piped_browser_is_driven_over_fds_3_and_4() {
        use std::os::unix::fs::PermissionsExt as _;
        let d = tempfile::tempdir().unwrap();
        let fake = d.path().join("fake-chrome");
        // Reads fd 3 up to the NUL, answers id 1 on fd 4, then waits.
        std::fs::write(&fake, "#!/bin/sh\nhead -c 1 <&3 >/dev/null\nprintf '{\"id\":1,\"result\":{\"product\":\"FakeChrome/1\"}}\\000' >&4\nexec sleep 30\n").unwrap();
        std::fs::set_permissions(&fake, std::fs::Permissions::from_mode(0o755)).unwrap();
        let (l, conn) = chrome_piped(&fake, false).unwrap();
        assert!(l.profile_path().is_some_and(|p| p.file_name().unwrap().to_string_lossy().starts_with(PROFILE_PREFIX)));
        let v = tokio::time::timeout(Duration::from_secs(5), conn.call("Browser.getVersion", serde_json::json!({}), None)).await.unwrap().unwrap();
        assert_eq!(v["product"], "FakeChrome/1");
        l.shutdown(Duration::from_millis(10)).await;
    }

    #[test]
    fn chrome_is_headless_with_a_throwaway_profile_and_no_fixed_port() {
        let a = chrome_args(Path::new("/tmp/p"), false);
        assert!(a.contains(&"--headless=new".to_owned()) && a.contains(&"--remote-debugging-port=0".to_owned()));
        assert!(a.contains(&"--user-data-dir=/tmp/p".to_owned()));
        assert!(!a.contains(&"--no-sandbox".to_owned()));
        assert!(chrome_args(Path::new("/tmp/p"), true).contains(&"--no-sandbox".to_owned()));
        assert_eq!(a.last().map(String::as_str), Some("about:blank"));
    }

    #[test]
    fn lightpanda_serves_on_loopback() {
        assert_eq!(lightpanda_args(9333, None), ["serve", "--host", "127.0.0.1", "--port", "9333", "--timeout", "3600"]);
        assert_eq!(lightpanda_args(9333, Some("--log_level info")), ["serve", "--host", "127.0.0.1", "--port", "9333", "--log_level", "info"]);
    }

    #[test]
    fn json_version_responses() {
        let ok = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{\"Browser\":\"HeadlessChrome/142\",\"webSocketDebuggerUrl\":\"ws://127.0.0.1:9222/devtools/browser/abc\"}";
        assert_eq!(parse_json_version(ok).unwrap(), "ws://127.0.0.1:9222/devtools/browser/abc");
        assert!(parse_json_version("HTTP/1.1 404 Not Found\r\n\r\n").is_err());
        assert!(parse_json_version("HTTP/1.1 200 OK\r\n\r\n{}").unwrap_err().contains("webSocketDebuggerUrl"));
    }

    #[tokio::test]
    async fn json_version_over_a_socket() {
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = l.local_addr().unwrap().port();
        tokio::spawn(async move {
            let (mut s, _) = l.accept().await.unwrap();
            let mut b = [0u8; 1024];
            let _ = s.read(&mut b).await;
            let body = format!("{{\"webSocketDebuggerUrl\":\"ws://127.0.0.1:{port}/devtools/browser/x\"}}");
            let _ = s.write_all(format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{body}", body.len()).as_bytes()).await;
        });
        assert_eq!(ws_from_http("127.0.0.1", port).await.unwrap(), format!("ws://127.0.0.1:{port}/devtools/browser/x"));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_browser_that_exits_at_once_is_an_error_with_its_stderr() {
        use std::os::unix::fs::PermissionsExt as _;
        let d = tempfile::tempdir().unwrap();
        let fake = d.path().join("fake-chrome");
        std::fs::write(&fake, "#!/bin/sh\necho 'cannot open display' >&2\nexit 1\n").unwrap();
        std::fs::set_permissions(&fake, std::fs::Permissions::from_mode(0o755)).unwrap();
        let e = chrome(&fake, false).await.err().unwrap();
        assert!(e.contains("exited before") && e.contains("cannot open display"), "{e}");
        let e = lightpanda(&fake, &|_| None).await.err().unwrap();
        assert!(e.contains("exited"), "{e}");
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_fake_chrome_that_prints_its_endpoint_is_found() {
        use std::os::unix::fs::PermissionsExt as _;
        let d = tempfile::tempdir().unwrap();
        let fake = d.path().join("fake-chrome");
        std::fs::write(&fake, "#!/bin/sh\necho 'DevTools listening on ws://127.0.0.1:1/devtools/browser/fake' >&2\nexec sleep 30\n").unwrap();
        std::fs::set_permissions(&fake, std::fs::Permissions::from_mode(0o755)).unwrap();
        let l = chrome(&fake, false).await.unwrap();
        assert_eq!(l.ws_url, "ws://127.0.0.1:1/devtools/browser/fake");
        l.shutdown(Duration::from_millis(10)).await;
    }
}
