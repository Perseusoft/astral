//! The page side: the scripts and the engine calls that run them.
//!
//! Everything runs in the engine's **isolated JS world** (`World::Isolated`),
//! main frame only. The tab's origin always comes from the engine
//! (`engine::page_state`, i.e. the webview's own URL), never from the page.
//! Values travel as call arguments (`args`), never interpolated into source.

use std::time::Duration;

use zeroize::Zeroizing;

use super::{normalize_origin, PasswordsError, Result};
use crate::devmcp::engine::{self, World};

/// Shared helpers every script starts with.
pub const COMMON_JS: &str = include_str!("js/common.js");
/// The user script that reports a submitted login (macOS capture).
pub const CAPTURE_JS: &str = include_str!("js/capture.js");
const PROBE_JS: &str = include_str!("js/probe.js");
const READ_JS: &str = include_str!("js/read.js");
const FILL_JS: &str = include_str!("js/fill.js");

const CALL_TIMEOUT: Duration = Duration::from_secs(5);

/// `COMMON_JS` followed by the capture script, as installed.
#[must_use]
pub fn capture_source() -> String {
    format!("{COMMON_JS}\n{CAPTURE_JS}")
}

fn body(script: &str) -> String {
    format!("{COMMON_JS}\n{script}")
}

fn engine_err(e: String) -> PasswordsError {
    PasswordsError::Engine(e)
}

/// The tab's current origin, as the engine reports it.
///
/// # Errors
///
/// [`PasswordsError::BadOrigin`] when the page is not one the manager serves,
/// or the engine's error.
pub async fn current_origin(webview: &tauri::Webview) -> Result<String> {
    let (url, _loading) = engine::page_state(webview).await.map_err(engine_err)?;
    normalize_origin(&url)
}

/// Whether the page has a visible password field.
pub async fn has_password_field(webview: &tauri::Webview) -> bool {
    let out = engine::call_js(webview, World::Isolated, body(PROBE_JS), Vec::new(), CALL_TIMEOUT).await;
    matches!(out, Ok(Some(ref s)) if s == "1")
}

/// The username and password currently typed in the page.
///
/// # Errors
///
/// [`PasswordsError::NothingToSave`] when there is no filled password field or
/// no username before it, or the engine's error.
pub async fn read_credentials(webview: &tauri::Webview) -> Result<(String, Zeroizing<String>)> {
    let raw = engine::call_js(webview, World::Isolated, body(READ_JS), Vec::new(), CALL_TIMEOUT)
        .await
        .map_err(engine_err)?
        .map(Zeroizing::new)
        .unwrap_or_default();
    if raw.is_empty() {
        return Err(PasswordsError::NothingToSave);
    }
    #[derive(serde::Deserialize)]
    struct Cred {
        u: String,
        p: String,
    }
    let c: Cred = serde_json::from_str(&raw).map_err(|_| PasswordsError::NothingToSave)?;
    let password = Zeroizing::new(c.p);
    if c.u.trim().is_empty() || password.is_empty() {
        return Err(PasswordsError::NothingToSave);
    }
    Ok((c.u, password))
}

/// Fill the page's password field (and the username before it).
///
/// The caller has already checked eligibility and re-read the origin; the
/// script checks it a second time from inside the page's own world
/// (`location.origin`, which the page cannot forge) so a navigation between
/// the two cannot send a password to another site.
///
/// # Errors
///
/// [`PasswordsError::OriginMismatch`], [`PasswordsError::NoField`], or the
/// engine's error.
pub async fn fill(webview: &tauri::Webview, origin: &str, username: &str, password: &str) -> Result<()> {
    let args = vec![("origin", origin.to_owned()), ("u", username.to_owned()), ("p", password.to_owned())];
    let out = engine::call_js(webview, World::Isolated, body(FILL_JS), args, CALL_TIMEOUT).await.map_err(engine_err)?;
    match out.as_deref() {
        Some("ok") => Ok(()),
        Some("origin" | "frame") => Err(PasswordsError::OriginMismatch),
        Some("nofield") => Err(PasswordsError::NoField),
        _ => Err(PasswordsError::Engine("the page gave an unexpected answer".into())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scripts_never_start_with_the_developer_mode_marker() {
        // Developer mode removes its own scripts by this prefix; ours must survive that.
        assert!(!capture_source().starts_with(astral_mcp::scripts::SCRIPT_MARKER));
    }

    #[test]
    fn the_fill_script_takes_the_secret_as_an_argument() {
        // `p` is a call argument: nothing in the source is a template slot.
        assert!(FILL_JS.contains("AP.setValue(pw, p)"));
        assert!(!FILL_JS.contains("{p}") && !FILL_JS.contains("${"));
        assert!(FILL_JS.contains("location.origin !== origin"));
    }

    #[test]
    fn the_capture_script_hooks_submit_enter_and_submit_buttons() {
        for needle in ["'submit'", "'keydown'", "'click'", "astralPasswords", "isTrusted"] {
            assert!(CAPTURE_JS.contains(needle), "{needle}");
        }
    }
}
