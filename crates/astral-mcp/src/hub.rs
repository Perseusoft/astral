//! `DevHub`: the one store of captured network and console activity.
//!
//! One capture, two consumers. The MCP tools read it today; the human Dev
//! panel will read the same buffers through Tauri commands, so what the user
//! sees and what the agent sees cannot disagree.
//!
//! Per tab, bounded ([`MAX_ENTRIES_PER_TAB`] of each kind, oldest dropped and
//! counted), cleared when the tab closes. Entries get a monotonically
//! increasing `seq` on ingest, which is what `since` filters on.
//!
//! The user's devtools drawer reads [`DevHub::feed`], which draws its `seq`
//! from the same counter: a request or console entry the agent's log also
//! holds has the same `seq` in both ([`DevHub::stamp_page`] numbers a drain
//! once, before either store takes it), so "request seq 9 in panel-1" means
//! the same thing to the user and to an agent.

use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use serde::Serialize;

use crate::capture::{ConsoleEntry, ConsoleLevel, NetKind, NetworkEntry, PageDrain, ResourceDrain};
use crate::errors::{ErrorGroup, ErrorStore};
use crate::sourcemaps::SourceMapCache;

pub const MAX_ENTRIES_PER_TAB: usize = 1000;

#[derive(Debug, Default)]
struct TabLog {
    network: VecDeque<NetworkEntry>,
    console: VecDeque<ConsoleEntry>,
    dropped_network: u64,
    dropped_console: u64,
    inflight: u32,
    /// Epoch ms of the last fetch/XHR or resource activity seen.
    last_activity_ms: i64,
}

/// What `network_requests` asks for.
#[derive(Debug, Clone, Default)]
pub struct NetworkQuery {
    pub since: u64,
    /// Substring of the URL (case-insensitive).
    pub filter: Option<String>,
    /// `None` = all; `Some(&[Fetch, Xhr])` = API calls only.
    pub kinds: Option<Vec<NetKind>>,
    pub limit: usize,
    pub status: Option<StatusFilter>,
    /// Only requests that took at least this long.
    pub min_duration_ms: Option<f64>,
    /// Upper-case HTTP method. Resource entries (no captured method) count
    /// as `GET`.
    pub method: Option<String>,
    /// Exactly this entry (the `seq` the user's devtools drawer shows).
    pub seq: Option<u64>,
    /// Exactly this fetch/XHR, by the request id the drawer shows.
    pub id: Option<String>,
}

/// The `status` filter of `network_requests`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StatusFilter {
    /// Answered >= 400, or no answer at all (an error, or an API call with
    /// status 0).
    Error,
    /// Everything that is not [`StatusFilter::Error`].
    Ok,
    /// An inclusive status range: `500`, `5xx`, `400-499`.
    Range(u16, u16),
}

impl StatusFilter {
    /// `error` | `ok` | `404` | `5xx` | `400-499`.
    #[must_use]
    pub fn parse(s: &str) -> Option<Self> {
        let s = s.trim().to_ascii_lowercase();
        match s.as_str() {
            "error" | "errors" | "failed" => return Some(Self::Error),
            "ok" | "success" => return Some(Self::Ok),
            _ => {}
        }
        if let Some(d) = s.strip_suffix("xx").filter(|d| d.len() == 1) {
            let d: u16 = d.parse().ok().filter(|d| (1..=9).contains(d))?;
            return Some(Self::Range(d * 100, d * 100 + 99));
        }
        if let Some((a, b)) = s.split_once('-') {
            let (a, b): (u16, u16) = (a.trim().parse().ok()?, b.trim().parse().ok()?);
            return (a <= b && b <= 999).then_some(Self::Range(a, b));
        }
        let n: u16 = s.parse().ok().filter(|n| *n <= 999)?;
        Some(Self::Range(n, n))
    }

    #[must_use]
    pub fn matches(self, e: &NetworkEntry) -> bool {
        match self {
            Self::Error => is_failed(e),
            Self::Ok => !is_failed(e),
            Self::Range(a, b) => (a..=b).contains(&e.status),
        }
    }
}

/// Did a request fail: answered >= 400, or got no answer (an error, or an
/// API call that ended with status 0)?
#[must_use]
pub fn is_failed(e: &NetworkEntry) -> bool {
    e.error.is_some() || e.status >= 400 || (is_api(e.kind) && e.status == 0)
}

#[derive(Debug, Clone, Default)]
pub struct ConsoleQuery {
    pub since: u64,
    /// `None` = every level.
    pub levels: Option<Vec<ConsoleLevel>>,
    pub limit: usize,
    /// Exactly this entry (the `seq` the user's devtools drawer shows).
    pub seq: Option<u64>,
}

