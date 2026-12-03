//! Planning of a saved request's `direct` transport: every rule that can be
//! decided before anything is resolved or sent (#173, D2).
//!
//! * **Target allowlist.** A request goes to loopback (`127/8`, `::1`,
//!   `localhost`, any port) or to the origin of an env of a known project, and
//!   nowhere else. The check is on the URL text, before any DNS lookup.
//! * **Never reachable**, whatever the mode: link-local (`169.254/16`,
//!   `fe80::/10`), the cloud metadata addresses and names, the unspecified
//!   address and multicast.
//! * **Resolved addresses.** The host resolves the name once and pins it;
//!   [`check_addrs`] is the rule it applies to what came back (in loopback mode
//!   every address must be loopback).
//! * **Writes** (a method other than GET/HEAD/OPTIONS, or an
//!   `X-HTTP-Method-Override` family header naming one) on a protected env need
//!   a person's confirmation; the executor decides, this module only says so.
//! * **Limits.** Body 256 KB, response 1 MB, 1..=50 repeats, writes repeated
//!   only on request and never on a protected env.
//!
//! No cookies are ever sent, so `cookie` is refused as a header; redirects are
//! not followed (the host reports them).

use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::time::Duration;

use serde::Serialize;
use url::Url;

use super::model::Body;
use super::vars::ResolvedRequest;
use super::MAX_REPEAT;
use crate::project::{self, ProjectConfig};

/// Request body cap, in bytes.
pub const MAX_REQUEST_BODY: usize = 256 * 1024;
/// Response body cap, in bytes (the rest is dropped and the run says so).
pub const MAX_RESPONSE_BODY: usize = 1024 * 1024;
/// Time allowed to one request.
pub const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);
/// Time allowed to a whole repeated run.
pub const BATCH_DEADLINE: Duration = Duration::from_secs(120);
const MAX_HEADERS: usize = 64;
const MAX_HEADER_VALUE: usize = 8 * 1024;
const MAX_URL: usize = 8 * 1024;

/// Names of cloud metadata services: refused whatever they resolve to.
const METADATA_HOSTS: &[&str] = &["metadata.google.internal", "metadata.goog", "instance-data", "instance-data.ec2.internal"];

/// Headers that make a server treat a POST as another method.
pub const OVERRIDE_HEADERS: &[&str] = &["x-http-method-override", "x-http-method", "x-method-override"];

/// Headers a request may not set: the transport owns them, or they would
/// bring the browser's cookie jar or a proxy into it.
const FORBIDDEN_HEADERS: &[&str] = &["host", "content-length", "transfer-encoding", "connection", "upgrade", "te", "trailer", "keep-alive", "cookie", "cookie2", "expect"];

/// Where a request is allowed to go.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    /// Loopback: every resolved address must be loopback; no proxy; a
    /// self-signed certificate may be accepted when asked for.
    Loopback,
    /// The origin of a known project's env.
    Known,
}

// ── addresses ────────────────────────────────────────────────────────────────

/// What an address is, for the allowlist.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum IpClass {
    Loopback,
    /// `169.254/16`, `fe80::/10`.
    LinkLocal,
    /// A cloud metadata address.
    Metadata,
    /// `0.0.0.0`, `::`, multicast, broadcast.
    Unusable,
    Other,
}

fn unmap(ip: IpAddr) -> IpAddr {
    match ip {
        IpAddr::V6(v6) => v6.to_ipv4_mapped().map_or(IpAddr::V6(v6), IpAddr::V4),
        v4 @ IpAddr::V4(_) => v4,
    }
}

