//! Secrets: the contract lives here, the storage does not.
//!
//! # Why the core does not implement this
//!
//! `identity-broker` wraps the `keyring` crate, which has a backend for macOS,
//! Windows and Linux and **none for Android**. With no backend, `keyring`
//! silently falls back to an in-process map: writes appear to succeed and the
//! secret is gone when the process dies. A provider key that silently fails to
//! persist is worse than one that refuses to.
//!
//! Even on iOS, where `keyring`'s Apple backend does work, Swift reaches a
//! strictly better API: `kSecAttrAccessible­WhenUnlockedThisDeviceOnly`, access
//! control bound to Face ID, keychain access groups for a share extension.
//! Those are not options the `keyring` abstraction exposes.
//!
//! So [`SecretVault`] is a **foreign trait**: implemented in Swift over the
//! iOS keychain and in Kotlin over `EncryptedSharedPreferences` / the Android
//! Keystore, and called from Rust. What stays in Rust is the part that must not
//! differ — which scopes exist, what a key name may contain, how long a value
//! may be, and the rule that the core's own API is write-only.
//!
//! # Write-only, and what that does and does not buy
//!
//! The desktop deliberately has no `secret_get` on IPC: a command that reads
//! the OS keychain and has no consumer is reach without a reason. The same rule
//! holds here — [`crate::AstralCore`] exposes `set`, `delete` and `has`, and no
//! read. A UI layer that only talks to `AstralCore` cannot read a stored key,
//! and the UADP bearer is read inside Rust at the moment a request is built, so
//! it never becomes a Swift `String` or a Kotlin `String` that something can
//! log.
//!
//! [`SecretVault::get`] exists on the *trait* because the core has to read. Be
//! clear about what that means: the platform wrote that method, so the platform
//! can obviously call it. The boundary being enforced is Astral's own API
//! surface, not the Swift type system — the same thing the desktop's CSP, and
//! not its command list, ultimately defends.

use crate::error::CoreError;

/// Scopes the app may write to.
///
/// `byok` is the provider keys. `uadp` and `session` are the service
/// credentials. The list is closed on purpose: a scope becomes a namespace in
/// the OS credential store, and one typo would write a key somewhere nothing
/// ever reads it from again.
pub const ALLOWED_SCOPES: &[&str] = &["byok", "uadp", "session"];

/// The longest secret the core will store.
///
/// Provider API keys are 50–200 characters. This is not a format check — key
/// formats differ per vendor and will change — it just stops the boundary being
/// used to write megabytes into the OS credential store.
pub const MAX_SECRET_LEN: usize = 8 * 1024;

/// The longest key name.
pub const MAX_KEY_LEN: usize = 128;

/// Platform secret storage, implemented in Swift and Kotlin.
///
/// `scope` and `key` arrive already validated by the core; an implementation
/// does not need to re-check them, and should not invent its own rules on top.
/// Map `scope` to whatever namespacing the platform store has — the desktop
/// uses the service name `tech.perseusoft.astral.{scope}`, and matching that
/// convention is recommended so one user's keys look the same on all three.
///
/// Every method may fail, and failure is normal: on iOS the keychain is
/// unavailable while the device is locked if the item was stored
/// `WhenUnlocked`, and that is a [`CoreError::Vault`], not a crash.
#[uniffi::export(with_foreign)]
#[allow(
    clippy::missing_errors_doc,
    reason = "each method's own doc says when it fails; the trait's does too"
)]
pub trait SecretVault: Send + Sync {
    /// Store `value`, replacing any existing value for `(scope, key)`.
    fn set(&self, scope: String, key: String, value: String) -> Result<(), CoreError>;

    /// Read a value, or `None` when nothing is stored for `(scope, key)`.
    ///
    /// `None` and an error are different answers: "no key configured" is a
    /// state the UI shows a setup prompt for, and "the keychain refused" is one
    /// it shows an error for.
    fn get(&self, scope: String, key: String) -> Result<Option<String>, CoreError>;

