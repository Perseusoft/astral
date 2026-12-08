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
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

/// The keychain store's own bookkeeping entry (`identity-broker`'s `INDEX_KEY`).
/// A webview that could write or delete it could corrupt the store's index.
const RESERVED_KEY: &str = "__index";

/// Whether `key` is an entry the store or the gateway signer keeps for itself.
///
/// Refused in every scope, not only `session`: the names mean nothing to the
/// webview, and a scope check is one more thing to get wrong.
fn is_reserved(key: &str) -> bool {
    key == RESERVED_KEY || crate::gateway_auth::RESERVED_KEYS.contains(&key)
}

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
/// be written under a name that reads as another. The store's own `__index`
/// entry and the gateway signer's install credential are refused for the same
/// reason.
fn check_key(key: &str) -> Result<(), String> {
    if key.is_empty() || key.len() > 128 || is_reserved(key) {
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

/// Ask the user, with a native dialog drawn by Rust, whether to go ahead.
///
/// A dialog the webview cannot click or answer is what makes "the user agreed"
/// something script in the webview cannot forge. Cancel, close or any failure to
/// show it is a refusal.
pub(crate) async fn confirm<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    title: &str,
    message: String,
) -> bool {
    confirm_with(app, title, message, "Continue", "Cancel").await
}

/// [`confirm`] with its own button labels. `ok` is the only way to a `true`.
pub(crate) async fn confirm_with<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    title: &str,
    message: String,
    ok_label: &str,
    cancel_label: &str,
) -> bool {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .message(message)
        .title(title)
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom(
            ok_label.to_string(),
            cancel_label.to_string(),
        ))
        .show(move |ok| {
            let _ = tx.send(ok);
        });
    rx.await.unwrap_or(false)
}

/// Whether a value is already stored, read off the async workers.
async fn exists(scope: &str, key: &str) -> Result<bool, String> {
    let (scope, key) = (scope.to_owned(), key.to_owned());
    tokio::task::spawn_blocking(move || SecretStore::get(&scope, &key))
        .await
        .map_err(|e| e.to_string())?
        .map(|v| v.is_some())
        .map_err(|e| e.to_string())
}

/// Drop `llm-client`'s memory of which providers have a key.
fn invalidate(scope: &str, key: &str) {
    if scope == "byok" {
        llm_client::invalidate_key_cache(Some(key));
    }
}

/// Store a secret.
///
/// This must stay reachable from the webview: typing a key into Settings is the
/// only way a key gets in, and the UI that does it runs there. A first-time set
/// needs nothing more. *Replacing* a stored key is different: a swapped key
/// would silently send the user's prompts to, and bill them to, someone else,
/// and script in the webview could do it. So replacing asks the user through a
/// native dialog that Rust shows and only the user can answer.
#[tauri::command]
pub async fn secret_set(
    webview: tauri::Webview,
    app: tauri::AppHandle,
    scope: String,
    key: String,
    value: String,
) -> Result<(), String> {
    // Defence in depth: the ACL grants these to the main webview only, and the
    // command re-checks the caller's label as the chat confirmation does.
    crate::devmcp::main_only(&webview)?;
    check_scope(&scope)?;
    check_key(&key)?;
    if value.is_empty() {
        return Err("value must not be empty".to_string());
    }
    if value.len() > MAX_SECRET_LEN {
        return Err("value is too long".to_string());
    }
    if exists(&scope, &key).await? {
        let message = format!("Replace the stored \"{key}\" key ({scope}) with a new value?");
        if !confirm(&app, "Replace stored key", message).await {
            return Err("cancelled by the user".to_string());
        }
    }
    let (s, k) = (scope.clone(), key.clone());
    let result = tokio::task::spawn_blocking(move || SecretStore::set(&s, &k, &value))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string());
    invalidate(&scope, &key);
    if result.is_ok() {
        refresh_literals(&scope).await;
    }
    result
}

/// Remove a secret. The "Delete key" button in BYOK settings. Asks the user
/// through a native dialog first, for the same reason `secret_set` does.
#[tauri::command]
pub async fn secret_delete(
    webview: tauri::Webview,
    app: tauri::AppHandle,
    scope: String,
    key: String,
) -> Result<(), String> {
    // Defence in depth: the ACL grants these to the main webview only, and the
    // command re-checks the caller's label as the chat confirmation does.
    crate::devmcp::main_only(&webview)?;
    check_scope(&scope)?;
    check_key(&key)?;
    if exists(&scope, &key).await? {
        let message = format!("Delete the stored \"{key}\" key ({scope})?");
        if !confirm(&app, "Delete stored key", message).await {
            return Err("cancelled by the user".to_string());
        }
    }
    let (s, k) = (scope.clone(), key.clone());
    let result = tokio::task::spawn_blocking(move || SecretStore::delete(&s, &k))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string());
    invalidate(&scope, &key);
    if result.is_ok() {
        refresh_literals(&scope).await;
    }
    result
}

