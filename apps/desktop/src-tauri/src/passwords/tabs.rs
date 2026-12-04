//! The manager's operations on a live tab, behind the IPC commands and the
//! browser's page-load hook.
//!
//! Every one of them re-checks, at call time: this platform can do it, the tab
//! is eligible (Developer mode may have been switched on since), and the origin
//! is the one the engine reports for the tab.

use tauri::{Emitter, EventTarget, Manager};
use super::{cross, pending};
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
/// The entry must be saved for the tab's own origin.
///
/// # Errors
///
/// As [`fill_tab`].
pub async fn fill_tab_bound(app: &tauri::AppHandle, tab_id: &str, id: &str, bound: bool) -> Result<()> {
    fill_with(app, tab_id, id, bound, Reach::Exact, None).await
}

/// A pick from a suggestion list: the entry may also be one of the loopback
/// group (#170), see [`cross::rank`].
///
/// # Errors
///
/// As [`fill_tab`].
pub async fn fill_tab_suggested(app: &tauri::AppHandle, tab_id: &str, id: &str) -> Result<()> {
    fill_with(app, tab_id, id, true, Reach::Loopback, None).await
}

/// "Use a login from another site…" (#170): the user chose one saved login by
/// name; it is filled into this tab whatever origin it was saved for. The page
/// is still re-read from the engine, must be a secure origin, and the same
/// field-safety rules apply. `page_origin` is the origin the picker showed: the
/// fill is refused if the engine reports another one now. A login of a
/// different, non-loopback site needs a native confirmation drawn by Rust
/// ([`confirm_cross_site`]) that names both hosts; no token from the webview
/// can stand in for it.
///
/// # Errors
///
/// As [`fill_tab`].
pub async fn fill_tab_other(app: &tauri::AppHandle, tab_id: &str, id: &str, page_origin: &str) -> Result<()> {
    fill_with(app, tab_id, id, false, Reach::Any, Some(page_origin)).await
}

/// Which entries a fill may use, by how their origin relates to the tab's.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Reach {
    Exact,
    Loopback,
    Any,
}

impl Reach {
    fn allows(self, r: cross::Relation) -> bool {
        match r {
            cross::Relation::Exact => true,
            cross::Relation::Loopback => self != Self::Exact,
            cross::Relation::Other => self == Self::Any,
        }
    }
}

async fn fill_with(app: &tauri::AppHandle, tab_id: &str, id: &str, bound: bool, reach: Reach, pin: Option<&str>) -> Result<()> {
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
    let current = page::current_origin(&webview).await?;
    if pin.is_some_and(|p| p != current) {
        return Err(PasswordsError::OriginMismatch);
    }
    let relation = cross::rank(&current, &entry.origin);
    if !reach.allows(relation) {
        return Err(PasswordsError::OriginMismatch);
    }
    if needs_confirmation(relation) {
        if !confirm_cross_site(app, &entry.origin, &current, &entry.username).await {
            return Err(PasswordsError::FieldRefused("cancelled"));
        }
        // The user took a while: the page may have moved on meanwhile.
        if page::current_origin(&webview).await? != current {
            return Err(PasswordsError::OriginMismatch);
        }
    }
    // The fill script checks the page's origin itself: it gets the page's, not
    // the entry's, so a login saved elsewhere is filled only where it was asked.
    page::fill(&webview, &current, &entry.username, &password, bound).await?;
    drop(password);
    if let Err(e) = v.mark_used(id).await {
        tracing::warn!(id, "passwords: could not record the use: {e}");
    }
    // Only inside the loopback group: a copy for a public site would make a
    // one-time choice permanent.
    if relation == cross::Relation::Loopback {
        offer_copy(app, tab_id, v, &entry, &current).await;
    }
    // No origin: shared logs keep scheme and host (`reports::redact`).
    tracing::debug!(tab = tab_id, id, cross_origin = relation != cross::Relation::Exact, "passwords: filled");
    Ok(())
}

/// A login of another site (outside the loopback group) goes into this page
/// only after the user confirms it in a native dialog.
fn needs_confirmation(r: cross::Relation) -> bool {
    r == cross::Relation::Other
}

/// The text of that dialog: both hosts, the login's first.
fn confirm_message(from_origin: &str, page_origin: &str, username: &str) -> String {
    format!(
        "Fill the login for {} ({username}) into {}?\n\nThis page is a different site from the one the login was saved for. Only continue if you trust it.",
        cross::host_label(from_origin),
        cross::host_label(page_origin)
    )
}

/// Debug builds only, for the examples: answer the dialog without showing it.
#[cfg(debug_assertions)]
pub static CONFIRM_ANSWER_FOR_EXAMPLES: std::sync::atomic::AtomicU8 = std::sync::atomic::AtomicU8::new(0);

