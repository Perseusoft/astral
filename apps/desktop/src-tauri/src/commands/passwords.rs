//! Local password manager over IPC (issue #103, `docs/Astral_Passwords.md`).
//!
//! Main window only: every command re-checks the caller's label. Errors are
//! strings prefixed `passwords: `. **No command returns a password**: the
//! secret lives in the OS keychain and only the fill path reads it, inside
//! Rust. `passwords` is deliberately not a scope `commands/secret.rs` accepts.
//!
//! TypeScript contract (camelCase, times in ms since the epoch):
//!
//! ```text
//! PasswordEntry    { id, origin, username, createdAt, updatedAt, lastUsedAt | null }
//! PasswordTabState { supported, eligible, reason | null, origin | null, hasPasswordField, entries }
//! passwords_list({ origin? })                    -> PasswordEntry[]   live entries only
//! passwords_add({ origin, username, password })  -> PasswordEntry     upsert on (origin, username)
//! passwords_update({ id, username?, password? }) -> PasswordEntry
//! passwords_delete({ id })                       -> void
//! passwords_tab_state({ tabId })                 -> PasswordTabState
//! passwords_save_from_tab({ tabId })             -> PasswordEntry
//! passwords_fill_tab({ tabId, id })              -> void
//! passwords_fill_other_tab({ tabId, id, pageOrigin }) -> void  "Use a login from another site…" (#170): fill a login saved for
//!                                                 any origin, chosen by name; pageOrigin is the origin the picker showed (refused if
//!                                                 the tab is elsewhere); a login of a non-loopback other site needs a native
//!                                                 confirmation drawn by Rust; may raise passwords:offer-copy (loopback only)
//! passwords_copy_resolve({ tabId, action, offerId }) -> PasswordEntry | null  action: save | dismiss; save copies the filled
//!                                                 login to this tab's origin inside Rust (a stale offerId is refused)
//! passwords_pending_resolve({ tabId, action, offerId }) -> PasswordEntry | null   action: save | never | dismiss;
//!                                                 offerId is the one `passwords:offer-save` carried (a stale one is refused)
//! passwords_supported()                          -> boolean   can tabs capture and fill on this platform
//! passwords_never_list()                         -> string[]
//! passwords_never_remove({ origin })             -> void
//! passwords_suggest_get()                        -> boolean   suggestions on focus are on (default true)
//! passwords_suggest_set({ enabled })             -> void
//! passwords_suggest_pick({ tabId, suggestionId, id }) -> void  fill a login picked from the list (same path as fill_tab);
//!                                                 the list must be the one shown now and contain `id`
//! passwords_suggest_close({ tabId, suggestionId, refocus }) -> void  the list was closed; `refocus` gives the page the keyboard
//! events (main window only):
//!   passwords:offer-save { tabId, origin, username, isUpdate, offerId }
//!   passwords:offer-copy { tabId, offerId, origin, fromOrigin, username }
//!   passwords:changed    { tabId }
//!   passwords:available  { tabId, origin, count }
//!   passwords:suggest    { kind: "show", tabId, suggestionId, origin, entries: PasswordEntry[] }
//!                      | { kind: "blur" | "dismiss" | "down", tabId }
//! ```

#![allow(clippy::missing_errors_doc)] // errors are listed once, above
// Tauri hands commands owned values.
#![allow(clippy::needless_pass_by_value)]

use zeroize::Zeroizing;

use super::browser::MAIN_WINDOW;
use crate::passwords::{self, PasswordEntry, PasswordTabState};

fn main_only(webview: &tauri::Webview) -> Result<(), String> {
    if webview.label() == MAIN_WINDOW {
        Ok(())
    } else {
        Err("passwords: only available to Astral's main window".into())
    }
}

#[tauri::command]
pub async fn passwords_list(webview: tauri::Webview, origin: Option<String>) -> Result<Vec<PasswordEntry>, String> {
    main_only(&webview)?;
    Ok(passwords::vault().await?.list(origin.as_deref()).await?)
}

#[tauri::command]
pub async fn passwords_add(webview: tauri::Webview, origin: String, username: String, password: String) -> Result<PasswordEntry, String> {
    main_only(&webview)?;
    let password = Zeroizing::new(password);
    Ok(passwords::vault().await?.add(&origin, &username, &password).await?)
}

#[tauri::command]
pub async fn passwords_update(
    webview: tauri::Webview,
    id: String,
    username: Option<String>,
    password: Option<String>,
) -> Result<PasswordEntry, String> {
    main_only(&webview)?;
    let password = password.map(Zeroizing::new);
    Ok(passwords::vault().await?.update(&id, username.as_deref(), password.as_deref().map(String::as_str)).await?)
}

#[tauri::command]
pub async fn passwords_delete(webview: tauri::Webview, id: String) -> Result<(), String> {
    main_only(&webview)?;
    Ok(passwords::vault().await?.delete(&id).await?)
}

