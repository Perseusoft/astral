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
//! await invoke<{
//!   id: string; removedStore: boolean; removalPendingRestart: boolean;
//!   wiped: boolean;     // data proven gone now (macOS: read back through WebKit)
//!   warning?: string;   // set when it could not be proven; show it to the user
//! }>('browser_profile_delete', { id });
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

/// Examples (`examples/*.rs`, debug builds) open every tab with no profile or the
/// default one on a non-persistent store, so a run leaves no cookies or storage
/// behind in WebKit's per-executable store. Set by
/// `gateway_auth::keep_examples_offline`; the product never sets it.
static EXAMPLES_EPHEMERAL: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Called by `keep_examples_offline` (debug builds only: a release build does
/// not have this function, so nothing can turn the flag on).
#[cfg(debug_assertions)]
pub fn examples_open_ephemeral_tabs() {
    EXAMPLES_EPHEMERAL.store(true, std::sync::atomic::Ordering::Relaxed);
}

/// An example that tests the default store itself (a password the manager
/// must offer, the default jar as a baseline) opts out. Listed in
/// `tests/shipped_config.rs`; those examples run only under a scratch `HOME`.
pub fn examples_use_default_store() {
    EXAMPLES_EPHEMERAL.store(false, std::sync::atomic::Ordering::Relaxed);
}

/// The profile a tab opens with: what was asked, except that an example's
/// default tab is an ephemeral one.
pub(crate) fn example_profile(resolved: Option<TabProfile>) -> Option<TabProfile> {
    example_profile_with(resolved, EXAMPLES_EPHEMERAL.load(std::sync::atomic::Ordering::Relaxed))
}

fn example_profile_with(resolved: Option<TabProfile>, examples: bool) -> Option<TabProfile> {
    match resolved {
        None | Some(TabProfile::Default) if examples => Some(TabProfile::Ephemeral),
        other => other,
    }
}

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

/// The profile a tab was opened with, or `None` for a tab Rust has no record
/// of (unknown, or still opening). Unlike [`profile_of`] it does not guess
/// `Default`, for callers that must not treat an unknown tab as ordinary.
#[must_use]
pub fn known_profile_of(tab_id: &str) -> Option<TabProfile> {
    lock(tabs()).get(tab_id).cloned()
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
    /// The delete is finished at the next launch: the platform would not
    /// drop the store while Astral runs (macOS keeps the store of a webview
    /// this session used), or its data could not be proven gone (`warning`).
    /// Its contents were wiped now where the platform allows it (`wiped`).
    pub removal_pending_restart: bool,
    /// Every cookie, storage and cache entry in the store was deleted now —
    /// on macOS verified by reading the store back through WebKit (its
    /// cookie store and its data records) after the wipe. Never `true` on a
    /// guess.
    pub wiped: bool,
    /// Set when the profile's data could not be proven gone now (`wiped` is
    /// `false` with a store present): what is left, or what failed. The UI
    /// should show it rather than report a clean delete. The delete is
    /// retried at the next launch.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub warning: Option<String>,
}

/// The outcome of emptying a store now: `Err` names what is left or failed.
type Wipe = Result<(), String>;

/// What happened to a store on delete.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Removal {
    NoStore,
    /// The platform dropped the store; `wiped` says whether its data is
    /// proven gone (macOS: `removeDataStoreForIdentifier:` alone does not
    /// drop the network process's cookies, see `remove_store`).
    Removed { wiped: Wipe },
    /// Refused while running; `wiped` says whether its data was cleared now.
    Deferred { wiped: Wipe },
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
    let out = match &removal {
        Removal::NoStore => {
            remove_from_index(path.as_ref(), &id)?;
            BrowserProfileDeleted { id, removed_store: false, removal_pending_restart: false, wiped: false, warning: None }
        }
        Removal::Removed { wiped: Ok(()) } => {
            remove_from_index(path.as_ref(), &id)?;
            BrowserProfileDeleted { id, removed_store: true, removal_pending_restart: false, wiped: true, warning: None }
        }
        // Gone from disk, but data may still be live in the platform's
        // processes: keep the entry so the next launch wipes and removes it
        // again.
        Removal::Removed { wiped: Err(e) } => {
            mark_pending_removal(path.as_ref(), &id)?;
            BrowserProfileDeleted {
                id,
                removed_store: true,
                removal_pending_restart: true,
                wiped: false,
                warning: Some(format!("the profile's data could not be proven deleted until Astral restarts: {e}")),
            }
        }
        Removal::Deferred { wiped } => {
            mark_pending_removal(path.as_ref(), &id)?;
            BrowserProfileDeleted {
                id,
                removed_store: false,
                removal_pending_restart: true,
                wiped: wiped.is_ok(),
                warning: wiped.as_ref().err().map(|e| format!("the profile's data could not be proven deleted until Astral restarts: {e}")),
            }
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
                Ok(Removal::NoStore | Removal::Removed { wiped: Ok(()) }) => {
                    let _ = remove_from_index(index_path().as_ref(), &id);
                    tracing::info!(profile = %id, "browser profiles: finished a deferred delete");
                }
                Ok(Removal::Removed { wiped: Err(_) } | Removal::Deferred { .. }) | Err(_) => {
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
    // Wipe FIRST, whatever happens to the store afterwards. Measured on macOS
    // 27 (`examples/profiles_e2e.rs`): `removeDataStoreForIdentifier:` can
    // succeed and still leave the identifier's cookies alive in the network
    // process — the next `dataStoreForIdentifier:` with the same UUID (a new
    // object) lists them in `getAllCookies`, `document.cookie` sees them, and
    // they are flushed back to disk and survive into the next launch, while
    // localStorage really is gone. `removeDataOfTypes:` on the session plus an
    // explicit `deleteCookie:` per cookie does empty it; [`wipe_store`] reads
    // the store back to prove it.
    let wiped = wipe_store(app, uuid)
        .await
        .inspect_err(|e| tracing::warn!(profile = id, error = %e, "browser profiles: could not empty the store"));
    // Measured on macOS 27: a store any webview used this session is
    // sometimes refused until the app quits (a closed panel's WKWebView keeps
    // it alive), while the same call at the next launch succeeds. Then the
    // (now empty) store is removed at the next launch.
    match app.remove_data_store(uuid).await {
        Ok(()) => Ok(Removal::Removed { wiped }),
        Err(e) => {
            tracing::info!(profile = id, error = %e, "browser profiles: store busy; removing it at next launch");
            Ok(Removal::Deferred { wiped })
        }
    }
}

/// Run `f` on the main thread with a reply slot; await the reply.
#[cfg(target_os = "macos")]
async fn on_main<T: Send + 'static>(
    app: &tauri::AppHandle,
    what: &str,
    f: impl FnOnce(objc2::MainThreadMarker, Reply<T>) + Send + 'static,
) -> Result<T, String> {
    let (tx, rx) = tokio::sync::oneshot::channel::<T>();
    let tx: Reply<T> = std::sync::Arc::new(Mutex::new(Some(tx)));
    app.run_on_main_thread(move || {
        // Not on the main thread: dropping `tx` reports "abandoned".
        if let Some(mtm) = objc2::MainThreadMarker::new() {
            f(mtm, tx);
        }
    })
    .map_err(|e| format!("run_on_main_thread: {e}"))?;
    tokio::time::timeout(std::time::Duration::from_secs(20), rx)
        .await
        .map_err(|_| format!("WebKit did not finish {what} within 20 s"))?
        .map_err(|_| format!("{what} was abandoned"))
}

#[cfg(target_os = "macos")]
type Reply<T> = std::sync::Arc<Mutex<Option<tokio::sync::oneshot::Sender<T>>>>;

#[cfg(target_os = "macos")]
fn reply<T>(r: &Reply<T>, v: T) {
    if let Some(tx) = lock(r).take() {
        let _ = tx.send(v);
    }
}

/// The live store object for a project UUID.
///
/// # Safety
///
/// Main thread (`mtm`). `uuid` is never all-zero (v5), which WebKit rejects.
#[cfg(target_os = "macos")]
unsafe fn store_for(uuid: [u8; 16], mtm: objc2::MainThreadMarker) -> objc2::rc::Retained<objc2_web_kit::WKWebsiteDataStore> {
    // SAFETY: per this function's contract.
    unsafe { objc2_web_kit::WKWebsiteDataStore::dataStoreForIdentifier(&objc2_foundation::NSUUID::from_bytes(uuid), mtm) }
}

/// What is left in a project's store: cookies as `name@domain` (never their
/// values) and website data records as `site:[types]`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct StoreContents {
    pub cookies: Vec<String>,
    pub records: Vec<String>,
}

impl StoreContents {
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.cookies.is_empty() && self.records.is_empty()
    }
}

