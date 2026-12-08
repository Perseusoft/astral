//! Streaming services as Astral surfaces — no URL bar, a closed host list, and
//! the session the user already has.
//!
//! Two surfaces, one table, one policy:
//!
//! | command | surface | lifecycle owner |
//! |---|---|---|
//! | [`streaming_app_mount`] | a **child webview inside the main window**, positioned by the frontend like a browser panel | `browser_tab_*` in `commands/browser.rs` |
//! | [`streaming_app_open`] | its **own OS window**, chromeless, native fullscreen | this module |
//!
//! `streaming_app_mount` is the primary one. "Casi, sólo que lo abrió en una
//! nueva ventana — tiene que abrirse como componente de Astral, no abrir una
//! nueva ventana": the contents were right and the container was not, so the
//! service now mounts where the browser panels mount. `streaming_app_open`
//! stays because it was built, measured and observed working on 2026-10-15
//! (`mediaTypesRequiringUserAction=0 elementFullscreen=true
//! popupsWithoutGesture=true defaultDataStore=true` on both Netflix and
//! Crunchyroll), and throwing away measured ground to make a point about
//! primacy would be a bad trade. It is the secondary choice, not the default.
//!
//! Everything below the container is shared, deliberately and by reuse rather
//! than by copy: [`STREAMING_APPS`] (the id→host table), [`verdict_for`] (the
//! host policy), `browser::browser_ua`, `browser::decide_new_window`,
//! `browser::verify_media_knobs`, and the default `WKWebsiteDataStore` that
//! makes a login made on one surface already be a login on the other.
//!
//! ## The contract the frontend calls
//!
//! ```ts
//! // Mounted inside Astral. Returns the tab id to drive it with.
//! const tabId = await invoke<string>('streaming_app_mount', {
//!   serviceId: 'crunchyroll', x: 0, y: 48, w: 1280, h: 752,
//! });
//! await invoke('browser_tab_set_bounds', { tabId, x: 0, y: 48, w: 900, h: 600 });
//! await invoke('browser_tab_hide', { tabId });
//! await invoke('browser_tab_close', { tabId });
//!
//! // Its own window. Returns void; nothing to drive.
//! await invoke('streaming_app_open', { serviceId: 'crunchyroll' });
//! ```
//!
//! * Commands: [`streaming_app_mount`] and [`streaming_app_open`], registered
//!   in `main.rs` as `commands::streaming_app::…`.
//! * `service_id` is spelled **`serviceId`** on the wire (`#[tauri::command]`
//!   renames arguments to camelCase by default — a call that passes
//!   `service_id` arrives as a missing-argument error). So are `x`, `y`, `w`,
//!   `h`, which are already single letters and so are unchanged.
//! * [`streaming_app_mount`] returns the **tab id** as a `string`. That id is
//!   not a secret and not opaque — it is `streaming-app-<serviceId>` — but the
//!   frontend should use the returned value rather than build it, because this
//!   module owns the spelling.
//! * [`streaming_app_open`] returns `void`. On failure, both return a `string`:
//!   either `"unknown streaming service: <id>"` or a sentence naming what the
//!   window system refused. Both are already written for a human and are safe
//!   to show.
//! * The eight ids are exactly the ids in `apps/desktop/src/lib/streaming-services.ts`
//!   — `netflix`, `prime-video`, `disney-plus`, `hbo-max`, `apple-tv-plus`,
//!   `crunchyroll`, `youtube`, `twitch`. [`the_table_matches_the_frontends`]
//!   fails the build if either side drifts.
//! * Idempotent. Calling it for a service whose window is already open focuses
//!   that window; it never builds a second one. The frontend does not need to
//!   track which services are open, and should not try.
//! * There is **no event** back. The window is a window: the user closes it,
//!   and closing it is enough for the next call to open a fresh one. Nothing is
//!   emitted to the main window, because nothing in the main window has to
//!   react.
//!
//! ## Why the argument is an id and not a URL
//!
//! A URL parameter would make this command a way to point a chrome-less window,
//! with a Safari user agent and the user's real cookie jar, at any host the
//! caller likes. Rust owns the table instead ([`STREAMING_APPS`]), so the set
//! of places an app window can ever be pointed is fixed at compile time, and
//! the worst a compromised frontend can do is open one of eight windows the
//! user could have opened from the menu. Same reasoning as
//! `crates/prism/src/video.rs`, where `frame_origin` is the single host a CSP
//! wrapper may frame.
//!
//! ## What the window is
//!
//! `WebviewWindowBuilder` with: the service's home URL, [`browser_ua`] (the
//! same measured Safari string the browser panels send — Crunchyroll serves a
//! FairPlay-capable player on the strength of it), the service name plus the
//! brand in the title, native fullscreen, and no Astral chrome of any kind
//! inside the window. The webview is on `WKWebsiteDataStore.default()`, which
//! is what makes a login survive a restart and what
//! `commands/web_session.rs`'s "signed in" probe reads — this module sets
//! neither `incognito` nor `data_store_identifier`, and
//! `tests/shipped_config.rs::the_browser_panels_use_the_default_data_store`
//! fails the build if anyone adds either.
//!
//! ## What the mounted surface is
//!
//! `WebviewBuilder` + `Window::add_child` on the main window — the same two
//! calls `browser_tab_open` makes, with the same `user_agent`, no
//! `auto_resize` (the canvas places it), the same `on_new_window`, and the same default data store.
//! What it adds is the host policy on `on_page_load` and the fact that its URL
//! comes from [`STREAMING_APPS`] rather than from the caller. What it drops is
//! the `browser:page-loaded` event: a mounted service has no URL bar and no
//! title strip, so there is nothing in the main window that has to react, and
//! an event nobody listens for is a contract that rots.
//!
//! Its label is `astral-tab-<tab id>`, where the tab id is
//! `streaming-app-<service id>` ([`MOUNT_TAB_PREFIX`]). That is not cosmetic
//! and it is the whole design: every `browser_tab_*` command except
//! `browser_tabs_hide_all` derives its target label from the tab id and then
//! calls `get_webview`, so a webview built under that label is already driven
//! by `browser_tab_set_bounds`, `browser_tab_hide`, `browser_tab_close` and
//! `browser_tab_toggle_devtools` with no new command and no second lifecycle to
//! keep in step. `browser_tabs_hide_all` is the one that needs the registry, so
//! this module registers there too (`browser::remember_tab`).
//!
//! The two commands that take a URL from TypeScript — `browser_tab_open` and
//! `browser_tab_navigate` — refuse a mounted id outright
//! (`browser::refuse_if_mounted_service`). See [`is_mounted_service_tab`].
//!
//! ## Three things that are easy to get wrong here, and what was done
//!
//! **The builder, and why the two commands disagree about `async`.**
//! [`streaming_app_open`] is **not** `async` and [`streaming_app_mount`] is,
//! and that asymmetry is deliberate rather than an oversight.
//!
//! `pip.rs` documents, from a measurement, that building a *window* off the
//! main thread on macOS does not fail — it *hangs*, with no log line and no
//! resolved promise, because an `async` Tauri command runs on the async
//! runtime's worker pool rather than on the thread AppKit will accept a window
//! from. So [`streaming_app_open`] is sync on purpose: `tauri-macros`
//! classifies a non-async command as `"sync"` and runs its body inline on the
//! thread that handles the IPC message, which is the main thread. It still
//! checks that it really is on the main thread rather than trusting the
//! classification, and bounces the build through `run_on_main_thread` if it is
//! not.
//!
//! A **child webview** is a different object. `Window::add_child` does not
//! create an `NSWindow`; it posts a message to the event loop and the webview
//! is attached there, which is why `browser_tab_open` has been `async` since it
//! was written and opens panels from the worker pool every day without hanging.
//! [`streaming_app_mount`] therefore matches `browser_tab_open`'s shape and not
//! its own sibling's — the thing it builds is the kind that is already proven
//! async-safe, and staying `async` keeps the IPC thread free while WebKit
//! works. Someone reading the two signatures side by side should read the
//! difference as "window" versus "child webview", not as a bug.
//!
//! **The media knobs.** `verify_media_knobs` is shared with the browser panels
//! and is not decoration: on 2026-10-14 it fired on every panel that opened,
//! reporting `isElementFullscreenEnabled == false` and repairing it. Without
//! it, the fullscreen button inside the player does nothing and the user blames
//! the service. The four values it must end up reporting, as measured, are
//! `mediaTypesRequiringUserAction=0 elementFullscreen=true
//! popupsWithoutGesture=true defaultDataStore=true`.
//!
//! **SSO.** `on_new_window` → `NewWindowResponse::Allow`, shared with the
//! panels via [`decide_new_window`]: "Sign in with Google"/"Sign in with Apple"
//! open a real popup window inside Astral instead of silently opening nothing.
//! Known and accepted limitation, already understood and not to be fixed here:
//! a popup opened this way cannot `window.close()` itself without a change in
//! `wry`, so the user closes the popup after signing in.
//!
//! ## The host list, and where it is enforced
//!
//! Per service, [`StreamingApp::allowed_hosts`] is a closed list of registrable
//! hosts, matched exactly as `WebModel.swift:72` matches them (`host == entry`
//! or `host.ends_with(".entry")`). A main-frame navigation to a host on the
//! list loads in place. One off the list is handed to the system browser and
//! the window goes back where it was — a support or store page must not hijack
//! the app window.
//!
//! The enforcement point is the **page-load (commit) hook, not the navigation
//! hook**, and that is a deliberate, measured choice. `wry`'s navigation
//! handler is called from `webView:decidePolicyForNavigationAction:` with
//! nothing but a URL string
//! (`wry-0.57.0/src/wkwebview/navigation.rs:49`, `…/class/wry_navigation_delegate.rs:114`):
//! it does not pass `navigationType`, so a user's click cannot be told apart
//! from a redirect, and it does not pass `targetFrame`, so a **top-level
//! navigation cannot be told apart from an iframe load**. Cancelling there
//! would therefore cancel the cross-origin iframes these sites are built out of
//! — reCAPTCHA, payment frames, Amazon's sign-in widgets — and the symptom
//! would be a login that cannot be completed. `on_page_load` is wired to
//! `didCommitNavigation`, which WebKit calls for the main frame only, so the
//! thing being judged there is always the document the user is looking at.
//!
//! The cost of enforcing at commit rather than at decide: the off-list page's
//! first request has already gone out and the document has started to render
//! before it is sent to the system browser. For a support page that is a flash;
//! it is the price of not breaking the frames that logins are made of.
//!
//! ## What is measured and what is guessed, per service
//!
//! Crunchyroll's list is **measured** — it is the list from
//! `crunchyEveryWhere` (`WebModel.swift:71`), which plays Crunchyroll and signs
//! in to it today. The other seven are **assumed**: derived from the service's
//! own registrable domain plus the shared SSO hosts, and not verified against a
//! real login. Each entry says so. An assumed list that is too narrow breaks a
//! login, so [`AUTH_SHAPED_MARKERS`] exists as the escape hatch, and the
//! per-service comments say which hosts are guesses so the next person knows
//! what to add rather than what to trust.

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

