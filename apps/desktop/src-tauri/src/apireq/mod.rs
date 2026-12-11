//! The `direct` transport of saved requests (#173): one reqwest client per
//! run, the name resolved once and pinned, timings measured per repeat.
//!
//! What was decided before this runs (the allowlist, headers, body and
//! repeat caps, the protected-env confirmation) is `astral_mcp::requests`'s.
//! What is done here is what only the process that opens the socket can do:
//!
//! * resolve the host name ONCE, refuse what `check_addrs` refuses (in
//!   loopback mode every address must be loopback; link-local and cloud
//!   metadata addresses never), and pin the addresses on the client so the
//!   connection cannot be rebound to somewhere else;
//! * no cookie jar, no redirect followed, no proxy (a proxy would resolve the
//!   name itself and defeat the pin), TLS verified unless a loopback request
//!   asked for a self-signed certificate;
//! * check the address the connection really used (`remote_addr`);
//! * body capped at 1 MB; the request's secrets removed from what comes back
//!   (headers, body, errors), as a second line behind the executor. The body
//!   is scrubbed BEFORE it is cut to the cap (with a margin as long as the
//!   longest secret, and a secret's start at the very end of what was read
//!   dropped), so a secret that straddles the cut never survives as a
//!   prefix.
//!
//! Timings per repeat: `dns` (the lookup, first repeat only), `ttfb` (send
//! until headers: connect and TLS on the first repeat), `download`, `total`.
//! The first repeat opens a new connection (cold); the rest reuse it (warm).

use std::net::{IpAddr, SocketAddr};
use std::time::{Duration, Instant};

use astral_mcp::requests::plan::{self, ConfirmNotice, HttpRequest, HttpResponse, HttpSample, Mode, Timings, BATCH_DEADLINE, MAX_RESPONSE_BODY, REQUEST_TIMEOUT};
use reqwest::header::{HeaderMap, HeaderName, HeaderValue};

/// How long a person has to answer the confirmation.
const CONFIRM_TIMEOUT: Duration = Duration::from_secs(60);
/// The name lookup gets this long.
const DNS_TIMEOUT: Duration = Duration::from_secs(5);
/// Shortest secret worth scrubbing (as `testrun::MIN_SCRUB_CHARS`).
const MIN_SCRUB: usize = astral_mcp::testrun::MIN_SCRUB_CHARS;

/// Debug builds only, for the examples: `1` answers every confirmation yes,
/// `2` no, without showing the dialog.
#[cfg(debug_assertions)]
pub static CONFIRM_ANSWER_FOR_EXAMPLES: std::sync::atomic::AtomicU8 = std::sync::atomic::AtomicU8::new(0);

/// The native confirmation of a write on a protected env. Fail-closed: Cancel,
/// closing it, no answer in 60 s or no way to show it are a `false`.
pub async fn confirm(app: &tauri::AppHandle, notice: &ConfirmNotice) -> bool {
    #[cfg(debug_assertions)]
    match CONFIRM_ANSWER_FOR_EXAMPLES.load(std::sync::atomic::Ordering::SeqCst) {
        1 => return true,
        2 => return false,
        _ => {}
    }
    let ask = crate::commands::secret::confirm_with(app, notice.title(), notice.message(), notice.ok_label(), "Cancel");
    tokio::time::timeout(CONFIRM_TIMEOUT, ask).await.unwrap_or(false)
}

/// Resolve the host of `url` once.
async fn resolve(url: &url::Url) -> Result<(Option<String>, Vec<IpAddr>, Duration), String> {
    let port = url.port_or_known_default().ok_or("the URL has no port")?;
    match url.host() {
        Some(url::Host::Ipv4(a)) => Ok((None, vec![IpAddr::V4(a)], Duration::ZERO)),
        Some(url::Host::Ipv6(a)) => Ok((None, vec![IpAddr::V6(a)], Duration::ZERO)),
        Some(url::Host::Domain(d)) => {
            let started = Instant::now();
            let found = tokio::time::timeout(DNS_TIMEOUT, tokio::net::lookup_host((d, port)))
                .await
                .map_err(|_| "the name lookup timed out".to_owned())?
                .map_err(|_| "the name could not be resolved".to_owned())?;
            let mut ips: Vec<IpAddr> = found.map(|s| s.ip()).collect();
            ips.sort();
            ips.dedup();
            Ok((Some(d.to_owned()), ips, started.elapsed()))
        }
        None => Err("the URL has no host".into()),
    }
}

