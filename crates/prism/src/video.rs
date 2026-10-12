//! Which video provider a URL belongs to, and what URL plays it.
//!
//! ## Why this table lives in prism
//!
//! `uadp:media_item.embed_url` is the field this table exists to fill, and
//! prism is what fills it. The desktop's Mini TV needs the same table — one
//! row per provider, with the id grammar, the player URL and the permissions
//! its iframe needs — and a second copy of it in `apps/desktop` would drift
//! the day a provider changes a path. So the table is here, in the crate both
//! the gateway and the device already depend on, and `embed.rs` in the Tauri
//! app reads it rather than restating it. The two presentation facts in a row
//! (`sizing`, `allow`) are facts *about the provider's player* — SoundCloud's
//! widget is 400 px tall whoever embeds it, Twitch's player refuses fullscreen
//! without the permission — not about Astral's UI, which is why they belong to
//! the provider and not to the frontend.
//!
//! ## What was measured, and when (2026-10-12)
//!
//! Every URL form in this table was checked against the provider's own output,
//! not against a blog post:
//!
//! - **YouTube** — oEmbed returns `https://www.youtube.com/embed/<id>`; the
//!   privacy-preserving host `www.youtube-nocookie.com` serves the same route
//!   and is what we frame.
//! - **Vimeo** — oEmbed for `vimeo.com/22439234` returns
//!   `https://player.vimeo.com/video/22439234?app_id=…`.
//! - **Dailymotion** — their own docs (`developers.dailymotion.com/docs/iframe-web.md`,
//!   updated 2026-10-01) give `https://geo.dailymotion.com/player/<Player ID>.html?video=<Video ID>`.
//!   The **bare** `geo.dailymotion.com/player.html?video=<id>` form — which
//!   Dailymotion's *own API* still returns in its `embed_url` field — answers
//!   **403 Forbidden**, in curl and in a real browser alike. See
//!   [`DAILYMOTION_PLAYER_ID`].
//! - **Twitch** — `player.twitch.tv/?channel=…&parent=…` /
//!   `?video=v<id>&parent=…`, and `parent` is not decoration: Twitch turns it
//!   into a `frame-ancestors` CSP header on the player document. Measured:
//!   `parent=127.0.0.1` yields `frame-ancestors http://127.0.0.1:*
//!   https://127.0.0.1:*` — **http included and the port wildcarded**, so our
//!   loopback wrapper on an ephemeral port is allowed. A live channel and a VOD
//!   both played from `http://127.0.0.1:<port>`. `parent=localhost` from a
//!   127.0.0.1 page is refused by that same header, which is the proof the
//!   mechanism is real and not a client-side guess.
//! - **SoundCloud** — oEmbed returns
//!   `https://w.soundcloud.com/player/?url=https%3A%2F%2Fapi.soundcloud.com%2Ftracks%2F293&…`,
//!   height 400, width 100%.
//! - **Odysee** — `https://odysee.com/$/embed/<name>/<claimId>` server-renders
//!   the video's title; the one-segment form `$/embed/<claimId>` renders the
//!   generic Odysee shell instead, so both segments are required.
//! - **PeerTube** — a PeerTube instance's own oEmbed returns
//!   `<iframe src="https://<instance>/videos/embed/<uuid>" … allow="fullscreen">`.
//!
//! Seven of the nine played in a browser through Astral's loopback wrapper:
//! YouTube, Vimeo, Dailymotion, a Twitch VOD and PeerTube reached
//! `readyState: 4` with the playhead advancing; SoundCloud and Odysee render
//! their player and start on a click, because neither honours an autoplay
//! parameter from a cold frame. A live Twitch channel played when one was
//! live. Internet Archive is the exception recorded above.
//! - **Internet Archive** — `https://archive.org/embed/<identifier>` answers
//!   200 with no `X-Frame-Options`, and the route is right. **Playback is not
//!   verified**: in a browser the embed document throws archive.org's own
//!   `TypeError: Cannot read properties of null (reading 'categories')` and
//!   mounts no player. It does that loaded top-level, with no wrapper and no
//!   CSP of ours, while `/details/<identifier>` for the same item loads
//!   cleanly — so the fault is theirs, not this table's, and archive.org was
//!   returning intermittent 502s (including from `/metadata/`) all through the
//!   session that added the row. This is the one provider here that nobody has
//!   watched play.
//!
//! ## Trust boundary
//!
//! An id reaches this module from three places: a page prism refracted, a
//! Tauri command, and — through the desktop's loopback wrapper — an HTTP
//! request. [`VideoRef`] is the only type that carries an id, it has no
//! public constructor beyond [`VideoRef::new`] and [`VideoRef::from_page_url`],
//! and both validate against the provider's grammar. So a `VideoRef` that
//! exists is an id that passed. Callers that interpolate into HTML must still
//! escape — validation and escaping answer different questions, and the
//! wrapper does both.

use serde::Serialize;
use url::Url;

/// Dailymotion's iFrame player needs a **Player ID** from a Dailymotion Studio
/// account; there is no account-free form. This is the id in Dailymotion's own
/// documented example, and it is the one thing in this table Astral does not
/// own: measured on 2026-10-12 playing a public video belonging to someone
/// else, in a real browser, through Astral's own loopback wrapper
/// (`currentTime` 10.66 s, `readyState` 4). It works, and Dailymotion can
/// retire it whenever they rewrite that page. When Astral registers a player
/// of its own, this constant is the only edit — and `embed_url` on every
/// Dailymotion object follows it.
pub const DAILYMOTION_PLAYER_ID: &str = "x8lr5";

/// How a provider's player wants to be sized.
///
/// Two shapes, because two shapes is what the providers document: a video
/// player keeps an aspect ratio, SoundCloud's widget is a fixed-height strip.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Sizing {
    /// Width-to-height, as the provider's own embed snippet states it.
    Ratio { w: u16, h: u16 },
    /// A widget with a fixed pixel height and a fluid width.
    FixedHeight { px: u16 },
}

/// A provider whose player exposes the playhead to the embedding document.
///
/// Reading the current time out of a cross-origin iframe is only possible
/// through the provider's own `postMessage` protocol, and only when the embed
/// URL asked for it — which is why this is a property of the table and not
/// something a caller can switch on later.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TimeApi {
    /// YouTube IFrame Player API — needs `enablejsapi=1` in the embed URL.
    YouTubeIframe,
    /// Vimeo Player.js — available on every `player.vimeo.com` embed.
    VimeoPlayerJs,
}

impl TimeApi {
    /// The wire word the frontend switches on.
    pub fn as_str(self) -> &'static str {
        match self {
            TimeApi::YouTubeIframe => "youtube-iframe-api",
            TimeApi::VimeoPlayerJs => "vimeo-player-js",
        }
    }
}

/// How one provider's id slot is spelled and checked.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Grammar {
    /// Exactly eleven characters of the URL-safe alphabet.
    YouTube,
    /// Digits.
    VimeoNumeric,
    /// Lower-case alphanumerics, as in `x8nqkqt`.
    Dailymotion,
    /// A Twitch login: letters, digits, underscore.
    TwitchLogin,
    /// A Twitch VOD id: digits. The `v` prefix the player requires is ours to
    /// add, not the caller's to supply.
    TwitchVod,
    /// Either `tracks/<digits>` or `<user>/<slug>`.
    SoundCloud,
    /// `<claim name>/<claim id or id prefix>`.
    Odysee,
    /// An Internet Archive identifier.
    Archive,
    /// `<instance host>/<uuid or shortUUID>`.
    PeerTube,
}

