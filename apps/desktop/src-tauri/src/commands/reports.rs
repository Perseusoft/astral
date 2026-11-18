//! Error reports (#94): the Settings block and the notice. Main window only;
//! each command re-checks the caller's label. See `crate::reports`.
//!
//! Nothing here returns a secret, and `error_reports_view` returns exactly the
//! (already redacted) JSON that would be sent.

use serde::Serialize;

use crate::reports::{self, store, store::Consent};

/// One waiting report, for the notice and the list.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingReport {
    pub id: String,
    pub kind: String,
    pub occurred_at: String,
    pub summary: String,
}

fn dir() -> Result<std::path::PathBuf, String> {
    reports::app_dir().ok_or_else(|| "no data directory".to_owned())
}

#[tauri::command]
pub fn error_reports_list(webview: tauri::Webview) -> Result<Vec<PendingReport>, String> {
    crate::devmcp::main_only(&webview)?;
    Ok(store::list(&dir()?).into_iter().map(|p| PendingReport { id: p.id, kind: p.report.kind.as_str().to_owned(), occurred_at: p.report.occurred_at, summary: p.report.summary }).collect())
}

/// The exact JSON of one pending report, pretty-printed.
#[tauri::command]
pub fn error_reports_view(webview: tauri::Webview, id: String) -> Result<String, String> {
    crate::devmcp::main_only(&webview)?;
    let r = store::read(&dir()?, &id)?;
    serde_json::to_string_pretty(&r).map_err(|e| e.to_string())
}

/// Send one report (`id`) or all of them (no `id`); `note` is attached to each.
#[tauri::command]
pub async fn error_reports_send(webview: tauri::Webview, id: Option<String>, note: Option<String>) -> Result<reports::SendOutcome, String> {
    crate::devmcp::main_only(&webview)?;
    Ok(reports::send(id, note).await)
}

/// Delete one report (`id`) or all of them (no `id`) without sending.
#[tauri::command]
pub fn error_reports_dismiss(webview: tauri::Webview, id: Option<String>) -> Result<usize, String> {
    crate::devmcp::main_only(&webview)?;
    let dir = dir()?;
    match id {
        Some(id) => store::delete(&dir, &id).map(|()| 1),
        None => Ok(store::delete_all(&dir)),
    }
}

#[tauri::command]
pub fn error_reports_get_consent(webview: tauri::Webview) -> Result<Consent, String> {
    crate::devmcp::main_only(&webview)?;
    Ok(reports::consent())
}

#[tauri::command]
pub fn error_reports_set_consent(webview: tauri::Webview, consent: Consent) -> Result<(), String> {
    crate::devmcp::main_only(&webview)?;
    reports::set_consent(consent)
}

/// Write a redacted zip of the logs where the user picks (the native save
/// dialog, run from Rust), or into Downloads with `toDownloads`. `None` means
/// the user cancelled.
#[tauri::command]
pub async fn error_reports_share_logs(app: tauri::AppHandle, webview: tauri::Webview, to_downloads: Option<bool>) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    crate::devmcp::main_only(&webview)?;
    let name = "astral-logs.zip";
    let path = if to_downloads.unwrap_or(false) {
        Some(dirs::download_dir().ok_or("no Downloads folder")?.join(name))
    } else {
        let (tx, rx) = tokio::sync::oneshot::channel();
        app.dialog().file().set_file_name(name).add_filter("Zip archive", &["zip"]).save_file(move |p| {
            let _ = tx.send(p);
        });
        match rx.await.map_err(|_| "the save dialog was closed".to_owned())? {
            Some(p) => Some(p.into_path().map_err(|e| e.to_string())?),
            None => None,
        }
    };
    let Some(path) = path else { return Ok(None) };
    let dir = dir()?;
    let bytes = tokio::task::spawn_blocking(move || reports::share::build_zip(&reports::share::collect(&dir))).await.map_err(|e| e.to_string())?;
    std::fs::write(&path, bytes).map_err(|e| format!("could not write {}: {e}", path.display()))?;
    Ok(Some(path.display().to_string()))
}

/// "Send a report…": the note is required; the report is sent at once, whatever the consent (the user asked).
#[tauri::command]
pub async fn error_reports_send_manual(webview: tauri::Webview, note: String) -> Result<reports::SendOutcome, String> {
    crate::devmcp::main_only(&webview)?;
    reports::send_manual(note).await
}
