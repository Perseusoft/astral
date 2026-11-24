//! Does the user have a session with this site? — asked of WebKit's own storage,
//! and answered with three states rather than two.
//!
//! The streaming menu wants to put a word next to each service: Netflix, Prime
//! Video, Crunchyroll and five others, each either "you are signed in", "you are
//! not", or something honest in between. This module supplies the facts for that
//! word, and the whole of its design is about refusing to collapse the in-between
//! case into one of the other two.
//!
//! ## Two levels, and what each one actually proves
//!
//! **Level 1 — website data records.** `WKWebsiteDataStore` can list the
//! registrable domains that hold storage, with the *types* each holds and no
//! contents at all. It is available for every site, costs one call for all of
//! them, and reads nothing private. What it proves is narrow: the user has *been*
//! to the site. Opening `netflix.com` once, signing into nothing and closing the
//! tab leaves records behind. So level 1 can support "Astral has data for this
//! site" and must never be rendered as "signed in".
//!
//! **Level 2 — cookie names.** `WKHTTPCookieStore::getAllCookies` enumerates the
//! cookies in the store. A *name* known to be a service's session cookie proves a
//! real session: Crunchyroll's `etp_rt` is only ever present for a logged-in
//! account. This is a one-way signal, and the asymmetry is deliberate:
//!
//!  * the name is present → the user has a session. Trustworthy.
//!  * the name is absent → **we cannot tell.** Services rename their cookies, and
//!    a renamed cookie would silently turn every signed-in user into a "signed
//!    out" row. A stale table must degrade into ignorance, never into a wrong
//!    answer.
//!
//! ## Why `false` and `null` are different values and not the same value twice
//!
//! `mind.rs:817-830` documents the bug this project already paid for: an empty
//! catalog and a greeting shared one representation, so a user whose network had
//! eaten every manifest probe got a cheerful chat reply instead of being told
//! that Astral had reached nothing. `connector-catalog.ts` was then written
//! around the same rule and says so at length.
//!
//! The same two facts arrive here:
//!
//!  * `signed_in: false` — we looked and there is **no storage whatsoever** for
//!    this domain. A session cookie has to live somewhere, and there is nowhere.
//!    This is a real negative and the menu may say "not signed in".
//!  * `signed_in: null` — we looked and cannot conclude. Either the domain holds
//!    data but we have no auth-cookie name for it, or the platform cannot be
//!    asked at all. The menu must say "cannot tell", and must not round it down
//!    to "signed out".
//!
//! `has_data` carries the same distinction for the same reason: `null` is "we
//! could not look", which is what a non-macOS build has to answer, and rendering
//! that as `false` would claim a check that never ran.
//!
//! ## The standing constraint: no cookie value, ever
//!
//! A session cookie is a credential. Nothing in this module reads
//! `NSHTTPCookie.value`, nothing logs it, and no value reaches the IPC boundary —
//! only cookie *names*, domains, and WebKit's own data-type names.
//!
//! The one thing worth stating plainly rather than implying: Apple ships no
//! names-only cookie API. `getAllCookies` hands back `NSHTTPCookie` objects, so
//! for the few milliseconds the completion block runs, Objective-C holds an array
//! that *contains* values. Rust never touches `value()` on any of them, nothing
//! is copied out but `name()` and `domain()`, and the array is released when the
//! block returns. That is the smallest exposure the platform permits, and it is
//! written here so the next reader does not have to rediscover that the
//! alternative does not exist.
//!
//! ## Which data store this reads
//!
//! `WKWebsiteDataStore::defaultDataStore()` — and that is correct for Astral's
//! browser panels rather than merely assumed. `wry` picks a non-default store in
//! exactly two cases (`wry-0.57.0/src/wkwebview/mod.rs:228-247`): `incognito`,
//! and a `data_store_identifier` being set. `commands/browser.rs` sets neither,
//! and neither appears anywhere in this crate — which
//! `the_browser_panels_use_the_default_data_store` in `tests/shipped_config.rs`
//! is there to keep true. A future per-tab store would otherwise turn this
//! command into a confident "no data" for a site the user is signed into.

