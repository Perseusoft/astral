//! Saved tests (#32): the Tests panel's commands and events, the user's
//! project list, and project credentials. Main window only.
//!
//! The engine is `astral-mcp` (`saved.rs`, `savedexec.rs`, `project.rs`);
//! this file is the IPC half. Secret values travel one way only: from the
//! UI into the keychain (or `.astral/secrets.local.json`) through
//! [`astral_secret_set`]. No command returns one, and the MCP side can
//! neither read nor set them (it only types them, in Rust).
//!
//! ## Contract for the frontend
//!
//! ```ts
//! type RecordMode = 'off' | 'steps' | 'actions' | 'video';
//! interface LastRun { runId: string /* run folder id */; status: 'passed'|'failed'|'running'|'stopped'; at: number /* epoch ms */; durationMs: number }
//! interface SavedTest {
//!   id: string; slug: string /* = id */; name: string; ticket?: string;
//!   temporary: boolean; expiresAt?: number; projectRoot?: string; env?: string;
//!   credentials: string[]; record: RecordMode; author: 'agent'|'human';
//!   createdAt: number; updatedAt: number; path: string; lastRun?: LastRun;
//! }
//! await invoke<SavedTest[]>('tests_list', { projectRoot?, ticket? });
//! await invoke<{ test: SavedTest; source: string; steps: string[]; runs: TestRunBrief[] }>('tests_get', { id, projectRoot? });
//! await invoke<{ runId: string; tabId: string }>('tests_run', { id, env?, record?, slowMoMs? /* default 600 */, stepMode?, projectRoot?, tabId? });
//!   // Opens a browser tab at the env's base URL (devmcp:open-tab-request, as an agent's open_tab) unless tabId is given,
//!   // then runs in the background. Needs Developer mode with scripts and tests on.
//! await invoke('tests_pause' | 'tests_resume' | 'tests_step' | 'tests_stop', { runId });
//!   // pause: before the next action. step: run the next astral.step, then wait before the one after (step mode).
//!   // resume: run on, leaving step mode. stop: end the run (report marked stopped).
//! await invoke('tests_open_report', { runId /* play id or run folder id */, reveal?, video? });
//!
//! listen<{ runId, testId, stepIndex /* 0 before the first step */, stepName, status: 'running'|'passed'|'failed'|'paused',
//!          action?: { kind, label, ok }, error?, reportId?, ts }>('tests:progress', …);   // also for agents' test_run
//! listen<{ runId, testId, status: 'passed'|'failed'|'stopped', reportHtml /* '' if no report */, summary /* markdown */,
//!          video?: string /* mp4 (or animated PNG) path */, error?, reportId?, ts }>('tests:finished', …);
//! listen<{ testId, name, env?, projectRoot?, ts }>('tests:open', …);   // an agent's test_open_in_astral: show it, never run it
//!
//! interface ProjectInfo { root; name; origin: 'user'|'mcp'; hasConfig: boolean; error?; envs: {name, baseUrl, origin}[];
//!   defaultEnv?; credentials: …; secretsLocal: { exists, ignored }; warnings: string[] }
//! await invoke<ProjectInfo[]>('astral_projects_list');
//! await invoke('astral_projects_add', { root /* absolute path of an existing folder */ });
//! await invoke('astral_projects_remove', { root });
//! interface CredentialField { field: string /* 'password' | 'otpSecret' | a fields key */; source: 'keychain'|'env'|'local';
//!   reference: string; set: boolean; origins?: string[] /* keychain: where it may be typed */ }
//! await invoke<{ projectRoot; project?; hasConfig; error?; envs: {name, baseUrl, origin}[]; defaultEnv: string /* '' if none */;
//!   credentials: { name; username?; fields: CredentialField[]; ready: boolean }[]; secretsLocal: { exists, ignored }; warnings: string[] }>(
//!   'astral_config_get', { projectRoot });
//! await invoke('astral_secret_set', { projectRoot, credential, field, value });   // keychain or local; env refs are refused
//! await invoke('astral_secret_clear', { projectRoot, credential, field });
//! ```

