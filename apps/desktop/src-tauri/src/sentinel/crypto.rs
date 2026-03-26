//! Connector token encryption and decryption using AES-256-GCM.
//!
//! Keys are derived from the user's passkey secret via HKDF-SHA256 so the
//! server never has access to plaintext tokens.

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use ring::aead::{self, Aad, BoundKey, Nonce, NonceSequence, NONCE_LEN};
use ring::error::Unspecified;
use ring::hkdf;
use ring::rand::{SecureRandom, SystemRandom};

/// Errors originating from the crypto module.
#[derive(Debug, thiserror::Error)]
pub enum CryptoError {
    /// A low-level ring operation failed.
    #[error("Cryptographic operation failed")]
    RingError,

    /// Base64 decoding failed.
    #[error("Base64 decode error: {0}")]
    Base64Error(#[from] base64::DecodeError),

    /// The decrypted payload is not valid UTF-8.
    #[error("UTF-8 decode error: {0}")]
    Utf8Error(#[from] std::string::FromUtf8Error),
}

impl From<Unspecified> for CryptoError {
    fn from(_: Unspecified) -> Self {
        CryptoError::RingError
    }
}

/// Result alias for the crypto module.
pub type Result<T> = std::result::Result<T, CryptoError>;

// ---------------------------------------------------------------------------
// One-shot nonce helper (ring requires a NonceSequence even for one-shot use)
// ---------------------------------------------------------------------------

/// A nonce sequence that yields a single nonce and then fails.
struct OneNonce(Option<[u8; NONCE_LEN]>);

impl OneNonce {
    fn new(bytes: [u8; NONCE_LEN]) -> Self {
        Self(Some(bytes))
    }
}

impl NonceSequence for OneNonce {
    fn advance(&mut self) -> std::result::Result<Nonce, Unspecified> {
        self.0
            .take()
            .map(|b| Nonce::assume_unique_for_key(b))
            .ok_or(Unspecified)
    }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/// Derive an AES-256-GCM key from a passkey secret using HKDF-SHA256.
///
/// Returns a 32-byte key suitable for use with [`encrypt_token`] and
/// [`decrypt_token`].
pub fn derive_key(passkey_secret: &[u8], salt: &[u8]) -> Result<Vec<u8>> {
    let salt = hkdf::Salt::new(hkdf::HKDF_SHA256, salt);
    let prk = salt.extract(passkey_secret);

    let info = &["astral-sentinel-connector-key".as_bytes()];
    let okm = prk.expand(info, &aead::AES_256_GCM).map_err(|_| CryptoError::RingError)?;

    let mut key_bytes = vec![0u8; 32];
    okm.fill(&mut key_bytes).map_err(|_| CryptoError::RingError)?;
    Ok(key_bytes)
}

/// Encrypt a plaintext token string with AES-256-GCM.
///
/// Returns `(encrypted_base64, iv_base64)`.
pub fn encrypt_token(token: &str, key: &[u8]) -> Result<(String, String)> {
    let rng = SystemRandom::new();

    // Generate a random 96-bit IV.
    let mut iv_bytes = [0u8; NONCE_LEN];
    rng.fill(&mut iv_bytes)?;

    let unbound_key = aead::UnboundKey::new(&aead::AES_256_GCM, key)?;
    let nonce_seq = OneNonce::new(iv_bytes);
    let mut sealing_key = aead::SealingKey::new(unbound_key, nonce_seq);

    // ring appends the tag in-place, so start with the plaintext in the buffer.
    let mut in_out = token.as_bytes().to_vec();
    sealing_key
        .seal_in_place_append_tag(Aad::empty(), &mut in_out)?;

    let encrypted_b64 = B64.encode(&in_out);
    let iv_b64 = B64.encode(iv_bytes);

    Ok((encrypted_b64, iv_b64))
}

/// Decrypt a token previously encrypted with [`encrypt_token`].
///
/// `encrypted_b64` is the ciphertext+tag (base64) and `iv_b64` is the IV
/// (base64).
pub fn decrypt_token(encrypted_b64: &str, iv_b64: &str, key: &[u8]) -> Result<String> {
    let mut ciphertext = B64.decode(encrypted_b64)?;
    let iv_bytes_vec = B64.decode(iv_b64)?;

    let mut iv_array = [0u8; NONCE_LEN];
    if iv_bytes_vec.len() != NONCE_LEN {
        return Err(CryptoError::RingError);
    }
    iv_array.copy_from_slice(&iv_bytes_vec);

    let unbound_key = aead::UnboundKey::new(&aead::AES_256_GCM, key)?;
    let nonce_seq = OneNonce::new(iv_array);
    let mut opening_key = aead::OpeningKey::new(unbound_key, nonce_seq);

    let plaintext = opening_key
        .open_in_place(Aad::empty(), &mut ciphertext)?;

    Ok(String::from_utf8(plaintext.to_vec())?)
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn derive_key_produces_32_bytes() {
        let secret = b"test-passkey-secret";
        let salt = b"test-salt";
        let key = derive_key(secret, salt).expect("key derivation should succeed");
        assert_eq!(key.len(), 32);
    }

    #[test]
    fn derive_key_is_deterministic() {
        let secret = b"passkey-abc";
        let salt = b"salt-xyz";
        let k1 = derive_key(secret, salt).unwrap();
        let k2 = derive_key(secret, salt).unwrap();
        assert_eq!(k1, k2);
    }

    #[test]
    fn derive_key_different_inputs_differ() {
        let k1 = derive_key(b"secret-a", b"salt").unwrap();
        let k2 = derive_key(b"secret-b", b"salt").unwrap();
        assert_ne!(k1, k2);
    }

    #[test]
    fn encrypt_decrypt_roundtrip() {
        let key = derive_key(b"my-passkey", b"my-salt").unwrap();
        let token = "gh_abc123_very_secret_token";

        let (encrypted, iv) = encrypt_token(token, &key).expect("encryption should succeed");

        // Encrypted output should differ from plaintext.
        assert_ne!(encrypted, token);

        let decrypted = decrypt_token(&encrypted, &iv, &key).expect("decryption should succeed");
        assert_eq!(decrypted, token);
    }

    #[test]
    fn decrypt_with_wrong_key_fails() {
        let key_a = derive_key(b"key-a", b"salt").unwrap();
        let key_b = derive_key(b"key-b", b"salt").unwrap();

        let (encrypted, iv) = encrypt_token("secret", &key_a).unwrap();
        let result = decrypt_token(&encrypted, &iv, &key_b);
        assert!(result.is_err());
    }

    #[test]
    fn encrypt_produces_unique_ivs() {
        let key = derive_key(b"k", b"s").unwrap();
        let (_, iv1) = encrypt_token("tok", &key).unwrap();
        let (_, iv2) = encrypt_token("tok", &key).unwrap();
        // Two encryptions of the same plaintext should produce different IVs.
        assert_ne!(iv1, iv2);
    }
}