/// One row of the registry.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Provider {
    /// The word that names this provider on the wire and in a route.
    pub slug: &'static str,
    /// What a person calls it.
    pub name: &'static str,
    pub sizing: Sizing,
    /// The iframe `allow` attribute this player needs — a Permissions Policy
    /// list, semicolon-separated (`picture-in-picture; fullscreen; …`), taken
    /// from the provider's documented snippet where there is one.
    ///
    /// `picture-in-picture` is in every row on purpose. A cross-origin frame's
    /// own PiP button cannot work unless the embedder grants the permission,
    /// and the embedding document cannot reach into the frame to call
    /// `requestPictureInPicture()` itself, so the attribute is the only path.
    /// It is on the audio-only row too: harmless there, and a row that omitted
    /// it would be the one row a future video provider got copied from.
    pub allow: &'static str,
    /// Whether this row can carry a live stream.
    pub live_capable: bool,
    /// Sound with no picture — SoundCloud. A player chrome decision, stated
    /// here so the frontend does not infer it from the sizing.
    pub audio_only: bool,
    /// The provider's `postMessage` playhead API, when it has one.
    pub time_api: Option<TimeApi>,
    /// The origin the iframe loads from, for a `frame-src` directive. `None`
    /// when it depends on the id — PeerTube, where the instance *is* the id.
    pub frame_origin: Option<&'static str>,
    /// Names of the id's parts, in order. One name means one path segment.
    pub id_parts: &'static [&'static str],
    /// This provider only plays through a credential Astral does not own.
    ///
    /// True for exactly one row, Dailymotion, whose iFrame embed requires a
    /// Studio **Player ID** — ours is the id from Dailymotion's own
    /// documentation example (see [`DAILYMOTION_PLAYER_ID`]). The day they
    /// retire it, the player answers **403 inside the iframe**, which no
    /// embedder can observe: there is no cross-origin event for "the frame
    /// loaded an error page", and a player that sets `ready` when it sets
    /// `src` is right to do so. The result would be a silent black rectangle.
    ///
    /// So the fact is in the table rather than in a comment only we will read:
    /// the UI can say the provider may be unavailable and offer to open the
    /// video at the source, instead of showing nothing and meaning nothing.
    /// Wording and any timeout belong to the frontend; this is the fact.
    pub borrowed_player_id: bool,
    grammar: Grammar,
}

impl Provider {
    /// The number of `/`-separated segments this provider's id is written in.
    pub fn id_segments(&self) -> usize {
        self.id_parts.len()
    }

    /// One anchored regular expression per id part, in the same order.
    ///
    /// For a client that cannot run [`VideoRef::new`] — the TypeScript side —
    /// so it can tell a playable id from a page URL it should not offer a
    /// player for, without keeping a second copy of the grammar. Derived from
    /// the same `Grammar` the validator uses, so there is one list, not two.
    ///
    /// **Necessary, not sufficient.** A pattern cannot say that SoundCloud's
    /// reserved owners are not people, or that a `tracks/…` id is numeric;
    /// those checks live in [`valid`] and the route is the authority. A
    /// pattern that is looser than the grammar costs a 404 the client could
    /// have predicted; one that is *stricter* would hide a playable video, so
    /// the desktop's `no_id_pattern_is_stricter_than_the_grammar_behind_it`
    /// holds that direction.
    pub fn id_patterns(&self) -> &'static [&'static str] {
        match self.grammar {
            Grammar::YouTube => &["^[A-Za-z0-9_-]{11}$"],
            Grammar::VimeoNumeric => &["^[0-9]{1,12}$"],
            Grammar::Dailymotion => &["^[a-z0-9]{4,16}$"],
            Grammar::TwitchLogin => &["^[A-Za-z0-9_]{3,25}$"],
            Grammar::TwitchVod => &["^[0-9]{1,15}$"],
            Grammar::SoundCloud => &["^[a-z0-9_-]{1,60}$", "^[a-z0-9_-]{1,60}$"],
            Grammar::Odysee => &["^[A-Za-z0-9\\-_.,@]{1,100}$", "^[0-9a-fA-F]{1,40}$"],
            Grammar::Archive => &["^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$"],
            Grammar::PeerTube => &[
                "^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$",
                "^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}|[1-9A-HJ-NP-Za-km-z]{20,24})$",
            ],
        }
    }
}

const SIXTEEN_NINE: Sizing = Sizing::Ratio { w: 16, h: 9 };

/// Rows that exist, are correct, and are **not offered**.
///
/// Internet Archive's embed route is right — `archive.org/embed/<identifier>`
/// answers 200, sends no `X-Frame-Options`, and the identifier grammar below
/// is theirs. It still mounts no player: the embed document throws
/// archive.org's own `TypeError: Cannot read properties of null (reading
/// 'categories')` and stops, which reproduces loaded top-level with no
/// wrapper and none of our CSP, while `/details/<the same identifier>` loads
/// cleanly. archive.org was also answering intermittent 502s — including from
/// `/metadata/` — throughout the session that added it.
///
/// A provider that renders a permanently blank frame is indistinguishable, to
/// anyone reading a bug report, from a bug of ours. So the row is withheld
/// rather than deleted: the grammar, the URL form and the tests all still run
/// against it, and offering it again is moving one entry back into
/// [`PROVIDERS`]. What would have to change first is archive.org's own embed
/// page mounting a player — verify with
/// `cargo test -p astral-desktop -- --ignored serve_for_a_browser`.
static WITHHELD: &[Provider] = &[
    Provider {
        slug: "archive",
        name: "Internet Archive",
        sizing: SIXTEEN_NINE,
        allow: "autoplay; fullscreen; picture-in-picture",
        live_capable: false,
        audio_only: false,
        time_api: None,
        frame_origin: Some("https://archive.org"),
        id_parts: &["identifier"],
        borrowed_player_id: false,
        grammar: Grammar::Archive,
    },
];

