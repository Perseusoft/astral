//! The background service `astrald` (#160), from the app's side: installed
//! under the OS supervisor while Developer mode and the `backgroundService`
//! setting are both on, removed when either is turned off, and its status for
//! Settings → Developer.
//!
//! ```ts
//! await invoke<BackgroundStatus>('devmcp_background_status');
//! await invoke<BackgroundStatus>('devmcp_background_restart'); // after "stopped after repeated crashes"
//! // The switch is the `backgroundService` setting (devmcp_set_settings installs or removes it).
//! // BackgroundStatus: { installed, state: 'off'|'running'|'idle'|'crashed', gaveUp,
//! //                     lastError?, version?, versionMismatch, note? }
//! ```
//!
//! A debug build (`cargo tauri dev`) installs nothing unless
//! `ASTRALD_SUPERVISOR_DIR` (tests: units go to that folder) or
//! `ASTRAL_DEV_BACKGROUND_SERVICE=1` is set, so a development app never leaves
//! a LaunchAgent pointing into `target/debug`.
//!
//! The unit never names a binary in a temporary, shared or removable place
//! (`supervisor::plan_binary`): an AppImage's `astrald` (inside its `/tmp`
//! mount) is copied to `~/.local/lib/astral/` first, and an app that runs from
//! a disk image or App Translocation is refused, with the reason in the status.

use std::path::PathBuf;

use astral_mcp::daemon::supervisor::{self, Spec, Supervisor};
use astral_mcp::daemon::{self, Status};
use astral_mcp::policy::Settings;
use astral_mcp::transport::DevPaths;

/// Opt a development build in.
pub const ENV_DEV_OPT_IN: &str = "ASTRAL_DEV_BACKGROUND_SERVICE";

/// Why this build does not install the service, if it does not.
fn not_here() -> Option<String> {
    if !cfg!(debug_assertions) {
        return None;
    }
    let test_dir = std::env::var_os(supervisor::ENV_DIR).is_some_and(|d| !d.is_empty());
    let opted_in = std::env::var(ENV_DEV_OPT_IN).is_ok_and(|v| v == "1");
    (!test_dir && !opted_in).then(|| format!("Development build: the background service is not installed (set {ENV_DEV_OPT_IN}=1 to try it)."))
}

/// `astrald` next to Astral's own executable (the bundled sidecar).
fn binary() -> Result<PathBuf, String> {
    let exe = std::env::current_exe().map_err(|e| format!("cannot locate Astral's own executable: {e}"))?;
    let exe = exe.canonicalize().unwrap_or(exe);
    let dir = exe.parent().ok_or("cannot locate Astral's own folder")?;
    let p = dir.join(daemon::BINARY_NAME);
    if p.is_file() {
        Ok(p)
    } else if cfg!(debug_assertions) {
        Err(format!("{} was not found next to Astral; run `cargo build -p astrald`.", daemon::BINARY_NAME))
    } else {
        Err(format!("{} is missing from this installation; reinstall Astral.", daemon::BINARY_NAME))
    }
}

/// What the unit will name, decided without touching anything.
fn binary_plan() -> Result<supervisor::BinaryPlan, String> {
    Ok(supervisor::plan_binary(&binary()?, &supervisor::untrusted_roots(), supervisor::private_bin_dir().as_deref()))
}

/// Why the binary cannot be installed, if it cannot.
fn binary_problem() -> Option<String> {
    match binary_plan() {
        Err(e) | Ok(supervisor::BinaryPlan::Refuse(e)) => Some(e),
        Ok(_) => None,
    }
}

/// The binary the unit names: in place, or a private copy (see the module docs).
fn installable_binary() -> Result<PathBuf, String> {
    supervisor::stage_binary(&binary_plan()?)
}

fn wanted(settings: &Settings) -> bool {
    settings.enabled && settings.background_service
}

/// Install or remove the service to match `settings`. Idempotent: the same
/// units already in place are left alone, so a running service keeps running.
///
/// # Errors
///
/// No supervisor on this OS, the binary is missing, or the supervisor refused.
pub fn sync(settings: &Settings, paths: Option<&DevPaths>) -> Result<(), String> {
    if not_here().is_some() {
        return Ok(());
    }
    let paths = paths.ok_or("no data directory for the background service")?;
    let sup = Supervisor::for_user().ok_or("this system has no per-user service manager Astral can use")?;
    if wanted(settings) {
        astral_mcp::transport::prepare_dir(paths).map_err(|e| e.to_string())?;
        let spec = Spec { binary: installable_binary()?, dev_dir: paths.dir.clone() };
        let ran = sup.ensure(&spec)?;
        if !ran.is_empty() {
            tracing::info!(units = ?sup.unit_files(), "devmcp: background service installed");
        }
    } else if sup.installed() {
        sup.uninstall(&paths.dir)?;
        tracing::info!("devmcp: background service removed");
    }
    Ok(())
}

