//! `notes` — sketch (`Astral_Plugins.md` §6.5). State `uadp:note_summary`
//! (`count`, `recent[]`), event `notes_changed`. A note body is the largest
//! injection channel of any type: it only reaches a model through
//! [`crate::untrusted::wrap`].

use super::{ActionSpec, Method, PluginType, Profile};

const fn a(name: &'static str, method: Method, path: &'static str, scope: &'static str, confirm: bool) -> ActionSpec {
    ActionSpec { name, method, path, scope, confirm }
}

/// The `notes` profile.
pub static PROFILE: Profile = Profile {
    plugin_type: PluginType::Notes,
    category: Some("uadp:productivity"),
    required: &[
        a("notes.list", Method::Get, "/uadp/v1/notes", "notes:read", false),
        a("notes.get", Method::Get, "/uadp/v1/notes/:id", "notes:read", false),
    ],
    optional: &[
        a("notes.search", Method::Get, "/uadp/v1/search", "notes:read", false),
        a("notes.create", Method::Post, "/uadp/v1/notes", "notes:write", true),
        a("notes.append", Method::Post, "/uadp/v1/notes/:id/append", "notes:write", true),
        a("open", Method::Get, "/uadp/v1/open", "notes:read", false),
    ],
    state_event: Some("notes_changed"),
    state_type: Some("uadp:note_summary"),
    read_scope: Some("notes:read"),
    default_scopes: &["notes:read"],
    required_verbs: &[],
    optional_verbs: &[],
};
