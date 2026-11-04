//! Where pairing tokens live.
//!
//! Production: the OS keychain through `identity_broker::SecretStore`, scope
//! [`crate::KEYCHAIN_SCOPE`] (`"plugin"`), key = plugin id. Nothing else in
//! Astral writes that scope, and no IPC command reads it: `secret_set` /
//! `secret_delete` refuse it (their allowlist is `byok`, `uadp`, `session`).
//!
//! [`MemoryVault`] exists for tests — the keychain is a user-visible side
//! effect a test suite must not have.

use crate::client::Token;
use crate::{valid_plugin_id, PluginError, KEYCHAIN_SCOPE};
use std::collections::HashMap;
use std::sync::Mutex;

/// A token store.
///
/// Implementations may block (a keychain can prompt the user); the broker
/// only calls them from `spawn_blocking`.
pub trait TokenVault: Send + Sync {
    /// The token for `plugin_id`, if any.
    ///
    /// # Errors
    ///
    /// [`PluginError::Storage`] when the store fails.
    fn get(&self, plugin_id: &str) -> Result<Option<Token>, PluginError>;

    /// Store the token for `plugin_id`.
    ///
    /// # Errors
    ///
    /// [`PluginError::Storage`] when the store fails.
    fn set(&self, plugin_id: &str, token: &Token) -> Result<(), PluginError>;

    /// Forget the token for `plugin_id` (absent is not an error).
    ///
    /// # Errors
    ///
    /// [`PluginError::Storage`] when the store fails.
    fn delete(&self, plugin_id: &str) -> Result<(), PluginError>;
}

fn check_id(id: &str) -> Result<(), PluginError> {
    if valid_plugin_id(id) {
        Ok(())
    } else {
        Err(PluginError::Storage("invalid plugin id".into()))
    }
}

/// The OS keychain.
#[derive(Debug, Default, Clone, Copy)]
pub struct KeychainVault;

impl TokenVault for KeychainVault {
    fn get(&self, plugin_id: &str) -> Result<Option<Token>, PluginError> {
        check_id(plugin_id)?;
        identity_broker::SecretStore::get(KEYCHAIN_SCOPE, plugin_id)
            .map(|v| v.and_then(|s| Token::parse(&s)))
            .map_err(|e| PluginError::Storage(e.to_string()))
    }

    fn set(&self, plugin_id: &str, token: &Token) -> Result<(), PluginError> {
        check_id(plugin_id)?;
        identity_broker::SecretStore::set(KEYCHAIN_SCOPE, plugin_id, token.expose())
            .map_err(|e| PluginError::Storage(e.to_string()))
    }

    fn delete(&self, plugin_id: &str) -> Result<(), PluginError> {
        check_id(plugin_id)?;
        identity_broker::SecretStore::delete(KEYCHAIN_SCOPE, plugin_id).map_err(|e| PluginError::Storage(e.to_string()))
    }
}

/// An in-memory store (tests).
#[derive(Debug, Default)]
pub struct MemoryVault {
    tokens: Mutex<HashMap<String, Token>>,
}

impl MemoryVault {
    fn map(&self) -> std::sync::MutexGuard<'_, HashMap<String, Token>> {
        self.tokens.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }
}

impl TokenVault for MemoryVault {
    fn get(&self, plugin_id: &str) -> Result<Option<Token>, PluginError> {
        check_id(plugin_id)?;
        Ok(self.map().get(plugin_id).cloned())
    }

    fn set(&self, plugin_id: &str, token: &Token) -> Result<(), PluginError> {
        check_id(plugin_id)?;
        self.map().insert(plugin_id.to_owned(), token.clone());
        Ok(())
    }

    fn delete(&self, plugin_id: &str) -> Result<(), PluginError> {
        check_id(plugin_id)?;
        self.map().remove(plugin_id);
        Ok(())
    }
}
