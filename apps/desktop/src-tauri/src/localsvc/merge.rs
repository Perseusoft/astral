//! Joins listening sockets and Docker containers into one list. Pure.
//!
//! A container's published port `P` joins the listening socket on `P` into one
//! row (the socket is then `docker-proxy` or the Docker backend, and the
//! container is the interesting half). A published port with no socket of ours
//! still gets a row: on Linux Docker's proxy runs as root and its socket is not
//! ours to list.

use std::net::IpAddr;

use astral_mcp::services::{ContainerInfo, LocalService};

/// The URL Open and Copy URL use. `localhost` only when the service is
/// reachable through it either way (it listens on `::1` as well, or on a
/// wildcard): a browser may resolve `localhost` to `::1` first, and a service
/// that only listens on `127.0.0.1` is then reached on the address it binds.
fn url_for(addrs: &[String], port: u16) -> String {
    let is = |a: &String, f: fn(&IpAddr) -> bool| a.trim_matches(|c| c == '[' || c == ']').parse::<IpAddr>().is_ok_and(|ip| f(&ip));
    let v6_only = !addrs.is_empty() && addrs.iter().all(|a| is(a, |ip| ip.is_ipv6() && ip.is_loopback()));
    let wildcard = addrs.iter().any(|a| a == "*" || is(a, IpAddr::is_unspecified));
    let has_v6_loopback = addrs.iter().any(|a| is(a, |ip| ip.is_ipv6() && ip.is_loopback()));
    if v6_only {
        format!("http://[::1]:{port}/")
    } else if wildcard || has_v6_loopback {
        format!("http://localhost:{port}/")
    } else {
        format!("http://127.0.0.1:{port}/")
    }
}

/// True for a bind address a local client reaches (loopback or wildcard);
/// Docker reports an empty `IP` for a port it did not publish on the host.
fn reachable(ip: &str) -> bool {
    ip.parse::<IpAddr>().is_ok_and(|ip| ip.is_loopback() || ip.is_unspecified())
}

/// Merges `rows` (one per listening port) with `containers`.
///
/// Running containers without a published port are listed only with
/// `include_all`; stopped ones only when `include_stopped` asked Docker for them.
#[must_use]
pub fn merge(
    mut rows: Vec<LocalService>,
    containers: Vec<ContainerInfo>,
    include_all: bool,
    include_stopped: bool,
) -> Vec<LocalService> {
    for c in containers {
        let running = c.state == "running";
        if !running && !include_stopped {
            continue;
        }
        let mut ports: Vec<(u16, String)> = Vec::new();
        if running {
            for p in &c.ports {
                if let Some(public) = p.public {
                    if reachable(&p.ip) && !ports.iter().any(|(q, _)| *q == public) {
                        ports.push((public, p.ip.clone()));
                    }
                }
            }
        }
        if ports.is_empty() {
            if running && !include_all {
                continue;
            }
            rows.push(LocalService {
                key: format!("c:{}", c.id12),
                container: Some(c),
                ..LocalService::default()
            });
            continue;
        }
        for (port, ip) in ports {
            let key = format!("p:{port}");
            if let Some(row) = rows.iter_mut().find(|r| r.key == key) {
                if row.container.is_none() {
                    row.container = Some(c.clone());
                }
                continue;
            }
            let addrs = vec![ip];
            rows.push(LocalService {
                key,
                port: Some(port),
                url: None,
                container: Some(c.clone()),
                addrs,
                ..LocalService::default()
            });
        }
    }
    for r in &mut rows {
        if let (Some(port), None) = (r.port, &r.url) {
            r.url = Some(url_for(&r.addrs, port));
        }
    }
    rows.sort_by(|a, b| (a.port.is_none(), a.port, &a.key).cmp(&(b.port.is_none(), b.port, &b.key)));
    rows
}

#[cfg(test)]
mod tests {
    use super::*;
    use astral_mcp::services::{ContainerPort, ProcessInfo};

