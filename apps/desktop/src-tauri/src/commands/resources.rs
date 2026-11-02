//! Resource usage of Astral's web views and processes — a browser "task manager".
//!
//! # What is measured, and where it comes from (macOS)
//!
//! WebKit runs page content out of process. Astral's own process (Rust, Tauri,
//! AppKit) hosts every window, but a page's DOM and JavaScript live in a
//! `com.apple.WebKit.WebContent` process, and every web view also uses one
//! `com.apple.WebKit.Networking` and one `com.apple.WebKit.GPU` process. All of
//! them are launched by launchd as XPC services, so none is our child:
//! `ppid` is 1 and walking the process tree finds nothing.
//!
//! Two sources, unioned:
//!
//! 1. **WebKit SPI, per web view** — `-[WKWebView _webProcessIdentifier]`,
//!    `_networkProcessIdentifier` and `_gpuProcessIdentifier`, all `pid_t`
//!    getters. This is the only way to tell *which* WebContent process belongs
//!    to *which* tab.
//! 2. **Responsibility scan** — every pid on the system whose *responsible*
//!    process is ours (`responsibility_get_pid_responsible_for_pid`, resolved
//!    with `dlsym`), plus our direct children. This finds WebKit processes no
//!    Tauri web view points at (pre-warmed WebContent, a popup wry opened
//!    outside Tauri's registry) and helpers like `MTLCompilerService`.
//!
//! Per pid, `proc_pid_rusage(RUSAGE_INFO_V4)` gives:
//! - `ri_phys_footprint` — what Activity Monitor's "Memory" column, `top`'s
//!   `MEM` and `footprint(1)` report;
//! - `ri_resident_size` — resident set size;
//! - `ri_user_time + ri_system_time` — CPU time in **Mach absolute-time ticks**
//!   (not nanoseconds as the header claims: measured on arm64, 1 s of CPU read
//!   as 24 M ticks, i.e. `mach_timebase_info` 125/3), converted here.
//!
//! CPU % = Δ(cpu time) / Δ(wall time) × 100 between two samples of the same
//! process (same pid **and** same start time, so a reused pid starts over).
//! It can exceed 100 on several cores, like Activity Monitor. The first sample
//! of a process has no CPU figure (`null`). Two samples closer than
//! [`MIN_CPU_WINDOW`] reuse the previous figure instead of dividing by a few
//! milliseconds.
//!
//! Measured with `examples/resources_probe.rs` (macOS 27, arm64): footprints
//! match `footprint(1)` within 0–3.6 % at the same moment; a busy-looping
//! child reads 99 % here, and the kernel's own `wait4` accounting confirms the
//! counter (4.309 s vs 4.309 s). `top -l` reads ~20 % lower than both on every
//! process under load — its own sampling, not this module.
//!
//! # Private SPI — read-only, and what happens without it
//!
//! `_webProcessIdentifier`, `_networkProcessIdentifier`,
//! `_gpuProcessIdentifier` (WKWebView) and
//! `responsibility_get_pid_responsible_for_pid` (libsystem) are **private Apple
//! API**. They are only *read*: nothing is written, swizzled or retained. Each
//! selector is checked with `respondsToSelector:` before it is sent and the C
//! symbol is looked up with `dlsym`, so if Apple removes or renames one:
//! - a missing selector leaves that web view **unmapped** (`pid: null`), and a
//!   note says so — no crash, no exception;
//! - a missing `responsibility` symbol drops source 2; the SPI pids are still
//!   measured, a note says so.
//!
//! Both were verified present on macOS 27 (WebKit returns `i` — `int` — for all
//! three getters).
//!
//! # Shared processes
//!
//! Several web views can share one WebContent process (same site, process
//! reuse), and *every* web view shares the Networking and GPU processes. A
//! process is listed once in `processes` with all its web views, and a tab's
//! `footprintBytes`/`cpuPercent` are **its process's** numbers: when
//! `sharedWith` is non-empty the figure covers all those tabs together and is
//! not this tab's own. `totals` is computed here from the de-duplicated process
//! list — the UI must never sum tabs.
//!
//! # Limits
//!
//! - The main web view hosts every in-app panel; WebKit has no per-element or
//!   per-component memory API (`performance.memory` is Chrome-only), so the
//!   main view gets one process-level number.
//! - `ui` is Astral's own native process. The main window's DOM/JS is the
//!   WebContent process labelled `main`.
//! - Started from a terminal, a bare dev binary may have the terminal as its
//!   responsible process; then source 2 finds less (SPI pids still work).
//! - Windows (WebView2) and Linux: `platformSupported: false`, no numbers yet.
//!
//! # Contract
//!
//! `resources_snapshot()` → [`ResourcesSnapshot`]; `resources_watch(intervalMs)`
//! emits the same payload as `resources:update` to the main web view every
//! `intervalMs` (clamped to 1000‥60000) until `resources_unwatch()`, a new
//! `resources_watch` (which replaces it), or the main web view going away.
//! All three are main-window only.

// The prose names WebKit, AppKit, WebContent and WKWebView throughout.
#![allow(clippy::doc_markdown)]

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, EventTarget, Manager};

use super::streaming_app::{MOUNT_TAB_PREFIX, WINDOW_PREFIX};

/// Event emitted by [`resources_watch`] with a [`ResourcesSnapshot`] payload.
pub const UPDATE_EVENT: &str = "resources:update";

const MAIN_LABEL: &str = "main";
const PIP_LABEL: &str = crate::pip::PIP_LABEL;
/// Same prefix `commands/browser.rs` builds tab labels with (`label_for`);
/// a test keeps the two in step.
const TAB_PREFIX: &str = "astral-tab-";