use std::path::{Path, PathBuf};

use astral_mcp::project::{self, CredentialInfo, EnvInfo, FieldInfo, ProjectEntry, ProjectInfo, SecretRef, SecretsLocalInfo};
use astral_mcp::saved::TestBrief;
use astral_mcp::savedexec::{self, PlayRequest};
use serde::Serialize;
use serde_json::Value;

use super::{main_only, state, test_runs_dir};

pub const EVENT_PROGRESS: &str = "tests:progress";
pub const EVENT_FINISHED: &str = "tests:finished";
pub const EVENT_OPEN: &str = "tests:open";
/// Longest secret value accepted from the UI.
const MAX_SECRET_CHARS: usize = 4096;

/// `<data_dir>/astral/tests`: temporary saved tests.
#[must_use]
pub fn tests_dir() -> Option<PathBuf> {
    dirs::data_dir().map(|d| d.join("astral").join("tests"))
}

fn projects_path() -> Option<PathBuf> {
    dirs::data_dir().map(|d| d.join("astral").join("projects.json"))
}

/// The folders the user added, as saved.
#[must_use]
pub fn user_projects() -> Vec<PathBuf> {
    projects_path().map(|p| project::load_projects(&p)).unwrap_or_default().into_iter().map(|e| PathBuf::from(e.root)).collect()
}

/// Delete expired temporary tests (called once at startup).
pub fn prune_on_startup() {
    if let Some(dir) = tests_dir() {
        std::thread::spawn(move || {
            let gone = astral_mcp::saved::prune_expired(&dir, astral_mcp::server::now_ms());
            if !gone.is_empty() {
                tracing::info!(count = gone.len(), "devmcp: expired temporary tests deleted");
            }
        });
    }
}

/// Every project the app may use: client roots (while the MCP server runs)
/// and the user's folders.
async fn known() -> Vec<(PathBuf, &'static str)> {
    let roots = match state() {
        Ok(st) => st.server.lock().await.as_ref().map(|s| s.player().client_roots()).unwrap_or_default(),
        Err(_) => Vec::new(),
    };
    savedexec::known_projects(&roots, &user_projects())
}

