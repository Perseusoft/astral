//! `network_requests` and `console_messages`: argument parsing and the
//! compact, one-line-per-entry output that is their default.
//!
//! A full network entry (headers, timing phases, bodies) costs a few hundred
//! tokens; most questions ("what failed?", "what was slow?") need one line.
//! So the default is a line per entry and the detail is opt-in with
//! `verbose: true` or `fields: [...]`. Scripts (`run_script`) get the same
//! entries as objects with the same fields.

use std::fmt::Write as _;

use serde_json::{json, Map, Value};

use crate::capture::{ConsoleEntry, ConsoleLevel, NetKind, NetworkEntry};
use crate::hub::{ConsoleQuery, NetworkQuery, StatusFilter};
use crate::server::{arg_bool, arg_str, arg_u64};

/// Extra fields `network_requests` returns on request (`fields`).
pub const NET_FIELDS: &[&str] = &["requestHeaders", "responseHeaders", "timing", "requestBody", "responseBody", "bodyNote", "ts"];

/// How much of each entry to return.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Detail {
    /// One line per entry (the default).
    Compact,
    /// The compact fields plus these.
    Fields(Vec<&'static str>),
    /// Everything.
    Verbose,
}

/// The `network_requests` arguments, validated.
///
/// # Errors
///
/// A message naming the bad argument.
pub fn network_query(args: &Map<String, Value>) -> Result<(NetworkQuery, Detail, bool), String> {
    let kinds = match arg_str(args, "kind") {
        None => None,
        Some("fetch") => Some(vec![NetKind::Fetch]),
        Some("xhr") => Some(vec![NetKind::Xhr]),
        Some("resource") => Some(vec![NetKind::Resource]),
        Some("api") => Some(vec![NetKind::Fetch, NetKind::Xhr]),
        Some(_) => return Err("kind must be fetch, xhr, resource or api".into()),
    };
    let status = match args.get("status") {
        None | Some(Value::Null) => None,
        Some(Value::Number(n)) => Some(n.as_u64().and_then(|n| StatusFilter::parse(&n.to_string())).ok_or("status must be a code from 0 to 999")?),
        Some(Value::String(s)) => Some(StatusFilter::parse(s).ok_or("status must be error, ok, a code (404), a class (5xx) or a range (400-499)")?),
        Some(_) => return Err("status must be a string or a number".into()),
    };
    let min_duration_ms = match args.get("minDurationMs") {
        None | Some(Value::Null) => None,
        Some(v) => Some(v.as_f64().filter(|n| n.is_finite() && *n >= 0.0).ok_or("minDurationMs must be a non-negative number")?),
    };
    let method = match arg_str(args, "method") {
        None => None,
        Some(m) if !m.is_empty() && m.len() <= 16 && m.bytes().all(|b| b.is_ascii_alphabetic()) => Some(m.to_ascii_uppercase()),
        Some(_) => return Err("method must be an HTTP method such as GET or POST".into()),
    };
    // `urlContains` is the documented name; `filter` is kept for old callers.
    let filter = arg_str(args, "urlContains").or_else(|| arg_str(args, "filter")).map(|f| f.chars().take(200).collect());
    let include_bodies = arg_bool(args, "includeBodies");
    let detail = if arg_bool(args, "verbose") || include_bodies {
        Detail::Verbose
    } else if let Some(f) = args.get("fields") {
        let arr = f.as_array().ok_or("fields must be an array of field names")?;
        let mut out = Vec::new();
        for name in arr {
            let name = name.as_str().unwrap_or_default();
            let known = NET_FIELDS.iter().find(|k| **k == name).ok_or_else(|| {
                format!("unknown field {:?}: use {}", name.chars().take(30).collect::<String>(), NET_FIELDS.join(", "))
            })?;
            out.push(*known);
        }
        if out.is_empty() { Detail::Compact } else { Detail::Fields(out) }
    } else {
        Detail::Compact
    };
    #[allow(clippy::cast_possible_truncation)]
    let q = NetworkQuery {
        since: arg_u64(args, "since").unwrap_or(0),
        filter,
        kinds,
        limit: arg_u64(args, "limit").unwrap_or(100).clamp(1, 500) as usize,
        status,
        min_duration_ms,
        method,
        seq: arg_u64(args, "seq"),
        id: arg_str(args, "id").map(|i| i.chars().take(64).collect()),
    };
    Ok((q, detail, include_bodies))
}

