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
//!   readOnly: boolean /* may run on a protected env (#36) */;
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
//! // Read-only approval: `readOnly` (above) is true only for a test a person stands behind. SavedTest also carries
//! // `readOnlyDeclared: boolean` (the header claims readOnly) and `readOnlyApproved: boolean` (a person approved it).
//! // Offer "Approve as read-only" when readOnlyDeclared && !readOnlyApproved; "Remove approval" when readOnlyApproved.
//! await invoke<SavedTest>('tests_approve_read_only', { id, projectRoot? });  // native Rust dialog naming the test; cancel = Error 'cancelled by the user'
//! await invoke<SavedTest>('tests_revoke_read_only', { id, projectRoot? });   // no dialog: it only takes a permission away
//! await invoke('tests_open_report', { runId /* play id or run folder id */, reveal?, video? });
//!
//! listen<{ runId, testId, stepIndex /* 0 before the first step */, stepName, status: 'running'|'passed'|'failed'|'paused',
//!          action?: { kind, label, ok }, error?, reportId?, ts }>('tests:progress', …);   // also for agents' test_run
//! listen<{ runId, testId, status: 'passed'|'failed'|'stopped', reportHtml /* '' if no report */, summary /* markdown */,
//!          video?: string /* mp4 (or animated PNG) path */, error?, reportId?, ts }>('tests:finished', …);
//! listen<{ testId, name, env?, projectRoot?, play?: { runId, tabId, slowMoMs, startedBy }, ts }>('tests:open', …);
//!   // an agent's test_open_in_astral: show it. Without play it never runs; with play (an agent's play: true, Tests
//!   // group on, a project test) Rust already started the run as tests_run does: follow runId like a ▶ Play run and
//!   // say "started by <startedBy>".
//!
//! interface Env { name; baseUrl; origin; protected: boolean /* only readOnly tests run there (#36); also true for an env on a protected env's origin */ }
//! interface Collection { id; name; tests: string[] /* test ids, run order */ }
//! interface ProjectInfo { root; name; origin: 'user'|'mcp'; hasConfig: boolean; error?; envs: Env[];
//!   defaultEnv?; credentials: …; collections: Collection[]; secretsLocal: { exists, ignored }; warnings: string[] }
//! await invoke<ProjectInfo[]>('astral_projects_list');
//! await invoke('astral_projects_add', { root /* absolute path of an existing folder */ });
//! await invoke('astral_projects_remove', { root });
//! // Upload folders (#151): the folders, besides the MCP client's project root, that an agent's `upload` may read files
//! // from. Not the same list as the projects above: a project is for tests, this is for what leaves the disk. Saved in
//! // <data_dir>/astral/upload-folders.json. Hidden files (a leading dot) are never uploaded, from any of them.
//! interface UploadFolder { path: string /* canonical */; allowIgnored: boolean /* also files its .gitignore matches */; addedAt: number; exists: boolean }
//! await invoke<UploadFolder[]>('upload_folders_list');
//! await invoke('upload_folders_add', { path /* absolute path of an existing folder */, allowIgnored? /* default false; adding it again changes it */ });
//! await invoke('upload_folders_remove', { path });
//! interface CredentialField { field: string /* 'password' | 'otpSecret' | a fields key */; source: 'keychain'|'env'|'local';
//!   reference: string; set: boolean; origins?: string[] /* keychain: where it may be typed */ }
//! type ConfigView = { projectRoot; project?; hasConfig; error?; envs: Env[]; defaultEnv: string /* '' if none */;
//!   credentials: { name; username?; fields: CredentialField[]; ready: boolean }[]; collections: Collection[];
//!   secretsLocal: { exists, ignored }; warnings: string[] };
//! await invoke<ConfigView>('astral_config_get', { projectRoot });
//! await invoke<ConfigView>('astral_envs_save', { projectRoot, envs: {name, baseUrl, protected?}[], defaultEnv? });
//!   // Replaces envs in .astral/config.json: other keys and each kept env's unknown keys stay; the whole file is
//!   // validated before an atomic write. defaultEnv: absent = keep (dropped if its env is gone), '' = remove.
//!
//! // Collections (#36). On a protected env, tests without readOnly are skipped (Rust also refuses them in tests_run);
//! // the panel asks the user to confirm before running anything on a protected env.
//! interface CollectionTestResult { id; name; readOnly: boolean; status: 'pending'|'running'|'passed'|'failed'|'stopped'|'skipped';
//!   runId? /* run folder id */; replayId? /* play id: tests:progress / tests:finished / tests_pause… */; reportPath?; durationMs; reason? }
//! interface CollectionRun { version: 1; collectionRunId; reportId?; collectionId; name; projectRoot; env?; baseUrl?; protected: boolean;
//!   status: 'running'|'passed'|'failed'|'stopped'|'skipped'; tabId?; current /* 0-based */; total; passed; failed; skipped;
//!   perTest: CollectionTestResult[]; startedAt; endedAt?; durationMs; startedBy?; reportHtml /* '' until done */; reportJson; ts }
//! await invoke<{ collectionRunId: string }>('tests_collection_run', { projectRoot, collectionId, env?, record?, slowMoMs? /* default 600 */ });
//! await invoke('tests_collection_stop', { collectionRunId });   // stops the running test, skips the rest
//! await invoke('tests_open_collection_report', { reportId, reveal? });
//! listen<CollectionRun>('tests:collection', …);   // the whole state on every change; also for an agent's collection_run
//!
//! // Run history (#36), local only: <data_dir>/astral/test-history.jsonl.
//! interface HistoryEntry { testId; env?; projectRoot?; status: 'passed'|'failed'|'stopped'; runId /* play id */; reportId?;
//!   at /* epoch ms */; durationMs; collectionRunId? }
//! await invoke<HistoryEntry[]>('tests_history', { id, env?, projectRoot?, limit? /* 20, max 200 */ });   // newest first
//! await invoke<Record<string, HistoryEntry[]>>('tests_history_recent', { env?, projectRoot?, perTest? /* 5, max 50 */ });
//! await invoke('astral_secret_set', { projectRoot, credential, field, value });   // keychain or local; env refs are refused
//! await invoke('astral_secret_clear', { projectRoot, credential, field });
//! ```

