//! `DevFeed`: the network and console history of the user's devtools drawer.
//!
//! Fed by the same drains as the agent's [`crate::hub::DevHub`] log, but kept
//! apart from it: the drawer may watch a tab no agent can reach, and what is
//! captured for the user must never become visible to an agent that is later
//! given the tab. Everything here has already been validated and redacted by
//! `capture.rs`; console text and stacks are redacted once more here (the
//! agent's console log keeps them as they are), and body previews are cut to
//! [`PREVIEW_BYTES`].
//!
//! Per tab, bounded: [`MAX_REQUESTS`] requests, [`MAX_CONSOLE`] console
//! entries, [`MAX_NAVS`] navigation marks, oldest dropped. Nothing is cleared
//! by a navigation — that is the point: every entry carries the `navId` of
//! the navigation it belongs to, and the UI draws the separators. A tab's
//! history goes when the tab closes (or Developer mode is turned off).
//!
//! `seq` comes from the [`crate::hub::DevHub`] counter: one number space for
//! every tab, monotonic, never reused (not even after a clear), and a request
//! or console entry the agent's log also holds has the same `seq` there — so
//! the agent's `network_requests({seq})` finds what the user points at.
//! A request is reported when it starts (`pending: true`, a `seq` of its
//! own that the agent's log never has) and again, under the same `id`, when
//! it ends (the `seq` the agent's log gives it). Resource timing that arrives
//! later re-reports the row with its `seq` unchanged, as the agent's log
//! merges it in place. The UI keeps the newest row per `id`.
//!
//! Page performance (`perf.rs`): one [`PerfRecord`] per document, at most
//! [`crate::perf::MAX_PERF_PER_TAB`] per tab, re-reported (new `seq`) every
//! time it changes, and linked to the navigation mark of its document (same
//! `ts`, the document's `timeOrigin`) whichever arrives first. The history
//! by page ([`DevFeed::perf_history`]) outlives the tab: it is in memory
//! until Developer mode is turned off with no drawer open, or Astral quits.
//!
//! An item that fed an Error Inbox group carries that group's id
//! (`errorGroupId`, for `error_detail`). The link is made by matching the
//! drain's error events to its requests (method + URL, nearest end time) and
//! console entries (level error, same kind, within 50 ms): best effort.

use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use serde::Serialize;

use crate::capture::{clean_text, ConsoleEntry, ConsoleLevel, NavEvent, NavKind, NetKind, NetworkEntry, PageDrain, ResourceDrain, Timing};
use crate::errors::{fingerprint, group_id, parse_server_timing, ErrorAction, ErrorEvent, ErrorKind, ServerTiming};
use crate::perf::{PerfHistory, PerfRecord, PerfSample, SAME_DOCUMENT_MS};

pub const MAX_REQUESTS: usize = 1000;
pub const MAX_CONSOLE: usize = 2000;
pub const MAX_NAVS: usize = 200;
/// Largest body preview shown, in bytes (cut on a char boundary).
pub const PREVIEW_BYTES: usize = 8 * 1024;
/// Resource-timing entries of fetch/XHR kept while waiting for their request.
const MAX_UNPAIRED: usize = 200;
const CANCELED_BY_NAVIGATION: &str = "canceled: the page navigated away";
/// Error links to failed sub-resources kept until their timing row arrives.
const MAX_RESOURCE_LINKS: usize = 50;

// ── Wire types (camelCase) ───────────────────────────────────────────────────

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NavMark {
    pub seq: u64,
    pub nav_id: u64,
    pub url: String,
    pub ts: i64,
    pub kind: NavKind,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum RequestKind {
    Fetch,
    Xhr,
    Document,
    Script,
    Stylesheet,
    Image,
    Font,
    Other,
}

/// Network phases in ms; a phase the browser withheld (cross-origin without
/// `Timing-Allow-Origin`) is absent, and then `restricted` is true.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PhaseTiming {
    /// Waiting before the network: cache lookup, queueing, stalls.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub queue_ms: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dns_ms: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub connect_ms: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tls_ms: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ttfb_ms: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub download_ms: Option<f64>,
    /// The browser withheld the phases (cross-origin without
    /// `Timing-Allow-Origin`): only the total duration is known.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub restricted: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetRequest {
    pub seq: u64,
    pub id: String,
    pub nav_id: u64,
    pub method: String,
    pub url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status_text: Option<String>,
    pub kind: RequestKind,
    pub start_ts: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration_ms: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size_bytes: Option<f64>,
    pub pending: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub failed: Option<String>,
    /// `[name, value]` in the order sent, names lower-case, credentials
    /// redacted (the Error Inbox's shape).
    pub request_headers: Vec<(String, String)>,
    pub response_headers: Vec<(String, String)>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub request_body_preview: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub response_body_preview: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub server_timing: Option<Vec<ServerTiming>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub timing: Option<PhaseTiming>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub action: Option<ErrorAction>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub initiator: Option<String>,
    /// The Error Inbox group this request fed, if any.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error_group_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConsoleSource {
    pub url: String,
    pub line: u32,
    pub col: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedConsoleEntry {
    pub seq: u64,
    pub nav_id: u64,
    pub level: ConsoleLevel,
    pub text: String,
    pub ts: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<ConsoleSource>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stack: Option<String>,
    pub page_url: String,
    /// Consecutive identical messages of one drain, folded into the first
    /// (whose `seq` it keeps). An entry is never re-sent.
    pub count: u32,
    /// The Error Inbox group this entry fed, if any.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error_group_id: Option<String>,
}

/// What one ingest added or changed: the `devtools:activity` payload, minus
/// the tab id.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Activity {
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub requests: Vec<NetRequest>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub entries: Vec<FeedConsoleEntry>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub navigations: Vec<NavMark>,
    /// Performance records created or updated (newest row per document).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub perf: Vec<PerfRecord>,
}

impl Activity {
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.requests.is_empty() && self.entries.is_empty() && self.navigations.is_empty() && self.perf.is_empty()
    }

    /// Fold a later ingest's activity into this one (newest row per id).
    pub fn merge(&mut self, later: Activity) {
        for r in later.requests {
            self.put_request(r);
        }
        self.entries.extend(later.entries);
        self.navigations.extend(later.navigations);
        for p in later.perf {
            self.put_perf(p);
        }
    }

    fn put_perf(&mut self, p: PerfRecord) {
        self.perf.retain(|x| x.doc != p.doc);
        self.perf.push(p);
    }

    /// A request changed again within the same ingest: only its newest row
    /// is reported.
    fn put_request(&mut self, r: NetRequest) {
        self.requests.retain(|x| x.id != r.id);
        self.requests.push(r);
    }
}

