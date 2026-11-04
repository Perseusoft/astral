//! Errors of the plugin crate.
//!
//! Every variant's `Display` is safe to show to the user and to send across
//! IPC: none carries a token, a request body or a response body (a plugin's
//! own `message` is carried, because the SDK §7.1 says it is written for the
//! user).

/// What can go wrong talking to, or deciding about, a plugin.
#[derive(Debug, thiserror::Error)]
pub enum PluginError {
    /// No plugin with that id is known (not discovered and not paired).
    #[error("unknown plugin {0}")]
    UnknownPlugin(String),

    /// The plugin is known but not running.
    #[error("{0} is not running")]
    NotRunning(String),

    /// The plugin has not been paired (or the pairing was revoked).
    #[error("{0} is not connected to Astral; pair it in Settings → Plugins")]
    NotPaired(String),

    /// The plugin forgot our token (`401 token_invalid`).
    #[error("{0} no longer accepts Astral's token; reconnect it in Settings → Plugins")]
    Unauthorized(String),

    /// The manifest, the registry file or a response broke the contract.
    #[error("{0}")]
    Contract(String),

    /// The plugin speaks a protocol major this build does not.
    #[error("{plugin} speaks {protocol}, which this version of Astral does not support")]
    UnsupportedProtocol {
        /// The plugin id.
        plugin: String,
        /// The protocol it declared.
        protocol: String,
    },

    /// The action is not declared by the manifest, or has no endpoint.
    #[error("{plugin} does not offer {action}")]
    UnknownAction {
        /// The plugin id.
        plugin: String,
        /// The action asked for.
        action: String,
    },

    /// Astral was not granted the scope an action needs (checked here,
    /// before anything is sent).
    #[error("Astral was not granted {needed} for this plugin")]
    ScopeMissing {
        /// The missing scope.
        needed: String,
    },

    /// The parameters were refused before anything was sent.
    #[error("invalid parameters: {0}")]
    InvalidParams(String),

    /// More than the client-side budget of actions per second.
    #[error("too many requests to {0}; try again in a moment")]
    RateLimited(String),

    /// A pairing operation in the wrong state.
    #[error("{0}")]
    Pairing(String),

    /// The plugin answered with a protocol error (`{ error, message }`).
    #[error("{message}")]
    Remote {
        /// HTTP status.
        status: u16,
        /// The `error` code (`not_found`, `invalid_state`, …).
        code: String,
        /// The plugin's `message`, or the code when it sent none.
        message: String,
        /// `attempts_left` on `code_invalid`.
        attempts_left: Option<u32>,
        /// `needed` on `scope_missing`.
        needed: Option<String>,
        /// `retry_after_ms` on `rate_limited` (SDK C2).
        retry_after_ms: Option<u64>,
    },

    /// The plugin could not be reached (connection refused, timeout, …).
    #[error("could not reach {plugin}: {reason}")]
    Unreachable {
        /// The plugin id.
        plugin: String,
        /// A short, token-free reason.
        reason: String,
    },

    /// The OS keychain or the local store failed.
    #[error("storage error: {0}")]
    Storage(String),

    /// Launching the plugin's executable failed or was refused.
    #[error("{0}")]
    Launch(String),
}

impl PluginError {
    /// A short machine-readable code for the audit log.
    #[must_use]
    pub fn code(&self) -> &str {
        match self {
            Self::UnknownPlugin(_) => "unknown_plugin",
            Self::NotRunning(_) => "not_running",
            Self::NotPaired(_) => "not_paired",
            Self::Unauthorized(_) => "token_invalid",
            Self::Contract(_) => "contract",
            Self::UnsupportedProtocol { .. } => "unsupported_protocol",
            Self::UnknownAction { .. } => "unknown_action",
            Self::ScopeMissing { .. } => "scope_missing",
            Self::InvalidParams(_) => "invalid_params",
            Self::RateLimited(_) => "rate_limited",
            Self::Pairing(_) => "pairing",
            Self::Remote { code, .. } => code,
            Self::Unreachable { .. } => "unreachable",
            Self::Storage(_) => "storage",
            Self::Launch(_) => "launch",
        }
    }
}
