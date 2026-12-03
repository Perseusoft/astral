//! Running a saved request (#173, D2): variables, secrets, the safety rules,
//! the protected-env confirmation, the transport, repeats and assertions.
//!
//! The network is the host's: `direct` goes through [`Host::http_request`]
//! (Rust, pinned DNS, no cookies, no redirects), `tab` through
//! [`Host::page_fetch`] and `pagefetch::plan`/`finish`, unchanged. This module
//! decides what may be sent and turns what came back into a [`RunOutcome`]
//! that is safe to show: secrets are masked in the request and scrubbed, as
//! literals, from everything that is returned (headers, body, errors, the
//! assertion details).
//!
//! Callers: the MCP tools (interactive: a write on a protected env asks a
//! person) and `astral.request` in a script (never asks: such a write is
//! refused). The caller guards the tab for the `tab` transport and the tool
//! group (`fetch` for `tab`).

use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write as _;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::{json, Map, Value};
use url::Url;

use super::expect::{self, ExpectResult, ResponseView};
use super::model::{Body, Expect, SavedRequest, StatusItem, StatusSpec, Transport};
use super::plan::{self, HttpResponse, Mode, PlanOpts, Planned, Targets, BATCH_DEADLINE, MAX_RESPONSE_BODY};
use super::stats::{RunStats, Sample};
use super::vars::{self, Builtins, Resolved, VarContext, MASK};
use crate::project::{self, ProjectConfig};
use crate::redact::REDACTED;
use crate::server::Host;
use crate::{capture, pagefetch, testrun};

/// Who is asking: a person's tool call may confirm a protected write, a
/// script may not.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Caller {
    /// An MCP tool call or the app's own panel: a write on a protected env
    /// opens the native confirmation.
    Interactive,
    /// `astral.request` inside `run_script` or a saved test: a write on a
    /// protected env is refused, no dialog.
    Script,
}

/// A request to run, with everything the call may override.
pub struct RunInput<'a> {
    pub request: &'a SavedRequest,
    /// The request's project folder: its config, its `secrets.local.json`
    /// and the keychain keys are read from here.
    pub root: Option<&'a Path>,
    /// Every project this app knows (for the allowlist and the protected-env
    /// rule). `root` is added when missing.
    pub known_roots: &'a [PathBuf],
    pub env: Option<&'a str>,
    /// The call's own `vars` (highest precedence). Plain text only.
    pub vars: BTreeMap<String, String>,
    /// Replaces the request's `expect` when set.
    pub expect: Option<Expect>,
    /// `None` is 1; 1..=50.
    pub repeat: Option<u32>,
    pub repeat_writes: bool,
    /// Replaces the request's transport when set.
    pub transport: Option<Transport>,
    /// The shared tab for the `tab` transport.
    pub tab_id: Option<&'a str>,
    /// Accept a self-signed certificate (loopback only).
    pub insecure_tls: bool,
    pub caller: Caller,
}

// ── the outcome ──────────────────────────────────────────────────────────────

/// The request as it is shown: secrets masked, credential values redacted.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ShownRequest {
    pub method: String,
    /// Credential-looking query values replaced, secrets masked.
    pub url: String,
    pub path: String,
    pub headers: Vec<(String, String)>,
    /// A redacted body, at most 16 KB.
    pub body: Option<String>,
}

/// Milliseconds; `None` where the transport cannot say (a tab reports a total).
#[derive(Debug, Clone, Copy, PartialEq, Default, Serialize)]
pub struct ShownTimings {
    pub dns_ms: Option<f64>,
    pub ttfb_ms: Option<f64>,
    pub download_ms: Option<f64>,
    pub total_ms: f64,
}

/// The response of one repeat, redacted. Untrusted text: it came from a server.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ShownResponse {
    pub status: u16,
    /// Credential headers `[redacted]`; `location` redacted as a URL.
    pub headers: Vec<(String, String)>,
    /// Redacted text, at most 1 MB. `None` for a body that is not text.
    pub body: Option<String>,
    pub binary: bool,
    pub truncated: bool,
    /// Bytes of the body.
    pub size: usize,
    /// A 3xx with a `location`: it was not followed.
    pub redirected: bool,
    pub location: Option<String>,
    pub remote_ip: Option<String>,
}

/// One repeat.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SampleOutcome {
    pub ms: f64,
    pub status: Option<u16>,
    /// It answered and was not a failure (see [`RunOutcome::stats`]).
    pub ok: bool,
    pub error: Option<String>,
    pub timings: ShownTimings,
}

/// What a run returns. Everything in it is safe to show to a person or an
/// agent, to store and to put in a report: no secret value is in it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct RunOutcome {
    pub request: ShownRequest,
    pub env: Option<String>,
    /// The transport that was used: `direct` or `tab`.
    pub transport: Transport,
    /// `local` (loopback), the env's name, or `tab`.
    pub target: String,
    /// Names of the secret variables the request used (never values).
    pub secret_vars: Vec<String>,
    /// One per repeat that ran.
    pub samples: Vec<SampleOutcome>,
    /// The last repeat that answered (the warm one when repeated).
    pub response: Option<ShownResponse>,
    /// Timings of that response.
    pub timings: Option<ShownTimings>,
    /// Over all repeats; `None` when none answered.
    pub stats: Option<RunStats>,
    /// The assertions on `response`, `maxMs` against the median.
    pub expects: Vec<ExpectResult>,
    /// Why nothing answered (a refused connection, a timeout), if so.
    pub error: Option<String>,
    /// A person confirmed a write on a protected env for this run.
    pub confirmed: bool,
    pub notes: Vec<String>,
}

impl RunOutcome {
    /// It answered and every assertion held.
    #[must_use]
    pub fn passed(&self) -> bool {
        self.error.is_none() && self.response.is_some() && self.expects.iter().all(|e| e.pass)
    }

    /// The time to show: the median of the repeats.
    #[must_use]
    pub fn ms(&self) -> Option<f64> {
        self.stats.map(|s| s.stats.median)
    }

