//! An `OpenAPI` 3.0 / 3.1 or Swagger 2.0 document into saved requests (#210).
//!
//! Pure: no network, no files. [`parse`] turns the document text (JSON) into
//! an [`OpenApiPreview`]: one [`SavedRequest`] per operation, the variables
//! they refer to, and notes about what was dropped or assumed. [`save`] writes
//! the chosen operations into a project. Fetching the document is
//! [`super::exec::fetch_spec`], which goes through the same safety plan as a
//! request.
//!
//! * `{{baseUrl}}` comes from `servers[0]` (3.x), `host` + `basePath` +
//!   `schemes` (2.0) or the fallback origin; a path parameter `{id}` is
//!   `{{id}}`.
//! * A request body is a JSON example from the document, else a minimal one
//!   made from the schema (required properties, first enum value, bounded
//!   depth, cycles cut).
//! * Authentication becomes variables (`Bearer {{authToken}}`,
//!   `Basic {{basicAuth}}`, `{{apiKey}}`). No credential literal of the
//!   document is copied: credential-named keys and generated-looking values
//!   become variables or a plain placeholder, and a request that still holds
//!   a credential literal is dropped.
//! * `$ref` is followed inside the document only, to a bounded depth.
//! * Ids are stable (`folder/operationId`, else `folder/method-path`), so a
//!   second import replaces the first instead of duplicating it.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write as _;
use std::path::Path;

use serde::Serialize;
use serde_json::{Map, Value};
use url::Url;

use super::import::{camel, NewVar};
use super::model::{self, Body, Expect, SavedRequest, Scenario, Transport};
use super::{plan, tools, MAX_FILE_BYTES};

/// The document is at most this large.
pub const MAX_DOC_BYTES: usize = 5 * 1024 * 1024;
/// At most this many operations are previewed.
pub const MAX_OPERATIONS: usize = 500;
/// `$ref` chains and schema nesting stop here.
const MAX_DEPTH: usize = 8;
const MAX_REF_HOPS: usize = 16;
/// Schema nodes sampled for a whole document. Depth alone does not bound a
/// schema DAG (nine schemas of eight required `$ref`s each is ~10^8 nodes).
const SAMPLE_BUDGET: usize = 20_000;
/// Bytes of examples copied into requests for a whole document: one example
/// is copied per operation that uses it, so this bounds the amplification.
const EXAMPLE_BUDGET: usize = 4 * 1024 * 1024;
/// Serialized size of all the previewed requests together.
pub const MAX_PREVIEW_BYTES: usize = 4 * 1024 * 1024;

const METHODS: &[&str] = &["get", "put", "post", "delete", "options", "head", "patch"];
/// Built-in variables: no parameter may shadow them.
const BUILTIN: &[&str] = &["baseUrl", "env"];
/// The credential variables the importer makes: a path parameter must not share
/// their name (a secret variable may not sit in a URL).
const CREDENTIAL_VARS: &[&str] = &["authToken", "basicAuth", "apiKey"];

#[derive(Debug, Clone, Default)]
pub struct OpenApiOptions<'a> {
    /// The page's origin (or any `http(s)` URL of it): used for a relative
    /// `servers` URL and when the document names no server.
    pub fallback_origin: Option<&'a str>,
}

/// Where `{{baseUrl}}` comes from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BaseUrl {
    /// `http://127.0.0.1:4565`; empty when `source` is `none`.
    pub value: String,
    /// `servers` | `host` | `fallback` | `none`.
    pub source: &'static str,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenApiOperation {
    /// The request id it will be saved under: `folder/name`.
    pub id: String,
    /// Upper case.
    pub method: String,
    /// The path template, `/products/{id}`.
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub operation_id: Option<String>,
    pub summary: String,
    /// The first tag, as written.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tag: Option<String>,
    /// The folder of `id`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub folder: Option<String>,
    pub deprecated: bool,
    pub request: SavedRequest,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenApiPreview {
    pub title: String,
    pub version: String,
    /// `openapi 3.1.0` or `swagger 2.0`.
    pub spec: String,
    /// SHA-256 (hex) of the exact document text this preview was made from:
    /// an import must present it and is refused when the document differs.
    pub spec_sha256: String,
    pub base_url: BaseUrl,
    pub operations: Vec<OpenApiOperation>,
    /// Operations the document has (before the cap and before drops).
    pub total_operations: usize,
    /// The operation cap cut the list.
    pub truncated: bool,
    /// Variables to define before sending: path parameters and credentials.
    pub variables: Vec<NewVar>,
    pub notes: Vec<String>,
}

/// Parse a document.
///
/// # Errors
///
/// Over [`MAX_DOC_BYTES`], not JSON, or neither `OpenAPI` 3.x nor Swagger 2.0.
pub fn parse(text: &str, opts: &OpenApiOptions<'_>) -> Result<OpenApiPreview, String> {
    if text.len() > MAX_DOC_BYTES {
        return Err(format!("the document is larger than {} MB", MAX_DOC_BYTES / (1024 * 1024)));
    }
    let doc: Value = serde_json::from_str(text.trim_start_matches('\u{feff}')).map_err(|e| {
        if text.trim_start().starts_with(['{', '[']) {
            format!("the document is not valid JSON: {e}")
        } else {
            "the document is not JSON: only JSON specs (openapi.json, swagger.json) can be imported".to_owned()
        }
    })?;
    let (v2, spec) = match (doc.get("openapi").and_then(Value::as_str), doc.get("swagger").and_then(Value::as_str)) {
        (Some(v), _) if v.starts_with("3.") => (false, format!("openapi {v}")),
        (_, Some("2.0")) => (true, "swagger 2.0".to_owned()),
        _ => return Err("not an OpenAPI 3.x or Swagger 2.0 document (no `openapi: 3.x` or `swagger: \"2.0\"`)".into()),
    };
    let spec_sha256 = sha256_hex(text);
    let mut cx = Cx { doc: &doc, v2, notes: Vec::new(), vars: Vec::new(), warned: BTreeSet::new(), samples_left: SAMPLE_BUDGET, example_bytes_left: EXAMPLE_BUDGET };
    let base = cx.base_url(opts.fallback_origin);
    let info = doc.get("info");
    let text_of = |k: &str| info.and_then(|i| i.get(k)).and_then(Value::as_str).map(|s| crate::capture::clean_text(s, 200, false)).unwrap_or_default();

    let mut found = Vec::new();
    let mut total = 0;
    let mut ids: BTreeSet<String> = BTreeSet::new();
    let mut preview_bytes = 0usize;
    let mut cut_by_size = false;
    let empty = Map::new();
    let paths = doc.get("paths").and_then(Value::as_object).unwrap_or(&empty);
    for (path, item) in paths {
        if path.starts_with("x-") || !path.starts_with('/') {
            continue;
        }
        let Some(item) = cx.deref(item) else { continue };
        for m in METHODS {
            let Some(op) = item.get(*m).and_then(Value::as_object) else { continue };
            total += 1;
            if total > MAX_OPERATIONS {
                continue;
            }
            if cut_by_size {
                continue;
            }
            if let Some(o) = cx.operation(m, path, item, op, &mut ids) {
                preview_bytes += json_size(&o.request);
                if preview_bytes > MAX_PREVIEW_BYTES {
                    cut_by_size = true;
                    cx.notes.push(format!("the preview reached {} MB: the remaining operations are not listed", MAX_PREVIEW_BYTES / (1024 * 1024)));
                    continue;
                }
                found.push(o);
            }
        }
        if item.get("trace").is_some() {
            cx.note("a TRACE operation was skipped: Astral does not send TRACE");
        }
    }
    let truncated = total > MAX_OPERATIONS || cut_by_size;
    if total > MAX_OPERATIONS {
        cx.notes.push(format!("the document has {total} operations: only the first {MAX_OPERATIONS} are listed"));
    }
    if total == 0 {
        cx.notes.push("the document has no operations under `paths`".into());
    }
    if base.source == "none" {
        cx.notes.push("the document names no absolute server and no page origin was given: define {{baseUrl}} in an env of the project".into());
    }
    Ok(OpenApiPreview { title: text_of("title"), version: text_of("version"), spec, spec_sha256, base_url: base, operations: found, total_operations: total, truncated, variables: cx.vars, notes: cx.notes })
}

/// Hex SHA-256 of a text.
#[must_use]
pub fn sha256_hex(text: &str) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(text.as_bytes()).iter().fold(String::with_capacity(64), |mut s, b| {
        let _ = write!(s, "{b:02x}");
        s
    })
}