/// Watch interval bounds, in milliseconds.
pub const MIN_WATCH_INTERVAL_MS: u64 = 1_000;
pub const MAX_WATCH_INTERVAL_MS: u64 = 60_000;

/// Samples closer than this reuse the previous CPU figure.
const MIN_CPU_WINDOW: Duration = Duration::from_millis(500);

/// How long one web view may take to answer its pid query on the main thread.
const WEBVIEW_QUERY_TIMEOUT: Duration = Duration::from_secs(2);

// ── Contract types ───────────────────────────────────────────────────────────

/// One full resources sample.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ResourcesSnapshot {
    /// Milliseconds since the Unix epoch.
    pub ts: u64,
    pub totals: Totals,
    /// De-duplicated: each pid once.
    pub processes: Vec<ProcessUsage>,
    /// One entry per Tauri web view.
    pub tabs: Vec<TabUsage>,
    pub platform_supported: bool,
    /// Human-readable caveats for this sample (English).
    pub notes: Vec<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Totals {
    /// Sum of `footprintBytes` over `processes`.
    pub footprint_bytes: u64,
    /// Sum of known `cpuPercent` over `processes`; `null` when none is known yet.
    pub cpu_percent: Option<f64>,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq, PartialOrd, Ord, Hash)]
#[serde(rename_all = "lowercase")]
pub enum ProcessKind {
    /// Astral's own native process.
    Ui,
    Webcontent,
    Networking,
    Gpu,
    Other,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProcessUsage {
    pub pid: i32,
    pub kind: ProcessKind,
    /// Executable name (e.g. `com.apple.WebKit.WebContent`).
    pub name: String,
    pub footprint_bytes: u64,
    pub resident_bytes: u64,
    /// `null` on the first sample of this process.
    pub cpu_percent: Option<f64>,
    /// Labels of the web views using this process (sorted).
    pub webviews: Vec<String>,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "kebab-case")]
pub enum TabKind {
    Main,
    Browser,
    Streaming,
    AppWindow,
    Pip,
    /// A web view with a label none of the above uses.
    Other,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TabUsage {
    pub label: String,
    /// The id the `browser_tab_*` commands take; `null` for windows.
    pub tab_id: Option<String>,
    pub kind: TabKind,
    /// The WebContent pid; `null` when it could not be mapped.
    pub pid: Option<i32>,
    /// Other web views in the same WebContent process (sorted). Non-empty means
    /// the numbers below are the shared process's, not this tab's alone.
    pub shared_with: Vec<String>,
    pub footprint_bytes: Option<u64>,
    pub cpu_percent: Option<f64>,
}

// ── Pure core (platform independent, unit tested) ───────────────────────────

/// Map a Tauri web view label to its kind and, for tab web views, its tab id.
#[must_use]
pub fn classify_label(label: &str) -> (TabKind, Option<String>) {
    if label == MAIN_LABEL {
        return (TabKind::Main, None);
    }
    if label == PIP_LABEL {
        return (TabKind::Pip, None);
    }
    if let Some(tab_id) = label.strip_prefix(TAB_PREFIX) {
        if tab_id.is_empty() {
            return (TabKind::Other, None);
        }
        let kind = if tab_id.starts_with(MOUNT_TAB_PREFIX) {
            TabKind::Streaming
        } else {
            TabKind::Browser
        };
        return (kind, Some(tab_id.to_owned()));
    }
    if label.starts_with(WINDOW_PREFIX) {
        return (TabKind::AppWindow, None);
    }
    (TabKind::Other, None)
}

/// Classify a process by its executable path.
#[must_use]
pub fn classify_path(path: &str) -> ProcessKind {
    let name = path.rsplit('/').next().unwrap_or(path);
    if name.starts_with("com.apple.WebKit.WebContent") {
        ProcessKind::Webcontent
    } else if name.starts_with("com.apple.WebKit.Networking") {
        ProcessKind::Networking
    } else if name.starts_with("com.apple.WebKit.GPU") {
        ProcessKind::Gpu
    } else {
        ProcessKind::Other
    }
}

/// CPU % between two cumulative CPU-time readings `wall` apart.
///
/// `None` when the wall time is zero or the counter went backwards (a reused
/// pid that slipped past the start-time check). Rounded to 0.1.
#[must_use]
#[allow(clippy::cast_precision_loss)] // ns counts far below 2^52 per interval
pub fn cpu_percent(prev_cpu_ns: u64, cur_cpu_ns: u64, wall: Duration) -> Option<f64> {
    let wall_ns = wall.as_nanos();
    if wall_ns == 0 || cur_cpu_ns < prev_cpu_ns {
        return None;
    }
    let pct = (cur_cpu_ns - prev_cpu_ns) as f64 / wall_ns as f64 * 100.0;
    Some((pct * 10.0).round() / 10.0)
}

/// The three WebKit processes one web view uses, as far as they could be read.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct WebviewPids {
    pub label: String,
    pub web: Option<i32>,
    pub network: Option<i32>,
    pub gpu: Option<i32>,
    /// `false` when `_webProcessIdentifier` is not available at all.
    pub spi_available: bool,
}

/// A process found by scanning rather than by asking a web view.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Discovered {
    pub pid: i32,
    pub kind: ProcessKind,
    pub name: String,
}

/// One process's counters.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ProcMetrics {
    pub footprint: u64,
    pub resident: u64,
    /// Cumulative user + system CPU time, nanoseconds.
    pub cpu_ns: u64,
    /// Process start (any monotonic unit); distinguishes a reused pid.
    pub start: u64,
}

