//! Action execution layer — runs UADP calls and collects results.

pub mod executor;

pub use executor::ActionExecutor;

use serde::{Deserialize, Serialize};

use crate::agent_runtime::intent::Action;

/// The result of executing a single action.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ActionResult {
    /// The action that was executed.
    pub action: Action,
    /// Whether the action succeeded.
    pub success: bool,
    /// Response data from the service, if any.
    pub data: Option<serde_json::Value>,
    /// Error message, if the action failed.
    pub error: Option<String>,
}
