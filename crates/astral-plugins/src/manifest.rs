//! The plugin manifest: `GET /.well-known/uadp.json` (SDK §4).
//!
//! A plugin manifest is a UADP manifest in its *service* shape
//! (`UADP_Architecture.md` §5.1: `service_id`, string `actions[]`, separate
//! `endpoints[]`) plus the `plugin` block. `uadp_client::Manifest` models the
//! older *registry* shape (`domain`, `native_uadp`, `actions` as objects) and
//! cannot read it, so this type is its own — but every piece the two share is
//! reused rather than copied: [`EndpointPath`] (what a declared path may be),
//! [`uadp_client::resolve`] (how a URL is built from one, origin-checked) and
//! [`AiHints`].
//!
//! Everything here arrived from a process we do not trust yet, so the
//! document is validated where it is read: a manifest that breaks a rule does
//! not half-load.

use crate::types::{ActionSpec, Method, PluginType, CONFIRM_SCOPES};
use crate::{valid_plugin_id, PluginError, PROTOCOL_MAJOR};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use uadp_client::manifest::AiHints;
use uadp_client::EndpointPath;

/// The prefix every plugin route lives under (SDK §2).
pub const ROUTE_PREFIX: &str = "/uadp/v1/";
/// The only pairing endpoint (SDK §5).
pub const PAIR_ENDPOINT: &str = "/uadp/v1/pair";
/// The canonical state endpoint (SDK §6.1).
pub const STATE_ENDPOINT: &str = "/uadp/v1/state";
/// The canonical events endpoint (SDK §6.2).
pub const EVENTS_ENDPOINT: &str = "/uadp/v1/events";
/// Where the manifest is.
pub const MANIFEST_PATH: &str = "/.well-known/uadp.json";

const MAX_ACTIONS: usize = 256;
const MAX_ENDPOINTS: usize = 256;
const MAX_SCOPES: usize = 64;
const MAX_NAME: usize = 128;

/// One `endpoints[]` entry.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EndpointDef {
    /// Absolute path under `/uadp/v1/`; `:name` segments are parameters.
    pub path: EndpointPath,
    /// `GET` or `POST` (anything else is kept but never called).
    pub method: String,
    /// Scope the plugin checks for this route.
    #[serde(default)]
    pub scope: Option<String>,
    /// The action this endpoint implements. Optional for an action of the
    /// type's profile (matched by method + path); required for anything else,
    /// including every `generic` action (SDK §4.3).
    #[serde(default)]
    pub action: Option<String>,
    /// For the agent and the generated form.
    #[serde(default)]
    pub description: Option<String>,
    /// `{ name: "type" }` — becomes a form / tool schema.
    #[serde(default)]
    pub body_params: Option<Map<String, Value>>,
    /// Query parameters, same shape.
    #[serde(default)]
    pub query_params: Option<Map<String, Value>>,
    /// Hidden from the UI and the agent (SDK §8).
    #[serde(default)]
    pub deprecated: bool,
}

/// `auth`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuthBlock {
    /// Must be `astral_plugin_token`.
    #[serde(rename = "type")]
    pub auth_type: String,
    /// Must be absent or `/uadp/v1/pair`.
    #[serde(default)]
    pub pair_endpoint: Option<String>,
    /// Every scope the plugin offers.
    #[serde(default)]
    pub scopes: Vec<String>,
}

/// One `realtime[]` entry.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RealtimeDef {
    /// Only `sse` is used.
    pub transport: String,
    /// The stream path.
    pub endpoint: EndpointPath,
    /// Declared event names.
    #[serde(default)]
    pub event_types: Vec<String>,
    /// Informative (`on_pair`).
    #[serde(default)]
    pub trigger: Option<String>,
}

/// `pagination`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Pagination {
    /// `cursor`.
    #[serde(default)]
    pub strategy: Option<String>,
    /// Default page size.
    #[serde(default)]
    pub default_page_size: Option<u32>,
    /// Hard cap on `limit`.
    #[serde(default)]
    pub max_page_size: Option<u32>,
}

