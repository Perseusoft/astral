//! Linux: the current user's listening TCP sockets, from `/proc`.
//!
//! `/proc/net/tcp{,6}` rows in state `0A` (LISTEN) whose uid is ours, then the
//! owning pid through the `socket:[inode]` links in `/proc/<pid>/fd` (which only
//! our own processes allow). Name, working directory and start time come from
//! `comm`, `cwd` and `stat`; `cmdline` and `environ` are never opened.
//!
//! The parsers are pure and compile on every OS so their tests run everywhere.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

use super::{ProcDetails, RawListener};

/// A LISTEN row of `/proc/net/tcp`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NetRow {
    pub addr: IpAddr,
    pub port: u16,
    pub uid: u32,
    pub inode: u64,
}

fn hex_ip(s: &str) -> Option<IpAddr> {
    // The kernel prints each 32-bit word of the address in host byte order.
    let word = |h: &str| u32::from_str_radix(h, 16).ok().map(u32::to_ne_bytes);
    match s.len() {
        8 => Some(IpAddr::V4(Ipv4Addr::from(word(s)?))),
        32 => {
            let mut b = [0u8; 16];
            for i in 0..4 {
                b[i * 4..i * 4 + 4].copy_from_slice(&word(&s[i * 8..i * 8 + 8])?);
            }
            Some(IpAddr::V6(Ipv6Addr::from(b)))
        }
        _ => None,
    }
}

/// Parses the text of `/proc/net/tcp` or `/proc/net/tcp6`, keeping only
/// sockets in LISTEN state.
#[must_use]
pub fn parse_net_tcp(text: &str) -> Vec<NetRow> {
    text.lines()
        .skip(1)
        .filter_map(|line| {
            let f: Vec<&str> = line.split_whitespace().collect();
            if f.len() < 10 || f[3] != "0A" {
                return None;
            }
            let (ip, port) = f[1].split_once(':')?;
            Some(NetRow {
                addr: hex_ip(ip)?,
                port: u16::from_str_radix(port, 16).ok()?,
                uid: f[7].parse().ok()?,
                inode: f[9].parse().ok()?,
            })
        })
        .collect()
}

/// `(ppid, starttime in clock ticks since boot)` from the text of `/proc/<pid>/stat`.
/// The command name sits in parentheses and may contain spaces, so fields are
/// counted from the last `)`.
#[must_use]
pub fn parse_stat(stat: &str) -> Option<(u32, u64)> {
    let after = &stat[stat.rfind(')')? + 1..];
    let f: Vec<&str> = after.split_whitespace().collect();
    // f[0] is field 3 (state); ppid is field 4, starttime field 22.
    Some((f.get(1)?.parse().ok()?, f.get(19)?.parse().ok()?))
}

/// Rows owned by `uid`, as listeners with the pid looked up through `pid_of`.
#[must_use]
pub fn rows_to_listeners(rows: &[NetRow], uid: u32, pid_of: &dyn Fn(u64) -> Option<u32>) -> Vec<RawListener> {
    rows.iter()
        .filter(|r| r.uid == uid)
        .map(|r| RawListener { addr: r.addr.to_string(), port: r.port, pid: pid_of(r.inode) })
        .collect()
}

#[cfg(target_os = "linux")]
fn inode_pids(wanted: &std::collections::HashSet<u64>) -> std::collections::HashMap<u64, u32> {
    let mut map = std::collections::HashMap::new();
    let Ok(dir) = std::fs::read_dir("/proc") else { return map };
    for e in dir.flatten() {
        let Some(pid) = e.file_name().to_str().and_then(|n| n.parse::<u32>().ok()) else { continue };
        // Another user's /proc/<pid>/fd is unreadable: skipped by design.
        let Ok(fds) = std::fs::read_dir(e.path().join("fd")) else { continue };
        for fd in fds.flatten() {
            let Ok(target) = std::fs::read_link(fd.path()) else { continue };
            let t = target.to_string_lossy();
            if let Some(inode) = t.strip_prefix("socket:[").and_then(|s| s.strip_suffix(']')).and_then(|s| s.parse::<u64>().ok()) {
                if wanted.contains(&inode) {
                    map.entry(inode).or_insert(pid);
                }
            }
        }
    }
    map
}

