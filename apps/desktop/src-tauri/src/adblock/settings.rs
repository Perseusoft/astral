//! The ad blocker's persisted switches.
//!
//! One file, `<data>/astral/adblock-settings.json`, owned by Rust: agents open
//! tabs without going through the frontend, so the frontend cannot be the source
//! of truth.
//!
//! Every level is three-state ([`Level`]): inherit, on or off. The most specific
//! explicit level wins ([`Settings::effective`]). P1 has two levels, the site
//! and the global one; `windows` and `workspaces` are already in the file so
//! P3 can fill them without migrating anything.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};

use serde::{Deserialize, Serialize};

/// One level's answer: leave it to the next level, force on, force off.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Level {
    #[default]
    Inherit,
    On,
    Off,
}

impl Level {
    /// The wire word the frontend sends: `inherit`, `on` or `off`.
    pub fn parse(word: &str) -> Result<Self, String> {
        match word {
            "inherit" => Ok(Self::Inherit),
            "on" => Ok(Self::On),
            "off" => Ok(Self::Off),
            other => Err(format!("unknown ad blocker state {other:?}: expected inherit, on or off")),
        }
    }
}

/// Which level decided.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum SetBy {
    Site,
    Global,
}

/// The persisted switches. Unknown fields are ignored on read and every field
/// has a default, so an older or newer file always loads.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    /// Blocking is on by default (owner decision, #19).
    pub enabled: bool,
    /// Site exceptions by registrable domain, for every window and workspace.
    /// `Inherit` is never stored.
    pub sites: BTreeMap<String, Level>,
    /// Reserved for P3 (a window's own switch); written empty, read and kept.
    pub windows: BTreeMap<String, Level>,
    /// Reserved for the workspace level (after #187); same rule.
    pub workspaces: BTreeMap<String, Level>,
}

impl Default for Settings {
    fn default() -> Self {
        Self { enabled: true, sites: BTreeMap::new(), windows: BTreeMap::new(), workspaces: BTreeMap::new() }
    }
}

/// What a lookup resolved to.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Effective {
    pub enabled: bool,
    pub set_by: SetBy,
}

impl Settings {
    /// The state for a page on `site` (a registrable-domain key): the site's own
    /// level if it is explicit, else the global switch.
    #[must_use]
    pub fn effective(&self, site: Option<&str>) -> Effective {
        match site.and_then(|s| self.sites.get(s)).copied().unwrap_or_default() {
            Level::On => Effective { enabled: true, set_by: SetBy::Site },
            Level::Off => Effective { enabled: false, set_by: SetBy::Site },
            Level::Inherit => Effective { enabled: self.enabled, set_by: SetBy::Global },
        }
    }

    pub fn set_site(&mut self, site: &str, level: Level) {
        if level == Level::Inherit {
            self.sites.remove(site);
        } else {
            self.sites.insert(site.to_owned(), level);
        }
    }
}

/// The settings and the file they live in.
pub struct Store {
    path: Option<PathBuf>,
    settings: Mutex<Settings>,
}

impl Store {
    /// Open `path`: a missing or unreadable file means the defaults. `None` keeps
    /// the settings in memory only (no data directory).
    #[must_use]
    pub fn open(path: Option<PathBuf>) -> Self {
        let settings = path.as_deref().and_then(|p| std::fs::read_to_string(p).ok()).and_then(|raw| serde_json::from_str(&raw).ok()).unwrap_or_default();
        Self { path, settings: Mutex::new(settings) }
    }

    fn lock(&self) -> MutexGuard<'_, Settings> {
        self.settings.lock().unwrap_or_else(PoisonError::into_inner)
    }

    #[must_use]
    pub fn snapshot(&self) -> Settings {
        self.lock().clone()
    }

    /// Change the settings and write them out. The change is kept in memory even
    /// when the write fails, and the failure is returned.
    pub fn update(&self, change: impl FnOnce(&mut Settings)) -> Result<(), String> {
        let json = {
            let mut s = self.lock();
            change(&mut s);
            serde_json::to_string_pretty(&*s).map_err(|e| e.to_string())?
        };
        match &self.path {
            Some(path) => write_atomic(path, json.as_bytes()).map_err(|e| format!("could not save the ad blocker settings: {e}")),
            None => Ok(()),
        }
    }
}

