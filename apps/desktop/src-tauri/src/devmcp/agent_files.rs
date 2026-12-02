//! Keeping the agent files Astral installed current (#167).
//!
//! Astral installs three kinds of text for coding agents: the `astral-testing`
//! skill and `astral-tester` subagent (Claude Code, `~/.claude` or a project's
//! `.claude`) and the Astral section of a project's `AGENTS.md`. They are
//! copies on disk and go stale when Astral updates.
//!
//! On startup, when the app version differs from the one recorded in
//! `agent-files.json` (app data directory) and the Developer setting
//! `autoUpdateAgentFiles` is on, every file Astral knows about and that still
//! carries its marker is refreshed with a backup (`astral_mcp::setup::registry`
//! has the rules; a file without the marker is never touched, a missing one is
//! never created). The result waits in [`status`] for the frontend, which
//! shows "Updated the Claude Code skill with what's new in <version>".
//!
//! With the setting off, or when a write failed, the outdated files stay as
//! they are: the frontend offers an Update button ([`devmcp_agent_files_update`])
//! and a client's `initialize` instructions ask its agent to tell the person
//! ([`outdated_for_client`]).
//!
//! ```ts
//! interface AgentFilesUpdated { version: string; skills: boolean; instructions: boolean; failed: number }
//! interface AgentFilesStatus {
//!   autoUpdate: boolean;
//!   outdated: { path: string; kind: 'skills' | 'instructions' }[];
//!   updated?: AgentFilesUpdated;     // taken once: a second call does not repeat it
//! }
//! await invoke<AgentFilesStatus>('devmcp_agent_files_status');
//! await invoke<AgentFilesStatus>('devmcp_agent_files_update');   // updated names what this click did
//! listen<AgentFilesUpdated>('devmcp://agent-files-updated', …);
//! ```

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::SystemTime;

use astral_mcp::policy::Settings;
use astral_mcp::setup::registry::{self, Kind, Outdated};
use serde::Serialize;

/// The event sent when the startup refresh updated something.
pub const EVENT: &str = "devmcp://agent-files-updated";

/// What a refresh changed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Updated {
    pub version: String,
    /// The Claude Code skill or subagent was updated.
    pub skills: bool,
    /// An `AGENTS.md` section was updated.
    pub instructions: bool,
    /// Files that could not be written.
    pub failed: usize,
}

/// The notice waiting for the frontend.
static PENDING: Mutex<Option<Updated>> = Mutex::new(None);

fn pending() -> std::sync::MutexGuard<'static, Option<Updated>> {
    PENDING.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// What the startup check does. `rec_path` is `agent-files.json`; `home` is
/// where `~/.claude` is. Returns what it updated, if anything.
///
/// The recorded version moves only when nothing failed, so a write that failed
/// is tried again on the next start. With `auto` off nothing is written and the
/// version stays, so turning it on updates at the next start.
pub fn startup(rec_path: &Path, home: &Path, version: &str, auto: bool, now: SystemTime) -> Option<Updated> {
    let mut rec = registry::load(rec_path);
    if rec.last_version.as_deref() == Some(version) || !auto {
        return None;
    }
    let done = registry::refresh(&rec, home, now);
    if done.failed.is_empty() {
        rec.last_version = Some(version.to_owned());
        if let Err(e) = registry::save(rec_path, &rec) {
            tracing::warn!(error = %e, "agent files: could not record the version");
        }
    }
    for (path, why) in &done.failed {
        tracing::warn!(path = %path.display(), %why, "agent files: update failed");
    }
    if done.updated.is_empty() && done.failed.is_empty() {
        return None;
    }
    tracing::info!(version, updated = done.updated.len(), failed = done.failed.len(), "agent files: refreshed on a new version");
    Some(Updated {
        version: version.to_owned(),
        skills: done.updated.iter().any(|o| o.kind == Kind::Skills),
        instructions: done.updated.iter().any(|o| o.kind == Kind::Instructions),
        failed: done.failed.len(),
    })
}

/// Called from `setup`, after Developer mode is initialised: a handful of tiny
/// files, so it runs inline and no agent can connect to a stale answer.
pub fn on_startup(app: &tauri::AppHandle) {
    use tauri::Emitter;
    let Some(rec_path) = registry::default_path() else { return };
    let Some(home) = dirs::home_dir() else { return };
    let auto = super::state().map_or(Settings::default().auto_update_agent_files, |s| astral_mcp::server::Host::settings(&**s).auto_update_agent_files);
    let version = app.package_info().version.to_string();
    if let Some(u) = startup(&rec_path, &home, &version, auto, SystemTime::now()) {
        if u.skills || u.instructions {
            *pending() = Some(u.clone());
            let _ = app.emit(EVENT, u);
        }
    }
}