    /// Remove a value. Removing something that is not there is success — the
    /// caller asked for a state, not for an event.
    fn delete(&self, scope: String, key: String) -> Result<(), CoreError>;
}

/// Reject a scope that is not in the allow-list.
pub(crate) fn check_scope(scope: &str) -> Result<(), CoreError> {
    if ALLOWED_SCOPES.contains(&scope) {
        Ok(())
    } else {
        Err(CoreError::invalid("invalid scope"))
    }
}

/// Reject a key name that is not a plain identifier.
///
/// The name becomes part of the platform's credential entry, so it must not be
/// able to carry structure — separators, newlines, or anything that would let
/// one entry be written under a name that reads as another.
pub(crate) fn check_key(key: &str) -> Result<(), CoreError> {
    if key.is_empty() || key.len() > MAX_KEY_LEN {
        return Err(CoreError::invalid("invalid key"));
    }
    if !key
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    {
        return Err(CoreError::invalid("invalid key"));
    }
    Ok(())
}

pub(crate) fn check_value(value: &str) -> Result<(), CoreError> {
    if value.is_empty() {
        return Err(CoreError::invalid("value must not be empty"));
    }
    if value.len() > MAX_SECRET_LEN {
        return Err(CoreError::invalid("value is too long"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_three_known_scopes_are_writable() {
        for ok in ["byok", "uadp", "session"] {
            assert!(check_scope(ok).is_ok());
        }
        for bad in ["", "BYOK", "byok ", "other", "../byok"] {
            assert!(check_scope(bad).is_err(), "accepted scope {bad:?}");
        }
    }

    #[test]
    fn a_key_name_may_not_carry_structure() {
        for ok in ["openrouter", "gpt-4", "some_key.v2"] {
            assert!(check_key(ok).is_ok(), "rejected {ok:?}");
        }
        for bad in [
            "",
            "with space",
            "with/slash",
            "with:colon",
            "with\nnewline",
            "with\0null",
            &"x".repeat(MAX_KEY_LEN + 1),
        ] {
            assert!(check_key(bad).is_err(), "accepted key {bad:?}");
        }
    }

    #[test]
    fn a_value_is_neither_empty_nor_a_megabyte() {
        assert!(check_value("sk-abc").is_ok());
        assert!(check_value("").is_err());
        assert!(check_value(&"x".repeat(MAX_SECRET_LEN + 1)).is_err());
    }

    /// The desktop's keychain commands are the source of these rules, so the
    /// desktop is what they are checked against — by reading its file.
    ///
    /// Same guarantee as `layout::tests::the_constants_match_the_desktop_source`:
    /// a scope added on one platform and not the other would mean a key the user
    /// typed on their phone that their laptop never looks for.
    #[test]
    fn the_rules_match_the_desktop_commands_they_came_from() {
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../apps/desktop/src-tauri/src/commands/secret.rs"
        );
        let source = std::fs::read_to_string(path)
            .unwrap_or_else(|e| panic!("the desktop keychain commands must be readable: {e}"));

        let declared_scopes = {
            let at = source
                .find("const ALLOWED_SCOPES: &[&str] = &[")
                .expect("secret.rs no longer declares ALLOWED_SCOPES");
            let opener = "const ALLOWED_SCOPES: &[&str] = &[";
            let rest = &source[at + opener.len()..];
            let close = rest.find("];").expect("a list closes");
            rest[..close]
                .split(',')
                .map(|s| s.trim().trim_matches('"').to_string())
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>()
        };
        assert_eq!(
            declared_scopes,
            ALLOWED_SCOPES,
            "the phone and the laptop must agree on which scopes exist"
        );

        assert!(
            source.contains("const MAX_SECRET_LEN: usize = 8 * 1024;"),
            "the desktop's secret length cap changed; mirror it here"
        );
        assert!(
            source.contains("key.len() > 128"),
            "the desktop's key length cap changed; mirror it in MAX_KEY_LEN"
        );
        assert_eq!(MAX_SECRET_LEN, 8 * 1024);
        assert_eq!(MAX_KEY_LEN, 128);
    }
}
