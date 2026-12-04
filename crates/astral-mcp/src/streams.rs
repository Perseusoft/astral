//! Stream connections of a page (#161): `streams_list`, `stream_messages`,
//! `stream_wait` and `stream_send`.
//!
//! The page-world capture (`js/capture.js`) wraps `WebSocket` and
//! `EventSource` and taps streamed `fetch` bodies, keeping a ring of the last
//! 500 messages per connection. It is not drained like the network log: these
//! tools ask the page for what they need through [`Host::page_streams`], and
//! everything that comes back is untrusted and validated, clamped and redacted
//! here (the page owns that code).
//!
//! | piece | what |
//! |---|---|
//! | [`shape_stream`], [`shape_message`] | one validated, redacted stream / message |
//! | [`MatchSpec`] | `stream_wait`'s `match`: text, regex, JSON path (+ equals) |
//! | [`NativeSockets`] | `WebSockets` seen by the `DevTools` protocol (`Network.webSocket*`), for engines that have it (`astral-test` with Chrome): they also see sockets inside Workers, which a page hook never does |
//! | `impl Handler` | the four tools |
//!
//! Message data is kept and returned only where the tab keeps bodies for agents
//! ([`Host::capture_bodies`], the Network group), the same rule as network
//! bodies. `stream_send` is its own opt-in group (`streamSend`), refused on
//! protected envs and on tabs that are not shared with AI.

use std::collections::{HashMap, HashSet, VecDeque};
use std::fmt::Write as _;
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

use base64::Engine as _;
use regex::Regex;
use serde_json::{json, Map, Value};
use url::Url;

use crate::capture::{clean_text, redact_body_capped, redact_url};
use crate::policy::TabKind;
use crate::server::{arg_bool, arg_str, arg_u64, now_ms, Handler, Host, Out, StreamSendNotice, TabInfo, ToolOut};

/// Most a `stream_send` may carry, in characters (text) or bytes (binary).
pub const SEND_MAX: usize = 1024 * 1024;
/// Longest `stream_wait`.
pub const MAX_WAIT_MS: u64 = 30_000;
/// `stream_wait`'s timeout when none is given.
pub const DEFAULT_WAIT_MS: u64 = 10_000;
/// Bytes of the page's answer we accept.
const MAX_RAW: usize = 24 * 1024 * 1024;
/// Message data returned per message.
const DATA_CAP: usize = 64 * 1024;
/// Bytes of a binary message shown in hex.
const HEX_CAP: usize = 128;
/// Polling interval of `stream_wait`.
const POLL: Duration = Duration::from_millis(200);
const PAGE_TIMEOUT: Duration = Duration::from_secs(8);
/// The prefix of a stream id that only the `DevTools` protocol reported.
pub const NATIVE_PREFIX: &str = "nws";

// ── What the agent really sent ───────────────────────────────────────────────

/// Agent sends remembered at most (tab id, stream id, message number), oldest
/// first. Stream ids are per page, so two tabs can both have `ws1-ab12`: the
/// tab is part of the key. One store per [`crate::hub::DevHub`], not per
/// process: two hubs (two apps, or two tests in one binary) must not see each
/// other's sends.
const SENT_KEEP: usize = 4096;

#[derive(Debug, Default)]
pub struct AgentSends(Mutex<std::collections::VecDeque<(String, String, u64)>>);

impl AgentSends {
    fn remember(&self, tab: &str, stream: &str, n: u64) {
        let mut q = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        if q.len() >= SENT_KEEP {
            q.pop_front();
        }
        q.push_back((tab.to_owned(), stream.to_owned(), n));
    }

    fn contains(&self, tab: &str, stream: &str, n: u64) -> bool {
        self.0.lock().unwrap_or_else(PoisonError::into_inner).iter().any(|(t, s, i)| t == tab && s == stream && *i == n)
    }
}

/// A WebSocket URL as the http(s) URL of the same origin (ws to http, wss to https).
fn socket_as_http(url: &str) -> Option<String> {
    let mut u = Url::parse(url).ok()?;
    let scheme = match u.scheme() {
        "ws" | "http" => "http",
        "wss" | "https" => "https",
        _ => return None,
    };
    u.set_scheme(scheme).ok()?;
    u.host_str()?;
    Some(u.to_string())
}

// ── Validation of what the page sent ─────────────────────────────────────────

fn str_of(v: &Value, k: &str, max: usize) -> Option<String> {
    v.get(k).and_then(Value::as_str).map(|s| clean_text(s, max, false)).filter(|s| !s.is_empty())
}

fn uint(v: &Value, k: &str, max: u64) -> u64 {
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)] // clamped to 0..=max first
    v.get(k).and_then(Value::as_f64).filter(|n| n.is_finite() && *n >= 0.0).map_or(0, |n| (n as u64).min(max))
}

fn put(o: &mut Map<String, Value>, k: &str, v: Option<impl Into<Value>>) {
    if let Some(v) = v {
        o.insert(k.to_owned(), v.into());
    }
}

/// A stream id is `ws1-ab12`, `es2-ab12`, `fx3-ab12` or `nws4`.
fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 40 && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// One stream of a page's `list`, validated and redacted. `None` for anything
/// that is not shaped like one.
#[must_use]
pub fn shape_stream(raw: &Value) -> Option<Value> {
    let id = str_of(raw, "id", 40).filter(|i| valid_id(i))?;
    let kind = raw.get("kind")?.as_str().filter(|k| matches!(*k, "websocket" | "eventsource" | "fetch"))?;
    let state = raw.get("state").and_then(Value::as_str).filter(|s| matches!(*s, "connecting" | "open" | "reconnecting" | "closed")).unwrap_or("open");
    let mut o = Map::new();
    o.insert("id".into(), json!(id));
    o.insert("kind".into(), json!(kind));
    o.insert("url".into(), json!(redact_url(raw.get("url").and_then(Value::as_str).unwrap_or_default())));
    o.insert("state".into(), json!(state));
    for k in ["openedAt", "closedAt", "lastTs"] {
        if raw.get(k).and_then(Value::as_f64).is_some() {
            o.insert(k.into(), json!(uint(raw, k, i64::MAX as u64)));
        }
    }
    put(&mut o, "protocol", str_of(raw, "protocol", 100));
    if let Some(a) = raw.get("protocols").and_then(Value::as_array) {
        let list: Vec<String> = a.iter().filter_map(Value::as_str).take(10).map(|p| clean_text(p, 100, false)).collect();
        if !list.is_empty() {
            o.insert("protocols".into(), json!(list));
        }
    }
    put(&mut o, "extensions", str_of(raw, "extensions", 200));
    put(&mut o, "method", str_of(raw, "method", 16));
    if raw.get("status").and_then(Value::as_f64).is_some() {
        o.insert("status".into(), json!(uint(raw, "status", 999)));
    }
    put(&mut o, "contentType", str_of(raw, "contentType", 100));
    if raw.get("closeCode").and_then(Value::as_f64).is_some() {
        o.insert("closeCode".into(), json!(uint(raw, "closeCode", 65535)));
    }
    put(&mut o, "closeReason", str_of(raw, "closeReason", 123).map(|r| crate::redact::redact_secret_values(&r)));
    if raw.get("error").and_then(Value::as_bool) == Some(true) {
        o.insert("error".into(), json!(true));
    }
    if raw.get("reconnects").and_then(Value::as_f64).is_some() {
        o.insert("reconnects".into(), json!(uint(raw, "reconnects", 1_000_000)));
    }
    for k in ["messages", "sent", "received", "bytes", "buffered", "dropped", "next"] {
        o.insert(k.into(), json!(uint(raw, k, 1_000_000_000_000)));
    }
    o.insert("canSend".into(), json!(kind == "websocket" && state == "open" && raw.get("canSend").and_then(Value::as_bool) == Some(true)));
    put(&mut o, "at", str_of(raw, "at", 300));
    if let Some(src) = raw.get("source").and_then(Value::as_str).filter(|s| *s == "cdp") {
        o.insert("source".into(), json!(src));
    }
    Some(Value::Object(o))
}

