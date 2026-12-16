//! The bookkeeping behind tab windows (#165), with no window system in it:
//! which window a tab lives in, which window an agent's `open_tab` goes to,
//! and the file that remembers detached panels across a restart. Everything
//! here is a plain value, so the routing and the persistence are unit-tested
//! without a display.

use std::collections::{BTreeMap, HashMap};
use std::path::Path;

use astral_mcp::server::OpenTabRequest;
use serde::{Deserialize, Serialize};

/// The label (and `window` id) of Astral's own window.
pub const MAIN: &str = "main";
/// Windows a user detached a panel to: `astral-tabwin-<n>`, one tab each.
pub const DETACHED_PREFIX: &str = "astral-tabwin-";
/// Windows of one MCP agent: `astral-agentwin-<agent>[-<project>][-<owner>][-<n>]`.
pub const AGENT_PREFIX: &str = "astral-agentwin-";

/// Height of the chrome bar (CSS px) until the window's frontend reports its own.
pub const DEFAULT_CHROME_DETACHED: f64 = 48.0;
/// … for an agent window, whose bar also carries the tab strip.
pub const DEFAULT_CHROME_AGENT: f64 = 84.0;

/// Longest label slug taken from a client or project name.
const SLUG_MAX: usize = 32;
/// Longest client or project name shown in a window title.
const NAME_MAX: usize = 48;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum WinKind {
    /// A panel the user moved out of the canvas.
    Detached,
    /// An MCP agent's window; may hold several tabs, one visible at a time.
    Agent,
}

/// The kind of window a label names, if it is one of ours.
#[must_use]
pub fn kind_of(label: &str) -> Option<WinKind> {
    if label.strip_prefix(DETACHED_PREFIX).is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit())) {
        Some(WinKind::Detached)
    } else if label.strip_prefix(AGENT_PREFIX).is_some_and(|n| !n.is_empty()) {
        Some(WinKind::Agent)
    } else {
        None
    }
}

/// Lowercase ASCII letters and digits, runs of anything else folded to one
/// `-`, at most [`SLUG_MAX`] characters; `agent` when nothing is left. A
/// client's name is untrusted text and becomes part of a window label.
#[must_use]
pub fn slug(raw: &str) -> String {
    let mut out = String::new();
    for c in raw.chars() {
        if out.len() >= SLUG_MAX {
            break;
        }
        if c.is_ascii_alphanumeric() {
            out.push(c.to_ascii_lowercase());
        } else if !out.is_empty() && !out.ends_with('-') {
            out.push('-');
        }
    }
    let out = out.trim_end_matches('-').to_owned();
    if out.is_empty() {
        "agent".to_owned()
    } else {
        out
    }
}

/// A name for a window title: control characters dropped, whitespace folded, capped.
#[must_use]
pub fn clean_name(raw: &str) -> String {
    let folded: String = raw.chars().map(|c| if c.is_whitespace() { ' ' } else { c }).filter(|c| !c.is_control()).collect::<String>().split_whitespace().collect::<Vec<_>>().join(" ");
    folded.chars().take(NAME_MAX).collect()
}

/// A short, stable tag of an ownership key (`crates/astral-mcp/src/ownership.rs`),
/// so two sessions of one client in one project get two windows. It is only a
/// name for the window; the key itself never leaves the registry's callers.
#[must_use]
pub fn owner_tag(key: &str) -> String {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    key.hash(&mut h);
    format!("{:06x}", h.finish() & 0xff_ffff)
}

/// An agent's full ownership key. A window's owner is compared by this, never
/// by [`owner_tag`] (24 bits: a collision would hand one agent another's
/// window). It stays in memory: not serialised, not sent to an agent, and
/// `Debug` does not print it.
#[derive(Clone, PartialEq, Eq)]
pub struct OwnerKey(String);

impl OwnerKey {
    #[must_use]
    pub fn new(key: &str) -> Self {
        Self(key.to_owned())
    }

    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl std::fmt::Debug for OwnerKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("OwnerKey(..)")
    }
}

/// `astral-agentwin-<client>[-<project>][-<owner>]`: one window per agent
/// (bridge) and project. Without an owner key (the app itself) there is no tag.
#[must_use]
pub fn agent_label(client: Option<&str>, project: Option<&str>, owner: Option<&str>) -> String {
    let mut label = format!("{AGENT_PREFIX}{}", slug(client.unwrap_or("")));
    if let Some(p) = project.map(str::trim).filter(|p| !p.is_empty()) {
        label.push('-');
        label.push_str(&slug(p));
    }
    if let Some(o) = owner {
        label.push('-');
        label.push_str(&owner_tag(o));
    }
    label
}

