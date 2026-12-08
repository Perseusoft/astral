//! Ad and tracker blocking in browser panels (#19, phase P1: macOS).
//!
//! EasyList and EasyPrivacy are downloaded at run time (`lists`), converted to
//! WebKit content rules (`convert`, Brave's `adblock` crate), compiled into a
//! `WKContentRuleListStore` and put on each panel's user content controller
//! (`mac`). A persisted global switch and per-site exceptions (`settings`) decide,
//! per tab and live, whether those lists are on it.
//!
//! * A **global** change adds or removes the lists on every tab and applies to
//!   the *next* document each tab loads; nothing reloads.
//! * A **site** change does the same for the tabs on that site and reloads them,
//!   unless the page shown is a one-shot URL (an OAuth or SAML callback). A reload
//!   cannot tell a page that came from a POST: reloading one re-submits it.
//! * A tab that navigates to a site with another state is brought in line when the
//!   new page commits. WebKit does not apply a list change to the document that is
//!   already loading (measured in `examples/adblock_e2e.rs`), so: going to a site
//!   where blocking is **on**, the lists are put on the tab and that first page is
//!   not blocked (the next document is); going to a site where it is **off**, the
//!   tab reloads once so the page is not left broken, unless the page is exempt, the
//!   URL looks one-shot, or the tab reloaded in the last 10 s. Never reloading on
//!   the way in is what keeps a `localhost` to single-sign-on hop (a callback whose
//!   code works once) from being repeated.
//! * A new tab whose first page will be blocked is created on `about:blank`, gets
//!   the lists, and only then navigates, so even its first request is covered.
//! * Streaming webviews are not tracked here at all: only tabs opened through
//!   `commands::browser::browser_tab_open` are (`tab_created`).
//!
//! Linux and Windows compile this module and do nothing (`Status::supported` is
//! false); not verified on Windows.

mod domain;
mod lists;
pub mod settings;

#[cfg(target_os = "macos")]
mod convert;
#[cfg(target_os = "macos")]
mod mac;
#[cfg(target_os = "macos")]
mod pipeline;

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard, OnceLock, PoisonError};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use self::lists::{list_path, Meta, CATALOGUE};
use self::settings::{Level, SetBy, Settings, Store};

#[cfg(debug_assertions)]
pub use self::domain::examples_block_loopback;
pub use self::domain::{host_of, is_exempt, site_key};

/// The event the frontend listens to: `{ tabId?: string, enabled: boolean }`.
/// With a `tabId`, that tab's effective state changed; without, the global switch did.
pub const EVENT_STATE: &str = "adblock:state";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct StatePayload {
    #[serde(skip_serializing_if = "Option::is_none")]
    tab_id: Option<String>,
    enabled: bool,
}

/// One filter list as the settings card shows it.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ListStatus {
    pub id: String,
    pub name: String,
    pub url: String,
    /// When the copy on disk was downloaded (unix milliseconds); null if never.
    pub updated_at: Option<u64>,
    pub rule_count: usize,
    /// `missing` (not downloaded yet), `updating`, `ready`, `failed` or `unsupported`.
    pub state: &'static str,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// The global switch.
    pub enabled: bool,
    /// False on platforms where blocking is not built yet (Linux and Windows in P1).
    pub supported: bool,
    pub lists: Vec<ListStatus>,
    /// The lists are compiled and tabs can get them.
    pub ready: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// What the shield shows for one page.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SiteState {
    /// The site's key: its registrable domain.
    pub host: String,
    pub enabled: bool,
    pub set_by: SetBy,
    /// This page is never blocked (this machine, `*.local`); `enabled` is false.
    pub exempt: bool,
}

/// The state of a page: exemption first, then the settings.
#[must_use]
pub fn site_state_for(settings: &Settings, host: &str) -> Option<SiteState> {
    let key = site_key(host)?;
    if is_exempt(host) {
        return Some(SiteState { host: key, enabled: false, set_by: SetBy::Global, exempt: true });
    }
    let eff = settings.effective(Some(&key));
    Some(SiteState { host: key, enabled: eff.enabled, set_by: eff.set_by, exempt: false })
}

/// Whether blocking is on for a tab showing `url` (no web page: the global switch).
fn tab_enabled(settings: &Settings, url: Option<&str>) -> bool {
    match url.and_then(host_of) {
        Some(host) => site_state_for(settings, &host).is_some_and(|s| s.enabled),
        None => settings.enabled,
    }
}

