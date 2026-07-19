//! Catalogue of supported LLM models.

use serde::{Deserialize, Serialize};

/// Metadata describing a supported LLM model.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelInfo {
    /// Model identifier used in API requests (e.g. "nvidia/nemotron-3-super-120b-a12b").
    pub id: String,
    /// Human-friendly display name.
    pub name: String,
    /// Provider name (e.g. "NVIDIA", "OpenAI", "Local").
    pub provider: String,
    /// Whether the model requires an API key.
    pub requires_api_key: bool,
    /// Whether the model can run locally on the user's device.
    pub is_local: bool,
    /// Maximum context window size in tokens.
    pub context_window: usize,
}

/// Returns the list of officially supported models — all served through OpenRouter.
pub fn supported_models() -> Vec<ModelInfo> {
    vec![
        ModelInfo {
            id: "openai/gpt-4o-mini".into(),
            name: "GPT-4o mini".into(),
            provider: "OpenRouter".into(),
            requires_api_key: true,
            is_local: false,
            context_window: 128_000,
        },
        ModelInfo {
            id: "anthropic/claude-sonnet-4.5".into(),
            name: "Claude Sonnet 4.5".into(),
            provider: "OpenRouter".into(),
            requires_api_key: true,
            is_local: false,
            context_window: 200_000,
        },
        ModelInfo {
            id: "google/gemini-2.5-flash".into(),
            name: "Gemini 2.5 Flash".into(),
            provider: "OpenRouter".into(),
            requires_api_key: true,
            is_local: false,
            context_window: 1_000_000,
        },
        ModelInfo {
            id: "meta-llama/llama-3.3-70b-instruct".into(),
            name: "Llama 3.3 70B".into(),
            provider: "OpenRouter".into(),
            requires_api_key: true,
            is_local: false,
            context_window: 128_000,
        },
        ModelInfo {
            id: "deepseek/deepseek-chat".into(),
            name: "DeepSeek Chat".into(),
            provider: "OpenRouter".into(),
            requires_api_key: true,
            is_local: false,
            context_window: 64_000,
        },
    ]
}

/// Default model used when the user has not picked one explicitly.
pub const DEFAULT_MODEL: &str = "openai/gpt-4o-mini";