/// Serialized JSON size of a value, without building the text.
fn json_size<T: Serialize>(v: &T) -> usize {
    struct Count(usize);
    impl std::io::Write for Count {
        fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
            self.0 += b.len();
            Ok(b.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }
    let mut c = Count(0);
    if serde_json::to_writer(&mut c, v).is_err() {
        return usize::MAX;
    }
    c.0
}

// ── saving ───────────────────────────────────────────────────────────────────

/// What [`save`] wrote.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveReport {
    pub created: Vec<String>,
    pub updated: Vec<String>,
    pub failed: Vec<SaveFailure>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveFailure {
    pub id: String,
    pub error: String,
}

/// Save operations into the project's `.astral/requests`, replacing a request
/// that has the same id. One failing operation does not stop the others.
#[must_use]
pub fn save(root: &Path, ops: &[&OpenApiOperation]) -> SaveReport {
    let mut report = SaveReport::default();
    for op in ops {
        let existed = model::path_for(root, &op.id).is_ok_and(|p| std::fs::symlink_metadata(p).is_ok());
        let mut req = op.request.clone();
        match tools::finish_save(root, Some(&op.id), None, &mut req, true) {
            Ok((id, _)) => if existed { report.updated.push(id) } else { report.created.push(id) },
            Err(error) => report.failed.push(SaveFailure { id: op.id.clone(), error: crate::capture::clean_text(&error, 300, false) }),
        }
    }
    report
}

/// What an import wrote, and what still has to be set up.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Imported {
    /// New saved requests (ids).
    pub created: Vec<String>,
    /// Existing ones that were replaced.
    pub updated: Vec<String>,
    /// Operations that could not be saved, each with why.
    pub failed: Vec<SaveFailure>,
    pub base_url: BaseUrl,
    /// Variables to define before the requests can run.
    pub variables: Vec<NewVar>,
    pub notes: Vec<String>,
}

/// Put every operation of a preview under the folder `parent` (`api`,
/// `api/v2`): ids become `parent/<id>`, and the tag folder `orders` becomes
/// `parent/orders`. A tag is one folder level, so `parent` may have at most
/// [`model::MAX_FOLDER_DEPTH`] - 1 levels. The document is untouched, so
/// `spec_sha256` stays the document's.
///
/// # Errors
///
/// `parent` is not a folder path, or already has the deepest level (the tag
/// folders would not fit).
pub fn nest_under(preview: &mut OpenApiPreview, parent: &str) -> Result<(), String> {
    model::check_folder_path(parent)?;
    if model::folder_depth(parent) >= model::MAX_FOLDER_DEPTH {
        return Err(format!(
            "the folder {parent} is already {} levels deep and the tags of the document need one more: choose a folder with at most {} levels",
            model::MAX_FOLDER_DEPTH,
            model::MAX_FOLDER_DEPTH - 1
        ));
    }
    for op in &mut preview.operations {
        op.id = format!("{parent}/{}", op.id);
        op.folder = Some(op.folder.take().map_or_else(|| parent.to_owned(), |f| format!("{parent}/{f}")));
    }
    Ok(())
}

/// Save the chosen operations of a preview (`wanted` are ids; `None`: all of
/// them) into `root`, after checking that the document the preview was made
/// from is the one the caller saw (`spec_sha256`, the anti-TOCTOU rule of the
/// import: the document is read again, so it could have changed).
///
/// # Errors
///
/// A different document, more than [`MAX_OPERATIONS`] ids, an id that is not in
/// the preview. One operation failing to save is in `failed`, not an error.
pub fn import_selected(root: &Path, preview: OpenApiPreview, wanted: Option<&[String]>, spec_sha256: &str) -> Result<Imported, String> {
    if !preview.spec_sha256.eq_ignore_ascii_case(spec_sha256.trim()) {
        return Err("the API description changed since the preview; preview again".into());
    }
    if wanted.is_some_and(|w| w.len() > MAX_OPERATIONS) {
        return Err(format!("at most {MAX_OPERATIONS} operations can be imported at once"));
    }
    let chosen: Vec<&OpenApiOperation> = match wanted {
        None => preview.operations.iter().collect(),
        Some(w) => {
            let missing: Vec<String> = w.iter().filter(|id| !preview.operations.iter().any(|o| &o.id == *id)).take(5).map(|m| crate::capture::clean_text(m, 80, false)).collect();
            if !missing.is_empty() {
                return Err(format!("not in the document: {}", missing.join(", ")));
            }
            preview.operations.iter().filter(|o| w.contains(&o.id)).collect()
        }
    };
    let report = save(root, &chosen);
    Ok(Imported { created: report.created, updated: report.updated, failed: report.failed, base_url: preview.base_url, variables: preview.variables, notes: preview.notes })
}

// ── the converter ────────────────────────────────────────────────────────────

struct Cx<'d> {
    doc: &'d Value,
    v2: bool,
    notes: Vec<String>,
    vars: Vec<NewVar>,
    warned: BTreeSet<String>,
    /// `sample` calls left for the document.
    samples_left: usize,
    /// Bytes of examples that may still be copied.
    example_bytes_left: usize,
}

#[derive(Clone, Copy)]
struct Param<'d> {
    name: &'d str,
    loc: &'d str,
    required: bool,
    node: &'d Value,
}

impl<'d> Cx<'d> {
    /// A note, once.
    fn note(&mut self, s: &str) {
        if self.warned.insert(s.to_owned()) {
            self.notes.push(s.to_owned());
        }
    }

    /// Copy an example into a request, unless it would not fit a saved file or
    /// the document's copy budget.
    fn copy_example(&mut self, v: &Value) -> Option<Value> {
        let n = json_size(v);
        if n > MAX_FILE_BYTES || n > self.example_bytes_left {
            self.note("an example larger than a saved request may be (or too many large examples) was skipped");
            return None;
        }
        self.example_bytes_left -= n;
        Some(v.clone())
    }

    fn var(&mut self, name: &str, hint: &str) {
        if !self.vars.iter().any(|v| v.name == name) {
            self.vars.push(NewVar { name: name.to_owned(), hint: hint.to_owned() });
        }
    }

    /// Follow `$ref` inside the document (`#/…` only). A remote reference, a
    /// missing target or a chain that is too long is a note and `None`.
    fn deref(&mut self, v: &'d Value) -> Option<&'d Value> {
        let mut cur = v;
        for _ in 0..MAX_REF_HOPS {
            let Some(r) = cur.get("$ref").and_then(Value::as_str) else { return Some(cur) };
            cur = self.ref_target(r)?;
        }
        self.note("a $ref chain was too long and was cut");
        None
    }

    /// The node a `#/…` reference names.
    fn ref_target(&mut self, r: &str) -> Option<&'d Value> {
        let doc = self.doc;
        let Some(ptr) = r.strip_prefix('#') else {
            self.note("a remote $ref was not followed (only references inside the document are resolved)");
            return None;
        };
        let t = doc.pointer(&percent_decode(ptr));
        if t.is_none() {
            self.note(&format!("a $ref points nowhere inside the document: {}", crate::capture::clean_text(r, 80, false)));
        }
        t
    }

    // ── base url ─────────────────────────────────────────────────────────────

    fn base_url(&mut self, fallback: Option<&str>) -> BaseUrl {
        let fb = fallback.and_then(|f| Url::parse(f).ok()).filter(|u| matches!(u.scheme(), "http" | "https") && u.host().is_some());
        let fb_origin = fb.as_ref().map(|u| u.origin().ascii_serialization());
        let none = BaseUrl { value: String::new(), source: "none" };
        let from_fb = |o: &Option<String>| o.clone().map_or(none.clone(), |value| BaseUrl { value, source: "fallback" });
        if self.v2 {
            let doc = self.doc;
            let base_path = doc.get("basePath").and_then(Value::as_str).unwrap_or("").trim_end_matches('/');
            let base_path = if base_path.is_empty() || base_path.starts_with('/') { base_path.to_owned() } else { format!("/{base_path}") };
            let Some(host) = doc.get("host").and_then(Value::as_str).filter(|h| !h.is_empty() && !h.contains(['/', '@', ' '])) else {
                return match &fb_origin {
                    Some(o) => BaseUrl { value: format!("{o}{base_path}"), source: "fallback" },
                    None => none,
                };
            };
            let schemes: Vec<&str> = doc.get("schemes").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
            let scheme = if schemes.contains(&"https") { "https" } else if schemes.contains(&"http") { "http" } else { fb.as_ref().map_or("https", Url::scheme) };
            return match Url::parse(&format!("{scheme}://{host}")) {
                Ok(u) => BaseUrl { value: format!("{}{base_path}", u.origin().ascii_serialization()), source: "host" },
                Err(_) => from_fb(&fb_origin),
            };
        }
        let Some(server) = self.doc.pointer("/servers/0") else { return from_fb(&fb_origin) };
        let Some(raw) = server.get("url").and_then(Value::as_str) else { return from_fb(&fb_origin) };
        let mut url = raw.to_owned();
        if let Some(vs) = server.get("variables").and_then(Value::as_object) {
            for (name, def) in vs {
                let val = def.get("default").and_then(Value::as_str).or_else(|| def.pointer("/enum/0").and_then(Value::as_str)).unwrap_or("");
                url = url.replace(&format!("{{{name}}}"), val);
            }
        }
        if url.contains(['{', '}']) {
            self.note("the first server URL has a variable without a default: {{baseUrl}} was left to define");
            return from_fb(&fb_origin);
        }
        let abs = if url.starts_with("http://") || url.starts_with("https://") {
            Url::parse(&url).ok()
        } else {
            fb_origin.as_deref().and_then(|o| Url::parse(o).ok()).and_then(|o| o.join(&url).ok())
        };
        let Some(mut u) = abs.filter(|u| matches!(u.scheme(), "http" | "https") && u.host().is_some()) else {
            if url.starts_with("http") {
                self.note("the first server URL is not a valid URL");
            }
            return from_fb(&fb_origin);
        };
        if !u.username().is_empty() || u.password().is_some() {
            self.note("credentials in the server URL were dropped");
            let _ = u.set_username("");
            let _ = u.set_password(None);
        }
        u.set_query(None);
        u.set_fragment(None);
        BaseUrl { value: u.as_str().trim_end_matches('/').to_owned(), source: "servers" }
    }