use std::path::{Path, PathBuf};

use astral_mcp::collections::{self, CollectionRequest};
use astral_mcp::history::{self, HistoryEntry};
use astral_mcp::project::{self, Collection, CredentialInfo, DefaultEnvEdit, EnvEdit, EnvInfo, FieldInfo, ProjectEntry, ProjectInfo, SecretRef, SecretsLocalInfo};
use astral_mcp::saved::TestBrief;
use astral_mcp::savedexec::{self, PlayRequest};
use serde::Serialize;
use serde_json::Value;

use super::{main_only, state, test_runs_dir};

pub const EVENT_PROGRESS: &str = "tests:progress";
pub const EVENT_FINISHED: &str = "tests:finished";
pub const EVENT_OPEN: &str = "tests:open";
pub const EVENT_COLLECTION: &str = "tests:collection";
/// Longest secret value accepted from the UI.
const MAX_SECRET_CHARS: usize = 4096;

/// `<data_dir>/astral/tests`: temporary saved tests.
#[must_use]
pub fn tests_dir() -> Option<PathBuf> {
    dirs::data_dir().map(|d| d.join("astral").join("tests"))
}

/// Where read-only approvals live: `<data_dir>/astral/readonly-approvals.json`,
/// outside every project, so a test file cannot carry its own approval
/// (`astral_mcp::approvals`).
#[must_use]
pub fn approval_store() -> Option<astral_mcp::approvals::ApprovalStore> {
    dirs::data_dir().map(|d| astral_mcp::approvals::ApprovalStore::new(d.join("astral").join(astral_mcp::approvals::STORE_FILE)))
}

