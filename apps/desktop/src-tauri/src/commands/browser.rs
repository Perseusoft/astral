//! Astral Browser — webviews embedded inside the main window.
//! Each tab is a child webview of the main window, positioned by the frontend.
//! Only the active tab is visible; inactive tabs are moved off-screen.

use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::{
    webview::{NewWindowFeatures, NewWindowResponse},
    AppHandle, Emitter, EventTarget, LogicalPosition, LogicalSize, Manager, WebviewBuilder,
    WebviewUrl, Window,
};

/// WebKit's own user-agent prefix on macOS, verbatim and frozen.
///
/// Measured on 2026-10-14, macOS 27.0.1, by building a bare `WKWebView` with an
/// unmodified `WKWebViewConfiguration` and reading `navigator.userAgent`:
///
/// ```text
/// Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)
/// ```
///
/// `10_15_7` and `605.1.15` are not this machine's versions — Apple froze both
/// years ago so the string stops being a fingerprinting surface, and they have
/// not moved across macOS 11 → 27. That measurement is the whole basis of the
/// decision recorded on [`browser_ua`].
const WEBKIT_UA_PREFIX: &str =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)";

/// The `Version/` token used when the host's own Safari cannot be read.
///
/// Was the hard-coded value of the whole UA before this file learned to read the
/// host; kept as the fallback so a Mac without `/Applications/Safari.app`, and
/// every non-macOS build, still sends a well-formed Safari string.
const FALLBACK_SAFARI_VERSION: &str = "17.6";

/// The window every tab webview is a child of.
pub(crate) const MAIN_WINDOW: &str = "main";
pub(crate) const TAB_PREFIX: &str = "astral-tab-";
const HIDDEN_X: f64 = -100_000.0;
const HIDDEN_Y: f64 = -100_000.0;

/// Per-tab webview registry. Maps tab_id (frontend-generated) to webview label.
///
/// Read by exactly one command — [`browser_tabs_hide_all`], which has no tab id
/// to derive a label from. Every other `browser_tab_*` command derives the label
/// from the id with [`label_for`] and never consults this map. That asymmetry is
/// what makes a *mounted* surface work with no new commands: anything whose
/// label is `astral-tab-<its id>` is already addressable by all of them, and
/// registering it here is only what adds it to the hide-everything sweep.
/// `commands/streaming_app.rs`'s `streaming_app_mount` is the other thing in
/// this crate that puts a webview in both places.
fn registry() -> &'static Mutex<std::collections::HashMap<String, String>> {
    use std::sync::OnceLock;
    static REG: OnceLock<Mutex<std::collections::HashMap<String, String>>> = OnceLock::new();
    REG.get_or_init(|| Mutex::new(std::collections::HashMap::new()))
}

/// The webview label a tab id maps to. **The whole contract** between a tab id
/// and the commands that act on it: `browser_tab_hide`, `browser_tab_set_bounds`,
/// `browser_tab_close` and `browser_tab_toggle_devtools` each call this and then
/// `get_webview`, so a webview built under this label with *any* id is driven by
/// all four without their knowing what built it.
pub(crate) fn label_for(tab_id: &str) -> String {
    format!("{TAB_PREFIX}{tab_id}")
}

/// Put an already-built child webview in the registry under `tab_id`.
///
/// For `commands/streaming_app.rs`, which builds its own webview (different
/// builder: a closed host policy, no page-loaded event) but wants the one
/// lifecycle. Idempotent: re-mounting an open service rewrites the same entry.
pub(crate) fn remember_tab(tab_id: String, label: String) {
    if let Ok(mut reg) = registry().lock() {
        reg.insert(tab_id, label);
    }
}

// ── User agent ────────────────────────────────────────────────────────────────

/// The UA every browser panel sends — and the reasoning that settled *replace*
/// versus *append*, because it was an open question and the answer is measured
/// rather than argued.
///
/// ## The question
///
/// `crunchyEveryWhere` (`WebModel.swift:20`), the Swift app that plays
/// Crunchyroll today, **appends**: it sets
/// `configuration.applicationNameForUserAgent = "Version/17.5 Safari/605.1.15"`,
/// which leaves WebKit's genuine prefix in place and glues the Safari tokens on
/// the end. This file **replaces**: `wry`'s `user_agent` attribute becomes
/// `WKWebView.customUserAgent`, which substitutes the entire string. The worry
/// was that appending keeps something real that replacing throws away, and that
/// a service sniffing for Safari could tell.
///
/// ## The measurement
///
/// Both strings were produced on this machine (macOS 27.0.1) from two
/// `WKWebView`s, one plain and one with `applicationNameForUserAgent` set, and
/// `navigator.userAgent` read out of each:
///
/// ```text
/// plain:    Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)
/// appended: Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15
/// ```
///
/// The prefix WebKit "genuinely" supplies is byte-for-byte
/// [`WEBKIT_UA_PREFIX`] — the same frozen literal this file already carried. So
/// an appended UA and a replaced UA are **identical strings**, and no service
/// reading the `User-Agent` header or `navigator.userAgent` can distinguish
/// them. Appending buys nothing observable, and would cost a supported knob:
/// Tauri and `wry` expose `user_agent` and not `applicationNameForUserAgent`, so
/// appending would mean reading the default UA back out of a live webview
/// asynchronously and re-setting it — after the first request has already gone
/// out with the wrong string.
///
/// **Decision: keep replacing.** The mechanism was never the problem.
///
/// ## What *was* the problem
///
/// The `Version/` token. It said `17.6` on a machine whose Safari is `27.0.1`,
/// and that gap is the one part of this string a site can catch: the UA claims a
/// ten-major-versions-old engine while the engine underneath answers feature
/// detection like the current one. Understating is the worse direction too — it
/// is both a bot-detection signal and a reason for a streaming service to serve
/// a degraded player.
///
/// So the token now tracks the host: Safari's own `CFBundleShortVersionString`,
/// read once from its (XML) `Info.plist`, with [`FALLBACK_SAFARI_VERSION`] when
/// that cannot be read. No new dependency, no private API, and nothing to
/// re-pin when Safari 28 ships.
///
/// ## What this is not
///
/// On Windows the engine is WebView2/Chromium and on Linux it is WebKitGTK, and
/// this same Safari string is sent on both. That predates this change and is
/// left alone — but on Windows it is exactly the UA-vs-engine mismatch the
/// original comment here warned about, and it is worth fixing on the day Astral
/// ships a Windows build that has to sign in anywhere.
pub(crate) fn browser_ua() -> &'static str {
    use std::sync::OnceLock;
    static UA: OnceLock<String> = OnceLock::new();
    UA.get_or_init(|| {
        let version = host_safari_version().unwrap_or_else(|| FALLBACK_SAFARI_VERSION.to_owned());
        format!("{WEBKIT_UA_PREFIX} Version/{version} Safari/605.1.15")
    })
}

/// The host's installed Safari version, or `None` when it cannot be established.
#[cfg(target_os = "macos")]
fn host_safari_version() -> Option<String> {
    const INFO_PLIST: &str = "/Applications/Safari.app/Contents/Info.plist";
    let raw = std::fs::read_to_string(INFO_PLIST).ok()?;
    let version = plist_short_version(&raw)?;
    tracing::debug!("browser UA tracks host Safari {version}");
    Some(version)
}

