//! What is playing on a streaming surface, shown in Astral's top bar, driven
//! from there, from the OS media keys, and shown as a small video popover.
//!
//! ## The pieces
//!
//! | piece | where | what |
//! |---|---|---|
//! | probe | `streaming_media_probe.js`, injected into **every frame** of every streaming surface | finds the active `<video>`/`<audio>`, reports it, exposes fixed controls on `window.__astralMedia` |
//! | report channel | [`streaming_media_report`] | the **only** command a remote page can reach |
//! | hub | [`Hub`] | now-playing per surface, which one is active, which source (streaming or Astral's own player) played last |
//! | controls | [`streaming_media_control`], [`streaming_media_mini_enter`], [`streaming_media_mini_exit`], [`media_local_state`], [`streaming_media_current`] | called from Astral's own frontend only |
//! | OS media keys / Now Playing | `crate::os_media` | routes play/pause/next/prev to whichever source played last |
//!
//! ## The contract the frontend calls
//!
//! ```ts
//! // Top bar: listen, and ask once at boot (an HMR reload misses earlier events).
//! listen<NowPlaying | null>('streaming:nowplaying', (e) => setNp(e.payload));
//! const np = await invoke<NowPlaying | null>('streaming_media_current');
//!
//! await invoke('streaming_media_control', { serviceId: 'crunchyroll', action: 'toggle' });
//! await invoke('streaming_media_control', { serviceId: 'crunchyroll', action: 'seek', value: 93.5 });
//!
//! const tabId = await invoke<string>('streaming_media_mini_enter',
//!   { serviceId: 'crunchyroll', x: 900, y: 56, w: 320, h: 180 });
//! await invoke('streaming_media_mini_exit', { serviceId: 'crunchyroll' });
//!
//! // Astral's own music panel / Mini TV, whenever its state changes.
//! await invoke('media_local_state', { state: { playing: true, title, artist, artwork, position, duration } });
//! listen<MediaKey>('media:key', (e) => { if (e.payload.target === 'local') route(e.payload.action) });
//! listen<SourceStarted>('media:source-started', () => pauseInAppPlayers());
//! ```
//!
//! Payload shapes are [`NowPlaying`], [`MediaKeyEvent`] and [`SourceStarted`],
//! all camelCase on the wire.
//!
//! ## Why the report channel is safe to open to a third-party page
//!
//! The probe runs inside crunchyroll.com, netflix.com, youtube.com and the rest
//! — pages Astral does not control and must treat as hostile. Whatever the
//! probe can call, the page can call too, with any arguments it likes. So the
//! channel is built so that the worst a hostile script on that page can do is
//! **lie about its own now-playing**:
//!
//! * **One command.** `capabilities/streaming-media.json` grants exactly
//!   `allow-streaming-media-report`, scoped to the streaming webview labels
//!   (`astral-tab-streaming-app-*`, `astral-app-*`) *and* to the service's own
//!   hosts as `remote.urls`. Every other command — keychain, agent, browser
//!   tabs, the control commands in this module — is refused by the ACL for a
//!   remote origin, because no other capability names a remote URL.
//! * **The surface is derived, never claimed.** The command reads
//!   `webview.label()` and derives the service id from it
//!   ([`surface_for_label`]). A payload cannot name another service, another
//!   tab, or the main window. A label that is not a streaming surface is
//!   refused, and so is a page whose current host is not one of that service's
//!   own hosts ([`page_is_on_service_host`]) — defence in depth behind the
//!   capability's URL scope.
//! * **Every field is validated and clamped** ([`parse_report`]): strings are
//!   stripped of control and bidi-override characters and truncated, numbers
//!   must be finite and are clamped to `[0, 7 days]`, artwork must be an
//!   `https` URL with a DNS host (no credentials, no IP literal, no
//!   `localhost`), anything unknown is dropped.
//! * **Rate-limited** both on the way in (reports closer than
//!   [`MIN_REPORT_GAP_MS`] are dropped) and on the way out
//!   ([`POSITION_EMIT_GAP_MS`] for position-only changes).
//! * **Nothing flows back.** The command returns `()`. The page learns
//!   nothing about other surfaces, the user, or Astral.
//!
//! The controls go the other way and never interpolate a string: Rust evals
//! one of a fixed set of JS snippets ([`control_js`]), and the only variable
//! part — a seek position — is an `f64` formatted by Rust after a finiteness
//! check.
//!
//! ## Which surface is "active"
//!
//! The last one that started playing **audibly** (playing and not muted). The
//! "not muted" matters: YouTube's home page plays muted previews on hover, and
//! a preview must not become the now-playing or pause the episode the user is
//! watching. When an audible surface starts, every other audibly playing
//! surface is paused and `media:source-started` is emitted so the frontend can
//! pause its own players (music panel, Mini TV). Symmetrically,
//! [`media_local_state`] with `playing: true` pauses every audibly playing
//! streaming surface. One thing plays — the same rule `pip.rs`'s `Referee`
//! enforces between the main window and PiP, applied here by notification
//! rather than by ownership, so `pip.rs` is untouched.
//!
//! ## Mini mode
//!
//! [`streaming_media_mini_enter`] moves a **mounted** service's webview to the
//! popover rect, raises it above sibling webviews, and tells the probe to make
//! the active video fill the viewport on black (`__astralMedia.mini(true)`).
//! While mini is on, `browser_tab_set_bounds`, `browser_tab_hide`,
//! `browser_tabs_hide_all` and a re-`streaming_app_mount` of that tab do not
//! move it: they update the bounds it will be restored to
//! ([`defer_if_mini`]). That is what lets the user leave the service panel —
//! which hides it — while the popover keeps showing the video.
//! [`streaming_media_mini_exit`] puts it back exactly where the panel last
//! wanted it, including back off-screen if the panel was hidden.
//!
//! Measured on 2026-10-20 in a bare WKWebView harness (macOS 27): a `<video>`
//! inside a cross-origin iframe, itself inside an ancestor with
//! `transform: translateX() scale()`, `filter`, `will-change: transform` and
//! `contain: paint`, with `translate3d`, `perspective`, `container-type` and
//! `backdrop-filter` ancestors inside the iframe, went from a 432×270 iframe
//! at (75,116) to exactly 800×600 at (0,0) in both frames, covered a
//! `z-index: 99999` fixed overlay, and returned to 432×270 at (75,116) on
//! `mini(false)`. Not measured: real Crunchyroll/Netflix/YouTube DOMs,
//! players inside *closed* shadow roots (inline styles still apply; the
//! "hide everything else" stylesheet does not reach into them), and page CSS
//! with `visibility: visible !important` on chrome.

// Brand and framework names (YouTube, WebKit, WKWebView) are prose here, as in
// the rest of this crate, not code identifiers to backtick.
#![allow(clippy::doc_markdown)]

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter, EventTarget, LogicalPosition, LogicalSize, Manager, Position, Size};
use url::Url;

use super::browser::{label_for, MAIN_WINDOW};
use super::streaming_app::{app_for, StreamingApp, MOUNT_TAB_PREFIX, SHARED_SSO_HOSTS, WINDOW_PREFIX};

/// The probe, injected into every frame of every streaming surface by
/// `commands/streaming_app.rs` through `initialization_script_for_all_frames`.
pub const PROBE_JS: &str = include_str!("streaming_media_probe.js");

/// Event: the active streaming now-playing changed. Payload [`NowPlaying`] or
/// `null` when nothing is left.
pub const EVENT_NOW_PLAYING: &str = "streaming:nowplaying";
/// Event: an OS media key was pressed. Payload [`MediaKeyEvent`].
pub const EVENT_MEDIA_KEY: &str = "media:key";
/// Event: a streaming surface started playing audibly. Payload [`SourceStarted`].
pub const EVENT_SOURCE_STARTED: &str = "media:source-started";