/// What `devtools_activity_clear` empties.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ClearWhat {
    Network,
    Console,
    /// The tab's performance records (not the per-page history).
    Perf,
    /// Network, console, performance records and navigation marks.
    All,
}

impl ClearWhat {
    #[must_use]
    pub fn parse(s: &str) -> Option<Self> {
        Some(match s {
            "network" => Self::Network,
            "console" => Self::Console,
            "perf" => Self::Perf,
            "all" => Self::All,
            _ => return None,
        })
    }
}

// ── Error Inbox links ────────────────────────────────────────────────────────

/// Which items of a drain fed which Error Inbox group, computed from the
/// drain's error events before the inbox takes them.
#[derive(Debug, Clone, Default)]
pub struct ErrorLinks {
    requests: Vec<(String, String, i64, String)>,
    console: Vec<(ErrorKind, i64, String)>,
    resources: Vec<(String, String)>,
}

impl ErrorLinks {
    #[must_use]
    pub fn of(events: &[ErrorEvent]) -> Self {
        let mut l = Self::default();
        for e in events {
            let gid = group_id(&fingerprint(e));
            match (e.kind, &e.request) {
                (ErrorKind::Resource, Some(r)) => l.resources.push((r.url.clone(), gid)),
                (ErrorKind::Http | ErrorKind::Slow | ErrorKind::Network, Some(r)) => l.requests.push((r.method.clone(), r.url.clone(), e.ts, gid)),
                (ErrorKind::Console | ErrorKind::Exception | ErrorKind::Rejection, _) => l.console.push((e.kind, e.ts, gid)),
                _ => {}
            }
        }
        l
    }

    /// The group of a finished request: same method and URL, the error
    /// reported nearest the request's end. Each link is used once.
    #[allow(clippy::cast_possible_truncation)]
    fn take_request(&mut self, method: &str, url: &str, ended_at: i64) -> Option<String> {
        let i = self
            .requests
            .iter()
            .enumerate()
            .filter(|(_, (m, u, _, _))| m == method && u == url)
            .min_by_key(|(_, (_, _, ts, _))| (ts - ended_at).abs())
            .map(|(i, _)| i)?;
        Some(self.requests.remove(i).3)
    }

    fn take_console(&mut self, c: &ConsoleEntry) -> Option<String> {
        if c.level != ConsoleLevel::Error {
            return None;
        }
        let kind = match c.kind.as_deref() {
            Some("uncaught") => ErrorKind::Exception,
            Some("unhandledrejection") => ErrorKind::Rejection,
            _ => ErrorKind::Console,
        };
        let i = self.console.iter().position(|(k, ts, _)| *k == kind && (ts - c.ts).abs() <= 50)?;
        Some(self.console.remove(i).2)
    }
}

// ── Store ────────────────────────────────────────────────────────────────────

#[derive(Debug)]
struct TabFeed {
    counter: Arc<AtomicU64>,
    /// The newest `seq` this tab has handed out.
    last: u64,
    nav_id: u64,
    /// The URL of the newest navigation (kept when marks are cleared).
    current_url: String,
    /// Failed sub-resources from the Error Inbox, waiting for their row.
    resource_links: VecDeque<(String, String)>,
    navs: VecDeque<NavMark>,
    requests: VecDeque<NetRequest>,
    console: VecDeque<FeedConsoleEntry>,
    /// One performance record per document, oldest first.
    perf: VecDeque<PerfRecord>,
    /// Resource timing of a fetch/XHR whose request has not arrived (yet).
    unpaired: VecDeque<(String, PhaseTiming, Option<f64>)>,
    /// Resource ids handed out (`res-<n>`).
    resource_ids: u64,
}

impl TabFeed {
    fn new(counter: Arc<AtomicU64>) -> Self {
        Self {
            counter,
            last: 0,
            nav_id: 0,
            current_url: String::new(),
            resource_links: VecDeque::new(),
            navs: VecDeque::new(),
            requests: VecDeque::new(),
            console: VecDeque::new(),
            perf: VecDeque::new(),
            unpaired: VecDeque::new(),
            resource_ids: 0,
        }
    }

    /// `given` when the drain was already numbered (shared with the agent's
    /// log), else a fresh number from the shared counter.
    fn seq_or_next(&mut self, given: u64) -> u64 {
        let s = if given == 0 { self.counter.fetch_add(1, Ordering::Relaxed) + 1 } else { given };
        self.last = self.last.max(s);
        s
    }

    /// The navigation an entry stamped `ts` belongs to: the newest mark at or
    /// before it.
    fn nav_for(&self, ts: i64) -> u64 {
        self.navs.iter().rev().find(|n| n.ts <= ts).or(self.navs.front()).map_or(self.nav_id, |n| n.nav_id)
    }

    fn page_url_of(&self, nav_id: u64) -> String {
        self.navs.iter().rev().find(|n| n.nav_id == nav_id).map_or_else(|| self.current_url.clone(), |n| n.url.clone())
    }

    fn push_nav(&mut self, given_seq: u64, kind: NavKind, url: String, ts: i64) -> NavMark {
        self.nav_id += 1;
        let seq = self.seq_or_next(given_seq);
        self.current_url.clone_from(&url);
        let mark = NavMark { seq, nav_id: self.nav_id, url, ts, kind };
        if self.navs.len() >= MAX_NAVS {
            self.navs.pop_front();
        }
        self.navs.push_back(mark.clone());
        mark
    }

    /// Store (or replace, by id) a request: under `r.seq` when set, else a
    /// fresh one.
    fn put_request(&mut self, mut r: NetRequest, out: &mut Activity) {
        if let Some(i) = self.requests.iter().position(|x| x.id == r.id) {
            self.requests.remove(i);
        }
        r.seq = self.seq_or_next(r.seq);
        if self.requests.len() >= MAX_REQUESTS {
            self.requests.pop_front();
        }
        self.requests.push_back(r.clone());
        out.put_request(r);
    }

    /// The navigation a document that started at `ts` belongs to: the load
    /// or reload mark stamped with the same `timeOrigin`, else the newest
    /// mark before it (its own mark has not arrived yet; [`Self::relink_perf`]
    /// fixes that when it does).
    fn nav_for_document(&self, ts: i64) -> u64 {
        self.navs
            .iter()
            .rev()
            .find(|n| n.kind != NavKind::Spa && (n.ts - ts).abs() <= SAME_DOCUMENT_MS)
            .map_or_else(|| self.nav_for(ts), |n| n.nav_id)
    }

    /// Store a performance record (fresh `seq`, its document's `navId`).
    fn put_perf(&mut self, mut p: PerfRecord, out: &mut Activity) {
        p.nav_id = self.nav_for_document(p.ts);
        // The collector only reports changes; a repeat changes nothing.
        if self.perf.iter().any(|x| x.doc == p.doc && PerfRecord { seq: p.seq, updated_ts: p.updated_ts, ..x.clone() } == p) {
            return;
        }
        p.seq = self.seq_or_next(0);
        crate::perf::upsert(&mut self.perf, p.clone());
        out.put_perf(p);
    }

