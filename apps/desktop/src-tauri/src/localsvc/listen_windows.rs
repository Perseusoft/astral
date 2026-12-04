//! Windows: the current user's listening TCP sockets.
//!
//! `GetExtendedTcpTable(TCP_TABLE_OWNER_PID_LISTENER)` for IPv4 and IPv6, then
//! only the processes whose token user is ours. The name comes from
//! `QueryFullProcessImageNameW`. Command lines and environments are never read,
//! and the working directory is not available without reading another
//! process's memory, so it is left out.
//!
//! Not verified on Windows: compiled and unit-tested in CI only (#34).

use std::net::{Ipv4Addr, Ipv6Addr};

use windows_sys::Win32::Foundation::{CloseHandle, FILETIME, HANDLE};
use windows_sys::Win32::NetworkManagement::IpHelper::{
    GetExtendedTcpTable, MIB_TCP6ROW_OWNER_PID, MIB_TCPROW_OWNER_PID, TCP_TABLE_OWNER_PID_LISTENER,
};
use windows_sys::Win32::Networking::WinSock::{AF_INET, AF_INET6};
use windows_sys::Win32::Security::{EqualSid, GetTokenInformation, TokenUser, TOKEN_QUERY, TOKEN_USER};
use windows_sys::Win32::System::Threading::{
    GetCurrentProcess, GetProcessTimes, OpenProcess, OpenProcessToken, QueryFullProcessImageNameW,
    PROCESS_QUERY_LIMITED_INFORMATION,
};

use super::{ProcDetails, RawListener};

/// Seconds between 1601-01-01 (the FILETIME epoch) and 1970-01-01.
const FILETIME_TO_UNIX_SECS: u64 = 11_644_473_600;

/// A handle closed on drop.
struct Handle(HANDLE);
impl Drop for Handle {
    fn drop(&mut self) {
        // SAFETY: the handle came from a successful Open* call and is closed exactly once.
        unsafe { CloseHandle(self.0) };
    }
}

/// A `TOKEN_USER` and the SID it points to. The SID lives inside this same
/// buffer, so the buffer must not move: it is only ever borrowed.
struct TokenUserBuf(Vec<u64>);

impl TokenUserBuf {
    fn of(process: HANDLE) -> Option<Self> {
        let mut token: HANDLE = std::ptr::null_mut();
        // SAFETY: `process` is a valid handle with query rights; `token` is a valid out pointer.
        if unsafe { OpenProcessToken(process, TOKEN_QUERY, &mut token) } == 0 {
            return None;
        }
        let token = Handle(token);
        let mut len = 0u32;
        // SAFETY: a size query with a null buffer; `len` is a valid out pointer.
        unsafe { GetTokenInformation(token.0, TokenUser, std::ptr::null_mut(), 0, &mut len) };
        if len == 0 {
            return None;
        }
        // u64 elements keep the buffer aligned for TOKEN_USER.
        let mut buf = vec![0u64; (len as usize).div_ceil(8)];
        // SAFETY: the buffer holds at least `len` bytes, as the size query asked.
        let ok = unsafe { GetTokenInformation(token.0, TokenUser, buf.as_mut_ptr().cast(), len, &mut len) };
        (ok != 0).then_some(Self(buf))
    }

    fn sid(&self) -> *mut core::ffi::c_void {
        // SAFETY: the buffer was filled by GetTokenInformation(TokenUser), so it starts
        // with a valid TOKEN_USER, and u64 alignment satisfies the struct's.
        unsafe { (*self.0.as_ptr().cast::<TOKEN_USER>()).User.Sid }
    }
}

fn owned_by(mine: &TokenUserBuf, pid: u32) -> bool {
    // SAFETY: plain OpenProcess; a null result (no access) is handled.
    let h = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if h.is_null() {
        return false;
    }
    let h = Handle(h);
    let Some(theirs) = TokenUserBuf::of(h.0) else { return false };
    // SAFETY: both SIDs are valid and live in buffers that outlive this call.
    unsafe { EqualSid(mine.sid(), theirs.sid()) != 0 }
}

/// Fetches one TCP listener table, retrying while it grows.
fn table(family: u16) -> Option<Vec<u32>> {
    let mut size = 0u32;
    for _ in 0..4 {
        let mut buf = vec![0u32; (size as usize).div_ceil(4).max(1)];
        // SAFETY: `buf` holds `size` bytes (or is a 4-byte probe when size is 0);
        // `size` is a valid in/out pointer. On "too small" the call sets `size`.
        let rc = unsafe {
            GetExtendedTcpTable(buf.as_mut_ptr().cast(), &mut size, 0, u32::from(family), TCP_TABLE_OWNER_PID_LISTENER, 0)
        };
        match rc {
            0 => return Some(buf),
            122 => {} // ERROR_INSUFFICIENT_BUFFER: retry with the size it asked for
            _ => return None,
        }
    }
    None
}

