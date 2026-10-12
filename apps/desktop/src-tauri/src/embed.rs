//! A loopback HTTP origin, for the sole purpose of giving a video embed a
//! `Referer` header.
//!
//! ## Why this module exists
//!
//! YouTube refuses to play an embed that arrives without a `Referer` header.
//! Its own name for the refusal is
//! `PLAYABILITY_ERROR_CODE_EMBEDDER_IDENTITY_MISSING_REFERRER`, which the player
//! renders as **"Video player configuration error — Error 153"**, with a
//! "Learn more" button pointing at
//! `support.google.com/youtube/answer/171780#zippy=,provide-a-http-referer-header-to-enable-video-playback`.
//! Measured against the live endpoint: a request with no `Referer` gets that
//! error, and a request with *any* non-empty `Referer` does not — `https://…`,
//! `http://127.0.0.1:38211/`, `tauri://localhost`, even `garbage-not-a-url`.
//! The value is not validated. Only its presence is.
//!
//! On macOS, iOS and Linux, Tauri serves the app from `tauri://localhost`
//! (`tauri::protocol::origin()` — Windows and Android get `http://tauri.localhost`
//! instead, which is why this bug is macOS/Linux-only). WebKit will not generate
//! a `Referer` from a document whose URL is not in the HTTP family:
//! `SecurityPolicy::generateReferrerHeader()` returns an empty string on
//! `if (!referrer.protocolIsInHTTPFamily())` *before* it ever looks at the
//! referrer policy, and `shouldHideReferrer()` independently returns true for
//! `!referrerIsWebURL`. Measured in the shipped webview: a `tauri://localhost`
//! document sends no `Referer` under `strict-origin-when-cross-origin`,
//! `no-referrer-when-downgrade`, `origin` *or* `unsafe-url`. No value of the
//! `referrerpolicy` attribute can fix this, and neither can the `origin=` query
//! parameter — the embed still errors with it set.
//!
//! So the embed needs a parent document that is itself on an http(s) origin.
//! This module is that origin: a listener on `127.0.0.1` that serves exactly one
//! kind of document, a page whose only content is a provider's player iframe.
//! YouTube then sees `Referer: http://127.0.0.1:<port>/` and plays.
//!
//! ## Why loopback rather than a page on our own website
//!
//! A page on `astral.perseusoft.tech` would work equally well as far as YouTube
//! is concerned, and would not need a CSP change. It would also mean no video
//! plays while that host is unreachable, would need the landing's
//! `X-Frame-Options: SAMEORIGIN` relaxed for that route, and would put a request
//! carrying the video id on our access log every time a user presses play. The
//! loopback origin ships inside the binary and depends on nothing.
//!
//! ## One origin, nine providers
//!
//! The route is `GET /embed/<provider>/<token>/<id…>[/t<seconds>]`. Which
//! providers exist, how each one's id is spelled, what URL plays it and which
//! permissions its iframe needs all come from [`prism::video::PROVIDERS`] —
//! the same table that fills `uadp:media_item.embed_url`, so a provider cannot
//! be playable in the Mini TV and invisible to the protocol, or the reverse.
//! A slug that is not in that table has no row, and without a row there is no
//! URL to build: the slug never reaches a path, a query string or the page.
//!
//! The loopback origin turns out to be what makes the rest of the table
//! possible rather than a YouTube-only workaround. Measured on 2026-10-12:
//! Twitch converts its required `parent=` parameter into a `frame-ancestors`
//! CSP header on the player document, and for `parent=127.0.0.1` it emits
//! `frame-ancestors http://127.0.0.1:* https://127.0.0.1:*` — **http included,
//! port wildcarded**, which is exactly the shape an ephemeral loopback port
//! needs. A live channel and a VOD both played from this wrapper.
//! `parent=localhost` from a `127.0.0.1` page is refused by that same header,
//! which is how we know the mechanism is a header and not a guess.
//!
//! ## Exposure
//!
//! The listener binds `127.0.0.1` only, on an ephemeral port, and answers 404
//! to everything except that one route, where `<token>` is 16 random bytes
//! minted at startup and compared in constant time, and `<id…>` has passed the
//! provider's own grammar in `prism::video` before anything is rendered. The
//! `Host` header must be the loopback authority we bound, so a page that
//! resolves its own hostname to 127.0.0.1 cannot reach it. It holds no state
//! and reads nothing from disk, so the worst a caller who guesses the token can
//! do is render a player for a video they already knew the id of.
//!
//! Validation is not the only guard on the way into the page. An eleven-
//! character YouTube id could be interpolated into an attribute raw and be
//! safe; `soundcloud/<owner>/<slug>` and `odysee/<claim name>/<id>` carry
//! richer alphabets, and a grammar that is right today is a grammar someone
//! will widen tomorrow. So the player URL is HTML-escaped into the attribute
//! as well — both, because they answer different questions, and the test
//! `a_hostile_id_cannot_escape_the_attribute` holds the line on each.

use std::net::SocketAddr;
use std::time::Duration;

use prism::video::{self, PlayerParams, ProviderInfo, VideoRef};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

/// How much of a request we are willing to read before giving up on it.
const MAX_REQUEST_BYTES: usize = 8 * 1024;
/// How long a single connection may take to send its request head.
const READ_TIMEOUT: Duration = Duration::from_secs(5);
/// Everything this server serves lives under here.
const ROUTE_ROOT: &str = "/embed/";
/// The literal the frontend replaces with a provider slug. A placeholder
/// rather than a second command: the token belongs between the slug and the
/// id, and a base URL the caller can only append to could not express that.
const PROVIDER_PLACEHOLDER: &str = "{provider}";
/// Longest `t<seconds>` suffix accepted — 999999 s is eleven days, longer than
/// any video, and a bound means the parse cannot be handed a huge number.
const MAX_START_DIGITS: usize = 6;

/// The base URL the frontend fills in and appends an id to, resolved once per run.
static BASE: tokio::sync::OnceCell<Result<String, String>> = tokio::sync::OnceCell::const_new();

/// Return the embed base URL, starting the loopback listener on first use.
///
/// The shape is `http://127.0.0.1:<port>/embed/{provider}/<token>`: replace
/// `{provider}` with a slug from [`video_embed_providers`], then append `/` and the
/// id, whose parts are joined by `/` in the order `id_parts` names them. Send
/// the parts raw — the route matches before any percent-decoding, so an
/// escaped `%2F` is a 404 rather than a separator.
///
/// The `Err` case is what the player panel turns into a sentence: there is no
/// configuration the user could change to make an absent listener work, so the
/// UI offers to open the video at the provider instead.
#[tauri::command]
pub async fn video_embed_base() -> Result<String, String> {
    BASE.get_or_init(|| async { start().await }).await.clone()
}

/// Every provider the Mini TV can play, as data.
///
/// The frontend reads its list from here rather than keeping one of its own:
/// a second list is a list that disagrees, and the disagreement shows up as a
/// 404 from a route the UI was sure existed. Each row carries the display
/// name, the sizing (exactly one of `aspect_ratio` and `fixed_height_px`),
/// whether it can carry a live stream, the iframe `allow` the player needs,
/// the playhead API it speaks if it speaks one, and the names and patterns of
/// its id parts.
///
/// Synchronous and allocation-cheap: it reads a static table, so it does not
/// start the listener and cannot fail.
#[tauri::command]
pub fn video_embed_providers() -> Vec<ProviderInfo> {
    video::provider_table()
}

async fn start() -> Result<String, String> {
    let token = mint_token()?;
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .await
        .map_err(|e| format!("could not bind a loopback port for the video player: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("could not read the video player's port: {e}"))?
        .port();

    let base = base_url(port, &token);
    tracing::info!(port, providers = video::PROVIDERS.len(), "video embed origin listening");

    tauri::async_runtime::spawn(serve(listener, token, port));
    Ok(base)
}

fn base_url(port: u16, token: &str) -> String {
    format!("http://127.0.0.1:{port}{ROUTE_ROOT}{PROVIDER_PLACEHOLDER}/{token}")
}

async fn serve(listener: TcpListener, token: String, port: u16) {
    loop {
        match listener.accept().await {
            Ok((stream, peer)) => {
                let token = token.clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(e) = handle(stream, peer, &token, port).await {
                        tracing::debug!(%peer, error = %e, "video embed connection dropped");
                    }
                });
            }
            Err(e) => {
                // A listener that cannot accept is not going to recover on the
                // next iteration; leaving the loop lets the next play attempt
                // fail loudly through `video_embed_base` instead of spinning.
                tracing::warn!(error = %e, "video embed listener stopped accepting");
                return;
            }
        }
    }
}