struct Tab {
    label: String,
    url: Option<String>,
    /// Whether the lists are on the webview right now.
    applied: bool,
    /// The lists generation (`Runtime::generation`) the webview got, when `applied`.
    generation: u64,
    /// When this tab last reloaded because a page committed on a site with blocking off.
    last_reload: Option<Instant>,
}

/// A tab reloads at most this often because its page committed on a site where
/// blocking is off.
const COMMIT_RELOAD_EVERY: Duration = Duration::from_secs(10);

/// Query or fragment names that mark a URL as good for one use only: an OAuth or SAML
/// callback, a ticket. Reloading such a page spends the code a second time.
const ONE_SHOT_PARAMS: [&str; 10] = ["code", "state", "id_token", "access_token", "refresh_token", "samlresponse", "token", "ticket", "assertion", "session_state"];

/// Whether `url` carries a one-shot parameter in its query or fragment.
fn is_one_shot_url(url: &str) -> bool {
    let Ok(parsed) = url::Url::parse(url.trim()) else { return false };
    let fragment_pairs = parsed.fragment().map(|f| url::form_urlencoded::parse(f.split_once('?').map_or(f, |(_, q)| q).as_bytes()).into_owned().collect::<Vec<_>>()).unwrap_or_default();
    parsed.query_pairs().into_owned().chain(fragment_pairs).any(|(k, _)| ONE_SHOT_PARAMS.contains(&k.to_ascii_lowercase().as_str()))
}

fn exempt_url(url: &str) -> bool {
    host_of(url).is_some_and(|h| is_exempt(&h))
}

/// Whether a tab whose page just committed on a site where blocking is off should
/// reload to drop the lists it had (it was on, and is now off).
fn commit_reload_allowed(was_applied: bool, shown_now: bool, previous: Option<&str>, url: &str, last_reload: Option<Instant>, now: Instant) -> bool {
    let rested = match last_reload {
        Some(t) => now.duration_since(t) >= COMMIT_RELOAD_EVERY,
        None => true,
    };
    was_applied && !shown_now && !previous.is_some_and(exempt_url) && !exempt_url(url) && !is_one_shot_url(url) && rested
}

/// Why a tab is being brought in line.
enum Reload {
    /// Only put the right lists on; the next document benefits.
    Never,
    /// The site's switch moved (the shield): reload if the state changed.
    Site,
    /// The main frame committed a page; `previous` is the address it came from.
    Commit { previous: Option<String> },
}

pub(crate) struct Runtime {
    store: Store,
    /// `<data>/astral/adblock`.
    dir: PathBuf,
    meta: Mutex<Meta>,
    tabs: Mutex<HashMap<String, Tab>>,
    ready: AtomicBool,
    /// Bumped each time a new set of lists becomes the one tabs get.
    generation: AtomicU64,
    updating: AtomicBool,
    /// Why the last compile failed, if it did.
    compile_error: Mutex<Option<String>>,
    /// Hash of the list set currently compiled.
    compiled: Mutex<Option<String>>,
    #[cfg(target_os = "macos")]
    pipeline: tokio::sync::Mutex<()>,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

static RUNTIME: OnceLock<Runtime> = OnceLock::new();

pub(crate) fn runtime() -> Option<&'static Runtime> {
    RUNTIME.get()
}

/// Debug builds, `examples/` only: load these local list files instead of
/// downloading, so an end-to-end run needs no network. Call before `init`.
#[cfg(debug_assertions)]
pub fn examples_use_local_lists(paths: Vec<PathBuf>) {
    let _ = LOCAL_LISTS.set(paths);
}

#[cfg(debug_assertions)]
static LOCAL_LISTS: OnceLock<Vec<PathBuf>> = OnceLock::new();

#[cfg(debug_assertions)]
pub(crate) fn local_lists() -> Option<&'static Vec<PathBuf>> {
    LOCAL_LISTS.get()
}

