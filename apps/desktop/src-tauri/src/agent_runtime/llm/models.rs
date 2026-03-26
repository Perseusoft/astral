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

/// Returns the list of officially supported models.
pub fn supported_models() -> Vec<ModelInfo> {
    vec![
        ModelInfo {
            id: "nvidia/nemotron-3-super-120b-a12b".into(),
            name: "Nemotron-3 Super 120B".into(),
            provider: "NVIDIA".into(),
            requires_api_key: true,
            is_local: false,
            context_window: 32768,
        },
        ModelInfo {
            id: "nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B-FP8".into(),
            name: "Nemotron-3 Nano 30B".into(),
            provider: "NVIDIA".into(),
            requires_api_key: true,
            is_local: false,
            context_window: 32768,
        },
        ModelInfo {
            id: "nvidia/NVIDIA-Nemotron-3-Nano-4B".into(),
            name: "Nemotron-3 Nano 4B".into(),
            provider: "NVIDIA".into(),
            requires_api_key: false,
            is_local: true,
            context_window: 8192,
        },
    ]
}
