//! macOS: the current user's listening TCP sockets.
//!
//! `/usr/sbin/lsof` (absolute path, fixed arguments, no shell) lists the
//! sockets without any permission prompt. Names, working directories and start
//! times come from `libproc`; argv and the environment are never read.

use std::io::Read;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use super::{ProcDetails, RawListener};

const LSOF: &str = "/usr/sbin/lsof";
const LSOF_TIMEOUT: Duration = Duration::from_secs(2);

/// Parses `lsof -F pcn` output: a `p<pid>` line opens a process, each `n<addr>:<port>`
/// line is one of its sockets. `c` (the command name, truncated and escaped by
/// lsof) is ignored: the name comes from `proc_pidpath`.
#[must_use]
pub fn parse_lsof(out: &str) -> Vec<RawListener> {
    let mut res = Vec::new();
    let mut pid: Option<u32> = None;
    for line in out.lines() {
        let Some(tag) = line.chars().next() else { continue };
        let rest = &line[tag.len_utf8()..];
        match tag {
            'p' => pid = rest.parse().ok(),
            'n' => {
                // `*:3000`, `127.0.0.1:3000`, `[::1]:3000`; a `->` is a connection.
                if rest.contains("->") {
                    continue;
                }
                let Some((addr, port)) = rest.rsplit_once(':') else { continue };
                let Ok(port) = port.parse::<u16>() else { continue };
                let addr = addr.trim_matches(|c| c == '[' || c == ']');
                res.push(RawListener { addr: addr.to_owned(), port, pid });
            }
            _ => {}
        }
    }
    res
}

/// Runs lsof with a hard 2 s limit.
///
/// # Errors
/// When lsof cannot start, times out or fails.
pub fn listeners() -> Result<Vec<RawListener>, String> {
    // SAFETY: getuid has no preconditions and cannot fail.
    let uid = unsafe { libc::getuid() }.to_string();
    let mut child = Command::new(LSOF)
        .args(["-nP", "-w", "-a", "-u", &uid, "-iTCP", "-sTCP:LISTEN", "-F", "pcn"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("lsof: {e}"))?;
    let mut stdout = child.stdout.take().ok_or("lsof: no stdout")?;
    // Drained on its own thread so a full pipe cannot stall lsof.
    let reader = std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = stdout.read_to_end(&mut buf);
        buf
    });
    let start = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(s)) => break Ok(s),
            Ok(None) if start.elapsed() > LSOF_TIMEOUT => {
                let _ = child.kill();
                let _ = child.wait();
                let _ = reader.join();
                return Err("lsof timed out".to_owned());
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(5)),
            Err(e) => break Err(e),
        }
    };
    let buf = reader.join().unwrap_or_default();
    let status = status.map_err(|e| format!("lsof: {e}"))?;
    // lsof exits 1 when nothing matches: an empty list, not a failure.
    if !status.success() && !buf.is_empty() {
        return Err(format!("lsof exited with {status}"));
    }
    Ok(parse_lsof(&String::from_utf8_lossy(&buf)))
}

/// Name, working directory, start time and parent of `pid` through `libproc`.
#[must_use]
pub fn details(pid: u32) -> Option<ProcDetails> {
    let pid = libc::pid_t::try_from(pid).ok()?;
    let mut buf = [0u8; 4 * 1024];
    // SAFETY: the buffer has the stated size; proc_pidpath NUL-terminates.
    let n = unsafe { libc::proc_pidpath(pid, buf.as_mut_ptr().cast(), 4 * 1024) };
    let name = if n > 0 {
        let path = String::from_utf8_lossy(&buf[..usize::try_from(n).ok()?]).into_owned();
        path.rsplit('/').next().unwrap_or(&path).to_owned()
    } else {
        return None;
    };

    // SAFETY: zeroed plain-old-data C struct, filled by proc_pidinfo below.
    let mut bsd: libc::proc_bsdinfo = unsafe { std::mem::zeroed() };
    let bsd_size = libc::c_int::try_from(std::mem::size_of::<libc::proc_bsdinfo>()).ok()?;
    // SAFETY: the pointer and size describe `bsd`; the call writes at most that many bytes.
    let got = unsafe {
        libc::proc_pidinfo(pid, libc::PROC_PIDTBSDINFO, 0, (&raw mut bsd).cast(), bsd_size)
    };
    let (started_ts, ppid) = if got == bsd_size {
        (Some(bsd.pbi_start_tvsec.saturating_mul(1000)), Some(bsd.pbi_ppid))
    } else {
        (None, None)
    };

    // SAFETY: zeroed plain-old-data C struct, filled by proc_pidinfo below.
    let mut vp: libc::proc_vnodepathinfo = unsafe { std::mem::zeroed() };
    let vp_size = libc::c_int::try_from(std::mem::size_of::<libc::proc_vnodepathinfo>()).ok()?;
    // SAFETY: the pointer and size describe `vp`; the call writes at most that many bytes.
    let got = unsafe {
        libc::proc_pidinfo(pid, libc::PROC_PIDVNODEPATHINFO, 0, (&raw mut vp).cast(), vp_size)
    };
    let cwd = if got == vp_size {
        // SAFETY: `vip_path` is a plain array of bytes (declared as 32x32 c_char).
        let raw: &[u8] = unsafe {
            std::slice::from_raw_parts(vp.pvi_cdir.vip_path.as_ptr().cast::<u8>(), 1024)
        };
        let end = raw.iter().position(|&b| b == 0).unwrap_or(raw.len());
        let s = String::from_utf8_lossy(&raw[..end]).into_owned();
        (!s.is_empty()).then_some(s)
    } else {
        None
    };
    Some(ProcDetails { name, cwd, started_ts, ppid })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_the_field_output() {
        let out = "p123\ncnode\nn*:3000\nn127.0.0.1:3001\np456\ncpostgres\nn[::1]:5432\nn127.0.0.1:1->127.0.0.1:2\nnbogus\n";
        let l = parse_lsof(out);
        assert_eq!(
            l,
            vec![
                RawListener { addr: "*".into(), port: 3000, pid: Some(123) },
                RawListener { addr: "127.0.0.1".into(), port: 3001, pid: Some(123) },
                RawListener { addr: "::1".into(), port: 5432, pid: Some(456) },
            ]
        );
    }

    #[test]
    fn details_of_this_process() {
        let d = details(std::process::id()).expect("own process");
        assert!(!d.name.is_empty());
        assert!(d.cwd.is_some());
        assert!(d.started_ts.is_some());
    }
}
