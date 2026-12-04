//! Local password manager for browser tabs (issue #103, `docs/Astral_Passwords.md`).
//!
//! ## What lives where
//!
//! * The **secret** is in the OS keychain (`identity_broker::SecretStore`,
//!   scope [`SCOPE`], key = the entry id). No IPC command returns it, and
//!   `passwords` is deliberately not in `commands/secret.rs`'s scope list.
//! * The **metadata** (id, origin, username, timestamps, tombstone) is in
//!   `<data dir>/astral/passwords.sqlite` ([`store`]).
//! * A credential captured from a form waits **in memory** until the user
//!   answers "Save password?" ([`pending`]).
//!
//! ## Modules
//!
//! | module | what |
//! |---|---|
//! | [`store`] | the SQLite file: entries, tombstones, the "never save" list |
//! | [`vault`] | store + keychain together, in the order that never leaves a secret without a row |
//! | [`pending`] | the captured credential per tab, expiring |
//! | [`page`] | the page scripts and the engine calls that run them (fill, read, probe) |
//! | [`capture`] | what happens when the page reports a submitted login |
//! | [`tabs`] | the operations on a live tab: state, save, fill, resolve |
//! | [`cross`] | logins saved for another origin: the loopback group, the picker, "save for this site" (#170) |
//! | [`suggest`] | suggest saved logins when the user focuses a login field (#116) |
//! | `mac` | macOS: the isolated-world user scripts and their message handlers |
//!
//! Names and shapes here are the IPC contract with the TypeScript UI; see
//! `commands/passwords.rs`.

// Product and platform names are prose here.
#![allow(clippy::doc_markdown)]

use serde::Serialize;
use tokio::sync::OnceCell;

pub mod capture;
pub mod cross;
#[cfg(target_os = "macos")]
pub mod mac;
pub mod page;
pub mod pending;
pub mod store;
pub mod suggest;
pub mod tabs;
pub mod vault;

pub use store::PasswordStore;
pub use vault::{Keychain, SecretBackend, Vault};

/// The keychain scope that holds the secrets.
pub const SCOPE: &str = "passwords";

/// Event: a login was captured and the user is asked whether to save it.
pub const EVENT_OFFER_SAVE: &str = "passwords:offer-save";
/// Event: the saved logins of a tab changed (a save through the banner or the
/// key); the key button refreshes on it.
pub const EVENT_CHANGED: &str = "passwords:changed";
/// Event: the page has a password field and saved entries exist for its origin.
pub const EVENT_AVAILABLE: &str = "passwords:available";

/// Largest username and password accepted (bytes).
const MAX_USERNAME_BYTES: usize = 512;
const MAX_PASSWORD_BYTES: usize = 4096;

/// Can this build capture and fill in tabs? macOS only for now; the store and
/// the management commands work everywhere.
pub const TAB_SUPPORTED: bool = cfg!(target_os = "macos");

/// `passwords: ` is the prefix of every error string the IPC returns.
#[derive(Debug, thiserror::Error)]
pub enum PasswordsError {
    #[error("not supported on this platform yet")]
    Unsupported,
    #[error("this tab is not eligible ({0})")]
    NotEligible(&'static str),
    #[error("only https origins (and http on localhost) are supported")]
    BadOrigin,
    #[error("{0}")]
    Invalid(&'static str),
    #[error("no such password entry")]
    NotFound,
    #[error("an entry for this username already exists on this site")]
    Conflict,
    #[error("tab not found")]
    NoTab,
    #[error("the tab is on a different site than this entry")]
    OriginMismatch,
    #[error("no password field found on this page")]
    NoField,
    #[error("more than one password field; click into the one to fill")]
    AmbiguousField,
    #[error("not filled: {0}")]
    FieldRefused(&'static str),
    #[error("this offer is no longer current")]
    StaleOffer,
    #[error("nothing to save (the login expired)")]
    NothingPending,
    #[error("no username and password are filled in on this page")]
    NothingToSave,
    #[error("could not read or write the password database")]
    Storage,
    #[error("keychain: {0}")]
    Keychain(String),
    #[error("the page could not be reached: {0}")]
    Engine(String),
}

impl From<PasswordsError> for String {
    fn from(e: PasswordsError) -> Self {
        format!("passwords: {e}")
    }
}

pub type Result<T> = std::result::Result<T, PasswordsError>;

/// One saved login as the UI sees it. Never carries the password. Times are
/// milliseconds since the Unix epoch.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PasswordEntry {
    pub id: String,
    pub origin: String,
    pub username: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub last_used_at: Option<i64>,
}

/// What the UI needs to know about a tab to show the key icon.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PasswordTabState {
    pub supported: bool,
    pub eligible: bool,
    pub reason: Option<String>,
    pub origin: Option<String>,
    pub has_password_field: bool,
    pub entries: Vec<PasswordEntry>,
}

impl PasswordTabState {
    /// A tab the manager does nothing for.
    #[must_use]
    pub fn unavailable(supported: bool, reason: impl Into<String>) -> Self {
        Self { supported, eligible: false, reason: Some(reason.into()), origin: None, has_password_field: false, entries: Vec::new() }
    }
}

/// `now` in ms since the epoch.
#[must_use]
pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
}

