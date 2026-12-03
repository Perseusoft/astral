//! Recent API calls per endpoint (#173, D6): the page's own outgoing fetch/XHR
//! requests, remembered so a person (or an agent) can save or resend one.
//!
//! What is kept, and what is not:
//!
//! * only requests to **loopback** (any port) or to an origin that is an env of
//!   a project the user added in Astral; any other site is ignored here and
//!   reaches a saved request only through an explicit "Save as request";
//! * the last [`KEEP_PER_ENDPOINT`] per `METHOD /path/{template}` (a numeric or
//!   UUID path segment is `{id}`), per origin, in
//!   `<data_dir>/astral/request-recents/<origin-hash>.json` (0600);
//! * the values come from the `DevTools` feed, which already redacts them, and go
//!   through the importer once more: a credential header becomes a
//!   `{{variable}}` (`authorization: Bearer {{authToken}}`) and is never stored;
//! * a body only when it is JSON, form or text and was not cut by the capture
//!   (at most [`MAX_BODY_BYTES`]).
//!
//! The caller checks Developer mode; this module is pure apart from the files.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use url::Url;

use super::import::{self, ImportOptions};
use super::model::SavedRequest;
use super::plan::is_loopback_url;
use crate::feed::{NetRequest, RequestKind};
use crate::project;

/// Calls kept per `METHOD /path/{template}`.
pub const KEEP_PER_ENDPOINT: usize = 5;
/// A remembered body is at most this long.
pub const MAX_BODY_BYTES: usize = 64 * 1024;
/// Endpoints kept per origin; the least recently seen go first.
pub const MAX_ENDPOINTS: usize = 60;
/// A file is at most this large; the oldest endpoints go until it fits.
const MAX_FILE_BYTES: usize = 1024 * 1024;
/// Files read when listing (one per origin).
const MAX_FILES: usize = 100;
/// Entries a listing returns.
pub const MAX_LISTED: usize = 200;
const VERSION: u32 = 1;

/// One remembered call.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Recent {
    /// The call as a saved request: absolute URL, credentials as `{{variables}}`.
    pub request: SavedRequest,
    /// The variables the request refers to for a credential: define them before resending.
    pub variables: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ms: Option<u64>,
    /// Epoch ms the page sent it.
    pub ts: i64,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct RecentFile {
    version: u32,
    origin: String,
    /// `METHOD /path/{template}` → newest first.
    endpoints: BTreeMap<String, Vec<Recent>>,
}

/// A remembered call with where it belongs, for listings.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentEntry {
    pub origin: String,
    /// `POST /api/orders/{id}`.
    pub key: String,
    /// How many calls of this endpoint are kept.
    pub seen: usize,
    #[serde(flatten)]
    pub recent: Recent,
}

/// `<astral_dir>/request-recents`.
#[must_use]
pub fn dir_in(astral_dir: &Path) -> PathBuf {
    astral_dir.join("request-recents")
}

/// Serialises read-modify-write of the files (one process, several tabs).
static WRITE: Mutex<()> = Mutex::new(());

fn is_uuid(s: &str) -> bool {
    s.len() == 36 && s.bytes().enumerate().all(|(i, b)| if matches!(i, 8 | 13 | 18 | 23) { b == b'-' } else { b.is_ascii_hexdigit() })
}

/// `POST /api/orders/{id}`: the method and the path with numeric and UUID
/// segments as `{id}`. The query is not part of an endpoint.
#[must_use]
pub fn endpoint_key(method: &str, url: &Url) -> String {
    let path: Vec<String> = url
        .path_segments()
        .map(|segs| segs.filter(|s| !s.is_empty()).map(|s| if s.bytes().all(|b| b.is_ascii_digit()) || is_uuid(s) { "{id}".to_owned() } else { s.to_owned() }).collect())
        .unwrap_or_default();
    format!("{} /{}", method.to_ascii_uppercase(), path.join("/"))
}

/// Does a URL belong to what recents remember: http(s), and loopback or one of `env_origins`?
#[must_use]
pub fn in_scope(url: &Url, env_origins: &[String]) -> bool {
    matches!(url.scheme(), "http" | "https") && url.username().is_empty() && url.password().is_none() && (is_loopback_url(url) || env_origins.iter().any(|o| *o == project::origin_of(url)))
}

