//! Turning what a page handed back into entries Astral will keep.
//!
//! Everything parsed here came out of a web page: the capture script
//! (`js/capture.js`) runs in the page's own JS world, where the page can read
//! it, call it, fake entries into it or replace it outright, and resource
//! timing comes out of the DOM the page controls. So nothing is trusted:
//!
//! * the raw drain is size-capped before it is parsed ([`MAX_DRAIN_BYTES`]);
//! * every string is stripped of control and bidi-override characters and
//!   truncated; every number must be finite and is clamped;
//! * headers are **re-redacted** here ([`is_sensitive_header`]) whatever the
//!   script claims to have done, and so are credential-looking query
//!   parameters and JSON/form body fields ([`redact_url`], [`redact_body`];
//!   which names and values count as credentials is `redact.rs`);
//! * unknown fields are dropped (serde ignores them) and entries of an unknown
//!   kind or level are discarded whole.
//!
//! The same discipline as `apps/desktop/src-tauri/src/commands/streaming_media.rs`'s
//! report channel, for the same reason.

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Largest drain accepted, in bytes. The script caps itself at 1000 entries and
/// 4 MB of bodies between drains; a drain far past that is a page lying.
pub const MAX_DRAIN_BYTES: usize = 16 * 1024 * 1024;
/// Largest body kept, in bytes (matches the script).
pub const MAX_BODY_BYTES: usize = 64 * 1024;
pub const MAX_URL_CHARS: usize = 2048;
pub const MAX_TEXT_CHARS: usize = 4096;
pub const MAX_HEADER_VALUE_CHARS: usize = 1024;
pub const MAX_HEADERS: usize = 64;
/// Entries accepted from one drain, per kind.
pub const MAX_ENTRIES_PER_DRAIN: usize = 1000;
/// Navigation marks accepted from one drain (the script keeps 50).
pub const MAX_NAVS_PER_DRAIN: usize = 64;
/// Longest duration believed, in ms (one hour).
pub const MAX_DURATION_MS: f64 = 3_600_000.0;
/// Largest byte count believed (1 TB).
pub const MAX_BYTES: f64 = 1e12;

use crate::redact::REDACTED;

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum CaptureError {
    #[error("drain too large ({0} bytes)")]
    TooLarge(usize),
    #[error("drain is not valid JSON: {0}")]
    Malformed(String),
}

// ── Output types (wire: camelCase) ───────────────────────────────────────────

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum NetKind {
    Fetch,
    Xhr,
    Resource,
}

/// Resource-timing phases, in ms. All zero, with `detailed: false`, for a
/// cross-origin resource served without `Timing-Allow-Origin` — the browser
/// withholds them, and they are reported as absent rather than invented.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Timing {
    pub initiator_type: String,
    pub dns: f64,
    pub connect: f64,
    pub tls: f64,
    pub ttfb: f64,
    pub download: f64,
    /// Waiting before the network (fetchStart → DNS, connected → request
    /// sent): cache lookups, queueing, stalls.
    #[serde(default)]
    pub queue: f64,
    pub transfer_size: f64,
    pub encoded_body_size: f64,
    pub decoded_body_size: f64,
    pub next_hop_protocol: String,
    pub detailed: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkEntry {
    /// Assigned by the hub; 0 until ingested.
    pub seq: u64,
    pub kind: NetKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub method: Option<String>,
    pub url: String,
    /// 0 when unknown (resource entries: `WebKit` does not expose the status).
    pub status: u16,
    /// Epoch ms when the request started.
    pub ts: i64,
    pub duration_ms: f64,
    #[serde(skip_serializing_if = "Vec::is_empty", default)]
    pub request_headers: Vec<(String, String)>,
    #[serde(skip_serializing_if = "Vec::is_empty", default)]
    pub response_headers: Vec<(String, String)>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub request_body: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub response_body: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub body_note: Option<String>,
    #[serde(skip_serializing_if = "std::ops::Not::not", default)]
    pub body_truncated: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub timing: Option<Timing>,
    /// `"agent"` for a request the agent made itself (from `evaluate`, in the
    /// isolated world), absent for the page's own. Set by Rust, never read
    /// from what the page says.
    #[serde(rename = "initiator", skip_serializing_if = "Option::is_none", default)]
    pub initiated_by: Option<String>,
    /// What only the user's devtools drawer shows (`feed.rs`). Never
    /// serialised, so the agent's `network_requests` output is unchanged.
    #[serde(skip)]
    pub extra: NetExtra,
}