use tauri::{
    webview::{NewWindowResponse, PageLoadEvent},
    AppHandle, LogicalPosition, LogicalSize, Manager, WebviewBuilder, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, Window, WindowEvent,
};
use url::Url;

use super::browser::{browser_ua, decide_new_window};

/// Every app window's label starts with this. One window per service, and the
/// id is the rest of the label, so "is this service open?" is a question Tauri's
/// own window registry answers and this module keeps no second copy of.
pub const WINDOW_PREFIX: &str = "astral-app-";

/// Every mounted service's **tab id** starts with this, and its webview label is
/// therefore `astral-tab-streaming-app-<service id>`.
///
/// Two jobs. The first is that the id is derived and not passed, exactly as
/// [`WINDOW_PREFIX`] makes the window label derived: "is this service mounted?"
/// is a question Tauri's own webview registry answers from the id, and this
/// module keeps no second copy of the answer.
///
/// The second is that the whole prefix is **reserved** against
/// `browser_tab_open` and `browser_tab_navigate` — not just the eight ids that
/// exist today. Reserving only the live ids would mean that adding a ninth
/// service could collide with a panel a user already had open, and the collision
/// would be silent: `browser_tab_open` would have built a policy-less webview
/// under the label the mount then found "already open" and reused. The frontend
/// cannot trip the reservation by accident; its panel ids are `panel-…`
/// (`src/store/data.ts`).
pub const MOUNT_TAB_PREFIX: &str = "streaming-app-";

/// Opening geometry for the non-fullscreen state. The window opens in native
/// fullscreen; this is the frame the user drops into when they leave it.
const DEFAULT_WIDTH: f64 = 1_280.0;
const DEFAULT_HEIGHT: f64 = 800.0;
const MIN_WIDTH: f64 = 640.0;
const MIN_HEIGHT: f64 = 400.0;

/// How long the off-main-thread fallback waits for the main thread to answer.
///
/// Only reachable if Tauri ever stops running sync commands on the main thread.
/// A timeout rather than an unbounded wait because the one failure this module
/// must never reproduce is `pip.rs`'s: a command that neither succeeds nor
/// fails and leaves the caller's promise pending forever.
const MAIN_THREAD_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(10);

// ── The table ─────────────────────────────────────────────────────────────────

/// The hosts a sign-in can legitimately land on for *any* of these services.
///
/// **Measured for Crunchyroll only** — these are three of the seven entries in
/// `WebModel.swift:71`, a list that signs in to Crunchyroll with Google, Apple
/// and Facebook today. For the other seven services they are an assumption:
/// cheap insurance, because the cost of listing an SSO host a service never
/// uses is that one page loads in the app window instead of Safari, while the
/// cost of omitting one it does use is a login that cannot be finished.
///
/// Every entry of [`STREAMING_APPS`] repeats these three literally, and
/// [`every_service_admits_the_shared_sso_hosts`] fails the build if one stops
/// doing so.
///
/// The lists below repeat these literally rather than being composed from them,
/// so that each service's hosts can be read as one table entry instead of a
/// union the reader has to assemble. Read at runtime by
/// `commands/streaming_media.rs`, which *subtracts* them: a sign-in page has no
/// now-playing to report, so the media report channel is not opened to these
/// hosts (`capabilities/streaming-media.json`).
pub const SHARED_SSO_HOSTS: &[&str] = &["accounts.google.com", "appleid.apple.com", "facebook.com"];

/// One service: what it is called, where it opens, and where it may go.
#[derive(Debug, Clone, Copy)]
pub struct StreamingApp {
    /// Identical to the `id` in `apps/desktop/src/lib/streaming-services.ts`.
    pub id: &'static str,
    /// The brand, never translated. Goes in the window title.
    pub name: &'static str,
    /// The one URL this window is ever opened at.
    pub home: &'static str,
    /// Registrable hosts this window's main frame may navigate to. Never empty
    /// — see [`no_service_has_an_empty_host_list`].
    pub allowed_hosts: &'static [&'static str],
}

impl StreamingApp {
    /// This service's Tauri window label.
    #[must_use]
    pub fn window_label(&self) -> String {
        format!("{WINDOW_PREFIX}{}", self.id)
    }

    /// This service's **tab id** when it is mounted inside the main window.
    ///
    /// Returned to the frontend by [`streaming_app_mount`] and passed straight
    /// back to the `browser_tab_*` commands. Derived, never accepted.
    #[must_use]
    pub fn mount_tab_id(&self) -> String {
        format!("{MOUNT_TAB_PREFIX}{}", self.id)
    }

