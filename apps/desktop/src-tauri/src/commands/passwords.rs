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
//! passwords_pending_resolve({ tabId, action })   -> PasswordEntry | null   action: save | never | dismiss
//! passwords_never_list()                         -> string[]
//! passwords_never_remove({ origin })             -> void
//! events (main window only):
//!   passwords:offer-save { tabId, origin, username, isUpdate }
//!   passwords:available  { tabId, origin, count }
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
    Ok(passwords::vault().await?.add(&origin, &username, password).await?)
}

#[tauri::command]
pub async fn passwords_update(
    webview: tauri::Webview,
    id: String,
    username: Option<String>,
    password: Option<String>,
) -> Result<PasswordEntry, String> {
    main_only(&webview)?;
    Ok(passwords::vault().await?.update(&id, username.as_deref(), password.map(Zeroizing::new)).await?)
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

#[tauri::command]
pub async fn passwords_pending_resolve(
    app: tauri::AppHandle,
    webview: tauri::Webview,
    tab_id: String,
    action: String,
) -> Result<Option<PasswordEntry>, String> {
    main_only(&webview)?;
    Ok(passwords::tabs::resolve_pending(&app, &tab_id, &action).await?)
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

#[cfg(test)]
mod tests {
    /// No command in this file may return a password: no signature mentions
    /// one in its return type.
    #[test]
    fn no_command_returns_a_secret() {
        let src = include_str!("passwords.rs");
        for line in src.lines().filter(|l| l.contains("-> Result<")) {
            assert!(!line.to_lowercase().contains("password>") && !line.contains("Zeroizing"), "{line}");
        }
    }
}
