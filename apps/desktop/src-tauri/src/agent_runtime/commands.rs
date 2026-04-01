//! Tauri IPC commands for the agent runtime.
//!
//! These commands are registered in the Tauri invoke handler and called
//! from the Solid.js / React frontend via `invoke()`.

use tauri::{AppHandle, State};

use super::input::{ComponentConfigDelta, InputNormalizer};
use super::llm::models::{supported_models, ModelInfo};
use super::mind::AstralMind;

/// Shared agent state managed by Tauri.
pub struct AgentState {
    /// The main AstralMind orchestrator.
    pub mind: AstralMind,
}

/// Send a text message to the agent for processing.
#[tauri::command]
pub async fn agent_send_text(
    content: String,
    mode: String,
    agent_id: String,
    state: State<'_, AgentState>,
    app: AppHandle,
) -> Result<(), String> {
    let input = InputNormalizer::normalize_text(content);
    state
        .mind
        .process(input, mode, agent_id, app)
        .await
        .map_err(|e| e.to_string())
}

/// Send a design delta to the agent for processing.
#[tauri::command]
pub async fn agent_send_design_delta(
    component_type: String,
    delta: ComponentConfigDelta,
    state: State<'_, AgentState>,
    app: AppHandle,
) -> Result<(), String> {
    let input = InputNormalizer::normalize_design(component_type, delta);
    state
        .mind
        .process(input, "uadp".into(), "default".into(), app)
        .await
        .map_err(|e| e.to_string())
}

/// Get the list of supported LLM models.
#[tauri::command]
pub async fn agent_get_models() -> Vec<ModelInfo> {
    supported_models()
}

/// Change the active LLM model for an agent.
#[tauri::command]
pub async fn agent_set_model(
    agent_id: String,
    model: String,
    state: State<'_, AgentState>,
) -> Result<(), String> {
    let _ = agent_id; // reserved for per-agent model selection
    state.mind.set_model(model).await;
    Ok(())
}

/// Manually register an external UADP domain.
#[tauri::command]
pub async fn uadp_register_domain(
    domain: String,
    state: State<'_, AgentState>,
) -> Result<bool, String> {
    Ok(state.mind.register_domain(&domain).await)
}

/// List all registered UADP services (Cosmos + external).
#[tauri::command]
pub async fn uadp_list_services(
    state: State<'_, AgentState>,
) -> Result<Vec<serde_json::Value>, String> {
    Ok(state.mind.list_services().await)
}