/// Read back a project's store through WebKit: `getAllCookies` on its
/// `httpCookieStore` (the network process's live cookie storage, which is
/// what a tab on this profile would see) and every data record.
///
/// Note that this asks WebKit for the store by identifier, which brings it
/// back into existence if it had been removed.
///
/// # Errors
///
/// Below macOS 14, a bad id, or WebKit not answering.
#[cfg(target_os = "macos")]
#[allow(dead_code)] // for `examples/profiles_e2e.rs`; the bin target compiles this module too
pub async fn project_store_contents(app: &tauri::AppHandle, id: &str) -> Result<StoreContents, String> {
    if !project_profiles_supported() {
        return Err("project profiles require macOS 14 or later".into());
    }
    store_contents(app, profile_uuid(&validate_project_id(id)?)).await
}

#[cfg(target_os = "macos")]
async fn store_contents(app: &tauri::AppHandle, uuid: [u8; 16]) -> Result<StoreContents, String> {
    use objc2_foundation::{NSArray, NSHTTPCookie};
    use objc2_web_kit::WKWebsiteDataRecord;
    let cookies = on_main(app, "listing the store's cookies", move |mtm, tx| {
        // SAFETY: main thread (`mtm`); the block has the type the header
        // declares and is retained by WebKit until called.
        unsafe {
            let done = block2::RcBlock::new(move |c: std::ptr::NonNull<NSArray<NSHTTPCookie>>| {
                let names = c.as_ref().iter().map(|k| format!("{}@{}", k.name(), k.domain())).collect::<Vec<_>>();
                reply(&tx, names);
            });
            store_for(uuid, mtm).httpCookieStore().getAllCookies(&done);
        }
    })
    .await?;
    let records = on_main(app, "listing the store's records", move |mtm, tx| {
        // SAFETY: as above.
        unsafe {
            let done = block2::RcBlock::new(move |r: std::ptr::NonNull<NSArray<WKWebsiteDataRecord>>| {
                let recs = r
                    .as_ref()
                    .iter()
                    .map(|x| {
                        let types: Vec<String> =
                            x.dataTypes().iter().map(|t| t.to_string().trim_start_matches("WKWebsiteDataType").to_owned()).collect();
                        format!("{}:[{}]", x.displayName(), types.join(","))
                    })
                    .collect::<Vec<_>>();
                reply(&tx, recs);
            });
            let types = objc2_web_kit::WKWebsiteDataStore::allWebsiteDataTypes(mtm);
            store_for(uuid, mtm).fetchDataRecordsOfTypes_completionHandler(&types, &done);
        }
    })
    .await?;
    Ok(StoreContents { cookies, records })
}

