//! Picture-in-Picture: a second always-on-top window that outlives a minimise of
//! the main one, and the referee that keeps exactly one surface playing.
//!
//! ## Why a second window and not a web API
//!
//! The Document Picture-in-Picture API (`documentPictureInPicture.requestWindow`)
//! would do this in ten lines, and does not exist here: Chrome and Edge have it
//! from 116 and Firefox from 151, WebKit has it in no shipping version, and Tauri
//! renders through WKWebView on macOS and iOS. Video-element PiP
//! (`requestPictureInPicture` / `webkitSetPresentationMode`) lifts a bare
//! `<video>` with the system's own chrome, which is no use for a provider iframe
//! and gives us no controls of our own. A second Tauri window is the only
//! mechanism that exists on all five targets and still lets us draw the player.
//!
//! ## Why Rust is the referee and not the two webviews
//!
//! A second window is a second webview, which means a second `<video>` element.
//! Nothing stops both from decoding audio at once, and two webviews cannot be
//! trusted to agree between themselves: each one's idea of "the other one
//! stopped" is a message it cannot verify, and a webview that has crashed
//! answers nothing while still looking alive from the outside. So ownership is a
//! single value here, transitions go through commands, and the losing surface
//! gets torn down before the winner is allowed to start.
//!
//! The two failures this is built to make impossible are *double audio* (both
//! surfaces playing) and *dead silence* (Rust still believes a window that no
//! longer exists owns playback, so the Mini TV refuses to play and the user has
//! no way to argue). The second is the nastier one, because it survives until
//! the app restarts. Every route out of the PiP window — the close button, the
//! window manager, a renderer crash, quitting Astral — has to put ownership back
//! in the main window, and `Referee::surface_gone` is the one place that happens.
//!
//! ## Liveness without a heartbeat
//!
//! Two mechanisms cover the two ways a PiP window stops answering:
//!
//! * **Gone.** The window is destroyed, by any route. Tauri's
//!   `WindowEvent::Destroyed` fires, `surface_gone(Pip)` runs, and the main
//!   window is told it owns playback again. A claim arriving later also checks
//!   whether the window still exists, so the grant does not depend on the event
//!   having been delivered first.
//! * **Hung.** The window exists but its renderer is wedged, so the yield it was
//!   asked for never comes back. A second claim after `YIELD_TIMEOUT` is granted
//!   anyway and the PiP window is force-closed. This is why a claim is cheap to
//!   repeat and why the frontend re-claims on timeout rather than waiting
//!   forever.
//!
//! A heartbeat would be a third mechanism covering nothing the first two miss,
//! and one more thing to get wrong.
//!
//! ## The handoff snapshot is pulled, not pushed
//!
//! The playhead, volume, quality and subtitle selection cross as an opaque JSON
//! blob whose shape is owned by `apps/desktop/src/lib/playback-handoff.ts`. Rust
//! holds it and the PiP window *asks* for it on boot (`pip_handoff_take`) rather
//! than being sent it in an event. An event emitted right after
//! `WebviewWindowBuilder::build` returns is a race the new webview loses almost
//! every time — it has not run its first line of JavaScript, let alone
//! registered a listener. Keeping the blob opaque also means the snapshot schema
//! lives in exactly one language.

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Emitter, EventTarget, LogicalPosition, LogicalSize, Manager, WebviewUrl,
    WebviewWindow, WebviewWindowBuilder, WindowEvent,
};

/// The PiP window's Tauri label. Also the filename-free identity used in events.
pub const PIP_LABEL: &str = "pip";
const MAIN_LABEL: &str = "main";

/// The page the PiP webview loads. A separate Vite entry, not a route of the
/// main app: the PiP window must not boot the chat shell, the canvas, the agent
/// or the UADP registry just to show a 320-pixel player.
const PIP_ENTRY: &str = "pip.html";

/// How long a surface gets to confirm it has stopped playing before the claimant
/// is allowed to start anyway.
///
/// Tearing down a player is a `pause()`, a `removeAttribute('src')` and a
/// `load()` — microseconds of work plus one trip through the event loop. 1.5 s is
/// not a budget, it is a verdict: a webview that has not answered in that long
/// is wedged or dead, and the alternative to overriding it is leaving the user
/// with a window that will not play and no way to say so.
const YIELD_TIMEOUT_MS: u64 = 1_500;

/// Smallest PiP window worth drawing. Below roughly this, our own controls stop
/// being hittable and the thing is a thumbnail, not a player.
const MIN_WIDTH: f64 = 240.0;
const MIN_HEIGHT: f64 = 135.0;
const DEFAULT_WIDTH: f64 = 480.0;
/// 16:9 for the default, which is what almost every provider hands us. The real
/// ratio replaces it as soon as the player knows it (`pip_set_aspect`).
const DEFAULT_ASPECT: f64 = 16.0 / 9.0;

// ── Surfaces and ownership ───────────────────────────────────────────────────

/// A thing that can play. There are exactly two, and that is not an accident:
/// the whole design rests on there being one main window and at most one PiP.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Hash)]
#[serde(rename_all = "snake_case")]
pub enum Surface {
    Main,
    Pip,
}

impl Surface {
    /// The other one. Total, because there are only two.
    const fn peer(self) -> Self {
        match self {
            Self::Main => Self::Pip,
            Self::Pip => Self::Main,
        }
    }

    const fn label(self) -> &'static str {
        match self {
            Self::Main => MAIN_LABEL,
            Self::Pip => PIP_LABEL,
        }
    }
}

/// Who may play right now. `None` is a real state, not a missing value: nothing
/// playing is the state the app boots in and returns to when a video ends.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum PlaybackOwner {
    #[default]
    None,
    Main,
    Pip,
}

impl PlaybackOwner {
    const fn surface(self) -> Option<Surface> {
        match self {
            Self::None => None,
            Self::Main => Some(Surface::Main),
            Self::Pip => Some(Surface::Pip),
        }
    }

    const fn of(surface: Surface) -> Self {
        match surface {
            Surface::Main => Self::Main,
            Surface::Pip => Self::Pip,
        }
    }
}

/// What a claimant is told.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case", tag = "status")]
pub enum Claim {
    /// Start playing. Ownership is already recorded.
    Granted,
    /// Do not play yet. The holder has been asked to stop; wait for
    /// `playback:granted`, and if it does not arrive, claim again — the second
    /// claim is what triggers the timeout override.
    AwaitingYield { from: Surface, generation: u64 },
}

/// A claim's full result: what to tell the claimant, and who has to stop.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ClaimOutcome {
    pub claim: Claim,
    /// The surface that must stop playing, if any. Set whether or not it is
    /// being given the chance to confirm.
    pub tear_down: Option<Surface>,
    /// The holder was overridden without confirming, because it was out of time.
    /// The command layer closes a PiP window that reaches this state: a renderer
    /// that cannot answer a yield cannot be relied on to have stopped its audio.
    pub forced: bool,
}

/// The result of a surface reporting that it has stopped.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Yielded {
    /// Ownership moved. This surface is now allowed to play.
    Transferred(Surface),
    /// Nothing was waiting on this, or it answered a question we have since
    /// stopped asking. Dropped rather than guessed at — acting on a stale yield
    /// is how a surface that legitimately re-claimed gets silenced.
    Ignored,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Pending {
    from: Surface,
    to: Surface,
    generation: u64,
    asked_at_ms: u64,
}

