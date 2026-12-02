//! The accept loop: who may connect, how many at once, and when to exit.
//!
//! No polling. While a connection is open nothing is armed; when the last one
//! ends a single timer is armed for the idle limit, and any new connection
//! disarms it. When it fires the loop returns [`Exit::Idle`] and the process
//! exits with code 0: the supervisor's socket starts it again on demand.

use std::future::Future;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

use astral_mcp::transport::{self, Accepted, DevPaths, Listener, Stream};
use tokio::sync::Notify;

/// At most this many agents at once (each run may start a browser).
pub const MAX_CONNECTIONS: usize = 4;

/// Why the loop ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Exit {
    /// No connection for the idle limit.
    Idle,
    /// The listener failed for good.
    Failed(String),
}

/// Serve connections on `listener` until idle for `idle` (`None`: never).
/// `serve` handles one connection whose peer runs as our user.
pub async fn run<F, Fut>(mut listener: Listener, idle: Option<Duration>, serve: F) -> Exit
where
    F: Fn(Stream) -> Fut,
    Fut: Future<Output = ()> + Send + 'static,
{
    let active = Arc::new(AtomicUsize::new(0));
    let ended = Arc::new(Notify::new());
    let mut failures = 0u32;
    loop {
        let deadline = (active.load(Ordering::SeqCst) == 0).then_some(idle).flatten().map(|d| tokio::time::Instant::now() + d);
        let stream = tokio::select! {
            r = transport::accept(&mut listener) => match r {
                Ok(Accepted::Peer(s)) => { failures = 0; s }
                Ok(Accepted::Refused(_)) => continue,
                Err(e) => {
                    failures += 1;
                    if failures > 50 {
                        return Exit::Failed(format!("accepting connections failed: {e}"));
                    }
                    tokio::time::sleep(Duration::from_millis(100)).await;
                    continue;
                }
            },
            // A connection ended: re-evaluate whether to arm the idle timer.
            () = ended.notified() => continue,
            () = until(deadline) => return Exit::Idle,
        };
        if active.load(Ordering::SeqCst) >= MAX_CONNECTIONS {
            drop(stream);
            continue;
        }
        active.fetch_add(1, Ordering::SeqCst);
        let (a, n) = (Arc::clone(&active), Arc::clone(&ended));
        let fut = serve(stream);
        tokio::spawn(async move {
            fut.await;
            a.fetch_sub(1, Ordering::SeqCst);
            n.notify_one();
        });
    }
}

async fn until(at: Option<tokio::time::Instant>) {
    match at {
        Some(at) => tokio::time::sleep_until(at).await,
        None => std::future::pending().await,
    }
}

/// Answer every connection already waiting with a refusal, then return: a
/// service that gave up (too many crashes) must not leave a connection in the
/// supervisor's socket, which would make launchd start it again and again, and
/// the bridge then opens Astral at once instead of waiting out its timeout.
pub async fn refuse_pending(mut listener: Listener, why: &str) -> usize {
    let mut line = serde_json::json!({ "ok": false, "error": why }).to_string().into_bytes();
    line.push(b'\n');
    let mut n = 0;
    loop {
        match tokio::time::timeout(Duration::from_millis(300), transport::accept(&mut listener)).await {
            Ok(Ok(Accepted::Peer(mut s))) => {
                let _ = tokio::time::timeout(Duration::from_secs(1), tokio::io::AsyncWriteExt::write_all(&mut s, &line)).await;
                n += 1;
            }
            Ok(Ok(Accepted::Refused(_))) => {}
            Ok(Err(_)) | Err(_) => return n,
        }
    }
}

/// The token a connection must present now: re-read for every connection, so
/// Stop (a new token and epoch) and Developer mode off (no token) apply at once.
/// Empty when there is none, which matches nothing.
#[must_use]
pub fn current_token(dev: &DevPaths) -> String {
    transport::read_token(dev).unwrap_or_default()
}

