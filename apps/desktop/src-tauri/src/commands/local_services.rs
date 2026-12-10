//! Local services (#172): the IPC face of `crate::localsvc`. Main window only,
//! and only while Developer mode is on (checked here, not in the UI).

use astral_mcp::services::{Probe, ScanOptions, ServicesSnapshot};
use serde::Deserialize;

/// What the panel asks for. Every field defaults to off.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ScanArgs {
    pub probe: bool,
    pub include_stopped: bool,
    /// Also the listeners that are not `relevant`, and portless containers.
    pub include_all: bool,
}

fn gate(developer_mode: bool) -> Result<(), String> {
    if developer_mode {
        Ok(())
    } else {
        Err("Developer mode is off".to_owned())
    }
}

/// Lists local services, relevant ones only unless `includeAll`.
///
/// # Errors
///
/// From a window other than main, or with Developer mode off.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub async fn local_services_scan(
    webview: tauri::Webview,
    options: Option<ScanArgs>,
) -> Result<ServicesSnapshot, String> {
    crate::devmcp::main_only(&webview)?;
    gate(crate::devmcp::developer_mode_on())?;
    let a = options.unwrap_or_default();
    let opts = ScanOptions {
        probe: a.probe,
        include_stopped: a.include_stopped,
        ..ScanOptions::default()
    };
    let (health, roots) = project_context().await?;
    let mut snap = crate::localsvc::scan_view_with(opts, a.include_all, None, &health).await;
    astral_mcp::services::attribute(&mut snap, &roots);
    Ok(snap)
}

/// The connected agents' project folders and the health paths their
/// `.astral/config.json` sets (read off the async threads).
async fn project_context() -> Result<(std::collections::HashMap<u16, String>, Vec<(String, std::path::PathBuf)>), String> {
    let roots = crate::devmcp::client_roots_named().await;
    let r2 = roots.clone();
    let health = tokio::task::spawn_blocking(move || astral_mcp::services::health_overrides(&r2)).await.map_err(|e| e.to_string())?;
    Ok((health.into_iter().collect(), roots))
}

/// Probes one service of the last scan.
///
/// # Errors
///
/// From a window other than main, with Developer mode off, or for a key the
/// last scan did not list.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub async fn local_services_probe(webview: tauri::Webview, key: String) -> Result<Probe, String> {
    crate::devmcp::main_only(&webview)?;
    gate(crate::devmcp::developer_mode_on())?;
    let (health, _) = project_context().await?;
    crate::localsvc::probe_key(&key, &health).await
}

/// Stops the process listening on a `p:<port>` row, after a native
/// confirmation (Unix only). The pid is looked up here, never taken from the
/// webview. `force` allows a SIGKILL, behind a second confirmation, when the
/// process survived SIGTERM.
///
/// # Errors
///
/// From a window other than main, with Developer mode off, for a container, a
/// process that is not the user's or is Astral's, a port nobody listens on, or
/// on Windows (not supported yet).
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub async fn local_services_stop(
    webview: tauri::Webview,
    app: tauri::AppHandle,
    key: String,
    force: Option<bool>,
) -> Result<crate::localsvc::stop::StopResult, String> {
    crate::devmcp::main_only(&webview)?;
    gate(crate::devmcp::developer_mode_on())?;
    #[cfg(unix)]
    {
        let host = crate::localsvc::stop::RealHost { app };
        crate::localsvc::stop::stop_with(&host, &key, force.unwrap_or(false)).await
    }
    #[cfg(not(unix))]
    {
        let _ = (app, key, force);
        Err("stopping a service is not supported on this OS yet".to_owned())
    }
}

/// Stops several `p:<port>` rows with ONE native confirmation (Unix only).
/// Each key goes through the same checks as `local_services_stop`; a key that
/// fails them comes back in `refused` and is not in the dialog. `force` adds a
/// second confirmation for the survivors before SIGKILL. At most 50 keys.
///
/// # Errors
///
/// From a window other than main, with Developer mode off, with no keys or more
/// than 50, or on Windows (not supported yet).
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub async fn local_services_stop_many(
    webview: tauri::Webview,
    app: tauri::AppHandle,
    keys: Vec<String>,
    force: Option<bool>,
) -> Result<crate::localsvc::stop::StopManyResult, String> {
    crate::devmcp::main_only(&webview)?;
    gate(crate::devmcp::developer_mode_on())?;
    #[cfg(unix)]
    {
        let host = crate::localsvc::stop::RealHost { app };
        crate::localsvc::stop::stop_many_with(&host, &keys, force.unwrap_or(false)).await
    }
    #[cfg(not(unix))]
    {
        let _ = (app, keys, force);
        Err("stopping a service is not supported yet".to_owned())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn developer_mode_off_is_refused() {
        assert_eq!(gate(false).unwrap_err(), "Developer mode is off");
        assert!(gate(true).is_ok());
    }

    #[test]
    fn scan_args_default_to_off() {
        let a: ScanArgs = serde_json::from_str(r#"{"includeAll":true}"#).unwrap();
        assert!(a.include_all && !a.probe && !a.include_stopped);
    }
}