/// Fields of a fetch/XHR entry the devtools feed uses and agents do not see.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct NetExtra {
    /// The script's per-document request id (`rid`), validated.
    pub rid: Option<String>,
    pub status_text: Option<String>,
    /// The user action shortly before the request started.
    pub action: Option<crate::errors::ErrorAction>,
    /// `url:line:col` of the page frame that started the request (redacted).
    pub initiator: Option<String>,
}

/// What kind of navigation a mark records.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum NavKind {
    Load,
    Reload,
    Spa,
}

/// A navigation as the page's capture script reported it (`navs`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NavEvent {
    /// Assigned by the hub (`DevHub::stamp_page`); 0 until then.
    pub seq: u64,
    pub kind: NavKind,
    /// Redacted.
    pub url: String,
    pub ts: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ConsoleLevel {
    Log,
    Info,
    Warn,
    Error,
    Debug,
}

impl ConsoleLevel {
    #[must_use]
    pub fn parse(s: &str) -> Option<Self> {
        Some(match s {
            "log" => Self::Log,
            "info" => Self::Info,
            "warn" => Self::Warn,
            "error" => Self::Error,
            "debug" => Self::Debug,
            _ => return None,
        })
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConsoleEntry {
    pub seq: u64,
    pub level: ConsoleLevel,
    /// `uncaught` or `unhandledrejection`, else absent.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    pub text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub line: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub column: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stack: Option<String>,
    pub ts: i64,
    /// The page frame `console.*` was called from (devtools feed only;
    /// never serialised).
    #[serde(skip)]
    pub caller: Option<crate::errors::SourceLoc>,
}

/// One validated drain of the page-world capture.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct PageDrain {
    pub network: Vec<NetworkEntry>,
    pub console: Vec<ConsoleEntry>,
    pub dropped_network: u64,
    pub dropped_console: u64,
    pub inflight: u32,
    pub last_activity_ms_ago: u64,
    /// Error Inbox events (`errs`), validated by `errors.rs`.
    pub errors: Vec<crate::errors::ErrorEvent>,
    pub dropped_errors: u64,
    /// Fetch/XHR that started and had not ended at drain time (`pend`), for
    /// the devtools feed. Same shape as `network`, without a response.
    pub pending: Vec<NetworkEntry>,
    /// Navigation marks of this document (`navs`).
    pub navs: Vec<NavEvent>,
}

/// One validated drain of the isolated-world resource observer.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct ResourceDrain {
    pub resources: Vec<NetworkEntry>,
    /// Fetch/XHR the agent made from the isolated world (`evaluate`), marked
    /// `initiated_by: "agent"`. Parsed and redacted exactly like the page's.
    pub agent_requests: Vec<NetworkEntry>,
    pub dropped: u64,
    pub last_resource_ms_ago: u64,
    /// The document's performance snapshot, when it changed (`perf.rs`).
    pub perf: Option<crate::perf::PerfRecord>,
}

// ── Sanitising primitives ────────────────────────────────────────────────────

/// Bidi overrides/isolates and other invisible formatting that can make text
/// read differently than it is.
fn is_bidi_or_invisible(c: char) -> bool {
    matches!(c, '\u{200B}'..='\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}' | '\u{FEFF}')
}

/// Strip control (keeping `\n` and `\t` when `multiline`) and bidi characters,
/// then truncate to `max` chars with an ellipsis.
#[must_use]
pub fn clean_text(s: &str, max: usize, multiline: bool) -> String {
    let mut out = String::with_capacity(s.len().min(max * 4));
    let mut n = 0;
    for c in s.chars() {
        if is_bidi_or_invisible(c) || (c.is_control() && !(multiline && (c == '\n' || c == '\t'))) {
            continue;
        }
        if n == max {
            out.push('…');
            break;
        }
        out.push(c);
        n += 1;
    }
    out
}

