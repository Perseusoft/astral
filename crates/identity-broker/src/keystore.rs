use crate::webauthn::Passkey;
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::RwLock;

#[derive(Debug, thiserror::Error)]
pub enum KeyStoreError {
    #[error("failed to serialize data: {0}")]
    Serialization(String),

    #[error("storage error: {0}")]
    Storage(String),

    #[error("keyring error: {0}")]
    Keyring(String),
}

#[derive(Clone)]
pub struct KeyStore {
    passkeys: Arc<RwLock<HashMap<String, Vec<Passkey>>>>,
    reg_states: Arc<RwLock<HashMap<String, serde_json::Value>>>,
}

impl KeyStore {
    pub fn new() -> Self {
        Self {
            passkeys: Arc::new(RwLock::new(HashMap::new())),
            reg_states: Arc::new(RwLock::new(HashMap::new())),
        }
    }

    pub async fn save_passkey(
        &self,
        service_domain: &str,
        passkey: &Passkey,
    ) -> Result<(), KeyStoreError> {
        let mut store = self.passkeys.write().await;
        store
            .entry(service_domain.to_string())
            .or_insert_with(Vec::new)
            .push(passkey.clone());
        Ok(())
    }

    pub async fn load_passkeys(
        &self,
        service_domain: &str,
    ) -> Result<Vec<Passkey>, KeyStoreError> {
        let store = self.passkeys.read().await;
        Ok(store.get(service_domain).cloned().unwrap_or_default())
    }

    pub async fn save_reg_state(
        &self,
        service_domain: &str,
        state: serde_json::Value,
    ) -> Result<(), KeyStoreError> {
        let mut store = self.reg_states.write().await;
        store.insert(service_domain.to_string(), state);
        Ok(())
    }

    pub async fn load_reg_state(
        &self,
        service_domain: &str,
    ) -> Result<Option<serde_json::Value>, KeyStoreError> {
        let mut store = self.reg_states.write().await;
        Ok(store.remove(service_domain))
    }
}

impl Default for KeyStore {
    fn default() -> Self {
        Self::new()
    }
}

// ---------------------------------------------------------------------------
// SecretStore — OS keychain backend (real-keystore feature) or HashMap stub
// ---------------------------------------------------------------------------

const INDEX_KEY: &str = "__index";

#[cfg(feature = "real-keystore")]
mod real {
    use super::{KeyStoreError, INDEX_KEY};
    use keyring::Entry;

    fn entry(scope: &str, key: &str) -> Result<Entry, KeyStoreError> {
        let service = format!("tech.perseusoft.astral.{scope}");
        Entry::new(&service, key).map_err(|e| KeyStoreError::Keyring(e.to_string()))
    }

    pub fn set(scope: &str, key: &str, value: &str) -> Result<(), KeyStoreError> {
        entry(scope, key)?
            .set_password(value)
            .map_err(|e| KeyStoreError::Keyring(e.to_string()))?;
        update_index(scope, key, true)
    }

    pub fn get(scope: &str, key: &str) -> Result<Option<String>, KeyStoreError> {
        match entry(scope, key)?.get_password() {
            Ok(v) => Ok(Some(v)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(KeyStoreError::Keyring(e.to_string())),
        }
    }

    pub fn delete(scope: &str, key: &str) -> Result<(), KeyStoreError> {
        match entry(scope, key)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => {}
            Err(e) => return Err(KeyStoreError::Keyring(e.to_string())),
        }
        update_index(scope, key, false)
    }

    pub fn list(scope: &str) -> Result<Vec<String>, KeyStoreError> {
        match get(scope, INDEX_KEY)? {
            None => Ok(vec![]),
            Some(raw) => Ok(raw
                .lines()
                .filter(|l| !l.is_empty())
                .map(str::to_owned)
                .collect()),
        }
    }

    #[allow(dead_code)]
    fn update_index(scope: &str, key: &str, add: bool) -> Result<(), KeyStoreError> {
        if key == INDEX_KEY {
            return Ok(());
        }
        let mut keys = list(scope)?;
        if add {
            if !keys.contains(&key.to_owned()) {
                keys.push(key.to_owned());
            }
        } else {
            keys.retain(|k| k != key);
        }
        let serialised = keys.join("\n");
        entry(scope, INDEX_KEY)?
            .set_password(&serialised)
            .map_err(|e| KeyStoreError::Keyring(e.to_string()))
    }
}

#[cfg(any(not(feature = "real-keystore"), test))]
mod stub_impl {
    use super::{KeyStoreError, INDEX_KEY};
    use std::collections::HashMap;
    use std::sync::Mutex;

    static STORE: Mutex<Option<HashMap<String, HashMap<String, String>>>> = Mutex::new(None);

    fn with_store<F, R>(f: F) -> R
    where
        F: FnOnce(&mut HashMap<String, HashMap<String, String>>) -> R,
    {
        let mut guard = STORE.lock().expect("stub store poisoned");
        let map = guard.get_or_insert_with(HashMap::new);
        f(map)
    }

