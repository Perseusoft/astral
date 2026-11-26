//! `astral.fetch(url, init)` (#138): the planning and the answer of the
//! `page_fetch` tool, apart from the tool so every rule can be tested alone.
//!
//! The request is made by the PAGE (its session, `credentials:
//! 'same-origin'`), through the capture's own `fetch` wrapper, so it shows up
//! in the Network log like any request, bodies included, redacted the same
//! way. What the agent controls is narrow on purpose:
//!
//! * the URL: the tab's own origin only (relative or absolute), no userinfo,
//!   checked here against the engine's URL and again in the page, in the same
//!   task as the request;
//! * the method: `GET HEAD POST PUT PATCH DELETE`;
//! * the headers: never a credential. There is no named-credential mechanism
//!   for headers (credentials are typed into fields, `docs/Astral_Tests.md`),
//!   so `Authorization`, `Cookie`, `Proxy-*` and every header that looks like a
//!   credential are refused outright, whatever the value;
//! * the body: a string, 256 KB at most, never on GET or HEAD.
//!
//! Redirects are not followed (the browser reports an opaque redirect and the
//! result says so), so a redirect can never carry the request to another
//! origin. What comes back is a text body, redacted like the Network log and
//! capped at 1 MB; anything else is described, not returned.

use serde_json::{json, Map, Value};
use url::Url;

use crate::capture::{self, is_sensitive_header, redact_url};

/// Request body cap, in bytes.
pub const MAX_REQUEST_BODY: usize = 256 * 1024;
/// Response body cap returned to the script, in bytes.
pub const MAX_RESPONSE_BODY: usize = 1024 * 1024;
const MAX_HEADERS: usize = 32;
const MAX_HEADER_VALUE: usize = 1024;

/// Headers the agent may not set, besides every [`is_sensitive_header`] name
/// and `proxy-*` / `sec-*`. Several are forbidden to a page anyway; the list is
/// here so the refusal is ours, with its reason, and not a silent drop.
/// The `x-http-method-override` family would turn a GET into a write on a
/// server that honours it, which is exactly what a protected env must not allow.
const FORBIDDEN: &[&str] = &[
    "host", "origin", "referer", "cookie2", "content-length", "connection", "transfer-encoding", "upgrade", "via", "expect", "te", "trailer", "keep-alive",
    "x-http-method-override", "x-http-method", "x-method-override", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-real-ip", "forwarded",
];

/// A validated request, ready for the page.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FetchReq {
    pub url: Url,
    pub method: String,
    pub headers: Vec<(String, String)>,
    pub body: Option<String>,
    /// The tab's origin the URL was checked against (the browser's spelling).
    pub origin: String,
}

impl FetchReq {
    /// A request that cannot change anything on a well-behaved server.
    #[must_use]
    pub fn is_read(&self) -> bool {
        matches!(self.method.as_str(), "GET" | "HEAD")
    }

    /// What the page's JS takes: the URL is absolute, the origin is the one to
    /// hold the tab to.
    #[must_use]
    pub fn page_json(&self) -> String {
        let headers: Map<String, Value> = self.headers.iter().map(|(k, v)| (k.clone(), json!(v))).collect();
        json!({ "url": self.url.as_str(), "method": self.method, "headers": headers, "body": self.body, "expectOrigin": self.origin }).to_string()
    }

    /// `(method, path)` for the action cue: never the query (it can carry a
    /// token) and never a body.
    #[must_use]
    pub fn cue_parts(&self) -> (String, String) {
        (self.method.clone(), self.url.path().chars().take(100).collect())
    }

    /// The URL as logs and reports show it: credential-looking query values replaced.
    #[must_use]
    pub fn shown_url(&self) -> String {
        redact_url(self.url.as_str())
    }
}

