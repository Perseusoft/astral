//! Importing a request from what a person pastes: a curl command, a HAR entry
//! (or a whole HAR: its first entry), a `{method, url, headers, body}` object
//! or a bare JSON document (which becomes the body).
//!
//! Nothing that looks like a credential is kept: a sensitive header, query
//! parameter or body key becomes a `{{variable}}` (`authorization: Bearer x`
//! becomes `Bearer {{authToken}}`, `-u user:pass` becomes
//! `Basic {{basicAuth}}`) and is listed in [`Imported::variables`] for the
//! user to define. The credential itself is dropped.

use std::collections::BTreeMap;

use serde_json::Value;
use url::Url;

use super::model::{header_is_credential, is_webhook_url, looks_secret_value, Body, Expect, SavedRequest, Transport};
use super::vars::{placeholders, strip_placeholders};

/// A variable the request now refers to and the user must define.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct NewVar {
    pub name: String,
    pub hint: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Imported {
    pub request: SavedRequest,
    /// Variables to define (as keychain secrets), in order of appearance.
    pub variables: Vec<NewVar>,
    /// What the pasted text did not say and the caller must ask: `"method"`, `"url"`.
    pub missing: Vec<&'static str>,
    /// Things dropped or assumed, one line each.
    pub notes: Vec<String>,
}

#[derive(Debug, Clone, Default)]
pub struct ImportOptions<'a> {
    /// The chosen env's `baseUrl`: a URL under it becomes `{{baseUrl}}/…`.
    pub base_url: Option<&'a str>,
}

/// Import whatever was pasted.
///
/// # Errors
///
/// Empty text, text that is neither curl nor JSON, an unterminated quote, a
/// feature v1 does not have (multipart, data read from a file), a method that
/// is not supported, or a request that fails validation.
pub fn import(text: &str, opts: &ImportOptions<'_>) -> Result<Imported, String> {
    let t = text.trim();
    if t.is_empty() {
        return Err("nothing to import: paste a curl command, a HAR entry, a request object or a JSON body".into());
    }
    let t = t.strip_prefix("$ ").unwrap_or(t).trim_start();
    let first = t.split_whitespace().next().unwrap_or("");
    if first == "curl" || first == "curl.exe" {
        return from_curl(t, opts);
    }
    let v: Value = serde_json::from_str(t).map_err(|_| "not a curl command and not valid JSON".to_owned())?;
    from_json(v, opts)
}

/// Import an already parsed JSON value: HAR (whole or one entry), request
/// object, or a bare body.
///
/// # Errors
///
/// See [`import`].
pub fn from_json(v: Value, opts: &ImportOptions<'_>) -> Result<Imported, String> {
    if let Value::Object(o) = &v {
        if let Some(log) = o.get("log") {
            let entry = log.get("entries").and_then(Value::as_array).and_then(|a| a.first()).ok_or("the HAR has no entries")?;
            return from_har_entry(entry, opts);
        }
        if o.get("request").is_some_and(|r| r.get("url").is_some()) {
            return from_har_entry(&v, opts);
        }
        let known = ["method", "url", "headers", "body", "query"];
        if o.get("url").is_some_and(Value::is_string) && o.keys().all(|k| known.contains(&k.as_str())) {
            return from_object(o, opts);
        }
    }
    // A bare JSON document is the body; the method and URL are asked for.
    let raw = Raw { body: RawBody::Json(v), ..Raw::default() };
    let mut out = finish(raw, opts)?;
    out.missing = vec!["method", "url"];
    out.notes.push("a bare JSON body: choose the method and the URL".into());
    Ok(out)
}

/// Import one request the page made, as the `DevTools` Network feed holds it
/// (method, URL, `[name, value]` request headers whose credentials are already
/// `[redacted]`, and the body preview). Credentials become `{{variables}}`
/// like any other import; a URL under `opts.base_url` becomes `{{baseUrl}}/…`.
///
/// # Errors
///
/// A request that fails validation (an unsupported method, an oversized part).
pub fn from_net(method: &str, url: &str, headers: &[(String, String)], body: Option<&str>, opts: &ImportOptions<'_>) -> Result<Imported, String> {
    let raw = Raw {
        method: Some(method.to_ascii_uppercase()),
        url: Some(url.to_owned()),
        headers: headers.to_vec(),
        body: body.map_or(RawBody::None, |b| RawBody::Text(b.to_owned())),
        ..Raw::default()
    };
    finish(raw, opts)
}

// ── intermediate form ───────────────────────────────────────────────────────

#[derive(Default)]
enum RawBody {
    #[default]
    None,
    Text(String),
    Json(Value),
}

#[derive(Default)]
struct Raw {
    method: Option<String>,
    url: Option<String>,
    headers: Vec<(String, String)>,
    /// Extra query pairs (curl `-G` data, object form `query`).
    query: Vec<(String, String)>,
    body: RawBody,
    /// `-u user:pass` was given.
    basic_auth: bool,
    notes: Vec<String>,
}

// ── curl ────────────────────────────────────────────────────────────────────

/// Split a shell command line into words: single and double quotes, `$'…'`,
/// backslash escapes, `\`+newline continuations, `#` comments.
///
/// # Errors
///
/// An unterminated quote.
pub fn shell_split(s: &str) -> Result<Vec<String>, String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut in_tok = false;
    let mut it = s.chars().peekable();
    while let Some(c) = it.next() {
        match c {
            ' ' | '\t' | '\n' | '\r' => {
                if in_tok {
                    out.push(std::mem::take(&mut cur));
                    in_tok = false;
                }
            }
            '#' if !in_tok => {
                for n in it.by_ref() {
                    if n == '\n' {
                        break;
                    }
                }
            }
            '\\' => match it.next() {
                Some('\n') | None => {} // a continuation, or a trailing backslash
                Some('\r') => {
                    if it.peek() == Some(&'\n') {
                        it.next();
                    }
                }
                Some(n) => {
                    cur.push(n);
                    in_tok = true;
                }
            },
            '\'' => {
                in_tok = true;
                loop {
                    match it.next() {
                        Some('\'') => break,
                        Some(n) => cur.push(n),
                        None => return Err("unterminated ' quote in the curl command".into()),
                    }
                }
            }
            '"' => {
                in_tok = true;
                loop {
                    match it.next() {
                        Some('"') => break,
                        Some('\\') => match it.next() {
                            Some(n @ ('"' | '\\' | '$' | '`')) => cur.push(n),
                            Some('\n') => {}
                            Some(n) => {
                                cur.push('\\');
                                cur.push(n);
                            }
                            None => return Err("unterminated \" quote in the curl command".into()),
                        },
                        Some(n) => cur.push(n),
                        None => return Err("unterminated \" quote in the curl command".into()),
                    }
                }
            }
            '$' if it.peek() == Some(&'\'') => {
                it.next();
                in_tok = true;
                loop {
                    match it.next() {
                        Some('\'') => break,
                        Some('\\') => ansi_escape(&mut it, &mut cur),
                        Some(n) => cur.push(n),
                        None => return Err("unterminated $'…' quote in the curl command".into()),
                    }
                }
            }
            _ => {
                cur.push(c);
                in_tok = true;
            }
        }
    }
    if in_tok {
        out.push(cur);
    }
    Ok(out)
}

