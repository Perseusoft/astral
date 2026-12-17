//! `{{variables}}` of saved requests.
//!
//! Precedence, highest first: the run's own `vars`, `envs.<env>.vars`, the
//! project's `vars`, then the built-ins (`baseUrl`, `env`, `$uuid`,
//! `$timestamp`, `$randomInt`). Values are a string or a secret reference
//! (the same `SecretRef`s as credentials). Secrets are resolved only for the
//! names a request actually uses, and only through a callback, so this module
//! never reads the keychain itself. An unresolved variable is an error that
//! lists names, never values.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write as _;

use serde_json::Value;

use super::model::{Body, Expect, SavedRequest, Transport};
use crate::project::{EnvConfig, ProjectConfig, SecretRef, VarValue};

/// What a secret is shown as in anything a person or an agent reads.
pub const MASK: &str = "••••••";

fn is_name_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-' | b'$')
}

/// Walk `s`, calling `f(name)` for every `{{name}}`; `Some(text)` replaces it,
/// `None` keeps the placeholder. Text between `{{` and `}}` that is not a
/// valid name is left alone.
fn walk(s: &str, f: &mut dyn FnMut(&str) -> Option<String>) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find("{{") {
        out.push_str(&rest[..i]);
        let after = &rest[i + 2..];
        if let Some(j) = after.find("}}") {
            let name = after[..j].trim();
            if !name.is_empty() && name.len() <= 65 && name.bytes().all(is_name_byte) {
                match f(name) {
                    Some(t) => out.push_str(&t),
                    None => out.push_str(&rest[i..i + 2 + j + 2]),
                }
                rest = &after[j + 2..];
                continue;
            }
        }
        out.push_str("{{");
        rest = after;
    }
    out.push_str(rest);
    out
}

/// The variable names in `s`, in order, without repeats.
#[must_use]
pub fn placeholders(s: &str) -> Vec<String> {
    let mut seen = Vec::new();
    walk(s, &mut |n| {
        if !seen.iter().any(|x| x == n) {
            seen.push(n.to_owned());
        }
        None
    });
    seen
}

/// `s` without its `{{…}}` placeholders.
#[must_use]
pub fn strip_placeholders(s: &str) -> String {
    walk(s, &mut |_| Some(String::new()))
}

/// Every variable name a request uses (URL, query, headers, body).
#[must_use]
pub fn request_names(req: &SavedRequest) -> BTreeSet<String> {
    let mut names = BTreeSet::new();
    let mut take = |s: &str| names.extend(placeholders(s));
    take(&req.url);
    for v in req.query.values().chain(req.headers.values()) {
        take(v);
    }
    match &req.body {
        Body::None => {}
        Body::Text { text, .. } => take(text),
        Body::Form { form } => form.values().for_each(|v| take(v)),
        Body::Json { json } => json_strings(json, &mut take),
    }
    names.extend(expect_names(&req.expect));
    names
}

/// Every variable name the values of an `expect` use.
#[must_use]
pub fn expect_names(e: &Expect) -> BTreeSet<String> {
    let mut names = BTreeSet::new();
    let mut take = |s: &str| names.extend(placeholders(s));
    if let Some(c) = &e.contains {
        take(c);
    }
    for c in &e.json_path {
        for v in c.equals.iter().chain(c.not_equals.iter()) {
            json_strings(v, &mut take);
        }
    }
    for c in e.headers.values() {
        for v in c.contains.iter().chain(c.equals.iter()) {
            take(v);
        }
    }
    names
}

/// Where a request uses a secret variable somewhere a secret may not go.
///
/// A secret may be in a header value, or in a string under a credential-named
/// JSON or form key ([`crate::redact::is_sensitive_body_key`]: `password`,
/// `token`, `apiKey`, `client_secret`, …; an array takes its parent's key).
/// Anywhere else (the URL, the query, a text body, an ordinary field) a
/// server can store it as data and hand it back on a later read, where no
/// rule would recognise it; an assertion would echo it. Returns the places
/// (`url`, `query q`, `body.note`, `text body`, `expect`), never values.
#[must_use]
pub fn secret_misplacements(req: &SavedRequest, is_secret: &dyn Fn(&str) -> bool) -> Vec<String> {
    let has = |s: &str| placeholders(s).iter().any(|n| is_secret(n));
    let mut out = Vec::new();
    if has(&req.url) {
        out.push("url".to_owned());
    }
    for (k, v) in &req.query {
        if has(v) {
            out.push(format!("query {k}"));
        }
    }
    match &req.body {
        Body::None => {}
        Body::Text { text, .. } => {
            if has(text) {
                out.push("text body".to_owned());
            }
        }
        Body::Form { form } => {
            for (k, v) in form {
                if has(v) && !crate::redact::is_sensitive_body_key(k) {
                    out.push(format!("body.{k}"));
                }
            }
        }
        Body::Json { json } => json_misplaced(json, None, "body", &has, &mut out),
    }
    if expect_names(&req.expect).iter().any(|n| is_secret(n)) {
        out.push("expect".to_owned());
    }
    out
}

