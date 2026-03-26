//! Intent detection from user messages.
//!
//! Classifies user input into one of three intent types:
//! - FetchData: the user wants to retrieve data from a service
//! - ConfigChange: the user wants to change a setting or layout
//! - Chat: general conversation that doesn't require a UADP action

use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// A classified user intent, used for routing to the appropriate handler.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum Intent {
    /// User wants to fetch data from a UADP service.
    FetchData {
        /// Target service domain (e.g., "twitter.com").
        service: String,
        /// The action to perform (e.g., "get_feed").
        action: String,
        /// Additional parameters for the action.
        params: HashMap<String, serde_json::Value>,
    },
    /// User wants to change a configuration or layout setting.
    ConfigChange {
        /// The configuration command (e.g., "set_theme dark").
        command: String,
    },
    /// General chat message — no UADP action required.
    Chat {
        /// The user's message.
        message: String,
    },
}

/// Detect the user's intent from their message.
///
/// Uses keyword matching as a placeholder. In production, this will
/// call the LLM to classify intent with full context awareness.
pub fn detect_intent(message: &str) -> Intent {
    let lower = message.to_lowercase();

    // Simple keyword-based routing for M1
    if lower.contains("show my feed")
        || lower.contains("what's in my feed")
        || lower.contains("get my posts")
    {
        return Intent::FetchData {
            service: "twitter.com".to_string(),
            action: "get_feed".to_string(),
            params: HashMap::new(),
        };
    }

    if lower.contains("balance")
        || lower.contains("transactions")
        || lower.contains("bank")
    {
        return Intent::FetchData {
            service: "bank".to_string(),
            action: "get_transactions".to_string(),
            params: HashMap::new(),
        };
    }

    if lower.contains("set theme")
        || lower.contains("change layout")
        || lower.contains("dark mode")
        || lower.contains("light mode")
    {
        return Intent::ConfigChange {
            command: message.to_string(),
        };
    }

    // Default: treat as general chat
    Intent::Chat {
        message: message.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_detect_feed_intent() {
        let intent = detect_intent("Show my feed please");
        match intent {
            Intent::FetchData { service, action, .. } => {
                assert_eq!(service, "twitter.com");
                assert_eq!(action, "get_feed");
            }
            _ => panic!("expected FetchData intent"),
        }
    }

    #[test]
    fn test_detect_config_intent() {
        let intent = detect_intent("Set theme to dark mode");
        match intent {
            Intent::ConfigChange { command } => {
                assert!(command.contains("dark mode"));
            }
            _ => panic!("expected ConfigChange intent"),
        }
    }

    #[test]
    fn test_detect_chat_intent() {
        let intent = detect_intent("Hello, how are you?");
        match intent {
            Intent::Chat { message } => {
                assert_eq!(message, "Hello, how are you?");
            }
            _ => panic!("expected Chat intent"),
        }
    }

    #[test]
    fn test_detect_bank_intent() {
        let intent = detect_intent("Show me my bank balance");
        match intent {
            Intent::FetchData { action, .. } => {
                assert_eq!(action, "get_transactions");
            }
            _ => panic!("expected FetchData intent"),
        }
    }
}
