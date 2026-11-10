//! The plugin registry directory (SDK §3, `Astral_Plugins.md` §3.2).
//!
//! `<data_dir>/astral/plugins/registry/<id>.json`, one file per running
//! plugin. **A file authorizes nothing**: it says "something claiming to be
//! `<id>` listens on this port". The broker still checks the manifest, and
//! trust only comes from pairing.
//!
//! What is refused here, and why:
//!
//! - anything that is not a regular file (a symlink could point the scan at a
//!   file elsewhere), larger than 16 KB, or (Unix) owned by another user;
//! - a file whose name is not `<valid id>.json` or whose `id` differs from it;
//! - `astral_plugin` other than `1`, port 0, pid 0;
//! - a pid that is not alive — and that file is deleted (§3.2.2).

use crate::{valid_plugin_id, PluginError};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// Largest registry file read.
const MAX_FILE: u64 = 16 * 1024;

/// One registry file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RegistryEntry {
    /// Must be `1`.
    pub astral_plugin: u32,
    /// The plugin id; also the file stem and the manifest's `service_id`.
    pub id: String,
    /// Display name (the manifest's `service_name` is preferred).
    #[serde(default)]
    pub name: String,
    /// Declared type.
    #[serde(rename = "type")]
    pub plugin_type: String,
    /// Informative.
    #[serde(default)]
    pub version: String,
    /// The plugin's pid.
    pub pid: u32,
    /// Loopback port.
    pub port: u16,
    /// Epoch seconds.
    #[serde(default)]
    pub started_at: i64,
    /// `current_exe()` of the plugin. Only used to launch it after a pairing
    /// stored it (§3.2.4).
    #[serde(default)]
    pub exe: Option<String>,
    /// Informative; the manifest is always fetched from
    /// `/.well-known/uadp.json`.
    #[serde(default)]
    pub manifest: Option<String>,
}

/// The outcome of one directory scan.
#[derive(Debug, Default)]
pub struct Scan {
    /// Valid entries with a live pid.
    pub entries: Vec<RegistryEntry>,
    /// Ids whose file was removed because their pid was dead.
    pub removed: Vec<String>,
    /// Files ignored, with the reason (for the debug log).
    pub ignored: Vec<(PathBuf, String)>,
}

/// The default registry directory.
#[must_use]
pub fn default_dir() -> Option<PathBuf> {
    dirs::data_dir().map(|d| d.join("astral").join("plugins").join("registry"))
}

/// Read and validate one registry file.
///
/// # Errors
///
/// [`PluginError::Contract`] naming the rule broken.
pub fn read_entry(path: &Path) -> Result<RegistryEntry, PluginError> {
    let bad = |why: &str| Err(PluginError::Contract(format!("registry file {}: {why}", path.display())));
    let Some(stem) = path
        .file_name()
        .and_then(|n| n.to_str())
        .and_then(|n| n.strip_suffix(".json"))
    else {
        return bad("not a .json file");
    };
    if !valid_plugin_id(stem) {
        return bad("file name is not a plugin id");
    }
    let meta = std::fs::symlink_metadata(path).map_err(|e| PluginError::Storage(e.to_string()))?;
    if !meta.file_type().is_file() {
        return bad("not a regular file");
    }
    if meta.len() > MAX_FILE {
        return bad("too large");
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        // SAFETY: `geteuid` has no preconditions and cannot fail.
        let me = unsafe { libc::geteuid() };
        if meta.uid() != me {
            return bad("owned by another user");
        }
    }
    let bytes = std::fs::read(path).map_err(|e| PluginError::Storage(e.to_string()))?;
    let entry: RegistryEntry =
        serde_json::from_slice(&bytes).map_err(|e| PluginError::Contract(format!("registry file {stem}: {e}")))?;
    if entry.astral_plugin != 1 {
        return bad("astral_plugin is not 1");
    }
    if entry.id != stem {
        return bad("id differs from the file name");
    }
    if entry.port == 0 || entry.pid == 0 {
        return bad("port or pid is 0");
    }
    if entry.plugin_type.is_empty() || entry.plugin_type.len() > 32 || entry.name.len() > 128 || entry.version.len() > 64 {
        return bad("type, name or version out of bounds");
    }
    if entry.exe.as_deref().is_some_and(|e| e.len() > 4096 || !Path::new(e).is_absolute()) {
        return bad("exe is not an absolute path");
    }
    Ok(entry)
}

/// Scan `dir`. Entries with a dead pid are deleted; a missing directory is an
/// empty scan.
#[must_use]
pub fn scan(dir: &Path) -> Scan {
    scan_with(dir, pid_alive)
}