fn port_of(raw: u32) -> u16 {
    // The port sits in the low 16 bits, in network byte order.
    u16::from_be(u16::try_from(raw & 0xFFFF).unwrap_or(0))
}

fn rows<T: Copy>(buf: &[u32]) -> Vec<T> {
    let count = buf.first().copied().unwrap_or(0) as usize;
    let base = buf.as_ptr().cast::<u8>();
    let max = (buf.len() * 4).saturating_sub(4) / std::mem::size_of::<T>();
    (0..count.min(max))
        // SAFETY: the bounds were checked against the buffer length above; rows
        // are read unaligned so the 4-byte table header cannot misalign them.
        .map(|i| unsafe { std::ptr::read_unaligned(base.add(4 + i * std::mem::size_of::<T>()).cast::<T>()) })
        .collect()
}

/// # Errors
/// When the TCP table cannot be read.
pub fn listeners() -> Result<Vec<RawListener>, String> {
    // SAFETY: the pseudo handle of the current process needs no closing.
    let mine = TokenUserBuf::of(unsafe { GetCurrentProcess() }).ok_or("cannot read this process's user")?;
    let mut raw = Vec::new();
    let t4 = table(AF_INET).ok_or("cannot read the IPv4 listener table")?;
    for r in rows::<MIB_TCPROW_OWNER_PID>(&t4) {
        raw.push((Ipv4Addr::from(r.dwLocalAddr.to_ne_bytes()).to_string(), port_of(r.dwLocalPort), r.dwOwningPid));
    }
    if let Some(t6) = table(AF_INET6) {
        for r in rows::<MIB_TCP6ROW_OWNER_PID>(&t6) {
            raw.push((Ipv6Addr::from(r.ucLocalAddr).to_string(), port_of(r.dwLocalPort), r.dwOwningPid));
        }
    }
    let mut mine_cache = std::collections::HashMap::new();
    Ok(raw
        .into_iter()
        .filter(|(_, _, pid)| *mine_cache.entry(*pid).or_insert_with(|| owned_by(&mine, *pid)))
        .map(|(addr, port, pid)| RawListener { addr, port, pid: Some(pid) })
        .collect())
}

fn filetime_ms(ft: &FILETIME) -> Option<u64> {
    let ticks = (u64::from(ft.dwHighDateTime) << 32) | u64::from(ft.dwLowDateTime);
    (ticks / 10_000_000).checked_sub(FILETIME_TO_UNIX_SECS).map(|s| s * 1000)
}

/// Name and start time of `pid`. No working directory or parent on Windows.
#[must_use]
pub fn details(pid: u32) -> Option<ProcDetails> {
    // SAFETY: plain OpenProcess; a null result (no access) is handled.
    let h = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if h.is_null() {
        return None;
    }
    let h = Handle(h);
    let mut buf = [0u16; 1024];
    let mut len = 1024u32;
    // SAFETY: `buf` holds `len` UTF-16 units; the call updates `len` to the count written.
    let ok = unsafe { QueryFullProcessImageNameW(h.0, 0, buf.as_mut_ptr(), &mut len) };
    if ok == 0 {
        return None;
    }
    let path = String::from_utf16_lossy(&buf[..len as usize]);
    let file = path.rsplit('\\').next().unwrap_or(&path);
    let name = file.strip_suffix(".exe").unwrap_or(file).to_owned();
    let zero = FILETIME { dwLowDateTime: 0, dwHighDateTime: 0 };
    let (mut created, mut exited, mut kernel, mut user) = (zero, zero, zero, zero);
    // SAFETY: the four FILETIME out pointers are valid.
    let ok = unsafe { GetProcessTimes(h.0, &mut created, &mut exited, &mut kernel, &mut user) };
    let started_ts = (ok != 0).then(|| filetime_ms(&created)).flatten();
    Some(ProcDetails { name, cwd: None, started_ts, ppid: None })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_listener_of_this_test_appears_with_its_pid() {
        let sock = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = sock.local_addr().unwrap().port();
        let l = listeners().unwrap();
        assert!(l.iter().any(|x| x.port == port && x.pid == Some(std::process::id())));
        let d = details(std::process::id()).unwrap();
        assert!(!d.name.is_empty());
    }

    #[test]
    fn port_bytes_are_swapped() {
        assert_eq!(port_of(u32::from(3000u16.to_be())), 3000);
    }
}
