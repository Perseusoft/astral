//! Gateway request signing.
//!
//! The Astral Gateway's cost-bearing routes (/v1/llm, /v1/agent/action,
//! /v1/tts) require an `X-Gateway-Sig: <unix_ms>.<hmac_hex>` header signed
//! with GATEWAY_API_KEY. The key must never reach the TS layer, so this
//! command hands the frontend a *signature* instead — it expires in 30s on
//! the gateway side, so capturing it in DevTools is useless.

/// Produce a fresh `<timestamp>.<hmac_hex>` gateway signature.
/// Returns an empty string when GATEWAY_API_KEY is not configured
/// (the gateway skips verification in that case too).
#[tauri::command]
pub async fn gateway_sign() -> String {
    let key = std::env::var("GATEWAY_API_KEY").unwrap_or_default();
    if key.is_empty() {
        return String::new();
    }
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_millis()
        .to_string();
    let hmac_key = ring::hmac::Key::new(ring::hmac::HMAC_SHA256, key.as_bytes());
    let sig = ring::hmac::sign(&hmac_key, ts.as_bytes());
    let hex: String = sig.as_ref().iter().map(|b| format!("{:02x}", b)).collect();
    format!("{}.{}", ts, hex)
}
