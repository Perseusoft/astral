//! `messaging` — sketch (`Astral_Plugins.md` §6.6). State
//! `uadp:inbox_summary`, event `inbox_changed`. Every `message.send` is
//! confirmed with the final text.

use super::{ActionSpec, Method, PluginType, Profile};

const fn a(name: &'static str, method: Method, path: &'static str, scope: &'static str, confirm: bool) -> ActionSpec {
    ActionSpec { name, method, path, scope, confirm }
}

/// The `messaging` profile.
pub static PROFILE: Profile = Profile {
    plugin_type: PluginType::Messaging,
    category: Some("uadp:messaging"),
    required: &[
        a("inbox.list", Method::Get, "/uadp/v1/inbox", "inbox:read", false),
        a("conversation.get", Method::Get, "/uadp/v1/conversations/:id", "inbox:read", false),
    ],
    optional: &[
        a("message.send", Method::Post, "/uadp/v1/messages", "message:send", true),
        a("message.search", Method::Get, "/uadp/v1/search", "inbox:read", false),
        a("presence.get", Method::Get, "/uadp/v1/presence", "inbox:read", false),
        a("open", Method::Get, "/uadp/v1/open", "inbox:read", false),
    ],
    state_event: Some("inbox_changed"),
    state_type: Some("uadp:inbox_summary"),
    read_scope: Some("inbox:read"),
    default_scopes: &["inbox:read"],
    required_verbs: &[],
    optional_verbs: &[],
};
