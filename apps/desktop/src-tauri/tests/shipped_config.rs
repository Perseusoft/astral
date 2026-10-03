//! What `tauri.conf.json` and `capabilities/default.json` must say for the app
//! to be able to talk to itself.
//!
//! ## Why this file exists
//!
//! `CSP.md` used to open its verification section with "cargo test cannot
//! exercise any of this — the policy is enforced by the webview at runtime".
//! That is true of whether a *page* loads, and it is how v0.1.4 shipped a CSP
//! that refused Astral's own IPC: `connect-src` named no `ipc:` origin, so
//! `plugin:event|listen` was blocked, the frontend never subscribed to
//! `agent:action_result`, and every data turn fetched real items and drew
//! nothing. The chat still answered — the reply is composed in Rust from the
//! same items — so the only visible symptom was an empty canvas beside a
//! confident paragraph, which no test, type-check or dev run would catch.
//!
//! What a test *can* do is read the two files that ship and assert the handful
//! of strings Tauri requires to be in them. That is not a substitute for opening
//! a production build, and `CSP.md` still says so; it is the part that can be
//! mechanical, for the class of mistake that is invisible everywhere else.
//!
//! These tests read the JSON from disk on purpose, rather than through
//! `tauri::Config`. The files are the artifact; a parse through a typed struct
//! would assert what Rust believes about a value that a human edits as text.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

fn src_tauri() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).to_path_buf()
}

fn read_json(name: &str) -> serde_json::Value {
    let path = src_tauri().join(name);
    let text = std::fs::read_to_string(&path)
        .unwrap_or_else(|e| panic!("{} must be readable: {e}", path.display()));
    serde_json::from_str(&text)
        .unwrap_or_else(|e| panic!("{} must be valid JSON: {e}", path.display()))
}

/// The sources listed for one directive of a CSP string.
///
/// Parsed rather than substring-matched so that `ipc:` appearing inside, say,
/// `img-src` cannot satisfy an assertion about `connect-src`. Which directive a
/// source is under is the entire question here.
fn directive(csp: &str, name: &str) -> BTreeSet<String> {
    csp.split(';')
        .map(str::trim)
        .find_map(|part| {
            let mut words = part.split_whitespace();
            (words.next() == Some(name)).then(|| words.map(str::to_owned).collect())
        })
        .unwrap_or_else(|| panic!("the CSP declares no `{name}` directive:\n{csp}"))
}

/// The origins Tauri's own IPC uses, and where the list comes from.
///
/// Tauri 2 builds the IPC URL in the init script it injects —
/// `tauri-2.x/scripts/core.js`, `convertFileSrc`:
///
/// ```js
/// return osName === 'windows' || osName === 'android'
///   ? `${protocolScheme}://${protocol}.localhost/${path}`
///   : `${protocol}://localhost/${path}`
/// ```
///
/// So macOS, Linux and iOS fetch `ipc://localhost/<command>` while Windows and
/// Android fetch `http://ipc.localhost/<command>` (`protocolScheme` is `http`
/// unless `useHttpsScheme` is set, and it is not set — `tauri-utils`
/// `WindowConfig::default` has `use_https_scheme: false`). The same pair is what
/// `tauri-utils`' own `HeaderConfig` documentation shows a configured policy
/// carrying: `connect-src ipc: http://ipc.localhost`.
///
/// Nothing in Tauri adds these for us. `tauri::manager::set_csp` rewrites only
/// `script-src` and `style-src`, to insert nonces and asset hashes; a configured
/// `connect-src` is passed through exactly as written.
///
/// We ship macOS, Windows and Linux bundles from one config, so both have to be
/// present whatever the developer's own platform is. A fix verified only on a
/// Mac would leave Windows broken in precisely the same silent way.
const REQUIRED_IPC_SOURCES: &[&str] = &["ipc:", "http://ipc.localhost"];

/// **The bug this closes.** Without these the webview refuses
/// `ipc://localhost/plugin%3Aevent%7Clisten`, so no `listen()` call ever
/// registers and every Rust-emitted event is delivered to nobody.
#[test]
fn both_policies_allow_tauris_own_ipc() {
    let config = read_json("tauri.conf.json");
    let security = &config["app"]["security"];

    for key in ["csp", "devCsp"] {
        let csp = security[key]
            .as_str()
            .unwrap_or_else(|| panic!("app.security.{key} must be a string"));
        let connect = directive(csp, "connect-src");

        for source in REQUIRED_IPC_SOURCES {
            assert!(
                connect.contains(*source),
                "app.security.{key} must list `{source}` in connect-src, or the webview \
                 refuses Tauri's IPC and no `listen()` ever registers. \
                 connect-src is currently: {connect:?}"
            );
        }
    }
}