    fn sock(port: u16, name: &str) -> LocalService {
        LocalService {
            key: format!("p:{port}"),
            port: Some(port),
            addrs: vec!["127.0.0.1".into()],
            process: Some(ProcessInfo { pid: 1, name: name.into(), ..ProcessInfo::default() }),
            ..LocalService::default()
        }
    }

    fn ctr(id: &str, state: &str, public: Option<u16>) -> ContainerInfo {
        ContainerInfo {
            id12: id.into(),
            name: format!("n-{id}"),
            state: state.into(),
            ports: vec![ContainerPort { public, private: 5432, proto: "tcp".into(), ip: if public.is_some() { "0.0.0.0".into() } else { String::new() } }],
            ..ContainerInfo::default()
        }
    }

    #[test]
    fn the_open_url_uses_localhost_only_when_it_is_reachable_that_way() {
        let a = |v: &[&str]| v.iter().map(|s| (*s).to_owned()).collect::<Vec<_>>();
        assert_eq!(url_for(&a(&["127.0.0.1"]), 80), "http://127.0.0.1:80/");
        assert_eq!(url_for(&a(&["::1"]), 80), "http://[::1]:80/");
        assert_eq!(url_for(&a(&["127.0.0.1", "::1"]), 80), "http://localhost:80/");
        assert_eq!(url_for(&a(&["*"]), 80), "http://localhost:80/");
        assert_eq!(url_for(&a(&["0.0.0.0"]), 80), "http://localhost:80/");
        assert_eq!(url_for(&a(&["::"]), 80), "http://localhost:80/");
        assert_eq!(url_for(&[], 80), "http://127.0.0.1:80/");
    }

    #[test]
    fn container_joins_the_socket_on_its_port() {
        let out = merge(vec![sock(5433, "com.docker.backend"), sock(3000, "node")], vec![ctr("aaa", "running", Some(5433))], false, false);
        assert_eq!(out.len(), 2);
        assert_eq!(out[0].port, Some(3000));
        assert_eq!(out[1].port, Some(5433));
        assert!(out[1].process.is_some() && out[1].container.is_some());
        assert_eq!(out[1].url.as_deref(), Some("http://127.0.0.1:5433/"), "the socket is bound to IPv4 loopback only");
    }

    #[test]
    fn published_port_without_a_socket_still_gets_a_row() {
        let out = merge(vec![], vec![ctr("aaa", "running", Some(8080))], false, false);
        assert_eq!(out.len(), 1);
        assert!(out[0].process.is_none() && out[0].container.is_some());
    }

    #[test]
    fn containers_without_ports_need_include_all() {
        let c = || vec![ctr("bbb", "running", None)];
        assert!(merge(vec![], c(), false, false).is_empty());
        let out = merge(vec![], c(), true, false);
        assert_eq!(out[0].key, "c:bbb");
        assert_eq!(out[0].port, None);
    }

    #[test]
    fn stopped_containers_only_when_asked() {
        assert!(merge(vec![], vec![ctr("ccc", "exited", None)], true, false).is_empty());
        assert_eq!(merge(vec![], vec![ctr("ccc", "exited", None)], false, true).len(), 1);
    }

    #[test]
    fn duplicate_v4_v6_ports_make_one_row_and_unlisted_ips_are_skipped() {
        let mut c = ctr("ddd", "running", Some(9000));
        c.ports.push(ContainerPort { public: Some(9000), private: 80, proto: "tcp".into(), ip: "::".into() });
        c.ports.push(ContainerPort { public: Some(9001), private: 81, proto: "tcp".into(), ip: "192.168.1.9".into() });
        let out = merge(vec![], vec![c], false, false);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].port, Some(9000));
    }

    #[test]
    fn v6_only_socket_gets_a_v6_url() {
        let mut s = sock(7000, "x");
        s.addrs = vec!["::1".into()];
        assert_eq!(merge(vec![s], vec![], false, false)[0].url.as_deref(), Some("http://[::1]:7000/"));
    }
}
