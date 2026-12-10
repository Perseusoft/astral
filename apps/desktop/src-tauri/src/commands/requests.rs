//! Saved API requests (#173): the IPC face of `astral_mcp::requests` for the
//! Requests panel. Main window only, and only while Developer mode is on
//! (checked here, not in the UI).
//!
//! These commands run the same code as the `request_*` MCP tools
//! (`astral_mcp::requests::tools`, `exec`, `history`, `evidence`): the file
//! rules, the credential-literal refusal, the `direct` transport and its
//! safety plan, the protected-env confirmation, the run record and the
//! evidence export. The differences are who is asking and what they may reach:
//!
//! * the caller is [`Caller::Interactive`]: a write on a protected env, or a
//!   first request to an undeclared loopback port, opens the native
//!   confirmation drawn by Rust (a dialog the webview cannot answer);
//! * the projects are the ones the user added in Astral, never an MCP
//!   client's roots; the same list is the `trusted_roots` of a run;
//! * only the `direct` transport: `tab` is for agents with a shared tab.
//!
//! No command returns a secret. A variable's value is written by
//! [`requests_var_set_secret`], once, into the OS keychain bound to the env's
//! origin, and only a reference (`{"keychain": id}`) reaches `config.json`.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use astral_mcp::project::{self, EnvInfo, KeychainEntry, SecretRef, VarValue};
use astral_mcp::requests::exec::{self, Caller, RunInput};
use astral_mcp::requests::history::{self, HistoryEntry, StoredRun};
use astral_mcp::requests::import::{self, ImportOptions};
use astral_mcp::requests::model::{Expect, SavedRequest, Transport};
use astral_mcp::requests::openapi::{self, BaseUrl, OpenApiOperation, OpenApiOptions, OpenApiPreview};
use astral_mcp::requests::recents::{self, RecentEntry};
use astral_mcp::requests::{evidence, tools};
use astral_mcp::server::{now_ms, Host};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use crate::devmcp::DevMcp;

/// Pasted text for the importer is at most this long.
const MAX_IMPORT_CHARS: usize = 256 * 1024;
/// A variable value typed in the panel.
const MAX_SECRET_CHARS: usize = 4096;
/// Runs listed when `limit` is not given.
const DEFAULT_HISTORY: usize = 20;
/// The evidence markdown handed back is at most this long.
const MAX_MARKDOWN_CHARS: usize = 64 * 1024;

fn gate(developer_mode: bool) -> Result<(), String> {
    if developer_mode {
        Ok(())
    } else {
        Err("Developer mode is off".to_owned())
    }
}

/// Every command starts here: the main window, Developer mode on, the host.
fn enter(webview: &tauri::Webview) -> Result<Arc<DevMcp>, String> {
    crate::devmcp::main_only(webview)?;
    gate(crate::devmcp::developer_mode_on())?;
    crate::devmcp::host()
}

/// A project root from the UI, if the user added it in Astral (never anything else).
fn user_root(host: &DevMcp, root: &str) -> Result<PathBuf, String> {
    host.user_projects().into_iter().find(|p| project::same_dir(p, Path::new(root))).ok_or_else(|| format!("{root} is not a project you added in Astral"))
}

fn tidy(s: &str, max: usize) -> String {
    astral_mcp::capture::clean_text(s, max, false)
}

fn join_err(e: tokio::task::JoinError) -> String {
    e.to_string()
}

fn keychain_get(key: &str) -> Result<Option<String>, String> {
    identity_broker::SecretStore::get(project::KEYCHAIN_SCOPE, key).map_err(|e| format!("could not read the keychain: {e}"))
}

// ── projects ─────────────────────────────────────────────────────────────────

/// One variable of the config, never its value.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VarInfo {
    pub name: String,
    /// `plain` | `keychain` | `env` | `local`.
    pub source: &'static str,
    /// The keychain id, environment variable or local key of a secret.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reference: Option<String>,
    /// For a secret: whether a value is available right now.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub set: Option<bool>,
    /// For a keychain secret that is set: the origins it may be sent to.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub origins: Option<Vec<String>>,
}

/// A project the user added, with what the Requests panel needs of its config.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RequestsProject {
    pub root: String,
    /// `project` from the config, else the folder name.
    pub name: String,
    /// The config could not be read.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    pub envs: Vec<EnvInfo>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub default_env: Option<String>,
    /// Project-level variables.
    pub vars: Vec<VarInfo>,
    /// Variables of each env, by env name.
    pub env_vars: BTreeMap<String, Vec<VarInfo>>,
}

fn var_infos(root: &Path, vars: &BTreeMap<String, VarValue>) -> Vec<VarInfo> {
    vars.iter()
        .map(|(name, v)| match v {
            VarValue::Plain(_) => VarInfo { name: name.clone(), source: "plain", reference: None, set: None, origins: None },
            VarValue::Secret(r) => {
                let st = project::secret_status(root, r, &keychain_get);
                VarInfo { name: name.clone(), source: r.kind(), reference: Some(r.reference().to_owned()), set: Some(st.set), origins: st.origins }
            }
        })
        .collect()
}