// ── Origins ──────────────────────────────────────────────────────────────────

/// Is this parsed host the local machine's loopback (`localhost`, `127.0.0.1`,
/// `::1`)? The one definition [`normalize_origin`], [`is_secure_origin`] and
/// [`cross::is_loopback`] share. The URL parser has already folded case and
/// numeric spellings (`2130706433`, `0x7f.1` become `127.0.0.1`), so those are
/// loopback; `localhost.`, `127.0.0.2`, `0.0.0.0` and `::ffff:127.0.0.1` are not.
#[must_use]
pub(crate) fn is_loopback_host(host: Option<url::Host<&str>>) -> bool {
    match host {
        Some(url::Host::Domain(d)) => d == "localhost",
        Some(url::Host::Ipv4(ip)) => ip == std::net::Ipv4Addr::LOCALHOST,
        Some(url::Host::Ipv6(ip)) => ip == std::net::Ipv6Addr::LOCALHOST,
        None => false,
    }
}

/// The exact origin (`scheme://host[:port]`, default port omitted, host
/// lower-cased) of a URL, or an error when the manager must not handle it.
///
/// Accepts `https`, and `http` only for `localhost`, `127.0.0.1` and `::1`.
/// Everything else (other schemes, other plain-http hosts, no host, a URL
/// that does not parse) is rejected, so a password is never offered to or
/// saved for an origin an eavesdropper could read or spoof.
///
/// # Errors
///
/// [`PasswordsError::BadOrigin`].
pub fn normalize_origin(raw: &str) -> Result<String> {
    let url = url::Url::parse(raw.trim()).map_err(|_| PasswordsError::BadOrigin)?;
    let allowed = match url.scheme() {
        "https" => true,
        "http" => is_loopback_host(url.host()),
        _ => false,
    };
    if !allowed || url.host_str().is_none_or(str::is_empty) {
        return Err(PasswordsError::BadOrigin);
    }
    Ok(url.origin().ascii_serialization())
}

/// May a saved login be filled into (or offered for) a page of this origin?
/// Only a secure one: `https`, or plain `http` on a loopback host (`localhost`,
/// `127.0.0.1`, `::1`; the owner's decision for local development servers,
/// #117). Any other plain-http page could be read or rewritten on the wire.
#[must_use]
pub fn is_secure_origin(origin: &str) -> bool {
    let Ok(url) = url::Url::parse(origin) else { return false };
    match url.scheme() {
        "https" => url.host_str().is_some_and(|h| !h.is_empty()),
        "http" => is_loopback_host(url.host()),
        _ => false,
    }
}

// ── Which tabs may use the manager ───────────────────────────────────────────

/// Why a tab is excluded.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ineligible {
    Ephemeral,
    ChatPanel,
    AgentPanel,
    SharedWithAgent,
    Streaming,
}

impl Ineligible {
    /// The short reason shown to the user and put in the error string.
    #[must_use]
    pub fn reason(self) -> &'static str {
        match self {
            Self::Ephemeral => "ephemeral",
            Self::ChatPanel => "chat panel",
            Self::AgentPanel => "agent panel",
            Self::SharedWithAgent => "shared with an AI agent",
            Self::Streaming => "streaming service",
        }
    }
}

impl From<Ineligible> for PasswordsError {
    fn from(i: Ineligible) -> Self {
        Self::NotEligible(i.reason())
    }
}

/// The part of eligibility that does not change while a tab lives: its id and
/// the profile it was opened with.
///
/// # Errors
///
/// The reason the tab is excluded.
pub fn check_static(tab_id: &str, profile: &astral_mcp::server::TabProfile) -> std::result::Result<(), Ineligible> {
    use crate::commands::streaming_app::MOUNT_TAB_PREFIX;
    if tab_id.starts_with("panel-chat-") {
        return Err(Ineligible::ChatPanel);
    }
    if tab_id.starts_with("panel-mcp-") {
        return Err(Ineligible::AgentPanel);
    }
    if tab_id.starts_with(MOUNT_TAB_PREFIX) {
        return Err(Ineligible::Streaming);
    }
    if *profile == astral_mcp::server::TabProfile::Ephemeral {
        return Err(Ineligible::Ephemeral);
    }
    Ok(())
}

