//! The page side: the scripts and the engine calls that run them.
//!
//! Everything runs in the password manager's **own JS world**
//! (`World::Passwords`, never Developer mode's `World::Isolated`, where the MCP
//! `evaluate` tool runs agent code), main frame only. The tab's origin always comes from the engine
//! (`engine::page_state`, i.e. the webview's own URL), never from the page.
//! Values travel as call arguments (`args`), never interpolated into source.

use std::time::Duration;

use zeroize::Zeroizing;

use super::{normalize_origin, PasswordsError, Result};
use crate::devmcp::engine::{self, World};

const WORLD: World = World::Passwords;

/// Shared helpers every script starts with.
pub const COMMON_JS: &str = include_str!("js/common.js");
/// The user script that reports a submitted login (macOS capture).
pub const CAPTURE_JS: &str = include_str!("js/capture.js");
/// The user script that reports a user focus on a login field (macOS, #116).
pub const FOCUS_JS: &str = include_str!("js/focus.js");
const FOCUSED_JS: &str = include_str!("js/focused.js");
const PROBE_JS: &str = include_str!("js/probe.js");
const READ_JS: &str = include_str!("js/read.js");
const FILL_JS: &str = include_str!("js/fill.js");

/// The capture script as a call body, to inject it into a document that is
/// already loaded (it is idempotent).
#[must_use]
pub fn capture_body() -> String {
    capture_source()
}

const CALL_TIMEOUT: Duration = Duration::from_secs(5);

/// `COMMON_JS` followed by the capture and focus scripts, as installed.
#[must_use]
pub fn capture_source() -> String {
    format!("{COMMON_JS}\n{CAPTURE_JS}\n{FOCUS_JS}")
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
    let out = engine::call_js(webview, WORLD, body(PROBE_JS), Vec::new(), CALL_TIMEOUT).await;
    matches!(out, Ok(Some(ref s)) if s == "1")
}

/// Whether the focused element of the top document is a login field the user
/// can type into: visible, non-zero, on screen, enabled. Read from the
/// password world, never from what the page says.
pub async fn focused_login_field(webview: &tauri::Webview) -> bool {
    let out = engine::call_js(webview, WORLD, body(FOCUSED_JS), Vec::new(), CALL_TIMEOUT).await;
    matches!(out, Ok(Some(ref s)) if s == "1")
}