fn project_view(root: &Path) -> RequestsProject {
    let folder = root.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let base = |error: Option<String>| RequestsProject {
        root: root.display().to_string(),
        name: folder.clone(),
        error,
        envs: Vec::new(),
        default_env: None,
        vars: Vec::new(),
        env_vars: BTreeMap::new(),
    };
    match project::load_config(root) {
        Err(e) => base(Some(tidy(&e, 300))),
        Ok(None) => base(None),
        Ok(Some(cfg)) => RequestsProject {
            name: cfg.project.clone().filter(|n| !n.trim().is_empty()).map_or(folder.clone(), |n| tidy(&n, 120)),
            envs: cfg
                .envs
                .values()
                .map(|e| EnvInfo { name: e.name.clone(), base_url: e.base_url.as_str().to_owned(), origin: e.origin(), protected: cfg.is_protected(e) })
                .collect(),
            default_env: cfg.default_env.clone(),
            vars: var_infos(root, &cfg.vars),
            env_vars: cfg.env_vars.iter().map(|(env, vars)| (env.clone(), var_infos(root, vars))).collect(),
            ..base(None)
        },
    }
}

/// The projects the user added, with their envs (and which are protected) and
/// the names of their request variables. Never a variable's value.
///
/// # Errors
///
/// From a window other than main, or with Developer mode off.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub async fn requests_projects(webview: tauri::Webview) -> Result<Vec<RequestsProject>, String> {
    let host = enter(&webview)?;
    let roots = host.user_projects();
    tokio::task::spawn_blocking(move || roots.iter().map(|r| project_view(r)).collect()).await.map_err(join_err)
}

// ── saved requests ───────────────────────────────────────────────────────────

/// One row of the request tree.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RequestBrief {
    pub id: String,
    pub name: String,
    pub method: String,
    pub url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ticket: Option<String>,
    pub transport: Transport,
    /// `orders/create-order POST {{baseUrl}}/api/orders expect=201,<800ms`.
    pub summary: String,
    /// The file is not a valid request: why.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// The saved requests of a project, sorted by id. An invalid file is listed
/// with its `error` so the panel can flag it.
///
/// # Errors
///
/// Not the main window, Developer mode off, a project the user did not add, a
/// symlink in `.astral/requests`.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub async fn requests_list(webview: tauri::Webview, project: String) -> Result<Vec<RequestBrief>, String> {
    let host = enter(&webview)?;
    let root = user_root(&host, &project)?;
    tokio::task::spawn_blocking(move || -> Result<Vec<RequestBrief>, String> {
        Ok(tools::saved_ids(&root, None)?
            .into_iter()
            .map(|id| match tools::read_saved(&root, &id) {
                Ok(r) => RequestBrief {
                    name: tidy(&r.name, 120),
                    method: r.method.clone(),
                    url: tidy(&r.url, 300),
                    ticket: r.ticket.clone(),
                    transport: r.transport,
                    summary: tidy(&r.summary(&id), 300),
                    error: None,
                    id,
                },
                Err(e) => RequestBrief {
                    name: id.clone(),
                    method: String::new(),
                    url: String::new(),
                    ticket: None,
                    transport: Transport::Auto,
                    summary: id.clone(),
                    error: Some(tidy(&e, 200)),
                    id,
                },
            })
            .collect())
    })
    .await
    .map_err(join_err)?
}

/// One saved request, as the file holds it (variables unresolved).
///
/// # Errors
///
/// Not the main window, Developer mode off, an unknown project, a missing or
/// invalid request.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub async fn requests_get(webview: tauri::Webview, project: String, id: String) -> Result<SavedRequest, String> {
    let host = enter(&webview)?;
    let root = user_root(&host, &project)?;
    tokio::task::spawn_blocking(move || tools::read_saved(&root, &id)).await.map_err(join_err)?
}

/// What a save wrote.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Saved {
    pub id: String,
    /// Relative to the project: `.astral/requests/orders/create-order.json`.
    pub path: String,
    pub summary: String,
}

/// A request value from the panel: `version` defaults to 1, and the request
/// is the typed model (unknown keys are refused).
fn request_from(v: Value, default_name: Option<&str>) -> Result<SavedRequest, String> {
    let Value::Object(mut o) = v else { return Err("request must be an object: {name, method, url, headers, body, expect, …}".into()) };
    o.entry("version").or_insert_with(|| json!(1));
    if let Some(n) = default_name {
        o.entry("name").or_insert_with(|| json!(n));
    }
    serde_json::from_value::<SavedRequest>(Value::Object(o)).map_err(|e| format!("request is not valid: {e}"))
}

/// Save a request. `id` (`name` or `folder/name`) or `folder` picks where it
/// goes; with neither, the id is the slug of its name. A request that holds a
/// literal that looks like a credential is refused (use a `{{variable}}`).
/// An existing id is overwritten only with `replace: true`.
///
/// # Errors
///
/// Not the main window, Developer mode off, an unknown project, an invalid
/// request, a credential literal, an existing id without `replace`, the
/// 500-request cap, a link in `.astral/requests`.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub async fn requests_save(webview: tauri::Webview, project: String, request: Value, id: Option<String>, folder: Option<String>, replace: Option<bool>) -> Result<Saved, String> {
    let host = enter(&webview)?;
    let root = user_root(&host, &project)?;
    let mut req = request_from(request, None)?;
    req.name = tidy(&req.name, 120);
    if req.name.trim().is_empty() {
        return Err("name must not be empty".into());
    }
    tokio::task::spawn_blocking(move || -> Result<Saved, String> {
        let (id, path) = tools::finish_save(&root, id.as_deref(), folder.as_deref(), &mut req, replace.unwrap_or(false))?;
        Ok(Saved { summary: tidy(&req.summary(&id), 300), id, path })
    })
    .await
    .map_err(join_err)?
}