/// [`check_static`] plus the part that can change at any moment: whether
/// Developer mode currently lets an agent reach the tab.
///
/// # Errors
///
/// The reason the tab is excluded.
pub fn check_eligible(
    tab_id: &str,
    profile: &astral_mcp::server::TabProfile,
    agent_reachable: bool,
) -> std::result::Result<(), Ineligible> {
    check_static(tab_id, profile)?;
    if agent_reachable {
        return Err(Ineligible::SharedWithAgent);
    }
    Ok(())
}

/// A tab is reachable by an agent when Developer mode lets MCP clients reach it
/// **or** the in-app chat's Browse mode holds it.
#[must_use]
pub fn agent_reach(developer_mode: bool, chat_holds: bool) -> bool {
    developer_mode || chat_holds
}

/// [`check_eligible`] for a live tab, reading the profile and Developer mode's
/// reachability from the app.
///
/// # Errors
///
/// The reason the tab is excluded.
pub fn eligibility_of(tab_id: &str) -> std::result::Result<(), Ineligible> {
    check_eligible(tab_id, &crate::commands::browser_profile::profile_of(tab_id), crate::devmcp::tab_reachable_by_agent(tab_id))
}

// ── The shared vault ─────────────────────────────────────────────────────────

static VAULT: OnceCell<Vault> = OnceCell::const_new();

/// The app's vault: `passwords.sqlite` plus the OS keychain, opened on first
/// use.
///
/// # Errors
///
/// [`PasswordsError::Storage`] when the file cannot be opened.
pub async fn vault() -> Result<&'static Vault> {
    VAULT
        .get_or_try_init(|| async {
            let path = dirs::data_dir()
                .map(|d| d.join("astral").join("passwords.sqlite"))
                .ok_or(PasswordsError::Storage)?;
            let store = PasswordStore::open(&path).await?;
            Ok(Vault::new(store, std::sync::Arc::new(Keychain)))
        })
        .await
}

/// Use `vault` as the app's vault, if none was opened yet. For the end-to-end
/// example, which cannot reach the OS keychain under a temporary `HOME`;
/// returns `false` when a vault already exists. The app never calls it.
pub fn install_vault(vault: Vault) -> bool {
    VAULT.set(vault).is_ok()
}

/// A tab closed: forget what it was going to save.
pub fn tab_closed(tab_id: &str) {
    pending::global().clear(tab_id);
    cross::offers().forget(tab_id);
    suggest::tab_closed(tab_id);
}

#[cfg(test)]
mod tests {
    use super::*;
    use astral_mcp::server::TabProfile;

    #[test]
    fn origin_accept_and_reject_table() {
        let accept = [
            ("https://example.com", "https://example.com"),
            ("https://example.com/login?next=/a#x", "https://example.com"),
            ("HTTPS://Example.COM:443/", "https://example.com"),
            ("https://example.com:8443/x", "https://example.com:8443"),
            ("https://sub.example.com", "https://sub.example.com"),
            ("http://localhost", "http://localhost"),
            ("http://localhost:4577/login", "http://localhost:4577"),
            ("http://127.0.0.1:3000/", "http://127.0.0.1:3000"),
            ("http://[::1]:8080/", "http://[::1]:8080"),
            ("  https://example.com/  ", "https://example.com"),
            ("https://someone@example.com/", "https://example.com"),
        ];
        for (input, want) in accept {
            assert_eq!(normalize_origin(input).as_deref().ok(), Some(want), "{input}");
        }
        let reject = [
            "http://example.com",
            "http://192.168.1.10:3000",
            "http://127.0.0.2",
            "http://localhost.evil.com",
            "http://foo.localhost",
            "ftp://example.com",
            "file:///etc/passwd",
            "about:blank",
            "data:text/html,hi",
            "javascript:alert(1)",
            "https://",
            "example.com",
            "",
            "not a url",
        ];
        for input in reject {
            assert!(matches!(normalize_origin(input), Err(PasswordsError::BadOrigin)), "{input}");
        }
    }

    #[test]
    fn only_https_and_loopback_http_are_secure_origins() {
        for ok in ["https://example.com", "https://example.com:8443", "http://localhost:4560", "http://127.0.0.1:4560", "http://[::1]:3000"] {
            assert!(is_secure_origin(ok), "{ok}");
        }
        for bad in ["http://example.com", "http://192.168.1.10", "http://127.0.0.2", "http://localhost.evil.com", "ftp://example.com", "file:///etc/hosts", "about:blank", "null", ""] {
            assert!(!is_secure_origin(bad), "{bad}");
        }
        // Whatever the manager normalizes is secure; nothing else is saved.
        for raw in ["https://a.example/x", "http://localhost/x", "http://example.com/x"] {
            assert_eq!(normalize_origin(raw).is_ok(), is_secure_origin(raw), "{raw}");
        }
    }

