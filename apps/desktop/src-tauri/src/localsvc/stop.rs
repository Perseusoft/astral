//! Stops one listening process of the Local services list (Unix only).
//!
//! The webview names a row (`p:<port>`), never a pid: the owner of the port is
//! looked up again here, vetted, shown in a native confirmation the webview
//! cannot answer, looked up a second time (the process may have changed while
//! the dialog was open) and only then signalled. SIGTERM by default; SIGKILL
//! only with `force`, after the process ignored SIGTERM and a second
//! confirmation. The decision logic is generic over [`StopHost`] so tests run it
//! with a fake host and never signal a real process.

use std::time::Duration;

use serde::Serialize;

use super::ProcDetails;

/// How long a process gets to exit after SIGTERM.
pub const TERM_WAIT: Duration = Duration::from_secs(3);
/// How long after SIGKILL.
pub const KILL_WAIT: Duration = Duration::from_secs(1);
const POLL: Duration = Duration::from_millis(100);
/// Levels of the process tree compared with Astral's own.
const ANCESTOR_DEPTH: usize = 6;
const OWN_ANCESTOR_DEPTH: usize = 3;
/// Shells are shared by everything started from one terminal; they do not make
/// a process "part of Astral".
const SHELLS: [&str; 8] = ["sh", "bash", "zsh", "fish", "dash", "login", "tmux", "screen"];

/// What a stop did. `confirmed: false` means the user declined and nothing was sent.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StopResult {
    pub key: String,
    pub pid: u32,
    pub name: String,
    pub port: u16,
    pub confirmed: bool,
    /// `SIGTERM` or `SIGKILL`; absent when nothing was sent.
    pub signal: Option<String>,
    /// The process was still alive when the wait ended.
    pub still_running: bool,
}

/// What the stop logic needs from the machine.
#[allow(async_fn_in_trait)] // only used with concrete hosts
pub trait StopHost {
    fn own_pid(&self) -> u32;
    fn my_uid(&self) -> u32;
    /// Distinct pids with a local listening socket on `port`, looked up now.
    async fn owners(&self, port: u16) -> Result<Vec<u32>, String>;
    fn details(&self, pid: u32) -> Option<ProcDetails>;
    fn uid_of(&self, pid: u32) -> Option<u32>;
    /// Display name of the project around `cwd`, if any.
    fn project_name(&self, cwd: &str) -> Option<String>;
    /// The native confirmation. `false` on cancel, close, timeout or no dialog.
    async fn confirm(&self, title: &str, message: String, ok: &str) -> bool;
    fn signal(&self, pid: u32, force: bool) -> Result<(), String>;
    fn alive(&self, pid: u32) -> bool;
    async fn sleep(&self, d: Duration);
}

/// Text from a process or a folder, safe to put in a dialog.
fn plain(s: &str) -> String {
    s.chars().map(|c| if c.is_control() { ' ' } else { c }).filter(|c| !astral_mcp::services::is_invisible_format(*c)).take(120).collect()
}

fn names(h: &impl StopHost, pid: u32, depth: usize) -> Vec<(u32, String)> {
    let mut out = Vec::new();
    let mut cur = pid;
    for _ in 0..depth {
        let Some(ppid) = h.details(cur).and_then(|d| d.ppid).filter(|p| *p > 1) else { break };
        let Some(d) = h.details(ppid) else { break };
        out.push((ppid, d.name));
        cur = ppid;
    }
    out
}

/// Refuses what must never be stopped from here. Returns the process.
fn vet(h: &impl StopHost, pid: u32) -> Result<ProcDetails, String> {
    if pid <= 1 || i32::try_from(pid).is_err() {
        return Err("refusing to stop a system process".to_owned());
    }
    let own = h.own_pid();
    if pid == own {
        return Err("that is Astral itself".to_owned());
    }
    if h.uid_of(pid) != Some(h.my_uid()) {
        return Err("that process is not owned by your user".to_owned());
    }
    let det = h.details(pid).ok_or("that process is gone or cannot be inspected")?;
    // Astral's parent chain (the dev toolchain that started it), shells aside.
    let own_anc: Vec<u32> = names(h, own, OWN_ANCESTOR_DEPTH).into_iter().filter(|(_, n)| !SHELLS.contains(&n.as_str())).map(|(p, _)| p).collect();
    if own_anc.contains(&pid) {
        return Err("that process started Astral".to_owned());
    }
    let tgt_anc = names(h, pid, ANCESTOR_DEPTH);
    if det.ppid == Some(own) || tgt_anc.iter().any(|(p, _)| *p == own || own_anc.contains(p)) {
        return Err("that process belongs to Astral or its dev toolchain".to_owned());
    }
    Ok(det)
}