/// The canonical playback-owner state machine. Pure, with time passed in, so
/// every path below — including the ones that only happen when a window dies —
/// is reachable from a test.
#[derive(Debug, Default)]
pub struct Referee {
    owner: PlaybackOwner,
    pending: Option<Pending>,
    next_generation: u64,
}

impl Referee {
    pub const fn owner(&self) -> PlaybackOwner {
        self.owner
    }

    /// Ask to play.
    ///
    /// `peer_alive` is whether the *other* surface's window still exists. A
    /// claim against a surface that is gone is granted immediately: waiting for
    /// a yield from a destroyed window is exactly the dead-silence failure.
    pub fn claim(&mut self, who: Surface, now_ms: u64, peer_alive: bool) -> ClaimOutcome {
        // Already ours. Idempotent on purpose — the frontend re-claims on
        // timeout and on every new video, and must not be made to queue behind
        // itself.
        if self.owner == PlaybackOwner::of(who) {
            if self.pending.is_some_and(|p| p.to == who) {
                self.pending = None;
            }
            return ClaimOutcome { claim: Claim::Granted, tear_down: None, forced: false };
        }

        let Some(holder) = self.owner.surface() else {
            // Nobody is playing. Nothing to tear down, nothing to wait for.
            self.owner = PlaybackOwner::of(who);
            self.pending = None;
            return ClaimOutcome { claim: Claim::Granted, tear_down: None, forced: false };
        };

        if !peer_alive {
            // The holder's window is gone and never told us. Take it.
            self.owner = PlaybackOwner::of(who);
            self.pending = None;
            return ClaimOutcome { claim: Claim::Granted, tear_down: None, forced: false };
        }

        match self.pending {
            // The holder is out of time. Grant, and let the caller close it.
            Some(p)
                if p.from == holder
                    && p.to == who
                    && now_ms.saturating_sub(p.asked_at_ms) >= YIELD_TIMEOUT_MS =>
            {
                self.owner = PlaybackOwner::of(who);
                self.pending = None;
                ClaimOutcome {
                    claim: Claim::Granted,
                    tear_down: Some(holder),
                    forced: true,
                }
            }
            // Same request, still in time. Return the same generation rather
            // than minting a new one, or a slow-but-honest yield would always
            // answer a question that had already been replaced.
            Some(p) if p.from == holder && p.to == who => ClaimOutcome {
                claim: Claim::AwaitingYield { from: holder, generation: p.generation },
                tear_down: Some(holder),
                forced: false,
            },
            _ => {
                let generation = self.next_generation;
                self.next_generation += 1;
                self.pending =
                    Some(Pending { from: holder, to: who, generation, asked_at_ms: now_ms });
                ClaimOutcome {
                    claim: Claim::AwaitingYield { from: holder, generation },
                    tear_down: Some(holder),
                    forced: false,
                }
            }
        }
    }

    /// A surface reports that it has stopped playing, answering a specific ask.
    pub fn yielded(&mut self, who: Surface, generation: u64) -> Yielded {
        match self.pending {
            Some(p) if p.from == who && p.generation == generation => {
                self.owner = PlaybackOwner::of(p.to);
                self.pending = None;
                Yielded::Transferred(p.to)
            }
            _ => Yielded::Ignored,
        }
    }

    /// A surface stopped playing of its own accord — the video ended, the user
    /// pressed stop. Nobody owns playback afterwards.
    pub fn release(&mut self, who: Surface) {
        if self.owner == PlaybackOwner::of(who) {
            self.owner = PlaybackOwner::None;
        }
        // It no longer wants what it was queuing for.
        if self.pending.is_some_and(|p| p.to == who) {
            self.pending = None;
        }
    }

    /// A surface's window is gone — closed, crashed, or taken away by the window
    /// manager. Returns the surface that should be told it now owns playback.
    ///
    /// This is the method that makes dead silence unrepresentable. The PiP window
    /// disappearing hands playback back to the main window unconditionally,
    /// because the main window is the surface the user still has.
    pub fn surface_gone(&mut self, who: Surface) -> Option<Surface> {
        let mut promoted = None;

        match self.pending {
            // A yield owed *by* the departed surface will never arrive. Complete
            // the transfer: someone is waiting on it, and that someone is still
            // here.
            Some(p) if p.from == who => {
                self.owner = PlaybackOwner::of(p.to);
                self.pending = None;
                promoted = Some(p.to);
            }
            // A yield owed *to* it is moot; it is not coming back to collect.
            Some(p) if p.to == who => self.pending = None,
            _ => {}
        }

        if self.owner == PlaybackOwner::of(who) {
            match who {
                Surface::Pip => {
                    self.owner = PlaybackOwner::Main;
                    promoted = Some(Surface::Main);
                }
                // The main window going away means Astral is quitting. Nothing
                // is promoted, because there is nothing left to promote to.
                Surface::Main => {
                    self.owner = PlaybackOwner::None;
                    promoted = None;
                }
            }
        }

        promoted
    }
}

// ── Window geometry, remembered across restarts ──────────────────────────────

/// Where the PiP window was last time, in logical pixels.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Geometry {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl Geometry {
    /// Reject a remembered position that would put the window somewhere the user
    /// cannot reach.
    ///
    /// A monitor that was present when the position was saved may be gone now,
    /// and a borderless always-on-top window parked at `x = 3000` on a since
    /// unplugged display is a window with no close button the user can click.
    /// `work_area` is the union of the available monitors.
    fn clamped_to(mut self, work_area: Geometry) -> Self {
        self.width = self.width.max(MIN_WIDTH).min(work_area.width);
        self.height = self.height.max(MIN_HEIGHT).min(work_area.height);
        // Keep the whole window inside the area. Not just a corner of it: a
        // visible sliver is not "visibly closable".
        let max_x = work_area.x + work_area.width - self.width;
        let max_y = work_area.y + work_area.height - self.height;
        self.x = self.x.clamp(work_area.x.min(max_x), max_x.max(work_area.x));
        self.y = self.y.clamp(work_area.y.min(max_y), max_y.max(work_area.y));
        self
    }

    fn is_finite(self) -> bool {
        self.x.is_finite()
            && self.y.is_finite()
            && self.width.is_finite()
            && self.height.is_finite()
            && self.width > 0.0
            && self.height > 0.0
    }
}

fn geometry_path() -> Option<std::path::PathBuf> {
    let dir = dirs::data_dir()?.join("astral");
    std::fs::create_dir_all(&dir).ok()?;
    Some(dir.join("pip-window.json"))
}

fn load_geometry() -> Option<Geometry> {
    let raw = std::fs::read_to_string(geometry_path()?).ok()?;
    let geometry: Geometry = serde_json::from_str(&raw).ok()?;
    geometry.is_finite().then_some(geometry)
}

