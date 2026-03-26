//! Memory writer — extracts and persists notable facts from conversations.

use crate::agent_runtime::input::UnifiedInput;
use crate::agent_runtime::llm::LlmResponse;
use crate::agent_runtime::MindError;
use crate::sentinel::SentinelClient;

use super::{MemorySource, MindMemoryEntry};

/// Extracts memorable facts from agent interactions and persists them
/// to sentinel.
pub struct MemoryWriter;

impl MemoryWriter {
    /// Analyse an LLM response and the triggering input to decide what
    /// should be stored in long-term memory.
    ///
    /// Currently uses keyword-based heuristics to detect:
    /// - Explicit preferences ("I prefer ...", "always ...", "never ...")
    /// - Personal facts ("my name is ...", "I live in ...")
    /// - Service preferences ("use dark mode", "sort by date")
    pub async fn extract_memories(
        response: &LlmResponse,
        input: &UnifiedInput,
    ) -> Vec<MindMemoryEntry> {
        let mut entries = Vec::new();

        // Check user input for stated preferences.
        let lower = input.content.to_lowercase();
        let preference_signals = [
            "i prefer", "i like", "always", "never", "my favorite",
            "i want", "i need", "don't show", "hide", "show me",
            "i usually", "my name is", "i live", "i work",
            "prefiero", "me gusta", "siempre", "nunca", "mi favorito",
            "quiero", "necesito", "no muestres", "oculta", "muéstrame",
        ];

        for signal in &preference_signals {
            if lower.contains(signal) {
                entries.push(MindMemoryEntry {
                    content: input.content.clone(),
                    importance: 0.7,
                    source: MemorySource::User,
                    tags: vec!["preference".into()],
                });
                break; // One entry per input is enough.
            }
        }

        // Check the agent response for observations worth remembering.
        if !response.tool_calls.is_empty() {
            let services: Vec<String> = response
                .tool_calls
                .iter()
                .filter_map(|tc| tc.name.split("__").next().map(|s| s.to_string()))
                .collect();

            if !services.is_empty() {
                entries.push(MindMemoryEntry {
                    content: format!(
                        "User interacted with services: {}",
                        services.join(", ")
                    ),
                    importance: 0.3,
                    source: MemorySource::Observation,
                    tags: vec!["usage_pattern".into()],
                });
            }
        }

        entries
    }

    /// Persist memory entries to sentinel via the agent's memory store.
    pub async fn persist(
        sentinel: &SentinelClient,
        agent_id: &str,
        entries: Vec<MindMemoryEntry>,
    ) -> Result<(), MindError> {
        if entries.is_empty() {
            return Ok(());
        }

        // Build a history entry that captures the memories.
        for entry in entries {
            let history_entry = crate::sentinel::types::NewHistoryEntry {
                entry_type: "memory".into(),
                summary: truncate(&entry.content, 100),
                content: serde_json::json!({
                    "memory": entry.content,
                    "importance": entry.importance,
                    "source": format!("{:?}", entry.source),
                    "tags": entry.tags,
                }),
                agent_id: Some(agent_id.to_string()),
                metadata: Some(serde_json::json!({
                    "memory_type": "mind_memory",
                })),
            };

            sentinel
                .post_history(history_entry)
                .await
                .map_err(|e| MindError::SentinelError(e.to_string()))?;
        }

        Ok(())
    }
}

/// Truncate a string to at most `max` characters with an ellipsis.
fn truncate(s: &str, max: usize) -> String {
    if s.len() <= max {
        s.to_string()
    } else {
        let mut result = s[..max].to_string();
        result.push_str("...");
        result
    }
}
