//! `music` — the complete profile (`Astral_Plugins.md` §6.2; routes closed by
//! SDK §7.0, clarification C10).

use super::{ActionSpec, Method, PluginType, Profile};
use serde::{Deserialize, Serialize};

const fn a(name: &'static str, method: Method, path: &'static str, scope: &'static str, confirm: bool) -> ActionSpec {
    ActionSpec { name, method, path, scope, confirm }
}

/// The `music` profile.
pub static PROFILE: Profile = Profile {
    plugin_type: PluginType::Music,
    category: Some("uadp:streaming"),
    required: &[
        a("playback.state", Method::Get, "/uadp/v1/playback", "player:read", false),
        a("playback.control", Method::Post, "/uadp/v1/playback/control", "player:control", false),
    ],
    optional: &[
        a("queue.list", Method::Get, "/uadp/v1/queue", "player:read", false),
        a("queue.add", Method::Post, "/uadp/v1/queue", "queue:write", false),
        a("queue.play", Method::Post, "/uadp/v1/queue/play", "player:control", false),
        a("library.list", Method::Get, "/uadp/v1/library/tracks", "library:read", false),
        a("playlist.list", Method::Get, "/uadp/v1/playlists", "library:read", false),
        a("playlist.get", Method::Get, "/uadp/v1/playlists/:id", "library:read", false),
        a("search.catalog", Method::Get, "/uadp/v1/search", "library:read", false),
        a("playlist.create", Method::Post, "/uadp/v1/playlists", "library:write", true),
        a("playlist.add", Method::Post, "/uadp/v1/playlists/:id/items", "library:write", true),
        a("open", Method::Get, "/uadp/v1/open", "player:read", false),
    ],
    state_event: Some("playback_state"),
    state_type: Some("uadp:playback_state"),
    read_scope: Some("player:read"),
    default_scopes: &["player:read", "player:control", "queue:write", "library:read"],
    required_verbs: &["play", "pause", "toggle", "next", "previous"],
    optional_verbs: &["seek", "volume", "shuffle", "repeat"],
};

/// What a player can do, as it reports it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
#[allow(clippy::struct_excessive_bools)] // the wire shape
pub struct Capabilities {
    pub seek: bool,
    pub volume: bool,
    pub shuffle: bool,
    pub repeat: bool,
    pub previous: bool,
}

/// `creator` of a media item.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Creator {
    pub name: String,
}

/// The embedded `uadp:media_item`, with only the fields Astral reads typed;
/// the rest survives in `ext`.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct MediaItem {
    pub id: String,
    #[serde(rename = "type")]
    pub item_type: String,
    pub title: String,
    pub creator: Option<Creator>,
    pub duration_s: Option<f64>,
    pub thumbnail_url: Option<String>,
}

/// `uadp:playback_state`. Tolerant: every field defaults, unknown ones are
/// ignored (§5.4).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct PlaybackState {
    pub uadp_type: String,
    pub id: String,
    pub ts: i64,
    pub label: String,
    pub item_id: Option<String>,
    pub position_s: Option<f64>,
    pub playing: bool,
    pub item: Option<MediaItem>,
    pub capabilities: Capabilities,
    pub volume: Option<f64>,
}

impl PlaybackState {
    /// Read a state value the plugin sent. `None` when it is not one.
    #[must_use]
    pub fn from_value(v: &serde_json::Value) -> Option<Self> {
        serde_json::from_value(v.clone()).ok()
    }

    /// Duration of the current item, when known and sane.
    #[must_use]
    pub fn duration_s(&self) -> Option<f64> {
        self.item
            .as_ref()
            .and_then(|i| i.duration_s)
            .filter(|d| d.is_finite() && *d >= 0.0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_sdk_example_state_parses_and_unknown_fields_are_ignored() {
        let v = serde_json::json!({ "uadp_type": "uadp:playback_state", "uadp_version": "1.0", "id": "myplayer:playback",
          "ts": 1_762_250_123, "label": "Flowers — Miley Cyrus", "item_id": "trk_8812", "position_s": 42.3, "playing": true,
          "item": { "uadp_type": "uadp:media_item", "id": "trk_8812", "type": "track", "title": "Flowers",
                    "creator": { "name": "Miley Cyrus" }, "duration_s": 200, "ext": { "x": 1 } },
          "capabilities": { "seek": true, "volume": true, "shuffle": false, "repeat": false, "previous": true },
          "volume": 0.8, "shuffle": false, "repeat": "off", "something_new": [1, 2] });
        let s = PlaybackState::from_value(&v).unwrap();
        assert!(s.playing);
        assert_eq!(s.duration_s(), Some(200.0));
        assert_eq!(s.item.unwrap().creator.unwrap().name, "Miley Cyrus");
        assert!(s.capabilities.seek);
    }

    #[test]
    fn nothing_playing_is_a_valid_state() {
        let s = PlaybackState::from_value(&serde_json::json!({ "playing": false, "item": null })).unwrap();
        assert!(s.item.is_none());
        assert_eq!(s.duration_s(), None);
    }
}
