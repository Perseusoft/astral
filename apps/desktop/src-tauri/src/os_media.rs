//! OS media controls: the keyboard's play/pause/next/previous keys, and the
//! system's Now Playing widget.
//!
//! ## Why not `souvlaki`
//!
//! Evaluated (v0.8.3) and not used. On macOS it is built on the legacy `objc
//! 0.2` / `cocoa 0.24` / `core-graphics 0.22` / `dispatch 0.2` / `block 0.1`
//! stack — a second, deprecated set of Objective-C bindings next to the
//! `objc2` 0.6 family `tao` and `wry` already compile into this binary. On
//! Linux its default backend links `libdbus` at build time (a new system
//! build dependency for CI and for the `.deb`), and on Windows it needs an
//! `HWND` handed to it. What Astral needs on macOS is six remote commands and
//! one dictionary, which `objc2-media-player` (same family as the `objc2`
//! crates already here) covers directly. Windows (SMTC) and Linux (MPRIS) are
//! stubs: [`publish`] and [`init`] are no-ops there, and media keys simply do
//! not reach Astral's router on those platforms yet.
//!
//! ## macOS
//!
//! `MPRemoteCommandCenter` handlers for toggle, play, pause, next, previous and
//! change-playback-position, and `MPNowPlayingInfoCenter` for title, artist,
//! artwork, duration, elapsed time and playback state. Handlers are registered
//! lazily on the first [`publish`] with something to show, and the commands
//! are disabled again when there is nothing — so an idle Astral never claims
//! the media keys from Music or Spotify.
//!
//! Every key goes to `commands::streaming_media::on_os_key`, which routes it
//! to the source that played last and logs one `OS media key received` line
//! at `info` — that line is how to measure whether the keys reach Astral at
//! all while a page is playing (see below).
//!
//! ## What is not measured
//!
//! WKWebView publishes its own Now Playing session for a page that plays
//! media, and registers its own remote-command handlers through MediaRemote.
//! Whether macOS delivers a media key to Astral's `MPRemoteCommandCenter`
//! handlers, to WebKit's, or to both, while a Crunchyroll video plays, was
//! **not measured** — it needs a key press in a running app. The router is
//! built to be safe in all three cases: a toggle is turned into an explicit
//! `play()`/`pause()` from the last known state, so WebKit acting on the same
//! key cannot cancel it out. If the keys turn out to be WebKit's only, the
//! log line above never appears and the page still reacts (WebKit drives the
//! page's own media session); set `ASTRAL_OS_MEDIA_CONTROLS=0` to take Astral
//! out of the picture entirely for comparison.

// Framework names (WebKit, MediaRemote, AppKit) are prose, as elsewhere here.
#![allow(clippy::doc_markdown)]

use tauri::AppHandle;

use crate::commands::streaming_media::OsInfo;

/// `ASTRAL_OS_MEDIA_CONTROLS=0` (or `false`/`off`) disables the integration.
fn enabled() -> bool {
    !matches!(
        std::env::var("ASTRAL_OS_MEDIA_CONTROLS").as_deref().map(str::trim),
        Ok("0" | "false" | "off" | "no")
    )
}

/// Called from `main.rs` setup. Registers nothing yet; see [`publish`].
pub fn init(app: &AppHandle) {
    let _ = app;
    if !enabled() {
        tracing::info!("OS media controls disabled by ASTRAL_OS_MEDIA_CONTROLS");
    }
}

/// Show `info` in the OS Now Playing widget (and take the media keys), or
/// clear it (and give them back) when `None`. Safe from any thread.
pub fn publish(app: &AppHandle, info: Option<OsInfo>) {
    if !enabled() {
        return;
    }
    #[cfg(target_os = "macos")]
    mac::publish(app, info);
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, info);
    }
}

/// Largest artwork body fetched for the OS widget.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
const ARTWORK_MAX_BODY: usize = 2 * 1024 * 1024;