/// `devCsp` replaces `csp` wholesale under `tauri dev`, which means a production
/// origin missing from it is a feature that is broken only in development, and a
/// development origin present in production is an allowance nobody chose.
///
/// Asserted one way only: `devCsp` must be a superset for `connect-src`. The
/// reverse is false by design — `http://localhost:*` belongs in dev alone.
#[test]
fn the_dev_policy_permits_everything_production_does() {
    let config = read_json("tauri.conf.json");
    let security = &config["app"]["security"];
    let prod = directive(security["csp"].as_str().expect("csp"), "connect-src");
    let dev = directive(security["devCsp"].as_str().expect("devCsp"), "connect-src");

    let missing: Vec<&String> = prod.difference(&dev).collect();
    assert!(
        missing.is_empty(),
        "devCsp's connect-src is missing {missing:?}, which production allows — so this is \
         a feature that works in the shipped app and not on the developer's machine, which \
         is the one direction nobody notices"
    );
}

/// The topbar is dragged by `data-tauri-drag-region` (`Topbar.tsx:157,322`),
/// which makes the webview invoke `plugin:window|start_dragging`. That command
/// is **not** in `core:window:default` — that set is the read-only window
/// queries plus `internal-toggle-maximize` — so without an explicit grant the
/// ACL refuses it and the window cannot be moved by its title bar.
#[test]
fn the_window_may_be_dragged_by_its_title_bar() {
    let capability = read_json("capabilities/default.json");
    let permissions: Vec<&str> = capability["permissions"]
        .as_array()
        .expect("permissions must be an array")
        .iter()
        .filter_map(serde_json::Value::as_str)
        .collect();

    assert!(
        permissions.contains(&"core:window:allow-start-dragging"),
        "capabilities/default.json must grant `core:window:allow-start-dragging`: the \
         topbar carries `data-tauri-drag-region`, and `core:default` does not cover it"
    );
}

/// Every command `build.rs` puts on the IPC surface must be granted here, and
/// every `allow-*` granted here must be a command that exists.
///
/// The capability file already said the two "must stay in step"; nothing checked
/// it. A command in `build.rs` and not here is dead on arrival — the frontend
/// calls it and the ACL refuses, which is exactly the shape of the
/// `start_dragging` failure. One granted here and absent there is a permission
/// for nothing, which is how a removed command's grant outlives it.
#[test]
fn the_capability_and_the_command_allowlist_agree() {
    let build_rs = std::fs::read_to_string(src_tauri().join("build.rs")).expect("build.rs");
    let commands_block = build_rs
        .split_once(".commands(&[")
        .expect("build.rs must declare the command allowlist")
        .1
        .split_once("])")
        .expect("the allowlist must be closed")
        .0;
    let declared: BTreeSet<String> = commands_block
        .split(',')
        .filter_map(|line| {
            let name = line.trim().trim_matches('"').trim();
            (!name.is_empty() && !name.starts_with("//")).then(|| name.replace('_', "-"))
        })
        .collect();

    let capability = read_json("capabilities/default.json");
    let granted: BTreeSet<String> = capability["permissions"]
        .as_array()
        .expect("permissions")
        .iter()
        .filter_map(serde_json::Value::as_str)
        // Only this app's own commands. `core:*` and `opener:*` are plugin
        // permission sets and have no entry in `build.rs` by design.
        .filter_map(|p| p.strip_prefix("allow-").map(str::to_owned))
        .collect();

    let ungranted: Vec<&String> = declared.difference(&granted).collect();
    assert!(
        ungranted.is_empty(),
        "build.rs exposes {ungranted:?} with no `allow-` grant in \
         capabilities/default.json — the frontend would call them and the ACL would refuse"
    );

    let orphaned: Vec<&String> = granted.difference(&declared).collect();
    assert!(
        orphaned.is_empty(),
        "capabilities/default.json grants {orphaned:?}, which build.rs does not declare \
         as a command — a permission for something that is not on the IPC surface"
    );
}