/// One message of a page's `messages`, validated and redacted. Data and hex
/// are dropped when `bodies` is false (the tab keeps no bodies for agents).
#[must_use]
pub fn shape_message(sends: &AgentSends, tab: &str, raw: &Value, bodies: bool) -> Option<Value> {
    let dir = raw.get("dir")?.as_str().filter(|d| matches!(*d, "in" | "out" | "meta"))?;
    let ty = raw.get("type")?.as_str().filter(|t| matches!(*t, "text" | "binary" | "chunk" | "event" | "open" | "close" | "error"))?;
    let mut o = Map::new();
    o.insert("stream".into(), json!(str_of(raw, "stream", 40).filter(|i| valid_id(i))?));
    o.insert("n".into(), json!(uint(raw, "n", u64::MAX / 2)));
    o.insert("ts".into(), json!(uint(raw, "ts", i64::MAX as u64)));
    o.insert("dir".into(), json!(dir));
    o.insert("type".into(), json!(ty));
    o.insert("size".into(), json!(uint(raw, "size", 1_000_000_000_000)));
    if dir == "out" {
        // The page's claim is ignored: a message is the agent's only when this process sent it.
        let n = uint(raw, "n", u64::MAX / 2);
        let stream = o.get("stream").and_then(Value::as_str).unwrap_or_default();
        o.insert("initiator".into(), json!(if sends.contains(tab, stream, n) { "agent" } else { "page" }));
    }
    put(&mut o, "event", str_of(raw, "event", 100));
    put(&mut o, "id", str_of(raw, "id", 200));
    if raw.get("code").and_then(Value::as_f64).is_some() {
        o.insert("code".into(), json!(uint(raw, "code", 65535)));
    }
    put(&mut o, "reason", str_of(raw, "reason", 200).map(|r| crate::redact::redact_secret_values(&r)));
    if raw.get("reconnecting").and_then(Value::as_bool) == Some(true) {
        o.insert("reconnecting".into(), json!(true));
    }
    if raw.get("truncated").and_then(Value::as_bool) == Some(true) {
        o.insert("truncated".into(), json!(true));
    }
    if bodies {
        if let Some(d) = raw.get("data").and_then(Value::as_str) {
            let (text, cut) = redact_body_capped(d, DATA_CAP);
            o.insert("data".into(), json!(text));
            if cut {
                o.insert("truncated".into(), json!(true));
            }
        }
        if let Some(h) = raw.get("hex").and_then(Value::as_str) {
            let h: String = h.chars().filter(char::is_ascii_hexdigit).take(HEX_CAP).collect();
            if !h.is_empty() {
                o.insert("hex".into(), json!(h.to_ascii_lowercase()));
            }
        }
    }
    put(&mut o, "note", str_of(raw, "note", 100));
    Some(Value::Object(o))
}

/// `HH:MM:SS.mmm` (UTC) of a millisecond timestamp.
fn clock(ts: u64) -> String {
    let ms = ts % 1000;
    let s = ts / 1000;
    format!("{:02}:{:02}:{:02}.{ms:03}", s / 3600 % 24, s / 60 % 60, s % 60)
}

/// One line of `stream_messages`: `n time dir type size data`.
#[must_use]
pub fn line(m: &Value) -> String {
    let n = m.get("n").and_then(Value::as_u64).unwrap_or(0);
    let ts = m.get("ts").and_then(Value::as_u64).unwrap_or(0);
    let dir = m.get("dir").and_then(Value::as_str).unwrap_or("?");
    let ty = m.get("type").and_then(Value::as_str).unwrap_or("?");
    let size = m.get("size").and_then(Value::as_u64).unwrap_or(0);
    let mut s = format!("{n} {} {dir}{} {ty}", clock(ts), if m.get("initiator").and_then(Value::as_str) == Some("agent") { "(agent)" } else { "" });
    if dir != "meta" {
        let _ = write!(s, " {size}B");
    }
    if let Some(e) = m.get("event").and_then(Value::as_str).filter(|e| *e != "message") {
        let _ = write!(s, " event={e}");
    }
    if let Some(c) = m.get("code").and_then(Value::as_u64) {
        let _ = write!(s, " code={c}");
    }
    if let Some(r) = m.get("reason").and_then(Value::as_str) {
        let _ = write!(s, " {r:?}");
    }
    if let Some(d) = m.get("data").and_then(Value::as_str) {
        let one: String = d.chars().map(|c| if c.is_control() { ' ' } else { c }).take(300).collect();
        let _ = write!(s, " {one}");
    } else if let Some(h) = m.get("hex").and_then(Value::as_str) {
        let _ = write!(s, " 0x{}", &h[..h.len().min(64)]);
    }
    s
}

// ── stream_wait's match ──────────────────────────────────────────────────────

#[derive(Debug, Clone, PartialEq, Eq)]
enum Seg {
    Key(String),
    Index(usize),
}

/// `$.a.b[0]`, `a.b[0]`, `$['a-b']` as segments.
fn parse_path(path: &str) -> Result<Vec<Seg>, String> {
    let bad = || format!("jsonPath {:?} is not a path such as $.a.b[0] or $['a-b']", path.chars().take(60).collect::<String>());
    let p = path.trim();
    let mut rest = p.strip_prefix('$').unwrap_or(p);
    let mut out = Vec::new();
    while !rest.is_empty() {
        if let Some(r) = rest.strip_prefix('.') {
            let end = r.find(['.', '[']).unwrap_or(r.len());
            if end == 0 {
                return Err(bad());
            }
            out.push(Seg::Key(r[..end].to_owned()));
            rest = &r[end..];
        } else if let Some(r) = rest.strip_prefix('[') {
            let close = r.find(']').ok_or_else(bad)?;
            let inner = &r[..close];
            if let Some(q) = inner.strip_prefix('\'').and_then(|i| i.strip_suffix('\'')).or_else(|| inner.strip_prefix('"').and_then(|i| i.strip_suffix('"'))) {
                out.push(Seg::Key(q.to_owned()));
            } else {
                out.push(Seg::Index(inner.trim().parse().map_err(|_| bad())?));
            }
            rest = &r[close + 1..];
        } else if out.is_empty() {
            // A bare first key: `a.b`.
            let end = rest.find(['.', '[']).unwrap_or(rest.len());
            out.push(Seg::Key(rest[..end].to_owned()));
            rest = &rest[end..];
        } else {
            return Err(bad());
        }
    }
    if out.len() > 20 {
        return Err("jsonPath is too deep".into());
    }
    Ok(out)
}

fn walk<'a>(v: &'a Value, path: &[Seg]) -> Option<&'a Value> {
    path.iter().try_fold(v, |cur, seg| match seg {
        Seg::Key(k) => cur.get(k.as_str()),
        Seg::Index(i) => cur.get(*i),
    })
}

/// The JSON in a message's data: the data itself, or the first server-sent
/// `data:` line of a streamed body chunk.
fn json_of(data: &str) -> Option<Value> {
    let t = data.trim();
    if t.starts_with('{') || t.starts_with('[') {
        if let Ok(v) = serde_json::from_str(t) {
            return Some(v);
        }
    }
    t.lines().filter_map(|l| l.strip_prefix("data:")).find_map(|d| serde_json::from_str(d.trim()).ok())
}

/// `stream_wait`'s `match`: everything given must hold.
#[derive(Debug)]
pub struct MatchSpec {
    text: Option<String>,
    regex: Option<Regex>,
    path: Option<Vec<Seg>>,
    equals: Option<Value>,
}

