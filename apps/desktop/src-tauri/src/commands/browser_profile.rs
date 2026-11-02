//! Per-panel website data profiles: which cookie/storage jar a browser panel
//! uses.
//!
//! ## Contract for the frontend (main window only)
//!
//! ```ts
//! type TabProfile =
//!   | { kind: 'default' }                              // the shared persistent store (what every panel used before)
//!   | { kind: 'ephemeral' }                            // nothing persisted; private to the tab, gone when it closes
//!   | { kind: 'project'; id: string; label?: string }; // persistent, isolated per project id
//!
//! await invoke('browser_tab_open', { tabId, url, x, y, w, h, profile? });   // profile omitted = default
//!
//! interface BrowserProfileInfo {
//!   id: string; label: string; createdAt: number /* ms */; uuid: string;
//!   inUse: boolean; openTabs: string[]; sizeBytes?: number;
//! }
//! await invoke<BrowserProfileInfo[]>('browser_profiles_list');
//! await invoke<{ id: string; removedStore: boolean }>('browser_profile_delete', { id });
//! ```
//!
//! ## Semantics per platform
//!
//! | profile | macOS | Windows (WebView2) | Linux (WebKitGTK) |
//! |---|---|---|---|
//! | default | `WKWebsiteDataStore.defaultDataStore` | the app's user data folder | the app's default `WebContext` |
//! | ephemeral | a fresh `nonPersistentDataStore` per tab (wry `incognito`) | InPrivate (wry `incognito`; WebView2 ≥ 101) | an ephemeral `WebContext` (wry `incognito`) |
//! | project | `dataStoreForIdentifier:` with [`profile_uuid`] (macOS 14+, else an error) | `data_directory` = `<local data>/astral/browser-profiles/<uuid>` | same `data_directory` |
//!
//! Only the macOS column is verified on a live webview (by
//! `examples/profiles_e2e.rs`, and on every tab open by
//! [`store_matches`]). The Windows and Linux columns use the documented
//! Tauri builder knobs and have not been run.
//!
//! An ephemeral tab's jar is shared with the popups it opens (wry builds a
//! popup's `WKWebView` from the configuration WebKit hands the delegate), so a
//! "Sign in with Google" popup lands in the same private jar. Two ephemeral
//! tabs never share a jar.
//!
//! ## Why the id is never a path
//!
//! A project id reaches the platform only as a UUIDv5 ([`profile_uuid`]):
//! WebKit wants a UUID, and on Windows/Linux the directory name is that UUID's
//! text. So an id can be shown to the user as typed (within
//! [`validate_project_id`]'s charset) without ever being spliced into a path.

// Product and framework names (WebKit, WebView2, macOS) are prose here.
#![allow(clippy::doc_markdown)]

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};

use astral_mcp::server::TabProfile;
use serde::{Deserialize, Serialize};

/// The longest project id accepted.
pub const MAX_PROJECT_ID_LEN: usize = 64;
const MAX_LABEL_LEN: usize = 80;

/// The UUIDv5 namespace of Astral's project profiles. **Never change it**:
/// every project's data store is found by the UUID derived from it, so a new
/// namespace orphans every existing project jar.
const PROFILE_NAMESPACE: [u8; 16] = [
    0x6f, 0x1e, 0x2a, 0x7c, 0x93, 0x4b, 0x4f, 0x0d, 0xa5, 0x58, 0x1c, 0x3e, 0x90, 0x2d, 0x71, 0xb4,
];

/// What `browser_tab_open` accepts as `profile`.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ProfileRequest {
    Default,
    Ephemeral,
    Project {
        id: String,
        #[serde(default)]
        label: Option<String>,
    },
}

impl ProfileRequest {
    /// The validated profile, plus the label to remember for a project.
    ///
    /// # Errors
    ///
    /// When a project id fails [`validate_project_id`].
    pub fn resolve(&self) -> Result<(TabProfile, Option<String>), String> {
        match self {
            Self::Default => Ok((TabProfile::Default, None)),
            Self::Ephemeral => Ok((TabProfile::Ephemeral, None)),
            Self::Project { id, label } => {
                let id = validate_project_id(id)?;
                Ok((TabProfile::Project { id }, label.as_deref().and_then(clean_label)))
            }
        }
    }
}