/// The single pid on `port`, or why there is none.
async fn resolve(h: &impl StopHost, port: u16) -> Result<u32, String> {
    let mut pids = h.owners(port).await?;
    pids.sort_unstable();
    pids.dedup();
    match pids.as_slice() {
        [] => Err(format!("nothing is listening on :{port} any more")),
        [one] => Ok(*one),
        _ => Err(format!("more than one process listens on :{port}; stop it from a terminal")),
    }
}

/// Parses `p:<port>`. A container row gets its own advice.
fn port_of(key: &str) -> Result<u16, String> {
    if key.starts_with("c:") {
        return Err("stop containers with docker/OrbStack".to_owned());
    }
    key.strip_prefix("p:").and_then(|p| p.parse::<u16>().ok()).filter(|p| *p != 0).ok_or_else(|| "unknown service key".to_owned())
}

async fn wait_gone(h: &impl StopHost, pid: u32, total: Duration) -> bool {
    let mut waited = Duration::ZERO;
    loop {
        if !h.alive(pid) {
            return true;
        }
        if waited >= total {
            return false;
        }
        h.sleep(POLL).await;
        waited += POLL;
    }
}

/// The stop flow. See the module docs.
///
/// # Errors
///
/// For a container, an unknown key or port, a process that is not the user's,
/// is Astral's or a system one, a listener that changed during the dialog, or
/// a signal that could not be sent.
pub async fn stop_with(h: &impl StopHost, key: &str, force: bool) -> Result<StopResult, String> {
    let port = port_of(key)?;
    let pid = resolve(h, port).await?;
    let det = vet(h, pid)?;
    let started = det.started_ts;
    let place = det.cwd.as_deref().map(|c| h.project_name(c).map_or_else(|| plain(c), |n| plain(&n)));
    let place = place.map_or_else(String::new, |p| format!(" in {p}"));
    let name = plain(&det.name);
    let mut result = StopResult { key: key.to_owned(), pid, name: name.clone(), port, confirmed: false, signal: None, still_running: false };

    let msg = format!("Stop {name} (pid {pid}) listening on :{port}{place}?");
    if !h.confirm("Stop local service", msg, "Stop").await {
        return Ok(result);
    }
    result.confirmed = true;
    // The dialog can stay open a long time: the same process must still own the port.
    recheck(h, port, pid, started).await?;
    h.signal(pid, false)?;
    result.signal = Some("SIGTERM".to_owned());
    result.still_running = !wait_gone(h, pid, TERM_WAIT).await;
    if !result.still_running || !force {
        return Ok(result);
    }

    let msg = format!("{name} (pid {pid}) did not exit after SIGTERM. Force it to quit with SIGKILL? Unsaved work in it is lost.");
    if !h.confirm("Force quit local service", msg, "Force quit").await {
        return Ok(result);
    }
    recheck(h, port, pid, started).await?;
    h.signal(pid, true)?;
    result.signal = Some("SIGKILL".to_owned());
    result.still_running = !wait_gone(h, pid, KILL_WAIT).await;
    Ok(result)
}

async fn recheck(h: &impl StopHost, port: u16, pid: u32, started: Option<u64>) -> Result<(), String> {
    let now = resolve(h, port).await.map_err(|_| "the listener changed while the dialog was open; nothing was sent".to_owned())?;
    let same = now == pid && h.details(pid).is_some_and(|d| d.started_ts == started);
    if same {
        Ok(())
    } else {
        Err("the listener changed while the dialog was open; nothing was sent".to_owned())
    }
}