fn ansi_escape(it: &mut std::iter::Peekable<std::str::Chars<'_>>, cur: &mut String) {
    match it.next() {
        Some('n') => cur.push('\n'),
        Some('t') => cur.push('\t'),
        Some('r') => cur.push('\r'),
        Some(c @ ('\\' | '\'' | '"')) => cur.push(c),
        Some(k @ ('x' | 'u' | 'U')) => {
            let max = match k {
                'x' => 2,
                'u' => 4,
                _ => 8,
            };
            let mut hex = String::new();
            while hex.len() < max && it.peek().is_some_and(char::is_ascii_hexdigit) {
                hex.extend(it.next());
            }
            if let Some(ch) = u32::from_str_radix(&hex, 16).ok().and_then(char::from_u32) {
                cur.push(ch);
            } else {
                cur.push('\\');
                cur.push(k);
                cur.push_str(&hex);
            }
        }
        Some(other) => {
            cur.push('\\');
            cur.push(other);
        }
        None => cur.push('\\'),
    }
}

/// Options that take a value and mean nothing to a saved request.
const IGNORED_WITH_VALUE: &[&str] = &[
    "--output", "--max-time", "--connect-timeout", "--retry", "--retry-delay", "--proxy", "--cacert", "--cert", "--key", "--resolve", "--write-out", "--limit-rate", "--max-redirs",
    "--dump-header", "--cookie-jar", "--interface", "--proxy-user", "--oauth2-bearer",
];
const IGNORED_SHORT_WITH_VALUE: &[char] = &['o', 'm', 'x', 'w', 'D', 'c', 'E'];

fn from_curl(cmd: &str, opts: &ImportOptions<'_>) -> Result<Imported, String> {
    let toks = shell_split(cmd)?;
    let mut raw = Raw::default();
    let mut data: Vec<String> = Vec::new();
    let mut json_body = false;
    let mut get_mode = false;
    let mut head = false;
    let mut i = 1; // toks[0] is curl
    while i < toks.len() {
        let t = &toks[i];
        i += 1;
        if t == "--" {
            continue;
        }
        let (flag, inline): (String, Option<String>) = if let Some(long) = t.strip_prefix("--") {
            match long.split_once('=') {
                Some((k, v)) => (format!("--{k}"), Some(v.to_owned())),
                None => (t.clone(), None),
            }
        } else if t.starts_with('-') && t.len() > 1 {
            // Short cluster: the first option that takes a value ends it.
            let chars: Vec<char> = t.chars().skip(1).collect();
            for (k, c) in chars.iter().enumerate() {
                if "XHduAebFT".contains(*c) || IGNORED_SHORT_WITH_VALUE.contains(c) {
                    let rest: String = chars[k + 1..].iter().collect();
                    let val = if rest.is_empty() {
                        let v = toks.get(i).cloned().ok_or_else(|| format!("-{c} needs a value"))?;
                        i += 1;
                        v
                    } else {
                        rest
                    };
                    apply(&mut raw, &mut data, &mut json_body, &format!("-{c}"), Some(val))?;
                    break;
                }
                match c {
                    'G' => get_mode = true,
                    'I' => head = true,
                    'k' => raw.notes.push("-k ignored: insecure TLS is a setting of the request, not imported".into()),
                    _ => {}
                }
            }
            continue;
        } else {
            // A word: the URL.
            if raw.url.is_none() {
                raw.url = Some(t.clone());
            } else {
                raw.notes.push("a second URL was ignored".into());
            }
            continue;
        };
        match flag.as_str() {
            "--get" => get_mode = true,
            "--head" => head = true,
            "--insecure" => raw.notes.push("--insecure ignored: insecure TLS is a setting of the request, not imported".into()),
            "--request" | "--header" | "--data" | "--data-raw" | "--data-binary" | "--data-ascii" | "--data-urlencode" | "--json" | "--user" | "--url" | "--cookie" | "--user-agent" | "--referer" | "--form"
            | "--form-string" | "--upload-file" => {
                let val = if let Some(v) = inline {
                    v
                } else {
                    let v = toks.get(i).cloned().ok_or_else(|| format!("{flag} needs a value"))?;
                    i += 1;
                    v
                };
                apply(&mut raw, &mut data, &mut json_body, &flag, Some(val))?;
            }
            f if IGNORED_WITH_VALUE.contains(&f) => {
                if inline.is_none() {
                    i += 1;
                }
            }
            // Switches (--compressed, --silent, --location, …) mean nothing here.
            "--compressed" | "--silent" | "--show-error" | "--location" | "--verbose" | "--include" | "--fail" | "--globoff" | "--http1.1" | "--http2" | "--no-keepalive" | "--location-trusted" => {}
            f if f.starts_with("--") => raw.notes.push(format!("option {f} ignored")),
            _ => {}
        }
    }
    if head && raw.method.is_none() {
        raw.method = Some("HEAD".into());
    }
    if !data.is_empty() {
        if get_mode {
            for (k, v) in url::form_urlencoded::parse(data.join("&").as_bytes()) {
                raw.query.push((k.into_owned(), v.into_owned()));
            }
            raw.method.get_or_insert_with(|| "GET".into());
        } else {
            raw.body = RawBody::Text(data.join("&"));
            raw.method.get_or_insert_with(|| "POST".into());
        }
    }
    if json_body {
        for (k, v) in [("content-type", "application/json"), ("accept", "application/json")] {
            if !raw.headers.iter().any(|(h, _)| h.eq_ignore_ascii_case(k)) {
                raw.headers.push((k.to_owned(), v.to_owned()));
            }
        }
    }
    finish(raw, opts)
}