/// Every provider the Mini TV can play, and the only ones it will.
///
/// Order is the order the frontend shows them in; `slug` is the key.
pub static PROVIDERS: &[Provider] = &[
    Provider {
        slug: "youtube",
        name: "YouTube",
        sizing: SIXTEEN_NINE,
        // The string the wrapper has shipped since error 153 was fixed. Left
        // byte-for-byte: it already grants PiP and fullscreen.
        allow: "autoplay; encrypted-media; fullscreen; picture-in-picture",
        live_capable: true,
        audio_only: false,
        time_api: Some(TimeApi::YouTubeIframe),
        frame_origin: Some("https://www.youtube-nocookie.com"),
        id_parts: &["video_id"],
        borrowed_player_id: false,
        grammar: Grammar::YouTube,
    },
    Provider {
        slug: "vimeo",
        name: "Vimeo",
        sizing: SIXTEEN_NINE,
        // As Vimeo's own oEmbed writes it, plus nothing.
        allow: "autoplay; fullscreen; picture-in-picture; clipboard-write; encrypted-media",
        live_capable: false,
        audio_only: false,
        time_api: Some(TimeApi::VimeoPlayerJs),
        frame_origin: Some("https://player.vimeo.com"),
        id_parts: &["video_id"],
        borrowed_player_id: false,
        grammar: Grammar::VimeoNumeric,
    },
    Provider {
        slug: "dailymotion",
        name: "Dailymotion",
        sizing: SIXTEEN_NINE,
        // Dailymotion's documented snippet, verbatim.
        allow: "autoplay; fullscreen; picture-in-picture; web-share",
        live_capable: false,
        audio_only: false,
        time_api: None,
        frame_origin: Some("https://geo.dailymotion.com"),
        id_parts: &["video_id"],
        // The one row that depends on a player id belonging to Dailymotion.
        borrowed_player_id: true,
        grammar: Grammar::Dailymotion,
    },
    Provider {
        slug: "twitch",
        name: "Twitch",
        sizing: SIXTEEN_NINE,
        // Twitch documents `allowfullscreen` and no `allow` at all; the
        // permissions below are ours, and PiP is why.
        allow: "autoplay; fullscreen; picture-in-picture",
        live_capable: true,
        audio_only: false,
        time_api: None,
        frame_origin: Some("https://player.twitch.tv"),
        id_parts: &["channel"],
        borrowed_player_id: false,
        grammar: Grammar::TwitchLogin,
    },
    Provider {
        // A VOD and a live channel are different query parameters on the same
        // player, and a Twitch login may be all digits — so they are two rows
        // rather than one row with a guess about which kind an id is.
        slug: "twitch_vod",
        name: "Twitch VOD",
        sizing: SIXTEEN_NINE,
        allow: "autoplay; fullscreen; picture-in-picture",
        live_capable: false,
        audio_only: false,
        time_api: None,
        frame_origin: Some("https://player.twitch.tv"),
        id_parts: &["video_id"],
        borrowed_player_id: false,
        grammar: Grammar::TwitchVod,
    },
    Provider {
        slug: "soundcloud",
        name: "SoundCloud",
        // 400 px is what SoundCloud's oEmbed asks for, at any width.
        sizing: Sizing::FixedHeight { px: 400 },
        allow: "autoplay; encrypted-media; picture-in-picture",
        live_capable: false,
        audio_only: true,
        time_api: None,
        frame_origin: Some("https://w.soundcloud.com"),
        id_parts: &["owner", "slug"],
        borrowed_player_id: false,
        grammar: Grammar::SoundCloud,
    },
    Provider {
        slug: "odysee",
        name: "Odysee",
        sizing: SIXTEEN_NINE,
        allow: "autoplay; fullscreen; picture-in-picture",
        live_capable: false,
        audio_only: false,
        time_api: None,
        frame_origin: Some("https://odysee.com"),
        id_parts: &["claim_name", "claim_id"],
        borrowed_player_id: false,
        grammar: Grammar::Odysee,
    },
    Provider {
        slug: "peertube",
        name: "PeerTube",
        sizing: SIXTEEN_NINE,
        allow: "autoplay; fullscreen; picture-in-picture",
        live_capable: true,
        audio_only: false,
        time_api: None,
        // The instance is part of the id, so the origin is too.
        frame_origin: None,
        id_parts: &["instance_host", "uuid"],
        borrowed_player_id: false,
        grammar: Grammar::PeerTube,
    },
];

/// Look a provider up by slug. A slug that is not here has no row, and a
/// caller that cannot get a row cannot build a URL — which is how an unknown
/// slug is kept out of every path and query string downstream.
///
/// [`WITHHELD`] is not searched: a withheld provider is unroutable, not
/// hidden, so the route 404s it and prism derives no `embed_url` for it.
pub fn provider(slug: &str) -> Option<&'static Provider> {
    PROVIDERS.iter().find(|p| p.slug == slug)
}

/// Every row this module holds, offered or not — for tests, and for the day a
/// withheld provider is worth offering again.
pub fn rows(include_withheld: bool) -> impl Iterator<Item = &'static Provider> {
    PROVIDERS
        .iter()
        .chain(WITHHELD.iter().take(if include_withheld { usize::MAX } else { 0 }))
}

/// The table as plain data, for a client that cannot read Rust.
///
/// Exactly one of `aspect_ratio` and `fixed_height_px` is present, the way
/// `UADP_Flexibility.md` §6.2 asks: a field with nothing to say is absent,
/// never null.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub struct ProviderInfo {
    pub slug: &'static str,
    pub name: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub aspect_ratio: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fixed_height_px: Option<u16>,
    pub live_capable: bool,
    pub audio_only: bool,
    pub allow: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub time_api: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub frame_origin: Option<&'static str>,
    pub id_parts: &'static [&'static str],
    /// One anchored regex per id part — see [`Provider::id_patterns`].
    pub id_patterns: &'static [&'static str],
    /// See [`Provider::borrowed_player_id`]: this provider may stop working
    /// without notice, and the UI should be able to say so.
    pub borrowed_player_id: bool,
}

impl From<&'static Provider> for ProviderInfo {
    fn from(p: &'static Provider) -> Self {
        let (aspect_ratio, fixed_height_px) = match p.sizing {
            Sizing::Ratio { w, h } => (Some(f64::from(w) / f64::from(h)), None),
            Sizing::FixedHeight { px } => (None, Some(px)),
        };
        ProviderInfo {
            slug: p.slug,
            name: p.name,
            aspect_ratio,
            fixed_height_px,
            live_capable: p.live_capable,
            audio_only: p.audio_only,
            allow: p.allow,
            time_api: p.time_api.map(TimeApi::as_str),
            frame_origin: p.frame_origin,
            id_parts: p.id_parts,
            id_patterns: p.id_patterns(),
            borrowed_player_id: p.borrowed_player_id,
        }
    }
}

/// The whole table as data, in display order.
pub fn provider_table() -> Vec<ProviderInfo> {
    PROVIDERS.iter().map(ProviderInfo::from).collect()
}

/// What the player should do once it loads. Separate from the reference
/// because the same video is one `embed_url` in a UADP object and a different
/// URL in the Mini TV, and neither should have to know about the other's
/// parameters.
#[derive(Debug, Default, Clone, Copy)]
pub struct PlayerParams<'a> {
    pub autoplay: bool,
    /// Seconds into the video to start at.
    pub start_s: Option<u32>,
    /// The embedding document's origin, for YouTube's IFrame API. Measured:
    /// with `enablejsapi=1` and a matching `origin`, the API answers
    /// `onReady`/`infoDelivery` from an ephemeral loopback port; with a
    /// *mismatched* origin it answers nothing at all while the video still
    /// plays. So this is either exact or absent — never approximate.
    pub origin: Option<&'a str>,
    /// The host embedding a Twitch player. Twitch has no default: without it
    /// the player document's `frame-ancestors` names nothing and the frame is
    /// refused.
    pub parent_host: Option<&'a str>,
    /// Ask the player for its `postMessage` API ([`TimeApi`]). Off by default,
    /// so a `uadp:media_item.embed_url` stays the provider's plain canonical
    /// form and only the Mini TV's own URL carries the handshake.
    pub js_api: bool,
}

/// A provider and a validated id for it.
///
/// Cloneable and comparable, but not constructible from parts: the only ways
/// in are [`VideoRef::new`] and [`VideoRef::from_page_url`], and both run the
/// provider's grammar first.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VideoRef {
    provider: &'static Provider,
    parts: Vec<String>,
}

impl VideoRef {
    /// A reference from a slug and the id's parts, or `None` when the slug is
    /// unknown, the part count is wrong, or any part fails the grammar.
    pub fn new(slug: &str, parts: &[&str]) -> Option<Self> {
        let provider = provider(slug)?;
        if parts.len() != provider.id_segments() {
            return None;
        }
        if !valid(provider.grammar, parts) {
            return None;
        }
        Some(VideoRef {
            provider,
            parts: parts.iter().map(|p| (*p).to_string()).collect(),
        })
    }

    /// The provider and id a page URL stands for, when it stands for one.
    ///
    /// A fixed table over the URL, run in both directions by the tests: no
    /// network, no model, same answer every time.
    pub fn from_page_url(url: &str) -> Option<Self> {
        let parsed = Url::parse(url).ok()?;
        resolve(&parsed)
    }

