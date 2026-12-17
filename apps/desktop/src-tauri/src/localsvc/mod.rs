//! Local services (#172): what listens on this machine's loopback, and which
//! Docker containers publish a port.
//!
//! | file | what |
//! |---|---|
//! | `listen_mac`, `listen_linux`, `listen_windows` | the listening sockets of the current user, one backend per OS |
//! | `docker` | read-only `GET /containers/json` over the Docker socket |
//! | `merge` | joins a container to the socket on its published port |
//! | `project` | the project (git root, Astral project, Compose) each row belongs to |
//! | `stop` | stops one listening process, after a native confirmation |
//! | `probe` | one loopback HTTP request per port: status and title |
//!
//! Rules that hold for every file here: never read another process's argv or
//! environment (they carry secrets), never ask Docker for anything but the
//! container list, and build probe URLs in Rust from a port, never from text a
//! caller or a page supplied.

use std::net::IpAddr;
use std::sync::OnceLock;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use astral_mcp::services::{
    DockerState, DockerStatus, LocalService, ProcessInfo, ScanOptions, ServicesSnapshot,
};

pub mod docker;
#[cfg(any(target_os = "linux", test))]
pub mod listen_linux;
#[cfg(target_os = "macos")]
pub mod listen_mac;
#[cfg(target_os = "windows")]
pub mod listen_windows;
pub mod merge;
pub mod probe;
pub mod project;
pub mod relevance;
pub mod stop;

/// More services than this are cut and the snapshot says so.
pub const MAX_SERVICES: usize = 256;
/// Discovery (sockets and Docker run together) must finish inside this.
const DISCOVERY_BUDGET: Duration = Duration::from_secs(3);
/// The probe phase has its own budget.
const PROBE_BUDGET: Duration = Duration::from_secs(3);
/// A scan newer than this is reused by IPC and MCP callers alike.
const CACHE_TTL: Duration = Duration::from_secs(2);
/// Processes Astral starts itself; their sockets are not the developer's.
const OWN_HELPERS: [&str; 2] = ["astral-mcp", "astrald"];

/// One listening socket, before it is grouped by port.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RawListener {
    /// `*` for a wildcard bind (lsof's spelling), else a numeric address.
    pub addr: String,
    pub port: u16,
    pub pid: Option<u32>,
}

/// What an OS tells about one process, without reading its argv or environment.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ProcDetails {
    pub name: String,
    pub cwd: Option<String>,
    pub started_ts: Option<u64>,
    pub ppid: Option<u32>,
}

/// True for a bind a local client can reach: loopback or a wildcard. A bind to
/// one LAN address is not a local service.
#[must_use]
pub fn addr_is_local(addr: &str) -> bool {
    if addr == "*" {
        return true;
    }
    addr.trim_matches(|c| c == '[' || c == ']')
        .parse::<IpAddr>()
        .is_ok_and(|ip| ip.is_loopback() || ip.is_unspecified())
}

/// Unix time in milliseconds.
#[must_use]
pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
}

/// Groups listeners by port into rows (one per port), dropping non-local
/// binds. Pure: the process details come in through `details`.
#[must_use]
pub fn group_listeners(
    raw: &[RawListener],
    details: &dyn Fn(u32) -> Option<ProcDetails>,
    own_pid: u32,
    exclude_self: bool,
) -> (Vec<LocalService>, bool) {
    let mut rows: Vec<LocalService> = Vec::new();
    let mut cache: std::collections::HashMap<u32, Option<ProcDetails>> = std::collections::HashMap::new();
    for l in raw.iter().filter(|l| addr_is_local(&l.addr)) {
        let det = l.pid.and_then(|p| cache.entry(p).or_insert_with(|| details(p)).clone());
        if exclude_self {
            if l.pid == Some(own_pid) {
                continue;
            }
            if let Some(d) = &det {
                if d.ppid == Some(own_pid) || OWN_HELPERS.contains(&d.name.as_str()) {
                    continue;
                }
            }
        }
        let key = format!("p:{}", l.port);
        let row = if let Some(r) = rows.iter_mut().find(|r| r.key == key) {
            r
        } else {
            rows.push(LocalService { key, port: Some(l.port), ..LocalService::default() });
            let last = rows.len() - 1;
            &mut rows[last]
        };
        if !row.addrs.contains(&l.addr) {
            row.addrs.push(l.addr.clone());
        }
        if row.process.is_none() {
            if let (Some(pid), Some(d)) = (l.pid, det) {
                row.process = Some(ProcessInfo {
                    pid,
                    name: d.name,
                    cwd: d.cwd,
                    started_ts: d.started_ts,
                });
            }
        }
    }
    rows.sort_by_key(|r| r.port);
    let truncated = rows.len() > MAX_SERVICES;
    rows.truncate(MAX_SERVICES);
    (rows, truncated)
}

