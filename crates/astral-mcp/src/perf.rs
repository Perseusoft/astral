//! Page performance (#33): load and render timing of each document a tab
//! showed, for the user's DevTools drawer (`feed.rs`), agents
//! (`page_performance`) and test-run reports.
//!
//! The collector is `js/agent.js` (isolated world: the page can neither see
//! nor fake it). Its snapshot rides on the resource drain
//! (`drainResources().perf`) whenever it changed, and is validated here like
//! every other drained value: numbers finite and clamped, strings cleaned,
//! URLs redacted, unknown fields dropped.
//!
//! Support is feature-detected in the page (`supportedEntryTypes`) and kept
//! explicit: a metric WebKit cannot measure is [`MetricStatus::Unsupported`],
//! one it can but has not yet seen (no interaction yet for INP, no LCP
//! before first paint) is [`MetricStatus::Pending`] — never 0.
//!
//! One [`PerfRecord`] per *document* (an SPA route change is not a new
//! record), updated in place as the page reports more. History by page
//! ([`PerfHistory`], keyed by origin + path, query and fragment dropped)
//! keeps the last [`MAX_HISTORY_PER_URL`] loads of each of the
//! [`MAX_HISTORY_URLS`] most recently loaded pages, across reloads and tabs,
//! in memory only: it is gone when Astral quits (a test run's report keeps
//! the numbers of its own navigations on disk).
//!
//! Ratings follow the web-vitals thresholds ([`rate`]).

// Product names (WebKit, DevTools) are prose here, not identifiers.
#![allow(clippy::doc_markdown)]

use std::collections::{HashMap, VecDeque};
use std::fmt::Write as _;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::capture::{clamp, clean_text, plausible_ts, redact_url, MAX_BYTES, MAX_DURATION_MS};

/// Documents kept per tab (oldest dropped).
pub const MAX_PERF_PER_TAB: usize = 50;
/// Pages with a history (least recently loaded dropped).
pub const MAX_HISTORY_URLS: usize = 200;
/// Loads kept per page.
pub const MAX_HISTORY_PER_URL: usize = 20;
/// Initiator types kept in a resource summary.
const MAX_RESOURCE_TYPES: usize = 30;
/// A navigation mark and a perf record are the same document when their
/// `ts` (both the document's `performance.timeOrigin`) are this close.
pub const SAME_DOCUMENT_MS: i64 = 2;

// ── Ratings ──────────────────────────────────────────────────────────────────

/// A web vital, for [`rate`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum VitalName {
    Ttfb,
    Fcp,
    Lcp,
    Cls,
    Inp,
}

impl VitalName {
    /// `(good, poor)`: good at or below the first, poor above the second
    /// (web-vitals). Milliseconds, except CLS (unitless).
    #[must_use]
    pub fn thresholds(self) -> (f64, f64) {
        match self {
            Self::Ttfb => (800.0, 1800.0),
            Self::Fcp => (1800.0, 3000.0),
            Self::Lcp => (2500.0, 4000.0),
            Self::Cls => (0.1, 0.25),
            Self::Inp => (200.0, 500.0),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Rating {
    Good,
    NeedsImprovement,
    Poor,
}

impl Rating {
    /// Human label, for reports.
    #[must_use]
    pub fn label(self) -> &'static str {
        match self {
            Self::Good => "good",
            Self::NeedsImprovement => "needs improvement",
            Self::Poor => "poor",
        }
    }

    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Good => "good",
            Self::NeedsImprovement => "needs-improvement",
            Self::Poor => "poor",
        }
    }
}

/// The web-vitals rating of a value.
#[must_use]
pub fn rate(name: VitalName, value: f64) -> Rating {
    let (good, poor) = name.thresholds();
    if value <= good {
        Rating::Good
    } else if value <= poor {
        Rating::NeedsImprovement
    } else {
        Rating::Poor
    }
}