/// The trust the app's tests and MCP server use: only the store counts. No
/// data directory, no approvals.
#[must_use]
pub fn read_only_trust() -> astral_mcp::approvals::ReadOnlyTrust {
    approval_store().map_or(astral_mcp::approvals::ReadOnlyTrust::Nobody, astral_mcp::approvals::ReadOnlyTrust::Store)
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
    tokio::task::spawn_blocking(move || savedexec::list_tests(&read_only_trust(), &projects, tmp.as_deref(), runs.as_deref(), only.as_deref(), ticket.as_deref())).await.map_err(|e| e.to_string())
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
        Ok(savedexec::test_detail(&read_only_trust(), &t, root.as_deref(), runs.as_deref()))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Mark a test's `readOnly` claim as approved by a person, so a protected env
/// (production) runs it. Asks through a native dialog Rust draws (the webview
/// cannot answer it) that names the test and shows the start of its content
/// hash and its size. The approval is recorded outside the project, bound to the
/// test's content (`astral_mcp::approvals`): `seen_hash` is the `contentHash`
/// the UI showed, and the test is refused if it no longer has it, before the
/// dialog and again after it. The MCP side cannot do this: `test_save` always
/// writes the header flag as false, the flag unlocks nothing by itself, and
/// replacing a test makes the approval stale.
///
/// # Errors
///
/// Not the main window; unknown test; the test does not declare `readOnly`;
/// the test changed since the UI read it; "cancelled by the user"; the test
/// changed while deciding.
#[tauri::command]
pub async fn tests_approve_read_only(webview: tauri::Webview, app: tauri::AppHandle, id: String, project_root: Option<String>, seen_hash: String) -> Result<TestBrief, String> {
    main_only(&webview)?;
    let store = approval_store().ok_or("Astral has no data folder to keep the approval in")?;
    let (t, root) = locate(&id, project_root.as_deref()).await?;
    if !t.meta.read_only {
        return Err(format!("{id} does not declare readOnly: only a test that changes nothing on the server can be approved"));
    }
    astral_mcp::approvals::ApprovalStore::check_seen(&seen_hash, &t)?;
    let name = astral_mcp::capture::clean_text(&t.meta.name, 80, false);
    let steps = savedexec::step_names(&t.source).len();
    let lines = t.source.lines().count();
    let short: String = seen_hash.chars().take(8).collect();
    let message = format!(
        "Approve \"{name}\" ({id}) as read-only?\n\nVersion {short}: {steps} steps, {lines} lines of script.\n\nProtected environments, such as production, will run this test. Approve it only if it changes nothing on the server."
    );
    if !crate::commands::secret::confirm(&app, "Approve read-only test", message).await {
        return Err("cancelled by the user".into());
    }
    // Read it again: what is on disk now must be what the person saw.
    let (now, now_root) = locate(&id, project_root.as_deref()).await?;
    if now_root != root {
        return Err(format!("the test {id} changed while you were deciding: nothing was approved. Review it again and approve the new version"));
    }
    let r2 = root.clone();
    let now2 = now.clone();
    let seen = seen_hash.clone();
    tokio::task::spawn_blocking(move || store.approve_if_unchanged(r2.as_deref(), &seen, &now2)).await.map_err(|e| e.to_string())??;
    set_approval(&now, root, true, Some(seen_hash)).await
}

/// Withdraw the approval: the test no longer runs on protected envs.
///
/// # Errors
///
/// Not the main window; unknown test.
#[tauri::command]
pub async fn tests_revoke_read_only(webview: tauri::Webview, id: String, project_root: Option<String>) -> Result<TestBrief, String> {
    main_only(&webview)?;
    let (t, root) = locate(&id, project_root.as_deref()).await?;
    set_approval(&t, root, false, None).await
}

async fn locate(id: &str, project_root: Option<&str>) -> Result<(astral_mcp::saved::SavedTest, Option<PathBuf>), String> {
    let projects = known().await;
    let hint = project_root.map(|r| checked_root(&projects, r)).transpose()?.map(|(p, _)| p);
    let (id, tmp) = (id.to_owned(), tests_dir());
    tokio::task::spawn_blocking(move || savedexec::find_test(&id, hint.as_deref(), &projects, tmp.as_deref())).await.map_err(|e| e.to_string())?
}

/// Record (or withdraw) the approval in the store, then mirror it in the
/// header (`readOnlyApproved`, which `astral-test` reads). The store is the
/// source of truth in the app: the header flag alone unlocks nothing here.
///
/// When approving, `approved_hash` is the content the person approved: the header
/// is stamped only if the file still has it, and the store entry just written is
/// removed otherwise, so the store and the header stay consistent.
async fn set_approval(t: &astral_mcp::saved::SavedTest, root: Option<PathBuf>, approved: bool, approved_hash: Option<String>) -> Result<TestBrief, String> {
    let (dir, id) = (t.path.parent().map(Path::to_path_buf).ok_or("the test has no folder")?, t.meta.id.clone());
    let r2 = root.clone();
    let updated = tokio::task::spawn_blocking(move || -> Result<_, String> {
        if !approved {
            if let Some(store) = approval_store() {
                store.revoke(r2.as_deref(), &id)?;
            }
        }
        match astral_mcp::saved::set_read_only_approval_if(&dir, &id, approved, approved_hash.as_deref()) {
            Ok(t) => Ok(t),
            Err(e) => {
                if approved {
                    if let Some(store) = approval_store() {
                        let _ = store.revoke(r2.as_deref(), &id);
                    }
                }
                Err(e)
            }
        }
    })
    .await
    .map_err(|e| e.to_string())??;
    let trust = read_only_trust();
    let mut brief = updated.brief(trust.runs_on_protected(root.as_deref(), &updated), trust.approved(root.as_deref(), &updated));
    brief.project_root = root.map(|r| r.display().to_string()).or(brief.project_root);
    Ok(brief)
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
    let req = PlayRequest { id, project_root, env, record, slow_mo_ms, step_mode: step_mode.unwrap_or(false), tab_id, viewport: None, layout_check: None, lang: None };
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

/// How much of a rejected input an error message echoes back.
const ECHO_MAX_CHARS: usize = 80;

/// One layer of matching surrounding quotes a copied path often carries:
/// straight, backtick (Markdown) and typographic.
const QUOTE_PAIRS: [(char, char); 5] = [('"', '"'), ('\'', '\''), ('`', '`'), ('\u{201C}', '\u{201D}'), ('\u{2018}', '\u{2019}')];

/// Characters a shell escapes with a backslash when a folder is dragged into
/// a terminal (`/Users/me/My\ Projects`). Only these are unescaped: a
/// backslash before anything else is kept as typed.
#[cfg(not(windows))]
const SHELL_ESCAPED: &str = " ()'\"&;!$`[]{}*?#~<>|,";

/// The input as the user most likely meant it: trimmed, one layer of
/// surrounding quotes removed, a `file://` URL turned into its path
/// (percent-decoded), a leading `~` expanded to `home`, and shell-escaped
/// characters unescaped. Pure, so every case is testable; it validates
/// nothing — `validated_folder` still requires an existing absolute folder.
fn normalized_path_input(raw: &str, home: Option<&Path>) -> PathBuf {
    let mut s = raw.trim();
    for (open, close) in QUOTE_PAIRS {
        if let Some(inner) = s.strip_prefix(open).and_then(|rest| rest.strip_suffix(close)) {
            s = inner.trim();
            break;
        }
    }

    if s.get(..7).is_some_and(|scheme| scheme.eq_ignore_ascii_case("file://")) {
        // A URL that is not a local file path is left as typed and refused
        // below as not absolute.
        if let Ok(path) = url::Url::parse(s).map_err(drop).and_then(|u| u.to_file_path()) {
            return path;
        }
        return PathBuf::from(s);
    }

    #[cfg(not(windows))]
    let unescaped = {
        let mut out = String::with_capacity(s.len());
        let mut chars = s.chars().peekable();
        while let Some(c) = chars.next() {
            match chars.peek() {
                Some(&next) if c == '\\' && SHELL_ESCAPED.contains(next) => {
                    out.push(next);
                    chars.next();
                }
                _ => out.push(c),
            }
        }
        out
    };
    #[cfg(windows)]
    let unescaped = s.to_owned();

    match (unescaped.as_str(), home) {
        ("~", Some(home)) => home.to_path_buf(),
        (rest, Some(home)) if rest.starts_with("~/") || (cfg!(windows) && rest.starts_with("~\\")) => home.join(&rest[2..]),
        _ => PathBuf::from(unescaped),
    }
}

/// `raw` trimmed, cut to `ECHO_MAX_CHARS` and debug-quoted, so the message
/// shows exactly what arrived — quotes, backticks and newlines included.
fn echo(raw: &str) -> String {
    let raw = raw.trim();
    let mut shown: String = raw.chars().take(ECHO_MAX_CHARS).collect();
    if raw.chars().nth(ECHO_MAX_CHARS).is_some() {
        shown.push('…');
    }
    format!("{shown:?}")
}

/// A typed, pasted or picked path the user wants as a project: absolute, an
/// existing folder, not the file-system root. Returns its canonical form.
/// The input is normalized first (`normalized_path_input`); canonicalizing
/// afterwards is what the security properties rest on, so normalization
/// cannot widen what is accepted beyond "an existing folder that is not /".
fn validated_folder(root: &str) -> Result<PathBuf, String> {
    if root.trim().is_empty() {
        return Err("choose a folder or paste its absolute path".into());
    }
    let p = normalized_path_input(root, dirs::home_dir().as_deref());
    if !p.is_absolute() {
        let example = if cfg!(windows) { "a drive letter (e.g. C:\\Users\\me\\code\\my-app)" } else { "/ (e.g. /Users/me/code/my-app)" };
        return Err(format!("{} is not an absolute path — paste a path starting with {example}", echo(root)));
    }
    let canon = std::fs::canonicalize(&p).map_err(|_| format!("{} does not exist", p.display()))?;
    if !canon.is_dir() {
        return Err(format!("{} is not a folder", canon.display()));
    }
    if canon.parent().is_none() {
        return Err("the file-system root cannot be a project".into());
    }
    Ok(canon)
}

/// `<data_dir>/astral/upload-folders.json`.
fn upload_folders_path() -> Option<PathBuf> {
    dirs::data_dir().map(|d| d.join("astral").join("upload-folders.json"))
}

/// The folders the user allowed for uploads, as roots (what `Host::upload_folders` returns).
#[must_use]
pub fn upload_roots() -> Vec<astral_mcp::upload::AllowedRoot> {
    upload_folders_path().map(|p| astral_mcp::upload::load_folders(&p)).unwrap_or_default().iter().map(astral_mcp::upload::UploadFolder::root).collect()
}

/// A folder the user may allow for uploads: the folder rules of a project
/// (`validated_folder`), and not the home folder itself (too much of the
/// user's life under one switch: add the folder that holds what is to be
/// attached) nor Astral's own data folder or anything that contains it (the
/// app's settings, reports and local sockets are not for a web page).
fn check_upload_folder(canon: &Path, home: Option<&Path>, data: Option<&Path>) -> Result<(), String> {
    let same = |a: &Path, b: &Path| std::fs::canonicalize(b).map_or_else(|_| a == b, |b| a == b);
    if home.is_some_and(|h| same(canon, h)) {
        return Err("the home folder as a whole cannot be an upload folder: add the folder that holds the files to attach (for example Pictures/Screenshots)".into());
    }
    if let Some(d) = data.and_then(|d| std::fs::canonicalize(d).ok()) {
        if canon.starts_with(&d) || d.starts_with(canon) {
            return Err("Astral's own data folder, or a folder that contains it, cannot be an upload folder".into());
        }
    }
    Ok(())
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
    pub collections: Vec<Collection>,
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
        collections: info.collections,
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

/// Replace the project's envs in `.astral/config.json` (the Tests panel's
/// env editor). Every other key stays; the result is validated before an
/// atomic write. `defaultEnv`: absent keeps it, `""` removes it.
///
/// # Errors
///
/// Not the main window; not a known project; an invalid env; a config
/// that is not a JSON object; I/O.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub async fn astral_envs_save(webview: tauri::Webview, project_root: String, envs: Vec<EnvEdit>, default_env: Option<String>) -> Result<ConfigView, String> {
    main_only(&webview)?;
    if envs.len() > 50 {
        return Err("at most 50 envs".into());
    }
    let (root, origin) = checked_root(&known().await, &project_root)?;
    tokio::task::spawn_blocking(move || {
        let d = match default_env.as_deref() {
            None => DefaultEnvEdit::Keep,
            Some("") => DefaultEnvEdit::Clear,
            Some(n) => DefaultEnvEdit::Set(n),
        };
        project::save_envs(&root, &envs, &d)?;
        Ok(config_view(project::project_info(&root, origin, &keychain_get)))
    })
    .await
    .map_err(|e| e.to_string())?
}

// ── Collections and history (#36) ───────────────────────────────────────────

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CollectionStarted {
    pub collection_run_id: String,
}

/// ▶ Play on a collection: its tests in order, in one visible tab, with
/// slow motion (default 600 ms). Returns at once; follow `tests:collection`
/// (and each test's `tests:progress` / `tests:finished`).
///
/// # Errors
///
/// Not the main window; Developer mode (scripts, tests) off; unknown
/// project, collection, test or env; nothing runnable on a protected env.
#[tauri::command]
pub async fn tests_collection_run(
    webview: tauri::Webview,
    project_root: String,
    collection_id: String,
    env: Option<String>,
    record: Option<String>,
    slow_mo_ms: Option<u64>,
) -> Result<CollectionStarted, String> {
    main_only(&webview)?;
    let (root, _) = checked_root(&known().await, &project_root)?;
    if let Some(m) = record.as_deref() {
        astral_mcp::testrun::RecordMode::parse(m).ok_or("record must be 'off', 'steps', 'actions' or 'video'")?;
    }
    let player = state()?
        .server
        .lock()
        .await
        .as_ref()
        .map(astral_mcp::server::McpServer::player)
        .ok_or("tests run through Developer mode: turn it on (with scripts and tests) in Settings → Developer")?;
    let req = CollectionRequest {
        project_root: root,
        collection_id,
        env: env.filter(|e| !e.is_empty()),
        record,
        slow_mo_ms: slow_mo_ms.unwrap_or(savedexec::UI_SLOW_MO_MS).min(savedexec::MAX_SLOW_MO_MS),
        lang: None,
    };
    Ok(CollectionStarted { collection_run_id: player.play_collection(req).await? })
}

/// Stop a collection run: the running test stops, the rest are skipped.
///
/// # Errors
///
/// Not the main window; no such running collection.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub fn tests_collection_stop(webview: tauri::Webview, collection_run_id: String) -> Result<(), String> {
    main_only(&webview)?;
    collections::stop(&collection_run_id)
}

/// The `report.html` of a collection run folder.
fn collection_report_target(runs: &Path, report_id: &str) -> Result<PathBuf, String> {
    if !astral_mcp::testrun::valid_run_id(report_id) {
        return Err("not a collection report id".into());
    }
    let html = collections::collection_runs_dir(runs).join(report_id).join("report.html");
    if html.is_file() {
        Ok(html)
    } else {
        Err(format!("no report for collection run {report_id}"))
    }
}

/// Open a collection run's report with the system, or show its folder.
///
/// # Errors
///
/// Not the main window; unknown report.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub fn tests_open_collection_report(webview: tauri::Webview, report_id: String, reveal: Option<bool>) -> Result<(), String> {
    main_only(&webview)?;
    let runs = test_runs_dir().ok_or("no data directory")?;
    let path = collection_report_target(&runs, &report_id)?;
    if reveal.unwrap_or(false) {
        tauri_plugin_opener::reveal_item_in_dir(&path).map_err(|e| format!("could not show the report: {e}"))
    } else {
        tauri_plugin_opener::open_path(&path, None::<&str>).map_err(|e| format!("could not open it: {e}"))
    }
}