/// The real machine, for the Tauri command.
#[cfg(unix)]
pub struct RealHost {
    pub app: tauri::AppHandle,
}

#[cfg(unix)]
impl StopHost for RealHost {
    fn own_pid(&self) -> u32 {
        std::process::id()
    }
    fn my_uid(&self) -> u32 {
        // SAFETY: geteuid has no preconditions and cannot fail.
        unsafe { libc::geteuid() }
    }
    async fn owners(&self, port: u16) -> Result<Vec<u32>, String> {
        let raw = tokio::task::spawn_blocking(|| {
            #[cfg(target_os = "macos")]
            {
                super::listen_mac::listeners()
            }
            #[cfg(target_os = "linux")]
            {
                super::listen_linux::listeners()
            }
        })
        .await
        .map_err(|e| e.to_string())??;
        Ok(raw.into_iter().filter(|l| l.port == port && super::addr_is_local(&l.addr)).filter_map(|l| l.pid).collect())
    }
    fn details(&self, pid: u32) -> Option<ProcDetails> {
        #[cfg(target_os = "macos")]
        {
            super::listen_mac::details(pid)
        }
        #[cfg(target_os = "linux")]
        {
            super::listen_linux::details(pid)
        }
    }
    fn uid_of(&self, pid: u32) -> Option<u32> {
        uid_of_pid(pid)
    }
    fn project_name(&self, cwd: &str) -> Option<String> {
        super::project::find_root(std::path::Path::new(cwd), dirs::home_dir().as_deref(), &mut std::collections::HashMap::new()).map(|p| p.name)
    }
    async fn confirm(&self, title: &str, message: String, ok: &str) -> bool {
        let ask = crate::commands::secret::confirm_with(&self.app, title, message, ok, "Cancel");
        tokio::time::timeout(Duration::from_secs(60), ask).await.unwrap_or(false)
    }
    fn signal(&self, pid: u32, force: bool) -> Result<(), String> {
        send_signal(pid, force)
    }
    fn alive(&self, pid: u32) -> bool {
        pid_alive(pid)
    }
    async fn sleep(&self, d: Duration) {
        tokio::time::sleep(d).await;
    }
}

#[cfg(target_os = "macos")]
fn uid_of_pid(pid: u32) -> Option<u32> {
    let pid = libc::pid_t::try_from(pid).ok()?;
    // SAFETY: zeroed plain-old-data C struct, filled by proc_pidinfo below.
    let mut bsd: libc::proc_bsdinfo = unsafe { std::mem::zeroed() };
    let size = libc::c_int::try_from(std::mem::size_of::<libc::proc_bsdinfo>()).ok()?;
    // SAFETY: the pointer and size describe `bsd`; the call writes at most that many bytes.
    let got = unsafe { libc::proc_pidinfo(pid, libc::PROC_PIDTBSDINFO, 0, (&raw mut bsd).cast(), size) };
    (got == size).then_some(bsd.pbi_uid)
}

#[cfg(target_os = "linux")]
fn uid_of_pid(pid: u32) -> Option<u32> {
    use std::os::unix::fs::MetadataExt;
    std::fs::metadata(format!("/proc/{pid}")).ok().map(|m| m.uid())
}

/// SIGTERM, or SIGKILL when `force`.
#[cfg(unix)]
pub fn send_signal(pid: u32, force: bool) -> Result<(), String> {
    let pid = libc::pid_t::try_from(pid).map_err(|_| "invalid pid".to_owned())?;
    if pid <= 1 {
        return Err("refusing to signal a system process".to_owned());
    }
    let sig = if force { libc::SIGKILL } else { libc::SIGTERM };
    // SAFETY: kill takes plain integers; pid > 1 here, so never a process group or "everyone".
    if unsafe { libc::kill(pid, sig) } == 0 {
        Ok(())
    } else {
        Err(format!("could not signal the process: {}", std::io::Error::last_os_error()))
    }
}

