//! Clear a tab's site data, and hard-reload it.
//!
//! ## Contract for the frontend (main window only)
//!
//! ```ts
//! type SiteDataKind = 'cookies' | 'localStorage' | 'sessionStorage' | 'indexedDB' | 'cache' | 'serviceWorkers' | 'all';
//! interface ClearSiteDataResult {
//!   host: string;         // the tab's current host
//!   cleared: string[];    // the WebKit data records removed (registrable domains, e.g. "example.com")
//!   kinds: SiteDataKind[];
//!   reloaded: boolean;
//! }
//! await invoke<ClearSiteDataResult>('browser_tab_clear_site_data', { tabId, kinds?, reload? });  // kinds default ['all'], reload default false
//! await invoke('browser_tab_hard_reload', { tabId });
//! ```
//!
//! ## Scope of a clear: the registrable domain
//!
//! WebKit keeps website data in records keyed by **registrable domain**
//! (`WKWebsiteDataRecord.displayName` is `example.com` for data written by
//! `app.example.com`; see `commands/web_session.rs`), and
//! `removeDataOfTypes:forDataRecords:` removes whole records. So clearing a tab
//! on `app.example.com` clears `example.com` **and all its subdomains** — there
//! is no narrower unit to remove. For `localhost` and IP addresses the record
//! is the host itself, so a dev server on `localhost:3000` clears every
//! `localhost` port (WebKit does not key records by port either).
//!
//! The clear runs against the tab's **own** data store, so a project or
//! ephemeral tab never touches the default jar and vice versa.
//!
//! Clearing is a user action only: it is a main-window command and is
//! deliberately not an MCP tool. `hard_reload` is (navigate group).

// Product and framework names (WebKit, macOS) are prose here.
#![allow(clippy::doc_markdown)]

use serde::{Deserialize, Serialize};

/// What to clear.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SiteDataKind {
    Cookies,
    LocalStorage,
    SessionStorage,
    #[serde(rename = "indexedDB")]
    IndexedDb,
    Cache,
    ServiceWorkers,
    All,
}

impl SiteDataKind {
    /// The `WKWebsiteDataType*` constant names this kind covers. `All` is
    /// `allWebsiteDataTypes()`, handled by the caller.
    #[must_use]
    pub fn webkit_types(self) -> &'static [&'static str] {
        match self {
            Self::Cookies => &["WKWebsiteDataTypeCookies"],
            Self::LocalStorage => &["WKWebsiteDataTypeLocalStorage"],
            Self::SessionStorage => &["WKWebsiteDataTypeSessionStorage"],
            Self::IndexedDb => &["WKWebsiteDataTypeIndexedDBDatabases"],
            Self::Cache => &[
                "WKWebsiteDataTypeDiskCache",
                "WKWebsiteDataTypeMemoryCache",
                "WKWebsiteDataTypeFetchCache",
                "WKWebsiteDataTypeOfflineWebApplicationCache",
            ],
            Self::ServiceWorkers => &["WKWebsiteDataTypeServiceWorkerRegistrations"],
            Self::All => &[],
        }
    }

    /// The `Storage.clearDataForOrigin` storage types this kind covers over
    /// CDP (Windows). Cookies and sessionStorage are not origin storage types
    /// there: cookies are deleted by host (`Network.deleteCookies`) and
    /// sessionStorage is cleared in the page; both are handled by the caller.
    #[must_use]
    #[cfg_attr(not(windows), allow(dead_code))]
    pub fn cdp_storage_types(self) -> &'static [&'static str] {
        match self {
            Self::Cookies | Self::SessionStorage => &[],
            Self::LocalStorage => &["local_storage"],
            Self::IndexedDb => &["indexeddb"],
            Self::Cache => &["cache_storage", "shader_cache"],
            Self::ServiceWorkers => &["service_workers"],
            Self::All => &["all"],
        }
    }
}

/// The kinds asked for, de-duplicated; `None` or empty means `All`, and `All`
/// anywhere swallows the rest.
#[must_use]
pub fn normalize_kinds(kinds: Option<Vec<SiteDataKind>>) -> Vec<SiteDataKind> {
    let kinds = kinds.unwrap_or_default();
    if kinds.is_empty() || kinds.contains(&SiteDataKind::All) {
        return vec![SiteDataKind::All];
    }
    let mut out: Vec<SiteDataKind> = Vec::with_capacity(kinds.len());
    for k in kinds {
        if !out.contains(&k) {
            out.push(k);
        }
    }
    out
}

