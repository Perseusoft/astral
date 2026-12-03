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
//!   (headers, body, errors), as a second line behind the executor.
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
    let ask = crate::commands::secret::confirm_with(app, "Write on a protected env", notice.message(), "Send", "Cancel");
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
    for (k, v) in &req.headers {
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

/// Send `req`: one result per repeat, the first on a new connection.
///
/// # Errors
///
/// The whole call was refused: a name that resolves where it may not, a
/// header that is not valid, a client that cannot be built.
pub async fn send(req: HttpRequest) -> Result<Vec<HttpSample>, String> {
    let (domain, ips, dns) = resolve(&req.url).await.map_err(|e| scrub_str(&e, &req.scrub))?;
    // The rule, on what the name really resolved to, before anything connects.
    plan::check_addrs(req.mode, &ips)?;
    if req.insecure_tls && req.mode != Mode::Loopback {
        return Err("refused: insecureTls is only allowed for loopback targets".into());
    }
    let port = req.url.port_or_known_default().unwrap_or(80);
    let mut builder = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        // A proxy resolves the name itself, which would defeat the pin.
        .no_proxy()
        .timeout(REQUEST_TIMEOUT)
        .user_agent(concat!("Astral/", env!("CARGO_PKG_VERSION"), " (saved requests)"))
        .danger_accept_invalid_certs(req.insecure_tls);
    if let Some(d) = &domain {
        let pinned: Vec<SocketAddr> = ips.iter().map(|ip| SocketAddr::new(*ip, port)).collect();
        builder = builder.resolve_to_addrs(d, &pinned);
    }
    let client = builder.build().map_err(|e| format!("could not build the HTTP client: {e}"))?;
    let method = reqwest::Method::from_bytes(req.method.as_bytes()).map_err(|_| "the method is not valid".to_owned())?;
    let headers = headers_of(&req)?;

    let batch_start = Instant::now();
    let mut out: Vec<HttpSample> = Vec::new();
    for i in 0..req.repeat {
        if batch_start.elapsed() > BATCH_DEADLINE {
            break;
        }
        let first = i == 0;
        let one = one_request(&client, &req, &method, &headers, &ips, if first { dns } else { Duration::ZERO }).await;
        out.push(one.map_err(|e| scrub_str(&e, &req.scrub)));
    }
    Ok(out)
}

async fn one_request(client: &reqwest::Client, req: &HttpRequest, method: &reqwest::Method, headers: &HeaderMap, pinned: &[IpAddr], dns: Duration) -> Result<HttpResponse, String> {
    let mut rb = client.request(method.clone(), req.url.clone()).headers(headers.clone());
    if let Some(b) = &req.body {
        rb = rb.body(b.clone());
    }
    let started = Instant::now();
    // `without_url`: the error text would carry the URL, and its query a token.
    let mut resp = rb.send().await.map_err(|e| describe(&e.without_url()))?;
    let ttfb = started.elapsed();
    let remote = resp.remote_addr().map(|a| a.ip());
    // The address the connection really used must pass the rule, and be one
    // of the addresses that were pinned (a name is resolved only once).
    if let Some(ip) = remote {
        plan::check_addr(req.mode, ip)?;
        if !pinned.is_empty() && !pinned.iter().any(|p| unmapped(*p) == unmapped(ip)) {
            return Err("refused: the connection went to an address the name did not resolve to".into());
        }
    }
    let status = resp.status().as_u16();
    let mut hs: Vec<(String, String)> = Vec::new();
    for (k, v) in resp.headers() {
        hs.push((k.as_str().to_owned(), String::from_utf8_lossy(v.as_bytes()).into_owned()));
    }
    let mut body: Vec<u8> = Vec::new();
    let mut truncated = false;
    let mut read = 0usize;
    while let Some(chunk) = resp.chunk().await.map_err(|e| describe(&e.without_url()))? {
        read += chunk.len();
        let room = MAX_RESPONSE_BODY.saturating_sub(body.len());
        if chunk.len() > room {
            body.extend_from_slice(&chunk[..room]);
            truncated = true;
            break;
        }
        body.extend_from_slice(&chunk);
    }
    let total = started.elapsed();
    let hs = hs.into_iter().map(|(k, v)| (k, scrub_str(&v, &req.scrub))).collect();
    Ok(HttpResponse {
        status,
        headers: hs,
        body: scrub_bytes(&body, &req.scrub),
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

    use super::*;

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

    fn req(port: u16, path: &str) -> HttpRequest {
        HttpRequest {
            method: "GET".into(),
            url: url::Url::parse(&format!("http://127.0.0.1:{port}{path}")).unwrap(),
            headers: vec![],
            body: None,
            mode: Mode::Loopback,
            insecure_tls: false,
            repeat: 1,
            scrub: vec![],
        }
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
        let mut r = req(port, "/echo");
        r.method = "POST".into();
        r.headers = vec![("authorization".into(), format!("Bearer {secret}")), ("content-type".into(), "application/json".into())];
        r.body = Some(format!("{{\"token\":\"{secret}\"}}").into_bytes());
        r.scrub = vec![secret.to_owned()];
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
        let mut bad = req(1, "/x");
        bad.scrub = vec!["127.0.0.1".into()];
        let e = send(bad).await.unwrap().remove(0).unwrap_err();
        assert!(!e.contains("127.0.0.1"), "{e}");
    }

    #[tokio::test]
    async fn repeats_share_one_connection_after_the_cold_first_one() {
        let (port, seen) = server();
        let mut r = req(port, "/slow");
        r.repeat = 3;
        let out = send(r).await.unwrap();
        assert_eq!(out.len(), 3);
        assert!(out.iter().all(Result::is_ok));
        assert_eq!(seen.connections.load(Ordering::SeqCst), 1, "the warm repeats reuse the connection");
        assert_eq!(seen.hits("/slow"), 3);
    }

    #[tokio::test]
    async fn no_cookie_is_ever_sent_back() {
        let (port, seen) = server();
        let mut r = req(port, "/cookie");
        r.repeat = 2;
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
    async fn addresses_outside_the_rule_are_refused_before_connecting() {
        // Loopback mode, an address that is not loopback: never connected to.
        let mut r = req(1, "/");
        r.url = url::Url::parse("http://10.255.255.1:81/").unwrap();
        let e = send(r).await.unwrap_err();
        assert!(e.contains("outside loopback"), "{e}");
        for u in ["http://169.254.169.254/latest/meta-data", "http://[fe80::1]/", "http://[fd00:ec2::254]/"] {
            let mut r = req(1, "/");
            r.mode = Mode::Known;
            r.url = url::Url::parse(u).unwrap();
            let started = Instant::now();
            assert!(send(r).await.is_err(), "{u}");
            assert!(started.elapsed() < Duration::from_secs(2), "{u} must fail without a connection attempt");
        }
        let mut r = req(1, "/");
        r.mode = Mode::Known;
        r.insecure_tls = true;
        assert!(send(r).await.unwrap_err().contains("insecureTls"));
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