/// Everything one sample read, before aggregation.
#[derive(Debug, Clone)]
pub struct RawSample {
    pub self_pid: i32,
    pub self_name: String,
    pub webviews: Vec<WebviewPids>,
    pub discovered: Vec<Discovered>,
    pub metrics: HashMap<i32, ProcMetrics>,
    /// Names for pids learnt only through the SPI.
    pub names: HashMap<i32, String>,
    pub at: Instant,
    pub notes: Vec<String>,
}

#[derive(Debug, Clone, Copy)]
struct CpuEntry {
    start: u64,
    cpu_ns: u64,
    at: Instant,
    last_percent: Option<f64>,
}

/// Previous CPU readings per pid. Lives across calls (see [`TRACKER`]).
#[derive(Debug, Default)]
pub struct CpuTracker {
    entries: HashMap<i32, CpuEntry>,
}

impl CpuTracker {
    /// Record `m` for `pid` at `now` and return its CPU %, if computable.
    pub fn observe(&mut self, pid: i32, m: &ProcMetrics, now: Instant) -> Option<f64> {
        match self.entries.get_mut(&pid) {
            Some(e) if e.start == m.start => {
                let wall = now.saturating_duration_since(e.at);
                if wall < MIN_CPU_WINDOW {
                    return e.last_percent;
                }
                let pct = cpu_percent(e.cpu_ns, m.cpu_ns, wall);
                *e = CpuEntry {
                    start: m.start,
                    cpu_ns: m.cpu_ns,
                    at: now,
                    last_percent: pct,
                };
                pct
            }
            _ => {
                self.entries.insert(
                    pid,
                    CpuEntry {
                        start: m.start,
                        cpu_ns: m.cpu_ns,
                        at: now,
                        last_percent: None,
                    },
                );
                None
            }
        }
    }

    /// Forget pids that are gone.
    pub fn retain(&mut self, live: &HashSet<i32>) {
        self.entries.retain(|pid, _| live.contains(pid));
    }
}

struct ProcAcc {
    kind: ProcessKind,
    name: String,
    webviews: BTreeSet<String>,
}

fn upsert(procs: &mut BTreeMap<i32, ProcAcc>, pid: i32, kind: ProcessKind, name: Option<&str>, label: Option<&str>) {
    let acc = procs.entry(pid).or_insert_with(|| ProcAcc {
        kind,
        name: String::new(),
        webviews: BTreeSet::new(),
    });
    // The most specific kind wins: anything beats `Other`.
    if acc.kind == ProcessKind::Other && kind != ProcessKind::Other {
        acc.kind = kind;
    }
    if acc.name.is_empty() {
        if let Some(n) = name {
            n.clone_into(&mut acc.name);
        }
    }
    if let Some(l) = label {
        acc.webviews.insert(l.to_owned());
    }
}

const fn default_name(kind: ProcessKind) -> &'static str {
    match kind {
        ProcessKind::Ui => "Astral",
        ProcessKind::Webcontent => "com.apple.WebKit.WebContent",
        ProcessKind::Networking => "com.apple.WebKit.Networking",
        ProcessKind::Gpu => "com.apple.WebKit.GPU",
        ProcessKind::Other => "",
    }
}

fn add_notes(notes: &mut Vec<String>, webviews: &[WebviewPids], tabs: &[TabUsage], unreadable: usize, no_cpu: bool) {
    if webviews.iter().any(|w| !w.spi_available) {
        notes.push(
            "WebKit's _webProcessIdentifier is not available on this system: some web views \
             could not be mapped to a process."
                .into(),
        );
    } else if webviews.iter().any(|w| w.web.is_none()) {
        notes.push("Some web views have no content process yet (still loading or never navigated).".into());
    }
    if tabs.iter().any(|t| !t.shared_with.is_empty()) {
        notes.push(
            "Some web views share one content process; their figures are the shared process's, \
             not per tab."
                .into(),
        );
    }
    if unreadable > 0 {
        notes.push(format!(
            "{unreadable} process(es) exited or could not be read during this sample."
        ));
    }
    if no_cpu {
        notes.push("CPU usage needs two samples; it will appear on the next one.".into());
    }
    notes.push(
        "The main window hosts every in-app panel in one web content process; WebKit offers no \
         per-panel memory figure."
            .into(),
    );
}

/// One entry per web view, carrying its WebContent process's figures.
fn tab_usages(webviews: &[WebviewPids], processes: &[ProcessUsage]) -> Vec<TabUsage> {
    let by_pid: HashMap<i32, &ProcessUsage> = processes.iter().map(|p| (p.pid, p)).collect();
    let mut tabs: Vec<TabUsage> = webviews
        .iter()
        .map(|wv| {
            let (kind, tab_id) = classify_label(&wv.label);
            let shared_with = wv
                .web
                .map(|pid| {
                    webviews
                        .iter()
                        .filter(|o| o.web == Some(pid) && o.label != wv.label)
                        .map(|o| o.label.clone())
                        .collect::<BTreeSet<_>>()
                        .into_iter()
                        .collect()
                })
                .unwrap_or_default();
            let owner = wv.web.and_then(|pid| by_pid.get(&pid));
            TabUsage {
                label: wv.label.clone(),
                tab_id,
                kind,
                pid: wv.web,
                shared_with,
                footprint_bytes: owner.map(|p| p.footprint_bytes),
                cpu_percent: owner.and_then(|p| p.cpu_percent),
            }
        })
        .collect();
    tabs.sort_by(|a, b| a.kind.cmp(&b.kind).then_with(|| a.label.cmp(&b.label)));
    tabs
}

