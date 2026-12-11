//! Tauri entry point for the Astral desktop application.
//!
//! Sets up the Tauri runtime, registers IPC command handlers,
//! and launches the application window.

// Prevents additional console window on Windows in release.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod adblock;
mod agent_runtime;
mod apireq;
mod bookmarks;
mod history;
mod changelog;
mod commands;
mod devmcp;
mod default_browser;
mod device;
mod embed;
mod gateway_auth;
#[cfg(target_os = "linux")]
mod linux_panels;
mod localsvc;
mod os_media;
mod passwords;
mod pip;
mod reports;
mod sentinel;
mod tabwin;
mod webview_url;
mod zoom_menu;

use agent_runtime::commands::{
    agent_get_models, agent_send_design_delta, agent_send_text, agent_set_model,
    uadp_register_domain, uadp_list_services, uadp_services,
};
use agent_runtime::mind::{AstralMind, MindConfig};
use agent_runtime::AgentState;

/// Start writing this run's log, and say where it went.
///
/// ## Why a release build logs at all
///
/// This crate is full of `tracing::` calls describing exactly the decisions that
/// go wrong in the field — which services discovery reached, which ones the
/// router picked, how many items each returned, whether a panel event went out.
/// None of them did anything, because nothing ever installed a subscriber: a
/// `tracing` event with no subscriber is dropped before its arguments are even
/// formatted. So the one build a user runs was the one build that could not be
/// read, and diagnosing it meant reproducing it in a harness and hoping the
/// harness differed in no relevant way.
///
/// ## Where, and how much
///
/// A file in the app's own data directory, next to the UADP registry, because a
/// bundled macOS/Windows app has no terminal attached and stderr goes nowhere a
/// user can find. stderr is kept as well, for `cargo tauri dev`.
///
/// One generation is rotated at startup (`astral.log` → `astral.log.1`) rather
/// than appending forever or truncating outright: a user reporting "it did this
/// and I restarted it" needs the run before the restart, and nobody needs an
/// unbounded file.
///
/// Default level is `info` for Astral's own crates and `warn` for everything
/// else, so a log is useful without being a transcript of every HTTP header.
/// `RUST_LOG` overrides it entirely.
/// Create the app data directory (and parents) if needed. On Unix a directory
/// created here is `0700`; one that already exists is left as it is.
fn create_private_dir(dir: &std::path::Path) -> std::io::Result<()> {
    let mut builder = std::fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(dir)
}

/// Create (truncate) a file the user alone may read: `0600` on Unix. The log
/// holds what services were asked and what came back.
fn create_private_file(path: &std::path::Path) -> std::io::Result<std::fs::File> {
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)
}

/// Route panics through `tracing`, so a crash leaves its message and a
/// backtrace in `astral.log` (a bundled app has no terminal). The previous hook
/// still runs, so stderr in `cargo tauri dev` is unchanged.
fn install_panic_hook() {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let backtrace = std::backtrace::Backtrace::force_capture();
        // The ring first, then the log line, then the report from that
        // snapshot: the report carries the panic once, as its own event, and
        // nothing below can block (see `reports::capture_panic`).
        let events = reports::ring::snapshot();
        tracing::error!(panic = %info, backtrace = %backtrace, "astral panicked");
        let (message, location) = reports::describe_panic(info);
        reports::capture_panic(&message, &location, Some(&backtrace.to_string()), events);
        previous(info);
    }));
}

