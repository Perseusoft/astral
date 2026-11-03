//! Error Inbox: what went wrong in a tab, grouped.
//!
//! The page-world capture (`js/capture.js`) reports one *event* per problem:
//! a `console.error`, an uncaught exception, an unhandled rejection, a
//! fetch/XHR answered with status >= 400, a request that never got an answer
//! (network failure, CORS, timeout), an API call slower than `slowApiMs`, or
//! a sub-resource (`<img>`, `<script>`, …) that failed to load. Each event
//! carries the last user action in the page (click, submit, Enter,
//! navigation) when it happened at most [`ACTION_WINDOW_MS`] before the
//! error — or, for a request, before the request *started*.
//!
//! Everything here came out of a web page, so it is validated the way
//! `capture.rs` validates the rest of the drain: strings cleaned and capped,
//! numbers clamped, URLs and headers re-redacted, and failed-response body
//! previews redacted again ([`redact_preview`]) whatever the script claims.
//!
//! [`ErrorStore`] groups events per tab by [`fingerprint`]:
//!
//! | kind | fingerprint |
//! |---|---|
//! | console / exception / rejection | normalized first message line + top stack frame `file:line` |
//! | http | method + normalized URL path + status |
//! | network | method + normalized URL path + `network` |
//! | slow | method + normalized URL path + `slow` |
//! | resource | normalized URL path + `resource` |
//!
//! "Normalized": numbers, UUIDs and hex ids in messages become `#`; id-looking
//! path segments become `:id`; the query string is dropped. Per tab at most
//! [`MAX_GROUPS_PER_TAB`] groups are kept (the least recently seen is evicted)
//! and each keeps its last [`MAX_SAMPLES`] occurrences. Every change to a
//! group gives it the tab's next `seq`, which is the cursor `sinceSeq` filters
//! on.

use std::collections::{HashMap, VecDeque};
use std::fmt::Write as _;
use std::sync::{LazyLock, Mutex};

use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::capture::{clamp, clean_text, headers, num, plausible_ts, redact_body, redact_url, string, MAX_DURATION_MS, MAX_TEXT_CHARS};
use crate::policy::{Groups, ToolGroup};

/// Groups kept per tab.
pub const MAX_GROUPS_PER_TAB: usize = 200;
/// Occurrences kept per group.
pub const MAX_SAMPLES: usize = 5;
/// An action is linked to an error that happened (or a request that started)
/// at most this long after it.
pub const ACTION_WINDOW_MS: i64 = 5_000;
/// Largest failed-response body preview, in bytes.
pub const PREVIEW_BYTES: usize = 2048;
/// Default `slowApiMs`.
pub const DEFAULT_SLOW_API_MS: u32 = 1500;
/// Error events accepted from one drain.
pub const MAX_ERRORS_PER_DRAIN: usize = 200;
/// Longest group message kept, in chars.
pub const MAX_MESSAGE_CHARS: usize = 1000;
/// Longest action label kept, in chars (the script clips at 60).
pub const MAX_LABEL_CHARS: usize = 80;

// ── Wire types (camelCase) ───────────────────────────────────────────────────

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ErrorKind {
    Console,
    Exception,
    Rejection,
    Http,
    Network,
    Slow,
    Resource,
}

impl ErrorKind {
    pub const ALL: [ErrorKind; 7] =
        [Self::Console, Self::Exception, Self::Rejection, Self::Http, Self::Network, Self::Slow, Self::Resource];

    #[must_use]
    pub fn parse(s: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|k| k.as_str() == s)
    }

    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Console => "console",
            Self::Exception => "exception",
            Self::Rejection => "rejection",
            Self::Http => "http",
            Self::Network => "network",
            Self::Slow => "slow",
            Self::Resource => "resource",
        }
    }

    /// The tool group an agent needs to see errors of this kind: script-side
    /// problems are `console`, anything about a request is `network`.
    #[must_use]
    pub fn group(self) -> ToolGroup {
        match self {
            Self::Console | Self::Exception | Self::Rejection => ToolGroup::Console,
            Self::Http | Self::Network | Self::Slow | Self::Resource => ToolGroup::Network,
        }
    }

    /// Whether these settings let an agent see errors of this kind.
    #[must_use]
    pub fn allowed(self, groups: &Groups) -> bool {
        groups.allows(self.group())
    }

    fn is_request(self) -> bool {
        matches!(self, Self::Http | Self::Network | Self::Slow | Self::Resource)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ActionKind {
    Click,
    Submit,
    Key,
    Navigate,
}

/// The user action an error is attributed to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ErrorAction {
    pub kind: ActionKind,
    /// Accessible name of the element (never a field's value), or the path
    /// navigated to.
    pub label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
    pub ts: i64,
}

/// A source position resolved through a source map.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedSource {
    pub file: String,
    /// 1-based.
    pub line: u32,
    /// 1-based.
    pub col: u32,
    /// Up to 3 lines of original source around `line`, from the map's
    /// `sourcesContent`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub snippet: Option<Vec<String>>,
    /// 1-based line number of `snippet[0]` (present with `snippet`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub snippet_start: Option<u32>,
}