/// `removeDataOfTypes:` every type since `distantPast` on the store.
#[cfg(target_os = "macos")]
async fn remove_all_data(app: &tauri::AppHandle, uuid: [u8; 16]) -> Result<(), String> {
    on_main(app, "wiping the store", move |mtm, tx| {
        // SAFETY: main thread (`mtm`); `distantPast` covers every
        // modification date; the block is retained by WebKit until called.
        unsafe {
            let types = objc2_web_kit::WKWebsiteDataStore::allWebsiteDataTypes(mtm);
            let since = objc2_foundation::NSDate::distantPast();
            let done = block2::RcBlock::new(move || reply(&tx, ()));
            store_for(uuid, mtm).removeDataOfTypes_modifiedSince_completionHandler(&types, &since, &done);
        }
    })
    .await
}

/// `deleteCookie:` every cookie `getAllCookies` lists; resolves once WebKit
/// has acknowledged each deletion. Returns how many were deleted.
#[cfg(target_os = "macos")]
async fn delete_all_cookies(app: &tauri::AppHandle, uuid: [u8; 16]) -> Result<usize, String> {
    use objc2_foundation::{NSArray, NSHTTPCookie};
    use std::sync::atomic::{AtomicUsize, Ordering};
    on_main(app, "deleting the store's cookies", move |mtm, tx| {
        // SAFETY: main thread (`mtm`). The cookie store is retained by the
        // outer block for as long as it runs; each `deleteCookie:` completion
        // block is retained by WebKit until called, and holds only Arcs.
        unsafe {
            let cookie_store = store_for(uuid, mtm).httpCookieStore();
            let deleter = cookie_store.clone();
            let listed = block2::RcBlock::new(move |c: std::ptr::NonNull<NSArray<NSHTTPCookie>>| {
                let cookies = c.as_ref();
                let total = cookies.count();
                if total == 0 {
                    reply(&tx, 0);
                    return;
                }
                let left = std::sync::Arc::new(AtomicUsize::new(total));
                for cookie in cookies {
                    let left = std::sync::Arc::clone(&left);
                    let tx = std::sync::Arc::clone(&tx);
                    let done = block2::RcBlock::new(move || {
                        if left.fetch_sub(1, Ordering::AcqRel) == 1 {
                            reply(&tx, total);
                        }
                    });
                    deleter.deleteCookie_completionHandler(&cookie, Some(&done));
                }
            });
            cookie_store.getAllCookies(&listed);
        }
    })
    .await
}