#[cfg(not(target_os = "macos"))]
fn host_safari_version() -> Option<String> {
    None
}

/// Pull `CFBundleShortVersionString` out of an **XML** `Info.plist`.
///
/// Safari's is XML (checked: `file(1)` reports "XML 1.0 document text"), which
/// is why this is twenty lines of string scanning instead of a plist crate. A
/// binary plist simply yields `None` and the fallback version is used — the
/// failure mode is a slightly stale UA, not a broken browser, so it is not worth
/// a dependency.
///
/// The result is validated before it is allowed anywhere near a header: digits
/// and dots only, short, starting with a digit. A `Version/` token spliced from
/// an unvalidated file read is a header-injection shape, and the file being
/// Apple's own is not a reason to skip the check.
///
/// Not under `#[cfg(target_os = "macos")]` even though only the macOS branch
/// calls it: the parsing and the validation are platform-independent, and
/// cfg-ing it out would mean its tests — including the ones pinning that a
/// newline or a quote can never reach a header — stop running on Linux and
/// Windows CI, which is exactly where nobody would notice them rotting.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn plist_short_version(xml: &str) -> Option<String> {
    let after_key = xml.split_once("<key>CFBundleShortVersionString</key>")?.1;
    let after_open = after_key.split_once("<string>")?.1;
    let value = after_open.split_once("</string>")?.0.trim();

    let plausible = !value.is_empty()
        && value.len() <= 16
        && value.starts_with(|c: char| c.is_ascii_digit())
        && value.chars().all(|c| c.is_ascii_digit() || c == '.');
    plausible.then(|| value.to_owned())
}

// ── Popups ────────────────────────────────────────────────────────────────────

/// What to do when a page in a browser panel calls `window.open()`.
///
/// ## Why anything at all
///
/// `wry`'s `WKUIDelegate` implements
/// `webView:createWebViewWithConfiguration:forNavigationAction:windowFeatures:`,
/// and with no new-window handler registered the whole method is one
/// `else { None }` (`wry-0.57.0/src/wkwebview/class/wry_web_view_ui_delegate.rs:218`).
/// Returning nil from that delegate method is how a WKWebView says "no window" —
/// the popup does not open, nothing is logged, and nothing on the page says why.
///
/// That is the entire reason "Sign in with Google" and "Sign in with Apple" die
/// in Astral's panels while working in Safari, and it is the one of the three
/// knobs in `crunchyEveryWhere`'s recipe that Astral genuinely lacked (see
/// [`verify_media_knobs`] for what the measurements said about the other two).
///
/// ## Why `Allow` and not the Swift app's answer
///
/// `WebModel.swift:85` handles this by loading the popup's URL in the *main*
/// webview and returning nil. That works for a redirect-based OAuth flow and
/// breaks a `postMessage`-based one: navigating the opener away destroys the
/// opener/`window.opener` relationship the popup needs to hand its result back,
/// and it also throws away whatever the user was looking at.
///
/// `NewWindowResponse::Allow` is strictly better and costs less code. `wry`
/// builds a real `NSWindow` with a `WKWebView` constructed from **the
/// configuration WebKit handed the delegate**, which is what preserves
/// `window.opener`, the opener's session and the named-window relationship. Both
/// styles of SSO then work.
///
/// ## What is deliberately not done
///
/// `javaScriptCanOpenWindowsAutomatically` is left at the platform default,
/// which [`verify_media_knobs`] measures as **already `true`** on macOS — so a
/// script can open a window with no user gesture, and allowing new windows does
/// mean an ad-heavy page can open one. Setting it `false` would require a
/// gesture and block pop-unders, and would also break any SSO button that opens
/// its window after an `await` (the gesture has expired by then). Signing in is
/// the feature; a visible, closable popup window is the lesser failure. The
/// one-line change is `preferences.setJavaScriptCanOpenWindowsAutomatically(false)`
/// in [`verify_media_knobs`] if that trade ever flips.
///
/// Non-`http(s)` schemes are refused outright: a `window.open()` of
/// `javascript:`, `file:` or a custom scheme has no legitimate SSO use and would
/// be opening a chrome-less window on a URL the user never saw.
pub(crate) fn decide_new_window(url: &url::Url, _features: &NewWindowFeatures) -> bool {
    let allowed = matches!(url.scheme(), "http" | "https");
    if allowed {
        tracing::info!("browser: opening popup window for {}", url.host_str().unwrap_or("?"));
    } else {
        tracing::warn!("browser: refused popup with scheme {}", url.scheme());
    }
    allowed
}

// ── The macOS media knobs ─────────────────────────────────────────────────────

/// Check — and where possible repair — the three `WKWebViewConfiguration`
/// settings a commercial streaming player needs, on a webview that already
/// exists.
///
/// ## Why this is a check and not a setter
///
/// All three were measured on macOS 27.0.1 before a line of this was written,
/// and two of them were already correct for reasons that have nothing to do with
/// Astral:
///
/// | knob | macOS default | what `wry` does | what was needed here |
/// |---|---|---|---|
/// | `mediaTypesRequiringUserActionForPlayback` | already `[]` (raw 0) | sets `[]` again, because `WebViewAttributes::autoplay` defaults `true` (`wry-0.57.0/src/lib.rs:881`) and Tauri never overrides it | nothing |
/// | `preferences.isElementFullscreenEnabled` | `false` | sets `true` unconditionally on macOS 12.3+ (`wry-0.57.0/src/wkwebview/mod.rs:382`) | nothing |
/// | `preferences.javaScriptCanOpenWindowsAutomatically` | already `true` | nothing | nothing |
///
/// So `crunchyEveryWhere`'s first and third configuration lines are no-ops on
/// macOS, its second is real but `wry` already does it, and the only thing
/// Astral was actually missing was the `uiDelegate` half of the third — which is
/// [`decide_new_window`], not this function.
///
/// What this function is for is the *next* version of that table. Every row of
/// it is a default owned by Apple or an unconditional line owned by `wry`, and
/// both can change under a routine upgrade. A silently-flipped default here
/// means a player that loads and refuses to start, or a fullscreen button that
/// does nothing — symptoms with no obvious cause, on a machine that is not the
/// developer's. So the state is read back from the live webview and said out
/// loud once per tab, and the two knobs that *can* be repaired after creation
/// are repaired.
///
/// It stopped being hypothetical on 2026-10-14: opening a panel logged
/// `elementFullscreen` as **disabled** and repaired it, on every panel. Which
/// is why `commands/streaming_app.rs` calls this on each app window it builds
/// as well — the same webview, the same knobs, and a streaming app whose
/// fullscreen button does nothing is the one failure that feature exists to
/// avoid. The `label` in every line below is the webview's, so a panel reads
/// `astral-tab-panel-…`, an app window reads `astral-app-…`, and a streaming
/// service mounted inside the main window reads
/// `astral-tab-streaming-app-…` — a tab webview, hence a tab label.
///
/// ## Why only two of three can be repaired
///
/// Measured, because the usual answer ("`WKWebView.configuration` is
/// `@NSCopying`, so post-creation writes are lost") turns out to be only half
/// right. Two reads of `configuration` return two different objects, but they
/// share one `WKPreferences`: writing `isElementFullscreenEnabled` or
/// `javaScriptCanOpenWindowsAutomatically` through a read-back configuration
/// *is* visible on the next read and does take effect. Writing
/// `mediaTypesRequiringUserActionForPlayback`, which lives on the configuration
/// itself rather than on `preferences`, is silently discarded. Hence a repair
/// for two and a loud complaint for the third.
#[cfg(target_os = "macos")]
pub(crate) fn verify_media_knobs(webview: &tauri::webview::PlatformWebview, label: &str) {
    // Streaming surfaces and default panels: a wrong store is logged loudly
    // inside, and is not a reason to refuse the surface.
    let _ = verify_knobs_and_store(webview, label, &astral_mcp::server::TabProfile::Default);
}