fn ms(d: Duration) -> f64 {
    d.as_secs_f64() * 1000.0
}

fn headers_of(req: &HttpRequest) -> Result<HeaderMap, String> {
    let mut map = HeaderMap::new();
    for (k, v) in req.headers() {
        let name = HeaderName::from_bytes(k.as_bytes()).map_err(|_| format!("header name {k:?} is not valid"))?;
        let mut value = HeaderValue::from_str(v).map_err(|_| format!("the value of header {k} is not valid"))?;
        // Keeps the value out of reqwest's own debug output.
        value.set_sensitive(astral_mcp::capture::is_sensitive_header(k));
        map.insert(name, value);
    }
    Ok(map)
}

/// Remove every `secrets` literal from `data`.
fn scrub_bytes(data: &[u8], secrets: &[String]) -> Vec<u8> {
    let mut out = data.to_vec();
    for s in secrets.iter().filter(|s| s.chars().count() >= MIN_SCRUB) {
        let needle = s.as_bytes();
        let mut i = 0;
        let mut next = Vec::with_capacity(out.len());
        while i < out.len() {
            if out[i..].starts_with(needle) {
                next.extend_from_slice(astral_mcp::requests::vars::MASK.as_bytes());
                i += needle.len();
            } else {
                next.push(out[i]);
                i += 1;
            }
        }
        out = next;
    }
    out
}

fn scrub_str(s: &str, secrets: &[String]) -> String {
    String::from_utf8_lossy(&scrub_bytes(s.as_bytes(), secrets)).into_owned()
}

/// The bytes of the longest secret worth scrubbing: how far past the cap the
/// body is read so a secret that crosses the cap is still seen whole.
fn scrub_margin(secrets: &[String]) -> usize {
    secrets.iter().filter(|s| s.chars().count() >= MIN_SCRUB).map(String::len).max().unwrap_or(0)
}

/// Drop the end of `data` when it is the start of a secret: what was read
/// stopped inside one, and the rest of it was never seen.
fn drop_secret_prefix_at_end(data: &mut Vec<u8>, secrets: &[String]) {
    for s in secrets.iter().filter(|s| s.chars().count() >= MIN_SCRUB) {
        let b = s.as_bytes();
        if let Some(k) = (1..b.len()).rev().find(|k| data.ends_with(&b[..*k])) {
            data.truncate(data.len() - k);
        }
    }
}

/// Scrub, then cap: `raw` is what was read (at most the cap plus
/// [`scrub_margin`]); `more` says the stream had more after it.
fn finish_body(mut raw: Vec<u8>, more: bool, secrets: &[String]) -> (Vec<u8>, bool) {
    let mut cut = more;
    if more {
        drop_secret_prefix_at_end(&mut raw, secrets);
    }
    let mut body = scrub_bytes(&raw, secrets);
    if body.len() > MAX_RESPONSE_BODY {
        let mut end = MAX_RESPONSE_BODY;
        // Not inside a UTF-8 sequence (a mask is multi-byte).
        while end > 0 && (body[end] & 0xC0) == 0x80 {
            end -= 1;
        }
        body.truncate(end);
        cut = true;
    }
    (body, cut)
}