impl MatchSpec {
    /// # Errors
    ///
    /// A message naming the bad part: no condition, a bad regex or path.
    pub fn parse(v: Option<&Value>) -> Result<Self, String> {
        let o = v.and_then(Value::as_object).ok_or("match is required: {text}, {regex} or {jsonPath, equals?}")?;
        for k in o.keys() {
            if !matches!(k.as_str(), "text" | "regex" | "jsonPath" | "equals") {
                return Err(format!("unknown match key {:?}: use text, regex, jsonPath, equals", k.chars().take(20).collect::<String>()));
            }
        }
        let text = match o.get("text") {
            None | Some(Value::Null) => None,
            Some(Value::String(t)) if !t.is_empty() && t.chars().count() <= 2000 => Some(t.clone()),
            Some(_) => return Err("match.text must be a string of 1 to 2000 characters".into()),
        };
        let regex = match o.get("regex") {
            None | Some(Value::Null) => None,
            Some(Value::String(r)) if !r.is_empty() && r.chars().count() <= 500 => {
                Some(regex::RegexBuilder::new(r).size_limit(1 << 20).build().map_err(|e| format!("match.regex is not a valid regular expression: {}", clean_text(&e.to_string(), 200, false)))?)
            }
            Some(_) => return Err("match.regex must be a string of 1 to 500 characters".into()),
        };
        let path = match o.get("jsonPath") {
            None | Some(Value::Null) => None,
            Some(Value::String(p)) => Some(parse_path(p)?),
            Some(_) => return Err("match.jsonPath must be a string".into()),
        };
        let equals = o.get("equals").filter(|e| !e.is_null()).cloned();
        if equals.is_some() && path.is_none() {
            return Err("match.equals needs match.jsonPath".into());
        }
        if text.is_none() && regex.is_none() && path.is_none() {
            return Err("match needs at least one of text, regex, jsonPath".into());
        }
        Ok(Self { text, regex, path, equals })
    }

    /// Does this (shaped) message match? Only a message with data can.
    #[must_use]
    pub fn matches(&self, m: &Value) -> bool {
        let Some(data) = m.get("data").and_then(Value::as_str) else { return false };
        if self.text.as_ref().is_some_and(|t| !data.contains(t.as_str())) {
            return false;
        }
        if self.regex.as_ref().is_some_and(|r| !r.is_match(data)) {
            return false;
        }
        if let Some(path) = &self.path {
            let Some(j) = json_of(data) else { return false };
            match (walk(&j, path), &self.equals) {
                (None, _) => return false,
                (Some(found), Some(want)) if found != want => return false,
                _ => {}
            }
        }
        true
    }

    /// One line for an assertion or an error message.
    #[must_use]
    pub fn describe(&self) -> String {
        let mut parts = Vec::new();
        if let Some(t) = &self.text {
            parts.push(format!("text {:?}", clean_text(t, 60, false)));
        }
        if let Some(r) = &self.regex {
            parts.push(format!("regex {:?}", clean_text(r.as_str(), 60, false)));
        }
        if self.path.is_some() {
            parts.push("jsonPath".into());
        }
        parts.join(" and ")
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Direction {
    Any,
    In,
    Out,
}

impl Direction {
    fn parse(args: &Map<String, Value>, default: Self) -> Result<Self, String> {
        match arg_str(args, "direction") {
            None => Ok(default),
            Some("any") => Ok(Self::Any),
            Some("in") => Ok(Self::In),
            Some("out") => Ok(Self::Out),
            Some(_) => Err("direction must be in, out or any".into()),
        }
    }

    fn page(self) -> Option<&'static str> {
        match self {
            Self::Any => None,
            Self::In => Some("in"),
            Self::Out => Some("out"),
        }
    }
}

fn valid_stream_arg(args: &Map<String, Value>, required: bool) -> Result<Option<String>, String> {
    match arg_str(args, "streamId") {
        None if required => Err("missing string argument `streamId` (an id from streams_list)".into()),
        None => Ok(None),
        Some(i) if valid_id(i) => Ok(Some(i.to_owned())),
        Some(_) => Err("streamId is not a stream id: take one from streams_list".into()),
    }
}

// ── WebSockets seen by the DevTools protocol ────────────────────────────────

const NATIVE_MAX_SOCKETS: usize = 40;
const NATIVE_RING: usize = 500;
/// How far apart a page-reported socket's open and the protocol's `webSocketCreated` may be to be the same socket.
const SAME_SOCKET_MS: i64 = 3000;

#[derive(Debug)]
struct NativeSock {
    id: String,
    request_id: String,
    url: String,
    created: i64,
    state: &'static str,
    closed: Option<i64>,
    error: bool,
    msgs: VecDeque<Value>,
    next: u64,
    sent: u64,
    received: u64,
    bytes: u64,
    dropped: u64,
    last: i64,
}

impl NativeSock {
    fn push(&mut self, mut m: Map<String, Value>, ts: i64) {
        self.next += 1;
        self.last = ts;
        m.insert("n".into(), json!(self.next));
        m.insert("ts".into(), json!(ts));
        m.insert("stream".into(), json!(self.id));
        let dir = m.get("dir").and_then(Value::as_str).unwrap_or("meta");
        let size = m.get("size").and_then(Value::as_u64).unwrap_or(0);
        match dir {
            "in" => self.received += 1,
            "out" => self.sent += 1,
            _ => {}
        }
        if dir != "meta" {
            self.bytes += size;
        }
        self.msgs.push_back(Value::Object(m));
        while self.msgs.len() > NATIVE_RING {
            self.msgs.pop_front();
            self.dropped += 1;
        }
    }

    fn info(&self) -> Value {
        json!({
            "id": self.id, "kind": "websocket", "url": self.url, "state": self.state, "openedAt": self.created, "closedAt": self.closed, "lastTs": self.last,
            "error": self.error, "messages": self.received + self.sent, "sent": self.sent, "received": self.received, "bytes": self.bytes,
            "buffered": self.msgs.len(), "dropped": self.dropped, "next": self.next, "canSend": false, "source": "cdp",
        })
    }
}

/// The `WebSockets` a page opened, as the `DevTools` protocol reported them
/// (`Network.webSocket*`). The protocol sees every frame of every socket the
/// tab's session can see, Workers included. Fed by `cdp::SessionState`, read
/// by a host that merges them with what the page hook saw.
#[derive(Debug, Default)]
pub struct NativeSockets {
    inner: Mutex<NativeInner>,
}

#[derive(Debug, Default)]
struct NativeInner {
    socks: Vec<NativeSock>,
    counter: u64,
}

impl NativeSockets {
    fn lock(&self) -> std::sync::MutexGuard<'_, NativeInner> {
        self.inner.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Forget everything (the main frame navigated: its sockets are gone).
    pub fn clear(&self) {
        self.lock().socks.clear();
    }

    /// Does this protocol event belong here? (`Network.webSocket*`.)
    #[must_use]
    pub fn wants(method: &str) -> bool {
        method.starts_with("Network.webSocket")
    }