/// The `console_messages` arguments: `level` is one level or an array of them.
///
/// # Errors
///
/// A message naming the bad argument.
pub fn console_query(args: &Map<String, Value>) -> Result<(ConsoleQuery, bool), String> {
    let bad = || "level must be log, info, warn, error or debug (or an array of them)".to_owned();
    let levels = match args.get("level") {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) => Some(vec![ConsoleLevel::parse(s).ok_or_else(bad)?]),
        Some(Value::Array(a)) => Some(a.iter().map(|l| l.as_str().and_then(ConsoleLevel::parse).ok_or_else(bad)).collect::<Result<Vec<_>, _>>()?),
        Some(_) => return Err(bad()),
    };
    #[allow(clippy::cast_possible_truncation)]
    let q = ConsoleQuery {
        since: arg_u64(args, "since").unwrap_or(0),
        levels,
        limit: arg_u64(args, "limit").unwrap_or(100).clamp(1, 500) as usize,
        seq: arg_u64(args, "seq"),
    };
    Ok((q, arg_bool(args, "verbose")))
}

/// `1.2kB`, `512B`, `3.4MB`; `-` when unknown.
#[must_use]
pub fn human_bytes(b: f64) -> String {
    if !b.is_finite() || b <= 0.0 {
        "-".into()
    } else if b < 1024.0 {
        format!("{b:.0}B")
    } else if b < 1024.0 * 1024.0 {
        format!("{:.1}kB", b / 1024.0)
    } else {
        format!("{:.1}MB", b / (1024.0 * 1024.0))
    }
}

fn size_of(e: &NetworkEntry) -> f64 {
    e.timing.as_ref().map_or(0.0, |t| if t.transfer_size > 0.0 { t.transfer_size } else { t.decoded_body_size })
}

fn kind_str(k: NetKind) -> &'static str {
    match k {
        NetKind::Fetch => "fetch",
        NetKind::Xhr => "xhr",
        NetKind::Resource => "resource",
    }
}

/// What started the request: `fetch`/`xhr`, or a resource's initiator
/// (`img`, `script`, `css`, `link`, …).
fn initiator(e: &NetworkEntry) -> String {
    match e.kind {
        NetKind::Resource => e.timing.as_ref().map(|t| t.initiator_type.clone()).filter(|s| !s.is_empty()).unwrap_or_else(|| "resource".into()),
        k if e.initiated_by.as_deref() == Some("agent") => format!("{} (agent)", kind_str(k)),
        k => kind_str(k).into(),
    }
}

/// The URL as shown: path and query when it is on the page's origin, the
/// whole URL otherwise.
#[must_use]
pub fn short_url(raw: &str, page_origin: Option<&str>) -> String {
    let shown = match url::Url::parse(raw) {
        Ok(u) if page_origin.is_some_and(|o| o == u.origin().ascii_serialization()) => {
            let mut s = u.path().to_owned();
            if let Some(q) = u.query() {
                s.push('?');
                s.push_str(q);
            }
            s
        }
        _ => raw.to_owned(),
    };
    if shown.chars().count() > 200 {
        let mut s: String = shown.chars().take(199).collect();
        s.push('…');
        s
    } else {
        shown
    }
}

/// The origin of a tab URL, for [`short_url`].
#[must_use]
pub fn origin_of(url: &str) -> Option<String> {
    url::Url::parse(url).ok().map(|u| u.origin().ascii_serialization()).filter(|o| o != "null")
}

/// Does a tab's URL match what `list_tabs({url})` asked for: the same origin
/// when `wanted` is a bare origin (`https://app.example`), otherwise a URL prefix.
#[must_use]
pub fn url_matches(tab_url: &str, wanted: &str) -> bool {
    if let Ok(w) = url::Url::parse(wanted) {
        if w.path() == "/" && w.query().is_none() && w.fragment().is_none() {
            return origin_of(tab_url).is_some() && origin_of(tab_url) == origin_of(wanted);
        }
    }
    tab_url.starts_with(wanted)
}

