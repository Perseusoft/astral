//! WebAuthn registration and assertion logic.
//!
//! Wraps the passkey lifecycle: register a new passkey for a service,
//! complete registration after biometric prompt, and sign UADP tokens.

use crate::keystore::KeyStore;
use crate::token::UadpToken;
use serde::{Deserialize, Serialize};

/// Errors that can occur during identity broker operations.
#[derive(Debug, thiserror::Error)]
pub enum IdentityError {
    #[error("registration state not found for service: {0}")]
    RegStateNotFound(String),

    #[error("no passkeys found for service: {0}")]
    NoPasskeysFound(String),

    #[error("keystore error: {0}")]
    KeyStore(String),

    #[error("webauthn error: {0}")]
    WebAuthn(String),

    #[error("token signing error: {0}")]
    Signing(String),
}

/// Challenge response returned to the frontend to begin registration.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreationChallengeResponse {
    /// Opaque challenge bytes encoded as base64.
    pub challenge: String,
    /// The relying party (service) domain.
    pub rp_id: String,
}

/// Credential data received from the authenticator after registration.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RegisterPublicKeyCredential {
    /// Credential ID.
    pub id: String,
    /// Attestation object (base64-encoded).
    pub attestation_object: String,
    /// Client data JSON (base64-encoded).
    pub client_data_json: String,
}

/// Stored passkey record for a service.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Passkey {
    /// Credential ID.
    pub credential_id: String,
    /// The service domain this passkey is bound to.
    pub rp_id: String,
    /// Public key bytes (base64-encoded).
    pub public_key: String,
}

/// Core identity broker that manages passkey registration and UADP token signing.
pub struct IdentityBroker {
    keystore: KeyStore,
}

impl IdentityBroker {
    /// Create a new IdentityBroker with the given keystore.
    pub fn new(keystore: KeyStore) -> Self {
        Self { keystore }
    }

    /// Begin passkey registration for a service domain.
    ///
    /// Returns a challenge that must be sent to the service's
    /// `/uadp/v1/auth/register` endpoint.
    pub async fn register_begin(
        &self,
        service_domain: &str,
    ) -> Result<CreationChallengeResponse, IdentityError> {
        // Generate a random challenge using ring
        let mut challenge_bytes = vec![0u8; 32];
        let rng = ring::rand::SystemRandom::new();
        ring::rand::SecureRandom::fill(&rng, &mut challenge_bytes)
            .map_err(|e| IdentityError::WebAuthn(format!("failed to generate challenge: {e}")))?;

        let challenge = base64_encode(&challenge_bytes);

        // Save registration state so we can complete later
        let reg_state = serde_json::json!({
            "challenge": challenge,
            "rp_id": service_domain,
        });
        self.keystore
            .save_reg_state(service_domain, reg_state)
            .await
            .map_err(|e| IdentityError::KeyStore(e.to_string()))?;

        Ok(CreationChallengeResponse {
            challenge,
            rp_id: service_domain.to_string(),
        })
    }

    /// Complete passkey registration after the OS biometric prompt.
    ///
    /// Stores the new passkey in the keystore for future token signing.
    pub async fn register_complete(
        &self,
        service_domain: &str,
        reg_response: RegisterPublicKeyCredential,
    ) -> Result<Passkey, IdentityError> {
        // Verify we have a pending registration
        let _state = self
            .keystore
            .load_reg_state(service_domain)
            .await
            .map_err(|e| IdentityError::KeyStore(e.to_string()))?
            .ok_or_else(|| IdentityError::RegStateNotFound(service_domain.to_string()))?;

        // In a full implementation, we would verify the attestation here.
        // For M1, we accept the credential and store it.
        let passkey = Passkey {
            credential_id: reg_response.id,
            rp_id: service_domain.to_string(),
            public_key: reg_response.attestation_object,
        };

        self.keystore
            .save_passkey(service_domain, &passkey)
            .await
            .map_err(|e| IdentityError::KeyStore(e.to_string()))?;

        Ok(passkey)
    }

    /// Sign a UADP token for the given service and scopes.
    ///
    /// This is called before every data request to a UADP service.
    /// On a real device, this triggers the OS biometric prompt.
    pub async fn sign_uadp_token(
        &self,
        service_domain: &str,
        scopes: Vec<String>,
    ) -> Result<UadpToken, IdentityError> {
        let passkeys = self
            .keystore
            .load_passkeys(service_domain)
            .await
            .map_err(|e| IdentityError::KeyStore(e.to_string()))?;

        if passkeys.is_empty() {
            return Err(IdentityError::NoPasskeysFound(
                service_domain.to_string(),
            ));
        }

        // In a full implementation, we would perform a WebAuthn assertion here,
        // triggering the OS biometric prompt and signing with the private key
        // inside the Secure Enclave / TPM. For M1, we create a placeholder token.
        let now = chrono::Utc::now().timestamp() as u64;
        let token = UadpToken {
            service: service_domain.to_string(),
            scopes,
            signature: format!("placeholder-sig-{}", now),
            issued_at: now,
            expires_at: now + 3600, // 1 hour default
        };

        Ok(token)
    }
}

/// Simple hex encoding helper. In production, this would use proper base64url encoding.
fn base64_encode(data: &[u8]) -> String {
    data.iter()
        .map(|b| format!("{:02x}", b))
        .collect::<String>()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn test_register_begin_returns_challenge() {
        let keystore = KeyStore::new();
        let broker = IdentityBroker::new(keystore);
        let result = broker.register_begin("example.com").await;
        assert!(result.is_ok());
        let ccr = result.unwrap();
        assert_eq!(ccr.rp_id, "example.com");
        assert!(!ccr.challenge.is_empty());
    }

    #[tokio::test]
    async fn test_sign_token_fails_without_passkeys() {
        let keystore = KeyStore::new();
        let broker = IdentityBroker::new(keystore);
        let result = broker
            .sign_uadp_token("example.com", vec!["read".to_string()])
            .await;
        assert!(result.is_err());
    }
}
