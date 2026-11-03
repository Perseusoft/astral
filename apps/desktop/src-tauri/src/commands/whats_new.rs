//! "What's new" after an update: which release notes to show, and when.
//!
//! The notes are the repository's `CHANGELOG.md`, compiled in (see
//! [`crate::changelog`]). What is persisted is two facts, in
//! `<data dir>/astral/whats-new.json` beside the other settings files
//! (`devmcp-settings.json`, `browser-profiles.json`, `pip-window.json`):
//!
//! ```json
//! { "last_seen_version": "0.1.11", "whats_new_enabled": true }
//! ```
//!
//! ## Update or fresh install?
//!
//! A fresh install must not greet the user with release notes for a version
//! they never ran an older one of. An *upgrade from a build that predates this
//! file* must, though — and that build left no `whats-new.json` behind. So the
//! first run of a build with this feature looks for something an older Astral
//! is known to have written in the same directory:
//!
//! - `astral.log` / `astral.log.1` — written on every launch since 0.1.5;
//! - `uadp_registry.json`, `pip-window.json`, `devmcp-settings.json`,
//!   `browser-profiles.json` — written by specific features.
//!
//! `astral.log` is the reliable one, which is why [`prepare`] must run **before**
//! `main` starts logging: after that the file exists on every machine.
//!
//! - Any marker present → an upgrade whose previous version is unknown. The
//!   state is written with `last_seen_version: null`, and the notes shown are
//!   those newer than [`LAST_VERSION_WITHOUT_WHATS_NEW`].
//! - No marker → a fresh install. `last_seen_version` is set to this build's
//!   version silently, so nothing is shown until the next update.
//!
//! ## Versions
//!
//! "Current" is `CARGO_PKG_VERSION`, which `cargo xtask bump` keeps equal to
//! `tauri.conf.json` and to the newest CHANGELOG heading. `last_seen_version`
//! only moves forward: dismissing in an older dev build sharing the data
//! directory cannot make a newer installed build show its notes again.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use semver::Version;
use serde::{Deserialize, Serialize};

use crate::changelog::{self, ReleaseEntry};

const STATE_FILE: &str = "whats-new.json";

/// At most this many releases in the post-update summary.
const MAX_PENDING: usize = 5;

/// Upper bound on `whats_new_list(limit)`.
const MAX_LIST: usize = 100;

/// The newest release that did not write `whats-new.json`. An install found
/// without the file but with older app state was on this version or earlier.
pub const LAST_VERSION_WITHOUT_WHATS_NEW: &str = "0.1.10";

/// Files an earlier Astral leaves in the data directory. See the module docs.
const PRIOR_INSTALL_MARKERS: &[&str] = &[
    "astral.log",
    "astral.log.1",
    "uadp_registry.json",
    "pip-window.json",
    "devmcp-settings.json",
    "browser-profiles.json",
];

/// Serializes read-modify-write of the state file across commands.
static STATE_LOCK: Mutex<()> = Mutex::new(());

/// The persisted state. Unknown or missing fields fall back to defaults so an
/// older or hand-edited file never disables the feature by failing to parse.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case", default)]
pub struct State {
    /// The newest version whose notes the user has seen (or was installed at).
    /// `None`: an upgrade from a build older than this feature.
    pub last_seen_version: Option<String>,
    pub whats_new_enabled: bool,
}

impl Default for State {
    fn default() -> Self {
        Self { last_seen_version: None, whats_new_enabled: true }
    }
}

/// What the webview renders. `entries` are newest first.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WhatsNew {
    pub current_version: String,
    /// The version the user came from, when known.
    pub previous_version: Option<String>,
    pub entries: Vec<ReleaseEntry>,
}

/// What [`prepare`] found on this launch, for the startup log line.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Startup {
    /// `whats-new.json` was already there.
    Known,
    /// No state file, but an older Astral had run here: notes will be shown.
    UpgradedFromUntracked,
    /// Nothing here yet: recorded the current version silently.
    FreshInstall,
}

fn data_dir() -> Option<PathBuf> {
    dirs::data_dir().map(|d| d.join("astral"))
}

fn current_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