/// Delete a saved request file. The panel asks the user before calling this.
///
/// # Errors
///
/// Not the main window, Developer mode off, an unknown project, a missing or
/// non-plain file, a link in `.astral/requests`.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub async fn requests_delete(webview: tauri::Webview, project: String, id: String) -> Result<(), String> {
    let host = enter(&webview)?;
    let root = user_root(&host, &project)?;
    tokio::task::spawn_blocking(move || tools::delete_saved(&root, &id)).await.map_err(join_err)?
}

// ── import ───────────────────────────────────────────────────────────────────

/// A variable the importer made out of a credential it found.
#[derive(Debug, Serialize)]
pub struct NewVariable {
    pub name: String,
    pub hint: String,
}

/// What pasted text became.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportedRequest {
    pub request: SavedRequest,
    /// Credentials became these variables: define them before sending.
    pub variables: Vec<NewVariable>,
    /// What the text did not say (`method`, `url`): the panel asks for it.
    pub missing: Vec<String>,
    pub notes: Vec<String>,
}

/// Turn a curl command, a HAR entry, a `{method, url, headers, body}` object
/// or a bare JSON body into a request. Credentials become variables; nothing
/// is saved or sent. `baseUrl` turns a matching absolute URL into `{{baseUrl}}`.
///
/// # Errors
///
/// Not the main window, Developer mode off, text over 256 KB, text that is
/// none of those formats.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub async fn requests_import(webview: tauri::Webview, text: String, base_url: Option<String>) -> Result<ImportedRequest, String> {
    enter(&webview)?;
    if text.chars().count() > MAX_IMPORT_CHARS {
        return Err(format!("the pasted text is longer than {} KB", MAX_IMPORT_CHARS / 1024));
    }
    let imported = tokio::task::spawn_blocking(move || import::import(&text, &ImportOptions { base_url: base_url.as_deref() })).await.map_err(join_err)??;
    Ok(ImportedRequest {
        request: imported.request,
        variables: imported.variables.into_iter().map(|v| NewVariable { name: v.name, hint: tidy(&v.hint, 200) }).collect(),
        missing: imported.missing.into_iter().map(str::to_owned).collect(),
        notes: imported.notes.iter().map(|n| tidy(n, 200)).collect(),
    })
}

/// A request as the DevTools Network feed holds it (already redacted).
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NetArgs {
    pub method: String,
    pub url: String,
    #[serde(default)]
    pub request_headers: Vec<(String, String)>,
    pub request_body_preview: Option<String>,
}

/// A network request as a draft, and the project and env it matched.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetImported {
    #[serde(flatten)]
    pub imported: ImportedRequest,
    /// The project whose env has this request's origin (the URL became `{{baseUrl}}/…`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub project: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub env: Option<String>,
}

/// "Save as request" from DevTools -> Network: turn a captured request into a
/// draft. Credential headers become `{{variables}}` (`authorization` becomes
/// `Bearer {{authToken}}`); a URL on the origin of an env of a project you
/// added becomes `{{baseUrl}}/…`. Nothing is saved or sent.
///
/// # Errors
///
/// Not the main window, Developer mode off, a request that does not validate.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub async fn requests_from_net(webview: tauri::Webview, args: NetArgs) -> Result<NetImported, String> {
    let host = enter(&webview)?;
    let roots = host.user_projects();
    tokio::task::spawn_blocking(move || -> Result<NetImported, String> {
        let origin = url::Url::parse(&args.url).ok().map(|u| project::origin_of(&u));
        let matched = origin.and_then(|o| {
            roots.iter().find_map(|root| {
                let cfg = project::load_config(root).ok().flatten()?;
                let env = cfg.envs.values().find(|e| e.origin() == o)?;
                Some((root.display().to_string(), env.name.clone(), env.base_url.as_str().to_owned()))
            })
        });
        let body = recents::keepable_body(args.request_body_preview.as_deref(), &args.request_headers);
        let imported = import::from_net(&args.method, &args.url, &args.request_headers, body, &ImportOptions { base_url: matched.as_ref().map(|m| m.2.as_str()) })?;
        let mut notes: Vec<String> = imported.notes.iter().map(|n| tidy(n, 200)).collect();
        if args.request_body_preview.as_deref().is_some_and(|b| !b.is_empty()) && body.is_none() {
            notes.push("the body was not kept (cut by the capture, too large or not text): paste it in the Body tab".into());
        }
        Ok(NetImported {
            imported: ImportedRequest {
                request: imported.request,
                variables: imported.variables.into_iter().map(|v| NewVariable { name: v.name, hint: tidy(&v.hint, 200) }).collect(),
                missing: imported.missing.into_iter().map(str::to_owned).collect(),
                notes,
            },
            project: matched.as_ref().map(|m| m.0.clone()),
            env: matched.map(|m| m.1),
        })
    })
    .await
    .map_err(join_err)?
}