/// Classify an address (an IPv4-mapped IPv6 address as its IPv4).
#[must_use]
pub fn ip_class(ip: IpAddr) -> IpClass {
    let ip = unmap(ip);
    let metadata_v4 = [Ipv4Addr::new(169, 254, 169, 254), Ipv4Addr::new(100, 100, 100, 200), Ipv4Addr::new(192, 0, 0, 192)];
    let metadata_v6: Ipv6Addr = Ipv6Addr::new(0xfd00, 0x0ec2, 0, 0, 0, 0, 0, 0x0254);
    match ip {
        IpAddr::V4(a) if metadata_v4.contains(&a) => IpClass::Metadata,
        IpAddr::V6(a) if a == metadata_v6 => IpClass::Metadata,
        IpAddr::V4(a) if a.is_loopback() => IpClass::Loopback,
        IpAddr::V6(a) if a.is_loopback() => IpClass::Loopback,
        IpAddr::V4(a) if a.is_link_local() => IpClass::LinkLocal,
        IpAddr::V6(a) if (a.segments()[0] & 0xffc0) == 0xfe80 => IpClass::LinkLocal,
        IpAddr::V4(a) if a.is_unspecified() || a.is_multicast() || a.is_broadcast() => IpClass::Unusable,
        IpAddr::V6(a) if a.is_unspecified() || a.is_multicast() => IpClass::Unusable,
        _ => IpClass::Other,
    }
}

/// May a request in `mode` connect to `ip`?
///
/// # Errors
///
/// A message saying why not (never a URL).
pub fn check_addr(mode: Mode, ip: IpAddr) -> Result<(), String> {
    match ip_class(ip) {
        IpClass::Metadata => Err("refused: that address is a cloud metadata service".into()),
        IpClass::LinkLocal => Err("refused: link-local addresses (169.254.0.0/16, fe80::/10) are never requested".into()),
        IpClass::Unusable => Err("refused: that address (unspecified, multicast or broadcast) is never requested".into()),
        IpClass::Other if mode == Mode::Loopback => Err("refused: the name resolves outside loopback, and this request was allowed only as a loopback one".into()),
        IpClass::Loopback | IpClass::Other => Ok(()),
    }
}

/// [`check_addr`] over everything a name resolved to: all must pass, and there
/// must be at least one.
///
/// # Errors
///
/// The first refusal, or "resolved to no address".
pub fn check_addrs(mode: Mode, ips: &[IpAddr]) -> Result<(), String> {
    if ips.is_empty() {
        return Err("the name resolved to no address".into());
    }
    ips.iter().try_for_each(|ip| check_addr(mode, *ip))
}

fn is_metadata_name(host: &str) -> bool {
    let h = host.trim_end_matches('.').to_ascii_lowercase();
    METADATA_HOSTS.contains(&h.as_str())
}

/// Is a URL's host loopback by what it says (an IP literal, `localhost` or
/// `*.localhost`)? The resolved addresses are checked again by the host.
#[must_use]
pub fn is_loopback_url(u: &Url) -> bool {
    match u.host() {
        Some(url::Host::Domain(d)) => {
            let d = d.trim_end_matches('.').to_ascii_lowercase();
            d == "localhost" || d.ends_with(".localhost")
        }
        Some(url::Host::Ipv4(a)) => ip_class(IpAddr::V4(a)) == IpClass::Loopback,
        Some(url::Host::Ipv6(a)) => ip_class(IpAddr::V6(a)) == IpClass::Loopback,
        None => false,
    }
}

// ── the allowlist ────────────────────────────────────────────────────────────

/// The projects' configs the allowlist and the protected-env rule read.
#[derive(Debug, Clone, Default)]
pub struct Targets {
    configs: Vec<ProjectConfig>,
    /// Every known project's `.astral/config.json` was read. When not, a
    /// protected env cannot be ruled out, so writes fail closed.
    complete: bool,
}

impl Targets {
    #[must_use]
    pub fn new(configs: Vec<ProjectConfig>, complete: bool) -> Self {
        Self { configs, complete }
    }