/// Write `bytes` to `path` through a sibling temp file, so a crash leaves the old
/// file or the new one, never half of one.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, bytes)?;
    std::fs::rename(&tmp, path)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_file() -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("astral").join("adblock-settings.json");
        (dir, file)
    }

    #[test]
    fn blocking_is_on_by_default() {
        let s = Settings::default();
        assert_eq!(s.effective(None), Effective { enabled: true, set_by: SetBy::Global });
        assert_eq!(s.effective(Some("example.com")), Effective { enabled: true, set_by: SetBy::Global });
    }

    #[test]
    fn an_explicit_site_level_beats_the_global_switch_either_way() {
        let mut s = Settings { enabled: true, ..Settings::default() };
        s.set_site("example.com", Level::Off);
        assert_eq!(s.effective(Some("example.com")), Effective { enabled: false, set_by: SetBy::Site });
        assert_eq!(s.effective(Some("other.com")), Effective { enabled: true, set_by: SetBy::Global });

        s.enabled = false;
        s.set_site("example.com", Level::On);
        assert_eq!(s.effective(Some("example.com")), Effective { enabled: true, set_by: SetBy::Site });
        assert_eq!(s.effective(Some("other.com")), Effective { enabled: false, set_by: SetBy::Global });
    }

    #[test]
    fn inherit_removes_the_site_entry() {
        let mut s = Settings::default();
        s.set_site("example.com", Level::Off);
        s.set_site("example.com", Level::Inherit);
        assert!(s.sites.is_empty());
        assert_eq!(s.effective(Some("example.com")).set_by, SetBy::Global);
    }

    #[test]
    fn the_wire_words_parse_and_nothing_else_does() {
        assert_eq!(Level::parse("inherit"), Ok(Level::Inherit));
        assert_eq!(Level::parse("on"), Ok(Level::On));
        assert_eq!(Level::parse("off"), Ok(Level::Off));
        assert!(Level::parse("ON").is_err());
        assert!(Level::parse("").is_err());
    }

    #[test]
    fn settings_survive_reopening_the_store() {
        let (_dir, file) = temp_file();
        let store = Store::open(Some(file.clone()));
        store.update(|s| {
            s.enabled = false;
            s.set_site("example.com", Level::On);
        })
        .unwrap();
        drop(store);

        let reopened = Store::open(Some(file)).snapshot();
        assert!(!reopened.enabled);
        assert_eq!(reopened.sites.get("example.com"), Some(&Level::On));
    }

    #[test]
    fn a_missing_or_corrupt_file_means_the_defaults() {
        let (_dir, file) = temp_file();
        assert_eq!(Store::open(Some(file.clone())).snapshot(), Settings::default());
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(&file, "{ not json").unwrap();
        assert_eq!(Store::open(Some(file)).snapshot(), Settings::default());
    }

    #[test]
    fn window_and_workspace_slots_load_and_are_kept_without_a_migration() {
        let (_dir, file) = temp_file();
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(&file, r#"{"enabled":true,"sites":{},"windows":{"agent":"off"},"workspaces":{"w1":"on"},"somethingNew":1}"#).unwrap();
        let store = Store::open(Some(file.clone()));
        store.update(|s| s.set_site("a.com", Level::Off)).unwrap();
        let again = Store::open(Some(file)).snapshot();
        assert_eq!(again.windows.get("agent"), Some(&Level::Off));
        assert_eq!(again.workspaces.get("w1"), Some(&Level::On));
    }

    #[test]
    fn a_failed_write_is_reported_and_the_change_stays_in_memory() {
        let dir = tempfile::tempdir().unwrap();
        // The parent "directory" is a file, so the write cannot succeed.
        let blocker = dir.path().join("blocker");
        std::fs::write(&blocker, "x").unwrap();
        let store = Store::open(Some(blocker.join("settings.json")));
        assert!(store.update(|s| s.enabled = false).is_err());
        assert!(!store.snapshot().enabled);
    }
}