fn file_name(origin: &str) -> String {
    let d = ring::digest::digest(&ring::digest::SHA256, origin.as_bytes());
    format!("{}.json", crate::transport::hex(&d.as_ref()[..8]))
}

/// The body worth keeping (also for "Save as request"): JSON, form or text, whole, within the cap.
#[must_use]
pub fn keepable_body<'a>(body: Option<&'a str>, headers: &[(String, String)]) -> Option<&'a str> {
    let b = body.filter(|b| !b.is_empty() && b.len() <= MAX_BODY_BYTES)?;
    // The capture marks a cut preview with an ellipsis: half a document is not a request body.
    if b.ends_with('…') {
        return None;
    }
    let ct = headers.iter().find(|(k, _)| k.eq_ignore_ascii_case("content-type")).map_or("", |(_, v)| v.as_str()).to_ascii_lowercase();
    (ct.is_empty() || ct.contains("json") || ct.contains("x-www-form-urlencoded") || ct.starts_with("text/")).then_some(b)
}

/// Turn what the feed saw into a [`Recent`] (no scope check, no I/O).
///
/// # Errors
///
/// The request does not validate as a saved request.
#[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)] // ms is finite, >= 0 and clamped to an hour
pub fn build(r: &NetRequest) -> Result<Recent, String> {
    let imported = import::from_net(&r.method, &r.url, &r.request_headers, keepable_body(r.request_body_preview.as_deref(), &r.request_headers), &ImportOptions::default())?;
    let mut request = imported.request;
    // A name for a list row, not the importer's.
    request.name = request.name.chars().take(120).collect();
    Ok(Recent {
        request,
        variables: imported.variables.into_iter().map(|v| v.name).collect(),
        status: r.status,
        ms: r.duration_ms.filter(|m| m.is_finite() && *m >= 0.0).map(|m| m.round().min(3.6e6) as u64),
        ts: r.start_ts,
    })
}

fn read_file(path: &Path) -> RecentFile {
    let Ok(m) = std::fs::symlink_metadata(path) else { return RecentFile::default() };
    if !m.is_file() || usize::try_from(m.len()).map_or(true, |n| n > MAX_FILE_BYTES + 4096) {
        return RecentFile::default();
    }
    std::fs::read_to_string(path).ok().and_then(|s| serde_json::from_str::<RecentFile>(&s).ok()).filter(|f| f.version == VERSION).unwrap_or_default()
}

fn plain_dir(dir: &Path) -> Result<(), String> {
    match std::fs::symlink_metadata(dir) {
        Ok(m) if m.file_type().is_symlink() || !m.is_dir() => Err("request-recents is not a plain folder".into()),
        Ok(_) => Ok(()),
        Err(_) => std::fs::create_dir_all(dir).map_err(|e| format!("could not create request-recents: {e}")),
    }
}

/// Add one call to its endpoint's list. An identical earlier call is replaced
/// (it moves to the front), the list keeps [`KEEP_PER_ENDPOINT`].
fn insert(file: &mut RecentFile, key: String, recent: Recent) {
    let list = file.endpoints.entry(key).or_default();
    list.retain(|x| x.request != recent.request);
    list.insert(0, recent);
    list.truncate(KEEP_PER_ENDPOINT);
    let newest = |l: &Vec<Recent>| l.first().map_or(0, |r| r.ts);
    while file.endpoints.len() > MAX_ENDPOINTS || serde_json::to_vec(&*file).map_or(0, |v| v.len()) > MAX_FILE_BYTES {
        let Some(oldest) = file.endpoints.iter().min_by_key(|(_, l)| newest(l)).map(|(k, _)| k.clone()) else { break };
        file.endpoints.remove(&oldest);
    }
}