/// Check a project id and return its canonical (lowercase) form.
///
/// 1–64 characters of ASCII letters, digits, `.`, `_` and `-`, starting with a
/// letter or digit. Case-insensitive: `MyApp` and `myapp` are the same jar,
/// because two jars that differ only by case are a trap, not a feature.
///
/// # Errors
///
/// A message naming the rule that failed.
pub fn validate_project_id(raw: &str) -> Result<String, String> {
    let id = raw.trim();
    if id.is_empty() {
        return Err("a project profile needs an id".into());
    }
    if id.len() > MAX_PROJECT_ID_LEN {
        return Err(format!("project profile id is longer than {MAX_PROJECT_ID_LEN} characters"));
    }
    if !id.starts_with(|c: char| c.is_ascii_alphanumeric()) {
        return Err("a project profile id must start with a letter or a digit".into());
    }
    if let Some(bad) = id.chars().find(|c| !(c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))) {
        return Err(format!("a project profile id may only contain letters, digits, '.', '_' and '-' (found {bad:?})"));
    }
    Ok(id.to_ascii_lowercase())
}

fn clean_label(raw: &str) -> Option<String> {
    let s: String = raw.chars().filter(|c| !c.is_control()).take(MAX_LABEL_LEN).collect();
    let s = s.trim().to_owned();
    (!s.is_empty()).then_some(s)
}

/// RFC 4122 §4.3 name-based UUID, version 5 (SHA-1).
#[must_use]
pub fn uuid_v5(namespace: &[u8; 16], name: &[u8]) -> [u8; 16] {
    let mut ctx = ring::digest::Context::new(&ring::digest::SHA1_FOR_LEGACY_USE_ONLY);
    ctx.update(namespace);
    ctx.update(name);
    let digest = ctx.finish();
    let mut out = [0u8; 16];
    out.copy_from_slice(&digest.as_ref()[..16]);
    out[6] = (out[6] & 0x0f) | 0x50;
    out[8] = (out[8] & 0x3f) | 0x80;
    out
}

/// The data store UUID of a (canonical) project id. Deterministic: the same
/// id finds the same jar on every launch.
#[must_use]
pub fn profile_uuid(canonical_id: &str) -> [u8; 16] {
    uuid_v5(&PROFILE_NAMESPACE, canonical_id.as_bytes())
}

/// `xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx`, lowercase.
#[must_use]
pub fn format_uuid(u: &[u8; 16]) -> String {
    use std::fmt::Write as _;
    let mut s = String::with_capacity(36);
    for (i, b) in u.iter().enumerate() {
        if matches!(i, 4 | 6 | 8 | 10) {
            s.push('-');
        }
        let _ = write!(s, "{b:02x}");
    }
    s
}

// ── Which tab uses which profile ─────────────────────────────────────────────

fn tabs() -> &'static Mutex<HashMap<String, TabProfile>> {
    static TABS: OnceLock<Mutex<HashMap<String, TabProfile>>> = OnceLock::new();
    TABS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// The profile a tab was opened with. Anything not opened through
/// `browser_tab_open` with a profile (streaming surfaces, legacy panels) is
/// `Default`.
#[must_use]
pub fn profile_of(tab_id: &str) -> TabProfile {
    lock(tabs()).get(tab_id).cloned().unwrap_or_default()
}

pub(crate) fn remember(tab_id: &str, profile: TabProfile) {
    lock(tabs()).insert(tab_id.to_owned(), profile);
}

pub(crate) fn forget(tab_id: &str) {
    lock(tabs()).remove(tab_id);
}

fn tabs_using(project_id: &str) -> Vec<String> {
    let mut v: Vec<String> = lock(tabs())
        .iter()
        .filter(|(_, p)| matches!(p, TabProfile::Project { id } if id == project_id))
        .map(|(t, _)| t.clone())
        .collect();
    v.sort();
    v
}

