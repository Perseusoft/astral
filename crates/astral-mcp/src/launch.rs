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
//! Steps 2 and 3 start the *installed* Astral, which listens in its default
//! dev directory, `<data dir>/astral/dev`. They are only tried when the bridge
//! looks in exactly that directory. A bridge pointed anywhere else (`--dir`, or
//! `ASTRAL_DEV_DIR` set in the bridge's own environment: a second Astral, a
//! test) gets no default command, because the app those commands open does
//! not see the bridge's environment and would never listen where the bridge
//! looks. `ASTRAL_DEV_DIR` set to the default directory itself changes nothing.
//! Only the directory is compared: the bridge's per-process id
//! (`DevPaths::bridge_id`) plays no part.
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
pub enum Cmd {
    Shell(String),
    Prog(String, Vec<String>),
}

pub struct Launcher {
    /// The installed app's own commands may be tried (the bridge is on the default directory).
    allow_installed: bool,
    last: Option<(Instant, Result<(), String>)>,
}

/// The dev directory the installed Astral listens in: `<data dir>/astral/dev`.
/// Unlike [`DevPaths::default_location`], `ASTRAL_DEV_DIR` is not read: the app
/// an `open` starts does not inherit the bridge's environment.
#[must_use]
pub fn installed_app_dir() -> Option<PathBuf> {
    dirs::data_dir().map(|d| d.join("astral").join("dev"))
}

/// May a bridge looking in `bridge_dir` start the installed app, whose dev
/// directory is `app_dir`? Only when they are the same directory.
#[must_use]
pub fn may_open_installed(bridge_dir: &Path, app_dir: Option<&Path>) -> bool {
    let Some(app_dir) = app_dir else { return false };
    if bridge_dir == app_dir {
        return true;
    }
    // The same folder spelled differently (a symlink, `..`): compared once both exist.
    matches!((bridge_dir.canonicalize(), app_dir.canonicalize()), (Ok(a), Ok(b)) if a == b)
}

impl Launcher {
    #[must_use]
    pub fn new(paths: &DevPaths) -> Self {
        Self::for_app_dir(paths, installed_app_dir().as_deref())
    }

    /// As [`Self::new`], with the installed app's dev directory given (tests).
    #[must_use]
    pub fn for_app_dir(paths: &DevPaths, app_dir: Option<&Path>) -> Self {
        Self { allow_installed: may_open_installed(&paths.dir, app_dir), last: None }
    }

    /// Developer mode was on when Astral last ran: the token file exists.
    #[must_use]
    pub fn developer_mode_was_on(paths: &DevPaths) -> bool {
        std::fs::symlink_metadata(&paths.token).is_ok_and(|m| m.is_file())
    }

    /// Start Astral unless that was already tried in the last [`RELAUNCH_AFTER`].
    pub async fn ensure(&mut self) -> Outcome {
        let env = std::env::var(LAUNCH_ENV).ok().filter(|v| !v.trim().is_empty());
        let exe = std::env::current_exe().ok();
        self.ensure_with(env.as_deref(), exe.as_deref(), run).await
    }