/// Do the files the client named `client` reads look outdated? Claude Code
/// reads the skill and subagent; every other client reads `AGENTS.md`.
#[must_use]
pub fn outdated_in(rec_path: &Path, home: &Path, client: &str) -> bool {
    let kind = if is_claude_code(client) { Kind::Skills } else { Kind::Instructions };
    registry::outdated(&registry::load(rec_path), home).iter().any(|o| o.kind == kind)
}

/// [`outdated_in`] for this machine.
#[must_use]
pub fn outdated_for_client(client: &str) -> bool {
    match (registry::default_path(), dirs::home_dir()) {
        (Some(rec), Some(home)) => outdated_in(&rec, &home, client),
        _ => false,
    }
}

fn is_claude_code(client: &str) -> bool {
    let c = client.to_ascii_lowercase();
    c.contains("claude") && c.contains("code")
}

// ── Commands (main window only) ──────────────────────────────────────────────

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub auto_update: bool,
    pub outdated: Vec<Outdated>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub updated: Option<Updated>,
}

fn status_of(rec_path: &Path, home: &Path, auto: bool, updated: Option<Updated>) -> Status {
    Status { auto_update: auto, outdated: registry::outdated(&registry::load(rec_path), home), updated }
}

fn paths() -> Result<(PathBuf, PathBuf), String> {
    Ok((registry::default_path().ok_or("no data directory")?, dirs::home_dir().ok_or("cannot find the home directory")?))
}

fn auto_setting() -> bool {
    super::state().map_or(Settings::default().auto_update_agent_files, |s| astral_mcp::server::Host::settings(&**s).auto_update_agent_files)
}

/// What is outdated, and the notice from this start's refresh (once).
///
/// # Errors
///
/// From any window but the main one, or without a data directory.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
#[allow(clippy::unused_async)] // async so Tauri runs the file reads off the main thread
pub async fn devmcp_agent_files_status(webview: tauri::Webview) -> Result<Status, String> {
    super::main_only(&webview)?;
    let (rec, home) = paths()?;
    Ok(status_of(&rec, &home, auto_setting(), pending().take()))
}