async fn handle(
    mut stream: TcpStream,
    _peer: SocketAddr,
    token: &str,
    port: u16,
) -> std::io::Result<()> {
    let head = match tokio::time::timeout(READ_TIMEOUT, read_head(&mut stream)).await {
        Ok(Ok(head)) => head,
        // Nothing legible arrived (a TLS ClientHello, a truncated head, a
        // timeout). Say nothing and close.
        _ => return stream.shutdown().await,
    };

    let response = match route(&head, token, port) {
        Route::Wrapper { reference, start_s } => {
            // The one line that says the player actually got its page. Without
            // it, "the video does not play" and "the video never asked" look
            // identical in a user's log.
            tracing::info!(
                provider = reference.provider().slug,
                id = %reference.id(),
                "video embed wrapper served"
            );
            wrapper_response(&reference, port, start_s)
        }
        Route::NotFound => {
            tracing::debug!("video embed request refused");
            not_found_response()
        }
    };
    stream.write_all(response.as_bytes()).await?;
    stream.flush().await?;
    stream.shutdown().await
}

/// Read up to the end of the request head, or until the cap is hit.
async fn read_head(stream: &mut TcpStream) -> std::io::Result<String> {
    let mut buf = Vec::with_capacity(1024);
    let mut chunk = [0u8; 1024];
    loop {
        let n = stream.read(&mut chunk).await?;
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&chunk[..n]);
        if buf.windows(4).any(|w| w == b"\r\n\r\n") {
            break;
        }
        if buf.len() >= MAX_REQUEST_BYTES {
            break;
        }
    }
    Ok(String::from_utf8_lossy(&buf).into_owned())
}

#[derive(Debug, PartialEq, Eq)]
enum Route {
    /// `GET /embed/<provider>/<token>/<id…>` with a valid token, a known
    /// provider and an id that passed that provider's grammar.
    Wrapper {
        reference: VideoRef,
        start_s: Option<u32>,
    },
    NotFound,
}

/// Decide what a request head is allowed to get. Pure, so it can be tested
/// without a socket — which is why every rule below has a test instead of a
/// manual trial.
fn route(head: &str, token: &str, port: u16) -> Route {
    let mut lines = head.split("\r\n");
    let Some(request_line) = lines.next() else {
        return Route::NotFound;
    };
    let mut parts = request_line.split(' ');
    let (Some(method), Some(target)) = (parts.next(), parts.next()) else {
        return Route::NotFound;
    };
    if method != "GET" {
        return Route::NotFound;
    }

    // A browser page served from a hostname that resolves to 127.0.0.1 would
    // reach this socket but send that hostname as `Host`. Only the authority we
    // actually bound is served.
    let expected_host = format!("127.0.0.1:{port}");
    let host = lines.find_map(|line| {
        let (name, value) = line.split_once(':')?;
        name.trim()
            .eq_ignore_ascii_case("host")
            .then(|| value.trim())
    });
    if host != Some(expected_host.as_str()) {
        return Route::NotFound;
    }

    // No query string, no segment the route did not ask for: the frontend sends
    // neither, so anything else is not us.
    let Some(rest) = target.strip_prefix(ROUTE_ROOT) else {
        return Route::NotFound;
    };
    let mut segments = rest.split('/');
    let (Some(slug), Some(presented_token)) = (segments.next(), segments.next()) else {
        return Route::NotFound;
    };
    if !constant_time_eq(presented_token, token) {
        return Route::NotFound;
    }
    // The slug is looked up, never interpolated: an unknown one stops here.
    let Some(provider) = video::provider(slug) else {
        return Route::NotFound;
    };

    let tail: Vec<&str> = segments.collect();
    // The id's parts come first, in the count the provider declares; a single
    // extra segment may say where to start, and it is spelled `t<seconds>` so
    // it can never be mistaken for a part of an id.
    let (id_parts, start_s) = match tail.len().checked_sub(provider.id_segments()) {
        Some(0) => (tail.as_slice(), None),
        Some(1) => match parse_start(tail[tail.len() - 1]) {
            Some(seconds) => (&tail[..tail.len() - 1], Some(seconds)),
            None => return Route::NotFound,
        },
        _ => return Route::NotFound,
    };

    match VideoRef::new(slug, id_parts) {
        Some(reference) => Route::Wrapper { reference, start_s },
        None => Route::NotFound,
    }
}

/// `t<seconds>`, the only thing allowed after an id.
fn parse_start(segment: &str) -> Option<u32> {
    let digits = segment.strip_prefix('t')?;
    if digits.is_empty() || digits.len() > MAX_START_DIGITS || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    digits.parse().ok()
}

/// Compare in time independent of where the first differing byte is. The
/// lengths are fixed and public, so only the contents need hiding.
fn constant_time_eq(a: &str, b: &str) -> bool {
    let (a, b) = (a.as_bytes(), b.as_bytes());
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn mint_token() -> Result<String, String> {
    use ring::rand::SecureRandom;
    let mut bytes = [0u8; 16];
    ring::rand::SystemRandom::new()
        .fill(&mut bytes)
        .map_err(|_| "could not generate a token for the video player".to_string())?;
    Ok(bytes.iter().fold(String::with_capacity(32), |mut acc, b| {
        use std::fmt::Write;
        let _ = write!(acc, "{b:02x}");
        acc
    }))
}

/// Escape for a double-quoted attribute value.
///
/// The second half of the id guard. A validated id cannot contain any of
/// these bytes today; the escaping is what keeps that true when a grammar is
/// widened, and it costs one pass over a short string.
fn escape_attr(value: &str) -> String {
    let mut out = String::with_capacity(value.len() + 8);
    for c in value.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            other => out.push(other),
        }
    }
    out
}

/// Origins the relay will speak to on the app side.
///
/// Two, because Tauri's own origin differs by platform: `tauri://localhost` on
/// macOS, iOS and Linux, `http://tauri.localhost` on Windows and Android —
/// the same split the `Referer` problem at the top of this module comes from.
/// Both are listed rather than resolved at runtime so the relay script stays a
/// compile-time constant and so does its CSP hash. If a platform ever
/// introduces a third, the handoff degrades to "starts over"; playback does
/// not change, because playback never goes through the relay.
const APP_ORIGINS: &str = "tauri://localhost http://tauri.localhost";