    /// The window title: the service, then the brand. The user asked for both,
    /// and this is the only string in the feature Rust owns — everything the
    /// frontend shows is the frontend's, including its translations.
    #[must_use]
    pub fn window_title(&self) -> String {
        format!("{} — Astral", self.name)
    }

    /// Is `host` on this service's list? Suffix-matched on a dot boundary, so
    /// `sso.crunchyroll.com` matches `crunchyroll.com` and
    /// `notcrunchyroll.com` does not. Exactly `WebModel.swift:72`.
    #[must_use]
    pub fn allows_host(&self, host: &str) -> bool {
        let host = host.trim_end_matches('.').to_ascii_lowercase();
        self.allowed_hosts.iter().any(|allowed| {
            let allowed = allowed.to_ascii_lowercase();
            host == allowed || host.ends_with(&format!(".{allowed}"))
        })
    }
}

/// The eight, in the order `streaming-services.ts` lists them.
///
/// Read the `MEASURED` / `ASSUMED` note on each one before trusting its hosts.
/// Only main-frame URLs are ever judged against these lists (see the module
/// note), so asset and CDN hosts are deliberately absent: they arrive as
/// subresources, which this policy never sees, and listing them would suggest
/// the list had been verified when it has not.
pub const STREAMING_APPS: &[StreamingApp] = &[
    StreamingApp {
        id: "netflix",
        name: "Netflix",
        home: "https://www.netflix.com",
        // ASSUMED. `netflix.com` is the only host here that is certain — it is
        // the domain in `streaming-services.ts` and the domain the sign-in form
        // lives on (`www.netflix.com/login`). Netflix offers no third-party SSO
        // today, so the shared three are uniformity rather than need. Nothing
        // here was checked against a real login.
        allowed_hosts: &[
            "netflix.com",
            "accounts.google.com",
            "appleid.apple.com",
            "facebook.com",
        ],
    },
    StreamingApp {
        id: "prime-video",
        name: "Prime Video",
        home: "https://www.primevideo.com",
        // ASSUMED, and the likeliest entry in this table to be wrong. Prime
        // Video hands sign-in to the user's *marketplace* domain, and there is
        // one per country. The common ones are listed; a user whose marketplace
        // is missing (amazon.nl, amazon.se, amazon.pl, amazon.sa, …) will have
        // their login bounced to Safari, which is the failure to expect first
        // and the list to extend first. `aiv-cdn.net` and `media-amazon.com`
        // are omitted on purpose: assets, never a main frame.
        allowed_hosts: &[
            "primevideo.com",
            "amazon.com",
            "amazon.co.uk",
            "amazon.de",
            "amazon.es",
            "amazon.fr",
            "amazon.it",
            "amazon.ca",
            "amazon.com.mx",
            "amazon.com.br",
            "amazon.co.jp",
            "amazon.in",
            "amazon.com.au",
            "accounts.google.com",
            "appleid.apple.com",
            "facebook.com",
        ],
    },
    StreamingApp {
        id: "disney-plus",
        name: "Disney+",
        home: "https://www.disneyplus.com",
        // ASSUMED. `disneyplus.com` is certain; `disney-plus.net`,
        // `bamgrid.com` and `dssott.com` are Disney Streaming's own domains and
        // are listed because the sign-in flow is known to move between Disney
        // properties, not because any of them was seen carrying a main frame.
        allowed_hosts: &[
            "disneyplus.com",
            "disney-plus.net",
            "disney.com",
            "bamgrid.com",
            "dssott.com",
            "accounts.google.com",
            "appleid.apple.com",
            "facebook.com",
        ],
    },
    StreamingApp {
        id: "hbo-max",
        name: "HBO Max",
        home: "https://www.max.com",
        // ASSUMED. `max.com` is certain and is the post-rebrand domain;
        // `hbomax.com` only redirects to it, and is listed so a bookmark or an
        // email link does not get thrown to Safari mid-redirect. `hbo.com` and
        // `discomax.com` are guesses about where account and auth pages live.
        allowed_hosts: &[
            "max.com",
            "hbomax.com",
            "hbo.com",
            "discomax.com",
            "accounts.google.com",
            "appleid.apple.com",
            "facebook.com",
        ],
    },
    StreamingApp {
        id: "apple-tv-plus",
        name: "Apple TV+",
        home: "https://tv.apple.com",
        // ASSUMED. `apple.com` is listed as a whole registrable domain rather
        // than just `tv.apple.com`, because an Apple ID sign-in hops between
        // `idmsa.apple.com`, `appleid.apple.com` and `iforgot.apple.com` and a
        // list that named only the first would break on the second. The price
        // is that Apple's store and support pages load in the app window
        // instead of Safari. `icloud.com`, `cdn-apple.com` and `mzstatic.com`
        // are guesses.
        allowed_hosts: &[
            "apple.com",
            "icloud.com",
            "cdn-apple.com",
            "mzstatic.com",
            "accounts.google.com",
            "appleid.apple.com",
            "facebook.com",
        ],
    },
    StreamingApp {
        id: "crunchyroll",
        name: "Crunchyroll",
        home: "https://www.crunchyroll.com",
        // MEASURED. Verbatim from `WebModel.swift:71` in
        // `~/Develop/PerseuSoft/GitHub/crunchyEveryWhere` — the Swift app that
        // plays Crunchyroll and signs in to it today. `sso.crunchyroll.com` is
        // redundant under suffix matching and is kept so this reads as a copy
        // of a working list rather than an edited one.
        allowed_hosts: &[
            "crunchyroll.com",
            "sso.crunchyroll.com",
            "crunchyroll.net",
            "vrv.co",
            "accounts.google.com",
            "appleid.apple.com",
            "facebook.com",
        ],
    },
    StreamingApp {
        id: "youtube",
        name: "YouTube",
        home: "https://www.youtube.com",
        // ASSUMED, with one exception: `accounts.google.com` is where a Google
        // sign-in lands, and that host is measured — it is in Crunchyroll's
        // working list. `google.com` is listed whole because the consent and
        // "choose an account" steps move across `google.com` subdomains.
        // `youtu.be`, `youtube-nocookie.com`, `googleusercontent.com` and
        // `gstatic.com` are guesses.
        allowed_hosts: &[
            "youtube.com",
            "youtu.be",
            "youtube-nocookie.com",
            "google.com",
            "googleusercontent.com",
            "gstatic.com",
            "accounts.google.com",
            "appleid.apple.com",
            "facebook.com",
        ],
    },
    StreamingApp {
        id: "twitch",
        name: "Twitch",
        home: "https://www.twitch.tv",
        // ASSUMED. `twitch.tv` is certain. `amazon.com` is listed because
        // Twitch offers "log in with Amazon" and that flow leaves twitch.tv;
        // which Amazon marketplace it uses was not checked. `ttvnw.net`,
        // `jtvnw.net`, `twitchcdn.net` and `twitchsvc.net` are Twitch's own
        // service domains and are guesses as far as main-frame use goes.
        allowed_hosts: &[
            "twitch.tv",
            "ttvnw.net",
            "jtvnw.net",
            "twitchcdn.net",
            "twitchsvc.net",
            "amazon.com",
            "accounts.google.com",
            "appleid.apple.com",
            "facebook.com",
        ],
    },
];

/// The service with this id, or `None`.
#[must_use]
pub fn app_for(service_id: &str) -> Option<&'static StreamingApp> {
    STREAMING_APPS.iter().find(|app| app.id == service_id)
}

/// Does this **tab id** name a mounted streaming service?
///
/// True for the whole [`MOUNT_TAB_PREFIX`] namespace, including ids for services
/// that do not exist — see that constant for why the reservation is the prefix
/// and not the table. Read by `commands/browser.rs` to refuse the two
/// `browser_tab_*` commands that take a URL from TypeScript.
#[must_use]
pub fn is_mounted_service_tab(tab_id: &str) -> bool {
    tab_id.starts_with(MOUNT_TAB_PREFIX)
}