/// [`verify_media_knobs`], plus whether the webview is on the data store its
/// profile asked for. `Err` only for that store check, which
/// `browser_tab_open` turns into a refused tab for non-default profiles: an
/// ephemeral or project tab must never quietly land on the user's real jar.
#[cfg(target_os = "macos")]
pub(crate) fn verify_knobs_and_store(
    webview: &tauri::webview::PlatformWebview,
    label: &str,
    expected: &astral_mcp::server::TabProfile,
) -> Result<(), String> {
    use objc2_web_kit::WKWebView;

    let ptr = webview.inner();
    if ptr.is_null() {
        tracing::warn!("browser {label}: no WKWebView to inspect");
        return Err("no WKWebView to inspect".into());
    }

    // SAFETY: `PlatformWebview::inner()` is the `WKWebView` backing this tab,
    // non-null (checked) and owned by `wry` for as long as the webview exists.
    // This closure runs synchronously on the main thread — Tauri invokes
    // `with_webview` callbacks there — and every accessor below is a
    // main-thread-only WebKit property. No pointer is retained past this block.
    unsafe {
        let webview: &WKWebView = &*ptr.cast::<WKWebView>();
        let config = webview.configuration();
        let preferences = config.preferences();

        let media_types = config.mediaTypesRequiringUserActionForPlayback().0;
        if media_types != 0 {
            // Not repairable from here: this property lives on the
            // configuration, and a configuration read back from a webview is a
            // copy for everything that is not `preferences`.
            tracing::error!(
                "browser {label}: mediaTypesRequiringUserActionForPlayback is {media_types}, \
                 not 0 — a streaming player will load and refuse to start, and this cannot be \
                 fixed after creation. Something stopped wry's `autoplay` attribute from \
                 defaulting to true (wry src/lib.rs:881, src/wkwebview/mod.rs:363)."
            );
        }

        if !preferences.isElementFullscreenEnabled() {
            tracing::warn!(
                "browser {label}: element fullscreen was disabled — enabling it. wry sets this \
                 at creation (src/wkwebview/mod.rs:382); if this line ever fires, that stopped."
            );
            preferences.setElementFullscreenEnabled(true);
        }

        let popups_need_no_gesture = preferences.javaScriptCanOpenWindowsAutomatically();

        // The data store, while we are here. `commands/web_session.rs` reads
        // the *default* store to answer "is the user signed in", and that is
        // only the right store while default panels and streaming surfaces
        // keep using it. wry picks another one for `incognito` or a
        // `data_store_identifier`, which only `commands/browser_profile.rs`
        // sets, and only for a tab whose profile asked for it.
        let store_check = match objc2::MainThreadMarker::new() {
            Some(mtm) => super::browser_profile::store_matches(&config.websiteDataStore(), expected, mtm),
            None => Err("not on the main thread".to_owned()),
        };
        if let Err(e) = &store_check {
            tracing::error!(
                "browser {label}: {e}. For a default panel: sessions will not persist the way \
                 they were measured to, and browser_session_probe is reading a store this tab \
                 does not use."
            );
        }

        tracing::info!(
            "browser {label}: mediaTypesRequiringUserAction={media_types} elementFullscreen={} \
             popupsWithoutGesture={popups_need_no_gesture} profile={expected:?} storeOk={}",
            preferences.isElementFullscreenEnabled(),
            store_check.is_ok(),
        );
        store_check
    }
}

/// Refuse a tab id that belongs to a mounted streaming service.
///
/// `browser_tab_open` and `browser_tab_navigate` are the two commands on this
/// surface that take a **URL from TypeScript**, and a mounted service is
/// precisely the surface where TypeScript is not allowed to supply one: its URL
/// comes from the table in `commands/streaming_app.rs` and `service_id` is the
/// only thing the frontend can pass. Letting either through on a mounted id
/// would hand back the capability the id-only argument exists to remove — a
/// Safari-UA webview on the user's real cookie jar, pointed anywhere.
///
/// The host policy on the mounted webview would in fact bounce an off-list page
/// (it is enforced at page-load commit, so it catches a navigation whoever
/// started it), but it catches it *after* the request has gone out with the
/// user's cookies attached and the document has begun to render. Refusing here
/// is strictly earlier and strictly cheaper.
///
/// `browser_tab_open` is also refused for a second, duller reason: it *creates*
/// a webview when the label is free. A panel built on a mounted service's label
/// would be a webview on that service with no host policy, no
/// `verify_media_knobs` call, and nothing to say so — a fullscreen button that
/// does nothing, which is the failure this whole feature exists to avoid.
///
/// The frontend cannot trip this by accident: panel ids are `panel-…`
/// (`src/store/data.ts`), and the reservation is the whole
/// `streaming_app::MOUNT_TAB_PREFIX` namespace rather than only the ids of the
/// services that exist today, so adding a ninth service cannot retroactively
/// collide with a panel that was already open.
fn refuse_if_mounted_service(tab_id: &str, command: &str) -> Result<(), String> {
    if !super::streaming_app::is_mounted_service_tab(tab_id) {
        return Ok(());
    }
    tracing::warn!(tab_id, command, "refused a URL-bearing browser command on a mounted service");
    Err(format!(
        "{command} refused: {tab_id} is a mounted streaming service, and the URL of a          mounted service is owned by Rust (commands/streaming_app.rs). Use          streaming_app_mount with a serviceId; browser_tab_set_bounds, browser_tab_hide,          browser_tabs_hide_all, browser_tab_close and browser_tab_toggle_devtools all          work on it as they do on a panel"
    ))
}

fn normalize_url(input: &str) -> Result<url::Url, String> {
    let trimmed = input.trim();
    let candidate = if trimmed.is_empty() {
        "https://duckduckgo.com/".to_string()
    } else if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        trimmed.to_string()
    } else if trimmed.contains('.') && !trimmed.contains(' ') {
        format!("https://{trimmed}")
    } else {
        format!(
            "https://duckduckgo.com/?q={}",
            urlencoding::encode(trimmed)
        )
    };
    url::Url::parse(&candidate).map_err(|e| format!("Invalid URL: {e}"))
}

// ── Payload types ─────────────────────────────────────────────────────────────

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct PageLoadedPayload {
    pub tab_id: String,
    pub url: String,
}

/// The page's `<title>`, for the panel header (`browser:page-title`). Empty when the page has none: the UI
/// then shows the host without `www.`.
#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct PageTitlePayload {
    pub tab_id: String,
    pub title: String,
}