    pub fn provider(&self) -> &'static Provider {
        self.provider
    }

    /// The id's parts, in the order [`Provider::id_parts`] names them.
    pub fn parts(&self) -> &[String] {
        &self.parts
    }

    /// The id as one `/`-joined string — the tail of a Mini TV route.
    pub fn id(&self) -> String {
        self.parts.join("/")
    }

    /// `<slug>/<id>`: everything a route needs after its token.
    pub fn route_path(&self) -> String {
        format!("{}/{}", self.provider.slug, self.id())
    }

    /// The origin this reference's iframe loads from, for a `frame-src`.
    pub fn frame_origin(&self) -> String {
        match self.provider.frame_origin {
            Some(origin) => origin.to_string(),
            // PeerTube: the instance host, already validated as a hostname.
            None => format!("https://{}", self.parts[0]),
        }
    }

    /// The provider's canonical player URL — what a `uadp:media_item` carries
    /// as `embed_url`.
    ///
    /// No autoplay, no origin, and — for Twitch — no `parent`, because prism
    /// cannot know who will embed it. A Twitch `embed_url` is therefore a
    /// statement about where the video is, not an iframe src that works as
    /// written; the Mini TV goes through [`VideoRef::player_url`], which adds
    /// the `parent` it does know.
    pub fn embed_url(&self) -> String {
        self.build(&PlayerParams::default())
    }

    /// The URL the Mini TV frames.
    pub fn player_url(&self, params: &PlayerParams<'_>) -> String {
        self.build(params)
    }

    fn build(&self, params: &PlayerParams<'_>) -> String {
        let p = &self.parts;
        match self.provider.grammar {
            Grammar::YouTube => {
                let mut q = String::new();
                if params.autoplay {
                    q.push_str("&autoplay=1&rel=0&modestbranding=1&playsinline=1");
                }
                // `enablejsapi=1` is what makes the playhead readable at all;
                // handing a playing video to a Picture-in-Picture window means
                // asking the player where it is first.
                if params.js_api && self.provider.time_api.is_some() {
                    q.push_str("&enablejsapi=1");
                }
                if let Some(origin) = params.origin {
                    q.push_str("&origin=");
                    q.push_str(&encode(origin));
                }
                if let Some(start) = params.start_s {
                    q.push_str(&format!("&start={start}"));
                }
                format!(
                    "https://www.youtube-nocookie.com/embed/{id}{sep}{q}",
                    id = p[0],
                    sep = if q.is_empty() { "" } else { "?" },
                    // The first parameter carries the `&` every branch wrote.
                    q = q.strip_prefix('&').unwrap_or(&q)
                )
            }
            Grammar::VimeoNumeric => {
                let mut q = Vec::new();
                if params.autoplay {
                    q.push("autoplay=1".to_string());
                }
                if let Some(start) = params.start_s {
                    q.push(format!("#t={start}s"));
                }
                let (query, frag): (Vec<_>, Vec<_>) =
                    q.into_iter().partition(|s| !s.starts_with('#'));
                format!(
                    "https://player.vimeo.com/video/{id}{q}{f}",
                    id = p[0],
                    q = query_string(&query),
                    f = frag.join("")
                )
            }
            Grammar::Dailymotion => {
                let mut q = vec![format!("video={}", p[0])];
                if params.autoplay {
                    q.push("autoplay=true".to_string());
                }
                if let Some(start) = params.start_s {
                    q.push(format!("startTime={start}"));
                }
                format!(
                    "https://geo.dailymotion.com/player/{player}.html{q}",
                    player = DAILYMOTION_PLAYER_ID,
                    q = query_string(&q)
                )
            }
            Grammar::TwitchLogin | Grammar::TwitchVod => {
                let mut q = vec![if self.provider.grammar == Grammar::TwitchLogin {
                    format!("channel={}", p[0])
                } else {
                    // The player's `video` parameter wants the `v` prefix; the
                    // route and the page URL do not have it.
                    format!("video=v{}", p[0])
                }];
                if let Some(parent) = params.parent_host {
                    q.push(format!("parent={parent}"));
                }
                // Only when asked: Twitch's own default is to autoplay, and a
                // canonical `embed_url` should state our intentions, not
                // restate theirs.
                if params.autoplay {
                    q.push("autoplay=true".to_string());
                }
                if let Some(start) = params.start_s {
                    q.push(format!("time={}h{}m{}s", start / 3600, (start % 3600) / 60, start % 60));
                }
                format!("https://player.twitch.tv/{q}", q = query_string(&q))
            }
            Grammar::SoundCloud => {
                let track = if p[0] == "tracks" {
                    format!("https://api.soundcloud.com/tracks/{}", p[1])
                } else {
                    format!("https://soundcloud.com/{}/{}", p[0], p[1])
                };
                let mut q = vec![format!("url={}", encode(&track)), "visual=true".to_string()];
                if params.autoplay {
                    q.push("auto_play=true".to_string());
                }
                format!("https://w.soundcloud.com/player/{q}", q = query_string(&q))
            }
            Grammar::Odysee => {
                // A claim name may hold characters that are legal in a path
                // but not obvious — a comma, a dot — so the segment is
                // percent-encoded on the way in rather than trusted to be
                // already safe.
                let mut q = Vec::new();
                if params.autoplay {
                    q.push("autoplay=1".to_string());
                }
                if let Some(start) = params.start_s {
                    q.push(format!("t={start}"));
                }
                format!(
                    "https://odysee.com/$/embed/{name}/{claim}{q}",
                    name = encode(&p[0]),
                    claim = p[1],
                    q = query_string(&q)
                )
            }
            Grammar::Archive => {
                let mut q = Vec::new();
                if params.autoplay {
                    q.push("autoplay=1".to_string());
                }
                if let Some(start) = params.start_s {
                    q.push(format!("start={start}"));
                }
                format!(
                    "https://archive.org/embed/{id}{q}",
                    id = p[0],
                    q = query_string(&q)
                )
            }
            Grammar::PeerTube => {
                let mut q = Vec::new();
                if params.autoplay {
                    q.push("autoplay=1".to_string());
                }
                if let Some(start) = params.start_s {
                    q.push(format!("start={start}s"));
                }
                format!(
                    "https://{host}/videos/embed/{uuid}{q}",
                    host = p[0],
                    uuid = p[1],
                    q = query_string(&q)
                )
            }
        }
    }
}

fn query_string(parts: &[String]) -> String {
    if parts.is_empty() {
        String::new()
    } else {
        format!("?{}", parts.join("&"))
    }
}

/// Percent-encode everything that is not an unreserved character. Narrow on
/// purpose: a URL this crate builds should never depend on a provider being
/// lenient about a raw `&`, `#`, `?` or `/` inside a segment.
fn encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~') {
            out.push(char::from(b));
        } else {
            use std::fmt::Write;
            let _ = write!(out, "%{b:02X}");
        }
    }
    out
}

// ── Validation ──────────────────────────────────────────────────────────────

fn chars_in(s: &str, len: std::ops::RangeInclusive<usize>, pred: fn(u8) -> bool) -> bool {
    len.contains(&s.len()) && s.bytes().all(pred)
}

fn is_digits(s: &str, len: std::ops::RangeInclusive<usize>) -> bool {
    chars_in(s, len, |b| b.is_ascii_digit())
}