    /// `POST /api/orders [local] 201 · 142 ms (ttfb 138, dns 1) · 312 B · expects 3/3 PASS`
    #[must_use]
    pub fn headline(&self) -> String {
        let mut s = format!("{} {} [{}]", self.request.method, self.request.path, self.target);
        let Some(r) = &self.response else {
            let _ = write!(s, " failed: {}", self.error.as_deref().unwrap_or("no response"));
            return s;
        };
        let _ = write!(s, " {}", r.status);
        if let Some(ms) = self.ms() {
            let _ = write!(s, " · {ms:.0} ms");
        }
        if let Some(t) = &self.timings {
            if let (Some(tt), Some(d)) = (t.ttfb_ms, t.dns_ms) {
                let _ = write!(s, " (ttfb {tt:.0}, dns {d:.0})");
            }
        }
        let _ = write!(s, " · {}", human_size(r.size));
        if r.redirected {
            let _ = write!(s, " · redirected to {} (not followed)", r.location.as_deref().unwrap_or("?"));
        }
        if !self.expects.is_empty() {
            let (ok, all) = expect::tally(&self.expects);
            let _ = write!(s, " · expects {ok}/{all} {}", if ok == all { "PASS" } else { "FAIL" });
        }
        s
    }

    /// The repeat line, when there was more than one.
    #[must_use]
    pub fn repeat_line(&self) -> Option<String> {
        self.stats.filter(|s| s.stats.n > 1).map(|s| {
            let mut l = s.line();
            if let Some(c) = s.cold_extra_ms {
                let _ = write!(l, " · cold start ≈ +{c:.0} ms (connect + TLS, approx)");
            }
            l
        })
    }

    /// Headline, repeat line, notes, failed assertions and the first
    /// `body_chars` characters of the body. The body is untrusted: the caller
    /// wraps it ([`crate::untrusted`]).
    #[must_use]
    pub fn render(&self, body_chars: usize) -> String {
        let mut out = self.headline();
        if let Some(l) = self.repeat_line() {
            out.push('\n');
            out.push_str(&l);
        }
        for n in &self.notes {
            let _ = write!(out, "\nnote: {n}");
        }
        for e in self.expects.iter().filter(|e| !e.pass) {
            let _ = write!(out, "\nFAIL {}: {}", e.check, e.detail);
        }
        if let Some(b) = self.response.as_ref().and_then(|r| r.body.as_deref()) {
            let cut: String = b.chars().take(body_chars).collect();
            if !cut.is_empty() {
                out.push('\n');
                out.push_str(&cut);
                if cut.len() < b.len() {
                    out.push_str("\n… (cut)");
                }
            }
        }
        out
    }
}

fn human_size(n: usize) -> String {
    #[allow(clippy::cast_precision_loss)]
    if n >= 1024 * 1024 {
        format!("{:.1} MB", n as f64 / 1_048_576.0)
    } else if n >= 1024 {
        format!("{:.1} KB", n as f64 / 1024.0)
    } else {
        format!("{n} B")
    }
}

// ── run ──────────────────────────────────────────────────────────────────────

/// Everything decided before a byte is sent.
struct Prepared {
    real: vars::ResolvedRequest,
    shown: ShownRequest,
    expect: Expect,
    transport: Transport,
    targets: Targets,
    env: Option<String>,
    secrets: Vec<String>,
    secret_vars: Vec<String>,
}

/// One repeat, redacted, before the assertions.
struct Got {
    resp: ShownResponse,
    /// The text the assertions read: secrets scrubbed, not redacted.
    text: Option<String>,
    timings: ShownTimings,
}

type RawSample = Result<Got, String>;

/// Run a saved request.
///
/// # Errors
///
/// A refusal or a mistake before anything was sent: an unknown env, an
/// unresolved variable, a target off the allowlist, a protected write nobody
/// confirmed, a secret on the `tab` transport. A request that was sent and did
/// not answer is `Ok` with [`RunOutcome::error`] set. Messages carry no secret.
pub async fn run<H: Host>(host: &H, input: RunInput<'_>) -> Result<RunOutcome, String> {
    let p = prepare(host, &input)?;
    let secrets = p.secrets.clone();
    let out = match p.transport {
        Transport::Tab => run_tab(host, &input, p).await,
        _ => run_direct(host, &input, p).await,
    };
    out.map_err(|e| testrun::scrub(&e, &secrets))
}

fn prepare<H: Host>(host: &H, input: &RunInput<'_>) -> Result<Prepared, String> {
    let (targets, cfg) = load_targets(input);
    let env = cfg.env(input.env)?;
    let mut req = input.request.clone();
    req.transport = if input.transport.unwrap_or(req.transport) == Transport::Tab { Transport::Tab } else { Transport::Direct };
    if let Some(e) = &input.expect {
        req.expect = e.clone();
        req.expect.validate()?;
    }
    let ctx = VarContext::new(&cfg, env, &input.vars, &Builtins::generate());
    let origin = secret_origin(&ctx, &req)?;
    let keychain = |k: &str| host.secret_get(k);
    let resolved = ctx.resolve_request(&req, &mut |_, r| {
        let root = input.root.ok_or("this request has no project folder to read its secrets from")?;
        project::resolve_secret(root, r, &origin, &keychain)
    })?;
    let in_expect = resolved.secrets_in_expect(&req.expect);
    if !in_expect.is_empty() {
        return Err(format!("secret variables ({}) cannot be used in expect: an assertion would show them", in_expect.join(", ")));
    }
    let secrets = secret_forms(&resolved);
    let real = resolved.request(&req);
    let shown = shown_request(&resolved.masked_request(&req), &secrets);
    let secret_vars = resolved.secret_names().into_iter().map(str::to_owned).collect();
    Ok(Prepared { shown, expect: resolved.expect(&req.expect), transport: req.transport, targets, env: env.map(|e| e.name.clone()), secrets, secret_vars, real })
}

/// Every project's config (the allowlist and the protected rule read all of
/// them) and the one the request's own project has.
fn load_targets(input: &RunInput<'_>) -> (Targets, ProjectConfig) {
    let mut roots: Vec<&Path> = input.known_roots.iter().map(PathBuf::as_path).collect();
    if let Some(r) = input.root {
        if !roots.iter().any(|k| project::same_dir(k, r)) {
            roots.push(r);
        }
    }
    let (mut configs, mut complete, mut own) = (Vec::new(), true, ProjectConfig::default());
    for r in roots {
        match project::load_config(r) {
            Ok(Some(c)) => {
                if input.root.is_some_and(|x| project::same_dir(x, r)) {
                    own = c.clone();
                }
                configs.push(c);
            }
            Ok(None) => {}
            Err(_) => complete = false,
        }
    }
    (Targets::new(configs, complete), own)
}

/// The origin a secret of this request would be typed on: the URL with every
/// secret replaced by a placeholder text (its host is what matters).
fn secret_origin(ctx: &VarContext, req: &SavedRequest) -> Result<String, String> {
    let names: BTreeSet<String> = vars::placeholders(&req.url).into_iter().collect();
    let pre = ctx.resolve(&names, &mut |_, _| Ok("x".to_owned()))?;
    Ok(Url::parse(&pre.substitute(&req.url)).map(|u| project::origin_of(&u)).unwrap_or_default())
}