/// A page title as one short line: control, zero-width and bidi-override characters dropped (a title is page
/// text and reaches the header and the Workspace), whitespace collapsed, at most 160 characters.
fn tidy_page_title(raw: &str) -> String {
    super::page_meta::clean_text(raw, 160)
}

/// Reads the title after a load and sends it to the panel. Many pages set it from script a moment later, so an
/// empty title is read once more. Not verified on Windows: reading it there needs a CDP session per load, so
/// nothing is sent and the header keeps the host.
async fn emit_page_title(app: &tauri::AppHandle, webview: &tauri::Webview, tab_id: String) {
    #[cfg(windows)]
    {
        let _ = (app, webview, tab_id);
    }
    #[cfg(not(windows))]
    {
        let mut title = tidy_page_title(&crate::devmcp::engine::title(webview).await.unwrap_or_default());
        if title.is_empty() {
            tokio::time::sleep(std::time::Duration::from_millis(900)).await;
            title = tidy_page_title(&crate::devmcp::engine::title(webview).await.unwrap_or_default());
        }
        let _ = app.emit_to(EventTarget::webview(MAIN_WINDOW), "browser:page-title", PageTitlePayload { tab_id, title });
    }
}

#[cfg(test)]
mod page_title_tests {
    use super::tidy_page_title;

    #[test]
    fn a_page_title_is_one_trimmed_line_of_at_most_160_characters() {
        assert_eq!(tidy_page_title("  Facebook \n  – log in  "), "Facebook – log in");
        assert_eq!(tidy_page_title("   "), "");
        let long = "é".repeat(200);
        let cut = tidy_page_title(&long);
        assert_eq!(cut.chars().count(), 161);
        assert!(cut.ends_with('…'));
    }

    #[test]
    fn a_page_title_loses_bidi_overrides_zero_width_and_control_characters() {
        assert_eq!(tidy_page_title("\u{202E}gnp.exe\u{202C} Inv\u{200B}oice\u{7}\u{0}"), "gnp.exe Invoice");
        assert_eq!(tidy_page_title("\u{FEFF}\u{2066}x\u{2069}"), "x");
    }
}

// ── Public Tauri commands ─────────────────────────────────────────────────────

/// Open or focus a tab. Creates the webview if it does not exist yet.
///
/// `x`, `y`, `w`, `h` are in logical pixels relative to the main window's
/// content area. The frontend is responsible for passing the correct bounds
/// (e.g. the canvas area below the topbar).
///
/// `profile` picks the tab's cookie/storage jar (`commands/browser_profile.rs`);
/// omitted means the shared default store, exactly as before profiles. It only
/// applies when the webview is created: re-opening an existing tab with a
/// different profile is refused rather than silently ignored.
///
/// # Errors
///
/// A mounted streaming service's id, an invalid URL or profile, a profile the
/// platform cannot honour (or that the webview did not land on), or Tauri
/// failing to create or move the webview.
#[tauri::command]
#[allow(clippy::too_many_arguments, clippy::many_single_char_names, clippy::too_many_lines)] // the IPC shape: bounds are four scalars
pub async fn browser_tab_open(
    app: AppHandle,
    tab_id: String,
    url: Option<String>,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    profile: Option<super::browser_profile::ProfileRequest>,
) -> Result<(), String> {
    refuse_if_mounted_service(&tab_id, "browser_tab_open")?;
    // A panel the user had in its own window when Astral closed (#165) comes
    // back in that window: the canvas asks for it as it always does and Rust
    // puts it where it was, then tells the canvas (`browser:detached`).
    if app.get_webview(&label_for(&tab_id)).is_none() {
        if let Some(restored) = crate::tabwin::take_restore(&tab_id) {
            return crate::tabwin::restore_tab(&app, restored, url, profile).await;
        }
    }
    browser_tab_open_in(&app, tab_id, url, (x, y, w, h), profile, MAIN_WINDOW).await
}