fn save_geometry(geometry: Geometry) {
    // A window position is not worth a user-visible error. If it cannot be
    // written the window opens at the default next time, which is survivable.
    if let Some(path) = geometry_path() {
        if let Ok(json) = serde_json::to_string(&geometry) {
            if let Err(e) = std::fs::write(&path, json) {
                tracing::debug!(error = %e, "could not remember the PiP window's position");
            }
        }
    }
}

/// The union of every monitor Tauri can see, in logical pixels.
fn work_area(window: &WebviewWindow) -> Option<Geometry> {
    let monitors = window.available_monitors().ok()?;
    let mut bounds: Option<Geometry> = None;
    for monitor in monitors {
        let scale = monitor.scale_factor();
        let position = monitor.position().to_logical::<f64>(scale);
        let size = monitor.size().to_logical::<f64>(scale);
        let this = Geometry {
            x: position.x,
            y: position.y,
            width: size.width,
            height: size.height,
        };
        bounds = Some(match bounds {
            None => this,
            Some(acc) => {
                let min_x = acc.x.min(this.x);
                let min_y = acc.y.min(this.y);
                let max_x = (acc.x + acc.width).max(this.x + this.width);
                let max_y = (acc.y + acc.height).max(this.y + this.height);
                Geometry { x: min_x, y: min_y, width: max_x - min_x, height: max_y - min_y }
            }
        });
    }
    bounds
}

// ── Shared state ─────────────────────────────────────────────────────────────

/// Everything the PiP feature keeps between commands.
#[derive(Default)]
pub struct PipState {
    referee: Mutex<Referee>,
    /// The handoff blob in flight, opaque to Rust. See the module doc for why it
    /// is pulled rather than pushed.
    handoff: Mutex<Option<serde_json::Value>>,
    /// Width ÷ height the window is held to. Stored as a bit pattern because
    /// `f64` has no atomic and this is read from a window-event callback that
    /// cannot wait on a mutex held by a command.
    aspect_bits: AtomicU64,
    /// Set while we are correcting the size ourselves, so our own `set_size`
    /// does not look like a user resize and start a feedback loop.
    correcting: AtomicBool,
    /// Bumped on every resize; a debounced correction only acts if it is still
    /// the newest one.
    resize_generation: AtomicU64,
}

impl PipState {
    pub fn new() -> Self {
        Self {
            aspect_bits: AtomicU64::new(DEFAULT_ASPECT.to_bits()),
            ..Self::default()
        }
    }

    fn aspect(&self) -> f64 {
        let aspect = f64::from_bits(self.aspect_bits.load(Ordering::Relaxed));
        if aspect.is_finite() && aspect > 0.1 && aspect < 10.0 {
            aspect
        } else {
            DEFAULT_ASPECT
        }
    }
}

/// Is the surface's window currently present?
///
/// `get_window`, not `get_webview_window`: the main window stops being a
/// "webview window" for Tauri as soon as a browser panel's webview is its
/// child, and the main surface then read as gone.
fn surface_alive(app: &AppHandle, surface: Surface) -> bool {
    app.get_window(surface.label()).is_some()
}

fn now_ms() -> u64 {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
}

fn emit_to_surface<P: Serialize + Clone>(app: &AppHandle, surface: Surface, event: &str, payload: P) {
    if let Err(e) = app.emit_to(EventTarget::webview(surface.label()), event, payload) {
        tracing::debug!(error = %e, surface = ?surface, event, "playback event not delivered");
    }
}

#[derive(Serialize, Clone)]
struct YieldRequest {
    to: Surface,
    generation: u64,
}

#[derive(Serialize, Clone)]
struct GrantNotice {
    owner: PlaybackOwner,
}

/// Apply a claim's side effects: ask the loser to stop, or tell the winner to go.
fn apply_claim(app: &AppHandle, outcome: ClaimOutcome, who: Surface) {
    match outcome.claim {
        Claim::Granted => {
            if outcome.forced {
                if let Some(loser) = outcome.tear_down {
                    tracing::warn!(
                        surface = ?loser,
                        "playback taken without a yield: the holder did not answer in time"
                    );
                    // A renderer that cannot answer cannot be trusted to have
                    // silenced itself. Closing the window is the only teardown
                    // that does not depend on it cooperating.
                    if loser == Surface::Pip {
                        close_pip_window(app);
                    }
                }
            }
            emit_to_surface(app, who, "playback:granted", GrantNotice { owner: PlaybackOwner::of(who) });
        }
        Claim::AwaitingYield { from, generation } => {
            emit_to_surface(app, from, "playback:yield", YieldRequest { to: who, generation });
        }
    }
}

fn close_pip_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(PIP_LABEL) {
        if let Err(e) = window.close() {
            tracing::warn!(error = %e, "could not close the PiP window");
        }
    }
}

// ── Platform specifics ───────────────────────────────────────────────────────

/// Raise the PiP window above the things a plain always-on-top window is not
/// above, on the platforms where that is a separate question.
///
/// ## macOS
///
/// `always_on_top` sets `NSFloatingWindowLevel` (3), which floats over ordinary
/// windows and *not* over another application's fullscreen space — window level
/// and fullscreen behaviour are two different properties in AppKit. Joining all
/// Spaces needs `NSWindowCollectionBehaviorCanJoinAllSpaces`, which Tauri's
/// `visible_on_all_workspaces` sets, and appearing over a fullscreen app
/// additionally needs `NSWindowCollectionBehaviorFullScreenAuxiliary`, which
/// nothing in Tauri sets. So the behaviour is reached here, through the window's
/// `NSWindow` pointer.
///
/// `objc2` and `objc2-app-kit` are already compiled into this binary by `tao`
/// and `wry`, so this costs no build time and no new supply chain — which is the
/// reason it is justified at all. Messages are sent by selector rather than
/// through `objc2-app-kit`'s typed `NSWindow` so that no feature flags have to be
/// turned on for a crate the window system is already using.
///
/// What this does **not** do is make the window non-activating. See the comment
/// on `MACOS_NON_ACTIVATING_NOTE`.
#[cfg(target_os = "macos")]
fn raise_above_fullscreen(window: &WebviewWindow) {
    use objc2::runtime::AnyObject;

    // AppKit constants, spelled out rather than imported so this needs no
    // feature flags on objc2-app-kit.
    /// `NSWindowCollectionBehaviorCanJoinAllSpaces`
    const CAN_JOIN_ALL_SPACES: usize = 1 << 0;
    /// `NSWindowCollectionBehaviorFullScreenAuxiliary` — the one that lets a
    /// window appear over another app's fullscreen space.
    const FULL_SCREEN_AUXILIARY: usize = 1 << 8;
    /// `NSStatusWindowLevel`. Above `NSFloatingWindowLevel` (3), below the menu
    /// bar's own panels. The system's own PiP sits at a comparable level.
    const STATUS_WINDOW_LEVEL: isize = 25;

    let Ok(ptr) = window.ns_window() else {
        tracing::debug!("no NSWindow for the PiP window; leaving its level alone");
        return;
    };
    if ptr.is_null() {
        return;
    }

    // SAFETY: `ns_window()` returns the `NSWindow` this `WebviewWindow` is
    // backed by, non-null and owned by AppKit for as long as the window exists —
    // and this runs synchronously inside `pip_open`, with the window alive and
    // held by `app`. Both selectors are declared on `NSWindow`:
    // `collectionBehavior` returns `NSWindowCollectionBehavior`, a typedef of
    // `NSUInteger` (`usize`), and `setLevel:` takes `NSWindowLevel`, a typedef
    // of `NSInteger` (`isize`), so both signatures are honoured exactly.
    // Tauri's macOS windows are created on the main thread and `pip_open` is
    // invoked on it, so these are main-thread-only AppKit calls made on the main
    // thread.
    unsafe {
        let ns: &AnyObject = &*ptr.cast::<AnyObject>();
        let behavior: usize = objc2::msg_send![ns, collectionBehavior];
        let _: () = objc2::msg_send![
            ns,
            setCollectionBehavior: behavior | CAN_JOIN_ALL_SPACES | FULL_SCREEN_AUXILIARY
        ];
        let _: () = objc2::msg_send![ns, setLevel: STATUS_WINDOW_LEVEL];
    }
    tracing::info!("PiP window raised to NSStatusWindowLevel with FullScreenAuxiliary");
}

