//! Suggest saved logins when the user focuses a login field (issue #116,
//! `docs/Astral_Passwords.md` §6.1).
//!
//! ## The signal and who decides
//!
//! The focus script (`js/focus.js`, the password manager's own world, main
//! frame only) posts one word to a handler registered on that world only:
//! `focus` when the user put the caret in a login field with a real gesture,
//! used once (a trusted press on the field or on a label the user can see and
//! hit, or a trusted Tab to the field natively next in tab order), `blur`,
//! `dismiss` (Escape, or the first character typed) and `down` (ArrowDown).
//! It never gets an answer, and showing a list changes nothing the page can
//! measure. Moving into the list (ArrowDown, a click) does take the keyboard
//! focus from the page, which it can notice: accepted, see the docs.
//!
//! Rust decides ([`decide`]): the feature is on, the tab is eligible (the same
//! rules as the key icon, read again now), the message came from the main
//! frame on the origin the webview shows, the engine still reports that origin,
//! the focused element *re-read from the password world* is a login field the
//! user can see and hit (`AP.usableLoginField`), and there are saved logins
//! for the exact origin (on a loopback page also those of the other loopback
//! origins, listed after, #170). Then it raises [`EVENT_SUGGEST`] to the main window
//! with a one-time `suggestionId`, unless a `blur` or `dismiss` arrived in the
//! meantime ([`Generations`]). A page cannot post to the handler itself; it can
//! only cause the events the script watches, so the signals are rate limited
//! per tab ([`Limiter`]).
//!
//! ## Picking
//!
//! The UI draws the list in the panel's own address bar row, beside the address
//! field, never over the page's native webview (covering it would hide the
//! webview, which the page can observe). A pick quotes the `suggestionId` and
//! an entry that was in that list ([`ShownStore::take_pick_at`]) and then runs
//! the key icon's fill path bound to the field the user focused
//! (`tabs::fill_tab_suggested`), which checks eligibility and the origin again.
//! Nothing is filled without a pick. Logs are at debug level and carry no
//! origin (shared logs keep scheme and host).

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use tauri::{Emitter, EventTarget, Manager};

use super::{cross, eligibility_of, page, tabs, vault, Ineligible, PasswordEntry, PasswordsError, Result, TAB_SUPPORTED};
use crate::commands::browser::{label_for, MAIN_WINDOW};

/// Event: show, or take down, the login suggestions of a tab.
pub const EVENT_SUGGEST: &str = "passwords:suggest";

/// What the focus script reports. One word, no data.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Signal {
    /// The user focused a login field (pointer or Tab).
    Focus,
    /// The field lost focus.
    Blur,
    /// Escape in the field, or the user started typing.
    Dismiss,
    /// ArrowDown in the field: move into the list.
    Down,
}

impl Signal {
    /// Parse the message body. Anything else is dropped.
    #[must_use]
    pub fn parse(body: &str) -> Option<Self> {
        match body {
            "focus" => Some(Self::Focus),
            "blur" => Some(Self::Blur),
            "dismiss" => Some(Self::Dismiss),
            "down" => Some(Self::Down),
            _ => None,
        }
    }
}

// ── Rate limit ───────────────────────────────────────────────────────────────

/// The budget's window.
pub const WINDOW: Duration = Duration::from_secs(10);
/// Signals of any kind accepted per tab per [`WINDOW`].
pub const MAX_PER_WINDOW: u32 = 40;
/// `focus` signals accepted per tab per [`WINDOW`].
pub const MAX_FOCUS_PER_WINDOW: u32 = 8;
/// Shortest gap between two accepted `focus` signals of a tab.
pub const MIN_FOCUS_GAP: Duration = Duration::from_millis(250);

#[derive(Debug, Clone, Copy)]
struct Budget {
    window_start: Instant,
    count: u32,
    focus_count: u32,
    last_focus: Option<Instant>,
}

/// Per-tab budget of focus signals, so a page that keeps moving the focus (or
/// a user hammering Tab) cannot make Rust read the vault and probe the page
/// without bound.
#[derive(Default)]
pub struct Limiter {
    map: Mutex<HashMap<String, Budget>>,
}

