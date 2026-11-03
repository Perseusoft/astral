//! Input normalization for the three interaction modalities.
//!
//! Converts text, voice transcriptions, and design deltas into a single
//! [`UnifiedInput`] representation that the rest of the pipeline consumes.

use super::{ComponentConfigDelta, LayerMeta, Modality, UnifiedInput};

/// Normalizes raw inputs from any modality into [`UnifiedInput`].
pub struct InputNormalizer {
    /// Debounce window for design deltas in milliseconds.
    design_debounce_ms: u64,
}

/// Metadata extracted from a voice transcription.
pub struct VoiceMeta {
    /// Duration of the original audio in milliseconds.
    pub duration_ms: u32,
    /// Confidence score from the ASR model (0.0 – 1.0).
    pub confidence: f32,
    /// Detected language code (e.g. "es-MX").
    pub language: String,
}

impl InputNormalizer {
    /// Create a new normalizer with the given design debounce window.
    pub fn new(debounce_ms: u64) -> Self {
        Self {
            design_debounce_ms: debounce_ms,
        }
    }

    /// Return the configured debounce window.
    pub fn design_debounce_ms(&self) -> u64 {
        self.design_debounce_ms
    }

    /// Normalize a plain-text input.
    pub fn normalize_text(content: String) -> UnifiedInput {
        UnifiedInput {
            modality: Modality::Text,
            content,
            layer_meta: None,
            timestamp: chrono_timestamp(),
        }
    }

    /// Normalize a voice transcription with ASR metadata.
    pub fn normalize_voice(content: String, meta: VoiceMeta) -> UnifiedInput {
        UnifiedInput {
            modality: Modality::Voice,
            content,
            layer_meta: Some(LayerMeta::Voice {
                duration_ms: meta.duration_ms,
                confidence: meta.confidence,
                language: meta.language,
            }),
            timestamp: chrono_timestamp(),
        }
    }

    /// Normalize a design-layer delta into a unified input.
    ///
    /// The `content` field is synthesized from the delta so the LLM can
    /// reason about it in natural language.
    pub fn normalize_design(
        component_type: String,
        delta: ComponentConfigDelta,
    ) -> UnifiedInput {
        let description = describe_design_delta(&component_type, &delta);
        UnifiedInput {
            modality: Modality::Design,
            content: description,
            layer_meta: Some(LayerMeta::Design {
                component_type,
                delta,
            }),
            timestamp: chrono_timestamp(),
        }
    }
}

/// Returns the current Unix timestamp in milliseconds.
fn chrono_timestamp() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

/// Produce a human-readable description of a design delta for the LLM.
fn describe_design_delta(component_type: &str, delta: &ComponentConfigDelta) -> String {
    let mut parts: Vec<String> = Vec::new();

    for fc in &delta.field_changes {
        match fc.visible {
            Some(true) => parts.push(format!("showed field '{}'", fc.field)),
            Some(false) => parts.push(format!("hid field '{}'", fc.field)),
            None => {}
        }
        if let Some(ref pos) = fc.position {
            parts.push(format!("moved field '{}' to position {}", fc.field, pos));
        }
        if let Some(ref style) = fc.style {
            parts.push(format!("restyled field '{}' with {}", fc.field, style));
        }
    }

    if let Some(ref layout) = delta.layout_change {
        parts.push(format!("changed layout to '{}'", layout));
    }

    if delta.theme_change.is_some() {
        parts.push("updated theme".to_string());
    }

    if parts.is_empty() {
        format!("the user made a design change on {}", component_type)
    } else {
        format!(
            "the user {} in {}",
            parts.join(", "),
            component_type
        )
    }
}

#[cfg(test)]
mod tests {
    use super::super::FieldChange;
    use super::*;

    #[test]
    fn test_normalize_text() {
        let input = InputNormalizer::normalize_text("hello world".into());
        assert_eq!(input.modality, Modality::Text);
        assert_eq!(input.content, "hello world");
        assert!(input.layer_meta.is_none());
        assert!(input.timestamp > 0);
    }

    #[test]
    fn test_normalize_voice() {
        let meta = VoiceMeta {
            duration_ms: 1500,
            confidence: 0.95,
            language: "en-US".into(),
        };
        let input = InputNormalizer::normalize_voice("test voice".into(), meta);
        assert_eq!(input.modality, Modality::Voice);
        assert!(matches!(
            input.layer_meta,
            Some(LayerMeta::Voice { confidence, .. }) if confidence > 0.9
        ));
    }

    #[test]
    fn test_normalize_design_hidden_field() {
        let delta = ComponentConfigDelta {
            field_changes: vec![FieldChange {
                field: "merchant_logo".into(),
                visible: Some(false),
                position: None,
                style: None,
            }],
            layout_change: None,
            theme_change: None,
        };
        let input =
            InputNormalizer::normalize_design("uadp:transaction".into(), delta);
        assert_eq!(input.modality, Modality::Design);
        assert!(input.content.contains("hid field 'merchant_logo'"));
    }
}
