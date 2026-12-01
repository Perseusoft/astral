//! `astrald [--dir <dev dir>] [--idle-secs <n>]`: Astral's background service.
//! Started by the OS supervisor the app installs; see the crate docs.

use std::process::ExitCode;
use std::time::Duration;

use astral_mcp::daemon::{self, StartDecision};
use astral_mcp::transport::DevPaths;
use astrald::service::{self, Exit};

const HELP: &str = "astrald — Astral's background service: runs saved tests and collections for paired agents while Astral is closed.\n\n\
Usage: astrald [--dir <dev dir>] [--idle-secs <n>]\n\n\
Astral installs it (Settings → Developer → Keep agents available in the background); you do not start it yourself.\n\
--idle-secs 0 never exits for lack of work (the default is 300 seconds).\n";

fn main() -> ExitCode {
    let mut args = std::env::args().skip(1);
    let mut dir: Option<String> = None;
    // Every OS: an idle service holds no file open (on Windows a running
    // astrald.exe cannot be replaced by an update). The supervisor's socket
    // (macOS, Linux) or the bridge's `schtasks /Run` (Windows) starts it again.
    let mut idle = Some(daemon::IDLE_EXIT);
    while let Some(a) = args.next() {
        match a.as_str() {
            "--help" | "-h" => {
                print!("{HELP}");
                return ExitCode::SUCCESS;
            }
            "--version" | "-V" => {
                println!("astrald {}", env!("CARGO_PKG_VERSION"));
                return ExitCode::SUCCESS;
            }
            "--dir" => dir = args.next(),
            "--idle-secs" => match args.next().and_then(|n| n.parse::<u64>().ok()) {
                Some(0) => idle = None,
                Some(n) => idle = Some(Duration::from_secs(n)),
                None => {
                    eprintln!("astrald: --idle-secs needs a number");
                    return ExitCode::from(2);
                }
            },
            other => {
                eprintln!("astrald: unknown argument {other}\n\n{HELP}");
                return ExitCode::from(2);
            }
        }
    }
    let dev = match dir {
        Some(d) => DevPaths::in_dir(d),
        None => match DevPaths::default_location() {
            Some(p) => p,
            None => {
                eprintln!("astrald: cannot find the user's data directory");
                return ExitCode::from(1);
            }
        },
    };
    let rt = match tokio::runtime::Builder::new_current_thread().enable_all().build() {
        Ok(rt) => rt,
        Err(e) => {
            daemon::write_last_error(&dev.dir, &format!("could not start the runtime: {e}"));
            return ExitCode::from(1);
        }
    };
    rt.block_on(serve(dev, idle))
}

fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
}

async fn serve(dev: DevPaths, idle: Option<Duration>) -> ExitCode {
    // Crash accounting first: a previous process that never exited cleanly is a crash.
    let prev = daemon::read_state(&dev.dir);
    let crashed = prev.as_ref().is_some_and(|s| s.running);
    let state = match daemon::account_start(prev, now_ms(), std::process::id(), env!("CARGO_PKG_VERSION")) {
        StartDecision::Run(s) => s,
        StartDecision::GiveUp(s) => {
            let _ = daemon::write_state(&dev.dir, &s);
            eprintln!("astrald: stopped after repeated crashes; Restart it in Astral → Settings → Developer");
            // Started for a waiting connection: refuse it (and any other) now.
            if let Ok((listener, _)) = astrald::activation::listener(&daemon::daemon_paths(&dev)) {
                service::refuse_pending(listener, "the background service stopped after repeated crashes").await;
            }
            // Code 0: launchd's KeepAlive {SuccessfulExit: false} stops relaunching.
            return ExitCode::SUCCESS;
        }
    };
    let _ = daemon::write_state(&dev.dir, &state);
    // Only after a crash: end the browsers the previous process left running.
    // After a clean exit there are none of ours; the list is just dropped.
    if crashed {
        let reaped = astrald::reap::reap(&dev.dir);
        if !reaped.is_empty() {
            eprintln!("astrald: ended {} browser(s) left by a crashed run", reaped.len());
        }
    } else {
        astrald::reap::discard(&dev.dir);
    }
    let dir = dev.dir.clone();
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        daemon::write_last_error(&dir, &format!("panic: {info}"));
        previous(info);
    }));

    let me = daemon::daemon_paths(&dev);
    let (listener, _source) = match astrald::activation::listener(&me) {
        Ok(l) => l,
        Err(e) => {
            daemon::write_last_error(&dev.dir, &e);
            eprintln!("astrald: {e}");
            return ExitCode::from(1);
        }
    };
    let audit = dirs::data_dir().map(|d| astral_mcp::audit::AuditLog::new(d.join("astral").join("devmcp-audit.log")));
    let token_paths = dev.clone();
    let accept = service::run(listener, idle, move |s| service::handle(s, token_paths.clone(), audit.clone()));
    let exit = tokio::select! {
        e = accept => e,
        () = terminated() => Exit::Idle,
    };
    match exit {
        Exit::Idle => {
            let _ = daemon::write_state(&dev.dir, &daemon::clean_exit(state));
            ExitCode::SUCCESS
        }
        Exit::Failed(e) => {
            daemon::write_last_error(&dev.dir, &e);
            eprintln!("astrald: {e}");
            ExitCode::from(1)
        }
    }
}

/// SIGTERM / SIGINT (launchctl bootout, systemctl stop): a clean exit.
async fn terminated() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{signal, SignalKind};
        let (Ok(mut t), Ok(mut i)) = (signal(SignalKind::terminate()), signal(SignalKind::interrupt())) else {
            return std::future::pending().await;
        };
        tokio::select! {
            _ = t.recv() => {}
            _ = i.recv() => {}
        }
    }
    #[cfg(not(unix))]
    {
        let _ = tokio::signal::ctrl_c().await;
    }
}
