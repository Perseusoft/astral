//! BYOK LLM client — calls LLM provider APIs using keys stored in the OS keychain.
//!
//! API keys are fetched from `identity_broker::SecretStore` at call time and
//! never returned to callers or included in any response payload.

use futures_util::Stream;
use identity_broker::SecretStore;
use reqwest::Client;
use serde_json::Value;
use std::pin::Pin;
use std::str::FromStr;
use zeroize::Zeroizing;

#[derive(Debug, thiserror::Error)]
pub enum LlmError {
    #[error("no API key stored for provider '{0}' — set it via BYOK settings")]
    MissingKey(String),

    #[error("unknown provider '{0}'")]
    UnknownProvider(String),

    #[error("HTTP error: {0}")]
    Http(#[from] reqwest::Error),

    #[error("provider returned HTTP {code}: {body}")]
    Status { code: u16, body: String },

    #[error("JSON error: {0}")]
    Serde(#[from] serde_json::Error),

    #[error("keychain error: {0}")]
    Keychain(String),

    #[error("streaming not yet implemented for provider '{0}'")]
    StreamingNotImplemented(String),
}

/// Supported LLM providers.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Provider {
    Groq,
    Cerebras,
    Gemini,
    OpenAI,
    Mistral,
    DeepSeek,
    Xai,
    OpenRouter,
    Anthropic,
    Nvidia,
    Ollama,
}

impl FromStr for Provider {
    type Err = LlmError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s {
            "groq" => Ok(Self::Groq),
            "cerebras" => Ok(Self::Cerebras),
            "gemini" => Ok(Self::Gemini),
            "openai" => Ok(Self::OpenAI),
            "mistral" => Ok(Self::Mistral),
            "deepseek" => Ok(Self::DeepSeek),
            "xai" => Ok(Self::Xai),
            "openrouter" => Ok(Self::OpenRouter),
            "anthropic" => Ok(Self::Anthropic),
            "nvidia" => Ok(Self::Nvidia),
            "ollama" => Ok(Self::Ollama),
            other => Err(LlmError::UnknownProvider(other.to_owned())),
        }
    }
}

impl Provider {

    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Groq => "groq",
            Self::Cerebras => "cerebras",
            Self::Gemini => "gemini",
            Self::OpenAI => "openai",
            Self::Mistral => "mistral",
            Self::DeepSeek => "deepseek",
            Self::Xai => "xai",
            Self::OpenRouter => "openrouter",
            Self::Anthropic => "anthropic",
            Self::Nvidia => "nvidia",
            Self::Ollama => "ollama",
        }
    }

    pub fn base_url(&self) -> &'static str {
        match self {
            Self::Groq => "https://api.groq.com/openai/v1",
            Self::Cerebras => "https://api.cerebras.ai/v1",
            Self::Gemini => "https://generativelanguage.googleapis.com/v1beta/openai",
            Self::OpenAI => "https://api.openai.com/v1",
            Self::Mistral => "https://api.mistral.ai/v1",
            Self::DeepSeek => "https://api.deepseek.com/v1",
            Self::Xai => "https://api.x.ai/v1",
            Self::OpenRouter => "https://openrouter.ai/api/v1",
            Self::Anthropic => "https://api.anthropic.com/v1",
            Self::Nvidia => "https://integrate.api.nvidia.com/v1",
            Self::Ollama => "http://localhost:11434/v1",
        }
    }

    /// Whether this provider requires an Authorization header.
    /// Ollama runs locally without auth.
    fn requires_auth(&self) -> bool {
        !matches!(self, Self::Ollama)
    }
}

/// The longest model id this crate will carry to a provider.
pub const MAX_MODEL_ID_LEN: usize = 128;

/// Accept a model id, or say why it is not one.
///
/// Model ids are vendor slugs — `meta-llama/llama-3.3-70b-instruct`,
/// `gpt-4o-mini`, `claude-3-5-sonnet-20241022`, `qwen/qwen3-32b:free`,
/// `~deepseek/deepseek-flash-latest`. The value is interpolated into a request
/// made with the user's own credential, so anything outside that alphabet is
/// refused rather than reasoned about.
///
/// **One alphabet, in one place, because there are two doors a model id comes
/// through and they disagreed.** The BYOK "Test" probe allowed
/// `alnum - _ . : /`; the chat model picker's `agent_set_model` allowed the
/// same set. Neither allowed `~`, which is OpenRouter's namespace for a
/// floating alias that always points at a vendor's current model of a tier —
/// `~deepseek/deepseek-flash-latest` resolves to `deepseek/deepseek-v4.1-flash`,
/// and eighteen catalogue entries are named that way, including every
/// `*-latest` pointer for Claude, Gemini, GPT, Grok and Kimi. Those are real,
/// routable ids that the picker fetches from OpenRouter's live `/v1/models` and
/// shows to the user. Picking one used to be refused at the IPC boundary while
/// the picker went on showing it ticked, so every turn was answered by the
/// default model instead and the user was never told.
///
/// Returns the trimmed id on success — callers should use the returned slice
/// rather than their own copy, so the trim is not lost.
pub fn validate_model_id(raw: &str) -> Result<&str, String> {
    let model = raw.trim();

    if model.is_empty() {
        return Err("a model id is required".into());
    }
    if model.len() > MAX_MODEL_ID_LEN {
        return Err("model id is too long".into());
    }
    if !model
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | ':' | '/' | '~'))
    {
        return Err("model id contains invalid characters".into());
    }
    // `/` and `.` are both legitimate in a model id, so the alphabet above
    // cannot exclude `..` on its own. No provider has ever named a model with
    // it, and this value is interpolated into a URL-adjacent request body.
    if model.contains("..") {
        return Err("model id contains invalid characters".into());
    }
    Ok(model)
}