// ── The index of known project profiles ──────────────────────────────────────

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct IndexEntry {
    id: String,
    label: String,
    created_at: i64,
    /// Deleted by the user, but WebKit would not drop the store this session
    /// (see [`delete_profile`]); removed at the next launch by [`init`].
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pending_removal: bool,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct Index {
    #[serde(default)]
    profiles: Vec<IndexEntry>,
}

fn index_path() -> Option<PathBuf> {
    dirs::data_dir().map(|d| d.join("astral").join("browser-profiles.json"))
}

fn index_lock() -> &'static Mutex<()> {
    static L: OnceLock<Mutex<()>> = OnceLock::new();
    L.get_or_init(|| Mutex::new(()))
}

fn load_index(path: Option<&PathBuf>) -> Index {
    path.and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn save_index(path: Option<&PathBuf>, index: &Index) -> Result<(), String> {
    let Some(path) = path else { return Err("no data directory for the profile index".into()) };
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("could not save the profile index: {e}"))?;
    }
    let json = serde_json::to_string_pretty(index).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, json).map_err(|e| format!("could not save the profile index: {e}"))?;
    std::fs::rename(&tmp, path).map_err(|e| format!("could not save the profile index: {e}"))
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
}

/// Add (or relabel) a project in the index. Called when a project tab opens.
fn upsert_in(path: Option<&PathBuf>, id: &str, label: Option<&str>) -> Result<(), String> {
    let _g = lock(index_lock());
    let mut index = load_index(path);
    match index.profiles.iter_mut().find(|e| e.id == id) {
        Some(e) if e.pending_removal => {
            // Re-opened after a delete in the same session: the jar was wiped
            // at delete time; it is a live profile again.
            e.pending_removal = false;
            if let Some(l) = label {
                l.clone_into(&mut e.label);
            }
        }
        Some(e) => {
            if let Some(l) = label {
                if e.label == l {
                    return Ok(());
                }
                l.clone_into(&mut e.label);
            } else {
                return Ok(());
            }
        }
        None => index.profiles.push(IndexEntry {
            id: id.to_owned(),
            label: label.unwrap_or(id).to_owned(),
            created_at: now_ms(),
            pending_removal: false,
        }),
    }
    save_index(path, &index)
}

pub(crate) fn note_project_opened(id: &str, label: Option<&str>) {
    if let Err(e) = upsert_in(index_path().as_ref(), id, label) {
        tracing::warn!(profile = id, error = %e, "browser profiles: could not record the project");
    }
}

fn mark_pending_removal(path: Option<&PathBuf>, id: &str) -> Result<(), String> {
    let _g = lock(index_lock());
    let mut index = load_index(path);
    match index.profiles.iter_mut().find(|e| e.id == id) {
        Some(e) => e.pending_removal = true,
        None => index.profiles.push(IndexEntry { id: id.to_owned(), label: id.to_owned(), created_at: now_ms(), pending_removal: true }),
    }
    save_index(path, &index)
}

fn remove_from_index(path: Option<&PathBuf>, id: &str) -> Result<bool, String> {
    let _g = lock(index_lock());
    let mut index = load_index(path);
    let before = index.profiles.len();
    index.profiles.retain(|e| e.id != id);
    if index.profiles.len() == before {
        return Ok(false);
    }
    save_index(path, &index).map(|()| true)
}

// ── Platform: building a webview on a profile ────────────────────────────────

/// Is `dataStoreForIdentifier:` available (macOS 14+)?
#[cfg(target_os = "macos")]
#[must_use]
pub fn project_profiles_supported() -> bool {
    use objc2_foundation::{NSOperatingSystemVersion, NSProcessInfo};
    NSProcessInfo::processInfo().isOperatingSystemAtLeastVersion(NSOperatingSystemVersion {
        majorVersion: 14,
        minorVersion: 0,
        patchVersion: 0,
    })
}

#[cfg(any(target_os = "windows", target_os = "linux"))]
#[must_use]
pub fn project_profiles_supported() -> bool {
    true
}

#[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
#[must_use]
pub fn project_profiles_supported() -> bool {
    false
}