/// Authenticate one connection and serve it.
pub async fn handle(stream: Stream, dev: DevPaths, audit: Option<astral_mcp::audit::AuditLog>) {
    #[cfg(unix)]
    let (read, mut write) = stream.into_split();
    #[cfg(windows)]
    let (read, mut write) = tokio::io::split(stream);
    let settings = crate::host::app_settings();
    let expected = if settings.enabled && settings.background_service { current_token(&dev) } else { String::new() };
    let Ok((reader, _bridge_id)) = transport::accept_handshake_ident(read, &mut write, &expected).await else { return };
    // The grant this connection holds: Stop or Developer mode off ends it mid-run.
    let grant = crate::host::Grant::new(dev.clone(), expected);
    let host = Arc::new(crate::host::DaemonHost::new(settings, dev.dir.clone()).with_grant(grant));
    crate::proxy::serve(reader, write, host, audit).await;
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use astral_mcp::daemon::daemon_paths;

    fn paths() -> (tempfile::TempDir, DevPaths) {
        let tmp = tempfile::Builder::new().prefix("ad").tempdir_in("/tmp").unwrap();
        let dev = DevPaths::in_dir(tmp.path().join("dev"));
        transport::prepare_dir(&dev).unwrap();
        (tmp, daemon_paths(&dev))
    }

    #[tokio::test]
    async fn the_loop_exits_after_the_idle_limit_and_not_while_a_connection_is_open() {
        let (_tmp, p) = paths();
        let listener = transport::bind(&p).unwrap();
        let start = tokio::time::Instant::now();
        let release = Arc::new(Notify::new());
        let r2 = Arc::clone(&release);
        let socket = p.socket.clone();
        let client = tokio::spawn(async move {
            let s = tokio::net::UnixStream::connect(&socket).await.unwrap();
            r2.notified().await;
            drop(s);
        });
        let serve = |s: Stream| async move {
            // Hold the connection until the client closes it.
            let mut buf = [0u8; 1];
            let _ = tokio::io::AsyncReadExt::read(&mut { s }, &mut buf).await;
        };
        let lp = tokio::spawn(run(listener, Some(Duration::from_millis(150)), serve));
        tokio::time::sleep(Duration::from_millis(400)).await;
        assert!(!lp.is_finished(), "an open connection keeps the service up");
        release.notify_one();
        client.await.unwrap();
        let exit = tokio::time::timeout(Duration::from_secs(5), lp).await.unwrap().unwrap();
        assert_eq!(exit, Exit::Idle);
        assert!(start.elapsed() >= Duration::from_millis(550));
    }

    #[tokio::test]
    async fn a_service_that_gave_up_refuses_what_is_waiting_and_returns() {
        let (_tmp, p) = paths();
        let token = transport::load_credentials(&p).unwrap();
        let listener = transport::bind(&p).unwrap();
        // A bridge already waiting in the backlog.
        let socket = p.socket.clone();
        let waiting = tokio::spawn(async move { hello(&socket, &token).await });
        tokio::time::sleep(Duration::from_millis(50)).await;
        let n = tokio::time::timeout(Duration::from_secs(5), refuse_pending(listener, "stopped after repeated crashes")).await.unwrap();
        assert_eq!(n, 1);
        let err = waiting.await.unwrap().unwrap_err();
        assert!(err.contains("stopped after repeated crashes"), "{err}");
    }

    #[tokio::test]
    async fn with_no_limit_it_does_not_exit() {
        let (_tmp, p) = paths();
        let listener = transport::bind(&p).unwrap();
        let lp = tokio::spawn(run(listener, None, |_s: Stream| async {}));
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert!(!lp.is_finished());
        lp.abort();
    }

    async fn hello(socket: &std::path::Path, token: &str) -> Result<(), String> {
        let mut s = tokio::net::UnixStream::connect(socket).await.map_err(|e| e.to_string())?;
        transport::client_handshake(&mut s, token).await.map_err(|e| e.to_string())
    }

    /// Good token, bad token, and the token after Stop (new token and epoch).
    #[tokio::test]
    async fn only_the_current_token_gets_in() {
        let (_tmp, p) = paths();
        let token = transport::load_credentials(&p).unwrap();
        let listener = transport::bind(&p).unwrap();
        let dev = p.clone();
        let lp = tokio::spawn(run(listener, None, move |s: Stream| {
            let dev = dev.clone();
            async move {
                let (read, mut write) = s.into_split();
                let _ = transport::accept_handshake_ident(read, &mut write, &current_token(&dev)).await;
            }
        }));
        assert_eq!(hello(&p.socket, &token).await, Ok(()));
        assert!(hello(&p.socket, &"0".repeat(64)).await.unwrap_err().contains("bad token"));
        // Stop: a new token and a new epoch; the old grant is refused at once.
        let epoch = transport::read_epoch(&p);
        transport::write_credentials(&p, &transport::new_token().unwrap()).unwrap();
        assert_ne!(transport::read_epoch(&p), epoch);
        assert!(hello(&p.socket, &token).await.is_err(), "a revoked grant is refused");
        assert_eq!(hello(&p.socket, &transport::read_token(&p).unwrap()).await, Ok(()));
        // Developer mode off: no token, nothing gets in.
        transport::cleanup(&DevPaths::in_dir(&p.dir));
        assert!(hello(&p.socket, &token).await.is_err());
        lp.abort();
    }
}