    // ── one operation ────────────────────────────────────────────────────────

    fn operation(&mut self, method: &str, path: &str, item: &'d Value, op: &'d Map<String, Value>, ids: &mut BTreeSet<String>) -> Option<OpenApiOperation> {
        let method_up = method.to_ascii_uppercase();
        let label = format!("{method_up} {path}");
        let operation_id = op.get("operationId").and_then(Value::as_str).filter(|s| !s.trim().is_empty()).map(|s| crate::capture::clean_text(s, 100, false));
        let summary_raw = op.get("summary").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty());
        let name = summary_raw.map_or_else(|| label.clone(), |s| crate::capture::clean_text(s, 120, false));
        let tag = op.get("tags").and_then(Value::as_array).and_then(|t| t.iter().find_map(Value::as_str)).map(|s| crate::capture::clean_text(s, 60, false)).filter(|s| !s.is_empty());
        let folder = tag.as_deref().and_then(segment).or_else(|| path_folder(path));
        let stem = operation_id.as_deref().map_or_else(|| model::slug(&format!("{method} {path}")), model::slug);
        let id = unique_id(folder.as_deref(), &stem, ids);

        let mut req = SavedRequest {
            version: 1,
            name,
            ticket: None,
            method: method_up.clone(),
            url: String::new(),
            query: BTreeMap::new(),
            headers: BTreeMap::new(),
            body: Body::None,
            transport: Transport::Direct,
            expect: Expect::default(),
            notes: op.get("description").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).map(|s| crate::capture::clean_text(s, 600, true)),
            scenarios: Vec::new(),
        };

        let params = self.parameters(item, op);
        let mut url_path = String::new();
        let mut rest = path;
        while let Some(i) = rest.find('{') {
            let Some(j) = rest[i..].find('}') else { break };
            let raw = &rest[i + 1..i + j];
            url_path.push_str(&rest[..i]);
            let name = path_var_name(raw);
            let node = params.iter().find(|p| p.loc == "path" && p.name == raw).map(|p| p.node);
            let hint = match node.and_then(|n| self.param_sample(n)).map(|v| scalar(&v)).filter(|s| !s.is_empty() && !looks_credential(s) && s.len() <= 60) {
                Some(e) => format!("path parameter {raw} (for example {e})"),
                None => format!("path parameter {raw}"),
            };
            self.var(&name, &hint);
            let _ = write!(url_path, "{{{{{name}}}}}");
            rest = &rest[i + j + 1..];
        }
        url_path.push_str(rest);
        req.url = format!("{{{{baseUrl}}}}{url_path}");

        for p in &params {
            if !p.required || !matches!(p.loc, "query" | "header") {
                continue;
            }
            let lname = p.name.to_ascii_lowercase();
            if p.loc == "header" && (matches!(lname.as_str(), "authorization" | "content-type" | "accept" | "cookie") || plan::is_forbidden_header(&lname)) {
                continue;
            }
            let sensitive = if p.loc == "query" { crate::redact::is_sensitive_query_param(p.name) } else { model::header_is_credential(p.name) };
            let sample = self.param_sample(p.node).map(|v| scalar(&v)).unwrap_or_default();
            let value = if sensitive || sample.is_empty() || looks_credential(&sample) {
                let n = var_name(&camel(p.name));
                self.var(&n, &format!("{} parameter {}{}", p.loc, p.name, if sensitive { " (a credential)" } else { "" }));
                format!("{{{{{n}}}}}")
            } else {
                sample
            };
            if p.loc == "query" { req.query.insert(p.name.to_owned(), value) } else { req.headers.insert(lname, value) };
        }

        self.body(&mut req, op, &params);
        self.auth(&mut req, op);

        if req.normalize().is_err() {
            self.note(&format!("{label} was skipped: it does not make a valid request"));
            return None;
        }
        let mut places = req.secret_literals();
        if places.iter().any(|p| p == "notes" || p.starts_with("notes")) {
            req.notes = None;
            places = req.secret_literals();
        }
        if json_size(&req) > MAX_FILE_BYTES {
            self.note(&format!("{label} was skipped: it is larger than a saved request may be"));
            return None;
        }
        if !places.is_empty() {
            self.notes.push(format!("{label} was skipped: it would hold a credential literal in {}", places.join(", ")));
            return None;
        }
        Some(OpenApiOperation {
            id,
            method: method_up,
            path: path.to_owned(),
            operation_id,
            summary: req.name.clone(),
            tag,
            folder,
            deprecated: op.get("deprecated").and_then(Value::as_bool).unwrap_or(false),
            request: req,
        })
    }

    /// Path-level parameters, overridden by the operation's, by `(in, name)`.
    fn parameters(&mut self, item: &'d Value, op: &'d Map<String, Value>) -> Vec<Param<'d>> {
        let mut out: Vec<Param<'d>> = Vec::new();
        for list in [item.get("parameters"), op.get("parameters")] {
            for raw in list.and_then(Value::as_array).into_iter().flatten() {
                let Some(node) = self.deref(raw) else { continue };
                let (Some(name), Some(loc)) = (node.get("name").and_then(Value::as_str), node.get("in").and_then(Value::as_str)) else { continue };
                let required = node.get("required").and_then(Value::as_bool).unwrap_or(false) || loc == "path";
                out.retain(|p| !(p.name == name && p.loc == loc));
                out.push(Param { name, loc, required, node });
            }
        }
        out
    }

    fn param_sample(&mut self, node: &'d Value) -> Option<Value> {
        if let Some(e) = node.get("example").or_else(|| node.get("x-example")) {
            return self.copy_example(e);
        }
        if let Some(e) = self.first_example(node.get("examples")) {
            return Some(e);
        }
        let schema = if self.v2 { node } else { node.get("schema")? };
        let v = self.sample(schema, 0, &mut Vec::new());
        if v.is_null() { None } else { Some(v) }
    }

    fn first_example(&mut self, examples: Option<&'d Value>) -> Option<Value> {
        let first = examples?.as_object()?.values().next()?;
        let node = self.deref(first)?;
        self.copy_example(node.get("value")?)
    }

    // ── body ─────────────────────────────────────────────────────────────────

    fn body(&mut self, req: &mut SavedRequest, op: &'d Map<String, Value>, params: &[Param<'d>]) {
        let can = !matches!(req.method.as_str(), "GET" | "HEAD");
        let mut body = Body::None;
        // The other named examples of the chosen media type: scenarios.
        let mut extra: Vec<(String, Body)> = Vec::new();
        if self.v2 {
            if let Some(p) = params.iter().find(|p| p.loc == "body") {
                let ex = p.node.pointer("/schema/example").and_then(|e| self.copy_example(e));
                let v = ex.unwrap_or_else(|| p.node.get("schema").map_or(Value::Null, |s| self.sample(s, 0, &mut Vec::new())));
                body = Body::Json { json: v };
            } else {
                let form: Vec<&Param<'d>> = params.iter().filter(|p| p.loc == "formData").collect();
                if !form.is_empty() {
                    let mut f = BTreeMap::new();
                    for p in form {
                        if p.node.get("type").and_then(Value::as_str) == Some("file") {
                            self.note("a file field of a form body was left out");
                            continue;
                        }
                        let s = self.param_sample(p.node).map(|v| scalar(&v)).unwrap_or_default();
                        f.insert(p.name.to_owned(), s);
                    }
                    body = Body::Form { form: f };
                }
            }
        } else if let Some(rb) = op.get("requestBody").and_then(|r| self.deref(r)) {
            if let Some(content) = rb.get("content").and_then(Value::as_object) {
                let pick = content
                    .iter()
                    .find(|(k, _)| k.to_ascii_lowercase().contains("json"))
                    .or_else(|| content.iter().find(|(k, _)| k.eq_ignore_ascii_case("application/x-www-form-urlencoded")))
                    .or_else(|| content.iter().find(|(k, _)| k.to_ascii_lowercase().starts_with("text/")));
                match pick {
                    None => self.note("a request body with another media type (multipart, binary, …) was left out"),
                    Some((mt, media)) => {
                        let ex = media.get("example").and_then(|e| self.copy_example(e)).or_else(|| self.first_example(media.get("examples")));
                        let v = ex.unwrap_or_else(|| media.get("schema").map_or(Value::Null, |s| self.sample(s, 0, &mut Vec::new())));
                        let lmt = mt.to_ascii_lowercase();
                        body = shape_body(&lmt, v);
                        if can {
                            extra = self.named_examples(media.get("examples"), &lmt);
                        }
                    }
                }
            }
        }
        if matches!(body, Body::None) || matches!(&body, Body::Json { json } if json.is_null()) {
            return;
        }
        if !can {
            self.note(&format!("the body of a {} operation was left out", req.method));
            return;
        }
        self.clean_body(&mut body);
        req.body = body;
        for (name, mut b) in extra {
            self.clean_body(&mut b);
            let sc = Scenario { name, body: Some(b), ..Scenario::default() };
            // A request is at most one file: keep the scenarios that fit.
            if json_size(req) + json_size(&sc) > MAX_FILE_BYTES {
                self.note("some named examples were not imported: a saved request is at most 512 KB");
                break;
            }
            req.scenarios.push(sc);
        }
    }

    /// Every entry of an `examples` map (when it has more than one) as a
    /// scenario body, named by its `summary`, else its key. Names are unique
    /// ignoring case, 80 characters at most, never `Default`.
    fn named_examples(&mut self, examples: Option<&'d Value>, media_type: &str) -> Vec<(String, Body)> {
        let Some(map) = examples.and_then(Value::as_object).filter(|m| m.len() > 1) else { return Vec::new() };
        let mut taken: BTreeSet<String> = BTreeSet::from([model::DEFAULT_SCENARIO.to_lowercase()]);
        let mut out = Vec::new();
        for (key, entry) in map {
            if out.len() >= model::MAX_SCENARIOS {
                self.note("a media type has more named examples than a request has scenarios: the rest were not imported");
                break;
            }
            let Some(node) = self.deref(entry) else { continue };
            let Some(value) = node.get("value") else { continue };
            let Some(copy) = self.copy_example(value) else { continue };
            let raw = node.get("summary").and_then(Value::as_str).map(|s| crate::capture::clean_text(s, model::MAX_SCENARIO_NAME, false)).filter(|s| !s.trim().is_empty());
            let base: String = raw.unwrap_or_else(|| crate::capture::clean_text(key, model::MAX_SCENARIO_NAME, false)).trim().chars().take(model::MAX_SCENARIO_NAME).collect();
            let base = if base.is_empty() { "example".to_owned() } else { base };
            let mut name = base.clone();
            let mut n = 2;
            while !taken.insert(name.to_lowercase()) {
                let suffix = format!(" ({n})");
                name = format!("{}{suffix}", base.chars().take(model::MAX_SCENARIO_NAME - suffix.chars().count()).collect::<String>());
                n += 1;
            }
            out.push((name, shape_body(media_type, copy)));
        }
        out
    }

    /// Credential-named fields become variables; used for a body and each scenario's.
    fn clean_body(&mut self, body: &mut Body) {
        match body {
            Body::Json { json } => {
                let mut v = std::mem::take(json);
                self.sanitize(&mut v);
                *json = v;
            }
            Body::Form { form } => {
                let keys: Vec<String> = form.keys().cloned().collect();
                for k in keys {
                    let val = form.get(&k).cloned().unwrap_or_default();
                    if (crate::redact::is_sensitive_body_key(&k) && !val.contains("{{")) || looks_credential(&val) {
                        let n = var_name(&camel(&k));
                        self.var(&n, &format!("form field {k} (a credential)"));
                        form.insert(k, format!("{{{{{n}}}}}"));
                    }
                }
            }
            _ => {}
        }
    }

    /// Credential-named keys become variables; generated-looking strings a placeholder.
    fn sanitize(&mut self, v: &mut Value) {
        match v {
            Value::Object(m) => {
                for (k, x) in m.iter_mut() {
                    match x {
                        Value::String(s) if crate::redact::is_sensitive_body_key(k) && !s.contains("{{") => {
                            let n = var_name(&camel(k));
                            self.var(&n, &format!("body field {k} (a credential)"));
                            *x = Value::String(format!("{{{{{n}}}}}"));
                        }
                        _ => self.sanitize(x),
                    }
                }
            }
            Value::Array(a) => a.iter_mut().for_each(|x| self.sanitize(x)),
            Value::String(s) if model::looks_secret_value(s) => {
                self.note("a value in an example that looked like a credential was replaced by a placeholder");
                "string".clone_into(s);
            }
            _ => {}
        }
    }

    // ── auth ─────────────────────────────────────────────────────────────────

    fn auth(&mut self, req: &mut SavedRequest, op: &'d Map<String, Value>) {
        let doc = self.doc;
        let security = op.get("security").or_else(|| doc.get("security")).and_then(Value::as_array);
        let Some(chosen) = security.and_then(|a| a.iter().filter_map(Value::as_object).find(|m| !m.is_empty())) else { return };
        let defs = if self.v2 { doc.get("securityDefinitions") } else { doc.pointer("/components/securitySchemes") };
        for name in chosen.keys() {
            let Some(def) = defs.and_then(|d| d.get(name)).and_then(|d| self.deref(d)) else {
                self.note(&format!("security scheme {} is not defined in the document", crate::capture::clean_text(name, 60, false)));
                continue;
            };
            let kind = def.get("type").and_then(Value::as_str).unwrap_or("").to_ascii_lowercase();
            let scheme = def.get("scheme").and_then(Value::as_str).unwrap_or("").to_ascii_lowercase();
            let shown = crate::capture::clean_text(name, 60, false);
            match (kind.as_str(), scheme.as_str()) {
                ("http", "bearer") | ("oauth2" | "openidconnect", _) => {
                    self.var("authToken", &format!("a secret: the bearer token ({shown})"));
                    req.headers.insert("authorization".into(), "Bearer {{authToken}}".into());
                }
                ("http", "basic") | ("basic", _) => {
                    self.var("basicAuth", &format!("a secret: base64 of user:password ({shown})"));
                    req.headers.insert("authorization".into(), "Basic {{basicAuth}}".into());
                }
                ("apikey", _) => {
                    let (loc, key) = (def.get("in").and_then(Value::as_str).unwrap_or(""), def.get("name").and_then(Value::as_str).unwrap_or(""));
                    // The first api key is `apiKey`; another one is named after its parameter.
                    let first_api_key = defs.and_then(Value::as_object).and_then(|d| d.iter().find(|(_, v)| v.get("type").and_then(Value::as_str).is_some_and(|t| t.eq_ignore_ascii_case("apikey")) && v.get("in").and_then(Value::as_str) != Some("cookie"))).map(|(k, _)| k);
                    let var = if first_api_key == Some(name) { "apiKey".to_owned() } else { var_name(&camel(key)) };
                    match loc {
                        "header" if !key.is_empty() && !plan::is_forbidden_header(key) && key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') => {
                            self.var(&var, &format!("a secret: the API key sent in the `{key}` header ({shown})"));
                            req.headers.insert(key.to_ascii_lowercase(), format!("{{{{{var}}}}}"));
                        }
                        "query" if !key.is_empty() => {
                            self.var(&var, &format!("a secret: the API key sent in the `{key}` query parameter ({shown})"));
                            req.query.insert(key.to_owned(), format!("{{{{{var}}}}}"));
                            self.note("an API key in the query string: Astral refuses secret variables in a URL, so define that variable as plain text for a local key or move it to a header");
                        }
                        "cookie" => self.note("cookie authentication was not imported: the direct transport sends no cookies"),
                        _ => self.note(&format!("security scheme {shown} could not be turned into a request header")),
                    }
                }
                _ => self.note(&format!("security scheme {shown} ({kind}) was not imported")),
            }
        }
    }

    // ── schema sampling ──────────────────────────────────────────────────────

    /// A minimal value for a schema: the example, default or first enum value,
    /// else by type. Required properties only (up to six when none is
    /// required). Depth is bounded and a `$ref` cycle becomes `null`.
    fn sample(&mut self, schema: &'d Value, depth: usize, stack: &mut Vec<&'d str>) -> Value {
        if depth > MAX_DEPTH {
            return Value::Null;
        }
        if self.samples_left == 0 {
            self.note("the schemas are too large to sample in full: some values were left out");
            return Value::Null;
        }
        self.samples_left -= 1;
        let mut s = schema;
        let mut pushed = 0;
        for _ in 0..MAX_REF_HOPS {
            let Some(r) = s.get("$ref").and_then(Value::as_str) else { break };
            if stack.contains(&r) {
                self.note("a recursive schema was cut where it refers to itself");
                for _ in 0..pushed { stack.pop(); }
                return Value::Null;
            }
            let Some(t) = self.ref_target(r) else {
                for _ in 0..pushed {
                    stack.pop();
                }
                return Value::Null;
            };
            stack.push(r);
            pushed += 1;
            s = t;
        }
        let out = self.sample_inner(s, depth, stack);
        for _ in 0..pushed {
            stack.pop();
        }
        out
    }

    fn sample_inner(&mut self, s: &'d Value, depth: usize, stack: &mut Vec<&'d str>) -> Value {
        if let Some(v) = s.get("example").or_else(|| s.get("default")).or_else(|| s.get("const")).or_else(|| s.pointer("/examples/0")).or_else(|| s.pointer("/enum/0")) {
            return self.copy_example(v).unwrap_or(Value::Null);
        }
        if let Some(all) = s.get("allOf").and_then(Value::as_array) {
            let mut merged = Map::new();
            let mut other = None;
            for part in all {
                match self.sample(part, depth + 1, stack) {
                    Value::Object(m) => merged.extend(m),
                    Value::Null => {}
                    v => other = Some(v),
                }
            }
            if merged.is_empty() && other.is_some() {
                return other.unwrap_or(Value::Null);
            }
            // The own properties next to allOf.
            if s.get("properties").is_some() {
                if let Value::Object(m) = self.object_sample(s, depth, stack) {
                    merged.extend(m);
                }
            }
            return Value::Object(merged);
        }
        if let Some(first) = ["oneOf", "anyOf"].iter().find_map(|k| s.get(*k).and_then(Value::as_array)).and_then(|a| a.first()) {
            return self.sample(first, depth + 1, stack);
        }
        let ty = match s.get("type") {
            Some(Value::String(t)) => t.as_str(),
            Some(Value::Array(a)) => a.iter().filter_map(Value::as_str).find(|t| *t != "null").unwrap_or("null"),
            _ if s.get("properties").is_some() => "object",
            _ => "",
        };
        match ty {
            "object" => self.object_sample(s, depth, stack),
            "array" => {
                let item = s.get("items").map_or(Value::Null, |i| self.sample(i, depth + 1, stack));
                if item.is_null() { Value::Array(Vec::new()) } else { Value::Array(vec![item]) }
            }
            "integer" => number(s, true),
            "number" => number(s, false),
            "boolean" => Value::Bool(true),
            "string" => Value::String(string_sample(s)),
            _ => Value::Null,
        }
    }

    fn object_sample(&mut self, s: &'d Value, depth: usize, stack: &mut Vec<&'d str>) -> Value {
        let mut out = Map::new();
        let Some(props) = s.get("properties").and_then(Value::as_object) else { return Value::Object(out) };
        let required: Vec<&str> = s.get("required").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
        let picked: Vec<(&String, &Value)> = if required.is_empty() { props.iter().take(6).collect() } else { props.iter().filter(|(k, _)| required.contains(&k.as_str())).collect() };
        for (k, p) in picked {
            if p.get("readOnly").and_then(Value::as_bool) == Some(true) {
                continue;
            }
            out.insert(k.clone(), self.sample(p, depth + 1, stack));
        }
        Value::Object(out)
    }
}