/// The relay between the app's webview and the player, for providers whose
/// playhead API is only reachable from the embedding document.
///
/// ## Why a relay at all
///
/// YouTube validates the `origin` parameter against the document that frames
/// the player — this wrapper — not against whoever is asking. Measured with a
/// negative control: wrapper on `:54018` with a matching `origin`, handshake
/// completed and `currentTime` advanced across 57 samples with `seekTo(42)`
/// landing; the same page on `:54607` telling the player `origin=…:1` received
/// **zero** inbound messages. There is no degraded mode. So the app cannot
/// talk to the player directly, and something inside this document has to
/// carry the conversation. That is what Picture-in-Picture needs: handing a
/// playing video to a second window means asking the first where it is.
///
/// Measured end to end through two hops: subscribe ACK at 4134 ms, player
/// ready at 4385 ms, and a `seekTo` that landed **14 ms** after the command
/// crossed both hops.
///
/// Vimeo is relayed for a different reason — see [`needs_relay`] — and in its
/// own language, Player.js, because that is what `playback-handoff.ts` already
/// speaks. The relay translates nothing: it validates each message against
/// the allowlists and rebuilds it from them, so that bridge works through the
/// wrapper unchanged. It does, however, have to do two things on Vimeo's
/// behalf, both of which were measured rather than guessed, and both of which
/// are why Vimeo's playhead read nothing before:
///
/// 1. **A listener asked for before the player is ready registers nothing**,
///    and an identical one afterwards is treated as a duplicate and ignored —
///    the player ACKs it either way, so there is no way to tell from outside.
///    Measured against `player.vimeo.com` directly, no wrapper involved:
///    `{method:'addEventListener',value:'timeupdate'}` repeated every 300 ms
///    from page load gave **0** events over 14 s while the video played;
///    the same message sent **once, after `{event:'ready'}`** gave **41**.
///    Vimeo's own SDK does the latter — it waits for ready and calls
///    `addEventListener` once per event. So the relay holds what the app asked
///    for, registers it when the player says it is ready, and never registers
///    the same event twice. A bridge that spams the subscribe — which is the
///    honest thing to do when you cannot see the player — then just works.
/// 2. **The modern player ignores a JSON string.** YouTube's API requires one;
///    Vimeo's SDK posts a structured object and only stringifies for IE 8–9.
///    Measured: with the listener correctly timed but stringified, still 0
///    events; posting the object, **63** samples and a `setCurrentTime` that
///    landed in **479 ms**.
///
/// `{method:'ping'}` is in the allowlist for the same reason Vimeo's SDK
/// listens for it: it is the other message that means "ready", so a relay that
/// attached after `{event:'ready'}` had already gone past can still find out.
///
/// ## Why it cannot be a confused deputy
///
/// This document is reachable by anything running in the app's webview, and a
/// relay that forwards whatever it is handed between two origins is a hole
/// with a postMessage API. So:
///
/// * Both hops are origin-checked. A message from the player is read only when
///   it came from the player's own window *and* its origin is the provider's;
///   a message from the app is read only when its origin is one of
///   [`APP_ORIGINS`], and replies go to that exact origin, never `*`.
/// * The vocabulary is closed, per protocol. For YouTube: two message kinds
///   in (`subscribe`, `cmd`), three out (`subscribed`, `ready`, `info`), eight
///   commands, six info keys. For Vimeo: Player.js, with eleven allowed
///   `method` names, eight allowed event names and five numeric data fields —
///   and a `value` that must be a number or one of those event names.
///   Anything else is dropped where it arrives, in either direction.
/// * Nothing from a message reaches a property name or a function name. The
///   command forwarded is the entry *found in* the allowlist, not the string
///   that was sent; the info keys copied are the allowlist's, not the player's;
///   arguments must be numbers or booleans, at most two. There is no `eval`,
///   no `[d.something]` indexing, and no path from here to the app.
///
/// The script is free of interpolation on purpose — the id and the origins it
/// needs are read from `data-` attributes — so its text is a constant and
/// [`relay_script_hash`] is a constant too. That is what lets the CSP name a
/// hash instead of opening the document with `'unsafe-inline'`, which would
/// trade a permanent hole for a convenience.
const RELAY_SCRIPT: &str = "(function(){\
var cfg=document.getElementById('astral-relay');\
var frame=document.getElementById('astral-player');\
if(!cfg||!frame)return;\
var PLAYER=cfg.getAttribute('data-player-origin');\
var APPS=(cfg.getAttribute('data-app-origins')||'').split(' ');\
var VIMEO=cfg.getAttribute('data-protocol')==='vimeo';\
var FUNCS=['playVideo','pauseVideo','stopVideo','seekTo','mute','unMute','setVolume','setPlaybackRate'];\
var KEYS=['currentTime','duration','playerState','volume','muted','playbackRate'];\
var METHODS=['addEventListener','removeEventListener','play','pause','setCurrentTime','getCurrentTime','getDuration','getPaused','setVolume','getVolume','setPlaybackRate','ping'];\
var EVENTS=['ready','loaded','play','pause','ended','seeked','timeupdate','volumechange'];\
var FIELDS=['seconds','duration','percent','volume','playbackRate'];\
var appOrigin=null,ready=false,poll=null,want=[],reg=[];\
function toPlayer(m){try{frame.contentWindow.postMessage(VIMEO?m:JSON.stringify(m),PLAYER);}catch(e){}}\
function toApp(m){if(appOrigin){try{parent.postMessage(m,appOrigin);}catch(e){}}}\
function parse(raw){\
var d=raw;\
if(typeof d==='string'){try{d=JSON.parse(d);}catch(e){return null;}}\
return d&&typeof d==='object'?d:null;}\
function ytFromPlayer(raw){\
var d=parse(raw);\
if(!d)return;\
if(d.event==='onReady'||d.event==='initialDelivery'){\
if(!ready){ready=true;if(poll){clearInterval(poll);poll=null;}toApp({astral:'ready'});}\
return;}\
if(d.event!=='infoDelivery'||!d.info||typeof d.info!=='object')return;\
var out={astral:'info'},n=0,i,k,v;\
for(i=0;i<KEYS.length;i++){k=KEYS[i];v=d.info[k];\
if(typeof v==='number'||typeof v==='boolean'){out[k]=v;n++;}}\
if(n)toApp(out);}\
function ytFromApp(origin,d){\
if(!d||typeof d!=='object')return;\
if(d.astral==='subscribe'){\
appOrigin=origin;toApp({astral:'subscribed'});\
if(ready){toApp({astral:'ready'});return;}\
if(poll)return;\
var n=0;poll=setInterval(function(){\
if(ready||++n>40){clearInterval(poll);poll=null;return;}\
toPlayer({event:'listening',id:1,channel:'widget'});},250);\
return;}\
if(d.astral!=='cmd')return;\
var at=FUNCS.indexOf(d.func);\
if(at<0)return;\
var args=Array.isArray(d.args)?d.args:[];\
if(args.length>2)return;\
for(var j=0;j<args.length;j++){var t=typeof args[j];if(t!=='number'&&t!=='boolean')return;}\
toPlayer({event:'command',func:FUNCS[at],args:args,id:1,channel:'widget'});}\
function viRegister(){\
for(var i=0;i<want.length;i++){\
if(reg.indexOf(want[i])<0){reg.push(want[i]);toPlayer({method:'addEventListener',value:want[i]});}}}\
function viReady(){\
if(ready)return;\
ready=true;\
if(poll){clearInterval(poll);poll=null;}\
viRegister();}\
function viFromPlayer(raw){\
var d=parse(raw);\
if(!d)return;\
var ev=EVENTS.indexOf(d.event);\
if(ev>=0){\
if(EVENTS[ev]==='ready')viReady();\
var out={event:EVENTS[ev]},data={},n=0,i,k,v;\
if(d.data&&typeof d.data==='object'){\
for(i=0;i<FIELDS.length;i++){k=FIELDS[i];v=d.data[k];\
if(typeof v==='number'){data[k]=v;n++;}}}\
if(n)out.data=data;\
toApp(out);return;}\
var me=METHODS.indexOf(d.method);\
if(me<0)return;\
if(METHODS[me]==='ping'){viReady();return;}\
if(typeof d.value!=='number'&&typeof d.value!=='boolean')return;\
toApp({method:METHODS[me],value:d.value});}\
function viFromApp(origin,d){\
if(!d||typeof d!=='object')return;\
var me=METHODS.indexOf(d.method);\
if(me<0)return;\
appOrigin=origin;\
var name=METHODS[me],at;\
if(name==='addEventListener'||name==='removeEventListener'){\
var ev=EVENTS.indexOf(d.value);\
if(ev<0)return;\
var want1=EVENTS[ev];\
if(name==='removeEventListener'){\
at=reg.indexOf(want1);if(at>=0)reg.splice(at,1);\
at=want.indexOf(want1);if(at>=0)want.splice(at,1);\
toPlayer({method:'removeEventListener',value:want1});return;}\
if(want.indexOf(want1)<0)want.push(want1);\
if(ready){viRegister();return;}\
if(poll)return;\
var n=0;poll=setInterval(function(){\
if(ready||++n>40){clearInterval(poll);poll=null;return;}\
toPlayer({method:'ping'});},250);\
return;}\
if(typeof d.value==='number'){toPlayer({method:name,value:d.value});return;}\
if(d.value===undefined||d.value===null){toPlayer({method:name});}}\
addEventListener('message',function(e){\
if(e.source===frame.contentWindow){\
if(e.origin===PLAYER){if(VIMEO)viFromPlayer(e.data);else ytFromPlayer(e.data);}\
return;}\
if(e.source!==parent)return;\
if(APPS.indexOf(e.origin)<0)return;\
if(VIMEO)viFromApp(e.origin,e.data);else ytFromApp(e.origin,e.data);});\
})();";

