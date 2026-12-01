//! Installing `astrald` under the OS's per-user supervisor (#160), so it starts
//! on demand and comes back after a crash:
//!
//! | OS | unit | on demand | after a crash |
//! |---|---|---|---|
//! | macOS | `~/Library/LaunchAgents/tech.perseusoft.astrald.plist` | launchd `Sockets` | `KeepAlive {SuccessfulExit: false}`, `ThrottleInterval` 10 |
//! | Linux | `~/.config/systemd/user/astrald.{socket,service}` | systemd socket unit | `Restart=on-failure`, `RestartSec=2`, `StartLimitBurst=5` in 60 s |
//! | Windows | Task Scheduler `\Astral\astrald`, at logon | no (always running) | `RestartOnFailure` 1 min × 5 (not verified on Windows) |
//!
//! [`ENV_DIR`] moves the unit files elsewhere and [`ENV_DRY_RUN`] writes them
//! without running `launchctl` / `systemctl` / `schtasks`: tests and the e2e
//! examples use both, under a temporary `HOME`, and never touch the real
//! `~/Library/LaunchAgents`.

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
        check_path(&spec.binary)?;
        check_path(&spec.dev_dir)?;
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

    fn run(&self, ran: &mut Vec<Cmd>, argv: &[&str]) -> Result<(), String> {
        ran.push(argv.iter().map(|s| (*s).to_owned()).collect());
        if self.dry_run {
            return Ok(());
        }
        let out = Command::new(argv[0]).args(&argv[1..]).output().map_err(|e| format!("{}: {e}", argv[0]))?;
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

/// A path that goes into a unit file: absolute, no control characters (a
/// newline would add a line to the unit).
fn check_path(p: &Path) -> Result<(), String> {
    let s = p.to_string_lossy();
    if !p.is_absolute() || s.chars().any(char::is_control) {
        return Err(format!("{} cannot be used in a service definition", p.display()));
    }
    Ok(())
}

fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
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

/// A value for a systemd unit: `%` doubled, quoted when it has spaces.
fn systemd_arg(s: &str) -> String {
    let s = s.replace('%', "%%");
    if s.contains([' ', '"', '\\', '\'']) {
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

    #[test]
    fn the_plist_activates_on_the_socket_and_relaunches_only_after_a_crash() {
        let p = launchd_plist(&spec());
        assert!(p.contains("<string>tech.perseusoft.astrald</string>"));
        assert!(p.contains("<key>Sockets</key>") && p.contains("<key>SockPathName</key>"));
        assert!(p.contains("/Users/a b/Library/Application Support/astral/dev/astrald.sock"));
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
        assert!(sock.contains("ListenStream=/Users/a b/Library/Application Support/astral/dev/astrald.sock"));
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
    fn task_scheduler_install_and_uninstall_into_a_temp_dir() {
        let (ran, gone) = installs_and_uninstalls(Kind::TaskScheduler);
        assert!(ran.iter().any(|c| c[..2] == ["schtasks", "/Create"]));
        assert!(gone.iter().any(|c| c[..2] == ["schtasks", "/Delete"]));
    }
}
