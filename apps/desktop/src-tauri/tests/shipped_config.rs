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

/// Astral's own site is fetched by the webview itself (`fetchAstralHome`), so
/// its origin must be in `connect-src` of both policies, or the first-run page
/// is blocked by the CSP. Keep in step with `ASTRAL_SITE_ORIGIN`
/// (`apps/desktop/src/lib/astral-site.ts`) and `ASTRAL_LANDING_URL`
/// (`src/agent_runtime/mind.rs`).
#[test]
fn both_policies_allow_astrals_own_site() {
    let config = read_json("tauri.conf.json");
    let security = &config["app"]["security"];

    for key in ["csp", "devCsp"] {
        let csp = security[key]
            .as_str()
            .unwrap_or_else(|| panic!("app.security.{key} must be a string"));
        let connect = directive(csp, "connect-src");
        assert!(
            connect.contains("https://astrallab.dev")
                && connect.contains("https://downloads.astrallab.dev"),
            "app.security.{key} must list `https://astrallab.dev` and \
             `https://downloads.astrallab.dev` in connect-src, or the first-run page and the \
             release manifest cannot load. connect-src is currently: {connect:?}"
        );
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

/// The names of every directive in a policy, in order.
fn directive_names(csp: &str) -> Vec<String> {
    csp.split(';')
        .filter_map(|part| part.split_whitespace().next().map(str::to_owned))
        .collect()
}

/// The origin the YouTube player is framed from, and why it is not YouTube.
///
/// On macOS, iOS and Linux the app's own document is `tauri://localhost`, and
/// WebKit generates no `Referer` from a document whose URL is not http(s) —
/// `SecurityPolicy::generateReferrerHeader` returns an empty string on
/// `if (!referrer.protocolIsInHTTPFamily())` before it so much as reads the
/// referrer policy. YouTube answers a referer-less embed with
/// `PLAYABILITY_ERROR_CODE_EMBEDDER_IDENTITY_MISSING_REFERRER`, which the player
/// draws as "Video player configuration error — Error 153" and plays nothing.
///
/// So `src-tauri/src/embed.rs` serves a one-page document over loopback http and
/// the player is framed from there. The port is ephemeral and cannot be pinned,
/// hence the wildcard. Remove this source and every YouTube video in the app
/// goes back to error 153 — on macOS and Linux only, which is why no Windows
/// developer and no `tauri dev` run would notice.
const EMBED_ORIGIN_SOURCE: &str = "http://127.0.0.1:*";

#[test]
fn the_player_may_be_framed_from_the_local_embed_origin() {
    let config = read_json("tauri.conf.json");
    let security = &config["app"]["security"];

    for key in ["csp", "devCsp"] {
        let csp = security[key]
            .as_str()
            .unwrap_or_else(|| panic!("app.security.{key} must be a string"));
        let frame = directive(csp, "frame-src");
        assert!(
            frame.contains(EMBED_ORIGIN_SOURCE),
            "app.security.{key} must list `{EMBED_ORIGIN_SOURCE}` in frame-src: that is              where src-tauri/src/embed.rs serves the page the YouTube player is framed              from, and without it every video shows YouTube error 153.              frame-src is currently: {frame:?}"
        );
    }
}

/// **Why neither policy may carry `upgrade-insecure-requests`.**
///
/// It rewrites `http://127.0.0.1:<port>` to `https://`, loopback included —
/// WebKit's `ResourceRequestBase::upgradeInsecureRequestIfNeeded` says so in a
/// comment ("Do not automatically upgrade localhost or IP address connections
/// unless the CSP policy requires it") and the webview was measured doing it: a
/// TLS ClientHello arrived at the plain-http embed listener and no HTTP request
/// ever did. The player then frames nothing at all, which is a worse failure
/// than the one being fixed because it is silent.
///
/// The directive was also already at odds with this policy's own `connect-src
/// http://ipc.localhost`, which it would have upgraded out of existence. It
/// defends nothing here: every other source in both policies is `'self'`,
/// `https:` or an explicit https origin.
#[test]
fn no_policy_upgrades_the_local_embed_origin_to_https() {
    let config = read_json("tauri.conf.json");
    let security = &config["app"]["security"];

    for key in ["csp", "devCsp"] {
        let csp = security[key]
            .as_str()
            .unwrap_or_else(|| panic!("app.security.{key} must be a string"));
        assert!(
            !directive_names(csp).iter().any(|d| d == "upgrade-insecure-requests"),
            "app.security.{key} carries `upgrade-insecure-requests`, which upgrades \
             {EMBED_ORIGIN_SOURCE} to https. The local embed listener speaks plain HTTP, \
             so the player's iframe would load nothing and no video would play"
        );
    }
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

/// Commands only a tab window's chrome (`capabilities/tabwin.json`) is granted.
const TABWIN_ONLY: &[&str] = &[
    "tabwin-info",
    "tabwin-set-chrome-height",
    "tabwin-nav",
    "tabwin-activate-tab",
    "tabwin-close-tab",
    "tabwin-set-shared",
];

/// The command names `build.rs` declares, in Rust spelling.
///
/// Read out of the file as text rather than from a list kept here, for the
/// reason the module note gives: the file is the artifact, and a second copy of
/// its contents in a test is a copy that drifts in exactly the direction that
/// makes the test pass while the app refuses its own commands.
fn allowlisted_commands() -> BTreeSet<String> {
    let build_rs = std::fs::read_to_string(src_tauri().join("build.rs")).expect("build.rs");
    let commands_block = build_rs
        .split_once(".commands(&[")
        .expect("build.rs must declare the command allowlist")
        .1
        .split_once("])")
        .expect("the allowlist must be closed")
        .0;

    strip_comments(commands_block)
        .split(',')
        .filter_map(|chunk| {
            let name = chunk.trim().trim_matches('"').trim();
            (!name.is_empty()).then(|| name.to_owned())
        })
        .collect()
}

/// Drop `//` lines from a block **before** anything splits it on commas.
///
/// Two bugs are avoided in this order, and the order is the point.
///
/// Splitting first and then skipping comment lines inside each chunk — which is
/// what this did — silently swallowed every command that had a comment above
/// it, because the comment and the name share a chunk. Reading the chunk's
/// first non-comment line fixed that and introduced the mirror image: a comment
/// containing a comma is itself split, and the chunk after the comma begins
/// with the tail of an English sentence. Measured, while adding the comment
/// above `video_embed_providers`: the test reported `but never` as a command
/// declared with no grant.
///
/// Stripping the comments first makes both impossible, since what is left is
/// only the list.
fn strip_comments(block: &str) -> String {
    block
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with("//"))
        .collect::<Vec<_>>()
        .join("\n")
}

/// Every command registered in the invoke handler must also be declared in
/// `build.rs`.
///
/// The third leg of a triangle whose other two sides were already checked, and
/// the one that was load-bearing. `the_capability_and_the_command_allowlist_agree`
/// compares `build.rs` with `capabilities/default.json`; nothing compared either
/// of them with `main.rs`. A command registered in `generate_handler!` and
/// missing from `build.rs` gets no permission generated, no grant in the
/// capability, and — because both of those are absent — no complaint from the
/// existing test either. It compiles, it is registered, and every call is
/// refused at runtime with "not allowed. Command not found".
///
/// That is not hypothetical: `video_embed_providers` shipped in exactly that
/// state, measured on 2026-10-13 by invoking it from a running build. The
/// frontend reads the Mini TV's entire provider table from it
/// (`src/components/video/embed-providers.ts`), so the one command that decides
/// which services can be framed was answering with an ACL refusal, and the only
/// visible symptom was the panel's own fallback error.
#[test]
fn the_invoke_handler_and_the_command_allowlist_agree() {
    let main_rs = std::fs::read_to_string(src_tauri().join("src/main.rs")).expect("main.rs");
    let handler_block = main_rs
        .split_once("tauri::generate_handler![")
        .expect("main.rs must register an invoke handler")
        .1
        .split_once("])")
        .expect("the handler must be closed")
        .0;

    let registered: BTreeSet<String> = strip_comments(handler_block)
        .split(',')
        .filter_map(|chunk| {
            // `commands::browser::browser_tab_open` and a bare `agent_send_text`
            // are both spellings in use; the command's name is the last segment.
            let name = chunk.trim().rsplit("::").next()?.trim();
            (!name.is_empty()).then(|| name.to_owned())
        })
        .collect();

    let declared = allowlisted_commands();
    let undeclared: Vec<&String> = registered.difference(&declared).collect();
    assert!(
        undeclared.is_empty(),
        "main.rs registers {undeclared:?} in the invoke handler, and build.rs does not \
         declare them — no permission is generated, so the ACL refuses every call with \
         \"not allowed. Command not found\" while everything compiles"
    );

    let unregistered: Vec<&String> = declared.difference(&registered).collect();
    assert!(
        unregistered.is_empty(),
        "build.rs declares {unregistered:?}, which main.rs does not register in the \
         invoke handler — a granted permission for a command the frontend cannot reach"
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
    let declared: BTreeSet<String> = allowlisted_commands()
        .iter()
        .map(|name| name.replace('_', "-"))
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

    // The one command that is deliberately NOT granted here: the media probe's
    // report channel, which only the remote streaming capability grants. See
    // `the_streaming_pages_can_reach_exactly_one_command`.
    let mut remote_only: BTreeSet<String> = granted_by("capabilities/streaming-media.json");
    // …and the commands only a tab window's own chrome calls (#165), which the
    // main window has no use for: see `the_tab_window_chrome_is_granted_only_its_own_commands`.
    remote_only.extend(TABWIN_ONLY.iter().map(|c| (*c).to_owned()));
    let ungranted: Vec<&String> = declared
        .difference(&granted)
        .filter(|name| !remote_only.contains(*name))
        .collect();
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

/// The Picture-in-Picture window can drive its own playback and nothing else.
///
/// Two failures this stands against, and the repository has shipped the shape
/// of both. The first is a window with no capability at all: it opens, renders,
/// and every `invoke` from it is refused by the ACL, so the feature is wired,
/// tested and dead. The second is the lazy fix for the first — adding `pip` to
/// the main window's capability — which would hand a floating video player the
/// keychain, the agent and the browser tabs.
#[test]
fn the_pip_window_is_granted_its_own_playback_and_nothing_else() {
    let capability = read_json("capabilities/pip.json");

    let windows: Vec<&str> = capability["windows"]
        .as_array()
        .expect("the pip capability must name the windows it applies to")
        .iter()
        .filter_map(serde_json::Value::as_str)
        .collect();
    assert_eq!(
        windows,
        vec!["pip"],
        "the pip capability must apply to the pip window and only to it"
    );

    let permissions: Vec<&str> = capability["permissions"]
        .as_array()
        .expect("permissions")
        .iter()
        .filter_map(serde_json::Value::as_str)
        .collect();

    // The window is borderless. Without this it cannot be moved at all, because
    // `data-tauri-drag-region` is refused and there is no title bar to grab.
    assert!(
        permissions.contains(&"core:window:allow-start-dragging"),
        "a borderless PiP window that cannot be dragged is a window nailed to the screen"
    );
    // A YouTube embed in this window needs the same loopback wrapper the main
    // window does; see src/embed.rs.
    assert!(permissions.contains(&"allow-video-embed-base"));
    // It must be able to stop playing and to close itself.
    for required in ["allow-playback-claim", "allow-playback-yielded", "allow-pip-close"] {
        assert!(permissions.contains(&required), "the PiP window needs {required}");
    }

    for forbidden in [
        "allow-secret-set",
        "allow-secret-delete",
        "allow-byok-llm-complete",
        "allow-agent-send-text",
        "allow-uadp-register-domain",
        "allow-browser-tab-open",
        "allow-update-install",
        // Opening PiP is the main window's business. A PiP window that can open
        // a PiP window is a loop with a window in it.
        "allow-pip-open",
    ] {
        assert!(
            !permissions.contains(&forbidden),
            "the PiP window must not be granted {forbidden} — it shows a video"
        );
    }
}

/// Every `allow-*` the PiP capability grants must be a real command.
#[test]
fn the_pip_capability_grants_nothing_that_does_not_exist() {
    let build_rs = std::fs::read_to_string(src_tauri().join("build.rs")).expect("build.rs");
    let declared: BTreeSet<String> = build_rs
        .split_once(".commands(&[")
        .expect("allowlist")
        .1
        .split_once("])")
        .expect("closed")
        .0
        .split(',')
        .filter_map(|chunk| {
            let name = chunk
                .lines()
                .map(str::trim)
                .find(|l| !l.is_empty() && !l.starts_with("//"))?
                .trim_matches('"')
                .trim();
            (!name.is_empty()).then(|| name.replace('_', "-"))
        })
        .collect();

    let granted: Vec<String> = read_json("capabilities/pip.json")["permissions"]
        .as_array()
        .expect("permissions")
        .iter()
        .filter_map(serde_json::Value::as_str)
        .filter_map(|p| p.strip_prefix("allow-").map(str::to_owned))
        .collect();

    let orphaned: Vec<&String> = granted.iter().filter(|g| !declared.contains(*g)).collect();
    assert!(
        orphaned.is_empty(),
        "capabilities/pip.json grants {orphaned:?}, which build.rs does not declare"
    );
}

// ─────────────────────────────────────────────────────────────────────────────
// The updater
//
// Four of these assert things that were already false in a shipped build: the
// plugin config was complete, signed in CI, and reachable by nothing. A config
// block is the one artifact where "it looks right" and "it does something" are
// completely independent, which is why they are read off disk here.
// ─────────────────────────────────────────────────────────────────────────────

/// The one manifest both the updater and the download page read.
///
/// **This is the single-manifest decision, written down where it can fail.**
/// `latest.json` serves two consumers with one document: the download page
/// reads `assets`, the updater reads `platforms`, and each ignores the other's
/// keys. The alternative — a second file for the updater — was rejected because
/// the two would describe the same release and could disagree about it silently,
/// and the failure mode of that disagreement is an update offer pointing at an
/// artifact that was never uploaded.
///
/// Keeping it honest needs exactly this: the updater must not be pointed
/// anywhere else. If someone adds `latest-updater.json` and repoints the
/// endpoint, this test fails and says why, so the two-file world cannot be
/// entered a file at a time.
const RELEASE_MANIFEST_URL: &str = "https://downloads.astrallab.dev/astral-releases/latest.json";

/// The host installed apps up to 0.2.11 have baked in as their only updater
/// endpoint (#154). It stays the second endpoint, as a fallback, until the
/// owner retires the old custom domain of the bucket. Same bucket, same paths.
const LEGACY_RELEASE_MANIFEST_URL: &str =
    "https://downloads.perseusoft.tech/astral-releases/latest.json";

fn repo_root() -> PathBuf {
    src_tauri()
        .parent()
        .and_then(Path::parent)
        .and_then(Path::parent)
        .expect("apps/desktop/src-tauri must be three levels below the repo root")
        .to_path_buf()
}

#[test]
fn the_updater_reads_the_same_manifest_the_download_page_does() {
    let config = read_json("tauri.conf.json");
    let endpoints = config["plugins"]["updater"]["endpoints"]
        .as_array()
        .expect("plugins.updater.endpoints must be an array");

    assert_eq!(
        endpoints.iter().map(|e| e.as_str()).collect::<Vec<_>>(),
        vec![Some(RELEASE_MANIFEST_URL), Some(LEGACY_RELEASE_MANIFEST_URL)],
        "the updater must try the primary host first and the legacy host second. Both serve \
         the same bucket, so they describe one release; the second is only a fallback"
    );

    // The landing keeps every download URL in one typed module; the download
    // component fetches its `DESKTOP_MANIFEST_URL`, built from `RELEASE_HOST`.
    let downloads = std::fs::read_to_string(repo_root().join("apps/landing/src/data/downloads.ts"))
        .expect("the landing downloads list must be readable");
    let manifest_url = ts_const(&downloads, "DESKTOP_MANIFEST_URL").map(|v| {
        let host = ts_const(&downloads, "RELEASE_HOST").unwrap_or_default();
        v.replace("${RELEASE_HOST}", &host)
    });
    assert_eq!(
        manifest_url.as_deref(),
        Some(RELEASE_MANIFEST_URL),
        "apps/landing/src/data/downloads.ts DESKTOP_MANIFEST_URL is no longer \
         {RELEASE_MANIFEST_URL}. One manifest serves both; if the download page moved, the \
         updater has to move with it — or the decision to split them has to be made \
         deliberately, not by drift"
    );

    let download_page = std::fs::read_to_string(
        repo_root().join("apps/landing/src/components/Download.tsx"),
    )
    .expect("the landing download component must be readable");
    assert!(
        download_page.contains("DESKTOP_MANIFEST_URL"),
        "apps/landing/src/components/Download.tsx no longer reads DESKTOP_MANIFEST_URL \
         ({RELEASE_MANIFEST_URL}); the download page and the updater must read one manifest"
    );
}

/// `scripts/ci/release-host.sh` is where the shell side keeps the two download
/// hosts (#154). Its `:-` defaults, the updater endpoints and the landing's
/// `RELEASE_HOST` are three copies of one fact; this keeps them equal.
#[test]
fn the_release_host_script_matches_the_updater_endpoints_and_the_landing() {
    const MANIFEST_PATH: &str = "/astral-releases/latest.json";
    let config = read_json("tauri.conf.json");
    let endpoints: Vec<String> = config["plugins"]["updater"]["endpoints"]
        .as_array()
        .expect("plugins.updater.endpoints must be an array")
        .iter()
        .map(|e| e.as_str().expect("an endpoint must be a string").to_string())
        .collect();
    assert_eq!(endpoints.len(), 2, "expected the primary and the legacy endpoint");
    let host_of = |endpoint: &str| {
        endpoint
            .strip_suffix(MANIFEST_PATH)
            .unwrap_or_else(|| panic!("endpoint {endpoint:?} must end in {MANIFEST_PATH}"))
            .to_string()
    };

    let script = std::fs::read_to_string(repo_root().join("scripts/ci/release-host.sh"))
        .expect("scripts/ci/release-host.sh must be readable");
    // `NAME="${NAME:-default}"`
    let default_of = |name: &str| -> String {
        let prefix = format!("{name}=\"${{{name}:-");
        let line = script
            .lines()
            .find(|l| l.starts_with(&prefix))
            .unwrap_or_else(|| panic!("release-host.sh has no `{prefix}...}}\"` default"));
        line[prefix.len()..]
            .strip_suffix("}\"")
            .unwrap_or_else(|| panic!("cannot parse the default in {line:?}"))
            .to_string()
    };
    assert_eq!(
        default_of("RELEASE_HOST"),
        host_of(&endpoints[0]),
        "release-host.sh RELEASE_HOST must be the host of plugins.updater.endpoints[0]"
    );
    assert_eq!(
        default_of("LEGACY_RELEASE_HOST"),
        host_of(&endpoints[1]),
        "release-host.sh LEGACY_RELEASE_HOST must be the host of plugins.updater.endpoints[1]"
    );

    let downloads = std::fs::read_to_string(repo_root().join("apps/landing/src/data/downloads.ts"))
        .expect("the landing downloads list must be readable");
    assert_eq!(
        ts_const(&downloads, "RELEASE_HOST").as_deref(),
        Some(host_of(&endpoints[0]).as_str()),
        "apps/landing/src/data/downloads.ts RELEASE_HOST must be the primary updater host"
    );
}

/// The value of `export const NAME = "…"` or `` = `…` `` in a TypeScript
/// source, without its quotes.
fn ts_const(source: &str, name: &str) -> Option<String> {
    let decl = format!("const {name} = ");
    let rest = &source[source.find(&decl)? + decl.len()..];
    let quote = rest.chars().next().filter(|c| matches!(c, '"' | '`' | '\''))?;
    let body = &rest[1..];
    Some(body[..body.find(quote)?].to_owned())
}

/// **The break that made the signature pointless.** CI has supplied
/// `TAURI_SIGNING_PRIVATE_KEY` since the first release, but the bundler only
/// produces the archives it signs when this is on. Without it there are no
/// `.sig` files, so `platforms` cannot be built, so the manifest has no
/// `platforms`, so the updater has nothing to parse.
#[test]
fn the_bundle_emits_updater_artifacts() {
    let config = read_json("tauri.conf.json");
    assert_eq!(
        config["bundle"]["createUpdaterArtifacts"].as_bool(),
        Some(true),
        "bundle.createUpdaterArtifacts must be true, or the build produces no updater \
         archives and no signatures and the release manifest cannot name any"
    );
}

/// `active` and `dialog` are **Tauri 1** keys. The Tauri 2 plugin's `Config`
/// (`tauri-plugin-updater/src/config.rs`) deserializes neither, and it is not
/// `deny_unknown_fields`, so both were accepted and thrown away — which is how
/// `"active": true` sat in this file next to an updater that was not installed.
///
/// `dialog` is the one that misleads: there is no built-in update prompt in
/// Tauri 2. Writing it here does not produce one, and believing it does is how
/// an app ships with no update UI at all.
#[test]
fn the_updater_config_carries_no_tauri_v1_keys() {
    let config = read_json("tauri.conf.json");
    let updater = &config["plugins"]["updater"];

    for key in ["active", "dialog"] {
        assert!(
            updater[key].is_null(),
            "plugins.updater.{key} is a Tauri 1 key. The Tauri 2 plugin ignores it in \
             silence, so writing it here states an intention that nothing carries out"
        );
    }
}

/// The compiled-in public key is the only thing between a user and arbitrary
/// code, so two things about it are worth a test: that it is a key at all, and
/// that it is the *public* half.
///
/// A secret key pasted here would still be valid base64 and would still make the
/// build succeed — and would publish the one secret in this project that can
/// forge an update every installed copy of Astral accepts.
#[test]
fn the_updater_public_key_is_a_minisign_public_key() {
    use std::fmt::Write as _;

    let config = read_json("tauri.conf.json");
    let pubkey = config["plugins"]["updater"]["pubkey"]
        .as_str()
        .expect("plugins.updater.pubkey must be a string");

    // Minimal base64 decode — this test may not take a dependency the crate
    // does not already expose, and the alphabet here is fixed.
    const ALPHABET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut bits = 0u32;
    let mut nbits = 0;
    let mut decoded = String::new();
    for byte in pubkey.bytes().filter(|b| *b != b'=') {
        let value = ALPHABET
            .iter()
            .position(|c| *c == byte)
            .unwrap_or_else(|| panic!("pubkey is not base64: unexpected byte {byte:?}"));
        bits = (bits << 6) | value as u32;
        nbits += 6;
        if nbits >= 8 {
            nbits -= 8;
            let _ = write!(decoded, "{}", ((bits >> nbits) & 0xFF) as u8 as char);
        }
    }

    assert!(
        decoded.starts_with("untrusted comment:"),
        "the decoded pubkey is not a minisign key file; it begins {:?}",
        decoded.chars().take(32).collect::<String>()
    );
    assert!(
        decoded.contains("minisign public key"),
        "the decoded pubkey does not announce itself as a minisign *public* key"
    );
    assert!(
        !decoded.contains("secret key"),
        "the private signing key appears to be committed in plugins.updater.pubkey. \
         That key can sign an update every installed copy of Astral will run. Rotate it \
         now: generate a new keypair, replace this value, and replace the \
         TAURI_SIGNING_PRIVATE_KEY secret"
    );
}

/// Nothing in the release workflow may put the signing key anywhere but an
/// `env:` mapping.
///
/// The key reaches the runner because the bundler needs it, and a runner that
/// holds it also writes a public build log. One `echo "$TAURI_SIGNING_PRIVATE_KEY"`
/// added while debugging a failing release publishes the ability to sign an
/// update that every installed copy of Astral accepts and runs — strictly worse
/// than leaking the gateway or R2 credentials, because the public key is
/// compiled into binaries already in users' hands.
///
/// So the rule is mechanical: the name may appear only as the left-hand side of
/// a `NAME: ${{ secrets.… }}` line.
#[test]
fn the_release_workflow_never_echoes_the_signing_key() {
    let workflow = std::fs::read_to_string(repo_root().join(".github/workflows/release.yml"))
        .expect(".github/workflows/release.yml must be readable");

    for (number, line) in workflow.lines().enumerate() {
        if !line.contains("TAURI_SIGNING_PRIVATE_KEY") {
            continue;
        }
        let trimmed = line.trim();
        // A `#` line is inert twice over: YAML treats it as a comment, and so
        // does bash inside a `run:` body. Naming the variable in a comment is
        // how the reason it is here gets written down, which is worth more than
        // the absolutism.
        if trimmed.starts_with('#') {
            continue;
        }
        let is_env_binding = (trimmed.starts_with("TAURI_SIGNING_PRIVATE_KEY:")
            || trimmed.starts_with("TAURI_SIGNING_PRIVATE_KEY_PASSWORD:"))
            && trimmed.contains("${{ secrets.");
        assert!(
            is_env_binding,
            ".github/workflows/release.yml line {} mentions the updater signing key \
             outside an `env:` binding:\n    {trimmed}\n\
             The key may only be handed to the bundler as `NAME: ${{{{ secrets.… }}}}`. \
             Anywhere else — a `run:` body, an `echo`, an `if:` — risks printing it into \
             a public build log.",
            number + 1
        );
    }
}

/// **The break at the centre of all of this.** `plugins.updater` was complete —
/// `endpoints`, a real minisign `pubkey`, and CI feeding the matching private
/// key to the bundler — and the plugin was never installed, so the whole block
/// was read by nothing.
///
/// There is a second reason to pin it: `UpdaterExt::updater_builder` resolves
/// the plugin's state with `self.state::<UpdaterState>()`, which **panics** when
/// the plugin is absent. `commands/update.rs` returns a `Result` for every
/// failure it can see, and this is the one it cannot — so the registration is
/// asserted instead.
#[test]
fn the_updater_plugin_is_actually_registered() {
    let main_rs = std::fs::read_to_string(src_tauri().join("src/main.rs")).expect("main.rs");
    assert!(
        main_rs.contains("tauri_plugin_updater::Builder::new().build()"),
        "main.rs must register the updater plugin. In Tauri 2 the updater *is* a plugin: \
         without this line `plugins.updater` in tauri.conf.json configures nothing, and \
         `app.updater_builder()` panics on the missing plugin state"
    );
}

/// `commands/web_session.rs` answers "is the user signed in to this service?"
/// by reading `WKWebsiteDataStore.default()`. That is only the right store while
/// every surface that signs in to a *service* is on it — default browser panels
/// (`commands/browser.rs`) and the streaming surfaces
/// (`commands/streaming_app.rs`), which are the surface the user was promised
/// would already hold the login they made in a panel.
///
/// `wry` puts a webview on a different store in exactly two cases
/// (`wry-0.57.0/src/wkwebview/mod.rs:228-247`): `incognito`, and a
/// `data_store_identifier`. Since per-panel profiles exist, both are set — but
/// in **one** file, `commands/browser_profile.rs`, and only for a panel whose
/// `profile` asked for it. Anywhere else (a streaming surface above all) they
/// would make the probe read a store the surface does not use, and the failure
/// is silent and backwards: every service would come back `has_data: false`,
/// which the rule in `web_session.rs` turns into a confident `signed_in: false`.
///
/// There is a runtime check for the same thing (`verify_knobs_and_store`
/// compares the live store against the profile and refuses a non-default tab
/// that missed), but that one only speaks on a machine someone is watching.
/// This one fails the build.
#[test]
fn the_browser_panels_use_the_default_data_store() {
    const THE_ONE_FILE: &str = "browser_profile.rs";
    let mut offenders = Vec::new();
    for entry in walk(&src_tauri().join("src")) {
        if entry.file_name().is_some_and(|n| n == THE_ONE_FILE) {
            continue;
        }
        let text = std::fs::read_to_string(&entry).unwrap_or_default();
        let code = strip_comments(&text);
        if code.contains("data_store_identifier") || code.contains(".incognito(") || code.contains(".data_directory(") {
            offenders.push(entry.display().to_string());
        }
    }
    assert!(
        offenders.is_empty(),
        "{offenders:?} put a webview on a non-default WKWebsiteDataStore. Only \
         commands/browser_profile.rs may, and only for a panel profile. \
         `browser_session_probe` reads WKWebsiteDataStore.default() and would report \
         every service as signed-out."
    );

    // …and in that file, only behind a non-default profile: the Default arm
    // must hand the builder back untouched.
    let profiles = strip_comments(
        &std::fs::read_to_string(src_tauri().join("src/commands").join(THE_ONE_FILE))
            .expect("src/commands/browser_profile.rs must be readable"),
    );
    assert!(
        profiles.contains("TabProfile::Default => Ok(builder),"),
        "browser_profile::apply must leave a default panel's builder untouched"
    );

    // A panel opened without a profile must stay a default panel.
    let browser = strip_comments(&std::fs::read_to_string(src_tauri().join("src/commands/browser.rs")).unwrap());
    assert!(
        browser.contains("let profile = profile.unwrap_or_default();"),
        "browser_tab_open must treat an omitted profile as the default store"
    );
}

/// The streaming surfaces must carry the same guarantees the browser panels
/// carry, and every one of them is invisible at runtime until a user clicks.
///
/// `the_browser_panels_use_the_default_data_store` above already covers the
/// store for every file in `src/`, including this one, which is why that is not
/// repeated here. What is left is the pair that is specific to a *window*:
///
///  * **The media knobs.** `verify_media_knobs` was measured firing on every
///    browser panel opened on 2026-10-14, reporting
///    `isElementFullscreenEnabled == false` and repairing it. A window that
///    skips the call gets a fullscreen button that does nothing, and the user
///    blames the service.
///  * **SSO in place.** Without `on_new_window`, `wry`'s `WKUIDelegate`
///    returns nil and a "Sign in with Google" popup opens *nothing at all*,
///    silently. "El logear se tiene que abrir internamente en Astral."
///
/// Asserted as text because neither can be asserted any other way without a
/// running app: there is no window to inspect in a `cargo test`.
#[test]
fn the_streaming_app_windows_keep_the_panels_guarantees() {
    let source = std::fs::read_to_string(src_tauri().join("src/commands/streaming_app.rs"))
        .expect("src/commands/streaming_app.rs must be readable");
    let code = strip_comments(&source);

    assert!(
        code.contains("verify_media_knobs"),
        "commands/streaming_app.rs no longer calls verify_media_knobs. The app window \
         would open with element fullscreen off — measured as the macOS default on \
         2026-10-14 — so the player's fullscreen button would do nothing and nothing \
         would say why"
    );
    assert!(
        code.contains("on_new_window") && code.contains("NewWindowResponse::Allow"),
        "commands/streaming_app.rs no longer allows new windows. A WKWebView whose \
         uiDelegate declines returns nil, which means a Sign-in-with-Google popup \
         opens nothing and logs nothing — the exact failure that made the browser \
         panels unable to sign in"
    );
    assert!(
        !code.contains("async fn streaming_app_open"),
        "streaming_app_open must not be async. Tauri runs async commands on the \
         runtime's worker pool, and `WebviewWindowBuilder::build` off the main thread \
         on macOS does not fail — it hangs, with no log line and a promise that never \
         settles (measured while building pip.rs; see its `pip_open` note)"
    );

    // The mirror image, and the reason the two commands' signatures differ.
    // `streaming_app_mount` builds a *child webview*, not a window:
    // `Window::add_child` posts to the event loop and `browser_tab_open` has
    // been async since it was written. Making the mount sync would run WebKit's
    // attach inline on the IPC thread for no reason and block it while that
    // happens; it is also the shape that invites someone to "fix" the asymmetry
    // by making `streaming_app_open` async, which is the hang.
    assert!(
        code.contains("pub async fn streaming_app_mount"),
        "streaming_app_mount must stay async. It attaches a child webview, which the \
         event loop does — unlike `WebviewWindowBuilder::build`, which must run on the \
         main thread. Matching `browser_tab_open`'s shape is what keeps the IPC thread \
         free, and the asymmetry with `streaming_app_open` is the documented point"
    );

    // The mount's own three. Asserted separately from the window's because they
    // are three separate builder calls on a separate builder type, and a mount
    // that silently lost one would look exactly like a mount that never had it.
    assert!(
        code.contains("verify_mount_knobs"),
        "commands/streaming_app.rs no longer verifies the mounted surface's media \
         knobs. `verify_media_knobs` fired on every surface opened on 2026-10-14 and \
         2026-10-15, reporting `isElementFullscreenEnabled == false` and repairing it \
         — without the call the player's fullscreen button does nothing"
    );
    assert!(
        code.contains("fn streaming_app_mount") && code.contains("add_child"),
        "streaming_app_mount must mount the service with `Window::add_child`. A \
         `WebviewWindowBuilder` here would be a second OS window, which is the thing \
         the user said was wrong: \"tiene que abrirse como componente de Astral, no \
         abrir una nueva ventana\""
    );
    assert!(
        code.contains("browser::remember_tab") || code.contains("remember_tab("),
        "the mounted surface must be registered in `commands/browser.rs`'s tab \
         registry. Without the entry `browser_tabs_hide_all` skips it, so going back to \
         canvas mode would leave a streaming service painted over the canvas"
    );
}

/// A mounted streaming service must not be reachable by the two `browser_tab_*`
/// commands that take a **URL from TypeScript**.
///
/// `streaming_app_mount`'s one argument is a `serviceId`, and the reason is the
/// standing rule that the frontend never supplies the URL of a surface that
/// carries the user's real cookie jar and a Safari user agent. Sharing the tab
/// registry with the browser panels is what makes one lifecycle serve both
/// surfaces — and it is also what would hand that URL back, because
/// `browser_tab_open` and `browser_tab_navigate` address their target by the
/// same derived label.
///
/// The host policy on the mounted webview would bounce an off-list page anyway
/// (it is enforced at page-load commit, so it catches a navigation whoever
/// started it), but only *after* the request has gone out with the user's
/// cookies attached. The guard is earlier. Asserted as text because there is no
/// running app in a `cargo test` to invoke against.
#[test]
fn the_url_bearing_tab_commands_refuse_a_mounted_service() {
    let browser = std::fs::read_to_string(src_tauri().join("src/commands/browser.rs"))
        .expect("src/commands/browser.rs must be readable");
    let code = strip_comments(&browser);

    assert!(
        code.contains("fn refuse_if_mounted_service"),
        "commands/browser.rs no longer has the mounted-service guard"
    );
    for command in ["browser_tab_open", "browser_tab_navigate"] {
        assert!(
            code.contains(&format!("refuse_if_mounted_service(&tab_id, \"{command}\")")),
            "{command} does not refuse a mounted streaming service's tab id. It takes a \
             URL from TypeScript and addresses its target by the same derived label the \
             mount uses, so it would be a way to point a Safari-UA webview on the \
             user's real cookie jar at any host the caller liked — which is exactly \
             what passing a serviceId instead of a URL exists to prevent"
        );
    }
}

/// Every `.rs` under a directory.
fn walk(dir: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let Ok(entries) = std::fs::read_dir(dir) else {
        return out;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            out.extend(walk(&path));
        } else if path.extension().is_some_and(|e| e == "rs") {
            out.push(path);
        }
    }
    out
}

/// The `allow-*` grants of one capability file, without the prefix.
fn granted_by(file: &str) -> BTreeSet<String> {
    read_json(file)["permissions"]
        .as_array()
        .unwrap_or_else(|| panic!("{file} must list permissions"))
        .iter()
        .filter_map(serde_json::Value::as_str)
        .map(|p| p.strip_prefix("allow-").map_or_else(|| p.to_owned(), str::to_owned))
        .collect()
}

fn strings(value: &serde_json::Value) -> Vec<String> {
    value
        .as_array()
        .map(|a| a.iter().filter_map(serde_json::Value::as_str).map(str::to_owned).collect())
        .unwrap_or_default()
}

/// The streaming pages — third-party sites Astral does not control — can reach
/// `streaming_media_report` and nothing else, from the streaming surfaces only,
/// on the services' own hosts only.
///
/// Every part of that sentence is a separate way to get it wrong. A capability
/// naming `main` in `windows` applies to every child webview of the main
/// window, including the browser panels. A second permission here hands a
/// hostile page that command. A remote URL list that drifts from the table
/// either opens the channel to a host no service owns or silently closes it
/// for a host a service moved to. And a `remote` block on any *other*
/// capability would open that capability's commands to the web.
#[test]
fn the_streaming_pages_can_reach_exactly_one_command() {
    let cap = read_json("capabilities/streaming-media.json");
    assert_eq!(
        granted_by("capabilities/streaming-media.json"),
        BTreeSet::from(["streaming-media-report".to_owned()]),
        "capabilities/streaming-media.json must grant streaming_media_report and nothing else"
    );

    let webviews = strings(&cap["webviews"]);
    let windows = strings(&cap["windows"]);
    assert_eq!(webviews, vec!["astral-tab-streaming-app-*", "astral-app-*"]);
    for label in webviews.iter().chain(&windows) {
        assert!(
            label.starts_with("astral-tab-streaming-app-") || label.starts_with("astral-app-"),
            "streaming-media.json names {label}, which is not a streaming surface"
        );
    }
    assert!(!windows.iter().any(|w| w == "main" || w == "*"), "never the main window");

    // The remote URLs are the table's own hosts, both bare and with any subdomain.
    let mut expected: Vec<String> = Vec::new();
    for app in astral_desktop::commands::streaming_app::STREAMING_APPS {
        for host in astral_desktop::commands::streaming_media::reporting_hosts(app) {
            for url in [format!("https://{host}"), format!("https://*.{host}")] {
                if !expected.contains(&url) {
                    expected.push(url);
                }
            }
        }
    }
    let urls = strings(&cap["remote"]["urls"]);
    assert_eq!(
        urls, expected,
        "capabilities/streaming-media.json's remote.urls must be exactly the services' own \
         hosts from STREAMING_APPS (minus the shared SSO hosts), bare and `*.`-prefixed"
    );
    for url in &urls {
        assert!(url.starts_with("https://"), "{url}: https only");
        for sso in astral_desktop::commands::streaming_app::SHARED_SSO_HOSTS {
            assert!(!url.ends_with(sso), "{url}: a sign-in host has nothing to report");
        }
    }

    // No other capability is reachable from the web, and the report command is
    // granted nowhere else.
    for other in ["capabilities/default.json", "capabilities/pip.json"] {
        assert!(read_json(other).get("remote").is_none(), "{other} must not name remote URLs");
        assert!(
            !granted_by(other).contains("streaming-media-report"),
            "{other} must not grant streaming_media_report — it is the remote pages' channel"
        );
    }
    let dir = src_tauri().join("capabilities");
    let files: Vec<String> = std::fs::read_dir(&dir)
        .expect("capabilities dir")
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| n.ends_with(".json"))
        .collect();
    for file in files {
        if file != "streaming-media.json" {
            assert!(
                read_json(&format!("capabilities/{file}")).get("remote").is_none(),
                "capabilities/{file} names remote URLs; only streaming-media.json may"
            );
        }
    }
}

/// The media controls are Astral's own frontend's: granted to the main window,
/// never to the remote pages or to PiP.
#[test]
fn the_media_controls_are_local_only() {
    let default = granted_by("capabilities/default.json");
    for cmd in [
        "streaming-media-current",
        "streaming-media-control",
        "streaming-media-mini-enter",
        "streaming-media-mini-exit",
        "media-local-state",
    ] {
        assert!(default.contains(cmd), "default.json must grant {cmd}");
        assert!(!granted_by("capabilities/streaming-media.json").contains(cmd));
        assert!(!granted_by("capabilities/pip.json").contains(cmd));
    }
}

/// Both streaming surfaces carry the media probe in every frame.
#[test]
fn both_streaming_surfaces_carry_the_media_probe() {
    let source = std::fs::read_to_string(src_tauri().join("src/commands/streaming_app.rs"))
        .expect("streaming_app.rs");
    let code = strip_comments(&source);
    assert_eq!(
        code.matches(".initialization_script_for_all_frames(super::streaming_media::PROBE_JS)").count(),
        2,
        "the mounted surface and the app window must both inject the media probe into all frames \
         — players live in cross-origin iframes, and a main-frame-only script cannot see them"
    );
}

/// The remote URL patterns, run through Tauri's own matcher (the one the ACL
/// uses at runtime), match the services' pages and nothing next to them.
#[test]
fn the_remote_patterns_match_what_tauri_will_see() {
    use std::str::FromStr;
    use tauri::utils::acl::RemoteUrlPattern;

    let patterns: Vec<RemoteUrlPattern> = strings(&read_json("capabilities/streaming-media.json")["remote"]["urls"])
        .iter()
        .map(|u| RemoteUrlPattern::from_str(u).unwrap_or_else(|e| panic!("{u} is not a URLPattern: {e}")))
        .collect();
    let allowed = |raw: &str| {
        let url = url::Url::parse(raw).expect("test url");
        patterns.iter().any(|p| p.test(&url))
    };
    // What the IPC request's Origin header (or the page URL) looks like.
    for ok in [
        "https://www.crunchyroll.com",
        "https://www.crunchyroll.com/watch/GY5P48XEY/episode",
        "https://crunchyroll.com/",
        "https://static.crunchyroll.com/vilos-v2/web/vilos/player.html",
        "https://www.netflix.com/watch/81234567?trackId=1",
        "https://www.youtube.com/watch?v=abc",
        "https://www.twitch.tv/somebody",
        "https://tv.apple.com/",
    ] {
        assert!(allowed(ok), "{ok} must be able to report");
    }
    for refused in [
        "http://www.crunchyroll.com/",
        "https://evilcrunchyroll.com/",
        "https://crunchyroll.com.evil.test/",
        "https://accounts.google.com/o/oauth2",
        "https://appleid.apple.com/auth",
        "https://www.facebook.com/login",
        "https://consent.google.com/",
        "https://www.apple.com/store",
        "https://example.com/",
        "http://localhost:1420/",
        "tauri://localhost/",
    ] {
        assert!(!allowed(refused), "{refused} must not be able to report");
    }
}

/// Local app plugins: the main window — and only the main window — can reach
/// the plugin commands, and none of them can hand a pairing token back.
///
/// The token is the one thing that lets a process drive the user's apps, and
/// `Astral_Plugins.md` §4.2 puts it in the OS keychain with "no IPC command
/// returns it" as the rule. That rule is enforced by construction in
/// `crates/astral-plugins` (the token type has no `Serialize`, and the
/// broker's tests assert it never reaches an event, a summary, the state, the
/// audit log or `paired.json`). This test pins the desktop half: the command
/// module never reads the keychain or exposes a token itself, and the remote
/// and PiP capabilities grant none of the commands.
#[test]
fn the_plugin_commands_are_main_window_only_and_never_touch_the_token() {
    let default = granted_by("capabilities/default.json");
    let commands = [
        "plugins-list",
        "plugin-pair-begin",
        "plugin-pair-complete",
        "plugin-revoke",
        "plugin-state",
        "plugin-action",
        "plugin-launch",
        "plugin-audit",
        "plugin-set-option",
    ];
    for cmd in commands {
        assert!(default.contains(cmd), "default.json must grant {cmd}");
        assert!(!granted_by("capabilities/streaming-media.json").contains(cmd), "{cmd} granted to remote pages");
        assert!(!granted_by("capabilities/pip.json").contains(cmd), "{cmd} granted to PiP");
    }

    let source = std::fs::read_to_string(src_tauri().join("src/commands/plugins.rs")).expect("commands/plugins.rs");
    // Code only: the module's documentation is allowed to *say* where the
    // token lives.
    let code = strip_comments(&source);
    for forbidden in ["SecretStore", ".expose(", "TokenVault", "vault.get", "Token::"] {
        assert!(
            !code.contains(forbidden),
            "commands/plugins.rs mentions {forbidden}: the IPC layer must never read or hold a pairing token"
        );
    }
    let commands_with_main_check = code.matches("main_only(&webview)?;").count();
    assert_eq!(commands_with_main_check, commands.len(), "every plugin command re-checks the caller's label");
}

/// Saved tests (#32): the Tests panel, project and credential commands are
/// granted to the main window only, every one re-checks the caller's label,
/// and the IPC layer only ever *writes* a secret (it reads the keychain in
/// one place: the MCP host's `secret_get`, which types a credential in Rust
/// and returns nothing to any page).
#[test]
fn the_saved_test_commands_are_main_window_only_and_never_return_a_secret() {
    let default = granted_by("capabilities/default.json");
    let commands = [
        "tests-list",
        "tests-get",
        "tests-run",
        "tests-pause",
        "tests-resume",
        "tests-step",
        "tests-stop",
        "tests-open-report",
        "astral-projects-list",
        "astral-projects-add",
        "astral-projects-remove",
        "astral-config-get",
        "astral-secret-set",
        "astral-secret-clear",
        // #36: collections, run history, the env editor.
        "astral-envs-save",
        "tests-collection-run",
        "tests-collection-stop",
        "tests-open-collection-report",
        "tests-history",
        "tests-history-recent",
        // Read-only approval: the approve command asks through a native dialog.
        "tests-approve-read-only",
        "tests-revoke-read-only",
        // #151: the folders an agent's `upload` may read from.
        "upload-folders-list",
        "upload-folders-add",
        "upload-folders-remove",
    ];
    for cmd in commands {
        assert!(default.contains(cmd), "default.json must grant {cmd}");
        assert!(!granted_by("capabilities/streaming-media.json").contains(cmd), "{cmd} granted to remote pages");
        assert!(!granted_by("capabilities/pip.json").contains(cmd), "{cmd} granted to PiP");
    }
    let source = std::fs::read_to_string(src_tauri().join("src/devmcp/saved_tests.rs")).expect("devmcp/saved_tests.rs");
    let code = strip_comments(&source);
    let commands_in_code = code.matches("#[tauri::command]").count();
    assert_eq!(commands_in_code, commands.len(), "one command per grant");
    // `control()` does the check for the four run controls.
    assert_eq!(code.matches("main_only(&webview)?;").count() + code.matches("main_only(webview)?;").count(), commands.len() - 4 + 1, "every saved-test command re-checks the caller's label");
    // The only keychain read is the host hook, never a command's return value.
    assert_eq!(code.matches("SecretStore::get").count(), 1, "one keychain read: keychain_get");
    assert!(!code.contains("-> Result<String, String>"), "no saved-test command returns a bare string (a secret could hide there)");
}

/// Local browsing history (#132): the six commands are main-window only, are
/// not granted to any other capability, and each re-checks the caller's label.
#[test]
fn the_history_commands_are_main_window_only() {
    let default = granted_by("capabilities/default.json");
    let commands = [
        "history-query",
        "history-note-typed",
        "history-recent",
        "history-remove",
        "history-clear",
        "history-enabled-get",
        "history-enabled-set",
    ];
    let others: Vec<_> = std::fs::read_dir(src_tauri().join("capabilities"))
        .expect("capabilities dir")
        .filter_map(std::result::Result::ok)
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| n.ends_with(".json") && n != "default.json")
        .collect();
    assert!(!others.is_empty(), "other capability files exist");
    for cmd in commands {
        assert!(default.contains(cmd), "default.json must grant {cmd}");
        for f in &others {
            assert!(!granted_by(&format!("capabilities/{f}")).contains(cmd), "{cmd} granted by {f}");
        }
    }
    let source = std::fs::read_to_string(src_tauri().join("src/commands/history.rs")).expect("commands/history.rs");
    let code = strip_comments(&source);
    let before_tests = code.split("#[cfg(test)]").next().unwrap_or(&code);
    assert_eq!(before_tests.matches("#[tauri::command]").count(), commands.len(), "one command per grant");
    assert_eq!(before_tests.matches("main_only(&webview)?;").count(), commands.len(), "every history command re-checks the caller's label");
}

/// The chat's confirmation prompt (#22): only the main window may answer it, so
/// a page (a browser panel, PiP, a streaming page) cannot approve a submit, and
/// the command re-checks the caller's label.
#[test]
fn only_the_main_window_may_answer_the_chats_confirmation() {
    assert!(granted_by("capabilities/default.json").contains("chat-confirm-respond"));
    for other in ["capabilities/streaming-media.json", "capabilities/pip.json"] {
        assert!(!granted_by(other).contains("chat-confirm"), "{other} grants the chat confirmation");
    }
    let default: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(src_tauri().join("capabilities/default.json")).expect("default.json")).expect("json");
    assert_eq!(default["webviews"], serde_json::json!(["main"]), "default.json is for the main webview only");
    let source = std::fs::read_to_string(src_tauri().join("src/agent_runtime/chat_confirm.rs")).expect("chat_confirm.rs");
    let code = strip_comments(&source);
    assert_eq!(code.matches("#[tauri::command]").count(), 1);
    assert_eq!(code.matches("main_only(&webview)?;").count(), 1, "the command re-checks the caller's label");
}

