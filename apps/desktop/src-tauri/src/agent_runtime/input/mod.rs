//! Input layer — types and normalization for text, voice, and design modalities.

pub mod design_debouncer;
pub mod normalizer;

pub use design_debouncer::DesignDebouncer;
pub use normalizer::{InputNormalizer, VoiceMeta};

use serde::{Deserialize, Serialize};

/// The interaction modality through which the user provided input.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Modality {
    /// Typed text in the chat.
    Text,
    /// Voice transcription from ASR.
    Voice,
    /// Direct manipulation of a ComponentConfig.
    Design,
}

/// Canonical input representation consumed by the agent pipeline.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UnifiedInput {
    /// Which modality originated this input.
    pub modality: Modality,
    /// Natural-language content (text, transcription, or synthesized description).
    pub content: String,
    /// Modality-specific metadata.
    pub layer_meta: Option<LayerMeta>,
    /// Unix timestamp in milliseconds when the input was created.
    pub timestamp: i64,
}

/// Metadata specific to a modality.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum LayerMeta {
    /// ASR metadata for voice inputs.
    Voice {
        /// Duration of the spoken audio in milliseconds.
        duration_ms: u32,
        /// ASR confidence score (0.0 – 1.0).
        confidence: f32,
        /// Detected language code (e.g. "es-MX").
        language: String,
    },
    /// Design manipulation metadata.
    Design {
        /// The UADP component type being edited.
        component_type: String,
        /// The set of changes applied.
        delta: ComponentConfigDelta,
    },
}

/// A set of changes to a ComponentConfig made through the design layer.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ComponentConfigDelta {
    /// Individual field-level changes.
    pub field_changes: Vec<FieldChange>,
    /// Layout change identifier, if the layout was switched.
    pub layout_change: Option<String>,
    /// Theme override, if the theme was changed.
    pub theme_change: Option<serde_json::Value>,
}

/// A single field-level change within a ComponentConfig.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FieldChange {
    /// The field name being changed.
    pub field: String,
    /// Whether the field is now visible.
    pub visible: Option<bool>,
    /// New position identifier for the field.
    pub position: Option<String>,
    /// New style override for the field.
    pub style: Option<String>,
}