/// Longest title or artist kept, in characters.
pub const TEXT_MAX_CHARS: usize = 200;
/// Longest artwork URL kept, in bytes.
pub const ARTWORK_MAX_BYTES: usize = 2_048;
/// Largest time value accepted, in seconds (one week). Anything above is a lie
/// or a live stream, and neither is worth a number in the top bar.
pub const MAX_SECONDS: f64 = 7.0 * 24.0 * 3_600.0;
/// Reports from one surface closer together than this are dropped. The probe
/// debounces to 150 ms, so only a page calling the command itself gets here.
pub const MIN_REPORT_GAP_MS: u64 = 100;
/// A change that is *only* the playhead moving is emitted at most this often.
pub const POSITION_EMIT_GAP_MS: u64 = 1_000;
/// A playhead this far from where it should be by now is a seek, and the OS
/// widget is told.
pub const SEEK_JUMP_SECONDS: f64 = 3.0;

// ── Surfaces ──────────────────────────────────────────────────────────────────

/// Which of the two streaming surfaces a webview is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum SurfaceKind {
    /// A child webview inside the main window (`streaming_app_mount`).
    Mounted,
    /// Its own OS window (`streaming_app_open`).
    Window,
}

/// The label prefix of a mounted service: `astral-tab-streaming-app-`.
fn mounted_label_prefix() -> String {
    label_for(MOUNT_TAB_PREFIX)
}

/// The streaming service and surface kind a webview label belongs to, or
/// `None` for any other webview. The **only** way this module learns which
/// service a report is about — a payload never gets to say.
#[must_use]
pub fn surface_for_label(label: &str) -> Option<(&'static StreamingApp, SurfaceKind)> {
    if let Some(id) = label.strip_prefix(&mounted_label_prefix()) {
        return app_for(id).map(|app| (app, SurfaceKind::Mounted));
    }
    if let Some(id) = label.strip_prefix(WINDOW_PREFIX) {
        return app_for(id).map(|app| (app, SurfaceKind::Window));
    }
    None
}

/// Is `host` equal to `parent` or a subdomain of it (dot boundary)?
fn under(host: &str, parent: &str) -> bool {
    host == parent || host.ends_with(&format!(".{parent}"))
}

/// The hosts a service's probe may report from: its allow-list minus the
/// shared SSO hosts, and minus any host that *contains* one of them.
///
/// The second rule is the one that matters, and a test against Tauri's own
/// URLPattern matcher is what found it: YouTube's list carries `google.com`,
/// so `https://*.google.com` would have opened the channel to
/// `accounts.google.com`; Apple TV+'s carries `apple.com`, which contains
/// `appleid.apple.com`. A sign-in page has nothing to report. Such a parent is
/// replaced by the service's home host when the home lives under it
/// (`apple.com` → `tv.apple.com`) and dropped otherwise (`google.com`).
#[must_use]
pub fn reporting_hosts(app: &StreamingApp) -> Vec<String> {
    let home = Url::parse(app.home)
        .ok()
        .and_then(|u| u.host_str().map(str::to_ascii_lowercase));
    let mut out: Vec<String> = Vec::new();
    for host in app.allowed_hosts {
        let host = host.to_ascii_lowercase();
        let host = if SHARED_SSO_HOSTS.iter().any(|sso| under(sso, &host)) {
            match &home {
                Some(h) if under(h, &host) && !SHARED_SSO_HOSTS.iter().any(|sso| under(sso, h)) => h.clone(),
                _ => continue,
            }
        } else {
            host
        };
        if !out.contains(&host) {
            out.push(host);
        }
    }
    out
}

/// Is this page on one of the service's reporting hosts, over `https`, and not
/// on a sign-in host?
#[must_use]
pub fn page_is_on_service_host(app: &StreamingApp, url: &Url) -> bool {
    if url.scheme() != "https" {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    if SHARED_SSO_HOSTS.iter().any(|sso| under(&host, sso)) {
        return false;
    }
    reporting_hosts(app).iter().any(|allowed| under(&host, allowed))
}

// ── Validation ────────────────────────────────────────────────────────────────

/// One surface's now-playing, after validation. Every field is bounded.
#[derive(Debug, Clone, PartialEq)]
#[allow(clippy::struct_excessive_bools)] // independent facts the page reports
pub struct MediaState {
    pub title: String,
    pub artist: String,
    pub artwork: Option<String>,
    pub playing: bool,
    pub muted: bool,
    pub position: Option<f64>,
    pub duration: Option<f64>,
    pub live: bool,
    pub has_video: bool,
}

impl MediaState {
    /// Playing and not muted. The only kind of playing that makes a surface
    /// active or pauses anything else.
    #[must_use]
    pub fn audible(&self) -> bool {
        self.playing && !self.muted
    }
}

/// What a report says, once parsed.
#[derive(Debug, Clone, PartialEq)]
pub enum Report {
    /// The surface has no media any more.
    Gone,
    /// The surface's current media.
    State(MediaState),
}

/// Strip control and bidi-override characters, collapse whitespace, trim, and
/// cut at `max` characters. Bidi overrides are removed because a title is
/// shown next to Astral's own UI, and U+202E is how a title is made to read as
/// something else.
#[must_use]
pub fn clean_text(raw: &str, max: usize) -> String {
    let mut out = String::with_capacity(raw.len().min(max * 4));
    let mut last_space = true;
    let mut count = 0;
    for c in raw.chars() {
        let bidi = matches!(c, '\u{200E}' | '\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}');
        if bidi || (c.is_control() && !c.is_whitespace()) {
            continue;
        }
        if c.is_whitespace() {
            if last_space {
                continue;
            }
            last_space = true;
            out.push(' ');
        } else {
            last_space = false;
            out.push(c);
        }
        count += 1;
        if count >= max {
            break;
        }
    }
    out.trim_end().to_owned()
}

/// A finite, non-negative number of seconds no larger than [`MAX_SECONDS`].
fn seconds(v: Option<&Value>) -> Option<f64> {
    let n = v?.as_f64()?;
    n.is_finite().then(|| n.clamp(0.0, MAX_SECONDS))
}

/// An artwork URL the main webview and the OS may fetch: `https`, a DNS host
/// that is not `localhost`, no credentials, bounded length.
#[must_use]
pub fn clean_artwork(raw: &str) -> Option<String> {
    let raw = raw.trim();
    if raw.is_empty() || raw.len() > ARTWORK_MAX_BYTES {
        return None;
    }
    let url = Url::parse(raw).ok()?;
    if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some() {
        return None;
    }
    // `d` is already lowercased, so a case-sensitive suffix test is exact.
    #[allow(clippy::case_sensitive_file_extension_comparisons)]
    match url.host()? {
        url::Host::Domain(d) => {
            let d = d.trim_end_matches('.').to_ascii_lowercase();
            if d == "localhost" || d.ends_with(".localhost") || d.ends_with(".local") || !d.contains('.') {
                return None;
            }
        }
        url::Host::Ipv4(_) | url::Host::Ipv6(_) => return None,
    }
    let out = url.to_string();
    (out.len() <= ARTWORK_MAX_BYTES).then_some(out)
}

/// Remove the service's own name from the end of a document title, and
/// YouTube's leading notification count — `"(3) Song - YouTube"` → `"Song"`.
/// Only when something is left; a title that *is* the brand stays the brand.
#[must_use]
pub fn tidy_title(title: &str, service_name: &str) -> String {
    let mut t = title.trim();
    if let Some(rest) = t.strip_prefix('(') {
        if let Some((count, after)) = rest.split_once(')') {
            if !count.is_empty() && count.chars().all(|c| c.is_ascii_digit() || c == '+') && !after.trim().is_empty() {
                t = after.trim_start();
            }
        }
    }
    let lower = t.to_lowercase();
    let name = service_name.to_lowercase();
    for sep in [" - ", " | ", " – ", " — ", " · "] {
        let suffix = format!("{sep}{name}");
        if lower.ends_with(&suffix) {
            // Lowercasing can change byte lengths for some scripts; cut by the
            // suffix's char count from the original instead.
            let keep = t.chars().count().saturating_sub(suffix.chars().count());
            let cut: String = t.chars().take(keep).collect();
            if !cut.trim().is_empty() {
                return cut.trim().to_owned();
            }
        }
    }
    t.to_owned()
}

/// Parse and clamp one report from the probe. Unknown fields are ignored;
/// fields of the wrong type are treated as absent.
///
/// # Errors
///
/// When the report is not a JSON object at all.
pub fn parse_report(raw: &Value, service: &StreamingApp) -> Result<Report, String> {
    let obj = raw.as_object().ok_or("a media report must be an object")?;
    let flag = |k: &str| obj.get(k).and_then(Value::as_bool).unwrap_or(false);
    if !flag("has") {
        return Ok(Report::Gone);
    }
    let text = |k: &str| obj.get(k).and_then(Value::as_str).map(|s| clean_text(s, TEXT_MAX_CHARS)).unwrap_or_default();

    let duration = seconds(obj.get("duration")).filter(|d| *d > 0.0);
    let position = seconds(obj.get("position")).map(|p| duration.map_or(p, |d| p.min(d)));
    let live = flag("live");
    let mut title = tidy_title(&text("title"), service.name);
    if title.is_empty() {
        service.name.clone_into(&mut title);
    }

    Ok(Report::State(MediaState {
        title,
        artist: text("artist"),
        artwork: obj.get("artwork").and_then(Value::as_str).and_then(clean_artwork),
        playing: flag("playing"),
        muted: flag("muted"),
        position,
        duration: if live { None } else { duration },
        live,
        has_video: flag("hasVideo"),
    }))
}

// ── What the frontend receives ─────────────────────────────────────────────────

/// `streaming:nowplaying` payload, and [`streaming_media_current`]'s answer.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
#[allow(clippy::struct_excessive_bools)] // the wire shape the top bar reads
pub struct NowPlaying {
    /// One of the eight ids in `streaming-services.ts`.
    pub service_id: &'static str,
    /// The brand, for display.
    pub service_name: &'static str,
    /// `streaming-app-<id>` when [`SurfaceKind::Mounted`]; `null` for a window.
    pub tab_id: Option<String>,
    pub surface: SurfaceKind,
    pub title: String,
    pub artist: String,
    /// `https` only, or `null`.
    pub artwork: Option<String>,
    pub playing: bool,
    pub muted: bool,
    /// Seconds. `null` when unknown.
    pub position: Option<f64>,
    /// Seconds. `null` when unknown or live.
    pub duration: Option<f64>,
    pub live: bool,
    pub has_video: bool,
}

impl NowPlaying {
    fn same_but_position(&self, other: &Self) -> bool {
        Self { position: None, ..self.clone() } == Self { position: None, ..other.clone() }
    }
}

/// Where a media key went.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum KeyTarget {
    /// Astral's own music panel / Mini TV played last: the frontend must act.
    Local,
    /// Rust already sent it to the streaming surface; informational.
    Streaming,
    /// Nothing to send it to.
    None,
}