fn apply(raw: &mut Raw, data: &mut Vec<String>, json_body: &mut bool, flag: &str, val: Option<String>) -> Result<(), String> {
    let val = val.unwrap_or_default();
    match flag {
        "-X" | "--request" => raw.method = Some(val.trim().to_ascii_uppercase()),
        "-H" | "--header" => match val.split_once(':') {
            Some((k, v)) if !k.trim().is_empty() => raw.headers.push((k.trim().to_owned(), v.trim().to_owned())),
            _ => raw.notes.push("a header without a name was ignored".into()),
        },
        "-d" | "--data" | "--data-raw" | "--data-binary" | "--data-ascii" => {
            if flag != "--data-raw" && val.starts_with('@') {
                return Err("data read from a file (-d @file) is not supported: paste the body instead".into());
            }
            data.push(val);
        }
        "--data-urlencode" => {
            if val.starts_with('@') || val.split_once('@').is_some_and(|(n, _)| !n.contains('=')) {
                return Err("data read from a file (--data-urlencode @file) is not supported: paste the value instead".into());
            }
            data.push(match val.split_once('=') {
                Some(("", v)) => form_encode(v),
                Some((k, v)) => format!("{k}={}", form_encode(v)),
                None => form_encode(&val),
            });
        }
        "--json" => {
            if val.starts_with('@') {
                return Err("--json @file is not supported: paste the JSON instead".into());
            }
            *json_body = true;
            data.push(val);
            raw.method.get_or_insert_with(|| "POST".into());
        }
        "-u" | "--user" => raw.basic_auth = true,
        "-b" | "--cookie" => {
            if val.contains('=') {
                raw.headers.push(("cookie".into(), val));
            } else {
                raw.notes.push("a cookie file (-b file) was ignored".into());
            }
        }
        "-A" | "--user-agent" => raw.headers.push(("user-agent".into(), val)),
        "-e" | "--referer" => raw.headers.push(("referer".into(), val)),
        "--url" => raw.url = Some(val),
        "-F" | "--form" | "--form-string" => return Err("multipart forms (-F) are not supported in v1: send the fields as a JSON or url-encoded body".into()),
        "-T" | "--upload-file" => return Err("uploading a file (-T) is not supported".into()),
        _ => {}
    }
    Ok(())
}

fn form_encode(s: &str) -> String {
    url::form_urlencoded::byte_serialize(s.as_bytes()).collect()
}

// ── HAR and object form ─────────────────────────────────────────────────────

fn from_har_entry(entry: &Value, opts: &ImportOptions<'_>) -> Result<Imported, String> {
    let r = entry.get("request").ok_or("the HAR entry has no request")?;
    let mut raw = Raw {
        method: r.get("method").and_then(Value::as_str).map(str::to_ascii_uppercase),
        url: r.get("url").and_then(Value::as_str).map(str::to_owned),
        ..Raw::default()
    };
    for h in r.get("headers").and_then(Value::as_array).into_iter().flatten() {
        let (Some(k), Some(v)) = (h.get("name").and_then(Value::as_str), h.get("value").and_then(Value::as_str)) else { continue };
        // HTTP/2 pseudo headers and what the client computes are not part of a request.
        if k.starts_with(':') || matches!(k.to_ascii_lowercase().as_str(), "content-length" | "host" | "connection") {
            continue;
        }
        raw.headers.push((k.to_owned(), v.to_owned()));
    }
    if let Some(pd) = r.get("postData") {
        let mime = pd.get("mimeType").and_then(Value::as_str).unwrap_or("");
        if let Some(text) = pd.get("text").and_then(Value::as_str).filter(|t| !t.is_empty()) {
            raw.body = RawBody::Text(text.to_owned());
        } else if let Some(params) = pd.get("params").and_then(Value::as_array) {
            let pairs: Vec<String> = params
                .iter()
                .filter_map(|p| Some(format!("{}={}", form_encode(p.get("name")?.as_str()?), form_encode(p.get("value").and_then(Value::as_str).unwrap_or("")))))
                .collect();
            if !pairs.is_empty() {
                raw.body = RawBody::Text(pairs.join("&"));
            }
            if mime.starts_with("multipart/") {
                return Err("multipart forms are not supported in v1: send the fields as a JSON or url-encoded body".into());
            }
        }
        if !mime.is_empty() && !matches!(raw.body, RawBody::None) && !raw.headers.iter().any(|(k, _)| k.eq_ignore_ascii_case("content-type")) {
            raw.headers.push(("content-type".into(), mime.split(';').next().unwrap_or(mime).trim().to_owned()));
        }
    }
    finish(raw, opts)
}

fn from_object(o: &serde_json::Map<String, Value>, opts: &ImportOptions<'_>) -> Result<Imported, String> {
    let mut raw = Raw { method: o.get("method").and_then(Value::as_str).map(str::to_ascii_uppercase), url: o.get("url").and_then(Value::as_str).map(str::to_owned), ..Raw::default() };
    match o.get("headers") {
        Some(Value::Object(m)) => {
            for (k, v) in m {
                raw.headers.push((k.clone(), v.as_str().map_or_else(|| v.to_string(), str::to_owned)));
            }
        }
        Some(Value::Array(a)) => {
            for h in a {
                if let (Some(k), Some(v)) = (h.get("name").and_then(Value::as_str), h.get("value").and_then(Value::as_str)) {
                    raw.headers.push((k.to_owned(), v.to_owned()));
                }
            }
        }
        _ => {}
    }
    if let Some(Value::Object(q)) = o.get("query") {
        for (k, v) in q {
            raw.query.push((k.clone(), v.as_str().map_or_else(|| v.to_string(), str::to_owned)));
        }
    }
    raw.body = match o.get("body") {
        None | Some(Value::Null) => RawBody::None,
        Some(Value::String(s)) => RawBody::Text(s.clone()),
        Some(other) => RawBody::Json(other.clone()),
    };
    finish(raw, opts)
}