/// Where an error was thrown (as the page reports it), 1-based.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceLoc {
    pub url: String,
    pub line: u32,
    pub col: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub resolved: Option<ResolvedSource>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerTiming {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dur: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub desc: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RequestInfo {
    pub method: String,
    pub url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration_ms: Option<f64>,
    pub request_headers: Vec<(String, String)>,
    pub response_headers: Vec<(String, String)>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub response_body_preview: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub server_timing: Option<Vec<ServerTiming>>,
}

/// One validated occurrence, as drained from a page.
#[derive(Debug, Clone, PartialEq)]
pub struct ErrorEvent {
    pub kind: ErrorKind,
    pub message: String,
    pub stack: Option<String>,
    pub source: Option<SourceLoc>,
    pub page_url: String,
    pub request: Option<RequestInfo>,
    pub action: Option<ErrorAction>,
    /// Epoch ms the error happened.
    pub ts: i64,
}

/// A group of occurrences with one fingerprint. The display fields (message,
/// stack, source, request, action, pageUrl) are those of the latest
/// occurrence.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ErrorGroup {
    /// Stable for a fingerprint: 16 hex digits.
    pub id: String,
    /// The tab's `seq` when this group last changed.
    pub seq: u64,
    pub kind: ErrorKind,
    pub message: String,
    pub count: u64,
    pub first_ts: i64,
    pub last_ts: i64,
    pub page_url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<SourceLoc>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stack: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub request: Option<RequestInfo>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub action: Option<ErrorAction>,
}

/// One kept occurrence of a group (for `error_detail`).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Sample {
    pub ts: i64,
    pub page_url: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration_ms: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub action: Option<ErrorAction>,
}

/// `devtools_errors_list`.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ErrorList {
    pub tab_id: String,
    /// Most recently changed first.
    pub groups: Vec<ErrorGroup>,
    /// Pass back as `sinceSeq` to get only groups that changed after this call.
    pub next_seq: u64,
}

/// One tab of `devtools_errors_summary`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TabErrorSummary {
    pub tab_id: String,
    /// Groups in the inbox.
    pub total: usize,
    /// Groups new or recurred since the last `mark_seen`.
    pub unseen: usize,
}

// ── Normalization and fingerprints ───────────────────────────────────────────

#[allow(clippy::expect_used)] // literal patterns, checked by the tests
fn re(p: &str) -> Regex {
    Regex::new(p).expect("valid regex")
}

static UUID: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b"));
static HEX_PREFIXED: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)\b0x[0-9a-f]+\b"));
static HEX_RUN: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)\b[0-9a-f]{8,}\b"));
static NUMBER: LazyLock<Regex> = LazyLock::new(|| re(r"\d+(?:\.\d+)?"));
static SPACES: LazyLock<Regex> = LazyLock::new(|| re(r"\s+"));
/// `url:line:col` in a stack line (`WebKit` `fn@url:l:c`, V8 `at fn (url:l:c)`).
static FRAME: LazyLock<Regex> = LazyLock::new(|| re(r"((?:https?|file)://[^\s()@]+?):(\d+):(\d+)(?:\)|\s|$)"));

/// Numbers, UUIDs and hex ids → `#`; whitespace collapsed; first line only.
#[must_use]
pub fn normalize_message(msg: &str) -> String {
    let first = msg.lines().find(|l| !l.trim().is_empty()).unwrap_or_default();
    let first: String = first.chars().take(300).collect();
    let s = UUID.replace_all(&first, "#");
    let s = HEX_PREFIXED.replace_all(&s, "#");
    let s = HEX_RUN.replace_all(&s, |c: &regex::Captures<'_>| {
        if c[0].bytes().any(|b| b.is_ascii_digit()) {
            "#".to_owned()
        } else {
            c[0].to_owned()
        }
    });
    let s = NUMBER.replace_all(&s, "#");
    SPACES.replace_all(s.trim(), " ").into_owned()
}

/// `origin/path` with id-looking segments folded to `:id`, query and
/// fragment dropped.
#[must_use]
pub fn normalize_path(url: &str) -> String {
    match url::Url::parse(url) {
        Ok(u) => {
            let path: Vec<String> = u.path_segments().map(|s| s.map(crate::hub::fold_segment).collect()).unwrap_or_default();
            format!("{}/{}", u.origin().ascii_serialization(), path.join("/"))
        }
        Err(_) => url.split(['?', '#']).next().unwrap_or_default().chars().take(200).collect(),
    }
}

/// `/path?query` of a URL for display (the origin is usually noise).
fn display_path(url: &str) -> String {
    match url::Url::parse(url) {
        Ok(u) => {
            let mut s = u.path().to_owned();
            if let Some(q) = u.query() {
                s.push('?');
                s.push_str(q);
            }
            clean_text(&s, 200, false)
        }
        Err(_) => clean_text(url, 200, false),
    }
}

/// The first frame of a stack that points at a real script URL:
/// `(url, line, col)`, 1-based.
#[must_use]
pub fn top_frame(stack: &str) -> Option<(String, u32, u32)> {
    stack.lines().find_map(|l| {
        let c = FRAME.captures(l.trim())?;
        let line = c[2].parse().ok().filter(|n| *n > 0)?;
        let col = c[3].parse().ok()?;
        Some((c[1].to_owned(), line, col))
    })
}

fn strip_query(url: &str) -> &str {
    url.split(['?', '#']).next().unwrap_or(url)
}