/// `media:key` payload.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaKeyEvent {
    /// `toggle` | `play` | `pause` | `next` | `prev` | `seek`.
    pub action: MediaAction,
    /// Seconds, for `seek` only.
    pub position: Option<f64>,
    pub target: KeyTarget,
    /// Set when `target` is `streaming`.
    pub service_id: Option<&'static str>,
}

/// `media:source-started` payload.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceStarted {
    /// Always `"streaming"` today.
    pub source: &'static str,
    pub service_id: &'static str,
    pub tab_id: Option<String>,
}

// ── Controls ──────────────────────────────────────────────────────────────────

/// What the frontend (or a media key) may ask a surface to do.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MediaAction {
    Toggle,
    Play,
    Pause,
    Next,
    Prev,
    /// Absolute position in seconds (`value`).
    Seek,
    /// Relative, in seconds (`value`, may be negative).
    SeekBy,
}

/// The one JS string evaluated for an action. Fixed text; the only variable is
/// an `f64` checked finite and clamped here, formatted by Rust (`Display` for
/// `f64` never produces an exponent, `NaN` or `inf` once checked finite).
///
/// # Errors
///
/// `seek`/`seekBy` without a finite `value`.
pub fn control_js(action: MediaAction, value: Option<f64>) -> Result<String, String> {
    let call = match action {
        MediaAction::Toggle => "toggle()".to_owned(),
        MediaAction::Play => "play()".to_owned(),
        MediaAction::Pause => "pause()".to_owned(),
        MediaAction::Next => "next()".to_owned(),
        MediaAction::Prev => "prev()".to_owned(),
        MediaAction::Seek => {
            let v = value.filter(|v| v.is_finite()).ok_or("seek needs a finite value in seconds")?;
            format!("seek({})", v.clamp(0.0, MAX_SECONDS))
        }
        MediaAction::SeekBy => {
            let v = value.filter(|v| v.is_finite()).ok_or("seekBy needs a finite value in seconds")?;
            format!("seekBy({})", v.clamp(-MAX_SECONDS, MAX_SECONDS))
        }
    };
    Ok(wrap_js(&call))
}

/// `mini(true)` / `mini(false)`.
#[must_use]
pub fn mini_js(on: bool) -> String {
    wrap_js(if on { "mini(true)" } else { "mini(false)" })
}

fn wrap_js(call: &str) -> String {
    format!("(function(){{var m=window.__astralMedia;if(m){{m.{call};}}}})();")
}

// ── The hub ───────────────────────────────────────────────────────────────────

#[derive(Debug, Clone)]
struct Entry {
    service: &'static StreamingApp,
    kind: SurfaceKind,
    state: MediaState,
    /// When it last became audible, for picking the active one.
    audible_since: Option<u64>,
    touched_ms: u64,
}

/// What Astral's own player said last ([`media_local_state`]).
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalMediaState {
    #[serde(default)]
    pub playing: bool,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub artist: Option<String>,
    #[serde(default)]
    pub artwork: Option<String>,
    #[serde(default)]
    pub position: Option<f64>,
    #[serde(default)]
    pub duration: Option<f64>,
    /// `false` (or omitted with nothing else set) when the in-app player has
    /// nothing loaded any more.
    #[serde(default = "yes")]
    pub present: bool,
}

const fn yes() -> bool {
    true
}

impl LocalMediaState {
    fn cleaned(self) -> Self {
        let num = |v: Option<f64>| v.filter(|n| n.is_finite()).map(|n| n.clamp(0.0, MAX_SECONDS));
        Self {
            playing: self.playing && self.present,
            title: self.title.map(|t| clean_text(&t, TEXT_MAX_CHARS)),
            artist: self.artist.map(|t| clean_text(&t, TEXT_MAX_CHARS)),
            artwork: self.artwork.as_deref().and_then(clean_artwork),
            position: num(self.position),
            duration: num(self.duration),
            present: self.present,
        }
    }
}

/// Who played last, for media keys and the OS widget.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub enum Source {
    #[default]
    None,
    Streaming(String),
    Local,
}

/// What the OS Now Playing widget should show.
#[derive(Debug, Clone, PartialEq)]
pub struct OsInfo {
    pub title: String,
    pub artist: String,
    pub artwork: Option<String>,
    pub position: Option<f64>,
    pub duration: Option<f64>,
    pub playing: bool,
}

/// What the caller has to do after a hub transition. The hub itself never
/// touches a webview or emits, which is what makes it testable.
#[derive(Debug, Default, PartialEq)]
pub struct Effects {
    /// `Some(x)`: emit `streaming:nowplaying` with `x`.
    #[allow(clippy::option_option)] // `Some(None)` is "emit null", `None` is "emit nothing"
    pub emit: Option<Option<NowPlaying>>,
    /// Labels to pause.
    pub pause: Vec<String>,
    /// Emit `media:source-started` for this.
    pub started: Option<SourceStarted>,
    /// The OS widget should be refreshed.
    pub os: bool,
}

/// Now-playing per surface, and who is active. Pure: time is passed in.
#[derive(Debug, Default)]
pub struct Hub {
    entries: HashMap<String, Entry>,
    active: Option<String>,
    last_report_ms: HashMap<String, u64>,
    last_emitted: Option<NowPlaying>,
    last_emit_ms: u64,
    local: Option<LocalMediaState>,
    source: Source,
}

