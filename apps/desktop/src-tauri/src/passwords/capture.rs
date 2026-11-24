//! What happens when the page reports a submitted login.
//!
//! The macOS message handler (`mac.rs`) has already checked that the message
//! came from the main frame and from the origin the webview is on; this module
//! applies the rules that do not depend on the platform.

use tauri::{Emitter, EventTarget};
use zeroize::Zeroizing;

use super::pending::{self, Pending};
use super::{eligibility_of, normalize_origin, vault, PasswordsError, Result, EVENT_OFFER_SAVE};
use crate::commands::browser::MAIN_WINDOW;

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct OfferSave<'a> {
    tab_id: &'a str,
    origin: &'a str,
    username: &'a str,
    is_update: bool,
    /// One-time: the answer (`passwords_pending_resolve`) must quote it.
    offer_id: &'a str,
}

/// The decision for a captured login, from what is already known.
#[derive(Debug, PartialEq, Eq)]
pub enum Verdict {
    /// Offer it; `is_update` when the site is saved with another password.
    Offer { is_update: bool },
    /// Nothing to ask: the same login is already saved.
    Identical,
    /// The user said "never" for this site.
    Never,
}

/// Pure decision, so the rules are testable without a keychain.
#[must_use]
pub fn decide(never: bool, exists: bool, identical: bool) -> Verdict {
    if never {
        Verdict::Never
    } else if exists && identical {
        Verdict::Identical
    } else {
        Verdict::Offer { is_update: exists }
    }
}

/// Handle one capture from `tab_id`. `origin` is the verified origin of the
/// frame that sent it.
///
/// # Errors
///
/// Only for the log: the page is never told.
pub async fn handle(app: &tauri::AppHandle, tab_id: &str, origin: &str, username: String, password: Zeroizing<String>) -> Result<()> {
    // Eligibility can change after the script was installed (Developer mode
    // switched on, the tab shared): check again now.
    eligibility_of(tab_id)?;
    let origin = normalize_origin(origin)?;
    if username.trim().is_empty() || password.is_empty() {
        return Ok(());
    }
    let username = username.trim().to_owned();
    let v = vault().await?;
    let (exists, identical) = v.compare(&origin, &username, &password).await?;
    let never = v.never_has(&origin).await?;
    let is_update = match decide(never, exists, identical) {
        Verdict::Never => {
            tracing::debug!(tab = tab_id, "passwords: capture skipped (never save)");
            return Ok(());
        }
        Verdict::Identical => return Ok(()),
        Verdict::Offer { is_update } => is_update,
    };
    let store = pending::global();
    if store.same_as_at(tab_id, &origin, &username, &password, std::time::Instant::now()) {
        return Ok(()); // the same attempt, seen twice
    }
    let offer_id = uuid::Uuid::new_v4().to_string();
    store.put_with_timer(tab_id, Pending { origin: origin.clone(), username: username.clone(), password, is_update, offer_id: offer_id.clone() });
    // No origin or username: shared logs keep scheme and host (`reports::redact`).
    tracing::info!(tab = tab_id, is_update, "passwords: offering to save");
    app.emit_to(
        EventTarget::webview(MAIN_WINDOW),
        EVENT_OFFER_SAVE,
        OfferSave { tab_id, origin: &origin, username: &username, is_update, offer_id: &offer_id },
    )
    .map_err(|e| PasswordsError::Engine(e.to_string()))
}

/// Origin check for a message from a page: main frame only, and the frame's
/// security origin must equal the origin the webview itself is showing.
///
/// # Errors
///
/// The reason the message is dropped.
pub fn accept_message(is_main_frame: bool, frame_origin: &str, webview_url: &str) -> std::result::Result<String, &'static str> {
    if !is_main_frame {
        return Err("not the main frame");
    }
    let frame = normalize_origin(frame_origin).map_err(|_| "unsupported origin")?;
    let shown = normalize_origin(webview_url).map_err(|_| "the tab is not on a supported origin")?;
    if frame == shown {
        Ok(frame)
    } else {
        Err("the frame is not the page the tab shows")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_offer_event_is_camel_case_with_an_offer_id_and_no_password() {
        let v = serde_json::to_value(OfferSave { tab_id: "t", origin: "https://a.example", username: "u", is_update: false, offer_id: "abc" }).unwrap();
        let mut keys: Vec<_> = v.as_object().unwrap().keys().cloned().collect();
        keys.sort();
        assert_eq!(keys, ["isUpdate", "offerId", "origin", "tabId", "username"]);
    }

    #[test]
    fn decide_table() {
        assert_eq!(decide(false, false, false), Verdict::Offer { is_update: false });
        assert_eq!(decide(false, true, false), Verdict::Offer { is_update: true });
        assert_eq!(decide(false, true, true), Verdict::Identical);
        assert_eq!(decide(true, false, false), Verdict::Never);
        assert_eq!(decide(true, true, false), Verdict::Never);
    }

    #[test]
    fn messages_must_come_from_the_main_frame_on_the_shown_origin() {
        let ok = accept_message(true, "https://example.com", "https://example.com/login?x=1");
        assert_eq!(ok.as_deref(), Ok("https://example.com"));
        assert!(accept_message(false, "https://example.com", "https://example.com/").is_err());
        assert!(accept_message(true, "https://evil.example", "https://example.com/").is_err());
        assert!(accept_message(true, "https://example.com:8443", "https://example.com/").is_err());
        assert!(accept_message(true, "http://example.com", "http://example.com/").is_err());
        assert!(accept_message(true, "https://example.com", "about:blank").is_err());
        assert_eq!(accept_message(true, "http://localhost:4577", "http://localhost:4577/login").as_deref(), Ok("http://localhost:4577"));
    }
}