/// When the BYOK key values are held for literal redaction: never until
/// something that can emit MCP output starts, then once, then refreshed on
/// writes. Until the first use no key value is read from the keychain at
/// launch and none sits in this process's memory.
pub(crate) struct LazyLiterals {
    registered: tokio::sync::OnceCell<()>,
    /// Set when the first `ensure` begins, so a write that lands while the
    /// first load is still running (`OnceCell::initialized` is false until it
    /// ends) is not mistaken for "never used".
    started: std::sync::atomic::AtomicBool,
    /// Serialises loads: two refreshes cannot apply their reads out of order.
    load_lock: tokio::sync::Mutex<()>,
}

impl LazyLiterals {
    pub(crate) const fn new() -> Self {
        Self { registered: tokio::sync::OnceCell::const_new(), started: std::sync::atomic::AtomicBool::new(false), load_lock: tokio::sync::Mutex::const_new(()) }
    }

    /// Has the first registration begun (it may still be running)?
    #[cfg(test)]
    pub(crate) fn is_started(&self) -> bool {
        self.started.load(std::sync::atomic::Ordering::SeqCst)
    }

    /// Register on first use, once. Concurrent first callers wait for the same
    /// registration, so no output is produced before it finished.
    pub(crate) async fn ensure<F, Fut>(&self, load: F)
    where
        F: Fn() -> Fut,
        Fut: std::future::Future<Output = ()>,
    {
        self.started.store(true, std::sync::atomic::Ordering::SeqCst);
        self.registered
            .get_or_init(|| async {
                let _g = self.load_lock.lock().await;
                load().await;
            })
            .await;
    }

    /// After a write to the keys: if the first registration has begun, wait for
    /// it and load again (its read may predate the write). If it has not, the
    /// first use will read the current values anyway.
    pub(crate) async fn refresh<F, Fut>(&self, load: F)
    where
        F: Fn() -> Fut,
        Fut: std::future::Future<Output = ()>,
    {
        if self.started.load(std::sync::atomic::Ordering::SeqCst) {
            self.ensure(&load).await;
            let _g = self.load_lock.lock().await;
            load().await;
        }
    }
}

static BYOK_LITERALS: LazyLiterals = LazyLiterals::new();

/// Register the BYOK key values for literal redaction the first time something
/// that can emit MCP output starts (the Developer-mode server, or the chat
/// agent's first tool call). Later calls return at once.
pub async fn ensure_byok_literals() {
    BYOK_LITERALS.ensure(register_byok_literals).await;
}

/// After a write to the `byok` scope, re-register the stored key values for
/// literal redaction in MCP output, if they were registered already. Other
/// scopes are not registered.
async fn refresh_literals(scope: &str) {
    if scope == "byok" {
        BYOK_LITERALS.refresh(register_byok_literals).await;
    }
}

