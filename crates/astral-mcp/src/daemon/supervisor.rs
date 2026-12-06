//! Installing `astrald` under the OS's per-user supervisor (#160), so it starts
//! on demand and comes back after a crash:
//!
//! | OS | unit | on demand | after a crash |
//! |---|---|---|---|
//! | macOS | `~/Library/LaunchAgents/tech.perseusoft.astrald.plist` | launchd `Sockets` | `KeepAlive {SuccessfulExit: false}`, `ThrottleInterval` 10 |
//! | Linux | `~/.config/systemd/user/astrald.{socket,service}` | systemd socket unit | `Restart=on-failure`, `RestartSec=2`, `StartLimitBurst=5` in 60 s |
//! | Windows | Task Scheduler `\Astral\astrald`, at logon | the bridge runs `schtasks /Run` (no socket activation) | `RestartOnFailure` 1 min × 5 (not verified on Windows) |
//!
//! On every OS the service exits after `IDLE_EXIT` without a connection.
//!
//! [`ENV_DIR`] moves the unit files elsewhere and [`ENV_DRY_RUN`] writes them
//! without running `launchctl` / `systemctl` / `schtasks`: tests and the e2e
//! examples use both, under a temporary `HOME`, and never touch the real
//! `~/Library/LaunchAgents`.
//!
//! ## Which binary a unit may point at
//!
//! A unit outlives the app run that wrote it, so whatever file it names runs at
//! every start. [`plan_binary`] decides:
//!
//! * **Refused**: a macOS app that runs from a disk image (`/Volumes/…`) or
//!   from App Translocation (not moved to Applications yet), and a source file
//!   that is not a regular file owned by the user or root, or is writable by
//!   group or others. Settings → Developer shows the reason.
//! * **Copied** into a private folder ([`private_bin_dir`], 0700:
//!   `~/Library/Application Support/astral/bin/` on macOS,
//!   `~/.local/lib/astral/` on Linux) when the source is sound but its place is
//!   not: under a temporary folder (`/tmp`, `/var/tmp`, the user's temp dir),
//!   inside an `AppImage` mount (`$APPDIR`), or below a folder that is not
//!   owned by the user or root or is writable by group or others (a sticky,
//!   root-owned folder such as `/tmp` itself is accepted as an ancestor). The
//!   copy is refreshed whenever its bytes differ (a new version).
//! * **Used in place** otherwise (an installed app).
//!
//! The ownership checks are Unix only; on Windows only the location rules
//! apply and nothing is copied (not verified on Windows).

use std::path::{Path, PathBuf};
use std::process::Command;

/// The launchd label (and the plist's file name without `.plist`).
pub const LAUNCHD_LABEL: &str = "tech.perseusoft.astrald";
/// The systemd unit names.
pub const SYSTEMD_SOCKET: &str = "astrald.socket";
pub const SYSTEMD_SERVICE: &str = "astrald.service";
/// The Task Scheduler task.
pub const TASK_NAME: &str = r"\Astral\astrald";
/// Write the unit files into this folder instead of the OS's.
pub const ENV_DIR: &str = "ASTRALD_SUPERVISOR_DIR";
/// `1`: write the unit files, but run no supervisor command.
pub const ENV_DRY_RUN: &str = "ASTRALD_SUPERVISOR_DRY_RUN";

/// Which supervisor.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Launchd,
    Systemd,
    TaskScheduler,
}

impl Kind {
    /// This OS's.
    #[must_use]
    pub fn current() -> Option<Self> {
        if cfg!(target_os = "macos") {
            Some(Self::Launchd)
        } else if cfg!(windows) {
            Some(Self::TaskScheduler)
        } else if cfg!(target_os = "linux") {
            Some(Self::Systemd)
        } else {
            None
        }
    }
}

/// What to run, and where its socket and state live.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Spec {
    /// The `astrald` binary (inside the installed app).
    pub binary: PathBuf,
    /// The dev directory (`DevPaths::dir`).
    pub dev_dir: PathBuf,
}

impl Spec {
    fn socket(&self) -> PathBuf {
        super::socket_path(&self.dev_dir)
    }
}

/// A supervisor at a folder of unit files.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Supervisor {
    pub kind: Kind,
    pub unit_dir: PathBuf,
    /// Write files only; run no command.
    pub dry_run: bool,
}

/// One command the supervisor ran (or, dry, would have run).
pub type Cmd = Vec<String>;

impl Supervisor {
    /// The user's supervisor: [`ENV_DIR`] / [`ENV_DRY_RUN`] when set, else the
    /// OS's own folder. `None` on an OS without one, or without a home folder.
    #[must_use]
    pub fn for_user() -> Option<Self> {
        let kind = Kind::current()?;
        let dry_run = std::env::var(ENV_DRY_RUN).is_ok_and(|v| v == "1");
        if let Some(d) = std::env::var_os(ENV_DIR).filter(|d| !d.is_empty()) {
            return Some(Self { kind, unit_dir: PathBuf::from(d), dry_run });
        }
        let unit_dir = match kind {
            Kind::Launchd => dirs::home_dir()?.join("Library").join("LaunchAgents"),
            Kind::Systemd => dirs::config_dir()?.join("systemd").join("user"),
            Kind::TaskScheduler => dirs::data_dir()?.join("astral"),
        };
        Some(Self { kind, unit_dir, dry_run })
    }

    /// The unit files this supervisor writes.
    #[must_use]
    pub fn unit_files(&self) -> Vec<PathBuf> {
        match self.kind {
            Kind::Launchd => vec![self.unit_dir.join(format!("{LAUNCHD_LABEL}.plist"))],
            Kind::Systemd => vec![self.unit_dir.join(SYSTEMD_SOCKET), self.unit_dir.join(SYSTEMD_SERVICE)],
            Kind::TaskScheduler => vec![self.unit_dir.join("astrald-task.xml")],
        }
    }

    /// Are the unit files there?
    #[must_use]
    pub fn installed(&self) -> bool {
        self.unit_files().iter().all(|p| p.is_file())
    }