#[cfg(not(target_os = "macos"))]
fn raise_above_fullscreen(_window: &WebviewWindow) {}

/// Why the PiP window still steals focus on macOS.
///
/// A window that does not take focus from the app the user is actually typing in
/// is an `NSPanel` with `NSWindowStyleMaskNonactivatingPanel`. The style mask bit
/// is only honoured by `NSPanel`; on a plain `NSWindow` it does nothing, and an
/// existing `NSWindow` cannot be promoted to an `NSPanel` — the class is fixed at
/// allocation and `tao` allocates an `NSWindow` subclass.
///
/// The reachable alternative is to build a class pair at runtime inheriting from
/// `tao`'s window class, override `canBecomeKeyWindow` to return `NO`, and
/// `object_setClass` only the PiP window. That is real Objective-C runtime
/// surgery for one window, and `canBecomeKeyWindow == NO` on a non-panel window
/// also means the window receives no keyboard events at all — no space to pause,
/// no arrow keys to seek, no escape to close. It is left undone deliberately, and
/// not because it was believed impossible.
#[allow(dead_code)]
const MACOS_NON_ACTIVATING_NOTE: () = ();

// ── Commands ─────────────────────────────────────────────────────────────────

/// Open the PiP window, carrying a handoff snapshot for it to resume from.
///
/// Idempotent: if the window already exists it is focused and the snapshot is
/// replaced, because "pop out" pressed twice should not mean two windows.
///
/// ## Why the window is built on the main thread and not here
///
/// An `async` Tauri command does not run on the main thread — it runs on the
/// async runtime's worker pool. Building a window from there on macOS does not
/// fail, it **hangs**: `build()` never returns and the command never resolves.
/// Observed directly while developing this module, with a harness that opened
/// the window from a `tauri::async_runtime::spawn`: the process stayed alive,
/// the main window worked, no error was logged, and neither the success nor the
/// failure branch after `build()` was ever reached. A feature that is wired,
/// compiles, passes its tests and silently never appears is precisely the
/// failure this codebase keeps producing, and an `async fn` is all it takes.
///
/// So the builder runs inside `run_on_main_thread` and the result comes back
/// over a channel. The command stays `async` — it is awaited by the frontend
/// and must not block the IPC thread while AppKit does its work.
#[tauri::command]
pub async fn pip_open(
    app: AppHandle,
    state: tauri::State<'_, PipState>,
    snapshot: Option<serde_json::Value>,
) -> Result<(), String> {
    *state.handoff.lock().map_err(|_| "pip state poisoned")? = snapshot;

    if let Some(existing) = app.get_webview_window(PIP_LABEL) {
        // `show`/`set_focus` are proxied to the event loop by Tauri itself, so
        // they are safe from here.
        existing.show().map_err(|e| format!("could not show the PiP window: {e}"))?;
        existing.set_focus().ok();
        return Ok(());
    }

    let aspect = state.aspect();

    let (tx, rx) = tokio::sync::oneshot::channel::<Result<(), String>>();
    let app_for_main = app.clone();
    app.run_on_main_thread(move || {
        // Nothing in here may panic across the FFI boundary, and nothing in
        // here may block: this is AppKit's thread.
        let _ = tx.send(build_pip_window(&app_for_main, aspect));
    })
    .map_err(|e| format!("could not reach the main thread to open the PiP window: {e}"))?;

    rx.await
        .map_err(|_| "the main thread dropped the PiP window request".to_string())?
}

/// Build the PiP window. **Main thread only** — see `pip_open`.
fn build_pip_window(app: &AppHandle, aspect: f64) -> Result<(), String> {
    let remembered = load_geometry();
    let width = remembered.map_or(DEFAULT_WIDTH, |g| g.width);
    let height = remembered.map_or(DEFAULT_WIDTH / aspect, |g| g.height);

    let mut builder = WebviewWindowBuilder::new(app, PIP_LABEL, WebviewUrl::App(PIP_ENTRY.into()))
        .title("Astral Mini TV")
        .inner_size(width, height)
        .min_inner_size(MIN_WIDTH, MIN_HEIGHT)
        .resizable(true)
        .decorations(false)
        .always_on_top(true)
        // The point of the feature: the PiP window follows the user to whatever
        // Space or virtual desktop they move to, instead of pinning them to the
        // one Astral happens to be on.
        .visible_on_all_workspaces(true)
        // Nothing is dropped onto a video player, and the webview's own drag
        // drop handler otherwise swallows drops meant for the window behind
        // this one. The same decision as `dragDropEnabled: false` on the main
        // window in tauri.conf.json; `disable_drag_drop_handler` is the
        // cross-platform spelling of it (`drag_and_drop` is Windows-only).
        .disable_drag_drop_handler()
        .shadow(true);

    if let Some(g) = remembered {
        builder = builder.position(g.x, g.y);
    } else {
        builder = builder.center();
    }

    // A taskbar/dock entry for a floating overlay is noise, and on Windows it
    // also means the window can be minimised out from under the user by a
    // taskbar click. Not supported on macOS, where a borderless window has no
    // Dock entry of its own anyway.
    #[cfg(not(target_os = "macos"))]
    {
        builder = builder.skip_taskbar(true);
    }

    let window = builder
        .build()
        .map_err(|e| format!("could not open the Picture-in-Picture window: {e}"))?;

    raise_above_fullscreen(&window);

    // Re-assert the position after build. A `position()` given to the builder is
    // applied before the window knows its own frame on some platforms, and a
    // remembered position for a monitor that has since been unplugged has to be
    // pulled back into view regardless.
    if let Some(g) = remembered {
        let area = work_area(&window).unwrap_or(Geometry {
            x: 0.0,
            y: 0.0,
            width: 1920.0,
            height: 1080.0,
        });
        let safe = g.clamped_to(area);
        if (safe.x - g.x).abs() > 0.5 || (safe.y - g.y).abs() > 0.5 {
            tracing::info!(
                from = ?(g.x, g.y), to = ?(safe.x, safe.y),
                "remembered PiP position was off-screen; pulled back in"
            );
        }
        window.set_position(LogicalPosition::new(safe.x, safe.y)).ok();
        window.set_size(LogicalSize::new(safe.width, safe.height)).ok();
    }

    wire_pip_events(app, &window);

    tracing::info!(width, height, "PiP window opened");
    Ok(())
}

