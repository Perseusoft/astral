//! Ad and tracker blocking (#19): the commands the shield and the Settings card
//! call. The logic lives in `crate::adblock`.
//!
//! Event `adblock:state`, `{ tabId?: string, enabled: boolean }`: with a `tabId`,
//! that tab's effective state changed; without, the global switch did (or the
//! lists became ready).

use tauri::AppHandle;

use crate::adblock::{self, SiteState, Status};

/// The global switch, the lists and whether blocking is ready. Never fails.
#[tauri::command]
pub async fn adblock_status() -> Result<Status, String> {
    Ok(adblock::status())
}

/// Turn blocking on or off everywhere. Applies to the next page each tab loads.
#[tauri::command]
pub async fn adblock_set_enabled(app: AppHandle, enabled: bool) -> Result<Status, String> {
    adblock::set_enabled(&app, enabled)
}

/// What blocking does for the page at `url`: the site's key, whether it is on,
/// which level decided (`site` or `global`) and whether the page is exempt.
#[tauri::command]
pub async fn adblock_site_state(url: String) -> Result<SiteState, String> {
    adblock::site_state(&url)
}

/// Set a site's exception: `state` is `inherit`, `on` or `off`. `host` can be any
/// host of the site; it is stored under its registrable domain. Tabs on that site
/// are updated and reloaded.
#[tauri::command]
pub async fn adblock_set_site(app: AppHandle, host: String, state: String) -> Result<SiteState, String> {
    adblock::set_site(&app, &host, &state)
}

/// Download the lists now (ignoring when they were last checked) and recompile
/// if they changed. Returns when done.
#[tauri::command]
pub async fn adblock_refresh_lists(app: AppHandle) -> Result<Status, String> {
    adblock::refresh_lists(&app).await
}