    /// Where `u` may be requested: loopback, or an env's origin.
    ///
    /// # Errors
    ///
    /// Not http(s), has a user name or password, is a metadata or link-local
    /// target, or is not on the allowlist. Nothing has been resolved.
    pub fn mode(&self, u: &Url) -> Result<Mode, String> {
        if !matches!(u.scheme(), "http" | "https") {
            return Err("refused: only http and https URLs can be requested".into());
        }
        if !u.username().is_empty() || u.password().is_some() {
            return Err("refused: a URL with a user name or password is never requested (use an Authorization header with a variable)".into());
        }
        let shown = project::origin_of(u);
        match u.host() {
            None => return Err("refused: the URL has no host".into()),
            Some(url::Host::Domain(d)) if is_metadata_name(d) => return Err("refused: that name is a cloud metadata service".into()),
            Some(url::Host::Ipv4(a)) => check_literal(IpAddr::V4(a))?,
            Some(url::Host::Ipv6(a)) => check_literal(IpAddr::V6(a))?,
            Some(url::Host::Domain(_)) => {}
        }
        if is_loopback_url(u) {
            return Ok(Mode::Loopback);
        }
        if self.configs.iter().any(|c| project::env_origins(c).contains(&shown)) {
            return Ok(Mode::Known);
        }
        Err(format!(
            "refused: {shown} is not an allowed target. Saved requests go to loopback (localhost, 127.0.0.1, ::1) or to the baseUrl of an env in a known project's .astral/config.json"
        ))
    }

    /// Does `u` belong to a protected env (the loose, host-only match of
    /// [`ProjectConfig::is_protected`])?
    #[must_use]
    pub fn is_protected(&self, u: &Url) -> bool {
        let Some(env) = project::env_from_url(u.as_str()) else { return false };
        self.configs.iter().any(|c| c.is_protected(&env))
    }

    /// Whether every config could be read.
    #[must_use]
    pub fn complete(&self) -> bool {
        self.complete
    }
}

fn check_literal(ip: IpAddr) -> Result<(), String> {
    match ip_class(ip) {
        IpClass::Metadata | IpClass::LinkLocal | IpClass::Unusable => check_addr(Mode::Known, ip),
        _ => Ok(()),
    }
}

// ── writes ───────────────────────────────────────────────────────────────────

fn is_safe_method(m: &str) -> bool {
    matches!(m.trim().to_ascii_uppercase().as_str(), "GET" | "HEAD" | "OPTIONS")
}

/// Is this a write: a method other than GET, HEAD and OPTIONS, or a
/// method-override header (or `_method` query or form field) naming one?
/// A override header or field with a value that is not a read counts too.
#[must_use]
pub fn is_write(method: &str, headers: &BTreeMap<String, String>, query: &BTreeMap<String, String>, body: &Body) -> bool {
    if !is_safe_method(method) {
        return true;
    }
    let by_header = headers.iter().any(|(k, v)| OVERRIDE_HEADERS.contains(&k.to_ascii_lowercase().as_str()) && !is_safe_method(v));
    let by_query = query.iter().any(|(k, v)| k.eq_ignore_ascii_case("_method") && !is_safe_method(v));
    let by_form = matches!(body, Body::Form { form } if form.iter().any(|(k, v)| k.eq_ignore_ascii_case("_method") && !is_safe_method(v)));
    by_header || by_query || by_form
}

/// The override header a request carries, by name, if any.
#[must_use]
pub fn override_header(headers: &BTreeMap<String, String>) -> Option<String> {
    headers.keys().find(|k| OVERRIDE_HEADERS.contains(&k.to_ascii_lowercase().as_str())).cloned()
}

// ── the wire types ───────────────────────────────────────────────────────────

/// What the host sends: already checked, real values (secrets included).
#[derive(Clone)]
pub struct HttpRequest {
    pub method: String,
    pub url: Url,
    pub headers: Vec<(String, String)>,
    pub body: Option<Vec<u8>>,
    pub mode: Mode,
    /// Accept a self-signed certificate. Only ever set in loopback mode.
    pub insecure_tls: bool,
    /// 1..=50. The first goes on a fresh connection (cold), the rest reuse it.
    pub repeat: u32,
    /// Exact values the host removes from anything it returns (headers, body,
    /// errors), besides the executor doing the same.
    pub scrub: Vec<String>,
}