fn start_logging() -> Option<std::path::PathBuf> {
    use tracing_subscriber::layer::SubscriberExt;
    use tracing_subscriber::util::SubscriberInitExt;
    use tracing_subscriber::{fmt, EnvFilter};

    let filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| {
        EnvFilter::new("warn,astral_desktop=info,uadp_client=info,llm_client=info")
    });

    let dir = dirs::data_dir().map(|d| d.join("astral"));
    let path = dir.as_ref().and_then(|dir| {
        create_private_dir(dir).ok()?;
        let path = dir.join("astral.log");
        if path.exists() {
            let _ = std::fs::rename(&path, dir.join("astral.log.1"));
        }
        let file = create_private_file(&path).ok()?;
        Some((path, file))
    });

    let registry = tracing_subscriber::registry()
        .with(filter)
        .with(fmt::layer().with_target(true))
        // The last WARN/ERROR events, kept in memory for error reports.
        .with(reports::ring::RingLayer);

    match path {
        Some((path, file)) => {
            registry.with(fmt::layer().with_ansi(false).with_writer(file)).init();
            Some(path)
        }
        None => {
            registry.init();
            None
        }
    }
}

/// Set by `boot`: from then on `tracing` writes to `astral.log`. Before it, an
/// error (a failed `Builder::build`, a plugin's setup) has no logger, so
/// [`early_log`] appends it to the file by hand.
static BOOTED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Append one line to `astral.log` without rotating or truncating it: used only
/// before `boot` has started the log, and never by a second instance's normal
/// exit (that one writes nothing).
fn early_log(line: &str) {
    use std::io::Write;
    let Some(dir) = dirs::data_dir().map(|d| d.join("astral")) else { return };
    if create_private_dir(&dir).is_err() {
        return;
    }
    let mut options = std::fs::OpenOptions::new();
    options.append(true).create(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    if let Ok(mut file) = options.open(dir.join("astral.log")) {
        let _ = writeln!(file, "{line}");
    }
}

/// The panic hook until `boot` installs the real one: stderr as ever, plus the
/// log file when logging has not started.
fn install_early_panic_hook() {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        if !BOOTED.load(std::sync::atomic::Ordering::SeqCst) {
            early_log(&format!("astral panicked before logging started: {info}"));
            let (message, location) = reports::describe_panic(info);
            reports::capture_panic(&message, &location, None, reports::ring::snapshot());
        }
        previous(info);
    }));
}

/// Everything that used to run at the top of `main`: the what's-new state, the
/// log file, the panic hook, `.env`, the configuration and the agent.
///
/// It runs as the first thing a *plugin* does, after the single-instance plugin
/// (`main`), because a second launch (a clicked link on Windows or Linux) must
/// hand its arguments over and exit without touching anything of the running
/// instance: `start_logging` rotates and truncates `astral.log`, and
/// `whats_new::prepare` writes state.
fn boot<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    BOOTED.store(true, std::sync::atomic::Ordering::SeqCst);
    // Before logging, because logging creates `astral.log` — the file that
    // tells an upgrade from an older build apart from a fresh install. See
    // `commands/whats_new.rs`.
    let whats_new = commands::whats_new::prepare();

    // Before anything that logs. `main` itself resolves the sentinel URL and the
    // device id, and both are worth having in the file when they are the thing
    // that went wrong.
    let log_path = start_logging();
    install_panic_hook();

    // Load .env file for development. Debug builds only: a release build must
    // not read a `.env` from whatever directory it happens to be launched in.
    #[cfg(debug_assertions)]
    {
        // Try multiple locations: cwd, parent dirs, and the src-tauri dir
        dotenvy::dotenv().ok();
        // Also try apps/desktop/.env (when running from repo root via cargo tauri dev)
        let _ = dotenvy::from_filename("apps/desktop/.env");
        let _ = dotenvy::from_filename("../../apps/desktop/.env");
        // Also try the src-tauri .env
        let _ = dotenvy::from_filename("apps/desktop/src-tauri/.env");
        let _ = dotenvy::from_filename("../../apps/desktop/src-tauri/.env");
    }

    // Load agent configuration from environment variables.
    let config = MindConfig::from_env();

    // Production deployment URLs are baked in at compile time. They are not
    // secrets — they are public service endpoints. Users can still override
    // via env var (`SENTINEL_BASE_URL=...`) for self-hosted deployments.
    const DEFAULT_SENTINEL_BASE_URL: &str = if cfg!(debug_assertions) {
        "http://localhost:4020/v1"
    } else {
        "https://sentinel.perseusoft.tech/v1"
    };
    let sentinel_base = std::env::var("SENTINEL_BASE_URL")
        .unwrap_or_else(|_| DEFAULT_SENTINEL_BASE_URL.to_string());

    // The stable per-installation id (`device::device_id()`, a keychain read) is
    // deliberately not resolved here: it would hold the window back behind the
    // keychain. It resolves on first use, and `setup` warms it from a
    // background task. `AstralMind::new` takes the sentinel client but does not
    // use it (`_sentinel`), so it is built without the id.
    let sentinel = sentinel::SentinelClient::new(&sentinel_base, "");

    // The first lines of every log, and the three facts that would have made the
    // "no panel ever appeared" report readable on sight: which build, where the
    // services are being looked for, and where this file is.
    tracing::info!(
        version = env!("CARGO_PKG_VERSION"),
        profile = if cfg!(debug_assertions) { "debug" } else { "release" },
        sentinel = %sentinel_base,
        uadp_base = %std::env::var("UADP_BASE_URL").unwrap_or_else(|_| "<compiled default>".into()),
        log = ?log_path,
        "astral starting"
    );
    match whats_new {
        Ok(startup) => tracing::info!(?startup, "what's new: state ready"),
        Err(error) => tracing::warn!(%error, "what's new: could not record state"),
    }

    // Create the AstralMind orchestrator.
    let mind = AstralMind::new(config, sentinel);
    tauri::Manager::manage(app, AgentState { mind });
}