/// The key commands (BYOK and the keychain writer) are for the main webview
/// only: Settings and onboarding live there, nothing else calls them. The ACL
/// already says so (`default.json` is for `main`); each command also re-checks
/// the caller's label, as the chat confirmation does.
#[test]
fn the_key_commands_are_main_window_only_and_recheck_the_caller() {
    let default = granted_by("capabilities/default.json");
    for (file, command, grant) in [
        ("src/commands/secret.rs", "secret_set", "secret-set"),
        ("src/commands/secret.rs", "secret_delete", "secret-delete"),
        ("src/commands/byok.rs", "byok_llm_complete", "byok-llm-complete"),
        ("src/commands/byok.rs", "byok_llm_has_key", "byok-llm-has-key"),
        // The gateway signer's three commands (#46): they hand the webview proof
        // headers for gateway calls, so only Astral's own window may ask.
        ("src/commands/gateway.rs", "gateway_auth_headers", "gateway-auth-headers"),
        ("src/commands/gateway.rs", "gateway_auth_invalidate", "gateway-auth-invalidate"),
        ("src/commands/gateway.rs", "gateway_auth_clock", "gateway-auth-clock"),
    ] {
        assert!(default.contains(grant), "default.json must grant {grant}");
        for other in ["capabilities/streaming-media.json", "capabilities/pip.json"] {
            assert!(!granted_by(other).contains(grant), "{other} grants {grant}");
        }
        let source = std::fs::read_to_string(src_tauri().join(file)).unwrap_or_else(|e| panic!("{file}: {e}"));
        let code = strip_comments(&source);
        let start = code.find(&format!("pub async fn {command}(")).unwrap_or_else(|| panic!("{command} not found in {file}"));
        let body = &code[start..];
        let body = &body[..body.find("#[tauri::command]").unwrap_or(body.len())];
        let signature = &body[..body.find("{\n").expect("a body")];
        assert!(signature.contains("webview: tauri::Webview"), "{command} must take the calling webview");
        assert!(body.contains("main_only(&webview)?;"), "{command} must re-check the caller's label");
    }
}

