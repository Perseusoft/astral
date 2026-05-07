//! Action executor — runs UADP calls against Cosmos services.

use std::collections::HashMap;

use crate::agent_runtime::intent::{Action, ActionType};
use super::ActionResult;

/// Cap on remote UADP response bodies to prevent memory DoS from hostile services.
const MAX_UADP_RESPONSE_BYTES: usize = 10 * 1024 * 1024; // 10 MB

/// Read a response body with a size cap and parse as JSON.
async fn read_json_capped(resp: reqwest::Response) -> Result<serde_json::Value, String> {
    if let Some(len) = resp.content_length() {
        if len as usize > MAX_UADP_RESPONSE_BYTES {
            return Err(format!("response too large: {} bytes", len));
        }
    }
    let bytes = resp.bytes().await.map_err(|e| format!("read body: {}", e))?;
    if bytes.len() > MAX_UADP_RESPONSE_BYTES {
        return Err(format!("response too large: {} bytes", bytes.len()));
    }
    serde_json::from_slice(&bytes).map_err(|e| format!("parse json: {}", e))
}

/// Port mapping for UADP services (used for local dev fallback).
fn service_ports() -> HashMap<&'static str, u16> {
    let mut m = HashMap::new();
    m.insert("nova", 4001);
    m.insert("pulse", 4002);
    m.insert("orbit", 4003);
    m.insert("zinc", 4004);
    m.insert("market", 4005);
    m.insert("stream", 4006);
    m.insert("echo", 4007);
    m.insert("herald", 4008);
    m.insert("lyra", 4009);
    m.insert("vortex", 4010);
    m.insert("beacon", 4011);
    m.insert("compass", 4012);
    m.insert("flame", 4013);
    m.insert("atlas", 4014);
    m
}

/// Returns base URL for a service. Uses UADP_BASE_URL for production.
fn service_base_url(id: &str, port: u16) -> String {
    if let Ok(base) = std::env::var("UADP_BASE_URL") {
        format!("{}/{}", base.trim_end_matches('/'), id)
    } else {
        format!("http://localhost:{}", port)
    }
}

/// Executes actions from an [`IntentPlan`] against UADP/Cosmos services.
pub struct ActionExecutor {
    http: reqwest::Client,
}

impl Default for ActionExecutor {
    fn default() -> Self {
        Self::new()
    }
}

impl ActionExecutor {
    pub fn new() -> Self {
        Self {
            http: reqwest::Client::new(),
        }
    }

    /// Execute a list of actions in parallel.
    pub async fn execute(&self, actions: Vec<Action>) -> Vec<ActionResult> {
        let futures: Vec<_> = actions
            .into_iter()
            .map(|action| self.execute_single(action))
            .collect();
        futures::future::join_all(futures).await
    }

    /// Execute a single action — makes a real HTTP call to the Cosmos service.
    pub async fn execute_single(&self, action: Action) -> ActionResult {
        match action.action_type {
            ActionType::UadpCall => {
                let service_id = action.service_id.clone().unwrap_or_else(|| "unknown".into());
                let ports = service_ports();

                let port = match ports.get(service_id.as_str()) {
                    Some(p) => *p,
                    None => {
                        return ActionResult {
                            action,
                            success: false,
                            data: None,
                            error: Some(format!("Unknown service: {}", service_id)),
                        };
                    }
                };

                // Build URL from service base + endpoint path
                let endpoint = action.action_name.clone();
                let base = service_base_url(&service_id, port);
                let url = format!("{}{}", base, &endpoint);

                // Get method from params or default to GET
                let method = action.params.get("method")
                    .and_then(|v| v.as_str())
                    .unwrap_or("GET")
                    .to_uppercase();

                let params = action.params.get("params").cloned()
                    .unwrap_or(serde_json::json!({}));

                // DEV ONLY: read token from env; replace with identity-broker token signing in production.
                // Fail closed in release builds — do NOT silently send the literal "dev-token".
                let dev_token = match std::env::var("UADP_DEV_TOKEN") {
                    Ok(t) if !t.is_empty() => t,
                    _ => {
                        if cfg!(debug_assertions) {
                            "dev-token".to_string()
                        } else {
                            return ActionResult {
                                action,
                                success: false,
                                data: None,
                                error: Some(
                                    "UADP_DEV_TOKEN is not set in release build; refusing 'dev-token' fallback".into()
                                ),
                            };
                        }
                    }
                };
                let auth_header = format!("Bearer {}", dev_token);

                let result = match method.as_str() {
                    "POST" => {
                        self.http.post(&url)
                            .header("Content-Type", "application/json")
                            .header("Authorization", &auth_header)
                            .json(&params)
                            .send()
                            .await
                    }
                    _ => {
                        // For GET, convert params to query string
                        let mut req = self.http.get(&url)
                            .header("Authorization", &auth_header);
                        if let Some(obj) = params.as_object() {
                            for (k, v) in obj {
                                let val = match v {
                                    serde_json::Value::String(s) => s.clone(),
                                    other => other.to_string(),
                                };
                                req = req.query(&[(k.as_str(), val.as_str())]);
                            }
                        }
                        req.send().await
                    }
                };

                match result {
                    Ok(resp) => {
                        let status = resp.status();
                        match read_json_capped(resp).await {
                            Ok(data) => ActionResult {
                                action,
                                success: status.is_success(),
                                data: Some(data),
                                error: if !status.is_success() {
                                    Some(format!("HTTP {}", status))
                                } else {
                                    None
                                },
                            },
                            Err(e) => ActionResult {
                                action,
                                success: false,
                                data: None,
                                error: Some(format!("Failed to parse response: {}", e)),
                            },
                        }
                    }
                    Err(e) => ActionResult {
                        action,
                        success: false,
                        data: None,
                        error: Some(format!("HTTP error: {}", e)),
                    },
                }
            }
            _ => ActionResult {
                action,
                success: true,
                data: None,
                error: None,
            },
        }
    }
}
