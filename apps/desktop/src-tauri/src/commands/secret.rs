use identity_broker::SecretStore;

const ALLOWED_SCOPES: &[&str] = &["byok", "uadp", "session"];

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

#[tauri::command]
pub async fn secret_get(scope: String, key: String) -> Result<Option<String>, String> {
    check_scope(&scope)?;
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
