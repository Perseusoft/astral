//! Docker containers, read-only, over the engine's local socket.
//!
//! The one request this module can send is `GET /containers/json`, built from
//! constants. It never inspects, reads logs, execs, starts or stops anything,
//! never starts Docker, and never uses the `docker` CLI. Of a container's
//! labels only three Compose labels are kept; every other label (Traefik rules,
//! tokens someone put in a label) is dropped at parse time and never leaves
//! this module.

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use astral_mcp::services::{ContainerInfo, ContainerPort, DockerState, DockerStatus};
use serde::Deserialize;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};

use super::Env;

/// The only path this module requests.
const LIST_PATH: &str = "/containers/json";
const CONNECT_TIMEOUT: Duration = Duration::from_millis(300);
const TOTAL_TIMEOUT: Duration = Duration::from_millis(1500);
const MAX_BODY: usize = 2 * 1024 * 1024;
/// More containers than this are cut.
pub const MAX_CONTAINERS: usize = 200;
/// After a socket error Docker is not asked again for this long.
const BACKOFF: Duration = Duration::from_secs(30);
const LABEL_PROJECT: &str = "com.docker.compose.project";
const LABEL_SERVICE: &str = "com.docker.compose.service";
const LABEL_DIR: &str = "com.docker.compose.project.working_dir";

/// What a lookup found.
#[derive(Debug, Default)]
pub struct DockerResult {
    pub status: DockerStatus,
    pub containers: Vec<ContainerInfo>,
    pub notes: Vec<String>,
}

/// Remembers a failed lookup so a dead socket costs one attempt per 30 s.
#[derive(Debug, Default)]
pub struct Backoff(Mutex<Option<(Instant, DockerStatus)>>);

impl Backoff {
    fn active(&self) -> Option<DockerStatus> {
        let g = self.0.lock().ok()?;
        g.as_ref().filter(|(at, _)| at.elapsed() < BACKOFF).map(|(_, s)| s.clone())
    }
    fn set(&self, s: &DockerStatus) {
        if let Ok(mut g) = self.0.lock() {
            *g = Some((Instant::now(), s.clone()));
        }
    }
    fn clear(&self) {
        if let Ok(mut g) = self.0.lock() {
            *g = None;
        }
    }
}

/// Where a Docker engine may listen.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Endpoint {
    Unix(PathBuf),
    #[cfg_attr(not(windows), allow(dead_code))]
    Pipe(String),
}

/// The request for the container list: a constant path plus `all=0|1`.
#[must_use]
pub fn build_request(include_stopped: bool) -> String {
    format!(
        "GET {LIST_PATH}?all={} HTTP/1.0\r\nHost: docker\r\nUser-Agent: Astral-LocalServices\r\nAccept: application/json\r\n\r\n",
        u8::from(include_stopped)
    )
}

/// The endpoints to try, in order, plus notes. `DOCKER_HOST` counts only when it
/// is a local socket (`unix://`, or `npipe://` on Windows); a remote engine
/// (`tcp://`, `ssh://`) is ignored with a note.
#[must_use]
pub fn candidates(env: &Env) -> (Vec<Endpoint>, Vec<String>) {
    let mut notes = Vec::new();
    if let Some(h) = env.docker_host.as_deref() {
        if let Some(p) = h.strip_prefix("unix://") {
            return (vec![Endpoint::Unix(PathBuf::from(p))], notes);
        }
        if let Some(p) = h.strip_prefix("npipe://") {
            return (vec![Endpoint::Pipe(p.replace('/', "\\"))], notes);
        }
        // Never echo the variable: a remote address can carry a user or a token.
        // Only a scheme name from a fixed list is shown.
        match h.split_once("://").map(|(s, _)| s) {
            Some(scheme @ ("tcp" | "ssh" | "http" | "https" | "fd")) => notes.push(format!("DOCKER_HOST uses {scheme}://, which is not read: only local sockets are")),
            _ => notes.push("DOCKER_HOST is set to an unrecognised address, which is not read: only local sockets are".to_owned()),
        }
    }
    let mut v = Vec::new();
    if cfg!(windows) {
        v.push(Endpoint::Pipe(r"\\.\pipe\docker_engine".to_owned()));
    }
    if let Some(home) = &env.home {
        for rel in [
            ".docker/run/docker.sock",
            "/var/run/docker.sock",
            ".orbstack/run/docker.sock",
            ".colima/default/docker.sock",
            ".colima/docker.sock",
            ".rd/docker.sock",
        ] {
            v.push(Endpoint::Unix(if rel.starts_with('/') { PathBuf::from(rel) } else { home.join(rel) }));
        }
    } else {
        v.push(Endpoint::Unix(PathBuf::from("/var/run/docker.sock")));
    }
    if let Some(x) = &env.xdg_runtime_dir {
        v.push(Endpoint::Unix(x.join("docker.sock")));
    }
    (v, notes)
}

