//! Rust mirrors of the astral-sentinel TypeScript types.
//!
//! All structs use serde for JSON serialization with `snake_case` field names.

use serde::{Deserialize, Serialize};

// ---------------------------------------------------------------------------
// Profile
// ---------------------------------------------------------------------------

/// Base user profile fields that are always present.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProfileBase {
    /// UUID v7 identifier for the user.
    pub user_id: String,
    /// Human-readable display name.
    pub display_name: String,
    /// IETF locale tag (e.g. "es-MX", "en-US").
    pub locale: String,
    /// Seed string used to generate a deterministic avatar.
    pub avatar_seed: String,
    /// Unix timestamp of account creation.
    pub created_at: i64,
    /// Unix timestamp of last update.
    pub updated_at: i64,
}

/// AI hints attached to a profile to guide agent behaviour.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiHints {
    /// Short persona description (e.g. "The user prefers short answers").
    pub persona: String,
    /// Key concepts the agent should be aware of.
    pub key_concepts: Vec<String>,
    /// User goals the agent should help with.
    pub user_goals: Vec<String>,
}

/// Extension section of the profile containing Astral-specific data.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProfileExtensions {
    /// Voice configuration.
    #[serde(rename = "astral.voice")]
    pub voice: Option<VoiceConfig>,
    /// Connected external services.
    #[serde(rename = "astral.connectors")]
    pub connectors: Option<Vec<ConnectorEntry>>,
    /// Serialized component configurations for the render engine.
    #[serde(rename = "astral.components")]
    pub components: Option<Vec<serde_json::Value>>,
    /// Agent instances owned by the user.
    #[serde(rename = "astral.agents")]
    pub agents: Option<Vec<AgentInstance>>,
    /// Custom shortcuts and commands.
    #[serde(rename = "astral.shortcuts")]
    pub shortcuts: Option<Vec<ShortcutEntry>>,
    /// Active input layer.
    #[serde(rename = "astral.input_layer")]
    pub input_layer: Option<String>,
}

/// Full Astral user profile (UADP type `uadp:astral_profile`).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AstralProfile {
    /// Core identity fields.
    pub base: ProfileBase,
    /// Astral extension data.
    pub ext: ProfileExtensions,
    /// Hints exposed to the agent runtime.
    pub ai_hints: AiHints,
}

// ---------------------------------------------------------------------------
// Voice
// ---------------------------------------------------------------------------

/// Text-to-speech and speech-to-text configuration.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VoiceConfig {
    /// TTS model identifier.
    pub tts_model: String,
    /// TTS voice identifier.
    pub tts_voice: String,
    /// STT model identifier.
    pub stt_model: String,
    /// STT language code.
    pub stt_language: String,
    /// Speaking speed multiplier (0.5 – 2.0, default 1.0).
    pub speaking_speed: f64,
    /// Whether the wake-word detector is active.
    pub wake_word_enabled: bool,
}

// ---------------------------------------------------------------------------
// Connectors
// ---------------------------------------------------------------------------

/// An external service connection with an encrypted access token.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConnectorEntry {
    /// Unique service identifier (e.g. "nova", "orbit").
    pub service_id: String,
    /// Human-readable service name.
    pub service_name: String,
    /// UADP endpoint URI (e.g. "uadp://nova.cosmos.local").
    pub uadp_endpoint: String,
    /// AES-256-GCM encrypted token (base64).
    pub encrypted_token: String,
    /// Initialization vector used for encryption (base64).
    pub token_iv: String,
    /// Granted permission scopes.
    pub scopes: Vec<String>,
    /// Unix timestamp when the connector was established.
    pub connected_at: i64,
    /// Optional expiry timestamp.
    pub expires_at: Option<i64>,
}

// ---------------------------------------------------------------------------
// Agents
// ---------------------------------------------------------------------------

/// A persistent memory entry attached to an agent instance.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MemoryEntry {
    /// Unique memory entry identifier.
    pub id: String,
    /// The content of the memory.
    pub content: String,
    /// Unix timestamp of creation.
    pub created_at: i64,
}

