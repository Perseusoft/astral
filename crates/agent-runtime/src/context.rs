//! Conversation context management.
//!
//! Maintains the conversation history between the user and the agent,
//! providing windowed access to recent messages for LLM context.

use serde::{Deserialize, Serialize};

/// A single message in the conversation.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Message {
    /// Role: "user", "assistant", or "system".
    pub role: String,
    /// Message content.
    pub content: String,
    /// Unix timestamp when the message was created.
    pub timestamp: u64,
}

/// Manages the conversation history for the agent.
///
/// Stores messages in order and provides access to recent messages
/// for building LLM context windows.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConversationContext {
    messages: Vec<Message>,
    /// Maximum number of messages to retain.
    max_messages: usize,
}

impl ConversationContext {
    /// Create a new empty conversation context.
    pub fn new() -> Self {
        Self {
            messages: Vec::new(),
            max_messages: 100,
        }
    }

    /// Create a conversation context with a custom message limit.
    pub fn with_max_messages(max_messages: usize) -> Self {
        Self {
            messages: Vec::new(),
            max_messages,
        }
    }

    /// Add a message to the conversation history.
    ///
    /// If the history exceeds the maximum, the oldest messages are removed.
    pub fn add_message(&mut self, role: &str, content: &str) {
        let timestamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();

        self.messages.push(Message {
            role: role.to_string(),
            content: content.to_string(),
            timestamp,
        });

        // Trim to max size
        if self.messages.len() > self.max_messages {
            let excess = self.messages.len() - self.max_messages;
            self.messages.drain(..excess);
        }
    }

    /// Get the N most recent messages.
    ///
    /// Returns fewer than N if the history is shorter.
    pub fn get_recent(&self, n: usize) -> &[Message] {
        let start = self.messages.len().saturating_sub(n);
        &self.messages[start..]
    }

    /// Get all messages in the conversation.
    pub fn all_messages(&self) -> &[Message] {
        &self.messages
    }

    /// Get the total number of messages.
    pub fn len(&self) -> usize {
        self.messages.len()
    }

    /// Check if the conversation is empty.
    pub fn is_empty(&self) -> bool {
        self.messages.is_empty()
    }

    /// Clear all messages from the conversation.
    pub fn clear(&mut self) {
        self.messages.clear();
    }
}

impl Default for ConversationContext {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_add_and_get_messages() {
        let mut ctx = ConversationContext::new();
        ctx.add_message("user", "Hello");
        ctx.add_message("assistant", "Hi there!");

        assert_eq!(ctx.len(), 2);
        let recent = ctx.get_recent(2);
        assert_eq!(recent.len(), 2);
        assert_eq!(recent[0].role, "user");
        assert_eq!(recent[1].role, "assistant");
    }

    #[test]
    fn test_get_recent_fewer_than_available() {
        let mut ctx = ConversationContext::new();
        ctx.add_message("user", "First");
        ctx.add_message("assistant", "Second");
        ctx.add_message("user", "Third");

        let recent = ctx.get_recent(2);
        assert_eq!(recent.len(), 2);
        assert_eq!(recent[0].content, "Second");
        assert_eq!(recent[1].content, "Third");
    }

    #[test]
    fn test_max_messages_trimming() {
        let mut ctx = ConversationContext::with_max_messages(3);
        ctx.add_message("user", "1");
        ctx.add_message("assistant", "2");
        ctx.add_message("user", "3");
        ctx.add_message("assistant", "4");

        assert_eq!(ctx.len(), 3);
        assert_eq!(ctx.all_messages()[0].content, "2");
    }

    #[test]
    fn test_clear() {
        let mut ctx = ConversationContext::new();
        ctx.add_message("user", "Hello");
        ctx.clear();
        assert!(ctx.is_empty());
    }
}
