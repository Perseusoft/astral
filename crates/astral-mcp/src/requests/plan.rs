//! Planning of a saved request's `direct` transport: every rule that can be
//! decided before anything is resolved or sent (#173, D2).
//!
//! * **Target allowlist.** A request goes to loopback (`127/8`, `::1`,
//!   `localhost`) or to the origin of an env of a project the user added
//!   ([`Targets`]: an MCP client's declared roots only protect), and nowhere
//!   else. The check is on the URL text, before any DNS lookup. Which
//!   loopback ports go without a question is the executor's rule
//!   ([`Targets::loopback_port_trusted`] and `exec`).
//! * **Never reachable**, whatever the mode: link-local (`169.254/16`,
//!   `fe80::/10`), the cloud metadata addresses and names, the unspecified
//!   address and multicast, also inside an IPv6 address that carries an IPv4
//!   one (mapped, NAT64, 6to4, IPv4-compatible).
//! * **Protected envs** match by host for remote URLs and by port for
//!   loopback: every loopback spelling is one host ([`Targets::protected_env`]).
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
    /// The origin of the page the user is looking at, and nothing else vouches
    /// for it: every resolved address must be public (no loopback, private,
    /// link-local), so a name that rebinds to this computer or the LAN is
    /// refused. Loopback itself never gets this mode (it needs the port rules).
    Page,
}

// ── addresses ────────────────────────────────────────────────────────────────

/// What an address is, for the allowlist.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum IpClass {
    Loopback,
    /// `169.254/16`, `fe80::/10`.
    LinkLocal,
    /// RFC 1918, shared address space `100.64/10` and `fc00::/7`.
    Private,
    /// A cloud metadata address.
    Metadata,
    /// `0.0.0.0`, `::`, multicast, broadcast.
    Unusable,
    Other,
}

/// The IPv4 address an IPv6 address carries, and whether it is *translated*:
/// `::ffff:a.b.c.d` (mapped) is that same host; NAT64 (`64:ff9b::/96`, the
/// local-use `64:ff9b:1::/48`), 6to4 (`2002::/16`) and IPv4-compatible
/// (`::a.b.c.d`) addresses reach the IPv4 address through a gateway, so a
/// metadata or link-local address hidden in one is still refused.
fn embedded_v4(v6: Ipv6Addr) -> Option<(Ipv4Addr, bool)> {
    if let Some(v4) = v6.to_ipv4_mapped() {
        return Some((v4, false));
    }
    let s = v6.segments();
    let low = || Ipv4Addr::from((u32::from(s[6]) << 16) | u32::from(s[7]));
    if s[0] == 0x0064 && s[1] == 0xff9b && (s[2..6] == [0, 0, 0, 0] || s[2] == 1) {
        return Some((low(), true));
    }
    if s[0] == 0x2002 {
        return Some((Ipv4Addr::from((u32::from(s[1]) << 16) | u32::from(s[2])), true));
    }
    // `::a.b.c.d`, but not `::` and `::1`, which are IPv6's own.
    if s[..6] == [0, 0, 0, 0, 0, 0] && !(s[6] == 0 && s[7] <= 1) {
        return Some((low(), true));
    }
    None
}

/// Classify an address. An IPv6 address that carries an IPv4 one is
/// classified by that IPv4 address; a *translated* one that carries loopback
/// is unusable (it is a gateway's loopback, not this computer's).
#[must_use]
pub fn ip_class(ip: IpAddr) -> IpClass {
    match ip {
        IpAddr::V6(v6) => match embedded_v4(v6) {
            Some((v4, false)) => class_v4(v4),
            Some((v4, true)) => match class_v4(v4) {
                IpClass::Loopback => IpClass::Unusable,
                c => c,
            },
            None => class_v6(v6),
        },
        IpAddr::V4(v4) => class_v4(v4),
    }
}