    /// What [`Self::install`] writes: each unit file and its bytes.
    #[must_use]
    pub fn rendered(&self, spec: &Spec) -> Vec<(PathBuf, Vec<u8>)> {
        let files = self.unit_files();
        match self.kind {
            Kind::Launchd => vec![(files[0].clone(), launchd_plist(spec).into_bytes())],
            Kind::Systemd => vec![(files[0].clone(), systemd_socket(spec).into_bytes()), (files[1].clone(), systemd_service(spec).into_bytes())],
            Kind::TaskScheduler => vec![(files[0].clone(), utf16_with_bom(&task_xml(spec)))],
        }
    }

    /// The unit files on disk are exactly what [`Self::install`] would write.
    #[must_use]
    pub fn up_to_date(&self, spec: &Spec) -> bool {
        self.rendered(spec).iter().all(|(p, want)| std::fs::read(p).is_ok_and(|have| &have == want))
    }

    /// Install unless the same units are already there: a running service is
    /// left alone (an app start must not cut a test short). A new binary in the
    /// same place takes over at the service's next start.
    ///
    /// # Errors
    ///
    /// As [`Self::install`].
    pub fn ensure(&self, spec: &Spec) -> Result<Vec<Cmd>, String> {
        if self.up_to_date(spec) {
            return Ok(Vec::new());
        }
        self.install(spec)
    }

    /// Write the units and load them (replacing what was loaded).
    ///
    /// # Errors
    ///
    /// A path that cannot go into a unit, an unwritable folder, or a
    /// supervisor command that failed (with its output).
    pub fn install(&self, spec: &Spec) -> Result<Vec<Cmd>, String> {
        check_path(self.kind, &spec.binary)?;
        check_path(self.kind, &spec.dev_dir)?;
        std::fs::create_dir_all(&self.unit_dir).map_err(|e| format!("could not create {}: {e}", self.unit_dir.display()))?;
        let mut ran = Vec::new();
        let files = self.rendered(spec);
        match self.kind {
            Kind::Launchd => {
                let plist = &files[0].0;
                // Unload first: a changed plist (moved app, new version) is only read on bootstrap.
                self.run_quiet(&mut ran, &["launchctl", "bootout", &launchd_target()]);
                // `bootout` can return before launchd has dropped the job; a
                // `bootstrap` in that window fails ("Input/output error").
                self.wait_launchd_gone();
                write_file(plist, &files[0].1)?;
                let argv = ["launchctl", "bootstrap", &launchd_domain(), &plist.display().to_string()];
                let mut tries = 0;
                loop {
                    tries += 1;
                    match self.run(&mut ran, &argv) {
                        Ok(()) => break,
                        Err(e) if tries >= BOOTSTRAP_TRIES => return Err(e),
                        Err(_) => {
                            std::thread::sleep(LAUNCHD_POLL * 5);
                            self.wait_launchd_gone();
                        }
                    }
                }
            }
            Kind::Systemd => {
                for (p, data) in &files {
                    write_file(p, data)?;
                }
                self.run(&mut ran, &["systemctl", "--user", "daemon-reload"])?;
                self.run_quiet(&mut ran, &["systemctl", "--user", "reset-failed", SYSTEMD_SERVICE, SYSTEMD_SOCKET]);
                // A running service keeps the old binary until it exits: stop it,
                // the socket starts the new one on the next connection.
                self.run_quiet(&mut ran, &["systemctl", "--user", "stop", SYSTEMD_SERVICE]);
                self.run(&mut ran, &["systemctl", "--user", "enable", "--now", SYSTEMD_SOCKET])?;
            }
            Kind::TaskScheduler => {
                let xml = &files[0].0;
                write_file(xml, &files[0].1)?;
                self.run_quiet(&mut ran, &["schtasks", "/End", "/TN", TASK_NAME]);
                self.run(&mut ran, &["schtasks", "/Create", "/TN", TASK_NAME, "/XML", &xml.display().to_string(), "/F"])?;
                self.run(&mut ran, &["schtasks", "/Run", "/TN", TASK_NAME])?;
            }
        }
        Ok(ran)
    }

    /// Stop the service, unload and delete the units, and remove its socket.
    /// Missing pieces are not an error.
    ///
    /// # Errors
    ///
    /// A unit file that exists but cannot be deleted.
    pub fn uninstall(&self, dev_dir: &Path) -> Result<Vec<Cmd>, String> {
        let mut ran = Vec::new();
        match self.kind {
            Kind::Launchd => self.run_quiet(&mut ran, &["launchctl", "bootout", &launchd_target()]),
            Kind::Systemd => {
                self.run_quiet(&mut ran, &["systemctl", "--user", "disable", "--now", SYSTEMD_SOCKET]);
                self.run_quiet(&mut ran, &["systemctl", "--user", "stop", SYSTEMD_SERVICE]);
            }
            Kind::TaskScheduler => {
                self.run_quiet(&mut ran, &["schtasks", "/End", "/TN", TASK_NAME]);
                self.run_quiet(&mut ran, &["schtasks", "/Delete", "/TN", TASK_NAME, "/F"]);
            }
        }
        for f in self.unit_files() {
            match std::fs::remove_file(&f) {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => return Err(format!("could not delete {}: {e}", f.display())),
            }
        }
        if self.kind == Kind::Systemd {
            self.run_quiet(&mut ran, &["systemctl", "--user", "daemon-reload"]);
        }
        #[cfg(unix)]
        let _ = std::fs::remove_file(super::socket_path(dev_dir));
        #[cfg(not(unix))]
        let _ = dev_dir;
        Ok(ran)
    }

    /// Restart after the service gave up: forget the crashes, then install again.
    ///
    /// # Errors
    ///
    /// As [`Self::install`].
    pub fn restart(&self, spec: &Spec) -> Result<Vec<Cmd>, String> {
        let _ = std::fs::remove_file(super::state_path(&spec.dev_dir));
        let _ = std::fs::remove_file(super::last_error_path(&spec.dev_dir));
        self.install(spec)
    }