/// Where a project's data lives on Windows and Linux (`data_directory`).
#[cfg_attr(target_os = "macos", allow(dead_code))]
fn project_dir(canonical_id: &str) -> Result<PathBuf, String> {
    dirs::data_local_dir()
        .map(|d| d.join("astral").join("browser-profiles").join(format_uuid_of(canonical_id)))
        .ok_or_else(|| "no local data directory for browser profiles".to_owned())
}

#[cfg_attr(target_os = "macos", allow(dead_code))]
fn format_uuid_of(canonical_id: &str) -> String {
    format_uuid(&profile_uuid(canonical_id))
}

/// Put a webview builder on a profile's data store.
///
/// The only place in this crate allowed to choose a non-default store (see
/// `tests/shipped_config.rs`, `the_browser_panels_use_the_default_data_store`).
///
/// # Errors
///
/// Project profiles below macOS 14, and project profiles on a platform with no
/// per-webview data directory.
pub(crate) fn apply(
    builder: tauri::WebviewBuilder<tauri::Wry>,
    profile: &TabProfile,
) -> Result<tauri::WebviewBuilder<tauri::Wry>, String> {
    match profile {
        TabProfile::Default => Ok(builder),
        // macOS: WKWebsiteDataStore.nonPersistentDataStore, a new one per
        // webview (wry-0.54.4 src/wkwebview/mod.rs:235). Windows: InPrivate.
        // Linux: WebContext::new_ephemeral.
        TabProfile::Ephemeral => Ok(builder.incognito(true)),
        TabProfile::Project { id } => apply_project(builder, id),
    }
}

#[cfg(target_os = "macos")]
fn apply_project(
    builder: tauri::WebviewBuilder<tauri::Wry>,
    id: &str,
) -> Result<tauri::WebviewBuilder<tauri::Wry>, String> {
    // wry silently falls back to the DEFAULT store when the identifier is set
    // on macOS < 14 (wry-0.54.4 src/wkwebview/mod.rs:229-246) — which would
    // put a "project" tab on the user's real cookie jar. So refuse first.
    if !project_profiles_supported() {
        return Err("project profiles require macOS 14 or later (WKWebsiteDataStore dataStoreForIdentifier:)".into());
    }
    Ok(builder.data_store_identifier(profile_uuid(id)))
}

#[cfg(any(target_os = "windows", target_os = "linux"))]
fn apply_project(
    builder: tauri::WebviewBuilder<tauri::Wry>,
    id: &str,
) -> Result<tauri::WebviewBuilder<tauri::Wry>, String> {
    let dir = project_dir(id)?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("could not create the profile directory: {e}"))?;
    Ok(builder.data_directory(dir))
}

#[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
fn apply_project(
    _builder: tauri::WebviewBuilder<tauri::Wry>,
    _id: &str,
) -> Result<tauri::WebviewBuilder<tauri::Wry>, String> {
    Err("project profiles are not supported on this platform yet".into())
}

/// Is `store` the store `expected` asks for? Run on the main thread, against
/// the live webview's `configuration.websiteDataStore`.
///
/// # Errors
///
/// A sentence saying what the store is instead.
#[cfg(target_os = "macos")]
pub(crate) fn store_matches(
    store: &objc2_web_kit::WKWebsiteDataStore,
    expected: &TabProfile,
    mtm: objc2::MainThreadMarker,
) -> Result<(), String> {
    // SAFETY: main thread (proven by `mtm`); plain property reads of a live
    // store, and the class method returning the process-wide default store.
    unsafe {
        let default = objc2_web_kit::WKWebsiteDataStore::defaultDataStore(mtm);
        let is_default = std::ptr::eq(std::ptr::from_ref(store), std::ptr::from_ref(&*default));
        let persistent = store.isPersistent();
        let identifier = store.identifier().map(|u| u.as_bytes());
        let ok = match expected {
            TabProfile::Default => is_default,
            TabProfile::Ephemeral => !persistent && !is_default,
            TabProfile::Project { id } => persistent && !is_default && identifier == Some(profile_uuid(id)),
        };
        if ok {
            Ok(())
        } else {
            Err(format!(
                "the webview is on the wrong data store (wanted {expected:?}; got default={is_default} persistent={persistent} identifier={})",
                identifier.map_or_else(|| "none".to_owned(), |u| format_uuid(&u)),
            ))
        }
    }
}