    /// A load/reload mark arrived after its document's performance record:
    /// move the record to it.
    fn relink_perf(&mut self, mark: &NavMark, out: &mut Activity) {
        let stale: Vec<PerfRecord> = self.perf.iter().filter(|p| (p.ts - mark.ts).abs() <= SAME_DOCUMENT_MS && p.nav_id != mark.nav_id).cloned().collect();
        for p in stale {
            self.put_perf(p, out);
        }
    }

    /// A new document: whatever the previous one left pending will never
    /// answer (its JS world is gone).
    fn cancel_pending_before(&mut self, nav_id: u64, out: &mut Activity) {
        let stale: Vec<NetRequest> = self.requests.iter().filter(|r| r.pending && r.nav_id < nav_id).cloned().collect();
        for mut r in stale {
            r.seq = 0;
            r.pending = false;
            r.failed = Some(CANCELED_BY_NAVIGATION.into());
            self.put_request(r, out);
        }
    }
}

#[derive(Debug, Default)]
pub struct DevFeed {
    tabs: Mutex<HashMap<String, TabFeed>>,
    counter: Arc<AtomicU64>,
    history: Mutex<PerfHistory>,
}

impl DevFeed {
    /// A feed with its own counter (tests). The app's feed lives in
    /// [`crate::hub::DevHub`] and shares its counter.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    #[must_use]
    pub fn with_counter(counter: Arc<AtomicU64>) -> Self {
        Self { tabs: Mutex::new(HashMap::new()), counter, history: Mutex::new(PerfHistory::default()) }
    }

    fn with<R>(&self, tab: &str, f: impl FnOnce(&mut TabFeed) -> R) -> R {
        let mut g = self.tabs.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let counter = &self.counter;
        let t = g.entry(tab.to_owned()).or_insert_with(|| TabFeed::new(Arc::clone(counter)));
        f(t)
    }

    fn read<R>(&self, tab: &str, f: impl FnOnce(Option<&TabFeed>) -> R) -> R {
        let g = self.tabs.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        f(g.get(tab))
    }

    /// Record a navigation the host saw itself (the drawer started watching
    /// a document whose own mark was never fed), unless the tab already has
    /// one.
    pub fn ensure_nav(&self, tab: &str, url: &str, ts: i64) -> Option<NavMark> {
        self.with(tab, |t| (t.nav_id == 0).then(|| t.push_nav(0, NavKind::Load, crate::capture::redact_url(url), ts)))
    }

    /// Ingest a page-world drain (numbered by [`crate::hub::DevHub::stamp_page`]
    /// when the agent's log takes it too). Navigation marks are always kept;
    /// requests and console entries only when `full` (the page ran the full
    /// capture). `links` are the drain's Error Inbox links.
    pub fn ingest_page(&self, tab: &str, drain: &PageDrain, full: bool, links: &mut ErrorLinks) -> Activity {
        let out = self.ingest_page_inner(tab, drain, full, links);
        self.remember_perf(tab, &out);
        out
    }

    fn ingest_page_inner(&self, tab: &str, drain: &PageDrain, full: bool, links: &mut ErrorLinks) -> Activity {
        self.with(tab, |t| {
            let mut out = Activity::default();
            for (url, gid) in links.resources.drain(..) {
                if t.resource_links.len() >= MAX_RESOURCE_LINKS {
                    t.resource_links.pop_front();
                }
                t.resource_links.push_back((url, gid));
            }
            let mut navs: Vec<&NavEvent> = drain.navs.iter().collect();
            navs.sort_by_key(|n| n.ts);
            for n in navs {
                let mark = t.push_nav(n.seq, n.kind, n.url.clone(), n.ts);
                if n.kind != NavKind::Spa {
                    t.cancel_pending_before(mark.nav_id, &mut out);
                    t.relink_perf(&mark, &mut out);
                }
                out.navigations.push(mark);
            }
            if !full {
                return out;
            }
            for p in &drain.pending {
                let Some(id) = p.extra.rid.clone() else { continue };
                // Already ended (a later drain was ingested first): keep the end.
                if t.requests.iter().any(|r| r.id == id && !r.pending) {
                    continue;
                }
                let nav_id = t.nav_for(p.ts);
                let mut r = api_request(p, id, nav_id, true);
                r.seq = p.seq;
                t.put_request(r, &mut out);
            }
            for e in &drain.network {
                let id = e.extra.rid.clone().unwrap_or_else(|| {
                    t.resource_ids += 1;
                    format!("api-{}", t.resource_ids)
                });
                let nav_id = t.nav_for(e.ts);
                let mut r = api_request(e, id, nav_id, false);
                r.seq = e.seq;
                #[allow(clippy::cast_possible_truncation)]
                let ended_at = e.ts + e.duration_ms.round() as i64;
                r.error_group_id = links.take_request(&r.method, &r.url, ended_at);
                if r.timing.is_none() {
                    if let Some(i) = t.unpaired.iter().rposition(|(u, _, _)| *u == r.url) {
                        if let Some((_, timing, size)) = t.unpaired.remove(i) {
                            r.timing = Some(timing);
                            r.size_bytes = r.size_bytes.or(size);
                        }
                    }
                }
                t.put_request(r, &mut out);
            }
            let mut folded: Vec<FeedConsoleEntry> = Vec::new();
            for c in &drain.console {
                let nav_id = t.nav_for(c.ts);
                let mut entry = console_entry(c, nav_id, t.page_url_of(nav_id));
                entry.seq = c.seq;
                entry.error_group_id = links.take_console(c);
                if let Some(last) = folded.last_mut() {
                    if last.level == entry.level
                        && last.text == entry.text
                        && last.source == entry.source
                        && last.nav_id == entry.nav_id
                        && entry.error_group_id.as_ref().is_none_or(|g| last.error_group_id.as_ref() == Some(g))
                    {
                        last.count = last.count.saturating_add(1);
                        continue;
                    }
                }
                folded.push(entry);
            }
            for mut c in folded {
                c.seq = t.seq_or_next(c.seq);
                if t.console.len() >= MAX_CONSOLE {
                    t.console.pop_front();
                }
                t.console.push_back(c.clone());
                out.entries.push(c);
            }
            out
        })
    }

