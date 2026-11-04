//! Keychain commands exposed to the webview.
//!
//! Only the two operations the settings UI actually performs are here. There
//! is deliberately no `secret_get` and no `secret_list`:
//!
//! - `secret_get` already refused the `byok` scope, so it could not read a
//!   provider key — but it existed, it was granted to the main webview in
//!   `capabilities/default.json`, and no frontend code called it. A command
//!   that reads the OS keychain and has no consumer is reach without a reason.
//! - `secret_list` enumerated the stored key names for a scope. Also unused,
//!   and it told a caller which providers the user has configured, which is
//!   the first thing worth knowing before replacing one.
//!
//! Rust callers that genuinely need to read a secret go through
//! `identity_broker::SecretStore` directly, inside the process — `device.rs`
//! and `llm-client` both do. Nothing was lost by taking these off IPC; if a
//! future screen needs a read-back, it should arrive with the screen, scoped to
//! what that screen needs, rather than sitting there in advance.

use identity_broker::SecretStore;

/// Scopes the webview may write to.
///
/// `byok` is the provider keys. `uadp` and `session` are the service
/// credentials. All three are write-or-delete only from here — nothing in this
/// module hands a stored value back across IPC.
const ALLOWED_SCOPES: &[&str] = &["byok", "uadp", "session"];

/// The longest secret this command will store.
///
/// Provider API keys are on the order of 50–200 characters. The cap is not a
/// format check — key formats differ per vendor and will change — it just stops
/// the IPC surface being used to write megabytes into the OS credential store.
const MAX_SECRET_LEN: usize = 8 * 1024;

fn check_scope(scope: &str) -> Result<(), String> {
    if ALLOWED_SCOPES.contains(&scope) {
        Ok(())
    } else {
        Err("invalid scope".to_string())
    }
}

/// Reject a key name that is not a plain identifier.
///
/// The name becomes part of the OS keychain entry, so it must not be able to
/// carry structure — separators, newlines, or anything that would let one entry
/// be written under a name that reads as another.
fn check_key(key: &str) -> Result<(), String> {
    if key.is_empty() || key.len() > 128 {
        return Err("invalid key".to_string());
    }
    if !key
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    {
        return Err("invalid key".to_string());
    }
    Ok(())
}

/// Store a secret.
///
/// This must stay reachable from the webview: typing a key into Settings is the
/// only way a key gets in, and the UI that does it runs there. Note what that
/// means, because it is the residual risk and no amount of validation here
/// removes it — anything executing in the main webview can *replace* the user's
/// key with another. It cannot read the old one, but a swapped key sends the
/// user's prompts to, and bills them to, someone else, silently. The defence
/// for that is the CSP in `tauri.conf.json` keeping foreign script out of the
/// webview in the first place, not this function.
#[tauri::command]
pub async fn secret_set(scope: String, key: String, value: String) -> Result<(), String> {
    check_scope(&scope)?;
    check_key(&key)?;
    if value.is_empty() {
        return Err("value must not be empty".to_string());
    }
    if value.len() > MAX_SECRET_LEN {
        return Err("value is too long".to_string());
    }
    SecretStore::set(&scope, &key, &value).map_err(|e| e.to_string())
}

/// Remove a secret. The "Delete key" button in BYOK settings.
#[tauri::command]
pub async fn secret_delete(scope: String, key: String) -> Result<(), String> {
    check_scope(&scope)?;
    check_key(&key)?;
    SecretStore::delete(&scope, &key).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_three_known_scopes_are_writable() {
        for ok in ["byok", "uadp", "session"] {
            assert!(check_scope(ok).is_ok());
        }
        // `plugin` is the pairing-token scope of `commands/plugins.rs`: the
        // webview may neither replace nor delete a plugin token.
        for bad in ["", "BYOK", "byok ", "other", "../byok", "plugin"] {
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
            &"x".repeat(129),
        ] {
            assert!(check_key(bad).is_err(), "accepted key {bad:?}");
        }
    }
}