// ── Wire types (camelCase) ───────────────────────────────────────────────────

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum PerfPhase {
    /// The load event has not ended yet.
    #[default]
    Loading,
    /// Loaded; LCP/CLS/INP may still change.
    Loaded,
    /// The page was hidden or is being unloaded (`pagehide`).
    Final,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum MetricStatus {
    Measured,
    /// Supported, not observed yet.
    #[default]
    Pending,
    /// This browser engine cannot measure it.
    Unsupported,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Vital {
    pub status: MetricStatus,
    /// ms (CLS: unitless). Only when `measured`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub value: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rating: Option<Rating>,
}

impl Vital {
    fn of(name: VitalName, supported: bool, value: Option<f64>) -> Self {
        match (supported, value) {
            (false, _) => Self { status: MetricStatus::Unsupported, value: None, rating: None },
            (true, None) => Self { status: MetricStatus::Pending, value: None, rating: None },
            (true, Some(v)) => Self { status: MetricStatus::Measured, value: Some(v), rating: Some(rate(name, v)) },
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Vitals {
    pub ttfb: Vital,
    pub fcp: Vital,
    pub lcp: Vital,
    pub cls: Vital,
    pub inp: Vital,
}

/// What this engine can measure (`PerformanceObserver.supportedEntryTypes`,
/// and `performance.memory`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
#[allow(clippy::struct_excessive_bools)] // one flag per metric family, as the UI reads them
pub struct PerfSupport {
    pub navigation: bool,
    pub paint: bool,
    pub lcp: bool,
    pub cls: bool,
    pub inp: bool,
    pub long_tasks: bool,
    pub memory: bool,
}

/// Navigation Timing of the document request, in ms. Phases are durations;
/// `ttfbMs`, `domInteractiveMs`, `domContentLoadedMs` and `loadMs` are
/// offsets from the start of the navigation. Absent: not happened (yet), or
/// not applicable (no redirect, a reused connection has no DNS/TLS).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct NavTiming {
    /// `navigate` | `reload` | `back_forward` | `prerender`.
    pub nav_type: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub redirect_ms: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dns_ms: Option<f64>,
    /// TCP connect, TLS included.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub connect_ms: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tls_ms: Option<f64>,
    /// Request sent → first byte (the server's time).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub wait_ms: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ttfb_ms: Option<f64>,
    /// First byte → last byte.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub download_ms: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dom_interactive_ms: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dom_content_loaded_ms: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub load_ms: Option<f64>,
    pub transfer_bytes: f64,
    pub encoded_bytes: f64,
    pub decoded_bytes: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub protocol: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct LongTasks {
    pub count: u32,
    pub total_ms: f64,
    pub max_ms: f64,
    /// Σ (duration − 50 ms): the main thread's blocking time.
    pub blocking_ms: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ResourceTypeSummary {
    /// `script`, `img`, `css`, `link`, `fetch`, `xmlhttprequest`, …
    pub initiator_type: String,
    pub count: u32,
    pub transfer_bytes: f64,
    pub decoded_bytes: f64,
    /// Cross-origin without `Timing-Allow-Origin`: sizes withheld (0).
    pub restricted: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ResourceSummary {
    pub count: u32,
    pub transfer_bytes: f64,
    pub decoded_bytes: f64,
    pub restricted: u32,
    /// Heaviest (transfer bytes) first.
    pub by_type: Vec<ResourceTypeSummary>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Memory {
    /// JS heap, rounded to 1 MB.
    pub used_bytes: f64,
    pub total_bytes: f64,
    pub limit_bytes: f64,
}

/// The performance of one document.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PerfRecord {
    /// Bumped on every update (the feed's counter).
    pub seq: u64,
    /// The navigation (feed `navId`) this document belongs to.
    pub nav_id: u64,
    /// The document's URL when last reported (redacted).
    pub url: String,
    /// Epoch ms the navigation started (`performance.timeOrigin`); also the
    /// `ts` of the document's navigation mark.
    pub ts: i64,
    /// Epoch ms of the last update.
    pub updated_ts: i64,
    pub phase: PerfPhase,
    pub support: PerfSupport,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub navigation: Option<NavTiming>,
    /// First paint (absent where the engine only reports FCP, like WebKit).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fp_ms: Option<f64>,
    pub vitals: Vitals,
    /// The LCP element: tag, then the image URL when it is one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lcp_element: Option<String>,
    /// Interactions seen (INP's sample size).
    pub interactions: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub long_tasks: Option<LongTasks>,
    pub resources: ResourceSummary,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub memory: Option<Memory>,
    /// The document's id (random, minted by the collector): stable across
    /// updates, unlike `navId`, which can change once (see `feed.rs`).
    #[serde(rename = "id", default)]
    pub doc: String,
}

// ── Parsing the page's snapshot ──────────────────────────────────────────────

fn ms(v: &Value, key: &str) -> Option<f64> {
    v.get(key).and_then(Value::as_f64).filter(|n| n.is_finite() && *n >= 0.0).map(|n| (n.min(MAX_DURATION_MS) * 10.0).round() / 10.0)
}

fn bytes(v: &Value, key: &str) -> f64 {
    clamp(v.get(key).and_then(Value::as_f64).unwrap_or(0.0), MAX_BYTES).round()
}

#[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
fn count(v: &Value, key: &str) -> u32 {
    clamp(v.get(key).and_then(Value::as_f64).unwrap_or(0.0), 1e7) as u32
}

fn parse_nav(v: &Value) -> Option<NavTiming> {
    if !v.is_object() {
        return None;
    }
    let nav_type = match v.get("type").and_then(Value::as_str).unwrap_or("") {
        t @ ("navigate" | "reload" | "back_forward" | "prerender") => t.to_owned(),
        _ => "navigate".to_owned(),
    };
    Some(NavTiming {
        nav_type,
        redirect_ms: ms(v, "redirect").filter(|n| *n > 0.0),
        dns_ms: ms(v, "dns"),
        connect_ms: ms(v, "connect"),
        tls_ms: ms(v, "tls"),
        wait_ms: ms(v, "wait"),
        ttfb_ms: ms(v, "ttfb"),
        download_ms: ms(v, "download"),
        dom_interactive_ms: ms(v, "domInteractive"),
        dom_content_loaded_ms: ms(v, "dcl"),
        load_ms: ms(v, "load"),
        transfer_bytes: bytes(v, "transfer"),
        encoded_bytes: bytes(v, "encoded"),
        decoded_bytes: bytes(v, "decoded"),
        protocol: v
            .get("protocol")
            .and_then(Value::as_str)
            .map(|p| clean_text(p, 16, false))
            .filter(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'/' || b == b'.' || b == b'-')),
    })
}

fn parse_resources(v: Option<&Value>) -> ResourceSummary {
    let Some(map) = v.and_then(Value::as_object) else { return ResourceSummary::default() };
    let mut by_type: Vec<ResourceTypeSummary> = map
        .iter()
        .take(MAX_RESOURCE_TYPES)
        .filter_map(|(k, r)| {
            let name = clean_text(k, 32, false);
            if name.is_empty() || !r.is_object() {
                return None;
            }
            Some(ResourceTypeSummary {
                initiator_type: name,
                count: count(r, "count"),
                transfer_bytes: bytes(r, "transfer"),
                decoded_bytes: bytes(r, "decoded"),
                restricted: count(r, "restricted"),
            })
        })
        .collect();
    by_type.sort_by(|a, b| b.transfer_bytes.total_cmp(&a.transfer_bytes).then(b.count.cmp(&a.count)).then(a.initiator_type.cmp(&b.initiator_type)));
    ResourceSummary {
        count: by_type.iter().map(|t| t.count).fold(0, u32::saturating_add),
        transfer_bytes: by_type.iter().map(|t| t.transfer_bytes).sum(),
        decoded_bytes: by_type.iter().map(|t| t.decoded_bytes).sum(),
        restricted: by_type.iter().map(|t| t.restricted).fold(0, u32::saturating_add),
        by_type,
    }
}

/// Parse the collector's snapshot (`drainResources().perf`). `None` when
/// absent or not a snapshot. `seq` and `navId` are 0 until a store takes it.
#[must_use]
pub fn parse_perf(v: Option<&Value>, now_ms: i64) -> Option<PerfRecord> {
    let v = v.filter(|v| v.is_object())?;
    let doc = clean_text(v.get("doc")?.as_str()?, 32, false);
    if doc.is_empty() || !doc.bytes().all(|b| b.is_ascii_alphanumeric()) {
        return None;
    }
    let types: Vec<&str> = v.get("types").and_then(Value::as_array).map(|a| a.iter().take(64).filter_map(Value::as_str).collect()).unwrap_or_default();
    let has = |t: &str| types.contains(&t);
    let navigation = v.get("nav").and_then(parse_nav);
    let memory = v.get("mem").filter(|m| m.is_object()).map(|m| Memory {
        used_bytes: bytes(m, "used"),
        total_bytes: bytes(m, "total"),
        limit_bytes: bytes(m, "limit"),
    });
    let support = PerfSupport {
        navigation: has("navigation"),
        paint: has("paint"),
        lcp: has("largest-contentful-paint"),
        cls: has("layout-shift"),
        inp: has("event"),
        long_tasks: has("longtask"),
        memory: memory.is_some(),
    };
    let interactions = count(v, "interactions");
    let cls = v.get("cls").and_then(Value::as_f64).filter(|n| n.is_finite() && *n >= 0.0).map(|n| (n.min(100.0) * 10_000.0).round() / 10_000.0);
    let vitals = Vitals {
        ttfb: Vital::of(VitalName::Ttfb, support.navigation, navigation.as_ref().and_then(|n| n.ttfb_ms)),
        fcp: Vital::of(VitalName::Fcp, support.paint, ms(v, "fcp")),
        lcp: Vital::of(VitalName::Lcp, support.lcp, ms(v, "lcp").filter(|n| *n > 0.0)),
        cls: Vital::of(VitalName::Cls, support.cls, cls),
        inp: Vital::of(VitalName::Inp, support.inp, ms(v, "inp").filter(|_| interactions > 0)),
    };
    let long_tasks = v.get("longTasks").filter(|l| l.is_object() && support.long_tasks).map(|l| LongTasks {
        count: count(l, "count"),
        total_ms: ms(l, "total").unwrap_or(0.0),
        max_ms: ms(l, "max").unwrap_or(0.0),
        blocking_ms: ms(l, "blocking").unwrap_or(0.0),
    });
    let phase = match v.get("phase").and_then(Value::as_str) {
        Some("loaded") => PerfPhase::Loaded,
        Some("final") => PerfPhase::Final,
        _ => PerfPhase::Loading,
    };
    let lcp_element = v.get("lcpEl").and_then(Value::as_str).map(|s| {
        let s = clean_text(s, 2100, false);
        match s.split_once(' ') {
            Some((tag, url)) => format!("{} {}", clean_text(tag, 32, false), redact_url(url)),
            None => clean_text(&s, 32, false),
        }
    });
    Some(PerfRecord {
        seq: 0,
        nav_id: 0,
        url: redact_url(v.get("url").and_then(Value::as_str).unwrap_or_default()),
        ts: plausible_ts(v, "timeOrigin", now_ms),
        updated_ts: now_ms,
        phase,
        support,
        navigation,
        fp_ms: ms(v, "fp"),
        vitals,
        lcp_element: lcp_element.filter(|s| !s.is_empty()),
        interactions,
        long_tasks,
        resources: parse_resources(v.get("res")),
        memory,
        doc,
    })
}

// ── Stores ───────────────────────────────────────────────────────────────────

/// Put a record into a tab's ring: replace the same document in place, else
/// append (dropping the oldest past [`MAX_PERF_PER_TAB`]).
pub fn upsert(ring: &mut VecDeque<PerfRecord>, rec: PerfRecord) {
    if let Some(slot) = ring.iter_mut().find(|r| r.doc == rec.doc) {
        *slot = rec;
        return;
    }
    if ring.len() >= MAX_PERF_PER_TAB {
        ring.pop_front();
    }
    ring.push_back(rec);
}

/// The history key of a URL: origin + path (no query, no fragment). `None`
/// for URLs without an origin (`about:`, `data:`).
#[must_use]
pub fn history_key(url: &str) -> Option<String> {
    let u = url::Url::parse(url).ok()?;
    let origin = u.origin();
    if !origin.is_tuple() {
        return None;
    }
    Some(format!("{}{}", origin.ascii_serialization(), u.path()))
}

/// One load of a page, as the history keeps it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PerfSample {
    pub tab_id: String,
    pub nav_id: u64,
    pub seq: u64,
    pub url: String,
    pub ts: i64,
    pub phase: PerfPhase,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub nav_type: Option<String>,
    pub vitals: Vitals,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dom_content_loaded_ms: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub load_ms: Option<f64>,
    pub transfer_bytes: f64,
    pub resource_count: u32,
}

impl PerfSample {
    fn of(tab: &str, r: &PerfRecord) -> Self {
        let nav = r.navigation.as_ref();
        Self {
            tab_id: tab.to_owned(),
            nav_id: r.nav_id,
            seq: r.seq,
            url: r.url.clone(),
            ts: r.ts,
            phase: r.phase,
            nav_type: nav.map(|n| n.nav_type.clone()),
            vitals: r.vitals,
            dom_content_loaded_ms: nav.and_then(|n| n.dom_content_loaded_ms),
            load_ms: nav.and_then(|n| n.load_ms),
            transfer_bytes: nav.map_or(0.0, |n| n.transfer_bytes) + r.resources.transfer_bytes,
            resource_count: r.resources.count,
        }
    }
}

/// The last loads of each page (see the module docs).
#[derive(Debug, Default)]
pub struct PerfHistory {
    pages: HashMap<String, VecDeque<PerfSample>>,
    /// Keys, least recently loaded first.
    order: VecDeque<String>,
}

impl PerfHistory {
    /// Record (or update, same tab and document start) a load.
    pub fn put(&mut self, tab: &str, r: &PerfRecord) {
        let Some(key) = history_key(&r.url) else { return };
        let sample = PerfSample::of(tab, r);
        let list = self.pages.entry(key.clone()).or_default();
        if let Some(slot) = list.iter_mut().find(|s| s.tab_id == tab && (s.ts - r.ts).abs() <= SAME_DOCUMENT_MS) {
            *slot = sample;
            return;
        }
        if list.len() >= MAX_HISTORY_PER_URL {
            list.pop_front();
        }
        list.push_back(sample);
        self.order.retain(|k| *k != key);
        self.order.push_back(key);
        while self.order.len() > MAX_HISTORY_URLS {
            if let Some(old) = self.order.pop_front() {
                self.pages.remove(&old);
            }
        }
    }

    /// The last `limit` loads of the page `url` is on, newest first.
    #[must_use]
    pub fn get(&self, url: &str, limit: usize) -> Vec<PerfSample> {
        let Some(list) = history_key(url).and_then(|k| self.pages.get(&k)) else { return Vec::new() };
        list.iter().rev().take(limit.max(1)).cloned().collect()
    }

    pub fn clear(&mut self) {
        self.pages.clear();
        self.order.clear();
    }

    /// Drop every load a tab made (a private tab, once it closes: its page
    /// addresses must not outlive it, even in memory).
    pub fn forget_tab(&mut self, tab: &str) {
        for list in self.pages.values_mut() {
            list.retain(|s| s.tab_id != tab);
        }
        self.pages.retain(|_, l| !l.is_empty());
        let pages = &self.pages;
        self.order.retain(|k| pages.contains_key(k));
    }
}

/// The agent's copy: per tab rings and a history, fed only while an agent
/// may reach the tab (what the user's feed numbered, same `seq`/`navId`).
#[derive(Debug, Default)]
pub struct PerfBook {
    tabs: HashMap<String, VecDeque<PerfRecord>>,
    pub history: PerfHistory,
}

impl PerfBook {
    pub fn put(&mut self, tab: &str, rec: PerfRecord) {
        self.history.put(tab, &rec);
        upsert(self.tabs.entry(tab.to_owned()).or_default(), rec);
    }

    /// A tab's records, oldest document first.
    #[must_use]
    pub fn list(&self, tab: &str) -> Vec<PerfRecord> {
        self.tabs.get(tab).map(|r| r.iter().cloned().collect()).unwrap_or_default()
    }

    pub fn forget(&mut self, tab: &str) {
        self.tabs.remove(tab);
    }

    /// [`PerfHistory::forget_tab`] for the agent's copy.
    pub fn forget_history_of(&mut self, tab: &str) {
        self.history.forget_tab(tab);
    }

    pub fn clear(&mut self) {
        self.tabs.clear();
        self.history.clear();
    }
}

// ── Text ─────────────────────────────────────────────────────────────────────

/// `1.23 s` / `456 ms` / CLS `0.042`.
#[must_use]
pub fn fmt_value(name: VitalName, v: f64) -> String {
    if name == VitalName::Cls {
        format!("{v:.3}")
    } else {
        fmt_ms(v)
    }
}

#[must_use]
pub fn fmt_ms(v: f64) -> String {
    if v >= 1000.0 {
        format!("{:.2} s", v / 1000.0)
    } else {
        format!("{v:.0} ms")
    }
}

#[must_use]
pub fn fmt_bytes(b: f64) -> String {
    if b >= 1_048_576.0 {
        format!("{:.1} MB", b / 1_048_576.0)
    } else if b >= 1024.0 {
        format!("{:.1} kB", b / 1024.0)
    } else {
        format!("{b:.0} B")
    }
}

/// The vitals in order, with their names.
#[must_use]
pub fn vitals_list(v: &Vitals) -> [(&'static str, VitalName, Vital); 5] {
    [("TTFB", VitalName::Ttfb, v.ttfb), ("FCP", VitalName::Fcp, v.fcp), ("LCP", VitalName::Lcp, v.lcp), ("CLS", VitalName::Cls, v.cls), ("INP", VitalName::Inp, v.inp)]
}

/// `LCP 1.20 s good` / `CLS unsupported` / `INP pending`.
#[must_use]
pub fn vital_text(label: &str, name: VitalName, v: Vital) -> String {
    match (v.status, v.value) {
        (MetricStatus::Measured, Some(x)) => format!("{label} {} {}", fmt_value(name, x), v.rating.map_or("", Rating::as_str)),
        (MetricStatus::Unsupported, _) => format!("{label} unsupported"),
        _ => format!("{label} pending"),
    }
}

/// The record as a few lines for an agent.
#[must_use]
pub fn record_lines(r: &PerfRecord) -> String {
    let mut s = String::new();
    let nav = r.navigation.as_ref();
    let _ = writeln!(
        s,
        "navId {} · seq {} · {} · {} · {}",
        r.nav_id,
        r.seq,
        nav.map_or("navigate", |n| n.nav_type.as_str()),
        match r.phase {
            PerfPhase::Loading => "loading",
            PerfPhase::Loaded => "loaded",
            PerfPhase::Final => "final",
        },
        r.url
    );
    let vitals: Vec<String> = vitals_list(&r.vitals).iter().map(|(l, n, v)| vital_text(l, *n, *v)).collect();
    let _ = writeln!(s, "vitals: {}", vitals.join(" · "));
    if let Some(n) = nav {
        let f = |label: &str, v: Option<f64>| v.map(|x| format!("{label} {}", fmt_ms(x)));
        let parts: Vec<String> = [
            f("redirect", n.redirect_ms),
            f("dns", n.dns_ms),
            f("connect", n.connect_ms),
            f("tls", n.tls_ms),
            f("wait", n.wait_ms),
            f("download", n.download_ms),
            f("domInteractive", n.dom_interactive_ms),
            f("DOMContentLoaded", n.dom_content_loaded_ms),
            f("load", n.load_ms),
        ]
        .into_iter()
        .flatten()
        .collect();
        let _ = writeln!(
            s,
            "navigation: {} · document {} transferred ({} decoded){}",
            if parts.is_empty() { "(no timing yet)".to_owned() } else { parts.join(" · ") },
            fmt_bytes(n.transfer_bytes),
            fmt_bytes(n.decoded_bytes),
            n.protocol.as_deref().map(|p| format!(" · {p}")).unwrap_or_default()
        );
    } else if !r.support.navigation {
        s.push_str("navigation: unsupported\n");
    }
    if let Some(fp) = r.fp_ms {
        let _ = writeln!(s, "first paint {}", fmt_ms(fp));
    }
    if let Some(el) = &r.lcp_element {
        let _ = writeln!(s, "LCP element: {el}");
    }
    if r.support.inp {
        let _ = writeln!(s, "interactions: {}", r.interactions);
    }
    match &r.long_tasks {
        Some(l) => {
            let _ = writeln!(s, "long tasks: {} · total {} · max {} · blocking {}", l.count, fmt_ms(l.total_ms), fmt_ms(l.max_ms), fmt_ms(l.blocking_ms));
        }
        None => s.push_str("long tasks: unsupported\n"),
    }
    let res = &r.resources;
    let types: Vec<String> = res.by_type.iter().take(8).map(|t| format!("{} {}×{}", t.initiator_type, t.count, fmt_bytes(t.transfer_bytes))).collect();
    let _ = writeln!(
        s,
        "resources: {} · {} transferred · {} decoded{}{}",
        res.count,
        fmt_bytes(res.transfer_bytes),
        fmt_bytes(res.decoded_bytes),
        if res.restricted > 0 { format!(" · {} cross-origin without Timing-Allow-Origin (sizes withheld)", res.restricted) } else { String::new() },
        if types.is_empty() { String::new() } else { format!(" · {}", types.join(", ")) }
    );
    match &r.memory {
        Some(m) => {
            let _ = writeln!(s, "JS heap: {} used of {}", fmt_bytes(m.used_bytes), fmt_bytes(m.total_bytes));
        }
        None => s.push_str("memory: unsupported\n"),
    }
    s
}

/// One history sample on one line.
#[must_use]
pub fn sample_line(s: &PerfSample) -> String {
    let vitals: Vec<String> = vitals_list(&s.vitals)
        .iter()
        .filter(|(_, _, v)| v.status != MetricStatus::Unsupported)
        .map(|(l, n, v)| vital_text(l, *n, *v))
        .collect();
    format!(
        "{} {} navId {} {}{} · {}",
        crate::testrun::utc_string(s.ts),
        s.nav_type.as_deref().unwrap_or("navigate"),
        s.nav_id,
        vitals.join(" · "),
        s.load_ms.map(|l| format!(" · load {}", fmt_ms(l))).unwrap_or_default(),
        fmt_bytes(s.transfer_bytes)
    )
}

// ── page_performance ────────────────────────────────────────────────────────

/// Loads of the history `page_performance` shows by default.
pub const DEFAULT_HISTORY: usize = 5;
pub const MAX_HISTORY_ARG: usize = MAX_HISTORY_PER_URL;

/// The trailer of `page_performance`.
pub const RATINGS_NOTE: &str = "Ratings use the web-vitals thresholds (good ≤ first, poor > second): TTFB 0.8/1.8 s, FCP 1.8/3 s, LCP 2.5/4 s, CLS 0.1/0.25, INP 200/500 ms. unsupported = this engine (WebKit) cannot measure it; pending = not observed yet (INP needs an interaction, LCP a contentful paint). Offsets in ms from the navigation start. phase=final: the page was hidden or left.";

fn median(mut v: Vec<f64>) -> Option<f64> {
    if v.is_empty() {
        return None;
    }
    v.sort_by(f64::total_cmp);
    let n = v.len();
    Some(if n % 2 == 1 { v[n / 2] } else { f64::midpoint(v[n / 2 - 1], v[n / 2]) })
}

/// Each measured vital of `r` against the median of the same vital over
/// `previous` loads: `{metric, value, median, previousLoads, deltaPct, verdict}`.
#[must_use]
pub fn compare(r: &PerfRecord, previous: &[PerfSample]) -> Vec<Value> {
    let mut out = Vec::new();
    for (label, name, v) in vitals_list(&r.vitals) {
        let Some(x) = v.value else { continue };
        let prev: Vec<f64> = previous.iter().filter_map(|s| vitals_list(&s.vitals).into_iter().find(|(l, _, _)| *l == label).and_then(|(_, _, pv)| pv.value)).collect();
        let n = prev.len();
        let Some(m) = median(prev) else { continue };
        // CLS differences under 0.01 and times under 5% (or 20 ms) are noise.
        let (noise_abs, noise_rel): (f64, f64) = if name == VitalName::Cls { (0.01, 0.0) } else { (20.0, 0.05) };
        let diff = x - m;
        let verdict = if diff.abs() <= noise_abs.max(m.abs() * noise_rel) {
            "same"
        } else if diff < 0.0 {
            "better"
        } else {
            "worse"
        };
        let delta_pct = if m.abs() > f64::EPSILON { Some(((diff / m) * 1000.0).round() / 10.0) } else { None };
        out.push(serde_json::json!({ "metric": label, "value": x, "median": m, "previousLoads": n, "deltaPct": delta_pct, "verdict": verdict }));
    }
    out
}

/// `page_performance` for one tab: the body lines, the trailer and the
/// structured data. `records` are the tab's (oldest first); `history` gives
/// the last loads of a page, newest first.
///
/// # Errors
///
/// A bad argument (an unknown `navId`, an unparsable `url`).
pub fn page_performance(
    tab: &str,
    records: &[PerfRecord],
    history: impl Fn(&str, usize) -> Vec<PerfSample>,
    nav_id: Option<u64>,
    url: Option<&str>,
    history_count: usize,
) -> Result<(String, String, Value), String> {
    let key = match url {
        Some(u) => Some(history_key(u).ok_or_else(|| format!("{} is not an http(s) page URL", clean_text(u, 80, false)))?),
        None => None,
    };
    let selected = if let Some(n) = nav_id {
        Some(records.iter().rev().find(|r| r.nav_id == n).ok_or_else(|| {
            let ids: Vec<String> = records.iter().map(|r| r.nav_id.to_string()).collect();
            format!("no performance record for navId {n} in tab {tab} (navIds with one: {})", if ids.is_empty() { "none".into() } else { ids.join(", ") })
        })?)
    } else if let Some(k) = &key {
        records.iter().filter(|r| history_key(&r.url).as_deref() == Some(k.as_str())).max_by_key(|r| r.ts)
    } else {
        records.iter().max_by_key(|r| r.ts)
    };
    let page = selected.map(|r| r.url.clone()).or_else(|| url.map(str::to_owned));
    let previous: Vec<PerfSample> = match (&page, history_count) {
        (Some(p), n) if n > 0 => history(p, n + 1).into_iter().filter(|s| selected.is_none_or(|r| !(s.tab_id == tab && (s.ts - r.ts).abs() <= SAME_DOCUMENT_MS))).take(n).collect(),
        _ => Vec::new(),
    };
    let comparison = selected.map(|r| compare(r, &previous)).unwrap_or_default();
    let mut body = String::new();
    match selected {
        Some(r) => body.push_str(&record_lines(r)),
        None if records.is_empty() => body.push_str("(no performance data for this tab yet: it is measured for every document while the tab is shared, from the first tool call on)\n"),
        None => body.push_str("(no document of this tab on that page)\n"),
    }
    if !previous.is_empty() {
        let _ = writeln!(body, "\nprevious loads of {} (newest first):", page.as_deref().and_then(history_key).unwrap_or_default());
        for p in &previous {
            let _ = writeln!(body, "- {}", sample_line(p));
        }
    }
    if !comparison.is_empty() {
        let parts: Vec<String> = comparison
            .iter()
            .map(|c| {
                let name = match c["metric"].as_str().unwrap_or("") {
                    "TTFB" => VitalName::Ttfb,
                    "FCP" => VitalName::Fcp,
                    "LCP" => VitalName::Lcp,
                    "CLS" => VitalName::Cls,
                    _ => VitalName::Inp,
                };
                format!(
                    "{} {} vs median {} of {}: {}",
                    c["metric"].as_str().unwrap_or(""),
                    fmt_value(name, c["value"].as_f64().unwrap_or(0.0)),
                    fmt_value(name, c["median"].as_f64().unwrap_or(0.0)),
                    c["previousLoads"],
                    c["verdict"].as_str().unwrap_or("")
                )
            })
            .collect();
        let _ = writeln!(body, "compared with previous loads: {}", parts.join(" · "));
    }
    let others: Vec<Value> = records
        .iter()
        .rev()
        .map(|r| serde_json::json!({ "navId": r.nav_id, "seq": r.seq, "url": r.url, "ts": r.ts, "phase": r.phase }))
        .collect();
    if others.len() > 1 {
        let _ = writeln!(body, "\n{} documents measured in this tab (navId: url, newest first): {}", others.len(), records.iter().rev().take(10).map(|r| format!("{}: {}", r.nav_id, r.url)).collect::<Vec<_>>().join(" · "));
    }
    let data = serde_json::json!({ "record": selected, "history": previous, "comparison": comparison, "documents": others });
    Ok((body, RATINGS_NOTE.to_owned(), data))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const NOW: i64 = 1_800_000_000_000;

    fn snap(doc: &str, url: &str, origin: i64) -> Value {
        json!({
            "doc": doc, "url": url, "timeOrigin": origin, "phase": "loaded",
            "types": ["event", "first-input", "largest-contentful-paint", "mark", "measure", "navigation", "paint", "resource"],
            "nav": {"type": "reload", "dns": 3.2, "connect": 10, "tls": 6, "wait": 120, "ttfb": 140, "download": 8, "domInteractive": 300, "dcl": 320, "load": 900,
                    "transfer": 5300, "encoded": 5000, "decoded": 21000, "protocol": "h2", "redirect": 0},
            "fp": null, "fcp": 1900, "lcp": 2600.44, "lcpEl": "img https://cdn.example/hero.png?token=abc",
            "cls": null, "inp": 0, "interactions": 0, "longTasks": null,
            "res": {"script": {"count": 3, "transfer": 90000, "decoded": 300_000, "restricted": 0}, "img": {"count": 2, "transfer": 0, "decoded": 0, "restricted": 2}},
            "mem": null
        })
    }

    #[test]
    fn ratings_follow_web_vitals_thresholds() {
        assert_eq!(rate(VitalName::Fcp, 1800.0), Rating::Good);
        assert_eq!(rate(VitalName::Fcp, 1800.1), Rating::NeedsImprovement);
        assert_eq!(rate(VitalName::Fcp, 3000.0), Rating::NeedsImprovement);
        assert_eq!(rate(VitalName::Fcp, 3001.0), Rating::Poor);
        assert_eq!(rate(VitalName::Lcp, 2500.0), Rating::Good);
        assert_eq!(rate(VitalName::Lcp, 4000.1), Rating::Poor);
        assert_eq!(rate(VitalName::Cls, 0.1), Rating::Good);
        assert_eq!(rate(VitalName::Cls, 0.2), Rating::NeedsImprovement);
        assert_eq!(rate(VitalName::Cls, 0.26), Rating::Poor);
        assert_eq!(rate(VitalName::Inp, 200.0), Rating::Good);
        assert_eq!(rate(VitalName::Inp, 499.0), Rating::NeedsImprovement);
        assert_eq!(rate(VitalName::Inp, 501.0), Rating::Poor);
        assert_eq!(rate(VitalName::Ttfb, 800.0), Rating::Good);
        assert_eq!(rate(VitalName::Ttfb, 1800.0), Rating::NeedsImprovement);
        assert_eq!(rate(VitalName::Ttfb, 1800.5), Rating::Poor);
        assert_eq!(serde_json::to_value(Rating::NeedsImprovement).unwrap(), json!("needs-improvement"));
    }

    #[test]
    fn a_webkit_snapshot_marks_what_it_cannot_measure_as_unsupported() {
        let r = parse_perf(Some(&snap("abc1", "https://app.example/a?x=1", NOW - 5000)), NOW).unwrap();
        assert_eq!(r.ts, NOW - 5000);
        assert_eq!(r.doc, "abc1");
        assert!(r.support.lcp && r.support.inp && r.support.paint && r.support.navigation);
        assert!(!r.support.cls && !r.support.long_tasks && !r.support.memory);
        assert_eq!(r.vitals.cls, Vital { status: MetricStatus::Unsupported, value: None, rating: None }, "unsupported, not 0");
        assert_eq!(r.vitals.inp.status, MetricStatus::Pending, "no interaction yet");
        assert_eq!(r.vitals.ttfb.value, Some(140.0));
        assert_eq!(r.vitals.ttfb.rating, Some(Rating::Good));
        assert_eq!(r.vitals.fcp.rating, Some(Rating::NeedsImprovement));
        assert_eq!(r.vitals.lcp.value, Some(2600.4));
        assert_eq!(r.vitals.lcp.rating, Some(Rating::NeedsImprovement));
        let el = r.lcp_element.as_deref().unwrap();
        assert!(el.starts_with("img https://cdn.example/hero.png") && !el.contains("abc"), "{el}");
        assert!(r.long_tasks.is_none() && r.memory.is_none() && r.fp_ms.is_none());
        let nav = r.navigation.as_ref().unwrap();
        assert_eq!((nav.nav_type.as_str(), nav.redirect_ms, nav.protocol.as_deref()), ("reload", None, Some("h2")));
        assert_eq!(r.resources.count, 5);
        assert_eq!(r.resources.restricted, 2);
        assert_eq!(r.resources.by_type[0].initiator_type, "script", "heaviest first");
        let v = serde_json::to_value(&r).unwrap();
        assert_eq!(v["vitals"]["cls"], json!({"status": "unsupported"}));
        assert_eq!(v["id"], "abc1");
        for k in ["seq", "navId", "url", "ts", "updatedTs", "phase", "support", "navigation", "vitals", "interactions", "resources"] {
            assert!(v.get(k).is_some(), "{k} missing: {v}");
        }
        assert_eq!(v["support"]["longTasks"], false);
        assert_eq!(v["navigation"]["domContentLoadedMs"], 320.0);
    }

    #[test]
    fn supported_metrics_and_garbage() {
        let mut s = snap("d2", "https://app.example/", NOW);
        s["types"] = json!(["navigation", "paint", "largest-contentful-paint", "layout-shift", "event", "longtask"]);
        s["cls"] = json!(0);
        s["inp"] = json!(260);
        s["interactions"] = json!(4);
        s["longTasks"] = json!({"count": 2, "total": 300, "max": 200, "blocking": 200});
        s["mem"] = json!({"used": 1_048_576, "total": 2_097_152, "limit": 1e20});
        s["fcp"] = json!(-4);
        s["lcp"] = json!("nope");
        let r = parse_perf(Some(&s), NOW).unwrap();
        assert_eq!(r.vitals.cls.status, MetricStatus::Measured, "0 is a measured CLS where layout-shift exists");
        assert_eq!(r.vitals.cls.rating, Some(Rating::Good));
        assert_eq!(r.vitals.inp.rating, Some(Rating::NeedsImprovement));
        assert_eq!(r.long_tasks.unwrap().count, 2);
        assert!(r.memory.unwrap().limit_bytes <= MAX_BYTES);
        assert_eq!(r.vitals.fcp.status, MetricStatus::Pending);
        assert_eq!(r.vitals.lcp.status, MetricStatus::Pending);
        assert!(parse_perf(Some(&json!({"doc": "<bad>"})), NOW).is_none());
        assert!(parse_perf(Some(&json!(null)), NOW).is_none());
        assert!(parse_perf(None, NOW).is_none());
    }

    #[test]
    fn ring_updates_in_place_and_is_bounded() {
        let mut ring = VecDeque::new();
        let mut a = parse_perf(Some(&snap("a", "https://h/", NOW)), NOW).unwrap();
        upsert(&mut ring, a.clone());
        a.phase = PerfPhase::Final;
        upsert(&mut ring, a);
        assert_eq!(ring.len(), 1);
        assert_eq!(ring[0].phase, PerfPhase::Final);
        for i in 0..MAX_PERF_PER_TAB + 5 {
            upsert(&mut ring, parse_perf(Some(&snap(&format!("d{i}"), "https://h/", NOW)), NOW).unwrap());
        }
        assert_eq!(ring.len(), MAX_PERF_PER_TAB);
        assert_eq!(ring.back().unwrap().doc, format!("d{}", MAX_PERF_PER_TAB + 4));
    }

    #[test]
    fn history_is_per_page_newest_first_and_bounded() {
        assert_eq!(history_key("https://App.example:443/a/b?q=1#x").as_deref(), Some("https://app.example/a/b"));
        assert_eq!(history_key("about:blank"), None);
        let mut h = PerfHistory::default();
        for i in 0..(i64::try_from(MAX_HISTORY_PER_URL).unwrap() + 3) {
            let mut r = parse_perf(Some(&snap(&format!("d{i}"), &format!("https://h/page?v={i}"), NOW + i * 1000)), NOW + i * 1000).unwrap();
            r.nav_id = u64::try_from(i).unwrap() + 1;
            h.put("t", &r);
            // The same document again: an update, not a new load.
            r.phase = PerfPhase::Final;
            h.put("t", &r);
        }
        let got = h.get("https://h/page", 5);
        assert_eq!(got.len(), 5);
        assert!(got[0].ts > got[1].ts, "newest first");
        assert_eq!(got[0].phase, PerfPhase::Final);
        assert_eq!(h.get("https://h/page", 100).len(), MAX_HISTORY_PER_URL);
        assert!(h.get("https://h/other", 5).is_empty());
        // Least recently loaded pages go first.
        for i in 0..MAX_HISTORY_URLS {
            let r = parse_perf(Some(&snap("x", &format!("https://h/p{i}"), NOW)), NOW).unwrap();
            h.put("t", &r);
        }
        assert!(h.get("https://h/page", 5).is_empty());
        assert_eq!(h.get("https://h/p0", 5).len(), 1);
    }

    #[test]
    fn page_performance_selects_compares_and_refuses_unknown_navs() {
        let mut h = PerfHistory::default();
        let mut recs = Vec::new();
        for (i, lcp) in [(1_i64, 3000.0), (2, 3100.0), (3, 2000.0)] {
            let mut s = snap(&format!("d{i}"), "https://h/a", NOW + i * 10_000);
            s["lcp"] = json!(lcp);
            let mut r = parse_perf(Some(&s), NOW + i * 10_000).unwrap();
            r.nav_id = u64::try_from(i).unwrap();
            h.put("t", &r);
            recs.push(r);
        }
        let hist = |u: &str, n: usize| h.get(u, n);
        let (body, trailer, data) = page_performance("t", &recs, hist, None, None, 5).unwrap();
        assert_eq!(data["record"]["navId"], 3);
        assert_eq!(data["history"].as_array().unwrap().len(), 2, "the selected load is not its own history");
        let lcp = data["comparison"].as_array().unwrap().iter().find(|c| c["metric"] == "LCP").unwrap();
        assert_eq!((lcp["median"].as_f64(), lcp["verdict"].as_str()), (Some(3050.0), Some("better")));
        assert!(body.contains("compared with previous loads") && trailer.contains("2.5/4 s"), "{body}");
        let (_, _, d1) = page_performance("t", &recs, hist, Some(1), None, 0).unwrap();
        assert_eq!(d1["record"]["navId"], 1);
        assert!(d1["history"].as_array().unwrap().is_empty());
        let err = page_performance("t", &recs, hist, Some(9), None, 5).unwrap_err();
        assert!(err.contains("navIds with one: 1, 2, 3"), "{err}");
        assert!(page_performance("t", &recs, hist, None, Some("about:blank"), 5).is_err());
        let (body, _, d) = page_performance("t", &[], hist, None, Some("https://h/a"), 5).unwrap();
        assert!(d["record"].is_null() && d["history"].as_array().unwrap().len() == 3, "history without a record of this tab");
        assert!(body.contains("no performance data"), "{body}");
    }

    #[test]
    fn text_forms() {
        let r = parse_perf(Some(&snap("a", "https://h/", NOW)), NOW).unwrap();
        let t = record_lines(&r);
        assert!(t.contains("LCP 2.60 s needs-improvement"), "{t}");
        assert!(t.contains("CLS unsupported") && t.contains("INP pending") && t.contains("long tasks: unsupported"), "{t}");
        assert!(t.contains("2 cross-origin without Timing-Allow-Origin"), "{t}");
        let mut h = PerfHistory::default();
        h.put("t", &r);
        let line = sample_line(&h.get("https://h/", 1)[0]);
        assert!(line.contains("reload") && !line.contains("CLS"), "{line}");
    }
}
