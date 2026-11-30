//! Opening Astral for an agent that asks for a tool while Astral is closed (#159).
//!
//! The owner's decision is proactive: an agent that already works with Astral
//! (Developer mode was on) gets what it asked for without a prompt, so the
//! bridge starts the app itself. Two conditions keep that from being a hazard:
//!
//! * **Developer mode was on.** The token file in the dev directory is the
//!   signal (Astral removes it when Developer mode is turned off and leaves it
//!   on a plain quit, see `transport`). No token, no launch: the agent is told
//!   how to enable Developer mode instead.
//! * **One attempt per [`RELAUNCH_AFTER`].** A failed attempt is remembered for
//!   that long and answered at once; a successful one is waited for, never
//!   repeated.
//!
//! Nothing else is started and nothing is opened on the network: the command is
//! the user's own installed Astral.
//!
//! ## Which command
//!
//! 1. `ASTRAL_APP_LAUNCH`, when set: run through the shell (`sh -c`, `cmd /C`).
//!    For development and the end-to-end examples; it is the bridge's own
//!    environment, which the user's agent configuration owns.
//! 2. The app this bridge was installed with (the bridge ships inside Astral's
//!    bundle): macOS `open <Astral.app>` found from the bridge's own path;
//!    Windows and Linux the `astral-desktop` binary next to `astral-mcp`.
//! 3. macOS `open -b tech.perseusoft.astral`, then `open -a Astral`; Linux
//!    `astral-desktop` and `astral` on `PATH`, then `gtk-launch`; Windows the
//!    per-user and per-machine install folders.
//!
//! Steps 2 and 3 start the *installed* Astral, which uses the default data
//! directory. When the bridge was pointed at another directory (`--dir`,
//! `ASTRAL_DEV_DIR`: a second Astral, a test), they are skipped, because that
//! app would never listen where the bridge looks.
//!
//! Not verified on Windows or on a real Linux install (CI compiles them only).

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use crate::transport::DevPaths;

/// The macOS bundle identifier (`identifier` in `tauri.conf.json`; a test in the
/// desktop crate keeps the two equal).
pub const MACOS_BUNDLE_ID: &str = "tech.perseusoft.astral";
/// The environment variable that overrides the launch command.
pub const LAUNCH_ENV: &str = "ASTRAL_APP_LAUNCH";
/// One launch attempt per this long.
pub const RELAUNCH_AFTER: Duration = Duration::from_secs(60);
/// A launch command still running after this long is taken to have detached.
const SETTLE: Duration = Duration::from_secs(3);

/// What asking for a launch came to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    /// Astral was started just now: wait for its socket.
    Started,
    /// It was started less than a minute ago: keep waiting for that one.
    InFlight,
    /// It could not be started (now, or in the last minute): say why.
    Failed(String),
}

/// One command to try.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Cmd {
    Shell(String),
    Prog(String, Vec<String>),
}

pub struct Launcher {
    /// The installed app's own commands may be tried (the bridge is on the default directory).
    allow_installed: bool,
    last: Option<(Instant, Result<(), String>)>,
}

impl Launcher {
    #[must_use]
    pub fn new(paths: &DevPaths) -> Self {
        Self { allow_installed: DevPaths::default_location().is_some_and(|d| &d == paths), last: None }
    }

    /// Developer mode was on when Astral last ran: the token file exists.
    #[must_use]
    pub fn developer_mode_was_on(paths: &DevPaths) -> bool {
        std::fs::symlink_metadata(&paths.token).is_ok_and(|m| m.is_file())
    }

    /// Start Astral unless that was already tried in the last [`RELAUNCH_AFTER`].
    pub async fn ensure(&mut self) -> Outcome {
        if let Some((at, res)) = &self.last {
            if at.elapsed() < RELAUNCH_AFTER {
                return match res {
                    Ok(()) => Outcome::InFlight,
                    Err(e) => Outcome::Failed(e.clone()),
                };
            }
        }
        let env = std::env::var(LAUNCH_ENV).ok().filter(|v| !v.trim().is_empty());
        let exe = std::env::current_exe().ok();
        let cmds = candidates(env.as_deref(), exe.as_deref(), self.allow_installed);
        let res = if cmds.is_empty() {
            Err("this astral-mcp was started with a custom --dir or ASTRAL_DEV_DIR, so it cannot tell which Astral to open: start that Astral yourself".to_owned())
        } else {
            run_first(&cmds).await
        };
        crate::bridge_log::log(if res.is_ok() { "INFO" } else { "ERROR" }, &format!("launching Astral: {}", res.as_ref().map_or_else(Clone::clone, |()| "started".to_owned())));
        self.last = Some((Instant::now(), res.clone()));
        match res {
            Ok(()) => Outcome::Started,
            Err(e) => Outcome::Failed(e),
        }
    }
}

/// The `.app` a bridge at `exe` belongs to (`…/Astral.app/Contents/MacOS/astral-mcp`).
fn app_bundle_of(exe: &Path) -> Option<PathBuf> {
    let macos = exe.parent()?;
    let contents = macos.parent()?;
    let app = contents.parent()?;
    (macos.file_name()? == "MacOS" && contents.file_name()? == "Contents" && app.extension()? == "app").then(|| app.to_path_buf())
}