/// `seq METHOD path status durationMs size initiator [error]`, e.g.
/// `42 POST /api/pay 500 2456ms 1.2kB fetch`. A resource has no captured
/// method (`-`) and status 0 means unknown (`-`).
#[must_use]
pub fn net_line(e: &NetworkEntry, page_origin: Option<&str>) -> String {
    let status = if e.status == 0 { if e.error.is_some() || e.kind != NetKind::Resource { "ERR".into() } else { "-".into() } } else { e.status.to_string() };
    let mut s = format!(
        "{} {} {} {} {:.0}ms {} {}",
        e.seq,
        e.method.as_deref().unwrap_or("-"),
        short_url(&e.url, page_origin),
        status,
        e.duration_ms,
        human_bytes(size_of(e)),
        initiator(e)
    );
    if let Some(err) = &e.error {
        let _ = write!(s, " error={:?}", err.chars().take(120).collect::<String>());
    }
    s
}

/// One entry as an object at this level of detail (`run_script`, and the
/// non-compact tool output).
#[must_use]
pub fn net_object(e: &NetworkEntry, detail: &Detail) -> Value {
    if *detail == Detail::Verbose {
        return serde_json::to_value(e).unwrap_or(Value::Null);
    }
    let mut o = Map::new();
    o.insert("seq".into(), json!(e.seq));
    o.insert("kind".into(), json!(kind_str(e.kind)));
    o.insert("method".into(), json!(e.method));
    o.insert("url".into(), json!(e.url));
    o.insert("status".into(), json!(e.status));
    o.insert("durationMs".into(), json!((e.duration_ms * 10.0).round() / 10.0));
    o.insert("size".into(), json!(size_of(e)));
    o.insert("initiator".into(), json!(initiator(e)));
    o.insert("failed".into(), json!(crate::hub::is_failed(e)));
    if let Some(err) = &e.error {
        o.insert("error".into(), json!(err));
    }
    if let Detail::Fields(fields) = detail {
        let full = serde_json::to_value(e).unwrap_or(Value::Null);
        for f in fields {
            if let Some(v) = full.get(*f) {
                o.insert((*f).into(), v.clone());
            }
        }
    }
    Value::Object(o)
}

/// `seq level[/kind] text @source:line:col` (first line of the text, capped).
#[must_use]
pub fn console_line(c: &ConsoleEntry) -> String {
    let level = serde_json::to_value(c.level).ok().and_then(|v| v.as_str().map(str::to_owned)).unwrap_or_default();
    let mut s = format!("{} {level}", c.seq);
    if let Some(k) = &c.kind {
        let _ = write!(s, "/{k}");
    }
    let first = c.text.lines().next().unwrap_or_default();
    let mut text: String = first.chars().take(300).collect();
    if first.chars().count() > 300 || c.text.lines().nth(1).is_some() {
        text.push('…');
    }
    let _ = write!(s, " {text}");
    if let Some(src) = &c.source {
        let _ = write!(s, " @{src}");
        if let Some(l) = c.line {
            let _ = write!(s, ":{l}");
            if let Some(col) = c.column {
                let _ = write!(s, ":{col}");
            }
        }
    }
    s
}

