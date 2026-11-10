//! The webview's door to the gateway signer.
//!
//! The signer itself, the app key and the per-install private key live in
//! `crate::gateway_auth` and never cross IPC. These three commands hand the
//! frontend only what it must put on a request: the per-request proof headers
//! and the install token. Main window only (the ACL grants them to `main`; each
//! command also re-checks the caller's label, as `secret_set` does).

use std::collections::HashMap;

/// Largest body the webview may have signed. The gateway caps request bodies
/// well below this (`GATEWAY_MAX_UADP_BYTES` is 10 MB for responses, JSON
/// requests are small).
const MAX_BODY_BYTES: usize = 16 * 1024 * 1024;

/// Validate what the webview asks to have signed; returns the method upper-cased.
///
/// The path must be a gateway route (`/v1/...`) made of plain URL characters, so
/// the webview cannot obtain a signature over an arbitrary string, and nothing
/// in it can add a line to the canonical string (which is newline-separated).
/// `/v1/install/` is the signer's own: enrolment and refresh happen in Rust.
/// `/v1/auth/` is Sentinel's: the webview never calls Sentinel (Rust does, with
/// the app signature only), and the same app key would make a gateway signature
/// usable there.
fn check_request(method: &str, path: &str, body: &str) -> Result<String, String> {
    let method = method.to_ascii_uppercase();
    if !matches!(method.as_str(), "GET" | "POST" | "PUT" | "PATCH" | "DELETE") {
        return Err("unsupported method".into());
    }
    if !path.starts_with("/v1/") || path.starts_with("/v1/install/") || path.starts_with("/v1/auth/") {
        return Err("path must be a gateway route under /v1/".into());
    }
    if path.len() > 2048 || path.chars().any(|c| c.is_control() || c.is_whitespace() || !c.is_ascii()) {
        return Err("path must be plain ASCII without whitespace".into());
    }
    if body.len() > MAX_BODY_BYTES {
        return Err("body is too large".into());
    }
    Ok(method)
}

/// Every header to add to one gateway request: `X-Gateway-Sig` (when this build
/// carries the app key), `X-Astral-Install` and `X-Astral-Install-Sig` (those
/// available; the first call enrols the install). `body` is the exact string the
/// frontend will send, empty for none. `origin` is the scheme://host[:port] of
/// the URL the webview is about to call: only the gateway this build talks to
/// gets headers (anything else is an error, and nothing is enrolled or touched),
/// so a dev webview pointed at a local gateway cannot make Rust present, and then
/// discard, a production token there.
#[tauri::command]
pub async fn gateway_auth_headers(
    webview: tauri::Webview,
    method: String,
    path: String,
    body: String,
    origin: String,
) -> Result<HashMap<String, String>, String> {
    crate::devmcp::main_only(&webview)?;
    let method = check_request(&method, &path, &body)?;
    let base = crate::agent_runtime::mind::AstralMind::gateway_base_url();
    let headers = crate::gateway_auth::global().headers_for_origin(&base, &origin, &method, &path, body.as_bytes()).await?;
    Ok(headers.into_iter().collect())
}

/// The webview got a 401 with `error: "install_required" | "install_invalid"`;
/// `reason` is that body's `retry`. `"enrol"` drops the stored token (the key
/// stays) and returns `true` (a retry is worthwhile); `"never"` marks the
/// install revoked for this launch only (memory, never the keychain) and
/// returns `false`.
#[tauri::command]
pub async fn gateway_auth_invalidate(webview: tauri::Webview, reason: String) -> Result<bool, String> {
    crate::devmcp::main_only(&webview)?;
    crate::gateway_auth::global().invalidate(&reason).await
}

/// The webview got a `clock_skew` refusal. It supplies no time: Rust reads the
/// gateway's own clock (the `Date` header of `/health`) and keeps the offset in
/// memory, within 24 h and at most once per 30 s. A time the webview could pick
/// would let a script date signatures into the future and replay them later.
#[tauri::command]
pub async fn gateway_auth_clock(webview: tauri::Webview) -> Result<(), String> {
    crate::devmcp::main_only(&webview)?;
    let base = crate::agent_runtime::mind::AstralMind::gateway_base_url();
    crate::gateway_auth::global().resync_clock(&base).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_path_outside_v1_is_refused() {
        for path in ["", "/", "/health", "/v2/llm", "v1/llm", "http://evil.example/v1/llm", "//v1/llm", "/auth/verify", "/V1/llm", "/x/v1/llm"] {
            assert!(check_request("POST", path, "{}").is_err(), "{path:?} must be refused");
        }
    }

    #[test]
    fn a_path_cannot_smuggle_a_new_canonical_line() {
        for path in ["/v1/llm\n1\n", "/v1/llm\r\nX: y", "/v1/llm with space", "/v1/llm\0", "/v1/\u{e9}"] {
            assert!(check_request("POST", path, "").is_err(), "{path:?} must be refused");
        }
    }

    #[test]
    fn the_signers_own_routes_are_not_signable_from_the_webview() {
        assert!(check_request("POST", "/v1/install/enroll", "{}").is_err());
        assert!(check_request("POST", "/v1/install/refresh", "{}").is_err());
    }

    #[test]
    fn sentinels_routes_are_not_signable_from_the_webview() {
        for path in ["/v1/auth/challenge", "/v1/auth/register", "/v1/auth/verify", "/v1/auth/"] {
            assert!(check_request("POST", path, "{}").is_err(), "{path} must be refused");
        }
        assert!(check_request("POST", "/v1/authority", "{}").is_ok(), "only the /v1/auth/ prefix is Sentinel's");
    }

    #[test]
    fn gateway_routes_pass_and_the_method_is_normalised() {
        assert_eq!(check_request("post", "/v1/llm", "{}").as_deref(), Ok("POST"));
        assert_eq!(check_request("GET", "/v1/quota?scope=device", "").as_deref(), Ok("GET"));
        assert!(check_request("TRACE", "/v1/llm", "").is_err());
        assert!(check_request("POST", "/v1/llm", &"x".repeat(MAX_BODY_BYTES + 1)).is_err());
    }
}
