//! The `astral-test` binary: parse, dispatch, exit with the documented code
//! (0 pass, 1 test failure, 2 usage/config, 3 engine).

use std::process::ExitCode;

use astral_test::cli::{self, Cli, Command};
use astral_test::{doctor, list, run, Exit, Fatal};
use clap::Parser as _;

fn main() -> ExitCode {
    let raw: Vec<String> = std::env::args().collect();
    let cli = match Cli::try_parse_from(&raw) {
        Ok(c) => c,
        Err(e) => {
            let code = e.exit_code();
            if code != 0 && cli::wants_json(&raw) {
                // An agent asked for JSON: the usage error is a run_end too.
                let f = Fatal::usage(e.render().to_string().lines().next().unwrap_or("invalid arguments").trim_start_matches("error: ").to_owned());
                let emitter = astral_test::report::Emitter::new(vec![Box::new(astral_test::report::json::Ndjson::new(Box::new(std::io::stdout())))]);
                run::emit_fatal(&emitter, &f, std::time::Instant::now(), astral_test::events::Totals::default(), None);
                let _ = e.print();
                return ExitCode::from(Exit::Usage.code());
            }
            let _ = e.print();
            return ExitCode::from(if code == 0 { 0 } else { Exit::Usage.code() });
        }
    };
    let rt = match tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build() {
        Ok(rt) => rt,
        Err(e) => {
            eprintln!("astral-test: could not start the async runtime: {e}");
            return ExitCode::from(Exit::Engine.code());
        }
    };
    let exit = match cli.command {
        Command::Run(args) => rt.block_on(run::run(args)),
        Command::List(args) => list::list(&args).unwrap_or_else(|f| {
            eprintln!("astral-test: {}", f.message);
            if let Some(h) = &f.hint {
                eprintln!("hint: {h}");
            }
            f.exit
        }),
        Command::Doctor(args) => rt.block_on(doctor::doctor(&args)),
    };
    // Do not wait for detached tasks (the Ctrl-C listener, socket readers).
    rt.shutdown_timeout(std::time::Duration::from_millis(200));
    ExitCode::from(exit.code())
}