pub(crate) fn clamp(v: f64, max: f64) -> f64 {
    if v.is_finite() {
        v.clamp(0.0, max)
    } else {
        0.0
    }
}

pub(crate) fn num(v: &Value, key: &str) -> f64 {
    v.get(key).and_then(Value::as_f64).unwrap_or(0.0)
}

pub(crate) fn string(v: &Value, key: &str, max: usize, multiline: bool) -> Option<String> {
    v.get(key).and_then(Value::as_str).map(|s| clean_text(s, max, multiline))
}

/// A timestamp the page claims, accepted only if plausible; otherwise `now`.
pub(crate) fn plausible_ts(v: &Value, key: &str, now_ms: i64) -> i64 {
    let ts = num(v, key);
    // Within the last 30 days and not more than a minute in the future.
    #[allow(clippy::cast_possible_truncation, clippy::cast_precision_loss)]
    let ok = ts.is_finite() && ts > (now_ms - 30 * 86_400_000) as f64 && ts < (now_ms + 60_000) as f64;
    #[allow(clippy::cast_possible_truncation)]
    if ok {
        ts as i64
    } else {
        now_ms
    }
}

/// Is a header name one whose value must never leave the page?
///
/// `authorization`, `proxy-authorization`, `cookie`, `set-cookie`, and any name
/// containing `token`, `key`, `secret`, `session`, `password`, `signature`,
/// `csrf` or `xsrf`.
#[must_use]
pub fn is_sensitive_header(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    matches!(n.as_str(), "authorization" | "proxy-authorization" | "cookie" | "set-cookie" | "set-cookie2")
        || ["token", "key", "secret", "session", "password", "signature", "csrf", "xsrf", "auth"]
            .iter()
            .any(|w| n.contains(w))
}

pub(crate) fn headers(v: &Value, key: &str) -> Vec<(String, String)> {
    let Some(arr) = v.get(key).and_then(Value::as_array) else { return Vec::new() };
    arr.iter()
        .filter_map(|pair| {
            let p = pair.as_array()?;
            let name = p.first()?.as_str()?.trim().to_ascii_lowercase();
            if name.is_empty() || name.len() > 128 || !name.bytes().all(|b| b.is_ascii_graphic() && b != b':') {
                return None;
            }
            let value = if is_sensitive_header(&name) {
                REDACTED.to_owned()
            } else {
                crate::redact::redact_secret_values(&clean_text(p.get(1)?.as_str().unwrap_or_default(), MAX_HEADER_VALUE_CHARS, false))
            };
            Some((name, value))
        })
        .take(MAX_HEADERS)
        .collect()
}

/// A URL with credential-looking query values and userinfo replaced.
#[must_use]
pub fn redact_url(raw: &str) -> String {
    let raw = clean_text(raw, MAX_URL_CHARS * 2, false);
    if raw.starts_with("data:") {
        return clean_text(&raw, 64, false);
    }
    match url::Url::parse(&raw) {
        Ok(mut u) => {
            if !u.username().is_empty() || u.password().is_some() {
                let _ = u.set_username("");
                let _ = u.set_password(None);
            }
            if u.query().is_some() {
                let pairs: Vec<(String, String)> = u
                    .query_pairs()
                    .map(|(k, v)| {
                        let v = if crate::redact::is_sensitive_query_param(&k) { REDACTED.to_owned() } else { v.into_owned() };
                        (k.into_owned(), v)
                    })
                    .collect();
                u.query_pairs_mut().clear().extend_pairs(pairs);
            }
            if let Some(f) = u.fragment() {
                if f.contains("token") || f.contains('=') {
                    u.set_fragment(Some(REDACTED));
                }
            }
            clean_text(u.as_str(), MAX_URL_CHARS, false)
        }
        Err(_) => clean_text(&raw, MAX_URL_CHARS, false),
    }
}

