//! Whose tab is it (#165): a tab an agent opened with `open_tab` belongs to
//! that agent. Another MCP client cannot act on it, and can read it only if the
//! person shared it explicitly. The person (the app itself) is never refused.
//!
//! * **Key.** The owner is the *bridge process* that asked (`DevPaths::bridge_id`,
//!   a random id the `astral-mcp` bridge sends in its handshake and keeps across
//!   reconnects), not the MCP session id (a reconnect is a new session) and not
//!   `clientInfo.name` (two windows of one client share it). A client with no
//!   bridge id (a direct socket, an older bridge) falls back to its session id,
//!   which is stable for the life of the connection but not across a reconnect.
//! * **Release.** Ownership lasts until the tab is closed. It is not released
//!   when the owner disconnects: a reconnect gap must not open the tab to
//!   others, and the person can always close or take over a tab. A restarted
//!   client is a new bridge and `open_tab`s again.
//! * **Not owned:** tabs the person opened, streaming tabs and a chat's tabs.
//!   They behave as before (shared means usable by any connected agent).

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};

/// What records an owner for a tab id.
type ClaimFn = Arc<dyn Fn(&str) + Send + Sync>;

/// Who is opening a tab, handed to the host inside `OpenTabRequest` (#165).
///
/// `key` is the caller's ownership key (see the module doc); a host that gives
/// each agent its own window folds it into the window's identity. `claim`
/// records the caller as the owner: a host calls [`TabClaim::claim`] with the
/// new tab's id *before* the tab can be listed or reached, so there is no
/// moment where an agent's tab is nobody's. Both are `None` for the app.
#[derive(Clone, Default)]
pub struct TabClaim {
    key: Option<String>,
    hook: Option<ClaimFn>,
}

impl TabClaim {
    #[must_use]
    pub fn new(key: Option<String>, hook: Option<ClaimFn>) -> Self {
        Self { key, hook }
    }

    /// The caller's ownership key.
    #[must_use]
    pub fn key(&self) -> Option<&str> {
        self.key.as_deref()
    }

    /// Record the caller as the owner of `tab_id` (idempotent).
    pub fn claim(&self, tab_id: &str) {
        if let Some(h) = &self.hook {
            h(tab_id);
        }
    }
}

impl std::fmt::Debug for TabClaim {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("TabClaim").field("key", &self.key).finish_non_exhaustive()
    }
}

/// Equal when the keys are (the hook is behaviour, not identity).
impl PartialEq for TabClaim {
    fn eq(&self, other: &Self) -> bool {
        self.key == other.key
    }
}
impl Eq for TabClaim {}

/// Who opened a tab.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Owner {
    /// The bridge id, or `session:<n>` without one.
    pub key: String,
    /// The client's name, for the message another agent reads and for `list_tabs`.
    pub name: Option<String>,
}

/// Most owned tabs remembered. Tabs that are gone are pruned on every listing.
const MAX_OWNED: usize = 1024;

#[derive(Default)]
pub(crate) struct Owners(Mutex<HashMap<String, Owner>>);

impl Owners {
    fn map(&self) -> std::sync::MutexGuard<'_, HashMap<String, Owner>> {
        self.0.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    pub(crate) fn claim(&self, tab_id: &str, owner: Owner) {
        let mut m = self.map();
        if m.len() >= MAX_OWNED && !m.contains_key(tab_id) {
            // Never reached with pruning; refuse to grow rather than evict a live owner.
            return;
        }
        m.insert(tab_id.to_owned(), owner);
    }

    pub(crate) fn get(&self, tab_id: &str) -> Option<Owner> {
        self.map().get(tab_id).cloned()
    }

    /// Forget the tabs that no longer exist.
    pub(crate) fn retain_open(&self, open: &HashSet<&str>) {
        self.map().retain(|id, _| open.contains(id.as_str()));
    }
}

/// The caller's key. `None` is the app itself (the person): always allowed.
#[must_use]
pub(crate) fn caller_key(session: u64, bridge_id: Option<&str>) -> Option<String> {
    if session == 0 {
        return None;
    }
    Some(bridge_id.map_or_else(|| format!("session:{session}"), str::to_owned))
}

/// May `caller` use `tool` on a tab owned by `owner`?
///
/// `read_only` is whether the tool only reads the page; `person_shared` whether
/// the person has shared the tab explicitly since the agent opened it.
///
/// # Errors
///
/// A message fit for the agent, naming the owner and what to do instead.
pub(crate) fn decide(owner: Option<&Owner>, caller: Option<&str>, read_only: bool, person_shared: bool, tool: &str, tab_id: &str) -> Result<(), String> {
    let (Some(owner), Some(caller)) = (owner, caller) else { return Ok(()) };
    if owner.key == caller {
        return Ok(());
    }
    if read_only && person_shared {
        return Ok(());
    }
    let whose = owner.name.as_deref().map_or_else(|| "another agent".to_owned(), |n| format!("another agent ({n})"));
    let id: String = tab_id.chars().take(80).collect();
    if read_only {
        Err(format!(
            "tab {id} belongs to {whose}, and the person has not shared it with you, so {tool} cannot read it. Open your own tab with open_tab, or ask the person to share this one in Astral."
        ))
    } else {
        Err(format!(
            "tab {id} belongs to {whose}: only the agent that opened it can drive it, so {tool} is refused. Open your own tab with open_tab."
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn alice() -> Owner {
        Owner { key: "bridge-a".into(), name: Some("Alice".into()) }
    }

    #[test]
    fn the_ownership_matrix() {
        let a = alice();
        // (caller, read_only, person_shared, allowed)
        let cases = [
            (Some("bridge-a"), false, false, true),  // the owner acts
            (Some("bridge-a"), true, false, true),   // the owner reads
            (Some("bridge-b"), false, false, false), // another agent acts
            (Some("bridge-b"), true, false, false),  // another agent reads, not shared by the person
            (Some("bridge-b"), true, true, true),    // ... shared by the person: readable
            (Some("bridge-b"), false, true, false),  // ... but still not drivable
            (None, false, false, true),              // the person acts
        ];
        for (caller, read_only, shared, want) in cases {
            let got = decide(Some(&a), caller, read_only, shared, "click", "panel-mcp-1");
            assert_eq!(got.is_ok(), want, "{caller:?} read_only={read_only} shared={shared}: {got:?}");
        }
        assert!(decide(None, Some("bridge-b"), false, false, "click", "t").is_ok(), "an unowned tab is as before");
    }

    #[test]
    fn the_refusal_names_the_owner_and_points_at_open_tab() {
        let e = decide(Some(&alice()), Some("bridge-b"), false, false, "click", "panel-mcp-1").unwrap_err();
        assert!(e.contains("another agent (Alice)") && e.contains("open_tab"), "{e}");
        let e = decide(Some(&alice()), Some("bridge-b"), true, false, "snapshot", "panel-mcp-1").unwrap_err();
        assert!(e.contains("not shared") && e.contains("open_tab"), "{e}");
    }

    #[test]
    fn a_reconnect_keeps_the_key_and_the_fallback_is_per_session() {
        assert_eq!(caller_key(0, Some("x")), None);
        assert_eq!(caller_key(7, Some("bridge-a")), caller_key(9, Some("bridge-a")), "a new session of the same bridge");
        assert_ne!(caller_key(7, None), caller_key(9, None));
    }

    #[test]
    fn closed_tabs_are_forgotten() {
        let o = Owners::default();
        o.claim("t1", alice());
        o.claim("t2", alice());
        o.retain_open(&HashSet::from(["t2"]));
        assert!(o.get("t1").is_none() && o.get("t2").is_some());
    }
}