/// [`scan`] with an injectable liveness check (tests).
pub fn scan_with(dir: &Path, alive: impl Fn(u32) -> bool) -> Scan {
    let mut out = Scan::default();
    let Ok(rd) = std::fs::read_dir(dir) else { return out };
    let mut paths: Vec<PathBuf> = rd
        .filter_map(Result::ok)
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|e| e == "json"))
        .collect();
    paths.sort();
    for path in paths {
        match read_entry(&path) {
            Ok(entry) if alive(entry.pid) => out.entries.push(entry),
            Ok(entry) => {
                if let Err(e) = std::fs::remove_file(&path) {
                    tracing::debug!(error = %e, id = %entry.id, "plugins: could not remove a stale registry file");
                }
                out.removed.push(entry.id);
            }
            Err(e) => out.ignored.push((path, e.to_string())),
        }
    }
    out
}

/// Whether a process with this pid exists.
#[cfg(unix)]
#[must_use]
pub fn pid_alive(pid: u32) -> bool {
    let Ok(pid) = libc::pid_t::try_from(pid) else { return false };
    if pid <= 0 {
        return false;
    }
    // SAFETY: signal 0 performs only the existence and permission checks; it
    // delivers nothing. `pid` is positive, so this never targets a group.
    let rc = unsafe { libc::kill(pid, 0) };
    rc == 0 || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM)
}

/// Whether a process with this pid exists.
#[cfg(windows)]
#[must_use]
pub fn pid_alive(pid: u32) -> bool {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};
    const STILL_ACTIVE: u32 = 259;
    if pid == 0 {
        return false;
    }
    // SAFETY: plain Win32 calls. The handle is checked for null before use and
    // closed exactly once; `code` outlives the call that writes it.
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if h.is_null() {
            return false;
        }
        let mut code: u32 = 0;
        let ok = GetExitCodeProcess(h, &raw mut code) != 0;
        CloseHandle(h);
        ok && code == STILL_ACTIVE
    }
}

/// Whether a process with this pid exists (unsupported platform: assume so;
/// the manifest check still has to pass).
#[cfg(not(any(unix, windows)))]
#[must_use]
pub fn pid_alive(_pid: u32) -> bool {
    true
}

/// Whether the process in a registry file really is what answers on its port.
///
/// A registry file is writable by any local process of the user, so before the
/// pairing token goes to `127.0.0.1:<port>` the pid must be alive AND own the
/// listening socket on that port; otherwise another process could squat the
/// port and read the bearer.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Owner {
    /// The pid is alive and owns a listening socket on the port.
    Verified,
    /// The pid is alive, but this platform (or this process's permissions)
    /// cannot tell who owns the port. Only the liveness half was checked.
    Unverified,
    /// The pid is dead.
    Dead,
    /// The pid is alive but does not own a listening socket on the port.
    NotOwner,
}

impl Owner {
    /// Whether a bearer may be sent to the port.
    #[must_use]
    pub fn trusted(self) -> bool {
        matches!(self, Self::Verified | Self::Unverified)
    }
}

/// Check a registry entry's `pid` against its `port`.
///
/// Linux reads `/proc/net/tcp{,6}` and `/proc/<pid>/fd`. macOS has no
/// ownership check without a hand-declared `socket_fdinfo` layout, and Windows
/// is not done yet (TODO: `GetExtendedTcpTable` with `TCP_TABLE_OWNER_PID_LISTENER`),
/// so both report [`Owner::Unverified`] for a live pid.
#[must_use]
pub fn port_owner(pid: u32, port: u16) -> Owner {
    if !pid_alive(pid) {
        return Owner::Dead;
    }
    #[cfg(target_os = "linux")]
    {
        linux_owner(pid, port)
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = port;
        Owner::Unverified
    }
}

#[cfg(target_os = "linux")]
fn linux_owner(pid: u32, port: u16) -> Owner {
    let mut inodes: Vec<u64> = Vec::new();
    for table in ["/proc/net/tcp", "/proc/net/tcp6"] {
        if let Ok(text) = std::fs::read_to_string(table) {
            inodes.extend(listening_inodes(&text, port));
        }
    }
    let Ok(fds) = std::fs::read_dir(format!("/proc/{pid}/fd")) else {
        // Another user's process, or it just exited: cannot tell.
        return if pid_alive(pid) { Owner::Unverified } else { Owner::Dead };
    };
    let owns = fds
        .filter_map(Result::ok)
        .filter_map(|e| std::fs::read_link(e.path()).ok())
        .filter_map(|l| socket_inode(&l.to_string_lossy()))
        .any(|i| inodes.contains(&i));
    if owns {
        Owner::Verified
    } else {
        Owner::NotOwner
    }
}

/// Inodes of the sockets in a `/proc/net/tcp`-style table that are listening
/// on `port` (`st` = `0A`).
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn listening_inodes(table: &str, port: u16) -> Vec<u64> {
    table
        .lines()
        .skip(1)
        .filter_map(|line| {
            let f: Vec<&str> = line.split_whitespace().collect();
            let local = f.get(1)?;
            let state = f.get(3)?;
            let inode = f.get(9)?.parse::<u64>().ok()?;
            let local_port = u16::from_str_radix(local.rsplit(':').next()?, 16).ok()?;
            (*state == "0A" && local_port == port && inode != 0).then_some(inode)
        })
        .collect()
}