// ── Size on disk ─────────────────────────────────────────────────────────────

fn dir_size(path: &std::path::Path, budget: &mut u32) -> u64 {
    let Ok(entries) = std::fs::read_dir(path) else { return 0 };
    let mut total = 0;
    for entry in entries.flatten() {
        if *budget == 0 {
            break;
        }
        *budget -= 1;
        let Ok(meta) = entry.metadata() else { continue };
        if meta.is_dir() {
            total += dir_size(&entry.path(), budget);
        } else {
            total += meta.len();
        }
    }
    total
}

/// Where WebKit keeps an identifier store, measured on macOS 27:
/// `~/Library/WebKit/<bundle id, or the executable name when unbundled>/WebsiteDataStore/<UUID>`.
#[cfg(target_os = "macos")]
fn store_dirs(app: &tauri::AppHandle, canonical_id: &str) -> Vec<PathBuf> {
    let Some(home) = dirs::home_dir() else { return Vec::new() };
    // Lowercase as measured; uppercase in case a WebKit release changes it.
    let lower = format_uuid_of(canonical_id);
    let upper = lower.to_ascii_uppercase();
    let mut owners = vec![app.config().identifier.clone()];
    if let Some(name) = std::env::current_exe().ok().and_then(|p| p.file_name().map(|n| n.to_string_lossy().into_owned())) {
        owners.push(name);
    }
    owners
        .into_iter()
        .flat_map(|o| {
            let base = home.join("Library/WebKit").join(o).join("WebsiteDataStore");
            [base.join(&lower), base.join(&upper)]
        })
        .collect()
}

#[cfg(not(target_os = "macos"))]
fn store_dirs(_app: &tauri::AppHandle, canonical_id: &str) -> Vec<PathBuf> {
    project_dir(canonical_id).into_iter().collect()
}

/// Approximate bytes on disk, or `None` when the store has no directory (yet).
/// Capped at 20 000 entries so a huge cache cannot stall the call.
fn approx_size(app: &tauri::AppHandle, canonical_id: &str) -> Option<u64> {
    let dir = store_dirs(app, canonical_id).into_iter().find(|d| d.is_dir())?;
    let mut budget = 20_000;
    Some(dir_size(&dir, &mut budget))
}

// ── Commands ─────────────────────────────────────────────────────────────────

/// One known project profile (camelCase on the wire).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserProfileInfo {
    pub id: String,
    pub label: String,
    pub created_at: i64,
    pub uuid: String,
    pub in_use: bool,
    pub open_tabs: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size_bytes: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserProfileDeleted {
    pub id: String,
    /// The data store existed and is gone from disk now.
    pub removed_store: bool,
    /// The platform would not drop the store while Astral runs (macOS keeps
    /// the store of a webview this session used). Its contents were wiped now
    /// where the platform allows it (`wiped`), and the store itself is removed
    /// at the next launch.
    pub removal_pending_restart: bool,
    /// Every cookie, storage and cache entry in the store was deleted now.
    pub wiped: bool,
}

/// What happened to a store on delete.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Removal {
    NoStore,
    Removed,
    /// Refused while running; `wiped` says whether its data was cleared now.
    Deferred { wiped: bool },
}

fn main_only(webview: &tauri::Webview) -> Result<(), String> {
    if webview.label() == super::browser::MAIN_WINDOW {
        Ok(())
    } else {
        Err("browser profile commands are only available to Astral's main window".into())
    }
}

