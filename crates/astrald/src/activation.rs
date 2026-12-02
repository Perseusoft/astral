//! The listening socket: the supervisor's (socket activation) or our own.
//!
//! * macOS: launchd created the socket from the plist's `Sockets.Listeners`;
//!   `launch_activate_socket("Listeners")` hands over its descriptor.
//! * Linux: systemd passes it as fd 3 (`LISTEN_PID` = our pid, `LISTEN_FDS` ≥ 1).
//! * Otherwise (started by hand, by a test, or on Windows): bind
//!   `astrald.sock` (0600) ourselves, or create the named pipe.

use astral_mcp::transport::{self, DevPaths, Listener};

/// Where the listener came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Source {
    Launchd,
    Systemd,
    Bound,
}

/// The listener for `paths` (the service's: `daemon::daemon_paths`).
///
/// # Errors
///
/// The socket could not be taken over nor bound.
pub fn listener(paths: &DevPaths) -> Result<(Listener, Source), String> {
    #[cfg(target_os = "macos")]
    if let Some(l) = launchd()? {
        return Ok((l, Source::Launchd));
    }
    #[cfg(target_os = "linux")]
    if let Some(l) = systemd()? {
        return Ok((l, Source::Systemd));
    }
    transport::prepare_dir(paths).map_err(|e| e.to_string())?;
    transport::bind(paths).map(|l| (l, Source::Bound)).map_err(|e| format!("could not listen on {}: {e}", paths.socket.display()))
}

#[cfg(unix)]
fn from_fd(fd: std::os::fd::RawFd) -> Result<Listener, String> {
    use std::os::fd::FromRawFd;
    // SAFETY: `fd` is a listening Unix socket the supervisor handed to this
    // process and nothing else in it owns; the std listener takes ownership
    // and closes it on drop.
    let std = unsafe { std::os::unix::net::UnixListener::from_raw_fd(fd) };
    std.set_nonblocking(true).map_err(|e| e.to_string())?;
    tokio::net::UnixListener::from_std(std).map_err(|e| e.to_string())
}

#[cfg(target_os = "macos")]
fn launchd() -> Result<Option<Listener>, String> {
    use std::ffi::CString;
    extern "C" {
        // libSystem (launch.h): the sockets launchd created for this job.
        fn launch_activate_socket(name: *const libc::c_char, fds: *mut *mut libc::c_int, cnt: *mut libc::size_t) -> libc::c_int;
    }
    let name = CString::new("Listeners").map_err(|e| e.to_string())?;
    let mut fds: *mut libc::c_int = std::ptr::null_mut();
    let mut cnt: libc::size_t = 0;
    // SAFETY: `name` is a valid C string for the call; `fds` and `cnt` are
    // out-parameters launchd fills in. On success `fds` points to `cnt` ints
    // allocated with malloc, which we read and then free exactly once.
    let rc = unsafe { launch_activate_socket(name.as_ptr(), &raw mut fds, &raw mut cnt) };
    if rc != 0 || fds.is_null() {
        // ESRCH: not started by launchd; ENOENT: no such socket in the plist.
        return Ok(None);
    }
    // SAFETY: see above; `cnt` elements are valid while `fds` is not freed.
    let all: Vec<libc::c_int> = unsafe { std::slice::from_raw_parts(fds, cnt).to_vec() };
    // SAFETY: `fds` came from launchd's malloc and is freed once, here.
    unsafe { libc::free(fds.cast()) };
    let Some((&first, rest)) = all.split_first() else { return Ok(None) };
    for fd in rest {
        // SAFETY: extra descriptors launchd gave us that nothing uses.
        unsafe { libc::close(*fd) };
    }
    from_fd(first).map(Some)
}

#[cfg(target_os = "linux")]
fn systemd() -> Result<Option<Listener>, String> {
    let pid_ok = std::env::var("LISTEN_PID").ok().and_then(|p| p.parse::<u32>().ok()) == Some(std::process::id());
    let fds = std::env::var("LISTEN_FDS").ok().and_then(|n| n.parse::<u32>().ok()).unwrap_or(0);
    if !pid_ok || fds == 0 {
        return Ok(None);
    }
    // sd_listen_fds(3): the first passed descriptor is 3.
    from_fd(3).map(Some)
}