// ── The host policy ───────────────────────────────────────────────────────────

/// Substrings that mark a URL as part of a sign-in flow, and the reason this
/// escape hatch exists at all.
///
/// Seven of the eight host lists in [`STREAMING_APPS`] are guesses, and the way
/// a guessed list fails is specific: a login redirects through one host nobody
/// wrote down, that host gets thrown to Safari, and the user is left with a
/// half-finished sign-in in the wrong browser and an app window that has gone
/// back to the home page. That is strictly worse than letting an unlisted page
/// load.
///
/// So a main-frame URL whose path or query looks like an auth step is allowed
/// through even when its host is off the list — and said out loud at `warn`, as
/// the exact line someone will need when they come to turn one of those
/// `ASSUMED` comments into a `MEASURED` one. Matched against the path and query
/// only, never the host: `facebook.com/…` must not be let in by the letters in
/// its own name.
const AUTH_SHAPED_MARKERS: &[&str] = &[
    "oauth",
    "openid",
    "/auth",
    "authorize",
    "login",
    "signin",
    "sign-in",
    "sign_in",
    "/sso",
    "saml",
    "redirect_uri",
    "callback",
    "idp",
    "two-factor",
    "mfa",
];

/// What to do with a main-frame URL.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Verdict {
    /// On the list — or auth-shaped enough that bouncing it would be worse than
    /// loading it. Stays in the app window.
    LoadInPlace,
    /// Off the list. Goes to the system browser, and the window goes back to
    /// where it was.
    SendToSystemBrowser,
}

/// Judge one main-frame URL for one service. Pure, and the only place the rule
/// lives — the window wiring below does what this says and decides nothing.
///
/// `about:`, `data:` and `blob:` documents have no host to judge and are left
/// alone: WebKit commits `about:blank` in the course of ordinary page setup,
/// and bouncing that would mean bouncing the service's own page load.
#[must_use]
pub fn verdict_for(service: &StreamingApp, url: &Url) -> Verdict {
    if !matches!(url.scheme(), "http" | "https") {
        return Verdict::LoadInPlace;
    }
    let Some(host) = url.host_str() else {
        return Verdict::LoadInPlace;
    };
    if service.allows_host(host) {
        return Verdict::LoadInPlace;
    }
    if looks_like_an_auth_step(url) {
        tracing::warn!(
            service = service.id,
            host,
            "a sign-in step landed on a host that is not on {}'s allow-list. It was \
             allowed through because bouncing a login to the system browser is worse \
             than loading an unlisted page — but this host belongs in \
             `STREAMING_APPS`, and this line is the evidence for adding it",
            service.id
        );
        return Verdict::LoadInPlace;
    }
    Verdict::SendToSystemBrowser
}

/// Does this URL's path or query look like part of a sign-in? Host excluded on
/// purpose — see [`AUTH_SHAPED_MARKERS`].
fn looks_like_an_auth_step(url: &Url) -> bool {
    let mut haystack = url.path().to_ascii_lowercase();
    if let Some(query) = url.query() {
        haystack.push('?');
        haystack.push_str(&query.to_ascii_lowercase());
    }
    AUTH_SHAPED_MARKERS
        .iter()
        .any(|marker| haystack.contains(marker))
}

// ── Where a bounced window goes back to ───────────────────────────────────────

/// The last main-frame URL each surface was allowed to be on.
///
/// The only state this module keeps, and it exists for one reason: when an
/// off-list page is sent to the system browser, the surface has to go *back*,
/// and going back to the service's home page would throw away whatever the user
/// was watching or reading. Keyed by **webview label**, which is what makes one
/// map serve both surfaces — `astral-app-<id>` for a window and
/// `astral-tab-streaming-app-<id>` for a mount. Cleared when the window is
/// destroyed, or when `browser_tab_close` tears the mount down.
fn last_allowed() -> &'static Mutex<HashMap<String, String>> {
    static LAST: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
    LAST.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Remember where the surface is, for the next bounce. A poisoned lock is not
/// worth failing a page load over — the consequence is a bounce that lands on
/// the home page instead of the previous page.
fn remember_allowed(label: &str, url: &Url) {
    if let Ok(mut map) = last_allowed().lock() {
        map.insert(label.to_owned(), url.to_string());
    }
}

/// Where to put the surface after a bounce: the last page it was allowed on, or
/// the service's home page on its first navigation.
fn retreat_target(label: &str, service: &StreamingApp) -> String {
    last_allowed()
        .lock()
        .ok()
        .and_then(|map| map.get(label).cloned())
        .unwrap_or_else(|| service.home.to_owned())
}

/// Drop the retreat target for a surface that no longer exists.
///
/// `pub(crate)` because the mounted surface is closed by `browser_tab_close`,
/// not by anything in this module — the whole point of sharing the tab
/// lifecycle. Harmless, and a no-op, for a label that was never a streaming
/// surface, which is why `browser_tab_close` can call it unconditionally
/// instead of asking first.
pub(crate) fn forget_surface(label: &str) {
    if let Ok(mut map) = last_allowed().lock() {
        map.remove(label);
    }
}

// ── The commands ───────────────────────────────────────────────────────────────