/// `socket:[12345]` → `12345`.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn socket_inode(link: &str) -> Option<u64> {
    link.strip_prefix("socket:[")?.strip_suffix(']')?.parse().ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn proc_net_tcp_parsing_finds_only_listeners_on_the_port() {
        let table = "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n\
   0: 0100007F:C243 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 55555 1 0 100 0\n\
   1: 0100007F:C243 0100007F:9999 01 00000000:00000000 00:00000000 00000000  1000        0 66666 1 0 100 0\n\
   2: 0100007F:1F90 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 77777 1 0 100 0\n";
        assert_eq!(listening_inodes(table, 0xC243), vec![55555]);
        assert!(listening_inodes(table, 1).is_empty());
        assert_eq!(socket_inode("socket:[55555]"), Some(55555));
        assert_eq!(socket_inode("/dev/null"), None);
    }

    #[test]
    fn a_dead_pid_is_not_trusted_and_a_live_one_is_not_dead() {
        assert_eq!(port_owner(0, 49731), Owner::Dead);
        assert!(!port_owner(u32::MAX, 49731).trusted());
        // Our own process owns no listener on this port: never `Dead`, and on
        // Linux it is positively `NotOwner`.
        let own = port_owner(std::process::id(), 1);
        assert_ne!(own, Owner::Dead);
        #[cfg(target_os = "linux")]
        assert_eq!(own, Owner::NotOwner);
    }

    #[test]
    fn a_reaped_child_is_dead() {
        let mut child = std::process::Command::new(if cfg!(windows) { "cmd" } else { "true" })
            .args(if cfg!(windows) { vec!["/C", "exit"] } else { vec![] })
            .spawn()
            .unwrap();
        let pid = child.id();
        child.wait().unwrap();
        assert_eq!(port_owner(pid, 49731), Owner::Dead);
    }

    fn write(dir: &Path, name: &str, v: &serde_json::Value) -> PathBuf {
        let p = dir.join(name);
        std::fs::write(&p, v.to_string()).unwrap();
        p
    }

    fn entry(id: &str, pid: u32) -> serde_json::Value {
        serde_json::json!({ "astral_plugin": 1, "id": id, "name": "HomeFi", "type": "music", "version": "1.6.0",
          "pid": pid, "port": 49731, "started_at": 1, "exe": "/Applications/HomeFi.app/Contents/MacOS/HomeFi",
          "manifest": "/.well-known/uadp.json" })
    }

    #[test]
    fn our_own_pid_is_alive_and_an_absurd_one_is_not() {
        assert!(pid_alive(std::process::id()));
        assert!(!pid_alive(0));
        assert!(!pid_alive(u32::MAX));
    }

    #[test]
    fn a_dead_pid_is_ignored_and_its_file_removed() {
        let dir = tempfile::tempdir().unwrap();
        let live = write(dir.path(), "homefi.json", &entry("homefi", 10));
        let dead = write(dir.path(), "other.json", &entry("other", 20));
        let scan = scan_with(dir.path(), |pid| pid == 10);
        assert_eq!(scan.entries.len(), 1);
        assert_eq!(scan.entries[0].id, "homefi");
        assert_eq!(scan.removed, vec!["other".to_owned()]);
        assert!(live.exists());
        assert!(!dead.exists());
    }

    #[test]
    fn malformed_files_are_ignored_not_trusted() {
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), "a.json", &entry("b", 1)); // id mismatch
        let mut v = entry("c", 1);
        v["astral_plugin"] = 2.into();
        write(dir.path(), "c.json", &v);
        let mut v = entry("d", 1);
        v["port"] = 0.into();
        write(dir.path(), "d.json", &v);
        let mut v = entry("e", 1);
        v["exe"] = "relative/bin".into();
        write(dir.path(), "e.json", &v);
        write(dir.path(), "Bad.json", &entry("Bad", 1));
        std::fs::write(dir.path().join("f.json"), "{ not json").unwrap();
        std::fs::write(dir.path().join("g.json"), " ".repeat(20_000)).unwrap();
        let scan = scan_with(dir.path(), |_| true);
        assert!(scan.entries.is_empty(), "{:?}", scan.entries);
        assert_eq!(scan.ignored.len(), 7);
        assert!(scan.removed.is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn a_symlink_is_not_followed() {
        let dir = tempfile::tempdir().unwrap();
        let elsewhere = tempfile::tempdir().unwrap();
        let target = write(elsewhere.path(), "homefi.json", &entry("homefi", 1));
        std::os::unix::fs::symlink(&target, dir.path().join("homefi.json")).unwrap();
        let scan = scan_with(dir.path(), |_| true);
        assert!(scan.entries.is_empty());
        assert_eq!(scan.ignored.len(), 1);
    }

    #[test]
    fn a_missing_directory_is_an_empty_scan() {
        let scan = scan(Path::new("/nonexistent/astral/plugins/registry"));
        assert!(scan.entries.is_empty() && scan.ignored.is_empty());
    }
}