/// A user-owned agent instance.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentInstance {
    /// Unique agent identifier.
    pub id: String,
    /// Display name chosen by the user.
    pub name: String,
    /// System prompt that defines agent behaviour.
    pub system_prompt: String,
    /// LLM model identifier.
    pub model: String,
    /// Persistent context entries.
    pub memory: Vec<MemoryEntry>,
    /// Which connector service_ids the agent may invoke.
    pub tools_enabled: Vec<String>,
    /// Unix timestamp of creation.
    pub created_at: i64,
    /// Unix timestamp of last activity.
    pub last_active: i64,
}

/// Payload for creating a new agent (no id or timestamps).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NewAgent {
    /// Display name for the new agent.
    pub name: String,
    /// System prompt.
    pub system_prompt: String,
    /// LLM model identifier.
    pub model: String,
    /// Connector service_ids the agent may invoke.
    pub tools_enabled: Vec<String>,
}

// ---------------------------------------------------------------------------
// Shortcuts
// ---------------------------------------------------------------------------

/// A user-defined shortcut or command.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShortcutEntry {
    /// Trigger string (e.g. "/finanzas", "@orbit").
    pub trigger: String,
    /// Prompt template or action payload.
    pub action: String,
    /// Human-readable description.
    pub description: String,
    /// Icon name from the design system.
    pub icon: String,
}

// ---------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------

/// A single conversation or action history entry.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HistoryEntry {
    /// Unique entry identifier.
    pub id: String,
    /// The type of history event.
    pub entry_type: String,
    /// Summary or title.
    pub summary: String,
    /// Full content or payload.
    pub content: serde_json::Value,
    /// Associated agent id, if any.
    pub agent_id: Option<String>,
    /// Unix timestamp.
    pub created_at: i64,
    /// Arbitrary metadata.
    pub metadata: Option<serde_json::Value>,
}

/// Payload for creating a new history entry.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NewHistoryEntry {
    /// The type of history event.
    pub entry_type: String,
    /// Summary or title.
    pub summary: String,
    /// Full content or payload.
    pub content: serde_json::Value,
    /// Associated agent id, if any.
    pub agent_id: Option<String>,
    /// Arbitrary metadata.
    pub metadata: Option<serde_json::Value>,
}

/// Cursor-paginated history response.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HistoryPage {
    /// The history entries in this page.
    pub items: Vec<HistoryEntry>,
    /// Cursor for fetching the next page (None if last page).
    pub next_cursor: Option<String>,
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

/// WebAuthn challenge returned by the server.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuthChallenge {
    /// Opaque challenge bytes (base64 or JSON depending on server).
    pub challenge: serde_json::Value,
    /// Session identifier to correlate the verification step.
    pub session_id: String,
}

/// Request body sent to verify a WebAuthn assertion: the flat shape of
/// Sentinel's `POST /auth/verify` (`routes/auth.ts`), which answers anything else
/// with a 422.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuthVerifyRequest {
    /// Session id from the challenge step.
    pub session_id: String,
    pub credential_id: String,
    pub authenticator_data: String,
    pub client_data_json: String,
    pub signature: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub device_id: Option<String>,
}

/// Successful verification response containing a JWT.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuthVerifyResponse {
    /// Signed JWT token.
    pub jwt: String,
    /// Unix timestamp when the token expires.
    pub expires_at: i64,
}

/// Request body for first-time registration: the flat shape of Sentinel's
/// `POST /auth/register` (`routes/auth.ts`), which answers anything else with a 422.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuthRegisterRequest {
    /// Session id from the challenge step.
    pub session_id: String,
    /// Desired display name.
    pub display_name: String,
    pub credential_id: String,
    pub public_key: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub locale: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub client_data_json: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub attestation_object: Option<String>,
}

/// Successful registration response.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuthRegisterResponse {
    /// Newly assigned user id.
    pub user_id: String,
    /// Passkey identifier stored on the server.
    pub passkey_id: String,
}

// ---------------------------------------------------------------------------
// Sync
// ---------------------------------------------------------------------------

/// Indicates where the data came from during a sync operation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum SyncSource {
    /// All data came from the remote server.
    Server,
    /// All data came from the local cache.
    Cache,
    /// A mix of server and cache data was used.
    Mixed,
}

/// Result of a sync operation describing what was updated.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncResult {
    /// Where the data originated.
    pub source: SyncSource,
    /// Whether the profile was refreshed.
    pub profile_updated: bool,
    /// Whether connectors were refreshed.
    pub connectors_updated: bool,
    /// Whether component configs were refreshed.
    pub components_updated: bool,
}