/// `versioning`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Versioning {
    /// Bumped when `ai_hints` changes.
    #[serde(default)]
    pub hints_version: Option<String>,
    /// Informative.
    #[serde(default)]
    pub last_updated: Option<i64>,
}

/// The `plugin` block.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PluginBlock {
    /// `astral-plugin/<major>`.
    pub protocol: String,
    /// The declared type, verbatim (unknown types are kept, and treated as
    /// `generic`).
    #[serde(rename = "type")]
    pub plugin_type: String,
    /// Informative.
    #[serde(default)]
    pub min_astral_version: Option<String>,
    /// Per-installation id.
    #[serde(default)]
    pub instance_id: Option<String>,
}

/// A validated plugin manifest.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PluginManifest {
    /// Equals the registry `id`.
    pub service_id: String,
    /// Display name.
    pub service_name: String,
    /// UADP version.
    pub uadp_version: String,
    /// UADP category.
    pub category: String,
    /// `/uadp/v1`.
    pub base_url: EndpointPath,
    /// Declared schema types.
    #[serde(default)]
    pub schema_types: Vec<String>,
    /// Declared action names.
    pub actions: Vec<String>,
    /// Routes.
    pub endpoints: Vec<EndpointDef>,
    /// Pairing.
    pub auth: AuthBlock,
    /// Streams.
    #[serde(default)]
    pub realtime: Vec<RealtimeDef>,
    /// Paging.
    #[serde(default)]
    pub pagination: Option<Pagination>,
    /// Search block, kept opaque.
    #[serde(default)]
    pub search: Option<Value>,
    /// The plugin block.
    pub plugin: PluginBlock,
    /// For the agent. Untrusted: only reaches a model wrapped.
    #[serde(default)]
    pub ai_hints: AiHints,
    /// `standard` / `elevated`.
    #[serde(default)]
    pub security_tier: Option<String>,
    /// Cache key for hints.
    #[serde(default)]
    pub versioning: Option<Versioning>,
}

/// An action resolved to the request that implements it.
#[derive(Debug, Clone, PartialEq)]
pub struct ResolvedAction {
    /// The action name.
    pub name: String,
    /// Method.
    pub method: Method,
    /// Path template (`:name` segments to fill).
    pub path: String,
    /// Every scope Astral requires before calling it: the profile's and the
    /// endpoint's (both are enforced; normally they are the same).
    pub scopes: Vec<String>,
    /// Whether the user must confirm it.
    pub confirm: bool,
    /// Hidden from UI and agent.
    pub deprecated: bool,
    /// The endpoint's `body_params`, for forms and validation.
    pub body_params: Option<Map<String, Value>>,
    /// The endpoint's description.
    pub description: Option<String>,
}

/// Parse `astral-plugin/<major>`.
fn protocol_major(raw: &str) -> Option<u32> {
    raw.strip_prefix("astral-plugin/")?.parse().ok()
}

fn valid_scope(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 64
        && s.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, ':' | '_' | '-' | '.'))
}