/// `Claude Code · astral`, or just the client when no project is known.
#[must_use]
pub fn agent_title(client: Option<&str>, project: Option<&str>) -> String {
    let client = client.map(clean_name).filter(|c| !c.is_empty()).unwrap_or_else(|| "Agent".to_owned());
    match project.map(clean_name).filter(|p| !p.is_empty()) {
        Some(p) => format!("{client} · {p}"),
        None => client,
    }
}

/// One window.
#[derive(Debug, Clone, PartialEq)]
pub struct WinRec {
    pub kind: WinKind,
    pub title: String,
    pub client: Option<String>,
    pub project: Option<String>,
    /// The agent the window belongs to (`None`: no key). The label only carries its [`owner_tag`].
    pub owner: Option<OwnerKey>,
    /// Tab ids, oldest first.
    pub tabs: Vec<String>,
    pub active: Option<String>,
    /// Height of the window's own chrome bar, logical px.
    pub chrome_h: f64,
    /// Outer position and inner size, logical px, last seen (detached windows persist it).
    pub bounds: Option<Bounds>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Bounds {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

impl WinRec {
    #[must_use]
    pub fn new(kind: WinKind, title: String, client: Option<String>, project: Option<String>) -> Self {
        let chrome_h = if kind == WinKind::Agent { DEFAULT_CHROME_AGENT } else { DEFAULT_CHROME_DETACHED };
        Self { kind, title, client, project, owner: None, tabs: Vec::new(), active: None, chrome_h, bounds: None }
    }

    /// The same window with the owner [`Registry::route`] decided.
    #[must_use]
    pub fn with_owner(mut self, owner: Option<OwnerKey>) -> Self {
        self.owner = owner;
        self
    }

    /// The same window, belonging to the agent with this ownership key.
    #[must_use]
    pub fn owned_by(mut self, key: Option<&str>) -> Self {
        self.owner = key.map(OwnerKey::new);
        self
    }
}

/// Where an `open_tab` goes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Route {
    /// A panel on Astral's canvas, the way every tab was before windows.
    Main,
    /// A window that already exists.
    Existing(String),
    /// A window to create first.
    Create { label: String, title: String, client: Option<String>, project: Option<String>, owner: Option<OwnerKey> },
}

/// Every window of ours and the tab each tab id lives in.
#[derive(Debug, Default)]
pub struct Registry {
    wins: BTreeMap<String, WinRec>,
    tab_win: HashMap<String, String>,
}

/// What [`Registry::remove_tab`] left behind.
#[derive(Debug, PartialEq, Eq)]
pub struct Removed {
    pub label: String,
    /// The window has no tab any more.
    pub empty: bool,
    /// The tab to show now, when the removed one was the visible one.
    pub next_active: Option<String>,
}

impl Registry {
    /// Which window a tab goes to. `agent_windows` is the Developer setting;
    /// `supported` says whether this platform can host tabs in other windows
    /// (it is checked here so the refusal reads the same everywhere).
    ///
    /// # Errors
    ///
    /// `new` or a window id on a platform without tab windows, or an id that is
    /// not an open agent window (a detached panel's window belongs to the user).
    pub fn route(&self, req: &OpenTabRequest, agent_windows: bool, supported: bool) -> Result<Route, String> {
        let client = req.client.as_deref().map(str::trim).filter(|c| !c.is_empty());
        let project = req.project.as_deref().map(str::trim).filter(|p| !p.is_empty());
        let key = req.owner.key();
        let create = |label: String| Route::Create {
            label,
            title: self.unique_title(client, project),
            client: client.map(clean_name),
            project: project.map(clean_name),
            owner: key.map(OwnerKey::new),
        };
        match req.window.as_deref() {
            Some("main") => Ok(Route::Main),
            Some(_) if !supported => Err("windows for tabs are not available on this platform yet: open the tab in \"main\"".to_owned()),
            Some("new") => {
                let base = agent_label(client, project, key);
                let label = (2..).map(|n| format!("{base}-{n}")).find(|l| !self.wins.contains_key(l)).unwrap_or_else(|| base.clone());
                Ok(create(label))
            }
            // Only a window of the caller's own: another agent's window is not a target.
            Some(id) => match self.wins.get(id) {
                Some(w) if w.kind == WinKind::Agent && w.owner.as_ref().map(OwnerKey::as_str) == key => Ok(Route::Existing(id.to_owned())),
                _ => Err(format!("window {id} is not one of your open agent windows; use \"main\", \"new\" or an id from list_tabs that is yours")),
            },
            None if agent_windows && supported && client.is_some() => {
                let label = agent_label(client, project, key);
                match self.wins.get(&label) {
                    Some(w) if w.kind == WinKind::Agent && w.owner.as_ref().map(OwnerKey::as_str) == key => Ok(Route::Existing(label)),
                    // Another key with the same tag (or a window of the user's): a label of its own.
                    Some(_) => Ok(create((2..).map(|n| format!("{label}-{n}")).find(|l| !self.wins.contains_key(l)).unwrap_or(label))),
                    None => Ok(create(label)),
                }
            }
            None => Ok(Route::Main),
        }
    }