    /// Before an update replaces the app's files (the in-app updater, which
    /// installs the MSI on Windows: only the NSIS installer has its own hook).
    /// Windows cannot replace a running `astrald.exe`, so the task is ended; the
    /// bridge starts it again with `schtasks /Run`. Errors are ignored (no task,
    /// not running). Nothing is done elsewhere: the file is replaced and the
    /// running service keeps its old copy until the idle exit, then launchd or
    /// systemd start the new one. Not verified on Windows.
    #[must_use]
    pub fn stop_for_update(&self) -> Vec<Cmd> {
        let mut ran = Vec::new();
        if self.kind == Kind::TaskScheduler {
            self.run_quiet(&mut ran, &["schtasks", "/End", "/TN", TASK_NAME]);
        }
        ran
    }

    fn run(&self, ran: &mut Vec<Cmd>, argv: &[&str]) -> Result<(), String> {
        ran.push(argv.iter().map(|s| (*s).to_owned()).collect());
        if self.dry_run {
            return Ok(());
        }
        let mut cmd = Command::new(argv[0]);
        cmd.args(&argv[1..]);
        #[cfg(windows)]
        std::os::windows::process::CommandExt::creation_flags(&mut cmd, 0x0800_0000); // CREATE_NO_WINDOW
        let out = cmd.output().map_err(|e| format!("{}: {e}", argv[0]))?;
        if out.status.success() {
            Ok(())
        } else {
            let err = String::from_utf8_lossy(&out.stderr);
            let msg: String = err.trim().chars().take(400).collect();
            Err(format!("{} {} failed ({}): {msg}", argv[0], argv.get(1).copied().unwrap_or_default(), out.status))
        }
    }

    /// A command whose failure is expected (unloading what is not loaded).
    fn run_quiet(&self, ran: &mut Vec<Cmd>, argv: &[&str]) {
        let _ = self.run(ran, argv);
    }

    /// Wait, at most [`LAUNCHD_GONE_WAIT`], until launchd no longer knows the
    /// job (`launchctl print` fails). Nothing is run in a dry run.
    fn wait_launchd_gone(&self) {
        if self.dry_run {
            return;
        }
        let target = launchd_target();
        let deadline = std::time::Instant::now() + LAUNCHD_GONE_WAIT;
        loop {
            let known = Command::new("launchctl").args(["print", &target]).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).status().is_ok_and(|s| s.success());
            if !known || std::time::Instant::now() >= deadline {
                return;
            }
            std::thread::sleep(LAUNCHD_POLL);
        }
    }
}

/// How long to wait for launchd to drop a job after `bootout`.
const LAUNCHD_GONE_WAIT: std::time::Duration = std::time::Duration::from_secs(5);
const LAUNCHD_POLL: std::time::Duration = std::time::Duration::from_millis(100);
/// `bootstrap` attempts (a slow `bootout` can still be finishing).
const BOOTSTRAP_TRIES: u32 = 3;

/// `gui/<uid>`.
fn launchd_domain() -> String {
    #[cfg(unix)]
    // SAFETY: getuid has no preconditions and cannot fail.
    let uid = unsafe { libc::getuid() };
    #[cfg(not(unix))]
    let uid = 0;
    format!("gui/{uid}")
}

fn launchd_target() -> String {
    format!("{}/{LAUNCHD_LABEL}", launchd_domain())
}

fn write_file(path: &Path, data: &[u8]) -> Result<(), String> {
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, data).and_then(|()| std::fs::rename(&tmp, path)).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("could not write {}: {e}", path.display())
    })
}

/// A path that goes into a unit file of `kind`: absolute, valid UTF-8 and with
/// no control character (a newline would add a line to the unit). Beyond that
/// only what cannot be quoted for that unit is refused, so `O'Brien` works:
///
/// * launchd: nothing more (XML-escaped inside a `<string>`);
/// * systemd: nothing more (`ExecStart` words are quoted and `\`, `"`, `$`, `%`
///   escaped, see `systemd_arg`);
/// * Task Scheduler: no `"` (it closes the quoted `--dir` argument) and no `%`
///   (a `%VAR%` would be expanded); both are impossible in a Windows path or
///   rare. XML-escaped inside the element.
fn check_path(kind: Kind, p: &Path) -> Result<(), String> {
    let Some(s) = p.to_str() else { return Err(format!("{} cannot be used in a service definition (not valid UTF-8)", p.display())) };
    if !p.is_absolute() || s.chars().any(char::is_control) {
        return Err(format!("{} cannot be used in a service definition: it must be an absolute path without control characters", p.display()));
    }
    if kind == Kind::TaskScheduler && s.contains(['"', '%']) {
        return Err(format!("{} cannot be used in a scheduled task: it must not hold \" or %", p.display()));
    }
    Ok(())
}

/// What to do with the `astrald` next to the app before a unit names it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BinaryPlan {
    /// Sound where it is: the unit names it.
    Use(PathBuf),
    /// Sound, in a place a unit must not point at: copy it to `to` (a private folder) first.
    Copy { from: PathBuf, to: PathBuf },
    /// Not installable; the reason, for Settings → Developer.
    Refuse(String),
}

/// The folder an untrusted-place binary is copied into (0700): macOS
/// `~/Library/Application Support/astral/bin`, Linux `~/.local/lib/astral`.
/// `None` on Windows (nothing is copied there) and without a home folder.
#[must_use]
pub fn private_bin_dir() -> Option<PathBuf> {
    if cfg!(target_os = "macos") {
        dirs::data_dir().map(|d| d.join("astral").join("bin"))
    } else if cfg!(windows) {
        None
    } else {
        dirs::home_dir().map(|h| h.join(".local").join("lib").join("astral"))
    }
}