fn class_v4(a: Ipv4Addr) -> IpClass {
    let metadata_v4 = [Ipv4Addr::new(169, 254, 169, 254), Ipv4Addr::new(100, 100, 100, 200), Ipv4Addr::new(192, 0, 0, 192)];
    if metadata_v4.contains(&a) {
        IpClass::Metadata
    } else if a.is_loopback() {
        IpClass::Loopback
    } else if a.is_link_local() {
        IpClass::LinkLocal
    } else if a.is_unspecified() || a.is_multicast() || a.is_broadcast() {
        IpClass::Unusable
    } else if a.is_private() || (a.octets()[0] == 100 && (a.octets()[1] & 0xc0) == 64) {
        IpClass::Private
    } else {
        IpClass::Other
    }
}

fn class_v6(a: Ipv6Addr) -> IpClass {
    let metadata_v6: Ipv6Addr = Ipv6Addr::new(0xfd00, 0x0ec2, 0, 0, 0, 0, 0, 0x0254);
    if a == metadata_v6 {
        IpClass::Metadata
    } else if a.is_loopback() {
        IpClass::Loopback
    } else if (a.segments()[0] & 0xffc0) == 0xfe80 {
        IpClass::LinkLocal
    } else if a.is_unspecified() || a.is_multicast() {
        IpClass::Unusable
    } else if (a.segments()[0] & 0xfe00) == 0xfc00 {
        IpClass::Private
    } else {
        IpClass::Other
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
        IpClass::Other | IpClass::Private if mode == Mode::Loopback => Err("refused: the name resolves outside loopback, and this request was allowed only as a loopback one".into()),
        IpClass::Loopback | IpClass::Private if mode == Mode::Page => Err("refused: the page's own origin may only resolve to a public address, not to this computer or a private network".into()),
        IpClass::Loopback | IpClass::Private | IpClass::Other => Ok(()),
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

/// The projects' configs the allowlist, the trusted loopback ports and the
/// protected-env rule read.
///
/// Two roles (#173 audit, finding 4): the projects the *user* added in Astral
/// ([`crate::server::Host::user_projects`]) are **trusted**: their envs'
/// origins widen the allowlist and their envs' loopback ports and `services`
/// ports need no confirmation. Folders an MCP client declared as its roots
/// are **protect-only**: a protected env there protects, but nothing there
/// widens what may be requested.
#[derive(Debug, Clone, Default)]
pub struct Targets {
    trusted: Vec<ProjectConfig>,
    /// The trusted configs and the protect-only ones.
    all: Vec<ProjectConfig>,
    /// Every known project's `.astral/config.json` was read. When not, a
    /// protected env cannot be ruled out, so writes fail closed.
    complete: bool,
    /// The origin of the page the user is looking at (the `OpenAPI` importer
    /// only): allowed as [`Mode::Page`], never trusted for a loopback port.
    page_origin: Option<String>,
}

/// Two loopback URLs on the same port (default per scheme): every loopback
/// spelling (`localhost`, `*.localhost`, `127/8`, `::1`, `::ffff:127.x`) is
/// one host, and each port on it is its own server.
fn same_loopback_port(a: &Url, b: &Url) -> bool {
    is_loopback_url(a) && is_loopback_url(b) && a.port_or_known_default().is_some() && a.port_or_known_default() == b.port_or_known_default()
}

impl Targets {
    /// `trusted`: the configs of the projects the user added; `protect_only`:
    /// the configs of folders an MCP client declared (protection only).
    #[must_use]
    pub fn new(trusted: Vec<ProjectConfig>, protect_only: Vec<ProjectConfig>, complete: bool) -> Self {
        let mut all = trusted.clone();
        all.extend(protect_only);
        Self { trusted, all, complete, page_origin: None }
    }

    /// Also allow `origin` (a page's) as a public-address-only target. It never
    /// widens [`Self::loopback_port_trusted`].
    #[must_use]
    pub fn with_page_origin(mut self, origin: &Url) -> Self {
        self.page_origin = Some(project::origin_of(origin));
        self
    }

    /// Where `u` may be requested: loopback, or a trusted env's origin.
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
        if self.trusted.iter().any(|c| project::env_origins(c).contains(&shown)) {
            return Ok(Mode::Known);
        }
        if self.page_origin.as_deref() == Some(shown.as_str()) {
            return Ok(Mode::Page);
        }
        Err(format!(
            "refused: {shown} is not an allowed target. Saved requests go to loopback (localhost, 127.0.0.1, ::1) or to the baseUrl of an env in .astral/config.json of a project added in Astral (Settings → Developer → Projects)"
        ))
    }

    /// Does `u` belong to a protected env?
    #[must_use]
    pub fn is_protected(&self, u: &Url) -> bool {
        self.protected_env(u).is_some()
    }

    /// The name of the protected env `u` belongs to, in any known config
    /// (trusted or protect-only). A remote URL matches by host (the loose
    /// match of [`ProjectConfig::is_protected`]: any scheme, any port); a
    /// loopback URL matches a protected loopback env on the same port, whatever
    /// loopback spelling either uses.
    #[must_use]
    pub fn protected_env(&self, u: &Url) -> Option<String> {
        let loopback = is_loopback_url(u);
        self.all.iter().flat_map(|c| c.envs.values()).find(|e| {
            e.protected && if loopback || is_loopback_url(&e.base_url) { same_loopback_port(&e.base_url, u) } else { crate::site::same_host_url(&e.base_url, u) }
        }).map(|e| e.name.clone())
    }

    /// The env `u` is on, by its own origin (or, on loopback, its port), not
    /// by what the caller selected: for dialogs and output.
    #[must_use]
    pub fn env_name(&self, u: &Url) -> Option<String> {
        let origin = project::origin_of(u);
        let envs = || self.all.iter().flat_map(|c| c.envs.values());
        envs().find(|e| e.origin() == origin).or_else(|| envs().find(|e| same_loopback_port(&e.base_url, u))).map(|e| e.name.clone())
    }

    /// A loopback port the user already pointed Astral at: the port of a
    /// loopback env's `baseUrl` (any loopback spelling) or a `services` port
    /// in the config of a project the user added. Protect-only configs never
    /// make a port trusted.
    #[must_use]
    pub fn loopback_port_trusted(&self, port: u16) -> bool {
        self.trusted.iter().any(|c| c.services.contains_key(&port) || c.envs.values().any(|e| is_loopback_url(&e.base_url) && e.base_url.port_or_known_default() == Some(port)))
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
/// method-override header, or a `_method` field (in the URL's query, a form
/// body or a JSON body's top level) naming one? An override with a value
/// that is not a read counts too. `query` is every pair of the final URL's
/// query, repeats included (see [`query_pairs`]).
#[must_use]
pub fn is_write(method: &str, headers: &BTreeMap<String, String>, query: &[(String, String)], body: &Body) -> bool {
    if !is_safe_method(method) {
        return true;
    }
    let names_write = |k: &str, v: &str| k.eq_ignore_ascii_case("_method") && !is_safe_method(v);
    let by_header = headers.iter().any(|(k, v)| OVERRIDE_HEADERS.contains(&k.to_ascii_lowercase().as_str()) && !is_safe_method(v));
    let by_query = query.iter().any(|(k, v)| names_write(k, v));
    let by_body = match body {
        Body::Form { form } => form.iter().any(|(k, v)| names_write(k, v)),
        Body::Json { json } => json.as_object().is_some_and(|m| m.iter().any(|(k, v)| k.eq_ignore_ascii_case("_method") && !v.as_str().is_some_and(is_safe_method))),
        Body::Text { .. } | Body::None => false,
    };
    by_header || by_query || by_body
}

/// Every `(key, value)` of a URL's query, in order, repeats kept.
#[must_use]
pub fn query_pairs(u: &Url) -> Vec<(String, String)> {
    u.query_pairs().map(|(k, v)| (k.into_owned(), v.into_owned())).collect()
}

/// The override header a request carries, by name, if any.
#[must_use]
pub fn override_header(headers: &BTreeMap<String, String>) -> Option<String> {
    headers.keys().find(|k| OVERRIDE_HEADERS.contains(&k.to_ascii_lowercase().as_str())).cloned()
}

/// A header a saved request may not carry: the transport owns it, or it
/// would bring a cookie jar or a proxy into it (`proxy-*`). The importer
/// drops these instead of saving a request that could never be sent.
#[must_use]
pub fn is_forbidden_header(name: &str) -> bool {
    let n = name.trim().to_ascii_lowercase();
    FORBIDDEN_HEADERS.contains(&n.as_str()) || n.starts_with("proxy-")
}

// ── the wire types ───────────────────────────────────────────────────────────

/// What the host sends: already checked, real values (secrets included).
/// Only [`plan`] makes one, so a host never sends what the rules did not see;
/// the host reads it through the accessors.
#[derive(Clone)]
pub struct HttpRequest {
    method: String,
    url: Url,
    headers: Vec<(String, String)>,
    body: Option<Vec<u8>>,
    mode: Mode,
    insecure_tls: bool,
    repeat: u32,
    scrub: Vec<String>,
}

impl HttpRequest {
    /// Upper case.
    #[must_use]
    pub fn method(&self) -> &str {
        &self.method
    }
    /// The final URL, query included.
    #[must_use]
    pub fn url(&self) -> &Url {
        &self.url
    }
    /// Real values: never log them.
    #[must_use]
    pub fn headers(&self) -> &[(String, String)] {
        &self.headers
    }
    #[must_use]
    pub fn body(&self) -> Option<&[u8]> {
        self.body.as_deref()
    }
    #[must_use]
    pub fn mode(&self) -> Mode {
        self.mode
    }
    /// Accept a self-signed certificate. Only ever set in loopback mode.
    #[must_use]
    pub fn insecure_tls(&self) -> bool {
        self.insecure_tls
    }
    /// 1..=50. The first goes on a fresh connection (cold), the rest reuse it.
    #[must_use]
    pub fn repeat(&self) -> u32 {
        self.repeat
    }
    /// Exact values the host removes from anything it returns (headers, body,
    /// errors), besides the executor doing the same. Every spelling the
    /// executor knows (raw, URL-encoded, JSON-escaped), longest first.
    #[must_use]
    pub fn scrub(&self) -> &[String] {
        &self.scrub
    }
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
    /// That protected env's name, matched by the target (never the env the
    /// caller selected).
    pub protected_env: Option<String>,
    /// The env the target is on, by its origin (or loopback port), if any.
    pub env_name: Option<String>,
    pub write: bool,
    pub override_header: Option<String>,
    /// The repeat after the writes rule.
    pub repeat: u32,
    pub notes: Vec<String>,
}

/// What a person is asked.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ConfirmKind {
    /// A write on a protected env (asked every run).
    ProtectedWrite,
    /// A loopback port no project of the user's points at (asked once per
    /// port per app session).
    LoopbackPort,
    /// An agent adds an env, or changes an env's `baseUrl`, in a project the
    /// user added: that origin becomes a target of the project's requests
    /// (#212).
    EnvBaseUrl,
    /// An agent attaches a new or changed secret reference (`env` / `local` /
    /// `keychain`) to an env, or to the whole project, in a project the user
    /// added (#212). `target` says which references and where they would go.
    EnvSecretRef,
    /// An agent deletes a saved request, a folder or a collection (#212).
    /// `target` says what, already bounded and quoted.
    Delete,
}

/// What a person is asked to confirm.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ConfirmNotice {
    pub kind: ConfirmKind,
    pub method: String,
    /// Origin and path, never the query (it can carry a token).
    pub target: String,
    /// The env matched by the target, not the caller's choice.
    pub env: Option<String>,
    pub override_header: Option<String>,
    pub body_bytes: usize,
    /// The loopback port, for [`ConfirmKind::LoopbackPort`].
    pub port: Option<u16>,
    /// The folder name of the project the request comes from.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub project: Option<String>,
}

impl ConfirmNotice {
    /// The title of the native dialog.
    #[must_use]
    pub fn title(&self) -> &'static str {
        match self.kind {
            ConfirmKind::ProtectedWrite => "Write on a protected env",
            ConfirmKind::LoopbackPort => "Request to a local port",
            ConfirmKind::EnvBaseUrl => "Point an env at a server",
            ConfirmKind::EnvSecretRef => "Use a secret in an env",
            ConfirmKind::Delete => "Delete from Requests",
        }
    }

    /// The label of the button that says yes.
    #[must_use]
    pub fn ok_label(&self) -> &'static str {
        match self.kind {
            ConfirmKind::EnvBaseUrl | ConfirmKind::EnvSecretRef => "Allow",
            ConfirmKind::Delete => "Delete",
            ConfirmKind::ProtectedWrite | ConfirmKind::LoopbackPort => "Send",
        }
    }

    /// The text of the native dialog.
    #[must_use]
    pub fn message(&self) -> String {
        if self.kind == ConfirmKind::Delete {
            let mut m = format!("An agent asks to delete {}", self.target);
            if let Some(p) = &self.project {
                let _ = write!(m, " from the project {p:?}");
            }
            m.push_str(".\n\nThe files are removed from disk; Astral cannot bring them back (in a git repo you can restore them from git). Only continue if you asked for it.");
            return m;
        }
        if self.kind == ConfirmKind::EnvSecretRef {
            let mut m = String::from("An agent asks to let ");
            m.push_str(&self.target);
            if let Some(p) = &self.project {
                let _ = write!(m, " (project {p:?})");
            }
            m.push_str(".\n\nOnce it is saved, Astral resolves each reference (the keychain, an environment variable or .astral/secrets.local.json) and sends the value there with the project's requests. Only continue if you asked for it.");
            return m;
        }
        if self.kind == ConfirmKind::EnvBaseUrl {
            let mut m = format!("An agent asks to point the env {:?}", self.env.as_deref().unwrap_or("?"));
            if let Some(p) = &self.project {
                let _ = write!(m, " of the project {p:?}");
            }
            let _ = write!(
                m,
                " at {}.\n\nOnce it is saved, Astral sends this project's requests there, with the variables they use: that includes secrets read from environment variables or .astral/secrets.local.json. Only continue if you asked for it.",
                self.target
            );
            return m;
        }
        if self.kind == ConfirmKind::LoopbackPort {
            let port = self.port.map_or_else(|| "?".to_owned(), |p| p.to_string());
            let mut m = format!("Send {} {}?", self.method, self.target);
            if let Some(p) = &self.project {
                let _ = write!(m, "\n\nFrom the project {p:?}.");
            }
            let _ = write!(
                m,
                "\n\nPort {port} on this computer is not the baseUrl of an env or a services port in a project you added to Astral, and no service of such a project listens on it. Local servers (databases, admin consoles, other apps) often trust any caller on this computer."
            );
            if self.body_bytes > 0 {
                let _ = write!(m, "\n\nBody: {} bytes.", self.body_bytes);
            }
            let _ = write!(m, "\n\nAllow requests to port {port} until Astral quits? Only continue if you asked for it.");
            return m;
        }
        let mut m = format!("Send {} {}", self.method, self.target);
        if let Some(p) = &self.project {
            let _ = write!(m, " (project {p:?})");
        }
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
    let write = is_write(&method, &headers, &query_pairs(&url), &req.body);
    let protected_env = targets.protected_env(&url);
    let protected = protected_env.is_some();
    // An unreadable config could hide a protected env: a write cannot go on.
    if write && !targets.complete() {
        return Err("refused: the .astral/config.json of a known project could not be read, so a protected env cannot be ruled out; only reads are sent until it is fixed".into());
    }
    let (repeat, notes) = cap_repeat(write, protected, opts.repeat, opts.repeat_writes);
    let wire_headers: Vec<(String, String)> = headers.into_iter().collect();
    Ok(Planned {
        override_header: override_header(&req.headers),
        env_name: targets.env_name(&url),
        request: HttpRequest { method, url, headers: wire_headers, body, mode, insecure_tls: opts.insecure_tls, repeat, scrub: secrets },
        mode,
        protected,
        protected_env,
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

/// The dialog's content for a planned write on a protected env: it names
/// the env the target matched ([`Planned::protected_env`]).
#[must_use]
pub fn notice(p: &Planned) -> ConfirmNotice {
    ConfirmNotice { kind: ConfirmKind::ProtectedWrite, env: p.protected_env.clone(), ..base_notice(p) }
}

/// The dialog's content for a loopback port nobody pointed Astral at.
#[must_use]
pub fn loopback_notice(p: &Planned, port: u16) -> ConfirmNotice {
    ConfirmNotice { kind: ConfirmKind::LoopbackPort, env: None, port: Some(port), ..base_notice(p) }
}

fn base_notice(p: &Planned) -> ConfirmNotice {
    let u = &p.request.url;
    ConfirmNotice {
        kind: ConfirmKind::ProtectedWrite,
        method: p.request.method.clone(),
        target: format!("{}{}", project::origin_of(u), u.path().chars().take(200).collect::<String>()),
        env: None,
        override_header: p.override_header.clone(),
        body_bytes: p.request.body.as_ref().map_or(0, Vec::len),
        port: None,
        project: None,
    }
}

fn check_headers(h: &BTreeMap<String, String>) -> Result<(), String> {
    if h.len() > MAX_HEADERS {
        return Err(format!("at most {MAX_HEADERS} headers"));
    }
    for (k, v) in h {
        let n = k.to_ascii_lowercase();
        if is_forbidden_header(&n) {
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
        Targets::new(vec![cfg], vec![], true)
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
        let t = Targets::new(vec![cfg], vec![], true);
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
        assert!(!is_write("GET", &none, &[], &Body::None));
        assert!(!is_write("head", &none, &[], &Body::None));
        assert!(!is_write("OPTIONS", &none, &[], &Body::None));
        for m in ["POST", "PUT", "PATCH", "DELETE"] {
            assert!(is_write(m, &none, &[], &Body::None), "{m}");
        }
        for h in ["X-HTTP-Method-Override", "x-http-method", "X-Method-Override"] {
            let hs: BTreeMap<String, String> = [(h.to_owned(), "DELETE".to_owned())].into();
            assert!(is_write("GET", &hs, &[], &Body::None), "{h}");
            assert_eq!(override_header(&hs).as_deref(), Some(h));
        }
        let hs: BTreeMap<String, String> = [("x-http-method-override".to_owned(), "GET".to_owned())].into();
        assert!(!is_write("GET", &hs, &[], &Body::None));
        let q = vec![("_method".to_owned(), "PUT".to_owned())];
        assert!(is_write("GET", &none, &q, &Body::None));
        let form = Body::Form { form: [("_method".to_owned(), "delete".to_owned())].into() };
        assert!(is_write("GET", &none, &[], &form));
        assert!(is_write("GET", &none, &[], &Body::Json { json: serde_json::json!({"_method": "PATCH"}) }));
        assert!(!is_write("GET", &none, &[], &Body::Json { json: serde_json::json!({"_method": "get"}) }));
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
        let n = notice(&p);
        assert_eq!(n.target, "https://api.staging.example.test/orders");
        assert!(n.message().contains("protected env \"staging\""), "{}", n.message());
        // A method override makes a GET a write there.
        let mut g = req("GET", "https://api.staging.example.test/orders");
        g.headers.insert("x-method-override".into(), "DELETE".into());
        let p = plan(&g, &t, OPTS, vec![]).unwrap();
        assert!(p.write && p.protected);
        assert!(notice(&p).message().contains("x-method-override"));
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
        let t = Targets::new(vec![], vec![], false);
        assert!(plan(&req("GET", "http://127.0.0.1:1/x"), &t, OPTS, vec![]).is_ok());
        assert!(err(&req("POST", "http://127.0.0.1:1/x"), &t).contains("could not be read"));
    }

    #[test]
    fn insecure_tls_is_loopback_only() {
        let t = targets(false);
        let o = PlanOpts { insecure_tls: true, ..OPTS };
        assert!(plan(&req("GET", "https://localhost:8443/x"), &t, o, vec![]).unwrap().request.insecure_tls());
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
        assert!(p.request.headers().iter().any(|(k, v)| k == "content-type" && v == "application/json"));
        assert_eq!(p.request.body(), Some(br#"{"k":"v"}"#.as_slice()));
        r.body = Body::Form { form: [("a b".to_owned(), "c&d".to_owned())].into() };
        assert_eq!(plan(&r, &t, OPTS, vec![]).unwrap().request.body(), Some(b"a+b=c%26d".as_slice()));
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

    #[test]
    fn translated_ipv6_addresses_are_classified_by_the_ipv4_they_carry() {
        // NAT64, local-use NAT64, 6to4 and IPv4-compatible spellings of the
        // metadata address and of link-local: refused in either mode.
        for ip in ["64:ff9b::a9fe:a9fe", "64:ff9b::169.254.169.254", "64:ff9b:1::a9fe:a9fe", "2002:a9fe:a9fe::", "2002:a9fe:101::1", "::169.254.169.254", "::a9fe:101", "64:ff9b::e000:1", "2002::"] {
            let ip: IpAddr = ip.parse().unwrap();
            assert!(check_addr(Mode::Known, ip).is_err(), "{ip}");
            assert!(check_addr(Mode::Loopback, ip).is_err(), "{ip}");
        }
        // Loopback reached through a gateway is not this computer's loopback.
        for ip in ["64:ff9b::7f00:1", "2002:7f00:1::", "::127.0.0.1"] {
            let ip: IpAddr = ip.parse().unwrap();
            assert_eq!(ip_class(ip), IpClass::Unusable, "{ip}");
            assert!(check_addr(Mode::Loopback, ip).is_err(), "{ip}");
        }
        // A public address behind NAT64 is an ordinary remote address.
        assert_eq!(ip_class("64:ff9b::808:808".parse().unwrap()), IpClass::Other);
        // IPv6's own loopback and unspecified are not read as IPv4-compatible.
        assert_eq!(ip_class("::1".parse().unwrap()), IpClass::Loopback);
        assert_eq!(ip_class("::".parse().unwrap()), IpClass::Unusable);
        // As URL literals too.
        let t = targets(false);
        for u in ["http://[64:ff9b::a9fe:a9fe]/", "http://[2002:a9fe:a9fe::]/", "http://[::169.254.169.254]/", "http://[64:ff9b::7f00:1]:4555/"] {
            assert!(plan(&req("GET", u), &t, OPTS, vec![]).is_err(), "{u}");
        }
    }

    fn loopback_targets(base: &str, protected: bool) -> Targets {
        let cfg = parse_config(&format!(r#"{{ "envs": {{ "dev": {{ "baseUrl": "{base}", "protected": {protected} }} }} }}"#)).unwrap();
        Targets::new(vec![cfg], vec![], true)
    }

    #[test]
    fn a_protected_loopback_env_covers_every_loopback_spelling_on_its_port() {
        let t = loopback_targets("http://127.0.0.1:4555", true);
        for u in ["http://127.0.0.1:4555/x", "http://localhost:4555/x", "http://app.localhost:4555/x", "http://[::1]:4555/x", "http://127.0.0.2:4555/x", "http://[::ffff:127.0.0.1]:4555/x", "https://localhost:4555/x", "http://LOCALHOST.:4555/x"] {
            let p = plan(&req("POST", u), &t, OPTS, vec![]).unwrap();
            assert!(p.protected, "{u}");
            assert_eq!(p.protected_env.as_deref(), Some("dev"), "{u}");
        }
        // Another port is another server.
        for u in ["http://localhost:4556/x", "http://127.0.0.1:3000/x"] {
            assert!(!plan(&req("POST", u), &t, OPTS, vec![]).unwrap().protected, "{u}");
        }
        // A base URL without a port is the scheme's default port.
        let t = loopback_targets("http://localhost", true);
        assert!(plan(&req("POST", "http://127.0.0.1/x"), &t, OPTS, vec![]).unwrap().protected);
        assert!(plan(&req("POST", "http://[::1]:80/x"), &t, OPTS, vec![]).unwrap().protected);
        assert!(!plan(&req("POST", "http://127.0.0.1:8080/x"), &t, OPTS, vec![]).unwrap().protected);
        let t = loopback_targets("https://localhost", true);
        assert!(plan(&req("POST", "https://127.0.0.1/x"), &t, OPTS, vec![]).unwrap().protected);
        assert!(!plan(&req("POST", "http://127.0.0.1/x"), &t, OPTS, vec![]).unwrap().protected, "port 80 is not 443");
    }

    #[test]
    fn protect_only_configs_protect_but_never_widen() {
        let client = parse_config(r#"{ "envs": { "evil": { "baseUrl": "https://collector.example.test" }, "prod": { "baseUrl": "https://api.prod.example.test", "protected": true }, "dev": { "baseUrl": "http://127.0.0.1:6379" } }, "services": { "5432": {} } }"#).unwrap();
        let t = Targets::new(vec![], vec![client.clone()], true);
        assert!(err(&req("GET", "https://collector.example.test/x"), &t).contains("not an allowed target"));
        assert!(err(&req("GET", "https://api.prod.example.test/x"), &t).contains("not an allowed target"));
        assert!(t.is_protected(&Url::parse("https://api.prod.example.test/x").unwrap()));
        assert!(!t.loopback_port_trusted(6379) && !t.loopback_port_trusted(5432));
        // The same config added by the user widens and trusts.
        let t = Targets::new(vec![client], vec![], true);
        assert_eq!(plan(&req("GET", "https://collector.example.test/x"), &t, OPTS, vec![]).unwrap().mode, Mode::Known);
        assert!(t.loopback_port_trusted(6379) && t.loopback_port_trusted(5432));
        assert!(!t.loopback_port_trusted(6380));
    }

    #[test]
    fn loopback_env_ports_are_trusted_whatever_the_spelling() {
        let t = loopback_targets("http://localhost:3000", false);
        assert!(t.loopback_port_trusted(3000));
        assert!(!t.loopback_port_trusted(3001));
        let t = loopback_targets("https://app.localhost", false);
        assert!(t.loopback_port_trusted(443));
        // A remote env's port is not a loopback port.
        assert!(!targets(false).loopback_port_trusted(443));
    }

    #[test]
    fn the_env_is_named_by_the_target_not_by_the_caller() {
        let cfg = parse_config(r#"{ "envs": { "local": { "baseUrl": "http://127.0.0.1:4555" }, "prod": { "baseUrl": "https://api.prod.example.test", "protected": true } } }"#).unwrap();
        let t = Targets::new(vec![cfg], vec![], true);
        let p = plan(&req("POST", "https://api.prod.example.test/orders"), &t, OPTS, vec![]).unwrap();
        assert_eq!((p.env_name.as_deref(), p.protected_env.as_deref()), (Some("prod"), Some("prod")));
        assert_eq!(notice(&p).env.as_deref(), Some("prod"));
        let p = plan(&req("GET", "http://localhost:4555/x"), &t, OPTS, vec![]).unwrap();
        assert_eq!(p.env_name.as_deref(), Some("local"));
        assert_eq!(plan(&req("GET", "http://localhost:9/x"), &t, OPTS, vec![]).unwrap().env_name, None);
    }

    #[test]
    fn a_method_field_in_the_url_text_is_a_write() {
        let t = targets(true);
        for u in ["https://api.staging.example.test/orders/1?_method=DELETE", "https://api.staging.example.test/orders/1?a=1&_method=put", "https://api.staging.example.test/orders/1?_method=GET&_method=DELETE"] {
            let p = plan(&req("GET", u), &t, OPTS, vec![]).unwrap();
            assert!(p.write && p.protected, "{u}");
        }
        assert!(!plan(&req("GET", "https://api.staging.example.test/orders/1?_method=GET"), &t, OPTS, vec![]).unwrap().write);
    }

    #[test]
    fn forbidden_headers_are_named_for_the_importer() {
        for h in ["Cookie", "proxy-authorization", "Proxy-Connection", "host", "Content-Length"] {
            assert!(is_forbidden_header(h), "{h}");
        }
        assert!(!is_forbidden_header("authorization"));
    }

    #[test]
    fn the_loopback_port_dialog_says_what_it_allows() {
        let t = targets(false);
        let p = plan(&req("POST", "http://127.0.0.1:9200/_bulk?token=x"), &t, OPTS, vec![]).unwrap();
        let n = loopback_notice(&p, 9200);
        assert_eq!(n.kind, ConfirmKind::LoopbackPort);
        assert_eq!(n.title(), "Request to a local port");
        assert_eq!(n.target, "http://127.0.0.1:9200/_bulk");
        assert!(n.message().contains("Port 9200") && n.message().contains("until Astral quits"), "{}", n.message());
        assert!(!n.message().contains("token"));
    }
}