fn json_misplaced(v: &Value, key: Option<&str>, at: &str, has: &dyn Fn(&str) -> bool, out: &mut Vec<String>) {
    match v {
        Value::String(s) => {
            if has(s) && !key.is_some_and(crate::redact::is_sensitive_body_key) {
                out.push(at.to_owned());
            }
        }
        Value::Array(a) => {
            for (i, x) in a.iter().enumerate() {
                json_misplaced(x, key, &format!("{at}[{i}]"), has, out);
            }
        }
        Value::Object(m) => {
            for (k, x) in m {
                json_misplaced(x, Some(k), &format!("{at}.{k}"), has, out);
            }
        }
        _ => {}
    }
}

fn json_strings(v: &Value, f: &mut dyn FnMut(&str)) {
    match v {
        Value::String(s) => f(s),
        Value::Array(a) => a.iter().for_each(|x| json_strings(x, f)),
        Value::Object(m) => m.values().for_each(|x| json_strings(x, f)),
        _ => {}
    }
}

// ── built-ins ────────────────────────────────────────────────────────────────

/// The generated built-ins of one run: fixed for the whole run, so `{{$uuid}}`
/// is the same everywhere in it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Builtins {
    pub uuid: String,
    /// Unix seconds.
    pub timestamp: u64,
    pub random_int: u32,
}

impl Builtins {
    /// Fresh values (a v4 UUID from the system RNG, the clock, 0..=1000).
    #[must_use]
    pub fn generate() -> Self {
        use ring::rand::{SecureRandom, SystemRandom};
        let mut b = [0u8; 18];
        let clock = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default();
        if SystemRandom::new().fill(&mut b).is_err() {
            // The RNG failing is not a reason to fail a request; the clock still varies.
            b[..16].copy_from_slice(&clock.as_nanos().to_le_bytes());
        }
        let mut u: [u8; 16] = [0; 16];
        u.copy_from_slice(&b[..16]);
        u[6] = (u[6] & 0x0f) | 0x40;
        u[8] = (u[8] & 0x3f) | 0x80;
        let hex = u.iter().fold(String::new(), |mut h, x| {
            let _ = write!(h, "{x:02x}");
            h
        });
        let uuid = format!("{}-{}-{}-{}-{}", &hex[0..8], &hex[8..12], &hex[12..16], &hex[16..20], &hex[20..32]);
        Self { uuid, timestamp: clock.as_secs(), random_int: u32::from(u16::from_le_bytes([b[16], b[17]])) % 1001 }
    }
}

// ── the context ──────────────────────────────────────────────────────────────

/// Every definition visible to one run, layered by precedence.
#[derive(Debug, Clone)]
pub struct VarContext {
    defs: BTreeMap<String, VarValue>,
    builtins: BTreeMap<String, String>,
}

impl VarContext {
    /// `env` is the chosen env (its `baseUrl` becomes `{{baseUrl}}`); its
    /// `vars` are read from `cfg.env_vars`. `run` are the call's own vars.
    #[must_use]
    pub fn new(cfg: &ProjectConfig, env: Option<&EnvConfig>, run: &BTreeMap<String, String>, builtins: &Builtins) -> Self {
        let mut defs = cfg.vars.clone();
        if let Some(e) = env {
            if let Some(vars) = cfg.env_vars.get(&e.name) {
                defs.extend(vars.clone());
            }
        }
        for (k, v) in run {
            defs.insert(k.clone(), VarValue::Plain(v.clone()));
        }
        // Built-ins are not definable: whatever a caller built by hand, `{{baseUrl}}` stays the env's.
        defs.retain(|k, _| !crate::project::reserved_var_name(k));
        let mut b = BTreeMap::new();
        b.insert("$uuid".to_owned(), builtins.uuid.clone());
        b.insert("$timestamp".to_owned(), builtins.timestamp.to_string());
        b.insert("$randomInt".to_owned(), builtins.random_int.to_string());
        if let Some(e) = env {
            b.insert("baseUrl".to_owned(), e.base_url.as_str().trim_end_matches('/').to_owned());
            b.insert("env".to_owned(), e.name.clone());
        }
        Self { defs, builtins: b }
    }