/// The secret values and the spellings they take in a URL or a JSON string.
fn secret_forms(r: &Resolved) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for s in r.secret_values() {
        out.push(s.to_owned());
        let enc: String = url::form_urlencoded::byte_serialize(s.as_bytes()).collect();
        if enc != s {
            out.push(enc);
        }
        if let Ok(j) = serde_json::to_string(s) {
            let inner = j.trim_matches('"');
            if inner != s {
                out.push(inner.to_owned());
            }
        }
    }
    out.sort_by_key(|s| std::cmp::Reverse(s.len()));
    out.dedup();
    out
}

fn shown_request(masked: &vars::ResolvedRequest, secrets: &[String]) -> ShownRequest {
    let url = masked.full_url().unwrap_or_else(|_| masked.url.clone());
    let path = Url::parse(&url).map_or_else(|_| url.split(['?', '#']).next().unwrap_or("").to_owned(), |u| u.path().to_owned());
    let headers = masked
        .headers
        .iter()
        .map(|(k, v)| {
            let v = if capture::is_sensitive_header(k) && !v.contains(MASK) { REDACTED.to_owned() } else { v.clone() };
            (k.clone(), testrun::scrub(&capture::clean_text(&v, 1024, false), secrets))
        })
        .collect();
    let body = match plan::encode_body(&masked.body) {
        Ok((Some(b), _)) => {
            let text = String::from_utf8_lossy(&b).into_owned();
            let (red, _) = capture::redact_body_capped(&text, 16 * 1024);
            Some(testrun::scrub(&red, secrets))
        }
        _ => None,
    };
    ShownRequest { method: masked.method.to_ascii_uppercase(), url: testrun::scrub(&capture::redact_url(&url), secrets), path, headers, body }
}

/// A write on a protected env: a person confirms it, a script cannot.
async fn confirm_if_protected<H: Host>(host: &H, caller: Caller, write: bool, protected: bool, notice: impl FnOnce() -> plan::ConfirmNotice) -> Result<bool, String> {
    if !(write && protected) {
        return Ok(false);
    }
    match caller {
        Caller::Script => Err("refused: this is a write (POST, PUT, PATCH, DELETE or a method-override header) on a protected env, and a script or saved test never sends one. Run it from the request tool, where a person confirms it, or use another env".into()),
        Caller::Interactive => {
            if host.confirm_request(notice()).await {
                Ok(true)
            } else {
                Err("refused: a write on a protected env needs a person's confirmation, and it was not given (declined, closed, no answer in 60 s, or this host cannot ask)".into())
            }
        }
    }
}

async fn run_direct<H: Host>(host: &H, input: &RunInput<'_>, p: Prepared) -> Result<RunOutcome, String> {
    let opts = PlanOpts { repeat: input.repeat.unwrap_or(1), repeat_writes: input.repeat_writes, insecure_tls: input.insecure_tls };
    let planned: Planned = plan::plan(&p.real, &p.targets, opts, p.secrets.clone())?;
    let confirmed = confirm_if_protected(host, input.caller, planned.write, planned.protected, || plan::notice(&planned, p.env.as_deref())).await?;
    let mode = planned.mode;
    let url = planned.request.url.clone();
    let n = planned.request.repeat as usize;
    let batch = host.http_request(planned.request).await.map_err(|e| testrun::scrub(&e, &p.secrets))?;
    let samples: Vec<RawSample> = batch
        .into_iter()
        .take(n)
        .map(|s| {
            let r = s.map_err(|e| testrun::scrub(&capture::clean_text(&e, 500, false), &p.secrets))?;
            // The address the connection really went to must pass the rule too.
            if let Some(ip) = r.remote_ip {
                plan::check_addr(mode, ip)?;
            }
            Ok(got_from_http(&r, &url, &p.secrets))
        })
        .collect();
    let target = if mode == Mode::Loopback { "local".to_owned() } else { p.env.clone().unwrap_or_else(|| project::origin_of(&url)) };
    Ok(outcome(p, Transport::Direct, target, samples, confirmed, planned.notes))
}

fn got_from_http(r: &HttpResponse, url: &Url, secrets: &[String]) -> Got {
    let headers: Vec<(String, String)> = r.headers.iter().map(|(k, v)| shown_header(k, v, url, secrets)).collect();
    let location = headers.iter().find(|(k, _)| k == "location").map(|(_, v)| v.clone());
    let redirected = matches!(r.status, 301 | 302 | 303 | 307 | 308) && location.is_some();
    let text = std::str::from_utf8(&r.body).ok().filter(|t| !t.contains('\0')).map(|t| testrun::scrub(t, secrets));
    let body = text.as_deref().map(|t| capture::redact_body_capped(t, MAX_RESPONSE_BODY).0);
    let t = &r.timings;
    Got {
        resp: ShownResponse {
            status: r.status,
            headers,
            binary: text.is_none() && !r.body.is_empty(),
            body,
            truncated: r.truncated,
            size: r.size.max(r.body.len()),
            redirected,
            location: if redirected { location } else { None },
            remote_ip: r.remote_ip.map(|i| i.to_string()),
        },
        text,
        timings: ShownTimings { dns_ms: Some(t.dns_ms), ttfb_ms: Some(t.ttfb_ms), download_ms: Some(t.download_ms), total_ms: t.total_ms },
    }
}

/// A response header as shown: lower-case name; a credential header, or a
/// value with a secret in it, never in the clear; `location` as a redacted URL.
fn shown_header(name: &str, value: &str, base: &Url, secrets: &[String]) -> (String, String) {
    let name = name.trim().to_ascii_lowercase();
    let value = capture::clean_text(value, 1024, false);
    let v = if capture::is_sensitive_header(&name) {
        REDACTED.to_owned()
    } else if matches!(name.as_str(), "location" | "content-location") {
        match base.join(&value) {
            Ok(u) => capture::redact_url(u.as_str()),
            Err(_) => crate::redact::redact_secret_values(&value),
        }
    } else {
        crate::redact::redact_secret_values(&value)
    };
    (name, testrun::scrub(&v, secrets))
}