/// Latency of one endpoint.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EndpointStats {
    /// `GET https://api.example/users/:id`, or `img https://cdn.example/a.png`
    /// for a resource with no captured method.
    pub endpoint: String,
    pub count: usize,
    pub errors: usize,
    pub p50_ms: f64,
    pub p95_ms: f64,
    pub max_ms: f64,
    pub total_bytes: f64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkStats {
    pub requests: usize,
    pub dropped: u64,
    pub endpoints: Vec<EndpointStats>,
}

#[derive(Debug)]
pub struct DevHub {
    /// Which stream messages the agent itself sent (see `streams`).
    agent_sends: crate::streams::AgentSends,
    inner: Mutex<HashMap<String, TabLog>>,
    /// The one `seq` counter, shared with [`Self::feed`].
    seq: Arc<AtomicU64>,
    /// The Error Inbox, fed by the same drains.
    pub errors: ErrorStore,
    /// Parsed source maps of local dev servers, for the inbox.
    pub sourcemaps: SourceMapCache,
    /// The user's devtools drawer history. Separate from the agent's log
    /// above; never read by an MCP tool.
    pub feed: crate::feed::DevFeed,
    /// The agent's page-performance records and per-page history
    /// (`page_performance`): copies of what the feed numbered, taken only
    /// while an agent may reach the tab.
    perf: Mutex<crate::perf::PerfBook>,
    /// Ids of tabs that were shared when they closed (newest last, bounded).
    /// Only ids the agent already saw, so a hint can say "that tab is gone".
    closed_shared: Mutex<VecDeque<String>>,
    /// Popup windows a tab opened that the agent has not been told about:
    /// (opener tab id, origin only). Bounded.
    popups: Mutex<VecDeque<(String, String)>>,
    /// Per tab: the counter's value when the agent's log began to be kept
    /// (the tab became one an agent may read). The user's feed holds items
    /// numbered at or below it that the agent never could read.
    reach_floor: Mutex<HashMap<String, u64>>,
}

fn push_bounded<T>(q: &mut VecDeque<T>, item: T, dropped: &mut u64) {
    if q.len() >= MAX_ENTRIES_PER_TAB {
        q.pop_front();
        *dropped += 1;
    }
    q.push_back(item);
}

fn is_api(kind: NetKind) -> bool {
    matches!(kind, NetKind::Fetch | NetKind::Xhr)
}

fn initiator_is_api(e: &NetworkEntry) -> bool {
    e.timing.as_ref().is_some_and(|t| t.initiator_type == "fetch" || t.initiator_type == "xmlhttprequest")
}

impl Default for DevHub {
    fn default() -> Self {
        let seq = Arc::new(AtomicU64::new(0));
        Self {
            agent_sends: crate::streams::AgentSends::default(),
            inner: Mutex::new(HashMap::new()),
            feed: crate::feed::DevFeed::with_counter(Arc::clone(&seq)),
            seq,
            errors: ErrorStore::default(),
            sourcemaps: SourceMapCache::default(),
            perf: Mutex::new(crate::perf::PerfBook::default()),
            closed_shared: Mutex::new(VecDeque::new()),
            popups: Mutex::new(VecDeque::new()),
            reach_floor: Mutex::new(HashMap::new()),
        }
    }
}

impl DevHub {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// The agent's own stream sends, kept per hub.
    #[must_use]
    pub fn agent_sends(&self) -> &crate::streams::AgentSends {
        &self.agent_sends
    }

    fn next_seq(&self) -> u64 {
        self.seq.fetch_add(1, Ordering::Relaxed) + 1
    }

    fn last_seq(&self) -> u64 {
        self.seq.load(Ordering::Relaxed)
    }

    fn with<R>(&self, f: impl FnOnce(&mut HashMap<String, TabLog>) -> R) -> R {
        let mut g = self.inner.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        f(&mut g)
    }

    /// Number a page drain's requests and console entries once, so the
    /// agent's log and the user's feed give each the same `seq`.
    /// Navigation marks and request starts are numbered first, so a
    /// document's mark sorts before what happened in it.
    pub fn stamp_page(&self, drain: &mut PageDrain) {
        drain.navs.sort_by_key(|n| n.ts);
        for n in &mut drain.navs {
            n.seq = self.next_seq();
        }
        for p in &mut drain.pending {
            p.seq = self.next_seq();
        }
        for e in &mut drain.network {
            e.seq = self.next_seq();
        }
        for c in &mut drain.console {
            c.seq = self.next_seq();
        }
    }