    /// Ingest an isolated-world resource drain (resource timing, and the
    /// document request itself).
    pub fn ingest_resources(&self, tab: &str, drain: &ResourceDrain) -> Activity {
        let out = self.with(tab, |t| {
            let mut out = Activity::default();
            if let Some(p) = &drain.perf {
                t.put_perf(p.clone(), &mut out);
            }
            for res in &drain.resources {
                let Some(timing) = res.timing.as_ref() else { continue };
                let phases = phases(timing);
                let size = size_of(timing);
                if timing.initiator_type == "fetch" || timing.initiator_type == "xmlhttprequest" {
                    // The request itself comes from the page's fetch/XHR
                    // wrapper; this only adds its timing.
                    let found = t
                        .requests
                        .iter()
                        .rev()
                        .find(|r| matches!(r.kind, RequestKind::Fetch | RequestKind::Xhr) && !r.pending && r.timing.is_none() && r.url == res.url)
                        .cloned();
                    if let Some(mut r) = found {
                        r.timing = Some(phases);
                        r.size_bytes = r.size_bytes.or(size);
                        t.put_request(r, &mut out);
                    } else {
                        if t.unpaired.len() >= MAX_UNPAIRED {
                            t.unpaired.pop_front();
                        }
                        t.unpaired.push_back((res.url.clone(), phases, size));
                    }
                    continue;
                }
                t.resource_ids += 1;
                let id = format!("res-{}", t.resource_ids);
                let nav_id = t.nav_for(res.ts);
                let error_group_id = t.resource_links.iter().position(|(u, _)| *u == res.url).and_then(|i| t.resource_links.remove(i)).map(|(_, g)| g);
                let r = NetRequest {
                    seq: res.seq,
                    id,
                    nav_id,
                    method: "GET".into(),
                    url: res.url.clone(),
                    status: Some(res.status).filter(|s| *s > 0),
                    status_text: None,
                    kind: resource_kind(&timing.initiator_type, &res.url),
                    start_ts: res.ts,
                    duration_ms: Some(res.duration_ms),
                    size_bytes: size,
                    pending: false,
                    failed: (res.status >= 400).then(|| format!("HTTP {}", res.status)),
                    request_headers: Vec::new(),
                    response_headers: Vec::new(),
                    request_body_preview: None,
                    response_body_preview: None,
                    server_timing: None,
                    timing: Some(phases),
                    action: None,
                    initiator: Some(clean_text(&timing.initiator_type, 32, false)).filter(|i| !i.is_empty()),
                    error_group_id,
                };
                t.put_request(r, &mut out);
            }
            out
        });
        self.remember_perf(tab, &out);
        out
    }

    /// Record what an ingest changed in the per-page history.
    fn remember_perf(&self, tab: &str, out: &Activity) {
        if out.perf.is_empty() {
            return;
        }
        let mut h = self.history.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        for p in &out.perf {
            h.put(tab, p);
        }
    }

    /// Performance records after `since`, oldest first, and the tab's latest
    /// `seq`.
    #[must_use]
    pub fn perf(&self, tab: &str, since: u64) -> (Vec<PerfRecord>, u64) {
        self.read(tab, |t| {
            let Some(t) = t else { return (Vec::new(), 0) };
            let mut v: Vec<PerfRecord> = t.perf.iter().filter(|p| p.seq > since).cloned().collect();
            v.sort_by_key(|p| p.seq);
            (v, t.last)
        })
    }

    /// The last `limit` loads of the page `url` is on (origin + path), any
    /// tab, newest first.
    #[must_use]
    pub fn perf_history(&self, url: &str, limit: usize) -> Vec<PerfSample> {
        self.history.lock().unwrap_or_else(std::sync::PoisonError::into_inner).get(url, limit)
    }

    /// Requests after `since`, oldest first; with more than `limit`, the
    /// newest `limit`. Also the tab's latest `seq`.
    #[must_use]
    pub fn network(&self, tab: &str, since: u64, limit: Option<usize>) -> (Vec<NetRequest>, u64) {
        self.read(tab, |t| {
            let Some(t) = t else { return (Vec::new(), 0) };
            (newest_after(&t.requests, |r| r.seq, since, limit.unwrap_or(MAX_REQUESTS)), t.last)
        })
    }

    /// Console entries after `since`, as [`Self::network`].
    #[must_use]
    pub fn console(&self, tab: &str, since: u64, limit: Option<usize>) -> (Vec<FeedConsoleEntry>, u64) {
        self.read(tab, |t| {
            let Some(t) = t else { return (Vec::new(), 0) };
            (newest_after(&t.console, |c| c.seq, since, limit.unwrap_or(MAX_CONSOLE)), t.last)
        })
    }

    /// Navigation marks after `since`, oldest first.
    #[must_use]
    pub fn navigations(&self, tab: &str, since: u64) -> Vec<NavMark> {
        self.read(tab, |t| t.map(|t| t.navs.iter().filter(|n| n.seq > since).cloned().collect()).unwrap_or_default())
    }

    /// Empty part of a tab's history. `seq` keeps counting.
    pub fn clear(&self, tab: &str, what: ClearWhat) {
        let mut g = self.tabs.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        {
            let Some(t) = g.get_mut(tab) else { return };
            if matches!(what, ClearWhat::Network | ClearWhat::All) {
                t.requests.clear();
                t.unpaired.clear();
            }
            if matches!(what, ClearWhat::Console | ClearWhat::All) {
                t.console.clear();
            }
            if matches!(what, ClearWhat::Perf | ClearWhat::All) {
                t.perf.clear();
            }
            if what == ClearWhat::All {
                // `navId` keeps counting; new entries still get the current one.
                t.navs.clear();
            }
        }
    }

    /// Forget a tab entirely (closed).
    pub fn forget(&self, tab: &str) {
        self.tabs.lock().unwrap_or_else(std::sync::PoisonError::into_inner).remove(tab);
    }

    /// Drop a tab's loads from the per-page performance history (a private
    /// tab that closed).
    pub fn forget_perf_history_of(&self, tab: &str) {
        self.history.lock().unwrap_or_else(std::sync::PoisonError::into_inner).forget_tab(tab);
    }

    /// Keep only the tabs `keep` says yes to.
    pub fn retain(&self, keep: impl Fn(&str) -> bool) {
        self.tabs.lock().unwrap_or_else(std::sync::PoisonError::into_inner).retain(|t, _| keep(t));
    }

    /// Forget everything (Developer mode turned off), the per-page
    /// performance history included.
    pub fn clear_all(&self) {
        self.tabs.lock().unwrap_or_else(std::sync::PoisonError::into_inner).clear();
        self.history.lock().unwrap_or_else(std::sync::PoisonError::into_inner).clear();
    }
}