fn main() {
    install_early_panic_hook();
    let builder = tauri::Builder::default();

    // Default browser (#83): a second launch (a link clicked while Astral is
    // already running, on Windows and Linux where the OS starts the program
    // again with the URL as an argument) hands its arguments to the running
    // instance and exits. It must be the first plugin. Not on macOS, where the
    // OS itself routes a link to the running app (`RunEvent::Opened`). Release builds only: a
    // debug build is a developer's, and several of them (a worktree next to the
    // owner's own dev app) have to be able to run side by side.
    #[cfg(all(not(debug_assertions), not(target_os = "macos")))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
        default_browser::handle_incoming(app, default_browser::urls_from_args(&argv));
        default_browser::focus_main_window(app);
    }));

    // View → Zoom items (macOS): shortcuts a focused child webview would swallow.
    #[cfg(target_os = "macos")]
    let builder = builder.on_menu_event(|app, event| zoom_menu::on_menu_event(app, &event));

    let app = builder
        // Right after single-instance, so a second launch has already exited.
        .plugin(
            tauri::plugin::Builder::<tauri::Wry>::new("astral-boot")
                .setup(|app, _api| {
                    boot(app);
                    Ok(())
                })
                .build(),
        )
        // A reloaded main window loses its channel without telling Rust (a send
        // still "succeeds" and the page drops it), so links queue again until the
        // page subscribes anew.
        .on_page_load(|webview, payload| {
            if payload.event() == tauri::webview::PageLoadEvent::Started && webview.label() == commands::browser::MAIN_WINDOW {
                if let Some(queue) = tauri::Manager::try_state::<default_browser::LinkQueue>(webview) {
                    queue.unsubscribe();
                }
            }
        })
        .plugin(tauri_plugin_opener::init())
        // The native folder picker for Settings → Developer → Projects. The
        // capability grants `dialog:allow-open` only; the chosen path is
        // validated by `astral_projects_add` like a typed one.
        .plugin(tauri_plugin_dialog::init())
        // The updater is a plugin in Tauri 2. `plugins.updater` in
        // tauri.conf.json is read by *this* line and by nothing else: without
        // it the endpoint, the public key and the whole block are inert, which
        // is how the configuration came to be complete and the feature absent.
        .plugin(tauri_plugin_updater::Builder::new().build())
        // Links the OS hands us before the frontend can open them wait here.
        .manage(default_browser::LinkQueue::<tauri::ipc::Channel<String>>::default())
        // Picture-in-Picture state, plus the main window's own `Destroyed`
        // hook. That hook is what makes "quitting Astral closes PiP" true:
        // Tauri keeps the process alive while any window remains, so a PiP
        // window left behind after the main one closes is a windowless app the
        // user cannot reach or quit from the Dock. `setup` rather than a
        // top-level call because the main window does not exist until here.
        .setup(|app| {
            pip::init(app.handle());
            // Ad and tracker blocking (#19): settings, lists and (macOS) the compiled rules.
            adblock::init(app.handle());
            // Tab windows (#165): saved detached panels, and the main window's close hook.
            tabwin::init(app.handle());
            #[cfg(target_os = "macos")]
            zoom_menu::install(app.handle());
            os_media::init(app.handle());
            // Developer mode (MCP). Off by default; starts the socket only if
            // the user left it on.
            devmcp::init(app.handle());
            // Agent files Astral installed earlier (skill, subagent, AGENTS.md
            // section): refreshed once per new version (#167).
            devmcp::agent_files::on_startup(app.handle());
            // Error reports (#94): running marker, the previous session's
            // abnormal exit, and the consent applied to what is waiting.
            reports::init(app.handle());
            // Finish any project-profile deletes WebKit refused last session.
            commands::browser_profile::init(app.handle());
            // Local app plugins: registry scan and paired plugins' streams.
            commands::plugins::init(app.handle());
            // A link on the command line (Windows and Linux first launch). The
            // frontend takes whatever is queued when it starts listening.
            let argv: Vec<String> = std::env::args().collect();
            default_browser::handle_incoming(app.handle(), default_browser::urls_from_args(&argv));

            // The window exists now. Everything slow that a first turn would
            // otherwise wait for runs in the background: the device id (a
            // keychain read) and UADP discovery plus auth. Turns that arrive
            // meanwhile are served from the cached registry.
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let _ = tokio::task::spawn_blocking(device::device_id).await;
                // BYOK key values are NOT read here: they are registered for literal
                // redaction lazily, the first time something that can emit MCP output
                // starts (see commands/secret.rs).
                use tauri::Manager;
                handle.state::<AgentState>().mind.warm_up().await;
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::ping::ping,
            commands::default_browser::default_browser_status,
            commands::default_browser::default_browser_set,
            commands::default_browser::default_browser_subscribe,
            commands::search_suggest::search_suggest,
            commands::fetch_url::fetch_url,
            commands::prism::prism_refract,
            commands::prism::prism_shareable,
            commands::adblock::adblock_status,
            commands::adblock::adblock_set_enabled,
            commands::adblock::adblock_site_state,
            commands::adblock::adblock_set_site,
            commands::adblock::adblock_refresh_lists,
            commands::browser::browser_tab_open,
            commands::browser::browser_tab_hide,
            commands::browser::browser_tabs_hide_all,
            commands::browser::browser_tab_set_bounds,
            commands::browser::browser_tab_navigate,
            commands::browser::browser_tab_close,
            commands::browser::browser_tab_set_zoom,
            commands::browser_layers::browser_layer_caps,
            commands::browser_layers::browser_layer_sync,
            commands::browser_find::browser_find,
            commands::browser_find::browser_find_go,
            commands::browser_find::browser_find_clear,
            commands::browser::browser_tab_toggle_devtools,
            tabwin::browser_detach,
            tabwin::browser_attach,
            tabwin::tabwin_list,
            tabwin::tabwin_info,
            tabwin::tabwin_set_chrome_height,
            tabwin::tabwin_nav,
            tabwin::tabwin_activate_tab,
            tabwin::tabwin_close_tab,
            tabwin::tabwin_set_shared,
            commands::reader::browser_tab_reader,
            // Per-panel data profiles and site data (`commands/browser_profile.rs`,
            // `commands/browser_site_data.rs`). The profile list/delete and the
            // clear are main-window-only and re-check the caller's label.
            commands::browser_profile::browser_profiles_list,
            commands::browser_profile::browser_profile_delete,
            commands::browser_site_data::browser_tab_clear_site_data,
            commands::browser_site_data::browser_tab_hard_reload,
            commands::web_session::browser_session_probe,
            // Streaming services (`commands/streaming_app.rs`). Both take a
            // service id and never a URL: Rust owns the table that maps an id
            // to its home URL and its allowed hosts, so the set of places
            // either surface can ever point is fixed at compile time.
            //
            // `_mount` is the primary one — a child webview inside the main
            // window, driven afterwards by the `browser_tab_*` commands above.
            // `_open` is the secondary one, a separate OS window.
            commands::streaming_app::streaming_app_mount,
            commands::streaming_app::streaming_app_open,
            // What is playing on a streaming surface (`commands/streaming_media.rs`).
            // `streaming_media_report` is the one command a remote page can
            // reach — granted only by capabilities/streaming-media.json, never
            // by default.json. The rest are Astral's own frontend's.
            commands::streaming_media::streaming_media_report,
            commands::streaming_media::streaming_media_current,
            commands::streaming_media::streaming_media_control,
            commands::streaming_media::streaming_media_mini_enter,
            commands::streaming_media::streaming_media_mini_exit,
            commands::streaming_media::media_local_state,
            commands::gateway::gateway_auth_headers,
            commands::gateway::gateway_auth_invalidate,
            commands::gateway::gateway_auth_clock,
            commands::secret::secret_set,
            commands::secret::secret_delete,
            commands::byok::byok_llm_complete,
            commands::byok::byok_llm_has_key,
            commands::update::update_check,
            commands::update::update_install,
            // Release notes after an update (`commands/whats_new.rs`). The
            // notes are the CHANGELOG compiled into this binary.
            commands::whats_new::whats_new_pending,
            commands::whats_new::whats_new_list,
            commands::whats_new::whats_new_dismiss,
            commands::whats_new::whats_new_get_enabled,
            commands::whats_new::whats_new_set_enabled,
            // Error reports (#94). Main window only.
            commands::reports::error_reports_list,
            commands::reports::error_reports_view,
            commands::reports::error_reports_send,
            commands::reports::error_reports_dismiss,
            commands::reports::error_reports_get_consent,
            commands::reports::error_reports_set_consent,
            commands::reports::error_reports_share_logs,
            commands::reports::error_reports_prepare_manual,
            embed::video_embed_base,
            embed::video_embed_providers,
            pip::pip_open,
            pip::pip_close,
            pip::pip_is_open,
            pip::pip_handoff_take,
            pip::pip_handoff_put,
            pip::pip_set_aspect,
            pip::playback_claim,
            pip::playback_yielded,
            pip::playback_release,
            pip::playback_owner,
            agent_send_text,
            agent_send_design_delta,
            agent_get_models,
            agent_set_model,
            // Browser mode of the chat (#17): tools run on the device, BYOK model.
            agent_runtime::browser_agent::agent_browser_turn,
            agent_runtime::browser_agent::agent_browser_stop,
            agent_runtime::browser_agent::agent_browser_reset,
            agent_runtime::chat_confirm::chat_confirm_respond,
            uadp_register_domain,
            uadp_list_services,
            uadp_services,
            // Developer mode (`devmcp/`). Main window only — the capability
            // grants them to `main` and each command re-checks the caller's
            // label. Nothing here is reachable from a page: the agent talks to
            // Astral over a local socket, not over IPC.
            devmcp::devmcp_get_settings,
            devmcp::devmcp_set_settings,
            devmcp::devmcp_set_tab_shared,
            devmcp::devmcp_get_auto_share,
            devmcp::devmcp_set_auto_share,
            commands::local_services::local_services_scan,
            commands::local_services::local_services_probe,
            commands::local_services::local_services_stop,
            commands::local_services::local_services_stop_many,
            commands::requests::requests_projects,
            commands::requests::requests_list,
            commands::requests::requests_get,
            commands::requests::requests_save,
            commands::requests::requests_delete,
            commands::requests::requests_import,
            commands::requests::requests_from_net,
            commands::requests::requests_recents,
            commands::requests::requests_run,
            commands::requests::requests_history,
            commands::requests::requests_run_get,
            commands::requests::requests_export_evidence,
            commands::requests::requests_var_set_secret,
            commands::requests::requests_openapi_preview,
            commands::requests::requests_openapi_import,
            commands::requests::requests_folder_create,
            commands::requests::requests_folder_rename,
            commands::requests::requests_folder_delete,
            commands::requests::requests_move,
            commands::requests::requests_order_get,
            commands::requests::requests_order_set,
            commands::requests::requests_collections_list,
            commands::requests::requests_collection_get,
            commands::requests::requests_collection_save,
            commands::requests::requests_collection_delete,
            commands::requests::requests_collection_run,
            commands::requests::requests_collection_cancel,
            devmcp::devmcp_disconnect,
            devmcp::devmcp_status,
            devmcp::background::devmcp_background_status,
            devmcp::background::devmcp_background_restart,
            // One-click MCP client setup: only ever run from a user button.
            devmcp::clients::devmcp_client_targets,
            devmcp::clients::devmcp_client_install,
            devmcp::clients::devmcp_client_uninstall,
            devmcp::clients::devmcp_client_install_skills,
            devmcp::agent_files::devmcp_agent_files_status,
            devmcp::agent_files::devmcp_agent_files_update,
            devmcp::devtools_errors_list,
            devmcp::devtools_errors_clear,
            devmcp::devtools_errors_summary,
            devmcp::devtools_errors_mark_seen,
            devmcp::devtools_watch,
            devmcp::devtools_network_list,
            devmcp::devtools_console_list,
            devmcp::devtools_navigations_list,
            devmcp::devtools_activity_clear,
            // Page performance (#33). Main window only.
            devmcp::devtools_perf_list,
            devmcp::devtools_streams,
            devmcp::devtools_perf_history,
            // Test runs (#31): list them and open a report. Main window only.
            devmcp::devtools_test_runs_list,
            devmcp::devtools_test_run_open,
            // Saved tests (#32): the Tests panel, projects and credentials
            // (`devmcp/saved_tests.rs`). Main window only.
            devmcp::saved_tests::tests_list,
            devmcp::saved_tests::tests_get,
            devmcp::saved_tests::tests_approve_read_only,
            devmcp::saved_tests::tests_revoke_read_only,
            devmcp::saved_tests::tests_run,
            devmcp::saved_tests::tests_pause,
            devmcp::saved_tests::tests_resume,
            devmcp::saved_tests::tests_step,
            devmcp::saved_tests::tests_stop,
            devmcp::saved_tests::tests_open_report,
            devmcp::saved_tests::astral_projects_list,
            devmcp::saved_tests::astral_projects_add,
            devmcp::saved_tests::astral_projects_remove,
            devmcp::saved_tests::upload_folders_list,
            devmcp::saved_tests::upload_folders_add,
            devmcp::saved_tests::upload_folders_remove,
            devmcp::saved_tests::astral_config_get,
            devmcp::saved_tests::astral_secret_set,
            devmcp::saved_tests::astral_secret_clear,
            // Collections, run history and the env editor (#36).
            devmcp::saved_tests::astral_envs_save,
            devmcp::saved_tests::tests_collection_run,
            devmcp::saved_tests::tests_collection_stop,
            devmcp::saved_tests::tests_open_collection_report,
            devmcp::saved_tests::tests_history,
            devmcp::saved_tests::tests_history_recent,
            // Resource usage per web view and process (`commands/resources.rs`).
            // Main window only, like Developer mode.
            commands::resources::resources_snapshot,
            commands::resources::resources_watch,
            commands::resources::resources_unwatch,
            // Local app plugins (`commands/plugins.rs`, issue #30). Main
            // window only; each command re-checks the caller's label. None
            // of them returns a pairing token: the broker keeps it in the OS
            // keychain and reads it only to build a request.
            commands::plugins::plugins_list,
            commands::plugins::plugin_pair_begin,
            commands::plugins::plugin_pair_complete,
            commands::plugins::plugin_revoke,
            commands::plugins::plugin_state,
            commands::plugins::plugin_action,
            commands::plugins::plugin_launch,
            commands::plugins::plugin_audit,
            commands::plugins::plugin_set_option,
            // Local bookmarks (`commands/bookmarks.rs`, issue #35). Main window
            // only; each command re-checks the caller's label. Browser import
            // sources are named by opaque id, never by path.
            commands::bookmarks::bookmarks_tree,
            commands::bookmarks::bookmarks_list,
            commands::bookmarks::bookmarks_search,
            commands::bookmarks::bookmarks_is_bookmarked,
            commands::bookmarks::bookmarks_by_url,
            commands::bookmarks::bookmarks_add,
            commands::bookmarks::bookmarks_update,
            commands::bookmarks::bookmarks_move,
            commands::bookmarks::bookmarks_delete,
            commands::bookmarks::bookmarks_import_sources,
            commands::bookmarks::bookmarks_import,
            commands::bookmarks::bookmarks_export_html,
            // Local password manager (`commands/passwords.rs`, issue #103). Main
            // window only; no command returns a password.
            commands::passwords::passwords_list,
            commands::passwords::passwords_add,
            commands::passwords::passwords_update,
            commands::passwords::passwords_delete,
            commands::passwords::passwords_tab_state,
            commands::passwords::passwords_save_from_tab,
            commands::passwords::passwords_fill_tab,
            commands::passwords::passwords_pending_resolve,
            commands::passwords::passwords_supported,
            commands::passwords::passwords_never_list,
            commands::passwords::passwords_never_remove,
            commands::passwords::passwords_suggest_get,
            commands::passwords::passwords_suggest_set,
            commands::passwords::passwords_suggest_pick,
            commands::passwords::passwords_fill_other_tab,
            commands::passwords::passwords_copy_resolve,
            commands::passwords::passwords_suggest_close,
            // Local browsing history for address-bar suggestions (`commands/history.rs`, #132). Main window only.
            commands::history::history_query,
            commands::history::history_note_typed,
            commands::history::history_recent,
            commands::history::history_remove,
            commands::history::history_clear,
            commands::history::history_enabled_get,
            commands::history::history_enabled_set,
        ])
        .build(tauri::generate_context!());

    let app = match app {
        Ok(app) => app,
        Err(error) => {
            if BOOTED.load(std::sync::atomic::Ordering::SeqCst) {
                tracing::error!(%error, "could not build the Tauri application");
            } else {
                early_log(&format!("could not build the Tauri application: {error}"));
            }
            eprintln!("astral: could not build the Tauri application: {error}");
            std::process::exit(1);
        }
    };

    app.run(|app, event| {
            // macOS delivers a clicked link as an Apple Event, not an argument.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = &event {
                default_browser::handle_incoming(app, urls.iter().take(default_browser::MAX_URLS_PER_LAUNCH).map(|u| u.as_str()));
            }
            #[cfg(not(target_os = "macos"))]
            let _ = app;
            // Detached windows are written down before any window starts to go (#165).
            if let tauri::RunEvent::ExitRequested { .. } = &event {
                tabwin::set_quitting();
            }
            // No socket or token may outlive the app.
            if let tauri::RunEvent::Exit = event {
                devmcp::shutdown();
                reports::on_exit();
                commands::plugins::shutdown();
            }
        });
}