/// Bookmarks (#35): main window only, every command re-checks the caller's
/// label, `dialog:allow-save` is granted for the HTML export, and the only
/// path-taking commands go through the `.html`/`.htm` check.
#[test]
fn the_bookmark_commands_are_main_window_only() {
    let default = granted_by("capabilities/default.json");
    let commands = [
        "bookmarks-tree",
        "bookmarks-list",
        "bookmarks-search",
        "bookmarks-is-bookmarked",
        "bookmarks-by-url",
        "bookmarks-add",
        "bookmarks-update",
        "bookmarks-move",
        "bookmarks-delete",
        "bookmarks-import-sources",
        "bookmarks-import",
        "bookmarks-export-html",
    ];
    for cmd in commands {
        assert!(default.contains(cmd), "default.json must grant {cmd}");
        assert!(!granted_by("capabilities/streaming-media.json").contains(cmd), "{cmd} granted to remote pages");
        assert!(!granted_by("capabilities/pip.json").contains(cmd), "{cmd} granted to PiP");
    }
    assert!(default.contains("dialog:allow-save"), "the export needs the native save dialog");

    let source = std::fs::read_to_string(src_tauri().join("src/commands/bookmarks.rs")).expect("commands/bookmarks.rs");
    let code = strip_comments(&source);
    assert_eq!(code.matches("#[tauri::command]").count(), commands.len(), "one command per grant");
    assert_eq!(code.matches("main_only(&webview)?;").count(), commands.len(), "every bookmark command re-checks the caller's label");
    assert_eq!(code.matches("checked_html_path(&").count(), 2, "both path-taking commands check the path");
}