// ── turning the raw form into a request ─────────────────────────────────────

struct Vars(Vec<NewVar>);

impl Vars {
    fn add(&mut self, name: &str, hint: &str) {
        if !self.0.iter().any(|v| v.name == name) {
            self.0.push(NewVar { name: name.to_owned(), hint: hint.to_owned() });
        }
    }
    /// `{{name}}` for a credential found under `source` (a header, query or body key).
    fn for_key(&mut self, source: &str) -> String {
        let name = camel(source);
        self.add(&name, &format!("define {name} in Variables (a secret: it was {source} in the pasted request)"));
        format!("{{{{{name}}}}}")
    }
}

/// `x-auth-token` → `authToken`, `api_key` → `apiKey`, `accessToken` stays.
pub(crate) fn camel(s: &str) -> String {
    let s = s.trim();
    let s = s.strip_prefix("x-").or_else(|| s.strip_prefix("X-")).unwrap_or(s);
    let mut out = String::new();
    for (i, piece) in s.split(|c: char| !c.is_ascii_alphanumeric()).filter(|p| !p.is_empty()).enumerate() {
        let mut ch = piece.chars();
        if let Some(f) = ch.next() {
            if i == 0 {
                out.extend(f.to_lowercase());
            } else {
                out.extend(f.to_uppercase());
            }
            out.push_str(ch.as_str());
        }
    }
    if out.is_empty() || out.starts_with(|c: char| c.is_ascii_digit()) { format!("var{out}") } else { out }
}

fn is_redacted_marker(v: &str) -> bool {
    let l = v.to_ascii_lowercase();
    l.contains("[redacted]") || l == "redacted" || (!v.is_empty() && v.chars().all(|c| c == '•' || c == '*'))
}

fn already_variable(v: &str) -> bool {
    !placeholders(v).is_empty() && strip_placeholders(v).trim().is_empty()
}

#[allow(clippy::too_many_lines)] // one pass: url, query, headers, body, name
fn finish(mut raw: Raw, opts: &ImportOptions<'_>) -> Result<Imported, String> {
    let mut vars = Vars(Vec::new());
    let mut notes = std::mem::take(&mut raw.notes);
    let mut missing = Vec::new();

    // URL: userinfo → a basic-auth variable, the query → `query`.
    let mut query: BTreeMap<String, String> = BTreeMap::new();
    let mut url_text = raw.url.clone().unwrap_or_default();
    let mut userinfo = false;
    let mut kept_query: Option<String> = None;
    let webhook = Url::parse(&url_text).is_ok_and(|u| is_webhook_url(&u));
    if webhook {
        // The whole address is the credential, query included.
        vars.add("webhookUrl", "define webhookUrl: the pasted webhook URL (the address itself is the credential; pass it in the run's vars, never commit it)");
        notes.push("the URL is a webhook URL, which is itself a credential: it became {{webhookUrl}}".into());
        url_text = "{{webhookUrl}}".into();
    } else if let Ok(mut u) = Url::parse(&url_text) {
        if matches!(u.scheme(), "http" | "https") {
            if !u.username().is_empty() || u.password().is_some() {
                userinfo = true;
                let _ = u.set_username("");
                let _ = u.set_password(None);
            }
            let pairs: Vec<(String, String)> = u.query_pairs().map(|(k, v)| (k.into_owned(), v.into_owned())).collect();
            let unique = pairs.iter().enumerate().all(|(i, (k, _))| !pairs[..i].iter().any(|(p, _)| p == k));
            if unique {
                for (k, v) in pairs {
                    query.insert(k, v);
                }
                u.set_query(None);
            } else {
                kept_query = u.query().map(str::to_owned);
                notes.push("the URL repeats a query parameter, so its query stays in the URL".into());
            }
            u.set_fragment(None);
            url_text = u.to_string();
        }
    } else if url_text.is_empty() {
        missing.push("url");
        url_text = "{{baseUrl}}/".into();
    } else if let Some((_, q)) = url_text.split_once('?') {
        // Not an absolute URL (templated): keep it, but never leave a credential in it.
        kept_query = Some(q.to_owned());
    }
    url_text = secretize_path(&url_text, &mut vars, &mut notes);
    for (k, v) in raw.query.drain(..) {
        query.insert(k, v);
    }
    for (k, v) in &mut query {
        if (!v.is_empty() && !already_variable(v) && (crate::redact::is_sensitive_query_param(k) || looks_secret_value(v))) || is_redacted_marker(v) {
            *v = vars.for_key(k);
        }
    }
    if let Some(q) = &kept_query {
        if url::form_urlencoded::parse(q.as_bytes()).any(|(k, v)| !already_variable(&v) && (crate::redact::is_sensitive_query_param(&k) || looks_secret_value(&v))) {
            notes.push("the URL's query holds a credential: split it into query parameters so it can become a variable".into());
            url_text.truncate(url_text.find('?').unwrap_or(url_text.len()));
        } else {
            url_text = format!("{}?{q}", url_text.split('?').next().unwrap_or(""));
        }
    }
    if let Some(base) = opts.base_url {
        let base = base.trim_end_matches('/');
        if !base.is_empty() {
            if let Some(rest) = url_text.strip_prefix(base) {
                if rest.is_empty() || rest.starts_with('/') || rest.starts_with('?') {
                    url_text = format!("{{{{baseUrl}}}}{rest}");
                }
            }
        }
    }

    // Headers.
    let mut headers: BTreeMap<String, String> = BTreeMap::new();
    for (k, v) in raw.headers {
        let k = k.to_ascii_lowercase();
        // What `plan` refuses would make a request that can never be sent.
        if super::plan::is_forbidden_header(&k) {
            notes.push(match k.as_str() {
                "cookie" | "cookie2" => "the cookie was dropped: saved requests never send cookies (use an Authorization header with a variable)".to_owned(),
                n if n.starts_with("proxy-") => format!("header {n} was dropped: saved requests never go through a proxy"),
                n => format!("header {n} was dropped: the transport sets it"),
            });
            continue;
        }
        if v.is_empty() && !header_is_credential(&k) {
            headers.insert(k, v);
            continue;
        }
        if !placeholders(&v).is_empty() {
            headers.insert(k, v);
            continue;
        }
        let secret = (header_is_credential(&k) && !v.is_empty()) || is_redacted_marker(&v);
        if !secret {
            headers.insert(k, v);
            continue;
        }
        let new = match k.as_str() {
            "authorization" | "proxy-authorization" => {
                let name = if k == "authorization" { "authToken" } else { "proxyAuth" };
                match v.split_once(' ') {
                    Some((scheme, tok)) if scheme.eq_ignore_ascii_case("basic") && !already_variable(tok) => {
                        vars.add("basicAuth", "define basicAuth in Variables: base64 of user:password (a secret)");
                        "Basic {{basicAuth}}".to_owned()
                    }
                    Some((scheme, _)) if scheme.bytes().all(|b| b.is_ascii_alphabetic()) => {
                        vars.add(name, &format!("define {name} in Variables (the credential of the pasted {k} header)"));
                        format!("{scheme} {{{{{name}}}}}")
                    }
                    _ => {
                        vars.add(name, &format!("define {name} in Variables (the credential of the pasted {k} header)"));
                        format!("{{{{{name}}}}}")
                    }
                }
            }
            _ => vars.for_key(&k),
        };
        headers.insert(k, new);
    }
    if (raw.basic_auth || userinfo) && !headers.contains_key("authorization") {
        vars.add("basicAuth", "define basicAuth in Variables: base64 of user:password (a secret)");
        headers.insert("authorization".into(), "Basic {{basicAuth}}".into());
    }

    // Body.
    let content_type = headers.get("content-type").cloned();
    let ct_lower = content_type.as_deref().unwrap_or("").to_ascii_lowercase();
    let body = match raw.body {
        RawBody::None => Body::None,
        RawBody::Json(v) => Body::Json { json: secretize_json(v, &mut vars) },
        RawBody::Text(s) => {
            let parsed: Option<Value> = serde_json::from_str(&s).ok();
            if ct_lower.contains("json") || (content_type.is_none() && parsed.as_ref().is_some_and(|v| v.is_object() || v.is_array())) {
                match parsed {
                    Some(v) => {
                        if content_type.is_none() {
                            headers.insert("content-type".into(), "application/json".into());
                            notes.push("assumed content-type application/json (the body is JSON)".into());
                        }
                        Body::Json { json: secretize_json(v, &mut vars) }
                    }
                    None => Body::Text { text: s, content_type: None },
                }
            } else if ct_lower.contains("x-www-form-urlencoded") || (content_type.is_none() && s.contains('=') && !s.contains(['\n', '{'])) {
                let mut form = BTreeMap::new();
                for (k, v) in url::form_urlencoded::parse(s.as_bytes()) {
                    let v = if (crate::redact::is_sensitive_body_key(&k) && !already_variable(&v)) || is_redacted_marker(&v) { vars.for_key(&k) } else { v.into_owned() };
                    form.insert(k.into_owned(), v);
                }
                Body::Form { form }
            } else {
                if crate::redact::redact_secret_values(&s) != s {
                    notes.push("the text body may hold a credential: review it and use a {{variable}}".into());
                }
                headers.remove("content-type");
                Body::Text { text: s, content_type }
            }
        }
    };

    let method = match raw.method {
        Some(m) => m,
        None if matches!(body, Body::None) => "GET".into(),
        None => "POST".into(),
    };
    if raw.url.is_none() && !missing.contains(&"url") {
        missing.push("url");
    }
    let path = path_of(&url_text);
    let mut name = format!("{method} {path}");
    name.truncate(name.char_indices().nth(120).map_or(name.len(), |(i, _)| i));
    let mut request = SavedRequest { version: 1, name, ticket: None, method, url: url_text, query, headers, body, transport: Transport::Auto, expect: Expect::default(), notes: None, scenarios: Vec::new() };
    request.normalize()?;
    Ok(Imported { request, variables: vars.0, missing, notes })
}