// ── OpenAPI import (#210) ────────────────────────────────────────────────────

/// A spec given as pasted text, or fetched by Astral from `url`.
async fn load_spec(host: &Arc<DevMcp>, text: Option<String>, url: Option<String>, fallback_origin: Option<String>) -> Result<OpenApiPreview, String> {
    let text = match (text.filter(|t| !t.trim().is_empty()), url.filter(|u| !u.trim().is_empty())) {
        (Some(_), Some(_)) => return Err("give the spec as text or as a url, not both".into()),
        (None, None) => return Err("give the spec as text or as a url".into()),
        (Some(t), None) => t,
        (None, Some(u)) => exec::fetch_spec(host.as_ref(), &u, &host.user_projects(), fallback_origin.as_deref()).await?,
    };
    if text.len() > openapi::MAX_DOC_BYTES {
        return Err(format!("the spec is larger than {} MB", openapi::MAX_DOC_BYTES / (1024 * 1024)));
    }
    tokio::task::spawn_blocking(move || openapi::parse(&text, &OpenApiOptions { fallback_origin: fallback_origin.as_deref() })).await.map_err(join_err)?
}

/// What an OpenAPI / Swagger document would become.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenApiPreviewOut {
    #[serde(flatten)]
    pub preview: OpenApiPreview,
    /// Ids of the operations that already exist as saved requests in `project`
    /// (importing replaces them). Empty when no `project` was given.
    pub existing: Vec<String>,
}

/// Read an OpenAPI 3.x / Swagger 2.0 JSON document (pasted as `text`, or
/// fetched by Astral from `url`) and list one draft request per operation.
/// Nothing is saved. A fetch is a GET with no cookies, only to loopback, to
/// the origin of an env of a project you added, or to the origin in
/// `fallbackOrigin` (the page's origin, only when it resolves to a public
/// address; a loopback page asks like any loopback target); the first request
/// to an unknown loopback port asks you, as a run does. The answer carries
/// `specSha256`, the hash of the exact document, which an import must present. `project` marks which ids already exist.
///
/// # Errors
///
/// Not the main window, Developer mode off, neither or both of `text` and
/// `url`, a URL the safety rules refuse or that does not answer 2xx with a
/// document under 1 MB, a document over 5 MB, not JSON, not OpenAPI/Swagger,
/// an unknown project.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub async fn requests_openapi_preview(webview: tauri::Webview, text: Option<String>, url: Option<String>, fallback_origin: Option<String>, project: Option<String>) -> Result<OpenApiPreviewOut, String> {
    let host = enter(&webview)?;
    let root = project.as_deref().map(|p| user_root(&host, p)).transpose()?;
    let preview = load_spec(&host, text, url, fallback_origin).await?;
    let existing = match root {
        None => Vec::new(),
        Some(root) => {
            let ids: Vec<String> = preview.operations.iter().map(|o| o.id.clone()).collect();
            tokio::task::spawn_blocking(move || -> Result<Vec<String>, String> {
                let have = tools::saved_ids(&root, None)?;
                Ok(ids.into_iter().filter(|i| have.contains(i)).collect())
            })
            .await
            .map_err(join_err)??
        }
    };
    Ok(OpenApiPreviewOut { preview, existing })
}

/// What an import wrote.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenApiImported {
    /// New saved requests (ids).
    pub created: Vec<String>,
    /// Existing ones that were replaced.
    pub updated: Vec<String>,
    /// Operations that could not be saved, each with why.
    pub failed: Vec<openapi::SaveFailure>,
    pub base_url: BaseUrl,
    /// Variables to define before the requests can run.
    pub variables: Vec<import::NewVar>,
    pub notes: Vec<String>,
}

/// Save operations of an OpenAPI / Swagger document into `project`, in a
/// folder per tag. `operations` are ids from [`requests_openapi_preview`]
/// (omitted: all of them). The document is read again (`text`, or fetched from
/// `url`), the same way as in the preview. A saved request with the same id is
/// replaced. A request that would hold a credential literal is never written.
/// `specSha256` is the one the preview returned: the import is refused when the
/// document read now hashes differently (it changed since the preview).
///
/// # Errors
///
/// As [`requests_openapi_preview`]; an id that is not in the document; more
/// than 500 ids. One operation failing to save is reported in `failed`, not an error.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub async fn requests_openapi_import(webview: tauri::Webview, project: String, text: Option<String>, url: Option<String>, fallback_origin: Option<String>, operations: Option<Vec<String>>, spec_sha256: String) -> Result<OpenApiImported, String> {
    let host = enter(&webview)?;
    let root = user_root(&host, &project)?;
    let preview = load_spec(&host, text, url, fallback_origin).await?;
    tokio::task::spawn_blocking(move || select_and_save(&root, preview, operations.as_deref(), &spec_sha256)).await.map_err(join_err)?
}