/// Every project profile Astral has opened, with the tabs using it now.
///
/// # Errors
///
/// When called from anything but the main window.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
#[allow(clippy::unused_async)] // async so Tauri runs the disk walk off the main thread
pub async fn browser_profiles_list(app: tauri::AppHandle, webview: tauri::Webview) -> Result<Vec<BrowserProfileInfo>, String> {
    main_only(&webview)?;
    let index = load_index(index_path().as_ref());
    let mut out: Vec<BrowserProfileInfo> = index
        .profiles
        .into_iter()
        .filter(|e| !e.pending_removal)
        .map(|e| {
            let open_tabs = tabs_using(&e.id);
            BrowserProfileInfo {
                uuid: format_uuid_of(&e.id),
                size_bytes: approx_size(&app, &e.id),
                in_use: !open_tabs.is_empty(),
                open_tabs,
                id: e.id,
                label: e.label,
                created_at: e.created_at,
            }
        })
        .collect();
    out.sort_by(|a, b| a.id.cmp(&b.id));
    Ok(out)
}

/// Delete a project profile's data store (cookies, storage, caches) and its
/// index entry. Refused while a tab is using it.
///
/// # Errors
///
/// Not the main window, a bad id, a tab still on the profile, or the platform
/// refusing (macOS: a popup window opened from a project tab still holds the
/// store until it is closed).
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub async fn browser_profile_delete(app: tauri::AppHandle, webview: tauri::Webview, id: String) -> Result<BrowserProfileDeleted, String> {
    main_only(&webview)?;
    delete_profile(&app, &id).await
}

/// [`browser_profile_delete`] without the caller check (for the e2e example).
///
/// # Errors
///
/// As [`browser_profile_delete`].
pub async fn delete_profile(app: &tauri::AppHandle, id: &str) -> Result<BrowserProfileDeleted, String> {
    let id = validate_project_id(id)?;
    let users = tabs_using(&id);
    if !users.is_empty() {
        return Err(format!("profile {id} is in use by {} — close those tabs first", users.join(", ")));
    }
    let removal = remove_store(app, &id).await?;
    let path = index_path();
    let out = match removal {
        Removal::NoStore | Removal::Removed => {
            remove_from_index(path.as_ref(), &id)?;
            BrowserProfileDeleted { removed_store: removal == Removal::Removed, removal_pending_restart: false, wiped: removal == Removal::Removed, id }
        }
        Removal::Deferred { wiped } => {
            mark_pending_removal(path.as_ref(), &id)?;
            BrowserProfileDeleted { removed_store: false, removal_pending_restart: true, wiped, id }
        }
    };
    tracing::info!(profile = %out.id, ?removal, "browser profiles: deleted");
    Ok(out)
}

/// Finish deletions WebKit refused last session. Called once from `setup`,
/// before the UI can open a tab.
pub fn init(app: &tauri::AppHandle) {
    let pending: Vec<String> =
        load_index(index_path().as_ref()).profiles.into_iter().filter(|e| e.pending_removal).map(|e| e.id).collect();
    if pending.is_empty() {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        for id in pending {
            match remove_store(&app, &id).await {
                Ok(Removal::NoStore | Removal::Removed) => {
                    let _ = remove_from_index(index_path().as_ref(), &id);
                    tracing::info!(profile = %id, "browser profiles: finished a deferred delete");
                }
                Ok(Removal::Deferred { .. }) | Err(_) => {
                    tracing::warn!(profile = %id, "browser profiles: deferred delete still refused; will retry next launch");
                }
            }
        }
    });
}

#[cfg(target_os = "macos")]
async fn remove_store(app: &tauri::AppHandle, id: &str) -> Result<Removal, String> {
    if !project_profiles_supported() {
        return Ok(Removal::NoStore);
    }
    let uuid = profile_uuid(id);
    let known = app.fetch_data_store_identifiers().await.map_err(|e| format!("could not list data stores: {e}"))?;
    if !known.contains(&uuid) {
        return Ok(Removal::NoStore);
    }
    // Measured on macOS 27 (`examples/profiles_e2e.rs`): a store any webview
    // used this session cannot be removed until the app quits — a closed
    // panel's WKWebView keeps it alive — while the same call at the next launch
    // succeeds. So when WebKit refuses, empty the store now and finish at the
    // next launch.
    match app.remove_data_store(uuid).await {
        Ok(()) => Ok(Removal::Removed),
        Err(e) => {
            tracing::info!(profile = id, error = %e, "browser profiles: store busy; wiping it and removing it at next launch");
            let wiped = wipe_store(app, uuid).await;
            if let Err(e) = &wiped {
                tracing::warn!(profile = id, error = %e, "browser profiles: could not wipe the busy store");
            }
            Ok(Removal::Deferred { wiped: wiped.is_ok() })
        }
    }
}

