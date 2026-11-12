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
Astral must be running with Settings → Developer → MCP enabled. Example:\n  \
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
            "--dir" => dir = args.next(),
            other => {
                eprintln!("astral-mcp: unknown argument {other}\n\n{HELP}");
                return std::process::ExitCode::from(2);
            }
        }
    }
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
    match bridge::run(&paths, tokio::io::stdin(), tokio::io::stdout()).await {
        Ok(()) => std::process::ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("astral-mcp: {e}");
            std::process::ExitCode::from(1)
        }
    }
}