/// Close the PiP window. Ownership returning to the main window is handled by the
/// `Destroyed` handler, so that it happens on *every* route out, not just this one.
#[tauri::command]
pub async fn pip_close(app: AppHandle) -> Result<(), String> {
    close_pip_window(&app);
    Ok(())
}

#[tauri::command]
pub fn pip_is_open(app: AppHandle) -> bool {
    app.get_webview_window(PIP_LABEL).is_some()
}

/// Take the handoff snapshot, if there is one. Called by whichever window is
/// booting into a handoff; consuming it means a reload does not resume from a
/// stale playhead.
#[tauri::command]
pub fn pip_handoff_take(
    state: tauri::State<'_, PipState>,
) -> Result<Option<serde_json::Value>, String> {
    Ok(state.handoff.lock().map_err(|_| "pip state poisoned")?.take())
}

/// Leave a handoff snapshot behind — the PiP window does this as it closes, so
/// the main window picks the video up where the user left it.
#[tauri::command]
pub fn pip_handoff_put(
    state: tauri::State<'_, PipState>,
    snapshot: serde_json::Value,
) -> Result<(), String> {
    *state.handoff.lock().map_err(|_| "pip state poisoned")? = Some(snapshot);
    Ok(())
}

/// Hold the window to the video's real shape.
#[tauri::command]
pub async fn pip_set_aspect(
    app: AppHandle,
    state: tauri::State<'_, PipState>,
    ratio: f64,
) -> Result<(), String> {
    if !ratio.is_finite() || ratio <= 0.1 || ratio >= 10.0 {
        return Err(format!("not a usable aspect ratio: {ratio}"));
    }
    state.aspect_bits.store(ratio.to_bits(), Ordering::Relaxed);
    if let Some(window) = app.get_webview_window(PIP_LABEL) {
        correct_aspect(&window, ratio, &state);
    }
    Ok(())
}

#[tauri::command]
pub fn playback_owner(state: tauri::State<'_, PipState>) -> Result<PlaybackOwner, String> {
    Ok(state.referee.lock().map_err(|_| "pip state poisoned")?.owner())
}

/// Ask to play. See `Claim` for what the answer obliges the caller to do.
#[tauri::command]
pub async fn playback_claim(
    app: AppHandle,
    state: tauri::State<'_, PipState>,
    surface: Surface,
) -> Result<Claim, String> {
    let peer_alive = surface_alive(&app, surface.peer());
    let outcome = {
        let mut referee = state.referee.lock().map_err(|_| "pip state poisoned")?;
        referee.claim(surface, now_ms(), peer_alive)
    };
    tracing::info!(?surface, peer_alive, claim = ?outcome.claim, "playback claim");
    apply_claim(&app, outcome, surface);
    Ok(outcome.claim)
}

/// Report that this surface has stopped playing, answering a specific ask.
#[tauri::command]
pub async fn playback_yielded(
    app: AppHandle,
    state: tauri::State<'_, PipState>,
    surface: Surface,
    generation: u64,
) -> Result<(), String> {
    let result = {
        let mut referee = state.referee.lock().map_err(|_| "pip state poisoned")?;
        referee.yielded(surface, generation)
    };
    match result {
        Yielded::Transferred(to) => {
            tracing::info!(from = ?surface, ?to, "playback transferred");
            emit_to_surface(&app, to, "playback:granted", GrantNotice { owner: PlaybackOwner::of(to) });
        }
        Yielded::Ignored => {
            tracing::debug!(?surface, generation, "stale yield ignored");
        }
    }
    Ok(())
}

/// Report that this surface stopped playing on its own.
#[tauri::command]
pub async fn playback_release(
    state: tauri::State<'_, PipState>,
    surface: Surface,
) -> Result<(), String> {
    state.referee.lock().map_err(|_| "pip state poisoned")?.release(surface);
    Ok(())
}

// ── Window event wiring ──────────────────────────────────────────────────────

/// Hold the window to its aspect ratio, debounced.
///
/// Correcting inside the resize event itself fights the user's pointer: each
/// correction is itself a resize, which arrives as another event. So a resize
/// only schedules a correction, and the correction only runs if no further
/// resize has happened since — the window snaps when the drag settles rather
/// than stuttering during it.
fn schedule_aspect_correction(app: &AppHandle, state_owner: AppHandle) {
    let app = app.clone();
    let generation = {
        let Some(state) = state_owner.try_state::<PipState>() else {
            return;
        };
        state.resize_generation.fetch_add(1, Ordering::Relaxed) + 1
    };
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(120)).await;
        let Some(state) = app.try_state::<PipState>() else {
            return;
        };
        if state.resize_generation.load(Ordering::Relaxed) != generation {
            return; // A newer resize superseded this one.
        }
        if let Some(window) = app.get_webview_window(PIP_LABEL) {
            let aspect = state.aspect();
            correct_aspect(&window, aspect, &state);
        }
    });
}

/// Set the height to match the width at `aspect`, and remember the result.
fn correct_aspect(window: &WebviewWindow, aspect: f64, state: &PipState) {
    let Ok(scale) = window.scale_factor() else { return };
    let Ok(size) = window.inner_size() else { return };
    let logical = size.to_logical::<f64>(scale);
    let width = logical.width.max(MIN_WIDTH);
    let height = (width / aspect).max(MIN_HEIGHT);

    if (height - logical.height).abs() > 1.0 || (width - logical.width).abs() > 1.0 {
        state.correcting.store(true, Ordering::Relaxed);
        if let Err(e) = window.set_size(LogicalSize::new(width, height)) {
            tracing::debug!(error = %e, "could not hold the PiP window to its aspect ratio");
        }
        state.correcting.store(false, Ordering::Relaxed);
    }

    if let (Ok(position), Ok(scale)) = (window.outer_position(), window.scale_factor()) {
        let p = position.to_logical::<f64>(scale);
        save_geometry(Geometry { x: p.x, y: p.y, width, height });
    }
}

/// Everything that has to happen when the PiP window moves, resizes or goes away.
fn wire_pip_events(app: &AppHandle, window: &WebviewWindow) {
    let app_for_events = app.clone();
    let window_for_events = window.clone();
    window.on_window_event(move |event| match event {
        // `Destroyed` rather than `CloseRequested`, because this has to fire on
        // every route out: our own close button, the window manager, a crash
        // that takes the window with it, and the app quitting. `CloseRequested`
        // is only the polite ones.
        WindowEvent::Destroyed => {
            on_surface_gone(&app_for_events, Surface::Pip);
        }
        WindowEvent::Resized(_) => {
            let Some(state) = app_for_events.try_state::<PipState>() else {
                return;
            };
            if state.correcting.load(Ordering::Relaxed) {
                return; // Our own correction, not the user's drag.
            }
            schedule_aspect_correction(&app_for_events, app_for_events.clone());
        }
        WindowEvent::Moved(position) => {
            // Cheap, and the only way a remembered position stays current when
            // the app is killed rather than quit.
            if let (Ok(scale), Ok(size)) =
                (window_for_events.scale_factor(), window_for_events.inner_size())
            {
                let p = position.to_logical::<f64>(scale);
                let s = size.to_logical::<f64>(scale);
                save_geometry(Geometry { x: p.x, y: p.y, width: s.width, height: s.height });
            }
        }
        _ => {}
    });
}