    /// Take one `Network.webSocket*` event.
    pub fn on_event(&self, method: &str, params: &Value, now: i64) {
        let Some(rid) = params.get("requestId").and_then(Value::as_str) else { return };
        let mut g = self.lock();
        if method == "Network.webSocketCreated" {
            g.counter += 1;
            let id = format!("{NATIVE_PREFIX}{}", g.counter);
            let url = clean_text(params.get("url").and_then(Value::as_str).unwrap_or_default(), 2048, false);
            g.socks.push(NativeSock { id, request_id: rid.to_owned(), url, created: now, state: "connecting", closed: None, error: false, msgs: VecDeque::new(), next: 0, sent: 0, received: 0, bytes: 0, dropped: 0, last: now });
            while g.socks.len() > NATIVE_MAX_SOCKETS {
                let victim = g.socks.iter().position(|s| s.state == "closed").unwrap_or(0);
                g.socks.remove(victim);
            }
            return;
        }
        let Some(s) = g.socks.iter_mut().rev().find(|s| s.request_id == rid) else { return };
        match method {
            "Network.webSocketHandshakeResponseReceived" => {
                s.state = "open";
                let mut m = Map::new();
                m.insert("dir".into(), json!("meta"));
                m.insert("type".into(), json!("open"));
                m.insert("size".into(), json!(0));
                s.push(m, now);
            }
            "Network.webSocketFrameSent" | "Network.webSocketFrameReceived" => {
                let dir = if method.ends_with("Sent") { "out" } else { "in" };
                let r = params.get("response").unwrap_or(&Value::Null);
                let payload = r.get("payloadData").and_then(Value::as_str).unwrap_or_default();
                let mut m = Map::new();
                m.insert("dir".into(), json!(dir));
                if dir == "out" {
                    m.insert("initiator".into(), json!("page"));
                }
                match r.get("opcode").and_then(Value::as_u64) {
                    Some(1) => {
                        m.insert("type".into(), json!("text"));
                        m.insert("size".into(), json!(payload.len()));
                        m.insert("data".into(), json!(payload.chars().take(DATA_CAP).collect::<String>()));
                        if payload.chars().count() > DATA_CAP {
                            m.insert("truncated".into(), json!(true));
                        }
                    }
                    Some(2) => {
                        let bytes = base64::engine::general_purpose::STANDARD.decode(payload).unwrap_or_default();
                        m.insert("type".into(), json!("binary"));
                        m.insert("size".into(), json!(bytes.len()));
                        m.insert("hex".into(), json!(bytes.iter().take(64).fold(String::new(), |mut h, b| {
                            let _ = write!(h, "{b:02x}");
                            h
                        })));
                    }
                    // Ping, pong, close and continuation frames carry nothing an agent reads.
                    _ => return,
                }
                s.push(m, now);
            }
            "Network.webSocketFrameError" => {
                s.error = true;
                let mut m = Map::new();
                m.insert("dir".into(), json!("meta"));
                m.insert("type".into(), json!("error"));
                m.insert("size".into(), json!(0));
                if let Some(e) = params.get("errorMessage").and_then(Value::as_str) {
                    m.insert("reason".into(), json!(clean_text(e, 200, false)));
                }
                s.push(m, now);
            }
            "Network.webSocketClosed" => {
                s.state = "closed";
                s.closed = Some(now);
                let mut m = Map::new();
                m.insert("dir".into(), json!("meta"));
                m.insert("type".into(), json!("close"));
                m.insert("size".into(), json!(0));
                s.push(m, now);
            }
            _ => {}
        }
    }

    /// The sockets the page hook did not see: those that do not pair, by URL
    /// and time, with one of the page's `WebSockets` (each pairs once).
    fn unseen(&self, page_streams: &[Value]) -> Vec<String> {
        let mut claimed: HashSet<usize> = HashSet::new();
        let g = self.lock();
        let mut out = Vec::new();
        for s in &g.socks {
            let hit = page_streams.iter().enumerate().find(|(i, p)| {
                !claimed.contains(i)
                    && p.get("kind").and_then(Value::as_str) == Some("websocket")
                    && p.get("url").and_then(Value::as_str) == Some(s.url.as_str())
                    && p.get("openedAt").and_then(Value::as_i64).is_some_and(|t| (t - s.created).abs() <= SAME_SOCKET_MS)
            });
            match hit {
                Some((i, _)) => {
                    claimed.insert(i);
                }
                None => out.push(s.id.clone()),
            }
        }
        out
    }

    /// The page's `list` plus the sockets only the protocol saw.
    ///
    /// # Errors
    ///
    /// `page_raw` is not the capture's JSON.
    pub fn merge_list(&self, page_raw: &str) -> Result<String, String> {
        let mut v: Value = serde_json::from_str(page_raw).map_err(|_| "the page returned a malformed stream list".to_owned())?;
        let streams = v.get("streams").and_then(Value::as_array).cloned().unwrap_or_default();
        let unseen: HashSet<String> = self.unseen(&streams).into_iter().collect();
        let extra: Vec<Value> = self.lock().socks.iter().filter(|s| unseen.contains(&s.id)).map(NativeSock::info).collect();
        if let Some(a) = v.get_mut("streams").and_then(Value::as_array_mut) {
            a.extend(extra);
        } else if let Some(o) = v.as_object_mut() {
            o.insert("streams".into(), Value::Array(extra));
        }
        Ok(v.to_string())
    }

    /// `messages` for one protocol-only socket (`since` a number).
    ///
    /// # Errors
    ///
    /// No such socket.
    pub fn messages(&self, req: &Value) -> Result<String, String> {
        let id = req.get("id").and_then(Value::as_str).unwrap_or_default();
        let g = self.lock();
        let s = g.socks.iter().find(|s| s.id == id).ok_or_else(|| format!("no such stream: {}", clean_text(id, 60, false)))?;
        let (messages, cursors, more) = pick(s, req, req.get("since").and_then(Value::as_u64).unwrap_or(0));
        Ok(json!({ "messages": messages, "cursors": cursors, "more": more }).to_string())
    }