/// Does the WebKit record `display_name` hold data for `host`?
///
/// The record is the host itself or one of its parent domains on a label
/// boundary (`evilexample.com` never matches `example.com`). A record that is a
/// public suffix on the Public Suffix List (`com`, `co.uk`) or a single label
/// (`localhost`) only matches the exact host — WebKit never makes a public
/// suffix a record, and this refuses to treat one as a parent anyway (#118).
#[must_use]
pub fn record_matches(host: &str, display_name: &str) -> bool {
    let h = host.trim().trim_start_matches('[').trim_end_matches(']').trim_end_matches('.').to_ascii_lowercase();
    let d = display_name.trim().trim_start_matches('[').trim_end_matches(']').trim_matches('.').to_ascii_lowercase();
    if h.is_empty() || d.is_empty() {
        return false;
    }
    h == d || (d.contains('.') && !astral_mcp::site::is_public_suffix(&d) && h.ends_with(&format!(".{d}")))
}

/// The host a clear applies to: http(s) only.
///
/// # Errors
///
/// A non-web page (about:blank, a custom scheme) has no site data to clear.
pub fn host_of(url: &url::Url) -> Result<String, String> {
    if !matches!(url.scheme(), "http" | "https") {
        return Err(format!("this tab is not on a web page ({}:), so it has no site data to clear", url.scheme()));
    }
    url.host_str().map(str::to_owned).ok_or_else(|| "this tab's page has no host".to_owned())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClearSiteDataResult {
    pub host: String,
    pub cleared: Vec<String>,
    pub kinds: Vec<SiteDataKind>,
    pub reloaded: bool,
}

#[cfg(target_os = "macos")]
pub(crate) mod imp {
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2::MainThreadMarker;
    use objc2_foundation::{NSArray, NSSet, NSString};
    use objc2_web_kit::{WKWebView, WKWebsiteDataRecord, WKWebsiteDataStore};

    use super::{record_matches, SiteDataKind};

    type Reply<T> = Arc<Mutex<Option<tokio::sync::oneshot::Sender<Result<T, String>>>>>;

    fn reply<T>(r: &Reply<T>, v: Result<T, String>) {
        if let Some(tx) = r.lock().ok().and_then(|mut g| g.take()) {
            let _ = tx.send(v);
        }
    }

    /// Run `f` with the tab's `WKWebView` on the main thread; await its reply.
    async fn on_webview<T: Send + 'static>(
        webview: &tauri::Webview,
        timeout: Duration,
        f: impl FnOnce(&WKWebView, MainThreadMarker, Reply<T>) + Send + 'static,
    ) -> Result<T, String> {
        let (tx, rx) = tokio::sync::oneshot::channel();
        let tx: Reply<T> = Arc::new(Mutex::new(Some(tx)));
        let tx_main = Arc::clone(&tx);
        webview
            .with_webview(move |platform| {
                let ptr = platform.inner();
                let Some(mtm) = MainThreadMarker::new() else {
                    reply(&tx_main, Err("not on the main thread".into()));
                    return;
                };
                if ptr.is_null() {
                    reply(&tx_main, Err("the tab has no web view".into()));
                    return;
                }
                // SAFETY: `inner()` is the WKWebView backing this webview,
                // non-null (checked), owned by wry while the webview exists;
                // this closure runs on the main thread (checked). The
                // reference does not outlive the closure; anything a completion
                // block needs is retained.
                let wk: &WKWebView = unsafe { &*ptr.cast::<WKWebView>() };
                f(wk, mtm, tx_main);
            })
            .map_err(|e| format!("could not reach the tab: {e}"))?;
        match tokio::time::timeout(timeout, rx).await {
            Ok(Ok(v)) => v,
            Ok(Err(_)) => Err("the tab went away".into()),
            Err(_) => Err(format!("WebKit did not answer within {} s", timeout.as_secs())),
        }
    }

    fn types_for(kinds: &[SiteDataKind], mtm: MainThreadMarker) -> Retained<NSSet<NSString>> {
        if kinds.contains(&SiteDataKind::All) {
            // SAFETY: class method; main thread proven by `mtm`.
            return unsafe { WKWebsiteDataStore::allWebsiteDataTypes(mtm) };
        }
        // The constants' values are their own names (WebKit defines
        // `WKWebsiteDataTypeCookies = @"WKWebsiteDataTypeCookies"`), which
        // is what `commands/web_session.rs` relies on too.
        let names: Vec<Retained<NSString>> =
            kinds.iter().flat_map(|k| k.webkit_types().iter()).map(|t| NSString::from_str(t)).collect();
        let refs: Vec<&NSString> = names.iter().map(|s| &**s).collect();
        NSSet::from_slice(&refs)
    }

    pub async fn clear(webview: &tauri::Webview, host: String, kinds: Vec<SiteDataKind>) -> Result<Vec<String>, String> {
        on_webview(webview, Duration::from_secs(20), move |wk, mtm, tx| {
            // SAFETY: main thread; the store is the live webview's own
            // (`configuration` is a copy, but it shares the store object — the
            // pointer comparison in `browser_profile::store_matches` measures
            // exactly that). Both blocks are typed as the headers declare them
            // and retained by WebKit until called; everything they use is
            // retained by the closures.
            unsafe {
                let store = wk.configuration().websiteDataStore();
                let types = types_for(&kinds, mtm);
                let store_for_remove = store.clone();
                let types_for_remove = types.clone();
                let fetched = RcBlock::new(move |records: std::ptr::NonNull<NSArray<WKWebsiteDataRecord>>| {
                    let records = records.as_ref();
                    let matching: Vec<Retained<WKWebsiteDataRecord>> =
                        records.iter().filter(|r| record_matches(&host, &r.displayName().to_string())).collect();
                    let names: Vec<String> = matching.iter().map(|r| r.displayName().to_string()).collect();
                    if matching.is_empty() {
                        reply(&tx, Ok(names));
                        return;
                    }
                    let array = NSArray::from_retained_slice(&matching);
                    let tx_done = Arc::clone(&tx);
                    let done = RcBlock::new(move || reply(&tx_done, Ok(names.clone())));
                    store_for_remove.removeDataOfTypes_forDataRecords_completionHandler(&types_for_remove, &array, &done);
                });
                store.fetchDataRecordsOfTypes_completionHandler(&types, &fetched);
            }
        })
        .await
    }

    pub async fn hard_reload(webview: &tauri::Webview) -> Result<(), String> {
        on_webview(webview, Duration::from_secs(3), |wk, _, tx| {
            // SAFETY: main thread; a navigation method of a live view.
            let started = unsafe { wk.reloadFromOrigin() };
            reply(&tx, if started.is_some() { Ok(()) } else { Err("there is no page to reload".into()) });
        })
        .await
    }
}

