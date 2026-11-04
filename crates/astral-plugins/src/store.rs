//! Non-secret pairing records: `<data_dir>/astral/plugins/paired.json`
//! (`0600`, directory `0700`, written atomically).
//!
//! What a pairing decided, minus the token (which is in the keychain): the
//! scopes Astral was granted and will enforce, the `exe` that was verified
//! with the manifest at pairing time (the only path `plugin_launch` will run),
//! the type and instance it was paired as, and per-plugin options.

use crate::{valid_plugin_id, PluginError};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::io::Write;
use std::path::{Path, PathBuf};

/// One paired plugin.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub struct PairedRecord {
    /// Plugin id.
    pub id: String,
    /// Display name at pairing time.
    #[serde(default)]
    pub name: String,
    /// The `plugin.type` it was paired as (a change asks for re-pairing).
    pub plugin_type: String,
    /// `plugin_instance_id` returned by the plugin.
    #[serde(default)]
    pub instance_id: Option<String>,
    /// The scopes Astral may use (granted ∩ approved).
    pub scopes: Vec<String>,
    /// Epoch seconds.
    pub paired_at: i64,
    /// Verified executable, for launching.
    #[serde(default)]
    pub exe: Option<String>,
    /// Per-plugin options (`pauseAstralVideo`, …).
    #[serde(default)]
    pub options: BTreeMap<String, Value>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct File {
    version: u32,
    #[serde(default)]
    plugins: BTreeMap<String, PairedRecord>,
}

/// The records file.
#[derive(Debug, Clone)]
pub struct PairedStore {
    path: PathBuf,
}

impl PairedStore {
    /// A store at `path`.
    #[must_use]
    pub fn new(path: PathBuf) -> Self {
        Self { path }
    }

    /// The file.
    #[must_use]
    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Every record. A missing or unreadable file is empty (and logged): a
    /// corrupt file must not stop Astral from starting.
    #[must_use]
    pub fn load(&self) -> BTreeMap<String, PairedRecord> {
        let Ok(bytes) = std::fs::read(&self.path) else { return BTreeMap::new() };
        match serde_json::from_slice::<File>(&bytes) {
            Ok(f) => f.plugins.into_iter().filter(|(k, v)| valid_plugin_id(k) && &v.id == k).collect(),
            Err(e) => {
                tracing::warn!(error = %e, "plugins: paired.json is unreadable; treating as empty");
                BTreeMap::new()
            }
        }
    }

    /// Replace every record.
    ///
    /// # Errors
    ///
    /// [`PluginError::Storage`] when the file cannot be written.
    pub fn save(&self, records: &BTreeMap<String, PairedRecord>) -> Result<(), PluginError> {
        let io = |e: std::io::Error| PluginError::Storage(e.to_string());
        let dir = self.path.parent().ok_or_else(|| PluginError::Storage("no parent directory".into()))?;
        create_private_dir(dir).map_err(io)?;
        let body = serde_json::to_vec_pretty(&File { version: 1, plugins: records.clone() })
            .map_err(|e| PluginError::Storage(e.to_string()))?;
        let tmp = dir.join(".paired.json.tmp");
        {
            let mut opts = std::fs::OpenOptions::new();
            opts.write(true).create(true).truncate(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                opts.mode(0o600);
            }
            let mut f = opts.open(&tmp).map_err(io)?;
            f.write_all(&body).map_err(io)?;
            f.sync_all().map_err(io)?;
        }
        std::fs::rename(&tmp, &self.path).map_err(io)
    }
}

/// `create_dir_all`, `0700` on Unix.
fn create_private_dir(dir: &Path) -> std::io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        std::fs::DirBuilder::new().recursive(true).mode(0o700).create(dir)
    }
    #[cfg(not(unix))]
    {
        std::fs::create_dir_all(dir)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips_privately_and_drops_mismatched_keys() {
        let dir = tempfile::tempdir().unwrap();
        let store = PairedStore::new(dir.path().join("plugins").join("paired.json"));
        assert!(store.load().is_empty());
        let mut m = BTreeMap::new();
        let rec = PairedRecord {
            id: "homefi".into(),
            name: "HomeFi".into(),
            plugin_type: "music".into(),
            instance_id: Some("i".into()),
            scopes: vec!["player:read".into()],
            paired_at: 5,
            exe: None,
            options: BTreeMap::new(),
        };
        m.insert("homefi".to_owned(), rec.clone());
        m.insert("other".to_owned(), rec.clone()); // key ≠ id
        store.save(&m).unwrap();
        let back = store.load();
        assert_eq!(back.len(), 1);
        assert_eq!(back["homefi"], rec);
        let text = std::fs::read_to_string(store.path()).unwrap();
        assert!(!text.contains("token"));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(store.path()).unwrap().permissions().mode() & 0o777, 0o600);
        }
    }
}
