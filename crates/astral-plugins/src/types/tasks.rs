//! `tasks` — sketch (`Astral_Plugins.md` §6.4). State `uadp:task_summary`
//! (`due_today`, `overdue`, `inbox`), event `tasks_changed`.

use super::{ActionSpec, Method, PluginType, Profile};

const fn a(name: &'static str, method: Method, path: &'static str, scope: &'static str, confirm: bool) -> ActionSpec {
    ActionSpec { name, method, path, scope, confirm }
}

/// The `tasks` profile.
pub static PROFILE: Profile = Profile {
    plugin_type: PluginType::Tasks,
    category: Some("uadp:productivity"),
    required: &[a("tasks.list", Method::Get, "/uadp/v1/tasks", "tasks:read", false)],
    optional: &[
        a("projects.list", Method::Get, "/uadp/v1/projects", "tasks:read", false),
        a("tasks.create", Method::Post, "/uadp/v1/tasks", "tasks:write", true),
        a("tasks.update", Method::Post, "/uadp/v1/tasks/:id", "tasks:write", true),
        a("tasks.complete", Method::Post, "/uadp/v1/tasks/:id/complete", "tasks:write", true),
        a("open", Method::Get, "/uadp/v1/open", "tasks:read", false),
    ],
    state_event: Some("tasks_changed"),
    state_type: Some("uadp:task_summary"),
    read_scope: Some("tasks:read"),
    default_scopes: &["tasks:read"],
    required_verbs: &[],
    optional_verbs: &[],
};
