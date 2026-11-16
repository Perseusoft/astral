//! "Is Astral the default browser?" and "make it the default" (issue #83).
//!
//! The OS-specific rules differ and are worth stating once:
//!
//!  * **macOS**: `NSWorkspace setDefaultApplicationAtURL:toOpenURLsWithScheme:`
//!    for `http` and `https` (macOS 12 and later; on 10.15 to 11 the selector is
//!    missing, the setter says so and the user chooses in System Settings); the
//!    system shows its own confirmation. Status asks
//!    `NSWorkspace URLForApplicationToOpenURL:` and compares the bundle id.
//!    Only an installed `.app` can be made the default, not a bare dev binary.
//!  * **Windows 10/11**: an app may not set itself as the default. The setter
//!    opens Windows Settings on the default-apps page for Astral (`registeredAppUser`,
//!    or `registeredAppMachine` for a per-machine install) and reports
//!    `openedSettings: true`. Status reads the `UserChoice` ProgId of http and
//!    https. Not verified on Windows (compiled in CI only).
//!  * **Linux**: `xdg-settings set|get default-web-browser <file>`, run without
//!    a shell. A missing `xdg-settings` means "cannot tell" (`isDefault: null`).
//!
//! All three commands are callable by the main window only.

use serde::Serialize;

use tauri::ipc::Channel;

use crate::default_browser::LinkQueue;

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DefaultBrowserStatus {
    /// `None` when this OS or machine cannot tell.
    pub is_default: Option<bool>,
    /// Whether `default_browser_set` can change it without the user going to a
    /// system settings page.
    pub can_set_directly: bool,
    /// `macos`, `windows` or `linux` (Rust's `std::env::consts::OS`).
    pub platform: String,
}

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DefaultBrowserSetResult {
    /// The OS was asked to change it (macOS shows a confirmation; Linux is done).
    pub requested: bool,
    /// Windows: Windows Settings was opened for the user to finish.
    pub opened_settings: bool,
}

fn main_only(webview: &tauri::Webview) -> Result<(), String> {
    if webview.label() == super::browser::MAIN_WINDOW {
        Ok(())
    } else {
        Err("default browser commands are only available to Astral's main window".into())
    }
}

#[tauri::command]
pub async fn default_browser_status(webview: tauri::Webview, app: tauri::AppHandle) -> Result<DefaultBrowserStatus, String> {
    main_only(&webview)?;
    let identifier = app.config().identifier.clone();
    tokio::task::spawn_blocking(move || platform::status(&identifier))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn default_browser_set(webview: tauri::Webview, app: tauri::AppHandle) -> Result<DefaultBrowserSetResult, String> {
    main_only(&webview)?;
    platform::set(&app).await
}

/// The main window hands over a channel; links the OS opened before this call
/// are returned, and later ones arrive through the channel. The channel, not an
/// app-wide event, because only the main window can obtain it.
#[tauri::command]
pub fn default_browser_subscribe(webview: tauri::Webview, on_link: Channel<String>, queue: tauri::State<'_, LinkQueue>) -> Result<Vec<String>, String> {
    main_only(&webview)?;
    Ok(queue.subscribe(on_link))
}

fn platform_name() -> String {
    std::env::consts::OS.to_string()
}

#[cfg(target_os = "macos")]
mod platform {
    use super::*;
    use objc2_app_kit::NSWorkspace;
    use objc2_foundation::{NSBundle, NSString, NSURL};

    const SCHEMES: [&str; 2] = ["http", "https"];

    /// `setDefaultApplicationAtURL:toOpenURLsWithScheme:completionHandler:` is
    /// macOS 12+, and the app supports 10.15: asking an older `NSWorkspace` for
    /// it would raise an unrecognised-selector exception.
    fn can_set() -> bool {
        use objc2::runtime::NSObjectProtocol;
        NSWorkspace::sharedWorkspace().respondsToSelector(objc2::sel!(setDefaultApplicationAtURL:toOpenURLsWithScheme:completionHandler:))
    }

    pub fn status(identifier: &str) -> DefaultBrowserStatus {
        DefaultBrowserStatus { is_default: is_default(identifier), can_set_directly: can_set(), platform: platform_name() }
    }

    fn is_default(identifier: &str) -> Option<bool> {
        let workspace = NSWorkspace::sharedWorkspace();
        for scheme in SCHEMES {
            let probe = NSURL::URLWithString(&NSString::from_str(&format!("{scheme}://example.com/")))?;
            let Some(app) = workspace.URLForApplicationToOpenURL(&probe) else { return Some(false) };
            let id = NSBundle::bundleWithURL(&app).and_then(|b| b.bundleIdentifier()).map(|s| s.to_string());
            if !id.is_some_and(|id| id.eq_ignore_ascii_case(identifier)) {
                return Some(false);
            }
        }
        Some(true)
    }

    pub async fn set(_app: &tauri::AppHandle) -> Result<DefaultBrowserSetResult, String> {
        if !can_set() {
            return Err("this version of macOS cannot do it from Astral: choose Astral under System Settings, Desktop & Dock, Default web browser".into());
        }
        let bundle_url = NSBundle::mainBundle().bundleURL();
        let is_app = bundle_url.path().is_some_and(|p| p.to_string().ends_with(".app"));
        if !is_app {
            return Err("Astral can only be made the default browser from the installed app, not from a development build".into());
        }
        let workspace = NSWorkspace::sharedWorkspace();
        for scheme in SCHEMES {
            // The OS shows its own confirmation; no completion handler is needed
            // because the status is read back when the user returns to Astral.
            workspace.setDefaultApplicationAtURL_toOpenURLsWithScheme_completionHandler(&bundle_url, &NSString::from_str(scheme), None);
        }
        Ok(DefaultBrowserSetResult { requested: true, opened_settings: false })
    }
}

#[cfg(target_os = "windows")]
mod platform {
    use super::*;
    use tauri_plugin_opener::OpenerExt;
    use winreg::{enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE}, RegKey};

    fn prog_id(scheme: &str) -> Option<String> {
        let key = format!(r"Software\Microsoft\Windows\Shell\Associations\UrlAssociations\{scheme}\UserChoice");
        match RegKey::predef(HKEY_CURRENT_USER).open_subkey(key) {
            Ok(k) => k.get_value::<String, _>("ProgId").ok(),
            Err(_) => None,
        }
    }

    pub fn status(_identifier: &str) -> DefaultBrowserStatus {
        // No `UserChoice` key means the user never chose, so Astral is not it.
        let is_default = ["http", "https"].iter().all(|s| prog_id(s).is_some_and(|p| crate::default_browser::windows_progid_is_astral(&p)));
        DefaultBrowserStatus { is_default: Some(is_default), can_set_directly: false, platform: platform_name() }
    }

    pub async fn set(app: &tauri::AppHandle) -> Result<DefaultBrowserSetResult, String> {
        // Windows 10/11 refuse a programmatic change; this opens the page where
        // the user picks Astral (listed through `RegisteredApplications`).
        let registered = |hive| RegKey::predef(hive).open_subkey(r"Software\RegisteredApplications").and_then(|k| k.get_value::<String, _>("Astral")).is_ok();
        let uri = crate::default_browser::windows_settings_uri(registered(HKEY_CURRENT_USER), registered(HKEY_LOCAL_MACHINE));
        app.opener()
            .open_url(uri, None::<&str>)
            .map_err(|e| format!("could not open Windows Settings: {e}"))?;
        Ok(DefaultBrowserSetResult { requested: false, opened_settings: true })
    }
}

