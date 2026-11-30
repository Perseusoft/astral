//! `astral-mcp`: the stdio MCP bridge to a running Astral.
//!
//! ```text
//! claude mcp add astral -- /path/to/astral-mcp
//! ```
//!
//! `astral-mcp setup --client <name>` writes that config for you (see
//! `setup/`). Options: `--dir <path>` (or `ASTRAL_DEV_DIR`) to point at a non-default
//! socket directory; `--version`; `--help`. Everything else happens in Astral.

use astral_mcp::bridge;
use astral_mcp::transport::DevPaths;

const HELP: &str = "astral-mcp — connect an MCP client (Claude Code, …) to the running Astral browser.\n\n\
Usage: astral-mcp [--dir <socket dir>]\n       astral-mcp setup --client <name> [--project [DIR] | --global] [--print] [--dry-run] [--instructions]\n       astral-mcp tools --json\n\n\
With Settings → Developer → MCP enabled once, astral-mcp opens Astral by itself when a tool is called. Example:\n  \
claude mcp add astral -- astral-mcp\n";

#[tokio::main(flavor = "current_thread")]
async fn main() -> std::process::ExitCode {
    let argv: Vec<String> = std::env::args().skip(1).collect();
    if argv.first().map(String::as_str) == Some("setup") {
        return astral_mcp::setup::main(&argv[1..]);
    }
    if argv.first().map(String::as_str) == Some("tools") {
        if argv.get(1).map(String::as_str) == Some("--json") && argv.len() == 2 {
            print!("{}", astral_mcp::tools_export::render_string());
            return std::process::ExitCode::SUCCESS;
        }
        eprintln!("usage: astral-mcp tools --json");
        return std::process::ExitCode::from(2);
    }
    let mut args = argv.into_iter();
    let mut dir: Option<String> = None;
    let mut explicit_dir = false;
    while let Some(a) = args.next() {
        match a.as_str() {
            "--help" | "-h" => {
                print!("{HELP}");
                return std::process::ExitCode::SUCCESS;
            }
            "--version" | "-V" => {
                println!("astral-mcp {}", env!("CARGO_PKG_VERSION"));
                return std::process::ExitCode::SUCCESS;
            }
            "--dir" => {
                dir = args.next();
                explicit_dir = dir.is_some();
            }
            other => {
                eprintln!("astral-mcp: unknown argument {other}\n\n{HELP}");
                return std::process::ExitCode::from(2);
            }
        }
    }
    explicit_dir |= std::env::var_os("ASTRAL_DEV_DIR").is_some_and(|d| !d.is_empty());
    let paths = match dir {
        Some(d) => DevPaths::in_dir(d),
        None => match DevPaths::default_location() {
            Some(p) => p,
            None => {
                eprintln!("astral-mcp: cannot find the user's data directory");
                return std::process::ExitCode::from(1);
            }
        },
    };
    // The bridge's own log lives next to the app's (`<data dir>/astral`); with an
    // explicit `--dir` or `ASTRAL_DEV_DIR` (tests, a second Astral) it lives there.
    let log_dir = if explicit_dir { Some(paths.dir.clone()) } else { dirs::data_dir().map(|d| d.join("astral")) };
    if let Some(dir) = &log_dir {
        let _ = astral_mcp::bridge_log::init(dir);
    }
    astral_mcp::bridge_log::log("INFO", &format!("start: astral-mcp {} socket={}", env!("CARGO_PKG_VERSION"), paths.socket.display()));
    install_exit_logging();
    match bridge::run(&paths, tokio::io::stdin(), tokio::io::stdout()).await {
        Ok(()) => {
            astral_mcp::bridge_log::log("INFO", "exit: clean (code 0)");
            std::process::ExitCode::SUCCESS
        }
        Err(e) => {
            astral_mcp::bridge_log::log("ERROR", &format!("exit: {e} (code 1)"));
            eprintln!("astral-mcp: {e}");
            std::process::ExitCode::from(1)
        }
    }
}

/// Log a panic and the signals that end the process, so an exit has a reason in
/// `astral-mcp.log`; none of it touches stdout (the MCP channel). A SIGKILL
/// cannot be logged: its trace is the log stopping after "connected" with no
/// "exit" line, and Astral's own log noting that the session ended without
/// goodbye.
fn install_exit_logging() {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        astral_mcp::bridge_log::log("ERROR", &format!("panic: {info}"));
        previous(info);
    }));
    #[cfg(unix)]
    {
        use tokio::signal::unix::{signal, SignalKind};
        for (kind, name, code) in [(SignalKind::terminate(), "SIGTERM", 143), (SignalKind::hangup(), "SIGHUP", 129), (SignalKind::interrupt(), "SIGINT", 130)] {
            if let Ok(mut s) = signal(kind) {
                tokio::spawn(async move {
                    s.recv().await;
                    astral_mcp::bridge_log::log("WARN", &format!("exit: received {name} (code {code})"));
                    std::process::exit(code);
                });
            }
        }
    }
}
