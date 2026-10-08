//! How a failure crosses the boundary.
//!
//! The Tauri commands flatten everything to `String`, and they are right to:
//! the webview's `catch` is untyped, so a typed error would be destructured by
//! hand on the other side anyway. Swift and Kotlin are not in that position.
//! Both have exhaustive matching, and the four or five things that can go wrong
//! here need genuinely different handling:
//!
//!   * [`CoreError::Transport`] — the network moved. Offer retry.
//!   * [`CoreError::Refused`] — a policy said no (SSRF guard, off-origin
//!     endpoint, a body over the cap). Retrying is pointless; say why.
//!   * [`CoreError::InvalidInput`] — the app passed something malformed. A bug
//!     in the app, and it should be visible as one in a crash report, not shown
//!     to the user as "something went wrong".
//!   * [`CoreError::Protocol`] — the service answered something unusable.
//!     Nothing the user can do; worth reporting.
//!   * [`CoreError::Vault`] — secret storage failed. On iOS, usually the device
//!     being locked; on Android, usually a missing keystore. Both are
//!     actionable and neither is a retry.
//!
//! So this is a closed enum, and the FFI gives Swift a `throws` of this type
//! and Kotlin an exception hierarchy with one subclass per variant. Every
//! variant carries a `reason` that is safe to log and safe to show.
//!
//! What it does **not** carry is anything from a page or a response body. A
//! reason is written by this crate; it never interpolates fetched content, for
//! the same reason `prism::mark::Signal` is a bounded token and not a sentence.

/// Everything this core can fail with.
#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum CoreError {
    /// The app handed over something this core will not act on: an unparseable
    /// URL, a scope that is not in the allow-list, a key name carrying
    /// structure. A programming error on the platform side.
    #[error("invalid input: {reason}")]
    InvalidInput { reason: String },

    /// A policy refused it. The destination is private or not http(s), a
    /// manifest pointed off its own origin, or a body exceeded its cap.
    /// Retrying changes nothing.
    #[error("refused: {reason}")]
    Refused { reason: String },

    /// The platform's HTTP client reported a failure, or a server answered a
    /// status we cannot use. The only class of error worth a retry button.
    #[error("transport failed: {reason}")]
    Transport { reason: String },

    /// The service answered, and what it said does not hold together: a
    /// manifest that does not parse, an action it does not declare, a body that
    /// is not UADP.
    #[error("protocol error: {reason}")]
    Protocol { reason: String },

    /// Reading or writing the platform's secret store failed.
    #[error("secret store failed: {reason}")]
    Vault { reason: String },
}

impl CoreError {
    pub(crate) fn invalid(reason: impl Into<String>) -> Self {
        CoreError::InvalidInput {
            reason: reason.into(),
        }
    }

    pub(crate) fn refused(reason: impl Into<String>) -> Self {
        CoreError::Refused {
            reason: reason.into(),
        }
    }

    pub(crate) fn transport(reason: impl Into<String>) -> Self {
        CoreError::Transport {
            reason: reason.into(),
        }
    }

    pub(crate) fn protocol(reason: impl Into<String>) -> Self {
        CoreError::Protocol {
            reason: reason.into(),
        }
    }

    /// The class name a platform switch will see. Used by the tests, and by the
    /// report a crash handler files.
    #[must_use]
    pub fn kind(&self) -> &'static str {
        match self {
            CoreError::InvalidInput { .. } => "invalid_input",
            CoreError::Refused { .. } => "refused",
            CoreError::Transport { .. } => "transport",
            CoreError::Protocol { .. } => "protocol",
            CoreError::Vault { .. } => "vault",
        }
    }
}