use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

// ── Known auth cookies ────────────────────────────────────────────────────────

/// Cookie names that prove a signed-in session, by registrable domain.
///
/// **Only add an entry you have observed.** Every name here is a potential false
/// *positive*: if a service happens to set a cookie of this name for anonymous
/// visitors too, the menu will tell the user they are signed in when they are
/// not, and there is no second check behind it. A guessed name is therefore
/// strictly worse than no entry — an absent entry costs a `null` ("cannot
/// tell"), which is a sentence the UI already knows how to say.
///
/// The way to extend this table is to sign in to the service in an Astral
/// browser panel, open DevTools on that tab (`browser_tab_toggle_devtools`),
/// read the cookie *name* out of Application → Storage, and confirm it is absent
/// before signing in. Reasoning about what a service "probably" calls its
/// session cookie is not evidence.
///
/// `etp_rt` is Crunchyroll's refresh-token cookie and is the only entry with
/// evidence behind it at the time of writing.
const KNOWN_AUTH_COOKIES: &[(&str, &[&str])] = &[("crunchyroll.com", &["etp_rt"])];

/// The website data types that count as "this site stored state on your device".
///
/// Deliberately **not** `allWebsiteDataTypes()`. That set includes the fetch,
/// disk and memory caches, which are populated by loading a single image — so
/// `has_data` computed over it would be true for every site the user has ever
/// glanced at, the field would carry no information, and `signed_in: false`
/// (which is derived from "no storage at all") would become unreachable.
///
/// What is left is storage a site chose to write: cookies, the three web storage
/// APIs, service workers, the origin-private file system, and `MediaKeys` —
/// which is where a FairPlay-protected player keeps its EME state, and is
/// therefore the one entry here that is also evidence DRM actually ran.
#[cfg(target_os = "macos")]
const STATEFUL_DATA_TYPES: &[&str] = &[
    "WKWebsiteDataTypeCookies",
    "WKWebsiteDataTypeLocalStorage",
    "WKWebsiteDataTypeSessionStorage",
    "WKWebsiteDataTypeIndexedDBDatabases",
    "WKWebsiteDataTypeWebSQLDatabases",
    "WKWebsiteDataTypeServiceWorkerRegistrations",
    "WKWebsiteDataTypeFileSystem",
    "WKWebsiteDataTypeMediaKeys",
];

// ── Payload types ─────────────────────────────────────────────────────────────

/// Why `signed_in` says what it says. Named rather than inferred, so the UI can
/// pick a sentence without re-deriving the rule from the two booleans.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SessionEvidence {
    /// A cookie name from `KNOWN_AUTH_COOKIES` is present. `signed_in: true`.
    KnownAuthCookie,
    /// The domain holds no stateful website data at all. `signed_in: false`.
    NoData,
    /// The domain holds data, but nothing here can turn that into a session
    /// claim — either no auth-cookie name is known for it, or the known one is
    /// absent and absence proves nothing. `signed_in: null`.
    DataRecordsOnly,
    /// This platform has no data store this module knows how to read.
    /// `has_data: null`, `signed_in: null`.
    UnsupportedPlatform,
    /// macOS, but the store did not answer (timeout, or no main thread).
    /// `has_data: null`, `signed_in: null`.
    LookupFailed,
}

/// One domain's answer.
///
/// Field names are snake_case on the wire, matching `PageLoadedPayload` in
/// `commands/browser.rs` and every other Tauri payload in this crate.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionProbe {
    /// The domain as asked for, normalised: lowercased, scheme/port/path removed.
    pub domain: String,
    /// `true` the domain holds stateful website data, `false` it holds none,
    /// `null` **we could not look**. See the module note — `false` and `null`
    /// are different claims and the UI must not merge them.
    pub has_data: Option<bool>,
    /// `true` proven by a known auth-cookie name, `false` proven by the absence
    /// of any storage at all, `null` **cannot tell**. Never derive `false` from
    /// a missing known cookie: see the module note.
    pub signed_in: Option<bool>,
    /// Which of the rules above produced `signed_in`.
    pub evidence: SessionEvidence,
    /// WebKit's data-type names for what this domain holds, shortened
    /// (`cookies`, `localStorage`, `mediaKeys`, …). Empty when `has_data` is
    /// not `true`. Names only — no contents, no sizes.
    pub data_types: Vec<String>,
    /// Whether `KNOWN_AUTH_COOKIES` has an entry for this domain at all.
    ///
    /// `false` means `signed_in` can never be `true` for this row however signed
    /// in the user is, which is a different situation from "we checked and found
    /// nothing" and is worth showing differently in a tooltip.
    pub auth_cookie_known: bool,
}