fn valid_action_name(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= MAX_NAME
        && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

impl PluginManifest {
    /// Parse and validate a manifest fetched for registry entry `id`
    /// declaring `registry_type`.
    ///
    /// # Errors
    ///
    /// [`PluginError::UnsupportedProtocol`] for a major this build does not
    /// speak; [`PluginError::Contract`] for anything else that breaks the SDK.
    pub fn parse(bytes: &[u8], id: &str, registry_type: &str) -> Result<Self, PluginError> {
        let m: Self = serde_json::from_slice(bytes)
            .map_err(|e| PluginError::Contract(format!("{id}: manifest does not parse: {e}")))?;
        m.validate(id, registry_type)?;
        Ok(m)
    }

    fn validate(&self, id: &str, registry_type: &str) -> Result<(), PluginError> {
        let bad = |what: String| Err(PluginError::Contract(format!("{id}: manifest {what}")));

        if !valid_plugin_id(&self.service_id) || self.service_id != id {
            return bad(format!("service_id {:?} does not match the registry id", self.service_id));
        }
        match protocol_major(&self.plugin.protocol) {
            None => return bad(format!("plugin.protocol {:?} is not astral-plugin/<n>", self.plugin.protocol)),
            Some(PROTOCOL_MAJOR) => {}
            Some(_) => {
                return Err(PluginError::UnsupportedProtocol {
                    plugin: id.to_owned(),
                    protocol: self.plugin.protocol.clone(),
                })
            }
        }
        if self.plugin.plugin_type.is_empty() || self.plugin.plugin_type.len() > 32 {
            return bad("plugin.type is missing".into());
        }
        if self.plugin.plugin_type != registry_type {
            return bad(format!(
                "plugin.type {:?} differs from the registry's {registry_type:?}",
                self.plugin.plugin_type
            ));
        }
        if self.service_name.trim().is_empty() || self.service_name.len() > MAX_NAME {
            return bad("service_name is missing or too long".into());
        }
        if self.auth.auth_type != "astral_plugin_token" {
            return bad(format!("auth.type {:?} is not astral_plugin_token", self.auth.auth_type));
        }
        if self.auth.pair_endpoint.as_deref().is_some_and(|p| p != PAIR_ENDPOINT) {
            return bad(format!("auth.pair_endpoint must be {PAIR_ENDPOINT}"));
        }
        if self.auth.scopes.len() > MAX_SCOPES || !self.auth.scopes.iter().all(|s| valid_scope(s)) {
            return bad("auth.scopes holds an invalid scope".into());
        }
        if self.actions.len() > MAX_ACTIONS || !self.actions.iter().all(|a| valid_action_name(a)) {
            return bad("actions[] holds an invalid action name".into());
        }
        if self.endpoints.len() > MAX_ENDPOINTS {
            return bad("declares too many endpoints".into());
        }
        for e in &self.endpoints {
            if !e.path.as_str().starts_with(ROUTE_PREFIX) {
                return bad(format!("endpoint {} is not under {ROUTE_PREFIX}", e.path));
            }
            if e.scope.as_deref().is_some_and(|s| !valid_scope(s)) {
                return bad(format!("endpoint {} has an invalid scope", e.path));
            }
            if e.action.as_deref().is_some_and(|a| !valid_action_name(a)) {
                return bad(format!("endpoint {} names an invalid action", e.path));
            }
        }
        for r in &self.realtime {
            if !r.endpoint.as_str().starts_with(ROUTE_PREFIX) {
                return bad(format!("realtime endpoint {} is not under {ROUTE_PREFIX}", r.endpoint));
            }
        }
        Ok(())
    }

    /// The declared type, parsed (unknown → generic).
    #[must_use]
    pub fn declared_type(&self) -> PluginType {
        PluginType::parse(&self.plugin.plugin_type)
    }

    /// Whether `action` is listed in `actions[]`.
    #[must_use]
    pub fn declares(&self, action: &str) -> bool {
        self.actions.iter().any(|a| a == action)
    }

    /// The SSE stream, if the plugin declares one.
    #[must_use]
    pub fn sse(&self) -> Option<&RealtimeDef> {
        self.realtime.iter().find(|r| r.transport == "sse")
    }

    /// Whether the plugin offers `scope`.
    #[must_use]
    pub fn offers(&self, scope: &str) -> bool {
        self.auth.scopes.iter().any(|s| s == scope)
    }

    /// The endpoint implementing a profile action, matched by method + path.
    fn profile_endpoint(&self, spec: &ActionSpec) -> Option<&EndpointDef> {
        self.endpoints.iter().find(|e| {
            e.action.is_none() && Method::parse(&e.method) == Some(spec.method) && e.path.as_str() == spec.path
        })
    }

    /// Resolve a declared action to its request.
    ///
    /// An endpoint naming the action explicitly wins; otherwise the declared
    /// type's profile says where it lives and the manifest must declare that
    /// route. `None` when the action is not declared or nothing implements it.
    #[must_use]
    pub fn resolve(&self, action: &str) -> Option<ResolvedAction> {
        if !self.declares(action) {
            return None;
        }
        let spec = self.declared_type().profile().action(action);
        let explicit = self
            .endpoints
            .iter()
            .find(|e| e.action.as_deref() == Some(action))
            .and_then(|e| Method::parse(&e.method).map(|m| (e, m)));
        let (endpoint, method) = if let Some(found) = explicit {
            found
        } else {
            let spec = spec?;
            (self.profile_endpoint(spec)?, spec.method)
        };

        let mut scopes: Vec<String> = Vec::new();
        if let Some(spec) = spec {
            scopes.push(spec.scope.to_owned());
        }
        if let Some(s) = &endpoint.scope {
            if !scopes.contains(s) {
                scopes.push(s.clone());
            }
        }
        let confirm = spec.is_some_and(|s| s.confirm)
            || scopes.iter().any(|s| CONFIRM_SCOPES.contains(&s.as_str()))
            || (spec.is_none() && method == Method::Post);

        Some(ResolvedAction {
            name: action.to_owned(),
            method,
            path: endpoint.path.as_str().to_owned(),
            scopes,
            confirm,
            deprecated: endpoint.deprecated,
            body_params: endpoint.body_params.clone(),
            description: endpoint.description.clone(),
        })
    }

    /// The `playback.control` verbs the manifest declares, read from the
    /// control endpoint's `body_params.action` (`"play|pause|…"`). `None`
    /// when it does not enumerate them.
    #[must_use]
    pub fn control_verbs(&self) -> Option<Vec<String>> {
        let resolved = self.resolve("playback.control")?;
        let raw = resolved.body_params?.get("action")?.as_str()?.to_owned();
        Some(
            raw.trim_end_matches('?')
                .split('|')
                .map(|v| v.trim().to_owned())
                .filter(|v| !v.is_empty())
                .collect(),
        )
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// The SDK §4.1 example (rev. with C8), verbatim in substance.
    pub(crate) fn sdk_music_manifest() -> Value {
        serde_json::json!({
          "service_id": "myplayer", "service_name": "My Player", "uadp_version": "1.0",
          "category": "uadp:streaming", "base_url": "/uadp/v1",
          "schema_types": ["uadp:playback_state", "uadp:media_item"],
          "actions": ["playback.state", "playback.control", "queue.list", "library.list"],
          "endpoints": [
            { "path": "/uadp/v1/playback",         "method": "GET",  "scope": "player:read" },
            { "path": "/uadp/v1/playback/control", "method": "POST", "scope": "player:control",
              "body_params": { "action": "play|pause|toggle|next|previous|seek|volume|shuffle|repeat", "position_s": "number?", "value": "number?", "on": "boolean?", "mode": "string?" } },
            { "path": "/uadp/v1/queue",            "method": "GET",  "scope": "player:read" },
            { "path": "/uadp/v1/library/tracks",   "method": "GET",  "scope": "library:read" }
          ],
          "auth": { "type": "astral_plugin_token", "pair_endpoint": "/uadp/v1/pair",
                    "scopes": ["player:read", "player:control", "library:read"] },
          "realtime": [ { "transport": "sse", "endpoint": "/uadp/v1/events",
                          "event_types": ["playback_state", "queue", "bye"], "trigger": "on_pair" } ],
          "pagination": { "strategy": "cursor", "default_page_size": 50, "max_page_size": 200 },
          "plugin": { "protocol": "astral-plugin/1", "type": "music", "min_astral_version": "0.9.0", "instance_id": "abc" },
          "ai_hints": { "persona": "My Player is the user's local music player." },
          "versioning": { "hints_version": "1.0.0", "last_updated": 1_762_250_000 }
        })
    }

    fn parse(v: &Value) -> Result<PluginManifest, PluginError> {
        PluginManifest::parse(v.to_string().as_bytes(), "myplayer", "music")
    }

    #[test]
    fn the_sdk_example_is_valid_and_resolves_through_the_profile() {
        let m = parse(&sdk_music_manifest()).unwrap();
        assert_eq!(m.declared_type(), PluginType::Music);
        let r = m.resolve("playback.control").unwrap();
        assert_eq!(r.method, Method::Post);
        assert_eq!(r.path, "/uadp/v1/playback/control");
        assert_eq!(r.scopes, vec!["player:control"]);
        assert!(!r.confirm);
        assert_eq!(m.control_verbs().unwrap().len(), 9);
        assert!(m.resolve("queue.add").is_none(), "undeclared");
        assert!(m.ai_hints.extra.contains_key("persona"));
    }

    #[test]
    fn identity_protocol_and_type_must_match_the_registry() {
        let mut v = sdk_music_manifest();
        v["service_id"] = "homefi".into();
        assert!(matches!(parse(&v), Err(PluginError::Contract(_))));

        let mut v = sdk_music_manifest();
        v["plugin"]["protocol"] = "astral-plugin/2".into();
        assert!(matches!(parse(&v), Err(PluginError::UnsupportedProtocol { .. })));

        let mut v = sdk_music_manifest();
        v["plugin"]["protocol"] = "something".into();
        assert!(matches!(parse(&v), Err(PluginError::Contract(_))));

        let mut v = sdk_music_manifest();
        v["plugin"]["type"] = "video".into();
        assert!(matches!(parse(&v), Err(PluginError::Contract(_))));

        let mut v = sdk_music_manifest();
        v.as_object_mut().unwrap().remove("plugin");
        assert!(parse(&v).is_err());
    }

    #[test]
    fn endpoints_cannot_leave_the_plugin_root_or_name_an_origin() {
        for path in ["//evil.example/x", "@evil.example/x", "/uadp/v1/../../x", "/other/route", "http://evil/x"] {
            let mut v = sdk_music_manifest();
            v["endpoints"][0]["path"] = path.into();
            assert!(parse(&v).is_err(), "{path}");
        }
        let mut v = sdk_music_manifest();
        v["realtime"][0]["endpoint"] = "/elsewhere".into();
        assert!(parse(&v).is_err());
        let mut v = sdk_music_manifest();
        v["auth"]["pair_endpoint"] = "/uadp/v1/steal".into();
        assert!(parse(&v).is_err());
        let mut v = sdk_music_manifest();
        v["auth"]["type"] = "bearer".into();
        assert!(parse(&v).is_err());
    }

    #[test]
    fn an_explicit_action_field_wins_and_generic_posts_confirm() {
        let v = serde_json::json!({
          "service_id": "exporter", "service_name": "Exporter", "uadp_version": "1.0",
          "category": "uadp:productivity", "base_url": "/uadp/v1", "actions": ["export.run", "orphan"],
          "endpoints": [ { "path": "/uadp/v1/export", "method": "POST", "scope": "export:write", "action": "export.run",
                           "description": "Export the current project to PDF",
                           "body_params": { "format": "pdf|html", "path": "string" } } ],
          "auth": { "type": "astral_plugin_token", "scopes": ["export:write"] },
          "plugin": { "protocol": "astral-plugin/1", "type": "generic" } });
        let m = PluginManifest::parse(v.to_string().as_bytes(), "exporter", "generic").unwrap();
        let r = m.resolve("export.run").unwrap();
        assert!(r.confirm);
        assert_eq!(r.scopes, vec!["export:write"]);
        assert!(m.resolve("orphan").is_none());
    }

    #[test]
    fn an_unknown_type_is_generic_but_kept_verbatim() {
        let mut v = sdk_music_manifest();
        v["plugin"]["type"] = "spaceship".into();
        let m = PluginManifest::parse(v.to_string().as_bytes(), "myplayer", "spaceship").unwrap();
        assert_eq!(m.declared_type(), PluginType::Generic);
        assert_eq!(m.plugin.plugin_type, "spaceship");
        // Without an explicit `action`, generic cannot map anything.
        assert!(m.resolve("playback.control").is_none());
    }
}