/// Where the Docker lookup finds its inputs. Passed in so tests never touch
/// the process environment.
#[derive(Debug, Clone, Default)]
pub struct Env {
    pub docker_host: Option<String>,
    pub home: Option<std::path::PathBuf>,
    pub xdg_runtime_dir: Option<std::path::PathBuf>,
}

impl Env {
    #[must_use]
    pub fn from_process() -> Self {
        Self {
            docker_host: std::env::var("DOCKER_HOST").ok().filter(|s| !s.is_empty()),
            home: dirs::home_dir(),
            xdg_runtime_dir: std::env::var_os("XDG_RUNTIME_DIR").map(Into::into),
        }
    }
}

/// The listening sockets of the current user on this OS.
async fn listeners() -> Result<(Vec<RawListener>, Box<dyn Fn(u32) -> Option<ProcDetails> + Send + Sync>), String> {
    #[cfg(target_os = "macos")]
    {
        let raw = tokio::task::spawn_blocking(listen_mac::listeners).await.map_err(|e| e.to_string())??;
        Ok((raw, Box::new(listen_mac::details)))
    }
    #[cfg(target_os = "linux")]
    {
        let raw = tokio::task::spawn_blocking(listen_linux::listeners).await.map_err(|e| e.to_string())??;
        Ok((raw, Box::new(listen_linux::details)))
    }
    #[cfg(target_os = "windows")]
    {
        let raw = tokio::task::spawn_blocking(listen_windows::listeners).await.map_err(|e| e.to_string())??;
        Ok((raw, Box::new(listen_windows::details)))
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "windows")))]
    {
        Err("listing local services is not supported on this OS".to_owned())
    }
}

/// One uncached scan. `backoff` is the Docker failure memory.
pub async fn scan_with(opts: ScanOptions, env: &Env, backoff: &docker::Backoff) -> ServicesSnapshot {
    let mut notes = Vec::new();
    let discovery = tokio::time::timeout(DISCOVERY_BUDGET, async {
        tokio::join!(listeners(), docker::list(env, opts.include_stopped, backoff))
    })
    .await;
    let mut snap = ServicesSnapshot { ts: now_ms(), ..ServicesSnapshot::default() };
    let Ok((listen, dock)) = discovery else {
        snap.notes.push("scan timed out".to_owned());
        snap.docker = DockerStatus { state: DockerState::Unreachable, socket: None, error: Some("timeout".into()) };
        return snap;
    };
    let mut rows = Vec::new();
    match listen {
        Ok((raw, details)) => {
            let (r, truncated) = group_listeners(&raw, &*details, std::process::id(), opts.exclude_self);
            rows = r;
            snap.truncated = truncated;
        }
        Err(e) => notes.push(format!("listening ports: {e}")),
    }
    notes.extend(dock.notes);
    snap.docker = dock.status;
    snap.services = merge::merge(rows, dock.containers, opts.include_all, opts.include_stopped);
    relevance::mark(&mut snap.services, dirs::home_dir().as_deref(), std::process::id());
    // Folder checks (a few stats per row), kept off the async threads.
    let mut services = std::mem::take(&mut snap.services);
    services = tokio::task::spawn_blocking(move || {
        project::annotate(&mut services, dirs::home_dir().as_deref());
        services
    })
    .await
    .unwrap_or_default();
    snap.services = services;
    if snap.services.len() > MAX_SERVICES {
        snap.services.truncate(MAX_SERVICES);
        snap.truncated = true;
    }
    snap.notes = notes;
    if opts.probe {
        let timed = tokio::time::timeout(PROBE_BUDGET, probe::probe_services(&mut snap.services, None, &std::collections::HashMap::new())).await;
        if timed.is_err() {
            snap.notes.push("probing timed out".to_owned());
        }
    }
    snap
}

/// Single-row probes (`Check`) allowed at once.
const PROBE_KEY_CONCURRENCY: usize = 4;

struct CacheEntry {
    at: Instant,
    key: (bool, bool, bool),
    snap: ServicesSnapshot,
}

