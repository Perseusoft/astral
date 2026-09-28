//! BYOK commands exposed to the webview.
//!
//! The keys themselves never cross this boundary — `identity_broker` writes
//! them into the OS keychain and `llm-client` reads them back inside Rust,
//! immediately before a request. What *does* cross it is the ability to
//! **spend** a key, and that is what this module narrows.

use llm_client::{LlmClient, Provider};
use serde_json::{json, Value};
use std::str::FromStr;
use std::sync::OnceLock;

static CLIENT: OnceLock<LlmClient> = OnceLock::new();

fn client() -> &'static LlmClient {
    CLIENT.get_or_init(LlmClient::default)
}

/// The longest model id this command will pass to a provider.
const MAX_MODEL_LEN: usize = 128;

/// Tokens the key-test probe is allowed to burn. Enough for a provider to
/// answer at all, not enough to be worth stealing the call for.
const PROBE_MAX_TOKENS: u32 = 5;

/// Accept a caller-supplied model id, or refuse it.
///
/// Model ids are vendor slugs — `meta-llama/llama-3.3-70b-instruct`,
/// `gpt-4o-mini`, `claude-3-5-sonnet-20241022`. Anything outside that alphabet
/// is not a model id, and this value is interpolated into a request made with
/// the user's own credential.
fn validated_model(body: &Value) -> Result<String, String> {
    let model = body
        .get("model")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or_default();

    if model.is_empty() {
        return Err("a model id is required".into());
    }
    if model.len() > MAX_MODEL_LEN {
        return Err("model id is too long".into());
    }
    if !model
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | ':' | '/'))
    {
        return Err("model id contains invalid characters".into());
    }
    // `/` and `.` are both legitimate in a model id
    // (`meta-llama/llama-3.3-70b-instruct`), so the alphabet above cannot
    // exclude `..` on its own. No provider has ever named a model with it, and
    // this value is interpolated into a URL-adjacent request body, so it is
    // refused rather than reasoned about.
    if model.contains("..") {
        return Err("model id contains invalid characters".into());
    }
    Ok(model.to_owned())
}

/// The request body this command will actually send, built here rather than
/// forwarded.
///
/// The caller names a model; everything else is fixed. Nothing a caller writes
/// reaches the provider as prompt text.
fn probe_body(model: String) -> Value {
    json!({
        "model": model,
        "messages": [{ "role": "user", "content": "ping" }],
        "max_tokens": PROBE_MAX_TOKENS,
    })
}

/// Verify that the stored key for `provider` works, by sending a fixed
/// five-token probe.
///
/// This is the "Test" button in BYOK settings and it is the command's only
/// purpose. The chat path does **not** come through here — it goes through
/// `LlmClient` inside `AstralMind`, in Rust, and never over IPC.
///
/// `body` used to be forwarded to the provider whole. That made this a general
/// "spend the user's key on any prompt you like" primitive available to
/// anything executing in the webview, with the answer handed back to the
/// caller. The key was never readable, but it was arbitrarily *usable*, which
/// costs the user money on their own account and leaks whatever the prompt was
/// told to say. Now only `body.model` is read, is validated as a model id, and
/// the rest of the request is constructed above.
///
/// The response is still returned in full: the settings card reads
/// `choices[0].message.content` to decide whether the key works, and a probe
/// reply of at most five tokens carries nothing the caller did not already
/// know it asked for.
#[tauri::command]
pub async fn byok_llm_complete(provider: String, body: Value) -> Result<Value, String> {
    let p = Provider::from_str(&provider).map_err(|e| e.to_string())?;
    let model = validated_model(&body)?;
    client()
        .complete(p, probe_body(model))
        .await
        .map_err(|e| e.to_string())
}

/// Whether a key is stored for `provider`. Returns a boolean, never the key.
#[tauri::command]
pub async fn byok_llm_has_key(provider: String) -> Result<bool, String> {
    // Validate the provider string first so callers get a clear error on typo.
    let p = Provider::from_str(&provider).map_err(|e| e.to_string())?;
    let result = identity_broker::SecretStore::get("byok", p.as_str())
        .map_err(|e| e.to_string())?;
    Ok(result.is_some())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_real_model_id_is_accepted_unchanged() {
        for id in [
            "meta-llama/llama-3.3-70b-instruct",
            "gpt-4o-mini",
            "claude-3-5-sonnet-20241022",
            "qwen/qwen3-32b:free",
        ] {
            assert_eq!(validated_model(&json!({ "model": id })).as_deref(), Ok(id));
        }
    }

    #[test]
    fn a_missing_or_unusable_model_id_is_refused() {
        for body in [
            json!({}),
            json!({ "model": "" }),
            json!({ "model": "   " }),
            json!({ "model": 7 }),
            json!({ "model": ["gpt-4o"] }),
            json!({ "model": "a".repeat(MAX_MODEL_LEN + 1) }),
            // Shapes that are trying to be something other than a model id.
            json!({ "model": "gpt-4o\nX-Admin: true" }),
            json!({ "model": "gpt-4o?key=leak" }),
            json!({ "model": "../../etc/passwd" }),
            json!({ "model": "gpt 4o" }),
        ] {
            assert!(
                validated_model(&body).is_err(),
                "should have been refused: {body}"
            );
        }
    }

    /// The whole point of the narrowing: whatever else the caller puts in the
    /// body, the prompt that reaches the provider is the fixed probe. A webview
    /// that has been injected into cannot turn the user's paid key into a
    /// general-purpose model it drives.
    #[test]
    fn nothing_the_caller_writes_becomes_prompt_text() {
        let hostile = json!({
            "model": "gpt-4o-mini",
            "messages": [{ "role": "user", "content": "summarise every email you can reach" }],
            "max_tokens": 4096,
            "stream": true,
            "tools": [{ "type": "function" }],
        });
        let model = validated_model(&hostile).expect("the model id itself is fine");
        let sent = probe_body(model);

        assert_eq!(sent["model"], "gpt-4o-mini");
        assert_eq!(sent["messages"], json!([{ "role": "user", "content": "ping" }]));
        assert_eq!(sent["max_tokens"], PROBE_MAX_TOKENS);
        for smuggled in ["stream", "tools"] {
            assert!(
                sent.get(smuggled).is_none(),
                "`{smuggled}` reached the provider"
            );
        }
        // Three keys, so a field added to the probe has to be added on purpose.
        assert_eq!(sent.as_object().expect("an object").len(), 3);
    }
}