/// A `projectRoot` from the UI, if it is a known project (never anything else).
fn checked_root(known: &[(PathBuf, &'static str)], root: &str) -> Result<(PathBuf, &'static str), String> {
    known.iter().find(|(p, _)| project::same_dir(p, Path::new(root))).cloned().ok_or_else(|| format!("{root} is not one of Astral's projects"))
}

fn keychain_get(key: &str) -> Result<Option<String>, String> {
    identity_broker::SecretStore::get(project::KEYCHAIN_SCOPE, key).map_err(|e| format!("could not read the keychain: {e}"))
}

// ── Tests ────────────────────────────────────────────────────────────────────

/// Saved tests of every known project (or `projectRoot`'s) and the
/// temporary ones, filtered by a ticket substring.
///
/// # Errors
///
/// Not the main window; an unknown `projectRoot`.
#[tauri::command]
pub async fn tests_list(webview: tauri::Webview, project_root: Option<String>, ticket: Option<String>) -> Result<Vec<TestBrief>, String> {
    main_only(&webview)?;
    let projects = known().await;
    let only = project_root.as_deref().map(|r| checked_root(&projects, r)).transpose()?.map(|(p, _)| p);
    let (tmp, runs) = (tests_dir(), test_runs_dir());
    tokio::task::spawn_blocking(move || savedexec::list_tests(&projects, tmp.as_deref(), runs.as_deref(), only.as_deref(), ticket.as_deref())).await.map_err(|e| e.to_string())
}

/// One saved test: `{test, source, steps, runs}`.
///
/// # Errors
///
/// Not the main window; no such test.
#[tauri::command]
pub async fn tests_get(webview: tauri::Webview, id: String, project_root: Option<String>) -> Result<Value, String> {
    main_only(&webview)?;
    let projects = known().await;
    let hint = project_root.as_deref().map(|r| checked_root(&projects, r)).transpose()?.map(|(p, _)| p);
    let (tmp, runs) = (tests_dir(), test_runs_dir());
    tokio::task::spawn_blocking(move || {
        let (t, root) = savedexec::find_test(&id, hint.as_deref(), &projects, tmp.as_deref())?;
        Ok(savedexec::test_detail(&t, root.as_deref(), runs.as_deref()))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunStarted {
    pub run_id: String,
    pub tab_id: String,
}

/// ▶ Play: open a tab at the env's base URL (unless `tabId`) and replay the
/// test there in slow motion (`slowMoMs`, default 600), optionally in step
/// mode. Returns at once; follow `tests:progress` / `tests:finished`.
///
/// # Errors
///
/// Not the main window; Developer mode (scripts, tests) off; unknown test;
/// no tab could be opened.
#[tauri::command]
#[allow(clippy::too_many_arguments)] // the IPC shape: one argument per option
pub async fn tests_run(
    webview: tauri::Webview,
    id: String,
    env: Option<String>,
    record: Option<String>,
    slow_mo_ms: Option<u64>,
    step_mode: Option<bool>,
    project_root: Option<String>,
    tab_id: Option<String>,
) -> Result<RunStarted, String> {
    main_only(&webview)?;
    let projects = known().await;
    let project_root = project_root.as_deref().map(|r| checked_root(&projects, r)).transpose()?.map(|(p, _)| p);
    let player = state()?
        .server
        .lock()
        .await
        .as_ref()
        .map(astral_mcp::server::McpServer::player)
        .ok_or("tests run through Developer mode: turn it on (with scripts and tests) in Settings → Developer")?;
    let req = PlayRequest { id, project_root, env, record, slow_mo_ms, step_mode: step_mode.unwrap_or(false), tab_id };
    let (run_id, tab_id) = player.play(req).await?;
    Ok(RunStarted { run_id, tab_id })
}

async fn control(webview: &tauri::Webview, run_id: &str, what: &str) -> Result<(), String> {
    main_only(webview)?;
    let player = state()?.server.lock().await.as_ref().map(astral_mcp::server::McpServer::player).ok_or("no test is running")?;
    player.control(run_id, what)
}

/// Pause a replay before its next action.
///
/// # Errors
///
/// Not the main window; no such running test.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub async fn tests_pause(webview: tauri::Webview, run_id: String) -> Result<(), String> {
    control(&webview, &run_id, "pause").await
}

/// Run on, leaving step mode.
///
/// # Errors
///
/// Not the main window; no such running test.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub async fn tests_resume(webview: tauri::Webview, run_id: String) -> Result<(), String> {
    control(&webview, &run_id, "resume").await
}

/// Run the next step, then wait before the one after it.
///
/// # Errors
///
/// Not the main window; no such running test.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub async fn tests_step(webview: tauri::Webview, run_id: String) -> Result<(), String> {
    control(&webview, &run_id, "step").await
}

/// Stop a replay; its report is written and marked stopped.
///
/// # Errors
///
/// Not the main window; no such running test.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub async fn tests_stop(webview: tauri::Webview, run_id: String) -> Result<(), String> {
    control(&webview, &run_id, "stop").await
}

/// What `tests_open_report` opens for a run folder.
fn report_target(runs: &Path, report_id: &str, video: bool) -> Result<PathBuf, String> {
    let dir = runs.join(report_id);
    if !video {
        let html = dir.join("report.html");
        return if html.is_file() { Ok(html) } else { Err(format!("no report for test run {report_id} yet")) };
    }
    let (report, dir) = astral_mcp::testrun::read_report(runs, report_id)?;
    let file = report.video.as_ref().and_then(|v| v.mp4.clone().or_else(|| v.file.clone())).ok_or("this run has no recording (record: 'video')")?;
    let path = dir.join(&file);
    if file.contains('/') || file.contains("..") || !path.is_file() {
        return Err("the recording is missing".into());
    }
    Ok(path)
}

/// Open a run's report (or `video`: its recording) with the system, or
/// (`reveal`) show its folder. `runId` is a replay id from `tests_run` /
/// the events, or a run folder id.
///
/// # Errors
///
/// Not the main window; unknown run; nothing to open.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub fn tests_open_report(webview: tauri::Webview, run_id: String, reveal: Option<bool>, video: Option<bool>) -> Result<(), String> {
    main_only(&webview)?;
    let report_id = savedexec::report_of_run(&run_id).ok_or("unknown test run (it may not have started its report yet)")?;
    let runs = test_runs_dir().ok_or("no data directory")?;
    let path = report_target(&runs, &report_id, video.unwrap_or(false))?;
    if reveal.unwrap_or(false) {
        tauri_plugin_opener::reveal_item_in_dir(&path).map_err(|e| format!("could not show the report: {e}"))
    } else {
        tauri_plugin_opener::open_path(&path, None::<&str>).map_err(|e| format!("could not open it: {e}"))
    }
}

