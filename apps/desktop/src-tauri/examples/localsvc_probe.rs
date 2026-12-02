//! By-hand check of `localsvc` (#172): prints a scan of this machine as JSON.
//!
//! ```text
//! node tools/devlab/server.mjs --port 4561 &
//! node tools/devlab/server.mjs --port 4562 &
//! cargo run -p astral-desktop --example localsvc_probe
//! ```
//!
//! Read-only: lists sockets of the current user, asks the Docker socket (if
//! one exists) for the container list, and sends one `GET /` to each local
//! port. It reads no settings and writes nothing, so it needs no temporary
//! `HOME`. Pass `--all` to include containers without published ports and
//! stopped ones.

use astral_desktop::localsvc;
use astral_mcp::services::ScanOptions;

#[tokio::main]
async fn main() {
    let all = std::env::args().any(|a| a == "--all");
    let snap = localsvc::scan(ScanOptions {
        probe: true,
        include_stopped: all,
        include_all: all,
        exclude_self: true,
    })
    .await;
    match serde_json::to_string_pretty(&snap) {
        Ok(s) => println!("{s}"),
        Err(e) => {
            eprintln!("cannot serialize the snapshot: {e}");
            std::process::exit(1);
        }
    }
}