fn valid(grammar: Grammar, parts: &[&str]) -> bool {
    match grammar {
        // Unchanged since the module that fixed error 153: exactly eleven
        // characters of the URL-safe alphabet, which is also why a YouTube id
        // cannot break out of an attribute on its own.
        Grammar::YouTube => chars_in(parts[0], 11..=11, |b| {
            b.is_ascii_alphanumeric() || b == b'-' || b == b'_'
        }),
        Grammar::VimeoNumeric => is_digits(parts[0], 1..=12),
        // `x8nqkqt`, `x8r4af3`: lower-case alphanumerics, no separators.
        Grammar::Dailymotion => chars_in(parts[0], 4..=16, |b| {
            b.is_ascii_lowercase() || b.is_ascii_digit()
        }),
        // Twitch logins are 4–25 of letters, digits and underscore.
        Grammar::TwitchLogin => chars_in(parts[0], 3..=25, |b| {
            b.is_ascii_alphanumeric() || b == b'_'
        }),
        Grammar::TwitchVod => is_digits(parts[0], 1..=15),
        Grammar::SoundCloud => {
            let (owner, slug) = (parts[0], parts[1]);
            if owner == "tracks" {
                // The oEmbed form: a numeric track id behind the API host.
                return is_digits(slug, 1..=15);
            }
            // A permalink. `soundcloud.com/tracks` is not a profile URL, so
            // treating `tracks` as the API marker above costs no real owner.
            let ok = |s: &str| {
                chars_in(s, 2..=60, |b| {
                    b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'-' | b'_')
                })
            };
            ok(owner) && ok(slug) && !SOUNDCLOUD_RESERVED.contains(&owner)
        }
        Grammar::Odysee => {
            // Claim names are LBRY names: the ASCII subset below is what
            // Odysee's own URLs use. A name with non-ASCII in it is a claim
            // this table declines rather than one it mangles.
            let name = chars_in(parts[0], 1..=100, |b| {
                b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b',' | b'@')
            });
            // A claim id is 40 hex characters, and Odysee resolves any prefix
            // of one — the page URL only ever carries a prefix.
            name && chars_in(parts[1], 1..=40, |b| b.is_ascii_hexdigit())
        }
        // An Archive identifier starts alphanumeric; the rest may hold `.`,
        // `_` and `-`.
        Grammar::Archive => {
            let id = parts[0];
            chars_in(id, 1..=100, |b| {
                b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-')
            }) && id.bytes().next().is_some_and(|b| b.is_ascii_alphanumeric())
        }
        Grammar::PeerTube => is_hostname(parts[0]) && is_peertube_uuid(parts[1]),
    }
}

/// First segments on `soundcloud.com` that are site routes rather than people.
const SOUNDCLOUD_RESERVED: &[&str] = &[
    "discover", "stream", "charts", "search", "upload", "you", "pages", "tags", "groups",
    "people", "settings", "feed", "popular", "imports", "notifications", "messages", "mobile",
    "pro", "jobs", "developers", "terms", "privacy",
];

/// First segments on `twitch.tv` that are site routes rather than channels.
const TWITCH_RESERVED: &[&str] = &[
    "directory", "videos", "settings", "subscriptions", "products", "prime", "turbo",
    "downloads", "jobs", "store", "team", "friends", "p", "u", "popout", "moderator",
    "payments", "wallet", "drops", "search", "following",
];

/// A DNS hostname, lower-cased, as a PeerTube instance.
///
/// **No allowlist, deliberately.** PeerTube is federated: there are thousands
/// of instances and no register of them, so an allowlist would mean Astral
/// deciding which part of the network exists — the opposite of what the
/// protocol is for, and a list that is wrong the week it is written. What
/// makes the host safe to use is not that it is on a list but that it is
/// *shaped like a host*: labels of `[a-z0-9-]`, no userinfo, no port, no path,
/// no scheme, no `@`, no `:`. Such a string cannot leave the authority
/// position of the URL it is built into, and the only thing a wrong one can do
/// is frame a page that does not exist. The wrapper's `frame-src` is then that
/// exact host — not `https:` — so a resolved instance can frame itself and
/// nothing else.
fn is_hostname(host: &str) -> bool {
    if !(1..=253).contains(&host.len()) || host.ends_with('.') {
        return false;
    }
    let mut labels = 0;
    for label in host.split('.') {
        labels += 1;
        let ok = (1..=63).contains(&label.len())
            && label
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
            && !label.starts_with('-')
            && !label.ends_with('-');
        if !ok {
            return false;
        }
    }
    // A single-label host is a LAN name, not an instance on the internet.
    labels >= 2
}

/// A full UUID, or the base58 shortUUID PeerTube puts in its `/w/` links.
fn is_peertube_uuid(id: &str) -> bool {
    let full = id.len() == 36
        && id
            .bytes()
            .enumerate()
            .all(|(i, b)| match i {
                8 | 13 | 18 | 23 => b == b'-',
                _ => b.is_ascii_hexdigit(),
            });
    let short = chars_in(id, 20..=24, |b| {
        b.is_ascii_alphanumeric() && !matches!(b, b'0' | b'O' | b'I' | b'l')
    });
    full || short
}

// ── URL → provider ──────────────────────────────────────────────────────────

/// Host without a leading `www.` or `m.`, lower-cased.
fn host_of(url: &Url) -> Option<String> {
    let host = url.host_str()?.to_ascii_lowercase();
    Some(
        host.strip_prefix("www.")
            .or_else(|| host.strip_prefix("m."))
            .unwrap_or(&host)
            .to_string(),
    )
}

fn segments(url: &Url) -> Vec<&str> {
    url.path_segments()
        .map(|s| s.filter(|p| !p.is_empty()).collect())
        .unwrap_or_default()
}

fn param<'a>(url: &'a Url, key: &str) -> Option<std::borrow::Cow<'a, str>> {
    url.query_pairs().find(|(k, _)| k == key).map(|(_, v)| v)
}