fn load(dir: &Path) -> State {
    std::fs::read_to_string(dir.join(STATE_FILE))
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn save(dir: &Path, state: &State) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| format!("could not save What's new settings: {e}"))?;
    let json = serde_json::to_string_pretty(state).map_err(|e| e.to_string())?;
    // Write-then-rename so a crash mid-write cannot leave a truncated file,
    // which would read back as defaults and re-show notes already dismissed.
    let tmp = dir.join(format!("{STATE_FILE}.tmp"));
    std::fs::write(&tmp, json).map_err(|e| format!("could not save What's new settings: {e}"))?;
    std::fs::rename(&tmp, dir.join(STATE_FILE)).map_err(|e| format!("could not save What's new settings: {e}"))
}

fn lock() -> std::sync::MutexGuard<'static, ()> {
    STATE_LOCK.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// Decide, once per launch and before anything else writes to `dir`, whether
/// this is an upgrade or a fresh install. Creates the state file if missing.
///
/// # Errors
///
/// Only when the state file cannot be written.
pub fn prepare_in(dir: &Path, current: &str) -> Result<Startup, String> {
    let _guard = lock();
    if dir.join(STATE_FILE).exists() {
        return Ok(Startup::Known);
    }
    let upgraded = PRIOR_INSTALL_MARKERS.iter().any(|m| dir.join(m).exists());
    let (state, startup) = if upgraded {
        (State::default(), Startup::UpgradedFromUntracked)
    } else {
        (State { last_seen_version: Some(current.to_owned()), whats_new_enabled: true }, Startup::FreshInstall)
    };
    save(dir, &state)?;
    Ok(startup)
}

/// [`prepare_in`] for the real data directory. Call first thing in `main`,
/// before logging creates `astral.log`. Never fails the launch: the error is
/// returned for logging once a subscriber exists.
///
/// # Errors
///
/// When there is no data directory or the state file cannot be written.
pub fn prepare() -> Result<Startup, String> {
    let dir = data_dir().ok_or("no data directory")?;
    prepare_in(&dir, current_version())
}

fn parse_lenient(v: &str) -> Option<Version> {
    Version::parse(v.strip_prefix('v').unwrap_or(v)).ok()
}

/// The releases in `(floor, current]`, newest first.
fn between(entries: &[ReleaseEntry], floor: &Version, current: &Version, max: usize) -> Vec<ReleaseEntry> {
    let mut picked: Vec<(Version, &ReleaseEntry)> = entries
        .iter()
        .filter_map(|e| e.semver().map(|v| (v, e)))
        .filter(|(v, _)| v > floor && v <= current)
        .collect();
    picked.sort_by(|a, b| b.0.cmp(&a.0));
    picked.into_iter().take(max).map(|(_, e)| e.clone()).collect()
}

/// The post-update summary, or `None` when there is nothing to show: disabled,
/// not newer than what was last seen, or no notes for the versions in between.
#[must_use]
pub fn pending(state: &State, current: &str, entries: &[ReleaseEntry]) -> Option<WhatsNew> {
    if !state.whats_new_enabled {
        return None;
    }
    let current_v = parse_lenient(current)?;
    let last_seen = state.last_seen_version.as_deref().and_then(parse_lenient);
    let floor = match &last_seen {
        Some(v) => v.clone(),
        None => parse_lenient(LAST_VERSION_WITHOUT_WHATS_NEW)?,
    };
    if current_v <= floor {
        return None;
    }
    let picked = between(entries, &floor, &current_v, MAX_PENDING);
    if picked.is_empty() {
        return None;
    }
    Some(WhatsNew {
        current_version: current.to_owned(),
        previous_version: last_seen.map(|v| v.to_string()),
        entries: picked,
    })
}

/// The newest `limit` released versions, regardless of what was seen.
#[must_use]
pub fn list(current: &str, entries: &[ReleaseEntry], limit: usize) -> WhatsNew {
    let mut all: Vec<(Version, &ReleaseEntry)> =
        entries.iter().filter_map(|e| e.semver().map(|v| (v, e))).collect();
    all.sort_by(|a, b| b.0.cmp(&a.0));
    WhatsNew {
        current_version: current.to_owned(),
        previous_version: None,
        entries: all.into_iter().take(limit.min(MAX_LIST)).map(|(_, e)| e.clone()).collect(),
    }
}

/// Record `current` as seen, never moving backwards.
fn dismiss_in(dir: &Path, current: &str) -> Result<(), String> {
    let _guard = lock();
    let mut state = load(dir);
    let newer = match (state.last_seen_version.as_deref().and_then(parse_lenient), parse_lenient(current)) {
        (Some(seen), Some(cur)) => cur > seen,
        _ => true,
    };
    if newer {
        state.last_seen_version = Some(current.to_owned());
    }
    save(dir, &state)
}