/// The native confirmation. Fail-closed: Cancel, Escape, closing it or a
/// failure to show it are a refusal (the plugin cannot make Cancel the default
/// button, so the refusal is what every way out but "Fill" gives).
async fn confirm_cross_site(app: &tauri::AppHandle, from_origin: &str, page_origin: &str, username: &str) -> bool {
    #[cfg(debug_assertions)]
    match CONFIRM_ANSWER_FOR_EXAMPLES.load(std::sync::atomic::Ordering::SeqCst) {
        1 => return true,
        2 => return false,
        _ => {}
    }
    let msg = confirm_message(from_origin, page_origin, username);
    crate::commands::secret::confirm_with(app, "Fill a login from another site", msg, "Fill", "Cancel").await
}

/// After a cross-origin fill: ask the UI whether to save the login for the
/// page's origin too. Skipped when it is already saved there or the user said
/// never to save for that site.
async fn offer_copy(app: &tauri::AppHandle, tab_id: &str, v: &super::Vault, entry: &PasswordEntry, current: &str) {
    if !cross::copy_allowed(&entry.origin, current) {
        return;
    }
    let skip = !matches!((v.store().find(current, &entry.username).await, v.never_has(current).await), (Ok(None), Ok(false)));
    if skip {
        return;
    }
    let offer_id = uuid::Uuid::new_v4().to_string();
    cross::offers().put_at(
        tab_id,
        cross::CopyOffer { offer_id: offer_id.clone(), source_id: entry.id.clone(), target_origin: current.to_owned() },
        std::time::Instant::now(),
    );
    let ev = cross::CopyOfferEvent { tab_id, offer_id: &offer_id, origin: current, from_origin: &entry.origin, username: &entry.username };
    let _ = app.emit_to(EventTarget::webview(MAIN_WINDOW), cross::EVENT_OFFER_COPY, ev);
}

/// The user's answer to "Save for this site?" after a cross-origin fill:
/// `save` copies the login (secret included, inside Rust) to the tab's origin,
/// `dismiss` forgets the offer.
///
/// # Errors
///
/// An unknown action or an offer that is not the one pending
/// ([`PasswordsError::StaleOffer`]), not eligible, the tab moved to another
/// origin, the entry is gone, one already exists there, the keychain or storage.
pub async fn resolve_copy(app: &tauri::AppHandle, tab_id: &str, action: &str, offer_id: &str) -> Result<Option<PasswordEntry>> {
    if !matches!(action, "save" | "dismiss") {
        return Err(PasswordsError::Invalid("unknown action"));
    }
    let offer = cross::offers().take_at(tab_id, offer_id, std::time::Instant::now()).ok_or(PasswordsError::StaleOffer)?;
    if action == "dismiss" {
        return Ok(None);
    }
    supported()?;
    let webview = webview_of(app, tab_id)?;
    eligibility_of(tab_id)?;
    if page::current_origin(&webview).await? != offer.target_origin {
        return Err(PasswordsError::OriginMismatch);
    }
    let v = vault().await?;
    // The user may have said "never" for this site since the offer was made.
    if v.never_has(&offer.target_origin).await? {
        return Err(PasswordsError::Invalid("saving is turned off for this site"));
    }
    if !cross::copy_allowed(&v.secret(&offer.source_id).await?.0.origin, &offer.target_origin) {
        return Err(PasswordsError::OriginMismatch);
    }
    let entry = v.copy_to_origin(&offer.source_id, &offer.target_origin).await?;
    emit_changed(app, tab_id);
    Ok(Some(entry))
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

#[cfg(test)]
mod tests {
    use super::*;
    use cross::Relation::{Exact, Loopback, Other};

    #[test]
    fn what_each_fill_path_may_reach() {
        // The key icon and a pick on a public page: the page's own origin only.
        assert!(Reach::Exact.allows(Exact) && !Reach::Exact.allows(Loopback) && !Reach::Exact.allows(Other));
        // A suggestion pick: also the loopback group, never another site.
        assert!(Reach::Loopback.allows(Exact) && Reach::Loopback.allows(Loopback) && !Reach::Loopback.allows(Other));
        // Only the explicit picker reaches any site.
        assert!(Reach::Any.allows(Exact) && Reach::Any.allows(Loopback) && Reach::Any.allows(Other));
    }

    #[test]
    fn only_the_picker_fill_uses_the_any_reach() {
        let src = include_str!("tabs.rs");
        let code = &src[..src.find("#[cfg(test)]").unwrap()];
        assert_eq!(code.matches("Reach::Any").count(), 1, "only `fill_tab_other`");
        assert_eq!(code.matches("Reach::Loopback").count(), 1, "only `fill_tab_suggested`");
    }

    #[test]
    fn only_a_login_of_a_different_non_loopback_site_asks_for_a_native_confirmation() {
        assert!(needs_confirmation(Other));
        assert!(!needs_confirmation(Exact));
        assert!(!needs_confirmation(Loopback));
        let m = confirm_message("https://paypal.com", "https://paypa1.com", "ana");
        assert!(m.contains("paypal.com") && m.contains("paypa1.com") && m.contains("ana"), "{m}");
        // The prompt is drawn by Rust and gated by the one function; no webview argument can skip it.
        let src = include_str!("tabs.rs");
        let code = &src[..src.find("#[cfg(test)]").unwrap()];
        assert_eq!(code.matches("confirm_cross_site(app, &entry").count(), 1);
        assert!(code.contains("if needs_confirmation(relation)"));
    }
}