/// Start the blocker: load the settings, and (macOS) the lists on disk, then keep
/// them fresh. Safe to call once; a second call does nothing.
pub fn init(app: &AppHandle) {
    let Some(base) = dirs::data_dir().map(|d| d.join("astral")) else {
        tracing::warn!("adblock: no data directory, the ad blocker is off");
        return;
    };
    let rt = Runtime {
        store: Store::open(Some(base.join("adblock-settings.json"))),
        dir: base.join("adblock"),
        meta: Mutex::new(Meta::load(&base.join("adblock"))),
        tabs: Mutex::new(HashMap::new()),
        ready: AtomicBool::new(false),
        generation: AtomicU64::new(0),
        updating: AtomicBool::new(false),
        compile_error: Mutex::new(None),
        compiled: Mutex::new(None),
        #[cfg(target_os = "macos")]
        pipeline: tokio::sync::Mutex::new(()),
    };
    if RUNTIME.set(rt).is_err() {
        return;
    }
    #[cfg(target_os = "macos")]
    {
        let app = app.clone();
        tauri::async_runtime::spawn(pipeline::run(app));
    }
    #[cfg(not(target_os = "macos"))]
    let _ = app;
}

fn rt() -> Result<&'static Runtime, String> {
    runtime().ok_or_else(|| "the ad blocker did not start".to_owned())
}

// ── Status ───────────────────────────────────────────────────────────────────

#[must_use]
pub fn status() -> Status {
    let Some(rt) = runtime() else {
        return Status { enabled: true, supported: false, lists: Vec::new(), ready: false, error: Some("the ad blocker did not start".into()) };
    };
    let supported = cfg!(target_os = "macos");
    let settings = rt.store.snapshot();
    let meta = lock(&rt.meta).clone();
    let updating = rt.updating.load(Ordering::SeqCst);
    let mut error = lock(&rt.compile_error).clone();
    let lists: Vec<ListStatus> = list_entries(rt)
        .into_iter()
        .map(|(id, name, url)| {
            let m = meta.lists.get(&id).cloned().unwrap_or_default();
            let has_copy = m.updated_at.is_some() && (is_local_id(&id) || list_path(&rt.dir, &id).exists());
            if error.is_none() {
                error = m.error.as_ref().map(|e| format!("{name}: {e}"));
            }
            let state = if !supported {
                "unsupported"
            } else if updating {
                "updating"
            } else if has_copy {
                "ready"
            } else if m.error.is_some() {
                "failed"
            } else {
                "missing"
            };
            ListStatus { id, name, url, updated_at: m.updated_at.map(|s| s * 1000), rule_count: m.rule_count, state }
        })
        .collect();
    if !supported {
        error = Some("ad blocking is not available on this platform yet".into());
    }
    Status { enabled: settings.enabled, supported, lists, ready: rt.ready.load(Ordering::SeqCst), error }
}

fn is_local_id(id: &str) -> bool {
    id.starts_with("local-")
}

/// `(id, name, url)` of each list: the catalogue, or the local files a debug example loaded.
fn list_entries(_rt: &Runtime) -> Vec<(String, String, String)> {
    #[cfg(debug_assertions)]
    if let Some(paths) = local_lists() {
        return paths.iter().enumerate().map(|(i, p)| (format!("local-{i}"), format!("Local list {i}"), p.display().to_string())).collect();
    }
    CATALOGUE.iter().map(|d| (d.id.to_owned(), d.name.to_owned(), d.url.to_owned())).collect()
}

// ── Settings ─────────────────────────────────────────────────────────────────

pub fn set_enabled(app: &AppHandle, enabled: bool) -> Result<Status, String> {
    let rt = rt()?;
    rt.store.update(|s| s.enabled = enabled)?;
    sync_all(app);
    emit(app, None, enabled);
    Ok(status())
}

pub fn site_state(url: &str) -> Result<SiteState, String> {
    let host = host_of(url).ok_or_else(|| "this is not a web page".to_owned())?;
    let settings = runtime().map_or_else(Settings::default, |r| r.store.snapshot());
    site_state_for(&settings, &host).ok_or_else(|| "this page has no usable address".to_owned())
}

pub fn set_site(app: &AppHandle, host: &str, state: &str) -> Result<SiteState, String> {
    let rt = rt()?;
    let level = Level::parse(state)?;
    let key = site_key(host).ok_or_else(|| "that is not a site address".to_owned())?;
    if is_exempt(&key) {
        return Err(format!("{key} is never blocked, so it has no setting"));
    }
    rt.store.update(|s| s.set_site(&key, level))?;
    let affected: Vec<String> = lock(&rt.tabs).iter().filter(|(_, t)| t.url.as_deref().and_then(host_of).and_then(|h| site_key(&h)).as_deref() == Some(key.as_str())).map(|(id, _)| id.clone()).collect();
    for tab in affected {
        sync_tab(app, &tab, &Reload::Site);
    }
    site_state_for(&rt.store.snapshot(), &key).ok_or_else(|| "that is not a site address".to_owned())
}