impl Hub {
    fn now_playing(&self, label: &str) -> Option<NowPlaying> {
        let e = self.entries.get(label)?;
        Some(NowPlaying {
            service_id: e.service.id,
            service_name: e.service.name,
            tab_id: (e.kind == SurfaceKind::Mounted).then(|| e.service.mount_tab_id()),
            surface: e.kind,
            title: e.state.title.clone(),
            artist: e.state.artist.clone(),
            artwork: e.state.artwork.clone(),
            playing: e.state.playing,
            muted: e.state.muted,
            position: e.state.position,
            duration: e.state.duration,
            live: e.state.live,
            has_video: e.state.has_video,
        })
    }

    /// The active surface's now-playing, or `None`.
    #[must_use]
    pub fn current(&self) -> Option<NowPlaying> {
        self.active.as_deref().and_then(|l| self.now_playing(l))
    }

    /// The active surface's label.
    #[cfg(test)]
    #[must_use]
    pub fn active_label(&self) -> Option<&str> {
        self.active.as_deref()
    }

    fn reselect(&mut self) {
        self.active = self
            .entries
            .iter()
            .max_by_key(|(_, e)| (e.audible_since.is_some() && e.state.audible(), e.audible_since.unwrap_or(0), e.touched_ms))
            .map(|(l, _)| l.clone());
    }

    fn emit_if_changed(&mut self, now_ms: u64, fx: &mut Effects) {
        let next = self.current();
        let changed = match (&self.last_emitted, &next) {
            (None, None) => false,
            (Some(a), Some(b)) if a == b => false,
            (Some(a), Some(b)) if a.same_but_position(b) => now_ms.saturating_sub(self.last_emit_ms) >= POSITION_EMIT_GAP_MS,
            _ => true,
        };
        if changed {
            self.last_emitted.clone_from(&next);
            self.last_emit_ms = now_ms;
            fx.emit = Some(next);
        }
    }

    /// A report arrived from `label`.
    pub fn report(
        &mut self,
        label: &str,
        service: &'static StreamingApp,
        kind: SurfaceKind,
        report: Report,
        now_ms: u64,
    ) -> Effects {
        let mut fx = Effects::default();
        if let Some(last) = self.last_report_ms.get(label) {
            if now_ms.saturating_sub(*last) < MIN_REPORT_GAP_MS {
                return fx;
            }
        }
        self.last_report_ms.insert(label.to_owned(), now_ms);

        match report {
            Report::Gone => return self.forget(label, now_ms),
            Report::State(state) => {
                let was_audible = self.entries.get(label).is_some_and(|e| e.state.audible());
                let prev_since = self.entries.get(label).and_then(|e| e.audible_since);
                let audible = state.audible();
                let starts = audible && !was_audible;
                // The OS extrapolates the playhead from the rate, so it only
                // needs telling when something else changed or the user seeked.
                let os_relevant = self.entries.get(label).is_none_or(|e| {
                    let s = &e.state;
                    #[allow(clippy::cast_precision_loss)] // milliseconds since the last report
                    let expected = s.position.map(|p| {
                        if s.playing { p + now_ms.saturating_sub(e.touched_ms) as f64 / 1_000.0 } else { p }
                    });
                    let seeked = match (expected, state.position) {
                        (Some(a), Some(b)) => (a - b).abs() > SEEK_JUMP_SECONDS,
                        (a, b) => a.is_some() != b.is_some(),
                    };
                    seeked
                        || s.title != state.title
                        || s.artist != state.artist
                        || s.artwork != state.artwork
                        || s.playing != state.playing
                        || s.duration != state.duration
                });
                self.entries.insert(
                    label.to_owned(),
                    Entry {
                        service,
                        kind,
                        state,
                        audible_since: if starts { Some(now_ms) } else { prev_since },
                        touched_ms: now_ms,
                    },
                );
                if starts {
                    self.active = Some(label.to_owned());
                    self.source = Source::Streaming(label.to_owned());
                    fx.pause = self
                        .entries
                        .iter()
                        .filter(|(l, e)| l.as_str() != label && e.state.audible())
                        .map(|(l, _)| l.clone())
                        .collect();
                    fx.started = Some(SourceStarted {
                        source: "streaming",
                        service_id: service.id,
                        tab_id: (kind == SurfaceKind::Mounted).then(|| service.mount_tab_id()),
                    });
                    fx.os = true;
                } else if self.active.is_none() {
                    self.active = Some(label.to_owned());
                }
                if os_relevant && self.source == Source::Streaming(label.to_owned()) {
                    fx.os = true;
                }
                if self.source == Source::None {
                    self.source = Source::Streaming(label.to_owned());
                    fx.os = true;
                }
            }
        }
        self.emit_if_changed(now_ms, &mut fx);
        fx
    }

    /// The surface closed or navigated away.
    pub fn forget(&mut self, label: &str, now_ms: u64) -> Effects {
        let mut fx = Effects::default();
        if self.entries.remove(label).is_none() {
            return fx;
        }
        if self.active.as_deref() == Some(label) {
            self.reselect();
        }
        if self.source == Source::Streaming(label.to_owned()) {
            self.source = match (&self.active, &self.local) {
                (Some(l), _) => Source::Streaming(l.clone()),
                (None, Some(local)) if local.present => Source::Local,
                _ => Source::None,
            };
            fx.os = true;
        }
        self.emit_if_changed(now_ms, &mut fx);
        fx
    }

    /// Astral's own player reported its state.
    pub fn local(&mut self, state: LocalMediaState) -> Effects {
        let mut fx = Effects::default();
        let state = state.cleaned();
        let was_playing = self.local.as_ref().is_some_and(|l| l.playing);
        if state.playing && !was_playing {
            self.source = Source::Local;
            fx.pause = self
                .entries
                .iter()
                .filter(|(_, e)| e.state.audible())
                .map(|(l, _)| l.clone())
                .collect();
        }
        let present = state.present;
        let changed = self.local.as_ref() != Some(&state);
        self.local = present.then_some(state);
        if !present && self.source == Source::Local {
            self.source = self.active.clone().map_or(Source::None, Source::Streaming);
        }
        if changed && (self.source == Source::Local || !present) {
            fx.os = true;
        }
        if self.source == Source::None && present {
            self.source = Source::Local;
            fx.os = true;
        }
        fx
    }

    /// Where a media key goes right now.
    #[must_use]
    pub fn key_target(&self) -> (KeyTarget, Option<String>) {
        match &self.source {
            Source::Streaming(l) if self.entries.contains_key(l) => (KeyTarget::Streaming, Some(l.clone())),
            Source::Local if self.local.as_ref().is_some_and(|l| l.present) => (KeyTarget::Local, None),
            _ => match &self.active {
                Some(l) => (KeyTarget::Streaming, Some(l.clone())),
                None if self.local.as_ref().is_some_and(|l| l.present) => (KeyTarget::Local, None),
                None => (KeyTarget::None, None),
            },
        }
    }

    /// Is `label` playing, per its last report?
    #[must_use]
    pub fn is_playing(&self, label: &str) -> bool {
        self.entries.get(label).is_some_and(|e| e.state.playing)
    }

    /// The most relevant label for a service: the active one if it is this
    /// service, else the most recently touched entry of it.
    #[must_use]
    pub fn label_for_service(&self, service_id: &str) -> Option<String> {
        if let Some(a) = &self.active {
            if self.entries.get(a).is_some_and(|e| e.service.id == service_id) {
                return Some(a.clone());
            }
        }
        self.entries
            .iter()
            .filter(|(_, e)| e.service.id == service_id)
            .max_by_key(|(_, e)| e.touched_ms)
            .map(|(l, _)| l.clone())
    }

