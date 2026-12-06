//! The HTTP probe: one loopback `GET` per port, for its status and page title.
//!
//! The caller passes a port, never a URL: this module builds
//! `http://127.0.0.1:<port>/` (or `[::1]`) itself, so nothing a page or an agent
//! says can aim the probe somewhere else. No redirect is followed, no proxy is
//! used, no cookie or credential is sent. The title is page text: trimmed,
//! stripped of control characters, and meant to be treated as untrusted.

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use astral_mcp::services::{LocalService, Probe};
use futures::StreamExt;

const TIMEOUT: Duration = Duration::from_millis(1500);
const MAX_READ: usize = 64 * 1024;
const MAX_TITLE: usize = 120;
const CONCURRENCY: usize = 6;
const CACHE_TTL: Duration = Duration::from_secs(30);
/// Ports of services known not to speak HTTP: probing them would only poke
/// at a database or a broker.
const NON_HTTP: [u16; 8] = [22, 3306, 5432, 6379, 11211, 27017, 5672, 9092];

/// A health path: see [`astral_mcp::services::valid_health_path`].
#[must_use]
pub fn valid_health_path(p: &str) -> bool {
    astral_mcp::services::valid_health_path(p)
}

/// Remembers probes for 30 s per (port, owner, health path).
#[derive(Debug, Default)]
pub struct Cache(Mutex<HashMap<CacheKey, (Instant, Probe)>>);

/// Port, owner (pid or container id) and health path.
type CacheKey = (u16, String, String);

impl Cache {
    fn get(&self, k: &CacheKey) -> Option<Probe> {
        let g = self.0.lock().ok()?;
        g.get(k).filter(|(at, _)| at.elapsed() < CACHE_TTL).map(|(_, p)| p.clone())
    }
    fn put(&self, k: CacheKey, p: &Probe) {
        if let Ok(mut g) = self.0.lock() {
            g.retain(|_, (at, _)| at.elapsed() < CACHE_TTL);
            g.insert(k, (Instant::now(), p.clone()));
        }
    }
}

/// The cache shared by every caller in the process.
#[must_use]
pub fn global() -> &'static Cache {
    static C: OnceLock<Cache> = OnceLock::new();
    C.get_or_init(Cache::default)
}

fn client(insecure: bool) -> Result<&'static reqwest::Client, String> {
    static PLAIN: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    static INSECURE: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    let cell = if insecure { &INSECURE } else { &PLAIN };
    cell.get_or_init(|| {
        reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .no_proxy()
            .timeout(TIMEOUT)
            .user_agent("Astral-LocalServices")
            // Only this loopback probe accepts a self-signed certificate: a
            // dev server's own cert is the normal case on localhost.
            .danger_accept_invalid_certs(insecure)
            .build()
            .map_err(|e| e.to_string())
    })
    .as_ref()
    .map_err(Clone::clone)
}

fn hosts(addrs: &[String]) -> Vec<&'static str> {
    let v4 = addrs.is_empty() || addrs.iter().any(|a| matches!(a.as_str(), "127.0.0.1" | "0.0.0.0" | "*" | "::"));
    let v6 = addrs.iter().any(|a| matches!(a.as_str(), "::1" | "::" | "*"));
    let mut h = Vec::new();
    if v4 {
        h.push("127.0.0.1");
    }
    if v6 {
        h.push("[::1]");
    }
    h
}

/// Collapses whitespace, strips control characters, decodes the few entities a
/// title carries, and cuts at 120 characters.
fn clean_title(raw: &str) -> Option<String> {
    let decoded = raw
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'");
    let words: Vec<String> = decoded
        .split_whitespace()
        .map(|w| w.chars().filter(|c| !c.is_control() && !astral_mcp::services::is_invisible_format(*c)).collect::<String>())
        .filter(|w| !w.is_empty())
        .collect();
    let t = words.join(" ");
    let t: String = t.chars().take(MAX_TITLE).collect();
    let t = t.trim().to_owned();
    (!t.is_empty()).then_some(t)
}