/// Aggregate a raw sample: de-duplicate processes, attach web views, compute CPU.
#[must_use]
pub fn build_snapshot(raw: RawSample, tracker: &mut CpuTracker, ts: u64) -> ResourcesSnapshot {
    let RawSample {
        self_pid,
        self_name,
        webviews,
        discovered,
        metrics,
        names,
        at,
        mut notes,
    } = raw;

    let mut procs: BTreeMap<i32, ProcAcc> = BTreeMap::new();
    upsert(&mut procs, self_pid, ProcessKind::Ui, Some(&self_name), None);
    for wv in &webviews {
        for (pid, kind) in [
            (wv.web, ProcessKind::Webcontent),
            (wv.network, ProcessKind::Networking),
            (wv.gpu, ProcessKind::Gpu),
        ] {
            if let Some(pid) = pid {
                upsert(
                    &mut procs,
                    pid,
                    kind,
                    names.get(&pid).map(String::as_str),
                    Some(&wv.label),
                );
            }
        }
    }
    for d in &discovered {
        upsert(&mut procs, d.pid, d.kind, Some(&d.name), None);
    }

    let mut unreadable = 0usize;
    let mut processes = Vec::with_capacity(procs.len());
    for (pid, acc) in procs {
        let Some(m) = metrics.get(&pid) else {
            unreadable += 1;
            continue;
        };
        let name = if acc.name.is_empty() {
            default_name(acc.kind).to_owned()
        } else {
            acc.name
        };
        processes.push(ProcessUsage {
            pid,
            kind: acc.kind,
            name,
            footprint_bytes: m.footprint,
            resident_bytes: m.resident,
            cpu_percent: tracker.observe(pid, m, at),
            webviews: acc.webviews.into_iter().collect(),
        });
    }
    processes.sort_by(|a, b| a.kind.cmp(&b.kind).then(a.pid.cmp(&b.pid)));
    tracker.retain(&processes.iter().map(|p| p.pid).collect());

    let tabs = tab_usages(&webviews, &processes);

    let footprint_bytes = processes.iter().map(|p| p.footprint_bytes).sum();
    let known: Vec<f64> = processes.iter().filter_map(|p| p.cpu_percent).collect();
    let cpu_total = if known.is_empty() {
        None
    } else {
        Some((known.iter().sum::<f64>() * 10.0).round() / 10.0)
    };

    add_notes(&mut notes, &webviews, &tabs, unreadable, cpu_total.is_none());

    ResourcesSnapshot {
        ts,
        totals: Totals {
            footprint_bytes,
            cpu_percent: cpu_total,
        },
        processes,
        tabs,
        platform_supported: cfg!(target_os = "macos"),
        notes,
    }
}

// ── Platform: macOS ──────────────────────────────────────────────────────────

#[cfg(target_os = "macos")]
mod mac {
    use std::ffi::{c_void, CStr};
    use std::sync::OnceLock;

    use objc2::runtime::AnyObject;
    use objc2::{msg_send, sel};

    use super::{classify_path, Discovered, ProcMetrics};

    /// Read the three WebKit pids off a `WKWebView`. Returns
    /// `(web, network, gpu, web_selector_available)`.
    ///
    /// # Safety
    ///
    /// `ptr` must be null or a live `WKWebView`, and this must run on the main
    /// thread (inside `with_webview`).
    pub unsafe fn read_pids(ptr: *mut c_void) -> (Option<i32>, Option<i32>, Option<i32>, bool) {
        if ptr.is_null() {
            return (None, None, None, false);
        }
        // SAFETY: per the contract above, `ptr` is a live Objective-C object.
        let obj: &AnyObject = unsafe { &*ptr.cast::<AnyObject>() };
        let nonzero = |p: i32| (p > 0).then_some(p);
        // SAFETY (all six sends): `respondsToSelector:` is NSObject protocol;
        // each private getter is sent only after it answered YES, and each is
        // a no-argument method returning `pid_t` (`int`, encoding `i` —
        // verified with `method_getTypeEncoding`). Read-only.
        unsafe {
            let has_web: bool = msg_send![obj, respondsToSelector: sel!(_webProcessIdentifier)];
            let web = if has_web {
                nonzero(msg_send![obj, _webProcessIdentifier])
            } else {
                None
            };
            let has_net: bool = msg_send![obj, respondsToSelector: sel!(_networkProcessIdentifier)];
            let net = if has_net {
                nonzero(msg_send![obj, _networkProcessIdentifier])
            } else {
                None
            };
            let has_gpu: bool = msg_send![obj, respondsToSelector: sel!(_gpuProcessIdentifier)];
            let gpu = if has_gpu {
                nonzero(msg_send![obj, _gpuProcessIdentifier])
            } else {
                None
            };
            (web, net, gpu, has_web)
        }
    }

    /// `mach_timebase_info_data_t`. Declared here because `libc` deprecated its
    /// copy in favour of the `mach2` crate, which is not in the graph.
    #[repr(C)]
    struct MachTimebaseInfo {
        numer: u32,
        denom: u32,
    }

    extern "C" {
        fn mach_timebase_info(info: *mut MachTimebaseInfo) -> libc::c_int;
    }

    fn timebase() -> (u64, u64) {
        static TB: OnceLock<(u64, u64)> = OnceLock::new();
        *TB.get_or_init(|| {
            let mut info = MachTimebaseInfo { numer: 0, denom: 0 };
            // SAFETY: plain out-parameter call into libsystem.
            let rc = unsafe { mach_timebase_info(&raw mut info) };
            if rc != 0 || info.denom == 0 {
                (1, 1)
            } else {
                (u64::from(info.numer), u64::from(info.denom))
            }
        })
    }

    fn ticks_to_ns(ticks: u64) -> u64 {
        let (numer, denom) = timebase();
        u64::try_from(u128::from(ticks) * u128::from(numer) / u128::from(denom)).unwrap_or(u64::MAX)
    }