/// The newest `limit` items with `seq > since`, oldest first, cloning only
/// those: a buffer of thousands is not copied to return the last twenty.
/// Items are stored in `seq` order unless a caller supplied its own `seq`; the
/// sorted case walks from the back and stops early, the other sorts references.
fn newest_after<T: Clone>(items: &VecDeque<T>, seq_of: impl Fn(&T) -> u64, since: u64, limit: usize) -> Vec<T> {
    let limit = limit.max(1);
    let sorted = items.iter().zip(items.iter().skip(1)).all(|(a, b)| seq_of(a) <= seq_of(b));
    let mut out: Vec<T> = if sorted {
        items.iter().rev().take_while(|x| seq_of(x) > since).take(limit).cloned().collect()
    } else {
        let mut refs: Vec<&T> = items.iter().filter(|x| seq_of(x) > since).collect();
        refs.sort_by_key(|x| seq_of(x));
        let skip = refs.len().saturating_sub(limit);
        refs.into_iter().skip(skip).rev().cloned().collect()
    };
    out.reverse();
    out
}

/// A body preview: already redacted by `capture.rs`, cut to [`PREVIEW_BYTES`].
fn preview(body: Option<&String>) -> Option<String> {
    let b = body?;
    let mut cut = b.len().min(PREVIEW_BYTES);
    while !b.is_char_boundary(cut) {
        cut -= 1;
    }
    Some(if cut < b.len() { format!("{}…", &b[..cut]) } else { b.clone() })
}

fn header<'a>(pairs: &'a [(String, String)], name: &str) -> Option<&'a str> {
    pairs.iter().find(|(k, _)| k == name).map(|(_, v)| v.as_str())
}

fn phases(t: &Timing) -> PhaseTiming {
    if !t.detailed {
        return PhaseTiming { restricted: true, ..PhaseTiming::default() };
    }
    let p = |v: f64| Some(v);
    PhaseTiming {
        queue_ms: p(t.queue),
        dns_ms: p(t.dns),
        connect_ms: p(t.connect),
        tls_ms: p(t.tls),
        ttfb_ms: p(t.ttfb),
        download_ms: p(t.download),
        restricted: false,
    }
}

fn size_of(t: &Timing) -> Option<f64> {
    [t.transfer_size, t.encoded_body_size, t.decoded_body_size].into_iter().find(|s| *s > 0.0)
}

/// A fetch/XHR as the drawer shows it.
fn api_request(e: &NetworkEntry, id: String, nav_id: u64, pending: bool) -> NetRequest {
    let api = matches!(e.kind, NetKind::Fetch | NetKind::Xhr);
    let failed = if pending {
        None
    } else {
        e.error.clone().or_else(|| (api && e.status == 0).then(|| "no response (network error, CORS or canceled)".to_owned()))
    };
    let response_headers = e.response_headers.clone();
    let size_bytes = e
        .timing
        .as_ref()
        .and_then(size_of)
        .or_else(|| header(&response_headers, "content-length").and_then(|v| v.trim().parse::<f64>().ok()).filter(|n| n.is_finite() && *n >= 0.0));
    let server_timing = header(&response_headers, "server-timing").map(parse_server_timing).filter(|t| !t.is_empty());
    NetRequest {
        seq: 0,
        id,
        nav_id,
        method: e.method.clone().unwrap_or_else(|| "GET".into()),
        url: e.url.clone(),
        status: Some(e.status).filter(|s| !pending && *s > 0),
        status_text: if pending { None } else { e.extra.status_text.clone() },
        kind: match e.kind {
            NetKind::Xhr => RequestKind::Xhr,
            _ => RequestKind::Fetch,
        },
        start_ts: e.ts,
        duration_ms: (!pending).then_some(e.duration_ms),
        size_bytes: if pending { None } else { size_bytes },
        pending,
        failed,
        request_headers: e.request_headers.clone(),
        response_headers,
        request_body_preview: preview(e.request_body.as_ref()),
        response_body_preview: preview(e.response_body.as_ref()),
        server_timing,
        timing: e.timing.as_ref().map(phases),
        action: e.extra.action.clone(),
        initiator: e.extra.initiator.clone(),
        error_group_id: None,
    }
}

fn console_entry(c: &ConsoleEntry, nav_id: u64, page_url: String) -> FeedConsoleEntry {
    let source = match (&c.source, c.line) {
        (Some(url), Some(line)) => Some(ConsoleSource { url: url.clone(), line, col: c.column.unwrap_or(0) }),
        _ => c.caller.as_ref().map(|s| ConsoleSource { url: s.url.clone(), line: s.line, col: s.col }),
    };
    FeedConsoleEntry {
        seq: 0,
        nav_id,
        level: c.level,
        text: crate::redact::redact_text(&c.text),
        ts: c.ts,
        source,
        stack: c.stack.as_deref().map(crate::redact::redact_text),
        page_url,
        count: 1,
        error_group_id: None,
    }
}