    /// The page's `messages` for every stream, plus those of the sockets only
    /// the protocol saw (`page_list` is the page's own `list`, to tell them apart).
    ///
    /// # Errors
    ///
    /// `page_raw` is not the capture's JSON.
    pub fn merge_messages(&self, page_raw: &str, req: &Value, page_list: &[Value]) -> Result<String, String> {
        let mut v: Value = serde_json::from_str(page_raw).map_err(|_| "the page returned a malformed message list".to_owned())?;
        let unseen: HashSet<String> = self.unseen(page_list).into_iter().collect();
        let limit = req.get("limit").and_then(Value::as_u64).unwrap_or(100).clamp(1, 500) as usize;
        let mut all: Vec<Value> = v.get("messages").and_then(Value::as_array).cloned().unwrap_or_default();
        let mut cursors = v.get("cursors").and_then(Value::as_object).cloned().unwrap_or_default();
        let mut more = v.get("more").and_then(Value::as_bool).unwrap_or(false);
        {
            let g = self.lock();
            for s in g.socks.iter().filter(|s| unseen.contains(&s.id)) {
                let from = req.get("since").and_then(|m| m.get(&s.id)).and_then(Value::as_u64).unwrap_or(0);
                let (msgs, cur, m) = pick(s, req, from);
                all.extend(msgs);
                cursors.insert(s.id.clone(), json!(cur));
                more |= m;
            }
        }
        all.sort_by_key(|m| (m.get("ts").and_then(Value::as_u64).unwrap_or(0), m.get("n").and_then(Value::as_u64).unwrap_or(0)));
        if all.len() > limit {
            // Cut: cursors stay at the last message shown, per stream.
            all.truncate(limit);
            more = true;
            let mut last: HashMap<String, u64> = HashMap::new();
            for m in &all {
                if let (Some(sid), Some(n)) = (m.get("stream").and_then(Value::as_str), m.get("n").and_then(Value::as_u64)) {
                    let e = last.entry(sid.to_owned()).or_insert(0);
                    *e = (*e).max(n);
                }
            }
            for (sid, c) in &mut cursors {
                let floor = req.get("since").and_then(|m| m.get(sid)).and_then(Value::as_u64).unwrap_or(0);
                *c = json!(last.get(sid).copied().unwrap_or(floor));
            }
        }
        if let Some(o) = v.as_object_mut() {
            o.insert("messages".into(), Value::Array(all));
            o.insert("cursors".into(), Value::Object(cursors));
            o.insert("more".into(), json!(more));
        }
        Ok(v.to_string())
    }
}

/// The messages of one native socket after `from`, filtered by the request's
/// direction, at most its limit; the cursor after them.
fn pick(s: &NativeSock, req: &Value, from: u64) -> (Vec<Value>, u64, bool) {
    let dir = req.get("dir").and_then(Value::as_str);
    let limit = req.get("limit").and_then(Value::as_u64).unwrap_or(100).clamp(1, 500) as usize;
    let all: Vec<&Value> = s.msgs.iter().filter(|m| m.get("n").and_then(Value::as_u64).unwrap_or(0) > from && dir.is_none_or(|d| m.get("dir").and_then(Value::as_str) == Some(d))).collect();
    let shown: Vec<Value> = all.iter().take(limit).map(|m| (*m).clone()).collect();
    let cursor = shown.last().and_then(|m| m.get("n").and_then(Value::as_u64)).unwrap_or(from);
    (shown, cursor, all.len() > limit)
}

// ── The person's DevTools drawer ─────────────────────────────────────────────

/// The page-capture request the drawer's Streams tab sends: the list of
/// streams, or the messages of `stream_id` after `since`.
///
/// # Errors
///
/// `stream_id` is not a stream id.
pub fn ui_request(stream_id: Option<&str>, since: Option<u64>, limit: Option<u64>) -> Result<Value, String> {
    match stream_id {
        None => Ok(json!({ "op": "list" })),
        Some(id) if valid_id(id) => Ok(json!({ "op": "messages", "id": id, "since": since.unwrap_or(0), "dir": "any", "limit": limit.unwrap_or(100).clamp(1, 500) })),
        Some(_) => Err("not a stream id".into()),
    }
}

/// The page's answer to [`ui_request`], validated and redacted exactly as the
/// agent's `streams_list` / `stream_messages` are (the page owns that code and
/// is untrusted), in the same shapes: `{streams}` or `{messages, nextSince, more}`.
/// Message data is kept: the person is looking at their own page.
///
/// # Errors
///
/// The answer is too large or is not the capture's JSON.
pub fn ui_answer(sends: &AgentSends, tab: &str, raw: &str, stream_id: Option<&str>, since: Option<u64>) -> Result<Value, String> {
    if raw.len() > MAX_RAW {
        return Err("the page returned more stream data than Astral accepts".into());
    }
    let v: Value = serde_json::from_str(raw).map_err(|_| "the page returned a malformed stream answer".to_owned())?;
    let Some(sid) = stream_id else {
        let streams: Vec<Value> = v.get("streams").and_then(Value::as_array).map(|a| a.iter().filter_map(shape_stream).take(200).collect()).unwrap_or_default();
        return Ok(json!({ "streams": streams }));
    };
    let messages: Vec<Value> = v.get("messages").and_then(Value::as_array).map(|a| a.iter().filter_map(|m| shape_message(sends, tab, m, true)).take(500).collect()).unwrap_or_default();
    let next = v.pointer(&format!("/cursors/{sid}")).and_then(Value::as_u64).unwrap_or_else(|| since.unwrap_or(0));
    let more = v.get("more").and_then(Value::as_bool).unwrap_or(false);
    Ok(json!({ "messages": messages, "nextSince": next, "more": more }))
}

// ── The tools ───────────────────────────────────────────────────────────────

fn friendly(e: &str) -> String {
    if e.contains("capture is not installed") {
        "stream capture is not running in this page: Developer mode's page capture is off for this tab or the document has not loaded it yet (reload the tab)".to_owned()
    } else {
        clean_text(e, 500, false)
    }
}

impl<H: Host> Handler<H> {
    /// One call to the page's stream capture: validated JSON back.
    async fn streams_call(&self, id: &str, req: &Value) -> Result<Value, String> {
        let raw = self.shared.host.page_streams(id, req.to_string(), PAGE_TIMEOUT).await.map_err(|e| friendly(&e))?;
        if raw.len() > MAX_RAW {
            return Err("the page returned more stream data than Astral accepts".into());
        }
        serde_json::from_str(&raw).map_err(|_| "the page returned a malformed stream answer".to_owned())
    }

    async fn list_streams(&self, id: &str) -> Result<Vec<Value>, String> {
        let v = self.streams_call(id, &json!({ "op": "list" })).await?;
        Ok(v.get("streams").and_then(Value::as_array).map(|a| a.iter().filter_map(shape_stream).take(200).collect()).unwrap_or_default())
    }

    pub(crate) async fn streams_list(&self, id: &str) -> ToolOut {
        let streams = self.list_streams(id).await?;
        let note = if streams.is_empty() {
            "No stream connections yet. Only WebSockets, EventSource and streamed fetches the page opens in its main frame after Astral started watching it are listed: reload the tab if it opened them earlier."
        } else {
            "Read one with stream_messages {streamId}; wait for a message with stream_wait. canSend: true only for an open WebSocket (stream_send needs its own group)."
        };
        Ok(Out::Page(format!("the stream connections of tab {id}"), json!({ "streams": streams, "note": note })))
    }

    pub(crate) async fn stream_messages(&self, id: &str, args: &Map<String, Value>) -> ToolOut {
        let sid = valid_stream_arg(args, true)?.unwrap_or_default();
        let dir = Direction::parse(args, Direction::Any)?;
        let since = arg_u64(args, "since").unwrap_or(0);
        let limit = arg_u64(args, "limit").unwrap_or(100).clamp(1, 500);
        let bodies = self.shared.host.capture_bodies(id);
        let v = self.streams_call(id, &json!({ "op": "messages", "id": sid, "since": since, "dir": dir.page(), "limit": limit })).await?;
        let msgs: Vec<Value> = v.get("messages").and_then(Value::as_array).map(|a| a.iter().filter_map(|m| shape_message(self.shared.host.hub().agent_sends(), id, m, bodies)).take(500).collect()).unwrap_or_default();
        let next = v.pointer(&format!("/cursors/{sid}")).and_then(Value::as_u64).unwrap_or(since);
        let more = v.get("more").and_then(Value::as_bool).unwrap_or(false);
        let body = if msgs.is_empty() { "(no messages after that cursor)".to_owned() } else { msgs.iter().map(line).collect::<Vec<_>>().join("\n") };
        let mut trailer = format!("{} shown · nextSince={next} (pass since={next} for only newer messages){}.", msgs.len(), if more { " · more are buffered: call again" } else { "" });
        if !bodies {
            trailer.push_str(" Message data is not shown: this tab keeps no bodies for agents (turn the Network group on).");
        } else if !msgs.is_empty() {
            trailer.push_str(" Lines: n time dir type size data (meta = open, close, error). Credentials are redacted.");
        }
        Ok(Out::Lines { what: format!("messages of stream {sid} in tab {id}"), body, trailer, data: json!({ "messages": msgs, "nextSince": next, "more": more }) })
    }

    pub(crate) async fn stream_wait(&self, id: &str, args: &Map<String, Value>) -> ToolOut {
        let spec = MatchSpec::parse(args.get("match"))?;
        let sid = valid_stream_arg(args, false)?;
        let dir = Direction::parse(args, Direction::In)?;
        let timeout = arg_u64(args, "timeoutMs").unwrap_or(DEFAULT_WAIT_MS).min(MAX_WAIT_MS);
        if !self.shared.host.capture_bodies(id) {
            return Err("this tab keeps no message bodies for agents (turn the Network group on), so a message cannot be matched".into());
        }
        let started = Instant::now();
        let deadline = started + Duration::from_millis(timeout);
        let mut single = arg_u64(args, "since").unwrap_or(0);
        let mut cursors = Map::new();
        let mut checked = 0u64;
        loop {
            let since = if sid.is_some() { json!(single) } else { Value::Object(cursors.clone()) };
            let v = self.streams_call(id, &json!({ "op": "messages", "id": sid, "since": since, "dir": dir.page(), "limit": 200 })).await?;
            let found = v.get("messages").and_then(Value::as_array).into_iter().flatten().filter_map(|m| shape_message(self.shared.host.hub().agent_sends(), id, m, true)).inspect(|_| checked += 1).find(|m| spec.matches(m));
            let new_cursors = v.get("cursors").and_then(Value::as_object).cloned().unwrap_or_default();
            if let Some(m) = found {
                let stream = m.get("stream").cloned().unwrap_or(Value::Null);
                // Resume after the match, not after what was fetched with it.
                let next = m.get("n").and_then(Value::as_u64).unwrap_or(0);
                let waited = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
                return Ok(Out::Page(format!("the message of tab {id} that matched {}", spec.describe()), json!({ "matched": true, "stream": stream, "message": m, "waitedMs": waited, "nextSince": next })));
            }
            if let Some(s) = &sid {
                single = new_cursors.get(s).and_then(Value::as_u64).unwrap_or(single);
            } else {
                cursors = new_cursors;
            }
            if v.get("more").and_then(Value::as_bool) == Some(true) {
                continue;
            }
            let now = Instant::now();
            if now >= deadline {
                break;
            }
            tokio::time::sleep(POLL.min(deadline - now)).await;
        }
        let waited = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
        Ok(Out::Page(
            format!("the result of waiting in tab {id} for {}", spec.describe()),
            json!({ "matched": false, "waitedMs": waited, "checked": checked, "nextSince": if sid.is_some() { json!(single) } else { Value::Null }, "note": "no message matched in time: stream_messages shows what arrived" }),
        ))
    }