fn select_and_save(root: &Path, preview: OpenApiPreview, wanted: Option<&[String]>, spec_sha256: &str) -> Result<OpenApiImported, String> {
    if !preview.spec_sha256.eq_ignore_ascii_case(spec_sha256.trim()) {
        return Err("the API description changed since the preview; preview again".into());
    }
    if wanted.is_some_and(|w| w.len() > openapi::MAX_OPERATIONS) {
        return Err(format!("at most {} operations can be imported at once", openapi::MAX_OPERATIONS));
    }
    let chosen: Vec<&OpenApiOperation> = match wanted {
        None => preview.operations.iter().collect(),
        Some(w) => {
            let missing: Vec<String> = w.iter().filter(|id| !preview.operations.iter().any(|o| &o.id == *id)).take(5).map(|m| tidy(m, 80)).collect();
            if !missing.is_empty() {
                return Err(format!("not in the document: {}", missing.join(", ")));
            }
            preview.operations.iter().filter(|o| w.contains(&o.id)).collect()
        }
    };
    let report = openapi::save(root, &chosen);
    Ok(OpenApiImported { created: report.created, updated: report.updated, failed: report.failed, base_url: preview.base_url, variables: preview.variables, notes: preview.notes })
}

// ── recents ──────────────────────────────────────────────────────────────────

/// The page's recent API calls Astral remembered (last 5 per `METHOD /path/{id}`;
/// only loopback and the origins of your projects' envs), newest first.
/// `origin` (`http://127.0.0.1:4565`) narrows it to one.
///
/// # Errors
///
/// Not the main window, Developer mode off.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub async fn requests_recents(webview: tauri::Webview, origin: Option<String>) -> Result<Vec<RecentEntry>, String> {
    let host = enter(&webview)?;
    let Some(dir) = host.request_recents_dir() else { return Ok(Vec::new()) };
    tokio::task::spawn_blocking(move || recents::list(&dir, origin.as_deref())).await.map_err(join_err)
}

// ── run ──────────────────────────────────────────────────────────────────────

/// What the panel sends to run a request: a saved one by `id`, or an unsaved
/// draft as `request`, never both.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct RunArgs {
    pub project: String,
    pub id: Option<String>,
    /// An unsaved request (the editor's draft). Same shape as a saved file.
    pub request: Option<Value>,
    pub env: Option<String>,
    /// This run's variables (highest precedence), plain text only.
    pub vars: BTreeMap<String, String>,
    /// 1..=50.
    pub repeat: Option<u32>,
    /// Replaces the request's `expect` for this run.
    pub expect: Option<Value>,
    pub repeat_writes: bool,
    /// `auto` or `direct`. `tab` is refused: it is for agents with a shared tab.
    pub transport: Option<String>,
    /// Accept a self-signed certificate (loopback only).
    pub insecure_tls: bool,
}

/// A run, scrubbed, and where it was kept.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunResult {
    /// The stored run (`requests_run_get`, `requests_export_evidence`); absent when it could not be recorded.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub run_id: Option<String>,
    /// One line: `POST /api/orders [local] 201 · 142 ms · 312 B · expects 3/3 PASS`.
    pub headline: String,
    /// `repeat 10: min 98 · median 121 · p95 180 · max 190 ms · 0 failed`, when repeated.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub repeat_line: Option<String>,
    /// It answered and every assertion held.
    pub passed: bool,
    /// The run outcome (snake_case, see `RequestRunOutcome` in commands.ts), scrubbed.
    pub outcome: Value,
    /// Why the run was not recorded, if so.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

/// Run a saved request or a draft. Writes on a protected env, and the first
/// request to an undeclared loopback port, open the native confirmation
/// (refused or timed out is an error). The run is recorded for history and
/// evidence. Assertions are checked as in the MCP tool.
///
/// # Errors
///
/// Not the main window, Developer mode off, an unknown project, neither or both
/// of `id` and `request`, an invalid request, a credential literal in a draft,
/// the `tab` transport, a target the safety plan refuses, a protected write
/// the user did not confirm, an unresolved variable.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub async fn requests_run(webview: tauri::Webview, args: RunArgs) -> Result<RunResult, String> {
    let host = enter(&webview)?;
    let root = user_root(&host, &args.project)?;
    if args.id.is_some() == args.request.is_some() {
        return Err("give exactly one of id (a saved request) or request (a draft)".into());
    }
    let vars_arg: Map<String, Value> = [("vars".to_owned(), Value::Object(args.vars.iter().map(|(k, v)| (k.clone(), Value::String(v.clone()))).collect()))].into_iter().collect();
    let vars = tools::parse_vars(&vars_arg)?;
    let repeat = args.repeat.map(|n| tools::check_repeat(u64::from(n))).transpose()?;
    let expect = match args.expect.clone().filter(|v| !v.is_null()) {
        None => None,
        Some(v) => Some(serde_json::from_value::<Expect>(v).map_err(|e| format!("expect is not valid: {e}"))?),
    };
    let transport = match args.transport.as_deref() {
        None | Some("auto") => None,
        Some("direct") => Some(Transport::Direct),
        Some("tab") => return Err("the Requests panel sends requests directly; the tab transport is for agents with a shared tab".into()),
        Some(_) => return Err("transport must be auto or direct".into()),
    };

    // The request: from its file, or the editor's draft (which gets the same credential check as a save).
    let (req, request_id) = if let Some(id) = args.id.clone() {
        let r2 = root.clone();
        let req = tokio::task::spawn_blocking(move || tools::read_saved(&r2, &id)).await.map_err(join_err)??;
        (req, args.id.clone())
    } else {
        let mut req = request_from(args.request.clone().unwrap_or(Value::Null), Some("Draft"))?;
        req.normalize()?;
        tools::refuse_secret_literals(&req)?;
        (req, None)
    };
    if transport.unwrap_or(req.transport) == Transport::Tab {
        return Err("this request uses the tab transport, which is for agents: choose direct to send it from here".into());
    }

    // The people's projects widen the allowlist; connected agents' roots only protect.
    let trusted = host.user_projects();
    let protect: Vec<PathBuf> = crate::devmcp::client_roots_named().await.into_iter().map(|(_, p)| p).collect();
    let input = RunInput {
        request: &req,
        root: Some(&root),
        trusted_roots: &trusted,
        protect_roots: &protect,
        env: args.env.as_deref(),
        vars,
        expect,
        repeat,
        repeat_writes: args.repeat_writes,
        transport,
        tab_id: None,
        insecure_tls: args.insecure_tls,
        caller: Caller::Interactive,
    };
    let at = now_ms();
    let outcome = exec::run(host.as_ref(), input).await?;
    let (run_id, note) = tools::record_run(host.as_ref(), &outcome, &req, request_id.as_deref(), Some(&root), at).await?;
    let scrubbed = outcome.for_script();
    Ok(RunResult {
        run_id,
        headline: astral_mcp::redact::scrub_literals(&outcome.headline()),
        repeat_line: outcome.repeat_line().map(|l| astral_mcp::redact::scrub_literals(&l)),
        passed: outcome.passed() && scrubbed.pointer("/stats/failed").and_then(Value::as_u64).unwrap_or(0) == 0,
        outcome: scrubbed,
        note,
    })
}