fn display_endpoint(e: &Endpoint, home: Option<&Path>) -> String {
    match e {
        Endpoint::Pipe(p) => p.clone(),
        Endpoint::Unix(p) => match home.and_then(|h| p.strip_prefix(h).ok()) {
            Some(rest) => format!("~/{}", rest.display()),
            None => p.display().to_string(),
        },
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct RawContainer {
    #[serde(default)]
    id: String,
    #[serde(default)]
    names: Vec<String>,
    #[serde(default)]
    image: String,
    #[serde(default)]
    state: String,
    #[serde(default)]
    status: String,
    #[serde(default)]
    created: u64,
    #[serde(default)]
    ports: Vec<RawPort>,
    #[serde(default)]
    labels: Option<std::collections::HashMap<String, serde_json::Value>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct RawPort {
    #[serde(default, rename = "IP")]
    ip: String,
    #[serde(default)]
    private_port: u16,
    #[serde(default)]
    public_port: Option<u16>,
    #[serde(default, rename = "Type")]
    kind: String,
}

/// Parses the body of `/containers/json`, keeping the allowlisted labels only.
///
/// # Errors
/// When the body is not the expected JSON.
pub fn parse_containers(body: &[u8]) -> Result<Vec<ContainerInfo>, String> {
    let raw: Vec<RawContainer> = serde_json::from_slice(body).map_err(|_| "unexpected response".to_owned())?;
    Ok(raw
        .into_iter()
        .take(MAX_CONTAINERS)
        .map(|c| {
            let label = |k: &str| {
                c.labels
                    .as_ref()
                    .and_then(|m| m.get(k))
                    .and_then(|v| v.as_str())
                    .map(str::to_owned)
                    .filter(|s| !s.is_empty())
            };
            ContainerInfo {
                id12: c.id.chars().take(12).collect(),
                name: c.names.first().map(|n| n.trim_start_matches('/').to_owned()).unwrap_or_default(),
                image: c.image.clone(),
                state: c.state.clone(),
                status: c.status.clone(),
                created_ts: c.created,
                compose_project: label(LABEL_PROJECT),
                compose_service: label(LABEL_SERVICE),
                compose_dir: label(LABEL_DIR),
                ports: c
                    .ports
                    .iter()
                    .map(|p| ContainerPort {
                        public: p.public_port.filter(|p| *p != 0),
                        private: p.private_port,
                        proto: p.kind.clone(),
                        ip: p.ip.clone(),
                    })
                    .collect(),
            }
        })
        .collect())
}

fn decode_chunked(mut b: &[u8]) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    loop {
        let nl = b.windows(2).position(|w| w == b"\r\n")?;
        let size = usize::from_str_radix(std::str::from_utf8(&b[..nl]).ok()?.split(';').next()?.trim(), 16).ok()?;
        b = &b[nl + 2..];
        if size == 0 {
            return Some(out);
        }
        // A size the peer controls: never add to it unchecked, never accept more
        // than the body cap in total.
        if size > MAX_BODY || out.len().checked_add(size)? > MAX_BODY {
            return None;
        }
        if b.len() < size.checked_add(2)? {
            return None;
        }
        out.extend_from_slice(&b[..size]);
        b = &b[size + 2..];
    }
}

/// Splits an HTTP response into its status code and body.
///
/// # Errors
/// On anything that is not a well-formed `HTTP/1.x` response.
pub fn split_response(resp: &[u8]) -> Result<(u16, Vec<u8>), String> {
    let end = resp.windows(4).position(|w| w == b"\r\n\r\n").ok_or("malformed response")?;
    let head = String::from_utf8_lossy(&resp[..end]).into_owned();
    let mut lines = head.lines();
    let status = lines
        .next()
        .filter(|l| l.starts_with("HTTP/1."))
        .and_then(|l| l.split_whitespace().nth(1))
        .and_then(|c| c.parse::<u16>().ok())
        .ok_or("malformed response")?;
    let chunked = lines.any(|l| l.to_ascii_lowercase().replace(' ', "").starts_with("transfer-encoding:chunked"));
    let body = &resp[end + 4..];
    let body = if chunked { decode_chunked(body).ok_or("malformed response")? } else { body.to_vec() };
    Ok((status, body))
}

async fn exchange<S: AsyncRead + AsyncWrite + Unpin>(mut s: S, include_stopped: bool) -> Result<Vec<ContainerInfo>, String> {
    s.write_all(build_request(include_stopped).as_bytes()).await.map_err(|_| "write failed".to_owned())?;
    let mut buf = Vec::new();
    // One byte past the cap tells "exactly the cap" from "more than the cap".
    let mut limited = s.take((MAX_BODY + 8 * 1024 + 1) as u64);
    limited.read_to_end(&mut buf).await.map_err(|_| "read failed".to_owned())?;
    if buf.len() > MAX_BODY + 8 * 1024 {
        return Err("response too large".to_owned());
    }
    let (status, body) = split_response(&buf)?;
    if status != 200 {
        return Err(format!("HTTP {status}"));
    }
    parse_containers(&body)
}

async fn query(ep: &Endpoint, include_stopped: bool) -> Result<Vec<ContainerInfo>, String> {
    match ep {
        #[cfg(unix)]
        Endpoint::Unix(p) => {
            let s = tokio::time::timeout(CONNECT_TIMEOUT, tokio::net::UnixStream::connect(p))
                .await
                .map_err(|_| "connect timed out".to_owned())?
                .map_err(|e| connect_class(&e))?;
            exchange(s, include_stopped).await
        }
        #[cfg(windows)]
        Endpoint::Pipe(name) => {
            let s = tokio::net::windows::named_pipe::ClientOptions::new()
                .open(name)
                .map_err(|e| connect_class(&e))?;
            exchange(s, include_stopped).await
        }
        #[allow(unreachable_patterns)]
        _ => Err("unsupported endpoint".to_owned()),
    }
}

fn connect_class(e: &std::io::Error) -> String {
    match e.kind() {
        std::io::ErrorKind::PermissionDenied => "permission denied",
        std::io::ErrorKind::ConnectionRefused => "connection refused",
        std::io::ErrorKind::NotFound => "not found",
        _ => "connect failed",
    }
    .to_owned()
}

fn exists(ep: &Endpoint) -> bool {
    match ep {
        Endpoint::Unix(p) => std::fs::metadata(p).is_ok(),
        // A named pipe cannot be probed without opening it.
        Endpoint::Pipe(_) => true,
    }
}

/// Lists containers. Absent Docker is a state, not an error.
pub async fn list(env: &Env, include_stopped: bool, backoff: &Backoff) -> DockerResult {
    if !cfg!(any(unix, windows)) {
        return DockerResult {
            status: DockerStatus { state: DockerState::Unsupported, ..DockerStatus::default() },
            ..DockerResult::default()
        };
    }
    let (cands, notes) = candidates(env);
    if let Some(status) = backoff.active() {
        return DockerResult { status, containers: Vec::new(), notes };
    }
    let present: Vec<&Endpoint> = cands.iter().filter(|e| exists(e)).collect();
    if present.is_empty() {
        return DockerResult { status: DockerStatus::default(), containers: Vec::new(), notes };
    }
    let home = env.home.as_deref();
    let run = async {
        let mut last: Option<(String, String)> = None;
        for ep in present {
            match query(ep, include_stopped).await {
                Ok(c) => return Ok((display_endpoint(ep, home), c)),
                Err(e) => last = Some((display_endpoint(ep, home), e)),
            }
        }
        Err(last.unwrap_or_default())
    };
    match tokio::time::timeout(TOTAL_TIMEOUT, run).await {
        Ok(Ok((socket, containers))) => {
            backoff.clear();
            DockerResult {
                status: DockerStatus { state: DockerState::Ok, socket: Some(socket), error: None },
                containers,
                notes,
            }
        }
        failure => {
            let (socket, error) = match failure {
                Ok(Err((s, e))) => (Some(s), e),
                _ => (None, "timeout".to_owned()),
            };
            let status = DockerStatus { state: DockerState::Unreachable, socket, error: Some(error) };
            backoff.set(&status);
            DockerResult { status, containers: Vec::new(), notes }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn request_is_one_constant_get() {
        let r = build_request(false);
        assert!(r.starts_with("GET /containers/json?all=0 HTTP/1.0\r\n"));
        assert!(build_request(true).starts_with("GET /containers/json?all=1 HTTP/1.0\r\n"));
        // Nothing but GET of the list: no inspect, logs, exec, POST.
        for bad in ["POST", "/exec", "/logs", "/start", "/stop", "/inspect", "DELETE"] {
            assert!(!r.contains(bad), "{bad}");
        }
        assert!(r.ends_with("\r\n\r\n"));
    }

    #[test]
    fn labels_outside_the_allowlist_are_dropped() {
        let body = br#"[{"Id":"abcdef0123456789","Names":["/shop-db-1"],"Image":"postgres:16","State":"running","Status":"Up 2 hours","Created":1700000000,
          "Ports":[{"IP":"0.0.0.0","PrivatePort":5432,"PublicPort":5433,"Type":"tcp"},{"PrivatePort":9,"Type":"tcp"}],
          "Labels":{"com.docker.compose.project":"shop","com.docker.compose.service":"db","com.docker.compose.project.working_dir":"/w/shop",
          "traefik.http.routers.x.rule":"Host(`secret.example`)","token":"s3cr3t-label-value"}}]"#;
        let c = parse_containers(body).unwrap();
        assert_eq!(c.len(), 1);
        assert_eq!(c[0].id12, "abcdef012345");
        assert_eq!(c[0].name, "shop-db-1");
        assert_eq!(c[0].compose_project.as_deref(), Some("shop"));
        assert_eq!(c[0].compose_service.as_deref(), Some("db"));
        assert_eq!(c[0].compose_dir.as_deref(), Some("/w/shop"));
        assert_eq!(c[0].ports[0].public, Some(5433));
        assert_eq!(c[0].ports[1].public, None);
        let dump = format!("{c:?}");
        assert!(!dump.contains("traefik") && !dump.contains("s3cr3t") && !dump.contains("secret.example"));
    }

    #[test]
    fn docker_host_tcp_is_ignored_with_a_note() {
        let env = Env { docker_host: Some("tcp://10.0.0.5:2375".into()), home: Some("/h".into()), xdg_runtime_dir: None };
        let (c, notes) = candidates(&env);
        assert!(c.iter().all(|e| !matches!(e, Endpoint::Pipe(p) if p.contains("10.0.0.5"))));
        assert!(c.contains(&Endpoint::Unix("/h/.docker/run/docker.sock".into())));
        assert_eq!(notes.len(), 1);
        assert!(notes[0].contains("tcp://"));
        assert!(!notes[0].contains("10.0.0.5"));
    }

    #[test]
    fn docker_host_unix_is_the_only_candidate() {
        let env = Env { docker_host: Some("unix:///x/d.sock".into()), home: Some("/h".into()), xdg_runtime_dir: None };
        assert_eq!(candidates(&env).0, vec![Endpoint::Unix("/x/d.sock".into())]);
    }

    #[test]
    fn chunked_and_plain_bodies_split() {
        let plain = b"HTTP/1.0 200 OK\r\nContent-Type: application/json\r\n\r\n[]";
        assert_eq!(split_response(plain).unwrap(), (200, b"[]".to_vec()));
        let chunked = b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n2\r\n[]\r\n0\r\n\r\n";
        assert_eq!(split_response(chunked).unwrap(), (200, b"[]".to_vec()));
        assert!(split_response(b"garbage").is_err());
    }

    #[test]
    fn a_hostile_chunk_size_is_refused_without_overflowing() {
        let huge = b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\nffffffffffffffff\r\nab\r\n0\r\n\r\n";
        assert!(split_response(huge).is_err());
        let over = format!("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n{:x}\r\nab\r\n0\r\n\r\n", MAX_BODY + 1);
        assert!(split_response(over.as_bytes()).is_err());
        let max_minus = format!("{:x}", usize::MAX - 1);
        let edge = format!("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n{max_minus}\r\nab\r\n0\r\n\r\n");
        assert!(split_response(edge.as_bytes()).is_err());
    }

    #[test]
    fn docker_host_is_never_echoed_beyond_a_known_scheme() {
        let env = |h: &str| Env { docker_host: Some(h.into()), home: Some("/h".into()), xdg_runtime_dir: None };
        let (_, notes) = candidates(&env("tcp://user:pa55@10.0.0.5:2375"));
        assert!(notes[0].contains("tcp://") && !notes[0].contains("pa55") && !notes[0].contains("10.0.0.5"), "{notes:?}");
        let (_, notes) = candidates(&env("tok3n-value@somewhere"));
        assert!(notes[0].contains("unrecognised") && !notes[0].contains("tok3n"), "{notes:?}");
        let (_, notes) = candidates(&env("tok3n://secret"));
        assert!(!notes[0].contains("tok3n") && !notes[0].contains("secret"), "{notes:?}");
    }

    #[cfg(unix)]
    mod socket {
        use super::*;
        use tokio::net::UnixListener;

        fn env_for(sock: &Path) -> Env {
            Env { docker_host: Some(format!("unix://{}", sock.display())), home: None, xdg_runtime_dir: None }
        }

        #[tokio::test]
        async fn fake_docker_answers_and_only_the_list_is_requested() {
            let dir = tempfile::tempdir().unwrap();
            let sock = dir.path().join("d.sock");
            let l = UnixListener::bind(&sock).unwrap();
            let seen = std::sync::Arc::new(Mutex::new(String::new()));
            let seen2 = seen.clone();
            tokio::spawn(async move {
                let (mut s, _) = l.accept().await.unwrap();
                let mut b = [0u8; 2048];
                let n = s.read(&mut b).await.unwrap();
                *seen2.lock().unwrap() = String::from_utf8_lossy(&b[..n]).into_owned();
                let body = r#"[{"Id":"0123456789abcdef","Names":["/web"],"Image":"nginx","State":"running","Status":"Up","Created":1,"Ports":[{"IP":"0.0.0.0","PrivatePort":80,"PublicPort":8080,"Type":"tcp"}],"Labels":{"a":"b"}}]"#;
                s.write_all(format!("HTTP/1.0 200 OK\r\n\r\n{body}").as_bytes()).await.unwrap();
            });
            let r = list(&env_for(&sock), false, &Backoff::default()).await;
            assert_eq!(r.status.state, DockerState::Ok);
            assert_eq!(r.containers.len(), 1);
            assert_eq!(r.containers[0].name, "web");
            assert!(seen.lock().unwrap().starts_with("GET /containers/json?all=0 HTTP/1.0\r\n"));
        }

        #[tokio::test]
        async fn a_hanging_docker_is_unreachable_within_the_budget() {
            let dir = tempfile::tempdir().unwrap();
            let sock = dir.path().join("d.sock");
            let l = UnixListener::bind(&sock).unwrap();
            tokio::spawn(async move {
                let (_s, _) = l.accept().await.unwrap();
                tokio::time::sleep(Duration::from_secs(10)).await;
            });
            let backoff = Backoff::default();
            let t = Instant::now();
            let r = list(&env_for(&sock), false, &backoff).await;
            assert!(t.elapsed() <= Duration::from_millis(1600), "{:?}", t.elapsed());
            assert_eq!(r.status.state, DockerState::Unreachable);
            // The second call is answered from the backoff, instantly.
            let t = Instant::now();
            let r = list(&env_for(&sock), false, &backoff).await;
            assert!(t.elapsed() < Duration::from_millis(100));
            assert_eq!(r.status.state, DockerState::Unreachable);
        }

        #[tokio::test]
        async fn no_socket_is_absent() {
            let env = Env { docker_host: Some("unix:///nonexistent/astral-test.sock".into()), ..Env::default() };
            let r = list(&env, false, &Backoff::default()).await;
            assert_eq!(r.status.state, DockerState::Absent);
        }

        #[tokio::test]
        async fn a_dead_socket_file_is_unreachable() {
            let dir = tempfile::tempdir().unwrap();
            let sock = dir.path().join("d.sock");
            drop(std::os::unix::net::UnixListener::bind(&sock).unwrap());
            let r = list(&env_for(&sock), false, &Backoff::default()).await;
            assert_eq!(r.status.state, DockerState::Unreachable);
            assert_eq!(r.status.error.as_deref(), Some("connection refused"));
        }
    }
}
