//! Intent parsing — extract structured plans from LLM output.

pub mod parser;

pub use parser::IntentParser;

use serde::{Deserialize, Serialize};

use crate::agent_runtime::input::Modality;

/// A fully resolved plan of what the agent should do.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IntentPlan {
    /// The classified user intent.
    pub intent: Intent,
    /// Entities extracted from the LLM output.
    pub entities: Vec<Entity>,
    /// Concrete actions to execute.
    pub actions: Vec<Action>,
    /// Text to show/speak to the user.
    pub response_text: String,
    /// Modality for the response output.
    pub response_modality: Modality,
    /// Optional patch to apply to a component config.
    pub component_patch: Option<ComponentConfigPatch>,
}

/// The high-level intent behind the user's request.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Intent {
    /// Read data from a connected service.
    FetchData {
        /// Target service identifier.
        service: String,
        /// Page type for rendering.
        page_type: String,
        /// Parameters for the fetch.
        params: serde_json::Value,
    },
    /// Write or mutate data on a connected service.
    WriteData {
        /// Target service identifier.
        service: String,
        /// The write action name.
        action: String,
        /// Payload for the write.
        payload: serde_json::Value,
    },
    /// Modify a UI component configuration.
    ConfigureComponent {
        /// The UADP component type being configured.
        component_type: String,
        /// The configuration patch to apply.
        patch: ComponentConfigPatch,
    },
    /// Navigate to a destination within Astral.
    Navigate {
        /// Target destination identifier.
        destination: String,
    },
    /// Pure conversational response (no side effects).
    Conversation,
}

/// A named entity extracted from the LLM output.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Entity {
    /// Entity name (e.g. parameter name).
    pub name: String,
    /// Inferred type label.
    pub entity_type: String,
    /// The entity value.
    pub value: serde_json::Value,
}

/// A concrete action to execute against a service.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Action {
    /// What kind of action this is.
    pub action_type: ActionType,
    /// The target service, if applicable.
    pub service_id: Option<String>,
    /// Name of the action (e.g. "get_feed", "create_post").
    pub action_name: String,
    /// Parameters for the action.
    pub params: serde_json::Value,
}

/// Discriminator for action types.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ActionType {
    /// A UADP call to an external service.
    UadpCall,
    /// A plain text response (no external call).
    TextResponse,
    /// A component configuration update.
    ConfigUpdate,
    /// An audio response for voice mode.
    AudioResponse,
}

/// A patch to apply to a component configuration.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ComponentConfigPatch {
    /// The UADP component type being patched.
    pub uadp_type: String,
    /// The changes to apply (JSON merge-patch format).
    pub changes: serde_json::Value,
}
