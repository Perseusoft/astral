//! The saved request: `.astral/requests/<folder>/<id>.json`, version 1.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

use super::{expect, MAX_FILE_BYTES};

/// Where saved requests live, relative to the project root.
pub const REQUESTS_REL: &str = ".astral/requests";

const METHODS: &[&str] = &["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Body {
    #[default]
    None,
    Json {
        json: Value,
    },
    Text {
        text: String,
        #[serde(default, rename = "contentType", skip_serializing_if = "Option::is_none")]
        content_type: Option<String>,
    },
    /// An url-encoded form.
    Form {
        form: BTreeMap<String, String>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Transport {
    #[default]
    Auto,
    /// Sent by Rust, no cookies: the only transport that may carry secrets.
    Direct,
    /// Through a shared tab (`page_fetch`).
    Tab,
}

/// One status expectation: `201` or `"2xx"`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum StatusItem {
    Code(u16),
    Class(String),
}

/// `expect.status`: one item or a list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum StatusSpec {
    One(StatusItem),
    Many(Vec<StatusItem>),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct JsonPathCheck {
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub exists: Option<bool>,
    #[serde(default, deserialize_with = "some_value", skip_serializing_if = "Option::is_none")]
    pub equals: Option<Value>,
    #[serde(default, rename = "notEquals", deserialize_with = "some_value", skip_serializing_if = "Option::is_none")]
    pub not_equals: Option<Value>,
}

/// A present `null` is `Some(Null)`, an absent key is `None`.
fn some_value<'de, D: Deserializer<'de>>(d: D) -> Result<Option<Value>, D::Error> {
    Value::deserialize(d).map(Some)
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct HeaderCheck {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub contains: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub equals: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Expect {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<StatusSpec>,
    /// Compared with the median when a run is repeated.
    #[serde(default, rename = "maxMs", skip_serializing_if = "Option::is_none")]
    pub max_ms: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub contains: Option<String>,
    #[serde(default, rename = "jsonPath", skip_serializing_if = "Vec::is_empty")]
    pub json_path: Vec<JsonPathCheck>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub headers: BTreeMap<String, HeaderCheck>,
}

impl Expect {
    #[must_use]
    pub fn is_empty(&self) -> bool {
        *self == Self::default()
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SavedRequest {
    pub version: u32,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ticket: Option<String>,
    pub method: String,
    pub url: String,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub query: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub headers: BTreeMap<String, String>,
    #[serde(default)]
    pub body: Body,
    #[serde(default)]
    pub transport: Transport,
    #[serde(default, skip_serializing_if = "Expect::is_empty")]
    pub expect: Expect,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    /// Named variants of this request (#212). The request's own fields are the
    /// implicit `Default` scenario; see [`SavedRequest::resolve`].
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub scenarios: Vec<Scenario>,
}

/// At most this many scenarios per request.
pub const MAX_SCENARIOS: usize = 50;
/// A scenario name is 1 to this many characters.
pub const MAX_SCENARIO_NAME: usize = 80;
/// The name of the implicit scenario (the request's own fields).
pub const DEFAULT_SCENARIO: &str = "Default";

/// A named variant of a request, like an example of a Swagger operation: a
/// field that is present REPLACES the request's field wholesale (no merging),
/// an absent one inherits it.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Scenario {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub query: Option<BTreeMap<String, String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub headers: Option<BTreeMap<String, String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub body: Option<Body>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expect: Option<Expect>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
}

// ── ids ──────────────────────────────────────────────────────────────────────

/// A folder or file segment: 1-64 of `[a-z0-9-]`, not starting or ending with `-`.
#[must_use]
pub fn valid_segment(s: &str) -> bool {
    !s.is_empty() && s.len() <= 64 && !s.starts_with('-') && !s.ends_with('-') && s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// Folders nest at most this deep: `a/b/c/name` is the deepest id.
pub const MAX_FOLDER_DEPTH: usize = 3;

/// A folder path: 1 to [`MAX_FOLDER_DEPTH`] valid segments, `a`, `a/b` or `a/b/c`.
#[must_use]
pub fn valid_folder_path(p: &str) -> bool {
    let n = p.split('/').count();
    n <= MAX_FOLDER_DEPTH && p.split('/').all(valid_segment)
}

/// How many folder levels `p` has (`""` is 0). Not a validity check.
#[must_use]
pub fn folder_depth(p: &str) -> usize {
    if p.is_empty() { 0 } else { p.split('/').count() }
}

/// Why `p` is not a folder path, in words for the user.
///
/// # Errors
///
/// Too deep, or a segment that is not `a-z`, `0-9`, `-`.
pub fn check_folder_path(p: &str) -> Result<(), String> {
    if valid_folder_path(p) {
        return Ok(());
    }
    if p.split('/').all(valid_segment) {
        return Err(format!("{:?} is too deep: folders nest at most {MAX_FOLDER_DEPTH} levels", super::cap_chars(p, 200)));
    }
    Err(format!("{:?} is not a folder path: up to {MAX_FOLDER_DEPTH} names of 1-64 of a-z, 0-9, - separated by / (e.g. orders/admin)", super::cap_chars(p, 200)))
}

/// `name` or `a/b/c/name`: up to [`MAX_FOLDER_DEPTH`] folder levels, then the name.
#[must_use]
pub fn valid_id(id: &str) -> bool {
    match id.rsplit_once('/') {
        Some((folder, name)) => valid_folder_path(folder) && valid_segment(name),
        None => valid_segment(id),
    }
}

/// `(folder path, name)` of a valid id; the folder is `a/b` for `a/b/name`.
#[must_use]
pub fn split_id(id: &str) -> (Option<&str>, &str) {
    match id.rsplit_once('/') {
        Some((f, n)) => (Some(f), n),
        None => (None, id),
    }
}

/// `<root>/.astral/requests/<id>.json`.
///
/// # Errors
///
/// The id is not valid.
pub fn path_for(root: &Path, id: &str) -> Result<PathBuf, String> {
    if !valid_id(id) {
        return Err(format!("{id:?} is not a request id: use name or folder/name, up to {MAX_FOLDER_DEPTH} folder levels (a/b/c/name), each 1-64 of a-z, 0-9, - (e.g. orders/create-order)"));
    }
    Ok(root.join(REQUESTS_REL).join(format!("{id}.json")))
}

/// A readable id from a name: lower-case, other runs become `-`. A name with
/// no ASCII letter or digit (another script, only punctuation) becomes
/// `request-<8 hex of its hash>`, so two such names do not collide.
#[must_use]
pub fn slug(name: &str) -> String {
    slug_or(name, "request")
}

/// [`slug`] with the fallback word of the caller (`collection`).
#[must_use]
pub fn slug_or(name: &str, fallback: &str) -> String {
    let mut out = String::new();
    for c in name.chars().flat_map(char::to_lowercase) {
        if c.is_ascii_alphanumeric() {
            out.push(c);
        } else if !out.ends_with('-') && !out.is_empty() {
            out.push('-');
        }
    }
    let t: String = out.trim_end_matches('-').chars().take(64).collect();
    let t = t.trim_end_matches('-').to_owned();
    if !t.is_empty() {
        return t;
    }
    let name = name.trim();
    if name.is_empty() {
        return fallback.to_owned();
    }
    let d = Sha256::digest(name.as_bytes());
    format!("{fallback}-{:02x}{:02x}{:02x}{:02x}", d[0], d[1], d[2], d[3])
}

// ── parse and validate ───────────────────────────────────────────────────────

impl SavedRequest {
    /// Parse and validate a request file.
    ///
    /// # Errors
    ///
    /// Too large, not JSON, unknown key, wrong version, bad method, bad
    /// header name, a `jsonPath` or status that cannot be understood.
    pub fn parse(raw: &str) -> Result<Self, String> {
        if raw.len() > MAX_FILE_BYTES {
            return Err(format!("a request file is at most {} KB", MAX_FILE_BYTES / 1024));
        }
        let mut r: Self = serde_json::from_str(raw).map_err(|e| format!("not a valid request: {e}"))?;
        r.normalize()?;
        Ok(r)
    }

    /// Normalise (upper-case method, lower-case header names) and validate.
    ///
    /// # Errors
    ///
    /// See [`SavedRequest::parse`].
    pub fn normalize(&mut self) -> Result<(), String> {
        if self.version != 1 {
            return Err(format!("unsupported request version {} (this Astral reads 1)", self.version));
        }
        if self.name.trim().is_empty() || self.name.chars().count() > 120 {
            return Err("name must be 1-120 characters".into());
        }
        self.method = self.method.trim().to_ascii_uppercase();
        if !METHODS.contains(&self.method.as_str()) {
            return Err(format!("method {:?} is not one of {}", self.method, METHODS.join(", ")));
        }
        if self.url.trim().is_empty() {
            return Err("url is empty".into());
        }
        self.headers = normalize_headers(std::mem::take(&mut self.headers))?;
        self.expect.validate()?;
        self.normalize_scenarios()
    }

    fn normalize_scenarios(&mut self) -> Result<(), String> {
        if self.scenarios.len() > MAX_SCENARIOS {
            return Err(format!("a request has at most {MAX_SCENARIOS} scenarios"));
        }
        let mut seen: Vec<String> = Vec::new();
        for sc in &mut self.scenarios {
            let name = sc.name.trim().to_owned();
            if name.is_empty() || name.chars().count() > MAX_SCENARIO_NAME || name.chars().any(char::is_control) {
                return Err(format!("a scenario name is 1-{MAX_SCENARIO_NAME} characters with no control characters"));
            }
            let key = name.to_lowercase();
            if key == DEFAULT_SCENARIO.to_lowercase() {
                return Err(format!("{DEFAULT_SCENARIO:?} is the request itself: choose another scenario name"));
            }
            if seen.contains(&key) {
                return Err(format!("two scenarios are called {name:?} (names are compared ignoring case)"));
            }
            seen.push(key);
            sc.name = name;
            if let Some(h) = sc.headers.take() {
                sc.headers = Some(normalize_headers(h)?);
            }
            if let Some(e) = &sc.expect {
                e.validate().map_err(|e| format!("scenario {:?}: {e}", sc.name))?;
            }
        }
        Ok(())
    }

    /// The scenario names, in file order (not counting the implicit `Default`).
    #[must_use]
    pub fn scenario_names(&self) -> Vec<String> {
        self.scenarios.iter().map(|s| s.name.clone()).collect()
    }

    /// The request to send for a scenario: a copy without `scenarios`, in
    /// which every field the scenario sets replaces the request's own. `None`,
    /// an empty name or `Default` is the request as it is. Names match ignoring
    /// case. Every place that sends a saved request goes through this.
    ///
    /// # Errors
    ///
    /// The scenario does not exist; the message lists the ones that do.
    pub fn resolve(&self, scenario: Option<&str>) -> Result<SavedRequest, String> {
        self.resolve_named(scenario).map(|(r, _)| r)
    }

    /// [`SavedRequest::resolve`], and the scenario's name as the request
    /// stores it (`None` for the request itself), which a run records.
    ///
    /// # Errors
    ///
    /// As [`SavedRequest::resolve`].
    pub fn resolve_named(&self, scenario: Option<&str>) -> Result<(SavedRequest, Option<String>), String> {
        let mut out = self.clone();
        out.scenarios.clear();
        let wanted = scenario.map(str::trim).filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case(DEFAULT_SCENARIO));
        let Some(wanted) = wanted else { return Ok((out, None)) };
        let sc = self.scenarios.iter().find(|s| s.name == wanted).or_else(|| self.scenarios.iter().find(|s| s.name.eq_ignore_ascii_case(wanted)));
        let Some(sc) = sc else {
            let mut have = vec![DEFAULT_SCENARIO.to_owned()];
            have.extend(self.scenario_names());
            return Err(format!("no scenario {:?} in this request; available: {}", super::cap_chars(wanted, MAX_SCENARIO_NAME), have.join(", ")));
        };
        if let Some(q) = &sc.query {
            out.query.clone_from(q);
        }
        if let Some(h) = &sc.headers {
            out.headers.clone_from(h);
        }
        if let Some(b) = &sc.body {
            out.body = b.clone();
        }
        if let Some(e) = &sc.expect {
            out.expect = e.clone();
        }
        if let Some(n) = &sc.notes {
            out.notes = Some(n.clone());
        }
        Ok((out, Some(sc.name.clone())))
    }

    /// Where this request holds a literal that looks like a credential
    /// (a sensitive header, query parameter or JSON/form body key whose value
    /// is not a `{{variable}}`; a URL path segment or query value that looks
    /// generated ([`crate::redact::looks_secret`]); a webhook URL, whose
    /// address is itself the credential). Names the places only, never the
    /// values: `request_save` refuses these and suggests a variable.
    #[must_use]
    pub fn secret_literals(&self) -> Vec<String> {
        let mut out = url_secret_literals(&self.url);
        for (k, v) in &self.headers {
            if header_literal(k, v) {
                out.push(format!("header {k}"));
            }
        }
        for (k, v) in &self.query {
            if !is_only_variables(v) && (crate::redact::is_sensitive_query_param(k) || looks_secret_value(v)) {
                out.push(format!("query {k}"));
            }
        }
        match &self.body {
            Body::Json { json } => literal_json(json, "body", &mut out),
            Body::Form { form } => {
                for (k, v) in form {
                    if crate::redact::is_sensitive_body_key(k) && !is_only_variables(v) {
                        out.push(format!("body.{k}"));
                    }
                }
            }
            Body::Text { text, .. } => text_secret_literals(text, "body", &mut out),
            Body::None => {}
        }
        if let Some(n) = &self.notes {
            text_secret_literals(n, "notes", &mut out);
        }
        // A scenario is checked as the request it makes; what it inherits was checked above.
        for sc in &self.scenarios {
            if let Ok(eff) = self.resolve(Some(&sc.name)) {
                let base = out.clone();
                let shown = super::cap_chars(&sc.name, MAX_SCENARIO_NAME);
                out.extend(eff.secret_literals().into_iter().filter(|p| !base.contains(p)).map(|p| format!("scenario {shown:?}: {p}")));
            }
        }
        out
    }

    /// A one-line summary for lists: `orders/create-order POST {{baseUrl}}/api/orders expect=201,<800ms`.
    #[must_use]
    pub fn summary(&self, id: &str) -> String {
        let mut s = format!("{id} {} {}", self.method, self.url);
        let e = expect::expect_summary(&self.expect);
        if !e.is_empty() {
            s.push_str(" expect=");
            s.push_str(&e);
        }
        s
    }
}

const REDACTED_VALUE: &str = "[redacted]";

impl SavedRequest {
    /// A copy to show an agent: every literal that [`SavedRequest::secret_literals`]
    /// finds is replaced by `[redacted]`, in the request and in each scenario.
    /// Saving refuses such literals, so this only matters for a file edited by
    /// hand. The second value is the places that were masked.
    #[must_use]
    pub fn redacted(&self) -> (SavedRequest, Vec<String>) {
        let places = self.secret_literals();
        if places.is_empty() {
            return (self.clone(), places);
        }
        let mut out = self.clone();
        redact_url(&mut out.url);
        redact_map(&mut out.query, false);
        redact_map(&mut out.headers, true);
        redact_body(&mut out.body);
        redact_text(&mut out.notes);
        for sc in &mut out.scenarios {
            if let Some(q) = &mut sc.query {
                redact_map(q, false);
            }
            if let Some(h) = &mut sc.headers {
                redact_map(h, true);
            }
            if let Some(b) = &mut sc.body {
                redact_body(b);
            }
            redact_text(&mut sc.notes);
        }
        (out, places)
    }
}

fn redact_url(url: &mut String) {
    if !url_secret_literals(url).is_empty() {
        "[redacted: the url holds a credential]".clone_into(url);
    }
}

fn redact_map(m: &mut BTreeMap<String, String>, header: bool) {
    for (k, v) in m.iter_mut() {
        let hit = if header {
            header_literal(k, v)
        } else {
            !is_only_variables(v) && (crate::redact::is_sensitive_query_param(k) || looks_secret_value(v))
        };
        if hit {
            REDACTED_VALUE.clone_into(v);
        }
    }
}

fn redact_text(t: &mut Option<String>) {
    if t.as_deref().is_some_and(|s| !text_secret_places(s, "x").is_empty()) {
        *t = Some(REDACTED_VALUE.to_owned());
    }
}

fn redact_json(v: &mut Value) {
    match v {
        Value::Object(m) => {
            for (k, val) in m.iter_mut() {
                match val {
                    Value::String(s) if crate::redact::is_sensitive_body_key(k) && !is_only_variables(s) => REDACTED_VALUE.clone_into(s),
                    _ => redact_json(val),
                }
            }
        }
        Value::Array(a) => a.iter_mut().for_each(redact_json),
        Value::String(s) if known_format(s) => REDACTED_VALUE.clone_into(s),
        _ => {}
    }
}

fn redact_body(b: &mut Body) {
    match b {
        Body::Json { json } => redact_json(json),
        Body::Form { form } => {
            for (k, v) in form.iter_mut() {
                if crate::redact::is_sensitive_body_key(k) && !is_only_variables(v) {
                    REDACTED_VALUE.clone_into(v);
                }
            }
        }
        Body::Text { text, .. } => {
            if !text_secret_places(text, "x").is_empty() {
                REDACTED_VALUE.clone_into(text);
            }
        }
        Body::None => {}
    }
}

/// Lower-case, trim and check header names and values.
fn normalize_headers(headers: BTreeMap<String, String>) -> Result<BTreeMap<String, String>, String> {
    let mut out = BTreeMap::new();
    for (k, v) in headers {
        let k = k.trim().to_ascii_lowercase();
        if k.is_empty() || k.len() > 128 || !k.bytes().all(is_token_byte) {
            return Err(format!("header name {k:?} is not valid"));
        }
        if v.contains(['\r', '\n']) {
            return Err(format!("header {k} has a line break in its value"));
        }
        out.insert(k, v);
    }
    Ok(out)
}

/// A literal that looks generated, as [`crate::redact::looks_secret`], but
/// not an id format that is everywhere in REST paths: a UUID or a 24-hex
/// MongoDB `ObjectId`. `{{variables}}` in it are ignored.
#[must_use]
pub fn looks_secret_value(v: &str) -> bool {
    let v = v.trim();
    if v.is_empty() || v.contains("{{") {
        return false;
    }
    let hex = |s: &str| s.bytes().all(|b| b.is_ascii_hexdigit());
    let uuid = v.len() == 36 && v.split('-').map(str::len).eq([8, 4, 4, 4, 12]) && hex(&v.replace('-', ""));
    let object_id = v.len() == 24 && hex(v);
    !uuid && !object_id && crate::redact::looks_secret(v)
}

/// Is this a webhook URL (Slack, Discord, Microsoft Teams, Zapier), where
/// the address itself is the credential?
#[must_use]
pub fn is_webhook_url(u: &url::Url) -> bool {
    let Some(host) = u.host_str().map(|h| h.trim_end_matches('.').to_ascii_lowercase()) else { return false };
    let path = u.path().to_ascii_lowercase();
    match host.as_str() {
        "hooks.slack.com" | "hooks.zapier.com" => true,
        "discord.com" | "discordapp.com" | "ptb.discord.com" | "canary.discord.com" => path.starts_with("/api/webhooks/") || (path.starts_with("/api/v") && path.contains("/webhooks/")),
        "outlook.office.com" | "outlook.office365.com" => path.starts_with("/webhook"),
        h => h.ends_with(".webhook.office.com"),
    }
}

/// The literal credentials in a URL's own text: a webhook URL, a path
/// segment or a query value that looks generated, a sensitive query key.
fn url_secret_literals(url: &str) -> Vec<String> {
    let mut out = Vec::new();
    if is_only_variables(url) {
        return out;
    }
    if url::Url::parse(url).is_ok_and(|u| is_webhook_url(&u)) {
        out.push("url (a webhook URL: the address itself is the credential)".to_owned());
        return out;
    }
    // `https://user:pass@host/`: the userinfo is a credential, whatever it looks like.
    if let Some((_, rest)) = url.split_once("://") {
        let authority = rest.split(['/', '?', '#']).next().unwrap_or(rest);
        if let Some((userinfo, _)) = authority.rsplit_once('@') {
            if !userinfo.is_empty() && !super::vars::strip_placeholders(userinfo).trim_matches(':').is_empty() {
                out.push("url userinfo (user:password@host)".to_owned());
            }
        }
    }
    let no_fragment = url.split('#').next().unwrap_or(url);
    let (path_part, query) = match no_fragment.split_once('?') {
        Some((p, q)) => (p, Some(q)),
        None => (no_fragment, None),
    };
    // Past `scheme://host` when there is one; a templated URL starts at its text.
    let path = path_part.split_once("://").map_or(path_part, |(_, rest)| rest.find('/').map_or("", |i| &rest[i..]));
    for (i, seg) in path.split('/').filter(|s| !s.is_empty()).enumerate() {
        let decoded = percent_encoding_decode(seg);
        if looks_secret_value(&decoded) {
            out.push(format!("url path segment {}", i + 1));
        }
    }
    if let Some(q) = query {
        for (k, v) in url::form_urlencoded::parse(q.as_bytes()) {
            if !v.is_empty() && !is_only_variables(&v) && (crate::redact::is_sensitive_query_param(&k) || looks_secret_value(&v)) {
                out.push(format!("url query {k}"));
            }
        }
    }
    out
}

fn percent_encoding_decode(s: &str) -> String {
    url::form_urlencoded::parse(format!("x={}", s.replace('+', "%2B")).as_bytes()).next().map_or_else(|| s.to_owned(), |(_, v)| v.into_owned())
}

fn is_token_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b"!#$%&'*+-.^_`|~".contains(&b)
}

/// Header names whose value is a credential.
#[must_use]
pub fn header_is_credential(name: &str) -> bool {
    crate::capture::is_sensitive_header(name) || crate::redact::is_sensitive_body_key(name)
}

/// A header whose value is a literal credential: by its name, or by a known
/// credential format in the value under any name.
fn header_literal(name: &str, value: &str) -> bool {
    if value.trim().is_empty() || is_only_variables(value) {
        return false;
    }
    (header_is_credential(name) && !has_variable_after_scheme(value)) || known_format(value)
}

/// Does the text hold a credential of a known shape (a JWT, `Bearer <run>`,
/// `ghp_`, `sk-`, ...)?
fn known_format(v: &str) -> bool {
    crate::redact::redact_secret_values(v) != v
}

fn is_only_variables(v: &str) -> bool {
    !super::vars::placeholders(v).is_empty() && super::vars::strip_placeholders(v).trim().is_empty()
}

/// `Bearer {{token}}`: a scheme word and then a variable.
fn has_variable_after_scheme(v: &str) -> bool {
    match v.trim().split_once(' ') {
        Some((scheme, rest)) => scheme.bytes().all(|b| b.is_ascii_alphabetic()) && is_only_variables(rest),
        None => false,
    }
}

/// The places in free text (`at` names it) that look like a credential.
#[must_use]
pub fn text_secret_places(text: &str, at: &str) -> Vec<String> {
    let mut out = Vec::new();
    text_secret_literals(text, at, &mut out);
    out
}

/// A text body or the notes: JSON is checked key by key; `a=b&c=d` pairs by
/// key; anything else for a known credential format and for words that look
/// generated. Names the place (`at`) only.
fn text_secret_literals(text: &str, at: &str, out: &mut Vec<String>) {
    if text.trim().is_empty() {
        return;
    }
    let before = out.len();
    let known_format = || crate::redact::redact_secret_values(text) != text;
    if let Ok(v @ (Value::Object(_) | Value::Array(_))) = serde_json::from_str::<Value>(text) {
        // Structured: the keys say what is a credential; ids and hashes in values are normal.
        literal_json(&v, at, out);
        if out.len() == before && known_format() {
            out.push(format!("{at} (text)"));
        }
        return;
    }
    for pair in text.split(['&', '\n']) {
        if let Some((k, v)) = pair.split_once('=') {
            let k = k.trim();
            if crate::redact::is_sensitive_body_key(k) && !v.trim().is_empty() && !is_only_variables(v.trim()) {
                out.push(format!("{at}.{k}"));
            }
        }
    }
    if out.len() == before {
        let delim = |c: char| c.is_whitespace() || matches!(c, ',' | '"' | '\'' | '<' | '>' | '(' | ')' | '{' | '}' | '[' | ']' | ';' | '&' | '=' | ':' | '`');
        if text.split(delim).any(looks_secret_value) || known_format() {
            out.push(format!("{at} (text)"));
        }
    }
}

fn literal_json(v: &Value, at: &str, out: &mut Vec<String>) {
    match v {
        Value::Object(m) => {
            for (k, val) in m {
                let here = format!("{at}.{k}");
                match val {
                    Value::String(s) if crate::redact::is_sensitive_body_key(k) && !is_only_variables(s) => out.push(here),
                    _ => literal_json(val, &here, out),
                }
            }
        }
        Value::Array(a) => {
            for (i, val) in a.iter().enumerate() {
                literal_json(val, &format!("{at}[{i}]"), out);
            }
        }
        // A value of a known credential format, under any key or in an array.
        Value::String(s) if known_format(s) => out.push(at.to_owned()),
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const FULL: &str = r#"{
      "version": 1, "name": "Create order", "ticket": "Perseusoft/astral#173",
      "method": "post", "url": "{{baseUrl}}/api/orders",
      "query": { "dryRun": "true" },
      "headers": { "Content-Type": "application/json", "authorization": "Bearer {{apiToken}}" },
      "body": { "type": "json", "json": { "sku": "{{sku}}", "qty": 2 } },
      "transport": "auto",
      "expect": { "status": 201, "maxMs": 800, "contains": "pending",
                  "jsonPath": [ { "path": "$.id", "exists": true }, { "path": "$.status", "equals": "pending" } ],
                  "headers": { "content-type": { "contains": "json" } } },
      "notes": "Replays the body from the issue."
    }"#;

    #[test]
    fn parses_the_documented_shape_and_round_trips() {
        let r = SavedRequest::parse(FULL).unwrap();
        assert_eq!(r.method, "POST");
        assert!(r.headers.contains_key("content-type"), "header names are lower-cased");
        assert_eq!(r.expect.status, Some(StatusSpec::One(StatusItem::Code(201))));
        assert_eq!(r.expect.json_path.len(), 2);
        let again = SavedRequest::parse(&serde_json::to_string(&r).unwrap()).unwrap();
        assert_eq!(r, again);
        assert!(r.secret_literals().is_empty(), "{:?}", r.secret_literals());
    }

    #[test]
    fn body_forms_and_defaults() {
        let r = SavedRequest::parse(r#"{"version":1,"name":"n","method":"GET","url":"http://127.0.0.1/x"}"#).unwrap();
        assert_eq!(r.body, Body::None);
        assert_eq!(r.transport, Transport::Auto);
        let t = SavedRequest::parse(r#"{"version":1,"name":"n","method":"PUT","url":"u","body":{"type":"text","text":"hi","contentType":"text/plain"}}"#).unwrap();
        assert!(matches!(t.body, Body::Text { .. }));
        let f = SavedRequest::parse(r#"{"version":1,"name":"n","method":"POST","url":"u","body":{"type":"form","form":{"a":"1"}}}"#).unwrap();
        assert!(matches!(f.body, Body::Form { .. }));
    }

    #[test]
    fn rejects_bad_files() {
        for bad in [
            r#"{"version":2,"name":"n","method":"GET","url":"u"}"#,
            r#"{"version":1,"name":"n","method":"TRACE","url":"u"}"#,
            r#"{"version":1,"name":"n","method":"GET","url":""}"#,
            r#"{"version":1,"name":"n","method":"GET","url":"u","extra":1}"#,
            r#"{"version":1,"name":"n","method":"GET","url":"u","headers":{"bad name":"x"}}"#,
            r#"{"version":1,"name":"n","method":"GET","url":"u","headers":{"x":"a\r\nb: c"}}"#,
            r#"{"version":1,"name":"n","method":"GET","url":"u","expect":{"status":"2x"}}"#,
            r#"{"version":1,"name":"n","method":"GET","url":"u","expect":{"jsonPath":[{"path":"$..a","exists":true}]}}"#,
            "not json",
        ] {
            assert!(SavedRequest::parse(bad).is_err(), "{bad}");
        }
        let big = format!(r#"{{"version":1,"name":"n","method":"GET","url":"u","notes":"{}"}}"#, "a".repeat(MAX_FILE_BYTES));
        assert!(SavedRequest::parse(&big).unwrap_err().contains("KB"));
    }

    #[test]
    fn id_and_segment_validation() {
        for ok in ["create-order", "orders/create-order", "a/b", "a1", "0/9", "a/b/c", "a/b/c/d"] {
            assert!(valid_id(ok), "{ok}");
        }
        for bad in ["", "/", "a/", "/a", "a/b/c/d/e", "a/b/c/D", "A", "a_b", "a b", "../x", "a/..", "-a", "a-", "a//b", "a\\b", "a.b", &"x".repeat(65)] {
            assert!(!valid_id(bad), "{bad:?}");
        }
        assert_eq!(split_id("orders/create-order"), (Some("orders"), "create-order"));
        assert_eq!(split_id("solo"), (None, "solo"));
        assert_eq!(split_id("a/b/c/name"), (Some("a/b/c"), "name"));
        for ok in ["a", "a/b", "a/b/c"] {
            assert!(valid_folder_path(ok), "{ok}");
        }
        for bad in ["", "/", "a/", "/a", "a//b", "a/b/c/d", "A/b", "a/../b", "a/-b"] {
            assert!(!valid_folder_path(bad), "{bad:?}");
        }
        assert!(check_folder_path("a/b/c/d").unwrap_err().contains("folders nest at most 3 levels"));
        assert!(check_folder_path("a/B").unwrap_err().contains("not a folder path"));
        assert_eq!((folder_depth(""), folder_depth("a"), folder_depth("a/b/c")), (0, 1, 3));
        let p = path_for(Path::new("/p"), "orders/create-order").unwrap();
        assert!(p.ends_with(".astral/requests/orders/create-order.json"));
        assert!(path_for(Path::new("/p"), "../etc/passwd").is_err());
        assert_eq!(slug("Create  Order #2!"), "create-order-2");
        assert_eq!(slug("  "), "request");
        let (a, b) = (slug("日本語"), slug("!!!"));
        assert!(a.starts_with("request-") && valid_id(&a) && a != b && slug("日本語") == a, "{a} {b}");
        assert!(slug_or("日本語", "collection").starts_with("collection-"));
        assert!(valid_id(&slug("Ünï Ñame")));
    }

    #[test]
    fn secret_literals_name_places_not_values() {
        let r = SavedRequest::parse(
            r#"{"version":1,"name":"n","method":"POST","url":"u",
                "query":{"api_key":"fake-literal-1"},
                "headers":{"authorization":"Bearer fake-literal-2","x-trace":"fine","x-api-key":"{{apiKey}}"},
                "body":{"type":"json","json":{"user":{"password":"fake-literal-3"},"note":"ok"}}}"#,
        )
        .unwrap();
        let found = r.secret_literals();
        assert_eq!(found, vec!["header authorization", "query api_key", "body.user.password"]);
        assert!(!found.join(" ").contains("fake-literal"));
    }

    #[test]
    fn a_text_body_and_the_notes_are_checked_too() {
        let with = |body: &str, notes: &str| {
            let raw = serde_json::json!({"version": 1, "name": "T", "method": "POST", "url": "{{baseUrl}}/x", "body": {"type": "text", "text": body}, "notes": notes});
            SavedRequest::parse(&raw.to_string()).unwrap().secret_literals()
        };
        // A raw form, JSON as text, a bare token and a known format.
        assert_eq!(with("grant_type=password&password=Fake-pass-12345", ""), ["body.password"]);
        assert_eq!(with(r#"{"client_secret":"Fake-value-12345"}"#, ""), ["body.client_secret"]);
        assert_eq!(with("Zq7-fake-seed-value-4471", ""), ["body (text)"]);
        assert_eq!(with("hello", "use token Zq7-fake-seed-value-4471 for this"), ["notes (text)"]);
        assert_eq!(with("", "Bearer abcdefghijklmnop1234567890"), ["notes (text)"]);
        // Variables, words and ids are fine.
        assert!(with("password={{pw}}&user=ann", "Replays the body from the issue; see Perseusoft/astral#173.").is_empty());
        assert!(with(r#"{"sku":"sku-9f8e7d6c5b4a3f2e1d0c"}"#, "").is_empty());
        // The place is named, the value never.
        assert!(!format!("{:?}", with("Zq7-fake-seed-value-4471", "")).contains("Zq7"));
    }

    /// A fake key of a known format, assembled at run time so no literal sits in the source.
    fn fake_key() -> String {
        format!("gh{}_{}", "p", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4")
    }

    #[test]
    fn userinfo_and_known_formats_in_json_and_headers_are_literals() {
        let key = fake_key();
        let parse = |v: serde_json::Value| SavedRequest::parse(&v.to_string()).unwrap();
        let base = |url: &str| json!({"version": 1, "name": "n", "method": "GET", "url": url});
        assert_eq!(parse(base("https://ann:fakepw@api.example.test/x")).secret_literals(), vec!["url userinfo (user:password@host)"]);
        assert_eq!(parse(base("https://{{user}}:{{pass}}@api.example.test/x")).secret_literals().len(), 0, "variables are fine");
        assert!(parse(base("https://api.example.test/a@b")).secret_literals().is_empty(), "an @ in the path is not userinfo");
        let mut v = base("{{baseUrl}}/x");
        v["headers"] = json!({"x-trace": format!("t {key}")});
        v["body"] = json!({"type": "json", "json": {"note": key, "list": [key.clone(), "ok"], "sku": "sku-1"}});
        let r = parse(v);
        assert_eq!(r.secret_literals(), vec!["header x-trace", "body.list[0]", "body.note"]);
        let (shown, masked) = r.redacted();
        assert_eq!(masked.len(), 3);
        assert!(!serde_json::to_string(&shown).unwrap().contains("A1b2C3d4"), "{shown:?}");
        assert!(serde_json::to_string(&shown).unwrap().contains("sku-1"));
    }

    #[test]
    fn secret_literals_look_at_the_url_text_and_webhooks() {
        let parse = |url: &str| SavedRequest::parse(&format!(r#"{{"version":1,"name":"n","method":"POST","url":"{url}"}}"#)).unwrap();
        assert_eq!(parse("https://api.example.test/share/fakeA1b2C3d4E5f6G7h8/x").secret_literals(), vec!["url path segment 2"]);
        assert_eq!(parse("{{baseUrl}}/files/fakeA1b2C3d4E5f6G7h8").secret_literals(), vec!["url path segment 3"]);
        assert_eq!(parse("{{baseUrl}}/x?api_key=plain&page=2&s=fakeZ9y8X7w6V5u4T3s2").secret_literals(), vec!["url query api_key", "url query s"]);
        for hook in ["https://hooks.slack.com/services/T0FAKE/B0FAKE/fakeHook01", "https://discord.com/api/webhooks/1/fake-x", "https://acme.webhook.office.com/webhookb2/x", "https://hooks.zapier.com/hooks/catch/1/x/"] {
            let found = parse(hook).secret_literals();
            assert!(found.len() == 1 && found[0].starts_with("url (a webhook URL"), "{hook}: {found:?}");
        }
        // Ordinary ids and variables are not credentials.
        for fine in ["{{baseUrl}}/orders/3f2b9c1e-8d7a-4b6c-9e5f-0a1b2c3d4e5f", "{{baseUrl}}/o/507f1f77bcf86cd799439011", "{{baseUrl}}/v1/report-2024-01-01.pdf", "{{webhookUrl}}", "{{baseUrl}}/x?t={{token}}", "https://discord.com/channels/1/2"] {
            assert!(parse(fine).secret_literals().is_empty(), "{fine}: {:?}", parse(fine).secret_literals());
        }
        // A secret-looking value in the query map, whatever its key.
        let q = SavedRequest::parse(r#"{"version":1,"name":"n","method":"GET","url":"u","query":{"s":"fakeZ9y8X7w6V5u4T3s2","page":"2"}}"#).unwrap();
        assert_eq!(q.secret_literals(), vec!["query s"]);
    }

    const WITH_SCENARIOS: &str = r#"{
      "version": 1, "name": "Create order", "method": "POST", "url": "{{baseUrl}}/api/orders",
      "query": { "dryRun": "true" },
      "headers": { "content-type": "application/json" },
      "body": { "type": "json", "json": { "sku": "A" } },
      "expect": { "status": 201 },
      "notes": "base",
      "scenarios": [
        { "name": "Empty cart", "body": { "type": "json", "json": { "items": [] } }, "expect": { "status": 422 } },
        { "name": "No query", "query": {}, "notes": "drops dryRun" },
        { "name": "Other headers", "headers": { "X-Trace": "1" } }
      ]
    }"#;

    #[test]
    fn a_scenario_field_replaces_the_base_field_and_an_absent_one_inherits() {
        let r = SavedRequest::parse(WITH_SCENARIOS).unwrap();
        assert_eq!(r.scenario_names(), ["Empty cart", "No query", "Other headers"]);
        // Default: the request itself, whatever the spelling.
        for none in [None, Some(""), Some("default"), Some(" DEFAULT ")] {
            let d = r.resolve(none).unwrap();
            assert!(d.scenarios.is_empty());
            assert_eq!((d.body.clone(), d.expect.clone(), d.query.len()), (r.body.clone(), r.expect.clone(), 1));
        }
        assert_eq!(r.resolve_named(None).unwrap().1, None);
        // Replace: body and expect; inherit: query, headers, notes, method, url.
        let (e, name) = r.resolve_named(Some("empty cart")).unwrap();
        assert_eq!(name.as_deref(), Some("Empty cart"), "stored spelling, matched ignoring case");
        assert_eq!(e.body, Body::Json { json: serde_json::json!({"items": []}) });
        assert_eq!(e.expect.status, Some(StatusSpec::One(StatusItem::Code(422))));
        assert_eq!((e.query.len(), e.headers.len(), e.notes.as_deref(), e.url.as_str()), (1, 1, Some("base"), "{{baseUrl}}/api/orders"));
        // Wholesale, never merged: an empty map replaces the base query.
        let n = r.resolve(Some("No query")).unwrap();
        assert!(n.query.is_empty() && n.notes.as_deref() == Some("drops dryRun"));
        assert_eq!(n.body, r.body);
        // Headers are normalised like the base ones and replace them all.
        let h = r.resolve(Some("Other headers")).unwrap();
        assert_eq!(h.headers.keys().collect::<Vec<_>>(), ["x-trace"]);
        // The scenario list never travels with the request that is sent.
        assert!(h.scenarios.is_empty());
    }

    #[test]
    fn an_unknown_scenario_lists_the_available_ones() {
        let r = SavedRequest::parse(WITH_SCENARIOS).unwrap();
        let e = r.resolve(Some("nope")).unwrap_err();
        assert_eq!(e, r#"no scenario "nope" in this request; available: Default, Empty cart, No query, Other headers"#);
        let plain = SavedRequest::parse(r#"{"version":1,"name":"n","method":"GET","url":"u"}"#).unwrap();
        assert!(plain.resolve(Some("x")).unwrap_err().ends_with("available: Default"));
        assert!(plain.resolve(Some("Default")).is_ok());
    }

    #[test]
    fn scenario_names_and_counts_are_validated() {
        let with = |scenarios: Value| SavedRequest::parse(&serde_json::json!({"version": 1, "name": "n", "method": "GET", "url": "u", "scenarios": scenarios}).to_string());
        assert!(with(serde_json::json!([{"name": "  Spaced  "}])).unwrap().scenario_names() == ["Spaced"], "trimmed");
        let long = "x".repeat(MAX_SCENARIO_NAME);
        assert!(with(serde_json::json!([{ "name": long }])).is_ok());
        let too_long = "x".repeat(MAX_SCENARIO_NAME + 1);
        for bad in [
            serde_json::json!([{"name": ""}]),
            serde_json::json!([{"name": "   "}]),
            serde_json::json!([{ "name": too_long }]),
            serde_json::json!([{"name": "Default"}]),
            serde_json::json!([{"name": "default"}]),
            serde_json::json!([{"name": "A"}, {"name": "a"}]),
            serde_json::json!([{"name": "A\nB"}]),
            serde_json::json!([{"name": "A", "bogus": 1}]),
            serde_json::json!([{"name": "A", "headers": {"bad name": "x"}}]),
            serde_json::json!([{"name": "A", "headers": {"x": "a\r\nb: c"}}]),
            serde_json::json!([{"name": "A", "expect": {"status": "2x"}}]),
            serde_json::json!([{"name": "A", "body": {"type": "nope"}}]),
        ] {
            assert!(with(bad.clone()).is_err(), "{bad}");
        }
        let fifty: Vec<Value> = (0..MAX_SCENARIOS).map(|i| serde_json::json!({"name": format!("s{i}")})).collect();
        assert!(with(Value::Array(fifty.clone())).is_ok());
        let mut over = fifty;
        over.push(serde_json::json!({"name": "one more"}));
        assert!(with(Value::Array(over)).unwrap_err().contains("at most 50"));
    }

    #[test]
    fn a_request_file_without_scenarios_loads_and_round_trips_byte_identical() {
        // The shape Astral wrote before scenarios existed.
        let old = "{\n  \"version\": 1,\n  \"name\": \"Create order\",\n  \"ticket\": \"Perseusoft/astral#173\",\n  \"method\": \"POST\",\n  \"url\": \"{{baseUrl}}/api/orders\",\n  \"query\": {\n    \"dryRun\": \"true\"\n  },\n  \"headers\": {\n    \"content-type\": \"application/json\"\n  },\n  \"body\": {\n    \"type\": \"json\",\n    \"json\": {\n      \"qty\": 2\n    }\n  },\n  \"transport\": \"direct\",\n  \"expect\": {\n    \"status\": 201\n  },\n  \"notes\": \"n\"\n}\n";
        let r = SavedRequest::parse(old).unwrap();
        assert!(r.scenarios.is_empty());
        let mut again = serde_json::to_string_pretty(&r).unwrap();
        again.push('\n');
        assert_eq!(again, old, "no `scenarios` key appears when there are none");
        // And a file with scenarios round-trips too.
        let with = SavedRequest::parse(WITH_SCENARIOS).unwrap();
        assert_eq!(SavedRequest::parse(&serde_json::to_string(&with).unwrap()).unwrap(), with);
    }

    #[test]
    fn a_credential_literal_in_a_scenario_is_named_and_never_shown() {
        let r = SavedRequest::parse(
            r#"{"version":1,"name":"n","method":"POST","url":"{{baseUrl}}/x",
                "headers":{"authorization":"Bearer {{apiToken}}"},
                "scenarios":[
                  {"name":"Bad header","headers":{"authorization":"Bearer fake-literal-9"}},
                  {"name":"Bad body","body":{"type":"json","json":{"password":"fake-literal-8"}}},
                  {"name":"Fine","body":{"type":"json","json":{"qty":1}}}]}"#,
        )
        .unwrap();
        let found = r.secret_literals();
        assert_eq!(found, vec!["scenario \"Bad header\": header authorization", "scenario \"Bad body\": body.password"]);
        assert!(!found.join(" ").contains("fake-literal"));
    }

    #[test]
    fn summary_line() {
        let r = SavedRequest::parse(FULL).unwrap();
        assert_eq!(r.summary("orders/create-order"), "orders/create-order POST {{baseUrl}}/api/orders expect=201,<800ms,contains,jsonPath×2,headers×1");
    }
}
