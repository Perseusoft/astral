//! The manager's operations on a live tab, behind the IPC commands and the
//! browser's page-load hook.
//!
//! Every one of them re-checks, at call time: this platform can do it, the tab
//! is eligible (Developer mode may have been switched on since), and the origin
//! is the one the engine reports for the tab.

use tauri::{Emitter, EventTarget, Manager};
use super::pending;
use super::{
    eligibility_of, normalize_origin, page, vault, PasswordEntry, PasswordTabState, PasswordsError, Result, EVENT_AVAILABLE,
    TAB_SUPPORTED,
};
use crate::commands::browser::{label_for, MAIN_WINDOW};

fn supported() -> Result<()> {
    if TAB_SUPPORTED {
        Ok(())
    } else {
        Err(PasswordsError::Unsupported)
    }
}

fn webview_of(app: &tauri::AppHandle, tab_id: &str) -> Result<tauri::Webview> {
    app.get_webview(&label_for(tab_id)).ok_or(PasswordsError::NoTab)
}

/// Put the capture in a freshly created tab, if the tab can ever be eligible.
/// Whether it still is when something is captured is checked then.
pub fn install_capture(app: &tauri::AppHandle, webview: &tauri::Webview, tab_id: &str) {
    if !TAB_SUPPORTED {
        return;
    }
    if super::check_static(tab_id, &crate::commands::browser_profile::profile_of(tab_id)).is_err() {
        return;
    }
    #[cfg(target_os = "macos")]
    if let Err(e) = super::mac::install(webview, tab_id, app.clone()) {
        tracing::warn!(tab = tab_id, "passwords: could not install the capture: {e}");
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (app, webview);
}

/// What the UI shows for a tab.
///
/// # Errors
///
/// [`PasswordsError::NoTab`] or storage; every other reason is in the state.
pub async fn tab_state(app: &tauri::AppHandle, tab_id: &str) -> Result<PasswordTabState> {
    if !TAB_SUPPORTED {
        return Ok(PasswordTabState::unavailable(false, PasswordsError::Unsupported.to_string()));
    }
    let webview = webview_of(app, tab_id)?;
    if let Err(i) = eligibility_of(tab_id) {
        return Ok(PasswordTabState::unavailable(true, i.reason()));
    }
    let origin = match page::current_origin(&webview).await {
        Ok(o) => o,
        Err(PasswordsError::BadOrigin) => return Ok(PasswordTabState::unavailable(true, "this site is not supported")),
        Err(e) => return Ok(PasswordTabState::unavailable(true, e.to_string())),
    };
    let entries = vault().await?.list(Some(&origin)).await?;
    let has_password_field = page::has_password_field(&webview).await;
    Ok(PasswordTabState { supported: true, eligible: true, reason: None, origin: Some(origin), has_password_field, entries })
}

/// Save what is typed in the tab right now.
///
/// # Errors
///
/// Not supported, not eligible, no tab, an unsupported origin, nothing typed,
/// the keychain or storage.
pub async fn save_from_tab(app: &tauri::AppHandle, tab_id: &str) -> Result<PasswordEntry> {
    supported()?;
    let webview = webview_of(app, tab_id)?;
    eligibility_of(tab_id)?;
    let origin = page::current_origin(&webview).await?;
    let (username, password) = page::read_credentials(&webview).await?;
    // The page may have navigated while it was read.
    if page::current_origin(&webview).await? != origin {
        return Err(PasswordsError::OriginMismatch);
    }
    let entry = vault().await?.add(&origin, &username, password).await?;
    pending::global().clear(tab_id);
    Ok(entry)
}

/// Fill the tab with an entry. Only ever called from the user's click.
///
/// # Errors
///
/// Not supported, not eligible, no tab, no such entry, the tab is on another
/// origin, no password field, the keychain or storage.
pub async fn fill_tab(app: &tauri::AppHandle, tab_id: &str, id: &str) -> Result<()> {
    supported()?;
    let webview = webview_of(app, tab_id)?;
    eligibility_of(tab_id)?;
    let v = vault().await?;
    let (entry, password) = v.secret(id).await?;
    // Read from the engine immediately before filling, never from the page.
    if page::current_origin(&webview).await? != entry.origin {
        return Err(PasswordsError::OriginMismatch);
    }
    page::fill(&webview, &entry.origin, &entry.username, &password).await?;
    drop(password);
    if let Err(e) = v.mark_used(id).await {
        tracing::warn!(id, "passwords: could not record the use: {e}");
    }
    tracing::info!(tab = tab_id, id, origin = %entry.origin, "passwords: filled");
    Ok(())
}

/// The user's answer to "Save password?".
///
/// * `save`: store the pending login (an error when none is pending: it
///   expired or the tab was closed).
/// * `never`: stop offering for that origin; when nothing is pending, the
///   tab's current origin if it can be read.
/// * `dismiss`: forget it.
///
/// # Errors
///
/// An unknown action, [`PasswordsError::NothingPending`] for `save`, not
/// eligible, the keychain or storage.
pub async fn resolve_pending(app: &tauri::AppHandle, tab_id: &str, action: &str) -> Result<Option<PasswordEntry>> {
    let taken = pending::global().take(tab_id);
    match action {
        "save" => {
            let p = taken.ok_or(PasswordsError::NothingPending)?;
            eligibility_of(tab_id)?;
            let pending::Pending { origin, username, password, .. } = p;
            Ok(Some(vault().await?.add(&origin, &username, password).await?))
        }
        "dismiss" => Ok(None),
        "never" => {
            let origin = match taken {
                Some(p) => Some(p.origin.clone()),
                None => current_eligible_origin(app, tab_id).await,
            };
            if let Some(o) = origin {
                vault().await?.never_add(&o).await?;
            }
            Ok(None)
        }
        _ => Err(PasswordsError::Invalid("unknown action")),
    }
}

async fn current_eligible_origin(app: &tauri::AppHandle, tab_id: &str) -> Option<String> {
    if !TAB_SUPPORTED || eligibility_of(tab_id).is_err() {
        return None;
    }
    let webview = webview_of(app, tab_id).ok()?;
    page::current_origin(&webview).await.ok()
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct Available<'a> {
    tab_id: &'a str,
    origin: &'a str,
    count: usize,
}

/// A page finished loading in a tab: tell the UI when saved logins exist for
/// it and it has a password field. Carries no secret, no username.
pub fn on_page_loaded(app: &tauri::AppHandle, webview: tauri::Webview, tab_id: String, url: &str) {
    if !TAB_SUPPORTED || eligibility_of(&tab_id).is_err() {
        return;
    }
    let Ok(origin) = normalize_origin(url) else { return };
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let Ok(v) = vault().await else { return };
        let Ok(entries) = v.list(Some(&origin)).await else { return };
        if entries.is_empty() || !page::has_password_field(&webview).await {
            return;
        }
        // Developer mode may have been switched on while the page loaded.
        if eligibility_of(&tab_id).is_err() {
            return;
        }
        let _ = app.emit_to(
            EventTarget::webview(MAIN_WINDOW),
            EVENT_AVAILABLE,
            Available { tab_id: &tab_id, origin: &origin, count: entries.len() },
        );
    });
}
