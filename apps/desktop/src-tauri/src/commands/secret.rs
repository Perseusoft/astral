use identity_broker::SecretStore;

const ALLOWED_SCOPES: &[&str] = &["byok", "uadp", "session"];

/// Scopes whose values are write-only from the TypeScript layer.
/// `secret_get` is blocked for these — values must only ever flow
/// from the keychain into Rust call sites, never back to the renderer.
const WRITE_ONLY_SCOPES: &[&str] = &["byok"];

fn check_scope(scope: &str) -> Result<(), String> {
    if ALLOWED_SCOPES.contains(&scope) {
        Ok(())
    } else {
        Err("invalid scope".to_string())
    }
}

#[tauri::command]
pub async fn secret_set(scope: String, key: String, value: String) -> Result<(), String> {
    check_scope(&scope)?;
    SecretStore::set(&scope, &key, &value).map_err(|e| e.to_string())
}

/// Read a secret back to the renderer.
/// Blocked for write-only scopes (e.g. `byok`) — API keys must never
/// leave the Rust process after being written.
#[tauri::command]
pub async fn secret_get(scope: String, key: String) -> Result<Option<String>, String> {
    check_scope(&scope)?;
    if WRITE_ONLY_SCOPES.contains(&scope.as_str()) {
        return Err(format!("secret_get is not allowed for scope '{scope}'"));
    }
    SecretStore::get(&scope, &key).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn secret_delete(scope: String, key: String) -> Result<(), String> {
    check_scope(&scope)?;
    SecretStore::delete(&scope, &key).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn secret_list(scope: String) -> Result<Vec<String>, String> {
    check_scope(&scope)?;
    SecretStore::list(&scope).map_err(|e| e.to_string())
}
