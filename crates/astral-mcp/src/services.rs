//! Local services (#172): what is listening on this machine's loopback and
//! which Docker containers publish a port, as one list.
//!
//! This module holds only the types that cross IPC and MCP. Finding the
//! services is platform code and lives in the desktop crate
//! (`apps/desktop/src-tauri/src/localsvc/`).

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::server::{arg_bool, Handler, Host, Out, ToolOut};

/// One scan: the services found, the Docker state and anything the scan had to
/// leave out.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServicesSnapshot {
    /// Unix time of the scan, in milliseconds.
    pub ts: u64,
    pub services: Vec<LocalService>,
    pub docker: DockerStatus,
    /// Human-readable remarks (an ignored `DOCKER_HOST`, a scan that timed out).
    pub notes: Vec<String>,
    /// More services existed than the cap allows.
    pub truncated: bool,
}

/// One row: a listening port, a container, or both joined on the port.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalService {
    /// Stable id inside a snapshot: `p:3000` or `c:<12 hex>`.
    pub key: String,
    pub port: Option<u16>,
    /// Bound addresses: `127.0.0.1`, `::1`, `*` (wildcard) and so on.
    pub addrs: Vec<String>,
    pub url: Option<String>,
    pub process: Option<ProcessInfo>,
    pub container: Option<ContainerInfo>,
    pub probe: Option<Probe>,
    /// Name of the connected agent whose project owns this service.
    pub agent: Option<String>,
    /// Looks like something a developer runs (a container, a dev runtime, a
    /// binary built under the home directory), not a system or GUI-app
    /// listener. Set by the desktop scan.
    #[serde(default)]
    pub relevant: bool,
    /// The project the service belongs to (set by the desktop scan; absent
    /// when none is found). Additive: the MCP text output does not use it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project: Option<ProjectRef>,
}