/// `sha256-<base64>` over [`RELAY_SCRIPT`], computed once.
///
/// The CSP and the body are then the same bytes by construction, which
/// `the_relay_scripts_csp_hash_is_the_hash_of_the_script_it_ships` holds: edit
/// the script and the header follows, with no chance of shipping a hash that
/// silently blocks the relay.
fn relay_script_hash() -> &'static str {
    use base64::Engine;
    static HASH: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    HASH.get_or_init(|| {
        let digest = ring::digest::digest(&ring::digest::SHA256, RELAY_SCRIPT.as_bytes());
        format!(
            "sha256-{}",
            base64::engine::general_purpose::STANDARD.encode(digest.as_ref())
        )
    })
}

/// Whether this provider's playhead API needs the wrapper to relay for it.
///
/// Every provider that has one does, and for two different reasons.
///
/// YouTube's reason is its own: the `origin` it validates names *this*
/// document, so the app could not be the one asking even if it could reach
/// the frame.
///
/// Vimeo's reason is ours. Player.js really does answer whoever frames it,
/// and it was measured that way — directly, with no wrapper and no `origin`
/// parameter. But the Mini TV does not frame it that way: every provider goes
/// through this wrapper, because the alternative is widening the app's
/// `frame-src` and PeerTube cannot be widened to (a per-instance origin would
/// need `frame-src https:`). One framing path, one per-response CSP naming one
/// host. The consequence is that `player.vimeo.com` is two hops from the app,
/// and `playback-handoff.ts`'s `vimeoBridge` — which posts Player.js at
/// `originOf(embedUrl)`, i.e. at *this* origin — was talking to a document
/// that dropped everything it said. It reported `exact` fidelity and sampled
/// nothing: a silent degradation, which is the kind nobody files.
///
/// So the relay carries Player.js too — not a new app-facing protocol, the
/// same messages that bridge already sends, moved one hop. See [`RELAY_SCRIPT`].
fn needs_relay(provider: &prism::video::Provider) -> bool {
    provider.time_api.is_some()
}

/// The word the relay switches its vocabulary on.
fn relay_protocol(provider: &prism::video::Provider) -> &'static str {
    match provider.time_api {
        Some(prism::video::TimeApi::VimeoPlayerJs) => "vimeo",
        _ => "youtube",
    }
}

/// The document this server serves, for one provider and one id.
///
/// `referrerpolicy="origin"` rather than the default, so the header YouTube
/// needs does not depend on WebKit's default policy staying what it is today.
/// From an http document, `ReferrerPolicy::Origin` always yields the origin —
/// there is no downgrade case that could suppress it.
///
/// The player URL is built by `prism::video`, with the three things only this
/// module knows: that the frame should autoplay, the exact origin the wrapper
/// is served from, and that the embedding host is `127.0.0.1`. The origin goes
/// in because YouTube's IFrame API — which a Picture-in-Picture handoff needs,
/// since reading the playhead of a cross-origin frame is only possible through
/// the provider's own `postMessage` channel — validates it. Measured: with
/// `enablejsapi=1` and this origin, the API answers `onReady` and
/// `infoDelivery` from an ephemeral port; with a *mismatched* origin it answers
/// nothing at all while the video still plays. That is a different question
/// from the `Referer` one above, where `origin=` changed nothing.
fn wrapper_html(reference: &VideoRef, port: u16, start_s: Option<u32>) -> String {
    let provider = reference.provider();
    let origin = format!("http://127.0.0.1:{port}");
    let src = reference.player_url(&PlayerParams {
        autoplay: true,
        start_s,
        origin: Some(&origin),
        parent_host: Some("127.0.0.1"),
        js_api: true,
    });
    // The relay's two configuration values ride on an element rather than
    // inside the script, so the script text — and therefore its CSP hash —
    // never depends on which video is playing.
    let relay = if needs_relay(provider) {
        format!(
            "<div id=\"astral-relay\" hidden data-player-origin=\"{origin}\" \
             data-app-origins=\"{apps}\" data-protocol=\"{protocol}\"></div>\n\
             <script>{RELAY_SCRIPT}</script>\n",
            origin = escape_attr(&reference.frame_origin()),
            apps = escape_attr(APP_ORIGINS),
            protocol = escape_attr(relay_protocol(provider))
        )
    } else {
        String::new()
    };
    format!(
        "<!doctype html>\n\
         <html lang=\"en\"><head><meta charset=\"utf-8\"><title>Astral video</title>\n\
         <style>html,body{{margin:0;height:100%;background:#000;overflow:hidden}}\
         iframe{{display:block;width:100%;height:100%;border:0}}</style>\n\
         </head><body>\n\
         <iframe id=\"astral-player\" src=\"{src}\"\n\
         referrerpolicy=\"origin\"\n\
         allow=\"{allow}\"\n\
         allowfullscreen></iframe>\n\
         {relay}</body></html>\n",
        src = escape_attr(&src),
        allow = escape_attr(provider.allow)
    )
}

fn wrapper_response(reference: &VideoRef, port: u16, start_s: Option<u32>) -> String {
    let body = wrapper_html(reference, port, start_s);
    // `frame-src` is this provider's origin and nothing else — for a PeerTube
    // instance, that instance. A wrapper that could frame anything would make
    // the id grammar the only thing standing between a guessed token and an
    // arbitrary page.
    let frame_src = reference.frame_origin();
    // `script-src` names the hash of the one script we ship and nothing else,
    // so the relay runs and an injected `<script>` still cannot. A provider
    // with no relay gets no `script-src` at all: `default-src 'none'` already
    // forbids script, and a document that needs none should not say it may
    // have one.
    let script_src = if needs_relay(reference.provider()) {
        format!(" script-src '{}';", relay_script_hash())
    } else {
        String::new()
    };
    format!(
        "HTTP/1.1 200 OK\r\n\
         Content-Type: text/html; charset=utf-8\r\n\
         Content-Length: {len}\r\n\
         Cache-Control: no-store\r\n\
         X-Content-Type-Options: nosniff\r\n\
         Referrer-Policy: origin\r\n\
         Content-Security-Policy: default-src 'none'; frame-src {frame_src}; style-src 'unsafe-inline';{script_src} form-action 'none'; base-uri 'none'\r\n\
         Connection: close\r\n\
         \r\n\
         {body}",
        len = body.len()
    )
}