/// Scans with the real environment, single-flight and cached for two seconds:
/// every IPC and MCP caller shares one scan.
pub async fn scan(opts: ScanOptions) -> ServicesSnapshot {
    static CACHE: OnceLock<tokio::sync::Mutex<Option<CacheEntry>>> = OnceLock::new();
    static BACKOFF: OnceLock<docker::Backoff> = OnceLock::new();
    let cache = CACHE.get_or_init(|| tokio::sync::Mutex::new(None));
    let backoff = BACKOFF.get_or_init(docker::Backoff::default);
    let key = (opts.include_stopped, opts.include_all, opts.exclude_self);
    // Held across the scan on purpose: a second caller waits and reuses it.
    let mut guard = cache.lock().await;
    let base = match guard.as_ref() {
        Some(e) if e.key == key && e.at.elapsed() < CACHE_TTL => e.snap.clone(),
        _ => {
            let snap = scan_with(ScanOptions { probe: false, ..opts }, &Env::from_process(), backoff).await;
            *guard = Some(CacheEntry { at: Instant::now(), key, snap: snap.clone() });
            snap
        }
    };
    drop(guard);
    remember(&base);
    let mut snap = base;
    if opts.probe {
        let timed = tokio::time::timeout(PROBE_BUDGET, probe::probe_services(&mut snap.services, Some(probe::global()), &std::collections::HashMap::new())).await;
        if timed.is_err() {
            snap.notes.push("probing timed out".to_owned());
        }
    }
    snap
}

fn last_slot() -> &'static std::sync::Mutex<Option<ServicesSnapshot>> {
    static LAST: OnceLock<std::sync::Mutex<Option<ServicesSnapshot>>> = OnceLock::new();
    LAST.get_or_init(|| std::sync::Mutex::new(None))
}

/// Keeps the newest unfiltered snapshot so a single-row probe can be checked
/// against a service this user's own scan found. That includes listeners that
/// are not `relevant` and were never shown: they are still this user's own
/// processes on loopback, and the probe URL is built from the port alone.
fn remember(snap: &ServicesSnapshot) {
    if let Ok(mut g) = last_slot().lock() {
        *g = Some(snap.clone());
    }
}

/// The port and addresses of `key` in the last snapshot. A key that was never
/// listed is refused: the caller cannot make Astral probe an arbitrary port.
///
/// # Errors
///
/// When there is no snapshot, the key is not in it, or the row has no port.
pub fn probe_target(snap: Option<&ServicesSnapshot>, key: &str) -> Result<(u16, Vec<String>), String> {
    let snap = snap.ok_or("no scan yet; scan first")?;
    let row = snap.services.iter().find(|s| s.key == key).ok_or("unknown service key")?;
    let port = row.port.ok_or("this service has no port to probe")?;
    Ok((port, row.addrs.clone()))
}

/// Probes one service of the last scan, bypassing the probe cache. `health`
/// maps a port to the project's configured health path.
///
/// # Errors
///
/// See [`probe_target`].
pub async fn probe_key(key: &str, health: &std::collections::HashMap<u16, String>) -> Result<astral_mcp::services::Probe, String> {
    // Held for the whole check: at most a few single-row probes run at once,
    // however fast the caller clicks.
    static GATE: OnceLock<tokio::sync::Semaphore> = OnceLock::new();
    let gate = GATE.get_or_init(|| tokio::sync::Semaphore::new(PROBE_KEY_CONCURRENCY));
    let _permit = gate.acquire().await.map_err(|_| "probing unavailable".to_owned())?;
    let (port, addrs, container) = {
        let g = last_slot().lock().map_err(|_| "scan state unavailable".to_owned())?;
        let (port, addrs) = probe_target(g.as_ref(), key)?;
        let row = g.as_ref().and_then(|s| s.services.iter().find(|r| r.key == key)).cloned().unwrap_or_default();
        (port, addrs, row)
    };
    if let Some(skip) = probe::skipped_for(&container, port) {
        return Ok(skip);
    }
    Ok(probe::probe_port(port, &addrs, health.get(&port).map(String::as_str)).await)
}

/// Scan for the panel: probes only the rows it returns, and keeps only the
/// `relevant` ones unless `include_all`.
pub async fn scan_view(opts: ScanOptions, include_all: bool) -> ServicesSnapshot {
    scan_view_with(opts, include_all, None, &std::collections::HashMap::new()).await
}

/// [`scan_view`] that can also keep one `port` (before probing) and probe with
/// the projects' health paths.
pub async fn scan_view_with(opts: ScanOptions, include_all: bool, port: Option<u16>, health: &std::collections::HashMap<u16, String>) -> ServicesSnapshot {
    let mut snap = scan(ScanOptions { probe: false, include_all, ..opts }).await;
    if !include_all {
        snap.services.retain(|s| s.relevant);
    }
    if let Some(p) = port {
        snap.services.retain(|s| s.port == Some(p));
    }
    if opts.probe {
        let timed = tokio::time::timeout(PROBE_BUDGET, probe::probe_services(&mut snap.services, Some(probe::global()), health)).await;
        if timed.is_err() {
            snap.notes.push("probing timed out".to_owned());
        }
    }
    snap
}