fn set_enabled_in(dir: &Path, enabled: bool) -> Result<(), String> {
    let _guard = lock();
    let mut state = load(dir);
    state.whats_new_enabled = enabled;
    save(dir, &state)
}

fn require_dir() -> Result<PathBuf, String> {
    data_dir().ok_or_else(|| "no data directory".to_owned())
}

/// Run file work off the async workers. It is a few hundred bytes, but the
/// state lock is a std mutex and a slow disk is not the IPC thread's problem.
async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tokio::task::spawn_blocking(f).await.map_err(|e| format!("what's new task failed: {e}"))?
}

// ── IPC ──────────────────────────────────────────────────────────────────────

/// The notes to show after an update, or `null`.
///
/// # Errors
///
/// Never in practice; `Result` for the IPC convention.
#[tauri::command]
pub async fn whats_new_pending() -> Result<Option<WhatsNew>, String> {
    blocking(|| {
        let state = data_dir().map(|d| load(&d)).unwrap_or_default();
        Ok(pending(&state, current_version(), &changelog::parse(changelog::EMBEDDED)))
    })
    .await
}

/// The newest `limit` releases' notes, for "See release notes".
///
/// # Errors
///
/// Never in practice; `Result` for the IPC convention.
#[tauri::command]
pub async fn whats_new_list(limit: u32) -> Result<WhatsNew, String> {
    let limit = usize::try_from(limit).unwrap_or(MAX_LIST);
    blocking(move || Ok(list(current_version(), &changelog::parse(changelog::EMBEDDED), limit))).await
}

/// Mark this version's notes as seen.
///
/// # Errors
///
/// When the state file cannot be written.
#[tauri::command]
pub async fn whats_new_dismiss() -> Result<(), String> {
    blocking(|| dismiss_in(&require_dir()?, current_version())).await
}

/// Whether the post-update summary is shown at all.
///
/// # Errors
///
/// Never in practice; `Result` for the IPC convention.
#[tauri::command]
pub async fn whats_new_get_enabled() -> Result<bool, String> {
    blocking(|| Ok(data_dir().map(|d| load(&d)).unwrap_or_default().whats_new_enabled)).await
}