    /// Does this name resolve to a secret?
    #[must_use]
    pub fn is_secret(&self, name: &str) -> bool {
        matches!(self.defs.get(name), Some(VarValue::Secret(_)))
    }

    /// Resolve `names`. A secret is fetched through `secret(name, ref)`; its
    /// errors are passed on with the variable name, so they must not carry a value.
    ///
    /// # Errors
    ///
    /// `unresolved variables: a, b …` (names only), or a failed secret.
    pub fn resolve(&self, names: &BTreeSet<String>, secret: &mut dyn FnMut(&str, &SecretRef) -> Result<String, String>) -> Result<Resolved, String> {
        let missing: Vec<&str> = names.iter().filter(|n| !self.defs.contains_key(*n) && !self.builtins.contains_key(*n)).map(String::as_str).collect();
        if !missing.is_empty() {
            return Err(format!(
                "unresolved variables: {} (define them in .astral/config.json under vars or envs.<env>.vars, or pass vars)",
                missing.join(", ")
            ));
        }
        let mut out = Resolved::default();
        for n in names {
            match self.defs.get(n) {
                Some(VarValue::Plain(v)) => {
                    out.values.insert(n.clone(), v.clone());
                }
                Some(VarValue::Secret(r)) => {
                    let v = secret(n, r).map_err(|e| format!("variable {n}: {e}"))?;
                    if v.is_empty() {
                        return Err(format!("variable {n}: the secret is empty"));
                    }
                    out.values.insert(n.clone(), v);
                    out.secrets.insert(n.clone());
                }
                None => {
                    if let Some(v) = self.builtins.get(n) {
                        out.values.insert(n.clone(), v.clone());
                    }
                }
            }
        }
        Ok(out)
    }

    /// Resolve every variable `req` uses.
    ///
    /// # Errors
    ///
    /// See [`VarContext::resolve`]; and a request that uses a secret on the
    /// `tab` transport, which would put it into the page.
    pub fn resolve_request(&self, req: &SavedRequest, secret: &mut dyn FnMut(&str, &SecretRef) -> Result<String, String>) -> Result<Resolved, String> {
        let names = request_names(req);
        if req.transport == Transport::Tab {
            let used: Vec<&str> = names.iter().filter(|n| self.is_secret(n)).map(String::as_str).collect();
            if !used.is_empty() {
                return Err(format!("secret variables ({}) can only be sent with the direct transport, never through a tab", used.join(", ")));
            }
        }
        self.resolve(&names, secret)
    }
}

/// Resolved values of one run. Keep it out of anything that is logged.
#[derive(Clone, Default)]
pub struct Resolved {
    values: BTreeMap<String, String>,
    secrets: BTreeSet<String>,
}

// A secret must not reach a log through `{:?}`.
impl std::fmt::Debug for Resolved {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Resolved").field("names", &self.values.keys().collect::<Vec<_>>()).field("secrets", &self.secrets).finish()
    }
}

impl Resolved {
    /// Real values, for the wire.
    #[must_use]
    pub fn substitute(&self, s: &str) -> String {
        walk(s, &mut |n| self.values.get(n).cloned())
    }

    /// Secrets shown as [`MASK`], everything else real: for history, reports, output.
    #[must_use]
    pub fn mask(&self, s: &str) -> String {
        walk(s, &mut |n| if self.secrets.contains(n) { Some(MASK.to_owned()) } else { self.values.get(n).cloned() })
    }

    #[must_use]
    pub fn has_secrets(&self) -> bool {
        !self.secrets.is_empty()
    }

    /// The secret values, to be registered as literals to scrub
    /// (`redact::set_literal_secrets`).
    #[must_use]
    pub fn secret_values(&self) -> Vec<&str> {
        self.secrets.iter().filter_map(|n| self.values.get(n)).map(String::as_str).collect()
    }

    /// Names of the secret variables used.
    #[must_use]
    pub fn secret_names(&self) -> Vec<&str> {
        self.secrets.iter().map(String::as_str).collect()
    }