/// A body value of a media type (lower-case) as a saved request body.
fn shape_body(media_type: &str, v: Value) -> Body {
    if media_type.contains("json") {
        Body::Json { json: v }
    } else if media_type.contains("x-www-form-urlencoded") {
        let form = v.as_object().map(|m| m.iter().map(|(k, x)| (k.clone(), scalar(x))).collect()).unwrap_or_default();
        Body::Form { form }
    } else {
        Body::Text { text: scalar(&v), content_type: Some(media_type.to_owned()) }
    }
}

fn number(s: &Value, int: bool) -> Value {
    let min = s.get("minimum").and_then(Value::as_f64).filter(|m| *m > 0.0);
    match (int, min) {
        #[allow(clippy::cast_possible_truncation)] // a schema minimum, far from the i64 limits in practice
        (true, Some(m)) => Value::from(m.ceil() as i64),
        (false, Some(m)) => serde_json::Number::from_f64(m).map_or(Value::from(0), Value::Number),
        (_, None) => Value::from(0),
    }
}

fn string_sample(s: &Value) -> String {
    match s.get("format").and_then(Value::as_str) {
        Some("date-time") => "2026-01-01T00:00:00Z",
        Some("date") => "2026-01-01",
        Some("email") => "user@example.com",
        Some("uuid") => "00000000-0000-4000-8000-000000000000",
        Some("uri" | "url") => "https://example.com",
        _ => "string",
    }
    .to_owned()
}