fn header_refusal(name: &str) -> Option<String> {
    let n = name.to_ascii_lowercase();
    if n.is_empty() || n.len() > 64 || !n.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
        return Some(format!("refused: {:?} is not a header name", name.chars().take(40).collect::<String>()));
    }
    if is_sensitive_header(&n) || n.starts_with("proxy-") {
        return Some(format!(
            "refused: astral.fetch never sets the {n} header. A credential does not go through a script's headers: the page's own session (cookies) is sent already, and there is no way to name a credential for a header"
        ));
    }
    if n.starts_with("sec-") || FORBIDDEN.contains(&n.as_str()) {
        return Some(format!("refused: astral.fetch does not set the {n} header"));
    }
    None
}

/// A `url` argument as reports and captions show it: credential-looking query
/// values replaced, also in a relative URL (`redact_url` alone leaves those as
/// they are, since it only reads absolute ones).
#[must_use]
pub fn shown_arg(raw: &str) -> String {
    let raw = raw.trim();
    if Url::parse(raw).is_ok() {
        return redact_url(raw);
    }
    let Ok(base) = Url::parse("https://relative.invalid/") else { return "[url]".into() };
    match base.join(raw) {
        Ok(u) => {
            let r = redact_url(u.as_str());
            r.strip_prefix("https://relative.invalid").map_or(r.clone(), str::to_owned)
        }
        Err(_) => "[unreadable url]".into(),
    }
}

/// Validate a `page_fetch` call against the tab's current URL.
///
/// # Errors
///
/// A message saying which rule refused it. Nothing has been sent.
pub fn plan(args: &Map<String, Value>, tab_url: &str) -> Result<FetchReq, String> {
    let method = match args.get("method") {
        None | Some(Value::Null) => "GET".to_owned(),
        Some(Value::String(m)) => m.trim().to_ascii_uppercase(),
        Some(_) => return Err("method must be a string".into()),
    };
    if !matches!(method.as_str(), "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE") {
        return Err(format!("refused: method {:?} is not one of GET, HEAD, POST, PUT, PATCH, DELETE", method.chars().take(20).collect::<String>()));
    }
    let raw = args.get("url").and_then(Value::as_str).ok_or("url is required: a path (/api/items) or an absolute URL on the tab's own origin")?;
    if raw.len() > 4096 {
        return Err("url longer than 4096 bytes".into());
    }
    let base = Url::parse(tab_url).map_err(|_| "refused: the tab's address cannot be read, so its origin is unknown".to_owned())?;
    let origin = base.origin();
    if !origin.is_tuple() || !matches!(base.scheme(), "http" | "https") {
        return Err("refused: astral.fetch needs a tab on an http(s) page; this one has no origin of its own (about:blank, a data: or file: page)".into());
    }
    let url = base.join(raw.trim()).map_err(|_| "refused: url does not parse".to_owned())?;
    if !url.username().is_empty() || url.password().is_some() {
        return Err("refused: a URL with a user name or password is never fetched".into());
    }
    let (want, got) = (origin.ascii_serialization(), url.origin().ascii_serialization());
    if !matches!(url.scheme(), "http" | "https") || got != want {
        return Err(format!(
            "refused: astral.fetch only reaches the tab's own origin ({want}); {} is not it. Open a tab on that site and fetch from there",
            redact_url(url.as_str()).chars().take(200).collect::<String>()
        ));
    }
    let mut headers = Vec::new();
    match args.get("headers") {
        None | Some(Value::Null) => {}
        Some(Value::Object(h)) => {
            if h.len() > MAX_HEADERS {
                return Err(format!("at most {MAX_HEADERS} headers"));
            }
            for (k, v) in h {
                if let Some(why) = header_refusal(k) {
                    return Err(why);
                }
                let v = v.as_str().ok_or_else(|| format!("header {:?} must be a string", k.chars().take(40).collect::<String>()))?;
                if v.len() > MAX_HEADER_VALUE || v.chars().any(char::is_control) {
                    return Err(format!("header {:?}: a value is at most {MAX_HEADER_VALUE} characters, on one line", k.chars().take(40).collect::<String>()));
                }
                if crate::redact::redact_secret_values(v) != v {
                    return Err(format!("refused: the value of header {:?} looks like a credential, and a script does not send those", k.chars().take(40).collect::<String>()));
                }
                headers.push((k.to_ascii_lowercase(), v.to_owned()));
            }
        }
        Some(_) => return Err("headers must be an object of strings".into()),
    }
    let body = match args.get("body") {
        None | Some(Value::Null) => None,
        Some(Value::String(b)) => Some(b.clone()),
        Some(_) => return Err("body must be a string (JSON.stringify an object yourself and set content-type)".into()),
    };
    if let Some(b) = &body {
        if b.len() > MAX_REQUEST_BODY {
            return Err(format!("body longer than {MAX_REQUEST_BODY} bytes"));
        }
        if matches!(method.as_str(), "GET" | "HEAD") {
            return Err(format!("{method} cannot have a body"));
        }
    }
    Ok(FetchReq { url, method, headers, body, origin: want })
}