/// The whole answer, plus what the probe itself managed to do.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionProbeReport {
    pub probes: Vec<SessionProbe>,
    /// Epoch milliseconds. The answer is a snapshot — a sign-in in another tab
    /// invalidates it and nothing pushes an update.
    pub probed_at_ms: u64,
    /// Which WebKit data store answered: `default`, or `unavailable` when none
    /// could be reached. See the module note on why `default` is the right one.
    pub store: String,
    /// Whether level 2 ran at all. `false` with probes present means every
    /// `signed_in` in this report is either `false` (no data) or `null`.
    pub cookie_names_read: bool,
}

// ── Domain handling ───────────────────────────────────────────────────────────

/// Reduce whatever the caller sent to a bare lowercase host.
///
/// Accepts `https://www.netflix.com/browse`, `www.netflix.com:443` and
/// `netflix.com` alike, because the menu's rows are written by a human and the
/// command should not reject a URL for not being a hostname. A leading `.`
/// (cookie-domain spelling) is dropped too.
#[must_use]
pub fn normalize_domain(input: &str) -> String {
    let mut s = input.trim().to_ascii_lowercase();
    if let Some((_, rest)) = s.split_once("://") {
        s = rest.to_owned();
    }
    // Strip userinfo, then path/query/fragment, then port.
    if let Some((_, rest)) = s.split_once('@') {
        s = rest.to_owned();
    }
    s = s
        .split(['/', '?', '#'])
        .next()
        .unwrap_or_default()
        .to_owned();
    if let Some((host, _)) = s.rsplit_once(':') {
        if !host.is_empty() && !host.contains(':') {
            s = host.to_owned();
        }
    }
    s.trim_matches('.').to_owned()
}

/// Does `candidate` refer to `requested`, allowing either to be the broader one?
///
/// Both directions are needed. `WKWebsiteDataRecord.displayName` is the
/// *registrable* domain — `crunchyroll.com` even for data written by
/// `www.crunchyroll.com` — so a caller asking about `www.crunchyroll.com` has to
/// match the shorter record. And a cookie's domain can be `.www.example.com`,
/// narrower than a caller asking about `example.com`.
///
/// Matching is on label boundaries, so `evilnetflix.com` never matches
/// `netflix.com`, and a public suffix (`co.uk`, `github.io`, Public Suffix
/// List, #118) is never a parent: a cookie on `.co.uk` is not data of
/// `example.co.uk`.
#[must_use]
pub fn domain_matches(requested: &str, candidate: &str) -> bool {
    let a = requested.trim_matches('.');
    let b = candidate.trim_matches('.');
    if a.is_empty() || b.is_empty() {
        return false;
    }
    if a.eq_ignore_ascii_case(b) {
        return true;
    }
    let parent_of = |child: &str, parent: &str| child.ends_with(&format!(".{parent}")) && !astral_mcp::site::is_public_suffix(parent);
    parent_of(a, b) || parent_of(b, a)
}

fn known_auth_cookies_for(domain: &str) -> Option<&'static [&'static str]> {
    KNOWN_AUTH_COOKIES
        .iter()
        .find(|(d, _)| domain_matches(domain, d))
        .map(|(_, names)| *names)
}

// ── The decision, with the platform taken out ────────────────────────────────