impl Limiter {
    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<String, Budget>> {
        self.map.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Whether to act on `signal` from `tab_id` at `now`; counts it when yes.
    pub fn allow_at(&self, tab_id: &str, signal: Signal, now: Instant) -> bool {
        let mut m = self.lock();
        let b = m.entry(tab_id.to_owned()).or_insert(Budget { window_start: now, count: 0, focus_count: 0, last_focus: None });
        if now.saturating_duration_since(b.window_start) >= WINDOW {
            *b = Budget { window_start: now, count: 0, focus_count: 0, last_focus: b.last_focus };
        }
        if b.count >= MAX_PER_WINDOW {
            return false;
        }
        if signal == Signal::Focus {
            if b.focus_count >= MAX_FOCUS_PER_WINDOW {
                return false;
            }
            if b.last_focus.is_some_and(|t| now.saturating_duration_since(t) < MIN_FOCUS_GAP) {
                return false;
            }
            b.focus_count += 1;
            b.last_focus = Some(now);
        }
        b.count += 1;
        true
    }

    pub fn forget(&self, tab_id: &str) {
        self.lock().remove(tab_id);
    }
}

fn limiter() -> &'static Limiter {
    static L: OnceLock<Limiter> = OnceLock::new();
    L.get_or_init(Limiter::default)
}

// ── Generations ──────────────────────────────────────────────────────────────

/// Per-tab counter bumped by every `blur` and `dismiss`, whether or not a list
/// is open. A `focus` remembers the value when its message arrived; a list it
/// is still working out is dropped if the counter moved meanwhile, so an
/// Escape or a blur that arrives while the list is being prepared wins.
#[derive(Default)]
pub struct Generations {
    map: Mutex<HashMap<String, u64>>,
}

impl Generations {
    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<String, u64>> {
        self.map.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Note `signal` as it arrives (in arrival order, on the main thread) and
    /// return the tab's generation after it.
    pub fn note(&self, tab_id: &str, signal: Signal) -> u64 {
        let mut m = self.lock();
        let g = m.entry(tab_id.to_owned()).or_insert(0);
        if matches!(signal, Signal::Blur | Signal::Dismiss) {
            *g = g.wrapping_add(1);
        }
        *g
    }

    /// Whether nothing closed the tab's list since generation `g`.
    pub fn is_current(&self, tab_id: &str, g: u64) -> bool {
        self.lock().get(tab_id).copied().unwrap_or(0) == g
    }

    pub fn forget(&self, tab_id: &str) {
        self.lock().remove(tab_id);
    }
}

fn generations() -> &'static Generations {
    static G: OnceLock<Generations> = OnceLock::new();
    G.get_or_init(Generations::default)
}

/// Record a signal as it arrives, before any async work: see [`Generations`].
/// Returns the generation to hand to [`on_signal`].
pub fn arrived(tab_id: &str, signal: Signal) -> u64 {
    generations().note(tab_id, signal)
}

// ── What is shown ────────────────────────────────────────────────────────────

/// How long a shown list may be picked from.
pub const SHOWN_TTL: Duration = Duration::from_secs(300);

/// The list a tab is showing.
#[derive(Debug, Clone)]
pub struct Shown {
    pub suggestion_id: String,
    pub entry_ids: Vec<String>,
}

/// The list shown per tab, by its one-time id.
#[derive(Default)]
pub struct ShownStore {
    map: Mutex<HashMap<String, (Instant, Shown)>>,
}