    /// What the OS widget should show, following [`Self::key_target`].
    #[must_use]
    pub fn os_info(&self) -> Option<OsInfo> {
        match self.key_target() {
            (KeyTarget::Streaming, Some(label)) => {
                let e = self.entries.get(&label)?;
                Some(OsInfo {
                    title: e.state.title.clone(),
                    artist: if e.state.artist.is_empty() { e.service.name.to_owned() } else { e.state.artist.clone() },
                    artwork: e.state.artwork.clone(),
                    position: e.state.position,
                    duration: e.state.duration,
                    playing: e.state.playing,
                })
            }
            (KeyTarget::Local, _) => {
                let l = self.local.as_ref()?;
                Some(OsInfo {
                    title: l.title.clone().unwrap_or_default(),
                    artist: l.artist.clone().unwrap_or_default(),
                    artwork: l.artwork.clone(),
                    position: l.position,
                    duration: l.duration,
                    playing: l.playing,
                })
            }
            _ => None,
        }
    }
}

fn hub() -> &'static Mutex<Hub> {
    static HUB: OnceLock<Mutex<Hub>> = OnceLock::new();
    HUB.get_or_init(|| Mutex::new(Hub::default()))
}

fn with_hub<T>(f: impl FnOnce(&mut Hub) -> T) -> Option<T> {
    hub().lock().ok().map(|mut h| f(&mut h))
}

fn now_ms() -> u64 {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
}

fn eval_on(app: &AppHandle, label: &str, js: &str) {
    if let Some(w) = app.get_webview(label) {
        if let Err(e) = w.eval(js) {
            tracing::warn!(label, "could not reach the media probe: {e}");
        }
    }
}

fn apply(app: &AppHandle, fx: Effects) {
    for label in &fx.pause {
        eval_on(app, label, &wrap_js("pause()"));
    }
    if let Some(started) = fx.started {
        let _ = app.emit_to(EventTarget::webview(MAIN_WINDOW), EVENT_SOURCE_STARTED, started);
    }
    if let Some(np) = fx.emit {
        let _ = app.emit_to(EventTarget::webview(MAIN_WINDOW), EVENT_NOW_PLAYING, np);
    }
    if fx.os {
        let info = with_hub(|h| h.os_info()).flatten();
        crate::os_media::publish(app, info);
    }
}

/// A streaming surface closed (`browser_tab_close`, app window destroyed) or
/// its main frame navigated. Drops its now-playing and its mini state.
/// Harmless for a label that never reported.
pub(crate) fn forget(app: &AppHandle, label: &str) {
    if let Some(fx) = with_hub(|h| {
        // A new document's first report must not be rate-limited against the
        // old document's last one.
        h.last_report_ms.remove(label);
        h.forget(label, now_ms())
    }) {
        apply(app, fx);
    }
}

/// A main-frame navigation committed on a streaming surface: the old document's
/// media is gone. The new document's probe reports on its own.
pub(crate) fn surface_navigated(app: &AppHandle, label: &str) {
    forget(app, label);
}

/// A main-frame load finished: if the surface is in mini mode, the new
/// document's probe has to be told.
pub(crate) fn surface_loaded(app: &AppHandle, label: &str) {
    if is_mini(label) {
        eval_on(app, label, &mini_js(true));
    }
}

/// A media key from the OS. Called by `crate::os_media` on the main thread.
pub(crate) fn on_os_key(app: &AppHandle, action: MediaAction, position: Option<f64>) {
    let Some(((target, label), playing)) = with_hub(|h| {
        let t = h.key_target();
        let playing = t.1.as_deref().is_some_and(|l| h.is_playing(l));
        (t, playing)
    }) else {
        return;
    };
    let service_id = label.as_deref().and_then(surface_for_label).map(|(s, _)| s.id);
    tracing::info!(?action, ?target, service = service_id.unwrap_or("-"), "OS media key received");

    if let (KeyTarget::Streaming, Some(label)) = (target, &label) {
        // Toggle is resolved here into an explicit play/pause from the last
        // known state rather than sent as a toggle: if WebKit also acts on the
        // same key (it publishes its own Now Playing for the page), two toggles
        // would cancel out, while toggle + idempotent pause cannot.
        let resolved = match action {
            MediaAction::Toggle if playing => MediaAction::Pause,
            MediaAction::Toggle => MediaAction::Play,
            other => other,
        };
        if let Ok(js) = control_js(resolved, position) {
            eval_on(app, label, &js);
        }
    }
    let _ = app.emit_to(
        EventTarget::webview(MAIN_WINDOW),
        EVENT_MEDIA_KEY,
        MediaKeyEvent { action, position, target, service_id },
    );
}

// ── Mini mode state ───────────────────────────────────────────────────────────

/// Where a webview in mini mode goes back to.
#[derive(Debug, Clone, Copy)]
struct Restore {
    position: Position,
    size: Size,
}

fn minis() -> &'static Mutex<HashMap<String, Restore>> {
    static MINI: OnceLock<Mutex<HashMap<String, Restore>>> = OnceLock::new();
    MINI.get_or_init(|| Mutex::new(HashMap::new()))
}

fn is_mini(label: &str) -> bool {
    minis().lock().is_ok_and(|m| m.contains_key(label))
}

/// What a `browser_tab_*` command was about to do to a tab.
#[derive(Debug, Clone, Copy)]
pub(crate) enum Intent {
    /// Move and size to these logical bounds.
    Bounds { x: f64, y: f64, w: f64, h: f64 },
    /// Move off-screen to this logical position, keeping the size.
    Hide { x: f64, y: f64 },
}

/// If `label` is in mini mode, record `intent` as where it will be restored to
/// and return `true` — the caller must then **not** move the webview. Returns
/// `false` (and records nothing) for any other webview.
pub(crate) fn defer_if_mini(label: &str, intent: Intent) -> bool {
    let Ok(mut map) = minis().lock() else {
        return false;
    };
    let Some(restore) = map.get_mut(label) else {
        return false;
    };
    match intent {
        Intent::Bounds { x, y, w, h } => {
            restore.position = Position::Logical(LogicalPosition::new(x, y));
            restore.size = Size::Logical(LogicalSize::new(w.max(1.0), h.max(1.0)));
        }
        Intent::Hide { x, y } => restore.position = Position::Logical(LogicalPosition::new(x, y)),
    }
    true
}

fn drop_mini(label: &str) -> Option<Restore> {
    minis().lock().ok().and_then(|mut m| m.remove(label))
}

/// Drop mini state for a webview that is gone. Called by `browser_tab_close`.
pub(crate) fn forget_mini(label: &str) {
    let _ = drop_mini(label);
}

// ── Commands ──────────────────────────────────────────────────────────────────

/// **Called by the probe inside the streaming page — the one command a remote
/// origin can reach.** Never call it from Astral's frontend; the ACL refuses
/// it there anyway (`capabilities/default.json` does not grant it).
///
/// Wire: `invoke('streaming_media_report', { report: { has, title, artist,
/// artwork, playing, muted, position, duration, live, hasVideo } })`.
///
/// # Errors
///
/// A short sentence when the caller is not a streaming surface, is not on the
/// service's own host, or sent something that is not an object. The page
/// learns nothing it did not already know.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)] // `#[tauri::command]` hands these over by value.
pub fn streaming_media_report(app: AppHandle, webview: tauri::Webview, report: Value) -> Result<(), String> {
    let label = webview.label().to_owned();
    let (service, kind) = surface_for_label(&label).ok_or_else(|| {
        tracing::warn!(label = %label, "refused a media report from a webview that is not a streaming surface");
        "not a streaming surface".to_owned()
    })?;
    let url = crate::webview_url::current_url(&webview).ok_or_else(|| "no page url".to_owned())?;
    if !page_is_on_service_host(service, &url) {
        tracing::debug!(service = service.id, host = url.host_str().unwrap_or("?"), "dropped a media report from off the service's own hosts");
        return Err("not on the service's own host".to_owned());
    }
    let parsed = parse_report(&report, service)?;
    if let Some(fx) = with_hub(|h| h.report(&label, service, kind, parsed, now_ms())) {
        apply(&app, fx);
    }
    Ok(())
}

/// The active streaming now-playing, or `null`. For the top bar at boot.
#[tauri::command]
#[must_use]
pub fn streaming_media_current() -> Option<NowPlaying> {
    with_hub(|h| h.current()).flatten()
}

