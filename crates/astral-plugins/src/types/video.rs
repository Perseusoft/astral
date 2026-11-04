//! `video` — sketch (`Astral_Plugins.md` §6.3). Same state as `music`
//! (`uadp:playback_state`, see [`super::music::PlaybackState`]), no queue.

use super::{ActionSpec, Method, PluginType, Profile};

const fn a(name: &'static str, method: Method, path: &'static str, scope: &'static str) -> ActionSpec {
    ActionSpec { name, method, path, scope, confirm: false }
}

/// The `video` profile.
pub static PROFILE: Profile = Profile {
    plugin_type: PluginType::Video,
    category: Some("uadp:streaming"),
    required: &[
        a("playback.state", Method::Get, "/uadp/v1/playback", "player:read"),
        a("playback.control", Method::Post, "/uadp/v1/playback/control", "player:control"),
    ],
    optional: &[
        a("library.list", Method::Get, "/uadp/v1/library", "library:read"),
        a("search.catalog", Method::Get, "/uadp/v1/search", "library:read"),
        a("open", Method::Get, "/uadp/v1/open", "player:read"),
    ],
    state_event: Some("playback_state"),
    state_type: Some("uadp:playback_state"),
    read_scope: Some("player:read"),
    default_scopes: &["player:read", "player:control", "library:read"],
    required_verbs: &["play", "pause", "toggle"],
    optional_verbs: &["next", "previous", "seek", "volume"],
};
