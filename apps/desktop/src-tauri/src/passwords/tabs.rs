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
    EVENT_CHANGED, TAB_SUPPORTED,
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
    // The user script covers every later document; a first document that
    // began loading before it was added gets the same (idempotent) script now.
    // `with_webview` runs in order, so this lands after the install above.
    #[cfg(target_os = "macos")]
    {
        let webview = webview.clone();
        tauri::async_runtime::spawn(async move {
            let _ = crate::devmcp::engine::call_js(&webview, crate::devmcp::engine::World::Passwords, page::capture_body(), Vec::new(), std::time::Duration::from_secs(5)).await;
        });
    }
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct Changed<'a> {
    tab_id: &'a str,
}

/// Tell the UI the saved logins of a tab changed.
fn emit_changed(app: &tauri::AppHandle, tab_id: &str) {
    let _ = app.emit_to(EventTarget::webview(MAIN_WINDOW), EVENT_CHANGED, Changed { tab_id });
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
    let entry = vault().await?.add(&origin, &username, &password).await?;
    pending::global().clear(tab_id);
    emit_changed(app, tab_id);
    Ok(entry)
}

/// Fill the tab with an entry. Only ever called from the user's click.
///
/// # Errors
///
/// Not supported, not eligible, no tab, no such entry, the tab is on another
/// origin, no password field, the keychain or storage.
pub async fn fill_tab(app: &tauri::AppHandle, tab_id: &str, id: &str) -> Result<()> {
    fill_tab_bound(app, tab_id, id, false).await
}

/// [`fill_tab`], with `bound` for a pick from the suggestion list (#116): only
/// the field the user focused is filled (see [`page::fill`]).
///
/// # Errors
///
/// As [`fill_tab`].
pub async fn fill_tab_bound(app: &tauri::AppHandle, tab_id: &str, id: &str, bound: bool) -> Result<()> {
    supported()?;
    let webview = webview_of(app, tab_id)?;
    eligibility_of(tab_id)?;
    let v = vault().await?;
    let (entry, password) = v.secret(id).await?;
    // #117: never on a plain-http page (loopback excepted), whatever was saved.
    if !super::is_secure_origin(&entry.origin) {
        return Err(PasswordsError::BadOrigin);
    }
    // Read from the engine immediately before filling, never from the page.
    if page::current_origin(&webview).await? != entry.origin {
        return Err(PasswordsError::OriginMismatch);
    }
    page::fill(&webview, &entry.origin, &entry.username, &password, bound).await?;
    drop(password);
    if let Err(e) = v.mark_used(id).await {
        tracing::warn!(id, "passwords: could not record the use: {e}");
    }
    // No origin: shared logs keep scheme and host (`reports::redact`).
    tracing::debug!(tab = tab_id, id, "passwords: filled");
    Ok(())
}

/// The user's answer to "Save password?".
///
/// `offer_id` is the one the `passwords:offer-save` event carried: the answer
/// is refused ([`PasswordsError::StaleOffer`], the pending login untouched)
/// when it is not the offer now pending, so a page that swapped the login
/// after the offer was shown cannot have the user's click land on it.
///
/// * `save`: store the pending login (an error when none is pending: it
///   expired or the tab was closed). After a failure that may be transient
///   (keychain, storage) the login is put back with its original clock.
/// * `never`: stop offering for that origin; when nothing is pending, the
///   tab's current origin if it can be read.
/// * `dismiss`: forget it.
///
/// # Errors
///
/// An unknown action, a stale offer, [`PasswordsError::NothingPending`] for
/// `save`, not eligible, the keychain or storage.
pub async fn resolve_pending(app: &tauri::AppHandle, tab_id: &str, action: &str, offer_id: &str) -> Result<Option<PasswordEntry>> {
    if !matches!(action, "save" | "never" | "dismiss") {
        return Err(PasswordsError::Invalid("unknown action"));
    }
    let taken = pending::global()
        .take_offer_at(tab_id, offer_id, std::time::Instant::now())
        .map_err(|()| PasswordsError::StaleOffer)?;
    match action {
        "save" => {
            let (at, p) = taken.ok_or(PasswordsError::NothingPending)?;
            if let Err(i) = eligibility_of(tab_id) {
                return Err(i.into());
            }
            let saved = vault().await?.add(&p.origin, &p.username, &p.password).await;
            match saved {
                Ok(entry) => {
                    emit_changed(app, tab_id);
                    Ok(Some(entry))
                }
                Err(e) => {
                    if matches!(e, PasswordsError::Keychain(_) | PasswordsError::Storage) {
                        pending::global().put_back_at(tab_id, at, p, std::time::Instant::now());
                    }
                    Err(e)
                }
            }
        }
        "dismiss" => Ok(None),
        _ => {
            let origin = match taken {
                Some((_, p)) => Some(p.origin.clone()),
                None => current_eligible_origin(app, tab_id).await,
            };
            if let Some(o) = origin {
                vault().await?.never_add(&o).await?;
            }
            Ok(None)
        }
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
    // A login captured on another origin is not offered on this page.
    pending::global().clear_unless_origin(&tab_id, normalize_origin(url).ok().as_deref());
    // A suggestion list belongs to the page it was shown for.
    super::suggest::forget_list(&tab_id);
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