#[cfg(target_os = "macos")]
mod mac {
    use std::cell::RefCell;
    use std::ptr::NonNull;

    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2::{AllocAnyThread, MainThreadMarker};
    use objc2_app_kit::NSImage;
    use objc2_foundation::{NSData, NSMutableDictionary, NSNumber, NSString};
    use objc2_media_player::{
        MPChangePlaybackPositionCommandEvent, MPMediaItemArtwork, MPMediaItemPropertyArtist,
        MPMediaItemPropertyArtwork, MPMediaItemPropertyPlaybackDuration, MPMediaItemPropertyTitle,
        MPNowPlayingInfoCenter, MPNowPlayingInfoPropertyElapsedPlaybackTime,
        MPNowPlayingInfoPropertyPlaybackRate, MPNowPlayingPlaybackState, MPRemoteCommand,
        MPRemoteCommandCenter, MPRemoteCommandEvent, MPRemoteCommandHandlerStatus,
    };
    use tauri::AppHandle;

    use super::ARTWORK_MAX_BODY;
    use crate::commands::streaming_media::{on_os_key, MediaAction, OsInfo};

    /// Main-thread-only state. AppKit objects are not `Send`, so this lives in
    /// a thread local of the main thread rather than behind a mutex.
    #[derive(Default)]
    struct State {
        registered: bool,
        info: Option<OsInfo>,
        artwork_url: Option<String>,
        artwork: Option<Retained<MPMediaItemArtwork>>,
    }

    thread_local! {
        static STATE: RefCell<State> = RefCell::new(State::default());
    }

    pub(super) fn publish(app: &AppHandle, info: Option<OsInfo>) {
        let handle = app.clone();
        if let Err(e) = app.run_on_main_thread(move || on_main(&handle, info)) {
            tracing::warn!("could not reach the main thread for Now Playing: {e}");
        }
    }