/// Folders a unit must never point into: temporary folders and, inside an
/// `AppImage`, its mount (`$APPDIR`). Canonical where they exist.
#[must_use]
pub fn untrusted_roots() -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = vec![PathBuf::from("/tmp"), PathBuf::from("/var/tmp"), PathBuf::from("/private/tmp"), PathBuf::from("/private/var/tmp"), PathBuf::from("/dev/shm"), std::env::temp_dir()];
    if let Some(d) = std::env::var_os("TMPDIR").filter(|d| !d.is_empty()) {
        v.push(PathBuf::from(d));
    }
    if let Some(d) = std::env::var_os("APPDIR").filter(|d| !d.is_empty()) {
        v.push(PathBuf::from(d));
    }
    let canon: Vec<PathBuf> = v.iter().filter_map(|p| p.canonicalize().ok()).collect();
    v.extend(canon);
    v.retain(|p| p.is_absolute() && p.parent().is_some());
    v.sort();
    v.dedup();
    v
}

/// Where a unit's binary comes from, decided without touching anything (see
/// the module docs). `roots`: [`untrusted_roots`]; `private`: [`private_bin_dir`].
#[must_use]
pub fn plan_binary(src: &Path, roots: &[PathBuf], private: Option<&Path>) -> BinaryPlan {
    let Ok(real) = src.canonicalize() else { return BinaryPlan::Refuse(format!("{} was not found", src.display())) };
    if real.components().any(|c| c.as_os_str() == "AppTranslocation") {
        return BinaryPlan::Refuse("Astral is running from a temporary, translocated copy (macOS App Translocation). Move Astral to the Applications folder and open it from there to turn on the background service.".to_owned());
    }
    if cfg!(target_os = "macos") && real.starts_with("/Volumes") {
        return BinaryPlan::Refuse("Astral is running from a disk image. Copy it to the Applications folder and open it from there to turn on the background service.".to_owned());
    }
    if let Some(why) = file_problem(&real) {
        return BinaryPlan::Refuse(format!("{} cannot be used by the background service: {why}. Reinstall Astral.", real.display()));
    }
    let misplaced = roots.iter().any(|r| real.starts_with(r)) || real.parent().and_then(ancestors_problem).is_some();
    if !misplaced {
        return BinaryPlan::Use(real);
    }
    match private {
        Some(dir) => BinaryPlan::Copy { from: real, to: dir.join(super::BINARY_NAME) },
        None => BinaryPlan::Refuse(format!("{} is in a temporary or shared folder and this system has no private folder to copy it to.", real.display())),
    }
}

/// Carry out [`plan_binary`]: the path the unit names. A copy is written to a
/// temporary file in the private folder and renamed over the old copy only
/// when the bytes differ (a running service keeps its old file until it exits).
///
/// # Errors
///
/// The plan refused, or the copy could not be made safely.
pub fn stage_binary(plan: &BinaryPlan) -> Result<PathBuf, String> {
    match plan {
        BinaryPlan::Use(p) => Ok(p.clone()),
        BinaryPlan::Refuse(why) => Err(why.clone()),
        BinaryPlan::Copy { from, to } => {
            let dir = to.parent().ok_or("the private folder has no parent")?;
            make_private_dir(dir)?;
            // Open once without following a symlink and judge the handle, so the
            // bytes copied are the bytes checked (no swap between a check and a read by path).
            let data = read_source(from)?;
            let same = std::fs::read(to).ok().as_deref() == Some(data.as_slice());
            if !same {
                let tmp = dir.join(".astrald.tmp");
                let _ = std::fs::remove_file(&tmp);
                let mut opts = std::fs::OpenOptions::new();
                opts.write(true).create_new(true);
                #[cfg(unix)]
                std::os::unix::fs::OpenOptionsExt::mode(&mut opts, 0o700);
                let written = opts.open(&tmp).and_then(|mut f| std::io::Write::write_all(&mut f, &data).and_then(|()| f.sync_all())).and_then(|()| std::fs::rename(&tmp, to));
                if let Err(e) = written {
                    let _ = std::fs::remove_file(&tmp);
                    return Err(format!("could not copy the background service to {}: {e}", to.display()));
                }
            }
            if let Some(why) = file_problem(to).or_else(|| ancestors_problem(dir)) {
                return Err(format!("the private copy {} is not safe: {why}", to.display()));
            }
            Ok(to.clone())
        }
    }
}

/// The largest binary the service may be copied from.
const MAX_BINARY_BYTES: u64 = 512 * 1024 * 1024;

/// Open `from` once (no symlink at the last component), check the open file
/// (regular, owner, mode, size) and read it from that handle.
fn read_source(from: &Path) -> Result<Vec<u8>, String> {
    use std::io::Read;
    let mut opts = std::fs::OpenOptions::new();
    opts.read(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::custom_flags(&mut opts, libc::O_NOFOLLOW);
    let mut f = opts.open(from).map_err(|e| format!("could not read {}: {e}", from.display()))?;
    let m = f.metadata().map_err(|e| format!("could not read {}: {e}", from.display()))?;
    if let Some(why) = file_meta_problem(&m) {
        return Err(format!("{} cannot be used by the background service: {why}", from.display()));
    }
    if m.len() > MAX_BINARY_BYTES {
        return Err(format!("{} is too large to copy", from.display()));
    }
    let mut data = Vec::with_capacity(usize::try_from(m.len()).unwrap_or(0));
    f.by_ref().take(MAX_BINARY_BYTES + 1).read_to_end(&mut data).map_err(|e| format!("could not read {}: {e}", from.display()))?;
    if data.len() as u64 > MAX_BINARY_BYTES {
        return Err(format!("{} is too large to copy", from.display()));
    }
    Ok(data)
}

/// Create `dir` (and missing parents) owner-only, and check it is ours and 0700.
fn make_private_dir(dir: &Path) -> Result<(), String> {
    let mut b = std::fs::DirBuilder::new();
    b.recursive(true);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut b, 0o700);
    b.create(dir).map_err(|e| format!("could not create {}: {e}", dir.display()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::{MetadataExt, PermissionsExt};
        let m = std::fs::symlink_metadata(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
        if !m.is_dir() || m.uid() != euid() {
            return Err(format!("{} is not a folder owned by this user", dir.display()));
        }
        if m.permissions().mode() & 0o077 != 0 {
            std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700)).map_err(|e| format!("could not restrict {}: {e}", dir.display()))?;
        }
    }
    Ok(())
}

