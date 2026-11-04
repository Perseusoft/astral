//! What a manifest lacks against its type's profile (`Astral_Plugins.md`
//! §5.4): what the UI dims, what the agent is not offered, and — for a
//! missing required action — the reason a typed plugin is treated as
//! `generic` (§6.2).

use crate::manifest::PluginManifest;
use crate::types::PluginType;
use serde::Serialize;

/// The kind of gap.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum GapKind {
    /// A required action is not declared or not implemented: the plugin is
    /// downgraded to `generic`.
    MissingRequired,
    /// An optional action is not declared (informative: "does not declare
    /// `queue.list`").
    MissingOptional,
    /// A required `playback.control` verb is not declared (downgrade).
    MissingRequiredVerb,
    /// An optional verb is not declared ("does not declare `seek`").
    MissingOptionalVerb,
    /// A declared action has no endpoint Astral can call.
    ActionWithoutEndpoint,
    /// The type has a state event but the manifest declares no SSE stream
    /// (Astral polls `/state` every 2 s instead).
    NoStream,
    /// The stream does not declare the type's state event.
    MissingStateEvent,
    /// The declared type is not one this build knows (treated as generic).
    UnknownType,
    /// The category is not the type's (informative).
    CategoryMismatch,
}

/// One gap. On the wire: `{ kind, action?, required, message }` — `action`
/// is the action, verb or event concerned; `required` is true when the gap
/// downgrades the plugin to `generic`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Gap {
    /// Kind.
    pub kind: GapKind,
    /// The action, verb or event concerned.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub action: Option<String>,
    /// Whether it downgrades the plugin (same as [`Gap::downgrades`]).
    pub required: bool,
    /// English sentence for logs and the developer view.
    pub message: String,
}

impl Gap {
    fn new(kind: GapKind, action: Option<&str>, message: String) -> Self {
        let required = matches!(kind, GapKind::MissingRequired | GapKind::MissingRequiredVerb);
        Self { kind, action: action.map(str::to_owned), required, message }
    }

    /// Whether this gap downgrades the plugin to `generic`.
    #[must_use]
    pub fn downgrades(&self) -> bool {
        matches!(self.kind, GapKind::MissingRequired | GapKind::MissingRequiredVerb)
    }
}

/// Every gap of `m` against its declared type's profile.
#[must_use]
pub fn conformance(m: &PluginManifest) -> Vec<Gap> {
    let mut gaps = Vec::new();
    let declared = m.declared_type();
    if !PluginType::is_known(&m.plugin.plugin_type) {
        gaps.push(Gap::new(
            GapKind::UnknownType,
            Some(&m.plugin.plugin_type),
            format!("type {:?} is not known to this version of Astral; treated as generic", m.plugin.plugin_type),
        ));
    }
    let profile = declared.profile();

    for spec in profile.required {
        if m.resolve(spec.name).is_none() {
            let kind = if m.declares(spec.name) { "implemented at" } else { "declared" };
            gaps.push(Gap::new(
                GapKind::MissingRequired,
                Some(spec.name),
                format!("required action {} is not {kind} {} {}", spec.name, spec.method.as_str(), spec.path),
            ));
        }
    }
    for spec in profile.optional {
        if !m.declares(spec.name) {
            gaps.push(Gap::new(GapKind::MissingOptional, Some(spec.name), format!("does not declare {}", spec.name)));
        }
    }
    if !profile.required_verbs.is_empty() || !profile.optional_verbs.is_empty() {
        // A control endpoint that does not enumerate its verbs is taken at its
        // word for the required ones and offers none of the optional ones.
        let verbs = m.control_verbs();
        let has = |v: &str| verbs.as_ref().is_some_and(|vs| vs.iter().any(|x| x == v));
        if verbs.is_some() {
            for v in profile.required_verbs {
                if !has(v) {
                    gaps.push(Gap::new(
                        GapKind::MissingRequiredVerb,
                        Some(v),
                        format!("playback.control does not declare the required verb {v}"),
                    ));
                }
            }
        }
        for v in profile.optional_verbs {
            if !has(v) {
                gaps.push(Gap::new(GapKind::MissingOptionalVerb, Some(v), format!("does not declare {v}")));
            }
        }
    }
    for action in &m.actions {
        let in_profile_required = profile.required.iter().any(|s| s.name == action);
        if !in_profile_required && m.resolve(action).is_none() {
            gaps.push(Gap::new(
                GapKind::ActionWithoutEndpoint,
                Some(action),
                format!("action {action} has no endpoint Astral can call"),
            ));
        }
    }
    if let Some(event) = profile.state_event {
        match m.sse() {
            None => gaps.push(Gap::new(GapKind::NoStream, None, "declares no SSE stream; state is polled".into())),
            Some(rt) if !rt.event_types.iter().any(|e| e == event) => gaps.push(Gap::new(
                GapKind::MissingStateEvent,
                Some(event),
                format!("the stream does not declare {event}"),
            )),
            Some(_) => {}
        }
    }
    if let Some(cat) = profile.category {
        if m.category != cat {
            gaps.push(Gap::new(
                GapKind::CategoryMismatch,
                Some(&m.category),
                format!("category {} is not {cat}", m.category),
            ));
        }
    }
    gaps
}