/// Send `req`: one result per repeat, the first on a new connection.
///
/// # Errors
///
/// The whole call was refused: a name that resolves where it may not, a
/// header that is not valid, a client that cannot be built.
pub async fn send(req: HttpRequest) -> Result<Vec<HttpSample>, String> {
    let (domain, ips, dns) = resolve(req.url()).await.map_err(|e| scrub_str(&e, req.scrub()))?;
    // The rule, on what the name really resolved to, before anything connects.
    plan::check_addrs(req.mode(), &ips)?;
    if req.insecure_tls() && req.mode() != Mode::Loopback {
        return Err("refused: insecureTls is only allowed for loopback targets".into());
    }
    let port = req.url().port_or_known_default().unwrap_or(80);
    let mut builder = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        // A proxy resolves the name itself, which would defeat the pin.
        .no_proxy()
        .timeout(REQUEST_TIMEOUT)
        .user_agent(concat!("Astral/", env!("CARGO_PKG_VERSION"), " (saved requests)"))
        .danger_accept_invalid_certs(req.insecure_tls());
    if let Some(d) = &domain {
        let pinned: Vec<SocketAddr> = ips.iter().map(|ip| SocketAddr::new(*ip, port)).collect();
        builder = builder.resolve_to_addrs(d, &pinned);
    }
    let client = builder.build().map_err(|e| format!("could not build the HTTP client: {e}"))?;
    let method = reqwest::Method::from_bytes(req.method().as_bytes()).map_err(|_| "the method is not valid".to_owned())?;
    let headers = headers_of(&req)?;

    let batch_start = Instant::now();
    let mut out: Vec<HttpSample> = Vec::new();
    for i in 0..req.repeat() {
        if batch_start.elapsed() > BATCH_DEADLINE {
            break;
        }
        let first = i == 0;
        let one = one_request(&client, &req, &method, &headers, &ips, if first { dns } else { Duration::ZERO }).await;
        out.push(one.map_err(|e| scrub_str(&e, req.scrub())));
    }
    Ok(out)
}

async fn one_request(client: &reqwest::Client, req: &HttpRequest, method: &reqwest::Method, headers: &HeaderMap, pinned: &[IpAddr], dns: Duration) -> Result<HttpResponse, String> {
    let mut rb = client.request(method.clone(), req.url().clone()).headers(headers.clone());
    if let Some(b) = req.body() {
        rb = rb.body(b.to_vec());
    }
    let started = Instant::now();
    // `without_url`: the error text would carry the URL, and its query a token.
    let mut resp = rb.send().await.map_err(|e| describe(&e.without_url()))?;
    let ttfb = started.elapsed();
    let remote = resp.remote_addr().map(|a| a.ip());
    // The address the connection really used must pass the rule, and be one
    // of the addresses that were pinned (a name is resolved only once).
    if let Some(ip) = remote {
        plan::check_addr(req.mode(), ip)?;
        if !pinned.is_empty() && !pinned.iter().any(|p| unmapped(*p) == unmapped(ip)) {
            return Err("refused: the connection went to an address the name did not resolve to".into());
        }
    }
    let status = resp.status().as_u16();
    let mut hs: Vec<(String, String)> = Vec::new();
    for (k, v) in resp.headers() {
        hs.push((k.as_str().to_owned(), String::from_utf8_lossy(v.as_bytes()).into_owned()));
    }
    // Read past the cap by the longest secret, scrub, and only then cut.
    let limit = MAX_RESPONSE_BODY + scrub_margin(req.scrub());
    let mut raw: Vec<u8> = Vec::new();
    let mut more = false;
    let mut read = 0usize;
    while let Some(chunk) = resp.chunk().await.map_err(|e| describe(&e.without_url()))? {
        read += chunk.len();
        let room = limit.saturating_sub(raw.len());
        if chunk.len() > room {
            raw.extend_from_slice(&chunk[..room]);
            more = true;
            break;
        }
        raw.extend_from_slice(&chunk);
    }
    let total = started.elapsed();
    let (body, truncated) = finish_body(raw, more, req.scrub());
    let hs = hs.into_iter().map(|(k, v)| (k, scrub_str(&v, req.scrub()))).collect();
    Ok(HttpResponse {
        status,
        headers: hs,
        body,
        truncated,
        size: read,
        remote_ip: remote,
        timings: Timings { dns_ms: ms(dns), ttfb_ms: ms(ttfb), download_ms: ms(total.saturating_sub(ttfb)), total_ms: ms(dns + total) },
    })
}

fn unmapped(ip: IpAddr) -> IpAddr {
    match ip {
        IpAddr::V6(v6) => v6.to_ipv4_mapped().map_or(ip, IpAddr::V4),
        v4 @ IpAddr::V4(_) => v4,
    }
}