/// The status Settings → Developer shows.
#[must_use]
pub fn status(settings: &Settings, paths: Option<&DevPaths>) -> Status {
    let sup = Supervisor::for_user();
    let installed = sup.as_ref().is_some_and(Supervisor::installed);
    let mut st = match paths {
        Some(p) => daemon::status(&p.dir, installed, env!("CARGO_PKG_VERSION"), daemon::pid_alive),
        None => daemon::status(std::path::Path::new(""), false, env!("CARGO_PKG_VERSION"), |_| false),
    };
    if wanted(settings) && !installed {
        st.note = not_here().or_else(binary_problem).or_else(|| sup.is_none().then(|| "this system has no per-user service manager Astral can use".to_owned()));
    }
    st
}

/// Forget the crashes and install again (the Restart button).
///
/// # Errors
///
/// The service is turned off, or as [`sync`].
pub fn restart(settings: &Settings, paths: Option<&DevPaths>) -> Result<(), String> {
    if !wanted(settings) {
        return Err("Turn on Developer mode and \"Keep agents available in the background\" first.".to_owned());
    }
    if let Some(why) = not_here() {
        return Err(why);
    }
    let paths = paths.ok_or("no data directory for the background service")?;
    let sup = Supervisor::for_user().ok_or("this system has no per-user service manager Astral can use")?;
    astral_mcp::transport::prepare_dir(paths).map_err(|e| e.to_string())?;
    sup.restart(&Spec { binary: installable_binary()?, dev_dir: paths.dir.clone() }).map(|_| ())
}

/// The background service's status.
///
/// # Errors
///
/// When called from anything but the main window.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub async fn devmcp_background_status(webview: tauri::Webview) -> Result<Status, String> {
    super::main_only(&webview)?;
    let (settings, paths) = super::background_inputs()?;
    tokio::task::spawn_blocking(move || status(&settings, paths.as_ref())).await.map_err(|e| e.to_string())
}

/// Restart the background service after it gave up (user button only).
///
/// # Errors
///
/// Not the main window; the service is turned off; the supervisor refused.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub async fn devmcp_background_restart(webview: tauri::Webview) -> Result<Status, String> {
    super::main_only(&webview)?;
    let (settings, paths) = super::background_inputs()?;
    tokio::task::spawn_blocking(move || {
        restart(&settings, paths.as_ref())?;
        Ok(status(&settings, paths.as_ref()))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_service_is_wanted_only_with_developer_mode_and_the_setting_on() {
        let on = Settings { enabled: true, ..Settings::default() };
        assert!(on.background_service, "on by default");
        assert!(wanted(&on));
        assert!(!wanted(&Settings { background_service: false, ..on }));
        assert!(!wanted(&Settings::default()), "Developer mode off");
    }

    #[test]
    fn a_debug_build_installs_nothing_without_an_opt_in() {
        // The test binary is a debug build, run without the variables.
        if std::env::var_os(supervisor::ENV_DIR).is_none() && std::env::var_os(ENV_DEV_OPT_IN).is_none() {
            assert!(not_here().is_some());
            let tmp = tempfile::tempdir().unwrap();
            let paths = DevPaths::in_dir(tmp.path().join("dev"));
            assert_eq!(sync(&Settings { enabled: true, ..Settings::default() }, Some(&paths)), Ok(()));
            assert!(!paths.dir.exists(), "nothing was prepared or installed");
            // The note only shows while the user's service manager has no Astral
            // service; a machine with an installed Astral has one, so skip it there.
            if !Supervisor::for_user().as_ref().is_some_and(Supervisor::installed) {
                let st = status(&Settings { enabled: true, ..Settings::default() }, Some(&paths));
                assert!(st.note.as_deref().is_some_and(|n| n.contains("Development build")), "{st:?}");
            }
            assert!(restart(&Settings { enabled: true, ..Settings::default() }, Some(&paths)).is_err());
        }
    }
}
