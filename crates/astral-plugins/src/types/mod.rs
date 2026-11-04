//! Plugin types and their profiles (`Astral_Plugins.md` §6).
//!
//! A type is a **profile**: which actions are required and optional, where
//! each one lives, which scope it needs, whether it writes something the user
//! must confirm, which SSE event carries the canonical state, and which scopes
//! are ticked by default when pairing. A type this build does not know is
//! [`PluginType::Generic`]: the manifest alone decides.

pub mod generic;
pub mod messaging;
pub mod music;
pub mod notes;
pub mod tasks;
pub mod video;

use serde::{Deserialize, Serialize};

/// `plugin.type`. Unknown strings deserialize to [`PluginType::Generic`]; the
/// declared string is kept separately by the manifest.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PluginType {
    /// An audio player.
    Music,
    /// A video player.
    Video,
    /// A task manager.
    Tasks,
    /// Notes / documents.
    Notes,
    /// Chat / messaging.
    Messaging,
    /// Anything else: the manifest decides.
    Generic,
}

impl PluginType {
    /// Parse a declared type; anything unknown is `Generic` (§1.1).
    #[must_use]
    pub fn parse(raw: &str) -> Self {
        match raw {
            "music" => Self::Music,
            "video" => Self::Video,
            "tasks" => Self::Tasks,
            "notes" => Self::Notes,
            "messaging" => Self::Messaging,
            _ => Self::Generic,
        }
    }

    /// Whether `raw` names a type this build has a profile for.
    #[must_use]
    pub fn is_known(raw: &str) -> bool {
        matches!(raw, "music" | "video" | "tasks" | "notes" | "messaging" | "generic")
    }

    /// The wire name.
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Music => "music",
            Self::Video => "video",
            Self::Tasks => "tasks",
            Self::Notes => "notes",
            Self::Messaging => "messaging",
            Self::Generic => "generic",
        }
    }

    /// This type's profile.
    #[must_use]
    pub fn profile(self) -> &'static Profile {
        match self {
            Self::Music => &music::PROFILE,
            Self::Video => &video::PROFILE,
            Self::Tasks => &tasks::PROFILE,
            Self::Notes => &notes::PROFILE,
            Self::Messaging => &messaging::PROFILE,
            Self::Generic => &generic::PROFILE,
        }
    }
}

impl<'de> Deserialize<'de> for PluginType {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        Ok(Self::parse(&String::deserialize(d)?))
    }
}

/// HTTP method of an action. Only these two exist in `astral-plugin/1`
/// (`DELETE` is used for unpairing only, never for an action).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum Method {
    /// A read.
    Get,
    /// A mutation.
    Post,
}

impl Method {
    /// Parse a manifest `method`, case-insensitively.
    #[must_use]
    pub fn parse(raw: &str) -> Option<Self> {
        if raw.eq_ignore_ascii_case("GET") {
            Some(Self::Get)
        } else if raw.eq_ignore_ascii_case("POST") {
            Some(Self::Post)
        } else {
            None
        }
    }

    /// The wire name.
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Get => "GET",
            Self::Post => "POST",
        }
    }
}

/// One action of a profile.
#[derive(Debug, Clone, Copy)]
pub struct ActionSpec {
    /// Action name as it appears in `actions[]`.
    pub name: &'static str,
    /// Canonical method.
    pub method: Method,
    /// Canonical path. `:name` segments are filled from params.
    pub path: &'static str,
    /// Scope Astral requires before calling it.
    pub scope: &'static str,
    /// Whether the UI/agent must confirm before calling it (persistent
    /// writes, §4.2 / §8.1).
    pub confirm: bool,
}

/// The scopes whose actions always need the user's confirmation (§4.2).
pub const CONFIRM_SCOPES: &[&str] = &["library:write", "tasks:write", "notes:write", "message:send"];

/// A type profile.
#[derive(Debug)]
pub struct Profile {
    /// The type.
    pub plugin_type: PluginType,
    /// The UADP category the type maps to (`None` for generic: any).
    pub category: Option<&'static str>,
    /// Without these the plugin is downgraded to `generic`.
    pub required: &'static [ActionSpec],
    /// Offered by the UI/agent only when declared.
    pub optional: &'static [ActionSpec],
    /// The SSE event carrying the canonical state, if the type has one.
    pub state_event: Option<&'static str>,
    /// The `uadp_type` of the canonical state.
    pub state_type: Option<&'static str>,
    /// The scope needed to read state and open the stream.
    pub read_scope: Option<&'static str>,
    /// Ticked by default when pairing (§6.1).
    pub default_scopes: &'static [&'static str],
    /// `playback.control` verbs that are required (music/video).
    pub required_verbs: &'static [&'static str],
    /// `playback.control` verbs that are optional (music/video).
    pub optional_verbs: &'static [&'static str],
}

impl Profile {
    /// The spec of a profile action, required or optional.
    #[must_use]
    pub fn action(&self, name: &str) -> Option<&'static ActionSpec> {
        self.required.iter().chain(self.optional).find(|a| a.name == name)
    }

    /// Every action of the profile.
    pub fn actions(&self) -> impl Iterator<Item = &'static ActionSpec> {
        self.required.iter().chain(self.optional)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unknown_types_are_generic() {
        let t: PluginType = serde_json::from_str("\"spaceship\"").unwrap();
        assert_eq!(t, PluginType::Generic);
        assert!(!PluginType::is_known("spaceship"));
        let m: PluginType = serde_json::from_str("\"music\"").unwrap();
        assert_eq!(m, PluginType::Music);
    }

    #[test]
    fn every_profile_path_is_a_valid_endpoint_under_the_plugin_root() {
        for t in [
            PluginType::Music,
            PluginType::Video,
            PluginType::Tasks,
            PluginType::Notes,
            PluginType::Messaging,
            PluginType::Generic,
        ] {
            let p = t.profile();
            assert_eq!(p.plugin_type, t);
            for a in p.actions() {
                assert!(a.path.starts_with("/uadp/v1/"), "{}", a.name);
                uadp_client::EndpointPath::parse(a.path).unwrap();
                assert_eq!(a.confirm, CONFIRM_SCOPES.contains(&a.scope), "{}", a.name);
            }
            for s in p.default_scopes {
                assert!(!CONFIRM_SCOPES.contains(s), "{s} must not be ticked by default");
            }
        }
    }
}