#[cfg(target_os = "linux")]
mod platform {
    use super::*;
    use crate::default_browser::{desktop_file_candidates, xdg_output_is_astral};
    use std::time::Duration;

    fn candidates() -> Vec<String> {
        let stem = std::env::current_exe().ok().and_then(|p| p.file_stem().map(|s| s.to_string_lossy().into_owned()));
        desktop_file_candidates(stem.as_deref())
    }

    /// `Err(NotFound)` when `xdg-settings` is not installed.
    fn xdg(args: &[&str]) -> std::io::Result<std::process::Output> {
        std::process::Command::new("xdg-settings").args(args).output()
    }

    pub fn status(_identifier: &str) -> DefaultBrowserStatus {
        let c = candidates();
        let (is_default, can_set) = match xdg(&["get", "default-web-browser"]) {
            Ok(out) if out.status.success() => (Some(xdg_output_is_astral(&String::from_utf8_lossy(&out.stdout), &c)), true),
            Ok(_) => (None, true),
            Err(_) => (None, false),
        };
        DefaultBrowserStatus { is_default, can_set_directly: can_set, platform: platform_name() }
    }

    /// The installed `.desktop` file among the candidates.
    fn installed_desktop_file() -> Option<String> {
        let mut dirs = vec![std::path::PathBuf::from("/usr/share/applications"), std::path::PathBuf::from("/usr/local/share/applications")];
        if let Some(data) = dirs::data_dir() {
            dirs.push(data.join("applications"));
        }
        candidates().into_iter().find(|name| dirs.iter().any(|d| d.join(name).is_file()))
    }

    pub async fn set(_app: &tauri::AppHandle) -> Result<DefaultBrowserSetResult, String> {
        let file = installed_desktop_file().ok_or_else(|| {
            "Astral's desktop entry is not installed (an AppImage that is not integrated into the desktop has none); install the .deb or integrate the AppImage first".to_string()
        })?;
        let run = tokio::task::spawn_blocking(move || xdg(&["set", "default-web-browser", &file]));
        let out = tokio::time::timeout(Duration::from_secs(15), run)
            .await
            .map_err(|_| "xdg-settings did not answer".to_string())?
            .map_err(|e| e.to_string())?
            .map_err(|e| if e.kind() == std::io::ErrorKind::NotFound { "xdg-settings is not installed".to_string() } else { e.to_string() })?;
        if out.status.success() {
            Ok(DefaultBrowserSetResult { requested: true, opened_settings: false })
        } else {
            Err(format!("xdg-settings refused: {}", String::from_utf8_lossy(&out.stderr).trim()))
        }
    }
}

#[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
mod platform {
    use super::*;
    pub fn status(_identifier: &str) -> DefaultBrowserStatus {
        DefaultBrowserStatus { is_default: None, can_set_directly: false, platform: platform_name() }
    }
    pub async fn set(_app: &tauri::AppHandle) -> Result<DefaultBrowserSetResult, String> {
        Err("not supported on this platform".into())
    }
}