/// Remove `kinds` of website data for `host`'s registrable domain from the
/// tab's own data store. Returns the records removed.
///
/// # Errors
///
/// The engine not answering, or a platform without one (see
/// `devmcp::engine`: WebKit records on macOS, the origin plus the host's
/// cookies over CDP on Windows).
pub async fn clear_webview(webview: &tauri::Webview, host: String, kinds: Vec<SiteDataKind>) -> Result<Vec<String>, String> {
    crate::devmcp::engine::clear_site_data(webview, host, kinds).await
}

/// Reload bypassing the cache (`WKWebView.reloadFromOrigin` on macOS,
/// `Page.reload { ignoreCache }` on Windows).
///
/// # Errors
///
/// Nothing loaded to reload, the tab unreachable, or a platform without an
/// engine.
pub async fn hard_reload_webview(webview: &tauri::Webview) -> Result<(), String> {
    crate::devmcp::engine::hard_reload(webview).await
}

fn main_only(webview: &tauri::Webview) -> Result<(), String> {
    if webview.label() == super::browser::MAIN_WINDOW {
        Ok(())
    } else {
        Err("this command is only available to Astral's main window".into())
    }
}

fn tab_webview(app: &tauri::AppHandle, tab_id: &str) -> Result<tauri::Webview, String> {
    use tauri::Manager;
    app.get_webview(&super::browser::label_for(tab_id)).ok_or_else(|| format!("Tab {tab_id} not found"))
}

/// Clear the current site's data in a tab (user action only), then optionally
/// reload it.
///
/// # Errors
///
/// Not the main window, no such tab, not a web page, or WebKit failing.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub async fn browser_tab_clear_site_data(
    app: tauri::AppHandle,
    webview: tauri::Webview,
    tab_id: String,
    kinds: Option<Vec<SiteDataKind>>,
    reload: Option<bool>,
) -> Result<ClearSiteDataResult, String> {
    main_only(&webview)?;
    let tab = tab_webview(&app, &tab_id)?;
    let url = crate::webview_url::current_url(&tab).ok_or_else(|| "could not read the tab's URL".to_owned())?;
    let host = host_of(&url)?;
    let kinds = normalize_kinds(kinds);
    let cleared = clear_webview(&tab, host.clone(), kinds.clone()).await?;
    tracing::info!(tab = %tab_id, %host, ?kinds, records = cleared.len(), "browser: cleared site data");
    let reloaded = if reload.unwrap_or(false) {
        tab.reload().map_err(|e| format!("cleared, but the reload failed: {e}"))?;
        true
    } else {
        false
    };
    Ok(ClearSiteDataResult { host, cleared, kinds, reloaded })
}

