//! Local services (#172): what is listening on this machine's loopback and
//! which Docker containers publish a port, as one list.
//!
//! This module holds only the types that cross IPC and MCP. Finding the
//! services is platform code and lives in the desktop crate
//! (`apps/desktop/src-tauri/src/localsvc/`).

use serde::{Deserialize, Serialize};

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
}