// ── history and evidence ─────────────────────────────────────────────────────

/// The newest runs, newest first, optionally of one saved request (by id).
/// Only runs made in the projects you added are listed; an id shared by two of them lists both.
///
/// # Errors
///
/// Not the main window, Developer mode off.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub async fn requests_history(webview: tauri::Webview, id: Option<String>, limit: Option<usize>) -> Result<Vec<HistoryEntry>, String> {
    let host = enter(&webview)?;
    let Some(runs) = host.request_runs_dir() else { return Ok(Vec::new()) };
    let limit = limit.unwrap_or(DEFAULT_HISTORY).clamp(1, history::MAX_LIMIT);
    let roots = host.user_projects();
    tokio::task::spawn_blocking(move || history::query_in(&runs, id.as_deref(), limit, &roots)).await.map_err(join_err)
}

/// One stored run (scrubbed when it was recorded): the request as sent
/// (redacted), the response, timings, assertions, the git commit.
///
/// # Errors
///
/// Not the main window, Developer mode off, a run id that is not valid or not kept.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub async fn requests_run_get(webview: tauri::Webview, run_id: String) -> Result<StoredRun, String> {
    let host = enter(&webview)?;
    let runs = host.request_runs_dir().ok_or("this app keeps no request runs")?;
    tokio::task::spawn_blocking(move || history::read_run(&runs, &run_id)).await.map_err(join_err)?
}

/// The panel's rectangle in the main window, CSS px (`getBoundingClientRect()`).
#[derive(Debug, Deserialize)]
pub struct PanelRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// What an evidence export wrote.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EvidenceExport {
    pub run_id: String,
    /// `<project>/.astral/exports/requests/<runId>`.
    pub dir: String,
    pub markdown_path: String,
    pub json_path: String,
    /// Present when the panel screenshot was included.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub panel_path: Option<String>,
    pub files: Vec<String>,
    pub bytes: u64,
    /// The markdown, for the clipboard (cut at 64 KB).
    pub markdown: String,
    pub summary: String,
}

/// Write `evidence.md` and `evidence.json` for a stored run into the
/// project's `.astral/exports/requests/<runId>/`. With `includeScreenshot`
/// Astral photographs `panelRect` of its own window (the same native capture
/// as the DevTools drawer picture; no pixels come from the webview) and adds
/// `panel.png`.
///
/// # Errors
///
/// Not the main window, Developer mode off, an unknown project or run,
/// `includeScreenshot` without a usable `panelRect`, a capture the engine
/// cannot make (nothing is written then), a failed export check (a link in
/// the way).
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub async fn requests_export_evidence(
    webview: tauri::Webview,
    app: tauri::AppHandle,
    run_id: String,
    project: String,
    include_screenshot: Option<bool>,
    panel_rect: Option<PanelRect>,
) -> Result<EvidenceExport, String> {
    let host = enter(&webview)?;
    let root = user_root(&host, &project)?;
    let runs = host.request_runs_dir().ok_or("this app keeps no request runs")?;
    let png = if include_screenshot.unwrap_or(false) {
        let r = panel_rect.ok_or("includeScreenshot needs panelRect")?;
        Some(crate::devmcp::snapshot_main_rect(&app, r.x, r.y, r.width, r.height).await.map_err(|e| format!("could not photograph the panel: {e}"))?)
    } else {
        None
    };
    let e = tokio::task::spawn_blocking(move || evidence::export(&runs, &run_id, &root, &[], png.as_deref())).await.map_err(join_err)??;
    Ok(EvidenceExport {
        run_id: e.run_id,
        dir: e.dir,
        markdown_path: e.markdown_path,
        json_path: e.json_path,
        panel_path: e.panel_path,
        files: e.files,
        bytes: e.bytes,
        markdown: e.markdown.chars().take(MAX_MARKDOWN_CHARS).collect(),
        summary: e.summary,
    })
}

