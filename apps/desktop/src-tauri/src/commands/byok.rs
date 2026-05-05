use llm_client::{LlmClient, Provider};
use serde_json::Value;
use std::str::FromStr;
use std::sync::OnceLock;

static CLIENT: OnceLock<LlmClient> = OnceLock::new();

fn client() -> &'static LlmClient {
    CLIENT.get_or_init(LlmClient::default)
}

#[tauri::command]
pub async fn byok_llm_complete(
    provider: String,
    body: Value,
) -> Result<Value, String> {
    let p = Provider::from_str(&provider).map_err(|e| e.to_string())?;
    client().complete(p, body).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn byok_llm_has_key(provider: String) -> Result<bool, String> {
    // Validate the provider string first so callers get a clear error on typo.
    let p = Provider::from_str(&provider).map_err(|e| e.to_string())?;
    let result = identity_broker::SecretStore::get("byok", p.as_str())
        .map_err(|e| e.to_string())?;
    Ok(result.is_some())
}