/// # Errors
/// When `/proc/net/tcp` cannot be read.
#[cfg(target_os = "linux")]
pub fn listeners() -> Result<Vec<RawListener>, String> {
    // SAFETY: geteuid has no preconditions and cannot fail.
    let uid = unsafe { libc::geteuid() };
    let mut rows = parse_net_tcp(&std::fs::read_to_string("/proc/net/tcp").map_err(|e| format!("/proc/net/tcp: {e}"))?);
    if let Ok(t6) = std::fs::read_to_string("/proc/net/tcp6") {
        rows.extend(parse_net_tcp(&t6));
    }
    rows.retain(|r| r.uid == uid);
    let wanted = rows.iter().map(|r| r.inode).collect();
    let pids = inode_pids(&wanted);
    Ok(rows_to_listeners(&rows, uid, &|i| pids.get(&i).copied()))
}

#[cfg(target_os = "linux")]
fn boot_time_secs() -> Option<u64> {
    std::fs::read_to_string("/proc/stat")
        .ok()?
        .lines()
        .find_map(|l| l.strip_prefix("btime ")?.trim().parse().ok())
}

/// Name, working directory, start time and parent of `pid`.
#[cfg(target_os = "linux")]
#[must_use]
pub fn details(pid: u32) -> Option<ProcDetails> {
    let base = format!("/proc/{pid}");
    let name = std::fs::read_to_string(format!("{base}/comm")).ok()?.trim().to_owned();
    let cwd = std::fs::read_link(format!("{base}/cwd")).ok().map(|p| p.to_string_lossy().into_owned());
    let (ppid, started_ts) = match std::fs::read_to_string(format!("{base}/stat")).ok().and_then(|s| parse_stat(&s)) {
        Some((ppid, ticks)) => {
            // SAFETY: sysconf has no preconditions; a negative result is handled.
            let hz = u64::try_from(unsafe { libc::sysconf(libc::_SC_CLK_TCK) }).ok().filter(|h| *h > 0);
            let ts = boot_time_secs().zip(hz).map(|(b, hz)| (b + ticks / hz) * 1000);
            (Some(ppid), ts)
        }
        None => (None, None),
    };
    Some(ProcDetails { name, cwd, started_ts, ppid })
}

#[cfg(test)]
mod tests {
    use super::*;

    const TCP4: &str = "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode
   0: 0100007F:0BB8 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 11111 1 0000000000000000 100 0 0 10 0
   1: 00000000:1F90 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 22222 1 0000000000000000 100 0 0 10 0
   2: 0100007F:0050 00000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 33333 1 0000000000000000 100 0 0 10 0
   3: 1401A8C0:1538 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 44444 1 0000000000000000 100 0 0 10 0
   4: 0100007F:C000 0100007F:0BB8 01 00000000:00000000 00:00000000 00000000  1000        0 55555 1 0000000000000000 100 0 0 10 0
";
    const TCP6: &str = "  sl  local_address                         remote_address                        st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode
   0: 00000000000000000000000001000000:1F91 00000000000000000000000000000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 66666 1 0000000000000000 100 0 0 10 0
";

    #[test]
    fn parses_v4_rows_in_listen_state_only() {
        let rows = parse_net_tcp(TCP4);
        assert_eq!(rows.len(), 4);
        assert_eq!(rows[0], NetRow { addr: "127.0.0.1".parse().unwrap(), port: 3000, uid: 1000, inode: 11111 });
        assert_eq!(rows[1].addr, "0.0.0.0".parse::<IpAddr>().unwrap());
        assert_eq!(rows[3].addr, "192.168.1.20".parse::<IpAddr>().unwrap());
    }

    #[test]
    fn parses_v6_rows() {
        let rows = parse_net_tcp(TCP6);
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].addr, "::1".parse::<IpAddr>().unwrap());
        assert_eq!(rows[0].port, 8081);
    }

    #[test]
    fn foreign_uid_is_dropped_and_pid_is_mapped() {
        let mut rows = parse_net_tcp(TCP4);
        rows.extend(parse_net_tcp(TCP6));
        let l = rows_to_listeners(&rows, 1000, &|i| (i == 11111).then_some(77));
        assert!(l.iter().all(|x| x.port != 80));
        assert_eq!(l.iter().find(|x| x.port == 3000).unwrap().pid, Some(77));
        assert_eq!(l.iter().find(|x| x.port == 8080).unwrap().pid, None);
        // The LAN-only bind is still returned here; the shared filter drops it.
        assert!(l.iter().any(|x| x.addr == "192.168.1.20"));
    }

    #[test]
    fn stat_with_spaces_and_parens_in_the_name() {
        let stat = "42 (my (odd) app) S 7 42 42 0 -1 4194304 100 0 0 0 1 2 0 0 20 0 1 0 987654 1000 100 18446744073709551615";
        assert_eq!(parse_stat(stat), Some((7, 987_654)));
    }
}
