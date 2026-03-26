//! LLM interaction layer — adapter, streaming, and model catalogue.

pub mod adapter;
pub mod models;
pub mod streaming;

pub use adapter::{LlmAdapter, LlmMessage, LlmResponse, TokenUsage, Tool, ToolCall};
pub use models::{supported_models, ModelInfo};
