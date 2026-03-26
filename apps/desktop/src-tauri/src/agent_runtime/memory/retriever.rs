//! Memory retriever — fetches relevant memories for the current context.
//!
//! Currently uses a simple recency-based strategy.  A future version
//! will add semantic similarity search via embeddings.

use crate::agent_runtime::MindError;
use crate::sentinel::SentinelClient;

/// Retrieves relevant memories from sentinel for a given agent.
pub struct MemoryRetriever;

impl MemoryRetriever {
    /// Retrieve up to `top_k` memory entries relevant to the given query.
    ///
    /// The current implementation returns the most recent memories.
    /// A semantic search layer will be added in a later milestone.
    pub async fn retrieve(
        sentinel: &SentinelClient,
        agent_id: &str,
        _query: &str,
        top_k: usize,
    ) -> Result<Vec<String>, MindError> {
        let page = sentinel
            .get_history(top_k as u32, None)
            .await
            .map_err(|e| MindError::SentinelError(e.to_string()))?;

        let memories: Vec<String> = page
            .items
            .into_iter()
            .filter(|item| {
                item.entry_type == "memory"
                    && item.agent_id.as_deref() == Some(agent_id)
            })
            .filter_map(|item| {
                item.content
                    .get("memory")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string())
            })
            .take(top_k)
            .collect();

        Ok(memories)
    }
}
