//! Agent Runtime crate for Astral.
//!
//! Provides intent detection, action planning, LLM client communication,
//! and conversation context management. The agent interprets user messages,
//! decides which UADP actions to call, and orchestrates the response.

pub mod context;
pub mod intent;
pub mod llm;
pub mod planner;

pub use context::ConversationContext;
pub use intent::{detect_intent, Intent};
pub use llm::LlmClient;
pub use planner::Planner;
