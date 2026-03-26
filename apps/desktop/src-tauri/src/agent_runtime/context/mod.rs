//! Context assembly — profile, connectors, memory, and history for the LLM.

pub mod builder;

pub use builder::ContextBuilder;

use serde::{Deserialize, Serialize};

use crate::agent_runtime::input::UnifiedInput;

/// Fully assembled context passed to the LLM for a single turn.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentContext {
    /// The system prompt governing agent behaviour.
    pub system_prompt: String,
    /// User profile data from sentinel.
    pub user_profile: serde_json::Value,
    /// Currently active service connectors.
    pub active_connectors: Vec<ConnectorInfo>,
    /// Relevant memory entries retrieved for this turn.
    pub memory_entries: Vec<String>,
    /// Current component configurations visible to the user.
    pub current_components: Vec<serde_json::Value>,
    /// Recent conversation history (last N turns).
    pub recent_history: Vec<ChatMessage>,
    /// The input being processed in this turn.
    pub current_input: UnifiedInput,
}

/// Summary of a connected external service.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConnectorInfo {
    /// Unique service identifier (e.g. "nova", "orbit").
    pub service_id: String,
    /// Human-readable service name.
    pub service_name: String,
    /// Permission scopes / capabilities granted.
    pub capabilities: Vec<String>,
}

/// A single message in the conversation history.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatMessage {
    /// The role: "user", "assistant", or "system".
    pub role: String,
    /// The message content.
    pub content: String,
}