fn candidates(env: Option<&str>, exe: Option<&Path>, allow_installed: bool) -> Vec<Cmd> {
    if let Some(c) = env {
        return vec![Cmd::Shell(c.to_owned())];
    }
    if !allow_installed {
        return Vec::new();
    }
    let mut v = Vec::new();
    #[cfg(target_os = "macos")]
    {
        if let Some(app) = exe.and_then(app_bundle_of) {
            v.push(Cmd::Prog("open".into(), vec![app.display().to_string()]));
        }
        v.push(Cmd::Prog("open".into(), vec!["-b".into(), MACOS_BUNDLE_ID.into()]));
        v.push(Cmd::Prog("open".into(), vec!["-a".into(), "Astral".into()]));
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        if let Some(sibling) = exe.and_then(Path::parent).map(|d| d.join("astral-desktop")).filter(|p| p.is_file()) {
            v.push(Cmd::Prog(sibling.display().to_string(), Vec::new()));
        }
        v.push(Cmd::Prog("astral-desktop".into(), Vec::new()));
        v.push(Cmd::Prog("astral".into(), Vec::new()));
        v.push(Cmd::Prog("gtk-launch".into(), vec!["astral-desktop".into()]));
        v.push(Cmd::Prog("gtk-launch".into(), vec!["astral".into()]));
    }
    #[cfg(windows)]
    {
        if let Some(sibling) = exe.and_then(Path::parent).map(|d| d.join("astral-desktop.exe")).filter(|p| p.is_file()) {
            v.push(Cmd::Prog(sibling.display().to_string(), Vec::new()));
        }
        for var in ["LOCALAPPDATA", "ProgramFiles"] {
            if let Some(base) = std::env::var_os(var) {
                for dir in ["Astral", "Programs\\Astral"] {
                    let p = Path::new(&base).join(dir).join("astral-desktop.exe");
                    if p.is_file() {
                        v.push(Cmd::Prog(p.display().to_string(), Vec::new()));
                    }
                }
            }
        }
    }
    let _ = exe;
    v
}

async fn run_first(cmds: &[Cmd]) -> Result<(), String> {
    let mut last = String::from("no command to start Astral");
    for c in cmds {
        match run(c).await {
            Ok(()) => return Ok(()),
            Err(e) => last = e,
        }
    }
    Err(format!("could not start Astral ({last}). Open Astral yourself, then retry"))
}

async fn run(c: &Cmd) -> Result<(), String> {
    let mut cmd = match c {
        Cmd::Shell(s) => {
            #[cfg(windows)]
            let mut x = tokio::process::Command::new("cmd");
            #[cfg(windows)]
            x.arg("/C").arg(s);
            #[cfg(not(windows))]
            let mut x = tokio::process::Command::new("sh");
            #[cfg(not(windows))]
            x.arg("-c").arg(s);
            x
        }
        Cmd::Prog(p, args) => {
            let mut x = tokio::process::Command::new(p);
            x.args(args);
            x
        }
    };
    cmd.stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).kill_on_drop(false);
    // Its own process group: the agent ending the bridge must not take Astral with it.
    #[cfg(unix)]
    cmd.process_group(0);
    let mut child = cmd.spawn().map_err(|e| format!("{}: {e}", describe(c)))?;
    match tokio::time::timeout(SETTLE, child.wait()).await {
        Ok(Ok(status)) if status.success() => Ok(()),
        Ok(Ok(status)) => Err(format!("{} exited with {status}", describe(c))),
        Ok(Err(e)) => Err(format!("{}: {e}", describe(c))),
        // Still running: a launcher that stays up is the app itself or a detaching script.
        Err(_) => Ok(()),
    }
}

fn describe(c: &Cmd) -> String {
    match c {
        Cmd::Shell(_) => LAUNCH_ENV.to_owned(),
        Cmd::Prog(p, _) => Path::new(p).file_name().map_or_else(|| p.clone(), |n| n.to_string_lossy().into_owned()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_bundle_is_found_from_the_bridge_inside_it() {
        let exe = Path::new("/Applications/Astral.app/Contents/MacOS/astral-mcp");
        assert_eq!(app_bundle_of(exe), Some(PathBuf::from("/Applications/Astral.app")));
        assert_eq!(app_bundle_of(Path::new("/usr/local/bin/astral-mcp")), None);
        assert_eq!(app_bundle_of(Path::new("/x/target/debug/astral-mcp")), None);
    }

    #[test]
    fn the_override_wins_and_a_custom_dir_gets_no_default_command() {
        assert_eq!(candidates(Some("start-it"), None, false), vec![Cmd::Shell("start-it".into())]);
        assert!(candidates(None, None, false).is_empty());
    }

    #[test]
    fn developer_mode_is_the_token_file() {
        let dir = tempfile::tempdir().unwrap();
        let paths = DevPaths::in_dir(dir.path());
        assert!(!Launcher::developer_mode_was_on(&paths));
        std::fs::write(&paths.token, "t").unwrap();
        assert!(Launcher::developer_mode_was_on(&paths));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_failing_command_is_remembered_for_a_minute() {
        let dir = tempfile::tempdir().unwrap();
        let mut l = Launcher::new(&DevPaths::in_dir(dir.path()));
        // The override is read from the environment; run the command directly instead.
        let res = run_first(&[Cmd::Shell("exit 3".into())]).await;
        assert!(res.as_ref().is_err_and(|e| e.contains("exited")), "{res:?}");
        l.last = Some((Instant::now(), res.clone()));
        assert_eq!(l.ensure().await, Outcome::Failed(res.unwrap_err()));
        l.last = Some((Instant::now(), Ok(())));
        assert_eq!(l.ensure().await, Outcome::InFlight);
    }
}