    pub fn measure(pid: i32) -> Option<ProcMetrics> {
        // SAFETY: `rusage_info_v4` is plain integers, all-zero is valid.
        let mut info: libc::rusage_info_v4 = unsafe { std::mem::zeroed() };
        // SAFETY: the buffer is a `rusage_info_v4` and the flavor says V4;
        // libproc's prototype types it `rusage_info_t *` (`void **`) but writes
        // the struct in place.
        let rc =
            unsafe { libc::proc_pid_rusage(pid, libc::RUSAGE_INFO_V4, (&raw mut info).cast::<libc::rusage_info_t>()) };
        if rc != 0 {
            return None;
        }
        Some(ProcMetrics {
            footprint: info.ri_phys_footprint,
            resident: info.ri_resident_size,
            cpu_ns: ticks_to_ns(info.ri_user_time.saturating_add(info.ri_system_time)),
            start: info.ri_proc_start_abstime,
        })
    }

    pub fn path_of(pid: i32) -> Option<String> {
        let mut buf = vec![0u8; 4 * 1024];
        // SAFETY: buffer of the stated size; proc_pidpath NUL-terminates.
        let n = unsafe { libc::proc_pidpath(pid, buf.as_mut_ptr().cast(), 4 * 1024) };
        if n <= 0 {
            return None;
        }
        buf.truncate(usize::try_from(n).ok()?);
        String::from_utf8(buf).ok()
    }

    pub fn name_of(pid: i32) -> String {
        path_of(pid)
            .and_then(|p| p.rsplit('/').next().map(str::to_owned))
            .unwrap_or_default()
    }

    type ResponsibleFn = unsafe extern "C" fn(libc::pid_t) -> libc::pid_t;

    /// `responsibility_get_pid_responsible_for_pid`, private, looked up once.
    fn responsible_fn() -> Option<ResponsibleFn> {
        static F: OnceLock<Option<ResponsibleFn>> = OnceLock::new();
        *F.get_or_init(|| {
            const SYM: &CStr = c"responsibility_get_pid_responsible_for_pid";
            // SAFETY: dlsym with RTLD_DEFAULT and a NUL-terminated name.
            let p = unsafe { libc::dlsym(libc::RTLD_DEFAULT, SYM.as_ptr()) };
            if p.is_null() {
                None
            } else {
                // SAFETY: the symbol's C prototype is `pid_t (pid_t)`.
                Some(unsafe { std::mem::transmute::<*mut c_void, ResponsibleFn>(p) })
            }
        })
    }

    fn list(fill: impl Fn(*mut c_void, i32) -> i32) -> Vec<i32> {
        let count = fill(std::ptr::null_mut(), 0).max(0);
        let cap = usize::try_from(count).unwrap_or(0) + 64;
        let mut buf = vec![0i32; cap];
        let bytes = i32::try_from(cap * std::mem::size_of::<i32>()).unwrap_or(i32::MAX);
        let n = fill(buf.as_mut_ptr().cast(), bytes);
        buf.truncate(usize::try_from(n).unwrap_or(0).min(cap));
        buf.retain(|&p| p > 0);
        buf
    }

    /// Our children, plus every process we are responsible for. Returns the
    /// processes and whether the responsibility lookup was available.
    pub fn scan(me: i32) -> (Vec<Discovered>, bool) {
        // SAFETY: both fill a caller-sized pid buffer (or count with NULL).
        let mut pids = list(|b, s| unsafe { libc::proc_listchildpids(me, b, s) });
        let resp = responsible_fn();
        if let Some(f) = resp {
            let all = list(|b, s| unsafe { libc::proc_listallpids(b, s) });
            // SAFETY: `f` is the resolved symbol; it takes and returns a pid.
            pids.extend(all.into_iter().filter(|&p| p != me && unsafe { f(p) } == me));
        }
        pids.sort_unstable();
        pids.dedup();
        let found = pids
            .into_iter()
            .filter(|&p| p != me)
            .filter_map(|pid| {
                let path = path_of(pid)?;
                let name = path.rsplit('/').next().unwrap_or(&path).to_owned();
                Some(Discovered {
                    pid,
                    kind: classify_path(&path),
                    name,
                })
            })
            .collect();
        (found, resp.is_some())
    }
}

// ── Sampling ─────────────────────────────────────────────────────────────────

static TRACKER: Mutex<Option<CpuTracker>> = Mutex::new(None);

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
}

/// Ask every Tauri web view for its WebKit pids (on the main thread).
#[cfg(target_os = "macos")]
async fn webview_pids<R: tauri::Runtime>(app: &AppHandle<R>) -> Vec<WebviewPids> {
    let mut pending = Vec::new();
    for (label, webview) in app.webviews() {
        let (tx, rx) = tokio::sync::oneshot::channel();
        let sent = webview.with_webview(move |platform| {
            // SAFETY: `inner()` is the live WKWebView wry owns, and Tauri runs
            // this closure on the main thread.
            let r = unsafe { mac::read_pids(platform.inner()) };
            let _ = tx.send(r);
        });
        pending.push((label, sent.is_ok().then_some(rx)));
    }
    let mut out = Vec::with_capacity(pending.len());
    for (label, rx) in pending {
        let r = match rx {
            Some(rx) => tokio::time::timeout(WEBVIEW_QUERY_TIMEOUT, rx)
                .await
                .ok()
                .and_then(Result::ok),
            None => None,
        };
        let (web, network, gpu, spi_available) = r.unwrap_or((None, None, None, true));
        out.push(WebviewPids {
            label,
            web,
            network,
            gpu,
            spi_available,
        });
    }
    out
}