/// The table, read the other way: a page URL to the provider that plays it.
fn resolve(url: &Url) -> Option<VideoRef> {
    if !matches!(url.scheme(), "http" | "https") {
        return None;
    }
    let host = host_of(url)?;
    let seg = segments(url);
    let s = |i: usize| seg.get(i).copied().unwrap_or_default();

    match host.as_str() {
        "youtube.com" | "youtube-nocookie.com" | "music.youtube.com" => {
            let id = match s(0) {
                "watch" => param(url, "v").map(|v| v.to_string()),
                // `/embed/<id>`, `/shorts/<id>`, `/live/<id>`, `/v/<id>`
                "embed" | "shorts" | "live" | "v" => Some(s(1).to_string()),
                _ => None,
            }?;
            VideoRef::new("youtube", &[&id])
        }
        "youtu.be" => VideoRef::new("youtube", &[s(0)]),
        "vimeo.com" => {
            // `/<id>`, and `/channels/<name>/<id>` or `/groups/<name>/videos/<id>`.
            let last = seg.last().copied()?;
            VideoRef::new("vimeo", &[last])
        }
        "player.vimeo.com" => (s(0) == "video").then(|| VideoRef::new("vimeo", &[s(1)]))?,
        "dailymotion.com" => match s(0) {
            "video" => VideoRef::new("dailymotion", &[s(1)]),
            _ => None,
        },
        "dai.ly" => VideoRef::new("dailymotion", &[s(0)]),
        "geo.dailymotion.com" => {
            let id = param(url, "video")?;
            VideoRef::new("dailymotion", &[&id])
        }
        "twitch.tv" => match s(0) {
            // `/videos/<id>` and the older `/<login>/v/<id>`.
            "videos" => VideoRef::new("twitch_vod", &[s(1)]),
            login if !login.is_empty() && !TWITCH_RESERVED.contains(&login) => {
                if s(1) == "v" {
                    VideoRef::new("twitch_vod", &[s(2)])
                } else {
                    VideoRef::new("twitch", &[login])
                }
            }
            _ => None,
        },
        "player.twitch.tv" => {
            if let Some(v) = param(url, "video") {
                VideoRef::new("twitch_vod", &[v.trim_start_matches('v')])
            } else {
                let c = param(url, "channel")?;
                VideoRef::new("twitch", &[&c])
            }
        }
        "soundcloud.com" => VideoRef::new("soundcloud", &[s(0), s(1)]),
        "api.soundcloud.com" => {
            (s(0) == "tracks").then(|| VideoRef::new("soundcloud", &["tracks", s(1)]))?
        }
        "w.soundcloud.com" => {
            let track = param(url, "url")?;
            let inner = Url::parse(&track).ok()?;
            resolve(&inner)
        }
        "odysee.com" => {
            // `/@Channel:8/claim-name:5` or `/claim-name:claimId`, and the
            // embed route itself.
            if s(0) == "$" && s(1) == "embed" {
                return VideoRef::new("odysee", &[s(2), s(3)]);
            }
            let last = seg.last().copied()?;
            let (name, claim) = last.split_once(':')?;
            VideoRef::new("odysee", &[name, claim])
        }
        "archive.org" => match s(0) {
            "details" | "embed" => VideoRef::new("archive", &[s(1)]),
            _ => None,
        },
        // Anything else may be a PeerTube instance: the network is federated,
        // so the only signal is the path shape PeerTube uses. A false positive
        // frames a page that is not there; it cannot reach anything else.
        _ => {
            let uuid = match (s(0), s(1)) {
                ("w", short) => short,
                ("videos", "watch" | "embed") => s(2),
                _ => return None,
            };
            VideoRef::new("peertube", &[&host, uuid])
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn r(slug: &str, parts: &[&str]) -> VideoRef {
        VideoRef::new(slug, parts).unwrap_or_else(|| panic!("{slug} {parts:?} should be valid"))
    }

    /// One id per provider that the provider's own site really serves, so the
    /// hostile-input tests can swap a bad part into a good id.
    fn sample(slug: &str) -> Vec<&'static str> {
        match slug {
            "youtube" => vec!["aqz-KE-bpKQ"],
            "vimeo" => vec!["22439234"],
            "dailymotion" => vec!["x8nqkqt"],
            "twitch" => vec!["sondergaardlol"],
            "twitch_vod" => vec!["2898057450"],
            "soundcloud" => vec!["forss", "flickermood"],
            "odysee" => vec!["welcome-to-odysee", "f0d516c5"],
            "peertube" => vec!["framatube.org", "kkGMgK9ZtnKfYAgnEtQxbv"],
            other => panic!("no sample id for {other}"),
        }
    }

    #[test]
    fn every_provider_has_a_sample_id_that_passes_its_own_grammar() {
        for p in PROVIDERS {
            assert!(VideoRef::new(p.slug, &sample(p.slug)).is_some(), "{}", p.slug);
        }
    }

    #[test]
    fn every_provider_grants_picture_in_picture() {
        // A row added later cannot quietly omit it: a cross-origin player's
        // own PiP button is dead without the embedder's permission, and the
        // embedder cannot reach into the frame to start PiP itself. Withheld
        // rows are checked too — a row that is wrong while it waits is a row
        // that ships wrong the day it is offered.
        for p in rows(true) {
            assert!(
                p.allow.split(';').any(|t| t.trim() == "picture-in-picture"),
                "{} does not grant picture-in-picture: {:?}",
                p.slug,
                p.allow
            );
        }
    }

    #[test]
    fn the_allow_attribute_is_a_permissions_policy_list() {
        for p in rows(true) {
            assert!(!p.allow.contains(','), "{}: `allow` is semicolon-separated", p.slug);
            for token in p.allow.split(';') {
                let token = token.trim();
                assert!(!token.is_empty(), "{}: empty token in {:?}", p.slug, p.allow);
                assert!(
                    token.bytes().all(|b| b.is_ascii_lowercase() || b == b'-'),
                    "{}: {token:?} is not a policy-controlled feature name",
                    p.slug
                );
            }
            // A video player that cannot go fullscreen is a Mini TV with a
            // broken button; only the audio row is excused.
            assert_eq!(
                p.allow.split(';').any(|t| t.trim() == "fullscreen"),
                !p.audio_only,
                "{}: fullscreen permission does not match audio_only",
                p.slug
            );
        }
    }

    #[test]
    fn the_table_is_well_formed() {
        for p in rows(true) {
            assert!(
                p.slug.bytes().all(|b| b.is_ascii_lowercase() || b == b'_'),
                "{} is not a routable slug",
                p.slug
            );
            assert_eq!(rows(true).filter(|q| q.slug == p.slug).count(), 1);
            assert!((1..=2).contains(&p.id_segments()), "{}", p.slug);
            assert_eq!(p.id_patterns().len(), p.id_segments(), "{}", p.slug);
            assert!(!p.name.is_empty());
            if let Some(origin) = p.frame_origin {
                assert!(origin.starts_with("https://"), "{}", p.slug);
            }
        }
        assert!(provider("youtube").is_some());
        assert!(provider("YouTube").is_none(), "slugs are exact");
        assert!(provider("../etc").is_none());
    }

    #[test]
    fn the_table_as_data_states_one_sizing_and_only_what_it_knows() {
        let table = provider_table();
        assert_eq!(table.len(), PROVIDERS.len());
        for info in &table {
            assert!(
                info.aspect_ratio.is_some() ^ info.fixed_height_px.is_some(),
                "{}: exactly one sizing",
                info.slug
            );
        }
        let yt = table.iter().find(|i| i.slug == "youtube").unwrap();
        assert_eq!(yt.time_api, Some("youtube-iframe-api"));
        assert_eq!(yt.aspect_ratio, Some(16.0 / 9.0));
        let sc = table.iter().find(|i| i.slug == "soundcloud").unwrap();
        assert_eq!(sc.fixed_height_px, Some(400));
        assert!(sc.audio_only);
        // §6.2: a field with nothing to say is absent, not null.
        let json = serde_json::to_value(&table).unwrap();
        let sc = json.as_array().unwrap().iter().find(|i| i["slug"] == "soundcloud").unwrap();
        assert!(sc.get("aspect_ratio").is_none());
        assert!(sc.get("time_api").is_none());
        let pt = json.as_array().unwrap().iter().find(|i| i["slug"] == "peertube").unwrap();
        assert!(pt.get("frame_origin").is_none(), "the instance is the origin");
    }

    #[test]
    fn a_youtube_id_is_eleven_url_safe_characters_and_nothing_else() {
        assert!(VideoRef::new("youtube", &["aqz-KE-bpKQ"]).is_some());
        for bad in [
            "short",
            "waytoolongvideoid",
            "aqz-KE-bpK",
            "aqz-KE-bpKQ1",
            "../../etc/pa",
            "aqz-KE-bpK.",
            "aqz KE-bpKQ",
            "",
        ] {
            assert!(VideoRef::new("youtube", &[bad]).is_none(), "{bad:?}");
        }
    }

    /// Every grammar refuses the shapes an attacker would reach for first.
    #[test]
    fn no_grammar_accepts_a_quote_a_bracket_or_a_url() {
        let hostile = [
            "\" onload=alert(1) x=\"",
            "a\"><script>alert(1)</script>",
            "javascript:alert(1)",
            "https://evil.test/x",
            "//evil.test/x",
            "../../../etc/passwd",
            "x?y=1",
            "x#y",
            "x&y=1",
            "a b",
            "\u{0}",
            "",
        ];
        for p in PROVIDERS {
            for bad in hostile {
                // Hostile in every position of the id, one position at a time,
                // with the other positions holding a real value — a check that
                // only passes if every part has its own grammar.
                for position in 0..p.id_segments() {
                    let mut parts = sample(p.slug);
                    parts[position] = bad;
                    assert!(
                        VideoRef::new(p.slug, &parts).is_none(),
                        "{} accepted {bad:?} as {}",
                        p.slug,
                        p.id_parts[position]
                    );
                }
                let all: Vec<&str> = std::iter::repeat_n(bad, p.id_segments()).collect();
                assert!(VideoRef::new(p.slug, &all).is_none(), "{} accepted {bad:?}", p.slug);
            }
            // SoundCloud's API form has a grammar of its own for the same slot.
            assert!(VideoRef::new(p.slug, &["tracks", "1; drop"]).is_none(), "{}", p.slug);
        }
    }

    #[test]
    fn a_wrong_part_count_is_refused() {
        assert!(VideoRef::new("youtube", &["aqz-KE-bpKQ", "extra"]).is_none());
        assert!(VideoRef::new("peertube", &["framatube.org"]).is_none());
        assert!(VideoRef::new("soundcloud", &[]).is_none());
        assert!(VideoRef::new("nope", &["x"]).is_none());
    }

    #[test]
    fn each_provider_has_a_positive_and_a_negative_id() {
        let cases: &[(&str, &[&str], &[&str])] = &[
            ("youtube", &["aqz-KE-bpKQ"], &["aqz-KE-bpK"]),
            ("vimeo", &["22439234"], &["twentytwo"]),
            ("dailymotion", &["x8nqkqt"], &["X8NQKQT"]),
            ("twitch", &["sondergaardlol"], &["no-dashes-allowed"]),
            ("twitch_vod", &["2898057450"], &["v2898057450"]),
        ];
        for (slug, good, bad) in cases {
            assert!(VideoRef::new(slug, good).is_some(), "{slug} {good:?}");
            assert!(VideoRef::new(slug, bad).is_none(), "{slug} {bad:?}");
        }
        // Two-part ids.
        assert!(VideoRef::new("soundcloud", &["tracks", "293"]).is_some());
        assert!(VideoRef::new("soundcloud", &["forss", "flickermood"]).is_some());
        assert!(VideoRef::new("soundcloud", &["discover", "x"]).is_none());
        assert!(VideoRef::new("soundcloud", &["tracks", "abc"]).is_none());
        assert!(VideoRef::new("odysee", &["welcome-to-odysee", "5"]).is_some());
        assert!(VideoRef::new("odysee", &["name", "zzz"]).is_none(), "claim ids are hex");
        assert!(VideoRef::new("peertube", &["framatube.org", "kkGMgK9ZtnKfYAgnEtQxbv"]).is_some());
        assert!(
            VideoRef::new("peertube", &["framatube.org", "9c9de5e8-0a1e-484a-b099-e80766180a6d"])
                .is_some()
        );
    }

    #[test]
    fn a_peertube_instance_must_be_shaped_like_a_host() {
        for bad in [
            "evil.test:8080",
            "user@evil.test",
            "localhost",
            "framatube.org/",
            "framatube.org/../x",
            "FRAMATUBE.ORG",
            "-lead.test",
            "under_score.test",
            "evil.test/..%2f",
            "a..b",
            "",
        ] {
            assert!(
                VideoRef::new("peertube", &[bad, "kkGMgK9ZtnKfYAgnEtQxbv"]).is_none(),
                "host {bad:?} should not have been accepted"
            );
        }
        // An IPv4 literal is shaped like a host, so it passes — and that is
        // fine: the only thing it can do is frame itself over https, and an
        // instance reached by address is still an instance. What it cannot do
        // is carry a port, a path or credentials, which is what the shape
        // check is actually for.
        assert!(VideoRef::new("peertube", &["1.2.3.4", "kkGMgK9ZtnKfYAgnEtQxbv"]).is_some());
        assert_eq!(
            r("peertube", &["1.2.3.4", "kkGMgK9ZtnKfYAgnEtQxbv"]).frame_origin(),
            "https://1.2.3.4"
        );
    }

    #[test]
    fn the_embed_url_is_the_providers_own_form() {
        // The plain canonical form, which is also what YouTube's own oEmbed
        // returns: no autoplay, no API handshake, nothing a UADP object would
        // be asserting on the publisher's behalf.
        assert_eq!(
            r("youtube", &["aqz-KE-bpKQ"]).embed_url(),
            "https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ"
        );
        assert_eq!(
            r("vimeo", &["22439234"]).embed_url(),
            "https://player.vimeo.com/video/22439234"
        );
        assert_eq!(
            r("dailymotion", &["x8nqkqt"]).embed_url(),
            "https://geo.dailymotion.com/player/x8lr5.html?video=x8nqkqt"
        );
        assert_eq!(
            r("twitch", &["sondergaardlol"]).embed_url(),
            "https://player.twitch.tv/?channel=sondergaardlol"
        );
        assert_eq!(
            r("twitch_vod", &["2898057450"]).embed_url(),
            "https://player.twitch.tv/?video=v2898057450",
            "the player wants the v prefix; the page URL does not have it"
        );
        assert_eq!(
            r("soundcloud", &["tracks", "293"]).embed_url(),
            "https://w.soundcloud.com/player/?url=https%3A%2F%2Fapi.soundcloud.com%2Ftracks%2F293&visual=true"
        );
        assert_eq!(
            r("soundcloud", &["forss", "flickermood"]).embed_url(),
            "https://w.soundcloud.com/player/?url=https%3A%2F%2Fsoundcloud.com%2Fforss%2Fflickermood&visual=true"
        );
        assert_eq!(
            r("odysee", &["gaussian-splats,-dlss,-outliner,-and", "f0d516c5"]).embed_url(),
            "https://odysee.com/$/embed/gaussian-splats%2C-dlss%2C-outliner%2C-and/f0d516c5"
        );
        assert_eq!(
            r("peertube", &["framatube.org", "kkGMgK9ZtnKfYAgnEtQxbv"]).embed_url(),
            "https://framatube.org/videos/embed/kkGMgK9ZtnKfYAgnEtQxbv"
        );
    }

    #[test]
    fn a_player_url_carries_autoplay_the_origin_and_twitchs_parent() {
        let params = PlayerParams {
            autoplay: true,
            start_s: Some(90),
            origin: Some("http://127.0.0.1:38211"),
            parent_host: Some("127.0.0.1"),
            js_api: true,
        };
        let yt = r("youtube", &["aqz-KE-bpKQ"]).player_url(&params);
        assert!(yt.starts_with(
            "https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ?autoplay=1&rel=0&modestbranding=1&playsinline=1"
        ));
        assert!(yt.contains("&enablejsapi=1"));
        assert!(yt.contains("&origin=http%3A%2F%2F127.0.0.1%3A38211"));
        assert!(yt.contains("&start=90"));

        let tw = r("twitch", &["sondergaardlol"]).player_url(&params);
        assert!(tw.contains("parent=127.0.0.1"), "without a parent Twitch refuses the frame");
        assert!(tw.contains("autoplay=true"));
        assert!(tw.contains("time=0h1m30s"));
        // The UADP form has no parent, because prism does not know the embedder.
        assert!(!r("twitch", &["sondergaardlol"]).embed_url().contains("parent="));

        assert_eq!(
            r("vimeo", &["22439234"]).player_url(&params),
            "https://player.vimeo.com/video/22439234?autoplay=1#t=90s"
        );
        assert!(r("peertube", &["framatube.org", "kkGMgK9ZtnKfYAgnEtQxbv"])
            .player_url(&params)
            .ends_with("?autoplay=1&start=90s"));
    }

    /// Whatever a grammar accepts, the URL it builds stays one URL: nothing
    /// can add a parameter, a path segment or a second attribute value.
    #[test]
    fn a_built_url_cannot_be_broken_out_of() {
        for p in PROVIDERS {
            // The odysee row gets the punctuation its claim names really hold.
            let parts: Vec<&str> = if p.slug == "odysee" {
                vec!["a,b.c-d_e", "f0d516c5"]
            } else {
                sample(p.slug)
            };
            let url = r(p.slug, &parts).player_url(&PlayerParams {
                autoplay: true,
                start_s: Some(5),
                origin: Some("http://127.0.0.1:1"),
                parent_host: Some("127.0.0.1"),
                js_api: true,
            });
            let parsed = Url::parse(&url).expect("a URL");
            assert_eq!(parsed.scheme(), "https", "{}", p.slug);
            assert!(!url.contains('"'), "{}", p.slug);
            assert!(!url.contains('<'), "{}", p.slug);
            assert!(!url.contains(' '), "{}", p.slug);
            assert_eq!(
                format!("https://{}", parsed.host_str().unwrap()),
                r(p.slug, &parts).frame_origin(),
                "{}: the frame origin must be the URL's own host",
                p.slug
            );
        }
    }

    /// The withheld row is unroutable — not hidden, not half-wired.
    #[test]
    fn a_withheld_row_cannot_be_reached_and_is_still_correct() {
        assert!(WITHHELD.iter().any(|p| p.slug == "archive"));
        assert!(provider("archive").is_none(), "withheld means no row to look up");
        assert!(VideoRef::new("archive", &["BigBuckBunny_124"]).is_none());
        assert!(VideoRef::from_page_url("https://archive.org/details/BigBuckBunny_124").is_none());
        assert!(provider_table().iter().all(|i| i.slug != "archive"));
        assert_eq!(rows(false).count() + 1, rows(true).count());

        // And the part that was measured as right stays tested, so the row is
        // ready the day archive.org's embed mounts a player again.
        assert!(valid(Grammar::Archive, &["BigBuckBunny_124"]));
        assert!(valid(Grammar::Archive, &["nasa_image.2001-01-01"]));
        assert!(!valid(Grammar::Archive, &[".hidden"]), "an identifier starts alphanumeric");
        assert!(!valid(Grammar::Archive, &["a b"]));
        assert!(!valid(Grammar::Archive, &[""]));
        let archive = WITHHELD.iter().find(|p| p.slug == "archive").unwrap();
        assert_eq!(archive.frame_origin, Some("https://archive.org"));
        assert_eq!(archive.id_patterns(), &["^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$"]);
    }

    /// Exactly one row plays on something Astral does not own, and it says so
    /// in the table rather than in a comment.
    #[test]
    fn the_only_borrowed_player_id_is_dailymotions_and_the_table_admits_it() {
        let borrowed: Vec<&str> = rows(true)
            .filter(|p| p.borrowed_player_id)
            .map(|p| p.slug)
            .collect();
        assert_eq!(borrowed, vec!["dailymotion"]);
        let info = provider_table();
        let dm = info.iter().find(|i| i.slug == "dailymotion").unwrap();
        assert!(dm.borrowed_player_id, "the UI cannot warn about what it cannot see");
        assert!(info.iter().filter(|i| i.borrowed_player_id).count() == 1);
        // The URL it builds names that borrowed id, so the two cannot drift.
        assert!(r("dailymotion", &["x8r4af3"])
            .embed_url()
            .contains(DAILYMOTION_PLAYER_ID));
    }

    #[test]
    fn a_page_url_resolves_to_its_provider_without_a_model() {
        let cases: &[(&str, &str, &str)] = &[
            ("https://www.youtube.com/watch?v=dQw4w9WgXcQ", "youtube", "dQw4w9WgXcQ"),
            ("https://youtu.be/aqz-KE-bpKQ?t=30", "youtube", "aqz-KE-bpKQ"),
            ("https://www.youtube.com/shorts/aqz-KE-bpKQ", "youtube", "aqz-KE-bpKQ"),
            ("https://m.youtube.com/watch?v=aqz-KE-bpKQ&list=x", "youtube", "aqz-KE-bpKQ"),
            ("https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ", "youtube", "aqz-KE-bpKQ"),
            ("https://vimeo.com/22439234", "vimeo", "22439234"),
            ("https://vimeo.com/channels/staffpicks/76979871", "vimeo", "76979871"),
            ("https://player.vimeo.com/video/76979871?h=abc", "vimeo", "76979871"),
            ("https://www.dailymotion.com/video/x8nqkqt", "dailymotion", "x8nqkqt"),
            ("https://dai.ly/x8nqkqt", "dailymotion", "x8nqkqt"),
            ("https://geo.dailymotion.com/player/x8lr5.html?video=x8nqkqt", "dailymotion", "x8nqkqt"),
            ("https://www.twitch.tv/videos/999", "twitch_vod", "999"),
            ("https://www.twitch.tv/sondergaardlol", "twitch", "sondergaardlol"),
            ("https://www.twitch.tv/dallas/v/40464143", "twitch_vod", "40464143"),
            ("https://player.twitch.tv/?video=v40464143&parent=x.test", "twitch_vod", "40464143"),
            ("https://soundcloud.com/forss/flickermood", "soundcloud", "forss/flickermood"),
            ("https://api.soundcloud.com/tracks/293", "soundcloud", "tracks/293"),
            (
                "https://odysee.com/@Odysee:8/welcome-to-odysee:5",
                "odysee",
                "welcome-to-odysee/5",
            ),
            (
                "https://framatube.org/w/kkGMgK9ZtnKfYAgnEtQxbv",
                "peertube",
                "framatube.org/kkGMgK9ZtnKfYAgnEtQxbv",
            ),
            (
                "https://framatube.org/videos/watch/9c9de5e8-0a1e-484a-b099-e80766180a6d",
                "peertube",
                "framatube.org/9c9de5e8-0a1e-484a-b099-e80766180a6d",
            ),
        ];
        for (url, slug, id) in cases {
            let got = VideoRef::from_page_url(url).unwrap_or_else(|| panic!("{url} resolved to nothing"));
            assert_eq!(got.provider().slug, *slug, "{url}");
            assert_eq!(got.id(), *id, "{url}");
        }
    }

    #[test]
    fn a_page_that_is_not_a_video_resolves_to_nothing() {
        for url in [
            "https://example.com/",
            "https://www.youtube.com/",
            "https://www.youtube.com/watch",
            "https://www.youtube.com/watch?v=toolongtobeanid",
            "https://www.youtube.com/feed/subscriptions",
            "https://vimeo.com/staffpicks",
            "https://www.twitch.tv/directory/game/Chess",
            "https://www.twitch.tv/settings",
            "https://soundcloud.com/discover",
            "https://archive.org/search?query=x",
            // Withheld, so its own pages resolve to nothing at all.
            "https://archive.org/details/BigBuckBunny_124",
            "https://archive.org/embed/BigBuckBunny_124",
            "https://odysee.com/$/following",
            "https://blog.example.com/w/a-post-slug",
            "https://news.example/videos/watch/not-a-uuid",
            "javascript:alert(1)",
            "file:///etc/passwd",
            "not a url",
        ] {
            assert!(
                VideoRef::from_page_url(url).is_none(),
                "{url} should not have resolved to a provider"
            );
        }
    }

    /// Resolution and construction agree: a resolved reference round-trips
    /// through its own route path.
    #[test]
    fn a_resolved_reference_round_trips_through_its_route_path() {
        for url in [
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            "https://vimeo.com/22439234",
            "https://www.twitch.tv/videos/999",
            "https://soundcloud.com/forss/flickermood",
            "https://framatube.org/w/kkGMgK9ZtnKfYAgnEtQxbv",
        ] {
            let a = VideoRef::from_page_url(url).unwrap();
            let path = a.route_path();
            let mut seg = path.split('/');
            let slug = seg.next().unwrap();
            let parts: Vec<&str> = seg.collect();
            assert_eq!(VideoRef::new(slug, &parts), Some(a), "{url}");
        }
    }
}
