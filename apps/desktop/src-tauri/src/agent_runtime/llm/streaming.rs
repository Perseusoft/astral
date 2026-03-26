//! Server-Sent Events (SSE) parser for OpenAI-compatible streaming responses.
//!
//! Reads `data: {...}\n\n` frames from a streaming HTTP response and
//! incrementally extracts content tokens and tool call fragments.

use serde::Deserialize;
use tauri::{AppHandle, Emitter};

use super::{LlmResponse, TokenUsage, ToolCall};
use crate::agent_runtime::MindError;

// ---------------------------------------------------------------------------
// SSE chunk types (OpenAI-compatible)
// ---------------------------------------------------------------------------

/// A single SSE chunk from the chat/completions streaming endpoint.
#[derive(Debug, Deserialize)]
struct StreamChunk {
    choices: Option<Vec<StreamChoice>>,
    usage: Option<StreamUsage>,
}

#[derive(Debug, Deserialize)]
struct StreamChoice {
    delta: Option<StreamDelta>,
    finish_reason: Option<String>,
}

#[derive(Debug, Deserialize)]
struct StreamDelta {
    content: Option<String>,
    tool_calls: Option<Vec<StreamToolCall>>,
}

#[derive(Debug, Deserialize)]
struct StreamToolCall {
    index: Option<usize>,
    id: Option<String>,
    function: Option<StreamFunction>,
}

#[derive(Debug, Deserialize)]
struct StreamFunction {
    name: Option<String>,
    arguments: Option<String>,
}

#[derive(Debug, Deserialize)]
struct StreamUsage {
    prompt_tokens: Option<u32>,
    completion_tokens: Option<u32>,
}

// ---------------------------------------------------------------------------
// Token event emitted to the Tauri frontend
// ---------------------------------------------------------------------------

/// Payload for the `agent:token` Tauri event.
#[derive(Debug, Clone, serde::Serialize)]
struct TokenEvent {
    token: String,
    done: bool,
}

// ---------------------------------------------------------------------------
// Accumulator
// ---------------------------------------------------------------------------

/// Tracks in-progress tool calls across multiple SSE chunks.
#[derive(Debug, Default)]
struct ToolCallAccumulator {
    id: String,
    name: String,
    arguments: String,
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/// Process a streaming response body, emitting `agent:token` events and
/// returning the fully assembled [`LlmResponse`] when the stream ends.
pub async fn process_stream(
    response: reqwest::Response,
    app: &AppHandle,
) -> Result<LlmResponse, MindError> {
    let mut full_content = String::new();
    let mut tool_accumulators: Vec<ToolCallAccumulator> = Vec::new();
    let mut usage = TokenUsage {
        prompt_tokens: 0,
        completion_tokens: 0,
    };

    let body = response.text().await.map_err(|e| {
        MindError::LlmError(format!("failed to read stream body: {e}"))
    })?;

    for line in body.lines() {
        let line = line.trim();

        // Skip empty lines and SSE comments.
        if line.is_empty() || line.starts_with(':') {
            continue;
        }

        // Handle "data: [DONE]" sentinel.
        if line == "data: [DONE]" {
            break;
        }

        // Strip "data: " prefix.
        let json_str = if let Some(stripped) = line.strip_prefix("data: ") {
            stripped
        } else {
            continue;
        };

        let chunk: StreamChunk = match serde_json::from_str(json_str) {
            Ok(c) => c,
            Err(_) => continue, // skip malformed chunks
        };

        // Process choices.
        if let Some(choices) = chunk.choices {
            for choice in choices {
                if let Some(delta) = choice.delta {
                    // Content token.
                    if let Some(ref text) = delta.content {
                        full_content.push_str(text);
                        let _ = app.emit(
                            "agent:token",
                            TokenEvent {
                                token: text.clone(),
                                done: false,
                            },
                        );
                    }

                    // Tool call fragments.
                    if let Some(tool_calls) = delta.tool_calls {
                        for tc in tool_calls {
                            let idx = tc.index.unwrap_or(0);
                            // Grow accumulator vec if needed.
                            while tool_accumulators.len() <= idx {
                                tool_accumulators.push(ToolCallAccumulator::default());
                            }
                            if let Some(id) = tc.id {
                                tool_accumulators[idx].id = id;
                            }
                            if let Some(func) = tc.function {
                                if let Some(name) = func.name {
                                    tool_accumulators[idx].name = name;
                                }
                                if let Some(args) = func.arguments {
                                    tool_accumulators[idx].arguments.push_str(&args);
                                }
                            }
                        }
                    }
                }

                // Finish reason — emit done event.
                if choice.finish_reason.is_some() {
                    let _ = app.emit(
                        "agent:token",
                        TokenEvent {
                            token: String::new(),
                            done: true,
                        },
                    );
                }
            }
        }

        // Usage data (some providers send it in the last chunk).
        if let Some(u) = chunk.usage {
            usage.prompt_tokens = u.prompt_tokens.unwrap_or(0);
            usage.completion_tokens = u.completion_tokens.unwrap_or(0);
        }
    }

    // Build final tool calls.
    let tool_calls: Vec<ToolCall> = tool_accumulators
        .into_iter()
        .filter(|acc| !acc.name.is_empty())
        .map(|acc| {
            let arguments = serde_json::from_str(&acc.arguments)
                .unwrap_or_else(|_| serde_json::Value::Object(serde_json::Map::new()));
            ToolCall {
                id: acc.id,
                name: acc.name,
                arguments,
            }
        })
        .collect();

    Ok(LlmResponse {
        content: full_content,
        tool_calls,
        usage,
    })
}