/// Which webview drives `service_id`: the one that reported (active first),
/// else the mounted surface, else the app window.
fn control_label(app: &AppHandle, service: &StreamingApp) -> Option<String> {
    if let Some(l) = with_hub(|h| h.label_for_service(service.id)).flatten() {
        if app.get_webview(&l).is_some() {
            return Some(l);
        }
    }
    [label_for(&service.mount_tab_id()), service.window_label()]
        .into_iter()
        .find(|l| app.get_webview(l).is_some())
}

/// Drive a streaming surface. Astral's frontend only.
///
/// Wire: `invoke('streaming_media_control', { serviceId, action, value? })`,
/// `action` one of `toggle` `play` `pause` `next` `prev` `seek` `seekBy`;
/// `value` is seconds (absolute for `seek`, relative for `seekBy`).
///
/// # Errors
///
/// Unknown service, no open surface for it, or `seek`/`seekBy` without a
/// finite value.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn streaming_media_control(
    app: AppHandle,
    service_id: String,
    action: MediaAction,
    value: Option<f64>,
) -> Result<(), String> {
    let service = app_for(&service_id).ok_or_else(|| format!("unknown streaming service: {service_id}"))?;
    let js = control_js(action, value)?;
    let label = control_label(&app, service).ok_or_else(|| format!("{} is not open", service.name))?;
    let webview = app.get_webview(&label).ok_or_else(|| format!("{} is not open", service.name))?;
    webview.eval(&js).map_err(|e| format!("could not reach {}: {e}", service.name))
}

/// Astral's own player (music panel, Mini TV) reports its state, so media keys
/// and the OS widget follow whichever source played last. `playing: true`
/// pauses every audibly playing streaming surface. Send `present: false` when
/// it unloads.
///
/// Wire: `invoke('media_local_state', { state: { playing, title?, artist?,
/// artwork?, position?, duration?, present? } })`.
#[tauri::command]
#[allow(clippy::needless_pass_by_value)]
pub fn media_local_state(app: AppHandle, state: LocalMediaState) {
    if let Some(fx) = with_hub(|h| h.local(state)) {
        apply(&app, fx);
    }
}

/// Put a **mounted** service into mini mode at the popover rect (logical
/// pixels, main window content area) and return its tab id. Calling it again
/// while mini only moves the popover. If the panel was hidden, the popover is
/// still shown — mini is visible by definition.
///
/// Wire: `invoke('streaming_media_mini_enter', { serviceId, x, y, w, h })`.
///
/// # Errors
///
/// Unknown service, the service is not mounted (an app window cannot be a
/// popover), or the window system refused the move.
#[tauri::command]
// `async` so the move and the eval run off the IPC thread, like every other
// command that moves a child webview (`browser_tab_set_bounds`).
#[allow(clippy::needless_pass_by_value, clippy::unused_async)]
pub async fn streaming_media_mini_enter(
    app: AppHandle,
    service_id: String,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
) -> Result<String, String> {
    let service = app_for(&service_id).ok_or_else(|| format!("unknown streaming service: {service_id}"))?;
    let tab_id = service.mount_tab_id();
    let label = label_for(&tab_id);
    let webview = app
        .get_webview(&label)
        .ok_or_else(|| format!("{} is not mounted, so it cannot be shown as a popover", service.name))?;

    if !is_mini(&label) {
        // On Linux Tauri reports (0, 0) for a child webview; the bounds Astral
        // gave it are kept by `crate::linux_panels`.
        #[cfg(target_os = "linux")]
        let restore = crate::linux_panels::bounds(&label).map(|b| Restore {
            position: Position::Logical(LogicalPosition::new(b.x, b.y)),
            size: Size::Logical(LogicalSize::new(b.w, b.h)),
        });
        #[cfg(not(target_os = "linux"))]
        let restore = {
            let position = webview.position().map_err(|e| format!("could not read the surface position: {e}"))?;
            let size = webview.size().map_err(|e| format!("could not read the surface size: {e}"))?;
            Some(Restore { position: Position::Physical(position), size: Size::Physical(size) })
        };
        if let (Some(restore), Ok(mut map)) = (restore, minis().lock()) {
            map.insert(label.clone(), restore);
        }
    }
    webview
        .set_position(LogicalPosition::new(x, y))
        .map_err(|e| format!("could not move the {} popover: {e}", service.name))?;
    webview
        .set_size(LogicalSize::new(w.max(1.0), h.max(1.0)))
        .map_err(|e| format!("could not size the {} popover: {e}", service.name))?;
    // Raise above sibling webviews (another panel may overlap the popover
    // rect). On macOS `reparent` is `addSubview` on the same content view,
    // which AppKit treats as "move to front". Not measured to be free of a
    // playback hiccup; failure is logged and not fatal.
    //
    // On Linux `reparent` would pack the view back into the window's GtkBox,
    // undoing `crate::linux_panels`; there the panel's GdkWindow is raised.
    #[cfg(target_os = "linux")]
    {
        crate::linux_panels::set_bounds(&webview, x, y, w.max(1.0), h.max(1.0));
        crate::linux_panels::raise(&webview);
    }
    #[cfg(not(target_os = "linux"))]
    if let Some(main) = app.get_window(MAIN_WINDOW) {
        if let Err(e) = webview.reparent(&main) {
            tracing::warn!(label = %label, "could not raise the popover webview: {e}");
        }
    }
    webview
        .eval(mini_js(true))
        .map_err(|e| format!("could not reach the {} player: {e}", service.name))?;
    Ok(tab_id)
}

/// Leave mini mode: back to the bounds the panel last asked for (including
/// off-screen, if it was hidden or was hidden while mini), and the page back
/// to normal. A no-op if not in mini mode.
///
/// Wire: `invoke('streaming_media_mini_exit', { serviceId })`.
///
/// # Errors
///
/// Unknown service, or the window system refused the move.
#[tauri::command]
// `async` so the move and the eval run off the IPC thread, like every other
// command that moves a child webview (`browser_tab_set_bounds`).
#[allow(clippy::needless_pass_by_value, clippy::unused_async)]
pub async fn streaming_media_mini_exit(app: AppHandle, service_id: String) -> Result<(), String> {
    let service = app_for(&service_id).ok_or_else(|| format!("unknown streaming service: {service_id}"))?;
    let label = label_for(&service.mount_tab_id());
    let Some(restore) = drop_mini(&label) else {
        return Ok(());
    };
    let Some(webview) = app.get_webview(&label) else {
        return Ok(());
    };
    let _ = webview.eval(mini_js(false));
    webview
        .set_position(restore.position)
        .map_err(|e| format!("could not move the {} surface back: {e}", service.name))?;
    webview
        .set_size(restore.size)
        .map_err(|e| format!("could not size the {} surface back: {e}", service.name))?;
    #[cfg(target_os = "linux")]
    if let (Position::Logical(p), Size::Logical(s)) = (restore.position, restore.size) {
        crate::linux_panels::set_bounds(&webview, p.x, p.y, s.width, s.height);
    }
    Ok(())
}