#[tauri::command]
pub async fn passwords_tab_state(app: tauri::AppHandle, webview: tauri::Webview, tab_id: String) -> Result<PasswordTabState, String> {
    main_only(&webview)?;
    Ok(passwords::tabs::tab_state(&app, &tab_id).await?)
}

#[tauri::command]
pub async fn passwords_save_from_tab(app: tauri::AppHandle, webview: tauri::Webview, tab_id: String) -> Result<PasswordEntry, String> {
    main_only(&webview)?;
    Ok(passwords::tabs::save_from_tab(&app, &tab_id).await?)
}

#[tauri::command]
pub async fn passwords_fill_tab(app: tauri::AppHandle, webview: tauri::Webview, tab_id: String, id: String) -> Result<(), String> {
    main_only(&webview)?;
    Ok(passwords::tabs::fill_tab(&app, &tab_id, &id).await?)
}

/// "Use a login from another site…" (#170): the user chose this login from the
/// picker; fill it into the tab (the tab's eligibility and field-safety rules
/// apply as for the key icon).
#[tauri::command]
pub async fn passwords_fill_other_tab(
    app: tauri::AppHandle,
    webview: tauri::Webview,
    tab_id: String,
    id: String,
    page_origin: String,
) -> Result<(), String> {
    main_only(&webview)?;
    Ok(passwords::tabs::fill_tab_other(&app, &tab_id, &id, &page_origin).await?)
}

/// The answer to "Save for this site?" after a cross-origin fill (#170).
#[tauri::command]
pub async fn passwords_copy_resolve(
    app: tauri::AppHandle,
    webview: tauri::Webview,
    tab_id: String,
    action: String,
    offer_id: String,
) -> Result<Option<PasswordEntry>, String> {
    main_only(&webview)?;
    Ok(passwords::tabs::resolve_copy(&app, &tab_id, &action, &offer_id).await?)
}

#[tauri::command]
pub async fn passwords_pending_resolve(
    app: tauri::AppHandle,
    webview: tauri::Webview,
    tab_id: String,
    action: String,
    offer_id: String,
) -> Result<Option<PasswordEntry>, String> {
    main_only(&webview)?;
    Ok(passwords::tabs::resolve_pending(&app, &tab_id, &action, &offer_id).await?)
}

/// Whether tabs can capture and fill on this platform (the manager itself,
/// the store and the settings list, works everywhere).
#[tauri::command]
pub async fn passwords_supported(webview: tauri::Webview) -> Result<bool, String> {
    main_only(&webview)?;
    Ok(passwords::TAB_SUPPORTED)
}

#[tauri::command]
pub async fn passwords_never_list(webview: tauri::Webview) -> Result<Vec<String>, String> {
    main_only(&webview)?;
    Ok(passwords::vault().await?.never_list().await?)
}

#[tauri::command]
pub async fn passwords_never_remove(webview: tauri::Webview, origin: String) -> Result<(), String> {
    main_only(&webview)?;
    Ok(passwords::vault().await?.never_remove(&origin).await?)
}

/// Whether login suggestions on focus are on (#116).
#[tauri::command]
pub async fn passwords_suggest_get(webview: tauri::Webview) -> Result<bool, String> {
    main_only(&webview)?;
    Ok(passwords::suggest::enabled().await?)
}

#[tauri::command]
pub async fn passwords_suggest_set(webview: tauri::Webview, enabled: bool) -> Result<(), String> {
    main_only(&webview)?;
    Ok(passwords::suggest::set_enabled(enabled).await?)
}

#[tauri::command]
pub async fn passwords_suggest_pick(
    app: tauri::AppHandle,
    webview: tauri::Webview,
    tab_id: String,
    suggestion_id: String,
    id: String,
) -> Result<(), String> {
    main_only(&webview)?;
    Ok(passwords::suggest::pick(&app, &tab_id, &suggestion_id, &id).await?)
}

#[tauri::command]
pub async fn passwords_suggest_close(
    app: tauri::AppHandle,
    webview: tauri::Webview,
    tab_id: String,
    suggestion_id: String,
    refocus: bool,
) -> Result<(), String> {
    main_only(&webview)?;
    passwords::suggest::close(&app, &tab_id, &suggestion_id, refocus);
    Ok(())
}

#[cfg(test)]
mod tests {
    /// No command in this file returns a password: no signature mentions one in
    /// its return type. (The exact JSON shape of what they return is asserted in
    /// `passwords::tests::ipc_types_carry_no_password_field`.)
    #[test]
    fn no_command_signature_returns_a_secret() {
        let src = include_str!("passwords.rs");
        for line in src.lines().filter(|l| l.contains("-> Result<")) {
            assert!(!line.to_lowercase().contains("password>") && !line.contains("Zeroizing"), "{line}");
        }
    }
}