pub async fn refresh_lists(app: &AppHandle) -> Result<Status, String> {
    rt()?;
    #[cfg(target_os = "macos")]
    pipeline::refresh(app, true).await?;
    #[cfg(not(target_os = "macos"))]
    let _ = app;
    Ok(status())
}

// ── Tabs ─────────────────────────────────────────────────────────────────────

/// Whether a tab about to open on `url` will have the lists from its first request:
/// blocking is on for that page and the lists are compiled. The caller then creates
/// the webview on `about:blank` and navigates after [`tab_created`] has put the lists on.
#[must_use]
pub(crate) fn will_block_first_load(url: &str) -> bool {
    let Some(rt) = runtime() else { return false };
    cfg!(target_os = "macos") && rt.ready.load(Ordering::SeqCst) && host_of(url).is_some() && tab_enabled(&rt.store.snapshot(), Some(url))
}

/// A browser panel was created (`browser_tab_open`). Streaming webviews never call this.
/// The lists are queued onto the webview before this returns.
pub(crate) fn tab_created(app: &AppHandle, tab_id: &str, label: &str, url: &str) {
    let Some(rt) = runtime() else { return };
    lock(&rt.tabs).insert(tab_id.to_owned(), Tab { label: label.to_owned(), url: Some(url.to_owned()), applied: false, generation: 0, last_reload: None });
    sync_tab(app, tab_id, &Reload::Never);
}

/// Wait until everything queued for `webview` on the main thread so far (the lists
/// [`tab_created`] put on it) has run.
pub(crate) async fn settled(webview: &tauri::Webview) {
    let (tx, rx) = tokio::sync::oneshot::channel();
    if webview.with_webview(move |_| { let _ = tx.send(()); }).is_ok() {
        let _ = tokio::time::timeout(Duration::from_secs(5), rx).await;
    }
}

/// A tab was closed.
pub(crate) fn tab_closed(tab_id: &str) {
    if let Some(rt) = runtime() {
        lock(&rt.tabs).remove(tab_id);
    }
}

/// A tab's main frame committed `url`.
pub(crate) fn page_committed(app: &AppHandle, tab_id: &str, url: &str) {
    let Some(rt) = runtime() else { return };
    // The blank page a new tab starts on says nothing about its site.
    if url == "about:blank" {
        return;
    }
    let previous = match lock(&rt.tabs).get_mut(tab_id) {
        Some(tab) => tab.url.replace(url.to_owned()),
        None => return,
    };
    sync_tab(app, tab_id, &Reload::Commit { previous });
}