// A request holds a token: `{:?}` must not print it.
impl std::fmt::Debug for HttpRequest {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("HttpRequest")
            .field("method", &self.method)
            .field("origin", &project::origin_of(&self.url))
            .field("headers", &self.headers.iter().map(|(k, _)| k.as_str()).collect::<Vec<_>>())
            .field("body_bytes", &self.body.as_ref().map(Vec::len))
            .field("mode", &self.mode)
            .field("repeat", &self.repeat)
            .finish_non_exhaustive()
    }
}

/// Milliseconds of one response, as the host measured them.
#[derive(Debug, Clone, Copy, PartialEq, Default, Serialize)]
pub struct Timings {
    /// The name lookup (the first repeat only; the address is pinned after).
    pub dns_ms: f64,
    /// Send until the response headers arrive: on the first repeat this
    /// includes connect and TLS.
    pub ttfb_ms: f64,
    /// Headers until the body is read.
    pub download_ms: f64,
    pub total_ms: f64,
}

/// What came back. Headers and body are NOT redacted here.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct HttpResponse {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    /// At most [`MAX_RESPONSE_BODY`] bytes.
    pub body: Vec<u8>,
    /// The body was longer than the cap.
    pub truncated: bool,
    /// Bytes read (equals `body.len()` unless truncated).
    pub size: usize,
    /// The address the connection went to.
    pub remote_ip: Option<IpAddr>,
    pub timings: Timings,
}

/// One repeat's answer: a response, or why there is none.
pub type HttpSample = Result<HttpResponse, String>;

/// A planned direct request.
#[derive(Debug, Clone)]
pub struct Planned {
    pub request: HttpRequest,
    pub mode: Mode,
    /// The target is on a protected env.
    pub protected: bool,
    pub write: bool,
    pub override_header: Option<String>,
    /// The repeat after the writes rule.
    pub repeat: u32,
    pub notes: Vec<String>,
}

/// What a person is asked to confirm.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ConfirmNotice {
    pub method: String,
    /// Origin and path, never the query (it can carry a token).
    pub target: String,
    pub env: Option<String>,
    pub override_header: Option<String>,
    pub body_bytes: usize,
}

impl ConfirmNotice {
    /// The text of the native dialog.
    #[must_use]
    pub fn message(&self) -> String {
        let mut m = format!("Send {} {}", self.method, self.target);
        if let Some(e) = &self.env {
            let _ = write!(m, " on the protected env {e:?}");
        } else {
            m.push_str(" on a protected env");
        }
        m.push('?');
        if let Some(h) = &self.override_header {
            let _ = write!(m, "\n\nThe request carries {h}, which can turn it into another method.");
        }
        if self.body_bytes > 0 {
            let _ = write!(m, "\n\nBody: {} bytes.", self.body_bytes);
        }
        m.push_str("\n\nThis can change data on a server you marked protected. Only continue if you asked for it.");
        m
    }
}

// ── plan ─────────────────────────────────────────────────────────────────────

/// What a call asks for besides the request.
#[derive(Debug, Clone, Copy)]
pub struct PlanOpts {
    pub repeat: u32,
    pub repeat_writes: bool,
    pub insecure_tls: bool,
}

