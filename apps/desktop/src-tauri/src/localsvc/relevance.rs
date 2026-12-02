//! Which listeners a developer cares about (#172). A Mac lists around a
//! hundred sockets (ControlCenter on :5000, ARDAgent on :3283, ...); the panel
//! and the MCP tool show only the `relevant` ones unless asked for everything.
//!
//! The rule, first match wins (we only know the process name and its cwd; the
//! executable path and argv are deliberately never read):
//!
//! 1. Astral's own process or helpers: never relevant.
//! 2. A row with a container: relevant.
//! 3. A dev runtime by name (`node`, `bun`, `deno`, `python*`, `ruby`, `java`,
//!    `php`, `dotnet`, `cargo`, ...) or the Docker/OrbStack/Lima port plumbing
//!    (`docker-proxy`, `com.docker.backend`, `orbstack`, `limactl`, ...): relevant.
//! 4. Any other process (a Go or Rust binary, a `target/debug/app`): relevant
//!    when its cwd is strictly inside the home directory and not inside a
//!    system-ish folder of it (`Library`, `.Trash`, `AppData`). The home
//!    directory itself does not count: login items and shells sit there.
//! 5. Everything else (system daemons and GUI apps, cwd `/` or under
//!    `/System`, `/usr`, `/Library`, `/Applications`): not relevant.

use std::path::Path;

use astral_mcp::services::LocalService;

const RUNTIMES: [&str; 22] = [
    "node",
    "nodejs",
    "bun",
    "deno",
    "ruby",
    "java",
    "php",
    "php-fpm",
    "dotnet",
    "cargo",
    "rustc",
    "npm",
    "pnpm",
    "yarn",
    "uvicorn",
    "gunicorn",
    "flask",
    "rails",
    "puma",
    "hugo",
    "vite",
    "next-server",
];
const DOCKER_PLUMBING: [&str; 10] = [
    "docker-proxy",
    "com.docker.backend",
    "com.docker.vpnkit",
    "vpnkit",
    "orbstack",
    "orbstack-helper",
    "limactl",
    "lima",
    "colima",
    "podman",
];
const OWN: [&str; 2] = ["astral-mcp", "astrald"];
const HOME_SYSTEM_DIRS: [&str; 4] = ["library", ".trash", "appdata", ".cache"];

fn norm(s: &str) -> String {
    let s = s.replace('\\', "/");
    let s = s.trim_end_matches('/').to_owned();
    if cfg!(windows) {
        s.to_lowercase()
    } else {
        s
    }
}

fn is_runtime(name: &str) -> bool {
    let n = name.to_lowercase();
    let n = n.strip_suffix(".exe").unwrap_or(&n);
    RUNTIMES.contains(&n)
        || DOCKER_PLUMBING.contains(&n)
        || n.starts_with("python")
        || n.starts_with("ruby")
        || n.starts_with("php")
}

fn cwd_in_home(cwd: &str, home: &Path) -> bool {
    let home = norm(&home.to_string_lossy());
    let cwd = norm(cwd);
    if home.is_empty() {
        return false;
    }
    let Some(rest) = cwd.strip_prefix(&home).and_then(|r| r.strip_prefix('/')) else {
        return false;
    };
    let first = rest.split('/').next().unwrap_or("").to_lowercase();
    !rest.is_empty() && !HOME_SYSTEM_DIRS.contains(&first.as_str())
}

/// Classifies one row. See the module docs for the rule.
#[must_use]
pub fn is_relevant(s: &LocalService, home: Option<&Path>, own_pid: u32) -> bool {
    if let Some(p) = &s.process {
        if p.pid == own_pid || OWN.contains(&p.name.as_str()) {
            return false;
        }
    }
    if s.container.is_some() {
        return true;
    }
    let Some(p) = &s.process else {
        return false;
    };
    if is_runtime(&p.name) {
        return true;
    }
    match (p.cwd.as_deref(), home) {
        (Some(cwd), Some(home)) => cwd_in_home(cwd, home),
        _ => false,
    }
}

/// Sets `relevant` on every row.
pub fn mark(rows: &mut [LocalService], home: Option<&Path>, own_pid: u32) {
    for r in rows {
        r.relevant = is_relevant(r, home, own_pid);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use astral_mcp::services::{ContainerInfo, ProcessInfo};
    use std::path::PathBuf;

    fn proc(name: &str, cwd: Option<&str>) -> LocalService {
        LocalService {
            process: Some(ProcessInfo {
                pid: 500,
                name: name.into(),
                cwd: cwd.map(Into::into),
                started_ts: None,
            }),
            ..LocalService::default()
        }
    }

    fn rel(s: &LocalService) -> bool {
        is_relevant(s, Some(&PathBuf::from("/Users/dev")), 1)
    }

    #[test]
    fn macos_system_listeners_are_not_relevant() {
        assert!(!rel(&proc("ControlCenter", Some("/"))));
        assert!(!rel(&proc("ARDAgent", Some("/"))));
        assert!(!rel(&proc("rapportd", Some("/"))));
        assert!(!rel(&proc("Spotify", Some("/Applications/Spotify.app"))));
        assert!(!rel(&proc("loginitem", Some("/Users/dev"))));
        assert!(!rel(&proc(
            "Slack Helper",
            Some("/Users/dev/Library/Application Support/Slack")
        )));
        assert!(!rel(&proc("x", None)));
    }

    #[test]
    fn dev_processes_are_relevant() {
        assert!(rel(&proc("node", Some("/Users/dev/dev/app"))));
        assert!(rel(&proc("node", Some("/"))));
        assert!(rel(&proc("Python3.12", None)));
        assert!(rel(&proc("com.docker.backend", None)));
        assert!(rel(&proc(
            "myserver",
            Some("/Users/dev/code/api/target/debug")
        )));
        assert!(!rel(&proc("myserver", Some("/Users/devious/code"))));
    }

    #[test]
    fn containers_are_relevant_and_astral_never_is() {
        let c = LocalService {
            container: Some(ContainerInfo::default()),
            ..LocalService::default()
        };
        assert!(rel(&c));
        let own = LocalService {
            container: None,
            ..proc("astral-mcp", Some("/Users/dev/x"))
        };
        assert!(!rel(&own));
        let mut me = proc("node", Some("/Users/dev/x"));
        me.process.as_mut().unwrap().pid = 1;
        assert!(!rel(&me));
    }

    #[test]
    fn mark_sets_the_flag() {
        let mut rows = vec![proc("node", None), proc("ControlCenter", Some("/"))];
        mark(&mut rows, None, 1);
        assert_eq!(
            rows.iter().map(|r| r.relevant).collect::<Vec<_>>(),
            vec![true, false]
        );
    }
}