/// [`browser_tab_open`] for a tab whose webview is to be a child of `parent`
/// (the main window, or a window of `crate::tabwin`). `bounds` are logical
/// pixels in that window's content area.
///
/// # Errors
///
/// As [`browser_tab_open`].
#[allow(clippy::too_many_lines)]
pub(crate) async fn browser_tab_open_in(
    app: &AppHandle,
    tab_id: String,
    url: Option<String>,
    bounds: (f64, f64, f64, f64),
    profile: Option<super::browser_profile::ProfileRequest>,
    parent: &str,
) -> Result<(), String> {
    let (x, y, w, h) = bounds;
    let app = app.clone();
    let target_url = normalize_url(url.as_deref().unwrap_or(""))?;
    let opened_with = target_url.clone();
    let label = label_for(&tab_id);
    let (profile, profile_label) = match &profile {
        Some(p) => {
            let (resolved, label) = p.resolve()?;
            (Some(resolved), label)
        }
        None => (chat_profile_for(&tab_id), None),
    };
    // Examples never share a persistent store (debug builds, see browser_profile).
    let profile = super::browser_profile::example_profile(profile);

    if let Some(webview) = app.get_webview(&label) {
        // Webview already exists — show it at the requested bounds and
        // optionally navigate to a new URL.
        if let Some(wanted) = &profile {
            let current = super::browser_profile::profile_of(&tab_id);
            if *wanted != current {
                return Err(format!(
                    "tab {tab_id} is open on profile {current:?}; a profile only applies when a tab is \
                     created, so close it and open it again to use {wanted:?}"
                ));
            }
        }
        // A tab in a window of its own is placed by that window, never by the canvas (#165).
        if !crate::tabwin::in_own_window(&tab_id) {
            webview
                .set_position(LogicalPosition::new(x, y))
                .map_err(|e| format!("set_position: {e}"))?;
            webview
                .set_size(LogicalSize::new(w.max(1.0), h.max(1.0)))
                .map_err(|e| format!("set_size: {e}"))?;
            // Tauri cannot move a Linux child webview (`crate::linux_panels`).
            #[cfg(target_os = "linux")]
            crate::linux_panels::set_bounds(&webview, x, y, w.max(1.0), h.max(1.0));
            super::browser_layers::follow_frame(&webview);
        }
        if url.is_some() {
            webview
                .navigate(target_url)
                .map_err(|e| format!("navigate: {e}"))?;
        }
        return Ok(());
    }

    // Webview does not exist — create it as a child of `parent` (the main
    // window unless `crate::tabwin` is placing an agent's or a restored tab).
    // `add_child` lives on the bare `Window`, not on `WebviewWindow`.
    let main_window: Window<tauri::Wry> = app
        .get_window(parent)
        .ok_or_else(|| format!("Window {parent} not found"))?;
    #[cfg(target_os = "linux")]
    let in_main = parent == MAIN_WINDOW;

    let tab_id_for_handler = tab_id.clone();
    let tab_id_for_popup = tab_id.clone();
    let app_for_handler = app.clone();

    let profile = profile.unwrap_or_default();
    let label_for_knobs = label.clone();
    // Ad blocking (#19): a tab whose first page will be blocked starts on about:blank so
    // the lists are on its controller before the first request; it navigates right
    // after (below). Its events for the blank page are not the tab's page.
    let block_first = crate::adblock::will_block_first_load(target_url.as_str());
    let holding_blank = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(block_first));
    let holding_for_handler = std::sync::Arc::clone(&holding_blank);
    let first_url = if block_first { url::Url::parse("about:blank").map_err(|e| e.to_string())? } else { target_url.clone() };
    let builder = WebviewBuilder::new(&label, WebviewUrl::External(first_url))
        .user_agent(browser_ua());
    // No `auto_resize`, in any window. Tauri's auto-resize keeps the child's rect
    // as fractions of the window and rescales it on every window resize, without
    // the canvas knowing; the canvas only sends a frame when its own rect changes,
    // so a window that resized after creation (a restored size, a maximize, right
    // after a relaunch) left the page too big and offset until the panel was
    // dragged. The canvas sets every panel's bounds itself, and a tabwin window
    // lays its own tab out below its chrome bar.
    let builder = builder
        // Without this, "Sign in with Google"/"Sign in with Apple" open nothing
        // at all. See `decide_new_window` for why `Allow` and not the reference
        // app's load-in-place.
        .on_new_window(move |url, features| {
            if decide_new_window(&url, &features) {
                // Tell the agent (if it reaches this tab) that a popup, which is not a tab, exists.
                crate::devmcp::popup_opened(&tab_id_for_popup, url.as_str());
                NewWindowResponse::Allow
            } else {
                NewWindowResponse::Deny
            }
        })
        .on_page_load(move |wv, payload| {
            use tauri::webview::PageLoadEvent;
            if holding_for_handler.load(std::sync::atomic::Ordering::SeqCst) {
                // The blank page a blocked tab starts on: not a page of the tab.
                if payload.url().as_str() == "about:blank" {
                    return;
                }
                holding_for_handler.store(false, std::sync::atomic::Ordering::SeqCst);
            }
            if matches!(payload.event(), PageLoadEvent::Started) {
                // Developer mode / DevTools drawer: drain the capture while
                // the old document is still there.
                crate::devmcp::page_load_started(&tab_id_for_handler);
                crate::devmcp::page_committed(&tab_id_for_handler, payload.url());
                // Ad blocker: the tab may have moved to a site with another setting.
                crate::adblock::page_committed(&app_for_handler, &tab_id_for_handler, payload.url().as_str());
                // Lets the UI apply a site's zoom before the page paints.
                let _ = app_for_handler.emit_to(
                    EventTarget::webview(MAIN_WINDOW),
                    "browser:page-loading",
                    PageLoadedPayload { tab_id: tab_id_for_handler.clone(), url: payload.url().to_string() },
                );
            }
            if matches!(payload.event(), PageLoadEvent::Finished) {
                let url = payload.url().to_string();
                // The address after redirects (some platforms report Started before them).
                crate::devmcp::page_committed(&tab_id_for_handler, payload.url());
                // Password manager: saved logins exist for this page (no secret in the event).
                crate::passwords::tabs::on_page_loaded(&app_for_handler, wv.clone(), tab_id_for_handler.clone(), &url);
                // Local history (#132): only normal user tabs, filtered in Rust.
                super::history::on_page_finished(wv.clone(), tab_id_for_handler.clone(), url.clone());
                let tid = tab_id_for_handler.clone();
                let app = app_for_handler.clone();
                let title_wv = wv.clone();
                crate::tabwin::page_changed(&app, &tab_id_for_handler);
                tauri::async_runtime::spawn(async move {
                    // Brief delay so document.title is populated by the page.
                    tokio::time::sleep(std::time::Duration::from_millis(60)).await;
                    let _ = app.emit_to(
                        EventTarget::webview(MAIN_WINDOW),
                        "browser:page-loaded",
                        PageLoadedPayload { tab_id: tid.clone(), url },
                    );
                    emit_page_title(&app, &title_wv, tid.clone()).await;
                    super::page_meta::emit_page_meta(&app, &title_wv, tid).await;
                });
            }
        });

    // The one place a panel can leave the default store, and it refuses
    // (rather than degrades) when the platform cannot honour the profile.
    let builder = super::browser_profile::apply(builder, &profile)?;

    let webview = main_window
        .add_child(
            builder,
            LogicalPosition::new(x, y),
            LogicalSize::new(w.max(1.0), h.max(1.0)),
        )
        .map_err(|e| format!("Failed to add child webview: {e}"))?;
    // Tauri packs a Linux child webview into the window's GtkBox, where it
    // cannot be placed; move it where it can (`crate::linux_panels`).
    #[cfg(target_os = "linux")]
    if in_main {
        crate::linux_panels::adopt(&webview, x, y, w.max(1.0), h.max(1.0));
    }
    // So `browser_layer_sync` can find this view among the window's (#166).
    super::browser_layers::tag(&webview);

    // Ad and tracker blocking (#19): only tabs built here are tracked, never a streaming
    // webview. Done before the registry insert moves `label`. A tab that starts blank gets
    // its lists queued here, waits for them to run, and only then loads its page.
    crate::adblock::tab_created(&app, &tab_id, &label, opened_with.as_str());
    if block_first {
        crate::adblock::settled(&webview).await;
        webview.navigate(target_url).map_err(|e| format!("navigate: {e}"))?;
    }

    // Read the playback knobs back off the live webview and say what they are.
    // `with_webview` lives on the built `Webview`, not on the builder, so this
    // necessarily runs after creation — which is also the only place the
    // *effective* values can be observed rather than assumed.
    //
    // macOS only: `PlatformWebview`'s accessors differ per platform and there is
    // no equivalent check for WebView2 or WebKitGTK today. A failure to dispatch
    // is logged and swallowed — a diagnostic must never be the reason a tab
    // fails to open.
    //
    // For a non-default profile the store check is not a diagnostic but a
    // gate: the tab is closed and the open refused if the webview is not on
    // the store it asked for (wry falls back to the default store silently).
    #[cfg(target_os = "macos")]
    {
        let (tx, rx) = tokio::sync::oneshot::channel();
        let expected = profile.clone();
        let dispatched = webview.with_webview(move |platform| {
            let _ = tx.send(verify_knobs_and_store(&platform, &label_for_knobs, &expected));
        });
        let verdict = match dispatched {
            Err(e) => Err(format!("could not inspect the new webview: {e}")),
            Ok(()) => match tokio::time::timeout(std::time::Duration::from_secs(5), rx).await {
                Ok(Ok(v)) => v,
                Ok(Err(_)) => Err("the webview went away before it could be inspected".to_owned()),
                Err(_) => Err("the webview could not be inspected within 5 s".to_owned()),
            },
        };
        if let Err(e) = verdict {
            if profile == astral_mcp::server::TabProfile::Default {
                tracing::warn!("browser: {e}");
            } else {
                tracing::error!(tab = %tab_id, ?profile, "browser: refusing the tab: {e}");
                let _ = webview.close();
                crate::adblock::tab_closed(&tab_id);
                return Err(format!("Astral could not put this tab on the {profile:?} profile ({e}), so it was not opened"));
            }
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        // No read-back on WebView2/WebKitGTK yet: the profile rests on the
        // builder knobs alone, and says so.
        if profile != astral_mcp::server::TabProfile::Default {
            tracing::info!(tab = %tab_id, ?profile, "browser: profile applied (not verifiable on this platform)");
        }
        let _ = (&webview, label_for_knobs);
    }

    if let astral_mcp::server::TabProfile::Project { id } = &profile {
        super::browser_profile::note_project_opened(id, profile_label.as_deref());
    }
    super::browser_profile::remember(&tab_id, profile);

    registry()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .insert(tab_id.clone(), label);

    // Developer mode: resolve an agent's pending open_tab, and install the
    // capture if this tab is one an agent may reach.
    crate::devmcp::tab_created(&tab_id, Some(&opened_with));

    // Password manager: the capture of submitted logins (macOS), for a tab
    // that can ever be eligible; eligibility is checked again at capture time.
    crate::passwords::tabs::install_capture(&app, &webview, &tab_id);

    Ok(())
}