/// Remember what the feed saw: the finished fetch/XHR calls in scope. Returns
/// how many were kept. `env_origins` is asked for only when a call is neither
/// loopback nor already known, so a page on loopback costs no config read.
///
/// # Errors
///
/// The folder or a file cannot be written.
pub fn observe(dir: &Path, requests: &[NetRequest], env_origins: impl FnOnce() -> Vec<String>) -> Result<usize, String> {
    let mut origins: Option<Vec<String>> = None;
    let mut env_origins = Some(env_origins);
    let mut kept: Vec<(String, String, Recent)> = Vec::new();
    for r in requests {
        let api = matches!(r.kind, RequestKind::Fetch | RequestKind::Xhr);
        // Not the agent's own calls (initiator `agent`), nor a preflight or a HEAD.
        if !api || r.pending || r.initiator.as_deref() == Some("agent") || matches!(r.method.to_ascii_uppercase().as_str(), "OPTIONS" | "HEAD") {
            continue;
        }
        let Ok(url) = Url::parse(&r.url) else { continue };
        let known = if is_loopback_url(&url) {
            Vec::new()
        } else {
            origins.get_or_insert_with(|| env_origins.take().map(|f| f()).unwrap_or_default()).clone()
        };
        if !in_scope(&url, &known) {
            continue;
        }
        let Ok(recent) = build(r) else { continue };
        kept.push((project::origin_of(&url), endpoint_key(&r.method, &url), recent));
    }
    if kept.is_empty() {
        return Ok(0);
    }
    plain_dir(dir)?;
    let _guard = WRITE.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let n = kept.len();
    let mut by_origin: BTreeMap<String, Vec<(String, Recent)>> = BTreeMap::new();
    for (o, k, r) in kept {
        by_origin.entry(o).or_default().push((k, r));
    }
    for (origin, items) in by_origin {
        let path = dir.join(file_name(&origin));
        let mut file = read_file(&path);
        file.version = VERSION;
        file.origin = origin;
        for (k, r) in items {
            insert(&mut file, k, r);
        }
        let bytes = serde_json::to_vec(&file).map_err(|e| e.to_string())?;
        crate::testrun::write_private(&path, &bytes).map_err(|e| format!("could not write request-recents: {e}"))?;
    }
    Ok(n)
}