// ── variables ────────────────────────────────────────────────────────────────

/// Where a secret variable goes, and what `config.json` has to learn.
#[derive(Debug, PartialEq, Eq)]
enum VarPlan {
    /// A keychain secret under `id`; the config gets `{"keychain": id}` unless it has it.
    Keychain { id: String, write_ref: bool },
    /// The variable already points at `secrets.local.json`.
    Local(String),
}

/// What `name` is in the config now, and so where its secret goes. A variable
/// that is an `{env}` reference cannot be set from here.
fn plan_var(cfg: &project::ProjectConfig, env: Option<&str>, name: &str) -> Result<VarPlan, String> {
    let existing = match env {
        Some(e) => cfg.env_vars.get(e).and_then(|m| m.get(name)),
        None => cfg.vars.get(name),
    };
    match existing {
        Some(VarValue::Secret(SecretRef::Keychain(id))) => Ok(VarPlan::Keychain { id: id.clone(), write_ref: false }),
        Some(VarValue::Secret(SecretRef::Local(key))) => Ok(VarPlan::Local(key.clone())),
        Some(VarValue::Secret(SecretRef::Env(n))) => Err(format!("{name} comes from the environment variable {n}: set it before starting Astral")),
        Some(VarValue::Plain(_)) | None => Ok(VarPlan::Keychain { id: env.map_or_else(|| format!("var:{name}"), |e| format!("var:{e}:{name}")), write_ref: true }),
    }
}