/// The text of the first `<title>` in `html`.
#[must_use]
pub fn extract_title(html: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let open = lower.find("<title")?;
    let gt = lower[open..].find('>')? + open + 1;
    let end = lower[gt..].find("</title").map_or(html.len(), |e| e + gt);
    // `to_ascii_lowercase` keeps byte offsets, so slicing the original is safe.
    clean_title(html.get(gt..end)?)
}

/// `Some(path)` when a redirect stays on the probed port of this machine,
/// `off-loopback` otherwise. The target URL itself is never reported.
fn classify_redirect(base: &str, location: &str, port: u16) -> String {
    let Some(u) = url::Url::parse(base).ok().and_then(|b| b.join(location).ok()) else {
        return "off-loopback".to_owned();
    };
    let local = matches!(u.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"));
    if local && u.port_or_known_default() == Some(port) {
        let p: String = u.path().chars().filter(|c| !c.is_control()).take(200).collect();
        p
    } else {
        "off-loopback".to_owned()
    }
}

struct Attempt {
    status: u16,
    title: Option<String>,
    redirect: Option<String>,
}

enum Failure {
    Timeout,
    Connect,
    Protocol,
}

async fn attempt(scheme: &str, host: &str, port: u16, path: &str) -> Result<Attempt, Failure> {
    let url = format!("{scheme}://{host}:{port}{path}");
    let c = client(scheme == "https").map_err(|_| Failure::Protocol)?;
    let mut resp = c.get(&url).send().await.map_err(|e| {
        if e.is_timeout() {
            Failure::Timeout
        } else if e.is_connect() {
            Failure::Connect
        } else {
            Failure::Protocol
        }
    })?;
    let status = resp.status().as_u16();
    let redirect = if resp.status().is_redirection() {
        resp.headers()
            .get(reqwest::header::LOCATION)
            .and_then(|v| v.to_str().ok())
            .map(|loc| classify_redirect(&url, loc, port))
    } else {
        None
    };
    let is_html = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.to_ascii_lowercase().contains("text/html"));
    let mut title = None;
    if is_html {
        let mut body = Vec::new();
        // A body that stalls or errors after the headers still leaves a status.
        while body.len() < MAX_READ {
            match resp.chunk().await {
                Ok(Some(chunk)) => body.extend_from_slice(&chunk),
                _ => break,
            }
        }
        body.truncate(MAX_READ);
        title = extract_title(&String::from_utf8_lossy(&body));
    }
    Ok(Attempt { status, title, redirect })
}

/// Probes one port. `addrs` are the bound addresses (they pick 127.0.0.1 or
/// `[::1]`); `health` is the path to request, `/` by default.
pub async fn probe_port(port: u16, addrs: &[String], health: Option<&str>) -> Probe {
    if NON_HTTP.contains(&port) {
        return Probe { scheme: "tcp".into(), skipped: true, ..Probe::default() };
    }
    let path = health.filter(|p| valid_health_path(p)).unwrap_or("/");
    let start = Instant::now();
    let ms = || u64::try_from(start.elapsed().as_millis()).unwrap_or(u64::MAX);
    let mut last = Failure::Connect;
    for host in hosts(addrs) {
        let mut result = attempt("http", host, port, path).await;
        let mut scheme = "http";
        // A TLS server answers plain HTTP with garbage: only that is retried over
        // HTTPS (not a refusal or a timeout).
        if matches!(result, Err(Failure::Protocol)) {
            result = attempt("https", host, port, path).await;
            scheme = "https";
        }
        match result {
            Ok(a) => {
                return Probe {
                    scheme: scheme.into(),
                    status: Some(a.status),
                    title: a.title,
                    ms: ms(),
                    redirect: a.redirect,
                    error: None,
                    skipped: false,
                };
            }
            Err(Failure::Connect) => last = Failure::Connect,
            Err(f) => {
                last = f;
                break;
            }
        }
    }
    let error = match last {
        Failure::Timeout => "timeout",
        Failure::Connect => "connect",
        Failure::Protocol => "protocol",
    };
    Probe { scheme: "http".into(), ms: ms(), error: Some(error.into()), ..Probe::default() }
}