/// The username and password currently typed in the page.
///
/// # Errors
///
/// [`PasswordsError::NothingToSave`] when there is no filled password field or
/// no username before it, or the engine's error.
pub async fn read_credentials(webview: &tauri::Webview) -> Result<(String, Zeroizing<String>)> {
    let raw = engine::call_js(webview, WORLD, body(READ_JS), Vec::new(), CALL_TIMEOUT)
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
///
/// With `bound` (a pick from the suggestion list, #116) only the login of the
/// field the focus script recorded is filled, and only while that field is
/// still connected, usable and focused (or its form is).
pub async fn fill(webview: &tauri::Webview, origin: &str, username: &str, password: &str, bound: bool) -> Result<()> {
    let args = vec![
        ("origin", origin.to_owned()),
        ("u", username.to_owned()),
        ("p", password.to_owned()),
        ("bound", if bound { "1" } else { "0" }.to_owned()),
    ];
    let out = engine::call_js(webview, WORLD, body(FILL_JS), args, CALL_TIMEOUT).await.map_err(engine_err)?;
    fill_answer(out.as_deref())
}

/// What the fill script's one-word answer means (#117).
///
/// # Errors
///
/// Every answer but `ok`.
pub fn fill_answer(out: Option<&str>) -> Result<()> {
    match out {
        Some("ok") => Ok(()),
        Some("origin" | "frame") => Err(PasswordsError::OriginMismatch),
        Some("nofield") => Err(PasswordsError::NoField),
        Some("many") => Err(PasswordsError::AmbiguousField),
        Some("action") => Err(PasswordsError::FieldRefused("the form sends the login to another site")),
        Some("method") => Err(PasswordsError::FieldRefused("the form would send the login in the address (GET)")),
        Some("newpw") => Err(PasswordsError::FieldRefused("the field expects a new password")),
        Some("filled") => Err(PasswordsError::FieldRefused("the field already holds a password")),
        Some("typed") => Err(PasswordsError::FieldRefused("another username is already typed")),
        Some("maxlen") => Err(PasswordsError::FieldRefused("the login is longer than the field allows")),
        Some("typechanged") => Err(PasswordsError::FieldRefused("the field is no longer a password field")),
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
        assert!(!FILL_JS.contains("getOwnPropertyDescriptor"), "natives come from common.js, captured once");
    }

    #[test]
    fn every_script_runs_in_the_password_world_never_developer_modes() {
        let src = include_str!("page.rs");
        let code = &src[..src.find("#[cfg(test)]").unwrap()];
        assert!(!code.contains("World::Isolated)") && !code.contains("World::Isolated,"), "no password script may run in Developer mode's world");
        assert_eq!(code.matches("engine::call_js(").count(), code.matches("WORLD,").count());
        // The natives are captured defensively, once, in common.js.
        assert!(COMMON_JS.contains("getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set"));
        assert!(COMMON_JS.contains("const stringify = JSON.stringify"));
    }

    #[test]
    fn fill_answers_map_to_refusals_and_only_ok_fills() {
        assert!(fill_answer(Some("ok")).is_ok());
        for (word, text) in [
            ("action", "another site"),
            ("method", "in the address"),
            ("newpw", "new password"),
            ("filled", "already holds a password"),
            ("typed", "another username"),
            ("maxlen", "longer than the field allows"),
            ("typechanged", "no longer a password field"),
        ] {
            let e = fill_answer(Some(word)).unwrap_err();
            assert!(matches!(e, PasswordsError::FieldRefused(_)), "{word}");
            assert!(e.to_string().contains(text), "{word}: {e}");
        }
        assert!(matches!(fill_answer(Some("frame")), Err(PasswordsError::OriginMismatch)));
        assert!(matches!(fill_answer(Some("origin")), Err(PasswordsError::OriginMismatch)));
        assert!(matches!(fill_answer(Some("many")), Err(PasswordsError::AmbiguousField)));
        assert!(matches!(fill_answer(Some("nofield")), Err(PasswordsError::NoField)));
        for odd in [None, Some(""), Some("OK"), Some("ok ")] {
            assert!(matches!(fill_answer(odd), Err(PasswordsError::Engine(_))), "{odd:?}");
        }
    }

    #[test]
    fn the_scripts_enforce_the_fill_safety_rules() {
        // top frame only, exact origin
        assert!(FILL_JS.contains("window !== window.top") && FILL_JS.contains("location.origin !== origin"));
        assert!(FOCUSED_JS.contains("window !== window.top"));
        // form action origin, new-password, existing value: one shared veto
        for needle in ["ap.actionOrigin(form) !== g.location.origin", "ap.newPassword(pw)", "pw.value !== ''", "attrOf.call(form, 'action')", "'formaction'", "'formmethod'", "baseOf.call(document)", "'new-password'", "submittersOf(form)"] {
            assert!(COMMON_JS.contains(needle), "{needle}");
        }
        assert!(FILL_JS.contains("AP.passwordVeto(pw)") && FOCUSED_JS.contains("AP.passwordVeto(pw)"));
        // maxlength, typed username, changed type
        for needle in ["pw.maxLength >= 0 && p.length > pw.maxLength", "user.maxLength >= 0 && u.length > user.maxLength", "field.value !== '' && field.value !== u", "AP.userFieldAny(pw)", "rec.pw && !AP.isPassword(el)"] {
            assert!(FILL_JS.contains(needle), "{needle}");
        }
        assert!(FOCUS_JS.contains("reported.pw = AP.isPassword(el)"));
        // A page can shadow `form.elements` or `document.querySelectorAll` by naming
        // an element: the scripts reach them only through the captured natives.
        for (name, src) in [("fill", FILL_JS), ("focused", FOCUSED_JS), ("focus", FOCUS_JS), ("probe", PROBE_JS)] {
            for banned in ["document.activeElement", "document.querySelectorAll", ".elements", "document.baseURI", "form.action"] {
                assert!(!src.contains(banned), "{name}.js uses {banned}");
            }
        }
        let common_code = COMMON_JS.replace("//", "\n//");
        let uses: Vec<&str> = common_code.lines().filter(|l| !l.trim_start().starts_with("//")).collect();
        for banned in ["document.activeElement", "document.querySelectorAll", ".form.elements", "document.baseURI", "form.action"] {
            assert!(!uses.iter().any(|l| l.contains(banned)), "common.js uses {banned}");
        }
    }

    #[test]
    fn the_fill_target_must_be_on_screen_and_unambiguous() {
        for needle in ["AP.onscreen", "AP.active()", "return 'many'"] {
            assert!(FILL_JS.contains(needle), "{needle}");
        }
        for needle in ["r.width <= 0", "innerWidth", "opacity", "'hidden'"] {
            assert!(COMMON_JS.contains(needle), "{needle}");
        }
    }

    #[test]
    fn the_focus_script_reports_only_real_user_focus_and_learns_nothing() {
        assert!(capture_source().contains(FOCUS_JS), "installed with the capture script");
        for needle in [
            "astralPasswordsFocus",
            "window !== window.top",
            "__astralPwFocus",
            "if (!e.isTrusted) return;",
            "e.isTrusted && e.target === current",
            "pressedOn(el) || tabbedTo(el)",
            "nextInTabOrder(tab.from, tab.back) === el",
            "AP.seenAndHit(label)",
            "forgetGestures(); // a gesture opens the list once",
            "reported.el = el",
            "AP.usableLoginField(el)",
            "e.key === 'Tab'",
            "e.key === 'Escape'",
            "'ArrowDown'",
        ] {
            assert!(FOCUS_JS.contains(needle), "{needle}");
        }
        // It posts single words and never reads an answer.
        for k in ["post('focus')", "post('blur')", "post('dismiss')", "post('down')"] {
            assert!(FOCUS_JS.contains(k), "{k}");
        }
        assert_eq!(FOCUS_JS.matches("postMessage(").count(), 1);
        for banned in ["then(", "await", "replyHandler", "location", "stringify"] {
            assert!(!FOCUS_JS.contains(banned), "{banned}");
        }
        for sig in ["focus", "blur", "dismiss", "down"] {
            assert!(super::super::suggest::Signal::parse(sig).is_some());
        }
    }

    #[test]
    fn the_focused_probe_refuses_frames_and_unusable_fields() {
        assert!(FOCUSED_JS.contains("window !== window.top) return '0'"));
        assert!(FOCUSED_JS.contains("AP.usableLoginField(el)") && FOCUSED_JS.contains("AP.active()"));
        for needle in [
            "ap.onscreen(el)",
            "!el.disabled",
            "!el.readOnly",
            "ap.usernameFor(p) === el",
            // seen and hit: 8x8, cumulative opacity >= 0.5, on top at its centre
            "r.width < 8 || r.height < 8",
            "opacity *= Number(styleOf(n).opacity)",
            "opacity >= 0.5",
            "hitAt.call(document, r.left + r.width / 2, r.top + r.height / 2)",
            "const hitAt = Document.prototype.elementFromPoint;",
        ] {
            assert!(COMMON_JS.contains(needle), "{needle}");
        }
    }

    #[test]
    fn a_suggestion_pick_fills_only_the_recorded_field() {
        for needle in [
            "bound === '1'",
            "globalThis.__astralPwReported",
            "!el.isConnected || !AP.usableLoginField(el)",
            "focused !== el && !(focused instanceof HTMLElement && focused.form && focused.form === el.form)",
        ] {
            assert!(FILL_JS.contains(needle), "{needle}");
        }
        assert!(FOCUS_JS.contains("'__astralPwReported', { value: reported, enumerable: false }"));
    }

    #[test]
    fn the_capture_script_hooks_submit_enter_and_submit_buttons() {
        for needle in ["'submit'", "'keydown'", "'click'", "astralPasswords", "isTrusted", "e.isTrusted && e.target instanceof HTMLFormElement", "__astralPwCapture"] {
            assert!(CAPTURE_JS.contains(needle), "{needle}");
        }
    }
}