/// What a data store managed to tell us. Split from the WebKit calls so the
/// rule that turns it into [`SessionProbe`]s can be tested without a webview.
///
/// Not cfg'd to macOS despite only the macOS branch filling it in: the rule in
/// [`decide`] is the part of this module most worth testing and it is entirely
/// platform-independent, so cfg-ing it out would stop its tests running on the
/// Linux and Windows CI legs — which is precisely where a silent change to the
/// three-state logic would go unnoticed. Same reasoning as
/// `browser.rs::plist_short_version`.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
#[derive(Debug, Clone, Default)]
pub struct StoreFacts {
    /// `(registrable domain, data-type names)` for every domain holding
    /// stateful data. Short names, already stripped of the
    /// `WKWebsiteDataType` prefix.
    pub records: Vec<(String, Vec<String>)>,
    /// `(cookie domain, cookie name)` for every cookie in the store, or `None`
    /// when level 2 did not run. **Never** carries a value.
    pub cookie_names: Option<Vec<(String, String)>>,
}

/// Turn one domain's facts into the three-state answer. The whole rule lives
/// here and nowhere else.
///
/// See [`StoreFacts`] for why this is not behind a `#[cfg]`.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
#[must_use]
pub fn decide(domain: &str, facts: &StoreFacts) -> SessionProbe {
    let auth_cookie_known = known_auth_cookies_for(domain).is_some();

    let mut data_types: BTreeSet<String> = BTreeSet::new();
    let mut has_data = false;
    for (record_domain, types) in &facts.records {
        if domain_matches(domain, record_domain) {
            has_data = true;
            data_types.extend(types.iter().cloned());
        }
    }

    // Level 2 first: a known name present is the only thing that can say "yes".
    if let (Some(names), Some(cookies)) = (known_auth_cookies_for(domain), &facts.cookie_names) {
        let found = cookies.iter().any(|(cookie_domain, cookie_name)| {
            names.contains(&cookie_name.as_str()) && domain_matches(domain, cookie_domain)
        });
        if found {
            return SessionProbe {
                domain: domain.to_owned(),
                has_data: Some(true),
                signed_in: Some(true),
                evidence: SessionEvidence::KnownAuthCookie,
                data_types: data_types.into_iter().collect(),
                auth_cookie_known,
            };
        }
    }

    if has_data {
        // Data exists but nothing proves a session. "Cannot tell" — and
        // emphatically not "signed out", which is the error this module exists
        // to avoid.
        SessionProbe {
            domain: domain.to_owned(),
            has_data: Some(true),
            signed_in: None,
            evidence: SessionEvidence::DataRecordsOnly,
            data_types: data_types.into_iter().collect(),
            auth_cookie_known,
        }
    } else {
        // No stateful storage at all. A session cookie would have to be
        // somewhere, and there is nowhere. This is the one sound negative.
        SessionProbe {
            domain: domain.to_owned(),
            has_data: Some(false),
            signed_in: Some(false),
            evidence: SessionEvidence::NoData,
            data_types: Vec::new(),
            auth_cookie_known,
        }
    }
}

/// The answer when the platform could not be asked. Every field that would be a
/// claim is `null`.
fn unanswered(domain: &str, evidence: SessionEvidence) -> SessionProbe {
    SessionProbe {
        domain: domain.to_owned(),
        has_data: None,
        signed_in: None,
        evidence,
        data_types: Vec::new(),
        auth_cookie_known: known_auth_cookies_for(domain).is_some(),
    }
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
}

// ── Command ───────────────────────────────────────────────────────────────────