/// The gateway gate (#46): `gateway_sign` (a time-only signature the webview
/// could ask for over nothing in particular) is gone, `gateway_auth_headers`
/// refuses a path outside `/v1/`, and a release build never reads the app key
/// from the environment.
#[test]
fn the_gateway_signer_exposes_headers_only_and_release_builds_do_not_read_the_key_from_the_environment() {
    let default = granted_by("capabilities/default.json");
    assert!(!default.contains("gateway-sign"), "gateway_sign must not be granted any more");
    let build = std::fs::read_to_string(src_tauri().join("build.rs")).expect("build.rs");
    assert!(!build.contains("\"gateway_sign\""), "gateway_sign must not be in the allowlist");
    assert!(!src_tauri().join("permissions/autogenerated/gateway_sign.toml").exists());
    let main = std::fs::read_to_string(src_tauri().join("src/main.rs")).expect("main.rs");
    assert!(!main.contains("gateway_sign"), "gateway_sign must not be registered");

    let commands = strip_comments(&std::fs::read_to_string(src_tauri().join("src/commands/gateway.rs")).expect("gateway.rs"));
    assert_eq!(commands.matches("#[tauri::command]").count(), 3);
    assert!(commands.contains("check_request(&method, &path, &body)?"), "gateway_auth_headers validates the path before signing");
    assert!(commands.contains("path.starts_with(\"/v1/\")"), "the path must start with /v1/");
    // Headers are given only for the gateway this build talks to: the command takes
    // the origin the webview is about to call and goes through the origin check.
    let headers = commands.find("pub async fn gateway_auth_headers(").expect("gateway_auth_headers");
    let headers_signature = &commands[headers..headers + commands[headers..].find("{\n").expect("a body")];
    assert!(headers_signature.contains("origin: String"), "gateway_auth_headers takes the origin: {headers_signature}");
    assert!(commands.contains(".headers_for_origin(&base, &origin,"), "and answers only for the gateway's own origin");
    // The webview does not set the signer's clock: `gateway_auth_clock` takes
    // no time, Rust reads the gateway's own clock (a time the page picked would
    // date signatures into the future).
    let clock = commands.find("pub async fn gateway_auth_clock(").expect("gateway_auth_clock");
    let clock_signature = &commands[clock..clock + commands[clock..].find(')').expect("a signature")];
    assert!(clock_signature.contains("webview: tauri::Webview"), "{clock_signature}");
    assert!(!clock_signature.contains(','), "gateway_auth_clock takes no argument besides the webview: {clock_signature}");
    for forbidden in ["app_key", "AppKey", "secret_bytes", "pkcs8", "install_key"] {
        assert!(!commands.contains(forbidden), "the IPC commands must not touch {forbidden}");
    }

    let appkey = strip_comments(&std::fs::read_to_string(src_tauri().join("src/gateway_auth/appkey.rs")).expect("appkey.rs"));
    let gate = appkey.find("#[cfg(debug_assertions)]").expect("the environment fallback is debug-only");
    let first_read = appkey.find("std::env::var(").expect("the debug fallback reads the environment");
    assert!(gate < first_read, "the first environment read must sit behind cfg(debug_assertions)");
    assert_eq!(appkey.matches("std::env::var(").count(), 1, "one environment read, and it is the debug-only one");
}