/// Turn the post-update summary on or off.
///
/// # Errors
///
/// When the state file cannot be written.
#[tauri::command]
pub async fn whats_new_set_enabled(enabled: bool) -> Result<(), String> {
    blocking(move || set_enabled_in(&require_dir()?, enabled)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::changelog::ReleaseSection;

    fn entry(v: &str) -> ReleaseEntry {
        ReleaseEntry {
            version: v.into(),
            date: Some("2026-01-01".into()),
            sections: vec![ReleaseSection { title: "Fixed".into(), items: vec![format!("in {v}")] }],
        }
    }

    fn history() -> Vec<ReleaseEntry> {
        ["0.1.13", "0.1.12", "0.1.11", "0.1.10", "0.1.9", "0.1.8", "0.1.7", "0.1.6", "0.1.5"]
            .into_iter()
            .map(entry)
            .collect()
    }

    fn seen(v: Option<&str>) -> State {
        State { last_seen_version: v.map(str::to_owned), whats_new_enabled: true }
    }

    fn versions(w: &WhatsNew) -> Vec<&str> {
        w.entries.iter().map(|e| e.version.as_str()).collect()
    }

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("astral-whats-new-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn pending_shows_versions_since_last_seen_newest_first() {
        let w = pending(&seen(Some("0.1.10")), "0.1.12", &history()).unwrap();
        assert_eq!(versions(&w), ["0.1.12", "0.1.11"]);
        assert_eq!(w.current_version, "0.1.12");
        assert_eq!(w.previous_version.as_deref(), Some("0.1.10"));
    }

    #[test]
    fn pending_is_capped_at_five() {
        let w = pending(&seen(Some("0.1.5")), "0.1.13", &history()).unwrap();
        assert_eq!(versions(&w), ["0.1.13", "0.1.12", "0.1.11", "0.1.10", "0.1.9"]);
    }

    #[test]
    fn nothing_is_pending_when_seen_disabled_or_downgraded() {
        assert!(pending(&seen(Some("0.1.12")), "0.1.12", &history()).is_none());
        assert!(pending(&seen(Some("0.1.13")), "0.1.12", &history()).is_none());
        let off = State { last_seen_version: Some("0.1.10".into()), whats_new_enabled: false };
        assert!(pending(&off, "0.1.12", &history()).is_none());
    }

    #[test]
    fn nothing_is_pending_when_the_changelog_has_no_notes_for_the_gap() {
        assert!(pending(&seen(Some("0.1.13")), "0.1.14", &history()).is_none());
    }

    #[test]
    fn an_untracked_upgrade_shows_what_came_after_the_last_untracked_version() {
        let w = pending(&seen(None), "0.1.12", &history()).unwrap();
        assert_eq!(versions(&w), ["0.1.12", "0.1.11"]);
        assert_eq!(w.previous_version, None);
    }

    #[test]
    fn list_ignores_state_and_takes_the_newest() {
        let w = list("0.1.13", &history(), 3);
        assert_eq!(versions(&w), ["0.1.13", "0.1.12", "0.1.11"]);
        assert!(list("0.1.13", &history(), 0).entries.is_empty());
    }

    #[test]
    fn wire_shape_is_camel_case() {
        let w = pending(&seen(Some("0.1.11")), "0.1.12", &history()).unwrap();
        let json = serde_json::to_value(&w).unwrap();
        assert_eq!(json["currentVersion"], "0.1.12");
        assert_eq!(json["previousVersion"], "0.1.11");
        assert_eq!(json["entries"][0]["version"], "0.1.12");
        assert_eq!(json["entries"][0]["date"], "2026-01-01");
        assert_eq!(json["entries"][0]["sections"][0]["title"], "Fixed");
        assert_eq!(json["entries"][0]["sections"][0]["items"][0], "in 0.1.12");
        let none = serde_json::to_value(pending(&seen(None), "0.1.12", &history()).unwrap()).unwrap();
        assert!(none["previousVersion"].is_null());
    }

    #[test]
    fn a_fresh_install_records_its_version_silently() {
        let dir = temp_dir("fresh");
        assert_eq!(prepare_in(&dir, "0.1.11").unwrap(), Startup::FreshInstall);
        let state = load(&dir);
        assert_eq!(state.last_seen_version.as_deref(), Some("0.1.11"));
        assert!(pending(&state, "0.1.11", &history()).is_none());
        // The next launch, and the next update, see a known file.
        assert_eq!(prepare_in(&dir, "0.1.11").unwrap(), Startup::Known);
        assert!(pending(&load(&dir), "0.1.12", &history()).is_some());
    }

    #[test]
    fn an_upgrade_from_a_build_without_the_file_is_detected_by_its_log() {
        let dir = temp_dir("upgrade");
        std::fs::write(dir.join("astral.log"), "previous run").unwrap();
        assert_eq!(prepare_in(&dir, "0.1.11").unwrap(), Startup::UpgradedFromUntracked);
        let w = pending(&load(&dir), "0.1.11", &history()).unwrap();
        assert_eq!(versions(&w), ["0.1.11"]);
    }

    #[test]
    fn dismiss_records_the_current_version_and_never_goes_back() {
        let dir = temp_dir("dismiss");
        std::fs::write(dir.join("astral.log"), "").unwrap();
        prepare_in(&dir, "0.1.12").unwrap();
        dismiss_in(&dir, "0.1.12").unwrap();
        assert_eq!(load(&dir).last_seen_version.as_deref(), Some("0.1.12"));
        assert!(pending(&load(&dir), "0.1.12", &history()).is_none());
        dismiss_in(&dir, "0.1.10").unwrap();
        assert_eq!(load(&dir).last_seen_version.as_deref(), Some("0.1.12"));
    }

    #[test]
    fn enabled_defaults_on_and_persists() {
        let dir = temp_dir("enabled");
        assert!(load(&dir).whats_new_enabled);
        set_enabled_in(&dir, false).unwrap();
        assert!(!load(&dir).whats_new_enabled);
        // Toggling does not touch what was seen.
        dismiss_in(&dir, "0.1.11").unwrap();
        set_enabled_in(&dir, true).unwrap();
        assert_eq!(load(&dir), State { last_seen_version: Some("0.1.11".into()), whats_new_enabled: true });
    }

    #[test]
    fn a_damaged_state_file_reads_as_defaults() {
        let dir = temp_dir("damaged");
        std::fs::write(dir.join(STATE_FILE), "{ not json").unwrap();
        assert_eq!(load(&dir), State::default());
        std::fs::write(dir.join(STATE_FILE), r#"{"whats_new_enabled": false}"#).unwrap();
        assert_eq!(load(&dir), State { last_seen_version: None, whats_new_enabled: false });
    }
}
