//! Output layer — response emission to the Tauri frontend.

pub mod emitter;

pub use emitter::ResponseEmitter;

use serde::{Deserialize, Serialize};

use crate::agent_runtime::intent::ComponentConfigPatch;

/// The response the agent emits to the user.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ResponseOutput {
    /// A plain text response.
    Text(String),
    /// A voice response (text that will be synthesized to audio).
    Voice {
        /// The text to speak.
        text: String,
    },
    /// A set of rendered UADP components.
    Components(Vec<serde_json::Value>),
    /// A patch to apply to an existing component config.
    ComponentPatch(ComponentConfigPatch),
    /// A composite response with both text and components.
    Composite {
        /// Optional text response.
        text: Option<String>,
        /// Components to render.
        components: Vec<serde_json::Value>,
    },
}