    /// Number a resource drain's entries once (see [`Self::stamp_page`]).
    pub fn stamp_resources(&self, drain: &mut ResourceDrain) {
        for r in &mut drain.agent_requests {
            r.seq = self.next_seq();
        }
        for r in &mut drain.resources {
            r.seq = self.next_seq();
        }
    }

    /// Ingest a page-world drain (fetch/XHR/console).
    ///
    /// A fetch/XHR entry whose URL matches a not-yet-paired resource entry of
    /// the same initiator gets that entry's timing, and the resource entry is
    /// removed — one row per request, not two.
    ///
    /// The drain's error events go to the Error Inbox; the groups they
    /// created or updated are returned.
    pub fn ingest_page(&self, tab: &str, mut drain: PageDrain, now_ms: i64) -> Vec<ErrorGroup> {
        let errors = std::mem::take(&mut drain.errors);
        if drain.dropped_errors > 0 {
            tracing::debug!(tab, dropped = drain.dropped_errors, "devmcp: the page dropped error events between drains");
        }
        self.with(|tabs| {
            let log = tabs.entry(tab.to_owned()).or_default();
            log.dropped_network += drain.dropped_network;
            log.dropped_console += drain.dropped_console;
            log.inflight = drain.inflight;
            #[allow(clippy::cast_possible_wrap)]
            let at = now_ms - drain.last_activity_ms_ago.min(86_400_000) as i64;
            log.last_activity_ms = log.last_activity_ms.max(at);
            for mut e in drain.network {
                if let Some(i) = log.network.iter().rposition(|r| r.kind == NetKind::Resource && r.url == e.url && initiator_is_api(r)) {
                    if let Some(r) = log.network.remove(i) {
                        e.timing = r.timing;
                    }
                }
                if e.seq == 0 {
                    e.seq = self.next_seq();
                }
                push_bounded(&mut log.network, e, &mut log.dropped_network);
            }
            for mut c in drain.console {
                if c.seq == 0 {
                    c.seq = self.next_seq();
                }
                push_bounded(&mut log.console, c, &mut log.dropped_console);
            }
        });
        self.errors.ingest(tab, errors)
    }

    /// Ingest an isolated-world resource drain.
    pub fn ingest_resources(&self, tab: &str, drain: ResourceDrain, now_ms: i64) {
        self.with(|tabs| {
            let log = tabs.entry(tab.to_owned()).or_default();
            log.dropped_network += drain.dropped;
            #[allow(clippy::cast_possible_wrap)]
            let at = now_ms - drain.last_resource_ms_ago.min(86_400_000) as i64;
            log.last_activity_ms = log.last_activity_ms.max(at);
            // The agent's own requests first, so the resource timing of the
            // same drain pairs with them like it does with the page's.
            for mut e in drain.agent_requests {
                if e.seq == 0 {
                    e.seq = self.next_seq();
                }
                push_bounded(&mut log.network, e, &mut log.dropped_network);
            }
            for mut r in drain.resources {
                // The document request is for the user's drawer (`feed.rs`);
                // the agent's log keeps showing sub-resources only.
                if r.timing.as_ref().is_some_and(|t| t.initiator_type == "navigation") {
                    continue;
                }
                if initiator_is_api(&r) {
                    if let Some(api) = log.network.iter_mut().rev().find(|e| is_api(e.kind) && e.url == r.url && e.timing.is_none()) {
                        api.timing = r.timing;
                        continue;
                    }
                }
                if r.seq == 0 {
                    r.seq = self.next_seq();
                }
                push_bounded(&mut log.network, r, &mut log.dropped_network);
            }
        });
    }

    #[must_use]
    pub fn network(&self, tab: &str, q: &NetworkQuery) -> (Vec<NetworkEntry>, u64) {
        let last = self.last_seq();
        self.with(|tabs| {
            let Some(log) = tabs.get(tab) else { return (Vec::new(), last) };
            let limit = if q.limit == 0 { 100 } else { q.limit };
            let filter = q.filter.as_deref().map(str::to_ascii_lowercase);
            let mut out: Vec<NetworkEntry> = log
                .network
                .iter()
                .filter(|e| e.seq > q.since)
                .filter(|e| q.kinds.as_ref().is_none_or(|k| k.contains(&e.kind)))
                .filter(|e| filter.as_deref().is_none_or(|f| e.url.to_ascii_lowercase().contains(f)))
                .filter(|e| q.status.is_none_or(|s| s.matches(e)))
                .filter(|e| q.min_duration_ms.is_none_or(|m| e.duration_ms >= m))
                .filter(|e| q.method.as_deref().is_none_or(|m| e.method.as_deref().unwrap_or("GET") == m))
                .filter(|e| q.seq.is_none_or(|s| e.seq == s))
                .filter(|e| q.id.as_deref().is_none_or(|id| e.extra.rid.as_deref() == Some(id)))
                .cloned()
                .collect();
            if out.len() > limit {
                out.drain(..out.len() - limit);
            }
            (out, last)
        })
    }