/// A surface's window is gone. Hand playback back and say so.
fn on_surface_gone(app: &AppHandle, surface: Surface) {
    let promoted = {
        let Some(state) = app.try_state::<PipState>() else {
            return;
        };
        let Ok(mut referee) = state.referee.lock() else {
            tracing::error!("pip state poisoned while handling a window closing");
            return;
        };
        referee.surface_gone(surface)
    };

    tracing::info!(?surface, ?promoted, "surface gone; playback ownership settled");

    if let Some(to) = promoted {
        emit_to_surface(app, to, "playback:granted", GrantNotice { owner: PlaybackOwner::of(to) });
    }
    if surface == Surface::Pip {
        // So the Mini TV can swap its "playing in PiP" placeholder back for a
        // player without polling.
        emit_to_surface(app, Surface::Main, "pip:closed", ());
    }
}

/// Register state and the main window's own lifecycle hooks.
///
/// Called from `main.rs` setup. The main-window hook is what makes "Astral
/// quitting closes PiP" true: with two windows open, Tauri does not exit until
/// the last one closes, so a PiP window left behind would keep a windowless app
/// alive and unkillable from the Dock.
pub fn init(app: &AppHandle) {
    app.manage(PipState::new());

    // `get_window`: see `surface_alive`.
    if let Some(main) = app.get_window(MAIN_LABEL) {
        let app = app.clone();
        main.on_window_event(move |event| {
            if matches!(event, WindowEvent::Destroyed) {
                close_pip_window(&app);
                on_surface_gone(&app, Surface::Main);
            }
        });
    } else {
        tracing::warn!("no main window at PiP init; its close hook is not installed");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const T0: u64 = 1_000_000;
    const ALIVE: bool = true;
    const DEAD: bool = false;

    fn granted(outcome: ClaimOutcome) -> bool {
        outcome.claim == Claim::Granted
    }

    // ── The ordinary path ────────────────────────────────────────────────────

    #[test]
    fn nobody_owns_playback_at_rest() {
        assert_eq!(Referee::default().owner(), PlaybackOwner::None);
    }

    #[test]
    fn an_unclaimed_surface_gets_playback_without_waiting() {
        let mut r = Referee::default();
        let outcome = r.claim(Surface::Main, T0, ALIVE);
        assert!(granted(outcome));
        assert_eq!(outcome.tear_down, None);
        assert_eq!(r.owner(), PlaybackOwner::Main);
    }

    #[test]
    fn popping_out_moves_ownership_only_once_the_main_window_confirms() {
        let mut r = Referee::default();
        r.claim(Surface::Main, T0, ALIVE);

        let outcome = r.claim(Surface::Pip, T0, ALIVE);
        let Claim::AwaitingYield { from, generation } = outcome.claim else {
            panic!("PiP should have had to wait, got {:?}", outcome.claim);
        };
        assert_eq!(from, Surface::Main);
        assert_eq!(outcome.tear_down, Some(Surface::Main));
        // This is the double-audio guard: the claimant is NOT the owner yet.
        assert_eq!(r.owner(), PlaybackOwner::Main);

        assert_eq!(r.yielded(Surface::Main, generation), Yielded::Transferred(Surface::Pip));
        assert_eq!(r.owner(), PlaybackOwner::Pip);
    }

    #[test]
    fn re_claiming_what_you_already_hold_is_free() {
        let mut r = Referee::default();
        r.claim(Surface::Main, T0, ALIVE);
        for _ in 0..3 {
            assert!(granted(r.claim(Surface::Main, T0, ALIVE)));
        }
        assert_eq!(r.owner(), PlaybackOwner::Main);
    }

    #[test]
    fn a_repeated_claim_in_time_keeps_the_same_generation() {
        let mut r = Referee::default();
        r.claim(Surface::Main, T0, ALIVE);
        let first = r.claim(Surface::Pip, T0, ALIVE).claim;
        let second = r.claim(Surface::Pip, T0 + 100, ALIVE).claim;
        assert_eq!(first, second, "a slow yield must still be able to answer");
    }

    #[test]
    fn releasing_leaves_playback_unowned_and_the_next_claim_instant() {
        let mut r = Referee::default();
        r.claim(Surface::Main, T0, ALIVE);
        r.release(Surface::Main);
        assert_eq!(r.owner(), PlaybackOwner::None);
        assert!(granted(r.claim(Surface::Pip, T0, ALIVE)));
    }

    #[test]
    fn a_surface_releasing_something_it_does_not_own_changes_nothing() {
        let mut r = Referee::default();
        r.claim(Surface::Main, T0, ALIVE);
        r.release(Surface::Pip);
        assert_eq!(r.owner(), PlaybackOwner::Main);
    }

    // ── Stale and crossed messages ───────────────────────────────────────────

    #[test]
    fn a_stale_yield_is_ignored_rather_than_acted_on() {
        let mut r = Referee::default();
        r.claim(Surface::Main, T0, ALIVE);
        let Claim::AwaitingYield { generation, .. } = r.claim(Surface::Pip, T0, ALIVE).claim else {
            panic!("expected a wait");
        };
        // The PiP window changes its mind and gives up on the claim.
        r.release(Surface::Pip);
        // The main window's yield arrives late, answering a question withdrawn.
        assert_eq!(r.yielded(Surface::Main, generation), Yielded::Ignored);
        assert_eq!(
            r.owner(),
            PlaybackOwner::Main,
            "the main window must keep playing; nobody is waiting for it to stop"
        );
    }

    #[test]
    fn a_yield_with_the_wrong_generation_is_ignored() {
        let mut r = Referee::default();
        r.claim(Surface::Main, T0, ALIVE);
        r.claim(Surface::Pip, T0, ALIVE);
        assert_eq!(r.yielded(Surface::Main, 9_999), Yielded::Ignored);
        assert_eq!(r.owner(), PlaybackOwner::Main);
    }

    #[test]
    fn a_yield_from_a_surface_nobody_asked_is_ignored() {
        let mut r = Referee::default();
        r.claim(Surface::Main, T0, ALIVE);
        r.claim(Surface::Pip, T0, ALIVE);
        // PiP is the claimant, not the holder. Its "I stopped" answers nothing.
        assert_eq!(r.yielded(Surface::Pip, 0), Yielded::Ignored);
        assert_eq!(r.owner(), PlaybackOwner::Main);
    }

    #[test]
    fn a_yield_with_nothing_pending_is_ignored() {
        let mut r = Referee::default();
        r.claim(Surface::Main, T0, ALIVE);
        assert_eq!(r.yielded(Surface::Main, 0), Yielded::Ignored);
        assert_eq!(r.owner(), PlaybackOwner::Main);
    }

    // ── The hung renderer ────────────────────────────────────────────────────

    #[test]
    fn a_holder_that_never_answers_is_overridden_after_the_timeout() {
        let mut r = Referee::default();
        r.claim(Surface::Pip, T0, ALIVE);
        let first = r.claim(Surface::Main, T0, ALIVE);
        assert!(matches!(first.claim, Claim::AwaitingYield { .. }));

        // Still inside the budget: no.
        assert!(!granted(r.claim(Surface::Main, T0 + YIELD_TIMEOUT_MS - 1, ALIVE)));
        assert_eq!(r.owner(), PlaybackOwner::Pip);

        // Out of time: yes, and the caller is told to tear the holder down.
        let forced = r.claim(Surface::Main, T0 + YIELD_TIMEOUT_MS, ALIVE);
        assert!(granted(forced));
        assert!(forced.forced);
        assert_eq!(forced.tear_down, Some(Surface::Pip));
        assert_eq!(r.owner(), PlaybackOwner::Main);
    }

    #[test]
    fn a_yield_arriving_after_it_was_overridden_does_not_take_playback_back() {
        let mut r = Referee::default();
        r.claim(Surface::Pip, T0, ALIVE);
        let Claim::AwaitingYield { generation, .. } = r.claim(Surface::Main, T0, ALIVE).claim else {
            panic!("expected a wait");
        };
        r.claim(Surface::Main, T0 + YIELD_TIMEOUT_MS, ALIVE);
        assert_eq!(r.yielded(Surface::Pip, generation), Yielded::Ignored);
        assert_eq!(r.owner(), PlaybackOwner::Main);
    }

    // ── The window going away: the dead-silence guard ────────────────────────

    #[test]
    fn closing_the_pip_window_hands_playback_back_to_the_main_window() {
        let mut r = Referee::default();
        r.claim(Surface::Main, T0, ALIVE);
        let Claim::AwaitingYield { generation, .. } = r.claim(Surface::Pip, T0, ALIVE).claim else {
            panic!("expected a wait");
        };
        r.yielded(Surface::Main, generation);
        assert_eq!(r.owner(), PlaybackOwner::Pip);

        assert_eq!(r.surface_gone(Surface::Pip), Some(Surface::Main));
        assert_eq!(
            r.owner(),
            PlaybackOwner::Main,
            "a Mini TV that will not play because a closed window still owns it \
             is the regression this asserts against"
        );
    }

    #[test]
    fn a_pip_window_that_crashes_mid_claim_does_not_strand_the_claimant() {
        let mut r = Referee::default();
        r.claim(Surface::Pip, T0, ALIVE);
        // The main window asks for it back; the PiP renderer dies before it can
        // answer, so the yield will never arrive.
        assert!(matches!(
            r.claim(Surface::Main, T0, ALIVE).claim,
            Claim::AwaitingYield { .. }
        ));
        assert_eq!(r.surface_gone(Surface::Pip), Some(Surface::Main));
        assert_eq!(r.owner(), PlaybackOwner::Main);
    }

    #[test]
    fn a_pip_window_closing_while_it_was_merely_queuing_leaves_the_owner_alone() {
        let mut r = Referee::default();
        r.claim(Surface::Main, T0, ALIVE);
        r.claim(Surface::Pip, T0, ALIVE); // PiP is the claimant, not the owner
        assert_eq!(r.surface_gone(Surface::Pip), None);
        assert_eq!(
            r.owner(),
            PlaybackOwner::Main,
            "the main window never stopped playing, so nothing should change"
        );
        // And the withdrawn ask must not be answerable afterwards.
        assert_eq!(r.yielded(Surface::Main, 0), Yielded::Ignored);
        assert_eq!(r.owner(), PlaybackOwner::Main);
    }

    #[test]
    fn a_claim_against_a_window_that_is_already_gone_is_granted_at_once() {
        let mut r = Referee::default();
        r.claim(Surface::Pip, T0, ALIVE);
        // The `Destroyed` event has not been processed yet, but the window is
        // demonstrably not there.
        let outcome = r.claim(Surface::Main, T0, DEAD);
        assert!(granted(outcome));
        assert_eq!(outcome.tear_down, None, "there is nothing left to tear down");
        assert_eq!(r.owner(), PlaybackOwner::Main);
    }

    #[test]
    fn closing_the_pip_window_twice_is_harmless() {
        let mut r = Referee::default();
        r.claim(Surface::Pip, T0, ALIVE);
        assert_eq!(r.surface_gone(Surface::Pip), Some(Surface::Main));
        assert_eq!(r.surface_gone(Surface::Pip), None);
        assert_eq!(r.owner(), PlaybackOwner::Main);
    }

    #[test]
    fn the_main_window_going_away_means_the_app_is_quitting() {
        let mut r = Referee::default();
        r.claim(Surface::Main, T0, ALIVE);
        assert_eq!(r.surface_gone(Surface::Main), None);
        assert_eq!(r.owner(), PlaybackOwner::None);
    }

    #[test]
    fn the_main_window_dying_mid_handoff_promotes_the_pip_window() {
        let mut r = Referee::default();
        r.claim(Surface::Main, T0, ALIVE);
        assert!(matches!(
            r.claim(Surface::Pip, T0, ALIVE).claim,
            Claim::AwaitingYield { .. }
        ));
        // The main window dies owing PiP a yield. PiP is waiting and still alive.
        assert_eq!(r.surface_gone(Surface::Main), Some(Surface::Pip));
        assert_eq!(r.owner(), PlaybackOwner::Pip);
    }

    // ── The invariant itself ─────────────────────────────────────────────────

    /// Every sequence of operations, however crossed, leaves at most one owner —
    /// which is the double-audio invariant, stated as code.
    #[test]
    fn no_sequence_of_events_ever_lets_both_surfaces_play() {
        // A small deterministic fuzz: every 4-step word over the operation
        // alphabet, checked after every step.
        #[derive(Clone, Copy, Debug)]
        enum Op {
            Claim(Surface, bool),
            Yield(Surface, u64),
            Release(Surface),
            Gone(Surface),
        }
        let ops = [
            Op::Claim(Surface::Main, true),
            Op::Claim(Surface::Pip, true),
            Op::Claim(Surface::Main, false),
            Op::Yield(Surface::Main, 0),
            Op::Yield(Surface::Pip, 0),
            Op::Yield(Surface::Main, 1),
            Op::Release(Surface::Main),
            Op::Release(Surface::Pip),
            Op::Gone(Surface::Pip),
            Op::Gone(Surface::Main),
        ];

        let mut checked = 0_u32;
        for a in ops {
            for b in ops {
                for c in ops {
                    for d in ops {
                        let mut r = Referee::default();
                        let mut granted_to: Vec<Surface> = Vec::new();
                        let mut t = T0;
                        for (step, op) in [a, b, c, d].into_iter().enumerate() {
                            t += u64::try_from(step).unwrap() * 800; // crosses the timeout
                            match op {
                                Op::Claim(s, alive) => {
                                    if granted(r.claim(s, t, alive)) {
                                        granted_to.push(s);
                                    }
                                }
                                Op::Yield(s, g) => {
                                    if let Yielded::Transferred(to) = r.yielded(s, g) {
                                        granted_to.push(to);
                                    }
                                }
                                Op::Release(s) => r.release(s),
                                Op::Gone(s) => {
                                    if let Some(to) = r.surface_gone(s) {
                                        granted_to.push(to);
                                    }
                                }
                            }

                            // The owner is a single value, so "at most one" is
                            // structural. What is *not* structural is that the
                            // surface most recently told to play is the owner:
                            // that is what a webview acts on.
                            if let Some(last) = granted_to.last() {
                                if r.owner() != PlaybackOwner::None {
                                    assert_eq!(
                                        r.owner(),
                                        PlaybackOwner::of(*last),
                                        "the last surface told to play is not the owner \
                                         after {:?}",
                                        [a, b, c, d]
                                    );
                                }
                            }
                            checked += 1;
                        }
                    }
                }
            }
        }
        assert_eq!(checked, 40_000, "the whole alphabet should have been walked");
    }

    /// A surface is only ever told to play when it is the owner. Stated
    /// separately because it is the property the webviews actually rely on.
    #[test]
    fn a_grant_always_coincides_with_ownership() {
        let mut r = Referee::default();
        for (who, alive) in [
            (Surface::Main, true),
            (Surface::Pip, true),
            (Surface::Main, true),
            (Surface::Pip, false),
        ] {
            let outcome = r.claim(who, T0, alive);
            if granted(outcome) {
                assert_eq!(r.owner(), PlaybackOwner::of(who));
            } else {
                assert_ne!(r.owner(), PlaybackOwner::of(who));
            }
        }
    }

    // ── Geometry ─────────────────────────────────────────────────────────────

    const SCREEN: Geometry = Geometry { x: 0.0, y: 0.0, width: 1920.0, height: 1080.0 };

    #[test]
    fn a_remembered_position_inside_the_screen_is_left_alone() {
        let g = Geometry { x: 100.0, y: 200.0, width: 480.0, height: 270.0 };
        assert_eq!(g.clamped_to(SCREEN), g);
    }

    #[test]
    fn a_position_on_an_unplugged_monitor_is_pulled_back_into_view() {
        let g = Geometry { x: 3000.0, y: 1500.0, width: 480.0, height: 270.0 };
        let safe = g.clamped_to(SCREEN);
        assert_eq!(safe.x, 1920.0 - 480.0);
        assert_eq!(safe.y, 1080.0 - 270.0);
        // Still fully on screen, so the close button is reachable.
        assert!(safe.x >= 0.0 && safe.x + safe.width <= SCREEN.width);
        assert!(safe.y >= 0.0 && safe.y + safe.height <= SCREEN.height);
    }

    #[test]
    fn a_negative_position_is_pulled_back_too() {
        let g = Geometry { x: -900.0, y: -400.0, width: 480.0, height: 270.0 };
        let safe = g.clamped_to(SCREEN);
        assert_eq!((safe.x, safe.y), (0.0, 0.0));
    }

    #[test]
    fn a_remembered_size_is_never_smaller_than_the_minimum() {
        let g = Geometry { x: 0.0, y: 0.0, width: 10.0, height: 4.0 };
        let safe = g.clamped_to(SCREEN);
        assert_eq!((safe.width, safe.height), (MIN_WIDTH, MIN_HEIGHT));
    }

    #[test]
    fn a_remembered_size_larger_than_the_screen_is_cut_to_it() {
        let g = Geometry { x: 0.0, y: 0.0, width: 9000.0, height: 9000.0 };
        let safe = g.clamped_to(SCREEN);
        assert_eq!((safe.width, safe.height), (SCREEN.width, SCREEN.height));
    }

    #[test]
    fn a_second_monitor_to_the_left_is_a_valid_place_to_be() {
        // Union of a 1920 primary and a 1280 display at x = -1280.
        let area = Geometry { x: -1280.0, y: 0.0, width: 3200.0, height: 1080.0 };
        let g = Geometry { x: -1000.0, y: 50.0, width: 480.0, height: 270.0 };
        assert_eq!(g.clamped_to(area), g);
    }

    #[test]
    fn nonsense_in_the_geometry_file_is_not_trusted() {
        for bad in [
            Geometry { x: f64::NAN, y: 0.0, width: 480.0, height: 270.0 },
            Geometry { x: 0.0, y: f64::INFINITY, width: 480.0, height: 270.0 },
            Geometry { x: 0.0, y: 0.0, width: 0.0, height: 270.0 },
            Geometry { x: 0.0, y: 0.0, width: 480.0, height: -270.0 },
        ] {
            assert!(!bad.is_finite(), "{bad:?} should have been rejected");
        }
        assert!(Geometry { x: 0.0, y: 0.0, width: 480.0, height: 270.0 }.is_finite());
    }

    #[test]
    fn geometry_survives_a_round_trip_through_json() {
        let g = Geometry { x: 12.5, y: -3.25, width: 480.0, height: 270.0 };
        let json = serde_json::to_string(&g).expect("serialize");
        assert_eq!(serde_json::from_str::<Geometry>(&json).expect("parse"), g);
    }

    // ── Wire shapes the frontend depends on ──────────────────────────────────

    #[test]
    fn a_claim_serializes_as_a_tagged_snake_case_object() {
        assert_eq!(
            serde_json::to_value(Claim::Granted).expect("serialize"),
            serde_json::json!({ "status": "granted" })
        );
        assert_eq!(
            serde_json::to_value(Claim::AwaitingYield { from: Surface::Main, generation: 7 })
                .expect("serialize"),
            serde_json::json!({ "status": "awaiting_yield", "from": "main", "generation": 7 })
        );
    }

    #[test]
    fn surfaces_and_owners_use_the_names_the_frontend_sends() {
        assert_eq!(
            serde_json::from_str::<Surface>("\"pip\"").expect("parse"),
            Surface::Pip
        );
        assert_eq!(
            serde_json::from_str::<Surface>("\"main\"").expect("parse"),
            Surface::Main
        );
        assert_eq!(
            serde_json::to_value(PlaybackOwner::None).expect("serialize"),
            serde_json::json!("none")
        );
        assert_eq!(
            serde_json::to_value(PlaybackOwner::Pip).expect("serialize"),
            serde_json::json!("pip")
        );
    }

    #[test]
    fn a_surfaces_peer_is_the_other_one() {
        assert_eq!(Surface::Main.peer(), Surface::Pip);
        assert_eq!(Surface::Pip.peer(), Surface::Main);
        assert_eq!(Surface::Main.label(), "main");
        assert_eq!(Surface::Pip.label(), PIP_LABEL);
    }

    #[test]
    fn an_unusable_aspect_ratio_falls_back_to_sixteen_by_nine() {
        let state = PipState::new();
        assert!((state.aspect() - DEFAULT_ASPECT).abs() < f64::EPSILON);
        for bad in [f64::NAN, 0.0, -1.78, f64::INFINITY, 50.0, 0.01] {
            state.aspect_bits.store(bad.to_bits(), Ordering::Relaxed);
            assert!(
                (state.aspect() - DEFAULT_ASPECT).abs() < f64::EPSILON,
                "{bad} should not have been accepted as an aspect ratio"
            );
        }
        state.aspect_bits.store((4.0_f64 / 3.0).to_bits(), Ordering::Relaxed);
        assert!((state.aspect() - 4.0 / 3.0).abs() < f64::EPSILON);
    }
}