impl ShownStore {
    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<String, (Instant, Shown)>> {
        self.map.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// The tab now shows `s` (it replaces an older list).
    pub fn put_at(&self, tab_id: &str, s: Shown, now: Instant) {
        let mut m = self.lock();
        m.retain(|_, (at, _)| now.saturating_duration_since(*at) < SHOWN_TTL);
        m.insert(tab_id.to_owned(), (now, s));
    }

    /// Whether the tab shows a list that has not expired.
    pub fn is_open_at(&self, tab_id: &str, now: Instant) -> bool {
        self.lock().get(tab_id).is_some_and(|(at, _)| now.saturating_duration_since(*at) < SHOWN_TTL)
    }

    /// Take the list for a pick: it must be the one shown now (`suggestion_id`),
    /// unexpired, and `entry_id` must have been in it. On any mismatch nothing
    /// is taken.
    ///
    /// # Errors
    ///
    /// `()` when the pick does not match what is shown.
    #[allow(clippy::result_unit_err)]
    pub fn take_pick_at(&self, tab_id: &str, suggestion_id: &str, entry_id: &str, now: Instant) -> std::result::Result<Shown, ()> {
        let mut m = self.lock();
        let Some((at, s)) = m.get(tab_id) else { return Err(()) };
        if now.saturating_duration_since(*at) >= SHOWN_TTL || s.suggestion_id != suggestion_id || !s.entry_ids.iter().any(|i| i == entry_id) {
            return Err(());
        }
        m.remove(tab_id).map(|(_, s)| s).ok_or(())
    }

    /// Drop the tab's list if it is `suggestion_id` (any list for `None`).
    pub fn close(&self, tab_id: &str, suggestion_id: Option<&str>) {
        let mut m = self.lock();
        if m.get(tab_id).is_some_and(|(_, s)| suggestion_id.is_none_or(|id| id == s.suggestion_id)) {
            m.remove(tab_id);
        }
    }
}

fn shown() -> &'static ShownStore {
    static S: OnceLock<ShownStore> = OnceLock::new();
    S.get_or_init(ShownStore::default)
}

// ── The decision ─────────────────────────────────────────────────────────────

/// Why no list is shown. Only for the log: the page is never told.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Refusal {
    /// The user turned suggestions off.
    Disabled,
    /// A `blur` or `dismiss` arrived while the list was being prepared.
    Superseded,
    Ineligible(Ineligible),
    /// The engine reports another (or an unsupported) origin than the message's.
    Origin,
    /// The page is plain http (loopback excepted): nothing is offered (#117).
    Insecure,
    /// The focused element is not a visible, enabled login field (or it is in
    /// a frame).
    Field,
    /// No saved login for this exact origin.
    NoEntries,
}

/// Everything known when a `focus` signal is handled.
#[derive(Debug)]
pub struct Facts {
    pub enabled: bool,
    pub eligibility: std::result::Result<(), Ineligible>,
    /// The origin the message came from (main frame, already checked against
    /// the webview's URL when it arrived).
    pub message_origin: String,
    /// The tab's origin as the engine reports it now.
    pub engine_origin: Option<String>,
    /// The password world's answer: the focused element is a visible, enabled
    /// login field of the top document, and a login may be offered for it: its
    /// form does not post to another origin, it does not ask for a new
    /// password, and it holds no password yet (#117).
    pub field_usable: bool,
    /// Saved logins to choose from: those of `engine_origin`, and on a
    /// loopback page also any other (the caller may pass every saved login;
    /// [`decide`] keeps only what [`cross::rank`] allows, #170).
    pub entries: Vec<PasswordEntry>,
}

/// Show a list for these facts? Returns the origin and the entries to show.
///
/// # Errors
///
/// The first rule that refuses.
pub fn decide(f: Facts) -> std::result::Result<(String, Vec<PasswordEntry>), Refusal> {
    if !f.enabled {
        return Err(Refusal::Disabled);
    }
    f.eligibility.map_err(Refusal::Ineligible)?;
    let origin = f.engine_origin.filter(|o| *o == f.message_origin).ok_or(Refusal::Origin)?;
    if !super::is_secure_origin(&origin) {
        return Err(Refusal::Insecure);
    }
    if !f.field_usable {
        return Err(Refusal::Field);
    }
    // The exact origin first, then (on a loopback page only) the loopback
    // group. Every other origin is only reachable through the picker.
    let mut entries: Vec<PasswordEntry> = f.entries.into_iter().filter(|e| cross::rank(&origin, &e.origin) != cross::Relation::Other).collect();
    entries.sort_by_key(|e| cross::rank(&origin, &e.origin));
    if entries.is_empty() {
        return Err(Refusal::NoEntries);
    }
    Ok((origin, entries))
}

// ── Events ───────────────────────────────────────────────────────────────────