/// Reload a tab bypassing the HTTP cache.
///
/// # Errors
///
/// No such tab, nothing to reload, or off macOS.
#[tauri::command]
pub async fn browser_tab_hard_reload(app: tauri::AppHandle, tab_id: String) -> Result<(), String> {
    let tab = tab_webview(&app, &tab_id)?;
    hard_reload_webview(&tab).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn records_match_the_host_and_its_parents_on_label_boundaries() {
        assert!(record_matches("example.com", "example.com"));
        assert!(record_matches("app.example.com", "example.com"));
        assert!(record_matches("a.b.example.co.uk", "example.co.uk"));
        assert!(record_matches("APP.Example.com.", "example.com"));
        assert!(record_matches("localhost", "localhost"));
        assert!(record_matches("127.0.0.1", "127.0.0.1"));
        assert!(record_matches("[::1]", "::1"));

        assert!(!record_matches("evilexample.com", "example.com"), "label boundary");
        assert!(!record_matches("example.com", "app.example.com"), "never a narrower record");
        assert!(!record_matches("example.com", "com"), "a single label is never a parent");
        assert!(!record_matches("foo.localhost", "localhost"), "a single label is never a parent");
        assert!(!record_matches("example.co.uk", "co.uk"), "a public suffix is never a parent");
        assert!(!record_matches("a.github.io", "github.io"), "a private-section suffix is never a parent");
        assert!(!record_matches("other.org", "example.com"));
        assert!(!record_matches("", "example.com"));
        assert!(!record_matches("example.com", ""));
        assert!(!record_matches("127.0.0.10", "127.0.0.1"));
    }

    #[test]
    fn kinds_default_to_all_and_all_swallows_the_rest() {
        assert_eq!(normalize_kinds(None), vec![SiteDataKind::All]);
        assert_eq!(normalize_kinds(Some(vec![])), vec![SiteDataKind::All]);
        assert_eq!(normalize_kinds(Some(vec![SiteDataKind::Cookies, SiteDataKind::All])), vec![SiteDataKind::All]);
        assert_eq!(
            normalize_kinds(Some(vec![SiteDataKind::Cookies, SiteDataKind::Cache, SiteDataKind::Cookies])),
            vec![SiteDataKind::Cookies, SiteDataKind::Cache]
        );
    }

    #[test]
    fn kinds_are_camel_case_on_the_wire_with_indexed_db_spelled_like_the_web() {
        let k: Vec<SiteDataKind> =
            serde_json::from_str(r#"["cookies","localStorage","sessionStorage","indexedDB","cache","serviceWorkers","all"]"#).unwrap();
        assert_eq!(k.len(), 7);
        assert_eq!(serde_json::to_value(SiteDataKind::IndexedDb).unwrap(), "indexedDB");
        assert!(serde_json::from_str::<SiteDataKind>(r#""passwords""#).is_err());
        for kind in &k[..6] {
            assert!(!kind.webkit_types().is_empty(), "{kind:?} maps to WebKit types");
            assert!(kind.webkit_types().iter().all(|t| t.starts_with("WKWebsiteDataType")));
        }
    }

    #[test]
    fn cdp_storage_types_cover_every_kind_but_cookies_and_session_storage() {
        assert_eq!(SiteDataKind::All.cdp_storage_types(), ["all"]);
        assert!(SiteDataKind::Cookies.cdp_storage_types().is_empty());
        assert!(SiteDataKind::SessionStorage.cdp_storage_types().is_empty());
        for k in [SiteDataKind::LocalStorage, SiteDataKind::IndexedDb, SiteDataKind::Cache, SiteDataKind::ServiceWorkers] {
            assert!(!k.cdp_storage_types().is_empty(), "{k:?}");
            assert!(k.cdp_storage_types().iter().all(|t| t.chars().all(|c| c.is_ascii_lowercase() || c == '_')));
        }
    }

    #[test]
    fn only_web_pages_have_site_data() {
        assert_eq!(host_of(&url::Url::parse("https://app.example.com/x").unwrap()).unwrap(), "app.example.com");
        assert_eq!(host_of(&url::Url::parse("http://localhost:3000/").unwrap()).unwrap(), "localhost");
        assert!(host_of(&url::Url::parse("about:blank").unwrap()).is_err());
        assert!(host_of(&url::Url::parse("tauri://localhost/").unwrap()).is_err());
    }
}
