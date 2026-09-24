//! Gateway request signing.
//!
//! The Astral Gateway's cost-bearing routes (/v1/llm, /v1/agent/action,
//! /v1/tts) require an `X-Gateway-Sig: <unix_ms>.<hmac_hex>` header signed
//! with GATEWAY_API_KEY. The key must never reach the TS layer, so this
//! command hands the frontend a *signature* instead — it expires in 30s on
//! the gateway side, so capturing it in DevTools is useless.

/// Name of the signature header the gateway validates.
/// See `packages/astral-gateway/src/middleware/gateway-sig.ts`.
pub const GATEWAY_SIG_HEADER: &str = "X-Gateway-Sig";

/// Mint a fresh `<unix_ms>.<hmac_hex>` gateway signature.
///
/// Returns `None` when GATEWAY_API_KEY is not configured — the gateway skips
/// verification in that case too, so callers should then send no header at all.
///
/// This is the single implementation: Rust callers (e.g. the mind's free-tier
/// gateway fallback) use it directly instead of hopping through IPC, and the
/// `gateway_sign` command below is a thin wrapper for the frontend.
pub fn sign() -> Option<String> {
    let key = std::env::var("GATEWAY_API_KEY").unwrap_or_default();
    if key.is_empty() {
        return None;
    }
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or_default()
        .to_string();
    let hmac_key = ring::hmac::Key::new(ring::hmac::HMAC_SHA256, key.as_bytes());
    let sig = ring::hmac::sign(&hmac_key, ts.as_bytes());
    let hex: String = sig.as_ref().iter().map(|b| format!("{:02x}", b)).collect();
    Some(format!("{}.{}", ts, hex))
}

/// Produce a fresh `<timestamp>.<hmac_hex>` gateway signature.
/// Returns an empty string when GATEWAY_API_KEY is not configured
/// (the gateway skips verification in that case too).
#[tauri::command]
pub async fn gateway_sign() -> String {
    sign().unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    // One test, because both halves mutate the same process-wide env var and
    // Rust runs tests in parallel threads.
    #[test]
    fn sign_returns_none_without_a_key_and_a_signature_with_one() {
        std::env::remove_var("GATEWAY_API_KEY");
        assert!(sign().is_none(), "no key configured must mean no header");

        std::env::set_var("GATEWAY_API_KEY", "x".repeat(32));
        let sig = sign().expect("a key is configured");
        std::env::remove_var("GATEWAY_API_KEY");

        let (ts, hex) = sig.split_once('.').expect("format is <unix_ms>.<hmac_hex>");
        assert!(ts.parse::<u64>().is_ok(), "timestamp must be numeric: {ts}");
        // HMAC-SHA256 hex digest is 64 characters.
        assert_eq!(hex.len(), 64);
        assert!(hex.chars().all(|c| c.is_ascii_hexdigit()));
    }
}