/// The release job compiles the desktop app with the gateway app key, and
/// `build.rs` writes the masked key and its mask to `OUT_DIR`. That file must
/// not end up in a cache or an artefact (#46): the job that has the key does
/// not save a cache, deletes the file whatever the build's outcome, and no
/// other workflow receives the secret.
#[test]
fn the_release_build_neither_caches_nor_keeps_the_generated_app_key() {
    let workflows = repo_root().join(".github/workflows");
    let release = std::fs::read_to_string(workflows.join("release.yml")).expect("release.yml");

    // The `build` job's cache step does not save.
    let build_job = &release[release.find("\n  build:\n").expect("the build job")..];
    let build_job = &build_job[..build_job[1..].find("\n  build-astral-test:").expect("the next job")];
    let cache = &build_job[build_job.find("Swatinem/rust-cache").expect("the build job caches Cargo")..];
    let cache = &cache[..cache.find("\n      - name:").expect("the next step")];
    assert!(cache.contains("save-if: false"), "the job that compiles with the gateway key must not save a cache:\n{cache}");

    // The generated file is deleted after the build, always.
    let step_start = build_job.find("      - name: Remove the generated app-key source").expect("a cleanup step");
    let step = &build_job[step_start..];
    let step = &step[..step[10..].find("\n      - name:").map_or(step.len(), |i| i + 10)];
    assert!(step.contains("if: always()"), "the cleanup must run when the build fails too:\n{step}");
    assert!(step.contains("-delete") && step.contains("build/astral-desktop-*/out/gateway_app_key.rs"), "{step}");
    let build_step = build_job.find("tauri-apps/tauri-action").expect("the build step");
    assert!(step_start > build_step, "the cleanup comes after the build");

    // Only release.yml names the secret.
    for entry in std::fs::read_dir(&workflows).expect("workflows dir").filter_map(Result::ok) {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name == "release.yml" || !name.ends_with(".yml") {
            continue;
        }
        let text = std::fs::read_to_string(entry.path()).expect("a workflow");
        assert!(!text.contains("ASTRAL_GATEWAY_APP_KEY") && !text.contains("ASTRAL_GATEWAY_REQUIRE_KEY"), "{name} must not receive the gateway app key");
        assert!(!text.contains("secrets: inherit"), "{name} must not pass every secret on");
    }
    // Inside release.yml, only the Tauri build step sets it.
    assert_eq!(release.matches("ASTRAL_GATEWAY_APP_KEY: ${{ secrets.").count(), 1, "one step receives the secret");
}