async fn run_tab<H: Host>(host: &H, input: &RunInput<'_>, p: Prepared) -> Result<RunOutcome, String> {
    let tab_id = input.tab_id.ok_or("the tab transport needs a tabId: a shared tab on the site the request goes to")?;
    let tabs = host.list_tabs().await;
    let tab = tabs.iter().find(|t| t.id == tab_id).ok_or_else(|| format!("no tab {tab_id:?}"))?;
    if !tab.shared {
        return Err(format!("tab {tab_id} is not shared with agents"));
    }
    // A relative URL is the tab's own origin.
    let mut real = p.real.clone();
    if real.url.starts_with('/') {
        let base = Url::parse(&tab.url).map_err(|_| "the tab's address cannot be read".to_owned())?;
        real.url = base.join(&real.url).map_err(|_| "the URL does not parse".to_owned())?.to_string();
    }
    let full = real.full_url()?;
    let (body, content_type) = plan::encode_body(&real.body)?;
    let mut headers = real.headers.clone();
    if let Some(ct) = content_type {
        headers.entry("content-type".to_owned()).or_insert(ct);
    }
    let mut args = Map::new();
    args.insert("url".into(), json!(full));
    args.insert("method".into(), json!(real.method));
    args.insert("headers".into(), Value::Object(headers.iter().map(|(k, v)| (k.clone(), json!(v))).collect()));
    if let Some(b) = body {
        args.insert("body".into(), json!(String::from_utf8_lossy(&b)));
    }
    let fr = pagefetch::plan(&args, &tab.url)?;
    let write = plan::is_write(&fr.method, &headers, &real.query, &real.body);
    let protected = p.targets.is_protected(&fr.url);
    if write && !p.targets.complete() {
        return Err("refused: the .astral/config.json of a known project could not be read, so a protected env cannot be ruled out; only reads are sent until it is fixed".into());
    }
    let (repeat, notes) = plan::cap_repeat(write, protected, input.repeat.unwrap_or(1), input.repeat_writes);
    if !(1..=super::MAX_REPEAT).contains(&repeat) {
        return Err(format!("repeat must be 1 to {}", super::MAX_REPEAT));
    }
    let confirmed = confirm_if_protected(host, input.caller, write, protected, || tab_notice(&fr, p.env.as_deref())).await?;
    let started = Instant::now();
    let mut samples: Vec<RawSample> = Vec::new();
    for _ in 0..repeat {
        if started.elapsed() > BATCH_DEADLINE {
            break;
        }
        let one = match host.page_fetch(tab_id, fr.page_json(), Duration::from_secs(30)).await {
            Ok(raw) => pagefetch::finish(&raw, &fr).map(|v| got_from_tab(&v, &p.secrets)),
            Err(e) => Err(testrun::scrub(&capture::clean_text(&e, 500, false), &p.secrets)),
        };
        samples.push(one);
    }
    Ok(outcome(p, Transport::Tab, "tab".to_owned(), samples, confirmed, notes))
}

/// The dialog's notice for a `tab` write.
fn tab_notice(fr: &pagefetch::FetchReq, env: Option<&str>) -> plan::ConfirmNotice {
    plan::ConfirmNotice {
        method: fr.method.clone(),
        target: format!("{}{}", fr.origin, fr.url.path().chars().take(200).collect::<String>()),
        env: env.map(str::to_owned),
        override_header: None,
        body_bytes: fr.body.as_ref().map_or(0, String::len),
    }
}

/// `pagefetch::finish` already redacted headers and body; the timings are a total only.
fn got_from_tab(v: &Value, secrets: &[String]) -> Got {
    let status = v.get("status").and_then(Value::as_u64).and_then(|s| u16::try_from(s).ok()).unwrap_or(0);
    let headers: Vec<(String, String)> = v
        .get("headers")
        .and_then(Value::as_object)
        .map(|m| m.iter().map(|(k, h)| (k.clone(), testrun::scrub(h.as_str().unwrap_or_default(), secrets))).collect())
        .unwrap_or_default();
    let text = v.get("body").and_then(Value::as_str).map(|t| testrun::scrub(t, secrets));
    let total_ms = v.get("durationMs").and_then(Value::as_f64).unwrap_or(0.0);
    let redirected = v.get("redirected").and_then(Value::as_bool) == Some(true);
    Got {
        resp: ShownResponse {
            status,
            headers,
            binary: text.is_none() && v.get("bodyNote").is_some(),
            body: text.clone(),
            truncated: v.get("truncated").and_then(Value::as_bool) == Some(true),
            size: text.as_ref().map_or(0, String::len),
            redirected,
            location: None,
            remote_ip: None,
        },
        text,
        timings: ShownTimings { dns_ms: None, ttfb_ms: None, download_ms: None, total_ms },
    }
}

/// Fold the repeats into the outcome: samples, stats, and the assertions on
/// the last answer against the median time.
fn outcome(p: Prepared, transport: Transport, target: String, raw: Vec<RawSample>, confirmed: bool, notes: Vec<String>) -> RunOutcome {
    let status_expect = p.expect.status.clone().map(|s| Expect { status: Some(s), ..Expect::default() });
    let ok_status = |code: u16| match &status_expect {
        Some(e) => expect::evaluate(e, &ResponseView { status: code, headers: &[], body: "", ms: 0.0 }).iter().all(|r| r.pass),
        None => code < 400,
    };
    let mut samples = Vec::new();
    let mut last: Option<Got> = None;
    let mut first_error = None;
    for s in raw {
        match s {
            Ok(g) => {
                let ok = ok_status(g.resp.status);
                samples.push(SampleOutcome { ms: g.timings.total_ms, status: Some(g.resp.status), ok, error: None, timings: g.timings });
                last = Some(g);
            }
            Err(e) => {
                first_error.get_or_insert_with(|| e.clone());
                samples.push(SampleOutcome { ms: 0.0, status: None, ok: false, error: Some(e), timings: ShownTimings::default() });
            }
        }
    }
    // Only repeats that answered have a time.
    let timed: Vec<Sample> = samples.iter().filter(|s| s.status.is_some()).map(|s| Sample { ms: s.ms, ok: s.ok }).collect();
    let mut stats = RunStats::of(&timed);
    if let Some(st) = &mut stats {
        st.failed += samples.iter().filter(|s| s.status.is_none()).count();
    }
    let expects = match (&last, stats) {
        (Some(g), Some(st)) => {
            let hs: Vec<(String, String)> = g.resp.headers.clone();
            let body = g.text.as_deref().unwrap_or("");
            expect::evaluate(&p.expect, &ResponseView { status: g.resp.status, headers: &hs, body, ms: st.stats.median })
        }
        _ => Vec::new(),
    };
    let timings = last.as_ref().map(|g| g.timings);
    let response = last.map(|g| g.resp);
    let error = if response.is_none() { Some(first_error.unwrap_or_else(|| "no response".to_owned())) } else { None };
    RunOutcome { request: p.shown, env: p.env, transport, target, secret_vars: p.secret_vars, samples, response, timings, stats, expects, error, confirmed, notes }
}