#[cfg(unix)]
fn euid() -> u32 {
    // SAFETY: geteuid has no preconditions and cannot fail.
    unsafe { libc::geteuid() }
}

/// Why the file itself cannot be trusted, if it cannot: not a regular file,
/// owned by someone other than this user or root, or writable by others (or by
/// a group that is not the user's private one, see `crate::fstrust`).
fn file_problem(p: &Path) -> Option<String> {
    match std::fs::symlink_metadata(p) {
        Ok(m) => file_meta_problem(&m),
        Err(e) => Some(e.to_string()),
    }
}

#[cfg(unix)]
fn file_meta_problem(m: &std::fs::Metadata) -> Option<String> {
    use std::os::unix::fs::MetadataExt;
    if !m.is_file() {
        return Some("it is not a regular file".to_owned());
    }
    crate::fstrust::Trust::current().problem(m.uid(), m.gid(), m.mode(), true, false).map(str::to_owned)
}

#[cfg(not(unix))]
fn file_meta_problem(m: &std::fs::Metadata) -> Option<String> {
    (!m.is_file()).then(|| "it is not a regular file".to_owned())
}

/// Why a folder on the way to the binary cannot be trusted, if one cannot: see
/// [`dirs_problem`].
#[cfg(unix)]
fn ancestors_problem(dir: &Path) -> Option<String> {
    use std::os::unix::fs::MetadataExt;
    let trust = crate::fstrust::Trust::current();
    dirs_problem(dir, &trust, |d| std::fs::metadata(d).map(|m| (m.uid(), m.gid(), m.mode())))
}

/// Every folder from `dir` up to the root must be owned by this user or root
/// and not writable by others, nor by a group other than the user's private
/// one, nor (unless root's and sticky, as `/tmp`) at all; root's `admin`-group
/// folders on macOS (`/Applications`, `root:admin 0775`) are accepted.
/// `meta` gives `(uid, gid, mode)` of a folder (injected for tests).
#[cfg(unix)]
fn dirs_problem(dir: &Path, trust: &crate::fstrust::Trust, meta: impl Fn(&Path) -> std::io::Result<(u32, u32, u32)>) -> Option<String> {
    for d in dir.ancestors() {
        let (uid, gid, mode) = match meta(d) {
            Ok(m) => m,
            Err(e) => return Some(format!("{}: {e}", d.display())),
        };
        if let Some(why) = trust.problem(uid, gid, mode, true, true) {
            return Some(format!("{}: {why}", d.display()));
        }
    }
    None
}

#[cfg(not(unix))]
fn ancestors_problem(_dir: &Path) -> Option<String> {
    None
}

fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;").replace('\'', "&apos;")
}

/// The `LaunchAgent`: socket activation, relaunch on a crash (not on a clean
/// exit), at most one start per 10 s. `ProcessType` is `Standard`, not
/// `Background`: launchd's background throttling is inherited by the headless
/// browser, which then could not open its debugging endpoint within 20 s (seen
/// on macOS). The service costs nothing idle either way: it sleeps or does not exist.
#[must_use]
pub fn launchd_plist(spec: &Spec) -> String {
    let bin = xml_escape(&spec.binary.display().to_string());
    let dir = xml_escape(&spec.dev_dir.display().to_string());
    let sock = xml_escape(&spec.socket().display().to_string());
    let log = xml_escape(&spec.dev_dir.join("astrald.log").display().to_string());
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>{LAUNCHD_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>{bin}</string>
    <string>--dir</string>
    <string>{dir}</string>
  </array>
  <key>Sockets</key>
  <dict>
    <key>Listeners</key>
    <dict>
      <key>SockPathName</key>
      <string>{sock}</string>
      <key>SockPathMode</key>
      <integer>384</integer>
    </dict>
  </dict>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>ThrottleInterval</key>
  <integer>10</integer>
  <key>ProcessType</key>
  <string>Standard</string>
  <key>StandardErrorPath</key>
  <string>{log}</string>
</dict>
</plist>
"#
    )
}

/// A word of an `ExecStart=` line: `%` doubled (specifiers), `$` doubled
/// (variable expansion), and quoted, with `\` and `"` escaped, when it holds
/// anything the splitter reads: space, quote, backslash, `$`, `;`.
fn systemd_arg(s: &str) -> String {
    let s = s.replace('%', "%%").replace('$', "$$");
    if s.contains([' ', '\t', '"', '\\', '\'', ';']) {
        format!("\"{}\"", s.replace('\\', "\\\\").replace('"', "\\\""))
    } else {
        s
    }
}

/// The socket unit: the service starts on the first connection.
#[must_use]
pub fn systemd_socket(spec: &Spec) -> String {
    format!(
        "[Unit]\nDescription=Astral background service socket\n\n[Socket]\nListenStream={}\nSocketMode=0600\nDirectoryMode=0700\n\n[Install]\nWantedBy=sockets.target\n",
        spec.socket().display().to_string().replace('%', "%%")
    )
}

/// The service: restarted on failure, at most 5 starts in 60 s.
#[must_use]
pub fn systemd_service(spec: &Spec) -> String {
    format!(
        "[Unit]\nDescription=Astral background service (saved tests while Astral is closed)\nRequires={SYSTEMD_SOCKET}\nStartLimitBurst=5\nStartLimitIntervalSec=60\n\n[Service]\nType=simple\nExecStart={} --dir {}\nRestart=on-failure\nRestartSec=2\nNice=10\n",
        systemd_arg(&spec.binary.display().to_string()),
        systemd_arg(&spec.dev_dir.display().to_string())
    )
}