/// Replace URL path segments that look like a generated credential
/// (`/hooks/T0123/B0456/abcDEF123…`) with `{{pathSecret}}`, `{{pathSecret2}}`, ….
/// Works on the text, so a `{{variable}}` is never percent-encoded.
fn secretize_path(url: &str, vars: &mut Vars, notes: &mut Vec<String>) -> String {
    let (before, tail) = match url.find(['?', '#']) {
        Some(i) => url.split_at(i),
        None => (url, ""),
    };
    let (prefix, path) = match before.find("://") {
        Some(i) => {
            let rest = &before[i + 3..];
            let cut = i + 3 + rest.find('/').unwrap_or(rest.len());
            before.split_at(cut)
        }
        None => ("", before),
    };
    let mut changed = 0usize;
    let segs: Vec<String> = path
        .split('/')
        .map(|seg| {
            let decoded = url::form_urlencoded::parse(format!("x={}", seg.replace('+', "%2B")).as_bytes()).next().map_or_else(|| seg.to_owned(), |(_, v)| v.into_owned());
            if looks_secret_value(&decoded) {
                changed += 1;
                let name = if changed == 1 { "pathSecret".to_owned() } else { format!("pathSecret{changed}") };
                vars.add(&name, &format!("define {name} in Variables (a URL path segment that looked like a credential)"));
                format!("{{{{{name}}}}}")
            } else {
                seg.to_owned()
            }
        })
        .collect();
    if changed == 0 {
        return url.to_owned();
    }
    notes.push(format!("{changed} URL path segment(s) looked like a credential and became variables"));
    format!("{prefix}{}{tail}", segs.join("/"))
}

/// The path part of a URL for the request's name.
fn path_of(url: &str) -> String {
    let rest = url.strip_prefix("{{baseUrl}}").map_or_else(
        || Url::parse(url).map_or_else(|_| url.to_owned(), |u| u.path().to_owned()),
        str::to_owned,
    );
    let p = rest.split(['?', '#']).next().unwrap_or("");
    if p.is_empty() { "/".into() } else { p.to_owned() }
}