    /// [`Self::ensure`] with the override, the bridge's own path and the
    /// command runner given: tests see which commands would run, and run none.
    pub async fn ensure_with<F>(&mut self, env: Option<&str>, exe: Option<&Path>, runner: F) -> Outcome
    where
        F: AsyncFnMut(&Cmd) -> Result<(), String>,
    {
        if let Some((at, res)) = &self.last {
            if at.elapsed() < RELAUNCH_AFTER {
                return match res {
                    Ok(()) => Outcome::InFlight,
                    Err(e) => Outcome::Failed(e.clone()),
                };
            }
        }
        let cmds = candidates(env, exe, self.allow_installed);
        let res = if cmds.is_empty() {
            Err("this astral-mcp looks for Astral in a custom directory (--dir or ASTRAL_DEV_DIR), so it cannot tell which Astral to open: start that Astral yourself".to_owned())
        } else {
            run_first_with(&cmds, runner).await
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

#[cfg(test)]
async fn run_first(cmds: &[Cmd]) -> Result<(), String> {
    run_first_with(cmds, run).await
}

async fn run_first_with<F>(cmds: &[Cmd], mut runner: F) -> Result<(), String>
where
    F: AsyncFnMut(&Cmd) -> Result<(), String>,
{
    let mut last = String::from("no command to start Astral");
    for c in cmds {
        match runner(c).await {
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
    use std::sync::{Arc, Mutex};

    /// A bridge as `run_with` builds it: the same directory, with its process id set.
    fn bridge_paths(dir: &Path) -> DevPaths {
        let mut p = DevPaths::in_dir(dir);
        p.bridge_id = Some("0123456789abcdef0123456789abcdef".into());
        p
    }

    #[test]
    fn a_bridge_with_its_id_set_on_the_default_dir_may_open_the_installed_app() {
        let app = tempfile::tempdir().unwrap();
        let dev = app.path().join("astral").join("dev");
        // Regression: comparing whole `DevPaths` made this false once `bridge_id` was set.
        assert!(Launcher::for_app_dir(&bridge_paths(&dev), Some(&dev)).allow_installed);
        assert!(may_open_installed(&dev, Some(&dev)));
        // The same folder through a symlink.
        #[cfg(unix)]
        {
            std::fs::create_dir_all(&dev).unwrap();
            let link = app.path().join("link");
            std::os::unix::fs::symlink(app.path().join("astral"), &link).unwrap();
            assert!(may_open_installed(&link.join("dev"), Some(&dev)));
        }
    }

    #[test]
    fn a_bridge_on_another_dir_never_opens_the_installed_app() {
        let app = tempfile::tempdir().unwrap();
        let dev = app.path().join("astral").join("dev");
        // ASTRAL_DEV_DIR (or --dir) pointing elsewhere: `DevPaths::default_location`
        // would follow it, the installed app would not.
        let elsewhere = tempfile::tempdir().unwrap();
        let l = Launcher::for_app_dir(&bridge_paths(elsewhere.path()), Some(&dev));
        assert!(!l.allow_installed);
        assert!(!may_open_installed(elsewhere.path(), None), "no data directory: nothing to open");
    }

    #[test]
    fn the_installed_apps_dir_is_the_data_dir_one() {
        // Never the bridge's ASTRAL_DEV_DIR: only `dirs::data_dir()`.
        assert_eq!(installed_app_dir(), dirs::data_dir().map(|d| d.join("astral").join("dev")));
    }

    /// The default commands, in order, through an injected runner: nothing is launched.
    #[tokio::test]
    async fn the_default_commands_are_tried_in_order_until_one_starts() {
        let app = tempfile::tempdir().unwrap();
        let dev = app.path().join("dev");
        let mut l = Launcher::for_app_dir(&bridge_paths(&dev), Some(&dev));
        let ran: Arc<Mutex<Vec<Cmd>>> = Arc::default();
        let r2 = Arc::clone(&ran);
        let exe = Path::new("/Applications/Astral.app/Contents/MacOS/astral-mcp");
        // Every command but the second fails.
        let out = l
            .ensure_with(None, Some(exe), async move |c: &Cmd| {
                let mut v = r2.lock().unwrap();
                v.push(c.clone());
                if v.len() == 2 { Ok(()) } else { Err("no".to_owned()) }
            })
            .await;
        let ran = ran.lock().unwrap().clone();
        let want_first_two: Vec<Cmd> = if cfg!(target_os = "macos") {
            vec![Cmd::Prog("open".into(), vec!["/Applications/Astral.app".into()]), Cmd::Prog("open".into(), vec!["-b".into(), MACOS_BUNDLE_ID.into()])]
        } else if cfg!(windows) {
            // No install folder exists here: nothing to try.
            Vec::new()
        } else {
            vec![Cmd::Prog("astral-desktop".into(), Vec::new()), Cmd::Prog("astral".into(), Vec::new())]
        };
        if want_first_two.is_empty() {
            assert!(matches!(out, Outcome::Failed(_)));
            return;
        }
        assert_eq!(out, Outcome::Started);
        assert_eq!(ran, want_first_two, "stops at the first command that starts");
        // Asked again within the minute: nothing runs, the start is waited for.
        let again = l.ensure_with(None, Some(exe), async |_c: &Cmd| panic!("must not run")).await;
        assert_eq!(again, Outcome::InFlight);
    }

    #[tokio::test]
    async fn a_bridge_on_another_dir_runs_only_the_override() {
        let other = tempfile::tempdir().unwrap();
        let app = tempfile::tempdir().unwrap();
        let mut l = Launcher::for_app_dir(&bridge_paths(other.path()), Some(app.path()));
        let out = l.ensure_with(None, Some(Path::new("/Applications/Astral.app/Contents/MacOS/astral-mcp")), async |_c: &Cmd| panic!("no default command for a custom dir")).await;
        assert!(matches!(&out, Outcome::Failed(m) if m.contains("custom directory")), "{out:?}");
        let mut l = Launcher::for_app_dir(&bridge_paths(other.path()), Some(app.path()));
        let ran: Arc<Mutex<Vec<Cmd>>> = Arc::default();
        let r2 = Arc::clone(&ran);
        let out = l
            .ensure_with(Some("start-my-astral"), None, async move |c: &Cmd| {
                r2.lock().unwrap().push(c.clone());
                Ok(())
            })
            .await;
        assert_eq!(out, Outcome::Started);
        assert_eq!(*ran.lock().unwrap(), vec![Cmd::Shell("start-my-astral".into())]);
    }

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