/// Update every outdated managed file now (the notice's Update button).
///
/// # Errors
///
/// From any window but the main one, or without a data directory.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // Tauri hands commands owned values
#[allow(clippy::unused_async)] // async so Tauri runs the file writes off the main thread
pub async fn devmcp_agent_files_update(webview: tauri::Webview) -> Result<Status, String> {
    super::main_only(&webview)?;
    let (rec_path, home) = paths()?;
    let mut rec = registry::load(&rec_path);
    let done = registry::refresh(&rec, &home, SystemTime::now());
    tracing::info!(updated = done.updated.len(), failed = done.failed.len(), "agent files: updated by the user");
    let updated = (!done.updated.is_empty() || !done.failed.is_empty()).then(|| Updated {
        version: env!("CARGO_PKG_VERSION").to_owned(),
        skills: done.updated.iter().any(|o| o.kind == Kind::Skills),
        instructions: done.updated.iter().any(|o| o.kind == Kind::Instructions),
        failed: done.failed.len(),
    });
    if done.failed.is_empty() {
        rec.last_version = Some(env!("CARGO_PKG_VERSION").to_owned());
        let _ = registry::save(&rec_path, &rec);
    }
    Ok(status_of(&rec_path, &home, auto_setting(), updated))
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::time::{Duration, UNIX_EPOCH};

    use astral_mcp::setup::skills;

    use super::*;

    fn at() -> SystemTime {
        UNIX_EPOCH + Duration::from_secs(1_794_227_696)
    }

    /// A temp HOME with an old Astral-managed skill and an old subagent.
    struct Home {
        dir: tempfile::TempDir,
    }

    impl Home {
        fn new() -> Self {
            let h = Self { dir: tempfile::tempdir().unwrap() };
            for rel in [".claude/skills/astral-testing/SKILL.md", ".claude/agents/astral-tester.md"] {
                let p = h.path().join(rel);
                fs::create_dir_all(p.parent().unwrap()).unwrap();
                fs::write(&p, format!("---\nname: x\n---\n{}\nold body of {rel}\n", skills::MARKER)).unwrap();
            }
            h
        }
        fn path(&self) -> &Path {
            self.dir.path()
        }
        fn skill(&self) -> PathBuf {
            self.path().join(".claude/skills/astral-testing/SKILL.md")
        }
        fn rec(&self) -> PathBuf {
            self.path().join("data/astral/agent-files.json")
        }
    }

    #[test]
    fn a_new_version_updates_managed_files_with_backups_and_records_it() {
        let h = Home::new();
        assert!(outdated_in(&h.rec(), h.path(), "claude-code"));
        let u = startup(&h.rec(), h.path(), "0.2.12", true, at()).expect("something was updated");
        assert_eq!((u.skills, u.instructions, u.failed, u.version.as_str()), (true, false, 0, "0.2.12"));
        let text = fs::read_to_string(h.skill()).unwrap();
        assert!(text.contains(skills::MARKER) && !text.contains("old body"), "{text}");
        let backups = fs::read_dir(h.path().join(".claude").join(skills::BACKUPS).join("skills/astral-testing")).unwrap().count();
        assert_eq!(backups, 1);
        assert!(!outdated_in(&h.rec(), h.path(), "claude-code"));
        assert_eq!(registry::load(&h.rec()).last_version.as_deref(), Some("0.2.12"));
        // The same version again does nothing.
        assert_eq!(startup(&h.rec(), h.path(), "0.2.12", true, at()), None);
    }

    #[test]
    fn a_file_without_the_marker_is_left_alone_and_never_counted() {
        let h = Home::new();
        fs::write(h.skill(), "---\nname: mine\n---\nmy own skill\n").unwrap();
        let u = startup(&h.rec(), h.path(), "0.2.12", true, at()).unwrap();
        assert_eq!(fs::read_to_string(h.skill()).unwrap(), "---\nname: mine\n---\nmy own skill\n");
        assert!(u.skills, "the subagent, which is ours, was updated");
        let only_mine = Home::new();
        fs::remove_file(only_mine.path().join(".claude/agents/astral-tester.md")).unwrap();
        fs::write(only_mine.skill(), "mine\n").unwrap();
        assert_eq!(startup(&only_mine.rec(), only_mine.path(), "0.2.12", true, at()), None);
        assert!(!outdated_in(&only_mine.rec(), only_mine.path(), "claude-code"));
    }

    #[test]
    fn with_auto_update_off_nothing_is_written_and_the_client_is_told() {
        let h = Home::new();
        assert_eq!(startup(&h.rec(), h.path(), "0.2.12", false, at()), None);
        assert!(fs::read_to_string(h.skill()).unwrap().contains("old body"));
        assert_eq!(registry::load(&h.rec()).last_version, None, "turning it on later still updates");
        assert!(outdated_in(&h.rec(), h.path(), "claude-code"));
        assert!(!outdated_in(&h.rec(), h.path(), "cursor"), "a client that reads AGENTS.md is not told about the skill");
        let s = status_of(&h.rec(), h.path(), false, None);
        assert!(!s.auto_update && s.outdated.len() == 2 && s.outdated.iter().all(|o| o.kind == Kind::Skills));
        // Turning it on: the next start updates.
        assert!(startup(&h.rec(), h.path(), "0.2.12", true, at()).is_some());
    }

    #[test]
    fn a_recorded_agents_md_is_updated_and_its_client_hint_follows_it() {
        let h = Home::new();
        let agents = h.path().join("proj/AGENTS.md");
        fs::create_dir_all(agents.parent().unwrap()).unwrap();
        fs::write(&agents, "# Mine\n\n<!-- astral:begin -->\nold section\n<!-- astral:end -->\n").unwrap();
        registry::record_agents_file(&h.rec(), &agents);
        assert!(outdated_in(&h.rec(), h.path(), "codex"));
        let u = startup(&h.rec(), h.path(), "0.2.12", true, at()).unwrap();
        assert!(u.instructions && u.skills);
        let text = fs::read_to_string(&agents).unwrap();
        assert!(text.starts_with("# Mine\n") && !text.contains("old section") && text.contains("astral://whats-new"), "{text}");
        assert!(!outdated_in(&h.rec(), h.path(), "codex"));
    }
}