/// A saved test's run history (newest first), optionally for one env.
///
/// # Errors
///
/// Not the main window; an unknown `projectRoot`.
#[tauri::command]
pub async fn tests_history(webview: tauri::Webview, id: String, env: Option<String>, project_root: Option<String>, limit: Option<usize>) -> Result<Vec<HistoryEntry>, String> {
    main_only(&webview)?;
    let root = match project_root.as_deref() {
        Some(r) => Some(checked_root(&known().await, r)?.0),
        None => None,
    };
    let Some(path) = test_runs_dir().map(|r| history::history_path(&r)) else { return Ok(Vec::new()) };
    tokio::task::spawn_blocking(move || history::query(&path, &history::Filter { test_id: Some(&id), env: env.as_deref(), project_root: root.as_deref() }, limit.unwrap_or(20))).await.map_err(|e| e.to_string())
}

/// The newest runs of every test (by test id), optionally for one env: the
/// panel's pass/fail dots.
///
/// # Errors
///
/// Not the main window; an unknown `projectRoot`.
#[tauri::command]
pub async fn tests_history_recent(
    webview: tauri::Webview,
    env: Option<String>,
    project_root: Option<String>,
    per_test: Option<usize>,
) -> Result<std::collections::BTreeMap<String, Vec<HistoryEntry>>, String> {
    main_only(&webview)?;
    let root = match project_root.as_deref() {
        Some(r) => Some(checked_root(&known().await, r)?.0),
        None => None,
    };
    let Some(path) = test_runs_dir().map(|r| history::history_path(&r)) else { return Ok(std::collections::BTreeMap::new()) };
    tokio::task::spawn_blocking(move || history::recent_by_test(&path, &history::Filter { test_id: None, env: env.as_deref(), project_root: root.as_deref() }, per_test.unwrap_or(5)))
        .await
        .map_err(|e| e.to_string())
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
    fn an_upload_folder_is_never_the_home_folder_or_astrals_data() {
        let t = tempfile::tempdir().unwrap();
        let base = std::fs::canonicalize(t.path()).unwrap();
        let (home, data, pics) = (base.join("home"), base.join("home/data/astral"), base.join("home/Pictures"));
        for d in [&data, &pics] {
            std::fs::create_dir_all(d).unwrap();
        }
        let check = |p: &Path| check_upload_folder(p, Some(&home), Some(&data));
        assert!(check(&home).unwrap_err().contains("home folder"));
        assert!(check(&data).unwrap_err().contains("data folder"));
        assert!(check(&data.join("test-runs")).unwrap_err().contains("data folder"));
        // A folder that contains the data folder would expose it.
        assert!(check(&base.join("home/data")).unwrap_err().contains("data folder"));
        assert!(check(&pics).is_ok());
        // Nothing known: only the folder rules apply.
        assert!(check_upload_folder(&pics, None, None).is_ok());
    }

    #[test]
    fn upload_folders_are_listed_as_roots_from_the_saved_list() {
        let t = tempfile::tempdir().unwrap();
        let f = t.path().join("upload-folders.json");
        let list = vec![astral_mcp::upload::UploadFolder { path: "/x".into(), allow_ignored: true, added_at: 1 }];
        astral_mcp::upload::save_folders(&f, &list).unwrap();
        let roots: Vec<_> = astral_mcp::upload::load_folders(&f).iter().map(astral_mcp::upload::UploadFolder::root).collect();
        assert_eq!(roots, vec![astral_mcp::upload::AllowedRoot { path: PathBuf::from("/x"), allow_ignored: true }]);
    }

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
    fn pasted_paths_are_normalized() {
        let home = Path::new("/home/me");
        let n = |raw: &str| normalized_path_input(raw, Some(home));
        let want = PathBuf::from("/Users/me/code/my app");
        // Whitespace and newlines around it.
        assert_eq!(n("  /Users/me/code/my app \n"), want);
        // One layer of straight, single, backtick and smart quotes.
        assert_eq!(n("\"/Users/me/code/my app\""), want);
        assert_eq!(n("'/Users/me/code/my app'"), want);
        assert_eq!(n("`/Users/me/code/my app`"), want);
        assert_eq!(n("\u{201C}/Users/me/code/my app\u{201D}"), want);
        assert_eq!(n("\u{2018}/Users/me/code/my app\u{2019}"), want);
        assert_eq!(n(" \" /Users/me/code/my app \" "), want);
        // Only one layer, and only matching pairs.
        assert_eq!(n("\"'/x'\""), PathBuf::from("'/x'"));
        assert_eq!(n("\"/x'"), PathBuf::from("\"/x'"));
        assert_eq!(n("\""), PathBuf::from("\""));
        // A leading ~ is the home folder; ~user is not expanded.
        assert_eq!(n("~"), PathBuf::from("/home/me"));
        assert_eq!(n("~/code/app"), PathBuf::from("/home/me/code/app"));
        assert_eq!(n("\"~/code/app\""), PathBuf::from("/home/me/code/app"));
        assert_eq!(n("~other/app"), PathBuf::from("~other/app"));
        assert_eq!(normalized_path_input("~/code", None), PathBuf::from("~/code"));
        // A file:// URL, percent-decoded.
        #[cfg(not(windows))]
        {
            assert_eq!(n("file:///Users/me/code/my%20app"), want);
            assert_eq!(n("FILE:///Users/me/code/my%20app/"), PathBuf::from("/Users/me/code/my app/"));
            assert_eq!(n("file://localhost/Users/me/code/my%20app"), want);
            assert!(!n("file://example.com/share").is_absolute());
            // Shell-escaped characters, as when a folder is dragged into a terminal.
            assert_eq!(n("/Users/me/code/my\\ app"), want);
            assert_eq!(n("~/My\\ Projects/a\\ \\(1\\)"), PathBuf::from("/home/me/My Projects/a (1)"));
            assert_eq!(n("/a\\b"), PathBuf::from("/a\\b"));
        }
    }

    #[test]
    fn a_rejected_path_says_what_was_received() {
        let err = validated_folder("relative/path").unwrap_err();
        assert!(err.contains("\"relative/path\""), "{err}");
        assert!(err.contains("not an absolute path"), "{err}");
        let err = validated_folder("\"\"relative\"\"").unwrap_err();
        assert!(err.starts_with(r#""\"\"relative\"\"" is not"#), "{err}");
        let long = "x".repeat(200);
        let err = validated_folder(&long).unwrap_err();
        assert!(err.contains(&format!("\"{}…\"", "x".repeat(80))), "{err}");
        assert!(!err.contains(&"x".repeat(81)), "{err}");
        assert!(validated_folder("  \n ").unwrap_err().contains("choose a folder"));
        assert!(validated_folder("file://example.com/share").unwrap_err().contains("not an absolute path"));
    }

    #[test]
    fn normalized_paths_still_must_be_existing_folders() {
        let dir = tempfile::tempdir().unwrap();
        let sub = dir.path().join("my app (1)");
        std::fs::create_dir(&sub).unwrap();
        let canon = std::fs::canonicalize(&sub).unwrap();
        let shown = sub.display().to_string();
        let mut inputs = vec![
            format!("\"{shown}\""),
            format!("`{shown}`"),
            format!("\u{201C}{shown}\u{201D}"),
            url::Url::from_file_path(&sub).unwrap().to_string(),
        ];
        if cfg!(not(windows)) {
            inputs.push(shown.replace(' ', "\\ ").replace('(', "\\(").replace(')', "\\)"));
        }
        for input in inputs {
            assert_eq!(validated_folder(&input).unwrap(), canon, "{input}");
        }
        assert!(validated_folder(&format!("\"{}/missing\"", dir.path().display())).unwrap_err().contains("does not exist"));
        assert!(validated_folder("\"/\"").is_err());
        assert!(validated_folder("file:///").is_err());
        #[cfg(not(windows))]
        if let Some(home) = dirs::home_dir() {
            assert_eq!(validated_folder("~").unwrap(), std::fs::canonicalize(home).unwrap());
        }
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
    fn the_config_view_carries_collections_and_protected_envs() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        project::save_envs(
            root,
            &[EnvEdit { name: "local".into(), base_url: "http://127.0.0.1:4555".into(), protected: false }, EnvEdit { name: "prod".into(), base_url: "https://devlab.test".into(), protected: true }],
            &DefaultEnvEdit::Set("local"),
        )
        .unwrap();
        let wire = serde_json::to_value(config_view(project::project_info(root, "user", &|_| Ok(None)))).unwrap();
        assert_eq!(wire["envs"][1]["protected"], true);
        assert_eq!(wire["collections"], serde_json::json!([]));
        assert!(collection_report_target(root, "../x").is_err());
        assert!(collection_report_target(root, "20261109-101010-smoke").unwrap_err().contains("no report"));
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

/// One upload folder, for the Settings list.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UploadFolderView {
    pub path: String,
    pub allow_ignored: bool,
    pub added_at: i64,
    /// The folder is still there.
    pub exists: bool,
}

/// The folders an agent's `upload` may read from, besides its client's project root.
///
/// # Errors
///
/// Not the main window.
#[tauri::command]
pub fn upload_folders_list(webview: tauri::Webview) -> Result<Vec<UploadFolderView>, String> {
    main_only(&webview)?;
    let list = upload_folders_path().map(|p| astral_mcp::upload::load_folders(&p)).unwrap_or_default();
    Ok(list.into_iter().map(|f| UploadFolderView { exists: Path::new(&f.path).is_dir(), path: f.path, allow_ignored: f.allow_ignored, added_at: f.added_at }).collect())
}

/// Allow an agent's `upload` to read files from this folder. Adding a folder
/// that is already there changes its `allow_ignored` flag.
///
/// # Errors
///
/// Not the main window; not an existing absolute folder; the home folder, the
/// file-system root, or Astral's data folder; the list cannot be saved.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub fn upload_folders_add(webview: tauri::Webview, path: String, allow_ignored: Option<bool>) -> Result<(), String> {
    main_only(&webview)?;
    let canon = validated_folder(&path).map_err(|e| e.replace("a project", "an upload folder"))?;
    check_upload_folder(&canon, dirs::home_dir().as_deref(), dirs::data_dir().map(|d| d.join("astral")).as_deref())?;
    let file = upload_folders_path().ok_or("no data directory")?;
    let mut list = astral_mcp::upload::load_folders(&file);
    let allow = allow_ignored.unwrap_or(false);
    list.retain(|f| !project::same_dir(Path::new(&f.path), &canon));
    list.push(astral_mcp::upload::UploadFolder { path: canon.display().to_string(), allow_ignored: allow, added_at: astral_mcp::server::now_ms() });
    astral_mcp::upload::save_folders(&file, &list)
}

/// Stop allowing uploads from this folder (its files are not touched).
///
/// # Errors
///
/// Not the main window; the list cannot be saved.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
pub fn upload_folders_remove(webview: tauri::Webview, path: String) -> Result<(), String> {
    main_only(&webview)?;
    let file = upload_folders_path().ok_or("no data directory")?;
    let mut list = astral_mcp::upload::load_folders(&file);
    list.retain(|f| f.path != path && !project::same_dir(Path::new(&f.path), Path::new(&path)));
    astral_mcp::upload::save_folders(&file, &list)
}
