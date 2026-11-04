//! Local app plugins for Astral (`docs/Astral_Plugins.md`, contract in
//! `docs/Astral_Plugins_SDK.md`, protocol `astral-plugin/1`).
//!
//! A plugin is a native app on the same machine that, while it runs, serves a
//! small UADP service on `127.0.0.1` and writes a registry file saying where.
//! This crate is everything Astral needs to use one, with no Tauri in it:
//!
//! | Module | Does |
//! | --- | --- |
//! | [`registry`] | Reads `<data_dir>/astral/plugins/registry/*.json`, checks the pid is alive, removes stale files |
//! | [`manifest`] | `/.well-known/uadp.json` + the `plugin` block, validated; action → endpoint resolution |
//! | [`types`] | One profile per `plugin.type` (`music`, `video`, `tasks`, `notes`, `messaging`, `generic`) |
//! | [`conformance`] | What a manifest lacks against its profile ([`Gap`]) |
//! | [`client`] | The loopback HTTP client (Bearer, size caps, error mapping) |
//! | [`sse`] | The `text/event-stream` parser |
//! | [`vault`] | Where pairing tokens live: the OS keychain, scope `"plugin"` |
//! | [`store`] | Non-secret pairing records (scopes, `exe`, options) |
//! | [`broker`] | [`PluginBroker`]: the per-plugin state machine, pairing, actions, auto-reconnect |
//! | [`untrusted`] | Wrapping plugin data before it can reach an LLM |
//! | [`covers`] | `thumbnail_url` → `data:` URL, so the webview never needs a token |
//! | [`audit`] | Append-only log of plugin actions |
//!
//! ## Security invariants
//!
//! - **Loopback only.** Every URL this crate requests is built from
//!   `http://127.0.0.1:<port>`; nothing a plugin publishes can change the
//!   host. Redirects are never followed and system proxies are bypassed.
//! - **Tokens only in the OS keychain.** A token is read from the vault at the
//!   moment a request is built and is never part of any value this crate
//!   returns, emits, logs or serializes ([`client::Token`] has no `Serialize`
//!   and a redacting `Debug`).
//! - **Only paired and approved plugins are used.** Discovery reads a manifest
//!   (unauthenticated, as the SDK requires) and nothing else. Every action,
//!   stream and launch requires a pairing record plus a token, and the scope
//!   an action needs is checked here as well as by the plugin.
//! - **Plugin data is untrusted.** Anything meant for a model goes through
//!   [`untrusted::wrap`].

#![warn(clippy::pedantic)]
#![allow(clippy::module_name_repetitions)]

pub mod audit;
pub mod broker;
pub mod client;
pub mod conformance;
pub mod covers;
pub mod error;
pub mod manifest;
pub mod registry;
pub mod sse;
pub mod store;
pub mod types;
pub mod untrusted;
pub mod vault;

pub use broker::{
    BrokerConfig, BrokerEvent, PairingStarted, PluginBroker, PluginEndpointInfo, PluginStatus, QueueEvent,
    PluginSummary,
};
pub use conformance::{Gap, GapKind};
pub use error::PluginError;
pub use manifest::PluginManifest;
pub use types::PluginType;

/// The protocol this build speaks. A manifest declaring another major is
/// refused (SDK §8).
pub const PROTOCOL: &str = "astral-plugin/1";

/// The protocol major this build speaks.
pub const PROTOCOL_MAJOR: u32 = 1;

/// The keychain scope pairing tokens are stored under.
pub const KEYCHAIN_SCOPE: &str = "plugin";

/// Whether `id` is a valid plugin id: `[a-z0-9][a-z0-9_-]*`, at most 64
/// characters (SDK §3). The id names a keychain entry and a file, so it may
/// carry no structure.
#[must_use]
pub fn valid_plugin_id(id: &str) -> bool {
    let mut chars = id.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    id.len() <= 64
        && (first.is_ascii_lowercase() || first.is_ascii_digit())
        && chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_' || c == '-')
}

/// Milliseconds since the Unix epoch.
pub(crate) fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
}

/// Seconds since the Unix epoch.
pub(crate) fn now_secs() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_secs()).unwrap_or(i64::MAX))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plugin_ids_carry_no_structure() {
        for ok in ["homefi", "my-player", "a", "x_1", "0abc"] {
            assert!(valid_plugin_id(ok), "{ok}");
        }
        for bad in ["", "HomeFi", "-a", "_a", "a/b", "a.b", "a b", "../x", &"a".repeat(65)] {
            assert!(!valid_plugin_id(bad), "{bad}");
        }
    }
}