    pub fn set(scope: &str, key: &str, value: &str) -> Result<(), KeyStoreError> {
        with_store(|m| {
            let bucket = m.entry(scope.to_owned()).or_default();
            if key != INDEX_KEY && !bucket.contains_key(key) {
                let idx = bucket
                    .get(INDEX_KEY)
                    .map(|s| s.clone())
                    .unwrap_or_default();
                let mut keys: Vec<&str> = idx.lines().filter(|l| !l.is_empty()).collect();
                keys.push(key);
                bucket.insert(INDEX_KEY.to_owned(), keys.join("\n"));
            }
            bucket.insert(key.to_owned(), value.to_owned());
        });
        Ok(())
    }

    pub fn get(scope: &str, key: &str) -> Result<Option<String>, KeyStoreError> {
        Ok(with_store(|m| {
            m.get(scope).and_then(|b| b.get(key)).cloned()
        }))
    }

    pub fn delete(scope: &str, key: &str) -> Result<(), KeyStoreError> {
        with_store(|m| {
            if let Some(bucket) = m.get_mut(scope) {
                bucket.remove(key);
                if key != INDEX_KEY {
                    let idx = bucket
                        .get(INDEX_KEY)
                        .map(|s| s.clone())
                        .unwrap_or_default();
                    let keys: Vec<&str> = idx
                        .lines()
                        .filter(|l| !l.is_empty() && *l != key)
                        .collect();
                    bucket.insert(INDEX_KEY.to_owned(), keys.join("\n"));
                }
            }
        });
        Ok(())
    }

    pub fn list(scope: &str) -> Result<Vec<String>, KeyStoreError> {
        Ok(with_store(|m| {
            m.get(scope)
                .and_then(|b| b.get(INDEX_KEY))
                .map(|raw| {
                    raw.lines()
                        .filter(|l| !l.is_empty())
                        .map(str::to_owned)
                        .collect()
                })
                .unwrap_or_default()
        }))
    }
}

/// Thin wrapper that routes to the real OS keychain or the stub.
pub struct SecretStore;

impl SecretStore {
    pub fn set(scope: &str, key: &str, value: &str) -> Result<(), KeyStoreError> {
        #[cfg(all(feature = "real-keystore", not(test)))]
        return real::set(scope, key, value);

        #[cfg(any(not(feature = "real-keystore"), test))]
        return stub_impl::set(scope, key, value);
    }

    pub fn get(scope: &str, key: &str) -> Result<Option<String>, KeyStoreError> {
        #[cfg(all(feature = "real-keystore", not(test)))]
        return real::get(scope, key);

        #[cfg(any(not(feature = "real-keystore"), test))]
        return stub_impl::get(scope, key);
    }

    pub fn delete(scope: &str, key: &str) -> Result<(), KeyStoreError> {
        #[cfg(all(feature = "real-keystore", not(test)))]
        return real::delete(scope, key);

        #[cfg(any(not(feature = "real-keystore"), test))]
        return stub_impl::delete(scope, key);
    }

    pub fn list(scope: &str) -> Result<Vec<String>, KeyStoreError> {
        #[cfg(all(feature = "real-keystore", not(test)))]
        return real::list(scope);

        #[cfg(any(not(feature = "real-keystore"), test))]
        return stub_impl::list(scope);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn test_save_and_load_passkey() {
        let store = KeyStore::new();
        let passkey = Passkey {
            credential_id: "cred-1".to_string(),
            rp_id: "example.com".to_string(),
            public_key: "pk-data".to_string(),
        };

        store.save_passkey("example.com", &passkey).await.unwrap();
        let loaded = store.load_passkeys("example.com").await.unwrap();
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0].credential_id, "cred-1");
    }

    #[tokio::test]
    async fn test_reg_state_round_trip() {
        let store = KeyStore::new();
        let state = serde_json::json!({"challenge": "abc123"});

        store.save_reg_state("example.com", state.clone()).await.unwrap();
        let loaded = store.load_reg_state("example.com").await.unwrap();
        assert_eq!(loaded, Some(state));

        let loaded_again = store.load_reg_state("example.com").await.unwrap();
        assert_eq!(loaded_again, None);
    }

    #[test]
    fn secret_store_set_get() {
        let scope = "byok_test_sg";
        SecretStore::set(scope, "api_key", "sk-abc123").unwrap();
        let val = SecretStore::get(scope, "api_key").unwrap();
        assert_eq!(val.as_deref(), Some("sk-abc123"));
    }

    #[test]
    fn secret_store_delete() {
        let scope = "byok_test_del";
        SecretStore::set(scope, "token", "t1").unwrap();
        SecretStore::delete(scope, "token").unwrap();
        assert_eq!(SecretStore::get(scope, "token").unwrap(), None);
    }

    #[test]
    fn secret_store_list() {
        let scope = "byok_test_list";
        SecretStore::set(scope, "k1", "v1").unwrap();
        SecretStore::set(scope, "k2", "v2").unwrap();
        let mut keys = SecretStore::list(scope).unwrap();
        keys.sort();
        assert_eq!(keys, vec!["k1", "k2"]);
    }

    #[test]
    fn secret_store_list_excludes_deleted() {
        let scope = "byok_test_list_del";
        SecretStore::set(scope, "a", "1").unwrap();
        SecretStore::set(scope, "b", "2").unwrap();
        SecretStore::delete(scope, "a").unwrap();
        let keys = SecretStore::list(scope).unwrap();
        assert_eq!(keys, vec!["b"]);
    }
}