/// Ask WebKit which of these domains hold website data, and which hold a cookie
/// whose *name* is known to mean "signed in".
///
/// Reads no cookie value. Returns one [`SessionProbe`] per requested domain, in
/// the order asked, including for domains that are nonsense once normalised
/// (they simply match nothing and come back `has_data: false`).
///
/// The answer is a snapshot with no subscription behind it: sign-in happens in a
/// browser panel and nothing here is notified, so a caller that wants the menu to
/// update after a sign-in must call this again.
///
/// # Errors
///
/// Only when the main thread cannot be reached at all. A data store that fails
/// to answer is reported *inside* the report as `LookupFailed` with every claim
/// `null`, because an `Err` at the IPC boundary is a string the menu would have
/// to guess the meaning of, while `LookupFailed` is a state it can render.
#[tauri::command]
pub async fn browser_session_probe(
    app: tauri::AppHandle,
    domains: Vec<String>,
) -> Result<SessionProbeReport, String> {
    let domains: Vec<String> = domains.iter().map(|d| normalize_domain(d)).collect();
    // `app` is only read on macOS; naming it keeps the IPC signature identical
    // across platforms, which is what lets the frontend be written once.
    let _ = &app;

    #[cfg(target_os = "macos")]
    {
        match macos::collect(&app).await {
            Ok((facts, store)) => {
                let cookie_names_read = facts.cookie_names.is_some();
                Ok(SessionProbeReport {
                    probes: domains.iter().map(|d| decide(d, &facts)).collect(),
                    probed_at_ms: now_ms(),
                    store,
                    cookie_names_read,
                })
            }
            Err(e) => {
                // A store that did not answer must not be reported as an empty
                // store: that would turn every row into "not signed in".
                tracing::warn!("session probe: data store did not answer: {e}");
                Ok(SessionProbeReport {
                    probes: domains
                        .iter()
                        .map(|d| unanswered(d, SessionEvidence::LookupFailed))
                        .collect(),
                    probed_at_ms: now_ms(),
                    store: "unavailable".to_owned(),
                    cookie_names_read: false,
                })
            }
        }
    }

    // Windows (WebView2) and Linux (WebKitGTK) both have an equivalent — an
    // `ICoreWebView2CookieManager` and a `WebKitWebsiteDataManager` — and
    // neither is implemented here. Saying so as `null` costs the menu one
    // greyed-out row per service; saying it as `false` would tell a signed-in
    // user they are signed out.
    #[cfg(not(target_os = "macos"))]
    {
        Ok(SessionProbeReport {
            probes: domains
                .iter()
                .map(|d| unanswered(d, SessionEvidence::UnsupportedPlatform))
                .collect(),
            probed_at_ms: now_ms(),
            store: "unavailable".to_owned(),
            cookie_names_read: false,
        })
    }
}

// ── macOS: the two WebKit calls ──────────────────────────────────────────────

#[cfg(target_os = "macos")]
mod macos {
    use super::{StoreFacts, STATEFUL_DATA_TYPES};
    use objc2::MainThreadMarker;
    use objc2_foundation::{NSArray, NSHTTPCookie, NSSet, NSString};
    use objc2_web_kit::{WKWebsiteDataRecord, WKWebsiteDataStore};
    use std::time::Duration;

    /// How long to wait for WebKit. `fetchDataRecordsOfTypes:` walks on-disk
    /// storage, so it is not instant, but five seconds is far past any healthy
    /// answer — and the failure path says "could not look" rather than
    /// inventing an empty store, so a timeout is safe.
    const TIMEOUT: Duration = Duration::from_secs(5);

    /// One half of the answer, tagged so both can share a channel.
    enum Piece {
        Records(Vec<(String, Vec<String>)>),
        Cookies(Vec<(String, String)>),
        /// The main thread could not produce a `MainThreadMarker`, which should
        /// be impossible inside `run_on_main_thread` and is reported rather
        /// than unwrapped.
        NoMainThread,
    }

    /// `WKWebsiteDataTypeLocalStorage` → `localStorage`.
    fn short_type_name(raw: &str) -> String {
        let rest = raw.strip_prefix("WKWebsiteDataType").unwrap_or(raw);
        let mut chars = rest.chars();
        match chars.next() {
            Some(first) => first.to_lowercase().chain(chars).collect(),
            None => raw.to_owned(),
        }
    }