/// A text body with credential-looking JSON or form fields replaced, capped.
///
/// JSON that parses is walked; `a=b&c=d` that looks like a form is re-encoded;
/// anything else is kept as text (capped). A truncated JSON body does not
/// parse, so it is kept as text — which is why the cap applies first only to
/// what is *returned*, after redaction of the whole.
#[must_use]
pub fn redact_body(body: &str) -> (String, bool) {
    redact_body_capped(body, MAX_BODY_BYTES)
}

/// [`redact_body`] with another cap: what `astral.fetch` returns to a script
/// (#138) is redacted the same way as the Network log, but up to 1 MB.
#[must_use]
pub fn redact_body_capped(body: &str, max: usize) -> (String, bool) {
    let trimmed = body.trim_start();
    let redacted = if trimmed.starts_with('{') || trimmed.starts_with('[') {
        match serde_json::from_str::<Value>(trimmed) {
            Ok(mut v) => {
                crate::redact::redact_json(&mut v);
                v.to_string()
            }
            Err(_) => crate::redact::redact_text(body),
        }
    } else if !trimmed.contains(char::is_whitespace) && trimmed.contains('=') && !trimmed.starts_with('<') {
        url::form_urlencoded::parse(trimmed.as_bytes())
            .map(|(k, v)| {
                let v: String = if crate::redact::redact_scalar(&k, &Value::String(v.to_string())) { REDACTED.into() } else { crate::redact::redact_secret_values(&v) };
                (k, v)
            })
            .fold(url::form_urlencoded::Serializer::new(String::new()), |mut s, (k, v)| {
                s.append_pair(&k, &v);
                s
            })
            .finish()
    } else {
        crate::redact::redact_text(body)
    };
    let mut cut = redacted.len().min(max);
    while !redacted.is_char_boundary(cut) {
        cut -= 1;
    }
    let truncated = cut < redacted.len();
    (clean_text(&redacted[..cut], max, true), truncated)
}

// ── Parsers ──────────────────────────────────────────────────────────────────