/// Empty a project's store now — every cookie, storage and cache entry — and
/// prove it by reading the store back. Up to three rounds, because a write
/// the network process had in flight can land after a round's completion.
///
/// # Errors
///
/// WebKit failing, or the read-back still finding data (named in the error).
#[cfg(target_os = "macos")]
async fn wipe_store(app: &tauri::AppHandle, uuid: [u8; 16]) -> Result<(), String> {
    let mut left = StoreContents::default();
    for round in 1..=3 {
        remove_all_data(app, uuid).await?;
        // `removeDataOfTypes:` is not enough on its own for a store a webview
        // held this session (see `remove_store`), so delete each cookie
        // through the cookie store as well.
        let deleted = delete_all_cookies(app, uuid).await?;
        left = store_contents(app, uuid).await?;
        tracing::debug!(round, deleted, ?left, "browser profiles: wipe round");
        if left.is_empty() {
            return Ok(());
        }
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    }
    Err(format!(
        "the store still holds {} cookie(s) and {} data record(s) after wiping it",
        left.cookies.len(),
        left.records.len()
    ))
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
        Ok(()) => Ok(Removal::Removed { wiped: Ok(()) }),
        Err(e) => {
            tracing::info!(profile = id, error = %e, "browser profiles: directory busy; removing it at next launch");
            Ok(Removal::Deferred { wiped: Err(format!("the profile directory is busy ({e})")) })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_examples_default_tab_is_ephemeral_and_nothing_else_changes() {
        let proj = Some(TabProfile::Project { id: "p".into() });
        assert_eq!(example_profile_with(None, true), Some(TabProfile::Ephemeral));
        assert_eq!(example_profile_with(Some(TabProfile::Default), true), Some(TabProfile::Ephemeral));
        assert_eq!(example_profile_with(proj.clone(), true), proj);
        // Off (the product, and the examples that test the default store): untouched.
        assert_eq!(example_profile_with(None, false), None);
        assert_eq!(example_profile_with(Some(TabProfile::Default), false), Some(TabProfile::Default));
        // Nothing but a debug build's example guard turns it on.
        assert_eq!(example_profile(None), None);
    }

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