/// `kill(pid, 0)`: alive unless the process does not exist.
#[cfg(unix)]
pub fn pid_alive(pid: u32) -> bool {
    let Ok(pid) = libc::pid_t::try_from(pid) else { return false };
    // SAFETY: signal 0 only checks that the process exists.
    unsafe { libc::kill(pid, 0) == 0 || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::collections::HashMap;

    struct Fake {
        own: u32,
        uid: u32,
        owners: Vec<u32>,
        /// pid -> (name, ppid, uid)
        procs: HashMap<u32, (String, Option<u32>, u32)>,
        answers: RefCell<Vec<bool>>,
        asked: RefCell<Vec<String>>,
        sent: RefCell<Vec<(u32, bool)>>,
        /// The process survives SIGTERM.
        stubborn: bool,
        dead: RefCell<bool>,
    }

    impl Fake {
        fn new(answers: Vec<bool>) -> Self {
            let mut procs = HashMap::new();
            procs.insert(500, ("node".to_owned(), Some(400), 501));
            procs.insert(400, ("zsh".to_owned(), Some(1), 501));
            procs.insert(100, ("astral".to_owned(), Some(90), 501));
            procs.insert(90, ("cargo".to_owned(), Some(80), 501));
            procs.insert(80, ("tauri".to_owned(), Some(400), 501));
            Self { own: 100, uid: 501, owners: vec![500], procs, answers: RefCell::new(answers), asked: RefCell::default(), sent: RefCell::default(), stubborn: false, dead: RefCell::new(false) }
        }
    }

    impl StopHost for Fake {
        fn own_pid(&self) -> u32 {
            self.own
        }
        fn my_uid(&self) -> u32 {
            self.uid
        }
        async fn owners(&self, _port: u16) -> Result<Vec<u32>, String> {
            Ok(self.owners.clone())
        }
        fn details(&self, pid: u32) -> Option<ProcDetails> {
            self.procs.get(&pid).map(|(n, pp, _)| ProcDetails { name: n.clone(), cwd: Some("/w/shop".into()), started_ts: Some(7), ppid: *pp })
        }
        fn uid_of(&self, pid: u32) -> Option<u32> {
            self.procs.get(&pid).map(|p| p.2)
        }
        fn project_name(&self, _cwd: &str) -> Option<String> {
            Some("shop".into())
        }
        async fn confirm(&self, _t: &str, message: String, _ok: &str) -> bool {
            self.asked.borrow_mut().push(message);
            let mut a = self.answers.borrow_mut();
            if a.is_empty() { false } else { a.remove(0) }
        }
        fn signal(&self, pid: u32, force: bool) -> Result<(), String> {
            self.sent.borrow_mut().push((pid, force));
            if force || !self.stubborn {
                *self.dead.borrow_mut() = true;
            }
            Ok(())
        }
        fn alive(&self, _pid: u32) -> bool {
            !*self.dead.borrow()
        }
        async fn sleep(&self, _d: Duration) {}
    }

    async fn run(f: &Fake, key: &str, force: bool) -> Result<StopResult, String> {
        stop_with(f, key, force).await
    }

    #[tokio::test]
    async fn a_confirmed_stop_sends_sigterm_once() {
        let f = Fake::new(vec![true]);
        let r = run(&f, "p:3000", false).await.unwrap();
        assert!(r.confirmed && !r.still_running);
        assert_eq!((r.signal.as_deref(), r.pid, r.port), (Some("SIGTERM"), 500, 3000));
        assert_eq!(*f.sent.borrow(), vec![(500, false)]);
        assert_eq!(f.asked.borrow()[0], "Stop node (pid 500) listening on :3000 in shop?");
    }

    #[tokio::test]
    async fn a_declined_confirmation_sends_nothing() {
        let f = Fake::new(vec![false]);
        let r = run(&f, "p:3000", false).await.unwrap();
        assert!(!r.confirmed && r.signal.is_none() && !r.still_running);
        assert!(f.sent.borrow().is_empty());
    }

    #[tokio::test]
    async fn a_stubborn_process_is_reported_and_only_forced_on_a_second_yes() {
        let mut f = Fake::new(vec![true]);
        f.stubborn = true;
        let r = run(&f, "p:3000", false).await.unwrap();
        assert!(r.still_running);
        assert_eq!(*f.sent.borrow(), vec![(500, false)], "no SIGKILL by default");

        let mut f = Fake::new(vec![true, false]);
        f.stubborn = true;
        let r = run(&f, "p:3000", true).await.unwrap();
        assert!(r.still_running);
        assert_eq!(*f.sent.borrow(), vec![(500, false)], "second confirmation declined");

        let mut f = Fake::new(vec![true, true]);
        f.stubborn = true;
        let r = run(&f, "p:3000", true).await.unwrap();
        assert_eq!((r.signal.as_deref(), r.still_running), (Some("SIGKILL"), false));
        assert_eq!(*f.sent.borrow(), vec![(500, false), (500, true)]);
    }

    #[tokio::test]
    async fn refuses_a_foreign_uid_without_asking() {
        let mut f = Fake::new(vec![true]);
        f.procs.get_mut(&500).unwrap().2 = 0;
        assert!(run(&f, "p:3000", false).await.unwrap_err().contains("not owned"));
        assert!(f.asked.borrow().is_empty() && f.sent.borrow().is_empty());
    }

    #[tokio::test]
    async fn refuses_astral_its_parents_and_its_children() {
        for pid in [100u32, 90, 80] {
            let mut f = Fake::new(vec![true]);
            f.owners = vec![pid];
            assert!(run(&f, "p:1420", false).await.is_err(), "pid {pid}");
            assert!(f.asked.borrow().is_empty() && f.sent.borrow().is_empty());
        }
        // A child of Astral.
        let mut f = Fake::new(vec![true]);
        f.procs.insert(600, ("helper".into(), Some(100), 501));
        f.owners = vec![600];
        assert!(run(&f, "p:1", false).await.is_err());
        // Vite: a sibling reached through the dev toolchain (not through a shell).
        let mut f = Fake::new(vec![true]);
        f.procs.insert(610, ("sh".into(), Some(80), 501));
        f.procs.insert(611, ("node".into(), Some(610), 501));
        f.owners = vec![611];
        assert!(run(&f, "p:1420", false).await.is_err());
        assert!(f.sent.borrow().is_empty());
        // A server started from the same terminal is fine.
        let f = Fake::new(vec![true]);
        assert!(run(&f, "p:3000", false).await.unwrap().confirmed);
    }

    #[tokio::test]
    async fn refuses_pid_one_and_zero() {
        for pid in [0u32, 1] {
            let mut f = Fake::new(vec![true]);
            f.owners = vec![pid];
            assert!(run(&f, "p:80", false).await.unwrap_err().contains("system process"));
            assert!(f.sent.borrow().is_empty());
        }
    }

    #[tokio::test]
    async fn unknown_ports_keys_containers_and_shared_ports_are_refused() {
        let mut f = Fake::new(vec![true]);
        f.owners = vec![];
        assert!(run(&f, "p:9", false).await.unwrap_err().contains("nothing is listening"));
        assert!(run(&f, "x:9", false).await.unwrap_err().contains("unknown"));
        assert!(run(&f, "p:0", false).await.is_err());
        assert!(run(&f, "c:abcdef012345", false).await.unwrap_err().contains("docker/OrbStack"));
        f.owners = vec![500, 501];
        assert!(run(&f, "p:9", false).await.unwrap_err().contains("more than one"));
        assert!(f.sent.borrow().is_empty());
    }

    #[test]
    fn dialog_text_drops_control_and_bidi_characters() {
        assert_eq!(plain("a\nb\u{202E}c"), "a bc");
    }

    #[cfg(unix)]
    #[test]
    fn the_real_signal_helpers_reach_a_child_and_refuse_pid_one() {
        assert!(send_signal(1, false).is_err());
        assert!(send_signal(0, true).is_err());
        let mut child = std::process::Command::new("sleep").arg("30").spawn().unwrap();
        let pid = child.id();
        assert!(pid_alive(pid));
        send_signal(pid, false).unwrap();
        let status = child.wait().unwrap();
        assert!(!status.success());
        assert!(!pid_alive(pid));
    }
}