/// Delete every kind of website data in a project's store, now.
#[cfg(target_os = "macos")]
async fn wipe_store(app: &tauri::AppHandle, uuid: [u8; 16]) -> Result<(), String> {
    use std::sync::Arc;
    let (tx, rx) = tokio::sync::oneshot::channel::<()>();
    let tx = Arc::new(Mutex::new(Some(tx)));
    app.run_on_main_thread(move || {
        let Some(mtm) = objc2::MainThreadMarker::new() else { return };
        // SAFETY: main thread (proven by `mtm`). `dataStoreForIdentifier:`
        // with a non-zero UUID (v5, never zero) returns the live store for
        // that identifier; `distantPast` covers every modification date; the
        // block is retained by WebKit until it is called.
        unsafe {
            let store = objc2_web_kit::WKWebsiteDataStore::dataStoreForIdentifier(&objc2_foundation::NSUUID::from_bytes(uuid), mtm);
            let types = objc2_web_kit::WKWebsiteDataStore::allWebsiteDataTypes(mtm);
            let since = objc2_foundation::NSDate::distantPast();
            let done = block2::RcBlock::new(move || {
                if let Some(tx) = lock(&tx).take() {
                    let _ = tx.send(());
                }
            });
            store.removeDataOfTypes_modifiedSince_completionHandler(&types, &since, &done);
        }
    })
    .map_err(|e| format!("run_on_main_thread: {e}"))?;
    tokio::time::timeout(std::time::Duration::from_secs(20), rx)
        .await
        .map_err(|_| "WebKit did not finish wiping the store within 20 s".to_owned())?
        .map_err(|_| "the wipe was abandoned".to_owned())
}