/// `status` of an expectation in words, for a message (`201`, `2xx`).
#[must_use]
pub fn status_text(s: &StatusSpec) -> String {
    let item = |i: &StatusItem| match i {
        StatusItem::Code(c) => c.to_string(),
        StatusItem::Class(c) => c.clone(),
    };
    match s {
        StatusSpec::One(i) => item(i),
        StatusSpec::Many(l) => l.iter().map(item).collect::<Vec<_>>().join(" or "),
    }
}

/// Is the body a JSON body (for callers deciding how to show it)?
#[must_use]
pub fn is_json_body(b: &Body) -> bool {
    matches!(b, Body::Json { .. })
}

#[cfg(test)]
mod tests {
    use std::net::IpAddr;
    use std::sync::Mutex;

    use super::*;
    use crate::hub::DevHub;
    use crate::policy::{Settings, TabKind};
    use crate::requests::plan::{ConfirmNotice, HttpRequest, HttpSample, Timings};
    use crate::server::{Activity, ClientEvent, NavAction, TabInfo, TabProfile};

    /// A host that records what it is asked and answers from a script.
    struct Fake {
        hub: DevHub,
        keychain: Mutex<BTreeMap<String, String>>,
        sent: Mutex<Vec<HttpRequest>>,
        confirms: Mutex<Vec<ConfirmNotice>>,
        answer: bool,
        reply: Mutex<Vec<HttpSample>>,
        fetches: Mutex<Vec<String>>,
        tab_reply: String,
    }

    impl Fake {
        fn new(answer: bool, reply: Vec<HttpSample>) -> Self {
            Self {
                hub: DevHub::new(),
                keychain: Mutex::default(),
                sent: Mutex::default(),
                confirms: Mutex::default(),
                answer,
                reply: Mutex::new(reply),
                fetches: Mutex::default(),
                tab_reply: String::new(),
            }
        }
        fn sent(&self) -> usize {
            self.sent.lock().unwrap().len()
        }
    }

    impl Host for Fake {
        fn settings(&self) -> Settings {
            Settings::default()
        }
        fn hub(&self) -> &DevHub {
            &self.hub
        }
        async fn list_tabs(&self) -> Vec<TabInfo> {
            vec![TabInfo {
                id: "t1".into(),
                title: "t".into(),
                url: "http://127.0.0.1:4555/page".into(),
                kind: TabKind::Browser,
                shared: true,
                active: true,
                profile: TabProfile::Default,
                window: "main".into(),
            }]
        }
        async fn call_isolated(&self, _t: &str, _o: &str, _a: String, _d: Duration) -> Result<String, String> {
            Err("no".into())
        }
        async fn drain_page(&self, _t: &str) -> Result<Option<String>, String> {
            Ok(None)
        }
        async fn page_fetch(&self, _t: &str, req: String, _d: Duration) -> Result<String, String> {
            self.fetches.lock().unwrap().push(req);
            Ok(self.tab_reply.clone())
        }
        async fn navigate(&self, _t: &str, _a: NavAction) -> Result<(), String> {
            Ok(())
        }
        async fn open_tab(&self, _u: Url) -> Result<String, String> {
            Err("no".into())
        }
        async fn screenshot(&self, _t: &str, _f: bool) -> Result<Vec<u8>, String> {
            Err("no".into())
        }
        fn on_client(&self, _e: ClientEvent) {}
        fn on_activity(&self, _e: Activity) {}
        fn secret_get(&self, key: &str) -> Result<Option<String>, String> {
            Ok(self.keychain.lock().unwrap().get(key).cloned())
        }
        async fn http_request(&self, req: HttpRequest) -> Result<Vec<HttpSample>, String> {
            self.sent.lock().unwrap().push(req.clone());
            let mut r = self.reply.lock().unwrap().clone();
            while r.len() < req.repeat as usize {
                r.push(r.last().cloned().unwrap_or_else(|| Err("no reply".into())));
            }
            Ok(r)
        }
        async fn confirm_request(&self, notice: ConfirmNotice) -> bool {
            self.confirms.lock().unwrap().push(notice);
            self.answer
        }
    }

    fn resp(status: u16, body: &str) -> HttpSample {
        Ok(HttpResponse {
            status,
            headers: vec![("Content-Type".into(), "application/json".into())],
            body: body.as_bytes().to_vec(),
            size: body.len(),
            remote_ip: Some("127.0.0.1".parse::<IpAddr>().unwrap()),
            timings: Timings { dns_ms: 1.0, ttfb_ms: 20.0, download_ms: 2.0, total_ms: 23.0 },
            ..HttpResponse::default()
        })
    }

    /// A project folder with a config, returned with its path.
    fn project(config: &str) -> (tempfile::TempDir, PathBuf) {
        let d = tempfile::tempdir().unwrap();
        let root = std::fs::canonicalize(d.path()).unwrap();
        std::fs::create_dir_all(root.join(".astral")).unwrap();
        std::fs::write(root.join(".astral/config.json"), config).unwrap();
        (d, root)
    }