/// The remembered calls, newest first, optionally of one origin
/// (`http://127.0.0.1:4565`). At most [`MAX_LISTED`].
#[must_use]
pub fn list(dir: &Path, origin: Option<&str>) -> Vec<RecentEntry> {
    let files: Vec<RecentFile> = if let Some(o) = origin {
        let norm = Url::parse(o).map_or_else(|_| o.trim_end_matches('/').to_owned(), |u| project::origin_of(&u));
        vec![read_file(&dir.join(file_name(&norm)))]
    } else {
        let Ok(rd) = std::fs::read_dir(dir) else { return Vec::new() };
        rd.flatten().filter(|e| e.path().extension().is_some_and(|x| x == "json")).take(MAX_FILES).map(|e| read_file(&e.path())).collect()
    };
    let mut out: Vec<RecentEntry> = files
        .into_iter()
        .flat_map(|f| {
            let origin = f.origin;
            f.endpoints.into_iter().flat_map(move |(key, list)| {
                let seen = list.len();
                let origin = origin.clone();
                list.into_iter().map(move |recent| RecentEntry { origin: origin.clone(), key: key.clone(), seen, recent })
            })
        })
        .collect();
    out.sort_by(|a, b| b.recent.ts.cmp(&a.recent.ts).then_with(|| a.key.cmp(&b.key)));
    out.truncate(MAX_LISTED);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::requests::model::Body;

    fn net(method: &str, url: &str, headers: &[(&str, &str)], body: Option<&str>, ts: i64) -> NetRequest {
        NetRequest {
            seq: 1,
            id: format!("r{ts}"),
            nav_id: 1,
            method: method.into(),
            url: url.into(),
            status: Some(201),
            status_text: None,
            kind: RequestKind::Fetch,
            start_ts: ts,
            duration_ms: Some(12.4),
            size_bytes: None,
            pending: false,
            failed: None,
            request_headers: headers.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect(),
            response_headers: Vec::new(),
            request_body_preview: body.map(str::to_owned),
            response_body_preview: None,
            server_timing: None,
            timing: None,
            action: None,
            initiator: Some("page".into()),
            error_group_id: None,
        }
    }

    fn none() -> Vec<String> {
        Vec::new()
    }

    #[test]
    fn numeric_and_uuid_segments_become_id() {
        let k = |u: &str| endpoint_key("post", &Url::parse(u).unwrap());
        assert_eq!(k("http://127.0.0.1:4565/api/orders"), "POST /api/orders");
        assert_eq!(k("http://127.0.0.1:4565/api/orders/42/items/7?x=1"), "POST /api/orders/{id}/items/{id}");
        assert_eq!(k("http://127.0.0.1:4565/api/users/3f2a9c1e-5b7d-4e0a-9c1f-0123456789ab"), "POST /api/users/{id}");
        assert_eq!(k("http://127.0.0.1:4565/v2/orders"), "POST /v2/orders");
        assert_eq!(k("http://127.0.0.1:4565/"), "POST /");
    }

    #[test]
    fn keeps_the_last_five_per_endpoint_newest_first() {
        let d = tempfile::tempdir().unwrap();
        for i in 1..=7 {
            let body = format!(r#"{{"qty":{i}}}"#);
            observe(d.path(), &[net("POST", "http://127.0.0.1:4565/api/orders", &[("content-type", "application/json")], Some(&body), i)], none).unwrap();
        }
        // A different endpoint does not push those out.
        observe(d.path(), &[net("GET", "http://127.0.0.1:4565/api/products/9", &[], None, 100)], none).unwrap();
        let all = list(d.path(), Some("http://127.0.0.1:4565"));
        let orders: Vec<&RecentEntry> = all.iter().filter(|e| e.key == "POST /api/orders").collect();
        assert_eq!(orders.len(), KEEP_PER_ENDPOINT);
        assert!(orders.iter().all(|e| e.seen == 5));
        assert_eq!(orders[0].recent.ts, 7);
        assert_eq!(orders[4].recent.ts, 3);
        assert!(matches!(&orders[0].recent.request.body, Body::Json { json } if json["qty"] == 7));
        assert_eq!(all.iter().filter(|e| e.key == "GET /api/products/{id}").count(), 1);
        assert_eq!(all[0].key, "GET /api/products/{id}", "newest first overall");
    }

    #[test]
    fn an_identical_call_replaces_instead_of_stacking() {
        let d = tempfile::tempdir().unwrap();
        for ts in [1, 2, 3] {
            observe(d.path(), &[net("GET", "http://localhost:3000/api/ping", &[], None, ts)], none).unwrap();
        }
        let all = list(d.path(), None);
        assert_eq!(all.len(), 1);
        assert_eq!(all[0].recent.ts, 3);
    }

    #[test]
    fn out_of_scope_origins_are_ignored() {
        let d = tempfile::tempdir().unwrap();
        let reqs = [
            net("GET", "https://api.example.com/v1/users", &[], None, 1),
            net("GET", "http://192.168.1.20:8080/api", &[], None, 2),
            net("GET", "https://other.test/x", &[], None, 3),
        ];
        assert_eq!(observe(d.path(), &reqs, || vec!["https://staging.example.org".to_owned()]).unwrap(), 0);
        assert!(list(d.path(), None).is_empty());
        // An env origin of a user's project is in scope; its look-alike is not.
        let reqs = [net("GET", "https://staging.example.org/api/ok", &[], None, 4), net("GET", "https://staging.example.org.evil.test/api", &[], None, 5)];
        assert_eq!(observe(d.path(), &reqs, || vec!["https://staging.example.org".to_owned()]).unwrap(), 1);
        let all = list(d.path(), None);
        assert_eq!(all.len(), 1);
        assert_eq!(all[0].origin, "https://staging.example.org");
    }

    #[test]
    fn loopback_needs_no_config_read() {
        let d = tempfile::tempdir().unwrap();
        let r = observe(d.path(), &[net("GET", "http://127.0.0.1:4565/api/x", &[], None, 1)], || panic!("the config must not be read for loopback")).unwrap();
        assert_eq!(r, 1);
    }

    #[test]
    fn a_credential_header_becomes_a_variable_and_is_never_stored() {
        let d = tempfile::tempdir().unwrap();
        // The feed has already replaced the value with its marker; a raw value must not survive either.
        let reqs = [
            net("POST", "http://127.0.0.1:4565/api/orders", &[("authorization", "[redacted]"), ("x-api-key", "pw"), ("content-type", "application/json")], Some(r#"{"sku":"A-1"}"#), 1),
            net("GET", "http://127.0.0.1:4565/api/me", &[("authorization", "Bearer pw-raw")], None, 2),
        ];
        observe(d.path(), &reqs, none).unwrap();
        let all = list(d.path(), None);
        let post = all.iter().find(|e| e.key == "POST /api/orders").unwrap();
        assert_eq!(post.recent.request.headers["authorization"], "{{authToken}}");
        assert_eq!(post.recent.request.headers["x-api-key"], "{{apiKey}}");
        assert!(post.recent.variables.iter().any(|v| v == "authToken"));
        let me = all.iter().find(|e| e.key == "GET /api/me").unwrap();
        assert_eq!(me.recent.request.headers["authorization"], "Bearer {{authToken}}");
        for f in std::fs::read_dir(d.path()).unwrap().flatten() {
            let text = std::fs::read_to_string(f.path()).unwrap();
            assert!(!text.contains("pw-raw") && !text.contains("[redacted]") && !text.contains("\"pw\""), "{text}");
        }
    }

    #[test]
    fn bodies_are_kept_only_when_whole_and_of_a_text_type() {
        let d = tempfile::tempdir().unwrap();
        let big = "x".repeat(MAX_BODY_BYTES + 1);
        let reqs = [
            net("POST", "http://127.0.0.1:1/a", &[("content-type", "application/json")], Some(r#"{"a":1}"#), 1),
            net("POST", "http://127.0.0.1:1/b", &[("content-type", "application/json")], Some("{\"a\":…"), 2),
            net("POST", "http://127.0.0.1:1/c", &[("content-type", "application/octet-stream")], Some("abc"), 3),
            net("POST", "http://127.0.0.1:1/d", &[("content-type", "text/plain")], Some(&big), 4),
            net("POST", "http://127.0.0.1:1/e", &[("content-type", "application/x-www-form-urlencoded")], Some("q=1&r=two"), 5),
        ];
        observe(d.path(), &reqs, none).unwrap();
        let all = list(d.path(), None);
        let body = |k: &str| all.iter().find(|e| e.key == k).unwrap().recent.request.body.clone();
        assert!(matches!(body("POST /a"), Body::Json { .. }));
        assert!(matches!(body("POST /b"), Body::None));
        assert!(matches!(body("POST /c"), Body::None));
        assert!(matches!(body("POST /d"), Body::None));
        assert!(matches!(body("POST /e"), Body::Form { .. }));
    }

    #[test]
    fn pending_agent_preflight_and_resource_requests_are_skipped() {
        let d = tempfile::tempdir().unwrap();
        let mut pending = net("GET", "http://127.0.0.1:1/p", &[], None, 1);
        pending.pending = true;
        let mut agent = net("GET", "http://127.0.0.1:1/a", &[], None, 2);
        agent.initiator = Some("agent".into());
        let mut img = net("GET", "http://127.0.0.1:1/i.png", &[], None, 3);
        img.kind = RequestKind::Image;
        let reqs = [pending, agent, img, net("OPTIONS", "http://127.0.0.1:1/o", &[], None, 4), net("HEAD", "http://127.0.0.1:1/h", &[], None, 5)];
        assert_eq!(observe(d.path(), &reqs, none).unwrap(), 0);
        assert!(!d.path().join("x").exists() && list(d.path(), None).is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn the_file_is_private() {
        use std::os::unix::fs::PermissionsExt;
        let d = tempfile::tempdir().unwrap();
        observe(d.path(), &[net("GET", "http://127.0.0.1:4565/api/x", &[], None, 1)], none).unwrap();
        for f in std::fs::read_dir(d.path()).unwrap().flatten() {
            assert_eq!(f.metadata().unwrap().permissions().mode() & 0o777, 0o600);
        }
    }

    #[test]
    fn a_linked_folder_is_refused() {
        #[cfg(unix)]
        {
            let d = tempfile::tempdir().unwrap();
            let target = d.path().join("real");
            std::fs::create_dir(&target).unwrap();
            let link = d.path().join("request-recents");
            std::os::unix::fs::symlink(&target, &link).unwrap();
            assert!(observe(&link, &[net("GET", "http://127.0.0.1:1/x", &[], None, 1)], none).is_err());
            assert!(std::fs::read_dir(&target).unwrap().next().is_none());
        }
    }

    #[test]
    fn an_unreadable_or_foreign_file_lists_nothing() {
        let d = tempfile::tempdir().unwrap();
        std::fs::write(d.path().join("a.json"), "{not json").unwrap();
        std::fs::write(d.path().join("b.json"), r#"{"version":9,"origin":"x","endpoints":{}}"#).unwrap();
        assert!(list(d.path(), None).is_empty());
    }
}