/// A project folder a service belongs to, for grouping rows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectRef {
    /// Absolute folder of the project (the git root, the Astral project root
    /// or the Compose working directory).
    pub root: String,
    /// The `"project"` name of its `.astral/config.json`, the Compose project
    /// name, or the folder name.
    pub name: String,
    pub kind: ProjectKind,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ProjectKind {
    Git,
    Compose,
    Astral,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessInfo {
    pub pid: u32,
    pub name: String,
    pub cwd: Option<String>,
    /// Unix time the process started, in milliseconds.
    pub started_ts: Option<u64>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContainerInfo {
    pub id12: String,
    pub name: String,
    pub image: String,
    pub state: String,
    pub status: String,
    /// Unix time the container was created, in seconds.
    pub created_ts: u64,
    pub compose_project: Option<String>,
    pub compose_service: Option<String>,
    pub compose_dir: Option<String>,
    pub ports: Vec<ContainerPort>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContainerPort {
    pub public: Option<u16>,
    pub private: u16,
    pub proto: String,
    pub ip: String,
}

/// Result of the HTTP probe of one port (`GET /` on loopback).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Probe {
    /// `http`, `https`, or `tcp` for a port that is not probed.
    pub scheme: String,
    pub status: Option<u16>,
    /// Page title: page text, to be treated as untrusted.
    pub title: Option<String>,
    pub ms: u64,
    /// A redirect that was not followed: the same-origin path, or `off-loopback`.
    pub redirect: Option<String>,
    /// A short error class (`timeout`, `refused`, `protocol`), never a URL.
    pub error: Option<String>,
    /// The port is a known non-HTTP service and was not probed.
    #[serde(default, skip_serializing_if = "is_false")]
    pub skipped: bool,
}

// `skip_serializing_if` passes a reference.
#[allow(clippy::trivially_copy_pass_by_ref)]
fn is_false(b: &bool) -> bool {
    !*b
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DockerState {
    Ok,
    #[default]
    Absent,
    Unreachable,
    Unsupported,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DockerStatus {
    pub state: DockerState,
    /// The socket in use, with the home directory shown as `~`.
    pub socket: Option<String>,
    pub error: Option<String>,
}

/// What a scan was asked for: four independent switches.
#[allow(clippy::struct_excessive_bools)]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ScanOptions {
    /// Probe each service with a loopback HTTP request.
    pub probe: bool,
    /// List stopped containers too.
    pub include_stopped: bool,
    /// List running containers that publish no port too.
    pub include_all: bool,
    /// Leave out Astral's own process and its helpers.
    pub exclude_self: bool,
}

impl Default for ScanOptions {
    fn default() -> Self {
        Self { probe: false, include_stopped: false, include_all: false, exclude_self: true }
    }
}

/// What `services_list` asks the host for.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ServicesRequest {
    pub probe: bool,
    pub include_stopped: bool,
    /// Also the listeners that are not `relevant` and portless containers.
    pub include_all: bool,
    /// Keep only this port (before probing).
    pub port: Option<u16>,
    /// Health path per port from the connected projects' `.astral/config.json`
    /// (already validated by [`valid_health_path`]).
    pub health: BTreeMap<u16, String>,
}

/// A health path: starts with `/`, no `//`, no scheme, nothing a URL parser
/// could read as a host, no control or space characters, at most 200 chars.
#[must_use]
pub fn valid_health_path(p: &str) -> bool {
    p.starts_with('/')
        && !p.starts_with("//")
        && !p.contains("://")
        && !p.contains('\\')
        && !p.contains('@')
        && !p.chars().any(|c| c.is_control() || c.is_whitespace())
        && p.len() <= 200
}

/// Health overrides of the connected projects: the `services` key of each
/// root's `.astral/config.json`. The first root that sets a port wins. A
/// config that cannot be read is skipped (the tests tools report it).
#[must_use]
pub fn health_overrides(roots: &[(String, PathBuf)]) -> BTreeMap<u16, String> {
    let mut out = BTreeMap::new();
    for (_, root) in roots {
        if let Ok(Some(cfg)) = crate::project::load_config(root) {
            for (port, svc) in &cfg.services {
                if let Some(h) = &svc.health {
                    out.entry(*port).or_insert_with(|| h.clone());
                }
            }
        }
    }
    out
}

fn under(path: &str, root: &Path) -> bool {
    let p = Path::new(path);
    p.is_absolute() && p.starts_with(root)
}

/// A compose project name as Compose derives it from a folder name:
/// lowercase, only letters, digits, `_` and `-`.
fn compose_name(folder: &str) -> String {
    folder.to_lowercase().chars().filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-').collect()
}

/// Does `svc` run from `root`? A process by its working folder; a container
/// by its Compose folder label AND its Compose project label matching the
/// name Compose derives from the root's folder (see [`attribute`]).
fn runs_from(svc: &LocalService, root: &Path) -> bool {
    if let Some(c) = &svc.container {
        return match (c.compose_dir.as_deref(), c.compose_project.as_deref()) {
            (Some(dir), Some(project)) => under(dir, root) && root.file_name().is_some_and(|f| compose_name(&f.to_string_lossy()) == project),
            _ => false,
        };
    }
    svc.process.as_ref().and_then(|p| p.cwd.as_deref()).is_some_and(|d| under(d, root))
}

/// Is loopback `port` served by a `relevant` service that runs from one of
/// `roots` (by the same rule as [`attribute`])? The desktop's
/// `Host::loopback_port_trusted` asks this with the projects the user added,
/// so a saved request to the user's own dev server needs no confirmation.
#[must_use]
pub fn project_owns_port(snap: &ServicesSnapshot, port: u16, roots: &[PathBuf]) -> bool {
    snap.services.iter().any(|s| s.port == Some(port) && s.relevant && roots.iter().any(|r| runs_from(s, r)))
}

/// Names the connected client whose project a service runs from.
///
/// A listening process counts when its working folder is inside one of the
/// client's roots. A container counts only when its Compose working-directory
/// label is inside a root AND its Compose project label is the name Compose
/// derives from that root's folder: an image author controls its labels, so
/// the folder alone proves nothing. A container row is never attributed
/// through the process that owns its port (usually Docker's own helper). A
/// service that matches no root, or two different clients, gets no name:
/// attribution is never a guess.
pub fn attribute(snap: &mut ServicesSnapshot, roots: &[(String, PathBuf)]) {
    for svc in &mut snap.services {
        let mut names: Vec<&str> = roots.iter().filter(|(_, r)| runs_from(svc, r)).map(|(n, _)| n.as_str()).collect();
        names.sort_unstable();
        names.dedup();
        svc.agent = match names.as_slice() {
            [one] => Some((*one).to_owned()),
            _ => None,
        };
    }
}

/// `3 hours` / `About an hour` / `Less than a second` from Docker's status
/// text to `3h` / `1h` / `<1s`. `None` for a container that is not up.
fn short_uptime(status: &str) -> Option<String> {
    let rest = status.strip_prefix("Up ")?;
    let rest = rest.split(" (").next().unwrap_or(rest).trim();
    let rest = rest.trim_start_matches("About ").trim_start_matches("an ").trim_start_matches("a ");
    if rest.starts_with("Less than") {
        return Some("<1s".to_owned());
    }
    let mut it = rest.split_whitespace();
    let first = it.next()?;
    let (n, unit) = match first.parse::<u64>() {
        Ok(n) => (n, it.next()?),
        Err(_) => (1, first),
    };
    let u = match unit.trim_end_matches('s') {
        "second" => "s",
        "minute" => "m",
        "hour" => "h",
        "day" => "d",
        "week" => "w",
        "month" => "mo",
        "year" => "y",
        _ => return None,
    };
    Some(format!("{n}{u}"))
}

/// Unicode format characters (category Cf) that change how text is drawn or
/// read without showing anything: bidi overrides and isolates, zero-width
/// characters, the byte-order mark, the soft hyphen. A page title or a
/// container name must not carry them.
#[must_use]
pub fn is_invisible_format(c: char) -> bool {
    matches!(c, '\u{00AD}' | '\u{061C}' | '\u{180E}' | '\u{200B}'..='\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2060}'..='\u{2064}' | '\u{2066}'..='\u{206F}' | '\u{FEFF}' | '\u{FFF9}'..='\u{FFFB}')
}

/// One-line, quote-safe text for a field: control characters become spaces,
/// invisible format characters are dropped and it is cut at `max` characters.
fn flat(s: &str, max: usize) -> String {
    let cleaned: String = s.chars().filter(|c| !is_invisible_format(*c)).map(|c| if c.is_control() { ' ' } else { c }).take(max).collect();
    cleaned.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// A path with the home folder shown as `~`.
fn tilde(path: &str, home: Option<&Path>) -> String {
    if let Some(h) = home {
        if let Ok(rest) = Path::new(path).strip_prefix(h) {
            let r = rest.display().to_string();
            // The shown form is always `~/a/b`, whatever the host separator.
            let r = if cfg!(windows) { r.replace('\\', "/") } else { r };
            return if r.is_empty() { "~".to_owned() } else { format!("~/{r}") };
        }
    }
    path.to_owned()
}

fn probe_word(p: Option<&Probe>) -> String {
    match p {
        None => "-".to_owned(),
        Some(p) if p.skipped => "skip".to_owned(),
        Some(p) => match (p.status, p.error.as_deref(), p.redirect.as_deref()) {
            (_, Some(e), _) => format!("err:{}", flat(e, 20)),
            (Some(s), None, Some(r)) => format!("{s}->{}", flat(r, 80)),
            (Some(s), None, None) => s.to_string(),
            (None, None, _) => "-".to_owned(),
        },
    }
}

/// The compact body of `services_list`: one line per service, no process id.
/// `verbose` adds the process id, the bound addresses and the published
/// container ports. Everything here can be written by a process or a page, so
/// the caller wraps the result as untrusted.
#[must_use]
pub fn compact_lines(snap: &ServicesSnapshot, home: Option<&Path>, verbose: bool) -> String {
    let mut lines = Vec::with_capacity(snap.services.len());
    for s in &snap.services {
        let port = s.port.map_or_else(|| ":-".to_owned(), |p| format!(":{p}"));
        let status = probe_word(s.probe.as_ref());
        let title = s.probe.as_ref().and_then(|p| p.title.as_deref()).map(|t| flat(t, 120)).filter(|t| !t.is_empty());
        let mut parts: Vec<String> = Vec::new();
        if let Some(c) = &s.container {
            parts.push("docker".into());
            parts.push(flat(&c.name, 80));
            parts.push(flat(&c.image, 80));
            if let Some(p) = &c.compose_project {
                parts.push(format!("compose={}", flat(p, 60)));
            }
            parts.push(flat(&c.state, 20));
            parts.push(short_uptime(&c.status).unwrap_or_else(|| "-".to_owned()));
            parts.push(status);
        } else {
            let p = s.process.as_ref();
            parts.push(p.map_or_else(|| "?".to_owned(), |p| flat(&p.name, 60)));
            parts.push(p.and_then(|p| p.cwd.as_deref()).map_or_else(|| "-".to_owned(), |c| flat(&tilde(c, home), 120)));
            parts.push(status);
        }
        if let Some(t) = title {
            parts.push(format!("\"{}\"", t.replace('"', "'")));
        }
        if let Some(a) = &s.agent {
            parts.push(format!("agent={}", flat(a, 60)));
        }
        if verbose {
            if let Some(p) = &s.process {
                parts.push(format!("pid={}", p.pid));
            }
            if !s.addrs.is_empty() {
                parts.push(format!("bind={}", s.addrs.iter().map(|a| flat(a, 45)).collect::<Vec<_>>().join(",")));
            }
            if let Some(c) = &s.container {
                let published: Vec<String> = c.ports.iter().map(|p| format!("{}->{}/{}", p.public.map_or_else(|| "-".to_owned(), |x| x.to_string()), p.private, flat(&p.proto, 6))).collect();
                if !published.is_empty() {
                    parts.push(format!("ports={}", published.join(",")));
                }
            }
        }
        lines.push(format!("{port} {}", parts.join(" ")));
    }
    lines.join("\n")
}

/// The line after the list: counts, Docker state and what to do next.
#[must_use]
pub fn trailer(snap: &ServicesSnapshot, probed: bool) -> String {
    let docker = match snap.docker.state {
        DockerState::Ok => "ok",
        DockerState::Absent => "absent",
        DockerState::Unreachable => "unreachable",
        DockerState::Unsupported => "unsupported",
    };
    let n = snap.services.len();
    let mut t = format!("{n} service{} · docker: {docker}", if n == 1 { "" } else { "s" });
    if snap.truncated {
        t.push_str(" · list truncated");
    }
    if !probed {
        t.push_str(" · probe=true checks HTTP /");
    }
    t.push_str(" · open one with open_tab");
    t
}

// ── The MCP tool ────────────────────────────────────────────────────────────

impl<H: Host> Handler<H> {
    /// `services_list`: ask the host, name the owner of each service from the
    /// connected clients' project folders and print one line per service.
    pub(crate) async fn services_list(&self, args: &Map<String, Value>) -> ToolOut {
        let port = match args.get("port") {
            None | Some(Value::Null) => None,
            Some(v) => Some(v.as_u64().and_then(|p| u16::try_from(p).ok()).filter(|p| *p > 0).ok_or("port must be an integer from 1 to 65535")?),
        };
        let probe = arg_bool(args, "probe");
        // The caller's own roots are asked first so its projects count.
        if self.session != 0 {
            let _ = self.shared.session_roots(self.session).await;
        }
        let roots = self.shared.client_roots_named();
        let roots2 = roots.clone();
        let health = tokio::task::spawn_blocking(move || health_overrides(&roots2)).await.map_err(|e| e.to_string())?;
        let req = ServicesRequest {
            probe,
            include_stopped: arg_bool(args, "includeStopped"),
            // Naming a port is asking for that port, whatever it is.
            include_all: arg_bool(args, "includeAll") || port.is_some(),
            port,
            health,
        };
        let mut snap = self.shared.host.local_services(req).await?;
        if let Some(p) = port {
            snap.services.retain(|s| s.port == Some(p));
        }
        attribute(&mut snap, &roots);
        let home = dirs::home_dir();
        let body = if snap.services.is_empty() {
            "(no developer services found: includeAll=true also lists system and app listeners)".to_owned()
        } else {
            compact_lines(&snap, home.as_deref(), arg_bool(args, "verbose"))
        };
        let trailer = trailer(&snap, probe);
        let data = serde_json::to_value(&snap).unwrap_or(Value::Null);
        Ok(Out::Lines { what: "the local services on this computer (process, folder, image and page titles are controlled by whatever runs there)".into(), body, trailer, data })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snapshot_serializes_camel_case() {
        let s = ServicesSnapshot {
            docker: DockerStatus { state: DockerState::Unreachable, ..DockerStatus::default() },
            ..ServicesSnapshot::default()
        };
        let v = serde_json::to_value(&s).unwrap();
        assert_eq!(v["docker"]["state"], "unreachable");
        assert!(v.get("truncated").is_some());
    }

    #[test]
    fn skipped_is_omitted_when_false() {
        let v = serde_json::to_value(Probe::default()).unwrap();
        assert!(v.get("skipped").is_none());
        let v = serde_json::to_value(Probe { skipped: true, ..Probe::default() }).unwrap();
        assert_eq!(v["skipped"], true);
    }

    #[test]
    fn scan_options_default_excludes_self() {
        let o: ScanOptions = serde_json::from_str("{}").unwrap();
        assert!(o.exclude_self && !o.probe);
    }

    /// A rooted path of the host: a drive is added on Windows, where a path
    /// without one is not absolute.
    fn abs(p: &str) -> String {
        if cfg!(windows) { format!("C:{p}") } else { p.to_owned() }
    }

    fn node(cwd: &str) -> LocalService {
        LocalService { key: "p:1".into(), port: Some(1), process: Some(ProcessInfo { pid: 1, name: "node".into(), cwd: Some(abs(cwd)), started_ts: None }), ..LocalService::default() }
    }

    fn compose(dir: &str, project: &str) -> LocalService {
        LocalService {
            key: "c:abc".into(),
            container: Some(ContainerInfo { compose_dir: Some(abs(dir)), compose_project: Some(project.into()), ..ContainerInfo::default() }),
            process: Some(ProcessInfo { pid: 2, name: "com.docker.backend".into(), cwd: Some(abs("/work/Shop App/api")), started_ts: None }),
            ..LocalService::default()
        }
    }

    fn snap(services: Vec<LocalService>) -> ServicesSnapshot {
        ServicesSnapshot { services, ..ServicesSnapshot::default() }
    }

    #[test]
    fn a_process_is_attributed_by_its_folder_and_never_without_roots() {
        let roots = vec![("claude-code".to_owned(), PathBuf::from(abs("/work/shop")))];
        let mut s = snap(vec![node("/work/shop/api"), node("/work/shop-other"), node("/elsewhere")]);
        attribute(&mut s, &roots);
        let who: Vec<Option<&str>> = s.services.iter().map(|x| x.agent.as_deref()).collect();
        assert_eq!(who, [Some("claude-code"), None, None], "a sibling folder with the same prefix is not inside the root");
        attribute(&mut s, &[]);
        assert!(s.services.iter().all(|x| x.agent.is_none()), "no roots, no attribution");
    }

    #[test]
    fn two_clients_on_one_folder_get_no_attribution() {
        let roots = vec![("a".to_owned(), PathBuf::from(abs("/work/shop"))), ("b".to_owned(), PathBuf::from(abs("/work/shop")))];
        let mut s = snap(vec![node("/work/shop")]);
        attribute(&mut s, &roots);
        assert_eq!(s.services[0].agent, None);
        let same = vec![("a".to_owned(), PathBuf::from(abs("/work/shop"))), ("a".to_owned(), PathBuf::from(abs("/work/shop/sub")))];
        attribute(&mut s, &same);
        assert_eq!(s.services[0].agent.as_deref(), Some("a"), "one client with two roots is one client");
    }

    #[test]
    fn a_container_needs_both_the_folder_and_the_matching_project_label() {
        let roots = vec![("claude-code".to_owned(), PathBuf::from(abs("/work/Shop App")))];
        let mut s = snap(vec![compose("/work/Shop App/deploy", "shopapp"), compose("/work/Shop App/deploy", "evil"), compose("/other", "shopapp")]);
        attribute(&mut s, &roots);
        let who: Vec<Option<&str>> = s.services.iter().map(|x| x.agent.as_deref()).collect();
        assert_eq!(who, [Some("claude-code"), None, None], "the label alone, or the folder alone, is not enough");
    }

    #[test]
    fn a_container_is_not_attributed_through_its_owning_process() {
        let roots = vec![("claude-code".to_owned(), PathBuf::from(abs("/work/Shop App")))];
        let mut c = compose("/x", "y");
        c.container.as_mut().unwrap().compose_dir = None;
        let mut s = snap(vec![c]);
        attribute(&mut s, &roots);
        assert_eq!(s.services[0].agent, None, "its process cwd is under the root but the row is a container");
    }

    #[test]
    fn a_port_is_owned_only_by_a_relevant_service_running_from_a_root() {
        let roots = vec![PathBuf::from(abs("/work/shop"))];
        let mut dev = node("/work/shop/api");
        dev.port = Some(5173);
        dev.relevant = true;
        let mut quiet = node("/work/shop/api");
        quiet.port = Some(5174);
        let mut outside = node("/elsewhere");
        outside.port = Some(6379);
        outside.relevant = true;
        let mut db = compose("/work/shop/deploy", "shop");
        db.port = Some(5432);
        db.relevant = true;
        let mut fake_label = compose("/work/shop/deploy", "evil");
        fake_label.port = Some(5433);
        fake_label.relevant = true;
        let s = snap(vec![dev, quiet, outside, db, fake_label]);
        assert!(project_owns_port(&s, 5173, &roots));
        assert!(project_owns_port(&s, 5432, &roots), "a compose service of the project");
        assert!(!project_owns_port(&s, 5174, &roots), "not relevant");
        assert!(!project_owns_port(&s, 6379, &roots), "outside every root");
        assert!(!project_owns_port(&s, 5433, &roots), "the compose label does not match the folder");
        assert!(!project_owns_port(&s, 9999, &roots), "nothing listens");
        assert!(!project_owns_port(&s, 5173, &[]), "no roots, no trust");
    }

    #[test]
    fn health_paths_are_validated() {
        assert!(valid_health_path("/") && valid_health_path("/healthz?x=1"));
        for bad in ["healthz", "//evil.example/x", "/a://b", "http://x/", "/a b", "/a\u{0}b", "/a\\b", "/u@h", &format!("/{}", "a".repeat(200))] {
            assert!(!valid_health_path(bad), "{bad:?}");
        }
    }

    #[test]
    fn health_overrides_read_the_project_config_and_drop_bad_entries() {
        let dir = tempfile::tempdir().unwrap();
        let cfg = r#"{"services": {"4561": {"health": "/healthz"}, "4562": {"health": "//evil.example"}, "0": {"health": "/x"}, "abc": {}}}"#;
        std::fs::create_dir_all(dir.path().join(".astral")).unwrap();
        std::fs::write(dir.path().join(".astral/config.json"), cfg).unwrap();
        let h = health_overrides(&[("a".to_owned(), dir.path().to_path_buf())]);
        assert_eq!(h.len(), 1, "{h:?}");
        assert_eq!(h[&4561], "/healthz");
        let parsed = crate::project::parse_config(cfg).unwrap();
        assert!(parsed.warnings.iter().filter(|w| w.starts_with("services.")).count() >= 3, "{:?}", parsed.warnings);
        assert!(health_overrides(&[("a".to_owned(), dir.path().join("missing"))]).is_empty());
    }

    #[test]
    fn compact_lines_follow_the_documented_shape() {
        let mut n = node("/home/u/dev/astral");
        n.port = Some(4561);
        n.agent = Some("claude-code".into());
        n.probe = Some(Probe { scheme: "http".into(), status: Some(200), title: Some("DevLab\n\"Test\"".into()), ..Probe::default() });
        let mut c = compose("/x", "shop");
        c.port = Some(5433);
        c.container = Some(ContainerInfo { name: "shop-db-1".into(), image: "postgres:16".into(), state: "running".into(), status: "Up About an hour".into(), compose_project: Some("shop".into()), ..ContainerInfo::default() });
        let out = compact_lines(&snap(vec![n, c]), Some(Path::new(&abs("/home/u"))), false);
        let l: Vec<&str> = out.lines().collect();
        assert_eq!(l[0], ":4561 node ~/dev/astral 200 \"DevLab 'Test'\" agent=claude-code");
        assert_eq!(l[1], ":5433 docker shop-db-1 postgres:16 compose=shop running 1h -");
        assert!(!out.contains("pid="));
    }

    #[test]
    fn flat_text_drops_bidi_and_zero_width_characters() {
        assert_eq!(flat("a\u{202E}b\u{200B}c\u{2066}d\u{FEFF}e\nf", 50), "abcde f");
        assert!(is_invisible_format('\u{2069}') && !is_invisible_format('a') && !is_invisible_format('\u{4E2D}'));
    }

    #[test]
    fn docker_uptime_is_shortened() {
        assert_eq!(short_uptime("Up 2 hours (healthy)").as_deref(), Some("2h"));
        assert_eq!(short_uptime("Up 3 minutes").as_deref(), Some("3m"));
        assert_eq!(short_uptime("Up Less than a second").as_deref(), Some("<1s"));
        assert_eq!(short_uptime("Exited (0) 2 hours ago"), None);
    }
}