/// Examples open their tabs on a non-persistent store: `keep_examples_offline` turns that
/// on, and only the examples that test the default store itself (the password manager's
/// eligibility, the default jar as a baseline) turn it off again, by name.
#[test]
fn every_example_opens_ephemeral_tabs_except_the_ones_that_test_the_default_store() {
    const DEFAULT_STORE_EXAMPLES: &[&str] = &["passwords_e2e.rs", "profiles_e2e.rs", "studio_capture.rs"];
    let auth = std::fs::read_to_string(src_tauri().join("src/gateway_auth/mod.rs")).expect("gateway_auth");
    let guard = &auth[auth.find("pub fn keep_examples_offline()").expect("keep_examples_offline")..];
    let guard = &guard[..guard.find("
}
").expect("end of the function")];
    assert!(guard.contains("examples_open_ephemeral_tabs();"), "keep_examples_offline must turn ephemeral tabs on");
    let profile = std::fs::read_to_string(src_tauri().join("src/commands/browser.rs")).expect("browser.rs");
    assert!(profile.contains("browser_profile::example_profile(profile)"), "browser_tab_open must map the profile through example_profile");
    let mut seen = Vec::new();
    for entry in std::fs::read_dir(src_tauri().join("examples")).expect("examples") {
        let path = entry.expect("entry").path();
        if path.extension().is_none_or(|e| e != "rs") {
            continue;
        }
        let name = path.file_name().and_then(|n| n.to_str()).unwrap_or_default().to_owned();
        let code = std::fs::read_to_string(&path).expect("example");
        let opts_out = code.contains("browser_profile::examples_use_default_store()");
        assert_eq!(opts_out, DEFAULT_STORE_EXAMPLES.contains(&name.as_str()), "{name}: only {DEFAULT_STORE_EXAMPLES:?} may use the default store");
        seen.push(name);
    }
    for n in DEFAULT_STORE_EXAMPLES {
        assert!(seen.iter().any(|s| s == n), "{n} no longer exists: update the list");
    }
}

/// An e2e run must never enrol at the production gateway (#46): the script points
/// the gateway and Sentinel at a closed loopback port, and every example that can
/// be run bare does the same for itself.
#[test]
fn the_e2e_examples_and_their_script_never_reach_the_production_gateway() {
    let script = std::fs::read_to_string(src_tauri().join("../../../scripts/ci/desktop-e2e.sh")).expect("desktop-e2e.sh");
    assert!(script.contains("ASTRAL_GATEWAY_URL=\"http://127.0.0.1:9\""), "the script closes the gateway address");
    assert!(script.contains("SENTINEL_BASE_URL=\"http://127.0.0.1:9/v1\""), "and Sentinel's");
    let mut seen = 0;
    for entry in std::fs::read_dir(src_tauri().join("examples")).expect("examples") {
        let path = entry.expect("entry").path();
        if path.extension().is_none_or(|e| e != "rs") {
            continue;
        }
        let code = std::fs::read_to_string(&path).expect("example");
        let mains = code.matches("\nfn main() {\n").count();
        let guards = code.matches("astral_desktop::gateway_auth::keep_examples_offline();").count();
        assert_eq!(mains, guards, "{} must call keep_examples_offline() first in each main", path.display());
        seen += mains;
    }
    assert!(seen >= 10, "the examples were found");
    let lib = std::fs::read_to_string(src_tauri().join("src/gateway_auth/mod.rs")).expect("gateway_auth");
    assert!(lib.contains("pub const CLOSED_PORT: &str = \"http://127.0.0.1:9\";"));
}

/// Default browser (#83): the three commands are the main window's alone and
/// re-check the caller, and every OS registration the feature depends on is
/// still wired into the bundle config. An installer that stops writing the keys,
/// or a plist that loses its schemes, makes Astral silently absent from the
/// operating system's list of browsers; a WiX fragment that uses a define of
/// Tauri's main.wxs fails the MSI build (CNDL0150) on release day.
#[test]
fn the_default_browser_commands_are_main_window_only_and_every_os_registration_is_wired() {
    let default = granted_by("capabilities/default.json");
    let commands = ["default-browser-status", "default-browser-set", "default-browser-subscribe"];
    for cmd in commands {
        assert!(default.contains(cmd), "default.json must grant {cmd}");
        assert!(!granted_by("capabilities/streaming-media.json").contains(cmd), "{cmd} granted to remote pages");
        assert!(!granted_by("capabilities/pip.json").contains(cmd), "{cmd} granted to PiP");
    }
    let source = std::fs::read_to_string(src_tauri().join("src/commands/default_browser.rs")).expect("commands/default_browser.rs");
    let code = strip_comments(&source);
    assert_eq!(code.matches("#[tauri::command]").count(), commands.len());
    assert_eq!(code.matches("main_only(&webview)?;").count(), commands.len(), "every command re-checks the caller's label");

    // macOS: both schemes; HTML only as an alternate, because a local file is refused.
    let plist = std::fs::read_to_string(src_tauri().join("Info.plist")).expect("Info.plist");
    for needle in ["CFBundleURLTypes", "<string>http</string>", "<string>https</string>", "CFBundleDocumentTypes", "public.html"] {
        assert!(plist.contains(needle), "Info.plist must contain {needle}");
    }
    assert!(plist.contains("<key>LSHandlerRank</key>\n            <string>Alternate</string>"), "HTML must be an alternate handler only");
    assert!(!plist.contains("<string>Default</string>"), "Astral must not claim to be the default HTML handler");

    // Windows: both installers carry the registered-application keys, with the
    // exact same command line.
    let config = read_json("tauri.conf.json");
    let nsis_hook = config["bundle"]["windows"]["nsis"]["installerHooks"].as_str().expect("bundle.windows.nsis.installerHooks");
    let nsh = std::fs::read_to_string(src_tauri().join(nsis_hook)).expect("the NSIS hook file");
    let wxs_path = config["bundle"]["windows"]["wix"]["fragmentPaths"][0].as_str().expect("bundle.windows.wix.fragmentPaths");
    let wxs = std::fs::read_to_string(src_tauri().join(wxs_path)).expect("the WiX fragment");
    assert_eq!(config["bundle"]["windows"]["wix"]["componentRefs"][0].as_str(), Some("AstralDefaultBrowser"));
    assert!(wxs.contains("Id=\"AstralDefaultBrowser\""), "the WiX component ref must exist");
    assert!(!wxs.contains("[#") && !wxs.contains("[!"), "ICE69: a registry value may not reference a file of another component; use [INSTALLDIR]<exe name>");
    assert!(config.get("mainBinaryName").is_none(), "the MSI fragment names the exe `astral-desktop.exe`: that is the crate's binary only while mainBinaryName is unset");
    assert!(
        std::fs::read_to_string(src_tauri().join("Cargo.toml")).expect("Cargo.toml").contains("name = \"astral-desktop\"")
            && !std::fs::read_to_string(src_tauri().join("Cargo.toml")).expect("Cargo.toml").contains("[[bin]]"),
        "the main binary is astral-desktop"
    );
    assert!(!wxs.contains("$(var."), "a fragment compiles on its own: Tauri's main.wxs defines (Win64, ...) do not exist in it");
    for needle in ["StartMenuInternet\\Astral", "RegisteredApplications", "URLAssociations", "AstralURL"] {
        assert!(nsh.contains(needle), "the NSIS hook must write {needle}");
        assert!(wxs.contains(needle), "the WiX fragment must write {needle}");
    }
    for stale in ["FileAssociations", "AstralHTML"] {
        assert!(!nsh.contains(stale) && !wxs.contains(stale), "{stale}: Astral does not register for .htm/.html");
    }
    assert!(
        nsh.contains(r#"'"$INSTDIR\${MAINBINARYNAME}.exe" --astral-url "%1"'"#),
        "NSIS: the URL command line must be `\"<exe>\" --astral-url \"%1\"`"
    );
    assert!(
        wxs.contains(r#"Value="&quot;[INSTALLDIR]astral-desktop.exe&quot; --astral-url &quot;%1&quot;""#),
        "WiX: the URL command line must be `\"<exe>\" --astral-url \"%1\"`"
    );
    assert!(nsh.contains("NSIS_HOOK_POSTUNINSTALL") && nsh.contains("DeleteRegKey"), "the NSIS hook must remove its keys on uninstall");
    for key in [r#"Key="Software\Clients\StartMenuInternet\Astral" ForceDeleteOnUninstall="yes""#, r#"Key="Software\Classes\AstralURL" ForceDeleteOnUninstall="yes""#] {
        assert!(wxs.contains(key), "WiX must delete {key} on uninstall");
    }
    let marker = std::fs::read_to_string(src_tauri().join("src/default_browser.rs")).expect("default_browser.rs");
    assert!(marker.contains("pub const URL_MARKER: &str = \"--astral-url\";"), "the marker the registration writes is the one argv parsing reads");

    // Linux: the desktop entry declares the schemes (not text/html) and passes the URL.
    let template = config["bundle"]["linux"]["deb"]["desktopTemplate"].as_str().expect("bundle.linux.deb.desktopTemplate");
    let desktop = std::fs::read_to_string(src_tauri().join(template)).expect("the desktop template");
    assert!(desktop.contains("\nMimeType=x-scheme-handler/http;x-scheme-handler/https;\n"), "MimeType must list exactly http and https");
    assert!(desktop.contains("Exec={{exec}} %u"), "Exec must receive the URL");

    // Receiving: a second launch is forwarded to the running instance, before
    // anything of this instance (logs, state) is touched; macOS events are capped.
    let main = std::fs::read_to_string(src_tauri().join("src/main.rs")).expect("main.rs");
    let single = main.find("tauri_plugin_single_instance::init").expect("single-instance must be registered");
    let boot = main.find("\"astral-boot\"").expect("the boot plugin");
    assert!(single < boot, "single-instance must come before the plugin that starts logging");
    assert!(main.contains("RunEvent::Opened"), "macOS delivers links through RunEvent::Opened");
    assert!(main.contains("take(default_browser::MAX_URLS_PER_LAUNCH)"), "an Opened event is capped");
    assert!(
        main.contains("#[cfg(all(not(debug_assertions), not(target_os = \"macos\")))]\n    let builder = builder.plugin(tauri_plugin_single_instance::init"),
        "single-instance: release builds, not macOS"
    );
    assert!(main.contains("PageLoadEvent::Started") && main.contains("queue.unsubscribe()"), "a reload must drop the dead channel");

    // Links reach the window through a channel only the main window can get, not
    // an app-wide event (PiP's `core:default` lets it emit events, so an event
    // could be forged from there).
    assert!(!strip_comments(&marker).contains(".emit"), "links must not be delivered as app-wide events");
    assert!(code.contains("Channel<String>"), "the subscription is a channel");
}

/// The copyright line carries no license claim: the repository is private.
#[test]
fn the_bundle_copyright_makes_no_license_claim() {
    let config = read_json("tauri.conf.json");
    let copyright = config["bundle"]["copyright"].as_str().expect("bundle.copyright");
    assert!(!copyright.to_lowercase().contains("mit") && !copyright.to_lowercase().contains("licens"), "{copyright}");
}

/// S6: the switch that opens tabs on a throwaway store exists only in debug
/// builds, and nothing but `keep_examples_offline` (inside its debug block)
/// calls it.
#[test]
fn ephemeral_tabs_switch_is_debug_only() {
    let profile = std::fs::read_to_string(src_tauri().join("src/commands/browser_profile.rs")).expect("browser_profile.rs");
    assert!(profile.contains("#[cfg(debug_assertions)]\npub fn examples_open_ephemeral_tabs"), "the switch is debug-only");
    let auth = std::fs::read_to_string(src_tauri().join("src/gateway_auth/mod.rs")).expect("gateway_auth/mod.rs");
    let at = auth.find("examples_open_ephemeral_tabs()").expect("keep_examples_offline turns it on");
    let block_start = auth[..at].rfind("#[cfg(debug_assertions)]").expect("a cfg(debug_assertions) block");
    assert!(at - block_start < 900, "the call is inside the cfg(debug_assertions) block");
    for entry in walk(&src_tauri().join("src")) {
        let text = std::fs::read_to_string(&entry).unwrap_or_default();
        if !entry.ends_with("gateway_auth/mod.rs") && !entry.ends_with("commands/browser_profile.rs") {
            assert!(!text.contains("examples_open_ephemeral_tabs"), "{} turns ephemeral tabs on", entry.display());
        }
    }
    // Examples may only opt out (`examples_use_default_store`), never in.
    for entry in walk(&src_tauri().join("examples")) {
        let text = std::fs::read_to_string(&entry).unwrap_or_default();
        assert!(!text.contains("examples_open_ephemeral_tabs"), "{} turns ephemeral tabs on itself", entry.display());
    }
}

/// #114: the in-memory secret store is reachable only from `keep_examples_offline`
/// and only in debug builds, so no release build can be pointed away from the
/// OS keychain. (release.yml also greps the built binary.)
#[test]
fn memory_secret_store_is_debug_only() {
    let auth = std::fs::read_to_string(src_tauri().join("src/gateway_auth/mod.rs")).expect("gateway_auth/mod.rs");
    let at = auth.find("identity_broker::keystore::enable_memory_store_for_examples()").expect("keep_examples_offline enables the memory store");
    let before = &auth[..at];
    let block_start = before.rfind("#[cfg(debug_assertions)]").expect("a cfg(debug_assertions) block");
    assert!(at - block_start < 700, "the enable call is inside the cfg(debug_assertions) block");
    let broker = std::fs::read_to_string(src_tauri().join("../../../crates/identity-broker/src/keystore.rs")).expect("keystore.rs");
    assert!(broker.contains("#[cfg(debug_assertions)]\npub const MEMORY_STORE_ENV"), "MEMORY_STORE_ENV is debug-only");
    assert!(broker.contains("#[cfg(debug_assertions)]\npub fn enable_memory_store_for_examples"), "the enable fn is debug-only");
    assert!(broker.contains("#[cfg(any(not(feature = \"real-keystore\"), test, debug_assertions))]\nmod stub_impl"));
    // Nothing but keep_examples_offline may call the enable function.
    for entry in walk(&src_tauri().join("src")) {
        let text = std::fs::read_to_string(&entry).unwrap_or_default();
        if !entry.ends_with("gateway_auth/mod.rs") {
            assert!(!text.contains("enable_memory_store_for_examples"), "{} enables the memory store", entry.display());
        }
    }
}

/// The bridge opens Astral on macOS with `open -b <identifier>` (#159); the id
/// it knows must be the one the app ships with.
#[test]
fn the_bridge_knows_the_bundle_identifier_it_opens() {
    let config = read_json("tauri.conf.json");
    assert_eq!(config["identifier"].as_str(), Some(astral_mcp::launch::MACOS_BUNDLE_ID));
}

/// Tab windows (#165): their chrome is a capability of its own, naming only
/// those windows, granting the six `tabwin_*` commands plus the four shared
/// ones (`browser_attach`, zoom, find), none of them in the main window's
/// reach by accident and none of the main window's other commands in the chrome's.
#[test]
fn the_tab_window_chrome_is_granted_only_its_own_commands() {
    let cap = read_json("capabilities/tabwin.json");
    assert_eq!(strings(&cap["windows"]), ["astral-tabwin-*", "astral-agentwin-*"], "tabwin.json applies to the tab windows only");
    assert_eq!(strings(&cap["webviews"]), ["astral-tabwin-*", "astral-agentwin-*"], "...and to their chrome webviews, never the page webviews (`astral-tab-*`)");
    assert!(cap.get("remote").is_none(), "no remote URL reaches these commands");

    let granted = granted_by("capabilities/tabwin.json");
    let mut expected: BTreeSet<String> = TABWIN_ONLY.iter().map(|c| (*c).to_owned()).collect();
    expected.extend(["browser-attach", "browser-tab-set-zoom", "browser-find", "browser-find-go", "browser-find-clear", "core:event:allow-listen", "core:event:allow-unlisten"].map(str::to_owned));
    assert_eq!(granted, expected, "the tab window chrome is granted exactly these");
    // `core:default` would let the chrome emit app-wide events (forge `devmcp:*` or tab-shared events) and read window state; it only listens.
    assert!(!granted.iter().any(|g| g == "core:default" || g.starts_with("core:window") || g.starts_with("core:webview") || g.starts_with("core:app") || g == "core:event:allow-emit" || g == "core:event:allow-emit-to"), "{granted:?}");

    let default = granted_by("capabilities/default.json");
    for cmd in TABWIN_ONLY {
        assert!(!default.contains(*cmd), "{cmd} is the tab windows' own; the main window is not granted it");
    }
    for cmd in ["browser-detach", "browser-attach", "tabwin-list"] {
        assert!(default.contains(cmd), "the main window must be granted {cmd}");
    }
    assert!(!granted.contains("browser-detach") && !granted.contains("tabwin-list"), "a tab window cannot detach or list windows");
    for other in ["capabilities/pip.json", "capabilities/streaming-media.json"] {
        for cmd in TABWIN_ONLY.iter().chain(&["browser-detach", "browser-attach", "tabwin-list"]) {
            assert!(!granted_by(other).contains(*cmd), "{cmd} granted by {other}");
        }
    }
    // Every tabwin_* command re-checks its caller in Rust.
    let source = std::fs::read_to_string(src_tauri().join("src/tabwin/mod.rs")).expect("tabwin/mod.rs");
    for cmd in TABWIN_ONLY {
        let name = cmd.replace('-', "_");
        let start = source.find(&format!("fn {name}(")).unwrap_or_else(|| panic!("{name} not found"));
        let body: String = source[start..].lines().take(8).collect::<Vec<_>>().join("\n");
        assert!(body.contains("require_chrome(&caller)") || body.contains("caller_hosts(caller.label()"), "{name} must re-check the caller");
    }
}

/// Local services (#172): the three commands are granted to the main window
/// only, and each one checks the caller's label first and the Developer-mode
/// gate second, both in Rust (the panel hiding itself is not a guard).
#[test]
fn the_local_services_commands_are_main_window_only_and_gated_by_developer_mode() {
    let commands = ["local-services-scan", "local-services-probe", "local-services-stop", "local-services-stop-many"];
    let default = granted_by("capabilities/default.json");
    for cmd in commands {
        assert!(default.contains(cmd), "default.json must grant {cmd}");
        assert!(!granted_by("capabilities/streaming-media.json").contains(cmd), "{cmd} granted to remote pages");
        assert!(!granted_by("capabilities/pip.json").contains(cmd), "{cmd} granted to PiP");
    }
    let source = std::fs::read_to_string(src_tauri().join("src/commands/local_services.rs")).expect("commands/local_services.rs");
    let code = strip_comments(&source);
    for name in ["local_services_scan", "local_services_probe", "local_services_stop", "local_services_stop_many"] {
        let at = code.find(&format!("pub async fn {name}")).unwrap_or_else(|| panic!("{name} not found"));
        let body = &code[at..];
        let end = body.find("#[tauri::command]").unwrap_or(body.len());
        let body = &body[..end];
        let main = body.find("main_only(&webview)?;").unwrap_or_else(|| panic!("{name} must call main_only(&webview)?;"));
        let gate = body.find("gate(crate::devmcp::developer_mode_on())?;").unwrap_or_else(|| panic!("{name} must check the Developer-mode gate"));
        assert!(main < gate, "{name} checks the caller before the gate");
    }
    assert_eq!(code.matches("main_only(&webview)?;").count(), 4, "every local services command re-checks the caller's label");
}

/// Saved requests (#173): the commands are granted to the main window only,
/// and each one enters through `enter(&webview)?`, which checks the caller's
/// label first and the Developer-mode gate second, both in Rust.
#[test]
fn the_requests_commands_are_main_window_only_and_gated_by_developer_mode() {
    let names = ["projects", "list", "get", "save", "delete", "import", "from_net", "recents", "run", "history", "run_get", "export_evidence", "var_set_secret", "openapi_preview", "openapi_import", "folder_create", "folder_rename", "folder_delete", "move", "order_get", "order_set", "collections_list", "collection_get", "collection_save", "collection_delete", "collection_run", "collection_cancel"];
    let default = granted_by("capabilities/default.json");
    for n in names {
        let cmd = format!("requests-{}", n.replace('_', "-"));
        assert!(default.contains(&cmd), "default.json must grant {cmd}");
        assert!(!granted_by("capabilities/streaming-media.json").contains(&cmd), "{cmd} granted to remote pages");
        assert!(!granted_by("capabilities/pip.json").contains(&cmd), "{cmd} granted to PiP");
    }
    let source = std::fs::read_to_string(src_tauri().join("src/commands/requests.rs")).expect("commands/requests.rs");
    let code = strip_comments(&source);
    // The entry point: the caller's label, then the gate, then the host.
    let at = code.find("fn enter(").expect("enter not found");
    let body = &code[at..];
    let body = &body[..body.find("\n}\n").unwrap_or(body.len())];
    let main = body.find("main_only(webview)?;").expect("enter must call main_only");
    let gate = body.find("gate(crate::devmcp::developer_mode_on())?;").expect("enter must check the Developer-mode gate");
    assert!(main < gate, "enter checks the caller before the gate");
    // Every command starts with it, before anything else.
    for n in names {
        let name = format!("requests_{n}");
        let at = code.find(&format!("pub async fn {name}(")).unwrap_or_else(|| panic!("{name} not found"));
        let body = &code[at..];
        let end = body.find("#[tauri::command]").unwrap_or(body.len());
        let body = &body[..end];
        let open = body.find('{').expect("body");
        let first = body[open + 1..].lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or_default();
        assert!(first.starts_with("let host = enter(&webview)?;") || first.starts_with("enter(&webview)?;"), "{name} must enter through enter(&webview)? first, found {first:?}");
        assert!(body.contains("webview: tauri::Webview"), "{name} must take the caller's webview");
    }
    assert_eq!(code.matches("enter(&webview)?;").count(), names.len(), "every requests command enters through enter(&webview)?");
}