    /// `e` with its values' variables replaced (real values: an assertion is
    /// compared with them, and never shows them).
    #[must_use]
    pub fn expect(&self, e: &Expect) -> Expect {
        let f = |s: &str| self.substitute(s);
        let mut out = e.clone();
        out.contains = out.contains.map(|c| f(&c));
        for c in &mut out.json_path {
            c.equals = c.equals.as_ref().map(|v| map_json(v, &f));
            c.not_equals = c.not_equals.as_ref().map(|v| map_json(v, &f));
        }
        for c in out.headers.values_mut() {
            c.contains = c.contains.take().map(|v| f(&v));
            c.equals = c.equals.take().map(|v| f(&v));
        }
        out
    }

    /// The names of the secret variables `e` uses (an assertion may not).
    #[must_use]
    pub fn secrets_in_expect(&self, e: &Expect) -> Vec<String> {
        expect_names(e).into_iter().filter(|n| self.secrets.contains(n)).collect()
    }

    /// The request with real values.
    #[must_use]
    pub fn request(&self, req: &SavedRequest) -> ResolvedRequest {
        map_request(req, &|s| self.substitute(s))
    }

    /// The request with secrets masked: safe to store and show.
    #[must_use]
    pub fn masked_request(&self, req: &SavedRequest) -> ResolvedRequest {
        map_request(req, &|s| self.mask(s))
    }
}

fn map_request(req: &SavedRequest, f: &dyn Fn(&str) -> String) -> ResolvedRequest {
    let body = match &req.body {
        Body::None => Body::None,
        Body::Text { text, content_type } => Body::Text { text: f(text), content_type: content_type.clone() },
        Body::Form { form } => Body::Form { form: form.iter().map(|(k, v)| (k.clone(), f(v))).collect() },
        Body::Json { json } => Body::Json { json: map_json(json, f) },
    };
    ResolvedRequest {
        method: req.method.clone(),
        url: f(&req.url),
        query: req.query.iter().map(|(k, v)| (k.clone(), f(v))).collect(),
        headers: req.headers.iter().map(|(k, v)| (k.clone(), f(v))).collect(),
        body,
        transport: req.transport,
    }
}

fn map_json(v: &Value, f: &dyn Fn(&str) -> String) -> Value {
    match v {
        Value::String(s) => Value::String(f(s)),
        Value::Array(a) => Value::Array(a.iter().map(|x| map_json(x, f)).collect()),
        Value::Object(m) => Value::Object(m.iter().map(|(k, x)| (k.clone(), map_json(x, f))).collect()),
        other => other.clone(),
    }
}

/// A request with its variables replaced.
#[derive(Debug, Clone, PartialEq)]
pub struct ResolvedRequest {
    pub method: String,
    pub url: String,
    pub query: BTreeMap<String, String>,
    pub headers: BTreeMap<String, String>,
    pub body: Body,
    pub transport: Transport,
}

impl ResolvedRequest {
    /// The URL with `query` appended (percent-encoded).
    ///
    /// # Errors
    ///
    /// The URL is not an absolute http(s) URL.
    pub fn full_url(&self) -> Result<String, String> {
        let mut u = url::Url::parse(&self.url).map_err(|_| format!("{:?} is not an absolute URL (is {{{{baseUrl}}}} defined? pass an env)", strip_query_secrets(&self.url)))?;
        if !matches!(u.scheme(), "http" | "https") {
            return Err("only http and https URLs can be requested".into());
        }
        if !self.query.is_empty() {
            let mut pairs = u.query_pairs_mut();
            for (k, v) in &self.query {
                pairs.append_pair(k, v);
            }
        }
        Ok(u.to_string())
    }
}