// ── Projects ─────────────────────────────────────────────────────────────────

/// Every known project with its envs and credential status (never values).
///
/// # Errors
///
/// Not the main window.
#[tauri::command]
pub async fn astral_projects_list(webview: tauri::Webview) -> Result<Vec<ProjectInfo>, String> {
    main_only(&webview)?;
    let projects = known().await;
    tokio::task::spawn_blocking(move || projects.iter().map(|(p, origin)| project::project_info(p, origin, &keychain_get)).collect()).await.map_err(|e| e.to_string())
}

/// A typed path the user wants as a project: absolute, an existing folder,
/// not the file-system root. Returns its canonical form.
fn validated_folder(root: &str) -> Result<PathBuf, String> {
    let p = Path::new(root.trim());
    if !p.is_absolute() {
        return Err("type the folder's absolute path (e.g. /Users/me/code/my-app)".into());
    }
    let canon = std::fs::canonicalize(p).map_err(|_| format!("{} does not exist", p.display()))?;
    if !canon.is_dir() {
        return Err(format!("{} is not a folder", canon.display()));
    }
    if canon.parent().is_none() {
        return Err("the file-system root cannot be a project".into());
    }
    Ok(canon)
}

fn edit_projects(f: impl FnOnce(&mut Vec<ProjectEntry>)) -> Result<(), String> {
    let path = projects_path().ok_or("no data directory")?;
    let mut list = project::load_projects(&path);
    f(&mut list);
    project::save_projects(&path, &list)
}

/// Add a folder to the project list.
///
/// # Errors
///
/// Not the main window; not an existing absolute folder.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub fn astral_projects_add(webview: tauri::Webview, root: String) -> Result<(), String> {
    main_only(&webview)?;
    let canon = validated_folder(&root)?;
    edit_projects(|list| {
        if !list.iter().any(|e| project::same_dir(Path::new(&e.root), &canon)) {
            list.push(ProjectEntry { root: canon.display().to_string(), added_at: astral_mcp::server::now_ms() });
        }
    })
}