/// A short reason for a failed request.
fn describe(e: &reqwest::Error) -> String {
    if e.is_timeout() {
        "the request timed out".to_owned()
    } else if e.is_connect() {
        "could not connect (is the server running?)".to_owned()
    } else if e.is_body() || e.is_decode() {
        "the response body could not be read".to_owned()
    } else {
        let s = e.to_string();
        format!("the request failed: {}", s.chars().take(200).collect::<String>())
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::TcpListener;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{Arc, Mutex};

    use astral_mcp::requests::model::{Body, Transport};
    use astral_mcp::requests::plan::{PlanOpts, Targets};
    use astral_mcp::requests::vars::ResolvedRequest;

    use super::*;

    /// A secret the `/edge` route puts right across the 1 MB cap.
    const EDGE_SECRET: &str = "fake-edge-secret-0123456789-abcdef";

    /// What the test server saw.
    #[derive(Default)]
    struct Seen {
        connections: AtomicUsize,
        /// `(path, lower-case headers)` per request.
        requests: Mutex<Vec<(String, BTreeMap<String, String>)>>,
    }

    impl Seen {
        fn hits(&self, path: &str) -> usize {
            self.requests.lock().unwrap().iter().filter(|(p, _)| p == path).count()
        }
        fn header_of(&self, path: &str, name: &str) -> Option<String> {
            self.requests.lock().unwrap().iter().find(|(p, _)| p == path).and_then(|(_, h)| h.get(name).cloned())
        }
    }

    /// A tiny HTTP/1.1 keep-alive server on 127.0.0.1.
    fn server() -> (u16, Arc<Seen>) {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        let seen = Arc::new(Seen::default());
        let s2 = Arc::clone(&seen);
        std::thread::spawn(move || {
            for stream in l.incoming().flatten() {
                s2.connections.fetch_add(1, Ordering::SeqCst);
                let seen = Arc::clone(&s2);
                std::thread::spawn(move || serve(stream, &seen, port));
            }
        });
        (port, seen)
    }

    fn serve(stream: std::net::TcpStream, seen: &Seen, port: u16) {
        let mut w = stream.try_clone().unwrap();
        let mut r = BufReader::new(stream);
        loop {
            let mut line = String::new();
            if r.read_line(&mut line).unwrap_or(0) == 0 {
                return;
            }
            let path = line.split_whitespace().nth(1).unwrap_or("/").to_owned();
            let mut headers = BTreeMap::new();
            loop {
                let mut h = String::new();
                if r.read_line(&mut h).unwrap_or(0) == 0 || h.trim().is_empty() {
                    break;
                }
                if let Some((k, v)) = h.split_once(':') {
                    headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_owned());
                }
            }
            let len: usize = headers.get("content-length").and_then(|v| v.parse().ok()).unwrap_or(0);
            let mut body = vec![0; len];
            let _ = r.read_exact(&mut body);
            seen.requests.lock().unwrap().push((path.clone(), headers.clone()));
            let (status, extra, payload): (&str, String, Vec<u8>) = match path.as_str() {
                "/slow" => {
                    std::thread::sleep(Duration::from_millis(150));
                    ("200 OK", String::new(), b"{\"slow\":true}".to_vec())
                }
                "/redirect" => ("302 Found", format!("Location: http://127.0.0.1:{port}/elsewhere?access_token=fake0123456789abcdef\r\n"), Vec::new()),
                "/cookie" => ("200 OK", "Set-Cookie: sid=abc123; Path=/\r\n".to_owned(), b"{}".to_vec()),
                "/big" => ("200 OK", String::new(), vec![b'a'; MAX_RESPONSE_BODY + 400_000]),
                "/edge" => {
                    let mut b = vec![b'a'; MAX_RESPONSE_BODY - 10];
                    b.extend_from_slice(EDGE_SECRET.as_bytes());
                    b.extend_from_slice(&[b'b'; 100]);
                    ("200 OK", String::new(), b)
                }
                "/echo" => {
                    let auth = headers.get("authorization").cloned().unwrap_or_default();
                    let echo = format!("{{\"authorizationReceived\":{},\"echo\":\"{}\",\"body\":{}}}", !auth.is_empty(), auth, String::from_utf8_lossy(&body).trim());
                    ("200 OK", format!("X-Echo: {auth}\r\n"), echo.into_bytes())
                }
                _ => ("200 OK", String::new(), b"{}".to_vec()),
            };
            let head = format!("HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n{extra}\r\n", payload.len());
            if w.write_all(head.as_bytes()).is_err() || w.write_all(&payload).is_err() {
                return;
            }
        }
    }

    /// A request as only `plan::plan` can make one.
    fn planned(method: &str, url: &str, headers: &[(&str, &str)], body: Body, repeat: u32, scrub: Vec<String>) -> HttpRequest {
        let r = ResolvedRequest {
            method: method.into(),
            url: url.into(),
            query: BTreeMap::new(),
            headers: headers.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect(),
            body,
            transport: Transport::Direct,
        };
        let opts = PlanOpts { repeat, repeat_writes: true, insecure_tls: false };
        plan::plan(&r, &Targets::new(vec![], vec![], true), opts, scrub).unwrap().request
    }

    fn req(port: u16, path: &str) -> HttpRequest {
        planned("GET", &format!("http://127.0.0.1:{port}{path}"), &[], Body::None, 1, vec![])
    }

    #[tokio::test]
    async fn ttfb_is_measured_and_total_covers_it() {
        let (port, _seen) = server();
        let out = send(req(port, "/slow")).await.unwrap();
        let r = out[0].as_ref().unwrap();
        assert_eq!(r.status, 200);
        assert!(r.timings.ttfb_ms >= 140.0, "ttfb {:?}", r.timings);
        assert!(r.timings.total_ms >= r.timings.ttfb_ms);
        assert!(r.timings.total_ms < 5000.0);
        assert_eq!(r.remote_ip, Some("127.0.0.1".parse().unwrap()));
        assert_eq!(r.body, b"{\"slow\":true}");
    }

    #[tokio::test]
    async fn a_redirect_is_not_followed() {
        let (port, seen) = server();
        let out = send(req(port, "/redirect")).await.unwrap();
        let r = out[0].as_ref().unwrap();
        assert_eq!(r.status, 302);
        assert!(r.headers.iter().any(|(k, v)| k == "location" && v.contains("/elsewhere")));
        assert_eq!(seen.hits("/elsewhere"), 0, "the redirect target must never be requested");
    }

    #[tokio::test]
    async fn the_secret_is_sent_and_absent_from_what_comes_back() {
        let (port, seen) = server();
        let secret = "fake-secret-abcdef-123456";
        let r = planned(
            "POST",
            &format!("http://127.0.0.1:{port}/echo"),
            &[("authorization", &format!("Bearer {secret}"))],
            Body::Text { text: format!("{{\"token\":\"{secret}\"}}"), content_type: Some("application/json".into()) },
            1,
            vec![secret.to_owned()],
        );
        let out = send(r).await.unwrap();
        let resp = out[0].as_ref().unwrap();
        // The server received it ...
        assert_eq!(seen.header_of("/echo", "authorization").as_deref(), Some(format!("Bearer {secret}").as_str()));
        // ... and echoed it back everywhere; none of it survives.
        let text = format!("{:?}{}", resp.headers, String::from_utf8_lossy(&resp.body));
        assert!(!text.contains(secret), "{text}");
        assert!(text.contains(astral_mcp::requests::vars::MASK));
        assert!(String::from_utf8_lossy(&resp.body).contains("\"authorizationReceived\":true"));
        // Errors are scrubbed too.
        let bad = planned("GET", "http://127.0.0.1:1/x", &[], Body::None, 1, vec!["127.0.0.1".into()]);
        let e = send(bad).await.unwrap().remove(0).unwrap_err();
        assert!(!e.contains("127.0.0.1"), "{e}");
    }

    #[tokio::test]
    async fn repeats_share_one_connection_after_the_cold_first_one() {
        let (port, seen) = server();
        let r = planned("GET", &format!("http://127.0.0.1:{port}/slow"), &[], Body::None, 3, vec![]);
        let out = send(r).await.unwrap();
        assert_eq!(out.len(), 3);
        assert!(out.iter().all(Result::is_ok));
        assert_eq!(seen.connections.load(Ordering::SeqCst), 1, "the warm repeats reuse the connection");
        assert_eq!(seen.hits("/slow"), 3);
    }

    #[tokio::test]
    async fn no_cookie_is_ever_sent_back() {
        let (port, seen) = server();
        let r = planned("GET", &format!("http://127.0.0.1:{port}/cookie"), &[], Body::None, 2, vec![]);
        let out = send(r).await.unwrap();
        assert!(out.iter().all(Result::is_ok));
        assert!(seen.requests.lock().unwrap().iter().all(|(_, h)| !h.contains_key("cookie")));
    }

    #[tokio::test]
    async fn the_response_body_is_capped_at_one_megabyte() {
        let (port, _seen) = server();
        let out = send(req(port, "/big")).await.unwrap();
        let r = out[0].as_ref().unwrap();
        assert!(r.truncated);
        assert_eq!(r.body.len(), MAX_RESPONSE_BODY);
    }

    #[tokio::test]
    async fn a_secret_across_the_cap_is_scrubbed_before_the_cut() {
        let (port, _seen) = server();
        let r = planned("GET", &format!("http://127.0.0.1:{port}/edge"), &[], Body::None, 1, vec![EDGE_SECRET.to_owned()]);
        let out = send(r).await.unwrap();
        let b = &out[0].as_ref().unwrap().body;
        assert!(out[0].as_ref().unwrap().truncated);
        assert!(b.len() <= MAX_RESPONSE_BODY);
        // Cut first, scrub after, would have kept its first 10 bytes.
        assert!(!b.windows(8).any(|w| w == &EDGE_SECRET.as_bytes()[..8]), "a prefix of the secret survived the cut");
        assert!(std::str::from_utf8(b).is_ok(), "the cut does not split the mask");
    }

    #[test]
    fn a_secret_started_at_the_end_of_what_was_read_is_dropped() {
        // Scrubbing shrinks the text (34 bytes become an 18-byte mask), which
        // would pull a secret's start that ended the read below the cap.
        let unit = format!("{EDGE_SECRET},");
        let limit = MAX_RESPONSE_BODY + EDGE_SECRET.len();
        let pad = (limit - 20) % unit.len();
        let mut raw = vec![b'a'; pad];
        while raw.len() < limit + unit.len() {
            raw.extend_from_slice(unit.as_bytes());
        }
        raw.truncate(limit);
        assert!(raw.ends_with(&EDGE_SECRET.as_bytes()[..20]), "the read stops 20 bytes into a secret");
        let (body, cut) = finish_body(raw, true, &[EDGE_SECRET.to_owned()]);
        assert!(cut);
        assert!(body.len() < MAX_RESPONSE_BODY, "the masks made it shorter than the cap");
        assert!(!body.windows(8).any(|w| w == &EDGE_SECRET.as_bytes()[..8]), "a prefix of the secret survived");
        // Without more to read nothing is dropped.
        let (whole, cut) = finish_body(b"x fake-edge-secret".to_vec(), false, &[EDGE_SECRET.to_owned()]);
        assert!(!cut && whole == b"x fake-edge-secret");
    }

    #[tokio::test]
    async fn a_refused_connection_is_a_failed_sample_not_a_crash() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        drop(l);
        let out = send(req(port, "/")).await.unwrap();
        assert!(out[0].as_ref().unwrap_err().contains("could not connect"), "{:?}", out[0]);
    }

    #[test]
    fn scrub_bytes_masks_every_occurrence_and_ignores_short_values() {
        let s = vec!["abcdefgh".to_owned(), "ab".to_owned()];
        assert_eq!(scrub_bytes(b"x abcdefgh y abcdefgh ab", &s), format!("x {m} y {m} ab", m = astral_mcp::requests::vars::MASK).into_bytes());
    }
}