fn secretize_json(v: Value, vars: &mut Vars) -> Value {
    match v {
        Value::Object(m) => Value::Object(
            m.into_iter()
                .map(|(k, val)| {
                    let val = match val {
                        Value::String(s) if (crate::redact::is_sensitive_body_key(&k) && !s.is_empty() && !already_variable(&s)) || is_redacted_marker(&s) => Value::String(vars.for_key(&k)),
                        other => secretize_json(other, vars),
                    };
                    (k, val)
                })
                .collect(),
        ),
        Value::Array(a) => Value::Array(a.into_iter().map(|x| secretize_json(x, vars)).collect()),
        other => other,
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_network_request_keeps_no_credential_and_uses_the_env_base_url() {
        let headers = vec![
            ("authorization".to_owned(), "[redacted]".to_owned()),
            ("cookie".to_owned(), "[redacted]".to_owned()),
            ("content-type".to_owned(), "application/json".to_owned()),
            ("x-request-id".to_owned(), "req-1".to_owned()),
        ];
        let opts = ImportOptions { base_url: Some("http://127.0.0.1:4565") };
        let i = from_net("post", "http://127.0.0.1:4565/api/orders/42?dryRun=true", &headers, Some(r#"{"sku":"A-1"}"#), &opts).unwrap();
        let r = &i.request;
        assert_eq!((r.method.as_str(), r.url.as_str()), ("POST", "{{baseUrl}}/api/orders/42"));
        assert_eq!(r.headers["authorization"], "{{authToken}}");
        assert!(!r.headers.contains_key("cookie"), "cookies are never sent by a saved request");
        assert_eq!(r.headers["x-request-id"], "req-1");
        assert_eq!(r.query["dryRun"], "true");
        assert!(matches!(&r.body, Body::Json { json } if json["sku"] == "A-1"));
        assert!(i.variables.iter().any(|v| v.name == "authToken"));
        // A scheme in the header is kept, the credential is not.
        let h2 = vec![("authorization".to_owned(), "Bearer pw".to_owned())];
        let r2 = from_net("GET", "http://127.0.0.1:4565/x", &h2, None, &ImportOptions::default()).unwrap().request;
        assert_eq!(r2.headers["authorization"], "Bearer {{authToken}}");
        assert_eq!(r2.url, "http://127.0.0.1:4565/x");
    }

    use super::*;
    use serde_json::json;

    fn imp(t: &str) -> Imported {
        import(t, &ImportOptions::default()).unwrap()
    }

    fn var_names(i: &Imported) -> Vec<&str> {
        i.variables.iter().map(|v| v.name.as_str()).collect()
    }

    #[test]
    fn shell_split_quotes_escapes_continuations() {
        assert_eq!(shell_split(r#"a 'b c' "d \"e\" $f" g\ h"#).unwrap(), vec!["a", "b c", "d \"e\" $f", "g h"]);
        assert_eq!(shell_split("curl \\\n  -X POST \\\n  url\\").unwrap(), vec!["curl", "-X", "POST", "url"]);
        assert_eq!(shell_split("x $'a\\nb\\'c\\x41\\u00e9' # comment\ny").unwrap(), vec!["x", "a\nb'cAé", "y"]);
        assert_eq!(shell_split("''").unwrap(), vec![""]);
        assert_eq!(shell_split("a'b'\"c\"").unwrap(), vec!["abc"]);
        assert!(shell_split("a 'b").is_err());
        assert!(shell_split("a \"b").is_err());
    }

    #[test]
    fn curl_with_quotes_headers_and_data() {
        let i = imp(
            r#"curl -X POST 'http://127.0.0.1:4555/api/orders?dryRun=true' \
                -H 'Content-Type: application/json' \
                -H "Accept: application/json" \
                -H 'authorization: Bearer fake-bearer-1' \
                -d '{"sku":"A-1","qty":2,"password":"fake-pass-2"}'"#,
        );
        let r = &i.request;
        assert_eq!(r.method, "POST");
        assert_eq!(r.url, "http://127.0.0.1:4555/api/orders");
        assert_eq!(r.query["dryRun"], "true");
        assert_eq!(r.headers["content-type"], "application/json");
        assert_eq!(r.headers["authorization"], "Bearer {{authToken}}");
        assert_eq!(r.body, Body::Json { json: json!({"sku": "A-1", "qty": 2, "password": "{{password}}"}) });
        assert_eq!(var_names(&i), vec!["authToken", "password"]);
        assert_eq!(r.name, "POST /api/orders");
        let dump = format!("{i:?}");
        assert!(!dump.contains("fake-bearer-1") && !dump.contains("fake-pass-2"), "{dump}");
        assert!(r.secret_literals().is_empty());
    }

    #[test]
    fn curl_data_forms_imply_post_and_join() {
        let i = imp("curl http://127.0.0.1:1/login -d 'a=1' -d b=2 --data-raw 'c=3'");
        assert_eq!(i.request.method, "POST");
        assert_eq!(i.request.body, Body::Form { form: [("a", "1"), ("b", "2"), ("c", "3")].iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect() });
        let t = imp("curl -d 'hello world' -H 'content-type: text/plain' http://127.0.0.1:1/t");
        assert_eq!(t.request.body, Body::Text { text: "hello world".into(), content_type: Some("text/plain".into()) });
        assert!(!t.request.headers.contains_key("content-type"));
        // JSON without a content type: assumed, and said so.
        let j = imp(r#"curl http://127.0.0.1:1/j --data '{"a":1}'"#);
        assert_eq!(j.request.headers["content-type"], "application/json");
        assert!(j.notes.iter().any(|n| n.contains("assumed")));
        let u = imp("curl http://127.0.0.1:1/u --data-urlencode 'q=a b&c' --data-urlencode 'plain'");
        assert!(matches!(&u.request.body, Body::Form { form } if form["q"] == "a b&c"));
        assert!(import("curl http://x.test -d @body.json", &ImportOptions::default()).unwrap_err().contains("file"));
    }

    #[test]
    fn curl_json_flag() {
        let i = imp(r#"curl --json '{"name":"x"}' http://127.0.0.1:1/things"#);
        assert_eq!(i.request.method, "POST");
        assert_eq!(i.request.headers["content-type"], "application/json");
        assert_eq!(i.request.headers["accept"], "application/json");
        assert_eq!(i.request.body, Body::Json { json: json!({"name": "x"}) });
    }

    #[test]
    fn curl_user_becomes_a_variable() {
        let i = imp("curl -u demo:fake-password-9 http://127.0.0.1:1/me");
        assert_eq!(i.request.headers["authorization"], "Basic {{basicAuth}}");
        assert_eq!(var_names(&i), vec!["basicAuth"]);
        assert!(!format!("{i:?}").contains("fake-password-9"));
        let long = imp("curl --user=demo:fake-password-9 http://127.0.0.1:1/me");
        assert_eq!(long.request.headers["authorization"], "Basic {{basicAuth}}");
        let url_user = imp("curl http://demo:fake-password-9@127.0.0.1:1/me");
        assert_eq!(url_user.request.headers["authorization"], "Basic {{basicAuth}}");
        assert_eq!(url_user.request.url, "http://127.0.0.1:1/me");
        assert!(!format!("{url_user:?}").contains("fake-password-9"));
        // An explicit Authorization header wins and is itself a variable.
        let both = imp("curl -u a:b -H 'Authorization: Bearer fake-x-1' http://127.0.0.1:1/me");
        assert_eq!(both.request.headers["authorization"], "Bearer {{authToken}}");
    }

    #[test]
    fn curl_get_flag_moves_data_to_the_query() {
        let i = imp("curl -G http://127.0.0.1:1/search -d 'q=rust lang' -d page=2 --data-urlencode 'tag=a&b'");
        assert_eq!(i.request.method, "GET");
        assert_eq!(i.request.body, Body::None);
        assert_eq!(i.request.query["q"], "rust lang");
        assert_eq!(i.request.query["page"], "2");
        assert_eq!(i.request.query["tag"], "a&b");
    }

    #[test]
    fn curl_trailing_backslash_and_misc_flags() {
        let i = imp("curl -sSL --compressed -XPUT -H'X-Trace: abc' http://127.0.0.1:1/x \\\n");
        assert_eq!(i.request.method, "PUT");
        assert_eq!(i.request.headers["x-trace"], "abc");
        assert_eq!(i.request.url, "http://127.0.0.1:1/x");
        let head = imp("curl -I http://127.0.0.1:1/x");
        assert_eq!(head.request.method, "HEAD");
        let k = imp("curl -k -o /dev/null --max-time 5 http://127.0.0.1:1/x");
        assert_eq!(k.request.url, "http://127.0.0.1:1/x");
        assert!(k.notes.iter().any(|n| n.contains("-k")));
        assert!(import("curl -F a=b http://x.test", &ImportOptions::default()).unwrap_err().contains("multipart"));
        assert!(import("curl -X TRACE http://x.test", &ImportOptions::default()).is_err());
    }

    #[test]
    fn curl_cookie_is_dropped_and_api_key_headers_become_variables() {
        let i = imp("curl -b 'sid=fake-session-1' -H 'X-API-Key: fake-key-2' 'http://127.0.0.1:1/x?access_token=fake-tok-3&page=1'");
        assert!(!i.request.headers.contains_key("cookie"), "plan refuses cookies, so the importer must not keep one");
        assert!(i.notes.iter().any(|n| n.contains("cookie was dropped")), "{:?}", i.notes);
        assert_eq!(i.request.headers["x-api-key"], "{{apiKey}}");
        assert_eq!(i.request.query["access_token"], "{{accessToken}}");
        assert_eq!(i.request.query["page"], "1");
        assert_eq!(var_names(&i), vec!["accessToken", "apiKey"]);
        assert!(!format!("{i:?}").contains("fake-"));
    }

    #[test]
    fn imported_headers_are_ones_plan_accepts() {
        let i = imp("curl http://127.0.0.1:1/x -H 'Proxy-Authorization: Basic fake-proxy-1' -H 'Cookie: a=fake-2' -H 'Host: evil.test' -H 'Connection: close' -H 'X-Ok: 1'");
        assert_eq!(i.request.headers.keys().map(String::as_str).collect::<Vec<_>>(), vec!["x-ok"]);
        assert!(i.notes.iter().any(|n| n.contains("proxy-authorization was dropped")), "{:?}", i.notes);
        assert!(i.variables.is_empty(), "nothing dropped becomes a variable: {:?}", i.variables);
        assert!(!format!("{i:?}").contains("fake-"));
        // And the result plans.
        let ctx = super::super::vars::VarContext::new(&crate::project::ProjectConfig::default(), None, &BTreeMap::new(), &super::super::vars::Builtins::generate());
        let resolved = ctx.resolve_request(&i.request, &mut |_, _| Err("none".into())).unwrap().request(&i.request);
        let t = super::super::plan::Targets::default();
        let o = super::super::plan::PlanOpts { repeat: 1, repeat_writes: false, insecure_tls: false };
        assert!(super::super::plan::plan(&resolved, &t, o, vec![]).is_ok());
    }

    #[test]
    fn webhook_urls_and_secret_looking_url_parts_become_variables() {
        for (src, host) in [
            ("curl -X POST https://hooks.slack.com/services/T0FAKE/B0FAKE/fakeHook01 -d '{\"text\":\"hi\"}'", "hooks.slack.com"),
            ("curl -X POST https://discord.com/api/webhooks/1/fake-x --json '{\"content\":\"x\"}'", "discord.com"),
        ] {
            let i = imp(src);
            assert_eq!(i.request.url, "{{webhookUrl}}", "{src}");
            assert!(var_names(&i).contains(&"webhookUrl"));
            let saved = serde_json::to_string(&i.request).unwrap();
            assert!(!saved.contains("fake") && !saved.contains(host), "{saved}");
        }
        // A generated-looking path segment and query value.
        let i = imp("curl 'http://127.0.0.1:1/api/share/fakeA1b2C3d4E5f6G7h8/items/42?sig2=fakeZ9y8X7w6V5u4T3s2&page=2'");
        assert_eq!(i.request.url, "http://127.0.0.1:1/api/share/{{pathSecret}}/items/42");
        assert_eq!(i.request.query["sig2"], "{{sig2}}");
        assert_eq!(i.request.query["page"], "2");
        assert!(i.request.secret_literals().is_empty(), "{:?}", i.request.secret_literals());
        assert!(!format!("{i:?}").contains("fakeA1b2") && !format!("{i:?}").contains("fakeZ9y8"));
        // Ids stay: a UUID and an ObjectId are not credentials.
        let ids = imp("curl http://127.0.0.1:1/orders/3f2b9c1e-8d7a-4b6c-9e5f-0a1b2c3d4e5f/lines/507f1f77bcf86cd799439011");
        assert_eq!(ids.request.url, "http://127.0.0.1:1/orders/3f2b9c1e-8d7a-4b6c-9e5f-0a1b2c3d4e5f/lines/507f1f77bcf86cd799439011");
        assert!(ids.variables.is_empty());
    }

    #[test]
    fn redacted_markers_from_the_network_tab_become_variables() {
        let i = imp("curl http://127.0.0.1:1/x -H 'authorization: [redacted]' -H 'x-custom: [redacted]'");
        assert_eq!(i.request.headers["authorization"], "{{authToken}}");
        assert_eq!(i.request.headers["x-custom"], "{{custom}}");
    }

    #[test]
    fn base_url_becomes_a_variable() {
        let o = ImportOptions { base_url: Some("http://127.0.0.1:4555/") };
        let i = import("curl http://127.0.0.1:4555/api/products?limit=2", &o).unwrap();
        assert_eq!(i.request.url, "{{baseUrl}}/api/products");
        assert_eq!(i.request.name, "GET /api/products");
        let other = import("curl http://127.0.0.1:45550/api", &o).unwrap();
        assert!(other.request.url.starts_with("http://127.0.0.1:45550"));
        let root = import("curl http://127.0.0.1:4555", &o).unwrap();
        assert_eq!(root.request.url, "{{baseUrl}}/");
    }

    #[test]
    fn har_entry_and_whole_har() {
        let entry = json!({"request": {"method": "POST", "url": "http://127.0.0.1:1/api/orders?x=1",
            "headers": [{"name": ":authority", "value": "h"}, {"name": "Host", "value": "h"}, {"name": "Content-Length", "value": "9"},
                        {"name": "Authorization", "value": "Bearer fake-har-1"}, {"name": "content-type", "value": "application/json"}],
            "postData": {"mimeType": "application/json", "text": "{\"sku\":\"A\",\"apiToken\":\"fake-har-2\"}"}}});
        for v in [entry.clone(), json!({"log": {"entries": [entry]}})] {
            let i = import(&v.to_string(), &ImportOptions::default()).unwrap();
            let r = &i.request;
            assert_eq!(r.method, "POST");
            assert_eq!(r.query["x"], "1");
            assert!(!r.headers.contains_key("host") && !r.headers.contains_key("content-length") && !r.headers.contains_key(":authority"));
            assert_eq!(r.headers["authorization"], "Bearer {{authToken}}");
            assert_eq!(r.body, Body::Json { json: json!({"sku": "A", "apiToken": "{{apiToken}}"}) });
            assert!(!format!("{i:?}").contains("fake-har"));
        }
        let params = json!({"request": {"method": "POST", "url": "http://127.0.0.1:1/f", "headers": [],
            "postData": {"mimeType": "application/x-www-form-urlencoded", "params": [{"name": "a", "value": "1 2"}]}}});
        let f = import(&params.to_string(), &ImportOptions::default()).unwrap();
        assert_eq!(f.request.body, Body::Form { form: [("a".to_owned(), "1 2".to_owned())].into() });
        assert!(import(r#"{"log":{"entries":[]}}"#, &ImportOptions::default()).is_err());
    }

    #[test]
    fn bare_json_becomes_the_body_and_asks_method_and_url() {
        let i = imp(r#"{"sku": "A-1", "qty": 3, "clientSecret": "fake-bare-1"}"#);
        assert_eq!(i.missing, vec!["method", "url"]);
        assert_eq!(i.request.method, "POST");
        assert_eq!(i.request.body, Body::Json { json: json!({"sku": "A-1", "qty": 3, "clientSecret": "{{clientSecret}}"}) });
        assert!(!format!("{i:?}").contains("fake-bare-1"));
        let arr = imp("[1, 2, 3]");
        assert_eq!(arr.request.body, Body::Json { json: json!([1, 2, 3]) });
        // A document that merely has a url key among other keys is still a body.
        let doc = imp(r#"{"url": "https://example.test/a", "title": "x"}"#);
        assert_eq!(doc.missing, vec!["method", "url"]);
    }

    #[test]
    fn object_form() {
        let i = imp(r#"{"method": "put", "url": "http://127.0.0.1:1/api/x", "query": {"a": "1"},
                        "headers": {"X-Trace": "t", "authorization": "Bearer fake-obj-1"}, "body": {"k": "v"}}"#);
        assert!(i.missing.is_empty());
        assert_eq!(i.request.method, "PUT");
        assert_eq!(i.request.query["a"], "1");
        assert_eq!(i.request.headers["authorization"], "Bearer {{authToken}}");
        assert_eq!(i.request.headers["x-trace"], "t");
        assert_eq!(i.request.body, Body::Json { json: json!({"k": "v"}) });
        let s = imp(r#"{"url": "http://127.0.0.1:1/api/x", "headers": [{"name": "A", "value": "b"}], "body": "raw text"}"#);
        assert_eq!(s.request.method, "POST");
        assert_eq!(s.request.headers["a"], "b");
        assert!(matches!(s.request.body, Body::Text { .. }));
    }

    #[test]
    fn secret_header_values_become_variables_everywhere() {
        let sources = [
            "curl http://127.0.0.1:1/x -H 'Authorization: Bearer fake-1' -H 'X-Auth-Token: fake-2' -H 'Cookie: a=fake-3'",
            r#"{"url":"http://127.0.0.1:1/x","headers":{"Authorization":"Bearer fake-1","X-Auth-Token":"fake-2","Cookie":"a=fake-3"}}"#,
        ];
        for src in sources {
            let i = imp(src);
            assert_eq!(i.request.headers["authorization"], "Bearer {{authToken}}");
            assert_eq!(i.request.headers["x-auth-token"], "{{authToken}}");
            assert!(!i.request.headers.contains_key("cookie"));
            assert!(i.request.secret_literals().is_empty());
            assert!(!serde_json::to_string(&i.request).unwrap().contains("fake-"));
        }
    }

    #[test]
    fn unusable_input() {
        for bad in ["", "   ", "hello world", "<html>"] {
            assert!(import(bad, &ImportOptions::default()).is_err(), "{bad:?}");
        }
    }
}