/// The profile a tab gets when the caller names none. A tab Astral's chat
/// opened for itself (`panel-chat-*`, see `devmcp::open_tab_as`) is ephemeral,
/// so it never shares cookies with the user's signed-in panels; every other
/// tab stays `None`, i.e. the shared default store.
fn chat_profile_for(tab_id: &str) -> Option<astral_mcp::server::TabProfile> {
    tab_id.starts_with("panel-chat-").then_some(astral_mcp::server::TabProfile::Ephemeral)
}

/// Move a panel off-screen AND hide it, so WebKit/WebView2 stop rendering and
/// throttle timers instead of running the page at full speed out of sight
/// (except for a tab an agent drives: see below).
///
/// Linux keeps the off-screen move only: its panels live in a GtkOverlay whose
/// placement `linux_panels` owns, and `linux_panels_probe` has not been run
/// against a hidden child (not verified on Linux).
pub(crate) fn park_webview(webview: &tauri::Webview<tauri::Wry>) -> Result<(), String> {
    webview
        .set_position(LogicalPosition::new(HIDDEN_X, HIDDEN_Y))
        .map_err(|e| format!("set_position: {e}"))?;
    #[cfg(target_os = "linux")]
    crate::linux_panels::set_position(webview, HIDDEN_X, HIDDEN_Y);
    // A mounted streaming surface keeps playing audio out of sight (Mini TV),
    // so it is only moved, never hidden.
    //
    // A tab an agent drives is only moved too (#162): hidden, WebKit reports
    // `document.visibilityState === 'hidden'` and stops `requestAnimationFrame`
    // and throttles timers, which breaks a test of an animated page.
    #[cfg(not(target_os = "linux"))]
    if !webview.label().starts_with("astral-tab-streaming-app-") && !crate::devmcp::keeps_running(webview.label()) {
        if let Err(e) = webview.hide() {
            tracing::debug!("browser: webview.hide failed: {e}");
        }
    }
    Ok(())
}

/// Undo [`park_webview`] once real bounds are set again.
pub(crate) fn unpark_webview(webview: &tauri::Webview<tauri::Wry>) {
    #[cfg(not(target_os = "linux"))]
    if let Err(e) = webview.show() {
        tracing::debug!("browser: webview.show failed: {e}");
    }
    #[cfg(target_os = "linux")]
    let _ = webview;
}

/// Hide a specific tab's webview by moving it off-screen.
#[tauri::command]
pub async fn browser_tab_hide(app: AppHandle, tab_id: String) -> Result<(), String> {
    let label = label_for(&tab_id);
    // A streaming surface shown as a popover stays shown; it goes back
    // off-screen when it leaves mini mode (`commands/streaming_media.rs`).
    if super::streaming_media::defer_if_mini(
        &label,
        super::streaming_media::Intent::Hide { x: HIDDEN_X, y: HIDDEN_Y },
    ) {
        return Ok(());
    }
    // The canvas never parks a tab that lives in a window of its own (#165).
    if crate::tabwin::in_own_window(&tab_id) {
        return Ok(());
    }
    if let Some(webview) = app.get_webview(&label) {
        park_webview(&webview)?;
    }
    Ok(())
}

/// Hide ALL tab webviews (when the user goes back to canvas mode).
#[tauri::command]
pub async fn browser_tabs_hide_all(app: AppHandle) -> Result<(), String> {
    let labels: Vec<String> = registry().lock().unwrap().values().cloned().collect();
    for label in labels {
        if super::streaming_media::defer_if_mini(
            &label,
            super::streaming_media::Intent::Hide { x: HIDDEN_X, y: HIDDEN_Y },
        ) {
            continue;
        }
        if crate::tabwin::label_in_own_window(&label) {
            continue;
        }
        if let Some(webview) = app.get_webview(&label) {
            park_webview(&webview)?;
        }
    }
    Ok(())
}

/// Panels a test run sized to a viewport (#39), by webview label: the
/// viewport's CSS size, and the size the layout last asked for (restored
/// when the override ends).
type Override = ((f64, f64), Option<(f64, f64)>);

fn viewport_overrides() -> &'static Mutex<std::collections::HashMap<String, Override>> {
    static M: std::sync::OnceLock<Mutex<std::collections::HashMap<String, Override>>> = std::sync::OnceLock::new();
    M.get_or_init(|| Mutex::new(std::collections::HashMap::new()))
}

/// The size `browser_tab_set_bounds` gives a panel: the viewport's while a
/// run overrides it (the asked size is kept for later), else the asked one.
fn viewport_override_bounds(label: &str, asked: (f64, f64)) -> (f64, f64) {
    let mut m = viewport_overrides().lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    match m.get_mut(label) {
        Some((size, own)) => {
            *own = Some(asked);
            *size
        }
        None => asked,
    }
}

/// A panel resize done by [`set_viewport_override`], in logical pixels: the
/// size the panel is leaving and the one it was given.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct ViewportResize {
    pub from: (f64, f64),
    pub to: (f64, f64),
}

impl ViewportResize {
    /// Whether the page's width changes, so a caller has something to wait
    /// for. Compared in the panel's logical pixels, not against the page's
    /// `innerWidth`: on a zoomed page the two differ even when the panel
    /// keeps its width.
    #[must_use]
    pub fn changes_width(&self) -> bool {
        (self.from.0.max(1.0).round() - self.to.0.max(1.0).round()).abs() >= 1.0
    }
}