/// Reusable HTTP client for all LLM providers.
///
/// One instance should be shared for the lifetime of the application so the
/// underlying connection pool is reused across requests.
pub struct LlmClient {
    http: Client,
}

impl LlmClient {
    pub fn new() -> Result<Self, LlmError> {
        let http = Client::builder()
            .use_rustls_tls()
            .build()?;
        Ok(Self { http })
    }

    /// Send a non-streaming chat-completions request.
    ///
    /// The API key is read from the OS keychain immediately before the request
    /// and is never stored in memory beyond this call frame.
    ///
    /// "Never stored beyond this frame" now means it too. The key is held in a
    /// [`Zeroizing`] buffer, so the heap allocation is overwritten when this
    /// function returns rather than being handed back to the allocator with the
    /// user's credential still in it — where a core dump, a page written to
    /// swap, or simply the next allocation to land there could read it. This is
    /// not a defence against a debugger attached to a running process; it
    /// shortens the window in which a copy exists at all, which is the part
    /// that is ours to control.
    ///
    /// The copy `bearer_auth` builds into the request headers is reqwest's and
    /// is not reachable from here. That is a real limit, and it is why this is
    /// worth doing but not worth claiming more for.
    pub async fn complete(
        &self,
        provider: Provider,
        body: Value,
    ) -> Result<Value, LlmError> {
        let key = SecretStore::get("byok", provider.as_str())
            .map_err(|e| LlmError::Keychain(e.to_string()))?
            .map(Zeroizing::new);

        if provider.requires_auth() && key.is_none() {
            return Err(LlmError::MissingKey(provider.as_str().to_owned()));
        }

        let url = format!("{}/chat/completions", provider.base_url());

        let mut req = self.http.post(&url).json(&body);

        if let Some(api_key) = key.as_deref() {
            req = req.bearer_auth(api_key);
        }
        drop(key);

        let response = req.send().await?;
        let status = response.status();

        if !status.is_success() {
            let code = status.as_u16();
            // Read the body for diagnostics but never include the key in logs.
            let body_text = response
                .text()
                .await
                .unwrap_or_else(|_| "<unreadable body>".to_owned());
            return Err(LlmError::Status { code, body: body_text });
        }

        let json = response.json::<Value>().await?;
        Ok(json)
    }

    /// Streaming chat-completions request (SSE).
    ///
    /// Returns a `Stream` of raw SSE data frame strings (the `data: ` prefix
    /// is stripped). Callers are responsible for parsing `[DONE]` sentinels.
    pub async fn complete_stream(
        &self,
        provider: Provider,
        _body: Value,
    ) -> Result<Pin<Box<dyn Stream<Item = Result<String, LlmError>> + Send>>, LlmError> {
        // Streaming is not yet implemented for MVP.
        Err(LlmError::StreamingNotImplemented(provider.as_str().to_owned()))
    }
}