/// The protected-env rule for a request: only a read, and a read without a body.
///
/// # Errors
///
/// A message naming the origin.
pub fn check_protected(req: &FetchReq) -> Result<(), String> {
    if req.is_read() && req.body.is_none() {
        Ok(())
    } else {
        Err(format!("refused: {} is on a protected env, where astral.fetch only sends GET or HEAD (and only from a test marked readOnly)", req.origin))
    }
}

/// Turn what the page answered into what a script gets: the status, the
/// redacted headers and the redacted text body, every string cleaned.
///
/// # Errors
///
/// The page's answer is not a fetch result.
pub fn finish(raw: &str, req: &FetchReq) -> Result<Value, String> {
    let v: Value = serde_json::from_str(raw).map_err(|_| "the page returned a malformed fetch result".to_owned())?;
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let status = capture::clamp(capture::num(&v, "status"), 999.0) as u16;
    let mut out = Map::new();
    out.insert("status".into(), json!(status));
    out.insert("ok".into(), json!((200..300).contains(&status)));
    out.insert("method".into(), json!(req.method));
    out.insert("url".into(), json!(req.shown_url()));
    if let Some(t) = capture::string(&v, "statusText", 100, false) {
        out.insert("statusText".into(), json!(t));
    }
    if v.get("redirected").and_then(Value::as_bool) == Some(true) {
        out.insert("redirected".into(), json!(true));
    }
    let headers: Map<String, Value> = capture::headers(&v, "headers").into_iter().map(|(k, h)| (k, json!(h))).collect();
    out.insert("headers".into(), Value::Object(headers));
    if let Some(b) = v.get("body").and_then(Value::as_str) {
        let (body, cut) = capture::redact_body_capped(b, MAX_RESPONSE_BODY);
        out.insert("body".into(), json!(body));
        if cut || v.get("truncated").and_then(Value::as_bool) == Some(true) {
            out.insert("truncated".into(), json!(true));
        }
    }
    if let Some(n) = capture::string(&v, "bodyNote", 200, false) {
        out.insert("bodyNote".into(), json!(n));
    }
    if let Some(ms) = v.get("durationMs").and_then(Value::as_f64).filter(|m| m.is_finite()) {
        out.insert("durationMs".into(), json!(ms.clamp(0.0, 3_600_000.0).round()));
    }
    Ok(Value::Object(out))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(v: &Value) -> Map<String, Value> {
        v.as_object().cloned().unwrap()
    }

    const TAB: &str = "https://app.example.test/dash?x=1";

    #[test]
    fn a_relative_or_same_origin_url_is_planned() {
        let r = plan(&args(&json!({"url": "/api/items?page=2"})), TAB).unwrap();
        assert_eq!(r.url.as_str(), "https://app.example.test/api/items?page=2");
        assert_eq!(r.method, "GET");
        assert_eq!(r.origin, "https://app.example.test");
        assert!(plan(&args(&json!({"url": "https://app.example.test/x", "method": "post", "body": "{}"})), TAB).unwrap().method == "POST");
    }

    #[test]
    fn another_origin_is_refused_before_anything_is_sent() {
        for u in [
            "https://evil.test/x",
            "http://app.example.test/x",
            "https://app.example.test:8443/x",
            "https://sub.app.example.test/x",
            "//evil.test/x",
            "https://app.example.test@evil.test/x",
            "https://user:pw@app.example.test/x",
            "javascript:alert(1)",
            "data:text/plain,hi",
            "file:///etc/passwd",
        ] {
            let e = plan(&args(&json!({ "url": u })), TAB).unwrap_err();
            assert!(e.starts_with("refused"), "{u}: {e}");
        }
        assert!(plan(&args(&json!({"url": "/x"})), "about:blank").unwrap_err().contains("no origin"));
        assert!(plan(&args(&json!({"url": "/x"})), "data:text/html,hi").is_err());
        assert!(plan(&args(&json!({"url": "/x"})), "not a url").is_err());
    }

    #[test]
    fn a_relative_url_is_redacted_for_reports_too() {
        assert_eq!(shown_arg("/api/me?page=2"), "/api/me?page=2");
        // Built at run time: a fixture, not a literal a secret scanner could take for a key.
        let fake = "abcdef0123".repeat(2);
        let shown = shown_arg(&format!("/api/me?access_token={fake}&page=2"));
        assert!(!shown.contains(&fake) && shown.starts_with("/api/me?"), "{shown}");
        assert!(!shown_arg(&format!("https://app.example.test/x?api_key={fake}")).contains(&fake));
    }

    #[test]
    fn methods_are_a_closed_list() {
        for m in ["CONNECT", "TRACE", "OPTIONS", "PROPFIND", "", "GET /x"] {
            assert!(plan(&args(&json!({"url": "/x", "method": m})), TAB).is_err(), "{m}");
        }
        for m in ["get", "HEAD", "Post", "PUT", "patch", "DELETE"] {
            assert!(plan(&args(&json!({"url": "/x", "method": m})), TAB).is_ok(), "{m}");
        }
    }

    #[test]
    fn credential_and_override_headers_are_refused_whatever_the_value() {
        for h in [
            "Authorization", "authorization", "Cookie", "Proxy-Authorization", "Proxy-Foo", "X-Api-Key", "X-Auth-Token", "X-CSRF-Token", "Set-Cookie", "Host", "Origin",
            "X-HTTP-Method-Override", "X-Method-Override", "Sec-Fetch-Site", "x-forwarded-for", "bad header",
        ] {
            let e = plan(&args(&json!({"url": "/x", "headers": { h: "x" }})), TAB).unwrap_err();
            assert!(e.starts_with("refused"), "{h}: {e}");
        }
        let ok = plan(&args(&json!({"url": "/x", "method": "POST", "body": "a=1", "headers": {"Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json"}})), TAB).unwrap();
        assert_eq!(ok.headers.len(), 2);
        // A credential-looking VALUE in an innocent header is refused too.
        let jwt = format!("eyJ{}.eyJ{}.{}", "a".repeat(12), "b".repeat(12), "c".repeat(12));
        assert!(plan(&args(&json!({"url": "/x", "headers": {"x-trace": jwt}})), TAB).unwrap_err().contains("credential"));
        assert!(plan(&args(&json!({"url": "/x", "headers": {"x-trace": "a\r\nCookie: b"}})), TAB).is_err());
    }

    #[test]
    fn bodies_are_strings_capped_and_never_on_a_read() {
        assert!(plan(&args(&json!({"url": "/x", "body": "x"})), TAB).unwrap_err().contains("cannot have a body"));
        assert!(plan(&args(&json!({"url": "/x", "method": "POST", "body": {"a": 1}})), TAB).is_err());
        assert!(plan(&args(&json!({"url": "/x", "method": "POST", "body": "x".repeat(MAX_REQUEST_BODY + 1)})), TAB).is_err());
    }

    #[test]
    fn a_protected_env_allows_only_reads() {
        let get = plan(&args(&json!({"url": "/x"})), TAB).unwrap();
        let head = plan(&args(&json!({"url": "/x", "method": "HEAD"})), TAB).unwrap();
        assert!(check_protected(&get).is_ok() && check_protected(&head).is_ok());
        for m in ["POST", "PUT", "PATCH", "DELETE"] {
            let w = plan(&args(&json!({"url": "/x", "method": m})), TAB).unwrap();
            assert!(check_protected(&w).unwrap_err().contains("GET or HEAD"), "{m}");
        }
    }

    #[test]
    fn the_page_gets_an_absolute_url_and_the_origin_to_hold() {
        let r = plan(&args(&json!({"url": "/x?a=1", "headers": {"Accept": "application/json"}})), TAB).unwrap();
        let v: Value = serde_json::from_str(&r.page_json()).unwrap();
        assert_eq!(v["url"], "https://app.example.test/x?a=1");
        assert_eq!(v["expectOrigin"], "https://app.example.test");
        assert_eq!(v["headers"]["accept"], "application/json");
        assert_eq!(r.cue_parts(), ("GET".to_owned(), "/x".to_owned()), "the cue never shows the query");
    }

    #[test]
    fn the_answer_is_redacted_like_the_network_log() {
        let (fake, tok) = ("abcdef0123".repeat(2), format!("tok_{}", "0123456789abcdef".repeat(2)));
        let req = plan(&args(&json!({"url": format!("/me?access_token={fake}")})), TAB).unwrap();
        let raw = json!({
            "status": 200, "statusText": "OK", "type": "basic",
            "headers": [["content-type", "application/json"], ["set-cookie", "sid=SECRETVALUE123"], ["x-request-id", "r1"]],
            "body": format!(r#"{{"email":"a@b.c","token":"{tok}","nested":{{"password":"hunter2hunter2"}},"note":"Bearer abcdefghijklmnop"}}"#),
            "durationMs": 12.4
        })
        .to_string();
        let out = finish(&raw, &req).unwrap();
        let text = out.to_string();
        for leaked in [tok.as_str(), "hunter2hunter2", "SECRETVALUE123", "abcdefghijklmnop", fake.as_str()] {
            assert!(!text.contains(leaked), "{leaked} leaked: {text}");
        }
        assert_eq!(out["status"], 200);
        assert_eq!(out["headers"]["content-type"], "application/json");
        assert!(out["body"].as_str().unwrap().contains("a@b.c"), "ordinary data survives");
        assert_eq!(out["headers"]["set-cookie"], "[redacted]");
    }

    #[test]
    fn a_redirect_and_a_non_text_body_are_described_not_followed_or_returned() {
        let req = plan(&args(&json!({"url": "/x"})), TAB).unwrap();
        let raw = json!({"status": 0, "type": "opaqueredirect", "redirected": true, "headers": [], "body": null, "bodyNote": "the server answered with a redirect"}).to_string();
        let out = finish(&raw, &req).unwrap();
        assert_eq!(out["redirected"], true);
        assert!(out.get("body").is_none() && out["bodyNote"].as_str().unwrap().contains("redirect"));
        assert!(finish("nope", &req).is_err());
    }

    #[test]
    fn a_big_body_is_cut_and_says_so() {
        let req = plan(&args(&json!({"url": "/x"})), TAB).unwrap();
        let raw = json!({"status": 200, "headers": [], "body": "x".repeat(MAX_RESPONSE_BODY + 500)}).to_string();
        let out = finish(&raw, &req).unwrap();
        assert_eq!(out["truncated"], true);
        assert!(out["body"].as_str().unwrap().chars().count() <= MAX_RESPONSE_BODY + 1);
    }
}