/// A value as text for a query, header or form field.
fn scalar(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Null => String::new(),
        Value::Array(a) => a.iter().map(scalar).collect::<Vec<_>>().join(","),
        Value::Object(_) => v.to_string(),
        other => other.to_string(),
    }
}

fn looks_credential(s: &str) -> bool {
    model::looks_secret_value(s) || s.trim_start().to_ascii_lowercase().starts_with("bearer ") || s.trim_start().to_ascii_lowercase().starts_with("basic ")
}

/// A valid variable name for a parameter (`user.id` stays, anything odd is `_`);
/// one the importer itself uses gets a `param` prefix.
fn var_name(raw: &str) -> String {
    prefixed(raw, BUILTIN)
}

/// [`var_name`] for a path parameter.
fn path_var_name(raw: &str) -> String {
    let n = prefixed(raw, BUILTIN);
    prefixed(&n, CREDENTIAL_VARS)
}

fn prefixed(raw: &str, reserved: &[&str]) -> String {
    let mut n: String = raw.chars().map(|c| if c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-') { c } else { '_' }).take(64).collect();
    if n.is_empty() {
        n = "param".into();
    }
    if reserved.contains(&n.as_str()) {
        n = format!("param{}{}", n[..1].to_uppercase(), &n[1..]);
    }
    n
}

/// A folder segment from free text; `None` when nothing usable is left.
fn segment(s: &str) -> Option<String> {
    s.chars().any(|c| c.is_ascii_alphanumeric()).then(|| model::slug(s)).filter(|t| model::valid_segment(t))
}

/// The first path segment that is not a parameter (a leading `api` or `v1` is skipped when something follows).
fn path_folder(path: &str) -> Option<String> {
    let segs: Vec<&str> = path.split('/').filter(|s| !s.is_empty()).collect();
    let generic = |s: &str| s == "api" || (s.len() > 1 && s.starts_with('v') && s[1..].bytes().all(|b| b.is_ascii_digit()));
    let mut it = segs.iter().copied().filter(|s| !s.starts_with('{'));
    let first = it.clone().find(|s| !generic(s));
    first.or_else(|| it.next()).and_then(segment)
}

/// `folder/stem`, made unique within the import (a repeat gets `-2`, `-3`, …).
fn unique_id(folder: Option<&str>, stem: &str, taken: &mut BTreeSet<String>) -> String {
    let mk = |s: &str| folder.map_or_else(|| s.to_owned(), |f| format!("{f}/{s}"));
    let mut candidate = mk(stem);
    let mut n = 2;
    while !taken.insert(candidate.clone()) {
        let suffix = format!("-{n}");
        let base: String = stem.chars().take(64 - suffix.len()).collect();
        candidate = mk(&format!("{}{suffix}", base.trim_end_matches('-')));
        n += 1;
    }
    candidate
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let (Some(h), Some(l)) = ((b[i + 1] as char).to_digit(16), (b[i + 2] as char).to_digit(16)) {
                out.push(u8::try_from(h * 16 + l).unwrap_or(b'?'));
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    const DEVLAB: &str = include_str!("testdata/devlab-openapi.json");

    fn fb() -> OpenApiOptions<'static> {
        OpenApiOptions { fallback_origin: Some("http://127.0.0.1:4565/docs") }
    }

    fn pv(doc: &Value) -> OpenApiPreview {
        parse(&doc.to_string(), &fb()).unwrap()
    }

    fn op<'a>(p: &'a OpenApiPreview, id: &str) -> &'a OpenApiOperation {
        p.operations.iter().find(|o| o.id == id).unwrap_or_else(|| panic!("no {id} in {:?}", p.operations.iter().map(|o| &o.id).collect::<Vec<_>>()))
    }

    fn all_text(p: &OpenApiPreview) -> String {
        serde_json::to_string(p).unwrap()
    }

    #[test]
    fn devlab_spec_becomes_one_valid_request_per_operation() {
        let p = parse(DEVLAB, &fb()).unwrap();
        assert_eq!((p.title.as_str(), p.spec.as_str()), ("DevLab Store API", "openapi 3.1.0"));
        assert_eq!(p.base_url, BaseUrl { value: "http://127.0.0.1:4565".into(), source: "servers" });
        assert_eq!(p.operations.len(), p.total_operations, "dropped: {:?}", p.notes);
        assert!(p.operations.len() >= 20);
        let mut ids: Vec<&str> = p.operations.iter().map(|o| o.id.as_str()).collect();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), p.operations.len(), "ids are unique");
        for o in &p.operations {
            assert!(model::valid_id(&o.id), "{}", o.id);
            let mut r = o.request.clone();
            r.normalize().unwrap();
            assert!(r.secret_literals().is_empty(), "{}: {:?}", o.id, r.secret_literals());
            assert!(o.request.url.starts_with("{{baseUrl}}/"), "{}", o.request.url);
        }
        // Tags become folders.
        assert!(p.operations.iter().any(|o| o.folder.as_deref() == Some("orders") && o.tag.as_deref() == Some("Orders")));
        let text = all_text(&p);
        assert!(!text.contains("fake-token-"), "no credential literal of the document");
    }

    #[test]
    fn devlab_bearer_orders_and_cookie_auth() {
        let p = parse(DEVLAB, &fb()).unwrap();
        let create = p.operations.iter().find(|o| o.method == "POST" && o.path == "/api/orders").unwrap();
        assert_eq!(create.request.headers.get("authorization").map(String::as_str), Some("Bearer {{authToken}}"));
        assert!(matches!(create.request.body, Body::Json { .. }));
        assert!(p.variables.iter().any(|v| v.name == "authToken"));
        // Cookie auth is not a header: noted once, nothing written.
        assert!(p.notes.iter().any(|n| n.contains("cookie")));
        assert!(p.operations.iter().all(|o| !o.request.headers.contains_key("cookie")));
    }

    #[test]
    fn reimporting_gives_the_same_ids() {
        let a: Vec<String> = parse(DEVLAB, &fb()).unwrap().operations.into_iter().map(|o| o.id).collect();
        let b: Vec<String> = parse(DEVLAB, &fb()).unwrap().operations.into_iter().map(|o| o.id).collect();
        assert_eq!(a, b);
    }

    fn v3(extra: Value) -> Value {
        let mut d = json!({"openapi": "3.0.3", "info": {"title": "T", "version": "1"}, "paths": {}});
        d.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        d
    }

    #[test]
    fn openapi_30_path_params_query_headers_and_name() {
        let d = v3(json!({"servers": [{"url": "https://{region}.api.example.test/v2/", "variables": {"region": {"default": "eu"}}}],
          "paths": {"/users/{id}/orders": {"parameters": [{"name": "id", "in": "path", "required": true, "schema": {"type": "string"}, "example": "u-7"}],
            "get": {"operationId": "listUserOrders", "summary": "List a user's orders", "tags": ["User Orders"],
              "parameters": [{"name": "limit", "in": "query", "required": true, "schema": {"type": "integer", "minimum": 1}},
                             {"name": "page", "in": "query", "schema": {"type": "integer"}},
                             {"name": "X-Trace", "in": "header", "required": true, "schema": {"type": "string", "enum": ["a", "b"]}},
                             {"name": "api_key", "in": "query", "required": true, "schema": {"type": "string"}}]}}}}));
        let p = pv(&d);
        assert_eq!(p.base_url, BaseUrl { value: "https://eu.api.example.test/v2".into(), source: "servers" });
        let o = op(&p, "user-orders/listuserorders");
        assert_eq!(o.summary, "List a user's orders");
        assert_eq!(o.request.url, "{{baseUrl}}/users/{{id}}/orders");
        assert_eq!(o.request.query.get("limit").map(String::as_str), Some("1"));
        assert!(!o.request.query.contains_key("page"), "optional parameters are not added");
        assert_eq!(o.request.headers.get("x-trace").map(String::as_str), Some("a"));
        assert_eq!(o.request.query.get("api_key").map(String::as_str), Some("{{apiKey}}"));
        let id = p.variables.iter().find(|v| v.name == "id").unwrap();
        assert!(id.hint.contains("u-7"));
        assert_eq!(o.request.transport, Transport::Direct);
    }

    #[test]
    fn a_preview_nests_under_a_parent_folder_and_refuses_one_with_no_room() {
        let mut p = parse(DEVLAB, &fb()).unwrap();
        let (sha, n) = (p.spec_sha256.clone(), p.operations.len());
        let plain: Vec<String> = p.operations.iter().map(|o| o.id.clone()).collect();
        nest_under(&mut p, "api/v2").unwrap();
        assert_eq!((p.spec_sha256.as_str(), p.operations.len()), (sha.as_str(), n), "the document is the same one");
        for (o, old) in p.operations.iter().zip(&plain) {
            assert_eq!(o.id, format!("api/v2/{old}"));
            assert!(model::valid_id(&o.id), "{}", o.id);
            assert!(o.folder.as_deref().is_some_and(|f| f.starts_with("api/v2") && model::folder_depth(f) <= 3), "{:?}", o.folder);
        }
        assert!(p.operations.iter().any(|o| o.folder.as_deref() == Some("api/v2/orders")));
        // No room for a tag under three levels, and a bad path.
        let mut q = parse(DEVLAB, &fb()).unwrap();
        assert!(nest_under(&mut q, "a/b/c").unwrap_err().contains("already 3 levels"));
        assert!(nest_under(&mut q, "a/b/c/d").unwrap_err().contains("too deep"));
        assert!(nest_under(&mut q, "Bad").is_err());
        assert_eq!(q.operations.iter().map(|o| o.id.clone()).collect::<Vec<_>>(), plain, "a refused nest changes nothing");
    }

    #[test]
    fn name_falls_back_to_method_and_path_and_folder_to_the_first_segment() {
        let d = v3(json!({"paths": {"/api/v1/widgets/{id}": {"delete": {}}, "/": {"get": {}}}}));
        let p = pv(&d);
        let o = op(&p, "widgets/delete-api-v1-widgets-id");
        assert_eq!(o.request.name, "DELETE /api/v1/widgets/{id}");
        let root = p.operations.iter().find(|o| o.path == "/").unwrap();
        assert_eq!((root.folder.as_deref(), root.id.as_str()), (None, "get"));
    }

    #[test]
    fn openapi_31_json_body_from_example_and_from_schema() {
        let d = json!({"openapi": "3.1.0", "info": {"title": "T", "version": "1"},
          "components": {"schemas": {"Item": {"type": "object", "required": ["sku", "qty", "kind", "tags", "when"],
              "properties": {"sku": {"type": "string"}, "qty": {"type": "integer", "minimum": 2}, "kind": {"enum": ["x", "y"]},
                             "tags": {"type": "array", "items": {"type": "string"}}, "when": {"type": "string", "format": "date-time"},
                             "note": {"type": "string"}}}}},
          "paths": {"/a": {"post": {"operationId": "fromSchema", "requestBody": {"content": {"application/json": {"schema": {"$ref": "#/components/schemas/Item"}}}}}},
                    "/b": {"post": {"operationId": "fromExample", "requestBody": {"content": {"application/json": {"schema": {"$ref": "#/components/schemas/Item"}, "example": {"sku": "A-1"}}}}}}}});
        let p = pv(&d);
        let Body::Json { json: a } = &op(&p, "a/fromschema").request.body else { panic!() };
        assert_eq!(a, &json!({"sku": "string", "qty": 2, "kind": "x", "tags": ["string"], "when": "2026-01-01T00:00:00Z"}));
        let Body::Json { json: b } = &op(&p, "b/fromexample").request.body else { panic!() };
        assert_eq!(b, &json!({"sku": "A-1"}));
    }

    #[test]
    fn a_cyclic_schema_terminates_and_a_remote_ref_is_a_note() {
        let d = v3(json!({"components": {"schemas": {
              "Node": {"type": "object", "required": ["name", "next", "kids"], "properties": {"name": {"type": "string"}, "next": {"$ref": "#/components/schemas/Node"},
                       "kids": {"type": "array", "items": {"$ref": "#/components/schemas/Node"}}}},
              "A": {"$ref": "#/components/schemas/B"}, "B": {"$ref": "#/components/schemas/A"}}},
          "paths": {"/n": {"post": {"operationId": "cyc", "requestBody": {"content": {"application/json": {"schema": {"$ref": "#/components/schemas/Node"}}}}},
                          "put": {"operationId": "loop", "requestBody": {"content": {"application/json": {"schema": {"$ref": "#/components/schemas/A"}}}}},
                          "patch": {"operationId": "remote", "requestBody": {"content": {"application/json": {"schema": {"$ref": "https://evil.example.test/s.json"}}}}}}}}));
        let p = pv(&d);
        let Body::Json { json: n } = &op(&p, "n/cyc").request.body else { panic!() };
        assert_eq!(n["name"], "string");
        assert!(n["next"]["next"].is_null(), "{n}");
        assert!(p.notes.iter().any(|x| x.contains("recursive")));
        assert!(p.notes.iter().any(|x| x.contains("remote $ref")));
        assert!(matches!(op(&p, "n/loop").request.body, Body::None));
        assert!(matches!(op(&p, "n/remote").request.body, Body::None));
    }

    #[test]
    fn parameter_and_response_refs_resolve_inside_the_document_only() {
        let d = v3(json!({"components": {"parameters": {"Id": {"name": "id", "in": "path", "required": true, "schema": {"type": "integer", "default": 5}}}},
          "paths": {"/p/{id}": {"get": {"operationId": "byRef", "parameters": [{"$ref": "#/components/parameters/Id"}, {"$ref": "other.json#/Id"}]}}}}));
        let p = pv(&d);
        assert!(op(&p, "p/byref").request.url.ends_with("/p/{{id}}"));
        assert!(p.variables.iter().find(|v| v.name == "id").unwrap().hint.contains('5'));
        assert!(p.notes.iter().any(|x| x.contains("remote $ref")));
    }

    #[test]
    fn swagger_20_host_base_path_schemes_body_form_and_basic_auth() {
        let d = json!({"swagger": "2.0", "info": {"title": "Pets", "version": "2"}, "host": "pets.example.test", "basePath": "/v2", "schemes": ["http", "https"],
          "securityDefinitions": {"basic": {"type": "basic"}, "key": {"type": "apiKey", "in": "header", "name": "X-Api-Key"}},
          "security": [{"basic": []}],
          "paths": {"/pet": {"post": {"operationId": "addPet", "tags": ["pet"], "parameters": [{"in": "body", "name": "body", "schema": {"type": "object", "required": ["name"], "properties": {"name": {"type": "string"}, "id": {"type": "integer"}}}}]},
                             "put": {"operationId": "form", "tags": ["pet"], "security": [{"key": []}], "parameters": [{"name": "name", "in": "formData", "type": "string"}, {"name": "photo", "in": "formData", "type": "file"}]}}}});
        let p = pv(&d);
        assert_eq!(p.spec, "swagger 2.0");
        assert_eq!(p.base_url, BaseUrl { value: "https://pets.example.test/v2".into(), source: "host" });
        let a = op(&p, "pet/addpet");
        assert_eq!(a.request.headers.get("authorization").map(String::as_str), Some("Basic {{basicAuth}}"));
        assert_eq!(a.request.body, Body::Json { json: json!({"name": "string"}) });
        let f = op(&p, "pet/form");
        assert_eq!(f.request.headers.get("x-api-key").map(String::as_str), Some("{{apiKey}}"));
        assert!(!f.request.headers.contains_key("authorization"), "operation security replaces the global one");
        assert_eq!(f.request.body, Body::Form { form: [("name".to_owned(), "string".to_owned())].into_iter().collect() });
    }

    #[test]
    fn base_url_sources() {
        let none = parse(&v3(json!({})).to_string(), &OpenApiOptions::default()).unwrap();
        assert_eq!((none.base_url.source, none.base_url.value.as_str()), ("none", ""));
        assert!(none.notes.iter().any(|n| n.contains("baseUrl")));
        let fallback = pv(&v3(json!({})));
        assert_eq!(fallback.base_url, BaseUrl { value: "http://127.0.0.1:4565".into(), source: "fallback" });
        let rel = pv(&v3(json!({"servers": [{"url": "/api/v3"}]})));
        assert_eq!(rel.base_url, BaseUrl { value: "http://127.0.0.1:4565/api/v3".into(), source: "servers" });
        let userinfo = pv(&v3(json!({"servers": [{"url": "https://bob:hunter2@api.example.test/x?token=abc"}]})));
        assert_eq!(userinfo.base_url.value, "https://api.example.test/x");
        assert!(!all_text(&userinfo).contains("hunter2"));
        let s2 = pv(&json!({"swagger": "2.0", "info": {}, "basePath": "/b", "paths": {}}));
        assert_eq!(s2.base_url, BaseUrl { value: "http://127.0.0.1:4565/b".into(), source: "fallback" });
    }

    #[test]
    fn each_auth_scheme_becomes_a_variable_and_never_a_value() {
        let d = v3(json!({"components": {"securitySchemes": {
              "b": {"type": "http", "scheme": "Bearer"}, "o": {"type": "oauth2", "flows": {}}, "ba": {"type": "http", "scheme": "basic"},
              "h": {"type": "apiKey", "in": "header", "name": "X-Token"}, "h2": {"type": "apiKey", "in": "header", "name": "X-Other"},
              "q": {"type": "apiKey", "in": "query", "name": "key"}, "c": {"type": "apiKey", "in": "cookie", "name": "sid"}}},
          "paths": {"/b": {"get": {"operationId": "bearer", "security": [{"b": []}]}}, "/o": {"get": {"operationId": "oauth", "security": [{"o": ["read"]}]}},
                    "/ba": {"get": {"operationId": "basic", "security": [{"ba": []}]}}, "/h": {"get": {"operationId": "hdr", "security": [{"h": []}]}},
                    "/h2": {"get": {"operationId": "hdr2", "security": [{"h2": []}]}}, "/q": {"get": {"operationId": "qry", "security": [{"q": []}]}},
                    "/c": {"get": {"operationId": "cookie", "security": [{"c": []}]}}, "/none": {"get": {"operationId": "none", "security": []}}}}));
        let p = pv(&d);
        let h = |id: &str, k: &str| op(&p, id).request.headers.get(k).cloned();
        assert_eq!(h("b/bearer", "authorization").as_deref(), Some("Bearer {{authToken}}"));
        assert_eq!(h("o/oauth", "authorization").as_deref(), Some("Bearer {{authToken}}"));
        assert_eq!(h("ba/basic", "authorization").as_deref(), Some("Basic {{basicAuth}}"));
        assert_eq!(h("h/hdr", "x-token").as_deref(), Some("{{apiKey}}"));
        assert_eq!(h("h2/hdr2", "x-other").as_deref(), Some("{{other}}"), "a second API key is named after its parameter");
        assert_eq!(op(&p, "q/qry").request.query.get("key").map(String::as_str), Some("{{key}}"));
        assert!(op(&p, "c/cookie").request.headers.is_empty());
        assert!(op(&p, "none/none").request.headers.is_empty());
        for n in ["authToken", "basicAuth", "apiKey"] {
            let v = p.variables.iter().find(|v| v.name == n).unwrap_or_else(|| panic!("{n}"));
            assert!(v.hint.starts_with("a secret"), "{}", v.hint);
        }
        assert!(p.notes.iter().any(|n| n.contains("cookie")));
    }

    /// A made-up Stripe-shaped key, built at run time so that secret scanners do not flag the test source.
    fn fake_stripe_key() -> String {
        ["sk", "live", "51H8abcDEFghiJKLmnoPQRstu"].join("_")
    }

    #[test]
    fn no_credential_literal_of_the_document_is_copied() {
        let secret = fake_stripe_key();
        let secret = secret.as_str();
        let d = v3(json!({"paths": {"/login": {"post": {"operationId": "login", "description": "Send Authorization: Bearer abcdefghijklmnopqrstuvwxyz0123456789",
              "parameters": [{"name": "X-Auth-Token", "in": "header", "required": true, "example": secret, "schema": {"type": "string"}},
                             {"name": "token", "in": "query", "required": true, "example": secret, "schema": {"type": "string"}},
                             {"name": "ref", "in": "query", "required": true, "example": secret, "schema": {"type": "string"}}],
              "requestBody": {"content": {"application/json": {"example": {"user": "me", "password": "hunter2hunter2", "nested": {"accessToken": secret, "memo": secret}}}}}}}}}));
        let p = pv(&d);
        let o = op(&p, "login/login");
        let text = all_text(&p);
        assert!(!text.contains(secret) && !text.contains("hunter2") && !text.contains("abcdefghijklmnopqrstuvwxyz0123456789"), "{text}");
        assert!(o.request.secret_literals().is_empty());
        assert_eq!(o.request.headers.get("x-auth-token").map(String::as_str), Some("{{authToken}}"));
        assert_eq!(o.request.query.get("token").map(String::as_str), Some("{{token}}"));
        let Body::Json { json } = &o.request.body else { panic!() };
        assert_eq!(json["password"], "{{password}}");
        assert_eq!(json["nested"]["accessToken"], "{{accessToken}}");
        assert_eq!(json["nested"]["memo"], "string");
        assert_eq!(json["user"], "me");
    }

    fn media_examples(examples: Value) -> OpenApiPreview {
        pv(&v3(json!({
            "components": {"examples": {"shared": {"summary": "From a $ref", "value": {"name": "ref"}}}},
            "paths": {"/pets": {
                "post": {"operationId": "addPet", "requestBody": {"content": {"application/json": {"examples": examples}}}},
                "get": {"operationId": "listPets", "requestBody": {"content": {"application/json": {"examples": {"a": {"value": {"x": 1}}, "b": {"value": {"x": 2}}}}}}}
            }}
        })))
    }

    #[test]
    fn several_named_examples_become_scenarios_and_the_first_stays_the_base_body() {
        let long = "L".repeat(120);
        let key = fake_stripe_key();
        let p = media_examples(json!({
            "first": {"summary": "Valid pet", "value": {"name": "Rex", "token": key}},
            "empty": {"value": {"name": ""}},
            "dup": {"summary": "valid PET", "value": {"name": "Dup"}},
            "named_default": {"summary": "Default", "value": {"name": "d"}},
            "viaref": {"$ref": "#/components/examples/shared"},
            "long": {"summary": long, "value": {"name": "long"}},
        }));
        let o = op(&p, "pets/addpet");
        // The map is ordered by key, so the base is the first key: `dup`.
        let Body::Json { json: base } = &o.request.body else { panic!("{:?}", o.request.body) };
        assert_eq!(base, &json!({"name": "Dup"}), "the first entry stays the base body");
        let names: Vec<&str> = o.request.scenarios.iter().map(|s| s.name.as_str()).collect();
        assert_eq!(names.len(), 6, "{names:?}");
        assert!(names.contains(&"empty") && names.contains(&"valid PET") && names.contains(&"From a $ref"));
        assert!(names.contains(&"Valid pet (2)"), "a clash ignoring case gets a suffix: {names:?}");
        assert!(names.contains(&"Default (2)"), "never the implicit name: {names:?}");
        assert!(names.iter().all(|n| n.chars().count() <= model::MAX_SCENARIO_NAME));
        assert!(names.iter().any(|n| n.starts_with("LLLL") && n.chars().count() == model::MAX_SCENARIO_NAME), "truncated to 80");
        // Credential rules apply to scenarios too: nothing generated-looking is copied.
        let valid = o.request.scenarios.iter().find(|s| s.name == "Valid pet (2)").unwrap();
        let Some(Body::Json { json }) = &valid.body else { panic!() };
        assert_eq!(json["token"], "{{token}}");
        assert!(!all_text(&p).contains("sk_live_51H8"));
        // A scenario only carries a body; the rest is inherited.
        assert!(o.request.scenarios.iter().all(|s| s.query.is_none() && s.headers.is_none() && s.expect.is_none()));
        let mut r = o.request.clone();
        r.normalize().unwrap();
        assert!(r.secret_literals().is_empty(), "{:?}", r.secret_literals());
        assert_eq!(r.resolve(Some("valid pet (2)")).unwrap().body, valid.body.clone().unwrap());
        // A GET drops its body, and so its scenarios; one example is no scenario.
        assert!(op(&p, "pets/listpets").request.scenarios.is_empty());
        let one = media_examples(json!({"only": {"value": {"name": "solo"}}}));
        assert!(op(&one, "pets/addpet").request.scenarios.is_empty());
    }

    #[test]
    fn scenarios_stop_at_the_size_of_a_request_file_and_a_cap_of_fifty() {
        let big = "x".repeat(MAX_FILE_BYTES / 3);
        let p = media_examples(json!({"a": {"value": {"n": big}}, "b": {"value": {"n": big}}, "c": {"value": {"n": big}}, "d": {"value": {"n": big}}}));
        let o = op(&p, "pets/addpet");
        assert!(json_size(&o.request) <= MAX_FILE_BYTES, "the operation is kept, with the scenarios that fit");
        assert!(!o.request.scenarios.is_empty() && o.request.scenarios.len() < 4);
        assert!(p.notes.iter().any(|n| n.contains("named examples")));
        let many: Map<String, Value> = (0..60).map(|i| (format!("e{i:02}"), json!({"value": {"i": i}}))).collect();
        let p = media_examples(Value::Object(many));
        assert_eq!(op(&p, "pets/addpet").request.scenarios.len(), model::MAX_SCENARIOS);
        assert!(p.notes.iter().any(|n| n.contains("more named examples than a request has scenarios")));
    }

    #[test]
    fn imported_scenarios_are_saved_and_read_back() {
        let d = tempfile::tempdir().unwrap();
        let p = media_examples(json!({"a": {"summary": "One", "value": {"i": 1}}, "b": {"summary": "Two", "value": {"i": 2}}}));
        let ops: Vec<&OpenApiOperation> = p.operations.iter().filter(|o| o.id == "pets/addpet").collect();
        assert_eq!(save(d.path(), &ops).created, ["pets/addpet"]);
        assert_eq!(tools::read_saved(d.path(), "pets/addpet").unwrap().scenario_names(), ["One", "Two"]);
    }

    #[test]
    fn a_schema_dag_bomb_finishes_fast_with_bounded_output() {
        // Nine schemas, each with eight required properties that all refer to the next one.
        let mut schemas = Map::new();
        for level in 0..9 {
            let mut props = Map::new();
            let mut req = Vec::new();
            for k in 0..8 {
                props.insert(format!("p{k}"), json!({"$ref": format!("#/components/schemas/S{}", level + 1)}));
                req.push(format!("p{k}"));
            }
            schemas.insert(format!("S{level}"), json!({"type": "object", "properties": props, "required": req}));
        }
        schemas.insert("S9".into(), json!({"type": "string"}));
        let mut paths = Map::new();
        for i in 0..MAX_OPERATIONS {
            paths.insert(format!("/r{i}"), json!({"post": {"operationId": format!("op{i}"), "requestBody": {"content": {"application/json": {"schema": {"$ref": "#/components/schemas/S0"}}}}}}));
        }
        let t = std::time::Instant::now();
        let p = pv(&v3(json!({"paths": paths, "components": {"schemas": schemas}})));
        assert!(t.elapsed() < std::time::Duration::from_secs(20), "{:?}", t.elapsed());
        let total: usize = p.operations.iter().map(|o| json_size(&o.request)).sum();
        assert!(total <= MAX_PREVIEW_BYTES, "{total}");
        assert!(p.notes.iter().any(|n| n.contains("too large to sample")), "{:?}", p.notes);
    }

    #[test]
    fn a_huge_example_is_skipped_and_the_preview_is_capped() {
        let huge = "x".repeat(MAX_FILE_BYTES + 10);
        let doc = v3(json!({"paths": {"/a": {"post": {"operationId": "a", "requestBody": {"content": {"application/json": {"example": {"blob": huge}}}}}}}}));
        let p = pv(&doc);
        assert_eq!(p.operations.len(), 1);
        assert!(matches!(&p.operations[0].request.body, Body::None), "{:?}", p.operations[0].request.body);
        assert!(p.notes.iter().any(|n| n.contains("example larger")), "{:?}", p.notes);
        // Many operations sharing a large (but allowed) example hit the copy budget.
        let big = "y".repeat(MAX_FILE_BYTES / 2);
        let mut paths = Map::new();
        for i in 0..18 {
            paths.insert(format!("/r{i}"), json!({"post": {"operationId": format!("op{i}"), "requestBody": {"content": {"application/json": {"example": {"b": big}}}}}}));
        }
        let p = pv(&v3(json!({"paths": paths})));
        let total: usize = p.operations.iter().map(|o| json_size(&o.request)).sum();
        assert!(total <= MAX_PREVIEW_BYTES, "{total}");
        assert!(p.notes.iter().any(|n| n.contains("example larger")), "{:?}", p.notes);
    }

    #[test]
    fn the_preview_carries_the_hash_of_the_exact_text() {
        let a = pv(&v3(json!({"paths": {"/a": {"get": {"operationId": "a"}}}})));
        let b = pv(&v3(json!({"paths": {"/a": {"delete": {"operationId": "a"}}}})));
        assert_eq!(a.spec_sha256.len(), 64);
        assert_ne!(a.spec_sha256, b.spec_sha256);
        assert_eq!(sha256_hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }

    #[test]
    fn caps_and_bad_documents() {
        let mut paths = Map::new();
        for i in 0..(MAX_OPERATIONS + 20) {
            paths.insert(format!("/r{i}"), json!({"get": {"operationId": format!("op{i}")}}));
        }
        let p = pv(&v3(json!({"paths": paths})));
        assert_eq!((p.operations.len(), p.total_operations, p.truncated), (MAX_OPERATIONS, MAX_OPERATIONS + 20, true));
        assert!(p.notes.iter().any(|n| n.contains("only the first 500")));
        let big = format!("{{\"openapi\":\"3.0.0\",\"x\":\"{}\"}}", "a".repeat(MAX_DOC_BYTES));
        assert!(parse(&big, &fb()).unwrap_err().contains("larger"));
        assert!(parse("openapi: 3.0.0\ninfo: {}", &fb()).unwrap_err().contains("only JSON"));
        assert!(parse("{\"a\": ", &fb()).unwrap_err().contains("not valid JSON"));
        assert!(parse("{\"info\": {}}", &fb()).unwrap_err().contains("not an OpenAPI"));
        assert!(parse("{\"openapi\":\"3.0.0\",\"paths\":{}}", &fb()).unwrap().notes.iter().any(|n| n.contains("no operations")));
    }

    #[test]
    fn colliding_slugs_get_a_suffix() {
        let d = v3(json!({"paths": {"/a": {"get": {"operationId": "Get Thing"}}, "/b": {"get": {"operationId": "get-thing"}}}}));
        let ids: Vec<String> = pv(&d).operations.into_iter().map(|o| o.id).collect();
        assert_eq!(ids, ["a/get-thing", "b/get-thing"]);
        let d = v3(json!({"paths": {"/a": {"get": {"operationId": "x"}, "post": {"operationId": "X"}}}}));
        let ids: Vec<String> = pv(&d).operations.into_iter().map(|o| o.id).collect();
        assert_eq!(ids, ["a/x", "a/x-2"]);
    }

    #[test]
    fn save_creates_then_updates_and_reports_each() {
        let d = tempfile::tempdir().unwrap();
        let p = parse(DEVLAB, &fb()).unwrap();
        let chosen: Vec<&OpenApiOperation> = p.operations.iter().take(3).collect();
        let first = save(d.path(), &chosen);
        assert_eq!((first.created.len(), first.updated.len(), first.failed.len()), (3, 0, 0), "{first:?}");
        let again = save(d.path(), &chosen);
        assert_eq!((again.created.len(), again.updated.len(), again.failed.len()), (0, 3, 0), "{again:?}");
        assert_eq!(tools::saved_ids(d.path(), None).unwrap().len(), 3, "no duplicates");
        let back = tools::read_saved(d.path(), &chosen[0].id).unwrap();
        assert_eq!(back.url, chosen[0].request.url);
    }
}