    pub(super) async fn collect(app: &tauri::AppHandle) -> Result<(StoreFacts, String), String> {
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<Piece>();
        let store_tx = tx.clone();

        app.run_on_main_thread(move || probe_on_main_thread(&store_tx))
            .map_err(|e| format!("run_on_main_thread: {e}"))?;
        drop(tx);

        let mut facts = StoreFacts::default();
        let mut cookies_seen = false;
        let mut records_seen = false;

        let deadline = tokio::time::Instant::now() + TIMEOUT;
        while !(cookies_seen && records_seen) {
            match tokio::time::timeout_at(deadline, rx.recv()).await {
                Ok(Some(Piece::Records(records))) => {
                    facts.records = records;
                    records_seen = true;
                }
                Ok(Some(Piece::Cookies(names))) => {
                    facts.cookie_names = Some(names);
                    cookies_seen = true;
                }
                Ok(Some(Piece::NoMainThread)) => {
                    return Err("no MainThreadMarker on the main thread".to_owned())
                }
                // Sender dropped without both answers, or the clock ran out.
                Ok(None) | Err(_) => break,
            }
        }

        if !records_seen {
            // Without level 1 there is no `has_data`, and a half-answer here
            // would read as "no storage" for every domain.
            return Err("website data records were not returned".to_owned());
        }
        Ok((facts, "default".to_owned()))
    }

    /// Start both WebKit queries. Runs on the main thread; both calls return
    /// immediately and answer later through their completion blocks, which
    /// WebKit also invokes on the main thread.
    ///
    /// Nothing here reads `NSHTTPCookie.value`.
    fn probe_on_main_thread(tx: &tokio::sync::mpsc::UnboundedSender<Piece>) {
        let Some(mtm) = MainThreadMarker::new() else {
            let _ = tx.send(Piece::NoMainThread);
            return;
        };

        // SAFETY: `defaultDataStore` is a main-thread-only WebKit accessor and
        // `mtm` is proof we are on it. It returns the process-wide singleton
        // store, which is the store Astral's browser panels use — `wry` only
        // picks another one for `incognito` or a `data_store_identifier`, and
        // this crate sets neither. The two fetches below take completion blocks
        // typed exactly as their headers declare them
        // (`NSArray<WKWebsiteDataRecord>` and `NSArray<NSHTTPCookie>`, both
        // non-null), which is the reason this file uses the typed bindings
        // rather than `msg_send!` by selector: a hand-written block signature
        // that is wrong by one argument is a crash with no compile error.
        // `RcBlock` keeps each block alive until WebKit has copied it.
        unsafe {
            let store = WKWebsiteDataStore::defaultDataStore(mtm);

            let wanted: Vec<objc2::rc::Retained<NSString>> = STATEFUL_DATA_TYPES
                .iter()
                .map(|t| NSString::from_str(t))
                .collect();
            let wanted_refs: Vec<&NSString> = wanted.iter().map(|s| &**s).collect();
            let types: objc2::rc::Retained<NSSet<NSString>> = NSSet::from_slice(&wanted_refs);

            let records_tx = tx.clone();
            let records_block = block2::RcBlock::new(
                move |records: std::ptr::NonNull<NSArray<WKWebsiteDataRecord>>| {
                    let records = records.as_ref();
                    let mut out: Vec<(String, Vec<String>)> = Vec::new();
                    for record in records {
                        let domain = record.displayName().to_string().to_ascii_lowercase();
                        let types: Vec<String> = record
                            .dataTypes()
                            .iter()
                            .map(|t| short_type_name(&t.to_string()))
                            .collect();
                        out.push((domain, types));
                    }
                    let _ = records_tx.send(Piece::Records(out));
                },
            );
            store.fetchDataRecordsOfTypes_completionHandler(&types, &records_block);

            let cookies_tx = tx.clone();
            let cookies_block =
                block2::RcBlock::new(move |cookies: std::ptr::NonNull<NSArray<NSHTTPCookie>>| {
                    let cookies = cookies.as_ref();
                    // `name()` and `domain()` only. `value()` is never called,
                    // here or anywhere else in this crate.
                    let out: Vec<(String, String)> = cookies
                        .iter()
                        .map(|cookie| {
                            (
                                cookie.domain().to_string().to_ascii_lowercase(),
                                cookie.name().to_string(),
                            )
                        })
                        .collect();
                    let _ = cookies_tx.send(Piece::Cookies(out));
                });
            store.httpCookieStore().getAllCookies(&cookies_block);
        }
    }
}