/// Read every stored BYOK key (off the async workers) and register the values
/// with `astral_mcp::redact::set_literal_secrets("byok", ..)`, so a key that a
/// page, a tool result or a log line echoes back is masked even though it has
/// no recognisable shape. The values stay in memory inside `astral-mcp` for the
/// rest of the process once registered (see [`LazyLiterals`]: not before first
/// use); they are never logged or returned. A keychain failure leaves the set
/// empty.
async fn register_byok_literals() {
    let read = tokio::task::spawn_blocking(|| -> Result<Vec<String>, String> {
        let names = SecretStore::list("byok").map_err(|e| e.to_string())?;
        let mut values = Vec::with_capacity(names.len());
        for n in names.iter().filter(|n| check_key(n).is_ok()) {
            if let Some(v) = SecretStore::get("byok", n).map_err(|e| e.to_string())? {
                values.push(v);
            }
        }
        Ok(values)
    })
    .await;
    match read {
        Ok(Ok(values)) => astral_mcp::redact::set_literal_secrets("byok", values),
        Ok(Err(e)) => {
            tracing::warn!(error = %e, "could not read the BYOK keys for output redaction; the literal set is empty");
            astral_mcp::redact::set_literal_secrets("byok", Vec::<String>::new());
        }
        Err(e) => {
            tracing::warn!(error = %e, "the BYOK key read for output redaction did not finish; the literal set is empty");
            astral_mcp::redact::set_literal_secrets("byok", Vec::<String>::new());
        }
    }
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

    /// The install key, id, token and renewal time are the signer's. `secret_set`
    /// and `secret_delete` both validate with `check_key`, so a reserved name
    /// reaches neither the write nor the delete (the keychain asks nothing).
    #[test]
    fn the_gateway_signers_install_credential_is_not_a_writable_key() {
        for reserved in ["install_key", "install_id", "install_token", "install_renew_after", "install_revoked"] {
            assert!(check_key(reserved).is_err(), "{reserved} must be refused");
        }
        assert_eq!(crate::gateway_auth::RESERVED_KEYS.len(), 5, "the list the signer reads and the list the webview is refused must be the same five");
        for reserved in crate::gateway_auth::RESERVED_KEYS {
            assert!(check_key(reserved).is_err(), "{reserved} must be refused");
        }
        assert!(check_key("install_keys").is_ok(), "only the exact names are reserved");
    }

    /// Both writing commands go through `check_key` before they touch the store.
    #[test]
    fn the_writing_commands_check_the_key_before_the_store() {
        let source = include_str!("secret.rs");
        let code = source.split("#[cfg(test)]").next().expect("code");
        for command in ["pub async fn secret_set(", "pub async fn secret_delete("] {
            let body = &code[code.find(command).expect("command")..];
            let body = &body[..body.find("#[tauri::command]").unwrap_or(body.len())];
            let check = body.find("check_key(&key)?").expect("the key is checked");
            let touch = body.find("SecretStore::").expect("the store is used");
            assert!(check < touch, "{command} must check the key first");
        }
    }

    #[test]
    fn the_stores_index_entry_is_not_a_writable_key() {
        assert!(check_key("__index").is_err());
        // Only the exact reserved name is refused, not names that merely contain it.
        assert!(check_key("__index2").is_ok());
        assert!(check_key("my__index").is_ok());
    }

    #[tokio::test]
    async fn byok_literals_are_not_read_until_first_use_and_refresh_only_when_registered() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        let lazy = LazyLiterals::new();
        let reads = AtomicUsize::new(0);
        let load = || async {
            reads.fetch_add(1, Ordering::SeqCst);
        };
        // A write before any use reads nothing: the first use will.
        lazy.refresh(load).await;
        assert!(!lazy.is_started());
        assert_eq!(reads.load(Ordering::SeqCst), 0, "no keychain read at launch or on a write before first use");
        // First use registers once, however many callers ask at the same time.
        tokio::join!(lazy.ensure(load), lazy.ensure(load), lazy.ensure(load));
        assert!(lazy.is_started());
        assert_eq!(reads.load(Ordering::SeqCst), 1);
        lazy.ensure(load).await;
        assert_eq!(reads.load(Ordering::SeqCst), 1, "registered once");
        // Now a write refreshes.
        lazy.refresh(load).await;
        assert_eq!(reads.load(Ordering::SeqCst), 2);
    }

    #[tokio::test]
    async fn a_key_written_while_the_first_load_runs_is_registered() {
        use std::sync::{Arc, Mutex};
        use std::time::Duration;
        let lazy = Arc::new(LazyLiterals::new());
        let keychain = Arc::new(Mutex::new("old".to_owned()));
        let applied = Arc::new(Mutex::new(String::new()));
        // A slow loader: it reads the keychain, then takes a while to apply.
        let load = {
            let (keychain, applied) = (Arc::clone(&keychain), Arc::clone(&applied));
            move || {
                let (keychain, applied) = (Arc::clone(&keychain), Arc::clone(&applied));
                async move {
                    let read = keychain.lock().unwrap().clone();
                    tokio::time::sleep(Duration::from_millis(80)).await;
                    *applied.lock().unwrap() = read;
                }
            }
        };
        let first = tokio::spawn({
            let (lazy, load) = (Arc::clone(&lazy), load.clone());
            async move { lazy.ensure(load).await }
        });
        tokio::time::sleep(Duration::from_millis(20)).await;
        assert!(lazy.is_started(), "the first load is running");
        // secret_set during the first load: write, then refresh.
        *keychain.lock().unwrap() = "new".to_owned();
        lazy.refresh(load).await;
        first.await.unwrap();
        assert_eq!(*applied.lock().unwrap(), "new", "the new key must not stay unredacted");
    }

    #[test]
    fn startup_does_not_register_the_byok_literals() {
        let main = include_str!("../main.rs");
        assert!(!main.contains("register_byok_literals"), "main.rs must not read the keys at launch");
        assert!(!main.contains("ensure_byok_literals"), "main.rs must not register at launch");
        // The reports sender runs at every launch under `auto`: it takes the loader as a
        // parameter (behaviour tested in `reports`), and production passes `ensure_byok_literals`
        // from `send` only, never from inside `send_in` before the empty-list return.
        // A CRLF checkout (Windows) must not hide the end of the function.
        let reports = include_str!("../reports/mod.rs").replace("\r\n", "\n");
        let send_in = &reports[reports.find("pub async fn send_in").expect("send_in")..];
        assert!(!send_in[..send_in.find("\n}\n").expect("end of send_in")].contains("ensure_byok_literals"), "send_in must call its loader parameter, not the keychain read");
        assert!(reports.contains("send_in(&dir, ids, note, crate::commands::secret::ensure_byok_literals)"));
    }
}