/// The skipped result for a port that is not HTTP: either known to be (the
/// published port itself) or the container's private port behind a remapped
/// one (`5433 -> 5432`).
pub fn skipped_for(svc: &LocalService, port: u16) -> Option<Probe> {
    let private_non_http = svc
        .container
        .as_ref()
        .is_some_and(|c| c.ports.iter().any(|p| p.public == Some(port) && NON_HTTP.contains(&p.private)));
    (NON_HTTP.contains(&port) || private_non_http).then(|| Probe { scheme: "tcp".into(), skipped: true, ..Probe::default() })
}

/// Probes every row that has a port, six at a time, through `cache`.
/// `health` maps a port to its configured health path.
pub async fn probe_services(services: &mut [LocalService], cache: Option<&Cache>, health: &HashMap<u16, String>) {
    struct Job {
        idx: usize,
        port: u16,
        addrs: Vec<String>,
        owner: String,
        health: Option<String>,
    }
    for s in services.iter_mut() {
        if let Some(skip) = s.port.and_then(|p| skipped_for(s, p)) {
            s.probe = Some(skip);
        }
    }
    let jobs: Vec<Job> = services
        .iter()
        .enumerate()
        .filter_map(|(idx, s)| {
            let port = s.port?;
            if s.probe.as_ref().is_some_and(|p| p.skipped) {
                return None;
            }
            let owner = s
                .container
                .as_ref()
                .map(|c| c.id12.clone())
                .or_else(|| s.process.as_ref().map(|p| p.pid.to_string()))
                .unwrap_or_default();
            Some(Job { idx, port, addrs: s.addrs.clone(), owner, health: health.get(&port).cloned() })
        })
        .collect();
    let mut results = futures::stream::iter(jobs)
        .map(|j| async move {
            let key = (j.port, j.owner.clone(), j.health.clone().unwrap_or_default());
            if let Some(p) = cache.and_then(|c| c.get(&key)) {
                return (j.idx, p);
            }
            let p = probe_port(j.port, &j.addrs, j.health.as_deref()).await;
            if let Some(c) = cache {
                c.put(key, &p);
            }
            (j.idx, p)
        })
        .buffer_unordered(CONCURRENCY);
    // Each result is stored as it arrives, so a caller that cuts this future
    // short at its time budget keeps every probe finished so far.
    while let Some((idx, p)) = results.next().await {
        services[idx].probe = Some(p);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    /// Serves `reply(request_head)` to every connection; returns the port and a
    /// counter of accepted connections.
    async fn serve<F>(reply: F) -> (u16, Arc<AtomicUsize>)
    where
        F: Fn(String) -> Vec<u8> + Send + Sync + 'static,
    {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = l.local_addr().unwrap().port();
        let hits = Arc::new(AtomicUsize::new(0));
        let h = hits.clone();
        tokio::spawn(async move {
            loop {
                let Ok((mut s, _)) = l.accept().await else { break };
                h.fetch_add(1, Ordering::SeqCst);
                let out = {
                    let mut b = [0u8; 4096];
                    let n = s.read(&mut b).await.unwrap_or(0);
                    reply(String::from_utf8_lossy(&b[..n]).into_owned())
                };
                tokio::spawn(async move {
                    let _ = s.write_all(&out).await;
                    let _ = s.shutdown().await;
                });
            }
        });
        (port, hits)
    }

    fn html(title: &str) -> Vec<u8> {
        let body = format!("<html><head><title>{title}</title></head><body>hi</body></html>");
        format!("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).into_bytes()
    }

    const LOCAL: &[&str] = &["127.0.0.1"];
    fn addrs() -> Vec<String> {
        LOCAL.iter().map(|s| (*s).to_owned()).collect()
    }

    #[tokio::test]
    async fn ok_with_a_title() {
        let (port, _) = serve(|_| html("  DevLab \u{2014}\n Test <b>store</b>\u{7}  ")).await;
        let p = probe_port(port, &addrs(), None).await;
        assert_eq!(p.status, Some(200));
        assert_eq!(p.scheme, "http");
        assert_eq!(p.title.as_deref(), Some("DevLab \u{2014} Test <b>store</b>"));
        assert!(p.error.is_none() && p.redirect.is_none());
    }

    #[tokio::test]
    async fn an_off_loopback_redirect_is_reported_and_not_followed() {
        let (target, target_hits) = serve(|_| html("target")).await;
        let (port, _) = serve(move |_| {
            format!("HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:{target}/steal\r\nContent-Length: 0\r\n\r\n").into_bytes()
        })
        .await;
        let p = probe_port(port, &addrs(), None).await;
        assert_eq!(p.status, Some(302));
        assert_eq!(p.redirect.as_deref(), Some("off-loopback"));
        tokio::time::sleep(Duration::from_millis(150)).await;
        assert_eq!(target_hits.load(Ordering::SeqCst), 0, "the redirect target must get nothing");

        let (port, _) = serve(|_| b"HTTP/1.1 302 Found\r\nLocation: http://evil.example/x\r\nContent-Length: 0\r\n\r\n".to_vec()).await;
        let p = probe_port(port, &addrs(), None).await;
        assert_eq!(p.redirect.as_deref(), Some("off-loopback"));
    }

    #[tokio::test]
    async fn a_same_origin_redirect_reports_only_the_path() {
        let (port, hits) = serve(|_| b"HTTP/1.1 302 Found\r\nLocation: /login?next=%2F\r\nContent-Length: 0\r\n\r\n".to_vec()).await;
        let p = probe_port(port, &addrs(), None).await;
        assert_eq!(p.status, Some(302));
        assert_eq!(p.redirect.as_deref(), Some("/login"));
        assert_eq!(hits.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn a_silent_server_times_out_in_time() {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = l.local_addr().unwrap().port();
        tokio::spawn(async move {
            let (_s, _) = l.accept().await.unwrap();
            tokio::time::sleep(Duration::from_secs(10)).await;
        });
        let t = Instant::now();
        let p = probe_port(port, &addrs(), None).await;
        assert!(t.elapsed() <= Duration::from_millis(1700), "{:?}", t.elapsed());
        assert_eq!(p.error.as_deref(), Some("timeout"));
        assert!(p.status.is_none());
    }

    #[tokio::test]
    async fn a_huge_body_is_cut() {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = l.local_addr().unwrap().port();
        tokio::spawn(async move {
            let (mut s, _) = l.accept().await.unwrap();
            let mut b = [0u8; 1024];
            let _ = s.read(&mut b).await;
            let head = "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nConnection: close\r\n\r\n<title>big</title>";
            let _ = s.write_all(head.as_bytes()).await;
            let chunk = vec![b'x'; 64 * 1024];
            for _ in 0..160 {
                if s.write_all(&chunk).await.is_err() {
                    break;
                }
            }
        });
        let t = Instant::now();
        let p = probe_port(port, &addrs(), None).await;
        assert_eq!(p.title.as_deref(), Some("big"));
        assert!(t.elapsed() < Duration::from_millis(1500));
    }

    #[tokio::test]
    async fn database_ports_are_skipped_without_connecting() {
        let p = probe_port(5432, &addrs(), None).await;
        assert!(p.skipped);
        assert_eq!(p.scheme, "tcp");
        assert!(p.status.is_none() && p.error.is_none());
    }

    #[tokio::test]
    async fn the_health_path_is_requested_and_bad_ones_are_ignored() {
        let (port, _) = serve(|req| {
            let line = req.lines().next().unwrap_or("").to_owned();
            html(&line)
        })
        .await;
        let p = probe_port(port, &addrs(), Some("/healthz")).await;
        assert_eq!(p.title.as_deref(), Some("GET /healthz HTTP/1.1"));
        let p = probe_port(port, &addrs(), Some("//evil.example/x")).await;
        assert_eq!(p.title.as_deref(), Some("GET / HTTP/1.1"));
    }

    #[tokio::test]
    async fn a_closed_port_reports_connect() {
        let port = {
            let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            l.local_addr().unwrap().port()
        };
        let p = probe_port(port, &addrs(), None).await;
        // Windows retries the SYN to a closed loopback port for about 2 s before
        // reporting a refusal, which is past the probe's 1.5 s timeout. Only
        // ports the OS lists as listening are probed, so a closed one is a race
        // (the service just exited), and either word says "not answering".
        let want: &[&str] = if cfg!(windows) { &["connect", "timeout"] } else { &["connect"] };
        assert!(want.contains(&p.error.as_deref().unwrap_or("")), "{:?}", p.error);
    }

    #[tokio::test]
    async fn probe_services_uses_and_fills_the_cache() {
        let (port, hits) = serve(|_| html("cached")).await;
        let mut rows = vec![LocalService { key: format!("p:{port}"), port: Some(port), addrs: addrs(), ..LocalService::default() }];
        let cache = Cache::default();
        probe_services(&mut rows, Some(&cache), &HashMap::new()).await;
        probe_services(&mut rows, Some(&cache), &HashMap::new()).await;
        assert_eq!(rows[0].probe.as_ref().and_then(|p| p.title.as_deref()), Some("cached"));
        assert_eq!(hits.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn health_path_validation() {
        assert!(valid_health_path("/"));
        assert!(valid_health_path("/healthz?x=1"));
        for bad in ["healthz", "//host/x", "http://x/", "/a b", "/a\\b", "/u@h", "", "/a\n"] {
            assert!(!valid_health_path(bad), "{bad:?}");
        }
    }

    #[test]
    fn invisible_format_characters_are_stripped_from_titles() {
        let t = extract_title("<title>pay\u{202E}pal\u{200B}.com \u{2066}x\u{2069}\u{FEFF}</title>").unwrap();
        assert_eq!(t, "paypal.com x");
        assert!(!t.chars().any(astral_mcp::services::is_invisible_format));
    }

    #[tokio::test]
    async fn a_remapped_database_port_is_not_probed() {
        use astral_mcp::services::{ContainerInfo, ContainerPort};
        let mut rows = vec![LocalService {
            key: "c:abc".into(),
            port: Some(5433),
            addrs: vec!["127.0.0.1".into()],
            container: Some(ContainerInfo { ports: vec![ContainerPort { public: Some(5433), private: 5432, proto: "tcp".into(), ip: "0.0.0.0".into() }], ..ContainerInfo::default() }),
            ..LocalService::default()
        }];
        probe_services(&mut rows, None, &HashMap::new()).await;
        let p = rows[0].probe.as_ref().unwrap();
        assert!(p.skipped && p.scheme == "tcp" && p.status.is_none(), "{p:?}");
    }

    #[test]
    fn titles_are_cleaned() {
        assert_eq!(extract_title("<TITLE>A &amp; B</TITLE>").as_deref(), Some("A & B"));
        assert_eq!(extract_title("<p>no title</p>"), None);
        assert_eq!(extract_title("<title></title>"), None);
        let long = format!("<title>{}</title>", "x".repeat(500));
        assert_eq!(extract_title(&long).unwrap().chars().count(), 120);
        assert_eq!(extract_title("<title>unterminated").as_deref(), Some("unterminated"));
    }
}
