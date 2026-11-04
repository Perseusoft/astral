//! `generic` — the floor (`Astral_Plugins.md` §6.7). No state, no pill. Every
//! action comes from the manifest, each endpoint naming its action with an
//! explicit `action` field; every `POST` is confirmed.

use super::{PluginType, Profile};

/// The `generic` profile: empty on purpose.
pub static PROFILE: Profile = Profile {
    plugin_type: PluginType::Generic,
    category: None,
    required: &[],
    optional: &[],
    state_event: None,
    state_type: None,
    read_scope: None,
    default_scopes: &[],
    required_verbs: &[],
    optional_verbs: &[],
};