// ── Tests ─────────────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn svc(id: &str) -> &'static StreamingApp {
        app_for(id).expect("known service")
    }

    fn state(playing: bool, muted: bool) -> MediaState {
        MediaState {
            title: "Ep".into(),
            artist: String::new(),
            artwork: None,
            playing,
            muted,
            position: Some(1.0),
            duration: Some(100.0),
            live: false,
            has_video: true,
        }
    }

    #[test]
    fn labels_derive_the_service_and_surface() {
        assert_eq!(
            surface_for_label("astral-tab-streaming-app-crunchyroll").map(|(a, k)| (a.id, k)),
            Some(("crunchyroll", SurfaceKind::Mounted))
        );
        assert_eq!(
            surface_for_label("astral-app-netflix").map(|(a, k)| (a.id, k)),
            Some(("netflix", SurfaceKind::Window))
        );
        for not in [
            "main",
            "pip",
            "astral-tab-panel-1",
            "astral-tab-streaming-app-",
            "astral-tab-streaming-app-evil",
            "astral-app-",
            "astral-app-crunchyroll-x",
            "xastral-app-netflix",
        ] {
            assert!(surface_for_label(not).is_none(), "{not} must not be a streaming surface");
        }
        // The label the mount actually builds round-trips.
        for app in super::super::streaming_app::STREAMING_APPS {
            assert_eq!(surface_for_label(&label_for(&app.mount_tab_id())).map(|(a, _)| a.id), Some(app.id));
            assert_eq!(surface_for_label(&app.window_label()).map(|(a, _)| a.id), Some(app.id));
        }
    }

    #[test]
    fn only_the_services_own_https_hosts_may_report() {
        let cr = svc("crunchyroll");
        assert!(page_is_on_service_host(cr, &Url::parse("https://www.crunchyroll.com/watch/x").unwrap()));
        assert!(page_is_on_service_host(cr, &Url::parse("https://static.crunchyroll.com/").unwrap()));
        assert!(!page_is_on_service_host(cr, &Url::parse("http://www.crunchyroll.com/").unwrap()));
        assert!(!page_is_on_service_host(cr, &Url::parse("https://accounts.google.com/").unwrap()));
        assert!(!page_is_on_service_host(cr, &Url::parse("https://notcrunchyroll.com/").unwrap()));
        assert!(!page_is_on_service_host(cr, &Url::parse("https://www.netflix.com/").unwrap()));
        let yt = svc("youtube");
        assert!(page_is_on_service_host(yt, &Url::parse("https://www.youtube.com/watch?v=x").unwrap()));
        assert!(!page_is_on_service_host(yt, &Url::parse("https://accounts.google.com/").unwrap()));
        assert!(!page_is_on_service_host(yt, &Url::parse("https://consent.google.com/").unwrap()));
        let atv = svc("apple-tv-plus");
        assert_eq!(reporting_hosts(atv)[0], "tv.apple.com");
        assert!(page_is_on_service_host(atv, &Url::parse("https://tv.apple.com/").unwrap()));
        assert!(!page_is_on_service_host(atv, &Url::parse("https://appleid.apple.com/").unwrap()));
        assert!(!page_is_on_service_host(atv, &Url::parse("https://www.apple.com/store").unwrap()));
        for app in super::super::streaming_app::STREAMING_APPS {
            assert!(!reporting_hosts(app).is_empty(), "{} has no reporting host", app.id);
            for sso in SHARED_SSO_HOSTS {
                for host in reporting_hosts(app) {
                    assert!(!under(sso, &host), "{}: {host} would let {sso} report", app.id);
                }
            }
        }
    }

    #[test]
    fn text_is_cleaned_and_bounded() {
        assert_eq!(clean_text("  a\u{0}b\n\n c\t ", 50), "ab c");
        assert_eq!(clean_text("evil\u{202E}txt.exe", 50), "eviltxt.exe");
        let long = "x".repeat(10_000);
        assert_eq!(clean_text(&long, TEXT_MAX_CHARS).chars().count(), TEXT_MAX_CHARS);
        let wide = "é".repeat(500);
        assert_eq!(clean_text(&wide, TEXT_MAX_CHARS).chars().count(), TEXT_MAX_CHARS);
    }

    #[test]
    fn artwork_must_be_public_https() {
        assert_eq!(
            clean_artwork("https://imgsrv.crunchyroll.com/a.jpg").as_deref(),
            Some("https://imgsrv.crunchyroll.com/a.jpg")
        );
        for bad in [
            "http://imgsrv.crunchyroll.com/a.jpg",
            "javascript:alert(1)",
            "data:image/png;base64,AAAA",
            "https://user:pw@example.com/a.jpg",
            "https://127.0.0.1/a.jpg",
            "https://[::1]/a.jpg",
            "https://localhost/a.jpg",
            "https://router.local/a.jpg",
            "https://intranet/a.jpg",
            "file:///etc/passwd",
            "",
        ] {
            assert_eq!(clean_artwork(bad), None, "{bad} must be refused");
        }
        let long = format!("https://example.com/{}", "a".repeat(ARTWORK_MAX_BYTES));
        assert_eq!(clean_artwork(&long), None);
    }

    #[test]
    fn titles_lose_the_brand_and_the_notification_count() {
        assert_eq!(tidy_title("Episode 7 - Crunchyroll", "Crunchyroll"), "Episode 7");
        assert_eq!(tidy_title("(3) Song name - YouTube", "YouTube"), "Song name");
        assert_eq!(tidy_title("Stranger Things | Netflix", "Netflix"), "Stranger Things");
        assert_eq!(tidy_title("Crunchyroll", "Crunchyroll"), "Crunchyroll");
        assert_eq!(tidy_title(" - YouTube", "YouTube"), "- YouTube");
        assert_eq!(tidy_title("(live) Talk", "Twitch"), "(live) Talk");
    }

    #[test]
    fn reports_are_parsed_and_clamped() {
        let cr = svc("crunchyroll");
        let r = parse_report(
            &json!({
                "has": true, "title": "Episode 7 - Crunchyroll", "artist": 42,
                "artwork": "http://insecure/x.png", "playing": true, "muted": "no",
                "position": 1e300, "duration": 1440.0, "live": false, "hasVideo": true,
                "serviceId": "netflix", "evil": {"nested": true}
            }),
            cr,
        )
        .unwrap();
        let Report::State(s) = r else { panic!("expected a state") };
        assert_eq!(s.title, "Episode 7");
        assert_eq!(s.artist, "");
        assert_eq!(s.artwork, None);
        assert!(s.playing);
        assert!(!s.muted, "a non-boolean is absent, not truthy");
        assert_eq!(s.duration, Some(1440.0));
        assert_eq!(s.position, Some(1440.0), "position is clamped to the duration");

        let Report::State(s) = parse_report(&json!({"has": true, "position": -5, "duration": null, "live": true}), cr).unwrap() else {
            panic!()
        };
        assert_eq!(s.position, Some(0.0));
        assert_eq!(s.duration, None);
        assert!(s.live);
        assert_eq!(s.title, "Crunchyroll", "an empty title falls back to the brand");

        let Report::State(s) = parse_report(&json!({"has": true, "position": 10.0, "duration": 1e12}), cr).unwrap() else {
            panic!()
        };
        assert_eq!(s.duration, Some(MAX_SECONDS));

        assert_eq!(parse_report(&json!({"has": false, "title": "x"}), cr).unwrap(), Report::Gone);
        assert_eq!(parse_report(&json!({}), cr).unwrap(), Report::Gone);
        assert!(parse_report(&json!("nope"), cr).is_err());
        assert!(parse_report(&json!([1, 2]), cr).is_err());
    }

    #[test]
    fn control_actions_map_to_fixed_js() {
        assert_eq!(
            control_js(MediaAction::Toggle, None).unwrap(),
            "(function(){var m=window.__astralMedia;if(m){m.toggle();}})();"
        );
        assert!(control_js(MediaAction::Play, Some(f64::NAN)).unwrap().contains("m.play();"));
        assert!(control_js(MediaAction::Pause, None).unwrap().contains("m.pause();"));
        assert!(control_js(MediaAction::Next, None).unwrap().contains("m.next();"));
        assert!(control_js(MediaAction::Prev, None).unwrap().contains("m.prev();"));
        assert!(control_js(MediaAction::Seek, Some(93.5)).unwrap().contains("m.seek(93.5);"));
        assert!(control_js(MediaAction::Seek, Some(-3.0)).unwrap().contains("m.seek(0);"));
        assert!(control_js(MediaAction::Seek, Some(1e30)).unwrap().contains(&format!("m.seek({MAX_SECONDS});")));
        assert!(control_js(MediaAction::SeekBy, Some(-10.0)).unwrap().contains("m.seekBy(-10);"));
        assert!(control_js(MediaAction::Seek, None).is_err());
        assert!(control_js(MediaAction::Seek, Some(f64::INFINITY)).is_err());
        assert!(control_js(MediaAction::SeekBy, Some(f64::NAN)).is_err());
        assert!(mini_js(true).contains("m.mini(true);"));
        assert!(mini_js(false).contains("m.mini(false);"));
        // Wire spellings.
        let parsed: MediaAction = serde_json::from_value(json!("seekBy")).unwrap();
        assert_eq!(parsed, MediaAction::SeekBy);
        assert!(serde_json::from_value::<MediaAction>(json!("eval")).is_err());
        assert!(serde_json::from_value::<MediaAction>(json!("seek_by")).is_err());
    }

    #[test]
    fn a_surface_that_starts_playing_becomes_active_and_pauses_the_others() {
        let mut hub = Hub::default();
        let a = "astral-tab-streaming-app-crunchyroll";
        let b = "astral-app-netflix";
        let fx = hub.report(a, svc("crunchyroll"), SurfaceKind::Mounted, Report::State(state(true, false)), 1_000);
        assert_eq!(fx.started.as_ref().map(|s| s.service_id), Some("crunchyroll"));
        assert_eq!(fx.started.as_ref().and_then(|s| s.tab_id.as_deref()), Some("streaming-app-crunchyroll"));
        assert!(fx.pause.is_empty());
        assert_eq!(fx.emit.as_ref().and_then(|n| n.as_ref()).map(|n| n.service_id), Some("crunchyroll"));
        assert_eq!(hub.active_label(), Some(a));

        let fx = hub.report(b, svc("netflix"), SurfaceKind::Window, Report::State(state(true, false)), 2_000);
        assert_eq!(fx.pause, vec![a.to_owned()]);
        assert_eq!(hub.active_label(), Some(b));
        let np = fx.emit.unwrap().unwrap();
        assert_eq!(np.tab_id, None);
        assert_eq!(np.surface, SurfaceKind::Window);
        assert_eq!(hub.key_target(), (KeyTarget::Streaming, Some(b.to_owned())));
    }

    #[test]
    fn a_muted_preview_does_not_steal_anything() {
        let mut hub = Hub::default();
        let a = "astral-tab-streaming-app-crunchyroll";
        let yt = "astral-tab-streaming-app-youtube";
        hub.report(a, svc("crunchyroll"), SurfaceKind::Mounted, Report::State(state(true, false)), 1_000);
        let fx = hub.report(yt, svc("youtube"), SurfaceKind::Mounted, Report::State(state(true, true)), 2_000);
        assert!(fx.pause.is_empty());
        assert!(fx.started.is_none());
        assert_eq!(hub.active_label(), Some(a));
    }

    #[test]
    fn closing_the_active_surface_falls_back_or_clears() {
        let mut hub = Hub::default();
        let a = "astral-tab-streaming-app-crunchyroll";
        let b = "astral-app-netflix";
        hub.report(a, svc("crunchyroll"), SurfaceKind::Mounted, Report::State(state(false, false)), 1_000);
        hub.report(b, svc("netflix"), SurfaceKind::Window, Report::State(state(true, false)), 2_000);
        let fx = hub.forget(b, 3_000);
        assert_eq!(fx.emit.unwrap().unwrap().service_id, "crunchyroll");
        let fx = hub.report(a, svc("crunchyroll"), SurfaceKind::Mounted, Report::Gone, 4_000);
        assert_eq!(fx.emit, Some(None), "null is emitted when nothing is left");
        assert_eq!(hub.current(), None);
        assert_eq!(hub.key_target(), (KeyTarget::None, None));
        assert_eq!(hub.forget("never-seen", 5_000), Effects::default());
    }

    #[test]
    fn reports_and_position_only_emits_are_rate_limited() {
        let mut hub = Hub::default();
        let a = "astral-tab-streaming-app-crunchyroll";
        let s = |p: f64| Report::State(MediaState { position: Some(p), ..state(true, false) });
        assert!(hub.report(a, svc("crunchyroll"), SurfaceKind::Mounted, s(1.0), 1_000).emit.is_some());
        // Too soon: dropped outright.
        assert_eq!(hub.report(a, svc("crunchyroll"), SurfaceKind::Mounted, s(2.0), 1_050), Effects::default());
        // Accepted, but only the playhead moved and less than a second passed.
        assert!(hub.report(a, svc("crunchyroll"), SurfaceKind::Mounted, s(2.0), 1_500).emit.is_none());
        assert!(hub.report(a, svc("crunchyroll"), SurfaceKind::Mounted, s(3.0), 2_100).emit.is_some());
        // A real change goes out immediately.
        let paused = Report::State(MediaState { position: Some(3.1), ..state(false, false) });
        assert!(hub.report(a, svc("crunchyroll"), SurfaceKind::Mounted, paused, 2_250).emit.is_some());
    }

    #[test]
    fn media_keys_follow_whichever_source_played_last() {
        let mut hub = Hub::default();
        let a = "astral-tab-streaming-app-crunchyroll";
        hub.report(a, svc("crunchyroll"), SurfaceKind::Mounted, Report::State(state(true, false)), 1_000);
        assert_eq!(hub.key_target().0, KeyTarget::Streaming);

        let fx = hub.local(LocalMediaState { playing: true, title: Some("Song".into()), present: true, ..Default::default() });
        assert_eq!(fx.pause, vec![a.to_owned()], "the in-app player starting pauses the streaming surface");
        assert_eq!(hub.key_target(), (KeyTarget::Local, None));
        assert_eq!(hub.os_info().map(|i| i.title), Some("Song".to_owned()));

        // Streaming starts again (after it was paused): it takes the keys back.
        hub.report(a, svc("crunchyroll"), SurfaceKind::Mounted, Report::State(state(false, false)), 2_000);
        hub.report(a, svc("crunchyroll"), SurfaceKind::Mounted, Report::State(state(true, false)), 3_000);
        assert_eq!(hub.key_target().0, KeyTarget::Streaming);

        // The in-app player unloading never takes the keys from streaming.
        hub.local(LocalMediaState { present: false, ..Default::default() });
        assert_eq!(hub.key_target().0, KeyTarget::Streaming);
    }

    #[test]
    fn local_state_is_cleaned() {
        let mut hub = Hub::default();
        hub.local(LocalMediaState {
            playing: true,
            title: Some("a\u{202E}b".into()),
            artist: None,
            artwork: Some("http://x.example/a.png".into()),
            position: Some(f64::NAN),
            duration: Some(1e20),
            present: true,
        });
        let info = hub.os_info().unwrap();
        assert_eq!(info.title, "ab");
        assert_eq!(info.artwork, None);
        assert_eq!(info.position, None);
        assert_eq!(info.duration, Some(MAX_SECONDS));
        let parsed: LocalMediaState = serde_json::from_value(json!({"playing": true})).unwrap();
        assert!(parsed.present, "present defaults to true");
    }

    #[test]
    fn mini_defers_tab_moves_and_records_the_restore_target() {
        let label = "astral-tab-streaming-app-test-mini";
        assert!(!defer_if_mini(label, Intent::Hide { x: -1.0, y: -1.0 }));
        minis().lock().unwrap().insert(
            label.to_owned(),
            Restore { position: Position::Logical(LogicalPosition::new(0.0, 48.0)), size: Size::Logical(LogicalSize::new(900.0, 600.0)) },
        );
        assert!(defer_if_mini(label, Intent::Bounds { x: 10.0, y: 20.0, w: 0.0, h: 300.0 }));
        assert!(defer_if_mini(label, Intent::Hide { x: -100_000.0, y: -100_000.0 }));
        let r = drop_mini(label).unwrap();
        match (r.position, r.size) {
            (Position::Logical(p), Size::Logical(s)) => {
                assert!((p.x + 100_000.0).abs() < f64::EPSILON);
                assert!((s.width - 1.0).abs() < f64::EPSILON, "size floor is one logical pixel");
                assert!((s.height - 300.0).abs() < f64::EPSILON);
            }
            other => panic!("unexpected restore {other:?}"),
        }
        assert!(!is_mini(label));
    }

    #[test]
    fn the_probe_exposes_exactly_the_controls_rust_calls() {
        for call in ["toggle:", "play:", "pause:", "next:", "prev:", "seek:", "seekBy:", "mini:"] {
            assert!(PROBE_JS.contains(call), "the probe must expose {call}");
        }
        assert!(PROBE_JS.contains("'streaming_media_report'"));
        assert!(PROBE_JS.contains("enumerable: false") && PROBE_JS.contains("writable: false"));
    }
}