    #[must_use]
    pub fn console(&self, tab: &str, q: &ConsoleQuery) -> (Vec<ConsoleEntry>, u64) {
        let last = self.last_seq();
        self.with(|tabs| {
            let Some(log) = tabs.get(tab) else { return (Vec::new(), last) };
            let limit = if q.limit == 0 { 100 } else { q.limit };
            let mut out: Vec<ConsoleEntry> = log
                .console
                .iter()
                .filter(|e| e.seq > q.since && q.levels.as_ref().is_none_or(|l| l.contains(&e.level)))
                .filter(|e| q.seq.is_none_or(|s| e.seq == s))
                .cloned()
                .collect();
            if out.len() > limit {
                out.drain(..out.len() - limit);
            }
            (out, last)
        })
    }

    /// `(fetch/XHR in flight, ms since the last activity)` for `wait_for`.
    #[must_use]
    pub fn idle_state(&self, tab: &str, now_ms: i64) -> (u32, i64) {
        self.with(|tabs| {
            tabs.get(tab).map_or((0, i64::MAX), |l| (l.inflight, now_ms - l.last_activity_ms))
        })
    }

    #[must_use]
    pub fn stats(&self, tab: &str) -> NetworkStats {
        self.with(|tabs| {
            let Some(log) = tabs.get(tab) else { return NetworkStats::default() };
            let mut groups: HashMap<String, Vec<&NetworkEntry>> = HashMap::new();
            for e in &log.network {
                groups.entry(endpoint_key(e)).or_default().push(e);
            }
            let mut endpoints: Vec<EndpointStats> = groups
                .into_iter()
                .map(|(endpoint, es)| {
                    let mut d: Vec<f64> = es.iter().map(|e| e.duration_ms).collect();
                    d.sort_by(f64::total_cmp);
                    EndpointStats {
                        endpoint,
                        count: es.len(),
                        errors: es.iter().filter(|e| is_failed(e)).count(),
                        p50_ms: percentile(&d, 50.0),
                        p95_ms: percentile(&d, 95.0),
                        max_ms: d.last().copied().unwrap_or(0.0),
                        total_bytes: es.iter().filter_map(|e| e.timing.as_ref()).map(|t| t.transfer_size).sum(),
                    }
                })
                .collect();
            endpoints.sort_by(|a, b| b.count.cmp(&a.count).then(b.p95_ms.total_cmp(&a.p95_ms)));
            endpoints.truncate(100);
            NetworkStats { requests: log.network.len(), dropped: log.dropped_network, endpoints }
        })
    }

    fn perf_book<R>(&self, f: impl FnOnce(&mut crate::perf::PerfBook) -> R) -> R {
        f(&mut self.perf.lock().unwrap_or_else(std::sync::PoisonError::into_inner))
    }

    /// Keep the agent's copy of performance records the feed created or
    /// updated (call only for a tab an agent may reach).
    pub fn ingest_perf(&self, tab: &str, records: &[crate::perf::PerfRecord]) {
        if records.is_empty() {
            return;
        }
        self.perf_book(|b| {
            for r in records {
                b.put(tab, r.clone());
            }
        });
    }

    /// A tab's performance records as an agent may see them, oldest
    /// document first.
    #[must_use]
    pub fn perf(&self, tab: &str) -> Vec<crate::perf::PerfRecord> {
        self.perf_book(|b| b.list(tab))
    }

    /// The agent's history of the page `url` is on, newest first.
    #[must_use]
    pub fn perf_history(&self, url: &str, limit: usize) -> Vec<crate::perf::PerfSample> {
        self.perf_book(|b| b.history.get(url, limit))
    }

    /// A shared tab was closed: remember its id (bounded) for the `list_tabs` hint.
    pub fn note_shared_closed(&self, tab: &str) {
        let mut q = self.closed_shared.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        if q.len() >= 4 {
            q.pop_front();
        }
        q.push_back(tab.to_owned());
    }

    /// Ids of shared tabs that closed since the agent last saw a shared tab.
    #[must_use]
    pub fn closed_shared(&self) -> Vec<String> {
        self.closed_shared.lock().unwrap_or_else(std::sync::PoisonError::into_inner).iter().cloned().collect()
    }

