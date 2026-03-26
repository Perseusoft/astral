//! LLM API client for communicating with language models.
//!
//! Handles sending messages to the Anthropic API (or other LLM providers)
//! and receiving structured responses.

use serde::{Deserialize, Serialize};

/// Errors that can occur during LLM operations.
#[derive(Debug, thiserror::Error)]
pub enum LlmError {
    #[error("HTTP request failed: {0}")]
    Http(#[from] reqwest::Error),

    #[error("API error: {status} - {message}")]
    Api { status: u16, message: String },

    #[error("missing API key")]
    MissingApiKey,

    #[error("serialization error: {0}")]
    Serialization(String),
}

/// A message in the LLM conversation format.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LlmMessage {
    /// Role: "user", "assistant", or "system".
    pub role: String,
    /// Message content.
    pub content: String,
}

/// Response from the LLM API.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LlmResponse {
    /// The assistant's reply text.
    pub content: String,
    /// Token usage for this request.
    pub usage: Option<TokenUsage>,
}

/// Token usage statistics.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TokenUsage {
    /// Number of input tokens.
    pub input_tokens: u32,
    /// Number of output tokens.
    pub output_tokens: u32,
}

/// Client for communicating with LLM APIs.
///
/// In production, this sends requests to the Anthropic API.
/// For M1, it returns placeholder responses.
pub struct LlmClient {
    http: reqwest::Client,
    api_key: Option<String>,
    model: String,
}

impl LlmClient {
    /// Create a new LLM client with the given API key.
    pub fn new(api_key: Option<String>) -> Self {
        Self {
            http: reqwest::Client::new(),
            api_key,
            model: "claude-sonnet-4-6".to_string(),
        }
    }

    /// Set the model to use for LLM requests.
    pub fn with_model(mut self, model: &str) -> Self {
        self.model = model.to_string();
        self
    }

    /// Send a message to the LLM and get a response.
    ///
    /// Takes a list of conversation messages and returns the assistant's reply.
    /// In M1, this returns a placeholder response if no API key is configured.
    pub async fn send_message(
        &self,
        messages: &[LlmMessage],
    ) -> Result<LlmResponse, LlmError> {
        let api_key = match &self.api_key {
            Some(key) if !key.is_empty() => key.clone(),
            _ => {
                // Return placeholder response when no API key is set
                return Ok(LlmResponse {
                    content: format!(
                        "I received your message. LLM integration pending — \
                         API key not configured. Last message: '{}'",
                        messages
                            .last()
                            .map(|m| m.content.as_str())
                            .unwrap_or("(empty)")
                    ),
                    usage: None,
                });
            }
        };

        // Build Anthropic API request
        let request_body = serde_json::json!({
            "model": self.model,
            "max_tokens": 1024,
            "messages": messages,
        });

        let response = self
            .http
            .post("https://api.anthropic.com/v1/messages")
            .header("x-api-key", &api_key)
            .header("anthropic-version", "2023-06-01")
            .header("content-type", "application/json")
            .json(&request_body)
            .send()
            .await?;

        let status = response.status().as_u16();
        if status != 200 {
            let error_text = response
                .text()
                .await
                .unwrap_or_else(|_| "unknown error".to_string());
            return Err(LlmError::Api {
                status,
                message: error_text,
            });
        }

        let body: serde_json::Value = response.json().await?;

        let content = body["content"]
            .as_array()
            .and_then(|arr| arr.first())
            .and_then(|block| block["text"].as_str())
            .unwrap_or("")
            .to_string();

        let usage = body["usage"].as_object().map(|u| TokenUsage {
            input_tokens: u["input_tokens"].as_u64().unwrap_or(0) as u32,
            output_tokens: u["output_tokens"].as_u64().unwrap_or(0) as u32,
        });

        Ok(LlmResponse { content, usage })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn test_send_message_without_api_key() {
        let client = LlmClient::new(None);
        let messages = vec![LlmMessage {
            role: "user".to_string(),
            content: "Hello".to_string(),
        }];
        let response = client.send_message(&messages).await.unwrap();
        assert!(response.content.contains("Hello"));
        assert!(response.content.contains("API key not configured"));
    }

    #[test]
    fn test_with_model() {
        let client = LlmClient::new(None).with_model("claude-3-haiku");
        assert_eq!(client.model, "claude-3-haiku");
    }
}
