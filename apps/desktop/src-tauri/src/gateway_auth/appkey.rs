//! The app key: a secret compiled into official Astral builds.
//!
//! `build.rs` reads `ASTRAL_GATEWAY_APP_KEY` and `ASTRAL_GATEWAY_APP_KID` and
//! writes the key into `OUT_DIR` XOR-masked with a random per-build mask, so
//! `strings` on the binary does not show it. It is unmasked only in memory, when
//! a request is signed. This is friction against casual extraction, not a vault:
//! anyone who can run the app can read its memory. What the key buys is that a
//! caller that is not an Astral build cannot spend the gateway's budget just by
//! knowing the URL.
//!
//! Debug builds may take the same two names from the runtime environment
//! (`.env`); release builds never read the key from the environment.
//!
//! The key and a full signature are never logged, never returned over IPC, and
//! the key is registered with `astral_mcp::redact` so it cannot appear in MCP
//! output either.

include!(concat!(env!("OUT_DIR"), "/gateway_app_key.rs"));

/// Shortest app key accepted (the server enforces the same floor).
pub const MIN_KEY_CHARS: usize = 32;

/// An app key and the id the server knows it by.
#[derive(Clone)]
pub struct AppKey {
    kid: String,
    secret: Vec<u8>,
}

impl std::fmt::Debug for AppKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AppKey").field("kid", &self.kid).field("secret", &"<redacted>").finish()
    }
}

/// `[A-Za-z0-9_-]{1,16}`.
pub fn kid_is_valid(kid: &str) -> bool {
    (1..=16).contains(&kid.len()) && kid.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

impl AppKey {
    /// Validate and wrap. `None` when the kid or the key is malformed.
    pub fn new(kid: &str, secret: &str) -> Option<Self> {
        let well_formed = secret.chars().count() >= MIN_KEY_CHARS && !secret.chars().any(|c| c.is_whitespace() || c.is_control());
        (kid_is_valid(kid) && well_formed).then(|| Self { kid: kid.to_owned(), secret: secret.as_bytes().to_vec() })
    }

    pub fn kid(&self) -> &str {
        &self.kid
    }

    pub(super) fn secret_bytes(&self) -> &[u8] {
        &self.secret
    }

    /// The secret as text, for `redact::set_literal_secrets` only.
    pub(super) fn secret_text(&self) -> String {
        String::from_utf8_lossy(&self.secret).into_owned()
    }

    /// The key this build carries, if any: the compiled-in one, and in a debug
    /// build the runtime environment as a fallback.
    pub fn from_build() -> Option<Self> {
        if let Some(key) = Self::compiled_in() {
            return Some(key);
        }
        #[cfg(debug_assertions)]
        {
            let var = |name: &str| std::env::var(name).ok().map(|v| v.trim().to_owned()).filter(|v| !v.is_empty());
            if let (Some(secret), Some(kid)) = (var("ASTRAL_GATEWAY_APP_KEY"), var("ASTRAL_GATEWAY_APP_KID")) {
                let parsed = Self::new(&kid, &secret);
                if parsed.is_none() {
                    tracing::warn!("[gateway] ASTRAL_GATEWAY_APP_KEY / _KID in the environment are malformed; requests go unsigned");
                }
                return parsed;
            }
        }
        None
    }

    /// Unmask the compiled-in key. `black_box` keeps the optimiser from folding
    /// the XOR into a plaintext constant in the binary.
    pub(super) fn compiled_in() -> Option<Self> {
        let masked = std::hint::black_box(&APP_KEY_MASKED[..]);
        let mask = std::hint::black_box(&APP_KEY_MASK[..]);
        if masked.is_empty() || masked.len() != mask.len() {
            return None;
        }
        let secret: Vec<u8> = masked.iter().zip(mask).map(|(a, b)| a ^ b).collect();
        let text = String::from_utf8(secret).ok()?;
        Self::new(APP_KID, &text)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_short_or_malformed_key_is_refused() {
        assert!(AppKey::new("k1", &"a".repeat(MIN_KEY_CHARS - 1)).is_none());
        assert!(AppKey::new("k1", &"a".repeat(MIN_KEY_CHARS)).is_some());
        assert!(AppKey::new("", &"a".repeat(40)).is_none());
        assert!(AppKey::new("has space", &"a".repeat(40)).is_none());
        assert!(AppKey::new(&"k".repeat(17), &"a".repeat(40)).is_none());
        assert!(AppKey::new("k1", &format!("{}\n", "a".repeat(40))).is_none(), "a trailing newline is a paste mistake, not part of the key");
    }

    #[test]
    fn debug_output_never_shows_the_key() {
        let secret = "debug-output-secret-".repeat(3);
        let key = AppKey::new("k1", &secret).expect("valid");
        let shown = format!("{key:?}");
        assert!(!shown.contains(&secret) && !shown.contains("debug-output-secret"), "{shown}");
        assert!(shown.contains("k1"));
    }
}
