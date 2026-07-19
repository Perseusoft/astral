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

// ── Input validation helpers ───────────────────────────────────────────────

const MAX_CONTENT_LEN: usize = 16_000;
const MAX_IDENT_LEN: usize = 128;
const MAX_DOMAIN_LEN: usize = 253;

fn validate_len(field: &str, value: &str, max: usize) -> Result<(), String> {
    if value.is_empty() {
        return Err(format!("{field} must not be empty"));
    }
    if value.len() > max {
        return Err(format!("{field} exceeds maximum length ({max})"));
    }
    Ok(())
}

fn validate_mode(mode: &str) -> Result<(), String> {
    match mode {
        "uadp" | "web" => Ok(()),
        _ => Err("mode must be 'uadp' or 'web'".into()),
    }
}

fn validate_ident(field: &str, value: &str) -> Result<(), String> {
    validate_len(field, value, MAX_IDENT_LEN)?;
    if !value.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | ':' | '/')) {
        return Err(format!("{field} contains invalid characters"));
    }
    Ok(())
}

/// Reject non-public hostnames to prevent SSRF via UADP discovery.
fn validate_public_domain(domain: &str) -> Result<(), String> {
    validate_len("domain", domain, MAX_DOMAIN_LEN)?;
    let host = domain
        .trim_start_matches("https://")
        .trim_start_matches("http://")
        .split('/')
        .next()
        .unwrap_or("")
        .split(':')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    if host.is_empty() {
        return Err("domain must not be empty".into());
    }
    if host == "localhost" || host.ends_with(".localhost") || host.ends_with(".local") {
        return Err("domain must be public".into());
    }
    // Reject raw IP literals (both IPv4 and IPv6) — UADP discovery must use DNS.
    if host.parse::<std::net::IpAddr>().is_ok() {
        return Err("domain must be a public DNS name, not an IP literal".into());
    }
    // Require at least one dot and a letter in the TLD.
    if !host.contains('.') || !host.chars().any(|c| c.is_ascii_alphabetic()) {
        return Err("domain must be a valid DNS name".into());
    }
    Ok(())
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
    validate_len("content", &content, MAX_CONTENT_LEN)?;
    validate_mode(&mode)?;
    validate_ident("agent_id", &agent_id)?;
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
    validate_ident("component_type", &component_type)?;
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

/// Change the active LLM model for an agent. An empty `model` resets to the default (Auto).
#[tauri::command]
pub async fn agent_set_model(
    agent_id: String,
    model: String,
    state: State<'_, AgentState>,
) -> Result<(), String> {
    validate_ident("agent_id", &agent_id)?;
    let _ = agent_id; // reserved for per-agent model selection
    if model.is_empty() {
        state.mind.clear_model().await;
    } else {
        validate_ident("model", &model)?;
        state.mind.set_model(model).await;
    }
    Ok(())
}

/// Manually register an external UADP domain.
#[tauri::command]
pub async fn uadp_register_domain(
    domain: String,
    state: State<'_, AgentState>,
) -> Result<bool, String> {
    validate_public_domain(&domain)?;
    Ok(state.mind.register_domain(&domain).await)
}

/// List all registered UADP services (Cosmos + external).
#[tauri::command]
pub async fn uadp_list_services(
    state: State<'_, AgentState>,
) -> Result<Vec<serde_json::Value>, String> {
    Ok(state.mind.list_services().await)
}