    /// The window title, with ` (2)`, ` (3)` … when another agent window already has it.
    fn unique_title(&self, client: Option<&str>, project: Option<&str>) -> String {
        let base = agent_title(client, project);
        let taken = |t: &str| self.wins.values().any(|w| w.kind == WinKind::Agent && w.title == t);
        if !taken(&base) {
            return base;
        }
        (2..).map(|n| format!("{base} ({n})")).find(|t| !taken(t)).unwrap_or(base)
    }

    pub fn insert_window(&mut self, label: &str, rec: WinRec) {
        for t in &rec.tabs {
            self.tab_win.insert(t.clone(), label.to_owned());
        }
        self.wins.insert(label.to_owned(), rec);
    }

    #[must_use]
    pub fn window(&self, label: &str) -> Option<&WinRec> {
        self.wins.get(label)
    }

    pub fn window_mut(&mut self, label: &str) -> Option<&mut WinRec> {
        self.wins.get_mut(label)
    }

    pub fn windows(&self) -> impl Iterator<Item = (&String, &WinRec)> {
        self.wins.iter()
    }

    /// Drop a window and the tab bookkeeping that pointed at it.
    pub fn remove_window(&mut self, label: &str) -> Option<WinRec> {
        let rec = self.wins.remove(label)?;
        for t in &rec.tabs {
            self.tab_win.remove(t);
        }
        Some(rec)
    }

    /// The window a tab lives in (`None`: Astral's own).
    #[must_use]
    pub fn window_of(&self, tab_id: &str) -> Option<&str> {
        self.tab_win.get(tab_id).map(String::as_str)
    }

    /// Put a tab in a window and make it the visible one. Returns the tab that
    /// was visible before, which the caller parks.
    pub fn add_tab(&mut self, label: &str, tab_id: &str) -> Option<Option<String>> {
        let w = self.wins.get_mut(label)?;
        if !w.tabs.iter().any(|t| t == tab_id) {
            w.tabs.push(tab_id.to_owned());
        }
        let previous = w.active.replace(tab_id.to_owned()).filter(|p| p != tab_id);
        self.tab_win.insert(tab_id.to_owned(), label.to_owned());
        Some(previous)
    }

    /// Make a tab the visible one of its window. `None` when it is in no
    /// window; otherwise the window and the tab that was visible before.
    pub fn activate(&mut self, tab_id: &str) -> Option<(String, Option<String>)> {
        let label = self.tab_win.get(tab_id)?.clone();
        let w = self.wins.get_mut(&label)?;
        let previous = w.active.replace(tab_id.to_owned()).filter(|p| p != tab_id);
        Some((label, previous))
    }

    /// Take a tab out of its window (it closed, or went back to the canvas).
    /// The window stays in the registry: the caller decides what to do with an
    /// empty one.
    pub fn remove_tab(&mut self, tab_id: &str) -> Option<Removed> {
        let label = self.tab_win.remove(tab_id)?;
        let w = self.wins.get_mut(&label)?;
        w.tabs.retain(|t| t != tab_id);
        let mut next_active = None;
        if w.active.as_deref() == Some(tab_id) {
            w.active = w.tabs.last().cloned();
            next_active = w.active.clone();
        }
        Some(Removed { empty: w.tabs.is_empty(), label, next_active })
    }

    /// The records worth keeping across a restart: detached panels with a known place.
    #[must_use]
    pub fn detached_records(&self) -> Vec<DetachedRecord> {
        self.detached_records_where(|_| true)
    }