fn not_found_response() -> String {
    "HTTP/1.1 404 Not Found\r\n\
     Content-Length: 0\r\n\
     Cache-Control: no-store\r\n\
     Connection: close\r\n\
     \r\n"
        .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    const TOKEN: &str = "0123456789abcdef0123456789abcdef";
    const PORT: u16 = 38211;
    const ID: &str = "aqz-KE-bpKQ";

    fn head(method: &str, target: &str, host: &str) -> String {
        format!("{method} {target} HTTP/1.1\r\nHost: {host}\r\nAccept: */*\r\n\r\n")
    }

    fn get(target: &str) -> Route {
        route(&head("GET", target, "127.0.0.1:38211"), TOKEN, PORT)
    }

    fn wrapper(slug: &str, parts: &[&str]) -> Route {
        Route::Wrapper {
            reference: VideoRef::new(slug, parts).expect("a valid reference"),
            start_s: None,
        }
    }

    /// One id per provider that the provider's own site really serves — real
    /// ids, so `serve_for_a_browser` can be opened and watched rather than
    /// only parsed. Odysee's is a claim whose name holds commas, which is the
    /// id in the table that most needs escaping on the way into the page.
    fn sample(slug: &str) -> Vec<&'static str> {
        match slug {
            "youtube" => vec![ID],
            "vimeo" => vec!["22439234"],
            "dailymotion" => vec!["x8r4af3"],
            "twitch" => vec!["gamesdonequick"],
            "twitch_vod" => vec!["2898057450"],
            "soundcloud" => vec!["forss", "flickermood"],
            "odysee" => vec![
                "gaussian-splats,-dlss,-outliner,-and",
                "f0d516c5f0ac4c3d744cdcf17b79cd522209eeb6",
            ],
            "peertube" => vec!["framatube.org", "kkGMgK9ZtnKfYAgnEtQxbv"],
            other => panic!("no sample id for {other}"),
        }
    }

    fn target(slug: &str, parts: &[&str]) -> String {
        format!("/embed/{slug}/{TOKEN}/{}", parts.join("/"))
    }

    #[test]
    fn serves_the_wrapper_for_a_valid_token_and_id() {
        assert_eq!(get(&format!("/embed/youtube/{TOKEN}/{ID}")), wrapper("youtube", &[ID]));
    }

    #[test]
    fn a_wrong_token_gets_nothing() {
        let wrong = "f".repeat(32);
        assert_eq!(get(&format!("/embed/youtube/{wrong}/{ID}")), Route::NotFound);
        assert_eq!(get(&format!("/embed/youtube//{ID}")), Route::NotFound);
    }

    #[test]
    fn only_an_eleven_character_youtube_id_is_accepted() {
        for bad in [
            "short",
            "waytoolongvideoid",
            "aqz-KE-bpK",   // ten
            "aqz-KE-bpKQ1", // twelve
            "../../etc/pa",
            "aqz-KE-bpK.",
            "aqz KE-bpKQ",
            "",
        ] {
            assert_eq!(
                get(&format!("/embed/youtube/{TOKEN}/{bad}")),
                Route::NotFound,
                "id {bad:?} should not have been served"
            );
        }
    }

    #[test]
    fn nothing_but_the_one_route_is_served() {
        for target in [
            "/",
            "/embed",
            "/embed/youtube/",
            &format!("/embed/youtube/{TOKEN}"),
            &format!("/embed/youtube/{TOKEN}/{ID}/extra"),
            &format!("/embed/youtube/{TOKEN}/{ID}?autoplay=0"),
            &format!("/../embed/youtube/{TOKEN}/{ID}"),
        ] {
            assert_eq!(get(target), Route::NotFound, "{target} should be a 404");
        }
    }

    #[test]
    fn only_get_is_served() {
        for method in ["POST", "PUT", "DELETE", "HEAD", "OPTIONS"] {
            assert_eq!(
                route(
                    &head(method, &format!("/embed/youtube/{TOKEN}/{ID}"), "127.0.0.1:38211"),
                    TOKEN,
                    PORT
                ),
                Route::NotFound
            );
        }
    }

    /// A page on `evil.test` whose DNS answers 127.0.0.1 reaches this socket,
    /// but sends `Host: evil.test`.
    #[test]
    fn a_rebound_hostname_gets_nothing() {
        for host in ["evil.test", "localhost:38211", "127.0.0.1", "127.0.0.1:1", ""] {
            assert_eq!(
                route(
                    &head("GET", &format!("/embed/youtube/{TOKEN}/{ID}"), host),
                    TOKEN,
                    PORT
                ),
                Route::NotFound,
                "host {host:?} should not have been served"
            );
        }
    }

    #[test]
    fn a_request_with_no_host_header_gets_nothing() {
        let head = format!("GET /embed/youtube/{TOKEN}/{ID} HTTP/1.1\r\n\r\n");
        assert_eq!(route(&head, TOKEN, PORT), Route::NotFound);
    }

    #[test]
    fn garbage_on_the_socket_gets_nothing() {
        // What a TLS ClientHello looks like once lossily decoded — which is
        // exactly what arrives if the page's CSP still carries
        // `upgrade-insecure-requests`.
        assert_eq!(route("\u{16}\u{3}\u{1}\u{5}\u{e5}", TOKEN, PORT), Route::NotFound);
        assert_eq!(route("", TOKEN, PORT), Route::NotFound);
    }

    #[test]
    fn the_wrapper_frames_youtube_and_asks_for_an_origin_referrer() {
        let html = wrapper_html(&VideoRef::new("youtube", &[ID]).unwrap(), PORT, None);
        assert!(html.contains(&format!(
            "https://www.youtube-nocookie.com/embed/{ID}?autoplay=1&amp;rel=0"
        )));
        // Without this attribute the header YouTube needs depends on a WebKit
        // default, which is how error 153 got here in the first place.
        assert!(html.contains("referrerpolicy=\"origin\""));
        assert!(html.contains("allow=\"autoplay; encrypted-media; fullscreen; picture-in-picture\""));
    }

    #[test]
    fn the_wrapper_response_declares_its_length_and_locks_itself_down() {
        let reference = VideoRef::new("youtube", &[ID]).unwrap();
        let response = wrapper_response(&reference, PORT, None);
        let body = wrapper_html(&reference, PORT, None);
        assert!(response.contains(&format!("Content-Length: {}", body.len())));
        assert!(response.contains("frame-src https://www.youtube-nocookie.com"));
        assert!(response.contains("default-src 'none'"));
        assert!(response.ends_with(&body));
    }

    #[test]
    fn a_minted_token_is_thirty_two_hex_characters_and_does_not_repeat() {
        let a = mint_token().expect("token");
        let b = mint_token().expect("token");
        assert_eq!(a.len(), 32);
        assert!(a.bytes().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(a, b);
    }

    // ── The provider registry ───────────────────────────────────────────────

    #[test]
    fn every_provider_in_the_table_has_a_route() {
        for p in video::PROVIDERS {
            let parts = sample(p.slug);
            assert_eq!(
                get(&target(p.slug, &parts)),
                wrapper(p.slug, &parts),
                "{} has no working route",
                p.slug
            );
        }
    }

    /// One negative per provider, in each position of its id.
    ///
    /// The strings below are the ones *no* grammar in the table may accept:
    /// empty, quoted, pathed, or longer than any id. A string that one
    /// provider rejects and another legitimately accepts (`x`, `tracks`) is
    /// not a negative — it is covered by that provider's own grammar test in
    /// `prism::video`. Nothing here holds a space, because a space cannot
    /// reach a grammar at all: see
    /// `a_space_ends_the_request_target_before_any_id_sees_it`.
    #[test]
    fn every_provider_refuses_an_id_that_is_not_its_own() {
        let overlong = "a".repeat(300);
        for p in video::PROVIDERS {
            for bad in ["", "\"", "'", "<x>", "a?b", "a&b", "a#b", "../../etc/passwd", &overlong] {
                for position in 0..p.id_segments() {
                    let mut parts = sample(p.slug);
                    parts[position] = bad;
                    assert_eq!(
                        get(&target(p.slug, &parts)),
                        Route::NotFound,
                        "{} served {bad:?} as {}",
                        p.slug,
                        p.id_parts[position]
                    );
                }
            }
            // An id with the wrong number of segments is not this provider's.
            let mut too_many = sample(p.slug);
            too_many.push("extra");
            assert_eq!(get(&target(p.slug, &too_many)), Route::NotFound, "{}", p.slug);
            assert_eq!(
                get(&target(p.slug, &sample(p.slug)[..p.id_segments() - 1])),
                Route::NotFound,
                "{}",
                p.slug
            );
        }
    }

    #[test]
    fn an_unknown_provider_gets_nothing_and_is_never_echoed() {
        for slug in [
            "youtub",
            "YouTube",
            "..",
            "../youtube",
            "youtube.com",
            "%2e%2e",
            "evil",
            "",
        ] {
            let target = format!("/embed/{slug}/{TOKEN}/{ID}");
            assert_eq!(get(&target), Route::NotFound, "slug {slug:?} should be a 404");
        }
        // 404 is a constant: there is nowhere for a slug to be reflected.
        assert!(!not_found_response().contains("evil"));
        assert!(not_found_response().contains("Content-Length: 0"));
    }

    /// The test this module exists to keep passing: nothing a caller can put
    /// in an id can leave the `src` attribute.
    #[test]
    fn a_hostile_id_cannot_escape_the_attribute() {
        let hostile = [
            "\" onload=\"alert(1)",
            "\"><script>alert(1)</script>",
            "' onerror='alert(1)",
            "javascript:alert(1)",
            "https://evil.test/player",
            "//evil.test/player",
            "x&autoplay=0&list=evil",
            "<img src=x>",
        ];
        for p in video::PROVIDERS {
            for bad in hostile {
                // First line: the route never builds a page for it at all.
                for position in 0..p.id_segments() {
                    let mut parts = sample(p.slug);
                    parts[position] = bad;
                    assert_eq!(
                        get(&target(p.slug, &parts)),
                        Route::NotFound,
                        "{} served {bad:?}",
                        p.slug
                    );
                }
            }
            // Second line: even if a grammar were widened to let one through,
            // the attribute still closes where we closed it. Rendered with a
            // legitimate id, the page has exactly one `src="…"` and one
            // `allow="…"`, and no quote inside either.
            let html = wrapper_html(
                &VideoRef::new(p.slug, &sample(p.slug)).unwrap(),
                PORT,
                Some(90),
            );
            assert_eq!(html.matches("<iframe").count(), 1, "{}", p.slug);
            assert_eq!(html.matches("src=\"").count(), 1, "{}", p.slug);
            assert_eq!(html.matches("allow=\"").count(), 1, "{}", p.slug);
            assert!(!html.contains("javascript:"), "{}", p.slug);
            // The only script on the page is the relay, byte for byte, and
            // only where a relay is wanted: nothing a caller sent can reach
            // the inside of a `<script>`.
            let scripts = html.matches("<script").count();
            assert_eq!(scripts, usize::from(needs_relay(p)), "{}", p.slug);
            if scripts == 1 {
                assert_eq!(
                    html.split("<script>").nth(1).and_then(|s| s.split("</script>").next()),
                    Some(RELAY_SCRIPT),
                    "{}",
                    p.slug
                );
            }
            let src = html
                .split("src=\"")
                .nth(1)
                .and_then(|s| s.split('"').next())
                .expect("a src");
            assert!(src.starts_with("https://"), "{}: {src}", p.slug);
            assert!(!src.contains('<'), "{}", p.slug);
            // A raw `&` in an attribute is not an injection, but it is not
            // HTML either: every one of them is escaped.
            for (i, _) in src.match_indices('&') {
                assert!(
                    src[i..].starts_with("&amp;") || src[i..].starts_with("&#"),
                    "{}: unescaped & in {src}",
                    p.slug
                );
            }
        }
    }

    /// A space never reaches an id, because the request target is the second
    /// space-delimited token of the request line: everything from the first
    /// space on is the HTTP version as far as this parser is concerned. So an
    /// id with a space in it is a *shorter* id, which then faces the same
    /// grammar as any other.
    #[test]
    fn a_space_ends_the_request_target_before_any_id_sees_it() {
        // Truncated to ten characters, which is not a YouTube id.
        assert_eq!(get(&format!("/embed/youtube/{TOKEN}/aqz-KE-bpK Q")), Route::NotFound);
        // Truncated to exactly a valid id: served, and what it serves is that
        // id — nothing after the space can be smuggled anywhere.
        assert_eq!(
            get(&format!("/embed/youtube/{TOKEN}/{ID} \"><script>")),
            wrapper("youtube", &[ID])
        );
    }

    /// Escaping is the half of the guard that does not depend on a grammar
    /// being right, so it is tested on its own.
    #[test]
    fn the_attribute_escaper_handles_what_a_grammar_might_let_through() {
        assert_eq!(escape_attr("a&b"), "a&amp;b");
        assert_eq!(escape_attr("\" onload=x"), "&quot; onload=x");
        assert_eq!(escape_attr("'"), "&#39;");
        assert_eq!(escape_attr("<b>"), "&lt;b&gt;");
        assert_eq!(escape_attr("https://x/y?a=1&b=2"), "https://x/y?a=1&amp;b=2");
    }

    // ── The Picture-in-Picture relay ────────────────────────────────────────

    /// The hash in the header is the hash of the bytes in the body. Computed
    /// here from the shipped script with an independent call, so a hand-edited
    /// header or a script edited without rebuilding the hash fails loudly
    /// instead of silently blocking the relay.
    #[test]
    fn the_relay_scripts_csp_hash_is_the_hash_of_the_script_it_ships() {
        use base64::Engine;
        let digest = ring::digest::digest(&ring::digest::SHA256, RELAY_SCRIPT.as_bytes());
        let expected = format!(
            "sha256-{}",
            base64::engine::general_purpose::STANDARD.encode(digest.as_ref())
        );
        assert_eq!(relay_script_hash(), expected);

        let response = wrapper_response(&VideoRef::new("youtube", &[ID]).unwrap(), PORT, None);
        assert!(response.contains(&format!("script-src '{expected}';")));
        // The script in the body is exactly what was hashed.
        let body = response.split("\r\n\r\n").nth(1).expect("a body");
        assert!(body.contains(&format!("<script>{RELAY_SCRIPT}</script>")));
        // And `unsafe-inline` never appears for script: that was the ask this
        // hash exists to refuse.
        let csp = response
            .lines()
            .find(|l| l.starts_with("Content-Security-Policy:"))
            .expect("a CSP");
        assert!(!csp.contains("script-src 'unsafe-inline'"), "{csp}");
        assert!(csp.contains("default-src 'none'"));
    }

    #[test]
    fn the_relay_ships_for_every_provider_with_a_playhead_api_and_no_other() {
        for p in video::PROVIDERS {
            let response = wrapper_response(
                &VideoRef::new(p.slug, &sample(p.slug)).unwrap(),
                PORT,
                None,
            );
            let has_script = response.contains("<script>");
            assert_eq!(has_script, p.time_api.is_some(), "{}", p.slug);
            assert_eq!(has_script, needs_relay(p), "{}", p.slug);
            // A document with no script does not claim it may have one.
            assert_eq!(response.contains("script-src"), has_script, "{}", p.slug);
        }
        // Exactly the two rows that declare a playhead API.
        let relayed: Vec<&str> = video::PROVIDERS
            .iter()
            .filter(|p| needs_relay(p))
            .map(|p| p.slug)
            .collect();
        assert_eq!(relayed, vec!["youtube", "vimeo"]);
        assert_eq!(
            video::provider("vimeo").unwrap().time_api.map(prism::video::TimeApi::as_str),
            Some("vimeo-player-js")
        );
    }

    /// The relay's vocabulary is closed, and the script says so in its own
    /// text: the allowlists are literals, the origins are checked, and there
    /// is no construct that could turn a message into code or into a property
    /// name. Read as text because that is what the browser will run.
    #[test]
    fn the_relay_forwards_a_closed_vocabulary_and_nothing_else() {
        // Exactly the commands the handoff needs.
        for func in [
            "playVideo",
            "pauseVideo",
            "stopVideo",
            "seekTo",
            "mute",
            "unMute",
            "setVolume",
            "setPlaybackRate",
        ] {
            assert!(RELAY_SCRIPT.contains(&format!("'{func}'")), "{func} missing");
        }
        // The forwarded name is the allowlist entry, never the caller's string.
        assert!(RELAY_SCRIPT.contains("FUNCS.indexOf(d.func)"));
        assert!(RELAY_SCRIPT.contains("func:FUNCS[at]"));
        assert!(!RELAY_SCRIPT.contains("func:d.func"));
        // Both hops are origin-checked, and nothing is ever broadcast.
        assert!(RELAY_SCRIPT.contains("APPS.indexOf(e.origin)<0"));
        assert!(RELAY_SCRIPT.contains("e.origin===PLAYER"));
        assert!(RELAY_SCRIPT.contains("e.source!==parent"));
        assert!(RELAY_SCRIPT.contains("postMessage(m,appOrigin)"));
        assert!(!RELAY_SCRIPT.contains("'*'"), "a relay must not broadcast");
        // Arguments are numbers or booleans, at most two.
        assert!(RELAY_SCRIPT.contains("args.length>2"));
        assert!(RELAY_SCRIPT.contains("t!=='number'&&t!=='boolean'"));
        // No way from a message to code or to a dynamic property.
        for forbidden in ["eval", "Function(", "innerHTML", "document.write", "import("] {
            assert!(!RELAY_SCRIPT.contains(forbidden), "{forbidden} in the relay");
        }
        // The script is a constant: no id, port or origin is interpolated in,
        // which is what keeps its hash a constant.
        assert!(!RELAY_SCRIPT.contains("127.0.0.1"));
        assert!(!RELAY_SCRIPT.contains(ID));
    }

    /// Vimeo's half of the relay: Player.js, with its own allowlists.
    #[test]
    fn the_vimeo_relay_forwards_player_js_and_only_player_js() {
        for method in [
            "addEventListener",
            "removeEventListener",
            "play",
            "pause",
            "setCurrentTime",
            "getCurrentTime",
            "getDuration",
            "getPaused",
            "setVolume",
            "getVolume",
            "setPlaybackRate",
        ] {
            assert!(RELAY_SCRIPT.contains(&format!("'{method}'")), "{method} missing");
        }
        // The two the bridge in `playback-handoff.ts` actually sends.
        assert!(RELAY_SCRIPT.contains("'addEventListener'"));
        assert!(RELAY_SCRIPT.contains("'setCurrentTime'"));
        // And the events it reads back.
        for event in ["ready", "timeupdate"] {
            assert!(RELAY_SCRIPT.contains(&format!("'{event}'")), "{event} missing");
        }
        // Rebuilt from the allowlists, never echoed.
        assert!(RELAY_SCRIPT.contains("method:METHODS[me]"));
        assert!(RELAY_SCRIPT.contains("event:EVENTS[ev]"));
        assert!(!RELAY_SCRIPT.contains("method:d.method"));
        assert!(!RELAY_SCRIPT.contains("event:d.event"));
        // A `value` is a number, or one of the event names, or absent.
        assert!(RELAY_SCRIPT.contains("EVENTS.indexOf(d.value)"));
        assert!(RELAY_SCRIPT.contains("typeof d.value==='number'"));
    }

    /// Vimeo's two measured requirements, held as code: register when the
    /// player says ready, and register each event exactly once.
    #[test]
    fn the_vimeo_relay_registers_a_listener_when_the_player_is_ready_and_once_only() {
        // Asked for, then registered — two lists, not one.
        assert!(RELAY_SCRIPT.contains("want=[],reg=[]"));
        assert!(RELAY_SCRIPT.contains("if(reg.indexOf(want[i])<0)"));
        assert!(RELAY_SCRIPT.contains("if(want.indexOf(want1)<0)want.push(want1)"));
        // `ready` comes from the player, never from the app.
        assert!(RELAY_SCRIPT.contains("if(EVENTS[ev]==='ready')viReady()"));
        assert!(RELAY_SCRIPT.contains("if(METHODS[me]==='ping')"));
        assert!(RELAY_SCRIPT.contains("'ping'"));
        // Until then the app's request is held, not forwarded.
        assert!(RELAY_SCRIPT.contains("if(ready){viRegister();return;}"));
    }

    /// Each player's own wire format: a JSON string for YouTube, a structured
    /// object for Vimeo. Measured — a stringified Player.js message is
    /// ignored by the modern player.
    #[test]
    fn the_relay_speaks_each_players_own_wire_format() {
        assert!(RELAY_SCRIPT.contains("postMessage(VIMEO?m:JSON.stringify(m),PLAYER)"));
    }

    #[test]
    fn each_relayed_provider_declares_its_own_protocol() {
        assert_eq!(relay_protocol(video::provider("youtube").unwrap()), "youtube");
        assert_eq!(relay_protocol(video::provider("vimeo").unwrap()), "vimeo");
        let yt = wrapper_html(&VideoRef::new("youtube", &[ID]).unwrap(), PORT, None);
        assert!(yt.contains("data-protocol=\"youtube\""));
        let vi = wrapper_html(&VideoRef::new("vimeo", &["22439234"]).unwrap(), PORT, None);
        assert!(vi.contains("data-protocol=\"vimeo\""));
        // Vimeo is relayed for containment, not because Player.js needs an
        // origin: no `enablejsapi` and no `origin=` on its embed URL.
        assert!(!vi.contains("enablejsapi"));
        let src = vi.split("src=\"").nth(1).and_then(|s| s.split('"').next()).unwrap();
        assert!(!src.contains("origin="), "{src}");
        // One script, one hash, both protocols.
        assert!(vi.contains(&format!("<script>{RELAY_SCRIPT}</script>")));
        assert!(wrapper_response(&VideoRef::new("vimeo", &["22439234"]).unwrap(), PORT, None)
            .contains(&format!("script-src '{}';", relay_script_hash())));
    }

    /// The row the registry withholds is unroutable here too.
    #[test]
    fn a_withheld_provider_has_no_route() {
        assert!(video::PROVIDERS.iter().all(|p| p.slug != "archive"));
        assert_eq!(get(&format!("/embed/archive/{TOKEN}/BigBuckBunny_124")), Route::NotFound);
        assert!(video_embed_providers().iter().all(|i| i.slug != "archive"));
    }

    /// The fact the UI needs to say "this one may stop working".
    #[test]
    fn the_table_admits_which_provider_rides_on_a_borrowed_player_id() {
        let borrowed: Vec<&str> = video_embed_providers()
            .iter()
            .filter(|i| i.borrowed_player_id)
            .map(|i| i.slug)
            .collect();
        assert_eq!(borrowed, vec!["dailymotion"]);
        // And it is visible over IPC, which is the whole point.
        let json = serde_json::to_value(video_embed_providers()).unwrap();
        let dm = json
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["slug"] == "dailymotion")
            .unwrap();
        assert_eq!(dm["borrowed_player_id"], true);
    }

    #[test]
    fn the_relay_learns_both_origins_from_the_page_not_from_a_message() {
        let html = wrapper_html(&VideoRef::new("youtube", &[ID]).unwrap(), PORT, None);
        assert!(html.contains("id=\"astral-relay\""));
        assert!(html.contains("data-player-origin=\"https://www.youtube-nocookie.com\""));
        // Both platform spellings of the app's own origin, and nothing else.
        assert!(html.contains("data-app-origins=\"tauri://localhost http://tauri.localhost\""));
        assert!(html.contains("id=\"astral-player\""), "the relay finds the frame by id");
        assert_eq!(APP_ORIGINS.split(' ').count(), 2);
        for origin in APP_ORIGINS.split(' ') {
            assert!(
                origin == "tauri://localhost" || origin == "http://tauri.localhost",
                "{origin} is not an Astral origin"
            );
        }
    }

    #[test]
    fn the_csp_names_the_frame_origin_of_the_provider_that_was_asked_for() {
        for (slug, parts, origin) in [
            ("youtube", vec![ID], "https://www.youtube-nocookie.com"),
            ("vimeo", vec!["22439234"], "https://player.vimeo.com"),
            ("dailymotion", vec!["x8r4af3"], "https://geo.dailymotion.com"),
            ("twitch", vec!["gamesdonequick"], "https://player.twitch.tv"),
            ("soundcloud", vec!["forss", "flickermood"], "https://w.soundcloud.com"),
            ("odysee", sample("odysee"), "https://odysee.com"),
            (
                "peertube",
                vec!["framatube.org", "kkGMgK9ZtnKfYAgnEtQxbv"],
                "https://framatube.org",
            ),
        ] {
            let response = wrapper_response(&VideoRef::new(slug, &parts).unwrap(), PORT, None);
            assert!(
                response.contains(&format!("frame-src {origin};")),
                "{slug} should frame only {origin}"
            );
            // One origin, never a wildcard.
            assert!(!response.contains("frame-src https:;"), "{slug}");
            assert!(!response.contains('*'), "{slug}");
        }
    }

    #[test]
    fn a_start_time_is_the_only_thing_allowed_after_an_id() {
        assert_eq!(
            get(&format!("/embed/youtube/{TOKEN}/{ID}/t90")),
            Route::Wrapper {
                reference: VideoRef::new("youtube", &[ID]).unwrap(),
                start_s: Some(90)
            }
        );
        let html = wrapper_html(&VideoRef::new("youtube", &[ID]).unwrap(), PORT, Some(90));
        assert!(html.contains("&amp;start=90"));
        // Two-part ids take it too, after both parts.
        assert_eq!(
            get(&format!("/embed/peertube/{TOKEN}/framatube.org/kkGMgK9ZtnKfYAgnEtQxbv/t5")),
            Route::Wrapper {
                reference: VideoRef::new("peertube", &["framatube.org", "kkGMgK9ZtnKfYAgnEtQxbv"])
                    .unwrap(),
                start_s: Some(5)
            }
        );
        for bad in ["t", "t-1", "tx", "90", "t1234567", "t9.5", "T90", "t 9"] {
            assert_eq!(
                get(&format!("/embed/youtube/{TOKEN}/{ID}/{bad}")),
                Route::NotFound,
                "{bad:?} is not a start time"
            );
        }
    }

    #[test]
    fn the_youtube_wrapper_asks_for_the_js_api_with_this_exact_origin() {
        let html = wrapper_html(&VideoRef::new("youtube", &[ID]).unwrap(), PORT, None);
        // Measured: a mismatched `origin` leaves the API silent while the
        // video still plays, so the value is the port we actually bound.
        assert!(html.contains("&amp;enablejsapi=1"));
        assert!(html.contains(&format!(
            "&amp;origin=http%3A%2F%2F127.0.0.1%3A{PORT}"
        )));
        // No other provider gets the parameter: it is YouTube's.
        let vimeo = wrapper_html(&VideoRef::new("vimeo", &["22439234"]).unwrap(), PORT, None);
        assert!(!vimeo.contains("enablejsapi"));
    }

    #[test]
    fn the_twitch_wrapper_names_the_loopback_host_as_its_parent() {
        // Without `parent`, Twitch's player document carries a
        // `frame-ancestors` that names nothing and the frame is refused.
        for slug in ["twitch", "twitch_vod"] {
            let html = wrapper_html(&VideoRef::new(slug, &sample(slug)).unwrap(), PORT, None);
            assert!(html.contains("&amp;parent=127.0.0.1"), "{slug}");
        }
    }

    // ── The contract the frontend reads ─────────────────────────────────────

    #[test]
    fn the_base_url_is_a_template_the_frontend_fills_in() {
        let base = base_url(PORT, TOKEN);
        assert_eq!(base, format!("http://127.0.0.1:{PORT}/embed/{{provider}}/{TOKEN}"));
        // What the frontend builds from it reaches the route it was promised.
        for p in video::PROVIDERS {
            let parts = sample(p.slug);
            let url = format!(
                "{}/{}",
                base.replace(PROVIDER_PLACEHOLDER, p.slug),
                parts.join("/")
            );
            let path = url.strip_prefix(&format!("http://127.0.0.1:{PORT}")).unwrap();
            assert_eq!(get(path), wrapper(p.slug, &parts), "{}", p.slug);
        }
    }

    #[test]
    fn the_command_returns_every_provider_with_what_the_ui_needs() {
        let table = video_embed_providers();
        assert_eq!(table.len(), video::PROVIDERS.len());
        let json = serde_json::to_value(&table).expect("serializable over IPC");
        let rows = json.as_array().unwrap();
        for row in rows {
            let slug = row["slug"].as_str().unwrap();
            assert!(video::provider(slug).is_some());
            assert!(row["name"].as_str().is_some_and(|n| !n.is_empty()), "{slug}");
            assert!(row["live_capable"].is_boolean(), "{slug}");
            assert!(row["audio_only"].is_boolean(), "{slug}");
            assert!(
                row["aspect_ratio"].is_f64() ^ row["fixed_height_px"].is_u64(),
                "{slug}: exactly one sizing"
            );
            let allow = row["allow"].as_str().unwrap();
            assert!(allow.contains("picture-in-picture"), "{slug}");
            assert_eq!(
                row["id_parts"].as_array().unwrap().len(),
                row["id_patterns"].as_array().unwrap().len(),
                "{slug}: a part with no pattern"
            );
        }
        // The two rows the Mini TV treats specially, as data rather than as a
        // string the frontend would have had to know.
        let live: Vec<&str> = rows
            .iter()
            .filter(|r| r["live_capable"] == true)
            .map(|r| r["slug"].as_str().unwrap())
            .collect();
        assert!(live.contains(&"twitch"), "a live channel is a Twitch channel");
        let audio: Vec<&str> = rows
            .iter()
            .filter(|r| r["audio_only"] == true)
            .map(|r| r["slug"].as_str().unwrap())
            .collect();
        assert_eq!(audio, vec!["soundcloud"]);
    }

    /// The patterns the frontend validates with must never refuse an id this
    /// route would have served — that is the drift that shows up as a video
    /// the UI declines to play for no visible reason. They may be *looser*
    /// than the grammar: SoundCloud's reserved owners and Odysee's hex-only
    /// claim ids cannot be said in a regex, and the server is the authority.
    #[test]
    fn no_id_pattern_is_stricter_than_the_grammar_behind_it() {
        let corpus = [
            "aqz-KE-bpKQ",
            "22439234",
            "x8r4af3",
            "gamesdonequick",
            "2898057450",
            "forss",
            "flickermood",
            "tracks",
            "293",
            "welcome-to-odysee",
            "f0d516c5",
            "framatube.org",
            "kkGMgK9ZtnKfYAgnEtQxbv",
            "9c9de5e8-0a1e-484a-b099-e80766180a6d",
            "tilvids.com",
            "a,b.c-d_e",
            "x",
            "",
            "a b",
            "\"",
        ];
        for p in video::PROVIDERS {
            let info = ProviderInfo::from(p);
            let patterns: Vec<regex::Regex> = info
                .id_patterns
                .iter()
                .map(|p| regex::Regex::new(p).expect("a valid pattern"))
                .collect();
            assert_eq!(patterns.len(), p.id_segments(), "{}", p.slug);
            for candidate in corpus {
                for position in 0..p.id_segments() {
                    let mut parts = sample(p.slug);
                    parts[position] = candidate;
                    if VideoRef::new(p.slug, &parts).is_some() {
                        assert!(
                            patterns[position].is_match(candidate),
                            "{}: the route serves {candidate:?} as {} but the pattern {:?} refuses it",
                            p.slug,
                            p.id_parts[position],
                            info.id_patterns[position]
                        );
                    }
                }
            }
            // Anchored, or a pattern would pass a string with an id inside it.
            for pattern in info.id_patterns {
                assert!(pattern.starts_with('^') && pattern.ends_with('$'), "{}", p.slug);
            }
        }
    }

    /// Hold the real origin open for a real browser, on demand:
    ///
    ///     cargo test -p astral-desktop -- --ignored serve_for_a_browser --nocapture
    ///
    /// Prints one URL per provider — the exact URLs the Mini TV will frame,
    /// from an ephemeral port like the shipped one — and keeps the listener up
    /// for five minutes. This is how the table was checked, and it is how the
    /// next provider should be: every row was opened in a browser from this
    /// origin and the `<video>` inside the frame was asked for its
    /// `currentTime`. A provider that has only ever passed a unit test is a
    /// provider nobody has watched.
    #[tokio::test]
    #[ignore]
    async fn serve_for_a_browser() {
        let token = mint_token().expect("token");
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.expect("bind");
        let port = listener.local_addr().expect("addr").port();
        let base = base_url(port, &token);
        tokio::spawn(serve(listener, token, port));
        for p in video::PROVIDERS {
            eprintln!(
                "{}\t{}/{}",
                p.slug,
                base.replace(PROVIDER_PLACEHOLDER, p.slug),
                sample(p.slug).join("/")
            );
        }
        tokio::time::sleep(Duration::from_secs(300)).await;
    }

    /// End to end over a real socket: the listener serves the wrapper for the
    /// URL `video_embed_base` hands the frontend, for every provider, and 404s
    /// a guessed token.
    #[tokio::test]
    async fn the_listener_serves_the_base_url_it_advertises() {
        let token = mint_token().expect("token");
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.expect("bind");
        let port = listener.local_addr().expect("addr").port();
        let base = base_url(port, &token);
        tokio::spawn(serve(listener, token, port));

        let client = reqwest::Client::new();
        for p in video::PROVIDERS {
            let parts = sample(p.slug);
            let url = format!(
                "{}/{}",
                base.replace(PROVIDER_PLACEHOLDER, p.slug),
                parts.join("/")
            );
            let ok = client.get(&url).send().await.expect("send");
            assert_eq!(ok.status(), 200, "{}", p.slug);
            let origin = VideoRef::new(p.slug, &parts).unwrap().frame_origin();
            assert_eq!(
                ok.headers()
                    .get("content-security-policy")
                    .and_then(|v| v.to_str().ok())
                    .map(|v| v.contains(&format!("frame-src {origin}"))),
                Some(true),
                "{}",
                p.slug
            );
            let body = ok.text().await.expect("body");
            assert!(body.contains(parts.last().unwrap()), "{}", p.slug);
        }

        let guessed = format!(
            "{}/{ID}",
            base_url(port, &"0".repeat(32)).replace(PROVIDER_PLACEHOLDER, "youtube")
        );
        assert_eq!(
            client.get(guessed).send().await.expect("send").status(),
            404
        );
        // An unknown provider, with the real token.
        let unknown = format!("{}/{ID}", base.replace(PROVIDER_PLACEHOLDER, "evil"));
        assert_eq!(
            client.get(unknown).send().await.expect("send").status(),
            404
        );
    }
}