/// Mount a streaming service **inside the main window**, as one of Astral's own
/// surfaces, and return the tab id that drives it.
///
/// This is the primary way to open a service. `x`, `y`, `w`, `h` are logical
/// pixels relative to the main window's content area, exactly as
/// `browser_tab_open` takes them — the frontend positions this over its
/// placeholder div and clips it to the canvas, the same machinery that already
/// positions browser panels.
///
/// ## What the returned tab id is for
///
/// Everything after the mount. The webview's label is
/// `astral-tab-<returned id>`, which is the only thing `browser_tab_set_bounds`,
/// `browser_tab_hide`, `browser_tabs_hide_all`, `browser_tab_close` and
/// `browser_tab_toggle_devtools` need, so all five already work on a mounted
/// service and there is no second lifecycle to keep in step with the panel one.
/// That was the explicit goal: this repository has been bitten by a surface
/// whose lifecycle was written out twice.
///
/// The two that are **refused**, by `browser::refuse_if_mounted_service`, are
/// `browser_tab_open` and `browser_tab_navigate` — the two that take a URL from
/// TypeScript. A mounted service's URL comes from [`STREAMING_APPS`], and
/// `service_id` is the only thing the frontend gets to pass; otherwise this
/// command would be a way to point a Safari-UA webview sitting on the user's
/// real cookie jar at any host the caller liked.
///
/// ## Idempotent
///
/// Called again for a service that is already mounted, it repositions that
/// webview and returns the same id. It never builds a second one and never
/// re-navigates — re-navigating would throw the user out of whatever they were
/// watching, and "mount" is called on every layout change. The frontend does
/// not need to track which services are mounted, and should not try.
///
/// ## No event comes back
///
/// Nothing is emitted. `browser_tab_open` emits `browser:page-loaded` so a URL
/// bar and a tab title can follow the page; a mounted service has neither, so
/// there is nothing in the main window that has to react. An event nobody
/// listens for is a contract that rots.
///
/// ## `async`, unlike its sibling
///
/// Deliberate. See the module note: a child webview is attached by the event
/// loop and `browser_tab_open` has opened panels from the async worker pool
/// since it was written, whereas `WebviewWindowBuilder::build` off the main
/// thread on macOS *hangs*, which is why [`streaming_app_open`] is sync. The
/// asymmetry is "child webview versus window", not an oversight.
///
/// # Errors
///
/// A human-readable sentence, safe to show: `service_id` is not one of the
/// eight ids (the message lists the ones that are), the main window could not
/// be found, the service's own home URL did not parse, or the webview system
/// refused to attach or reposition the child.
#[tauri::command]
pub async fn streaming_app_mount(
    app: AppHandle,
    service_id: String,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
) -> Result<String, String> {
    let service = app_for(&service_id).ok_or_else(|| unknown_service(&service_id, "mount"))?;

    let tab_id = service.mount_tab_id();
    let label = super::browser::label_for(&tab_id);
    let position = LogicalPosition::new(x, y);
    // A zero- or negative-sized child webview is what the frontend sends on the
    // frame before layout has settled, and `wry` does not like it. One logical
    // pixel is the same floor `browser_tab_open` uses.
    let size = LogicalSize::new(w.max(1.0), h.max(1.0));

    if let Some(existing) = app.get_webview(&label) {
        // In mini mode the surface is a popover and stays where the popover
        // is; the layout's bounds are kept for when it leaves mini mode.
        if super::streaming_media::defer_if_mini(
            &label,
            super::streaming_media::Intent::Bounds { x, y, w, h },
        ) {
            super::browser::remember_tab(tab_id.clone(), label);
            return Ok(tab_id);
        }
        existing
            .set_position(position)
            .map_err(|e| format!("could not move the {} surface: {e}", service.name))?;
        existing
            .set_size(size)
            .map_err(|e| format!("could not resize the {} surface: {e}", service.name))?;
        #[cfg(target_os = "linux")]
        crate::linux_panels::set_bounds(&existing, x, y, size.width, size.height);
        // Re-registering is how a mount survives a `browser_tab_close` followed
        // by a mount of the same service: `close` removes the registry entry but
        // the webview may still be alive for a moment, and a surface missing
        // from the registry is a surface `browser_tabs_hide_all` would skip.
        super::browser::remember_tab(tab_id.clone(), label);
        tracing::debug!(service = service.id, "re-mounted an already-open streaming surface");
        return Ok(tab_id);
    }

    let home = Url::parse(service.home)
        .map_err(|e| format!("{}'s home URL is not a URL: {e}", service.name))?;

    // `add_child` lives on the bare `Window`, not on `WebviewWindow`.
    let main_window: Window<tauri::Wry> = app
        .get_window(super::browser::MAIN_WINDOW)
        .ok_or("the main window was not found, so there is nothing to mount into")?;

    let service_for_pages = *service;
    let label_for_pages = label.clone();

    let builder = WebviewBuilder::new(&label, WebviewUrl::External(home))
        // The measured Safari string the browser panels send. Crunchyroll serves
        // a FairPlay-capable player on the strength of it; `commands/browser.rs`
        // owns the string and the reasoning.
        .user_agent(browser_ua())
        // No `auto_resize`: Tauri rescales the child to window size x fraction on
        // every window resize without the canvas knowing, so after a relaunch the
        // page was too big and offset (#190). The canvas, the mini player and the
        // now-playing popover all set explicit bounds.
        // "El logear se tiene que abrir internamente en Astral, no salir de
        // allí." Without this, `wry`'s WKUIDelegate returns nil and a
        // "Sign in with Google" popup opens *nothing at all*, silently.
        .on_new_window(move |url, features| {
            if decide_new_window(&url, &features) {
                NewWindowResponse::Allow
            } else {
                NewWindowResponse::Deny
            }
        })
        // The closed host list, judged on the main frame only, and judged here
        // rather than in `on_navigation` because `wry` discards `targetFrame`
        // there and an iframe cannot be told from a top-level navigation — see
        // the module note. Cancelling in `on_navigation` would kill reCAPTCHA,
        // Amazon's sign-in widgets and payment frames.
        .on_page_load(move |webview, payload| {
            if !matches!(payload.event(), PageLoadEvent::Started) {
                super::streaming_media::surface_loaded(webview.app_handle(), &label_for_pages);
                return;
            }
            // The previous document's media is gone with it.
            super::streaming_media::surface_navigated(webview.app_handle(), &label_for_pages);
            apply_host_policy(&label_for_pages, &service_for_pages, payload.url(), |target| {
                webview.navigate(target)
            });
        })
        // What is playing, for the top bar, the media keys and the popover.
        // Every frame, because players live in cross-origin iframes; see
        // `commands/streaming_media.rs` for what the page can and cannot do
        // with it.
        .initialization_script_for_all_frames(super::streaming_media::PROBE_JS)
        // Nothing is dropped onto a streaming service, and the webview's drag
        // drop handler otherwise swallows drops meant for the canvas behind it.
        .disable_drag_drop_handler();

    let webview = main_window
        .add_child(builder, position, size)
        .map_err(|e| format!("could not mount the {} surface: {e}", service.name))?;
    // See `browser_tab_open`: a Linux child webview has to be moved out of the
    // window's GtkBox to be placed (`crate::linux_panels`).
    #[cfg(target_os = "linux")]
    crate::linux_panels::adopt(&webview, x, y, size.width, size.height);

    verify_mount_knobs(&webview, &label);

    // Both places, for the reason `browser::registry` documents: the label makes
    // the per-id commands work, and the registry entry is what adds this surface
    // to `browser_tabs_hide_all`'s sweep.
    super::browser::remember_tab(tab_id.clone(), label.clone());
    crate::devmcp::tab_created(&tab_id, None);

    tracing::info!(
        service = service.id,
        label = %label,
        tab_id = %tab_id,
        home = service.home,
        hosts = service.allowed_hosts.len(),
        "mounted a streaming service inside the main window"
    );
    Ok(tab_id)
}

/// The refusal both commands give for an id that is not in the table, and the
/// one place its wording lives.
///
/// Says which ids *are* known, because the caller that got this wrong is a
/// frontend list that drifted from [`STREAMING_APPS`], and the message is the
/// fastest way to see how. `surface` names what was refused so a log line
/// distinguishes a bad id passed to the mount from one passed to the window.
fn unknown_service(service_id: &str, surface: &str) -> String {
    tracing::warn!(service_id, surface, "refused a streaming surface for an unknown service id");
    format!(
        "unknown streaming service: {service_id}. The ids Rust knows are: {}",
        STREAMING_APPS.iter().map(|a| a.id).collect::<Vec<_>>().join(", ")
    )
}

/// Open a streaming service as its own Astral window, or focus the one that is
/// already open.
///
/// **Not `async`, and that is load-bearing** — see the module note. The whole
/// body must run on the main thread, because `WebviewWindowBuilder::build`
/// hangs forever off it on macOS.
///
/// # Errors
///
/// A human-readable sentence, safe to show, in three cases: `service_id` is not
/// one of the eight ids (the message lists the ones that are), the window
/// system refused to build or focus the window, or — only if Tauri ever stops
/// running sync commands on the main thread — the main thread did not answer
/// within [`MAIN_THREAD_TIMEOUT`].
///
/// Takes `AppHandle` and `String` by value because that is what
/// `#[tauri::command]` passes; neither is a copy this function chose to make.
#[tauri::command]
pub fn streaming_app_open(app: AppHandle, service_id: String) -> Result<(), String> {
    let service = app_for(&service_id).ok_or_else(|| unknown_service(&service_id, "app window"))?;

    let label = service.window_label();

    if let Some(existing) = app.get_webview_window(&label) {
        // `show`, `unminimize` and `set_focus` are proxied to the event loop by
        // Tauri, so they are safe from anywhere. "Open Netflix" pressed twice
        // must not mean two Netflix windows.
        existing.show().ok();
        existing.unminimize().ok();
        existing
            .set_focus()
            .map_err(|e| format!("could not focus the {} window: {e}", service.name))?;
        tracing::info!(service = service.id, "focused the existing app window");
        return Ok(());
    }

    if on_main_thread() {
        return build_app_window(&app, service);
    }

    // Unreachable as long as Tauri runs sync commands on the main thread, which
    // is what `tauri-macros` does today (`ExecutionContext::Blocking` →
    // `kind = "sync"`, body run inline on the IPC thread). If that ever
    // changes, this is the difference between a hung promise and a window.
    tracing::warn!(
        "streaming_app_open ran off the main thread — building the window through \
         run_on_main_thread instead. Tauri's sync-command execution model has changed."
    );
    let (tx, rx) = std::sync::mpsc::channel::<Result<(), String>>();
    let app_for_main = app.clone();
    let service = *service;
    app.run_on_main_thread(move || {
        let _ = tx.send(build_app_window(&app_for_main, &service));
    })
    .map_err(|e| format!("could not reach the main thread to open the window: {e}"))?;
    rx.recv_timeout(MAIN_THREAD_TIMEOUT)
        .map_err(|_| "the main thread did not answer the window request".to_string())?
}

