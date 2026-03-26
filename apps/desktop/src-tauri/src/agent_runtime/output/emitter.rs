//! Response emitter — sends agent outputs to the Tauri frontend.
//!
//! Emits typed events that the Solid.js / React shell listens to for
//! rendering text, components, and config patches.

use tauri::{AppHandle, Emitter};

use super::ResponseOutput;
use crate::agent_runtime::execution::ActionResult;
use crate::agent_runtime::intent::ComponentConfigPatch;
use crate::agent_runtime::MindError;

/// Emits agent response outputs to the frontend via Tauri events.
pub struct ResponseEmitter;

impl ResponseEmitter {
    /// Emit a [`ResponseOutput`] to the Tauri frontend.
    ///
    /// Dispatches to the appropriate event channel based on the output
    /// variant:
    /// - `agent:response` for text and voice responses
    /// - `agent:component_patch` for UI configuration changes
    pub async fn emit(output: ResponseOutput, app: &AppHandle) -> Result<(), MindError> {
        match output {
            ResponseOutput::Text(text) => {
                app.emit("agent:response", serde_json::json!({
                    "type": "text",
                    "content": text,
                }))
                .map_err(|e| MindError::EmitError(e.to_string()))?;
            }
            ResponseOutput::Voice { text } => {
                app.emit("agent:response", serde_json::json!({
                    "type": "voice",
                    "content": text,
                }))
                .map_err(|e| MindError::EmitError(e.to_string()))?;
            }
            ResponseOutput::Components(components) => {
                app.emit("agent:response", serde_json::json!({
                    "type": "components",
                    "components": components,
                }))
                .map_err(|e| MindError::EmitError(e.to_string()))?;
            }
            ResponseOutput::ComponentPatch(patch) => {
                app.emit("agent:component_patch", serde_json::json!({
                    "uadp_type": patch.uadp_type,
                    "changes": patch.changes,
                }))
                .map_err(|e| MindError::EmitError(e.to_string()))?;
            }
            ResponseOutput::Composite { text, components } => {
                if let Some(text) = text {
                    app.emit("agent:response", serde_json::json!({
                        "type": "text",
                        "content": text,
                    }))
                    .map_err(|e| MindError::EmitError(e.to_string()))?;
                }
                if !components.is_empty() {
                    app.emit("agent:response", serde_json::json!({
                        "type": "components",
                        "components": components,
                    }))
                    .map_err(|e| MindError::EmitError(e.to_string()))?;
                }
            }
        }
        Ok(())
    }

    /// Emit action execution results to the frontend.
    pub async fn emit_action_results(
        results: &[ActionResult],
        app: &AppHandle,
    ) -> Result<(), MindError> {
        let payload: Vec<serde_json::Value> = results
            .iter()
            .map(|r| {
                serde_json::json!({
                    "action": r.action.action_name,
                    "service": r.action.service_id,
                    "success": r.success,
                    "data": r.data,
                    "error": r.error,
                })
            })
            .collect();

        app.emit("agent:action_result", serde_json::json!({
            "results": payload,
        }))
        .map_err(|e| MindError::EmitError(e.to_string()))?;

        Ok(())
    }

    /// Emit a component config patch to the frontend.
    pub async fn emit_patch(
        patch: &ComponentConfigPatch,
        app: &AppHandle,
    ) -> Result<(), MindError> {
        app.emit("agent:component_patch", serde_json::json!({
            "uadp_type": patch.uadp_type,
            "changes": patch.changes,
        }))
        .map_err(|e| MindError::EmitError(e.to_string()))?;

        Ok(())
    }
}