    #[allow(clippy::too_many_lines)] // one flow: check, find, record, re-check, send
    pub(crate) async fn stream_send(&self, id: &str, tab: Option<&TabInfo>, args: &Map<String, Value>) -> ToolOut {
        if tab.is_some_and(|t| t.kind == TabKind::Streaming) {
            return Err("stream_send is not available on streaming tabs".into());
        }
        if !tab.is_some_and(|t| t.shared) {
            return Err(format!("tab {id} is not shared with AI: stream_send only acts on shared tabs"));
        }
        let sid = valid_stream_arg(args, true)?.unwrap_or_default();
        let data = args.get("data").and_then(Value::as_str).ok_or("missing string argument `data`")?;
        let binary = arg_bool(args, "binary");
        let size = if binary {
            let bytes = base64::engine::general_purpose::STANDARD.decode(data.trim()).map_err(|_| "data is not valid base64 (binary: true sends the bytes it decodes to)")?;
            bytes.len()
        } else {
            data.chars().count()
        };
        if size > SEND_MAX {
            return Err(format!("at most {SEND_MAX} {} per message, got {size}", if binary { "bytes" } else { "characters" }));
        }
        if sid.starts_with(NATIVE_PREFIX) {
            return Err("this socket was only seen by the browser's DevTools protocol (it lives in a Worker or was opened before capture): stream_send only works on a WebSocket the page opened in its main frame".into());
        }
        let url = self.tab_url_now(id).await?;
        let origin = Url::parse(&url).ok().filter(|u| u.origin().is_tuple() && matches!(u.scheme(), "http" | "https")).map(|u| u.origin().ascii_serialization()).ok_or("refused: stream_send needs a tab on an http(s) page")?;
        let (protected, unreadable) = self.protected_env(&url).await;
        if protected {
            return Err(format!("refused: {origin} is a protected env in a project's .astral/config.json, and stream_send never sends messages into a protected env's services"));
        }
        if unreadable {
            return Err("refused: the .astral/config.json of a project this session knows could not be read, so a protected env cannot be ruled out; stream_send is refused until it is fixed".into());
        }
        let streams = self.list_streams(id).await?;
        let s = streams.iter().find(|s| s.get("id").and_then(Value::as_str) == Some(sid.as_str())).ok_or_else(|| format!("no such stream {sid} in tab {id}: streams_list shows what the page has open"))?;
        if s.get("kind").and_then(Value::as_str) != Some("websocket") {
            return Err(format!("stream {sid} is {} and one-way: stream_send only works on a WebSocket the page opened (use page_fetch for an HTTP request)", s.get("kind").and_then(Value::as_str).unwrap_or("not a WebSocket")));
        }
        if s.get("canSend").and_then(Value::as_bool) != Some(true) {
            return Err(format!("the WebSocket {sid} is not open (state {}): it cannot be sent on", s.get("state").and_then(Value::as_str).unwrap_or("unknown")));
        }
        // The socket may live on another origin than the page: its own env counts too.
        let socket_url = s.get("url").and_then(Value::as_str).unwrap_or_default();
        let socket_http = socket_as_http(socket_url).ok_or("refused: the socket's URL is not a ws(s) URL, so its env cannot be checked")?;
        let (socket_protected, socket_unreadable) = self.protected_env(&socket_http).await;
        if socket_protected {
            return Err(format!("refused: the socket {} is in a protected env in a project's .astral/config.json, and stream_send never sends messages into a protected env's services", clean_text(&redact_url(&socket_http), 200, false)));
        }
        if socket_unreadable {
            return Err("refused: the .astral/config.json of a project this session knows could not be read, so a protected env cannot be ruled out; stream_send is refused until it is fixed".into());
        }
        let preview = (!binary).then(|| redact_body_capped(data, 200).0);
        // The durable record and the app-side notice, before the message goes.
        self.record_stream_send(&StreamSendNotice {
            session_id: self.session,
            client: self.shared.client_name(self.session),
            tab_id: id.to_owned(),
            origin: clean_text(&origin, 200, false),
            stream_id: sid.clone(),
            url: s.get("url").and_then(Value::as_str).unwrap_or_default().to_owned(),
            kind: if binary { "binary" } else { "text" },
            size: size as u64,
            preview,
            ts: now_ms(),
        });
        // The engine's URL, not the page's claim, right before it goes; the page checks again in its own task.
        let now = self.tab_url_now(id).await.ok().and_then(|u| Url::parse(&u).ok()).map(|u| u.origin().ascii_serialization());
        if now.as_deref() != Some(origin.as_str()) {
            return Err(format!("refused: the tab left {origin} before the message was sent"));
        }
        let v = self.streams_call(id, &json!({ "op": "send", "id": sid, "data": data, "binary": binary, "expectOrigin": origin })).await?;
        // Only now is the message ours: the page's own claim of "agent" is never believed.
        if let Some(n) = v.get("n").and_then(Value::as_u64) {
            self.shared.host.hub().agent_sends().remember(id, &sid, n);
        }
        Ok(Out::Page(
            format!("the result of stream_send on {sid} in tab {id}"),
            json!({
                "sent": v.get("sent").and_then(Value::as_bool).unwrap_or(false),
                "stream": sid,
                "n": v.get("n").and_then(Value::as_u64),
                "type": if binary { "binary" } else { "text" },
                "size": size,
                "initiator": "agent",
                "next": "read the answer with stream_wait or stream_messages; the message is listed there with initiator agent and the person sees it on the tab's panel",
            }),
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn msg(data: &str) -> Value {
        json!({ "stream": "ws1-abcd", "n": 1, "ts": 5, "dir": "in", "type": "text", "size": data.len(), "data": data })
    }

    #[test]
    fn a_stream_is_validated_and_its_url_redacted() {
        let raw = json!({ "id": "ws1-ab12", "kind": "websocket", "url": "wss://api.example.com/v1?token=FAKE-TOKEN-FOR-REDACTION-TEST&room=7", "state": "open", "openedAt": 100, "canSend": true,
            "messages": 3, "sent": 1, "received": 2, "bytes": 40, "buffered": 3, "dropped": 0, "next": 4, "protocols": ["chat"], "evil": "x" });
        let s = shape_stream(&raw).unwrap();
        let url = s["url"].as_str().unwrap();
        assert!(url.contains("room=7") && !url.contains("FAKE-TOKEN-FOR"), "{url}");
        assert_eq!(s["canSend"], true);
        assert!(s.get("evil").is_none());
        // An EventSource can never be sent on, whatever the page says.
        let es = shape_stream(&json!({ "id": "es1-ab12", "kind": "eventsource", "url": "http://x/sse", "state": "open", "canSend": true })).unwrap();
        assert_eq!(es["canSend"], false);
        // A closed socket cannot either.
        assert_eq!(shape_stream(&json!({ "id": "ws2-ab12", "kind": "websocket", "url": "ws://x", "state": "closed", "canSend": true })).unwrap()["canSend"], false);
        assert!(shape_stream(&json!({ "id": "../etc", "kind": "websocket", "url": "ws://x" })).is_none());
        assert!(shape_stream(&json!({ "id": "ws1-ab12", "kind": "pigeon", "url": "ws://x" })).is_none());
    }

    #[test]
    fn a_message_is_redacted_capped_and_loses_its_data_without_bodies() {
        let raw = json!({ "stream": "ws1-ab12", "n": 2, "ts": 9, "dir": "in", "type": "text", "size": 60, "data": "{\"user\":\"ana\",\"token\":\"FAKE-TOKEN-FOR-REDACTION-TEST\",\"password\":\"hunter2\"}", "evil": 1 });
        let m = shape_message(&AgentSends::default(), "t1", &raw, true).unwrap();
        let data = m["data"].as_str().unwrap();
        assert!(data.contains("ana") && !data.contains("FAKE-TOKEN-FOR") && !data.contains("hunter2"), "{data}");
        assert!(m.get("evil").is_none() && m.get("initiator").is_none(), "an incoming message has no initiator");
        let off = shape_message(&AgentSends::default(), "t1", &raw, false).unwrap();
        assert!(off.get("data").is_none() && off["size"] == 60);
        // The page cannot invent an agent initiator on a message that is not outgoing, or a new kind of message.
        assert!(shape_message(&AgentSends::default(), "t1", &json!({ "stream": "ws1-ab12", "n": 1, "dir": "sideways", "type": "text" }), true).is_none());
        let out = shape_message(&AgentSends::default(), "t1", &json!({ "stream": "ws1-ab12", "n": 1, "ts": 1, "dir": "out", "type": "binary", "size": 3, "hex": "0a0B zz ff", "initiator": "robot" }), true).unwrap();
        assert_eq!((out["initiator"].as_str(), out["hex"].as_str()), (Some("page"), Some("0a0bff")));
        let cut = shape_message(&AgentSends::default(), "t1", &msg(&"x".repeat(200_000)), true).unwrap();
        assert!(cut["data"].as_str().unwrap().chars().count() <= DATA_CAP + 1 && cut["truncated"] == true);
    }

    #[test]
    fn the_page_cannot_claim_a_message_for_the_agent() {
        let sends = AgentSends::default();
        let forged = json!({ "stream": "ws9-zzzz", "n": 3, "ts": 1, "dir": "out", "type": "text", "size": 1, "data": "x", "initiator": "agent" });
        assert_eq!(shape_message(&sends, "t1", &forged, true).unwrap()["initiator"], "page");
        sends.remember("t1", "ws9-zzzz", 4);
        assert_eq!(shape_message(&sends, "t2", &{ let mut o = forged.clone(); o["n"] = json!(4); o }, true).unwrap()["initiator"], "page", "another tab with the same stream id is not the agent's");
        assert_eq!(shape_message(&sends, "t1", &forged, true).unwrap()["initiator"], "page", "another number of the same stream is still the page's");
        let mut real = forged.clone();
        real["n"] = json!(4);
        real["initiator"] = json!("page");
        assert_eq!(shape_message(&sends, "t1", &real, true).unwrap()["initiator"], "agent", "what Rust sent is the agent's whatever the page says");
    }

    #[test]
    fn a_socket_url_maps_to_the_http_origin_of_its_env() {
        assert_eq!(socket_as_http("wss://a.test/x?y=1").as_deref(), Some("https://a.test/x?y=1"));
        assert_eq!(socket_as_http("ws://127.0.0.1:4555/echo").as_deref(), Some("http://127.0.0.1:4555/echo"));
        assert_eq!(socket_as_http("ftp://a.test/"), None);
        assert_eq!(socket_as_http("nonsense"), None);
    }

    #[test]
    fn lines_say_who_sent_what() {
        let sends = AgentSends::default();
        sends.remember("t1", "ws1-ab12", 7);
        let m = shape_message(&sends, "t1", &json!({ "stream": "ws1-ab12", "n": 7, "ts": 3_723_004, "dir": "out", "type": "text", "size": 14, "data": "{\"cmd\":\"ping\"}", "initiator": "agent" }), true).unwrap();
        assert_eq!(line(&m), "7 01:02:03.004 out(agent) text 14B {\"cmd\":\"ping\"}");
        let c = shape_message(&sends, "t1", &json!({ "stream": "ws1-ab12", "n": 8, "ts": 1, "dir": "meta", "type": "close", "code": 1011, "reason": "bye", "size": 0 }), true).unwrap();
        assert_eq!(line(&c), "8 00:00:00.001 meta close code=1011 \"bye\"");
    }

    #[test]
    fn match_text_regex_and_json_path() {
        let spec = |v: Value| MatchSpec::parse(Some(&v)).unwrap();
        let m = shape_message(&AgentSends::default(), "t1", &msg(r#"{"event":"price","items":[{"id":7,"sym":"ACME"}],"a-b":true}"#), true).unwrap();
        assert!(spec(json!({ "text": "ACME" })).matches(&m));
        assert!(!spec(json!({ "text": "NOPE" })).matches(&m));
        assert!(spec(json!({ "regex": r#""id":\d+"# })).matches(&m));
        assert!(spec(json!({ "jsonPath": "$.event", "equals": "price" })).matches(&m));
        assert!(!spec(json!({ "jsonPath": "$.event", "equals": "tick" })).matches(&m));
        assert!(spec(json!({ "jsonPath": "$.items[0].id", "equals": 7 })).matches(&m));
        assert!(spec(json!({ "jsonPath": "items[0].sym" })).matches(&m), "existence, bare first key");
        assert!(spec(json!({ "jsonPath": "$['a-b']", "equals": true })).matches(&m));
        assert!(!spec(json!({ "jsonPath": "$.items[3]" })).matches(&m));
        assert!(spec(json!({ "text": "price", "jsonPath": "$.items[0].id", "equals": 7 })).matches(&m), "all conditions must hold");
        assert!(!spec(json!({ "text": "price", "jsonPath": "$.items[0].id", "equals": 8 })).matches(&m));
        // A streamed body chunk in server-sent format is read as JSON.
        let sse = shape_message(&AgentSends::default(), "t1", &json!({ "stream": "fx1-ab12", "n": 1, "ts": 1, "dir": "in", "type": "chunk", "size": 20, "data": "event: x\ndata: {\"done\":true}\n\n" }), true).unwrap();
        assert!(spec(json!({ "jsonPath": "$.done", "equals": true })).matches(&sse));
        // A message without data (bodies off, binary, meta) matches nothing.
        assert!(!spec(json!({ "text": "" .to_owned() + "a" })).matches(&shape_message(&AgentSends::default(), "t1", &msg("b"), false).unwrap()));
    }

    #[test]
    fn a_bad_match_is_refused_with_a_reason() {
        let err = |v: Value| MatchSpec::parse(Some(&v)).unwrap_err();
        assert!(err(json!({})).contains("at least one"));
        assert!(err(json!({ "equals": 1 })).contains("needs match.jsonPath"));
        assert!(err(json!({ "regex": "(" })).contains("regular expression"));
        assert!(err(json!({ "jsonPath": "$..a" })).contains("jsonPath"));
        assert!(err(json!({ "text": "a", "bogus": 1 })).contains("unknown match key"));
        assert!(MatchSpec::parse(None).is_err());
        assert!(MatchSpec::parse(Some(&json!({ "text": "x".repeat(2001) }))).is_err());
    }

    fn ev(n: &NativeSockets, method: &str, params: Value, now: i64) {
        n.on_event(method, &params, now);
    }

    #[test]
    fn protocol_events_become_sockets_with_messages() {
        let n = NativeSockets::default();
        ev(&n, "Network.webSocketCreated", json!({ "requestId": "r1", "url": "ws://127.0.0.1:4567/ws" }), 1000);
        ev(&n, "Network.webSocketHandshakeResponseReceived", json!({ "requestId": "r1", "response": { "status": 101 } }), 1010);
        ev(&n, "Network.webSocketFrameSent", json!({ "requestId": "r1", "response": { "opcode": 1, "payloadData": "hello" } }), 1020);
        ev(&n, "Network.webSocketFrameReceived", json!({ "requestId": "r1", "response": { "opcode": 2, "payloadData": "AAEC" } }), 1030);
        ev(&n, "Network.webSocketFrameReceived", json!({ "requestId": "r1", "response": { "opcode": 9, "payloadData": "" } }), 1031);
        ev(&n, "Network.webSocketClosed", json!({ "requestId": "r1" }), 1040);
        ev(&n, "Network.webSocketClosed", json!({ "requestId": "unknown" }), 1041);
        let merged: Value = serde_json::from_str(&n.merge_list(r#"{"doc":"d","streams":[]}"#).unwrap()).unwrap();
        let s = &merged["streams"][0];
        assert_eq!((s["id"].as_str(), s["state"].as_str(), s["source"].as_str(), s["canSend"].as_bool()), (Some("nws1"), Some("closed"), Some("cdp"), Some(false)));
        assert_eq!((s["sent"].as_u64(), s["received"].as_u64(), s["buffered"].as_u64()), (Some(1), Some(1), Some(4)));
        let got: Value = serde_json::from_str(&n.messages(&json!({ "id": "nws1", "since": 1 })).unwrap()).unwrap();
        let types: Vec<&str> = got["messages"].as_array().unwrap().iter().map(|m| m["type"].as_str().unwrap()).collect();
        assert_eq!(types, ["text", "binary", "close"]);
        assert_eq!(got["messages"][1]["hex"], "000102");
        assert_eq!(got["messages"][0]["initiator"], "page");
        let out: Value = serde_json::from_str(&n.messages(&json!({ "id": "nws1", "dir": "out" })).unwrap()).unwrap();
        assert_eq!(out["messages"].as_array().unwrap().len(), 1);
        assert!(n.messages(&json!({ "id": "nws9" })).is_err());
        n.clear();
        assert_eq!(serde_json::from_str::<Value>(&n.merge_list(r#"{"streams":[]}"#).unwrap()).unwrap()["streams"].as_array().unwrap().len(), 0);
    }

    #[test]
    fn a_socket_the_page_hook_also_saw_is_listed_once() {
        let n = NativeSockets::default();
        ev(&n, "Network.webSocketCreated", json!({ "requestId": "main", "url": "ws://127.0.0.1:4567/ws" }), 10_000);
        ev(&n, "Network.webSocketCreated", json!({ "requestId": "worker", "url": "ws://127.0.0.1:4567/ws" }), 10_100);
        ev(&n, "Network.webSocketFrameReceived", json!({ "requestId": "worker", "response": { "opcode": 1, "payloadData": "from the worker" } }), 10_200);
        let page = json!({ "doc": "d", "streams": [{ "id": "ws1-ab12", "kind": "websocket", "url": "ws://127.0.0.1:4567/ws", "openedAt": 10_002 }] });
        let merged: Value = serde_json::from_str(&n.merge_list(&page.to_string()).unwrap()).unwrap();
        let ids: Vec<&str> = merged["streams"].as_array().unwrap().iter().map(|s| s["id"].as_str().unwrap()).collect();
        // The page socket pairs with the first protocol socket (same URL, same time); the second is the worker's.
        assert_eq!(ids, ["ws1-ab12", "nws2"]);
        // Messages across every stream: the page's, then the worker's, in time order.
        let page_msgs = json!({ "messages": [{ "stream": "ws1-ab12", "n": 1, "ts": 10_150, "dir": "in", "type": "text", "size": 1, "data": "a" }], "cursors": { "ws1-ab12": 1 }, "more": false });
        let list: Vec<Value> = page["streams"].as_array().unwrap().clone();
        let all: Value = serde_json::from_str(&n.merge_messages(&page_msgs.to_string(), &json!({ "since": {} }), &list).unwrap()).unwrap();
        let streams: Vec<&str> = all["messages"].as_array().unwrap().iter().map(|m| m["stream"].as_str().unwrap()).collect();
        assert_eq!(streams, ["ws1-ab12", "nws2"]);
        assert_eq!(all["cursors"]["nws2"], 1);
        // A second call with the cursors returns nothing new.
        let again: Value = serde_json::from_str(&n.merge_messages(r#"{"messages":[],"cursors":{},"more":false}"#, &json!({ "since": { "nws2": 1 } }), &list).unwrap()).unwrap();
        assert_eq!(again["messages"].as_array().unwrap().len(), 0);
    }

    #[test]
    fn the_native_ring_keeps_500_and_the_list_40_sockets() {
        let n = NativeSockets::default();
        ev(&n, "Network.webSocketCreated", json!({ "requestId": "r", "url": "ws://x/" }), 0);
        for i in 0..520 {
            ev(&n, "Network.webSocketFrameReceived", json!({ "requestId": "r", "response": { "opcode": 1, "payloadData": format!("m{i}") } }), i);
        }
        let s: Value = serde_json::from_str(&n.merge_list(r#"{"streams":[]}"#).unwrap()).unwrap();
        assert_eq!((s["streams"][0]["buffered"].as_u64(), s["streams"][0]["dropped"].as_u64()), (Some(500), Some(20)));
        for i in 0..60 {
            ev(&n, "Network.webSocketCreated", json!({ "requestId": format!("x{i}"), "url": "ws://x/" }), 0);
        }
        let s: Value = serde_json::from_str(&n.merge_list(r#"{"streams":[]}"#).unwrap()).unwrap();
        assert_eq!(s["streams"].as_array().unwrap().len(), NATIVE_MAX_SOCKETS);
    }

    #[test]
    fn the_drawer_gets_the_agents_shapes_with_the_same_redaction() {
        assert_eq!(ui_request(None, None, None).unwrap(), json!({ "op": "list" }));
        assert_eq!(ui_request(Some("ws1-ab12"), Some(4), Some(9999)).unwrap()["limit"], 500);
        assert!(ui_request(Some("../x"), None, None).is_err());
        let list = r#"{"streams":[{"id":"ws1-ab12","kind":"websocket","state":"open","url":"wss://x.test/s?token=FAKE-TOKEN-FOR-REDACTION-TEST","evil":1},{"id":"BAD ID","kind":"websocket"}]}"#;
        let v = ui_answer(&AgentSends::default(), "t1", list, None, None).unwrap();
        assert_eq!(v["streams"].as_array().unwrap().len(), 1, "an invalid stream is dropped");
        assert!(!v.to_string().contains("FAKE-TOKEN-FOR-REDACTION-TEST") && v["streams"][0].get("evil").is_none(), "{v}");
        let msgs = r#"{"messages":[{"stream":"ws1-ab12","n":7,"ts":9,"dir":"in","type":"text","size":60,"data":"{\"token\":\"FAKE-TOKEN-FOR-REDACTION-TEST\",\"password\":\"hunter2\"}"}],"cursors":{"ws1-ab12":7},"more":true}"#;
        let v = ui_answer(&AgentSends::default(), "t1", msgs, Some("ws1-ab12"), Some(3)).unwrap();
        assert_eq!((v["nextSince"].clone(), v["more"].clone()), (json!(7), json!(true)));
        let data = v["messages"][0]["data"].as_str().unwrap();
        assert!(!data.contains("FAKE-TOKEN-FOR-REDACTION-TEST") && !data.contains("hunter2"), "{data}");
        assert_eq!(ui_answer(&AgentSends::default(), "t1", r#"{"messages":[]}"#, Some("ws1-ab12"), Some(3)).unwrap()["nextSince"], 3, "no cursor keeps since");
        assert!(ui_answer(&AgentSends::default(), "t1", "not json", None, None).is_err());
    }

    #[test]
    fn only_websocket_protocol_events_are_wanted() {
        assert!(NativeSockets::wants("Network.webSocketFrameSent") && NativeSockets::wants("Network.webSocketCreated"));
        assert!(!NativeSockets::wants("Network.requestWillBeSent") && !NativeSockets::wants("Page.frameNavigated"));
    }
}
