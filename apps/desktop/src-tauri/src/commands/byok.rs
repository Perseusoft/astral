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

/// Tokens the key-test probe is allowed to burn. Enough for a provider to
/// answer at all, not enough to be worth stealing the call for.
const PROBE_MAX_TOKENS: u32 = 5;

/// Accept a caller-supplied model id, or refuse it.
///
/// The alphabet itself lives in [`llm_client::validate_model_id`], shared with
/// `agent_set_model` — the other door a model id comes through. They used to
/// carry a copy each, which is how one of them came to refuse a whole
/// namespace of real OpenRouter ids that the other would have had to refuse
/// too.
fn validated_model(body: &Value) -> Result<String, String> {
    let model = body.get("model").and_then(Value::as_str).unwrap_or_default();
    llm_client::validate_model_id(model).map(str::to_owned)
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
pub async fn byok_llm_complete(webview: tauri::Webview, provider: String, body: Value) -> Result<Value, String> {
    crate::devmcp::main_only(&webview)?;
    let p = Provider::from_str(&provider).map_err(|e| e.to_string())?;
    let model = validated_model(&body)?;
    client()
        .complete(p, probe_body(model))
        .await
        .map_err(|e| e.to_string())
}

/// Whether a key is stored for `provider`. Returns a boolean, never the key.
#[tauri::command]
pub async fn byok_llm_has_key(webview: tauri::Webview, provider: String) -> Result<bool, String> {
    crate::devmcp::main_only(&webview)?;
    // Validate the provider string first so callers get a clear error on typo.
    let p = Provider::from_str(&provider).map_err(|e| e.to_string())?;
    // A keychain read is a synchronous OS call (on macOS it may wait on a consent
    // dialog): keep it off the async workers.
    let name = p.as_str();
    let result = tokio::task::spawn_blocking(move || identity_broker::SecretStore::get("byok", name))
        .await
        .map_err(|e| e.to_string())?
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
            // OpenRouter's floating-alias namespace. The "Test" button has to
            // accept it for the same reason the picker does: it is what the
            // catalogue calls the model.
            "~deepseek/deepseek-flash-latest",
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
            json!({ "model": "a".repeat(llm_client::MAX_MODEL_ID_LEN + 1) }),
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