/// Store a secret request variable: the value goes to the OS keychain, bound
/// to the origin of `env` (or of every env of the project when `env` is
/// omitted: a project-level variable), and `.astral/config.json` gets only the
/// reference `{"keychain": id}` under `vars` (or `envs.<env>.vars`). A
/// variable that already points at the keychain keeps its id and its value is
/// replaced; one that points at `secrets.local.json` is written there.
///
/// The value crosses IPC once, from the panel's password field to Rust, like
/// `astral_secret_set`, and is never returned: the panel reads only names and
/// whether a value is set (`requests_projects`). Astral has no native text
/// prompt to take it from instead.
///
/// # Errors
///
/// Not the main window, Developer mode off, an unknown project or env, no env
/// to bind the secret to, an invalid name, an empty or over-long value, a
/// variable that is an `{env}` reference, a config that is not editable, the
/// keychain refusing.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub async fn requests_var_set_secret(webview: tauri::Webview, project: String, env: Option<String>, name: String, value: String) -> Result<(), String> {
    let host = enter(&webview)?;
    let root = user_root(&host, &project)?;
    if value.is_empty() || value.chars().count() > MAX_SECRET_CHARS {
        return Err(format!("the value must be 1-{MAX_SECRET_CHARS} characters"));
    }
    tokio::task::spawn_blocking(move || {
        let cfg = project::load_config(&root)?.ok_or("this project has no .astral/config.json: add an env with a baseUrl first")?;
        let origins = match env.as_deref() {
            Some(e) => vec![cfg.envs.get(e).ok_or_else(|| format!("no env {e:?} in .astral/config.json"))?.origin()],
            None => project::env_origins(&cfg),
        };
        if origins.is_empty() {
            return Err("add an env with a baseUrl to .astral/config.json first: a keychain secret is only ever sent to the project's env origins".to_owned());
        }
        match plan_var(&cfg, env.as_deref(), &name)? {
            VarPlan::Local(key) => project::write_local_secret(&root, &key, Some(&value)),
            VarPlan::Keychain { id, write_ref } => {
                // The reference first: it validates the name and the id, and a reference with no value yet is harmless (it shows as not set).
                if write_ref {
                    project::set_var_ref(&root, env.as_deref(), &name, &SecretRef::Keychain(id.clone()))?;
                }
                let entry = serde_json::to_string(&KeychainEntry { v: value, origins }).map_err(|e| e.to_string())?;
                identity_broker::SecretStore::set(project::KEYCHAIN_SCOPE, &project::keychain_key(&root, &id), &entry).map_err(|e| format!("could not save to the keychain: {e}"))
            }
        }
    })
    .await
    .map_err(join_err)?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cfg(raw: &str) -> project::ProjectConfig {
        project::parse_config(raw).unwrap()
    }

    #[test]
    fn developer_mode_off_is_refused() {
        assert_eq!(gate(false).unwrap_err(), "Developer mode is off");
        assert!(gate(true).is_ok());
    }

    #[test]
    fn a_draft_gets_a_version_and_a_name_and_refuses_unknown_keys() {
        let r = request_from(json!({"method": "GET", "url": "{{baseUrl}}/x"}), Some("Draft")).unwrap();
        assert_eq!((r.version, r.name.as_str()), (1, "Draft"));
        assert!(request_from(json!({"method": "GET", "url": "/x", "bogus": 1}), Some("Draft")).is_err());
        assert!(request_from(json!([1]), None).is_err());
    }

    const SPEC: &str = r#"{"openapi":"3.0.0","info":{"title":"T","version":"1"},"paths":{
        "/a":{"get":{"operationId":"a","tags":["T"]},"post":{"operationId":"b"}}}}"#;

    fn sha() -> String {
        openapi::sha256_hex(SPEC)
    }

    #[test]
    fn an_import_saves_the_chosen_operations_replaces_by_id_and_refuses_unknown_ones() {
        let d = tempfile::tempdir().unwrap();
        let parse = || openapi::parse(SPEC, &OpenApiOptions { fallback_origin: Some("http://127.0.0.1:1") }).unwrap();
        let first = select_and_save(d.path(), parse(), Some(&["t/a".to_owned()]), &sha()).unwrap();
        assert_eq!((first.created.as_slice(), first.updated.len()), (&["t/a".to_owned()][..], 0));
        let second = select_and_save(d.path(), parse(), None, &sha()).unwrap();
        assert_eq!(second.created, ["a/b"]);
        assert_eq!(second.updated, ["t/a"]);
        assert!(select_and_save(d.path(), parse(), Some(&["nope".to_owned()]), &sha()).unwrap_err().contains("not in the document"));
        let json = serde_json::to_value(&second).unwrap();
        assert!(json.get("baseUrl").is_some() && json["created"].is_array());
    }

    #[test]
    fn an_import_of_a_document_that_changed_since_the_preview_is_refused_and_writes_nothing() {
        let d = tempfile::tempdir().unwrap();
        let opts = OpenApiOptions { fallback_origin: Some("http://127.0.0.1:1") };
        let previewed = openapi::parse(SPEC, &opts).unwrap();
        let swapped = openapi::parse(&SPEC.replace("\"post\"", "\"delete\""), &opts).unwrap();
        assert_ne!(previewed.spec_sha256, swapped.spec_sha256);
        let e = select_and_save(d.path(), swapped, None, &previewed.spec_sha256).unwrap_err();
        assert!(e.contains("changed since the preview"), "{e}");
        assert!(tools::saved_ids(d.path(), None).unwrap().is_empty());
        let json = serde_json::to_value(&previewed).unwrap();
        assert_eq!(json["specSha256"], previewed.spec_sha256);
    }

    #[test]
    fn run_args_are_camel_case_and_default_to_off() {
        let a: RunArgs = serde_json::from_str(r#"{"project":"/p","id":"a","repeatWrites":true,"vars":{"sku":"A"}}"#).unwrap();
        assert!(a.repeat_writes && !a.insecure_tls && a.repeat.is_none());
        assert_eq!(a.vars["sku"], "A");
    }

    #[test]
    fn a_secret_variable_keeps_its_reference_or_gets_a_keychain_one() {
        let c = cfg(r#"{"vars":{"tok":{"keychain":"k1"},"loc":{"local":"l1"},"e":{"env":"ASTRAL_TEST_E"},"plain":"x"},
                         "envs":{"dev":{"baseUrl":"http://127.0.0.1:1","vars":{"tok":{"keychain":"k2"}}}}}"#);
        assert_eq!(plan_var(&c, None, "tok").unwrap(), VarPlan::Keychain { id: "k1".into(), write_ref: false });
        assert_eq!(plan_var(&c, Some("dev"), "tok").unwrap(), VarPlan::Keychain { id: "k2".into(), write_ref: false });
        assert_eq!(plan_var(&c, None, "loc").unwrap(), VarPlan::Local("l1".into()));
        assert!(plan_var(&c, None, "e").unwrap_err().contains("ASTRAL_TEST_E"));
        assert_eq!(plan_var(&c, None, "plain").unwrap(), VarPlan::Keychain { id: "var:plain".into(), write_ref: true });
        assert_eq!(plan_var(&c, Some("dev"), "new").unwrap(), VarPlan::Keychain { id: "var:dev:new".into(), write_ref: true });
    }

    #[test]
    fn the_project_view_lists_var_names_and_never_values() {
        let d = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(d.path().join(".astral")).unwrap();
        std::fs::write(
            d.path().join(".astral/config.json"),
            r#"{"project":"Shop","vars":{"sku":"visible-plain-value","tok":{"env":"ASTRAL_TEST_NOT_SET_ANYWHERE"}},
                "envs":{"prod":{"baseUrl":"https://shop.example","protected":true}}}"#,
        )
        .unwrap();
        let v = project_view(d.path());
        assert_eq!(v.name, "Shop");
        assert!(v.envs[0].protected);
        let text = serde_json::to_string(&v).unwrap();
        assert!(!text.contains("visible-plain-value"), "a plain value is not listed either: {text}");
        let tok = v.vars.iter().find(|x| x.name == "tok").unwrap();
        assert_eq!((tok.source, tok.set), ("env", Some(false)));
        assert_eq!(v.vars.iter().find(|x| x.name == "sku").unwrap().source, "plain");
    }

    #[test]
    fn a_broken_config_is_reported_not_fatal() {
        let d = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(d.path().join(".astral")).unwrap();
        std::fs::write(d.path().join(".astral/config.json"), "{not json").unwrap();
        assert!(project_view(d.path()).error.is_some());
    }
}