impl Default for LlmClient {
    fn default() -> Self {
        Self::new().expect("failed to build reqwest client")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn provider_from_str_known() {
        assert_eq!("groq".parse::<Provider>().unwrap(), Provider::Groq);
        assert_eq!("cerebras".parse::<Provider>().unwrap(), Provider::Cerebras);
        assert_eq!("gemini".parse::<Provider>().unwrap(), Provider::Gemini);
        assert_eq!("openai".parse::<Provider>().unwrap(), Provider::OpenAI);
        assert_eq!("mistral".parse::<Provider>().unwrap(), Provider::Mistral);
        assert_eq!("deepseek".parse::<Provider>().unwrap(), Provider::DeepSeek);
        assert_eq!("xai".parse::<Provider>().unwrap(), Provider::Xai);
        assert_eq!("openrouter".parse::<Provider>().unwrap(), Provider::OpenRouter);
        assert_eq!("anthropic".parse::<Provider>().unwrap(), Provider::Anthropic);
        assert_eq!("nvidia".parse::<Provider>().unwrap(), Provider::Nvidia);
        assert_eq!("ollama".parse::<Provider>().unwrap(), Provider::Ollama);
    }

    /// Every shape the catalogue actually contains, including the one that was
    /// refused.
    ///
    /// `~deepseek/deepseek-flash-latest` is the id a user picked and never got:
    /// a live OpenRouter alias for "the current DeepSeek Flash", valid to send
    /// and routable. The `~` namespace is eighteen entries wide and covers the
    /// `*-latest` pointers for every major vendor, so refusing it refused the
    /// most natural thing to pick.
    #[test]
    fn a_real_model_id_is_accepted_unchanged() {
        for id in [
            "meta-llama/llama-3.3-70b-instruct",
            "gpt-4o-mini",
            "claude-3-5-sonnet-20241022",
            "qwen/qwen3-32b:free",
            "~deepseek/deepseek-flash-latest",
            "~anthropic/claude-sonnet-latest",
            "~google/gemini-flash-latest",
            "~x-ai/grok-latest",
            "deepseek/deepseek-v4.1-flash",
        ] {
            assert_eq!(validate_model_id(id), Ok(id), "a valid id was refused: {id}");
        }
    }

    #[test]
    fn surrounding_whitespace_is_trimmed_rather_than_sent() {
        assert_eq!(
            validate_model_id("  ~deepseek/deepseek-flash-latest \n"),
            Ok("~deepseek/deepseek-flash-latest")
        );
    }

    #[test]
    fn a_missing_or_unusable_model_id_is_refused() {
        for id in [
            "",
            "   ",
            // Shapes that are trying to be something other than a model id.
            "gpt-4o\nX-Admin: true",
            "gpt-4o?key=leak",
            "../../etc/passwd",
            "~/../etc/passwd",
            "gpt 4o",
            "gpt-4o;rm -rf /",
        ] {
            assert!(
                validate_model_id(id).is_err(),
                "should have been refused: {id:?}"
            );
        }
        assert!(validate_model_id(&"a".repeat(MAX_MODEL_ID_LEN + 1)).is_err());
    }

    #[test]
    fn provider_from_str_unknown_errors() {
        let err = "unknown-provider".parse::<Provider>().unwrap_err();
        assert!(matches!(err, LlmError::UnknownProvider(s) if s == "unknown-provider"));
    }

    #[test]
    fn provider_base_urls() {
        assert_eq!(Provider::Groq.base_url(), "https://api.groq.com/openai/v1");
        assert_eq!(Provider::Cerebras.base_url(), "https://api.cerebras.ai/v1");
        assert_eq!(
            Provider::Gemini.base_url(),
            "https://generativelanguage.googleapis.com/v1beta/openai"
        );
        assert_eq!(Provider::OpenAI.base_url(), "https://api.openai.com/v1");
        assert_eq!(Provider::Mistral.base_url(), "https://api.mistral.ai/v1");
        assert_eq!(Provider::DeepSeek.base_url(), "https://api.deepseek.com/v1");
        assert_eq!(Provider::Xai.base_url(), "https://api.x.ai/v1");
        assert_eq!(
            Provider::OpenRouter.base_url(),
            "https://openrouter.ai/api/v1"
        );
        assert_eq!(Provider::Anthropic.base_url(), "https://api.anthropic.com/v1");
        assert_eq!(Provider::Nvidia.base_url(), "https://integrate.api.nvidia.com/v1");
        assert_eq!(Provider::Ollama.base_url(), "http://localhost:11434/v1");
    }

    #[test]
    fn ollama_skips_auth() {
        assert!(!Provider::Ollama.requires_auth());
        assert!(Provider::OpenAI.requires_auth());
    }

    #[tokio::test]
    async fn complete_refuses_to_call_a_provider_without_a_key() {
        // NOTE: the earlier version of this test assumed the stub SecretStore
        // was in play. It is not. keystore.rs selects the stub under
        // `cfg(test)`, and that only holds while identity-broker's OWN tests
        // compile — here it is an ordinary dependency, so the default
        // `real-keystore` feature wins and this hits the real OS keychain.
        //
        // That makes the outcome environment-dependent: a machine with a
        // working backend and no stored key yields MissingKey, while a
        // headless CI box with no Secret Service fails the lookup itself and
        // yields Keychain. What matters, and what this asserts, is the
        // invariant both share: we never call a provider that requires auth
        // without a key.
        let client = LlmClient::new().unwrap();
        let body = serde_json::json!({"model": "gpt-4o", "messages": []});
        let err = client.complete(Provider::OpenAI, body).await.unwrap_err();
        assert!(
            matches!(err, LlmError::MissingKey(_) | LlmError::Keychain(_)),
            "expected MissingKey or Keychain, got: {err:?}"
        );
    }
}