/// Check a resolved request and turn it into what the host sends.
///
/// `secrets` are the secret values in the request, to be scrubbed from the
/// answer.
///
/// # Errors
///
/// The first rule the request breaks. Nothing was resolved or sent.
pub fn plan(req: &ResolvedRequest, targets: &Targets, opts: PlanOpts, secrets: Vec<String>) -> Result<Planned, String> {
    if !(1..=MAX_REPEAT).contains(&opts.repeat) {
        return Err(format!("repeat must be 1 to {MAX_REPEAT}"));
    }
    let full = req.full_url()?;
    if full.len() > MAX_URL {
        return Err(format!("the URL is longer than {MAX_URL} bytes"));
    }
    let url = Url::parse(&full).map_err(|_| "the URL does not parse".to_owned())?;
    let mode = targets.mode(&url)?;
    if opts.insecure_tls && mode != Mode::Loopback {
        return Err("insecureTls is only allowed for loopback targets; a remote server's certificate is always verified".into());
    }
    let mut headers = req.headers.clone();
    check_headers(&headers)?;
    let method = req.method.trim().to_ascii_uppercase();
    let (body, content_type) = encode_body(&req.body)?;
    if body.is_some() && matches!(method.as_str(), "GET" | "HEAD") {
        return Err(format!("{method} cannot have a body"));
    }
    if let Some(ct) = content_type {
        headers.entry("content-type".to_owned()).or_insert(ct);
    }
    let write = is_write(&method, &headers, &req.query, &req.body);
    let protected = targets.is_protected(&url);
    // An unreadable config could hide a protected env: a write cannot go on.
    if write && !targets.complete() {
        return Err("refused: the .astral/config.json of a known project could not be read, so a protected env cannot be ruled out; only reads are sent until it is fixed".into());
    }
    let (repeat, notes) = cap_repeat(write, protected, opts.repeat, opts.repeat_writes);
    let wire_headers: Vec<(String, String)> = headers.into_iter().collect();
    Ok(Planned {
        override_header: override_header(&req.headers),
        request: HttpRequest { method, url, headers: wire_headers, body, mode, insecure_tls: opts.insecure_tls, repeat, scrub: secrets },
        mode,
        protected,
        write,
        repeat,
        notes,
    })
}

/// The repeat count after the writes rule, and a note when it was lowered.
#[must_use]
pub fn cap_repeat(write: bool, protected: bool, repeat: u32, repeat_writes: bool) -> (u32, Vec<String>) {
    if write && repeat > 1 {
        if protected {
            return (1, vec!["repeat capped at 1: writes are never repeated on a protected env".to_owned()]);
        }
        if !repeat_writes {
            return (1, vec!["repeat capped at 1: a write is repeated only with repeatWrites: true".to_owned()]);
        }
    }
    (repeat, Vec::new())
}

/// The dialog's content for a planned write on a protected env.
#[must_use]
pub fn notice(p: &Planned, env: Option<&str>) -> ConfirmNotice {
    let u = &p.request.url;
    ConfirmNotice {
        method: p.request.method.clone(),
        target: format!("{}{}", project::origin_of(u), u.path().chars().take(200).collect::<String>()),
        env: env.map(str::to_owned),
        override_header: p.override_header.clone(),
        body_bytes: p.request.body.as_ref().map_or(0, Vec::len),
    }
}

fn check_headers(h: &BTreeMap<String, String>) -> Result<(), String> {
    if h.len() > MAX_HEADERS {
        return Err(format!("at most {MAX_HEADERS} headers"));
    }
    for (k, v) in h {
        let n = k.to_ascii_lowercase();
        if FORBIDDEN_HEADERS.contains(&n.as_str()) || n.starts_with("proxy-") {
            return Err(format!("header {n} cannot be set: the transport owns it, and requests never send cookies"));
        }
        if v.len() > MAX_HEADER_VALUE || v.contains(['\r', '\n', '\0']) {
            return Err(format!("header {n}: a value is at most {MAX_HEADER_VALUE} bytes, on one line"));
        }
    }
    Ok(())
}