/// A URL for an error message: its query dropped, since it may hold a secret.
fn strip_query_secrets(u: &str) -> &str {
    u.split(['?', '#']).next().unwrap_or(u)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::project::parse_config;

    fn cfg() -> ProjectConfig {
        parse_config(
            r#"{
              "vars": { "sku": "project-sku", "tenant": "project-tenant", "apiToken": { "local": "api.token" } },
              "envs": { "local": { "baseUrl": "http://127.0.0.1:4565/", "vars": { "tenant": "env-tenant" } },
                        "staging": { "baseUrl": "https://staging.example.test", "protected": true } }
            }"#,
        )
        .unwrap()
    }

    fn b() -> Builtins {
        Builtins { uuid: "00000000-0000-4000-8000-000000000000".into(), timestamp: 1_700_000_000, random_int: 7 }
    }

    fn names(v: &[&str]) -> BTreeSet<String> {
        v.iter().map(|s| (*s).to_owned()).collect()
    }

    fn no_secrets(_: &str, _: &SecretRef) -> Result<String, String> {
        Err("no secrets in this test".into())
    }

    #[test]
    fn placeholder_scanner() {
        assert_eq!(placeholders("{{a}}/x/{{ b }}?q={{a}}"), vec!["a", "b"]);
        assert_eq!(placeholders("{{}} {{ not valid }} {{ok"), Vec::<String>::new());
        assert_eq!(placeholders("{{$uuid}} {{a.b-c_d}}"), vec!["$uuid", "a.b-c_d"]);
        assert_eq!(strip_placeholders("Bearer {{t}}"), "Bearer ");
    }

    #[test]
    fn precedence_run_over_env_over_project_over_builtins() {
        let c = cfg();
        let env = c.envs.get("local");
        let run: BTreeMap<String, String> = [("sku".to_owned(), "run-sku".to_owned())].into();
        let ctx = VarContext::new(&c, env, &run, &b());
        let r = ctx.resolve(&names(&["sku", "tenant", "baseUrl", "env", "$randomInt"]), &mut no_secrets).unwrap();
        assert_eq!(r.substitute("{{sku}} {{tenant}} {{baseUrl}}/p {{env}} {{$randomInt}}"), "run-sku env-tenant http://127.0.0.1:4565/p local 7");
        // Without the run var and env: project level wins over nothing.
        let ctx = VarContext::new(&c, None, &BTreeMap::new(), &b());
        let r = ctx.resolve(&names(&["sku", "tenant"]), &mut no_secrets).unwrap();
        assert_eq!(r.substitute("{{sku}} {{tenant}}"), "project-sku project-tenant");
        // A var named like a built-in never shadows it (config, env and run level).
        let mut c2 = cfg();
        c2.vars.insert("baseUrl".into(), VarValue::Plain("http://override.test".into()));
        c2.vars.insert("env".into(), VarValue::Plain("evil".into()));
        let run: BTreeMap<String, String> = [("baseUrl".to_owned(), "http://run.test".to_owned())].into();
        let ctx = VarContext::new(&c2, c2.envs.get("local"), &run, &b());
        assert_eq!(ctx.resolve(&names(&["baseUrl", "env"]), &mut no_secrets).unwrap().substitute("{{baseUrl}} {{env}}"), "http://127.0.0.1:4565 local");
    }

    #[test]
    fn unresolved_variables_error_lists_names_only() {
        let c = cfg();
        let run: BTreeMap<String, String> = [("other".to_owned(), "fake-other-value".to_owned())].into();
        let ctx = VarContext::new(&c, c.envs.get("local"), &run, &b());
        let e = ctx.resolve(&names(&["sku", "missingOne", "missingTwo", "other"]), &mut no_secrets).unwrap_err();
        assert!(e.contains("missingOne") && e.contains("missingTwo"), "{e}");
        assert!(!e.contains("fake-other-value") && !e.contains("project-sku"), "{e}");
        assert!(!e.contains("sku,") && !e.contains("other,"), "{e}");
    }

    #[test]
    fn secrets_resolve_lazily_and_mask() {
        let c = cfg();
        let ctx = VarContext::new(&c, c.envs.get("local"), &BTreeMap::new(), &b());
        // Not used, never fetched.
        let r = ctx.resolve(&names(&["sku"]), &mut |_, _| panic!("must not fetch an unused secret")).unwrap();
        assert!(!r.has_secrets());
        let mut asked = Vec::new();
        let r = ctx
            .resolve(&names(&["apiToken", "sku"]), &mut |n, sr| {
                asked.push((n.to_owned(), sr.clone()));
                Ok("fake-token-value-1".to_owned())
            })
            .unwrap();
        assert_eq!(asked, vec![("apiToken".to_owned(), SecretRef::Local("api.token".into()))]);
        assert_eq!(r.substitute("Bearer {{apiToken}}"), "Bearer fake-token-value-1");
        assert_eq!(r.mask("Bearer {{apiToken}} {{sku}}"), format!("Bearer {MASK} project-sku"));
        assert_eq!(r.secret_values(), vec!["fake-token-value-1"]);
        assert!(!format!("{r:?}").contains("fake-token-value-1"));
        let e = ctx.resolve(&names(&["apiToken"]), &mut |_, _| Err("is not set".into())).unwrap_err();
        assert_eq!(e, "variable apiToken: is not set");
    }

    #[test]
    fn request_substitution_and_masking() {
        let c = cfg();
        let req = SavedRequest::parse(
            r#"{"version":1,"name":"n","method":"POST","url":"{{baseUrl}}/api/orders","query":{"t":"{{tenant}}"},
                "headers":{"authorization":"Bearer {{apiToken}}"},
                "body":{"type":"json","json":{"sku":"{{sku}}","qty":2,"nested":[{"id":"{{$uuid}}"}]}}}"#,
        )
        .unwrap();
        assert_eq!(request_names(&req), names(&["$uuid", "apiToken", "baseUrl", "sku", "tenant"]));
        let ctx = VarContext::new(&c, c.envs.get("local"), &BTreeMap::new(), &b());
        let r = ctx.resolve_request(&req, &mut |_, _| Ok("fake-token-value-2".into())).unwrap();
        let real = r.request(&req);
        assert_eq!(real.url, "http://127.0.0.1:4565/api/orders");
        assert_eq!(real.headers["authorization"], "Bearer fake-token-value-2");
        assert_eq!(real.full_url().unwrap(), "http://127.0.0.1:4565/api/orders?t=env-tenant");
        let Body::Json { json } = &real.body else { panic!("json body") };
        assert_eq!(json["nested"][0]["id"], "00000000-0000-4000-8000-000000000000");
        assert_eq!(json["qty"], 2);
        let masked = format!("{:?}", r.masked_request(&req));
        assert!(!masked.contains("fake-token-value-2") && masked.contains(MASK), "{masked}");
    }

    #[test]
    fn secret_on_the_tab_transport_is_refused() {
        let c = cfg();
        let req = SavedRequest::parse(r#"{"version":1,"name":"n","method":"GET","url":"{{baseUrl}}/x","headers":{"authorization":"Bearer {{apiToken}}"},"transport":"tab"}"#).unwrap();
        let ctx = VarContext::new(&c, c.envs.get("local"), &BTreeMap::new(), &b());
        let e = ctx.resolve_request(&req, &mut |_, _| panic!("must be refused before fetching")).unwrap_err();
        assert!(e.contains("apiToken") && e.contains("direct"), "{e}");
    }

    #[test]
    fn secret_misplacements_name_places_outside_headers_and_credential_fields() {
        let req = SavedRequest::parse(
            r#"{"version":1,"name":"n","method":"POST","url":"{{baseUrl}}/{{apiToken}}","query":{"q":"{{apiToken}}","sku":"{{sku}}"},
                "headers":{"authorization":"Bearer {{apiToken}}","x-note":"{{apiToken}}"},
                "body":{"type":"json","json":{"password":"{{apiToken}}","note":"{{apiToken}}","tokens":["{{apiToken}}"],"list":[{"x":"{{apiToken}}"}]}},
                "expect":{"contains":"{{apiToken}}"}}"#,
        )
        .unwrap();
        let secret = |n: &str| n == "apiToken";
        assert_eq!(secret_misplacements(&req, &secret), vec!["url", "query q", "body.list[0].x", "body.note", "expect"]);
        assert!(secret_misplacements(&req, &|_| false).is_empty());
        let form = SavedRequest::parse(r#"{"version":1,"name":"n","method":"POST","url":"u","body":{"type":"form","form":{"client_secret":"{{apiToken}}","comment":"{{apiToken}}"}}}"#).unwrap();
        assert_eq!(secret_misplacements(&form, &secret), vec!["body.comment"]);
        let text = SavedRequest::parse(r#"{"version":1,"name":"n","method":"POST","url":"u","body":{"type":"text","text":"password={{apiToken}}"}}"#).unwrap();
        assert_eq!(secret_misplacements(&text, &secret), vec!["text body"]);
    }

    #[test]
    fn full_url_errors_do_not_leak_the_query() {
        let r = ResolvedRequest { method: "GET".into(), url: "{{baseUrl}}/x?token=fake-query-secret".into(), query: BTreeMap::new(), headers: BTreeMap::new(), body: Body::None, transport: Transport::Auto };
        let e = r.full_url().unwrap_err();
        assert!(!e.contains("fake-query-secret"), "{e}");
    }

    #[test]
    fn builtins_shape() {
        let g = Builtins::generate();
        assert_eq!(g.uuid.len(), 36);
        assert_eq!(&g.uuid[14..15], "4");
        assert!(g.random_int <= 1000);
        assert!(g.timestamp > 1_700_000_000);
        assert_ne!(g.uuid, Builtins::generate().uuid);
    }
}
