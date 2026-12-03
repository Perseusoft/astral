//! The saved request: `.astral/requests/<folder>/<id>.json`, version 1.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;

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
}

// ── ids ──────────────────────────────────────────────────────────────────────

/// A folder or file segment: 1-64 of `[a-z0-9-]`, not starting or ending with `-`.
#[must_use]
pub fn valid_segment(s: &str) -> bool {
    !s.is_empty() && s.len() <= 64 && !s.starts_with('-') && !s.ends_with('-') && s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// `name` or `folder/name`: at most one folder level.
#[must_use]
pub fn valid_id(id: &str) -> bool {
    let mut parts = id.split('/');
    let (Some(a), b, None) = (parts.next(), parts.next(), parts.next()) else { return false };
    valid_segment(a) && b.is_none_or(valid_segment)
}

/// `(folder, name)` of a valid id.
#[must_use]
pub fn split_id(id: &str) -> (Option<&str>, &str) {
    match id.split_once('/') {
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
        return Err(format!("{id:?} is not a request id: use name or folder/name, each 1-64 of a-z, 0-9, - (e.g. orders/create-order)"));
    }
    Ok(root.join(REQUESTS_REL).join(format!("{id}.json")))
}

/// A readable id from a name: lower-case, other runs become `-`.
#[must_use]
pub fn slug(name: &str) -> String {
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
    if t.is_empty() { "request".into() } else { t }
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
        let headers = std::mem::take(&mut self.headers);
        for (k, v) in headers {
            let k = k.trim().to_ascii_lowercase();
            if k.is_empty() || k.len() > 128 || !k.bytes().all(is_token_byte) {
                return Err(format!("header name {k:?} is not valid"));
            }
            if v.contains(['\r', '\n']) {
                return Err(format!("header {k} has a line break in its value"));
            }
            self.headers.insert(k, v);
        }
        self.expect.validate()
    }

    /// Where this request holds a literal that looks like a credential
    /// (a sensitive header, query parameter or JSON/form body key whose value
    /// is not a `{{variable}}`). Names the places only, never the values:
    /// `request_save` refuses these and suggests a variable.
    #[must_use]
    pub fn secret_literals(&self) -> Vec<String> {
        let mut out = Vec::new();
        for (k, v) in &self.headers {
            if header_is_credential(k) && !v.trim().is_empty() && !is_only_variables(v) && !has_variable_after_scheme(v) {
                out.push(format!("header {k}"));
            }
        }
        for (k, v) in &self.query {
            if crate::redact::is_sensitive_query_param(k) && !is_only_variables(v) {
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
            Body::Text { .. } | Body::None => {}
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

fn is_token_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b"!#$%&'*+-.^_`|~".contains(&b)
}

/// Header names whose value is a credential.
#[must_use]
pub fn header_is_credential(name: &str) -> bool {
    crate::capture::is_sensitive_header(name) || crate::redact::is_sensitive_body_key(name)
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
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
        for ok in ["create-order", "orders/create-order", "a/b", "a1", "0/9"] {
            assert!(valid_id(ok), "{ok}");
        }
        for bad in ["", "/", "a/", "/a", "a/b/c", "A", "a_b", "a b", "../x", "a/..", "-a", "a-", "a//b", "a\\b", "a.b", &"x".repeat(65)] {
            assert!(!valid_id(bad), "{bad:?}");
        }
        assert_eq!(split_id("orders/create-order"), (Some("orders"), "create-order"));
        assert_eq!(split_id("solo"), (None, "solo"));
        let p = path_for(Path::new("/p"), "orders/create-order").unwrap();
        assert!(p.ends_with(".astral/requests/orders/create-order.json"));
        assert!(path_for(Path::new("/p"), "../etc/passwd").is_err());
        assert_eq!(slug("Create  Order #2!"), "create-order-2");
        assert_eq!(slug("!!!"), "request");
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
    fn summary_line() {
        let r = SavedRequest::parse(FULL).unwrap();
        assert_eq!(r.summary("orders/create-order"), "orders/create-order POST {{baseUrl}}/api/orders expect=201,<800ms,contains,jsonPath×2,headers×1");
    }
}