    #[test]
    fn origin_match_is_exact() {
        let a = normalize_origin("https://example.com/").unwrap();
        assert_ne!(a, normalize_origin("https://www.example.com/").unwrap());
        assert_ne!(a, normalize_origin("https://example.com:8443/").unwrap());
        assert_ne!(normalize_origin("http://localhost:3000").unwrap(), normalize_origin("https://localhost:3000").unwrap());
    }

    #[test]
    fn eligibility_rules() {
        let default = TabProfile::Default;
        let project = TabProfile::Project { id: "p1".into() };
        assert_eq!(check_eligible("panel-1", &default, false), Ok(()));
        assert_eq!(check_eligible("panel-1", &project, false), Ok(()));
        assert_eq!(check_eligible("panel-1", &TabProfile::Ephemeral, false), Err(Ineligible::Ephemeral));
        assert_eq!(check_eligible("panel-chat-0123456789", &default, false), Err(Ineligible::ChatPanel));
        assert_eq!(check_eligible("panel-mcp-0123456789", &default, false), Err(Ineligible::AgentPanel));
        assert_eq!(check_eligible("streaming-app-netflix", &default, false), Err(Ineligible::Streaming));
        assert_eq!(check_eligible("panel-1", &default, true), Err(Ineligible::SharedWithAgent));
        // The id rules win over everything else.
        assert_eq!(check_eligible("panel-chat-1", &TabProfile::Ephemeral, true), Err(Ineligible::ChatPanel));
    }

    fn keys_of(v: &serde_json::Value, out: &mut std::collections::BTreeSet<String>) {
        match v {
            serde_json::Value::Object(m) => {
                for (k, v) in m {
                    out.insert(k.clone());
                    keys_of(v, out);
                }
            }
            serde_json::Value::Array(a) => a.iter().for_each(|v| keys_of(v, out)),
            _ => {}
        }
    }

    #[test]
    fn ipc_types_carry_no_password_field() {
        let entry = PasswordEntry { id: "i".into(), origin: "https://a.example".into(), username: "u".into(), created_at: 1, updated_at: 2, last_used_at: Some(3) };
        let state = PasswordTabState {
            supported: true,
            eligible: true,
            reason: None,
            origin: Some("https://a.example".into()),
            has_password_field: true,
            entries: vec![entry.clone()],
        };
        let mut keys = std::collections::BTreeSet::new();
        keys_of(&serde_json::to_value(&entry).unwrap(), &mut keys);
        let want: std::collections::BTreeSet<String> =
            ["id", "origin", "username", "createdAt", "updatedAt", "lastUsedAt"].into_iter().map(String::from).collect();
        assert_eq!(keys, want, "PasswordEntry is exactly the contract: any new field is a decision");
        let mut keys = std::collections::BTreeSet::new();
        keys_of(&serde_json::to_value(&state).unwrap(), &mut keys);
        let want: std::collections::BTreeSet<String> = [
            "supported", "eligible", "reason", "origin", "hasPasswordField", "entries", "id", "username", "createdAt", "updatedAt", "lastUsedAt",
        ]
        .into_iter()
        .map(String::from)
        .collect();
        assert_eq!(keys, want);
        // The one name with "password" in it is the boolean "has a field".
        for k in keys.iter().filter(|k| k.to_lowercase().contains("pass") || k.to_lowercase().contains("secret")) {
            assert_eq!(k, "hasPasswordField");
        }
        assert!(serde_json::to_value(&state).unwrap()["hasPasswordField"].is_boolean());
    }

    #[test]
    fn a_chat_bound_tab_is_not_eligible() {
        // Browse mode bound `panel-1` to a grant: Developer mode may be off, but
        // the chat's agent holds the tab, so it counts as reachable.
        assert!(!agent_reach(false, false));
        assert!(agent_reach(false, true));
        assert!(agent_reach(true, false));
        let default = astral_mcp::server::TabProfile::Default;
        assert_eq!(check_eligible("panel-1", &default, agent_reach(false, false)), Ok(()));
        assert_eq!(check_eligible("panel-1", &default, agent_reach(false, true)), Err(Ineligible::SharedWithAgent));
    }

    #[test]
    fn errors_carry_the_prefix_and_no_values() {
        let s: String = PasswordsError::Unsupported.into();
        assert_eq!(s, "passwords: not supported on this platform yet");
        let s: String = PasswordsError::NotEligible("ephemeral").into();
        assert_eq!(s, "passwords: this tab is not eligible (ephemeral)");
    }
}