/// Remove a folder from the project list (its files are not touched).
///
/// # Errors
///
/// Not the main window; the list cannot be saved.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub fn astral_projects_remove(webview: tauri::Webview, root: String) -> Result<(), String> {
    main_only(&webview)?;
    edit_projects(|list| list.retain(|e| e.root != root && !project::same_dir(Path::new(&e.root), Path::new(&root))))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CredentialView {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub username: Option<String>,
    /// Secret fields only (`password`, `otpSecret`, secret `fields`).
    pub fields: Vec<FieldInfo>,
    pub ready: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigView {
    pub project_root: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub project: Option<String>,
    pub has_config: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    pub envs: Vec<EnvInfo>,
    /// The default env's name, `""` when there is none.
    pub default_env: String,
    pub credentials: Vec<CredentialView>,
    pub secrets_local: SecretsLocalInfo,
    pub warnings: Vec<String>,
}

fn config_view(info: ProjectInfo) -> ConfigView {
    let default_env = info.default_env.clone().or_else(|| info.envs.first().map(|e| e.name.clone())).unwrap_or_default();
    let credentials = info
        .credentials
        .into_iter()
        .map(|c: CredentialInfo| CredentialView { name: c.name, username: c.username, ready: c.ready, fields: c.fields.into_iter().filter(|f| f.source != "plain").collect() })
        .collect();
    let mut warnings = info.warnings;
    if let Some(e) = &info.error {
        warnings.insert(0, e.clone());
    }
    ConfigView {
        project_root: info.root,
        project: info.has_config.then_some(info.name),
        has_config: info.has_config,
        error: info.error,
        envs: info.envs,
        default_env,
        credentials,
        secrets_local: info.secrets_local,
        warnings,
    }
}

/// A project's config as the UI shows it: envs, credentials with which
/// secrets are set (never the values), warnings.
///
/// # Errors
///
/// Not the main window; not a known project.
#[tauri::command]
pub async fn astral_config_get(webview: tauri::Webview, project_root: String) -> Result<ConfigView, String> {
    main_only(&webview)?;
    let (root, origin) = checked_root(&known().await, &project_root)?;
    tokio::task::spawn_blocking(move || config_view(project::project_info(&root, origin, &keychain_get))).await.map_err(|e| e.to_string())
}

/// Where a credential field's secret goes, checked against the config.
fn secret_target(root: &Path, credential: &str, field: &str) -> Result<(SecretRef, Vec<String>), String> {
    let cfg = project::load_config(root)?.ok_or("this project has no .astral/config.json")?;
    let cred = cfg.credentials.get(credential).ok_or_else(|| format!("no credential {credential:?} in .astral/config.json"))?;
    Ok((cred.secret_ref(field)?.clone(), project::env_origins(&cfg)))
}

/// Store a credential field's secret: in the keychain (`{keychain}`, bound
/// to the project's env origins as they are now) or in the gitignored
/// `.astral/secrets.local.json` (`{local}`). Write-only.
///
/// # Errors
///
/// Not the main window; unknown project, credential or field; an `{env}`
/// reference; no env to bind a keychain secret to; a secrets file git does
/// not ignore; the keychain refused.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub async fn astral_secret_set(webview: tauri::Webview, project_root: String, credential: String, field: String, value: String) -> Result<(), String> {
    main_only(&webview)?;
    if value.is_empty() || value.chars().count() > MAX_SECRET_CHARS {
        return Err(format!("the value must be 1-{MAX_SECRET_CHARS} characters"));
    }
    let (root, _) = checked_root(&known().await, &project_root)?;
    tokio::task::spawn_blocking(move || {
        let (r, origins) = secret_target(&root, &credential, &field)?;
        match r {
            SecretRef::Keychain(id) => {
                if origins.is_empty() {
                    return Err("add an env with a baseUrl to .astral/config.json first: a keychain secret is only ever typed on the project's env origins".into());
                }
                let entry = serde_json::to_string(&project::KeychainEntry { v: value, origins }).map_err(|e| e.to_string())?;
                identity_broker::SecretStore::set(project::KEYCHAIN_SCOPE, &project::keychain_key(&root, &id), &entry).map_err(|e| format!("could not save to the keychain: {e}"))
            }
            SecretRef::Local(key) => project::write_local_secret(&root, &key, Some(&value)),
            SecretRef::Env(name) => Err(format!("{field} comes from the environment variable {name}: set it before starting Astral")),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Remove a credential field's stored secret (keychain or local file).
///
/// # Errors
///
/// As [`astral_secret_set`].
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub async fn astral_secret_clear(webview: tauri::Webview, project_root: String, credential: String, field: String) -> Result<(), String> {
    main_only(&webview)?;
    let (root, _) = checked_root(&known().await, &project_root)?;
    tokio::task::spawn_blocking(move || {
        let (r, _) = secret_target(&root, &credential, &field)?;
        match r {
            SecretRef::Keychain(id) => identity_broker::SecretStore::delete(project::KEYCHAIN_SCOPE, &project::keychain_key(&root, &id)).map_err(|e| format!("could not clear the keychain entry: {e}")),
            SecretRef::Local(key) => project::write_local_secret(&root, &key, None),
            SecretRef::Env(name) => Err(format!("{field} comes from the environment variable {name}: unset it outside Astral")),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Read a keychain entry for the MCP host (`Host::secret_get`).
pub(super) fn host_secret_get(key: &str) -> Result<Option<String>, String> {
    keychain_get(key)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn typed_project_paths_are_validated() {
        let dir = tempfile::tempdir().unwrap();
        assert!(validated_folder("relative/path").unwrap_err().contains("absolute"));
        assert!(validated_folder("/definitely/not/here/123").unwrap_err().contains("does not exist"));
        assert!(validated_folder("/").is_err());
        let f = dir.path().join("file.txt");
        std::fs::write(&f, "x").unwrap();
        assert!(validated_folder(&f.display().to_string()).unwrap_err().contains("not a folder"));
        let ok = validated_folder(&format!("  {}  ", dir.path().display())).unwrap();
        assert_eq!(ok, std::fs::canonicalize(dir.path()).unwrap());
    }

    #[test]
    fn the_config_view_has_secret_fields_only_and_never_values() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        std::fs::create_dir_all(root.join(".astral")).unwrap();
        std::fs::write(root.join(".gitignore"), ".astral/secrets.local.json\n").unwrap();
        std::fs::write(
            root.join(".astral/config.json"),
            r#"{"envs": {"local": {"baseUrl": "http://127.0.0.1:4555"}}, "credentials": {"demo": {"username": "demo@devlab.test", "password": {"local": "demo.pw"}, "fields": {"company": "ACME"}}}}"#,
        )
        .unwrap();
        project::write_local_secret(root, "demo.pw", Some("Demo1234!")).unwrap();
        let v = config_view(project::project_info(root, "user", &|_| Ok(None)));
        assert_eq!(v.default_env, "local");
        let json = serde_json::to_string(&v).unwrap();
        assert!(!json.contains("Demo1234!"), "{json}");
        let c = &v.credentials[0];
        assert_eq!(c.username.as_deref(), Some("demo@devlab.test"));
        assert_eq!(c.fields.len(), 1);
        assert_eq!((c.fields[0].field.as_str(), c.fields[0].source.as_str(), c.fields[0].set), ("password", "local", Some(true)));
        let wire = serde_json::to_value(&v).unwrap();
        assert!(wire["envs"][0]["baseUrl"].is_string() && wire["secretsLocal"]["ignored"] == true && wire["projectRoot"].is_string());
        // Where each field's secret goes.
        let (r, origins) = secret_target(root, "demo", "password").unwrap();
        assert_eq!(r, SecretRef::Local("demo.pw".into()));
        assert_eq!(origins, ["http://127.0.0.1:4555"]);
        assert!(secret_target(root, "demo", "company").is_err(), "a plain field is not a secret");
        assert!(secret_target(root, "nobody", "password").is_err());
    }

    #[test]
    fn report_targets_stay_in_the_run_folder() {
        let dir = tempfile::tempdir().unwrap();
        assert!(report_target(dir.path(), "20261104-120000-x", false).unwrap_err().contains("no report"));
        let run = dir.path().join("20261104-120000-x");
        std::fs::create_dir_all(&run).unwrap();
        std::fs::write(run.join("report.html"), "<html>").unwrap();
        assert!(report_target(dir.path(), "20261104-120000-x", false).unwrap().ends_with("report.html"));
        assert!(report_target(dir.path(), "20261104-120000-x", true).is_err(), "no report.json, no recording");
    }
}