/// What decides which group an event joins.
#[must_use]
pub fn fingerprint(e: &ErrorEvent) -> String {
    let req = e.request.as_ref();
    let method = req.map_or("GET", |r| r.method.as_str());
    let path = req.map(|r| normalize_path(&r.url)).unwrap_or_default();
    match e.kind {
        ErrorKind::Console | ErrorKind::Exception | ErrorKind::Rejection => {
            let at = e.source.as_ref().map(|s| format!("{}:{}", strip_query(&s.url), s.line)).unwrap_or_default();
            format!("{}|{}|{at}", e.kind.as_str(), normalize_message(&e.message))
        }
        ErrorKind::Http => format!("http|{method}|{path}|{}", req.and_then(|r| r.status).unwrap_or(0)),
        ErrorKind::Network => format!("network|{method}|{path}|network"),
        ErrorKind::Slow => format!("slow|{method}|{path}|slow"),
        ErrorKind::Resource => format!("resource|{path}|resource"),
    }
}

/// The group id of a fingerprint.
#[must_use]
pub fn group_id(fingerprint: &str) -> String {
    let d = ring::digest::digest(&ring::digest::SHA256, fingerprint.as_bytes());
    crate::transport::hex(&d.as_ref()[..8])
}

// ── Redaction ────────────────────────────────────────────────────────────────

static JWT: LazyLock<Regex> = LazyLock::new(|| re(r"eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*"));
static AUTH_SCHEME: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)\b(bearer|basic|token)\s+[A-Za-z0-9._~+/=-]{8,}"));
/// A credential-looking key followed by `:` or `=` and its value (JSON string,
/// or a bare run up to a delimiter).
static SECRET_KV: LazyLock<Regex> = LazyLock::new(|| {
    re(r#"(?i)("?[\w-]*(?:secret|token|api[-_]?key|password|passwd|authorization|set-cookie|cookie|session|credential)[\w-]*"?\s*[:=]\s*)("(?:[^"\\]|\\.)*"?|[^\s,&;}\]]+)"#)
});

/// A failed response's body as kept for the inbox: credential-looking JSON
/// fields, `key=value` pairs, JWTs and bearer tokens replaced, then capped at
/// [`PREVIEW_BYTES`] (on a char boundary).
#[must_use]
pub fn redact_preview(body: &str) -> String {
    let (walked, _) = redact_body(body);
    let s = JWT.replace_all(&walked, "[redacted-jwt]");
    let s = AUTH_SCHEME.replace_all(&s, "$1 [redacted]");
    let s = SECRET_KV.replace_all(&s, |c: &regex::Captures<'_>| {
        let quoted = c[2].starts_with('"');
        format!("{}{}", &c[1], if quoted { "\"[redacted]\"" } else { "[redacted]" })
    });
    let mut cut = s.len().min(PREVIEW_BYTES);
    while !s.is_char_boundary(cut) {
        cut -= 1;
    }
    clean_text(&s[..cut], PREVIEW_BYTES, true)
}

/// `Server-Timing: db;dur=53.2;desc="Query", app;dur=47`.
#[must_use]
pub fn parse_server_timing(header: &str) -> Vec<ServerTiming> {
    header
        .split(',')
        .filter_map(|metric| {
            let mut parts = metric.split(';');
            let name = clean_text(parts.next()?.trim(), 64, false);
            if name.is_empty() {
                return None;
            }
            let mut t = ServerTiming { name, dur: None, desc: None };
            for p in parts {
                let Some((k, v)) = p.split_once('=') else { continue };
                let v = v.trim().trim_matches('"');
                match k.trim().to_ascii_lowercase().as_str() {
                    "dur" => t.dur = v.parse::<f64>().ok().filter(|d| d.is_finite()).map(|d| clamp(d, MAX_DURATION_MS)),
                    "desc" => t.desc = Some(clean_text(v, 120, false)),
                    _ => {}
                }
            }
            Some(t)
        })
        .take(16)
        .collect()
}

// ── Parsing what the page drained ────────────────────────────────────────────

/// Was an action at `action_ts` close enough before `anchor_ts` (the error,
/// or the start of the failing request) to be its cause?
#[must_use]
pub fn action_applies(action_ts: i64, anchor_ts: i64) -> bool {
    let d = anchor_ts - action_ts;
    (0..=ACTION_WINDOW_MS).contains(&d)
}