/// Size a browser panel to a viewport's CSS size (`Some`), or give it back
/// the size the layout wants (`None`). Only the size changes: the panel keeps
/// its position, and its device pixel ratio, touch and user agent stay the
/// system's (the caller reports them as not emulated).
///
/// Returns the resize it asked for, `None` when there was no size to restore
/// or apply. The resize is asynchronous: on WebKitGTK the allocation lands
/// on a later frame and the page sees it later still, so the caller waits.
pub(crate) fn set_viewport_override(app: &AppHandle, tab_id: &str, size: Option<(f64, f64)>) -> Result<Option<ViewportResize>, String> {
    let label = label_for(tab_id);
    let webview = app.get_webview(&label).ok_or_else(|| format!("Tab {tab_id} not found"))?;
    let scale = webview.window().scale_factor().unwrap_or(1.0);
    // On Linux the size the layout asked for (`linux_panels`), which is the
    // panel's own even while GTK has not allocated it yet.
    #[cfg(target_os = "linux")]
    let asked = crate::linux_panels::bounds(&label).map(|b| (b.w, b.h));
    #[cfg(not(target_os = "linux"))]
    let asked: Option<(f64, f64)> = None;
    let current = asked.or_else(|| {
        webview.size().ok().map(|s| {
            let l = s.to_logical::<f64>(scale);
            (l.width, l.height)
        })
    });
    let resize = {
        let mut m = viewport_overrides().lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        match size {
            Some(vp) => {
                let previous = m.get(&label).copied();
                let own = previous.and_then(|(_, own)| own).or(current);
                m.insert(label.clone(), (vp, own));
                previous.map(|(prev_vp, _)| prev_vp).or(current).map(|from| ViewportResize { from, to: vp })
            }
            None => m.remove(&label).and_then(|(vp, own)| own.map(|to| ViewportResize { from: vp, to })),
        }
    };
    let Some(ViewportResize { to: (w, h), .. }) = resize else { return Ok(None) };
    let (w, h) = (w.max(1.0), h.max(1.0));
    webview.set_size(LogicalSize::new(w, h)).map_err(|e| format!("set_size: {e}"))?;
    #[cfg(target_os = "linux")]
    {
        // `Webview::position()` is always (0, 0) on Linux (see
        // `linux_panels`): keep the position the layout asked for, parked
        // off-screen included.
        let (x, y) = match crate::linux_panels::bounds(&label) {
            Some(b) => (b.x, b.y),
            None => {
                let p = webview.position().map(|p| p.to_logical::<f64>(scale)).map_err(|e| format!("position: {e}"))?;
                (p.x, p.y)
            }
        };
        crate::linux_panels::set_bounds(&webview, x, y, w, h);
    }
    Ok(resize.map(|r| ViewportResize { to: (w, h), ..r }))
}

/// Resize / reposition the active tab to new bounds.
///
/// Called on window resize or layout changes (e.g. sidebar open/close).
/// `holes` (viewport CSS px, optional, macOS) are what Astral's HTML must show
/// through at the new frame; applied together with it.
#[tauri::command]
pub async fn browser_tab_set_bounds(
    app: AppHandle,
    tab_id: String,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    holes: Option<Vec<super::browser_layers::LayerRect>>,
) -> Result<(), String> {
    let label = label_for(&tab_id);
    // The canvas does not place a tab that lives in a window of its own (#165).
    if crate::tabwin::in_own_window(&tab_id) {
        return Ok(());
    }
    if super::streaming_media::defer_if_mini(&label, super::streaming_media::Intent::Bounds { x, y, w, h }) {
        return Ok(());
    }
    // A test run sized this panel to a viewport (#39): keep that size, and
    // remember the layout's own for when the run gives the panel back.
    let (w, h) = viewport_override_bounds(&label, (w, h));
    if let Some(webview) = app.get_webview(&label) {
        webview
            .set_position(LogicalPosition::new(x, y))
            .map_err(|e| format!("set_position: {e}"))?;
        webview
            .set_size(LogicalSize::new(w.max(1.0), h.max(1.0)))
            .map_err(|e| format!("set_size: {e}"))?;
        #[cfg(target_os = "linux")]
        crate::linux_panels::set_bounds(&webview, x, y, w.max(1.0), h.max(1.0));
        unpark_webview(&webview);
        // A masked panel (#166): cut its holes again at the new frame, with the
        // ones the canvas computed for it when it sent them (#185).
        super::browser_layers::follow_frame_with(&webview, holes);
    }
    Ok(())
}

/// Navigate a tab's webview to a new URL.
#[tauri::command]
pub async fn browser_tab_navigate(app: AppHandle, tab_id: String, url: String) -> Result<(), String> {
    refuse_if_mounted_service(&tab_id, "browser_tab_navigate")?;
    let label = label_for(&tab_id);
    let parsed = normalize_url(&url)?;
    match app.get_webview(&label) {
        Some(webview) => webview
            .navigate(parsed)
            .map_err(|e| format!("navigate: {e}")),
        None => Err(format!("Tab {tab_id} not found")),
    }
}

/// Close a tab — destroys its child webview.
///
/// Also closes a **mounted streaming service**, which is the point: a mounted
/// service is a tab webview, so it is torn down by the command that tears tabs
/// down rather than by a second one that has to be kept in step. The one thing
/// it needs beyond a panel is that `streaming_app`'s retreat target for the
/// label is dropped — otherwise a re-mount could bounce back to a page from
/// the previous session.
#[tauri::command]
pub async fn browser_tab_close(app: AppHandle, tab_id: String) -> Result<(), String> {
    let label = label_for(&tab_id);
    viewport_overrides().lock().unwrap_or_else(std::sync::PoisonError::into_inner).remove(&label);
    if let Some(webview) = app.get_webview(&label) {
        let _ = webview.close();
    }
    // Its window (an agent's, or the one a panel was detached to) goes with its last tab.
    crate::tabwin::on_tab_closed(&app, &tab_id);
    if let Ok(mut reg) = registry().lock() {
        reg.remove(&tab_id);
    }
    #[cfg(target_os = "linux")]
    crate::linux_panels::forget(&label);
    crate::devmcp::engine::forget(&label);
    super::streaming_app::forget_surface(&label);
    super::streaming_media::forget_mini(&label);
    super::streaming_media::forget(&app, &label);
    // An ephemeral tab's jar dies with its webview (and any popup it opened).
    crate::devmcp::private_tab_closing(&tab_id);
    super::browser_profile::forget(&tab_id);
    crate::devmcp::tab_closed(&tab_id);
    crate::adblock::tab_closed(&tab_id);
    crate::passwords::tab_closed(&tab_id);
    super::history::tab_closed(&tab_id);
    super::browser_find::forget(&tab_id);
    Ok(())
}

/// Smallest and largest page zoom a tab accepts (Safari's own range).
const ZOOM_MIN: f64 = 0.25;
const ZOOM_MAX: f64 = 5.0;

/// The factor a tab is actually given: clamped to `[0.25, 5.0]` and rounded to
/// two decimals so repeated steps do not drift (`0.1 + 0.2` style).
fn clamp_zoom(factor: f64) -> Result<f64, String> {
    if !factor.is_finite() {
        return Err("zoom factor must be a finite number".into());
    }
    Ok((factor.clamp(ZOOM_MIN, ZOOM_MAX) * 100.0).round() / 100.0)
}

/// Set a tab's native page zoom (`1.0` is 100%). Returns the factor applied.
///
/// Uses the webview's own zoom (WKWebView `pageZoom`, WebView2 `ZoomFactor`,
/// WebKitGTK `zoom_level`), so layout reflows like a browser's zoom rather than
/// scaling a bitmap. Main window only.
///
/// # Errors
///
/// A non-finite factor, an unknown tab, or the platform refusing the zoom.
#[tauri::command]
pub async fn browser_tab_set_zoom(
    caller: tauri::Webview,
    app: AppHandle,
    tab_id: String,
    factor: f64,
) -> Result<f64, String> {
    // Tab webviews are children of the main window, so the window label alone
    // would let a page's own webview through; check the calling webview.
    if caller.label() != MAIN_WINDOW && !crate::tabwin::caller_hosts(caller.label(), &tab_id) {
        return Err("browser_tab_set_zoom is only available to the main window".into());
    }
    let applied = clamp_zoom(factor)?;
    let webview = app
        .get_webview(&label_for(&tab_id))
        .ok_or_else(|| format!("Tab {tab_id} not found"))?;
    webview.set_zoom(applied).map_err(|e| format!("set_zoom: {e}"))?;
    Ok(applied)
}

