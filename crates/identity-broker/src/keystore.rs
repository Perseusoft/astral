//! In-memory key storage for passkeys and registration state.
//!
//! This is a placeholder implementation for M1. In production, keys are stored
//! in platform-specific secure storage (Secure Enclave, TPM, StrongBox).

use crate::webauthn::Passkey;
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::RwLock;

/// Errors that can occur during keystore operations.
#[derive(Debug, thiserror::Error)]
pub enum KeyStoreError {
    #[error("failed to serialize data: {0}")]
    Serialization(String),

    #[error("storage error: {0}")]
    Storage(String),
}

/// In-memory keystore for passkeys and registration state.
///
/// Stores passkeys per service domain. Thread-safe via `Arc<RwLock>`.
/// In production, this will be backed by platform-specific secure storage.
#[derive(Clone)]
pub struct KeyStore {
    passkeys: Arc<RwLock<HashMap<String, Vec<Passkey>>>>,
    reg_states: Arc<RwLock<HashMap<String, serde_json::Value>>>,
}

impl KeyStore {
    /// Create a new empty in-memory keystore.
    pub fn new() -> Self {
        Self {
            passkeys: Arc::new(RwLock::new(HashMap::new())),
            reg_states: Arc::new(RwLock::new(HashMap::new())),
        }
    }

    /// Save a passkey for the given service domain.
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

    /// Load all passkeys for the given service domain.
    pub async fn load_passkeys(
        &self,
        service_domain: &str,
    ) -> Result<Vec<Passkey>, KeyStoreError> {
        let store = self.passkeys.read().await;
        Ok(store.get(service_domain).cloned().unwrap_or_default())
    }

    /// Save registration state for an in-progress passkey registration.
    pub async fn save_reg_state(
        &self,
        service_domain: &str,
        state: serde_json::Value,
    ) -> Result<(), KeyStoreError> {
        let mut store = self.reg_states.write().await;
        store.insert(service_domain.to_string(), state);
        Ok(())
    }

    /// Load and remove registration state for the given service domain.
    ///
    /// Returns `None` if no registration is in progress for this domain.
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

        // Second load should return None (consumed)
        let loaded_again = store.load_reg_state("example.com").await.unwrap();
        assert_eq!(loaded_again, None);
    }
}