/// What `services_list` asks for, as a view (the MCP host side).
pub async fn scan_request(req: &astral_mcp::services::ServicesRequest) -> ServicesSnapshot {
    let health: std::collections::HashMap<u16, String> = req.health.iter().map(|(p, h)| (*p, h.clone())).collect();
    let opts = ScanOptions { probe: req.probe, include_stopped: req.include_stopped, ..ScanOptions::default() };
    scan_view_with(opts, req.include_all, req.port, &health).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn probe_target_refuses_unknown_keys() {
        let snap = ServicesSnapshot {
            services: vec![
                LocalService { key: "p:3000".into(), port: Some(3000), addrs: vec!["127.0.0.1".into()], ..LocalService::default() },
                LocalService { key: "c:abc".into(), ..LocalService::default() },
            ],
            ..ServicesSnapshot::default()
        };
        assert_eq!(probe_target(Some(&snap), "p:3000").unwrap(), (3000, vec!["127.0.0.1".to_owned()]));
        assert!(probe_target(Some(&snap), "p:9999").is_err());
        assert!(probe_target(Some(&snap), "c:abc").is_err());
        assert!(probe_target(None, "p:3000").is_err());
    }

    fn l(addr: &str, port: u16, pid: u32) -> RawListener {
        RawListener { addr: addr.into(), port, pid: Some(pid) }
    }

    #[test]
    fn lan_only_binds_are_not_local() {
        assert!(addr_is_local("127.0.0.1"));
        assert!(addr_is_local("::1"));
        assert!(addr_is_local("[::1]"));
        assert!(addr_is_local("*"));
        assert!(addr_is_local("0.0.0.0"));
        assert!(addr_is_local("::"));
        assert!(!addr_is_local("192.168.1.20"));
        assert!(!addr_is_local("10.0.0.5"));
        assert!(!addr_is_local("fe80::1"));
    }

    #[test]
    fn grouping_merges_addresses_and_drops_lan_and_self() {
        let raw = vec![
            l("127.0.0.1", 3000, 10),
            l("::1", 3000, 10),
            l("192.168.1.20", 4000, 11),
            l("*", 5000, 99),
            l("*", 6000, 12),
            l("*", 6001, 13),
            l("*", 6002, 14),
        ];
        let det = |pid: u32| match pid {
            10 => Some(ProcDetails { name: "node".into(), cwd: Some("/w".into()), ..ProcDetails::default() }),
            12 => Some(ProcDetails { name: "astral-mcp".into(), ..ProcDetails::default() }),
            13 => Some(ProcDetails { name: "child".into(), ppid: Some(99), ..ProcDetails::default() }),
            14 => Some(ProcDetails { name: "python".into(), ..ProcDetails::default() }),
            _ => None,
        };
        let (rows, truncated) = group_listeners(&raw, &det, 99, true);
        assert!(!truncated);
        let ports: Vec<_> = rows.iter().map(|r| r.port.unwrap()).collect();
        assert_eq!(ports, vec![3000, 6002]);
        assert_eq!(rows[0].addrs, vec!["127.0.0.1", "::1"]);
        assert_eq!(rows[0].process.as_ref().unwrap().name, "node");
        let (rows, _) = group_listeners(&raw, &det, 99, false);
        assert_eq!(rows.len(), 5);
    }

    #[test]
    fn grouping_caps_at_the_limit() {
        let raw: Vec<_> = (0..300u16).map(|i| l("127.0.0.1", 2000 + i, 1)).collect();
        let (rows, truncated) = group_listeners(&raw, &|_| None, 0, false);
        assert_eq!(rows.len(), MAX_SERVICES);
        assert!(truncated);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_listener_of_this_test_appears_with_its_pid() {
        let sock = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = sock.local_addr().unwrap().port();
        let snap = scan_with(
            ScanOptions { exclude_self: false, ..ScanOptions::default() },
            &Env { docker_host: Some("unix:///nonexistent/astral-test.sock".into()), ..Env::default() },
            &docker::Backoff::default(),
        )
        .await;
        let row = snap.services.iter().find(|s| s.port == Some(port)).expect("listener in the scan");
        assert_eq!(row.process.as_ref().map(|p| p.pid), Some(std::process::id()));
        assert!(row.addrs.iter().any(|a| a == "127.0.0.1"));
        assert_eq!(snap.docker.state, DockerState::Absent);
    }
}