/// One console entry as an object (the stack only when `verbose`).
#[must_use]
pub fn console_object(c: &ConsoleEntry, verbose: bool) -> Value {
    let mut v = serde_json::to_value(c).unwrap_or(Value::Null);
    if !verbose {
        if let Some(o) = v.as_object_mut() {
            o.remove("stack");
            o.remove("ts");
        }
    }
    v
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::capture::Timing;

    fn entry() -> NetworkEntry {
        NetworkEntry {
            seq: 42,
            kind: NetKind::Fetch,
            method: Some("POST".into()),
            url: "http://localhost:4555/api/pay?x=1".into(),
            status: 500,
            ts: 0,
            duration_ms: 2456.4,
            request_headers: vec![("content-type".into(), "application/json".into())],
            response_headers: vec![],
            request_body: None,
            response_body: None,
            body_note: None,
            body_truncated: false,
            error: None,
            timing: Some(Timing { initiator_type: "fetch".into(), transfer_size: 1234.0, ..Timing::default() }),
            initiated_by: None,
            extra: crate::capture::NetExtra::default(),
        }
    }

    fn m(v: Value) -> Map<String, Value> {
        let Value::Object(o) = v else { panic!("not an object") };
        o
    }

    #[test]
    fn compact_lines() {
        let o = origin_of("http://localhost:4555/checkout");
        assert_eq!(net_line(&entry(), o.as_deref()), "42 POST /api/pay?x=1 500 2456ms 1.2kB fetch");
        assert_eq!(net_line(&entry(), None), "42 POST http://localhost:4555/api/pay?x=1 500 2456ms 1.2kB fetch");
        let mut img = entry();
        img.kind = NetKind::Resource;
        img.method = None;
        img.status = 0;
        img.timing = Some(Timing { initiator_type: "img".into(), ..Timing::default() });
        assert_eq!(net_line(&img, o.as_deref()), "42 - /api/pay?x=1 - 2456ms - img");
        let mut failed = entry();
        failed.status = 0;
        failed.error = Some("Load failed".into());
        assert!(net_line(&failed, o.as_deref()).ends_with("ERR 2456ms 1.2kB fetch error=\"Load failed\""));
    }

    #[test]
    fn objects_follow_the_detail() {
        let c = net_object(&entry(), &Detail::Compact);
        assert_eq!(c["status"], 500);
        assert!(c.get("requestHeaders").is_none());
        let f = net_object(&entry(), &Detail::Fields(vec!["requestHeaders"]));
        assert_eq!(f["requestHeaders"][0][0], "content-type");
        assert!(f.get("timing").is_none());
        assert!(net_object(&entry(), &Detail::Verbose).get("timing").is_some());
    }

    #[test]
    fn arguments_are_validated() {
        let (q, d, _) = network_query(&m(json!({"status": "5xx", "minDurationMs": 1000, "method": "post", "urlContains": "/api"}))).unwrap();
        assert_eq!(q.status, Some(StatusFilter::Range(500, 599)));
        assert_eq!(q.method.as_deref(), Some("POST"));
        assert_eq!(q.filter.as_deref(), Some("/api"));
        assert_eq!(d, Detail::Compact);
        let (q, _, _) = network_query(&m(json!({"status": 404}))).unwrap();
        assert_eq!(q.status, Some(StatusFilter::Range(404, 404)));
        assert_eq!(network_query(&m(json!({"includeBodies": true}))).unwrap().1, Detail::Verbose);
        assert!(network_query(&m(json!({"status": "weird"}))).is_err());
        assert!(network_query(&m(json!({"fields": ["cookies"]}))).is_err());
        assert!(network_query(&m(json!({"method": "GET /"}))).is_err());
        assert!(network_query(&m(json!({"minDurationMs": -1}))).is_err());
        let (c, _) = console_query(&m(json!({"level": ["error", "warn"]}))).unwrap();
        assert_eq!(c.levels, Some(vec![ConsoleLevel::Error, ConsoleLevel::Warn]));
        assert!(console_query(&m(json!({"level": "trace"}))).is_err());
    }

    #[test]
    fn console_lines_are_one_line() {
        let c = ConsoleEntry {
            seq: 7,
            level: ConsoleLevel::Error,
            kind: Some("uncaught".into()),
            text: "TypeError: x\n    at a".into(),
            source: Some("http://localhost:4555/app.js".into()),
            line: Some(220),
            column: Some(48),
            stack: Some("long".into()),
            ts: 1,
            caller: None,
        };
        assert_eq!(console_line(&c), "7 error/uncaught TypeError: x… @http://localhost:4555/app.js:220:48");
        assert!(console_object(&c, false).get("stack").is_none());
        assert!(console_object(&c, true).get("stack").is_some());
    }
}

#[cfg(test)]
mod url_filter_tests {
    use super::url_matches;

    #[test]
    fn a_bare_origin_matches_the_origin_and_anything_else_is_a_prefix() {
        assert!(url_matches("https://app.example/dash?x=1", "https://app.example"));
        assert!(url_matches("https://app.example/dash", "https://app.example/"));
        assert!(!url_matches("https://app.example.evil.test/", "https://app.example"));
        assert!(!url_matches("http://app.example/", "https://app.example"));
        assert!(url_matches("https://app.example/dash/1", "https://app.example/dash"));
        assert!(!url_matches("https://app.example/other", "https://app.example/dash"));
        assert!(!url_matches("not a url", "https://app.example"));
    }
}