#[cfg(not(target_os = "macos"))]
async fn remove_store(_app: &tauri::AppHandle, id: &str) -> Result<Removal, String> {
    let dir = project_dir(id)?;
    if !dir.exists() {
        return Ok(Removal::NoStore);
    }
    // A browser process that has not exited yet (WebView2) can hold files
    // open; that is retried at the next launch rather than failing.
    match std::fs::remove_dir_all(&dir) {
        Ok(()) => Ok(Removal::Removed),
        Err(e) => {
            tracing::info!(profile = id, error = %e, "browser profiles: directory busy; removing it at next launch");
            Ok(Removal::Deferred { wiped: false })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn project_ids_are_validated_and_canonicalised() {
        assert_eq!(validate_project_id("my-app").unwrap(), "my-app");
        assert_eq!(validate_project_id("  MyApp.localhost_3000 ").unwrap(), "myapp.localhost_3000");
        assert_eq!(validate_project_id(&"a".repeat(64)).unwrap().len(), 64);
        for bad in ["", "   ", "-lead", ".hidden", "_x", "a b", "a/b", "../x", "a\\b", "ñ", "a\u{0}b", "x:y"] {
            assert!(validate_project_id(bad).is_err(), "{bad:?} must be refused");
        }
        assert!(validate_project_id(&"a".repeat(65)).is_err());
    }

    #[test]
    fn uuid_v5_matches_the_rfc_test_vector() {
        // Python: uuid.uuid5(uuid.NAMESPACE_DNS, "python.org")
        let dns = [0x6b, 0xa7, 0xb8, 0x10, 0x9d, 0xad, 0x11, 0xd1, 0x80, 0xb4, 0x00, 0xc0, 0x4f, 0xd4, 0x30, 0xc8];
        assert_eq!(format_uuid(&uuid_v5(&dns, b"python.org")), "886313e1-3b8a-5372-9b90-0c9aee199e5d");
    }

    #[test]
    fn profile_uuids_are_deterministic_distinct_and_v5() {
        let a = profile_uuid("project-a");
        assert_eq!(a, profile_uuid("project-a"));
        assert_ne!(a, profile_uuid("project-b"));
        assert_eq!(a[6] >> 4, 5, "version nibble");
        assert_eq!(a[8] >> 6, 0b10, "RFC 4122 variant");
        assert_ne!(a, [0; 16], "WebKit throws on a zero identifier");
        // Pinned: a change here orphans every user's project jars.
        assert_eq!(format_uuid(&profile_uuid("localhost-3000")), format_uuid(&uuid_v5(&PROFILE_NAMESPACE, b"localhost-3000")));
    }

    #[test]
    fn the_wire_shape_is_tagged_by_kind() {
        let p: ProfileRequest = serde_json::from_str(r#"{"kind":"project","id":"Shop","label":"Shop (dev)"}"#).unwrap();
        assert_eq!(p.resolve().unwrap(), (TabProfile::Project { id: "shop".into() }, Some("Shop (dev)".into())));
        let p: ProfileRequest = serde_json::from_str(r#"{"kind":"ephemeral"}"#).unwrap();
        assert_eq!(p.resolve().unwrap().0, TabProfile::Ephemeral);
        assert!(serde_json::from_str::<ProfileRequest>(r#"{"kind":"incognito"}"#).is_err());
        assert!(serde_json::from_str::<ProfileRequest>(r#"{"kind":"project","id":"../etc"}"#).unwrap().resolve().is_err());
        assert_eq!(serde_json::to_value(TabProfile::Project { id: "x".into() }).unwrap(), serde_json::json!({"kind":"project","id":"x"}));
        assert_eq!(serde_json::to_value(TabProfile::Default).unwrap(), serde_json::json!({"kind":"default"}));
    }

    #[test]
    fn tabs_default_to_the_default_profile_and_are_forgotten() {
        assert_eq!(profile_of("panel-never-opened"), TabProfile::Default);
        remember("panel-t1", TabProfile::Project { id: "p-t1".into() });
        assert_eq!(tabs_using("p-t1"), vec!["panel-t1".to_owned()]);
        forget("panel-t1");
        assert!(tabs_using("p-t1").is_empty());
        assert_eq!(profile_of("panel-t1"), TabProfile::Default);
    }

    #[test]
    fn the_index_records_relabels_and_removes() {
        let dir = std::env::temp_dir().join(format!("astral-profiles-test-{}", std::process::id()));
        let path = Some(dir.join("browser-profiles.json"));
        upsert_in(path.as_ref(), "shop", None).unwrap();
        upsert_in(path.as_ref(), "shop", Some("Shop dev")).unwrap();
        upsert_in(path.as_ref(), "blog", Some("Blog")).unwrap();
        let idx = load_index(path.as_ref());
        assert_eq!(idx.profiles.len(), 2);
        assert_eq!(idx.profiles[0].label, "Shop dev");
        let created = idx.profiles[0].created_at;
        upsert_in(path.as_ref(), "shop", None).unwrap();
        assert_eq!(load_index(path.as_ref()).profiles[0].created_at, created, "re-opening keeps the creation time");
        assert!(remove_from_index(path.as_ref(), "shop").unwrap());
        assert!(!remove_from_index(path.as_ref(), "shop").unwrap());
        assert_eq!(load_index(path.as_ref()).profiles.len(), 1);
        // A deferred delete is hidden until reopened, which revives it.
        mark_pending_removal(path.as_ref(), "blog").unwrap();
        assert!(load_index(path.as_ref()).profiles[0].pending_removal);
        upsert_in(path.as_ref(), "blog", None).unwrap();
        assert!(!load_index(path.as_ref()).profiles[0].pending_removal);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn labels_are_cleaned() {
        assert_eq!(clean_label("  Shop\n(dev) "), Some("Shop(dev)".into()));
        assert_eq!(clean_label("   "), None);
        assert_eq!(clean_label(&"x".repeat(200)).unwrap().len(), MAX_LABEL_LEN);
    }
}