/// Build the window. **Main thread only** — see [`streaming_app_open`].
fn build_app_window(app: &AppHandle, service: &StreamingApp) -> Result<(), String> {
    let home = Url::parse(service.home)
        .map_err(|e| format!("{}'s home URL is not a URL: {e}", service.name))?;
    let label = service.window_label();

    let service_for_pages = *service;
    let label_for_pages = label.clone();

    let window = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(home))
        .title(service.window_title())
        // The whole point of the feature: a service as an app, not a page. No
        // URL bar, no tab strip, no Astral chrome inside the window — the
        // window *is* the service.
        .inner_size(DEFAULT_WIDTH, DEFAULT_HEIGHT)
        .min_inner_size(MIN_WIDTH, MIN_HEIGHT)
        .resizable(true)
        // Opens filling the screen, which is what was asked for. Tauri maps
        // this to `Fullscreen::Borderless(None)`
        // (`tauri-runtime-wry/src/lib.rs:1025`) rather than to a window the
        // user has to zoom. `inner_size` above is the frame they drop into when
        // they leave fullscreen, not the frame they start in.
        .fullscreen(true)
        .center()
        // Measured on the wire as `Version/27.0.1 Safari/605.1.15`. Crunchyroll
        // serves a FairPlay-compatible player on the strength of this string;
        // `commands/browser.rs` owns it and the reasoning behind it.
        .user_agent(browser_ua())
        // "El logear se tiene que abrir internamente en Astral, no salir de
        // allí." Without this, a WKWebView with no `uiDelegate` answer returns
        // nil and the SSO popup opens *nothing at all*, silently.
        .on_new_window(move |url, features| {
            if decide_new_window(&url, &features) {
                NewWindowResponse::Allow
            } else {
                NewWindowResponse::Deny
            }
        })
        // The closed host list, judged on the main frame only. See the module
        // note for why this is here and not in `on_navigation`.
        .on_page_load(move |window, payload| {
            if !matches!(payload.event(), PageLoadEvent::Started) {
                return;
            }
            super::streaming_media::surface_navigated(window.app_handle(), &label_for_pages);
            apply_host_policy(&label_for_pages, &service_for_pages, payload.url(), |target| {
                window.navigate(target)
            });
        })
        // The same media probe the mounted surface gets.
        .initialization_script_for_all_frames(super::streaming_media::PROBE_JS)
        // Nothing is dropped onto a streaming service, and the webview's drag
        // drop handler otherwise swallows drops meant for the window behind it.
        // The same decision as `dragDropEnabled: false` on the main window.
        .disable_drag_drop_handler()
        .build()
        .map_err(|e| format!("could not open the {} window: {e}", service.name))?;

    verify_window_knobs(&window, &label);
    crate::devmcp::tab_created(&label, None);

    // Closing the window releases the service, so it can be opened again. The
    // label itself is released by Tauri on `Destroyed`; this hook only drops
    // the retreat target, and it is wired on `Destroyed` rather than on a close
    // button so that *every* route out — the red button, ⌘W, the window
    // manager, quitting Astral — goes through one place.
    let label_for_event = label.clone();
    let service_id = service.id;
    let app_for_event = app.clone();
    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            forget_surface(&label_for_event);
            super::streaming_media::forget(&app_for_event, &label_for_event);
            crate::devmcp::tab_closed(&label_for_event);
            tracing::info!(service = service_id, "app window closed");
        }
    });

    tracing::info!(
        service = service.id,
        label = %label,
        home = service.home,
        hosts = service.allowed_hosts.len(),
        "opened a streaming app window"
    );
    Ok(())
}

/// Do what [`verdict_for`] says about the document that just committed.
///
/// Takes the retreat as a closure rather than a surface, because the two
/// surfaces are two unrelated Tauri types with the same method:
/// `WebviewWindow::navigate` and `Webview::navigate`. A closure is cheaper than
/// a trait for one call, and it keeps the policy itself in one body — the rule
/// must not be able to differ between a window and a mount, because the host
/// list is the security story and two copies of it would be two stories.
fn apply_host_policy(
    label: &str,
    service: &StreamingApp,
    url: &Url,
    navigate: impl FnOnce(Url) -> tauri::Result<()>,
) {
    match verdict_for(service, url) {
        Verdict::LoadInPlace => remember_allowed(label, url),
        Verdict::SendToSystemBrowser => {
            let retreat = retreat_target(label, service);
            tracing::info!(
                service = service.id,
                label,
                host = url.host_str().unwrap_or("?"),
                "off-list page handed to the system browser; the surface goes back"
            );
            if let Err(e) = tauri_plugin_opener::open_url(url.as_str(), None::<&str>) {
                // The surface is still going back. Losing the page entirely is
                // worse than losing it to Safari, but a streaming surface
                // parked on a store page is worse than both.
                tracing::error!(
                    service = service.id,
                    "could not hand the off-list page to the system browser: {e}"
                );
            }
            if let Ok(target) = Url::parse(&retreat) {
                if let Err(e) = navigate(target) {
                    tracing::error!(service = service.id, "could not send the surface back: {e}");
                }
            }
        }
    }
}