fn parse_action(v: &Value, anchor_ts: i64, now_ms: i64) -> Option<ErrorAction> {
    let a = v.get("action")?;
    let kind = match a.get("kind")?.as_str()? {
        "click" => ActionKind::Click,
        "submit" => ActionKind::Submit,
        "key" => ActionKind::Key,
        "navigate" => ActionKind::Navigate,
        _ => return None,
    };
    let ts = plausible_ts(a, "ts", now_ms);
    // Allow for the page's clock and ours rounding differently.
    if !action_applies(ts, anchor_ts + 50) {
        return None;
    }
    let role = string(a, "role", 32, false).filter(|r| !r.is_empty() && r.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'));
    Some(ErrorAction { kind, label: string(a, "label", MAX_LABEL_CHARS, false).unwrap_or_default(), role, ts })
}

fn parse_source(v: &Value) -> Option<SourceLoc> {
    let s = v.get("source")?;
    let url = s.get("url").and_then(Value::as_str).filter(|u| !u.is_empty())?;
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let pos = |k: &str| s.get(k).and_then(Value::as_f64).filter(|n| n.is_finite() && *n >= 0.0).map(|n| n.min(1e9) as u32);
    let line = pos("line").filter(|l| *l > 0)?;
    Some(SourceLoc { url: redact_url(url), line, col: pos("col").unwrap_or(0), resolved: None })
}

fn parse_request(v: &Value, kind: ErrorKind) -> Option<RequestInfo> {
    let r = v.get("request")?;
    let url = redact_url(r.get("url")?.as_str()?);
    let method = string(r, "method", 16, false)
        .map(|m| m.to_ascii_uppercase())
        .filter(|m| !m.is_empty() && m.bytes().all(|b| b.is_ascii_alphabetic()))
        .unwrap_or_else(|| "GET".into());
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let status = Some(clamp(num(r, "status"), 999.0) as u16).filter(|s| *s > 0);
    let duration_ms = r.get("durationMs").and_then(Value::as_f64).filter(|d| d.is_finite()).map(|d| clamp(d, MAX_DURATION_MS));
    let response_headers = headers(r, "responseHeaders");
    let server_timing = response_headers
        .iter()
        .find(|(k, _)| k == "server-timing")
        .map(|(_, v)| parse_server_timing(v))
        .filter(|t| !t.is_empty());
    // Bodies only for failed responses; never for slow successes.
    let response_body_preview =
        if kind == ErrorKind::Http { r.get("bodyPreview").and_then(Value::as_str).map(redact_preview) } else { None };
    Some(RequestInfo {
        method,
        url,
        status,
        duration_ms,
        request_headers: headers(r, "requestHeaders"),
        response_headers,
        response_body_preview,
        server_timing,
    })
}

/// The message a request-kind event is shown with, built here from the
/// validated request rather than taken from the page.
fn request_message(kind: ErrorKind, r: &RequestInfo, v: &Value) -> String {
    let path = display_path(&r.url);
    match kind {
        ErrorKind::Http => {
            let text = v.get("request").and_then(|r| string(r, "statusText", 60, false)).unwrap_or_default();
            let status = r.status.unwrap_or(0);
            if text.is_empty() {
                format!("{} {path} → {status}", r.method)
            } else {
                format!("{} {path} → {status} {text}", r.method)
            }
        }
        ErrorKind::Network => {
            let why = string(v, "message", 200, false).filter(|m| !m.is_empty()).unwrap_or_else(|| "network error".into());
            format!("{} {path} failed: {why}", r.method)
        }
        #[allow(clippy::cast_possible_truncation)]
        ErrorKind::Slow => format!("{} {path} took {} ms", r.method, r.duration_ms.unwrap_or(0.0).round() as i64),
        _ => {
            let tag = string(v, "tag", 16, false).filter(|t| t.chars().all(|c| c.is_ascii_alphanumeric())).unwrap_or_else(|| "resource".into());
            format!("<{}> failed to load: {path}", tag.to_ascii_lowercase())
        }
    }
}

/// One error event from the drain, validated. `None` for garbage.
#[must_use]
pub fn parse_error_event(v: &Value, now_ms: i64) -> Option<ErrorEvent> {
    let kind = ErrorKind::parse(v.get("kind")?.as_str()?)?;
    let ts = plausible_ts(v, "ts", now_ms);
    let page_url = v.get("pageUrl").and_then(Value::as_str).map(redact_url).unwrap_or_default();
    let stack = string(v, "stack", MAX_TEXT_CHARS, true).filter(|s| !s.trim().is_empty());
    let request = if kind.is_request() { Some(parse_request(v, kind)?) } else { None };
    let message = match &request {
        Some(r) => request_message(kind, r, v),
        None => string(v, "message", MAX_MESSAGE_CHARS, true).filter(|m| !m.trim().is_empty()).unwrap_or_else(|| kind.as_str().into()),
    };
    let source = if kind.is_request() {
        None
    } else {
        parse_source(v).or_else(|| {
            let (url, line, col) = top_frame(stack.as_deref()?)?;
            Some(SourceLoc { url: redact_url(&url), line, col, resolved: None })
        })
    };
    let anchor = v
        .get("request")
        .filter(|_| kind.is_request())
        .map_or(ts, |r| if r.get("startTs").is_some() { plausible_ts(r, "startTs", now_ms) } else { ts });
    Some(ErrorEvent { kind, message, stack, source, page_url, request, action: parse_action(v, anchor, now_ms), ts })
}

/// Every error event of a drain (`errs`), validated and capped.
#[must_use]
pub fn parse_error_events(v: &Value, now_ms: i64) -> Vec<ErrorEvent> {
    v.get("errs")
        .and_then(Value::as_array)
        .map(|a| a.iter().take(MAX_ERRORS_PER_DRAIN).filter_map(|e| parse_error_event(e, now_ms)).collect())
        .unwrap_or_default()
}

// ── The store ────────────────────────────────────────────────────────────────

#[derive(Debug)]
struct Entry {
    group: ErrorGroup,
    samples: VecDeque<Sample>,
}

#[derive(Debug, Default)]
struct TabErrors {
    seq: u64,
    seen_seq: u64,
    groups: HashMap<String, Entry>,
}

impl TabErrors {
    fn unseen(&self) -> usize {
        self.groups.values().filter(|e| e.group.seq > self.seen_seq).count()
    }
}

fn sample_of(e: &ErrorEvent) -> Sample {
    Sample {
        ts: e.ts,
        page_url: e.page_url.clone(),
        message: e.message.chars().take(300).collect(),
        status: e.request.as_ref().and_then(|r| r.status),
        duration_ms: e.request.as_ref().and_then(|r| r.duration_ms),
        action: e.action.clone(),
    }
}

/// Per-tab grouped errors. One lock; every operation is short.
#[derive(Debug, Default)]
pub struct ErrorStore {
    tabs: Mutex<HashMap<String, TabErrors>>,
}

impl ErrorStore {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    fn with<R>(&self, f: impl FnOnce(&mut HashMap<String, TabErrors>) -> R) -> R {
        let mut g = self.tabs.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        f(&mut g)
    }

    /// Fold events into the tab's groups. Returns the groups that changed,
    /// oldest change first.
    pub fn ingest(&self, tab: &str, events: Vec<ErrorEvent>) -> Vec<ErrorGroup> {
        if events.is_empty() {
            return Vec::new();
        }
        self.with(|tabs| {
            let t = tabs.entry(tab.to_owned()).or_default();
            let mut changed: Vec<String> = Vec::new();
            for e in events {
                let id = group_id(&fingerprint(&e));
                t.seq += 1;
                let seq = t.seq;
                let sample = sample_of(&e);
                if let Some(entry) = t.groups.get_mut(&id) {
                    let g = &mut entry.group;
                    g.count += 1;
                    g.seq = seq;
                    g.first_ts = g.first_ts.min(e.ts);
                    if e.ts >= g.last_ts {
                        g.last_ts = e.ts;
                        g.message = e.message;
                        g.page_url = e.page_url;
                        g.stack = e.stack;
                        g.request = e.request;
                        g.action = e.action;
                        let same_place = matches!((&g.source, &e.source), (Some(a), Some(b)) if a.url == b.url && a.line == b.line && a.col == b.col);
                        if !same_place {
                            g.source = e.source;
                        }
                    }
                    if entry.samples.len() >= MAX_SAMPLES {
                        entry.samples.pop_front();
                    }
                    entry.samples.push_back(sample);
                } else {
                    if t.groups.len() >= MAX_GROUPS_PER_TAB {
                        if let Some(oldest) = t.groups.values().min_by_key(|e| e.group.seq).map(|e| e.group.id.clone()) {
                            t.groups.remove(&oldest);
                            changed.retain(|c| *c != oldest);
                        }
                    }
                    let group = ErrorGroup {
                        id: id.clone(),
                        seq,
                        kind: e.kind,
                        message: e.message,
                        count: 1,
                        first_ts: e.ts,
                        last_ts: e.ts,
                        page_url: e.page_url,
                        source: e.source,
                        stack: e.stack,
                        request: e.request,
                        action: e.action,
                    };
                    t.groups.insert(id.clone(), Entry { group, samples: VecDeque::from([sample]) });
                }
                changed.retain(|c| *c != id);
                changed.push(id);
            }
            changed.iter().filter_map(|id| t.groups.get(id).map(|e| e.group.clone())).collect()
        })
    }

    /// Groups that changed after `since` (all with 0), most recent first.
    #[must_use]
    pub fn list(&self, tab: &str, since: u64) -> ErrorList {
        self.with(|tabs| {
            let Some(t) = tabs.get(tab) else {
                return ErrorList { tab_id: tab.to_owned(), groups: Vec::new(), next_seq: 0 };
            };
            let mut groups: Vec<ErrorGroup> = t.groups.values().filter(|e| e.group.seq > since).map(|e| e.group.clone()).collect();
            groups.sort_by_key(|g| std::cmp::Reverse(g.seq));
            ErrorList { tab_id: tab.to_owned(), groups, next_seq: t.seq }
        })
    }

    /// One group and its kept occurrences.
    #[must_use]
    pub fn detail(&self, tab: &str, id: &str) -> Option<(ErrorGroup, Vec<Sample>)> {
        self.with(|tabs| tabs.get(tab)?.groups.get(id).map(|e| (e.group.clone(), e.samples.iter().cloned().collect())))
    }

    /// Empty a tab's inbox. Its `seq` keeps counting, so old cursors stay valid.
    pub fn clear(&self, tab: &str) {
        self.with(|tabs| {
            if let Some(t) = tabs.get_mut(tab) {
                t.groups.clear();
                t.seen_seq = t.seq;
            }
        });
    }

    pub fn mark_seen(&self, tab: &str) {
        self.with(|tabs| {
            if let Some(t) = tabs.get_mut(tab) {
                t.seen_seq = t.seq;
            }
        });
    }

    /// `(total, unseen)` of one tab.
    #[must_use]
    pub fn counts(&self, tab: &str) -> (usize, usize) {
        self.with(|tabs| tabs.get(tab).map_or((0, 0), |t| (t.groups.len(), t.unseen())))
    }

    /// Every tab the store knows, sorted by id.
    #[must_use]
    pub fn summary(&self) -> Vec<TabErrorSummary> {
        let mut v: Vec<TabErrorSummary> = self.with(|tabs| {
            tabs.iter().map(|(id, t)| TabErrorSummary { tab_id: id.clone(), total: t.groups.len(), unseen: t.unseen() }).collect()
        });
        v.sort_by(|a, b| a.tab_id.cmp(&b.tab_id));
        v
    }

    /// Attach a source-map resolution to a group, if its source is still the
    /// one that was resolved.
    pub fn set_resolved(&self, tab: &str, id: &str, at: &SourceLoc, resolved: ResolvedSource) {
        self.with(|tabs| {
            if let Some(src) = tabs.get_mut(tab).and_then(|t| t.groups.get_mut(id)).and_then(|e| e.group.source.as_mut()) {
                if src.url == at.url && src.line == at.line && src.col == at.col {
                    src.resolved = Some(resolved);
                }
            }
        });
    }

    pub fn forget(&self, tab: &str) {
        self.with(|tabs| {
            tabs.remove(tab);
        });
    }

    pub fn clear_all(&self) {
        self.with(HashMap::clear);
    }
}

// ── For agents ───────────────────────────────────────────────────────────────

/// One line per group, for the `errors` tool:
/// `<id> <kind> ×<count> <message> | after click "Pagar" (button) | at src/pay.ts:42:7`.
#[must_use]
pub fn compact_line(g: &ErrorGroup) -> String {
    let first = g.message.lines().next().unwrap_or_default();
    let mut s = format!("{} {} ×{} {}", g.id, g.kind.as_str(), g.count, first.chars().take(200).collect::<String>());
    if let Some(a) = &g.action {
        let kind = match a.kind {
            ActionKind::Click => "click",
            ActionKind::Submit => "submit",
            ActionKind::Key => "Enter",
            ActionKind::Navigate => "navigate",
        };
        let _ = write!(s, " | after {kind} \"{}\"", a.label);
        if let Some(r) = &a.role {
            let _ = write!(s, " ({r})");
        }
    }
    if let Some(src) = &g.source {
        match &src.resolved {
            Some(r) => {
                let _ = write!(s, " | at {}:{}:{}", r.file, r.line, r.col);
            }
            None => {
                let _ = write!(s, " | at {}:{}:{}", strip_query(&src.url), src.line, src.col);
            }
        }
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const NOW: i64 = 1_800_000_000_000;

    fn ev(kind: ErrorKind, message: &str) -> ErrorEvent {
        ErrorEvent { kind, message: message.into(), stack: None, source: None, page_url: "http://localhost:4555/".into(), request: None, action: None, ts: NOW }
    }

    fn http(method: &str, url: &str, status: u16) -> ErrorEvent {
        ErrorEvent {
            request: Some(RequestInfo {
                method: method.into(),
                url: url.into(),
                status: Some(status),
                duration_ms: Some(10.0),
                request_headers: vec![],
                response_headers: vec![],
                response_body_preview: None,
                server_timing: None,
            }),
            ..ev(ErrorKind::Http, "x")
        }
    }

    #[test]
    fn messages_normalize_numbers_uuids_and_hex() {
        assert_eq!(
            normalize_message("Order 1234 failed for 3f2504e0-4f89-11d3-9a0c-0305e82c3301 at 0xDEADBEEF (deadbeef12)\n  at x"),
            "Order # failed for # at # (#)"
        );
        // Plain words made of hex letters stay.
        assert_eq!(normalize_message("facade  decade   accepted"), "facade decade accepted");
        assert_eq!(normalize_message("took 12.5ms"), "took #ms");
    }

    #[test]
    fn paths_fold_ids_and_drop_queries() {
        assert_eq!(normalize_path("http://localhost:4555/api/users/42/orders/3f2504e0-4f89-11d3-9a0c-0305e82c3301?x=1#f"), "http://localhost:4555/api/users/:id/orders/:id");
        assert_eq!(normalize_path("not a url?q"), "not a url");
    }

    #[test]
    fn fingerprints_follow_the_documented_rules() {
        let mut a = ev(ErrorKind::Exception, "TypeError: cannot read 'id' of item 7");
        a.source = Some(SourceLoc { url: "http://localhost/app.js?t=1".into(), line: 10, col: 5, resolved: None });
        let mut b = a.clone();
        b.message = "TypeError: cannot read 'id' of item 8".into();
        b.source = Some(SourceLoc { url: "http://localhost/app.js?t=2".into(), line: 10, col: 9, resolved: None });
        assert_eq!(fingerprint(&a), fingerprint(&b), "numbers, query and column do not split a group");
        let mut c = a.clone();
        c.source.as_mut().unwrap().line = 11;
        assert_ne!(fingerprint(&a), fingerprint(&c), "another line is another group");

        assert_eq!(fingerprint(&http("POST", "http://h/api/pay/17?x", 500)), fingerprint(&http("POST", "http://h/api/pay/18", 500)));
        assert_ne!(fingerprint(&http("POST", "http://h/api/pay/17", 500)), fingerprint(&http("POST", "http://h/api/pay/17", 503)));
        assert_ne!(fingerprint(&http("GET", "http://h/api/pay/17", 500)), fingerprint(&http("POST", "http://h/api/pay/17", 500)));
        let mut n = http("GET", "http://h/api/flaky/1", 0);
        n.kind = ErrorKind::Network;
        assert_eq!(fingerprint(&n), "network|GET|http://h/api/flaky/:id|network");
        assert_eq!(group_id(&fingerprint(&n)).len(), 16);
    }

    #[test]
    fn stacks_yield_their_first_real_frame() {
        let webkit = "error@user-script:3:120\npay@http://localhost:4555/app.js:42:17\nglobal code@http://localhost:4555/:1:1";
        assert_eq!(top_frame(webkit), Some(("http://localhost:4555/app.js".into(), 42, 17)));
        let v8 = "TypeError: x\n    at pay (http://localhost:5173/src/pay.ts?t=17:9:3)\n    at http://localhost:5173/main.js:1:1";
        assert_eq!(top_frame(v8), Some(("http://localhost:5173/src/pay.ts?t=17".into(), 9, 3)));
        assert_eq!(top_frame("no frames here"), None);
    }

    #[test]
    fn grouping_counts_seq_cursors_and_samples() {
        let store = ErrorStore::new();
        let changed = store.ingest("t", vec![http("POST", "http://h/api/pay/1", 500), http("POST", "http://h/api/pay/2", 500), ev(ErrorKind::Console, "boom 1")]);
        assert_eq!(changed.len(), 2);
        let list = store.list("t", 0);
        assert_eq!(list.groups.len(), 2);
        assert_eq!(list.next_seq, 3);
        assert_eq!(list.groups[0].kind, ErrorKind::Console, "most recent first");
        let pay = &list.groups[1];
        assert_eq!(pay.count, 2);
        assert_eq!(pay.seq, 2);

        // Only what changed after the cursor.
        store.ingest("t", vec![ev(ErrorKind::Console, "boom 2")]);
        let delta = store.list("t", list.next_seq);
        assert_eq!(delta.groups.len(), 1);
        assert_eq!(delta.groups[0].count, 2);
        assert_eq!(delta.next_seq, 4);

        // Samples are capped; the count is not.
        store.ingest("t", (0..10).map(|_| http("POST", "http://h/api/pay/3", 500)).collect());
        let (g, samples) = store.detail("t", &pay.id).unwrap();
        assert_eq!(g.count, 12);
        assert_eq!(samples.len(), MAX_SAMPLES);
        assert!(store.list("other", 0).groups.is_empty());
    }

    #[test]
    fn unseen_clear_and_eviction() {
        let store = ErrorStore::new();
        store.ingest("t", vec![ev(ErrorKind::Console, "a"), ev(ErrorKind::Console, "b")]);
        assert_eq!(store.counts("t"), (2, 2));
        store.mark_seen("t");
        assert_eq!(store.counts("t"), (2, 0));
        store.ingest("t", vec![ev(ErrorKind::Console, "a")]);
        assert_eq!(store.counts("t"), (2, 1), "a recurrence is unseen again");
        let before = store.list("t", 0).next_seq;
        store.clear("t");
        assert_eq!(store.counts("t"), (0, 0));
        store.ingest("t", vec![ev(ErrorKind::Console, "c")]);
        assert!(store.list("t", 0).next_seq > before, "seq survives a clear");
        assert_eq!(store.summary(), vec![TabErrorSummary { tab_id: "t".into(), total: 1, unseen: 1 }]);

        let many: Vec<_> = (0..MAX_GROUPS_PER_TAB + 5).map(|i| ev(ErrorKind::Console, &format!("distinct {}", "x".repeat(i % 50 + 1) + &"y".repeat(i / 50)))).collect();
        store.ingest("e", many);
        assert_eq!(store.counts("e").0, MAX_GROUPS_PER_TAB);
        store.forget("e");
        assert_eq!(store.counts("e"), (0, 0));
    }

    #[test]
    fn previews_are_redacted_and_capped() {
        let p = redact_preview(r#"{"error":"bad","access_token":"abc","user":{"password":"p"},"note":"Bearer abcdefghijkl"}"#);
        assert!(!p.contains("abc\"") && !p.contains("\"p\"") && !p.contains("abcdefghijkl"), "{p}");
        assert!(p.contains("\"error\":\"bad\""));
        // Truncated JSON does not parse: the text rules still apply.
        let jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U";
        let p = redact_preview(&format!(r#"{{"msg":"x","apiKey":"k-123","session_id":"s1","jwt":"{jwt}","x":"{}"#, "y".repeat(5000)));
        assert!(!p.contains("k-123") && !p.contains("s1\"") && !p.contains("eyJzdWIi"), "{p}");
        assert!(p.len() <= PREVIEW_BYTES);
        let f = redact_preview("user=bob&password=hunter2&client_secret=zz");
        assert!(!f.contains("hunter2") && !f.contains("zz") && f.contains("user=bob"), "{f}");
        let html = redact_preview("<p>Set-Cookie: sid=abc123; HttpOnly</p>");
        assert!(!html.contains("abc123"), "{html}");
        assert_eq!(redact_preview(&"é".repeat(3000)).len() % 2, 0, "cut on a char boundary");
    }

    #[test]
    fn server_timing_parses() {
        let t = parse_server_timing(r#"db;dur=53.2;desc="Query users", app;dur=47, miss"#);
        assert_eq!(t.len(), 3);
        assert_eq!(t[0].name, "db");
        assert_eq!(t[0].dur, Some(53.2));
        assert_eq!(t[0].desc.as_deref(), Some("Query users"));
        assert_eq!(t[2].dur, None);
    }

    #[test]
    fn action_window() {
        assert!(action_applies(1000, 1000));
        assert!(action_applies(1000, 6000));
        assert!(!action_applies(1000, 6001));
        assert!(!action_applies(2000, 1000), "an action after the anchor did not cause it");
    }

    #[test]
    fn a_slow_request_links_to_the_click_that_started_it() {
        let click = json!({"kind": "click", "label": "Buscar (lento)", "role": "button", "ts": NOW - 7000});
        // Request started 1 s after the click, answered 6 s after it.
        let raw = json!({"kind": "slow", "ts": NOW - 1000, "pageUrl": "http://localhost:4555/",
            "request": {"method": "get", "url": "http://localhost:4555/api/search?q=a", "status": 200, "durationMs": 5000, "startTs": NOW - 6000},
            "action": click});
        let e = parse_error_event(&raw, NOW).unwrap();
        assert_eq!(e.kind, ErrorKind::Slow);
        assert_eq!(e.message, "GET /api/search?q=a took 5000 ms");
        assert_eq!(e.action.as_ref().map(|a| a.label.as_str()), Some("Buscar (lento)"));
        assert!(e.request.unwrap().response_body_preview.is_none());

        // The same action is too old for an error with no request.
        let late = json!({"kind": "console", "message": "x", "ts": NOW, "action": click});
        assert!(parse_error_event(&late, NOW).unwrap().action.is_none());
    }

    #[test]
    fn page_events_are_validated() {
        let raw = json!({"errs": [
            {"kind": "http", "ts": NOW, "pageUrl": "http://localhost:4555/?token=SECRET",
             "request": {"method": "POST", "url": "http://localhost:4555/api/pay", "status": 500, "statusText": "Internal Server Error",
                         "requestHeaders": [["Authorization", "Bearer x"], ["content-type", "application/json"]],
                         "responseHeaders": [["server-timing", "db;dur=12"], ["set-cookie", "a=b"]],
                         "bodyPreview": "{\"error\":\"card declined\",\"token\":\"tok_1\"}", "durationMs": 120},
             "action": {"kind": "click", "label": "Pagar", "role": "button", "ts": NOW - 100}},
            {"kind": "exception", "message": "TypeError: x is undefined", "ts": NOW, "stack": "pay@http://localhost:4555/app.js:3:9",
             "source": {"url": "http://localhost:4555/app.js", "line": 3, "col": 9}},
            {"kind": "console", "message": "bad", "stack": "f@http://localhost:4555/app.js:7:1"},
            {"kind": "resource", "tag": "img", "request": {"url": "http://localhost:4555/missing.png"}},
            {"kind": "spoof"}, {"kind": "http"}, "junk"
        ]});
        let es = parse_error_events(&raw, NOW);
        assert_eq!(es.len(), 4);
        let h = &es[0];
        assert_eq!(h.message, "POST /api/pay → 500 Internal Server Error");
        assert!(!h.page_url.contains("SECRET"));
        let r = h.request.as_ref().unwrap();
        assert_eq!(r.request_headers[0].1, "[redacted]");
        assert_eq!(r.response_headers[1].1, "[redacted]");
        assert_eq!(r.server_timing.as_ref().unwrap()[0].dur, Some(12.0));
        assert!(!r.response_body_preview.as_ref().unwrap().contains("tok_1"));
        assert_eq!(h.action.as_ref().unwrap().kind, ActionKind::Click);
        assert_eq!(es[1].source.as_ref().unwrap().line, 3);
        assert_eq!(es[2].source.as_ref().unwrap().line, 7, "source from the stack's top frame");
        assert_eq!(es[3].message, "<img> failed to load: /missing.png");

        let wire = serde_json::to_value(ErrorStore::new().ingest("t", es)).unwrap();
        assert_eq!(wire[0]["kind"], "http");
        assert_eq!(wire[0]["request"]["requestHeaders"][1], json!(["content-type", "application/json"]));
        assert!(wire[0]["firstTs"].is_i64() && wire[0]["request"]["durationMs"].is_f64());
        assert_eq!(wire[0]["action"]["kind"], "click");
        assert!(wire[0].get("source").is_none(), "absent, not null");
    }

    #[test]
    fn compact_lines_read_well() {
        let mut g = ErrorStore::new().ingest("t", vec![http("POST", "http://h/api/pay", 500)]).remove(0);
        g.message = "POST /api/pay → 500".into();
        g.action = Some(ErrorAction { kind: ActionKind::Click, label: "Pagar".into(), role: Some("button".into()), ts: 0 });
        g.source = Some(SourceLoc {
            url: "http://h/app.js?t=1".into(),
            line: 1,
            col: 2,
            resolved: Some(ResolvedSource { file: "src/pay.ts".into(), line: 42, col: 7, snippet: None, snippet_start: None }),
        });
        let l = compact_line(&g);
        assert!(l.ends_with("http ×1 POST /api/pay → 500 | after click \"Pagar\" (button) | at src/pay.ts:42:7"), "{l}");
    }

    #[test]
    fn kinds_map_to_policy_groups() {
        let g = Groups { console: false, ..Groups::default() };
        assert!(!ErrorKind::Exception.allowed(&g));
        assert!(ErrorKind::Http.allowed(&g));
        assert!(ErrorKind::Resource.allowed(&g));
    }
}
