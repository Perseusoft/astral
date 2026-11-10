//! Agent runtime module — the AI core of Astral.
//!
//! Implements the full agent pipeline: input normalization, context
//! assembly, LLM inference (streaming), intent parsing, action execution,
//! response emission, and memory persistence.

pub mod agent_error;
pub mod browser_agent;
pub mod chat_confirm;
pub mod commands;
pub mod connectors;
pub mod context;
pub mod execution;
pub mod input;
pub mod intent;
pub mod language;
pub mod llm;
pub mod memory;
pub mod mind;
pub mod output;

// Re-export key types for convenient access.
// `agent_error` and `connectors` are deliberately not re-exported here. Every
// other `pub use` in this block is already flagged as an unused import by the
// bin target, which re-declares these modules itself; adding more would be one
// more warning each for no reader's benefit. Their callers name the module
// instead — `mind` for `agent_error`, and `mind` plus `commands` for
// `connectors`.
pub use commands::AgentState;
pub use context::{AgentContext, ChatMessage, ConnectorInfo, ContextBuilder};
pub use execution::{ActionExecutor, ActionResult};
pub use input::{
    ComponentConfigDelta, FieldChange, InputNormalizer, LayerMeta, Modality, UnifiedInput,
};
pub use intent::{
    Action, ActionType, ComponentConfigPatch, Entity, Intent, IntentParser, IntentPlan,
};
pub use language::ReplyLanguage;
pub use llm::{LlmAdapter, LlmMessage, LlmResponse, ModelInfo, TokenUsage, Tool, ToolCall};
pub use memory::{MemoryRetriever, MemoryWriter, MindMemoryEntry, MemorySource};
pub use mind::{AstralMind, MindConfig};
pub use output::{ResponseEmitter, ResponseOutput};

/// Errors that can occur in the agent runtime.
#[derive(Debug, thiserror::Error)]
pub enum MindError {
    /// An error communicating with the LLM.
    #[error("LLM error: {0}")]
    LlmError(String),

    /// An error communicating with the sentinel server.
    #[error("Sentinel error: {0}")]
    SentinelError(String),

    /// An error executing a UADP action.
    #[error("Execution error: {0}")]
    ExecutionError(String),

    /// An error emitting events to the Tauri frontend.
    #[error("Emit error: {0}")]
    EmitError(String),

    /// An error in input normalization.
    #[error("Input error: {0}")]
    InputError(String),

    /// An error in intent parsing.
    #[error("Intent error: {0}")]
    IntentError(String),

    /// An error in memory operations.
    #[error("Memory error: {0}")]
    MemoryError(String),
}