/// Read the playback knobs back off the live webview, repair what can be
/// repaired, and say what they are.
///
/// The same `verify_media_knobs` the browser panels use, for the same reason:
/// on 2026-10-14 it reported `isElementFullscreenEnabled == false` on **every**
/// panel that opened and repaired it. A streaming app window whose fullscreen
/// button does nothing is the exact failure this feature exists to avoid.
///
/// macOS only — `PlatformWebview`'s accessors differ per platform and there is
/// no equivalent check for WebView2 or WebKitGTK today. A failure to dispatch is
/// logged and swallowed: a diagnostic must never be the reason a window fails to
/// open.
fn verify_window_knobs(window: &WebviewWindow, label: &str) {
    #[cfg(target_os = "macos")]
    {
        let label = label.to_owned();
        if let Err(e) = window.with_webview(move |platform| {
            super::browser::verify_media_knobs(&platform, &label);
        }) {
            tracing::warn!("could not inspect the app window's media knobs: {e}");
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (window, label);
    }
}

/// [`verify_window_knobs`], for a mounted child webview.
///
/// Two functions rather than one generic because `WebviewWindow::with_webview`
/// and `Webview::with_webview` are inherent methods on unrelated types with no
/// shared trait. Both hand the same `PlatformWebview` to the same
/// `verify_media_knobs`, which is where the whole of the behaviour lives — so
/// what is duplicated here is a dispatch call, not a rule.
///
/// Not optional, and not theoretical: on 2026-10-14 and again on 2026-10-15,
/// `verify_media_knobs` fired on **every** surface created, reporting
/// `isElementFullscreenEnabled == false` and repairing it. Skip the call and
/// the player's fullscreen button does nothing, and the user blames the service.
fn verify_mount_knobs(webview: &tauri::Webview<tauri::Wry>, label: &str) {
    #[cfg(target_os = "macos")]
    {
        let label = label.to_owned();
        if let Err(e) = webview.with_webview(move |platform| {
            super::browser::verify_media_knobs(&platform, &label);
        }) {
            tracing::warn!("could not inspect the mounted surface's media knobs: {e}");
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (webview, label);
    }
}

/// Are we on the thread AppKit will accept a window from?
///
/// macOS answers for real. Everywhere else the answer is the documented
/// contract — Tauri runs a sync command's body inline on the IPC thread, which
/// is the main thread — and there is no equivalent cheap check, so it is taken
/// at its word on the two platforms where building a window off-thread is not
/// known to hang.
#[cfg(target_os = "macos")]
fn on_main_thread() -> bool {
    objc2::MainThreadMarker::new().is_some()
}

#[cfg(not(target_os = "macos"))]
fn on_main_thread() -> bool {
    true
}

// ── Tests ─────────────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::{
        app_for, is_mounted_service_tab, looks_like_an_auth_step, unknown_service, verdict_for,
        StreamingApp, Verdict, MOUNT_TAB_PREFIX, SHARED_SSO_HOSTS, STREAMING_APPS, WINDOW_PREFIX,
    };
    use url::Url;

    fn service(id: &str) -> &'static StreamingApp {
        app_for(id).unwrap_or_else(|| panic!("{id} must be in STREAMING_APPS"))
    }

    fn url(raw: &str) -> Url {
        Url::parse(raw).expect("test URL")
    }

    /// An empty allow-list is not "allow everything" here — it is a window that
    /// bounces its own home page to Safari on first load, which is a service
    /// that cannot be opened at all.
    #[test]
    fn no_service_has_an_empty_host_list() {
        for app in STREAMING_APPS {
            assert!(
                !app.allowed_hosts.is_empty(),
                "{} has an empty allowed_hosts. Every main-frame navigation would be \
                 bounced to the system browser, including its own home page, so the \
                 window would open and immediately empty itself",
                app.id
            );
            assert!(
                app.allows_host(
                    url(app.home)
                        .host_str()
                        .unwrap_or_else(|| panic!("{}'s home URL has no host", app.id))
                ),
                "{}'s own home URL ({}) is not on its allow-list — the window would \
                 bounce the first page it ever loads",
                app.id,
                app.home
            );
        }
    }

    /// The ids are a contract with `streaming-services.ts`: the frontend passes
    /// one of its own ids and Rust has to recognise it. Nothing else connects
    /// the two files, so nothing else would notice a rename.
    #[test]
    fn the_table_matches_the_frontends() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../src/lib/streaming-services.ts");
        let ts = std::fs::read_to_string(&path)
            .unwrap_or_else(|e| panic!("{} must be readable: {e}", path.display()));

        // `id: 'netflix',` — a *quoted* value, which is what distinguishes a
        // table row from the `id: string;` in the interface above it. Reading
        // that declaration as a service id is not hypothetical: it is what the
        // first version of this test did, and it reported nine services.
        let frontend_ids: Vec<String> = ts
            .lines()
            .filter_map(|line| {
                let rest = line.trim().strip_prefix("id: ")?;
                let quote = rest.chars().next()?;
                if quote != '\'' && quote != '"' {
                    return None;
                }
                let value = rest[1..].split(quote).next()?;
                (!value.is_empty()).then(|| value.to_owned())
            })
            .collect();

        assert_eq!(
            frontend_ids.len(),
            STREAMING_APPS.len(),
            "streaming-services.ts lists {} services ({frontend_ids:?}) and \
             STREAMING_APPS has {}. A service the menu offers and Rust does not know \
             is a menu entry that answers \"unknown streaming service\" when clicked",
            frontend_ids.len(),
            STREAMING_APPS.len()
        );

        for id in &frontend_ids {
            assert!(
                app_for(id).is_some(),
                "streaming-services.ts offers the service id {id:?}, which \
                 STREAMING_APPS does not carry. Clicking it would be refused with \
                 \"unknown streaming service: {id}\" — add it to the Rust table, with a \
                 note saying whether its host list was measured or assumed"
            );
        }
        for app in STREAMING_APPS {
            assert!(
                frontend_ids.iter().any(|id| id == app.id),
                "STREAMING_APPS carries {:?}, which is not an id in \
                 streaming-services.ts (it lists {frontend_ids:?}). Either the \
                 frontend id was renamed and this table was not, or Rust is holding a \
                 service nothing can open",
                app.id
            );
        }
    }

    /// Every list admits the three SSO hosts measured as sufficient for
    /// Crunchyroll. Dropping one from a list is how a "sign in with Google"
    /// button starts ending up in Safari.
    #[test]
    fn every_service_admits_the_shared_sso_hosts() {
        for app in STREAMING_APPS {
            for sso in SHARED_SSO_HOSTS {
                assert!(
                    app.allows_host(sso),
                    "{} does not admit {sso}, so a sign-in that lands there would be \
                     thrown to the system browser mid-flow",
                    app.id
                );
            }
        }
    }

    /// Crunchyroll's list is the one measured list in the table. It is a copy of
    /// `WebModel.swift:71` and it must stay one.
    #[test]
    fn crunchyrolls_list_is_still_the_swift_apps_list() {
        let expected = [
            "crunchyroll.com",
            "sso.crunchyroll.com",
            "crunchyroll.net",
            "vrv.co",
            "accounts.google.com",
            "appleid.apple.com",
            "facebook.com",
        ];
        assert_eq!(
            service("crunchyroll").allowed_hosts,
            &expected,
            "this is the only host list in the table that was measured against a \
             working login (crunchyEveryWhere, WebModel.swift:71). Editing it means \
             giving up the one piece of evidence the table has"
        );
    }

    /// Suffix matching on a dot boundary, exactly `WebModel.swift:72`.
    #[test]
    fn subdomains_match_and_lookalikes_do_not() {
        let cr = service("crunchyroll");
        for allowed in [
            "crunchyroll.com",
            "www.crunchyroll.com",
            "sso.crunchyroll.com",
            "beta-api.crunchyroll.com",
            "CRUNCHYROLL.COM",
            "www.crunchyroll.com.",
        ] {
            assert!(cr.allows_host(allowed), "{allowed} must be allowed");
        }
        for refused in [
            "notcrunchyroll.com",
            "crunchyroll.com.evil.test",
            "crunchyrollcom",
            "vrv.co.uk",
        ] {
            assert!(!cr.allows_host(refused), "{refused} must not be allowed");
        }
    }

    #[test]
    fn an_on_list_page_loads_in_place() {
        assert_eq!(
            verdict_for(
                service("crunchyroll"),
                &url("https://www.crunchyroll.com/series/GY5P48XEY")
            ),
            Verdict::LoadInPlace
        );
    }

    /// The behaviour the user asked for: a support or store page does not get to
    /// hijack the app window.
    #[test]
    fn an_off_list_page_goes_to_the_system_browser() {
        assert_eq!(
            verdict_for(service("crunchyroll"), &url("https://store.example.com/merch")),
            Verdict::SendToSystemBrowser
        );
        assert_eq!(
            verdict_for(service("netflix"), &url("https://twitter.com/netflix")),
            Verdict::SendToSystemBrowser
        );
    }

    /// The escape hatch that keeps seven assumed host lists from breaking a
    /// login. An unlisted host carrying an auth-shaped URL loads in place.
    #[test]
    fn an_unlisted_sign_in_step_is_allowed_through() {
        assert_eq!(
            verdict_for(
                service("prime-video"),
                &url("https://amazon.nl/ap/signin?openid.return_to=x")
            ),
            Verdict::LoadInPlace,
            "amazon.nl is not in the table; bouncing a sign-in to Safari is worse than \
             loading an unlisted page"
        );
    }

    /// The markers are read from the path and query only. A host containing
    /// `login` must not let itself in.
    #[test]
    fn the_auth_markers_never_read_the_host() {
        assert!(!looks_like_an_auth_step(&url("https://login.example.com/shop")));
        assert!(looks_like_an_auth_step(&url("https://example.com/ap/signin")));
        assert!(looks_like_an_auth_step(&url(
            "https://example.com/x?redirect_uri=https://y"
        )));
        assert_eq!(
            verdict_for(service("netflix"), &url("https://signin.example.com/deals")),
            Verdict::SendToSystemBrowser,
            "a host with auth words in its name is still an off-list host"
        );
    }

    /// `about:blank` commits during ordinary page setup. Bouncing it would mean
    /// bouncing the service's own load.
    #[test]
    fn hostless_documents_are_left_alone() {
        assert_eq!(
            verdict_for(service("youtube"), &url("about:blank")),
            Verdict::LoadInPlace
        );
    }

    /// Labels are derived, never passed in, and must stay unique per service —
    /// two services sharing a label would mean one window serving both.
    #[test]
    fn every_service_gets_its_own_label() {
        let mut labels: Vec<String> = STREAMING_APPS.iter().map(StreamingApp::window_label).collect();
        let count = labels.len();
        labels.sort_unstable();
        labels.dedup();
        assert_eq!(labels.len(), count, "two services share a window label");
        for app in STREAMING_APPS {
            let label = app.window_label();
            assert!(label.starts_with(WINDOW_PREFIX));
            // Tauri rejects a window label outside this character set, and the
            // failure is at `build()` — i.e. at the click, not at compile time.
            assert!(
                label
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '/' | ':' | '.')),
                "{label} is not a legal Tauri window label"
            );
        }
    }

    /// The title the user asked for: the service, and the brand.
    #[test]
    fn the_title_names_the_service_and_the_brand() {
        for app in STREAMING_APPS {
            let title = app.window_title();
            assert!(title.contains(app.name), "{title} must name the service");
            assert!(title.contains("Astral"), "{title} must name the brand");
        }
    }

    #[test]
    fn an_unknown_id_is_not_a_service() {
        assert!(app_for("netflix.com").is_none());
        assert!(app_for("").is_none());
        assert!(app_for("https://evil.test").is_none());
    }

    // ── The mounted surface ──────────────────────────────────────────────

    /// **The load-bearing one.** The whole design of `streaming_app_mount` is
    /// that it needs no new commands: the webview it builds carries the label
    /// `browser_tab_set_bounds`, `browser_tab_hide`, `browser_tab_close` and
    /// `browser_tab_toggle_devtools` already derive from a tab id, so all four
    /// drive it without knowing what built it.
    ///
    /// That holds only while `browser::label_for` and
    /// [`StreamingApp::mount_tab_id`] agree, and if they stop agreeing **nothing
    /// says so**: those four commands are `Ok(())` when `get_webview` finds
    /// nothing, so a drifted prefix is a mounted service that opens, renders,
    /// and then silently refuses to move, hide or close — a streaming player
    /// painted permanently over the canvas with no error anywhere.
    #[test]
    fn the_mount_tab_id_is_the_label_the_browser_tab_commands_derive() {
        for app in STREAMING_APPS {
            let tab_id = app.mount_tab_id();
            assert_eq!(
                crate::commands::browser::label_for(&tab_id),
                format!("astral-tab-streaming-app-{}", app.id),
                "{}'s mounted label is not what commands/browser.rs derives from its tab \
                 id. browser_tab_set_bounds / _hide / _close / _toggle_devtools all do \
                 `label_for(tab_id)` then `get_webview`, and they return Ok(()) when that \
                 finds nothing — so the surface would open and then ignore every command \
                 aimed at it, silently",
                app.id
            );
        }
    }

    /// The ids are derived from the service id and must stay unique: two
    /// services sharing a mount tab id would mean one webview serving both, and
    /// the second mount would silently reposition the first one's player.
    #[test]
    fn every_service_gets_its_own_mount_tab_id() {
        let mut ids: Vec<String> = STREAMING_APPS.iter().map(StreamingApp::mount_tab_id).collect();
        let count = ids.len();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), count, "two services share a mount tab id");

        for app in STREAMING_APPS {
            let tab_id = app.mount_tab_id();
            assert!(
                tab_id.starts_with(MOUNT_TAB_PREFIX),
                "{tab_id} is outside the reserved namespace, so browser_tab_open and \
                 browser_tab_navigate would accept it"
            );
            // Tauri rejects a webview label outside this character set, and the
            // failure is at `add_child()` — i.e. at the click, not at compile
            // time. The label is the *tab* label, so check what Tauri will see.
            let label = crate::commands::browser::label_for(&tab_id);
            assert!(
                label
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '/' | ':' | '.')),
                "{label} is not a legal Tauri webview label"
            );
        }
    }

    /// The two surfaces are two different objects and must never collide. A
    /// shared label would mean `streaming_app_open` finding the mounted webview
    /// where it looked for its window, or the reverse.
    #[test]
    fn a_window_and_a_mount_of_the_same_service_are_different_labels() {
        for app in STREAMING_APPS {
            let window = app.window_label();
            let mount = crate::commands::browser::label_for(&app.mount_tab_id());
            assert_ne!(
                window, mount,
                "{}'s window and its mounted surface would be the same webview label",
                app.id
            );
            assert!(window.starts_with(WINDOW_PREFIX));
            assert!(!mount.starts_with(WINDOW_PREFIX));
        }
    }

    /// `browser_tab_open` and `browser_tab_navigate` are the two commands that
    /// take a URL from TypeScript, and they refuse anything in this namespace.
    ///
    /// Reserved by **prefix**, not by table lookup: an id for a service that
    /// does not exist yet is refused too, so adding a ninth service cannot
    /// collide with a panel a user already had open — a collision that would be
    /// silent, because `browser_tab_open` would have built a policy-less webview
    /// under the label the mount then found "already open" and reused.
    #[test]
    fn the_mount_namespace_is_reserved_against_the_url_bearing_commands() {
        for app in STREAMING_APPS {
            assert!(
                is_mounted_service_tab(&app.mount_tab_id()),
                "{} is mountable but its tab id is not reserved, so TypeScript could \
                 point its webview — Safari UA, the user's real cookie jar — anywhere",
                app.id
            );
        }
        assert!(
            is_mounted_service_tab("streaming-app-a-service-that-does-not-exist-yet"),
            "the reservation is the namespace, not the table"
        );

        // What the frontend actually generates (`src/store/data.ts`): these must
        // keep working as ordinary panels.
        for panel in [
            "panel-netflix-1760000000000",
            "panel-detail-1760000000000-ab12",
            "panel-synth-1760000000000-cd34",
            "streaming",
            "netflix",
            "",
        ] {
            assert!(
                !is_mounted_service_tab(panel),
                "{panel:?} is an ordinary panel id and must not be refused by \
                 browser_tab_open"
            );
        }
    }

    /// Both commands refuse an unknown id with the same sentence, and the
    /// sentence lists the ids that exist — because the caller that got here is a
    /// frontend list that drifted from `STREAMING_APPS`, and the message is the
    /// fastest way to see how.
    #[test]
    fn the_refusal_names_the_ids_it_knows() {
        let message = unknown_service("netflicks", "mount");
        assert!(message.contains("netflicks"), "{message} must quote what was asked for");
        for app in STREAMING_APPS {
            assert!(
                message.contains(app.id),
                "{message} must list {} so a drifted frontend id is diagnosable from the \
                 error alone",
                app.id
            );
        }
    }

    /// The host policy is one body for both surfaces, so a mount is judged by
    /// exactly the verdicts the window is. Pinned here because the policy's
    /// `navigate` is now a closure the two surfaces supply differently, and a
    /// future refactor could plausibly give one of them its own rule.
    #[test]
    fn a_mounted_surface_is_judged_by_the_same_host_policy() {
        assert_eq!(
            verdict_for(service("crunchyroll"), &url("https://www.crunchyroll.com/watch/X")),
            Verdict::LoadInPlace
        );
        assert_eq!(
            verdict_for(service("crunchyroll"), &url("https://store.example.com/merch")),
            Verdict::SendToSystemBrowser
        );
    }
}