/// Toggle DevTools on a specific tab's webview.
#[tauri::command]
pub async fn browser_tab_toggle_devtools(app: AppHandle, tab_id: String) -> Result<(), String> {
    let label = label_for(&tab_id);
    if let Some(webview) = app.get_webview(&label) {
        if webview.is_devtools_open() {
            webview.close_devtools();
        } else {
            inspector_opens_detached();
            webview.open_devtools();
        }
    }
    Ok(())
}

/// The user-defaults key WebKit reads, when an inspector opens, to decide
/// whether it docks into the inspected view's window
/// (`WebInspectorUIProxy::shouldOpenAttached`, page-group preferences). WebKit
/// writes it itself when the user docks or undocks the inspector.
#[cfg(target_os = "macos")]
const INSPECTOR_STARTS_ATTACHED: &str = "__WebInspectorPageGroupLevel1__.WebKit2InspectorStartsAttached";

/// Open every panel's Web Inspector in its own window (#28).
///
/// A *docked* inspector does not fit a child webview. Measured on macOS 27
/// with the real `browser_tab_open` → `browser_tab_toggle_devtools` path
/// (`examples/devtools_reload_probe.rs`): WebKit inserts the inspector into
/// the panel's superview — the main window's content view — across the
/// whole window width, shrinks the panel to a full-width strip above it,
/// and puts that frame back whenever Astral moves or resizes the panel; hiding
/// the panel (moved off-screen) stretched it to 100 200 pt. Astral positions
/// panels itself, so the two layouts fight on every bounds change. A detached
/// inspector leaves the panel's frame alone and was measured to stay open
/// across `browser_tab_navigate` (same URL), `browser_tab_hard_reload`,
/// `set_bounds` and hide/show. Setting the key right before `show` was
/// measured to take effect; calling `detach` right after `show` was not
/// (the attach happens later).
#[cfg(target_os = "macos")]
fn inspector_opens_detached() {
    use objc2_foundation::{NSString, NSUserDefaults};
    // `NSUserDefaults` is thread-safe; this writes one boolean in Astral's own
    // defaults domain.
    NSUserDefaults::standardUserDefaults().setBool_forKey(false, &NSString::from_str(INSPECTOR_STARTS_ATTACHED));
}

#[cfg(not(target_os = "macos"))]
fn inspector_opens_detached() {}

// ── Tests ─────────────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::{browser_ua, chat_profile_for, clamp_zoom, plist_short_version, FALLBACK_SAFARI_VERSION, WEBKIT_UA_PREFIX};
    use astral_mcp::server::TabProfile;

    #[test]
    fn zoom_is_clamped_and_rounded() {
        assert_eq!(clamp_zoom(1.0), Ok(1.0));
        assert_eq!(clamp_zoom(0.1), Ok(0.25));
        assert_eq!(clamp_zoom(9.0), Ok(5.0));
        assert_eq!(clamp_zoom(1.0 + 0.1 + 0.1 + 0.1), Ok(1.3));
        assert_eq!(clamp_zoom(1.2345), Ok(1.23));
        assert_eq!(clamp_zoom(-3.0), Ok(0.25));
        assert!(clamp_zoom(f64::NAN).is_err());
        assert!(clamp_zoom(f64::INFINITY).is_err());
        assert!(clamp_zoom(f64::NEG_INFINITY).is_err());
    }

    #[test]
    fn chat_tabs_default_to_an_ephemeral_profile() {
        assert_eq!(chat_profile_for("panel-chat-0123456789"), Some(TabProfile::Ephemeral));
        assert_eq!(chat_profile_for("panel-mcp-0123456789"), None);
        assert_eq!(chat_profile_for("panel-1"), None);
    }

    /// The shape of Safari's own `Info.plist`, which is XML — checked with
    /// `file(1)` rather than assumed, because a binary plist would make this
    /// parser return `None` and the fallback version apply.
    const SAFARI_PLIST: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
	<key>CFBundleName</key>
	<string>Safari</string>
	<key>CFBundleShortVersionString</key>
	<string>27.0.1</string>
	<key>CFBundleVersion</key>
	<string>21623.1.2.11.10</string>
</dict>
</plist>"#;

    #[test]
    fn reads_the_short_version_and_not_the_build_version() {
        // `CFBundleVersion` sits right after it and is a different number;
        // reading the wrong one would put `Version/21623.1.2.11.10` in a header.
        assert_eq!(plist_short_version(SAFARI_PLIST).as_deref(), Some("27.0.1"));
    }

    /// Anything that is not digits-and-dots is refused, because this value is
    /// spliced straight into a `User-Agent`. A newline or a quote reaching a
    /// header is the shape of a header-injection bug, and "it is Apple's own
    /// file" is not a guarantee about a file on the user's disk.
    #[test]
    fn refuses_anything_that_is_not_a_version_number() {
        for bad in [
            "<string>27.0\nX-Evil: 1</string>",
            "<string></string>",
            "<string>v27</string>",
            "<string>27.0 Safari/1</string>",
            "<string>\"27.0\"</string>",
            "<string>1234567890123456789</string>",
        ] {
            let xml = format!("<key>CFBundleShortVersionString</key>{bad}");
            assert_eq!(
                plist_short_version(&xml),
                None,
                "{bad} must not reach a User-Agent header"
            );
        }
    }

    #[test]
    fn a_plist_without_the_key_yields_nothing() {
        assert_eq!(plist_short_version("<plist><dict/></plist>"), None);
        assert_eq!(plist_short_version(""), None);
    }

    /// The UA is WebKit's own frozen prefix plus Safari's tokens, in that order
    /// and with exactly one space between the parts — measured against a real
    /// `WKWebView` (see [`browser_ua`]'s note) and pinned here so a stray double
    /// space or a missing `Safari/605.1.15` cannot ship.
    #[test]
    fn the_user_agent_is_the_frozen_prefix_plus_a_version() {
        let ua = browser_ua();
        assert!(
            ua.starts_with(WEBKIT_UA_PREFIX),
            "the UA must keep WebKit's genuine prefix byte-for-byte: {ua}"
        );
        let version = ua
            .strip_prefix(WEBKIT_UA_PREFIX)
            .and_then(|rest| rest.strip_prefix(" Version/"))
            .and_then(|rest| rest.strip_suffix(" Safari/605.1.15"))
            .expect("the UA must be <prefix> Version/<v> Safari/605.1.15");
        assert!(
            !version.is_empty() && version.chars().all(|c| c.is_ascii_digit() || c == '.'),
            "the Version token must be a bare version number, got {version:?}"
        );
        // On a host with no readable Safari this is the fallback, which must
        // still be a well-formed token rather than an empty one.
        assert!(!FALLBACK_SAFARI_VERSION.is_empty());
    }

    /// `browser_ua` caches in a `OnceLock`; two calls must not disagree.
    #[test]
    fn the_user_agent_is_stable() {
        assert_eq!(browser_ua(), browser_ua());
    }
}