    /// [`Self::detached_records`] for the tabs `keep` says yes to. A private
    /// (ephemeral) tab is never kept (#213): its id and its window title (the
    /// page title) must not reach the disk, and nothing of it comes back.
    #[must_use]
    pub fn detached_records_where(&self, keep: impl Fn(&str) -> bool) -> Vec<DetachedRecord> {
        self.wins
            .iter()
            .filter(|(_, w)| w.kind == WinKind::Detached)
            .filter(|(_, w)| w.tabs.first().is_some_and(|t| keep(t)))
            .filter_map(|(label, w)| {
                let b = w.bounds?;
                Some(DetachedRecord { tab_id: w.tabs.first()?.clone(), window_label: label.clone(), title: w.title.clone(), x: b.x, y: b.y, w: b.w, h: b.h })
            })
            .collect()
    }
}

// ── Persistence ──────────────────────────────────────────────────────────────

/// A detached panel as saved: the tab it holds, the window's label and where
/// the window was.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DetachedRecord {
    pub tab_id: String,
    pub window_label: String,
    pub title: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[derive(Debug, Serialize, Deserialize)]
struct Saved {
    version: u32,
    windows: Vec<DetachedRecord>,
}

const SAVED_VERSION: u32 = 1;
const MIN_SIDE: f64 = 200.0;
const MAX_SIDE: f64 = 10_000.0;
const MAX_COORD: f64 = 50_000.0;

impl DetachedRecord {
    /// The record if it is one this module could have written. The file is
    /// plain JSON on disk, so a hand-edited or damaged entry is dropped, not
    /// trusted: ids and labels are re-checked, sizes and positions clamped.
    #[must_use]
    pub fn validated(mut self) -> Option<Self> {
        let id_ok = !self.tab_id.is_empty() && self.tab_id.len() <= 96 && self.tab_id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
        if !id_ok || kind_of(&self.window_label) != Some(WinKind::Detached) {
            return None;
        }
        if ![self.x, self.y, self.w, self.h].iter().all(|v| v.is_finite()) || self.x.abs() > MAX_COORD || self.y.abs() > MAX_COORD {
            return None;
        }
        self.w = self.w.clamp(MIN_SIDE, MAX_SIDE);
        self.h = self.h.clamp(MIN_SIDE, MAX_SIDE);
        self.title = clean_name(&self.title);
        Some(self)
    }
}

/// The saved detached panels. Anything unreadable means none.
#[must_use]
pub fn load(path: Option<&Path>) -> Vec<DetachedRecord> {
    let Some(raw) = path.and_then(|p| std::fs::read_to_string(p).ok()) else { return Vec::new() };
    let Ok(saved) = serde_json::from_str::<Saved>(&raw) else { return Vec::new() };
    if saved.version != SAVED_VERSION {
        return Vec::new();
    }
    let mut seen = std::collections::HashSet::new();
    saved
        .windows
        .into_iter()
        .filter_map(DetachedRecord::validated)
        .filter(|r| seen.insert(r.tab_id.clone()) && seen.insert(r.window_label.clone()))
        .collect()
}

/// Write the detached panels (an empty list removes the file).
///
/// # Errors
///
/// When the file cannot be written.
pub fn save(path: Option<&Path>, records: &[DetachedRecord]) -> Result<(), String> {
    let Some(path) = path else { return Err("no data directory to save the detached windows in".into()) };
    if records.is_empty() {
        return match std::fs::remove_file(path) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(format!("could not save the detached windows: {e}")),
        };
    }
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("could not save the detached windows: {e}"))?;
    }
    let json = serde_json::to_string_pretty(&Saved { version: SAVED_VERSION, windows: records.to_vec() }).map_err(|e| e.to_string())?;
    std::fs::write(path, json).map_err(|e| format!("could not save the detached windows: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The caller of most tests: one bridge.
    const ME: &str = "bridge-me";

    fn req_as(owner: Option<&str>, client: Option<&str>, project: Option<&str>, window: Option<&str>) -> OpenTabRequest {
        OpenTabRequest {
            client: client.map(str::to_owned),
            project: project.map(str::to_owned),
            window: window.map(str::to_owned),
            profile: None,
            owner: astral_mcp::TabClaim::new(owner.map(str::to_owned), None),
        }
    }

    fn req(client: Option<&str>, project: Option<&str>, window: Option<&str>) -> OpenTabRequest {
        req_as(Some(ME), client, project, window)
    }

    fn lbl(client: &str, project: Option<&str>) -> String {
        agent_label(Some(client), project, Some(ME))
    }

    fn agent(reg: &mut Registry, client: &str, project: Option<&str>, tabs: &[&str]) -> String {
        agent_for(reg, ME, client, project, tabs)
    }

    fn agent_for(reg: &mut Registry, owner: &str, client: &str, project: Option<&str>, tabs: &[&str]) -> String {
        let label = agent_label(Some(client), project, Some(owner));
        let mut rec = WinRec::new(WinKind::Agent, agent_title(Some(client), project), Some(client.into()), project.map(Into::into)).owned_by(Some(owner));
        rec.tabs = tabs.iter().map(|t| (*t).to_owned()).collect();
        rec.active = rec.tabs.last().cloned();
        reg.insert_window(&label, rec);
        label
    }

    #[test]
    fn labels_are_slugs_of_the_client_and_project() {
        assert_eq!(agent_label(Some("Claude Code"), Some("astral"), None), "astral-agentwin-claude-code-astral");
        assert_eq!(agent_label(Some("Claude Code"), None, None), "astral-agentwin-claude-code");
        assert_eq!(agent_label(None, None, None), "astral-agentwin-agent");
        assert_eq!(agent_label(Some("  ../../Évil  Name!! "), Some("my app"), None), "astral-agentwin-vil-name-my-app");
        assert!(agent_label(Some(&"x".repeat(500)), None, None).len() <= AGENT_PREFIX.len() + SLUG_MAX);
        // An owner adds a short tag, and the label stays inside what `open_tab` accepts for `window` (96).
        let tag = owner_tag(ME);
        assert_eq!(tag.len(), 6);
        assert_eq!(agent_label(Some("Claude Code"), Some("astral"), Some(ME)), format!("astral-agentwin-claude-code-astral-{tag}"));
        assert!(agent_label(Some(&"x".repeat(500)), Some(&"y".repeat(500)), Some(ME)).len() <= 96 - 4);
        assert_ne!(owner_tag("bridge-a"), owner_tag("bridge-b"));
        assert_eq!(kind_of("astral-agentwin-claude-code"), Some(WinKind::Agent));
        assert_eq!(kind_of("astral-tabwin-3"), Some(WinKind::Detached));
        assert_eq!(kind_of("astral-tabwin-x"), None);
        assert_eq!(kind_of("astral-tabwin-"), None);
        assert_eq!((kind_of("main"), kind_of("pip"), kind_of("astral-tab-panel-1")), (None, None, None));
    }

    #[test]
    fn titles_name_the_agent_and_the_project() {
        assert_eq!(agent_title(Some("Claude Code"), Some("astral")), "Claude Code · astral");
        assert_eq!(agent_title(Some("Codex"), None), "Codex");
        assert_eq!(agent_title(None, Some("astral")), "Agent · astral");
        assert_eq!(agent_title(Some("a\u{7}b\nc"), None), "ab c");
        assert_eq!(clean_name(&"y".repeat(500)).chars().count(), NAME_MAX);
    }

    #[test]
    fn an_agents_tabs_go_to_its_own_window_when_the_setting_is_on() {
        let mut reg = Registry::default();
        let r = req(Some("Claude Code"), Some("astral"), None);
        let Route::Create { label, title, .. } = reg.route(&r, true, true).unwrap() else { panic!("a window is created first") };
        assert_eq!((label.as_str(), title.as_str()), (lbl("Claude Code", Some("astral")).as_str(), "Claude Code · astral"));
        agent(&mut reg, "Claude Code", Some("astral"), &["t1"]);
        assert_eq!(reg.route(&r, true, true).unwrap(), Route::Existing(lbl("Claude Code", Some("astral"))));
        // Another client, or the same one on another project, gets another window.
        let Route::Create { label, .. } = reg.route(&req(Some("Codex"), Some("astral"), None), true, true).unwrap() else { panic!() };
        assert_eq!(label, lbl("Codex", Some("astral")));
        let Route::Create { label, .. } = reg.route(&req(Some("Claude Code"), Some("api"), None), true, true).unwrap() else { panic!() };
        assert_eq!(label, lbl("Claude Code", Some("api")));
    }

    #[test]
    fn the_canvas_is_the_default_without_the_setting_a_client_name_or_platform_support() {
        let reg = Registry::default();
        assert_eq!(reg.route(&req(Some("Codex"), None, None), false, true).unwrap(), Route::Main);
        assert_eq!(reg.route(&req(None, None, None), true, true).unwrap(), Route::Main);
        assert_eq!(reg.route(&req(Some("  "), None, None), true, true).unwrap(), Route::Main);
        assert_eq!(reg.route(&req(Some("Codex"), None, None), true, false).unwrap(), Route::Main);
    }

    #[test]
    fn the_window_parameter_beats_the_setting() {
        let mut reg = Registry::default();
        let existing = agent(&mut reg, "Codex", None, &["t1"]);
        // main is always allowed, on every platform.
        assert_eq!(reg.route(&req(Some("Codex"), None, Some("main")), true, true).unwrap(), Route::Main);
        assert_eq!(reg.route(&req(Some("Codex"), None, Some("main")), true, false).unwrap(), Route::Main);
        // new makes another window even with the setting off, numbered after the first free one.
        let Route::Create { label, .. } = reg.route(&req(Some("Codex"), None, Some("new")), false, true).unwrap() else { panic!() };
        assert_eq!(label, format!("{}-2", lbl("Codex", None)));
        reg.insert_window(&label, WinRec::new(WinKind::Agent, "Codex".into(), None, None).owned_by(Some(ME)));
        let Route::Create { label, .. } = reg.route(&req(Some("Codex"), None, Some("new")), true, true).unwrap() else { panic!() };
        assert_eq!(label, format!("{}-3", lbl("Codex", None)));
        // An id names an existing agent window, nothing else.
        assert_eq!(reg.route(&req(Some("Claude"), None, Some(&existing)), true, true).unwrap(), Route::Existing(existing.clone()));
        assert!(reg.route(&req(None, None, Some("astral-agentwin-nobody")), true, true).is_err());
        // The same id is refused for another agent (#165): a window is its owner's.
        assert!(reg.route(&req_as(Some("bridge-other"), Some("Codex"), None, Some(&existing)), true, true).is_err());
        assert!(reg.route(&req_as(None, Some("Codex"), None, Some(&existing)), true, true).is_err());
        assert!(reg.route(&req(None, None, Some("astral-tabwin-1")), true, true).is_err());
        assert!(reg.route(&req(None, None, Some("pip")), true, true).is_err());
        // new and ids need platform support.
        assert!(reg.route(&req(Some("Codex"), None, Some("new")), true, false).is_err());
    }

    #[test]
    fn two_sessions_of_one_client_in_one_project_get_their_own_windows() {
        let mut reg = Registry::default();
        let (a, b) = ("bridge-a", "bridge-b");
        let ra = req_as(Some(a), Some("Claude Code"), Some("astral"), None);
        let rb = req_as(Some(b), Some("Claude Code"), Some("astral"), None);
        let Route::Create { label: la, title: ta, owner: oa, .. } = reg.route(&ra, true, true).unwrap() else { panic!() };
        assert_eq!((ta.as_str(), oa.as_ref().map(OwnerKey::as_str)), ("Claude Code · astral", Some(a)));
        reg.insert_window(&la, WinRec::new(WinKind::Agent, ta, Some("Claude Code".into()), Some("astral".into())).owned_by(Some(a)));
        reg.add_tab(&la, "ta");
        // A's next tab goes to A's window.
        assert_eq!(reg.route(&ra, true, true).unwrap(), Route::Existing(la.clone()));
        // B gets a window of its own, titled apart, and never A's.
        let Route::Create { label: lb, title: tb, .. } = reg.route(&rb, true, true).unwrap() else { panic!("B must not share A's window") };
        assert_ne!(la, lb);
        assert_eq!(tb, "Claude Code · astral (2)");
        reg.insert_window(&lb, WinRec::new(WinKind::Agent, tb, None, None).owned_by(Some(b)));
        reg.add_tab(&lb, "tb");
        assert_eq!(reg.route(&rb, true, true).unwrap(), Route::Existing(lb.clone()));
        // Naming A's window does not get B in: not by id, and `new` makes B another one.
        assert!(reg.route(&req_as(Some(b), Some("Claude Code"), Some("astral"), Some(&la)), true, true).is_err());
        let Route::Create { label, title, .. } = reg.route(&req_as(Some(b), Some("Claude Code"), Some("astral"), Some("new")), true, true).unwrap() else { panic!() };
        assert_eq!((label, title.as_str()), (format!("{lb}-2"), "Claude Code · astral (3)"));
        // Each owner may name its own window by id.
        assert_eq!(reg.route(&req_as(Some(a), None, None, Some(&la)), true, true).unwrap(), Route::Existing(la));
    }

    /// The label carries 24 bits of the key; routing compares the whole key.
    #[test]
    fn a_key_with_the_same_tag_is_refused() {
        // Find two keys whose tags collide (24 bits: a few thousand tries).
        let mut seen = std::collections::HashMap::new();
        let (a, b) = (0u32..).map(|n| format!("bridge-{n}")).find_map(|k| seen.insert(owner_tag(&k), k.clone()).map(|prev| (prev, k))).unwrap();
        assert_eq!(owner_tag(&a), owner_tag(&b));
        let mut reg = Registry::default();
        let label = agent_label(Some("Codex"), None, Some(&a));
        assert_eq!(label, agent_label(Some("Codex"), None, Some(&b)), "same label");
        reg.insert_window(&label, WinRec::new(WinKind::Agent, "Codex".into(), None, None).owned_by(Some(&a)));
        assert!(reg.route(&req_as(Some(&a), Some("Codex"), None, Some(&label)), true, true).is_ok());
        assert!(reg.route(&req_as(Some(&b), Some("Codex"), None, Some(&label)), true, true).is_err(), "same tag, other key");
        // Without naming a window, B does not land in A's either.
        let Route::Create { label: lb, .. } = reg.route(&req_as(Some(&b), Some("Codex"), None, None), true, true).unwrap() else { panic!("B must not share A's window") };
        assert_ne!(lb, label);
        assert_eq!(format!("{:?}", OwnerKey::new(&a)), "OwnerKey(..)");
    }

    #[test]
    fn a_detached_window_is_never_an_agents_target() {
        let mut reg = Registry::default();
        let mut rec = WinRec::new(WinKind::Detached, "Page".into(), None, None);
        rec.tabs = vec!["p1".into()];
        reg.insert_window("astral-tabwin-1", rec);
        assert!(reg.route(&req(Some("Codex"), None, Some("astral-tabwin-1")), true, true).is_err());
        assert_eq!(reg.window_of("p1"), Some("astral-tabwin-1"));
        assert_eq!(reg.window_of("nope"), None);
    }

    #[test]
    fn tabs_are_added_activated_and_removed_with_one_visible_at_a_time() {
        let mut reg = Registry::default();
        let label = agent(&mut reg, "Codex", None, &[]);
        assert_eq!(reg.add_tab(&label, "t1"), Some(None));
        assert_eq!(reg.add_tab(&label, "t2"), Some(Some("t1".into())), "the new tab is shown, t1 is parked");
        assert_eq!(reg.add_tab(&label, "t3"), Some(Some("t2".into())));
        assert_eq!(reg.window(&label).unwrap().tabs, ["t1", "t2", "t3"]);
        assert_eq!(reg.activate("t1"), Some((label.clone(), Some("t3".into()))));
        assert_eq!(reg.activate("t1"), Some((label.clone(), None)), "already visible");
        assert_eq!(reg.activate("nope"), None);
        // Closing the visible tab shows the newest remaining one; closing a hidden one changes nothing.
        assert_eq!(reg.remove_tab("t1"), Some(Removed { label: label.clone(), empty: false, next_active: Some("t3".into()) }));
        assert_eq!(reg.remove_tab("t2"), Some(Removed { label: label.clone(), empty: false, next_active: None }));
        assert_eq!(reg.remove_tab("t3"), Some(Removed { label: label.clone(), empty: true, next_active: None }), "the last tab: the caller closes the window");
        assert_eq!(reg.remove_tab("t3"), None);
        assert_eq!(reg.window_of("t3"), None);
        assert!(reg.remove_window(&label).is_some());
        assert_eq!(reg.add_tab(&label, "t9"), None, "no such window");
    }

    #[test]
    fn two_agents_keep_separate_windows_and_tabs() {
        let mut reg = Registry::default();
        let a = agent(&mut reg, "Claude Code", Some("web"), &[]);
        let b = agent(&mut reg, "Codex", Some("web"), &[]);
        reg.add_tab(&a, "ta");
        reg.add_tab(&b, "tb");
        assert_eq!((reg.window_of("ta"), reg.window_of("tb")), (Some(a.as_str()), Some(b.as_str())));
        reg.remove_tab("ta");
        assert_eq!(reg.window(&b).unwrap().tabs, ["tb"], "closing one agent's tab leaves the other's window alone");
    }

    fn rec(tab: &str, label: &str) -> DetachedRecord {
        DetachedRecord { tab_id: tab.into(), window_label: label.into(), title: "Page".into(), x: 40.0, y: 60.0, w: 900.0, h: 700.0 }
    }

    #[test]
    fn detached_windows_persist_and_a_forged_file_is_dropped() {
        let dir = std::env::temp_dir().join(format!("astral-tabwin-test-{}", std::process::id()));
        let path = dir.join("tabwin.json");
        save(Some(&path), &[rec("panel-1", "astral-tabwin-1"), rec("panel-2", "astral-tabwin-2")]).unwrap();
        assert_eq!(load(Some(&path)), vec![rec("panel-1", "astral-tabwin-1"), rec("panel-2", "astral-tabwin-2")]);

        // Hand-edited entries: a bad id, an agent window label, a NaN-sized one and a duplicate tab are dropped; sizes are clamped.
        let forged = serde_json::json!({"version": 1, "windows": [
            {"tabId": "../x", "windowLabel": "astral-tabwin-3", "title": "t", "x": 0, "y": 0, "w": 800, "h": 600},
            {"tabId": "ok-1", "windowLabel": "astral-agentwin-evil", "title": "t", "x": 0, "y": 0, "w": 800, "h": 600},
            {"tabId": "ok-2", "windowLabel": "astral-tabwin-4", "title": "t", "x": 1e9, "y": 0, "w": 800, "h": 600},
            {"tabId": "ok-3", "windowLabel": "astral-tabwin-5", "title": "\u{7}Tiny", "x": 5, "y": 5, "w": 1, "h": 99999},
            {"tabId": "ok-3", "windowLabel": "astral-tabwin-6", "title": "dup", "x": 5, "y": 5, "w": 800, "h": 600}
        ]});
        std::fs::write(&path, forged.to_string()).unwrap();
        let loaded = load(Some(&path));
        assert_eq!(loaded.len(), 1, "{loaded:?}");
        assert_eq!((loaded[0].tab_id.as_str(), loaded[0].w, loaded[0].h, loaded[0].title.as_str()), ("ok-3", MIN_SIDE, MAX_SIDE, "Tiny"));

        std::fs::write(&path, "not json").unwrap();
        assert!(load(Some(&path)).is_empty());
        std::fs::write(&path, r#"{"version": 99, "windows": []}"#).unwrap();
        assert!(load(Some(&path)).is_empty(), "an unknown version is ignored");
        assert!(load(None).is_empty());

        // An empty list removes the file (and removing twice is fine).
        save(Some(&path), &[]).unwrap();
        save(Some(&path), &[]).unwrap();
        assert!(!path.exists());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn only_detached_windows_with_a_known_place_are_saved() {
        let mut reg = Registry::default();
        let mut d = WinRec::new(WinKind::Detached, "Shop".into(), None, None);
        d.tabs = vec!["panel-1".into()];
        d.bounds = Some(Bounds { x: 10.0, y: 20.0, w: 800.0, h: 600.0 });
        reg.insert_window("astral-tabwin-1", d);
        let mut unplaced = WinRec::new(WinKind::Detached, "x".into(), None, None);
        unplaced.tabs = vec!["panel-2".into()];
        reg.insert_window("astral-tabwin-2", unplaced);
        agent(&mut reg, "Codex", None, &["t1"]);
        assert_eq!(
            reg.detached_records(),
            vec![DetachedRecord { tab_id: "panel-1".into(), window_label: "astral-tabwin-1".into(), title: "Shop".into(), x: 10.0, y: 20.0, w: 800.0, h: 600.0 }]
        );
    }

    #[test]
    fn a_tab_the_filter_rejects_is_not_saved() {
        let mut reg = Registry::default();
        for (label, tab, title) in [("astral-tabwin-1", "panel-1", "Shop"), ("astral-tabwin-2", "panel-2", "Secret page title")] {
            let mut d = WinRec::new(WinKind::Detached, title.into(), None, None);
            d.tabs = vec![tab.into()];
            d.bounds = Some(Bounds { x: 1.0, y: 2.0, w: 800.0, h: 600.0 });
            reg.insert_window(label, d);
        }
        let kept = reg.detached_records_where(|t| t != "panel-2");
        assert_eq!(kept.len(), 1);
        assert_eq!(kept[0].tab_id, "panel-1");
        let dir = std::env::temp_dir().join(format!("astral-tabwin-private-{}", std::process::id()));
        let path = dir.join("tabwin.json");
        save(Some(&path), &kept).unwrap();
        let raw = std::fs::read_to_string(&path).unwrap();
        assert!(!raw.contains("panel-2") && !raw.contains("Secret"), "{raw}");
        let _ = std::fs::remove_dir_all(dir);
    }
}