/// The Task Scheduler task: at logon, restarted on failure (every minute, at
/// most five times), no time limit, only while the user is logged on.
#[must_use]
pub fn task_xml(spec: &Spec) -> String {
    let bin = xml_escape(&spec.binary.display().to_string());
    let dir = xml_escape(&spec.dev_dir.display().to_string());
    format!(
        r#"<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>Astral background service: runs saved tests while Astral is closed.</Description>
  </RegistrationInfo>
  <Triggers>
    <LogonTrigger>
      <Enabled>true</Enabled>
    </LogonTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>7</Priority>
    <RestartOnFailure>
      <Interval>PT1M</Interval>
      <Count>5</Count>
    </RestartOnFailure>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>{bin}</Command>
      <Arguments>--dir "{dir}"</Arguments>
    </Exec>
  </Actions>
</Task>
"#
    )
}

/// `schtasks /XML` reads the file as its declared encoding: UTF-16 LE with a BOM.
fn utf16_with_bom(s: &str) -> Vec<u8> {
    let mut out = vec![0xFF, 0xFE];
    for u in s.encode_utf16() {
        out.extend_from_slice(&u.to_le_bytes());
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn spec() -> Spec {
        Spec { binary: PathBuf::from("/Applications/Astral.app/Contents/MacOS/astrald"), dev_dir: PathBuf::from("/Users/a b/Library/Application Support/astral/dev") }
    }

    /// The socket as the generators print it: `socket_path` is a pipe name on
    /// Windows and `<dir>/astrald.sock` elsewhere (host separator).
    fn sock_path() -> String {
        crate::daemon::socket_path(&spec().dev_dir).to_string_lossy().into_owned()
    }

    #[test]
    fn the_plist_activates_on_the_socket_and_relaunches_only_after_a_crash() {
        let p = launchd_plist(&spec());
        assert!(p.contains("<string>tech.perseusoft.astrald</string>"));
        assert!(p.contains("<key>Sockets</key>") && p.contains("<key>SockPathName</key>"));
        assert!(p.contains(&sock_path()));
        assert!(p.contains("<key>SockPathMode</key>\n      <integer>384</integer>"), "0600");
        assert!(p.contains("<key>SuccessfulExit</key>\n    <false/>"));
        assert!(p.contains("<key>ThrottleInterval</key>\n  <integer>10</integer>"));
        assert!(p.contains("<string>--dir</string>"));
        assert!(p.contains("<key>ProcessType</key>\n  <string>Standard</string>") && !p.contains("LowPriorityIO"), "a throttled job starves the browser it starts");
        let odd = Spec { binary: PathBuf::from("/a&b/<astrald>"), dev_dir: PathBuf::from("/d") };
        assert!(launchd_plist(&odd).contains("/a&amp;b/&lt;astrald&gt;"));
    }

    #[test]
    fn the_systemd_units_restart_on_failure_with_a_limit() {
        let svc = systemd_service(&spec());
        for line in ["Restart=on-failure", "RestartSec=2", "StartLimitBurst=5", "StartLimitIntervalSec=60", "Requires=astrald.socket"] {
            assert!(svc.contains(line), "{line} missing:\n{svc}");
        }
        assert!(svc.contains(r#"ExecStart=/Applications/Astral.app/Contents/MacOS/astrald --dir "/Users/a b/Library/Application Support/astral/dev""#), "{svc}");
        let sock = systemd_socket(&spec());
        assert!(sock.contains(&format!("ListenStream={}", sock_path())));
        assert!(sock.contains("SocketMode=0600") && sock.contains("WantedBy=sockets.target"));
        assert_eq!(systemd_arg("100%"), "100%%");
    }

    #[test]
    fn the_task_restarts_on_failure_and_starts_at_logon() {
        let x = task_xml(&spec());
        assert!(x.contains("<LogonTrigger>") && x.contains("<RestartOnFailure>") && x.contains("<Count>5</Count>"));
        assert!(x.contains("<ExecutionTimeLimit>PT0S</ExecutionTimeLimit>"));
        let bytes = utf16_with_bom("<a/>");
        assert_eq!(&bytes[..4], &[0xFF, 0xFE, b'<', 0]);
    }

    #[test]
    fn a_path_with_a_newline_never_reaches_a_unit() {
        let sup = Supervisor { kind: Kind::Launchd, unit_dir: tempfile::tempdir().unwrap().path().to_path_buf(), dry_run: true };
        let bad = Spec { binary: PathBuf::from("/x\n<key>Evil</key>"), dev_dir: PathBuf::from("/d") };
        assert!(sup.install(&bad).is_err());
        assert!(sup.install(&Spec { binary: PathBuf::from("relative/astrald"), dev_dir: PathBuf::from("/d") }).is_err());
    }

    /// An absolute path on this OS (`C:` is put in front on Windows).
    fn abs(p: &str) -> PathBuf {
        if cfg!(windows) {
            PathBuf::from(format!("C:{p}"))
        } else {
            PathBuf::from(p)
        }
    }

    /// Security L8: what cannot be quoted for a unit never reaches it; what can, does.
    #[test]
    fn only_what_a_unit_cannot_quote_is_refused() {
        // Task Scheduler: a `"` closes the quoted argument, `%VAR%` is expanded.
        for bad in ["/a\"b/astrald", "/a%h/astrald"] {
            assert!(check_path(Kind::TaskScheduler, &abs(bad)).is_err(), "{bad} accepted by the task");
        }
        // launchd and systemd quote or escape everything but control characters.
        for kind in [Kind::Launchd, Kind::Systemd] {
            for odd in ["/a$HOME/astrald", "/a\"b/astrald", "/a'b/astrald", "/a%h/astrald", "/a;b/astrald", "/a`id`/astrald", "/O'Brien/Library/astral/dev"] {
                assert!(check_path(kind, &abs(odd)).is_ok(), "{odd} refused for {kind:?}");
            }
        }
        for kind in [Kind::Launchd, Kind::Systemd, Kind::TaskScheduler] {
            assert!(check_path(kind, &abs("/a\nb")).is_err(), "newline for {kind:?}");
            assert!(check_path(kind, Path::new("relative/astrald")).is_err());
            assert!(check_path(kind, &abs("/Users/a b/Library/Application Support/astral/dev")).is_ok(), "spaces are fine");
            assert!(check_path(kind, &abs("/Users/O'Brien/astral/dev")).is_ok(), "an apostrophe is fine for {kind:?}");
        }
    }

    #[test]
    fn an_odd_path_is_quoted_for_each_unit() {
        let odd = Spec { binary: abs("/O'Brien/a$b;c%d/astrald"), dev_dir: abs("/d \"x\"") };
        let svc = systemd_service(&odd);
        let exec = svc.lines().find(|l| l.starts_with("ExecStart=")).unwrap();
        let bin = &abs("/O'Brien/a$b;c%d/astrald").display().to_string().replace('$', "$$").replace('%', "%%");
        assert!(exec.contains(&format!("\"{bin}\"")), "{exec}");
        assert!(exec.contains(r#""C:/d \"x\"""#) || exec.contains(r#""/d \"x\"""#), "{exec}");
        assert!(launchd_plist(&odd).contains("/O&apos;Brien/a$b;c%d/astrald"));
        let plain = Spec { binary: abs("/O'Brien/astrald"), dev_dir: abs("/O'Brien/dev") };
        assert!(task_xml(&plain).contains("O&apos;Brien"));
        let sup = Supervisor { kind: Kind::Systemd, unit_dir: tempfile::tempdir().unwrap().path().to_path_buf(), dry_run: true };
        assert!(sup.install(&plain).is_ok(), "O'Brien installs");
    }

    #[cfg(unix)]
    #[test]
    fn a_root_admin_applications_folder_is_trusted_and_another_shared_one_is_not() {
        use crate::fstrust::Trust;
        let mac = Trust { euid: 501, private_gid: None, admin_gid: Some(80) };
        let dir = Path::new("/Applications/Astral.app/Contents/MacOS");
        let meta = |applications: (u32, u32, u32)| {
            move |d: &Path| -> std::io::Result<(u32, u32, u32)> {
                Ok(if d == Path::new("/Applications") { applications } else { (0, 0, 0o755) })
            }
        };
        assert_eq!(dirs_problem(dir, &mac, meta((0, 80, 0o775))), None, "/Applications is root:admin 0775");
        let why = dirs_problem(dir, &mac, meta((0, 81, 0o775))).unwrap();
        assert!(why.contains("/Applications") && why.contains("group"), "{why}");
        assert!(dirs_problem(dir, &mac, meta((0, 80, 0o777))).is_some(), "world-writable");
        assert!(dirs_problem(dir, &mac, meta((502, 80, 0o755))).is_some(), "another user's");
        let linux = Trust { admin_gid: None, ..mac };
        assert!(dirs_problem(dir, &linux, meta((0, 80, 0o775))).is_some(), "admin is a macOS rule");
    }

    #[cfg(unix)]
    #[test]
    fn a_private_group_folder_is_trusted_on_the_way() {
        use crate::fstrust::Trust;
        let t = Trust { euid: 1000, private_gid: Some(1000), admin_gid: None };
        let dir = Path::new("/home/u/app");
        let ok = |_: &Path| -> std::io::Result<(u32, u32, u32)> { Ok((1000, 1000, 0o775)) };
        assert_eq!(dirs_problem(dir, &t, |d| if d == Path::new("/") || d == Path::new("/home") { Ok((0, 0, 0o755)) } else { ok(d) }), None, "umask 002");
        assert!(dirs_problem(dir, &Trust { private_gid: None, ..t }, ok).is_some());
    }

    #[cfg(unix)]
    fn exe_like(dir: &Path) -> PathBuf {
        use std::os::unix::fs::PermissionsExt;
        std::fs::create_dir_all(dir).unwrap();
        let p = dir.join("astrald");
        std::fs::write(&p, b"#!/bin/sh\nexit 0\n").unwrap();
        std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
        p
    }

    /// Security H1: what a unit may point at.
    #[cfg(unix)]
    #[test]
    fn a_binary_in_a_temporary_or_shared_place_is_copied_and_a_tampered_one_refused() {
        use std::os::unix::fs::PermissionsExt;
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        let private = root.join("home").join("private").join("bin");
        let src = exe_like(&root.join("app"));

        // Not in an untrusted root, every folder on the way sound: used in place.
        assert_eq!(plan_binary(&src, &[], Some(&private)), BinaryPlan::Use(src.clone()));
        // Under a temporary folder or an AppImage mount: copied.
        let plan = plan_binary(&src, &[root.clone()], Some(&private));
        assert_eq!(plan, BinaryPlan::Copy { from: src.clone(), to: private.join("astrald") });
        assert!(matches!(plan_binary(&src, &[root.clone()], None), BinaryPlan::Refuse(_)), "nowhere to copy it");
        // A folder on the way writable by others: copied too.
        let shared = root.join("shared");
        let src2 = exe_like(&shared);
        std::fs::set_permissions(&shared, std::fs::Permissions::from_mode(0o777)).unwrap();
        assert!(matches!(plan_binary(&src2, &[], Some(&private)), BinaryPlan::Copy { .. }));
        // The file itself writable by others: refused, never copied.
        let loose = exe_like(&root.join("loose"));
        std::fs::set_permissions(&loose, std::fs::Permissions::from_mode(0o777)).unwrap();
        let BinaryPlan::Refuse(why) = plan_binary(&loose, &[], Some(&private)) else { panic!("refused") };
        assert!(why.contains("writable by other users"), "{why}");
        // A translocated or disk-image app: refused with what to do.
        let transloc = exe_like(&root.join("AppTranslocation").join("x"));
        let BinaryPlan::Refuse(why) = plan_binary(&transloc, &[], Some(&private)) else { panic!("refused") };
        assert!(why.contains("Applications"), "{why}");
        assert!(matches!(plan_binary(&root.join("missing"), &[], Some(&private)), BinaryPlan::Refuse(_)));

        // Staging: a 0700 folder, a 0700 copy, re-copied only when the bytes change.
        let staged = stage_binary(&plan).unwrap();
        assert_eq!(staged, private.join("astrald"));
        assert_eq!(std::fs::metadata(&private).unwrap().permissions().mode() & 0o777, 0o700);
        assert_eq!(std::fs::metadata(&staged).unwrap().permissions().mode() & 0o777, 0o700);
        assert_eq!(std::fs::read(&staged).unwrap(), std::fs::read(&src).unwrap());
        let ino = std::os::unix::fs::MetadataExt::ino(&std::fs::metadata(&staged).unwrap());
        stage_binary(&plan).unwrap();
        assert_eq!(std::os::unix::fs::MetadataExt::ino(&std::fs::metadata(&staged).unwrap()), ino, "the same bytes: not copied again");
        std::fs::write(&src, b"#!/bin/sh\necho new version\n").unwrap();
        stage_binary(&plan).unwrap();
        assert_eq!(std::fs::read(&staged).unwrap(), b"#!/bin/sh\necho new version\n", "a new version is copied over");
        assert!(stage_binary(&BinaryPlan::Refuse("no".into())).is_err());
    }

    /// The copy reads the handle it checked: a source swapped for a symlink is refused.
    #[cfg(unix)]
    #[test]
    fn staging_refuses_a_source_that_became_a_symlink() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        let real = exe_like(&root.join("app"));
        let link = root.join("link");
        std::os::unix::fs::symlink(&real, &link).unwrap();
        let plan = BinaryPlan::Copy { from: link, to: root.join("priv").join("astrald") };
        assert!(stage_binary(&plan).is_err());
        let plan = BinaryPlan::Copy { from: real, to: root.join("priv").join("astrald") };
        assert!(stage_binary(&plan).is_ok());
    }

    #[cfg(unix)]
    #[test]
    fn the_test_binary_in_the_build_folder_is_used_in_place() {
        // A real, sound location (the build folder of this repository).
        let me = std::env::current_exe().unwrap();
        assert!(matches!(plan_binary(&me, &[], None), BinaryPlan::Use(_)), "{:?}", plan_binary(&me, &[], None));
    }

    #[test]
    fn temporary_folders_and_the_appimage_mount_are_untrusted() {
        let roots = untrusted_roots();
        #[cfg(not(windows))]
        assert!(roots.contains(&PathBuf::from("/tmp")));
        assert!(roots.contains(&std::env::temp_dir()));
    }

    fn installs_and_uninstalls(kind: Kind) -> (Vec<Cmd>, Vec<Cmd>) {
        let tmp = tempfile::tempdir().unwrap();
        let dev = tmp.path().join("dev");
        std::fs::create_dir_all(&dev).unwrap();
        let sup = Supervisor { kind, unit_dir: tmp.path().join("units"), dry_run: true };
        let spec = Spec { binary: tmp.path().join("astrald"), dev_dir: dev.clone() };
        assert!(!sup.installed());
        assert!(!sup.up_to_date(&spec));
        let ran = sup.ensure(&spec).unwrap();
        assert!(sup.installed(), "{kind:?} wrote its units");
        assert!(sup.up_to_date(&spec));
        assert!(sup.ensure(&spec).unwrap().is_empty(), "the same units: nothing reloaded, a running service is left alone");
        let moved = Spec { binary: tmp.path().join("elsewhere").join("astrald"), dev_dir: dev.clone() };
        assert!(!sup.ensure(&moved).unwrap().is_empty(), "a moved app is installed again");
        // Restart forgets the crash record.
        super::super::write_state(&dev, &super::super::State { gave_up: true, ..Default::default() }).unwrap();
        sup.restart(&spec).unwrap();
        assert!(super::super::read_state(&dev).is_none());
        let gone = sup.uninstall(&dev).unwrap();
        assert!(!sup.installed());
        assert!(sup.unit_files().iter().all(|f| !f.exists()));
        // Uninstalling twice is fine.
        sup.uninstall(&dev).unwrap();
        (ran, gone)
    }

    #[test]
    fn launchd_install_and_uninstall_into_a_temp_dir() {
        let (ran, gone) = installs_and_uninstalls(Kind::Launchd);
        assert_eq!(ran[0][..2], ["launchctl", "bootout"]);
        assert_eq!(ran[1][..2], ["launchctl", "bootstrap"]);
        assert!(ran[1][2].starts_with("gui/"));
        assert!(ran[1][3].ends_with("tech.perseusoft.astrald.plist"));
        assert_eq!(gone[0][..2], ["launchctl", "bootout"]);
        assert!(gone[0][2].ends_with("/tech.perseusoft.astrald"));
    }

    #[test]
    fn systemd_install_and_uninstall_into_a_temp_dir() {
        let (ran, gone) = installs_and_uninstalls(Kind::Systemd);
        assert!(ran.contains(&vec!["systemctl".into(), "--user".into(), "enable".into(), "--now".into(), "astrald.socket".into()]));
        assert!(ran.iter().any(|c| c.join(" ") == "systemctl --user daemon-reload"));
        assert!(gone.iter().any(|c| c.join(" ") == "systemctl --user disable --now astrald.socket"));
    }

    #[test]
    fn only_the_task_scheduler_is_stopped_before_an_update() {
        let dir = tempfile::tempdir().unwrap().path().to_path_buf();
        let task = Supervisor { kind: Kind::TaskScheduler, unit_dir: dir.clone(), dry_run: true };
        assert_eq!(task.stop_for_update(), vec![vec!["schtasks".to_owned(), "/End".into(), "/TN".into(), TASK_NAME.into()]]);
        for kind in [Kind::Launchd, Kind::Systemd] {
            assert!(Supervisor { kind, unit_dir: dir.clone(), dry_run: true }.stop_for_update().is_empty());
        }
    }

    #[test]
    fn task_scheduler_install_and_uninstall_into_a_temp_dir() {
        let (ran, gone) = installs_and_uninstalls(Kind::TaskScheduler);
        assert!(ran.iter().any(|c| c[..2] == ["schtasks", "/Create"]));
        assert!(gone.iter().any(|c| c[..2] == ["schtasks", "/Delete"]));
    }
}
