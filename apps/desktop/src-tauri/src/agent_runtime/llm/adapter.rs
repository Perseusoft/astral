//! LLM adapter — OpenAI-compatible chat completion client.
//!
//! Supports both single-shot and streaming modes, emitting tokens to the
//! Tauri frontend via SSE processing.

use serde::{Deserialize, Serialize};
use tauri::AppHandle;

use super::streaming;
use crate::agent_runtime::MindError;

/// A single message in the LLM conversation.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LlmMessage {
    /// The role: "system", "user", or "assistant".
    pub role: String,
    /// The message content.
    pub content: String,
}

/// A tool (function) the LLM can invoke.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Tool {
    /// Tool name following `service_action` convention.
    pub name: String,
    /// Human-readable description for the LLM.
    pub description: String,
    /// JSON Schema for the tool parameters.
    pub parameters: serde_json::Value,
}

/// A tool call returned by the LLM.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToolCall {
    /// Unique identifier for the tool call.
    pub id: String,
    /// Name of the tool being called.
    pub name: String,
    /// Parsed arguments for the tool.
    pub arguments: serde_json::Value,
}

/// Token usage statistics from the LLM response.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct TokenUsage {
    /// Number of tokens in the prompt.
    pub prompt_tokens: u32,
    /// Number of tokens in the completion.
    pub completion_tokens: u32,
}

/// The complete LLM response after processing all chunks (or a single call).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LlmResponse {
    /// The text content of the response.
    pub content: String,
    /// Any tool calls the LLM wants to make.
    pub tool_calls: Vec<ToolCall>,
    /// Token usage statistics.
    pub usage: TokenUsage,
}

/// Adapter for communicating with any OpenAI-compatible LLM endpoint.
pub struct LlmAdapter {
    endpoint: String,
    model: String,
    api_key: Option<String>,
    max_tokens: u32,
    temperature: f32,
    http: reqwest::Client,
}

impl LlmAdapter {
    /// Create a new adapter targeting the given endpoint and model.
    pub fn new(
        endpoint: String,
        model: String,
        api_key: Option<String>,
        max_tokens: u32,
        temperature: f32,
    ) -> Self {
        Self {
            endpoint,
            model,
            api_key,
            max_tokens,
            temperature,
            http: reqwest::Client::new(),
        }
    }

    /// Return the current model identifier.
    pub fn model(&self) -> &str {
        &self.model
    }

    /// Change the active model at runtime.
    pub fn set_model(&mut self, model: String) {
        self.model = model;
    }

    /// Perform a single (non-streaming) chat completion call.
    pub async fn chat(
        &self,
        messages: Vec<LlmMessage>,
        tools: Vec<Tool>,
    ) -> Result<LlmResponse, MindError> {
        let body = self.build_request_body(&messages, &tools, false);
        let url = format!("{}/chat/completions", self.endpoint.trim_end_matches('/'));

        let mut req = self.http.post(&url).json(&body);
        if let Some(ref key) = self.api_key {
            req = req.bearer_auth(key);
        }

        let resp = req.send().await.map_err(|e| {
            MindError::LlmError(format!("HTTP request failed: {e}"))
        })?;

        if !resp.status().is_success() {
            let status = resp.status();
            let text = resp.text().await.unwrap_or_default();
            return Err(MindError::LlmError(format!(
                "LLM returned {status}: {text}"
            )));
        }

        let raw: serde_json::Value = resp.json().await.map_err(|e| {
            MindError::LlmError(format!("Failed to parse LLM response: {e}"))
        })?;

        parse_non_streaming_response(&raw)
    }

    /// Perform a streaming chat completion call, emitting `agent:token`
    /// events to the Tauri frontend as tokens arrive.
    pub async fn stream_chat(
        &self,
        messages: Vec<LlmMessage>,
        tools: Vec<Tool>,
        app: &AppHandle,
    ) -> Result<LlmResponse, MindError> {
        let body = self.build_request_body(&messages, &tools, true);
        let url = format!("{}/chat/completions", self.endpoint.trim_end_matches('/'));

        let mut req = self.http.post(&url).json(&body);
        if let Some(ref key) = self.api_key {
            req = req.bearer_auth(key);
        }

        let resp = req.send().await.map_err(|e| {
            MindError::LlmError(format!("HTTP request failed: {e}"))
        })?;

        if !resp.status().is_success() {
            let status = resp.status();
            let text = resp.text().await.unwrap_or_default();
            return Err(MindError::LlmError(format!(
                "LLM returned {status}: {text}"
            )));
        }

        streaming::process_stream(resp, app).await
    }

    /// Build the JSON request body for the chat completions endpoint.
    fn build_request_body(
        &self,
        messages: &[LlmMessage],
        tools: &[Tool],
        stream: bool,
    ) -> serde_json::Value {
        let msg_values: Vec<serde_json::Value> = messages
            .iter()
            .map(|m| {
                serde_json::json!({
                    "role": m.role,
                    "content": m.content,
                })
            })
            .collect();

        let mut body = serde_json::json!({
            "model": self.model,
            "messages": msg_values,
            "max_tokens": self.max_tokens,
            "temperature": self.temperature,
            "stream": stream,
        });

        if !tools.is_empty() {
            let tool_values: Vec<serde_json::Value> = tools
                .iter()
                .map(|t| {
                    serde_json::json!({
                        "type": "function",
                        "function": {
                            "name": t.name,
                            "description": t.description,
                            "parameters": t.parameters,
                        }
                    })
                })
                .collect();
            body["tools"] = serde_json::Value::Array(tool_values);
        }

        if stream {
            body["stream_options"] = serde_json::json!({"include_usage": true});
        }

        body
    }
}

/// Parse a non-streaming chat completion response into an [`LlmResponse`].
fn parse_non_streaming_response(raw: &serde_json::Value) -> Result<LlmResponse, MindError> {
    let choices = raw
        .get("choices")
        .and_then(|c| c.as_array())
        .ok_or_else(|| MindError::LlmError("missing choices in response".into()))?;

    let first_choice = choices
        .first()
        .ok_or_else(|| MindError::LlmError("empty choices array".into()))?;

    let message = first_choice
        .get("message")
        .ok_or_else(|| MindError::LlmError("missing message in choice".into()))?;

    let content = message
        .get("content")
        .and_then(|c| c.as_str())
        .unwrap_or("")
        .to_string();

    let tool_calls: Vec<ToolCall> = message
        .get("tool_calls")
        .and_then(|tc| tc.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|tc| {
                    let id = tc.get("id")?.as_str()?.to_string();
                    let func = tc.get("function")?;
                    let name = func.get("name")?.as_str()?.to_string();
                    let args_str = func.get("arguments")?.as_str().unwrap_or("{}");
                    let arguments = serde_json::from_str(args_str)
                        .unwrap_or_else(|_| serde_json::json!({}));
                    Some(ToolCall { id, name, arguments })
                })
                .collect()
        })
        .unwrap_or_default();

    let usage = raw
        .get("usage")
        .map(|u| TokenUsage {
            prompt_tokens: u.get("prompt_tokens").and_then(|v| v.as_u64()).unwrap_or(0) as u32,
            completion_tokens: u
                .get("completion_tokens")
                .and_then(|v| v.as_u64())
                .unwrap_or(0) as u32,
        })
        .unwrap_or_default();

    Ok(LlmResponse {
        content,
        tool_calls,
        usage,
    })
}