/// The body bytes and the content type to default to.
///
/// # Errors
///
/// Not serialisable, or over the 256 KB cap.
pub fn encode_body(b: &Body) -> Result<(Option<Vec<u8>>, Option<String>), String> {
    let (bytes, ct) = match b {
        Body::None => return Ok((None, None)),
        Body::Json { json } => (serde_json::to_vec(json).map_err(|e| format!("body is not JSON: {e}"))?, "application/json".to_owned()),
        Body::Text { text, content_type } => (text.clone().into_bytes(), content_type.clone().unwrap_or_else(|| "text/plain; charset=utf-8".to_owned())),
        Body::Form { form } => {
            let mut s = url::form_urlencoded::Serializer::new(String::new());
            for (k, v) in form {
                s.append_pair(k, v);
            }
            (s.finish().into_bytes(), "application/x-www-form-urlencoded".to_owned())
        }
    };
    if bytes.len() > MAX_REQUEST_BODY {
        return Err(format!("the request body is {} bytes; the most a request sends is {} KB", bytes.len(), MAX_REQUEST_BODY / 1024));
    }
    Ok((Some(bytes), Some(ct)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::project::parse_config;
    use crate::requests::model::Transport;

    fn targets(protected: bool) -> Targets {
        let cfg = parse_config(&format!(
            r#"{{ "envs": {{ "staging": {{ "baseUrl": "https://api.staging.example.test", "protected": {protected} }} }} }}"#
        ))
        .unwrap();
        Targets::new(vec![cfg], true)
    }

    fn req(method: &str, url: &str) -> ResolvedRequest {
        ResolvedRequest {
            method: method.into(),
            url: url.into(),
            query: BTreeMap::new(),
            headers: BTreeMap::new(),
            body: Body::None,
            transport: Transport::Direct,
        }
    }

    const OPTS: PlanOpts = PlanOpts { repeat: 1, repeat_writes: false, insecure_tls: false };

    fn err(r: &ResolvedRequest, t: &Targets) -> String {
        plan(r, t, OPTS, vec![]).unwrap_err()
    }

    #[test]
    fn loopback_and_known_origins_are_planned() {
        let t = targets(false);
        for u in ["http://127.0.0.1:4555/x", "http://localhost/x", "http://[::1]:9/x", "http://127.9.9.9/x", "http://app.localhost:3000/"] {
            assert_eq!(plan(&req("GET", u), &t, OPTS, vec![]).unwrap().mode, Mode::Loopback, "{u}");
        }
        assert_eq!(plan(&req("GET", "https://api.staging.example.test/v1"), &t, OPTS, vec![]).unwrap().mode, Mode::Known);
    }

    #[test]
    fn an_off_list_target_is_refused_before_anything_is_resolved() {
        let t = targets(false);
        for u in [
            "https://evil.example.com/x",
            "https://api.staging.example.test:8443/x",
            "http://api.staging.example.test/x",
            "https://sub.api.staging.example.test/x",
            "http://10.0.0.5/x",
            "http://192.168.1.1/",
            "https://api.staging.example.test@evil.test/x",
            "https://user:pw@api.staging.example.test/x",
            "ftp://127.0.0.1/x",
            "file:///etc/passwd",
        ] {
            assert!(plan(&req("GET", u), &t, OPTS, vec![]).is_err(), "{u}");
        }
        assert!(err(&req("GET", "https://evil.example.com/x"), &t).contains("not an allowed target"));
        assert!(err(&req("GET", "https://user:pw@api.staging.example.test/x"), &t).contains("user name"));
    }

    #[test]
    fn metadata_and_link_local_are_refused_even_when_an_env_names_them() {
        let cfg = parse_config(
            r#"{ "envs": {
              "a": { "baseUrl": "http://169.254.169.254" },
              "b": { "baseUrl": "http://metadata.google.internal" },
              "c": { "baseUrl": "http://[fd00:ec2::254]" },
              "d": { "baseUrl": "http://169.254.1.1" },
              "e": { "baseUrl": "http://[fe80::1]" } } }"#,
        )
        .unwrap();
        let t = Targets::new(vec![cfg], true);
        for u in ["http://169.254.169.254/latest/meta-data", "http://metadata.google.internal/computeMetadata/v1/", "http://[fd00:ec2::254]/", "http://169.254.1.1/", "http://[fe80::1]/", "http://[::ffff:169.254.169.254]/", "http://0.0.0.0/", "http://METADATA.GOOGLE.INTERNAL./"] {
            assert!(plan(&req("GET", u), &t, OPTS, vec![]).is_err(), "{u}");
        }
        assert!(err(&req("GET", "http://169.254.169.254/"), &t).contains("metadata"));
    }

    #[test]
    fn a_name_resolving_off_loopback_is_refused_in_loopback_mode() {
        let lo: IpAddr = "127.0.0.1".parse().unwrap();
        let lan: IpAddr = "10.1.2.3".parse().unwrap();
        let public: IpAddr = "93.184.216.34".parse().unwrap();
        assert!(check_addrs(Mode::Loopback, &[lo, "::1".parse().unwrap()]).is_ok());
        assert!(check_addrs(Mode::Loopback, &[lo, lan]).unwrap_err().contains("outside loopback"));
        assert!(check_addrs(Mode::Loopback, &[public]).is_err());
        assert!(check_addrs(Mode::Known, &[lan, public]).is_ok());
        assert!(check_addrs(Mode::Known, &[]).is_err());
        // Rebinding to the metadata address or link-local fails in either mode.
        for ip in ["169.254.169.254", "169.254.0.7", "fe80::1", "fd00:ec2::254", "::ffff:169.254.169.254", "0.0.0.0", "224.0.0.1"] {
            let ip: IpAddr = ip.parse().unwrap();
            assert!(check_addr(Mode::Known, ip).is_err(), "{ip}");
            assert!(check_addr(Mode::Loopback, ip).is_err(), "{ip}");
        }
        assert!(check_addr(Mode::Loopback, "::ffff:127.0.0.1".parse().unwrap()).is_ok());
    }

    #[test]
    fn protected_is_found_by_host_so_a_bare_url_cannot_dodge_it() {
        let t = targets(true);
        let p = plan(&req("GET", "https://api.staging.example.test/x"), &t, OPTS, vec![]).unwrap();
        assert!(p.protected && !p.write);
        assert!(!plan(&req("GET", "http://127.0.0.1:1/x"), &t, OPTS, vec![]).unwrap().protected);
        assert!(!plan(&req("POST", "http://127.0.0.1:1/x"), &targets(false), OPTS, vec![]).unwrap().protected);
    }

    #[test]
    fn writes_are_methods_and_override_headers() {
        let none = BTreeMap::new();
        assert!(!is_write("GET", &none, &none, &Body::None));
        assert!(!is_write("head", &none, &none, &Body::None));
        assert!(!is_write("OPTIONS", &none, &none, &Body::None));
        for m in ["POST", "PUT", "PATCH", "DELETE"] {
            assert!(is_write(m, &none, &none, &Body::None), "{m}");
        }
        for h in ["X-HTTP-Method-Override", "x-http-method", "X-Method-Override"] {
            let hs: BTreeMap<String, String> = [(h.to_owned(), "DELETE".to_owned())].into();
            assert!(is_write("GET", &hs, &none, &Body::None), "{h}");
            assert_eq!(override_header(&hs).as_deref(), Some(h));
        }
        let hs: BTreeMap<String, String> = [("x-http-method-override".to_owned(), "GET".to_owned())].into();
        assert!(!is_write("GET", &hs, &none, &Body::None));
        let q: BTreeMap<String, String> = [("_method".to_owned(), "PUT".to_owned())].into();
        assert!(is_write("GET", &none, &q, &Body::None));
        let form = Body::Form { form: [("_method".to_owned(), "delete".to_owned())].into() };
        assert!(is_write("GET", &none, &none, &form));
    }

    #[test]
    fn a_protected_write_is_flagged_for_confirmation_and_never_repeated() {
        let t = targets(true);
        let mut r = req("POST", "https://api.staging.example.test/orders");
        r.body = Body::Json { json: serde_json::json!({"a": 1}) };
        let o = PlanOpts { repeat: 5, repeat_writes: true, insecure_tls: false };
        let p = plan(&r, &t, o, vec![]).unwrap();
        assert!(p.protected && p.write);
        assert_eq!(p.repeat, 1);
        assert!(p.notes[0].contains("never repeated"));
        let n = notice(&p, Some("staging"));
        assert_eq!(n.target, "https://api.staging.example.test/orders");
        assert!(n.message().contains("protected env \"staging\""), "{}", n.message());
        // A method override makes a GET a write there.
        let mut g = req("GET", "https://api.staging.example.test/orders");
        g.headers.insert("x-method-override".into(), "DELETE".into());
        let p = plan(&g, &t, OPTS, vec![]).unwrap();
        assert!(p.write && p.protected);
        assert!(notice(&p, None).message().contains("x-method-override"));
    }

    #[test]
    fn repeats_are_1_to_50_and_writes_repeat_only_on_request() {
        let t = targets(false);
        let g = req("GET", "http://127.0.0.1:1/x");
        for n in [0, 51, 1000] {
            assert!(plan(&g, &t, PlanOpts { repeat: n, ..OPTS }, vec![]).is_err(), "{n}");
        }
        assert_eq!(plan(&g, &t, PlanOpts { repeat: 50, ..OPTS }, vec![]).unwrap().repeat, 50);
        let w = req("POST", "http://127.0.0.1:1/x");
        let p = plan(&w, &t, PlanOpts { repeat: 5, ..OPTS }, vec![]).unwrap();
        assert_eq!(p.repeat, 1);
        assert!(p.notes[0].contains("repeatWrites"));
        assert_eq!(plan(&w, &t, PlanOpts { repeat: 5, repeat_writes: true, insecure_tls: false }, vec![]).unwrap().repeat, 5);
    }

    #[test]
    fn an_unreadable_config_blocks_writes_but_not_reads() {
        let t = Targets::new(vec![], false);
        assert!(plan(&req("GET", "http://127.0.0.1:1/x"), &t, OPTS, vec![]).is_ok());
        assert!(err(&req("POST", "http://127.0.0.1:1/x"), &t).contains("could not be read"));
    }

    #[test]
    fn insecure_tls_is_loopback_only() {
        let t = targets(false);
        let o = PlanOpts { insecure_tls: true, ..OPTS };
        assert!(plan(&req("GET", "https://localhost:8443/x"), &t, o, vec![]).unwrap().request.insecure_tls);
        assert!(plan(&req("GET", "https://api.staging.example.test/x"), &t, o, vec![]).unwrap_err().contains("loopback"));
    }

    #[test]
    fn headers_and_bodies_are_checked() {
        let t = targets(false);
        for h in ["cookie", "Host", "content-length", "proxy-authorization", "transfer-encoding"] {
            let mut r = req("GET", "http://127.0.0.1:1/x");
            r.headers.insert(h.into(), "x".into());
            assert!(err(&r, &t).contains("cannot be set"), "{h}");
        }
        // Authorization is the point of the direct transport.
        let mut r = req("GET", "http://127.0.0.1:1/x");
        r.headers.insert("authorization".into(), "Bearer abc".into());
        assert!(plan(&r, &t, OPTS, vec![]).is_ok());
        let mut r = req("GET", "http://127.0.0.1:1/x");
        r.body = Body::Text { text: "x".into(), content_type: None };
        assert!(err(&r, &t).contains("cannot have a body"));
        let mut r = req("POST", "http://127.0.0.1:1/x");
        r.body = Body::Text { text: "x".repeat(MAX_REQUEST_BODY + 1), content_type: None };
        assert!(err(&r, &t).contains("the most a request sends"));
        r.body = Body::Json { json: serde_json::json!({"k": "v"}) };
        let p = plan(&r, &t, OPTS, vec![]).unwrap();
        assert!(p.request.headers.iter().any(|(k, v)| k == "content-type" && v == "application/json"));
        assert_eq!(p.request.body.as_deref(), Some(br#"{"k":"v"}"#.as_slice()));
        r.body = Body::Form { form: [("a b".to_owned(), "c&d".to_owned())].into() };
        assert_eq!(plan(&r, &t, OPTS, vec![]).unwrap().request.body.as_deref(), Some(b"a+b=c%26d".as_slice()));
    }

    #[test]
    fn debug_of_a_request_never_prints_a_header_value_or_the_secrets() {
        let t = targets(false);
        let mut r = req("GET", "http://127.0.0.1:1/x");
        let fake = "fake-token-value-123456";
        r.headers.insert("authorization".into(), format!("Bearer {fake}"));
        let p = plan(&r, &t, OPTS, vec![fake.to_owned()]).unwrap();
        assert!(!format!("{:?}", p.request).contains(fake));
    }
}