/// Bring one tab's webview in line with its effective state and the current lists.
/// Reloads it only when `mode` allows and its state changed.
fn sync_tab(app: &AppHandle, tab_id: &str, mode: &Reload) {
    let Some(rt) = runtime() else { return };
    let settings = rt.store.snapshot();
    let ready = rt.ready.load(Ordering::SeqCst);
    let generation = rt.generation.load(Ordering::SeqCst);
    let (label, want, shown, changed, reload) = {
        let mut tabs = lock(&rt.tabs);
        let Some(tab) = tabs.get_mut(tab_id) else { return };
        let shown = tab_enabled(&settings, tab.url.as_deref());
        let want = shown && ready;
        let changed = want != tab.applied;
        // The tab has lists, but not the ones tabs get now.
        let stale = want && tab.applied && tab.generation != generation;
        if !changed && !stale {
            return;
        }
        let url = tab.url.clone().unwrap_or_default();
        let reload = changed
            && match mode {
                Reload::Never => false,
                Reload::Site => !is_one_shot_url(&url),
                Reload::Commit { previous } => commit_reload_allowed(tab.applied, shown, previous.as_deref(), &url, tab.last_reload, Instant::now()),
            };
        if reload && matches!(mode, Reload::Commit { .. }) {
            tab.last_reload = Some(Instant::now());
        }
        tab.applied = want;
        if want {
            tab.generation = generation;
        }
        (tab.label.clone(), want, shown, changed, reload)
    };
    let Some(webview) = app.get_webview(&label) else {
        lock(&rt.tabs).remove(tab_id);
        return;
    };
    #[cfg(target_os = "macos")]
    if let Err(e) = mac::apply(&webview, want) {
        tracing::warn!("adblock: could not update tab {tab_id}: {e}");
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (&webview, want);
    if reload && cfg!(target_os = "macos") {
        let _ = webview.reload();
    }
    if changed {
        emit(app, Some(tab_id.to_owned()), shown);
    }
}

/// Re-evaluate every tab (the lists became ready or changed, or the global switch moved).
/// Nothing reloads: the new state applies to each tab's next document.
pub(crate) fn sync_all(app: &AppHandle) {
    let Some(rt) = runtime() else { return };
    let ids: Vec<String> = lock(&rt.tabs).keys().cloned().collect();
    for id in ids {
        sync_tab(app, &id, &Reload::Never);
    }
}

fn emit(app: &AppHandle, tab_id: Option<String>, enabled: bool) {
    let _ = app.emit(EVENT_STATE, StatePayload { tab_id, enabled });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_site_off_overrides_the_global_switch_and_says_who_decided() {
        let mut s = Settings::default();
        s.set_site("example.com", Level::Off);
        let st = site_state_for(&s, "www.example.com").unwrap();
        assert_eq!(st, SiteState { host: "example.com".into(), enabled: false, set_by: SetBy::Site, exempt: false });
        let other = site_state_for(&s, "news.org").unwrap();
        assert_eq!((other.enabled, other.set_by), (true, SetBy::Global));
    }

    #[test]
    fn an_exempt_page_is_never_blocked_whatever_the_settings_say() {
        let mut s = Settings::default();
        s.set_site("printer.local", Level::On);
        for host in ["localhost", "127.0.0.1", "printer.local"] {
            let st = site_state_for(&s, host).unwrap();
            assert!(st.exempt && !st.enabled, "{host}: {st:?}");
        }
        assert!(!tab_enabled(&s, Some("http://localhost:3000/")));
    }

    #[test]
    fn a_tab_with_no_web_page_follows_the_global_switch() {
        let mut s = Settings::default();
        assert!(tab_enabled(&s, Some("about:blank")));
        assert!(tab_enabled(&s, None));
        s.enabled = false;
        assert!(!tab_enabled(&s, Some("about:blank")));
        assert!(!tab_enabled(&s, Some("https://example.com/")));
        s.set_site("example.com", Level::On);
        assert!(tab_enabled(&s, Some("https://www.example.com/")));
    }

    #[test]
    fn the_state_event_omits_the_tab_id_for_a_global_change() {
        let global = serde_json::to_value(StatePayload { tab_id: None, enabled: true }).unwrap();
        assert_eq!(global, serde_json::json!({"enabled": true}));
        let tab = serde_json::to_value(StatePayload { tab_id: Some("t1".into()), enabled: false }).unwrap();
        assert_eq!(tab, serde_json::json!({"tabId": "t1", "enabled": false}));
    }

    #[test]
    fn a_url_with_a_one_use_parameter_is_one_shot() {
        for url in [
            "https://app.example/callback?code=abc&state=xyz",
            "https://app.example/cb?STATE=1",
            "https://app.example/cb#id_token=eyJ&x=1",
            "https://app.example/cb#/path?access_token=t",
            "https://idp.example/acs?SAMLResponse=PHN",
            "https://app.example/verify?token=1",
        ] {
            assert!(is_one_shot_url(url), "{url}");
        }
        for url in ["https://example.com/", "https://example.com/search?q=code", "https://example.com/a#section", "about:blank", "not a url"] {
            assert!(!is_one_shot_url(url), "{url}");
        }
    }

    #[test]
    fn a_commit_reloads_only_to_unbreak_a_page_that_is_neither_exempt_nor_one_shot() {
        let now = Instant::now();
        let long_ago = now.checked_sub(Duration::from_secs(60));
        let url = "https://news.example/story";
        let prev = Some("https://other.example/");
        assert!(commit_reload_allowed(true, false, prev, url, None, now), "lists on, page off: unbreak");
        assert!(!commit_reload_allowed(false, true, prev, url, None, now), "never reload when turning blocking on");
        assert!(!commit_reload_allowed(false, false, prev, url, None, now), "nothing was applied, nothing to drop");
        assert!(!commit_reload_allowed(true, false, prev, "http://localhost:3000/callback", None, now), "an exempt destination");
        assert!(!commit_reload_allowed(true, false, Some("http://localhost:3000/"), url, None, now), "an exempt source");
        assert!(!commit_reload_allowed(true, false, prev, "https://news.example/cb?code=1", None, now), "a one-shot URL");
        assert!(!commit_reload_allowed(true, false, prev, url, Some(now), now), "one reload per 10 s");
        assert!(commit_reload_allowed(true, false, prev, url, long_ago, now), "rested");
    }
}
