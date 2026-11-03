//! `DevHub`: the one store of captured network and console activity.
//!
//! One capture, two consumers. The MCP tools read it today; the human Dev
//! panel will read the same buffers through Tauri commands, so what the user
//! sees and what the agent sees cannot disagree.
//!
//! Per tab, bounded ([`MAX_ENTRIES_PER_TAB`] of each kind, oldest dropped and
//! counted), cleared when the tab closes. Entries get a monotonically
//! increasing `seq` on ingest, which is what `since` filters on.

use std::collections::{HashMap, VecDeque};
use std::sync::Mutex;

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
    pub filter: Option<String>,
    /// `None` = all; `Some(&[Fetch, Xhr])` = API calls only.
    pub kinds: Option<Vec<NetKind>>,
    pub limit: usize,
}

#[derive(Debug, Clone, Default)]
pub struct ConsoleQuery {
    pub since: u64,
    pub level: Option<ConsoleLevel>,
    pub limit: usize,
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

#[derive(Debug, Default)]
pub struct DevHub {
    inner: Mutex<(u64, HashMap<String, TabLog>)>,
    /// The Error Inbox, fed by the same drains.
    pub errors: ErrorStore,
    /// Parsed source maps of local dev servers, for the inbox.
    pub sourcemaps: SourceMapCache,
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

impl DevHub {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    fn with<R>(&self, f: impl FnOnce(&mut u64, &mut HashMap<String, TabLog>) -> R) -> R {
        let mut g = self.inner.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let (seq, tabs) = &mut *g;
        f(seq, tabs)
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
        self.with(|seq, tabs| {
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
                *seq += 1;
                e.seq = *seq;
                push_bounded(&mut log.network, e, &mut log.dropped_network);
            }
            for mut c in drain.console {
                *seq += 1;
                c.seq = *seq;
                push_bounded(&mut log.console, c, &mut log.dropped_console);
            }
        });
        self.errors.ingest(tab, errors)
    }

    /// Ingest an isolated-world resource drain.
    pub fn ingest_resources(&self, tab: &str, drain: ResourceDrain, now_ms: i64) {
        self.with(|seq, tabs| {
            let log = tabs.entry(tab.to_owned()).or_default();
            log.dropped_network += drain.dropped;
            #[allow(clippy::cast_possible_wrap)]
            let at = now_ms - drain.last_resource_ms_ago.min(86_400_000) as i64;
            log.last_activity_ms = log.last_activity_ms.max(at);
            for mut r in drain.resources {
                if initiator_is_api(&r) {
                    if let Some(api) = log.network.iter_mut().rev().find(|e| is_api(e.kind) && e.url == r.url && e.timing.is_none()) {
                        api.timing = r.timing;
                        continue;
                    }
                }
                *seq += 1;
                r.seq = *seq;
                push_bounded(&mut log.network, r, &mut log.dropped_network);
            }
        });
    }

    #[must_use]
    pub fn network(&self, tab: &str, q: &NetworkQuery) -> (Vec<NetworkEntry>, u64) {
        self.with(|seq, tabs| {
            let Some(log) = tabs.get(tab) else { return (Vec::new(), *seq) };
            let limit = if q.limit == 0 { 100 } else { q.limit };
            let filter = q.filter.as_deref().map(str::to_ascii_lowercase);
            let mut out: Vec<NetworkEntry> = log
                .network
                .iter()
                .filter(|e| e.seq > q.since)
                .filter(|e| q.kinds.as_ref().is_none_or(|k| k.contains(&e.kind)))
                .filter(|e| filter.as_deref().is_none_or(|f| e.url.to_ascii_lowercase().contains(f)))
                .cloned()
                .collect();
            if out.len() > limit {
                out.drain(..out.len() - limit);
            }
            (out, *seq)
        })
    }

    #[must_use]
    pub fn console(&self, tab: &str, q: &ConsoleQuery) -> (Vec<ConsoleEntry>, u64) {
        self.with(|seq, tabs| {
            let Some(log) = tabs.get(tab) else { return (Vec::new(), *seq) };
            let limit = if q.limit == 0 { 100 } else { q.limit };
            let mut out: Vec<ConsoleEntry> = log
                .console
                .iter()
                .filter(|e| e.seq > q.since && q.level.is_none_or(|l| l == e.level))
                .cloned()
                .collect();
            if out.len() > limit {
                out.drain(..out.len() - limit);
            }
            (out, *seq)
        })
    }

    /// `(fetch/XHR in flight, ms since the last activity)` for `wait_for`.
    #[must_use]
    pub fn idle_state(&self, tab: &str, now_ms: i64) -> (u32, i64) {
        self.with(|_, tabs| {
            tabs.get(tab).map_or((0, i64::MAX), |l| (l.inflight, now_ms - l.last_activity_ms))
        })
    }

    #[must_use]
    pub fn stats(&self, tab: &str) -> NetworkStats {
        self.with(|_, tabs| {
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
                        errors: es.iter().filter(|e| e.error.is_some() || (is_api(e.kind) && (e.status == 0 || e.status >= 400))).count(),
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

    /// Forget a tab entirely (closed).
    pub fn forget(&self, tab: &str) {
        self.forget_log(tab);
        self.errors.forget(tab);
    }

    /// Forget a tab's network and console log but keep its Error Inbox (the
    /// tab is no longer reachable by agents, but still captured for errors).
    pub fn forget_log(&self, tab: &str) {
        self.with(|_, tabs| {
            tabs.remove(tab);
        });
    }

    /// Forget everything (Developer mode turned off).
    pub fn clear(&self) {
        self.with(|_, tabs| tabs.clear());
        self.errors.clear_all();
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
    fn idle_state_tracks_inflight_and_activity() {
        let hub = DevHub::new();
        hub.ingest_page("t", PageDrain { inflight: 2, last_activity_ms_ago: 100, ..Default::default() }, 10_000);
        assert_eq!(hub.idle_state("t", 10_000), (2, 100));
        assert_eq!(hub.idle_state("missing", 0).0, 0);
    }
}