/// Take one sample. What the commands and the watcher call; public so a
/// harness (`examples/resources_probe.rs`) can call it without IPC.
pub async fn sample<R: tauri::Runtime>(app: &AppHandle<R>) -> ResourcesSnapshot {
    #[cfg(target_os = "macos")]
    {
        let webviews = webview_pids(app).await;
        let joined = tauri::async_runtime::spawn_blocking(move || {
            let me = i32::try_from(std::process::id()).unwrap_or(0);
            let (discovered, resp_ok) = mac::scan(me);
            let mut notes = Vec::new();
            if !resp_ok {
                notes.push(
                    "The responsibility lookup is unavailable: only processes reported by web \
                     views are measured."
                        .into(),
                );
            }
            let mut all: HashSet<i32> = discovered.iter().map(|d| d.pid).collect();
            all.insert(me);
            let mut names = HashMap::new();
            for wv in &webviews {
                for pid in [wv.web, wv.network, wv.gpu].into_iter().flatten() {
                    if all.insert(pid) {
                        names.insert(pid, mac::name_of(pid));
                    }
                }
            }
            let metrics = all.iter().filter_map(|&p| mac::measure(p).map(|m| (p, m))).collect();
            let raw = RawSample {
                self_pid: me,
                self_name: mac::name_of(me),
                webviews,
                discovered,
                metrics,
                names,
                at: Instant::now(),
                notes,
            };
            let mut guard = TRACKER.lock().unwrap_or_else(PoisonError::into_inner);
            build_snapshot(raw, guard.get_or_insert_with(CpuTracker::default), now_ms())
        })
        .await;
        joined.unwrap_or_else(|e| unsupported(app, vec![format!("sampling failed: {e}")]))
    }
    #[cfg(not(target_os = "macos"))]
    {
        unsupported(
            app,
            vec!["Resource measurement is not supported on this platform yet.".into()],
        )
    }
}

/// A snapshot that lists the web views but measures nothing.
fn unsupported<R: tauri::Runtime>(app: &AppHandle<R>, notes: Vec<String>) -> ResourcesSnapshot {
    let mut tabs: Vec<TabUsage> = app
        .webviews()
        .into_keys()
        .map(|label| {
            let (kind, tab_id) = classify_label(&label);
            TabUsage {
                label,
                tab_id,
                kind,
                pid: None,
                shared_with: Vec::new(),
                footprint_bytes: None,
                cpu_percent: None,
            }
        })
        .collect();
    tabs.sort_by(|a, b| a.kind.cmp(&b.kind).then_with(|| a.label.cmp(&b.label)));
    ResourcesSnapshot {
        ts: now_ms(),
        totals: Totals {
            footprint_bytes: 0,
            cpu_percent: None,
        },
        processes: Vec::new(),
        tabs,
        platform_supported: false,
        notes,
    }
}

// ── Commands (main window only) ──────────────────────────────────────────────

fn main_only<R: tauri::Runtime>(webview: &tauri::Webview<R>) -> Result<(), String> {
    if webview.label() == MAIN_LABEL {
        Ok(())
    } else {
        Err("resources commands are only available to Astral's main window".into())
    }
}

/// One resources sample. CPU figures are `null` on the first call.
///
/// # Errors
///
/// When called from anything but the main window.
#[tauri::command]
pub async fn resources_snapshot(webview: tauri::Webview, app: AppHandle) -> Result<ResourcesSnapshot, String> {
    main_only(&webview)?;
    Ok(sample(&app).await)
}

struct Watch {
    generation: u64,
    task: tauri::async_runtime::JoinHandle<()>,
}

static WATCH: Mutex<Option<Watch>> = Mutex::new(None);

/// Clamp a requested watch interval.
#[must_use]
pub fn clamp_interval(interval_ms: u64) -> u64 {
    interval_ms.clamp(MIN_WATCH_INTERVAL_MS, MAX_WATCH_INTERVAL_MS)
}

/// Emit `resources:update` to the main web view every `interval_ms` (clamped
/// to 1000‥60000). Replaces any running watch. Returns the effective interval.
///
/// Stops on [`resources_unwatch`], on the next `resources_watch`, or when the
/// main web view is gone. Tauri does not expose how many JS listeners an event
/// has, so the frontend must call `resources_unwatch` when its view unmounts;
/// a page reload that calls `resources_watch` again replaces, never stacks.
///
/// # Errors
///
/// When called from anything but the main window.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub fn resources_watch(webview: tauri::Webview, app: AppHandle, interval_ms: u64) -> Result<u64, String> {
    main_only(&webview)?;
    let interval = clamp_interval(interval_ms);
    let mut guard = WATCH.lock().unwrap_or_else(PoisonError::into_inner);
    let generation = guard.as_ref().map_or(1, |w| w.generation + 1);
    if let Some(old) = guard.take() {
        old.task.abort();
    }
    let task = tauri::async_runtime::spawn(async move {
        loop {
            if app.get_webview(MAIN_LABEL).is_none() {
                break;
            }
            let snap = sample(&app).await;
            if app
                .emit_to(EventTarget::webview(MAIN_LABEL), UPDATE_EVENT, &snap)
                .is_err()
            {
                break;
            }
            tokio::time::sleep(Duration::from_millis(interval)).await;
        }
        let mut guard = WATCH.lock().unwrap_or_else(PoisonError::into_inner);
        if guard.as_ref().is_some_and(|w| w.generation == generation) {
            *guard = None;
        }
    });
    *guard = Some(Watch { generation, task });
    Ok(interval)
}