/// The payload of [`EVENT_SUGGEST`]. Never carries a password.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum SuggestEvent<'a> {
    /// Show these logins for the tab.
    Show { tab_id: &'a str, suggestion_id: &'a str, origin: &'a str, entries: &'a [PasswordEntry] },
    /// The field lost focus. The UI closes the list unless the user is using it.
    Blur { tab_id: &'a str },
    /// Escape or typing: close the list.
    Dismiss { tab_id: &'a str },
    /// ArrowDown: the main window has the keyboard now; focus the first login.
    Down { tab_id: &'a str },
}

fn emit(app: &tauri::AppHandle, ev: &SuggestEvent<'_>) {
    let _ = app.emit_to(EventTarget::webview(MAIN_WINDOW), EVENT_SUGGEST, ev);
}

// ── Handling ─────────────────────────────────────────────────────────────────

/// A signal from the focus script of `tab_id`. `origin` is the verified
/// origin of the main frame that sent it.
///
/// `generation` is what [`arrived`] returned for this message.
pub async fn on_signal(app: &tauri::AppHandle, tab_id: &str, origin: &str, signal: Signal, generation: u64) {
    if !TAB_SUPPORTED || !limiter().allow_at(tab_id, signal, Instant::now()) {
        return;
    }
    match signal {
        Signal::Focus => {
            if let Err(why) = show(app, tab_id, origin, generation).await {
                tracing::debug!(tab = tab_id, "passwords: no suggestion: {why:?}");
            }
        }
        // Only for a list that is up: nothing to say otherwise.
        _ if !shown().is_open_at(tab_id, Instant::now()) => {}
        Signal::Blur => emit(app, &SuggestEvent::Blur { tab_id }),
        Signal::Dismiss => {
            shown().close(tab_id, None);
            emit(app, &SuggestEvent::Dismiss { tab_id });
        }
        Signal::Down => {
            // The page has the keyboard; the list is in the main window.
            if let Some(main) = app.get_webview(MAIN_WINDOW) {
                let _ = main.set_focus();
            }
            emit(app, &SuggestEvent::Down { tab_id });
        }
    }
}

async fn show(app: &tauri::AppHandle, tab_id: &str, message_origin: &str, generation: u64) -> std::result::Result<(), Refusal> {
    let Ok(v) = vault().await else { return Err(Refusal::NoEntries) };
    let enabled = v.suggest_enabled().await.unwrap_or(false);
    if !enabled {
        return Err(Refusal::Disabled);
    }
    eligibility_of(tab_id).map_err(Refusal::Ineligible)?;
    let webview = app.get_webview(&label_for(tab_id)).ok_or(Refusal::Field)?;
    let engine_origin = page::current_origin(&webview).await.ok();
    let field_usable = page::focused_login_field(&webview).await;
    // A loopback page also gets the logins of the other loopback origins
    // (#170): read them all and let `decide` keep the group.
    let entries = match &engine_origin {
        Some(o) if cross::is_loopback(o) => v.list(None).await.unwrap_or_default(),
        Some(o) => v.list(Some(o)).await.unwrap_or_default(),
        None => Vec::new(),
    };
    // Read last: Developer mode may have been switched on meanwhile.
    let eligibility = eligibility_of(tab_id);
    let (origin, entries) = decide(Facts { enabled, eligibility, message_origin: message_origin.to_owned(), engine_origin, field_usable, entries })?;
    // Escape or a blur arrived while this was worked out: it wins.
    if !generations().is_current(tab_id, generation) {
        return Err(Refusal::Superseded);
    }
    let suggestion_id = uuid::Uuid::new_v4().to_string();
    shown().put_at(
        tab_id,
        Shown { suggestion_id: suggestion_id.clone(), entry_ids: entries.iter().map(|e| e.id.clone()).collect() },
        Instant::now(),
    );
    // No origin: shared logs keep scheme and host (`reports::redact`).
    tracing::debug!(tab = tab_id, count = entries.len(), "passwords: suggesting saved logins");
    emit(app, &SuggestEvent::Show { tab_id, suggestion_id: &suggestion_id, origin: &origin, entries: &entries });
    Ok(())
}

fn focus_tab(app: &tauri::AppHandle, tab_id: &str) {
    if let Some(wv) = app.get_webview(&label_for(tab_id)) {
        let _ = wv.set_focus();
    }
}

/// The user picked `entry_id` from list `suggestion_id`: fill the field the
/// user focused through the key icon's path, then give the keyboard back to
/// the page (also when the pick is refused or the fill fails).
///
/// # Errors
///
/// [`PasswordsError::StaleOffer`] when the pick is not from the list shown
/// now, else whatever `tabs::fill_tab_suggested` refuses.
pub async fn pick(app: &tauri::AppHandle, tab_id: &str, suggestion_id: &str, entry_id: &str) -> Result<()> {
    let out = match shown().take_pick_at(tab_id, suggestion_id, entry_id, Instant::now()) {
        Ok(_) => tabs::fill_tab_suggested(app, tab_id, entry_id).await,
        Err(()) => Err(PasswordsError::StaleOffer),
    };
    tracing::debug!(tab = tab_id, ok = out.is_ok(), "passwords: a suggested login was picked");
    focus_tab(app, tab_id);
    out
}

/// The UI closed list `suggestion_id`. With `refocus` (Escape in the list) the
/// keyboard goes back to the page.
pub fn close(app: &tauri::AppHandle, tab_id: &str, suggestion_id: &str, refocus: bool) {
    shown().close(tab_id, Some(suggestion_id));
    if refocus {
        focus_tab(app, tab_id);
    }
}

/// Whether suggestions are on.
///
/// # Errors
///
/// Storage.
pub async fn enabled() -> Result<bool> {
    vault().await?.suggest_enabled().await
}

/// Turn suggestions on or off.
///
/// # Errors
///
/// Storage.
pub async fn set_enabled(on: bool) -> Result<()> {
    vault().await?.set_suggest_enabled(on).await
}

/// A page loaded (navigation) or the tab closed: its list is gone.
pub fn forget_list(tab_id: &str) {
    shown().close(tab_id, None);
}

/// The tab closed.
pub fn tab_closed(tab_id: &str) {
    forget_list(tab_id);
    limiter().forget(tab_id);
    generations().forget(tab_id);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(id: &str, origin: &str, user: &str) -> PasswordEntry {
        PasswordEntry { id: id.into(), origin: origin.into(), username: user.into(), created_at: 1, updated_at: 1, last_used_at: None }
    }

    fn facts() -> Facts {
        Facts {
            enabled: true,
            eligibility: Ok(()),
            message_origin: "https://example.com".into(),
            engine_origin: Some("https://example.com".into()),
            field_usable: true,
            entries: vec![entry("a", "https://example.com", "ana"), entry("b", "https://example.com", "bob")],
        }
    }

    #[test]
    fn signals_parse_exactly() {
        assert_eq!(Signal::parse("focus"), Some(Signal::Focus));
        assert_eq!(Signal::parse("blur"), Some(Signal::Blur));
        assert_eq!(Signal::parse("dismiss"), Some(Signal::Dismiss));
        assert_eq!(Signal::parse("down"), Some(Signal::Down));
        for bad in ["", "Focus", "focus ", "{\"k\":\"focus\"}", "show", "fill"] {
            assert_eq!(Signal::parse(bad), None, "{bad}");
        }
    }

    #[test]
    fn decide_shows_the_logins_of_the_exact_origin() {
        let (origin, entries) = decide(facts()).unwrap();
        assert_eq!(origin, "https://example.com");
        assert_eq!(entries.iter().map(|e| e.id.as_str()).collect::<Vec<_>>(), ["a", "b"]);
        // An entry of another origin never rides along, even if handed in.
        let mut f = facts();
        f.entries.push(entry("c", "https://www.example.com", "carl"));
        f.entries.push(entry("d", "https://example.com:8443", "dan"));
        let (_, entries) = decide(f).unwrap();
        assert_eq!(entries.len(), 2);
    }

    fn loopback_facts(page: &str, entries: Vec<PasswordEntry>) -> Facts {
        Facts { message_origin: page.into(), engine_origin: Some(page.into()), entries, ..facts() }
    }

    #[test]
    fn a_loopback_page_also_lists_other_loopback_logins_after_its_own() {
        let f = loopback_facts(
            "http://localhost:3001",
            vec![
                entry("far", "http://127.0.0.1:8013", "dee"),
                entry("pub", "https://example.com", "pat"),
                entry("same", "http://localhost:3001", "sam"),
                entry("other", "http://localhost:3000", "ola"),
                entry("v6", "http://[::1]:9", "vic"),
            ],
        );
        let (origin, entries) = decide(f).unwrap();
        assert_eq!(origin, "http://localhost:3001");
        let ids: Vec<_> = entries.iter().map(|e| e.id.as_str()).collect();
        assert_eq!(ids[0], "same", "the exact origin comes first");
        assert_eq!(ids.len(), 4);
        assert!(!ids.contains(&"pub"), "a public site is never in the automatic list");
    }

    #[test]
    fn look_alike_hosts_never_join_the_loopback_group() {
        // A page on a look-alike host gets nothing of localhost.
        let f = loopback_facts("https://localhost.evil.com", vec![entry("a", "http://localhost:3000", "ana")]);
        assert_eq!(decide(f).unwrap_err(), Refusal::NoEntries);
        let f = loopback_facts("https://127.0.0.1.nip.io", vec![entry("a", "http://127.0.0.1:3000", "ana")]);
        assert_eq!(decide(f).unwrap_err(), Refusal::NoEntries);
        // And a loopback page is not offered what was saved for a look-alike.
        let f = loopback_facts(
            "http://localhost:3001",
            vec![entry("a", "https://localhost.evil.com", "ana"), entry("b", "https://127.0.0.1.nip.io", "bob")],
        );
        assert_eq!(decide(f).unwrap_err(), Refusal::NoEntries);
    }

    #[test]
    fn a_public_page_lists_only_its_own_origin() {
        let mut f = facts();
        f.entries.push(entry("l", "http://localhost:3000", "lou"));
        f.entries.push(entry("o", "https://other.example", "otto"));
        let (_, entries) = decide(f).unwrap();
        assert_eq!(entries.iter().map(|e| e.id.as_str()).collect::<Vec<_>>(), ["a", "b"]);
        // With none of its own, nothing is offered by itself (the picker is on demand).
        let mut f = facts();
        f.entries = vec![entry("l", "http://localhost:3000", "lou"), entry("o", "https://other.example", "otto")];
        assert_eq!(decide(f).unwrap_err(), Refusal::NoEntries);
    }

    #[test]
    fn decide_refuses_when_the_origin_moved_or_differs() {
        let mut f = facts();
        f.engine_origin = Some("https://evil.example".into());
        assert_eq!(decide(f).unwrap_err(), Refusal::Origin);
        let mut f = facts();
        f.engine_origin = None; // unsupported scheme, or the engine could not say
        assert_eq!(decide(f).unwrap_err(), Refusal::Origin);
        let mut f = facts();
        f.message_origin = "https://example.com:8443".into();
        assert_eq!(decide(f).unwrap_err(), Refusal::Origin);
    }

    #[test]
    fn decide_never_offers_on_plain_http_but_allows_loopback() {
        for o in ["http://example.com", "http://192.168.1.10", "http://127.0.0.2:8080"] {
            let mut f = facts();
            f.message_origin = o.into();
            f.engine_origin = Some(o.into());
            f.entries = vec![entry("a", o, "ana")];
            assert_eq!(decide(f).unwrap_err(), Refusal::Insecure, "{o}");
        }
        for o in ["http://localhost:4560", "http://127.0.0.1:4560", "http://[::1]:4560"] {
            let mut f = facts();
            f.message_origin = o.into();
            f.engine_origin = Some(o.into());
            f.entries = vec![entry("a", o, "ana")];
            assert!(decide(f).is_ok(), "{o}");
        }
    }

    #[test]
    fn decide_refuses_a_field_the_page_script_vetoed() {
        // `field_usable` is false for a framed or hidden field and also for a
        // new-password field, a filled one, or a form posting to another origin.
        let mut f = facts();
        f.field_usable = false;
        assert_eq!(decide(f).unwrap_err(), Refusal::Field);
    }

    #[test]
    fn several_logins_are_a_list_to_choose_from_never_a_choice_made() {
        let (_, entries) = decide(facts()).unwrap();
        assert_eq!(entries.len(), 2, "both are offered; the user picks one");
        // The only output is data for the list: nothing here fills. A fill
        // needs `suggest::pick` (a user click on a shown list) or the key icon.
        let src = include_str!("suggest.rs");
        let code = &src[..src.find("#[cfg(test)]").unwrap()];
        assert_eq!(code.matches("fill_tab_suggested(").count(), 1, "one fill path, reached only from `pick`");
    }

    #[test]
    fn decide_refuses_ineligible_tabs() {
        for i in [Ineligible::Ephemeral, Ineligible::ChatPanel, Ineligible::AgentPanel, Ineligible::SharedWithAgent, Ineligible::Streaming] {
            let mut f = facts();
            f.eligibility = Err(i);
            assert_eq!(decide(f).unwrap_err(), Refusal::Ineligible(i));
        }
        // The real rules, end to end: chat, agent and ephemeral tabs and a tab
        // an agent can reach are refused.
        use astral_mcp::server::TabProfile;
        let cases = [
            super::super::check_eligible("panel-chat-1", &TabProfile::Default, false),
            super::super::check_eligible("panel-mcp-1", &TabProfile::Default, false),
            super::super::check_eligible("panel-1", &TabProfile::Ephemeral, false),
            super::super::check_eligible("panel-1", &TabProfile::Default, true),
        ];
        for eligibility in cases {
            let mut f = facts();
            f.eligibility = eligibility;
            assert!(matches!(decide(f), Err(Refusal::Ineligible(_))));
        }
    }

    #[test]
    fn decide_refuses_a_hidden_or_framed_field_and_respects_the_switch() {
        let mut f = facts();
        f.field_usable = false; // hidden, zero-size, off-screen, disabled, or in an iframe
        assert_eq!(decide(f).unwrap_err(), Refusal::Field);
        let mut f = facts();
        f.enabled = false;
        assert_eq!(decide(f).unwrap_err(), Refusal::Disabled);
        let mut f = facts();
        f.entries.clear();
        assert_eq!(decide(f).unwrap_err(), Refusal::NoEntries);
    }

    #[test]
    fn a_message_from_a_frame_is_dropped_before_any_decision() {
        // The handler's gate (shared with capture): iframes never get here.
        assert!(super::super::capture::accept_message(false, "https://example.com", "https://example.com/login").is_err());
        assert!(super::super::capture::accept_message(true, "https://ads.example", "https://example.com/login").is_err());
    }

    #[test]
    fn the_limiter_spaces_and_caps_focus_signals_per_tab() {
        let l = Limiter::default();
        let t0 = Instant::now();
        assert!(l.allow_at("t", Signal::Focus, t0));
        assert!(!l.allow_at("t", Signal::Focus, t0 + Duration::from_millis(100)), "too soon after the last focus");
        assert!(l.allow_at("other", Signal::Focus, t0 + Duration::from_millis(100)), "another tab has its own budget");
        // A burst inside one window stops at the cap.
        let l = Limiter::default();
        let in_window = (0..40).filter(|i| l.allow_at("t", Signal::Focus, t0 + MIN_FOCUS_GAP * *i)).count();
        assert!(MIN_FOCUS_GAP * 39 < WINDOW);
        assert_eq!(in_window, usize::try_from(MAX_FOCUS_PER_WINDOW).unwrap());
        assert!(l.allow_at("t", Signal::Focus, t0 + WINDOW), "the next window has a fresh budget");
        // Other signals share an overall cap.
        let l = Limiter::default();
        let n = (0..200).filter(|_| l.allow_at("t", Signal::Blur, t0)).count();
        assert_eq!(n, usize::try_from(MAX_PER_WINDOW).unwrap());
        assert!(!l.allow_at("t", Signal::Focus, t0), "the overall cap covers focus too");
        assert!(l.allow_at("t", Signal::Focus, t0 + WINDOW), "a new window starts afresh");
        l.forget("t");
        assert!(l.allow_at("t", Signal::Blur, t0));
    }

    #[test]
    fn a_pick_must_match_the_list_shown_now() {
        let s = ShownStore::default();
        let t0 = Instant::now();
        let list = |id: &str| Shown { suggestion_id: id.into(), entry_ids: vec!["a".into(), "b".into()] };
        assert!(s.take_pick_at("t", "s1", "a", t0).is_err(), "nothing shown: no pick");
        s.put_at("t", list("s1"), t0);
        assert!(s.is_open_at("t", t0));
        assert!(s.take_pick_at("t", "s0", "a", t0).is_err(), "an older list");
        assert!(s.take_pick_at("t", "s1", "zzz", t0).is_err(), "an entry that was not offered");
        assert!(s.take_pick_at("other", "s1", "a", t0).is_err(), "another tab");
        assert!(s.is_open_at("t", t0), "a refused pick leaves the list");
        assert_eq!(s.take_pick_at("t", "s1", "b", t0).unwrap().suggestion_id, "s1");
        assert!(s.take_pick_at("t", "s1", "a", t0).is_err(), "one pick per list");
        // A newer list replaces the old one.
        s.put_at("t", list("s2"), t0);
        s.put_at("t", list("s3"), t0);
        assert!(s.take_pick_at("t", "s2", "a", t0).is_err());
        // Expiry.
        assert!(s.take_pick_at("t", "s3", "a", t0 + SHOWN_TTL).is_err());
        assert!(!s.is_open_at("t", t0 + SHOWN_TTL));
    }

    #[test]
    fn a_blur_or_dismiss_during_a_show_supersedes_it() {
        let g = Generations::default();
        let at_focus = g.note("t", Signal::Focus);
        assert!(g.is_current("t", at_focus), "nothing happened since the focus");
        assert_eq!(g.note("t", Signal::Down), at_focus, "down does not close anything");
        assert!(g.is_current("t", at_focus));
        // Escape while the list is being prepared, with no list open yet.
        g.note("t", Signal::Dismiss);
        assert!(!g.is_current("t", at_focus), "the pending show must be dropped");
        // A later focus (Tab: blur, then focus) has the new generation and stands.
        let at_blur_then_focus = {
            g.note("t", Signal::Blur);
            g.note("t", Signal::Focus)
        };
        assert!(g.is_current("t", at_blur_then_focus));
        assert!(g.is_current("other", g.note("other", Signal::Focus)), "per tab");
        g.forget("t");
        assert!(g.is_current("t", 0));
    }

    #[test]
    fn close_only_drops_the_named_list() {
        let s = ShownStore::default();
        let t0 = Instant::now();
        s.put_at("t", Shown { suggestion_id: "s2".into(), entry_ids: vec!["a".into()] }, t0);
        s.close("t", Some("s1"));
        assert!(s.is_open_at("t", t0), "closing an older list leaves the newer one");
        s.close("t", Some("s2"));
        assert!(!s.is_open_at("t", t0));
        s.put_at("t", Shown { suggestion_id: "s3".into(), entry_ids: vec!["a".into()] }, t0);
        s.close("t", None);
        assert!(!s.is_open_at("t", t0), "navigation drops any list");
    }

    #[test]
    fn the_event_is_camel_case_tagged_and_carries_no_password() {
        let entries = [entry("a", "https://example.com", "ana")];
        let v = serde_json::to_value(SuggestEvent::Show { tab_id: "t", suggestion_id: "s", origin: "https://example.com", entries: &entries }).unwrap();
        let mut keys: Vec<_> = v.as_object().unwrap().keys().cloned().collect();
        keys.sort();
        assert_eq!(keys, ["entries", "kind", "origin", "suggestionId", "tabId"]);
        assert_eq!(v["kind"], "show");
        assert!(!v.to_string().to_lowercase().contains("password"));
        for (ev, kind) in [(SuggestEvent::Blur { tab_id: "t" }, "blur"), (SuggestEvent::Dismiss { tab_id: "t" }, "dismiss"), (SuggestEvent::Down { tab_id: "t" }, "down")] {
            let v = serde_json::to_value(ev).unwrap();
            assert_eq!(v, serde_json::json!({ "kind": kind, "tabId": "t" }));
        }
    }
}