    fn on_main(app: &AppHandle, info: Option<OsInfo>) {
        let Some(mtm) = MainThreadMarker::new() else {
            return;
        };
        let wanted_art = info.as_ref().and_then(|i| i.artwork.clone());
        let fetch = STATE.with_borrow_mut(|s| {
            if info.is_some() && !s.registered {
                register(app, mtm);
                s.registered = true;
            }
            let fetch = wanted_art.is_some() && wanted_art != s.artwork_url;
            if wanted_art != s.artwork_url {
                s.artwork = None;
                s.artwork_url.clone_from(&wanted_art);
            }
            s.info = info;
            write(s);
            fetch
        });
        if let (true, Some(url)) = (fetch, wanted_art) {
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                let Some(bytes) = fetch_artwork(&url).await else {
                    return;
                };
                let _ = app.clone().run_on_main_thread(move || set_artwork(&url, &bytes));
            });
        }
    }

    fn set_artwork(url: &str, bytes: &[u8]) {
        STATE.with_borrow_mut(|s| {
            if s.artwork_url.as_deref() != Some(url) {
                return; // superseded while downloading
            }
            let data = NSData::with_bytes(bytes);
            let Some(image) = NSImage::initWithData(NSImage::alloc(), &data) else {
                return;
            };
            let size = image.size();
            let keep = image.clone();
            let handler = RcBlock::new(move |_size: objc2_core_foundation::CGSize| -> NonNull<NSImage> {
                NonNull::from(&*keep)
            });
            // SAFETY: the handler returns a pointer to an `NSImage` the block
            // itself keeps alive (`keep`), so it is valid whenever MediaPlayer
            // calls it.
            let artwork = unsafe {
                MPMediaItemArtwork::initWithBoundsSize_requestHandler(MPMediaItemArtwork::alloc(), size, &handler)
            };
            s.artwork = Some(artwork);
            write(s);
        });
    }

    async fn fetch_artwork(url: &str) -> Option<Vec<u8>> {
        // One client for every artwork fetch, so the pool and TLS config are
        // reused. Its resolver refuses private addresses, redirects included.
        static CLIENT: std::sync::OnceLock<Option<reqwest::Client>> = std::sync::OnceLock::new();
        let client = CLIENT
            .get_or_init(|| {
                reqwest::Client::builder()
                    .timeout(std::time::Duration::from_secs(5))
                    .redirect(reqwest::redirect::Policy::limited(3))
                    .https_only(true)
                    .dns_resolver(std::sync::Arc::new(crate::commands::fetch_url::PublicOnlyResolver))
                    .build()
                    .ok()
            })
            .as_ref()?;
        let mut resp = client.get(url).send().await.ok()?;
        if !resp.status().is_success() {
            return None;
        }
        let is_image = resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .is_some_and(|v| v.starts_with("image/"));
        if !is_image {
            return None;
        }
        let mut body = Vec::new();
        while let Some(chunk) = resp.chunk().await.ok()? {
            if body.len() + chunk.len() > ARTWORK_MAX_BODY {
                return None;
            }
            body.extend_from_slice(&chunk);
        }
        Some(body)
    }

    /// Push `s.info` (and `s.artwork`) to the Now Playing center.
    fn write(s: &State) {
        // SAFETY: plain MediaPlayer calls on the main thread with valid
        // Foundation objects; the `extern static` keys are provided by the
        // linked MediaPlayer framework.
        unsafe {
            let center = MPNowPlayingInfoCenter::defaultCenter();
            let commands = MPRemoteCommandCenter::sharedCommandCenter();
            let Some(info) = &s.info else {
                center.setNowPlayingInfo(None);
                center.setPlaybackState(MPNowPlayingPlaybackState::Stopped);
                set_enabled(&commands, false);
                return;
            };
            set_enabled(&commands, true);
            let dict: Retained<NSMutableDictionary<NSString, AnyObject>> = NSMutableDictionary::new();
            dict.insert(MPMediaItemPropertyTitle, &*NSString::from_str(&info.title));
            dict.insert(MPMediaItemPropertyArtist, &*NSString::from_str(&info.artist));
            if let Some(d) = info.duration {
                dict.insert(MPMediaItemPropertyPlaybackDuration, &*NSNumber::new_f64(d));
            }
            if let Some(p) = info.position {
                dict.insert(MPNowPlayingInfoPropertyElapsedPlaybackTime, &*NSNumber::new_f64(p));
            }
            dict.insert(
                MPNowPlayingInfoPropertyPlaybackRate,
                &*NSNumber::new_f64(if info.playing { 1.0 } else { 0.0 }),
            );
            if let Some(art) = &s.artwork {
                dict.insert(MPMediaItemPropertyArtwork, &**art);
            }
            center.setNowPlayingInfo(Some(&dict));
            center.setPlaybackState(if info.playing {
                MPNowPlayingPlaybackState::Playing
            } else {
                MPNowPlayingPlaybackState::Paused
            });
        }
    }

    unsafe fn set_enabled(c: &MPRemoteCommandCenter, on: bool) {
        // SAFETY: caller is on the main thread; these are property setters.
        unsafe {
            c.togglePlayPauseCommand().setEnabled(on);
            c.playCommand().setEnabled(on);
            c.pauseCommand().setEnabled(on);
            c.nextTrackCommand().setEnabled(on);
            c.previousTrackCommand().setEnabled(on);
            c.changePlaybackPositionCommand().setEnabled(on);
        }
    }

    fn add(command: &MPRemoteCommand, app: &AppHandle, action: MediaAction) {
        let app = app.clone();
        let block = RcBlock::new(move |event: NonNull<MPRemoteCommandEvent>| {
            let position = if action == MediaAction::Seek {
                // SAFETY: MediaPlayer passes a live event object for the
                // duration of the call.
                let event: &MPRemoteCommandEvent = unsafe { event.as_ref() };
                let any: &AnyObject = event;
                // SAFETY: reading a plain `NSTimeInterval` property.
                any.downcast_ref::<MPChangePlaybackPositionCommandEvent>()
                    .map(|e| unsafe { e.positionTime() })
            } else {
                None
            };
            if action == MediaAction::Seek && position.is_none() {
                return MPRemoteCommandHandlerStatus::CommandFailed;
            }
            on_os_key(&app, action, position);
            MPRemoteCommandHandlerStatus::Success
        });
        // SAFETY: main thread; the command center retains the block. The
        // returned target is only needed to remove the handler, which this
        // module never does (it disables the commands instead), so it is
        // dropped here.
        let _target = unsafe { command.addTargetWithHandler(&block) };
    }

    fn register(app: &AppHandle, _mtm: MainThreadMarker) {
        // SAFETY: main thread (the marker proves it).
        unsafe {
            let c = MPRemoteCommandCenter::sharedCommandCenter();
            add(&c.togglePlayPauseCommand(), app, MediaAction::Toggle);
            add(&c.playCommand(), app, MediaAction::Play);
            add(&c.pauseCommand(), app, MediaAction::Pause);
            add(&c.nextTrackCommand(), app, MediaAction::Next);
            add(&c.previousTrackCommand(), app, MediaAction::Prev);
            add(&c.changePlaybackPositionCommand(), app, MediaAction::Seek);
        }
        tracing::info!("registered OS media key handlers (MPRemoteCommandCenter)");
    }
}