/// Stop the watch started by [`resources_watch`]. Returns whether one was running.
///
/// # Errors
///
/// When called from anything but the main window.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub fn resources_unwatch(webview: tauri::Webview) -> Result<bool, String> {
    main_only(&webview)?;
    let watch = WATCH.lock().unwrap_or_else(PoisonError::into_inner).take();
    Ok(watch.map(|w| w.task.abort()).is_some())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn metrics(footprint: u64, cpu_ns: u64, start: u64) -> ProcMetrics {
        ProcMetrics {
            footprint,
            resident: footprint / 2,
            cpu_ns,
            start,
        }
    }

    fn wv(label: &str, web: Option<i32>) -> WebviewPids {
        WebviewPids {
            label: label.into(),
            web,
            network: Some(900),
            gpu: Some(901),
            spi_available: true,
        }
    }

    fn raw(webviews: Vec<WebviewPids>, metrics: HashMap<i32, ProcMetrics>, at: Instant) -> RawSample {
        RawSample {
            self_pid: 1,
            self_name: "astral-desktop".into(),
            webviews,
            discovered: Vec::new(),
            metrics,
            names: HashMap::new(),
            at,
            notes: Vec::new(),
        }
    }

    #[test]
    fn labels_map_to_kinds_and_tab_ids() {
        assert_eq!(classify_label("main"), (TabKind::Main, None));
        assert_eq!(classify_label("pip"), (TabKind::Pip, None));
        assert_eq!(
            classify_label("astral-tab-panel-1"),
            (TabKind::Browser, Some("panel-1".into()))
        );
        assert_eq!(
            classify_label("astral-tab-streaming-app-netflix"),
            (TabKind::Streaming, Some("streaming-app-netflix".into()))
        );
        assert_eq!(classify_label("astral-app-netflix"), (TabKind::AppWindow, None));
        assert_eq!(classify_label("astral-tab-"), (TabKind::Other, None));
        assert_eq!(classify_label("popup-1"), (TabKind::Other, None));
    }

    #[test]
    fn tab_prefix_matches_browser_rs() {
        assert_eq!(super::super::browser::label_for("x"), format!("{TAB_PREFIX}x"));
        let svc = &super::super::streaming_app::STREAMING_APPS[0];
        assert_eq!(
            classify_label(&super::super::browser::label_for(&svc.mount_tab_id())).0,
            TabKind::Streaming
        );
        assert_eq!(classify_label(&svc.window_label()).0, TabKind::AppWindow);
    }

    #[test]
    fn kinds_serialize_as_the_contract_says() {
        let j = |v: serde_json::Result<String>| v.unwrap_or_default();
        assert_eq!(j(serde_json::to_string(&TabKind::AppWindow)), "\"app-window\"");
        assert_eq!(j(serde_json::to_string(&TabKind::Streaming)), "\"streaming\"");
        assert_eq!(j(serde_json::to_string(&ProcessKind::Webcontent)), "\"webcontent\"");
        assert_eq!(j(serde_json::to_string(&ProcessKind::Ui)), "\"ui\"");
    }

    #[test]
    fn paths_classify() {
        let base = "/System/Library/Frameworks/WebKit.framework/Versions/A/XPCServices";
        assert_eq!(
            classify_path(&format!(
                "{base}/com.apple.WebKit.WebContent.xpc/Contents/MacOS/com.apple.WebKit.WebContent"
            )),
            ProcessKind::Webcontent
        );
        assert_eq!(
            classify_path(&format!(
                "{base}/com.apple.WebKit.Networking.xpc/Contents/MacOS/com.apple.WebKit.Networking"
            )),
            ProcessKind::Networking
        );
        assert_eq!(
            classify_path(&format!(
                "{base}/com.apple.WebKit.GPU.xpc/Contents/MacOS/com.apple.WebKit.GPU"
            )),
            ProcessKind::Gpu
        );
        assert_eq!(classify_path("/usr/libexec/MTLCompilerService"), ProcessKind::Other);
    }

    #[test]
    fn cpu_delta_math() {
        // 0.5 s of CPU over 1 s of wall time = 50 %.
        assert_eq!(
            cpu_percent(1_000_000_000, 1_500_000_000, Duration::from_secs(1)),
            Some(50.0)
        );
        // Two cores busy = 200 %.
        assert_eq!(cpu_percent(0, 4_000_000_000, Duration::from_secs(2)), Some(200.0));
        // Rounded to 0.1.
        assert_eq!(cpu_percent(0, 1_234_567, Duration::from_millis(100)), Some(1.2));
        assert_eq!(cpu_percent(0, 0, Duration::from_secs(1)), Some(0.0));
        assert_eq!(
            cpu_percent(5, 1, Duration::from_secs(1)),
            None,
            "counter went backwards"
        );
        assert_eq!(cpu_percent(0, 1, Duration::ZERO), None);
    }

    #[test]
    fn tracker_needs_two_samples_and_restarts_on_pid_reuse() {
        let mut t = CpuTracker::default();
        let t0 = Instant::now();
        assert_eq!(t.observe(7, &metrics(1, 0, 10), t0), None, "first sample");
        let t1 = t0 + Duration::from_secs(1);
        assert_eq!(t.observe(7, &metrics(1, 250_000_000, 10), t1), Some(25.0));
        // Too soon: the previous figure, not a division by 1 ms.
        assert_eq!(
            t.observe(7, &metrics(1, 900_000_000, 10), t1 + Duration::from_millis(1)),
            Some(25.0)
        );
        // A new process under the same pid starts over.
        assert_eq!(t.observe(7, &metrics(1, 5, 99), t1 + Duration::from_secs(1)), None);
        t.retain(&HashSet::new());
        assert!(t.entries.is_empty());
    }

    #[test]
    fn shared_processes_are_listed_once_and_flagged() {
        let mut tracker = CpuTracker::default();
        let m: HashMap<_, _> = [
            (1, metrics(100, 0, 1)),
            (10, metrics(1_000, 0, 1)),
            (11, metrics(2_000, 0, 1)),
            (900, metrics(50, 0, 1)),
            (901, metrics(60, 0, 1)),
        ]
        .into();
        let webviews = vec![
            wv("main", Some(10)),
            wv("astral-tab-panel-a", Some(11)),
            wv("astral-tab-panel-b", Some(11)),
            wv("astral-tab-panel-c", None),
        ];
        let s = build_snapshot(raw(webviews, m, Instant::now()), &mut tracker, 42);

        let pids: Vec<i32> = s.processes.iter().map(|p| p.pid).collect();
        assert_eq!(pids, vec![1, 10, 11, 900, 901], "each pid once, ordered by kind");
        // Totals count the shared process once: 100 + 1000 + 2000 + 50 + 60.
        assert_eq!(s.totals.footprint_bytes, 3_210);
        assert_eq!(s.totals.cpu_percent, None);

        let shared = s.processes.iter().find(|p| p.pid == 11).unwrap();
        assert_eq!(shared.webviews, vec!["astral-tab-panel-a", "astral-tab-panel-b"]);
        let net = s.processes.iter().find(|p| p.kind == ProcessKind::Networking).unwrap();
        assert_eq!(net.webviews.len(), 4);
        assert_eq!(net.name, "com.apple.WebKit.Networking");

        let tab_a = s.tabs.iter().find(|t| t.label == "astral-tab-panel-a").unwrap();
        assert_eq!(tab_a.shared_with, vec!["astral-tab-panel-b"]);
        assert_eq!(tab_a.footprint_bytes, Some(2_000));
        assert_eq!(tab_a.tab_id.as_deref(), Some("panel-a"));
        let main = s.tabs.iter().find(|t| t.kind == TabKind::Main).unwrap();
        assert!(main.shared_with.is_empty());
        let tab_c = s.tabs.iter().find(|t| t.label == "astral-tab-panel-c").unwrap();
        assert_eq!((tab_c.pid, tab_c.footprint_bytes), (None, None));
        assert_eq!(s.tabs[0].kind, TabKind::Main);
        assert!(s.notes.iter().any(|n| n.contains("share one content process")));
    }

    #[test]
    fn second_sample_has_cpu_and_unreadable_processes_are_dropped() {
        let mut t = CpuTracker::default();
        let t0 = Instant::now();
        let first: HashMap<_, _> = [(1, metrics(1, 0, 1)), (10, metrics(1, 0, 1))].into();
        let _ = build_snapshot(raw(vec![wv("main", Some(10))], first, t0), &mut t, 1);
        // pid 10 now uses 0.1 s per s; 900/901 were never readable.
        let second: HashMap<_, _> = [(1, metrics(1, 200_000_000, 1)), (10, metrics(1, 100_000_000, 1))].into();
        let s = build_snapshot(
            raw(vec![wv("main", Some(10))], second, t0 + Duration::from_secs(1)),
            &mut t,
            2,
        );
        assert_eq!(s.processes.len(), 2);
        assert_eq!(s.totals.cpu_percent, Some(30.0));
        assert_eq!(s.tabs[0].cpu_percent, Some(10.0));
        assert!(s.notes.iter().any(|n| n.contains("2 process(es)")));
    }

    #[test]
    fn discovered_processes_join_and_spi_kind_wins() {
        let mut t = CpuTracker::default();
        let mut r = raw(
            vec![wv("main", Some(10))],
            [(1, metrics(1, 0, 1)), (10, metrics(1, 0, 1)), (55, metrics(7, 0, 1))].into(),
            Instant::now(),
        );
        r.discovered = vec![
            Discovered {
                pid: 10,
                kind: ProcessKind::Other,
                name: "com.apple.WebKit.WebContent".into(),
            },
            Discovered {
                pid: 55,
                kind: ProcessKind::Other,
                name: "MTLCompilerService".into(),
            },
        ];
        let s = build_snapshot(r, &mut t, 0);
        assert_eq!(
            s.processes.iter().find(|p| p.pid == 10).unwrap().kind,
            ProcessKind::Webcontent
        );
        let other = s.processes.iter().find(|p| p.pid == 55).unwrap();
        assert_eq!(
            (other.kind, other.name.as_str()),
            (ProcessKind::Other, "MTLCompilerService")
        );
        assert!(other.webviews.is_empty());
    }

    #[test]
    fn payload_uses_the_contract_field_names() {
        let mut t = CpuTracker::default();
        let s = build_snapshot(
            raw(
                vec![wv("astral-tab-p", Some(10))],
                [(10, metrics(5, 0, 1))].into(),
                Instant::now(),
            ),
            &mut t,
            9,
        );
        let v = serde_json::to_value(&s).unwrap();
        for key in ["ts", "totals", "processes", "tabs", "platformSupported", "notes"] {
            assert!(v.get(key).is_some(), "{key}");
        }
        assert!(v["totals"].get("footprintBytes").is_some() && v["totals"].get("cpuPercent").is_some());
        let p = &v["processes"][0];
        for key in [
            "pid",
            "kind",
            "footprintBytes",
            "residentBytes",
            "cpuPercent",
            "webviews",
        ] {
            assert!(p.get(key).is_some(), "process.{key}");
        }
        let tab = &v["tabs"][0];
        for key in [
            "label",
            "tabId",
            "kind",
            "pid",
            "sharedWith",
            "footprintBytes",
            "cpuPercent",
        ] {
            assert!(tab.get(key).is_some(), "tab.{key}");
        }
    }

    #[test]
    fn watch_interval_is_clamped() {
        assert_eq!(clamp_interval(0), 1_000);
        assert_eq!(clamp_interval(250), 1_000);
        assert_eq!(clamp_interval(2_500), 2_500);
        assert_eq!(clamp_interval(u64::MAX), 60_000);
    }
}