    const CONFIG: &str = r#"{
      "vars": { "sku": "sku-1", "apiToken": { "keychain": "api.token" } },
      "envs": {
        "local": { "baseUrl": "http://127.0.0.1:4555" },
        "prod": { "baseUrl": "https://api.prod.example.test", "protected": true }
      },
      "defaultEnv": "local"
    }"#;

    fn request(json: &str) -> SavedRequest {
        SavedRequest::parse(json).unwrap()
    }

    fn input<'a>(req: &'a SavedRequest, root: &'a Path, env: &'a str, caller: Caller) -> RunInput<'a> {
        RunInput {
            request: req,
            root: Some(root),
            known_roots: std::slice::from_ref(Box::leak(Box::new(root.to_path_buf()))),
            env: Some(env),
            vars: BTreeMap::new(),
            expect: None,
            repeat: None,
            repeat_writes: false,
            transport: None,
            tab_id: None,
            insecure_tls: false,
            caller,
        }
    }

    fn get_orders() -> &'static SavedRequest {
        Box::leak(Box::new(request(r#"{"version":1,"name":"List","method":"GET","url":"{{baseUrl}}/api/orders","expect":{"status":200}}"#)))
    }

    #[tokio::test]
    async fn a_get_on_loopback_runs_and_reports_its_timings_and_expects() {
        let (_d, root) = project(CONFIG);
        let host = Fake::new(false, vec![resp(200, r#"{"id":7,"status":"ok"}"#)]);
        let mut req = get_orders().clone();
        req.expect.json_path = vec![crate::requests::model::JsonPathCheck { path: "$.id".into(), exists: Some(true), equals: None, not_equals: None }];
        let o = run(&host, input(&req, &root, "local", Caller::Interactive)).await.unwrap();
        assert_eq!(host.sent(), 1);
        assert_eq!(host.sent.lock().unwrap()[0].url.as_str(), "http://127.0.0.1:4555/api/orders");
        assert!(o.passed(), "{o:#?}");
        assert_eq!(o.target, "local");
        assert_eq!(o.headline(), "GET /api/orders [local] 200 · 23 ms (ttfb 20, dns 1) · 22 B · expects 2/2 PASS");
        assert!(!o.confirmed && host.confirms.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_target_off_the_allowlist_is_refused_without_sending() {
        let (_d, root) = project(CONFIG);
        let host = Fake::new(true, vec![resp(200, "{}")]);
        for url in ["https://evil.example.com/x", "http://169.254.169.254/latest/meta-data", "http://metadata.google.internal/", "http://10.0.0.8/"] {
            let req = request(&format!(r#"{{"version":1,"name":"x","method":"GET","url":"{url}"}}"#));
            let e = run(&host, input(&req, &root, "local", Caller::Interactive)).await.map(|_| ()).unwrap_err();
            assert!(e.starts_with("refused"), "{url}: {e}");
        }
        assert_eq!(host.sent(), 0);
    }

    #[tokio::test]
    async fn a_protected_write_needs_confirmation_and_is_refused_without_it() {
        let (_d, root) = project(CONFIG);
        let req = request(r#"{"version":1,"name":"Create","method":"POST","url":"{{baseUrl}}/api/orders","body":{"type":"json","json":{"a":1}}}"#);
        let no = Fake::new(false, vec![resp(201, "{}")]);
        let e = run(&no, input(&req, &root, "prod", Caller::Interactive)).await.map(|_| ()).unwrap_err();
        assert!(e.contains("needs a person's confirmation"), "{e}");
        assert_eq!((no.sent(), no.confirms.lock().unwrap().len()), (0, 1));
        let notice = no.confirms.lock().unwrap()[0].clone();
        assert_eq!((notice.method.as_str(), notice.target.as_str(), notice.env.as_deref()), ("POST", "https://api.prod.example.test/api/orders", Some("prod")));

        let yes = Fake::new(true, vec![resp(201, "{}")]);
        let o = run(&yes, input(&req, &root, "prod", Caller::Interactive)).await.unwrap();
        assert!(o.confirmed);
        assert_eq!((yes.sent(), yes.confirms.lock().unwrap().len()), (1, 1));
        // Every run asks again.
        run(&yes, input(&req, &root, "prod", Caller::Interactive)).await.unwrap();
        assert_eq!(yes.confirms.lock().unwrap().len(), 2);

        // A GET on the protected env needs nothing.
        let get = Fake::new(false, vec![resp(200, "{}")]);
        run(&get, input(get_orders(), &root, "prod", Caller::Interactive)).await.unwrap();
        assert!(get.confirms.lock().unwrap().is_empty());
        // The same POST on a non-protected env needs nothing either.
        let local = Fake::new(false, vec![resp(201, "{}")]);
        run(&local, input(&req, &root, "local", Caller::Interactive)).await.unwrap();
        assert!(local.confirms.lock().unwrap().is_empty() && local.sent() == 1);
    }

    #[tokio::test]
    async fn a_script_never_sends_a_protected_write_and_never_opens_a_dialog() {
        let (_d, root) = project(CONFIG);
        let req = request(r#"{"version":1,"name":"Delete","method":"DELETE","url":"{{baseUrl}}/api/orders/1"}"#);
        let host = Fake::new(true, vec![resp(204, "")]);
        let e = run(&host, input(&req, &root, "prod", Caller::Script)).await.map(|_| ()).unwrap_err();
        assert!(e.contains("a script or saved test never sends one"), "{e}");
        assert_eq!((host.sent(), host.confirms.lock().unwrap().len()), (0, 0));
        // Reads and non-protected writes still run in a script.
        run(&host, input(get_orders(), &root, "prod", Caller::Script)).await.unwrap();
        run(&host, input(&req, &root, "local", Caller::Script)).await.unwrap();
        assert_eq!(host.sent(), 2);
    }

    #[tokio::test]
    async fn a_method_override_header_makes_a_protected_get_a_write() {
        let (_d, root) = project(CONFIG);
        for h in ["X-HTTP-Method-Override", "X-HTTP-Method", "X-Method-Override"] {
            let req = request(&format!(r#"{{"version":1,"name":"x","method":"GET","url":"{{{{baseUrl}}}}/api/orders/1","headers":{{"{h}":"DELETE"}}}}"#));
            let host = Fake::new(false, vec![resp(200, "{}")]);
            let e = run(&host, input(&req, &root, "prod", Caller::Interactive)).await.map(|_| ()).unwrap_err();
            assert!(e.contains("confirmation"), "{h}: {e}");
            assert_eq!((host.sent(), host.confirms.lock().unwrap().len()), (0, 1), "{h}");
            assert_eq!(host.confirms.lock().unwrap()[0].override_header.as_deref().map(str::to_ascii_lowercase), Some(h.to_ascii_lowercase()));
            let e = run(&host, input(&req, &root, "prod", Caller::Script)).await.map(|_| ()).unwrap_err();
            assert!(e.contains("never sends one"), "{h}: {e}");
        }
    }

    #[tokio::test]
    async fn an_unreadable_config_blocks_writes() {
        let (_d, root) = project(CONFIG);
        let (_d2, broken) = project("{ not json");
        let req = request(r#"{"version":1,"name":"Create","method":"POST","url":"{{baseUrl}}/api/orders"}"#);
        let host = Fake::new(true, vec![resp(201, "{}")]);
        let roots = vec![root.clone(), broken];
        let mut i = input(&req, &root, "local", Caller::Interactive);
        i.known_roots = &roots;
        let e = run(&host, i).await.map(|_| ()).unwrap_err();
        assert!(e.contains("could not be read"), "{e}");
        assert_eq!(host.sent(), 0);
        let mut i = input(get_orders(), &root, "local", Caller::Interactive);
        i.known_roots = &roots;
        assert!(run(&host, i).await.is_ok());
    }

    fn keychain_token(host: &Fake, root: &Path, value: &str, origins: &[&str]) {
        let entry = project::KeychainEntry { v: value.to_owned(), origins: origins.iter().map(|s| (*s).to_owned()).collect() };
        host.keychain.lock().unwrap().insert(project::keychain_key(root, "api.token"), serde_json::to_string(&entry).unwrap());
    }

    const AUTH_REQ: &str = r#"{"version":1,"name":"Create","method":"POST","url":"{{baseUrl}}/api/orders?dryRun=true",
        "headers":{"authorization":"Bearer {{apiToken}}"},"body":{"type":"json","json":{"sku":"{{sku}}"}},
        "expect":{"status":201,"contains":"{{sku}}","jsonPath":[{"path":"$.sku","equals":"{{sku}}"}]}}"#;

    #[tokio::test]
    async fn a_seeded_secret_is_in_the_wire_request_and_in_nothing_that_is_returned() {
        let (_d, root) = project(CONFIG);
        let secret = "fake-secret-abcdef-123456";
        // The server echoes the secret everywhere it can.
        let echo = format!(r#"{{"sku":"sku-1","authorization":"Bearer {secret}","note":"enc {}"}}"#, secret);
        let reply: HttpSample = Ok(HttpResponse {
            status: 201,
            headers: vec![("X-Echo".into(), format!("Bearer {secret}")), ("Location".into(), format!("/orders/1?token={secret}"))],
            body: echo.into_bytes(),
            size: 99,
            ..HttpResponse::default()
        });
        let host = Fake::new(false, vec![reply]);
        keychain_token(&host, &root, secret, &["http://127.0.0.1:4555"]);
        let req = request(AUTH_REQ);
        let o = run(&host, input(&req, &root, "local", Caller::Interactive)).await.unwrap();

        let sent = host.sent.lock().unwrap()[0].clone();
        assert!(sent.headers.iter().any(|(k, v)| k == "authorization" && v == &format!("Bearer {secret}")), "the wire carries the real value");
        assert_eq!(sent.scrub, vec![secret.to_owned()]);
        assert_eq!(o.secret_vars, vec!["apiToken".to_owned()]);
        assert!(o.passed(), "{o:#?}");
        // Seeded-secret check over every sink: Debug, JSON, text, headline, render.
        for (what, s) in [("debug", format!("{o:?}")), ("json", serde_json::to_string(&o).unwrap()), ("render", o.render(100_000)), ("pretty", format!("{o:#?}")), ("outcome-debug-request", format!("{sent:?}"))] {
            assert!(!s.contains(secret), "{what} leaks the secret: {s}");
        }
        assert!(o.request.headers.iter().any(|(k, v)| k == "authorization" && v.contains(MASK)), "{:?}", o.request.headers);
        assert!(o.request.body.as_deref().unwrap().contains("sku-1"));
    }

    #[tokio::test]
    async fn a_secret_cannot_go_on_the_tab_transport_or_into_an_assertion() {
        let (_d, root) = project(CONFIG);
        let host = Fake::new(false, vec![]);
        keychain_token(&host, &root, "fake-secret-abcdef-123456", &["http://127.0.0.1:4555"]);
        let req = request(AUTH_REQ);
        let mut i = input(&req, &root, "local", Caller::Interactive);
        i.transport = Some(Transport::Tab);
        i.tab_id = Some("t1");
        let e = run(&host, i).await.map(|_| ()).unwrap_err();
        assert!(e.contains("only be sent with the direct transport"), "{e}");
        assert!(host.fetches.lock().unwrap().is_empty() && host.sent() == 0);

        let mut i = input(&req, &root, "local", Caller::Interactive);
        i.expect = Some(Expect { contains: Some("{{apiToken}}".into()), ..Expect::default() });
        let e = run(&host, i).await.map(|_| ()).unwrap_err();
        assert!(e.contains("cannot be used in expect"), "{e}");
        assert!(!e.contains("fake-secret"));
        assert_eq!(host.sent(), 0);
    }

    #[tokio::test]
    async fn a_keychain_secret_saved_for_another_origin_is_not_used() {
        let (_d, root) = project(CONFIG);
        let host = Fake::new(false, vec![resp(201, "{}")]);
        keychain_token(&host, &root, "fake-secret-abcdef-123456", &["https://other.example.test"]);
        let e = run(&host, input(&request(AUTH_REQ), &root, "local", Caller::Interactive)).await.map(|_| ()).unwrap_err();
        assert!(e.contains("never typed on http://127.0.0.1:4555"), "{e}");
        assert!(!e.contains("fake-secret"));
        assert_eq!(host.sent(), 0);
    }

    #[tokio::test]
    async fn variables_inside_expect_values_are_resolved() {
        let (_d, root) = project(CONFIG);
        let host = Fake::new(false, vec![resp(201, r#"{"sku":"sku-1"}"#)]);
        keychain_token(&host, &root, "fake-secret-abcdef-123456", &["http://127.0.0.1:4555"]);
        let o = run(&host, input(&request(AUTH_REQ), &root, "local", Caller::Interactive)).await.unwrap();
        let checks: Vec<&str> = o.expects.iter().map(|e| e.check.as_str()).collect();
        assert!(o.expects.iter().all(|e| e.pass), "{checks:?}");
        assert_eq!(o.expects.len(), 3);
        // A run var overrides the project's.
        let auth = request(AUTH_REQ);
        let mut i = input(&auth, &root, "local", Caller::Interactive);
        i.vars.insert("sku".into(), "other".into());
        let o = run(&host, i).await.unwrap();
        assert!(o.expects.iter().any(|e| !e.pass), "the body still says sku-1");
    }

    #[tokio::test]
    async fn repeats_give_stats_with_the_first_one_cold_and_writes_are_capped() {
        let (_d, root) = project(CONFIG);
        let host = Fake::new(false, vec![resp(200, "{}")]);
        let mut i = input(get_orders(), &root, "local", Caller::Interactive);
        i.repeat = Some(5);
        let o = run(&host, i).await.unwrap();
        assert_eq!(o.samples.len(), 5);
        assert_eq!(host.sent.lock().unwrap()[0].repeat, 5);
        assert!(o.repeat_line().unwrap().starts_with("repeat 5:"), "{:?}", o.repeat_line());

        let post = request(r#"{"version":1,"name":"x","method":"POST","url":"{{baseUrl}}/api/orders"}"#);
        let mut i = input(&post, &root, "local", Caller::Interactive);
        i.repeat = Some(5);
        let o = run(&host, i).await.unwrap();
        assert_eq!(host.sent.lock().unwrap()[1].repeat, 1);
        assert!(o.notes.iter().any(|n| n.contains("repeatWrites")));
        let mut i = input(&post, &root, "local", Caller::Interactive);
        i.repeat = Some(5);
        i.repeat_writes = true;
        run(&host, i).await.unwrap();
        assert_eq!(host.sent.lock().unwrap()[2].repeat, 5);
        // Out of range.
        let mut i = input(get_orders(), &root, "local", Caller::Interactive);
        i.repeat = Some(51);
        assert!(run(&host, i).await.is_err());
    }

    #[tokio::test]
    async fn a_redirect_is_reported_with_a_redacted_location_and_not_followed() {
        let (_d, root) = project(CONFIG);
        let reply: HttpSample = Ok(HttpResponse {
            status: 302,
            headers: vec![("Location".into(), "https://login.example.test/cb?code=abc&access_token=fake0123456789abcdef".into())],
            remote_ip: Some("127.0.0.1".parse().unwrap()),
            ..HttpResponse::default()
        });
        let host = Fake::new(false, vec![reply]);
        let o = run(&host, input(get_orders(), &root, "local", Caller::Interactive)).await.unwrap();
        let r = o.response.as_ref().unwrap();
        assert!(r.redirected && r.status == 302);
        let loc = r.location.as_deref().unwrap();
        assert!(loc.starts_with("https://login.example.test/cb"), "{loc}");
        assert!(!loc.contains("fake0123456789abcdef"), "{loc}");
        assert!(o.headline().contains("redirected to"));
        assert_eq!(host.sent(), 1);
    }

    #[tokio::test]
    async fn a_connection_to_an_address_outside_loopback_is_a_failed_sample() {
        let (_d, root) = project(CONFIG);
        let reply: HttpSample = Ok(HttpResponse { status: 200, remote_ip: Some("10.1.2.3".parse().unwrap()), ..HttpResponse::default() });
        let host = Fake::new(false, vec![reply]);
        let o = run(&host, input(get_orders(), &root, "local", Caller::Interactive)).await.unwrap();
        assert!(o.response.is_none() && !o.passed());
        assert!(o.error.as_deref().unwrap().contains("outside loopback"), "{:?}", o.error);
    }

    #[tokio::test]
    async fn a_failed_request_is_an_outcome_not_an_error() {
        let (_d, root) = project(CONFIG);
        let host = Fake::new(false, vec![Err("connection refused".into())]);
        let o = run(&host, input(get_orders(), &root, "local", Caller::Interactive)).await.unwrap();
        assert!(!o.passed());
        assert_eq!(o.headline(), "GET /api/orders [local] failed: connection refused");
    }

    #[tokio::test]
    async fn a_host_without_http_refuses() {
        struct Bare(Fake);
        impl Host for Bare {
            fn settings(&self) -> Settings {
                Settings::default()
            }
            fn hub(&self) -> &DevHub {
                self.0.hub()
            }
            async fn list_tabs(&self) -> Vec<TabInfo> {
                vec![]
            }
            async fn call_isolated(&self, _t: &str, _o: &str, _a: String, _d: Duration) -> Result<String, String> {
                Err("no".into())
            }
            async fn drain_page(&self, _t: &str) -> Result<Option<String>, String> {
                Ok(None)
            }
            async fn navigate(&self, _t: &str, _a: NavAction) -> Result<(), String> {
                Ok(())
            }
            async fn open_tab(&self, _u: Url) -> Result<String, String> {
                Err("no".into())
            }
            async fn screenshot(&self, _t: &str, _f: bool) -> Result<Vec<u8>, String> {
                Err("no".into())
            }
            fn on_client(&self, _e: ClientEvent) {}
            fn on_activity(&self, _e: Activity) {}
        }
        let (_d, root) = project(CONFIG);
        let host = Bare(Fake::new(true, vec![]));
        let e = run(&host, input(get_orders(), &root, "local", Caller::Interactive)).await.map(|_| ()).unwrap_err();
        assert!(e.contains("not available on this host"), "{e}");
        // The default confirmation is a no.
        let post = request(r#"{"version":1,"name":"x","method":"POST","url":"{{baseUrl}}/a"}"#);
        let e = run(&host, input(&post, &root, "prod", Caller::Interactive)).await.map(|_| ()).unwrap_err();
        assert!(e.contains("confirmation"), "{e}");
    }

    #[tokio::test]
    async fn the_tab_transport_goes_through_page_fetch_and_a_protected_write_asks() {
        let (_d, root) = project(r#"{"envs":{"local":{"baseUrl":"http://127.0.0.1:4555","protected":true}},"defaultEnv":"local"}"#);
        let mut host = Fake::new(false, vec![]);
        host.tab_reply = json!({"status": 200, "headers": [["content-type", "application/json"]], "body": "{\"ok\":true}", "durationMs": 12}).to_string();
        let mut i = input(get_orders(), &root, "local", Caller::Interactive);
        i.transport = Some(Transport::Tab);
        i.tab_id = Some("t1");
        let o = run(&host, i).await.unwrap();
        assert_eq!(o.transport, Transport::Tab);
        assert_eq!(host.fetches.lock().unwrap().len(), 1);
        assert_eq!(host.sent(), 0);
        assert!(o.passed(), "{o:#?}");
        assert!(o.headline().starts_with("GET /api/orders [tab] 200 · 12 ms"), "{}", o.headline());

        let post = request(r#"{"version":1,"name":"x","method":"POST","url":"/api/orders"}"#);
        let mut i = input(&post, &root, "local", Caller::Interactive);
        i.transport = Some(Transport::Tab);
        i.tab_id = Some("t1");
        let e = run(&host, i).await.map(|_| ()).unwrap_err();
        assert!(e.contains("confirmation"), "{e}");
        assert_eq!(host.fetches.lock().unwrap().len(), 1);
        let mut i = input(get_orders(), &root, "local", Caller::Interactive);
        i.transport = Some(Transport::Tab);
        assert!(run(&host, i).await.map(|_| ()).unwrap_err().contains("tabId"));
    }

    #[tokio::test]
    async fn a_bad_variable_or_env_is_an_error_naming_what_is_wrong() {
        let (_d, root) = project(CONFIG);
        let host = Fake::new(false, vec![resp(200, "{}")]);
        let req = request(r#"{"version":1,"name":"x","method":"GET","url":"{{baseUrl}}/{{missing}}"}"#);
        let e = run(&host, input(&req, &root, "local", Caller::Interactive)).await.map(|_| ()).unwrap_err();
        assert!(e.contains("unresolved variables: missing"), "{e}");
        let e = run(&host, input(get_orders(), &root, "nope", Caller::Interactive)).await.map(|_| ()).unwrap_err();
        assert!(e.contains("no env"), "{e}");
    }
}
