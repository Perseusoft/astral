//! A loopback HTTP origin, for the sole purpose of giving a YouTube embed a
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
//! document, a page whose only content is the YouTube iframe. YouTube then sees
//! `Referer: http://127.0.0.1:<port>/` and plays.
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
//! ## Exposure
//!
//! The listener binds `127.0.0.1` only, on an ephemeral port, and answers 404 to
//! everything except `GET /embed/youtube/<token>/<videoId>` where `<token>` is 16
//! random bytes minted at startup and `<videoId>` is exactly eleven characters of
//! `[A-Za-z0-9_-]`. The `Host` header must be the loopback authority we bound, so
//! a page that resolves its own hostname to 127.0.0.1 cannot reach it. It holds
//! no state and reads nothing from disk, so the worst a caller who guesses the
//! token can do is render a YouTube player.

use std::net::SocketAddr;
use std::time::Duration;

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

/// How much of a request we are willing to read before giving up on it.
const MAX_REQUEST_BYTES: usize = 8 * 1024;
/// How long a single connection may take to send its request head.
const READ_TIMEOUT: Duration = Duration::from_secs(5);
const ROUTE_PREFIX: &str = "/embed/youtube/";

/// The base URL the frontend appends `/<videoId>` to, resolved once per run.
static BASE: tokio::sync::OnceCell<Result<String, String>> = tokio::sync::OnceCell::const_new();

/// Return the embed base URL, starting the loopback listener on first use.
///
/// The `Err` case is what the player panel turns into a sentence: there is no
/// configuration the user could change to make an absent listener work, so the
/// UI offers to open the video on YouTube instead.
#[tauri::command]
pub async fn video_embed_base() -> Result<String, String> {
    BASE.get_or_init(|| async { start().await }).await.clone()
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

    let base = format!("http://127.0.0.1:{port}{ROUTE_PREFIX}{token}");
    tracing::info!(port, "video embed origin listening");

    tauri::async_runtime::spawn(serve(listener, token, port));
    Ok(base)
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
        Route::Wrapper(video_id) => {
            // The one line that says the player actually got its page. Without
            // it, "the video does not play" and "the video never asked" look
            // identical in a user's log.
            tracing::info!(%video_id, "video embed wrapper served");
            wrapper_response(&video_id)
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
    /// `GET /embed/youtube/<token>/<videoId>` with a valid token and id.
    Wrapper(String),
    NotFound,
}

/// Decide what a request head is allowed to get. Pure, so it can be tested
/// without a socket.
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

    // No query string, no path beyond the two segments: the frontend sends
    // neither, so anything else is not us.
    let Some(rest) = target.strip_prefix(ROUTE_PREFIX) else {
        return Route::NotFound;
    };
    let Some((presented_token, video_id)) = rest.split_once('/') else {
        return Route::NotFound;
    };
    if !constant_time_eq(presented_token, token) || !is_youtube_id(video_id) {
        return Route::NotFound;
    }
    Route::Wrapper(video_id.to_string())
}

/// A YouTube video id: exactly eleven characters of the URL-safe alphabet.
///
/// This is the only sanitising the wrapper HTML gets, and it is why the id can
/// be interpolated into the page without escaping.
fn is_youtube_id(candidate: &str) -> bool {
    candidate.len() == 11
        && candidate
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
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

/// The one document this server serves.
///
/// `referrerpolicy="origin"` rather than the default, so the header YouTube
/// needs does not depend on WebKit's default policy staying what it is today.
/// From an http document, `ReferrerPolicy::Origin` always yields the origin —
/// there is no downgrade case that could suppress it.
fn wrapper_html(video_id: &str) -> String {
    format!(
        "<!doctype html>\n\
         <html lang=\"en\"><head><meta charset=\"utf-8\"><title>Astral video</title>\n\
         <style>html,body{{margin:0;height:100%;background:#000;overflow:hidden}}\
         iframe{{display:block;width:100%;height:100%;border:0}}</style>\n\
         </head><body>\n\
         <iframe src=\"https://www.youtube-nocookie.com/embed/{video_id}\
         ?autoplay=1&amp;rel=0&amp;modestbranding=1&amp;playsinline=1\"\n\
         referrerpolicy=\"origin\"\n\
         allow=\"autoplay; encrypted-media; fullscreen; picture-in-picture\"\n\
         allowfullscreen></iframe>\n\
         </body></html>\n"
    )
}

fn wrapper_response(video_id: &str) -> String {
    let body = wrapper_html(video_id);
    format!(
        "HTTP/1.1 200 OK\r\n\
         Content-Type: text/html; charset=utf-8\r\n\
         Content-Length: {len}\r\n\
         Cache-Control: no-store\r\n\
         X-Content-Type-Options: nosniff\r\n\
         Referrer-Policy: origin\r\n\
         Content-Security-Policy: default-src 'none'; frame-src https://www.youtube-nocookie.com; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'\r\n\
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

    #[test]
    fn serves_the_wrapper_for_a_valid_token_and_id() {
        assert_eq!(
            get(&format!("/embed/youtube/{TOKEN}/{ID}")),
            Route::Wrapper(ID.to_string())
        );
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
        let html = wrapper_html(ID);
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
        let response = wrapper_response(ID);
        let body = wrapper_html(ID);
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

    /// End to end over a real socket: the listener serves the wrapper for the
    /// URL `video_embed_base` hands the frontend, and 404s a guessed token.
    #[tokio::test]
    async fn the_listener_serves_the_base_url_it_advertises() {
        let token = mint_token().expect("token");
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.expect("bind");
        let port = listener.local_addr().expect("addr").port();
        let base = format!("http://127.0.0.1:{port}{ROUTE_PREFIX}{token}");
        tokio::spawn(serve(listener, token, port));

        let client = reqwest::Client::new();
        let ok = client.get(format!("{base}/{ID}")).send().await.expect("send");
        assert_eq!(ok.status(), 200);
        assert_eq!(
            ok.headers()
                .get("content-security-policy")
                .and_then(|v| v.to_str().ok())
                .map(|v| v.contains("frame-src https://www.youtube-nocookie.com")),
            Some(true)
        );
        assert!(ok.text().await.expect("body").contains(ID));

        let guessed = format!(
            "http://127.0.0.1:{port}{ROUTE_PREFIX}{}/{ID}",
            "0".repeat(32)
        );
        assert_eq!(
            client.get(guessed).send().await.expect("send").status(),
            404
        );
    }
}