    /// The agent saw a shared tab again: the "closed" notes are stale.
    pub fn clear_closed_shared(&self) {
        self.closed_shared.lock().unwrap_or_else(std::sync::PoisonError::into_inner).clear();
    }

    /// A short hint when the tab's own origin started answering 401/403 after
    /// answering 2xx: the user's session probably expired. Reads only the
    /// captured log of a tab the caller already reaches; adds no data.
    #[must_use]
    pub fn session_hint(&self, tab: &str, page_origin: &str) -> Option<String> {
        self.with(|tabs| {
            let log = tabs.get(tab)?;
            let mut seen_ok = false;
            let mut last_denied: Option<u16> = None;
            for e in log.network.iter().filter(|e| e.status != 0 && crate::listing::origin_of(&e.url).as_deref() == Some(page_origin)) {
                match e.status {
                    200..=299 => {
                        seen_ok = true;
                        last_denied = None;
                    }
                    401 | 403 if seen_ok => last_denied = Some(e.status),
                    _ => {}
                }
            }
            last_denied.map(|code| {
                format!("Hint: this tab's own requests to {page_origin} now answer {code} after earlier successes: the session looks expired. Ask the user to sign in again in this tab (the tab keeps its id).")
            })
        })
    }

    /// The agent may read this tab's capture now: remember where its log began
    /// (once, until [`Self::mark_unreached`]). Call before numbering a drain.
    pub fn mark_reach(&self, tab: &str) {
        let at = self.last_seq();
        self.reach_floor.lock().unwrap_or_else(std::sync::PoisonError::into_inner).entry(tab.to_owned()).or_insert(at);
    }

    /// The agent cannot read this tab's capture: what the feed gathers from
    /// now on is the user's alone, so the next reach starts a new floor.
    pub fn mark_unreached(&self, tab: &str) {
        self.reach_floor.lock().unwrap_or_else(std::sync::PoisonError::into_inner).remove(tab);
    }

    /// Where the agent's log of this tab began, if the tab is reachable.
    #[must_use]
    pub fn reach_floor(&self, tab: &str) -> Option<u64> {
        self.reach_floor.lock().unwrap_or_else(std::sync::PoisonError::into_inner).get(tab).copied()
    }

    /// A tab opened a popup window (`window.open`, `target=_blank`, a sign-in
    /// flow). Only the origin is kept: a sign-in URL carries state and tokens.
    pub fn note_popup(&self, opener: &str, url: &str) {
        let Some(origin) = crate::listing::origin_of(url) else { return };
        let mut q = self.popups.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        if q.len() >= 8 {
            q.pop_front();
        }
        q.push_back((opener.to_owned(), origin));
    }

    /// The popup notices for `tab`, each told once.
    #[must_use]
    pub fn take_popups(&self, tab: &str) -> Vec<String> {
        let mut q = self.popups.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let (mine, rest): (Vec<_>, Vec<_>) = q.drain(..).partition(|(t, _)| t == tab);
        *q = rest.into();
        mine.into_iter().map(|(_, o)| o).collect()
    }

    /// Forget a tab entirely (closed).
    pub fn forget(&self, tab: &str) {
        self.popups.lock().unwrap_or_else(std::sync::PoisonError::into_inner).retain(|(t, _)| t != tab);
        self.mark_unreached(tab);
        self.forget_log(tab);
        self.errors.forget(tab);
        self.feed.forget(tab);
    }

    /// A private tab closed: its page addresses leave the per-page
    /// performance histories too (the user's feed and the agent's copy).
    pub fn forget_private(&self, tab: &str) {
        self.feed.forget_perf_history_of(tab);
        self.perf_book(|b| b.forget_history_of(tab));
    }

    /// Forget a tab's network and console log but keep its Error Inbox (the
    /// tab is no longer reachable by agents, but still captured for errors).
    pub fn forget_log(&self, tab: &str) {
        self.with(|tabs| {
            tabs.remove(tab);
        });
        self.perf_book(|b| b.forget(tab));
    }

    /// Forget everything but the devtools feed of the tabs `keep_feed` says
    /// yes to (Developer mode turned off while the drawer is open).
    pub fn clear_keeping_feed(&self, keep_feed: impl Fn(&str) -> bool) {
        self.with(HashMap::clear);
        self.perf_book(crate::perf::PerfBook::clear);
        self.errors.clear_all();
        self.sourcemaps.clear();
        self.feed.retain(keep_feed);
    }

    /// Forget everything (Developer mode turned off).
    pub fn clear(&self) {
        self.with(HashMap::clear);
        self.perf_book(crate::perf::PerfBook::clear);
        self.errors.clear_all();
        self.feed.clear_all();
        self.sourcemaps.clear();
    }
}