// ── Tests ─────────────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::{
        decide, domain_matches, normalize_domain, unanswered, SessionEvidence, StoreFacts,
        KNOWN_AUTH_COOKIES,
    };

    fn facts(records: &[(&str, &[&str])], cookies: Option<&[(&str, &str)]>) -> StoreFacts {
        StoreFacts {
            records: records
                .iter()
                .map(|(d, t)| {
                    (
                        (*d).to_owned(),
                        t.iter().map(|s| (*s).to_owned()).collect::<Vec<_>>(),
                    )
                })
                .collect(),
            cookie_names: cookies.map(|c| {
                c.iter()
                    .map(|(d, n)| ((*d).to_owned(), (*n).to_owned()))
                    .collect()
            }),
        }
    }

    #[test]
    fn normalizes_whatever_the_caller_sent() {
        assert_eq!(
            normalize_domain("https://www.Netflix.com/browse"),
            "www.netflix.com"
        );
        assert_eq!(normalize_domain("  netflix.com  "), "netflix.com");
        assert_eq!(normalize_domain("www.netflix.com:443"), "www.netflix.com");
        assert_eq!(normalize_domain(".crunchyroll.com"), "crunchyroll.com");
        assert_eq!(
            normalize_domain("http://u:p@example.com/x?y#z"),
            "example.com"
        );
    }

    #[test]
    fn domain_matching_respects_label_boundaries() {
        assert!(domain_matches("www.crunchyroll.com", "crunchyroll.com"));
        assert!(domain_matches("crunchyroll.com", ".crunchyroll.com"));
        assert!(domain_matches("netflix.com", "www.netflix.com"));
        // The whole point: a lookalike registrable domain must not match.
        assert!(!domain_matches("netflix.com", "evilnetflix.com"));
        assert!(!domain_matches("netflix.com", "netflix.com.attacker.test"));
        assert!(!domain_matches("", "netflix.com"));
        // A public suffix is not a parent (#118).
        assert!(!domain_matches("example.co.uk", "co.uk"));
        assert!(!domain_matches("a.github.io", ".github.io"));
        assert!(domain_matches("www.example.co.uk", "example.co.uk"));
    }

    /// The claim this module exists to keep: "we looked and there is nothing"
    /// and "we cannot tell" are two different values, and they stay two
    /// different values all the way to the JSON the frontend parses.
    #[test]
    fn signed_in_false_and_null_are_distinguishable_on_the_wire() {
        // `false`: a domain with no stateful storage at all.
        let negative = decide("netflix.com", &facts(&[], Some(&[])));
        assert_eq!(negative.signed_in, Some(false));
        assert_eq!(negative.evidence, SessionEvidence::NoData);

        // `null`: a domain that holds data but proves no session.
        let unknown = decide(
            "netflix.com",
            &facts(&[("netflix.com", &["cookies"])], Some(&[])),
        );
        assert_eq!(unknown.signed_in, None);
        assert_eq!(unknown.evidence, SessionEvidence::DataRecordsOnly);

        let negative_json = serde_json::to_value(&negative).unwrap();
        let unknown_json = serde_json::to_value(&unknown).unwrap();

        // Both keys must be *present* — serde must not skip the `None`, or the
        // frontend sees `undefined` for one case and `false` for the other and
        // has no way to tell "absent field" from "old backend".
        assert_eq!(negative_json["signed_in"], serde_json::json!(false));
        assert_eq!(unknown_json["signed_in"], serde_json::json!(null));
        assert!(unknown_json.as_object().unwrap().contains_key("signed_in"));
        assert_ne!(negative_json["signed_in"], unknown_json["signed_in"]);

        // And `has_data` carries the same three states.
        assert_eq!(negative_json["has_data"], serde_json::json!(false));
        assert_eq!(unknown_json["has_data"], serde_json::json!(true));
        let cannot_look = serde_json::to_value(unanswered(
            "netflix.com",
            SessionEvidence::UnsupportedPlatform,
        ))
        .unwrap();
        assert_eq!(cannot_look["has_data"], serde_json::json!(null));
        assert_eq!(cannot_look["signed_in"], serde_json::json!(null));
        assert_ne!(cannot_look["has_data"], negative_json["has_data"]);

        // The three evidence words are what the UI switches on, and they must
        // reach it as the lowercase spellings documented in the contract.
        assert_eq!(negative_json["evidence"], serde_json::json!("no_data"));
        assert_eq!(
            unknown_json["evidence"],
            serde_json::json!("data_records_only")
        );
        assert_eq!(
            cannot_look["evidence"],
            serde_json::json!("unsupported_platform")
        );
    }

    #[test]
    fn a_known_auth_cookie_is_the_only_thing_that_says_yes() {
        let probe = decide(
            "crunchyroll.com",
            &facts(
                &[("crunchyroll.com", &["cookies", "localStorage"])],
                Some(&[(".crunchyroll.com", "etp_rt")]),
            ),
        );
        assert_eq!(probe.signed_in, Some(true));
        assert_eq!(probe.evidence, SessionEvidence::KnownAuthCookie);
        assert!(probe.auth_cookie_known);
        assert_eq!(probe.data_types, vec!["cookies", "localStorage"]);
    }

    /// The asymmetry, pinned: a missing known cookie is ignorance, not a denial.
    #[test]
    fn a_missing_known_auth_cookie_never_means_signed_out() {
        let probe = decide(
            "crunchyroll.com",
            &facts(
                &[("crunchyroll.com", &["cookies"])],
                Some(&[(".crunchyroll.com", "ab_testing_bucket")]),
            ),
        );
        assert_eq!(probe.signed_in, None);
        assert_eq!(probe.evidence, SessionEvidence::DataRecordsOnly);
    }

    /// A cookie of the right name on the wrong domain must not carry over.
    #[test]
    fn an_auth_cookie_from_another_domain_does_not_count() {
        let probe = decide(
            "crunchyroll.com",
            &facts(
                &[("crunchyroll.com", &["cookies"])],
                Some(&[("evilcrunchyroll.com", "etp_rt")]),
            ),
        );
        assert_eq!(probe.signed_in, None);
    }

    /// Level 1 only: `cookie_names` absent cannot produce a `true`, but it can
    /// still produce the sound negative.
    #[test]
    fn without_cookie_names_only_the_negative_survives() {
        let no_cookies = StoreFacts {
            records: vec![("crunchyroll.com".to_owned(), vec!["cookies".to_owned()])],
            cookie_names: None,
        };
        assert_eq!(decide("crunchyroll.com", &no_cookies).signed_in, None);
        assert_eq!(decide("netflix.com", &no_cookies).signed_in, Some(false));
    }

    /// Records are reported per registrable domain, so a caller asking about a
    /// subdomain has to match the shorter record.
    #[test]
    fn a_subdomain_query_matches_the_registrable_record() {
        let probe = decide(
            "www.crunchyroll.com",
            &facts(&[("crunchyroll.com", &["mediaKeys"])], Some(&[])),
        );
        assert_eq!(probe.has_data, Some(true));
        assert_eq!(probe.data_types, vec!["mediaKeys"]);
    }

    /// A service with no entry in the table can never be reported as signed in,
    /// and the row says so rather than leaving the UI to infer it.
    #[test]
    fn a_service_with_no_known_cookie_says_so() {
        let probe = decide(
            "netflix.com",
            &facts(
                &[("netflix.com", &["cookies"])],
                Some(&[(".netflix.com", "NetflixId")]),
            ),
        );
        assert!(!probe.auth_cookie_known);
        assert_eq!(probe.signed_in, None);
    }

    /// Every entry in the table has to be a name someone observed, and the
    /// comment above it is the only enforcement there can be — so at least pin
    /// that nobody quietly added a second service without touching this test.
    #[test]
    fn the_auth_cookie_table_is_only_what_was_observed() {
        assert_eq!(
            KNOWN_AUTH_COOKIES,
            &[("crunchyroll.com", &["etp_rt"][..])],
            "a new entry in KNOWN_AUTH_COOKIES is a new way to tell a user they \
             are signed in when they are not — add the evidence to the doc \
             comment and then update this test deliberately"
        );
    }
}
