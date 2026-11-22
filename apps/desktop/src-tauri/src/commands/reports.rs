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

/// The exact JSON `error_reports_send` would post for one pending report, pretty-printed.
#[tauri::command]
pub async fn error_reports_view(webview: tauri::Webview, id: String) -> Result<String, String> {
    crate::devmcp::main_only(&webview)?;
    reports::view(&id).await
}

/// Send exactly the reports in `ids` (the ones the user was shown; never "all
/// pending", which could include a report created a moment ago). `note` is
/// attached to each.
#[tauri::command]
pub async fn error_reports_send(webview: tauri::Webview, ids: Vec<String>, note: Option<String>) -> Result<reports::SendOutcome, String> {
    crate::devmcp::main_only(&webview)?;
    if ids.is_empty() || ids.len() > store::MAX_PENDING {
        return Err("name the reports to send".into());
    }
    Ok(reports::send(Some(ids), note).await)
}

/// Delete exactly the reports in `ids` without sending. Resolves with how many were deleted.
#[tauri::command]
pub fn error_reports_dismiss(webview: tauri::Webview, ids: Vec<String>) -> Result<usize, String> {
    crate::devmcp::main_only(&webview)?;
    let dir = dir()?;
    let mut n = 0;
    for id in ids.iter().take(store::MAX_PENDING) {
        store::delete(&dir, id)?;
        n += 1;
    }
    Ok(n)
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

/// A report ready to be reviewed: stored, not sent.
#[derive(Debug, Serialize)]
pub struct PreparedReport {
    pub id: String,
    /// The exact JSON that sending it posts.
    pub json: String,
}

/// Write a redacted zip of the logs where the user picks (the native save
/// dialog, run from Rust), or into Downloads with `toDownloads`. The file is
/// named `astral-logs-<timestamp>-<ms>.zip`, created `0600` through a temp file, and
/// an existing symlink at the target is refused. `None` means the user cancelled.
#[tauri::command]
pub async fn error_reports_share_logs(app: tauri::AppHandle, webview: tauri::Webview, to_downloads: Option<bool>) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    crate::devmcp::main_only(&webview)?;
    let name = reports::share::unique_zip_name();
    let path = if to_downloads.unwrap_or(false) {
        Some(dirs::download_dir().ok_or("no Downloads folder")?.join(&name))
    } else {
        let (tx, rx) = tokio::sync::oneshot::channel();
        app.dialog().file().set_file_name(&name).add_filter("Zip archive", &["zip"]).save_file(move |p| {
            let _ = tx.send(p);
        });
        match rx.await.map_err(|_| "the save dialog was closed".to_owned())? {
            Some(p) => Some(p.into_path().map_err(|e| e.to_string())?),
            None => None,
        }
    };
    let Some(path) = path else { return Ok(None) };
    let dir = dir()?;
    if reports::share::has_logs(&dir) {
        crate::commands::secret::ensure_byok_literals().await;
    }
    let target = path.clone();
    tokio::task::spawn_blocking(move || reports::share::write_zip(&target, &reports::share::build_zip(&reports::share::collect(&dir)))).await.map_err(|e| e.to_string())??;
    Ok(Some(path.display().to_string()))
}

/// "Send a report…", step one: store the report with the user's note (required)
/// and return its exact JSON. Nothing is sent until `error_reports_send` is
/// called with the returned id, or the report is dismissed.
#[tauri::command]
pub async fn error_reports_prepare_manual(webview: tauri::Webview, note: String) -> Result<PreparedReport, String> {
    crate::devmcp::main_only(&webview)?;
    let (id, json) = reports::prepare_manual(note).await?;
    Ok(PreparedReport { id, json })
}
