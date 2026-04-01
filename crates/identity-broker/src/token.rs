//! UADP token structure and serialization.
//!
//! A UadpToken is attached to every request to a UADP service. It carries
//! the service domain, granted scopes, a cryptographic signature, and timestamps.

use serde::{Deserialize, Serialize};

/// A signed UADP authentication token.
///
/// Attached as `Authorization: UADP <serialized>` header on every
/// request to a UADP-compliant service endpoint.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UadpToken {
    /// The service domain this token is valid for.
    pub service: String,
    /// The granted permission scopes (e.g., "read:feed", "write:post").
    pub scopes: Vec<String>,
    /// Cryptographic signature from the passkey assertion.
    pub signature: String,
    /// Unix timestamp when the token was issued.
    pub issued_at: u64,
    /// Unix timestamp when the token expires.
    pub expires_at: u64,
}

impl UadpToken {
    /// Serialize the token to a JSON string for use in HTTP headers.
    pub fn serialize(&self) -> Result<String, serde_json::Error> {
        serde_json::to_string(self)
    }

    /// Deserialize a token from a JSON string.
    pub fn deserialize(data: &str) -> Result<Self, serde_json::Error> {
        serde_json::from_str(data)
    }

    /// Check whether the token has expired based on the current time.
    pub fn is_expired(&self) -> bool {
        let now = chrono::Utc::now().timestamp() as u64;
        now >= self.expires_at
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_serialize_round_trip() {
        let token = UadpToken {
            service: "example.com".to_string(),
            scopes: vec!["read:feed".to_string()],
            signature: "sig-abc".to_string(),
            issued_at: 1000,
            expires_at: 2000,
        };

        let serialized = token.serialize().unwrap();
        let deserialized = UadpToken::deserialize(&serialized).unwrap();
        assert_eq!(deserialized.service, "example.com");
        assert_eq!(deserialized.scopes, vec!["read:feed"]);
    }

    #[test]
    fn test_is_expired() {
        let token = UadpToken {
            service: "example.com".to_string(),
            scopes: vec![],
            signature: "sig".to_string(),
            issued_at: 0,
            expires_at: 1, // expired long ago
        };
        assert!(token.is_expired());
    }
}