fn parse_net(v: &Value, now_ms: i64) -> Option<NetworkEntry> {
    let kind = match v.get("kind")?.as_str()? {
        "fetch" => NetKind::Fetch,
        "xhr" => NetKind::Xhr,
        _ => return None,
    };
    let method = string(v, "method", 16, false)
        .map(|m| m.to_ascii_uppercase())
        .filter(|m| !m.is_empty() && m.bytes().all(|b| b.is_ascii_alphabetic()));
    let url = redact_url(v.get("url")?.as_str()?);
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let status = clamp(num(v, "status"), 999.0) as u16;
    let mut body_truncated = v.get("responseBodyTruncated").and_then(Value::as_bool).unwrap_or(false);
    let mut body = |key: &str| {
        v.get(key).and_then(Value::as_str).map(|b| {
            let (s, t) = redact_body(b);
            body_truncated |= t;
            s
        })
    };
    let request_body = body("requestBody");
    let response_body = body("responseBody");
    let ts = plausible_ts(v, "ts", now_ms);
    let extra = NetExtra {
        rid: string(v, "rid", 64, false).filter(|r| !r.is_empty() && r.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')),
        status_text: string(v, "statusText", 120, false).filter(|t| !t.is_empty()),
        action: crate::errors::parse_action(v, ts, now_ms),
        initiator: caller_of(v).map(|s| format!("{}:{}:{}", s.url, s.line, s.col)),
    };
    Some(NetworkEntry {
        seq: 0,
        kind,
        method: method.or(Some("GET".into())),
        url,
        status,
        ts,
        duration_ms: clamp(num(v, "duration"), MAX_DURATION_MS),
        request_headers: headers(v, "requestHeaders"),
        response_headers: headers(v, "responseHeaders"),
        request_body,
        response_body,
        // One note field: a dropped request body is named as such, so it is
        // not read as a problem with the response.
        body_note: string(v, "responseBodyNote", 120, false)
            .or_else(|| string(v, "requestBodyNote", 100, false).map(|n| format!("request body: {n}"))),
        body_truncated,
        error: string(v, "error", 300, false),
        timing: None,
        initiated_by: None,
        extra,
    })
}

/// The page frame in `at` (`fn@https://…/app.js:12:5`), validated and redacted.
fn caller_of(v: &Value) -> Option<crate::errors::SourceLoc> {
    let at = v.get("at")?.as_str()?;
    let (url, line, col) = crate::errors::top_frame(&clean_text(at, 2048, false))?;
    Some(crate::errors::SourceLoc { url: redact_url(&url), line, col, resolved: None })
}

fn parse_nav(v: &Value, now_ms: i64) -> Option<NavEvent> {
    let kind = match v.get("kind")?.as_str()? {
        "load" => NavKind::Load,
        "reload" => NavKind::Reload,
        "spa" => NavKind::Spa,
        _ => return None,
    };
    Some(NavEvent { seq: 0, kind, url: redact_url(v.get("url")?.as_str()?), ts: plausible_ts(v, "ts", now_ms) })
}

fn parse_console(v: &Value, now_ms: i64) -> Option<ConsoleEntry> {
    let level = ConsoleLevel::parse(v.get("level")?.as_str()?)?;
    let kind = string(v, "kind", 32, false).filter(|k| k == "uncaught" || k == "unhandledrejection");
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let pos = |key: &str| v.get(key).and_then(Value::as_f64).filter(|n| n.is_finite() && *n > 0.0).map(|n| n.min(1e9) as u32);
    Some(ConsoleEntry {
        seq: 0,
        level,
        kind,
        text: string(v, "text", MAX_TEXT_CHARS, true).unwrap_or_default(),
        source: v.get("source").and_then(Value::as_str).filter(|s| !s.is_empty()).map(redact_url),
        line: pos("line"),
        column: pos("column"),
        stack: string(v, "stack", MAX_TEXT_CHARS, true).filter(|s| !s.is_empty()),
        ts: plausible_ts(v, "ts", now_ms),
        caller: caller_of(v),
    })
}

fn parse_resource(v: &Value, now_ms: i64) -> Option<NetworkEntry> {
    let url = redact_url(v.get("url")?.as_str()?);
    let detailed = v.get("detailedTiming").and_then(Value::as_bool).unwrap_or(false);
    let phase = |k: &str| if detailed { clamp(num(v, k), MAX_DURATION_MS) } else { 0.0 };
    let initiator = string(v, "initiatorType", 32, false).unwrap_or_default();
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let status = clamp(num(v, "responseStatus"), 999.0) as u16;
    Some(NetworkEntry {
        seq: 0,
        kind: NetKind::Resource,
        method: None,
        url,
        status,
        ts: plausible_ts(v, "ts", now_ms),
        duration_ms: clamp(num(v, "duration"), MAX_DURATION_MS),
        request_headers: Vec::new(),
        response_headers: Vec::new(),
        request_body: None,
        response_body: None,
        body_note: None,
        body_truncated: false,
        error: None,
        initiated_by: None,
        extra: NetExtra::default(),
        timing: Some(Timing {
            initiator_type: initiator,
            dns: phase("dns"),
            connect: phase("connect"),
            tls: phase("tls"),
            ttfb: phase("ttfb"),
            download: phase("download"),
            queue: phase("queue"),
            transfer_size: clamp(num(v, "transferSize"), MAX_BYTES),
            encoded_body_size: clamp(num(v, "encodedBodySize"), MAX_BYTES),
            decoded_body_size: clamp(num(v, "decodedBodySize"), MAX_BYTES),
            next_hop_protocol: string(v, "nextHopProtocol", 16, false).unwrap_or_default(),
            detailed,
        }),
    })
}

#[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
fn count(v: &Value, key: &str, max: f64) -> f64 {
    clamp(num(v, key), max).floor()
}

/// Parse the page-world drain (`window[KEY].drain()`, a JSON string).
///
/// # Errors
///
/// [`CaptureError`] for an oversized or non-JSON drain. Individual malformed
/// entries are dropped, not errors.
pub fn parse_page_drain(raw: &str, now_ms: i64) -> Result<PageDrain, CaptureError> {
    if raw.len() > MAX_DRAIN_BYTES {
        return Err(CaptureError::TooLarge(raw.len()));
    }
    let v: Value = serde_json::from_str(raw).map_err(|e| CaptureError::Malformed(e.to_string()))?;
    let list = |key: &str| v.get(key).and_then(Value::as_array).cloned().unwrap_or_default();
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    Ok(PageDrain {
        network: list("net").iter().take(MAX_ENTRIES_PER_DRAIN).filter_map(|e| parse_net(e, now_ms)).collect(),
        console: list("con").iter().take(MAX_ENTRIES_PER_DRAIN).filter_map(|e| parse_console(e, now_ms)).collect(),
        dropped_network: count(&v, "droppedNet", 1e9) as u64,
        dropped_console: count(&v, "droppedCon", 1e9) as u64,
        inflight: count(&v, "inflight", 10_000.0) as u32,
        last_activity_ms_ago: count(&v, "lastActivityMsAgo", 1e12) as u64,
        errors: crate::errors::parse_error_events(&v, now_ms),
        dropped_errors: count(&v, "droppedErr", 1e9) as u64,
        pending: list("pend").iter().take(MAX_ENTRIES_PER_DRAIN).filter_map(|e| parse_net(e, now_ms)).collect(),
        navs: list("navs").iter().take(MAX_NAVS_PER_DRAIN).filter_map(|e| parse_nav(e, now_ms)).collect(),
    })
}

/// Parse the isolated-world resource drain (`drainResources` op value).
#[must_use]
pub fn parse_resource_drain(v: &Value, now_ms: i64) -> ResourceDrain {
    let list = v.get("resources").and_then(Value::as_array).map(Vec::as_slice).unwrap_or_default();
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    ResourceDrain {
        resources: list.iter().take(MAX_ENTRIES_PER_DRAIN).filter_map(|e| parse_resource(e, now_ms)).collect(),
        agent_requests: v
            .get("agentRequests")
            .and_then(Value::as_array)
            .map(Vec::as_slice)
            .unwrap_or_default()
            .iter()
            .take(MAX_ENTRIES_PER_DRAIN)
            .filter_map(|e| parse_net(e, now_ms))
            .map(|mut e| {
                // Whatever the entry says, this list is the agent's own.
                e.initiated_by = Some("agent".into());
                e.extra = NetExtra::default();
                e
            })
            .collect(),
        dropped: count(v, "dropped", 1e9) as u64 + count(v, "droppedAgentRequests", 1e9) as u64,
        last_resource_ms_ago: count(v, "lastResourceMsAgo", 1e12) as u64,
        perf: crate::perf::parse_perf(v.get("perf"), now_ms),
    }
}

#[cfg(test)]
#[allow(clippy::many_single_char_names)]
mod tests {
    use super::*;
    use serde_json::json;

    const NOW: i64 = 1_800_000_000_000;

    #[test]
    fn a_dropped_request_body_is_named_as_the_request_body() {
        let raw = json!({"net": [
            {"kind": "fetch", "url": "https://api.example/a", "ts": NOW, "status": 200, "requestBody": null, "requestBodyNote": "body budget exhausted until the next drain"},
            {"kind": "fetch", "url": "https://api.example/b", "ts": NOW, "status": 200, "responseBody": null, "responseBodyNote": "unreadable"}
        ]}).to_string();
        let d = parse_page_drain(&raw, NOW).unwrap();
        assert_eq!(d.network[0].body_note.as_deref(), Some("request body: body budget exhausted until the next drain"));
        assert_eq!(d.network[1].body_note.as_deref(), Some("unreadable"));
    }

    #[test]
    fn credential_headers_are_redacted_whatever_the_page_says() {
        let raw = json!({"net": [{
            "kind": "fetch", "method": "post", "url": "https://api.example/x", "ts": NOW, "status": 201, "duration": 12.5,
            "requestHeaders": [["Authorization", "Bearer abc"], ["X-Api-Key", "k"], ["Cookie", "a=b"], ["x-trace", "ok"],
                               ["X-Auth-Token", "t"], ["Proxy-Authorization", "p"], ["x-client-secret", "s"]],
            "responseHeaders": [["set-cookie", "sid=1"], ["content-type", "application/json"]]
        }]}).to_string();
        let d = parse_page_drain(&raw, NOW).unwrap();
        let e = &d.network[0];
        assert_eq!(e.method.as_deref(), Some("POST"));
        for (k, v) in e.request_headers.iter().chain(&e.response_headers) {
            if k == "x-trace" || k == "content-type" {
                assert_ne!(v, REDACTED);
            } else {
                assert_eq!(v, REDACTED, "{k} must be redacted");
            }
        }
    }

    #[test]
    fn bodies_are_capped_and_credential_fields_redacted() {
        let (b, t) = redact_body(r#"{"access_token":"A","user":{"password":"p","name":"n"},"items":[{"api_key":"k"}]}"#);
        assert!(!t);
        let v: Value = serde_json::from_str(&b).unwrap();
        assert_eq!(v["access_token"], REDACTED);
        assert_eq!(v["user"]["password"], REDACTED);
        assert_eq!(v["user"]["name"], "n");
        assert_eq!(v["items"][0]["api_key"], REDACTED);

        let (f, _) = redact_body("grant_type=password&client_secret=xyz&username=bob");
        assert!(f.contains("client_secret=%5Bredacted%5D"), "{f}");
        assert!(f.contains("username=bob"));

        // Error codes are not credentials (#25); an OAuth code in a URL is.
        let (e, _) = redact_body(r#"{"error":{"code":"payment_gateway_error","message":"Gateway timeout"}}"#);
        assert!(e.contains(r#""code":"payment_gateway_error""#), "{e}");
        let (f, _) = redact_body("code=payment_failed&password=x");
        assert!(f.contains("code=payment_failed") && !f.contains("password=x"), "{f}");

        let big = "x".repeat(MAX_BODY_BYTES + 10);
        let (c, t) = redact_body(&big);
        assert!(t);
        assert!(c.chars().count() <= MAX_BODY_BYTES + 1);
        // Cutting must land on a char boundary.
        let multibyte = "é".repeat(MAX_BODY_BYTES);
        let (c, t) = redact_body(&multibyte);
        assert!(t && !c.is_empty());
    }

    #[test]
    fn urls_lose_credentials_in_query_userinfo_and_fragment() {
        let u = redact_url("https://user:pw@api.example/cb?code=SECRET&state=ok&access_token=T#id_token=X");
        assert!(!u.contains("SECRET") && !u.contains("pw@") && !u.contains("=T") && !u.contains("id_token=X"), "{u}");
        assert!(u.contains("state=ok"));
        assert_eq!(redact_url(&format!("data:image/png;base64,{}", "A".repeat(500))).chars().count(), 65);
    }

    #[test]
    fn numbers_are_clamped_and_strings_cleaned() {
        let raw = json!({"net": [{
            "kind": "xhr", "url": "https://e.example/\u{202E}gpj.exe", "status": 99999, "duration": -5,
            "ts": 1, "statusText": "x", "error": "a\u{0007}b"
        }], "inflight": 1e99, "droppedNet": -3}).to_string();
        let d = parse_page_drain(&raw, NOW).unwrap();
        let e = &d.network[0];
        assert_eq!(e.status, 999);
        assert!(e.duration_ms.abs() < f64::EPSILON);
        assert_eq!(e.ts, NOW, "an implausible timestamp becomes now");
        assert!(!e.url.contains('\u{202E}'));
        assert_eq!(e.error.as_deref(), Some("ab"));
        assert_eq!(d.inflight, 10_000);
        assert_eq!(d.dropped_network, 0);
    }

    #[test]
    fn unknown_kinds_levels_and_garbage_are_dropped() {
        let raw = json!({
            "net": [{"kind": "cookie", "url": "x"}, {"kind": "fetch"}, "junk", 5],
            "con": [{"level": "trace", "text": "x"}, {"level": "warn", "text": "ok", "kind": "spoof"}]
        }).to_string();
        let d = parse_page_drain(&raw, NOW).unwrap();
        assert!(d.network.is_empty());
        assert_eq!(d.console.len(), 1);
        assert_eq!(d.console[0].kind, None, "only known kinds survive");
    }

    #[test]
    fn oversize_and_malformed_drains_are_errors() {
        assert!(matches!(parse_page_drain("{", NOW), Err(CaptureError::Malformed(_))));
        let big = "x".repeat(MAX_DRAIN_BYTES + 1);
        assert_eq!(parse_page_drain(&big, NOW), Err(CaptureError::TooLarge(MAX_DRAIN_BYTES + 1)));
    }

    #[test]
    fn entry_count_is_capped_per_drain() {
        let con: Vec<Value> = (0..MAX_ENTRIES_PER_DRAIN + 50).map(|i| json!({"level":"log","text":i.to_string()})).collect();
        let d = parse_page_drain(&json!({ "con": con }).to_string(), NOW).unwrap();
        assert_eq!(d.console.len(), MAX_ENTRIES_PER_DRAIN);
    }

    #[test]
    fn cross_origin_timing_is_reported_as_withheld() {
        let v = json!({"resources": [
            {"url": "https://cdn.other/x.js", "initiatorType": "script", "duration": 30, "ttfb": 999, "detailedTiming": false},
            {"url": "https://self/x.json", "initiatorType": "fetch", "duration": 30, "ttfb": 20, "dns": 1, "tls": 3, "detailedTiming": true, "transferSize": 300}
        ], "dropped": 2});
        let d = parse_resource_drain(&v, NOW);
        let opaque = d.resources[0].timing.as_ref().unwrap();
        assert!(!opaque.detailed);
        assert!(opaque.ttfb.abs() < f64::EPSILON, "withheld phases are zero, not whatever the page claimed");
        let t = d.resources[1].timing.as_ref().unwrap();
        assert!(t.detailed);
        assert!((t.ttfb - 20.0).abs() < f64::EPSILON);
        assert_eq!(d.dropped, 2);
    }

    #[test]
    fn agent_requests_are_marked_and_redacted_like_the_pages() {
        let v = json!({"agentRequests": [{
            "kind": "fetch", "method": "post", "url": "https://self/api?access_token=abc123&x=1", "ts": NOW, "status": 201, "duration": 12,
            "requestHeaders": [["Authorization", "Bearer s3cret"], ["content-type", "application/json"]],
            "responseHeaders": [["set-cookie", "sid=zzz"]],
            "requestBody": "{\"password\":\"hunter2\",\"name\":\"n\"}", "responseBody": "{\"token\":\"tok-1\",\"id\":7}",
            // The page cannot make this claim through the agent's list: it is overwritten.
            "initiator": "page"
        }], "droppedAgentRequests": 3});
        let d = parse_resource_drain(&v, NOW);
        assert_eq!(d.agent_requests.len(), 1);
        let e = &d.agent_requests[0];
        assert_eq!(e.initiated_by.as_deref(), Some("agent"));
        assert_eq!(e.method.as_deref(), Some("POST"));
        assert!(e.url.contains("access_token=%5Bredacted%5D") || e.url.contains("access_token=[redacted]"), "{}", e.url);
        assert!(e.request_headers.iter().any(|(k, v)| k == "authorization" && v == REDACTED));
        assert!(e.response_headers.iter().any(|(k, v)| k == "set-cookie" && v == REDACTED));
        let all = serde_json::to_string(e).unwrap();
        for leaked in ["s3cret", "hunter2", "tok-1", "abc123", "zzz"] {
            assert!(!all.contains(leaked), "{leaked} leaked: {all}");
        }
        assert!(all.contains("\"initiator\":\"agent\""), "{all}");
        assert_eq!(d.dropped, 3);
    }

    #[test]
    fn sensitive_names() {
        for h in ["Authorization", "cookie", "SET-COOKIE", "x-api-key", "X-CSRF-Token", "x-amz-security-token", "proxy-authorization"] {
            assert!(is_sensitive_header(h), "{h}");
        }
        for h in ["content-type", "accept", "x-request-id", "cache-control"] {
            assert!(!is_sensitive_header(h), "{h}");
        }
    }
}
