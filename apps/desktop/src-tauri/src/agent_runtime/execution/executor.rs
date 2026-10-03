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

/// Returns base URL for a service.
///
/// Delegates to [`crate::agent_runtime::mind::service_base_url`] rather than
/// repeating it. The copy that used to live here had the same
/// `UADP_BASE_URL`-or-localhost fallback, which in a release build means
/// localhost and therefore nothing — and this module's whole justification for
/// existing while unused is that a dormant path must not be revived with a hole
/// in it.
use crate::agent_runtime::mind::service_base_url;

/// Executes actions from an [`IntentPlan`] against UADP/Cosmos services.
///
/// **Currently dead code**: nothing in this crate constructs an `ActionExecutor`
/// — the live agent loop is `agent_runtime::mind`. It is kept, and kept
/// correct, because a dormant path that gets revived with a hole in it is
/// exactly how a fixed bug comes back.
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

                // Build the request URL with the URL parser, not a format
                // string. `action_name` is a path the *model* chose, so it is
                // reachable by prompt injection from anything the model read;
                // concatenating it onto a base with no path of its own
                // (`http://localhost:4001`, the dev shape) let a value starting
                // with `@` move the host and take the Authorization header with
                // it. Refused here, and the call is not made.
                let base = service_base_url(&service_id, port);
                let url = match uadp_client::resolve_raw(&base, &action.action_name) {
                    Ok(url) => url,
                    Err(e) => {
                        tracing::warn!(
                            "[executor] refusing action {:?} on {}: {}",
                            action.action_name, service_id, e
                        );
                        return ActionResult {
                            action,
                            success: false,
                            data: None,
                            error: Some(format!("Endpoint refused: {}", e)),
                        };
                    }
                };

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
                        self.http.post(url)
                            .header("Content-Type", "application/json")
                            .header("Authorization", &auth_header)
                            .json(&params)
                            .send()
                            .await
                    }
                    _ => {
                        // For GET, convert params to query string
                        let mut req = self.http.get(url)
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

#[cfg(test)]
mod tests {
    use super::*;

    fn uadp_call(action_name: &str) -> Action {
        Action {
            action_type: ActionType::UadpCall,
            service_id: Some("nova".to_string()),
            action_name: action_name.to_string(),
            params: serde_json::json!({}),
        }
    }

    /// `action_name` is a path the model chose, so it is reachable by prompt
    /// injection from any content the model read. Every spelling that could
    /// move the host — or walk out of the service's prefix on the shared
    /// production host — has to fail before a request carrying the bearer is
    /// built, and has to fail as a refusal rather than as a transport error.
    #[tokio::test]
    async fn a_plan_path_that_leaves_the_service_is_refused_before_the_request() {
        for hostile in [
            "@evil.example/uadp/v1/feed",
            "//evil.example/uadp/v1/feed",
            "/\\evil.example/uadp/v1/feed",
            "https://evil.example/uadp/v1/feed",
            "/../../pulse/uadp/v1/feed",
            "/%2e%2e/pulse/uadp/v1/feed",
            "uadp/v1/feed",
            "",
        ] {
            let result = ActionExecutor::new().execute_single(uadp_call(hostile)).await;
            assert!(!result.success, "should have refused {hostile:?}");
            let error = result.error.unwrap_or_default();
            assert!(
                error.starts_with("Endpoint refused"),
                "{hostile:?} failed as {error:?}, which does not read as a refusal"
            );
        }
    }

    /// The dev base has no path of its own — the shape where concatenating an
    /// `@` moved the host. A legitimate path still resolves onto it.
    #[test]
    fn a_legitimate_path_resolves_onto_the_service_for_both_base_shapes() {
        for (base, expected) in [
            ("http://localhost:4001", "http://localhost:4001/uadp/v1/feed"),
            (
                "https://uadp.perseusoft.tech/nova",
                "https://uadp.perseusoft.tech/nova/uadp/v1/feed",
            ),
        ] {
            let url = uadp_client::resolve_raw(base, "/uadp/v1/feed").expect("resolves");
            assert_eq!(url.as_str(), expected);
        }
    }
}