/// Nearest-rank percentile of sorted values.
#[must_use]
pub fn percentile(sorted: &[f64], p: f64) -> f64 {
    if sorted.is_empty() {
        return 0.0;
    }
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss, clippy::cast_precision_loss)]
    let rank = ((p / 100.0) * sorted.len() as f64).ceil().max(1.0) as usize;
    sorted[rank.min(sorted.len()) - 1]
}

/// `METHOD origin/path` with id-looking path segments folded to `:id`.
#[must_use]
pub fn endpoint_key(e: &NetworkEntry) -> String {
    let verb = e
        .method
        .clone()
        .or_else(|| e.timing.as_ref().map(|t| t.initiator_type.clone()))
        .unwrap_or_else(|| "GET".into());
    let target = match url::Url::parse(&e.url) {
        Ok(u) => {
            let path: Vec<String> = u
                .path_segments()
                .map(|s| s.map(fold_segment).collect())
                .unwrap_or_default();
            format!("{}/{}", u.origin().ascii_serialization(), path.join("/"))
        }
        Err(_) => e.url.chars().take(120).collect(),
    };
    format!("{verb} {target}")
}

pub(crate) fn fold_segment(s: &str) -> String {
    let digits = s.chars().filter(char::is_ascii_digit).count();
    let hexish = s.len() >= 16 && s.chars().all(|c| c.is_ascii_hexdigit() || c == '-');
    if (!s.is_empty() && digits == s.len()) || hexish || (s.len() > 24 && digits * 3 >= s.len()) {
        ":id".into()
    } else {
        s.to_owned()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::capture::Timing;

    fn net(kind: NetKind, url: &str, ms: f64, status: u16) -> NetworkEntry {
        NetworkEntry {
            seq: 0,
            kind,
            method: if kind == NetKind::Resource { None } else { Some("GET".into()) },
            url: url.into(),
            status,
            ts: 0,
            duration_ms: ms,
            request_headers: vec![],
            response_headers: vec![],
            request_body: None,
            response_body: None,
            body_note: None,
            body_truncated: false,
            error: None,
            timing: if kind == NetKind::Resource {
                Some(Timing { initiator_type: "fetch".into(), ttfb: ms / 2.0, detailed: true, ..Timing::default() })
            } else {
                None
            },
            initiated_by: None,
            extra: crate::capture::NetExtra::default(),
        }
    }

    fn page(network: Vec<NetworkEntry>) -> PageDrain {
        PageDrain { network, ..PageDrain::default() }
    }

    #[test]
    fn buffers_are_bounded_and_count_what_they_drop() {
        let hub = DevHub::new();
        let many: Vec<_> = (0..MAX_ENTRIES_PER_TAB + 5).map(|i| net(NetKind::Xhr, &format!("https://a/{i}"), 1.0, 200)).collect();
        hub.ingest_page("t", page(many), 0);
        let (all, _) = hub.network("t", &NetworkQuery { limit: 5000, ..Default::default() });
        assert_eq!(all.len(), MAX_ENTRIES_PER_TAB);
        assert_eq!(hub.stats("t").dropped, 5);
    }

    #[test]
    fn since_returns_only_newer_entries() {
        let hub = DevHub::new();
        hub.ingest_page("t", page(vec![net(NetKind::Fetch, "https://a/1", 1.0, 200)]), 0);
        let (first, next) = hub.network("t", &NetworkQuery::default());
        assert_eq!(first.len(), 1);
        hub.ingest_page("t", page(vec![net(NetKind::Fetch, "https://a/2", 1.0, 200)]), 0);
        let (second, _) = hub.network("t", &NetworkQuery { since: next, ..Default::default() });
        assert_eq!(second.len(), 1);
        assert_eq!(second[0].url, "https://a/2");
    }

    #[test]
    fn api_calls_and_their_resource_timing_merge_in_either_order() {
        let hub = DevHub::new();
        // Wrapper first, then timing.
        hub.ingest_page("t", page(vec![net(NetKind::Fetch, "https://a/x", 40.0, 200)]), 0);
        hub.ingest_resources("t", ResourceDrain { resources: vec![net(NetKind::Resource, "https://a/x", 38.0, 0)], ..Default::default() }, 0);
        // Timing first, then wrapper.
        hub.ingest_resources("t", ResourceDrain { resources: vec![net(NetKind::Resource, "https://a/y", 10.0, 0)], ..Default::default() }, 0);
        hub.ingest_page("t", page(vec![net(NetKind::Xhr, "https://a/y", 12.0, 200)]), 0);
        let (all, _) = hub.network("t", &NetworkQuery::default());
        assert_eq!(all.len(), 2, "one row per request: {all:#?}");
        assert!(all.iter().all(|e| e.kind != NetKind::Resource && e.timing.is_some()));
    }

    #[test]
    fn an_agent_request_is_logged_beside_the_pages_and_takes_its_timing() {
        let hub = DevHub::new();
        hub.ingest_page("t", page(vec![net(NetKind::Fetch, "https://a/page", 5.0, 200)]), 0);
        let mut agent = net(NetKind::Fetch, "https://a/agent", 40.0, 201);
        agent.initiated_by = Some("agent".into());
        let mut timing = net(NetKind::Resource, "https://a/agent", 38.0, 0);
        timing.timing.as_mut().unwrap().initiator_type = "fetch".into();
        hub.ingest_resources("t", ResourceDrain { agent_requests: vec![agent], resources: vec![timing], ..Default::default() }, 0);
        let (all, _) = hub.network("t", &NetworkQuery::default());
        assert_eq!(all.len(), 2, "one row per request: {all:#?}");
        let mine = all.iter().find(|e| e.url == "https://a/agent").unwrap();
        assert_eq!(mine.initiated_by.as_deref(), Some("agent"));
        assert!(mine.timing.is_some(), "the resource timing of the same request paired with it");
        assert_eq!(all.iter().find(|e| e.url == "https://a/page").unwrap().initiated_by, None);
        assert!(crate::listing::net_line(mine, None).ends_with("fetch (agent)"));
    }

    #[test]
    fn stats_give_percentiles_per_folded_endpoint() {
        let hub = DevHub::new();
        let es: Vec<_> = (1..=20).map(|i| net(NetKind::Fetch, &format!("https://api/users/{i}"), f64::from(i) * 10.0, if i == 20 { 500 } else { 200 })).collect();
        hub.ingest_page("t", page(es), 0);
        let s = hub.stats("t");
        assert_eq!(s.endpoints.len(), 1);
        let e = &s.endpoints[0];
        assert_eq!(e.endpoint, "GET https://api/users/:id");
        assert_eq!(e.count, 20);
        assert_eq!(e.errors, 1);
        assert!((e.p50_ms - 100.0).abs() < f64::EPSILON);
        assert!((e.p95_ms - 190.0).abs() < f64::EPSILON);
        assert!((e.max_ms - 200.0).abs() < f64::EPSILON);
    }

    #[test]
    fn percentile_edges() {
        assert!(percentile(&[], 50.0).abs() < f64::EPSILON);
        assert!((percentile(&[7.0], 95.0) - 7.0).abs() < f64::EPSILON);
        assert!((percentile(&[1.0, 2.0], 50.0) - 1.0).abs() < f64::EPSILON);
    }

    #[test]
    fn tabs_are_isolated_and_forgotten() {
        let hub = DevHub::new();
        hub.ingest_page("a", page(vec![net(NetKind::Fetch, "https://a/1", 1.0, 200)]), 0);
        assert!(hub.network("b", &NetworkQuery::default()).0.is_empty());
        hub.forget("a");
        assert!(hub.network("a", &NetworkQuery::default()).0.is_empty());
    }

    #[test]
    fn session_hint_needs_a_2xx_then_a_denial_on_the_own_origin() {
        let hub = DevHub::new();
        hub.ingest_page("t", page(vec![net(NetKind::Fetch, "https://a/ok", 1.0, 200), net(NetKind::Fetch, "https://other/me", 1.0, 401)]), 0);
        assert!(hub.session_hint("t", "https://a").is_none(), "another origin's 401 is not this app's session");
        hub.ingest_page("t", page(vec![net(NetKind::Fetch, "https://a/me", 1.0, 401)]), 0);
        assert!(hub.session_hint("t", "https://a").unwrap().contains("looks expired"));
        hub.ingest_page("t", page(vec![net(NetKind::Fetch, "https://a/me", 1.0, 200)]), 0);
        assert!(hub.session_hint("t", "https://a").is_none(), "signing in again clears it");
        let only_denied = DevHub::new();
        only_denied.ingest_page("u", page(vec![net(NetKind::Fetch, "https://a/me", 1.0, 403)]), 0);
        assert!(only_denied.session_hint("u", "https://a").is_none(), "never signed in: not an expiry");
    }

    #[test]
    fn the_reach_floor_is_set_once_and_reset_when_the_tab_is_unreachable() {
        let hub = DevHub::new();
        assert_eq!(hub.reach_floor("t"), None);
        hub.mark_reach("t");
        let first = hub.reach_floor("t").unwrap();
        hub.stamp_page(&mut PageDrain { navs: vec![], ..PageDrain::default() });
        hub.mark_reach("t");
        assert_eq!(hub.reach_floor("t"), Some(first));
        hub.mark_unreached("t");
        assert_eq!(hub.reach_floor("t"), None);
        hub.mark_reach("t");
        hub.forget("t");
        assert_eq!(hub.reach_floor("t"), None);
    }

    #[test]
    fn popup_notes_keep_the_origin_only_and_are_told_once() {
        let hub = DevHub::new();
        hub.note_popup("t1", "https://accounts.example/o/auth?state=SECRET&code=1");
        hub.note_popup("t2", "https://other.example/x");
        hub.note_popup("t1", "javascript:alert(1)");
        assert_eq!(hub.take_popups("t1"), ["https://accounts.example"]);
        assert!(hub.take_popups("t1").is_empty());
        hub.forget("t2");
        assert!(hub.take_popups("t2").is_empty());
        for i in 0..20 {
            hub.note_popup("t3", &format!("https://h{i}.example/"));
        }
        assert_eq!(hub.take_popups("t3").len(), 8);
    }

    #[test]
    fn closed_shared_ids_are_bounded_and_clearable() {
        let hub = DevHub::new();
        for i in 0..6 {
            hub.note_shared_closed(&format!("t{i}"));
        }
        assert_eq!(hub.closed_shared(), ["t2", "t3", "t4", "t5"]);
        hub.clear_closed_shared();
        assert!(hub.closed_shared().is_empty());
    }

    #[test]
    fn status_filters_parse() {
        assert_eq!(StatusFilter::parse("error"), Some(StatusFilter::Error));
        assert_eq!(StatusFilter::parse("OK"), Some(StatusFilter::Ok));
        assert_eq!(StatusFilter::parse("5xx"), Some(StatusFilter::Range(500, 599)));
        assert_eq!(StatusFilter::parse("404"), Some(StatusFilter::Range(404, 404)));
        assert_eq!(StatusFilter::parse("400-499"), Some(StatusFilter::Range(400, 499)));
        for bad in ["", "0xx", "x", "500-400", "1000", "5xxx"] {
            assert_eq!(StatusFilter::parse(bad), None, "{bad}");
        }
    }

    #[test]
    fn network_filters_combine() {
        let hub = DevHub::new();
        let mut failed = net(NetKind::Fetch, "https://a/offline", 5.0, 0);
        failed.error = Some("Load failed".into());
        let mut post = net(NetKind::Xhr, "https://a/pay", 2456.0, 500);
        post.method = Some("POST".into());
        hub.ingest_page("t", page(vec![net(NetKind::Fetch, "https://a/ok", 10.0, 200), post, net(NetKind::Fetch, "https://a/me", 30.0, 401), failed]), 0);
        hub.ingest_resources("t", ResourceDrain { resources: vec![net(NetKind::Resource, "https://a/logo.png", 3000.0, 0)], ..Default::default() }, 0);
        let urls = |q: NetworkQuery| hub.network("t", &q).0.into_iter().map(|e| e.url).collect::<Vec<_>>();
        assert_eq!(urls(NetworkQuery { status: Some(StatusFilter::Error), ..Default::default() }), ["https://a/pay", "https://a/me", "https://a/offline"]);
        assert_eq!(urls(NetworkQuery { status: Some(StatusFilter::Ok), ..Default::default() }), ["https://a/ok", "https://a/logo.png"]);
        assert_eq!(urls(NetworkQuery { status: StatusFilter::parse("5xx"), ..Default::default() }), ["https://a/pay"]);
        assert_eq!(urls(NetworkQuery { min_duration_ms: Some(1000.0), ..Default::default() }), ["https://a/pay", "https://a/logo.png"]);
        assert_eq!(urls(NetworkQuery { method: Some("POST".into()), ..Default::default() }), ["https://a/pay"]);
        assert_eq!(urls(NetworkQuery { method: Some("GET".into()), kinds: Some(vec![NetKind::Resource]), ..Default::default() }), ["https://a/logo.png"]);
        assert_eq!(urls(NetworkQuery { status: Some(StatusFilter::Error), limit: 1, ..Default::default() }).len(), 1, "limit keeps the newest");
    }

    #[test]
    fn idle_state_tracks_inflight_and_activity() {
        let hub = DevHub::new();
        hub.ingest_page("t", PageDrain { inflight: 2, last_activity_ms_ago: 100, ..Default::default() }, 10_000);
        assert_eq!(hub.idle_state("t", 10_000), (2, 100));
        assert_eq!(hub.idle_state("missing", 0).0, 0);
    }
}