/// What a resource-timing entry is, from its initiator and its URL's extension.
fn resource_kind(initiator: &str, url: &str) -> RequestKind {
    let path = url.split(['?', '#']).next().unwrap_or(url).to_ascii_lowercase();
    let ext = path.rsplit_once('.').map(|(_, e)| e).filter(|e| !e.contains('/')).unwrap_or("");
    let by_ext = match ext {
        "js" | "mjs" | "cjs" => Some(RequestKind::Script),
        "css" => Some(RequestKind::Stylesheet),
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "avif" | "svg" | "ico" | "bmp" => Some(RequestKind::Image),
        "woff" | "woff2" | "ttf" | "otf" | "eot" => Some(RequestKind::Font),
        _ => None,
    };
    match initiator {
        "navigation" | "iframe" | "frame" => RequestKind::Document,
        "script" => RequestKind::Script,
        "img" | "image" => RequestKind::Image,
        "link" | "css" => by_ext.unwrap_or(if initiator == "link" { RequestKind::Stylesheet } else { RequestKind::Other }),
        _ => by_ext.unwrap_or(RequestKind::Other),
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn newest_after_returns_the_last_items_in_order_sorted_or_not() {
        use super::newest_after;
        use std::collections::VecDeque;
        let sorted: VecDeque<u64> = (1..=10).collect();
        let id = |x: &u64| *x;
        assert_eq!(newest_after(&sorted, id, 0, 3), [8, 9, 10]);
        assert_eq!(newest_after(&sorted, id, 8, 5), [9, 10]);
        assert_eq!(newest_after(&sorted, id, 10, 5), Vec::<u64>::new());
        assert_eq!(newest_after(&sorted, id, 0, 0), [10], "a limit of 0 is 1, as before");
        // A caller-supplied seq can put an item out of order.
        let mixed: VecDeque<u64> = [1, 2, 7, 3, 4, 9, 5].into_iter().collect();
        assert_eq!(newest_after(&mixed, id, 2, 3), [5, 7, 9]);
        assert_eq!(newest_after(&mixed, id, 0, 100), [1, 2, 3, 4, 5, 7, 9]);
    }

    use super::*;
    use crate::capture::{parse_page_drain, parse_resource_drain};
    use serde_json::{json, Value};

    const NOW: i64 = 1_800_000_000_000;

    fn drain(v: &Value) -> PageDrain {
        parse_page_drain(&v.to_string(), NOW + 60_000).unwrap()
    }

    fn fetch(rid: &str, url: &str, ts: i64, status: u16) -> Value {
        json!({"kind": "fetch", "rid": rid, "method": "GET", "url": url, "ts": ts, "status": status, "duration": 12,
               "requestHeaders": [["authorization", "Bearer x"], ["accept", "application/json"]],
               "responseHeaders": [["content-type", "application/json"], ["server-timing", "db;dur=53.2;desc=\"Query\", app;dur=47"], ["content-length", "17"]],
               "responseBody": "{\"token\":\"secret-value-1234567890\",\"ok\":true}"})
    }

    #[test]
    fn history_survives_reloads_with_one_nav_id_per_document() {
        let feed = DevFeed::new();
        feed.ingest_page("t", &drain(&json!({
            "navs": [{"kind": "load", "url": "http://localhost:4555/a", "ts": NOW}],
            "net": [fetch("d1-1", "http://localhost:4555/api/one", NOW + 10, 200)],
            "con": [{"level": "log", "text": "first page", "ts": NOW + 20}],
        })), true, &mut ErrorLinks::default());
        feed.ingest_page("t", &drain(&json!({
            "navs": [{"kind": "reload", "url": "http://localhost:4555/a", "ts": NOW + 1000}],
            "net": [fetch("d2-1", "http://localhost:4555/api/one", NOW + 1010, 500)],
            "con": [{"level": "warn", "text": "second page", "ts": NOW + 1020}],
        })), true, &mut ErrorLinks::default());
        let (reqs, last) = feed.network("t", 0, None);
        assert_eq!(reqs.len(), 2, "the reload kept the first page's request");
        assert_eq!((reqs[0].nav_id, reqs[1].nav_id), (1, 2));
        let navs = feed.navigations("t", 0);
        assert_eq!(navs.iter().map(|n| n.kind).collect::<Vec<_>>(), [NavKind::Load, NavKind::Reload]);
        let (con, _) = feed.console("t", 0, None);
        assert_eq!(con.iter().map(|c| (c.nav_id, c.text.as_str())).collect::<Vec<_>>(), [(1, "first page"), (2, "second page")]);
        assert_eq!(con[0].page_url, "http://localhost:4555/a");
        // seq is per tab and monotonic across everything.
        let mut seqs: Vec<u64> = reqs.iter().map(|r| r.seq).chain(con.iter().map(|c| c.seq)).chain(navs.iter().map(|n| n.seq)).collect();
        seqs.sort_unstable();
        seqs.dedup();
        assert_eq!(seqs.len(), 6);
        assert_eq!(*seqs.last().unwrap(), last);
        // since filters.
        assert_eq!(feed.network("t", reqs[0].seq, None).0.len(), 1);
    }

    #[test]
    fn requests_are_redacted_previewed_and_shaped() {
        let feed = DevFeed::new();
        let a = feed.ingest_page("t", &drain(&json!({"net": [fetch("d1-1", "http://h/api/x?access_token=abc&q=1", NOW, 200)]})), true, &mut ErrorLinks::default());
        let r = &a.requests[0];
        assert_eq!(r.id, "d1-1");
        assert!(!r.url.contains("abc") && r.url.contains("q=1"), "{}", r.url);
        assert_eq!(r.request_headers[0], ("authorization".into(), crate::redact::REDACTED.into()));
        let body = r.response_body_preview.as_deref().unwrap();
        assert!(!body.contains("secret-value") && body.contains("\"ok\":true"), "{body}");
        assert_eq!(r.server_timing.as_ref().unwrap()[0].name, "db");
        assert_eq!(r.size_bytes, Some(17.0));
        assert_eq!(r.kind, RequestKind::Fetch);
        assert!(!r.pending);
        let v = serde_json::to_value(r).unwrap();
        for k in ["seq", "id", "navId", "method", "url", "status", "kind", "startTs", "durationMs", "pending", "requestHeaders", "responseHeaders", "serverTiming"] {
            assert!(v.get(k).is_some(), "{k} missing: {v}");
        }
    }

    #[test]
    fn previews_are_capped_at_8_kb() {
        let feed = DevFeed::new();
        let mut f = fetch("d-1", "http://h/big", NOW, 200);
        f["responseBody"] = json!("é".repeat(9000));
        let a = feed.ingest_page("t", &drain(&json!({"net": [f]})), true, &mut ErrorLinks::default());
        let p = a.requests[0].response_body_preview.as_deref().unwrap();
        assert!(p.len() <= PREVIEW_BYTES + '…'.len_utf8() && p.ends_with('…'));
    }

    #[test]
    fn pending_requests_are_replaced_when_they_end_and_canceled_by_a_navigation() {
        let feed = DevFeed::new();
        let mut p1 = fetch("d1-1", "http://h/slow", NOW, 0);
        p1.as_object_mut().unwrap().remove("status");
        let a = feed.ingest_page("t", &drain(&json!({"navs": [{"kind":"load","url":"http://h/","ts": NOW - 5}], "pend": [p1.clone(), fetch("d1-2", "http://h/never", NOW, 0)]})), true, &mut ErrorLinks::default());
        assert!(a.requests.iter().all(|r| r.pending && r.status.is_none() && r.duration_ms.is_none()));
        let b = feed.ingest_page("t", &drain(&json!({"net": [fetch("d1-1", "http://h/slow", NOW, 200)]})), true, &mut ErrorLinks::default());
        assert_eq!(b.requests.len(), 1);
        assert!(!b.requests[0].pending && b.requests[0].status == Some(200));
        let (all, _) = feed.network("t", 0, None);
        assert_eq!(all.len(), 2, "one row per id");
        // A pending report that arrives after its end is ignored.
        let late = feed.ingest_page("t", &drain(&json!({"pend": [p1]})), true, &mut ErrorLinks::default());
        assert!(late.requests.is_empty());
        // The reload cancels what the old document left pending.
        let c = feed.ingest_page("t", &drain(&json!({"navs": [{"kind":"reload","url":"http://h/","ts": NOW + 100}]})), true, &mut ErrorLinks::default());
        assert_eq!(c.requests.len(), 1);
        assert_eq!(c.requests[0].id, "d1-2");
        assert_eq!(c.requests[0].failed.as_deref(), Some(CANCELED_BY_NAVIGATION));
        assert!(!c.requests[0].pending);
    }

    #[test]
    fn errors_only_drains_keep_navigations_but_no_activity() {
        let feed = DevFeed::new();
        let a = feed.ingest_page("t", &drain(&json!({
            "navs": [{"kind": "load", "url": "http://h/", "ts": NOW}],
            "net": [fetch("d-1", "http://h/x", NOW, 200)],
            "con": [{"level": "log", "text": "x", "ts": NOW}],
        })), false, &mut ErrorLinks::default());
        assert_eq!(a.navigations.len(), 1);
        assert!(a.requests.is_empty() && a.entries.is_empty());
        assert!(feed.network("t", 0, None).0.is_empty());
    }

    #[test]
    fn resource_timing_pairs_with_api_calls_and_classifies_the_rest() {
        let feed = DevFeed::new();
        feed.ingest_page("t", &drain(&json!({"navs": [{"kind":"load","url":"http://h/","ts": NOW}], "net": [fetch("d-1", "http://h/api/x", NOW + 5, 200)]})), true, &mut ErrorLinks::default());
        let res = parse_resource_drain(&json!({"resources": [
            {"url": "http://h/api/x", "initiatorType": "fetch", "duration": 10, "ttfb": 4, "dns": 1, "detailedTiming": true, "transferSize": 300, "ts": NOW + 5},
            {"url": "http://h/", "initiatorType": "navigation", "duration": 30, "responseStatus": 200, "detailedTiming": true, "ts": NOW},
            {"url": "http://h/app.js?v=1", "initiatorType": "script", "duration": 3, "ts": NOW + 1},
            {"url": "http://h/site.css", "initiatorType": "link", "duration": 3, "ts": NOW + 1},
            {"url": "http://cdn/f.woff2", "initiatorType": "css", "duration": 3, "ts": NOW + 1},
            {"url": "http://h/logo.png", "initiatorType": "img", "duration": 3, "responseStatus": 404, "ts": NOW + 1},
            {"url": "http://h/later", "initiatorType": "xmlhttprequest", "duration": 3, "detailedTiming": true, "ttfb": 2, "ts": NOW + 1},
        ]}), NOW + 60_000);
        let a = feed.ingest_resources("t", &res);
        let kinds: Vec<(RequestKind, &str)> = a.requests.iter().map(|r| (r.kind, r.url.as_str())).collect();
        assert_eq!(kinds, [
            (RequestKind::Fetch, "http://h/api/x"),
            (RequestKind::Document, "http://h/"),
            (RequestKind::Script, "http://h/app.js?v=1"),
            (RequestKind::Stylesheet, "http://h/site.css"),
            (RequestKind::Font, "http://cdn/f.woff2"),
            (RequestKind::Image, "http://h/logo.png"),
        ]);
        assert_eq!(a.requests[0].id, "d-1", "same id, re-reported with its timing");
        assert_eq!(a.requests[0].timing.as_ref().unwrap().ttfb_ms, Some(4.0));
        assert_eq!(a.requests[5].failed.as_deref(), Some("HTTP 404"));
        assert!(a.requests[1..].iter().all(|r| r.nav_id == 1));
        // Timing that came first waits for its request.
        let b = feed.ingest_page("t", &drain(&json!({"net": [{"kind": "xhr", "rid": "d-2", "url": "http://h/later", "ts": NOW + 1, "status": 200}]})), true, &mut ErrorLinks::default());
        assert_eq!(b.requests[0].timing.as_ref().unwrap().ttfb_ms, Some(2.0));
        assert_eq!(b.requests[0].kind, RequestKind::Xhr);
    }

    #[test]
    fn console_is_redacted_folded_and_located() {
        let feed = DevFeed::new();
        let a = feed.ingest_page("t", &drain(&json!({"con": [
            {"level": "log", "text": "token=abcdef123456789 ready", "ts": NOW, "at": "init@http://localhost:4555/app.js:12:5"},
            {"level": "log", "text": "tick", "ts": NOW, "at": "f@http://localhost:4555/app.js:20:1"},
            {"level": "log", "text": "tick", "ts": NOW, "at": "f@http://localhost:4555/app.js:20:1"},
            {"level": "error", "kind": "uncaught", "text": "TypeError: x", "source": "http://localhost:4555/b.js", "line": 3, "column": 9, "stack": "f@http://localhost:4555/b.js:3:9", "ts": NOW},
        ]})), true, &mut ErrorLinks::default());
        assert_eq!(a.entries.len(), 3);
        assert!(!a.entries[0].text.contains("abcdef123456789"), "{}", a.entries[0].text);
        assert_eq!(a.entries[0].source, Some(ConsoleSource { url: "http://localhost:4555/app.js".into(), line: 12, col: 5 }));
        assert_eq!(a.entries[1].count, 2);
        assert_eq!(a.entries[2].source.as_ref().unwrap().line, 3);
        let v = serde_json::to_value(&a.entries[2]).unwrap();
        for k in ["seq", "navId", "level", "text", "ts", "source", "stack", "pageUrl", "count"] {
            assert!(v.get(k).is_some(), "{k} missing: {v}");
        }
    }

    #[test]
    fn buffers_are_bounded_and_clear_keeps_seq() {
        let feed = DevFeed::new();
        let con: Vec<Value> = (0..1000).map(|i| json!({"level": "log", "text": format!("m{i}"), "ts": NOW})).collect();
        for _ in 0..3 {
            feed.ingest_page("t", &drain(&json!({ "con": con })), true, &mut ErrorLinks::default());
        }
        let (all, last) = feed.console("t", 0, None);
        assert_eq!(all.len(), MAX_CONSOLE);
        assert_eq!(all.last().unwrap().seq, last);
        assert_eq!(feed.console("t", 0, Some(5)).0.len(), 5, "limit keeps the newest");
        feed.clear("t", ClearWhat::Console);
        assert!(feed.console("t", 0, None).0.is_empty());
        let (_, after) = feed.console("t", 0, None);
        assert_eq!(after, last, "seq is not reset");
        feed.forget("t");
        assert_eq!(feed.console("t", 0, None), (Vec::new(), 0));
    }

    #[test]
    fn clearing_network_or_console_keeps_navigations_and_all_drops_them() {
        let feed = DevFeed::new();
        let d = drain(&json!({"navs": [{"kind": "load", "url": "http://h/", "ts": NOW}], "net": [fetch("d-1", "http://h/x", NOW + 1, 200)], "con": [{"level": "log", "text": "x", "ts": NOW + 1}]}));
        feed.ingest_page("t", &d, true, &mut ErrorLinks::default());
        feed.clear("t", ClearWhat::Network);
        feed.clear("t", ClearWhat::Console);
        assert_eq!(feed.navigations("t", 0).len(), 1);
        feed.clear("t", ClearWhat::All);
        assert!(feed.navigations("t", 0).is_empty());
        // Later entries still belong to the current navigation and page.
        let a = feed.ingest_page("t", &drain(&json!({"con": [{"level": "log", "text": "y", "ts": NOW + 2}]})), true, &mut ErrorLinks::default());
        assert_eq!((a.entries[0].nav_id, a.entries[0].page_url.as_str()), (1, "http://h/"));
        assert!(feed.ensure_nav("t", "http://h/", NOW).is_none(), "the tab has had a navigation");
    }

    #[test]
    fn ensure_nav_only_marks_a_tab_without_one() {
        let feed = DevFeed::new();
        assert!(feed.ensure_nav("t", "http://h/?api_key=k", NOW).is_some());
        assert!(feed.ensure_nav("t", "http://h/", NOW).is_none());
        assert!(!feed.navigations("t", 0)[0].url.contains("api_key=k"));
    }

    fn perf_drain(doc: &str, url: &str, origin: i64, phase: &str, lcp: f64) -> ResourceDrain {
        parse_resource_drain(&json!({"resources": [], "perf": {
            "doc": doc, "url": url, "timeOrigin": origin, "phase": phase,
            "types": ["event", "largest-contentful-paint", "navigation", "paint", "resource"],
            "nav": {"type": "navigate", "ttfb": 90, "dcl": 200, "load": 400, "transfer": 1000},
            "fcp": 150, "lcp": lcp, "interactions": 0, "res": {}
        }}), NOW + 60_000)
    }

    #[test]
    #[allow(clippy::many_single_char_names)]
    fn perf_records_follow_their_document_across_reloads_and_bump_seq() {
        let feed = DevFeed::new();
        feed.ingest_page("t", &drain(&json!({"navs": [{"kind": "load", "url": "http://h/a", "ts": NOW}]})), true, &mut ErrorLinks::default());
        let a = feed.ingest_resources("t", &perf_drain("doc1", "http://h/a", NOW, "loading", 0.0));
        assert_eq!(a.perf.len(), 1);
        let first = a.perf[0].clone();
        assert_eq!(first.nav_id, 1);
        assert_eq!(first.vitals.lcp.status, crate::perf::MetricStatus::Pending);
        // A repeat is not an update.
        assert!(feed.ingest_resources("t", &perf_drain("doc1", "http://h/a", NOW, "loading", 0.0)).perf.is_empty());
        // An update of the same document: same row, new seq.
        let b = feed.ingest_resources("t", &perf_drain("doc1", "http://h/a", NOW, "loaded", 1200.0));
        assert!(b.perf[0].seq > first.seq);
        assert_eq!(b.perf[0].vitals.lcp.value, Some(1200.0));
        let (all, last) = feed.perf("t", 0);
        assert_eq!(all.len(), 1);
        assert_eq!(last, b.perf[0].seq);
        assert!(feed.perf("t", b.perf[0].seq).0.is_empty(), "since filters");
        // The reload's record arrives before its navigation mark: it is
        // relinked when the mark comes.
        let c = feed.ingest_resources("t", &perf_drain("doc2", "http://h/a", NOW + 5000, "loaded", 900.0));
        assert_eq!(c.perf[0].nav_id, 1, "no mark yet: the newest navigation");
        let d = feed.ingest_page("t", &drain(&json!({"navs": [{"kind": "reload", "url": "http://h/a", "ts": NOW + 5000}]})), true, &mut ErrorLinks::default());
        assert_eq!(d.navigations[0].nav_id, 2);
        assert_eq!(d.perf.len(), 1);
        assert_eq!(d.perf[0].nav_id, 2);
        let (all, _) = feed.perf("t", 0);
        assert_eq!(all.iter().map(|p| p.nav_id).collect::<Vec<_>>(), [1, 2]);
        // History by page, newest first, also after the tab is gone.
        feed.forget("t");
        let h = feed.perf_history("http://h/a?x=1", 10);
        assert_eq!(h.iter().map(|s| (s.nav_id, s.vitals.lcp.value)).collect::<Vec<_>>(), [(2, Some(900.0)), (1, Some(1200.0))]);
        assert!(feed.perf("t", 0).0.is_empty());
        feed.clear_all();
        assert!(feed.perf_history("http://h/a", 10).is_empty());
    }

    #[test]
    fn a_private_tabs_loads_leave_the_perf_history_but_others_stay() {
        let feed = DevFeed::new();
        feed.ingest_resources("priv", &perf_drain("d1", "http://secret.test/a", NOW, "loaded", 100.0));
        feed.ingest_resources("other", &perf_drain("d2", "http://h/a", NOW, "loaded", 200.0));
        feed.ingest_resources("other", &perf_drain("d3", "http://secret.test/a", NOW + 9000, "loaded", 300.0));
        feed.forget_perf_history_of("priv");
        let h = feed.perf_history("http://secret.test/a", 10);
        assert_eq!(h.len(), 1, "only the other tab's load stays");
        assert_eq!(h[0].tab_id, "other");
        assert_eq!(feed.perf_history("http://h/a", 10).len(), 1);
    }

    #[test]
    fn clearing_perf_keeps_the_rest_and_activity_reports_it() {
        let feed = DevFeed::new();
        let a = feed.ingest_resources("t", &perf_drain("d", "http://h/", NOW, "loaded", 100.0));
        let v = serde_json::to_value(&a).unwrap();
        assert_eq!(v["perf"][0]["vitals"]["lcp"]["rating"], "good");
        assert_eq!(ClearWhat::parse("perf"), Some(ClearWhat::Perf));
        feed.clear("t", ClearWhat::Perf);
        assert!(feed.perf("t", 0).0.is_empty());
        assert_eq!(feed.perf_history("http://h/", 5).len(), 1, "the history is not the tab's list");
    }

    #[test]
    fn withheld_resource_timing_is_marked_restricted() {
        let feed = DevFeed::new();
        let res = parse_resource_drain(&json!({"resources": [
            {"url": "https://cdn.other/x.js", "initiatorType": "script", "duration": 30, "detailedTiming": false, "ts": NOW},
            {"url": "http://h/y.js", "initiatorType": "script", "duration": 30, "detailedTiming": true, "queue": 4, "ttfb": 9, "ts": NOW},
        ]}), NOW + 60_000);
        let a = feed.ingest_resources("t", &res);
        let t0 = a.requests[0].timing.as_ref().unwrap();
        assert!(t0.restricted && t0.ttfb_ms.is_none());
        let t1 = a.requests[1].timing.as_ref().unwrap();
        assert!(!t1.restricted && t1.queue_ms == Some(4.0));
        let v = serde_json::to_value(t1).unwrap();
        assert!(v.get("restricted").is_none(), "only sent when true: {v}");
    }

    #[test]
    fn activity_payload_omits_empty_lists() {
        let a = Activity::default();
        assert_eq!(serde_json::to_value(&a).unwrap(), json!({}));
        assert!(a.is_empty());
    }
}