/// The type Astral treats the plugin as: the declared one, unless a gap
/// downgrades it to `generic`.
#[must_use]
pub fn effective_type(m: &PluginManifest, gaps: &[Gap]) -> PluginType {
    if gaps.iter().any(Gap::downgrades) {
        PluginType::Generic
    } else {
        m.declared_type()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::manifest::tests::sdk_music_manifest;

    fn manifest(v: &serde_json::Value) -> PluginManifest {
        PluginManifest::parse(v.to_string().as_bytes(), "myplayer", "music").unwrap()
    }

    #[test]
    fn the_sdk_minimum_is_music_with_informative_gaps_only() {
        let m = manifest(&sdk_music_manifest());
        let gaps = conformance(&m);
        assert!(gaps.iter().all(|g| !g.downgrades()), "{gaps:?}");
        assert_eq!(effective_type(&m, &gaps), PluginType::Music);
        assert!(gaps.iter().any(|g| g.kind == GapKind::MissingOptional && g.action.as_deref() == Some("queue.add")));
        assert!(!gaps.iter().any(|g| g.kind == GapKind::MissingOptionalVerb), "{gaps:?}");

        let mut v = sdk_music_manifest();
        v["endpoints"][1]["body_params"]["action"] = "play|pause|toggle|next|previous|seek".into();
        let gaps = conformance(&manifest(&v));
        assert!(gaps.iter().any(|g| g.kind == GapKind::MissingOptionalVerb && g.action.as_deref() == Some("shuffle")));
        assert!(!gaps.iter().any(|g| g.action.as_deref() == Some("seek")));
    }

    #[test]
    fn a_missing_required_action_downgrades_to_generic() {
        let mut v = sdk_music_manifest();
        v["actions"] = serde_json::json!(["playback.state", "queue.list"]);
        let m = manifest(&v);
        let gaps = conformance(&m);
        assert!(gaps.iter().any(|g| g.kind == GapKind::MissingRequired && g.action.as_deref() == Some("playback.control")));
        assert_eq!(effective_type(&m, &gaps), PluginType::Generic);
    }

    #[test]
    fn a_missing_required_verb_downgrades_and_no_stream_is_reported() {
        let mut v = sdk_music_manifest();
        v["endpoints"][1]["body_params"]["action"] = "play|pause|toggle".into();
        v.as_object_mut().unwrap().remove("realtime");
        let m = manifest(&v);
        let gaps = conformance(&m);
        assert!(gaps.iter().any(|g| g.kind == GapKind::MissingRequiredVerb && g.action.as_deref() == Some("next")));
        assert!(gaps.iter().any(|g| g.kind == GapKind::NoStream));
        assert_eq!(effective_type(&m, &gaps), PluginType::Generic);
    }

    #[test]
    fn gaps_serialize_for_the_ui() {
        let g = Gap::new(GapKind::MissingOptionalVerb, Some("seek"), "does not declare seek".into());
        let v = serde_json::to_value(&g).unwrap();
        assert_eq!(v["kind"], "missing_optional_verb");
        assert_eq!(v["action"], "seek");
        assert_eq!(v["required"], false);
    }
}
