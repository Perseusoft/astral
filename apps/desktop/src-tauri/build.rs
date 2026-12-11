fn main() {
    warn_if_macos_release_is_ad_hoc_signed();
    embed_gateway_app_key();

    // In `tauri dev` on macOS the app runs as a bare binary (no .app bundle),
    // so the custom Info.plist — and its NSMicrophoneUsageDescription /
    // NSSpeechRecognitionUsageDescription keys — is never applied, which makes
    // macOS silently deny microphone + speech-recognition access (voice/talk
    // mode gets no transcript). Embed our Info.plist directly into the binary's
    // __TEXT,__info_plist section so the usage descriptions are present in dev
    // too and macOS shows the permission prompts.
    #[cfg(target_os = "macos")]
    {
        if let Ok(plist) = std::path::Path::new("Info.plist").canonicalize() {
            println!("cargo:rustc-link-arg=-Wl,-sectcreate,__TEXT,__info_plist,{}", plist.display());
            println!("cargo:rerun-if-changed=Info.plist");
        }
    }

    // Windows: tauri-build embeds its Common-Controls v6 manifest only in the
    // main binary, so the examples and tests of this crate link comctl32 v5 and
    // fail to start (0xC0000139, "TaskDialogIndirect not found"). Skip its
    // manifest and give every binary of the crate the same dependency through
    // the linker. tauri-build's default manifest holds nothing else (checked
    // in 2.7.4: only this dependency, no dpiAware or supportedOS).
    embed_windows_common_controls_manifest();

    tauri_build::try_build(
        tauri_build::Attributes::new()
            .windows_attributes(windows_attributes())
            .app_manifest(
            tauri_build::AppManifest::new().commands(&[
                "ping",
                // Default browser (#83): main window only, re-checked in Rust.
                "default_browser_status",
                "default_browser_set",
                "default_browser_subscribe",
                // Search suggestions (#120): main window only, off in private tabs.
                "search_suggest",
                "fetch_url",
                // Same refusal as `video_embed_providers` below and found by
                // the same test: both are registered in `main.rs` and called
                // from `App.tsx`, and neither was declared here — so the ACL
                // answered "not allowed. Command not found" and the desktop's
                // on-device refraction silently never ran.
                "prism_refract",
                "prism_shareable",
                // Ad and tracker blocking (#19): the shield and the Settings card.
                "adblock_status",
                "adblock_set_enabled",
                "adblock_site_state",
                "adblock_set_site",
                "adblock_refresh_lists",
                "browser_tab_open",
                "browser_tab_hide",
                "browser_tabs_hide_all",
                "browser_tab_set_bounds",
                "browser_tab_navigate",
                "browser_tab_close",
                "browser_tab_set_zoom",
                // `commands/browser_layers.rs` (#166): native order and masks of
                // the canvas's browser panels. Main window only.
                "browser_layer_caps",
                "browser_layer_sync",
                // `commands/browser_find.rs`: find in page (#156). Main window only.
                "browser_find",
                "browser_find_go",
                "browser_find_clear",
                "browser_tab_toggle_devtools",
                // `tabwin/mod.rs` (#165): a tab in a window of its own. The first
                // three are the main window's; the `tabwin_*` ones are only for
                // the chrome of a tab window (capabilities/tabwin.json) and
                // each re-checks the caller. `browser_attach` is both.
                "browser_detach",
                "browser_attach",
                "tabwin_list",
                "tabwin_info",
                "tabwin_set_chrome_height",
                "tabwin_nav",
                "tabwin_activate_tab",
                "tabwin_close_tab",
                "tabwin_set_shared",
                "browser_tab_reader",
                // `commands/browser_profile.rs` and `commands/browser_site_data.rs`.
                "browser_profiles_list",
                "browser_profile_delete",
                "browser_tab_clear_site_data",
                "browser_tab_hard_reload",
                // `commands/web_session.rs`. Reads which domains hold
                // website data and which cookie *names* exist — never a cookie
                // value — so the streaming menu can say "signed in", "not
                // signed in" or "cannot tell" without guessing.
                "browser_session_probe",
                // `commands/streaming_app.rs`. `_mount` puts one streaming
                // service inside the main window as a child webview (the
                // primary surface); `_open` gives it its own Astral window (the
                // secondary one). Declared here as well as in main.rs and
                // capabilities/default.json because all three are needed: a
                // command missing from this list is refused at runtime with
                // "streaming_app_mount not allowed. Command not found" and
                // nothing complains at build time.
                "streaming_app_mount",
                "streaming_app_open",
                // `commands/streaming_media.rs`. The first is called by the
                // media probe inside the streaming page and is granted ONLY by
                // capabilities/streaming-media.json (remote URLs of the
                // services' own hosts) and never by default.json; the other
                // five are Astral's own frontend's and are granted only by
                // default.json.
                "streaming_media_report",
                "streaming_media_current",
                "streaming_media_control",
                "streaming_media_mini_enter",
                "streaming_media_mini_exit",
                "media_local_state",
                // `commands/gateway.rs`: the headers the webview adds to its
                // gateway calls (the signer lives in Rust; no key or private
                // key crosses IPC). Main window only.
                "gateway_auth_headers",
                "gateway_auth_invalidate",
                "gateway_auth_clock",
                "secret_set",
                "secret_delete",
                "byok_llm_complete",
                "byok_llm_has_key",
                "update_check",
                "update_install",
                // `commands/whats_new.rs`: release notes after an update, from
                // the CHANGELOG compiled into the binary. Main window only.
                "whats_new_pending",
                "whats_new_list",
                "whats_new_dismiss",
                "whats_new_get_enabled",
                "whats_new_set_enabled",
                // Error reports (#94): `commands/reports.rs`, main window only.
                "error_reports_list",
                "error_reports_view",
                "error_reports_send",
                "error_reports_dismiss",
                "error_reports_get_consent",
                "error_reports_set_consent",
                "error_reports_share_logs",
                "error_reports_prepare_manual",
                "video_embed_base",
                // Measured missing on 2026-10-13. Registered in `main.rs`
                // and read by the frontend
                // (`src/components/video/embed-providers.ts`) but never
                // declared here — so no `allow-` permission existed and the
                // ACL refused every call with "video_embed_providers not
                // allowed. Command not found". The Mini TV fell back to its
                // own error path for the entire provider table, and because
                // `MiniTvPlayer` awaits that table before framing anything,
                // the player could not frame a video either. A command absent
                // from this manifest is denied at runtime with no
                // compile-time complaint, which is why it went unnoticed for
                // as long as it did —
                // `the_invoke_handler_and_the_command_allowlist_agree` in
                // `tests/shipped_config.rs` is what stops the next one.
                "video_embed_providers",
                "agent_send_text",
                "agent_send_design_delta",
                "agent_get_models",
                "agent_set_model",
                // `agent_runtime/browser_agent.rs` (#17): the chat drives one
                // browser tab with the in-process MCP tools. Main window only.
                "agent_browser_turn",
                "agent_browser_stop",
                "agent_browser_reset",
                // `agent_runtime/chat_confirm.rs`: the user's answer to the chat's
                // "allow this submit?" prompt. Main window only.
                "chat_confirm_respond",
                "uadp_register_domain",
                "uadp_list_services",
                "uadp_services",
                // Picture-in-Picture. `pip.rs` owns these; the PiP window gets
                // a capability of its own (capabilities/pip.json) rather than
                // being added to the main window's.
                "pip_open",
                "pip_close",
                "pip_is_open",
                "pip_handoff_take",
                "pip_handoff_put",
                "pip_set_aspect",
                "playback_claim",
                "playback_yielded",
                "playback_release",
                "playback_owner",
                // Developer mode (`src/devmcp/`), main window only. The
                // agent itself never uses IPC: it reaches Astral through the
                // local MCP socket.
                "devmcp_get_settings",
                "devmcp_set_settings",
                "devmcp_set_tab_shared",
                "devmcp_get_auto_share",
                "devmcp_set_auto_share",
                "devmcp_disconnect",
                // Local services (#172), main window only, Developer mode only.
                "local_services_scan",
                "local_services_probe",
                "local_services_stop",
                "local_services_stop_many",
                // Saved API requests (#173), main window only, Developer mode only.
                "requests_projects",
                "requests_list",
                "requests_get",
                "requests_save",
                "requests_delete",
                "requests_import",
                "requests_from_net",
                "requests_recents",
                "requests_run",
                "requests_history",
                "requests_run_get",
                "requests_export_evidence",
                "requests_var_set_secret",
                "requests_openapi_preview",
                "requests_openapi_import",
                "requests_folder_create",
                "requests_folder_rename",
                "requests_folder_delete",
                "requests_move",
                "requests_order_get",
                "requests_order_set",
                "requests_collections_list",
                "requests_collection_get",
                "requests_collection_save",
                "requests_collection_delete",
                "requests_collection_run",
                "requests_collection_cancel",
                "devmcp_status",
                "devmcp_background_status",
                "devmcp_background_restart",
                "devmcp_client_targets",
                "devmcp_client_install",
                "devmcp_client_uninstall",
                "devmcp_client_install_skills",
                "devmcp_agent_files_status",
                "devmcp_agent_files_update",
                // Error Inbox (`src/devmcp/mod.rs`), main window only.
                "devtools_errors_list",
                "devtools_errors_clear",
                "devtools_errors_summary",
                "devtools_errors_mark_seen",
                // DevTools drawer feed (`src/devmcp/mod.rs`), main window only.
                "devtools_watch",
                "devtools_network_list",
                "devtools_console_list",
                "devtools_navigations_list",
                "devtools_activity_clear",
                // Page performance in the drawer (#33), main window only.
                "devtools_perf_list",
                "devtools_streams",
                "devtools_perf_history",
                // Test runs (`src/devmcp/mod.rs`, #31): the list of runs
                // `astral.test` recorded, and opening a run's report.html in
                // the system browser (or revealing its folder). Main window only.
                "devtools_test_runs_list",
                "devtools_test_run_open",
                // Saved tests (`src/devmcp/saved_tests.rs`, #32): the Tests
                // panel (Play, pause, step, stop, reports), the project list
                // and write-only project credentials. Main window only; no
                // command returns a secret value.
                "tests_list",
                "tests_get",
                "tests_approve_read_only",
                "tests_revoke_read_only",
                "tests_run",
                "tests_pause",
                "tests_resume",
                "tests_step",
                "tests_stop",
                "tests_open_report",
                "astral_projects_list",
                "astral_projects_add",
                "astral_projects_remove",
                // Folders an agent's `upload` may read from (#151), main window only.
                "upload_folders_list",
                "upload_folders_add",
                "upload_folders_remove",
                "astral_config_get",
                "astral_secret_set",
                "astral_secret_clear",
                // Collections, run history and the env editor (#36): run a
                // collection, stop it, open its report, read the local run
                // history, and write envs into .astral/config.json.
                "astral_envs_save",
                "tests_collection_run",
                "tests_collection_stop",
                "tests_open_collection_report",
                "tests_history",
                "tests_history_recent",
                // `commands/resources.rs`: memory/CPU per web view and
                // process. Main window only (default.json; each command also
                // re-checks the caller's label).
                "resources_snapshot",
                "resources_watch",
                "resources_unwatch",
                // `commands/plugins.rs`: local app plugins (issue #30). Main
                // window only (default.json; each command also re-checks the
                // caller's label). No command here returns a pairing token.
                "plugins_list",
                "plugin_pair_begin",
                "plugin_pair_complete",
                "plugin_revoke",
                "plugin_state",
                "plugin_action",
                "plugin_launch",
                "plugin_audit",
                "plugin_set_option",
                // `commands/bookmarks.rs`: local bookmarks (issue #35). Main
                // window only (default.json; each command also re-checks the
                // caller's label). Paths only for user-chosen .html files.
                "bookmarks_tree",
                "bookmarks_list",
                "bookmarks_search",
                "bookmarks_is_bookmarked",
                "bookmarks_by_url",
                "bookmarks_add",
                "bookmarks_update",
                "bookmarks_move",
                "bookmarks_delete",
                "bookmarks_import_sources",
                "bookmarks_import",
                "bookmarks_export_html",
                // `commands/passwords.rs`: local password manager (#103). Main
                // window only, re-checked in Rust; none returns a password.
                "passwords_list",
                "passwords_add",
                "passwords_update",
                "passwords_delete",
                "passwords_tab_state",
                "passwords_save_from_tab",
                "passwords_fill_tab",
                "passwords_pending_resolve",
                "passwords_supported",
                "passwords_never_list",
                "passwords_never_remove",
                "passwords_suggest_get",
                "passwords_suggest_set",
                "passwords_suggest_pick",
                "passwords_fill_other_tab",
                "passwords_copy_resolve",
                "passwords_suggest_close",
                // `commands/history.rs`: local browsing history (#132). Main window only.
                "history_query",
                "history_note_typed",
                "history_recent",
                "history_remove",
                "history_clear",
                "history_enabled_get",
                "history_enabled_set",
            ]),
        ),
    )
    .expect("failed to run tauri-build");
}

/// Say out loud, at every macOS release build, that the app is being ad-hoc
/// signed — because `tauri.conf.json` cannot say it.
///
/// `bundle.macOS.signingIdentity` is `"-"`, which is ad-hoc: a signature with
/// no identity behind it. That value is a placeholder, not a decision, and JSON
/// has nowhere to write that down. It matters more here than it would in most
/// apps, because Astral keeps the user's provider keys in the OS keychain and
/// macOS binds keychain item ACLs to the code signature. With no stable
/// identity there is nothing for the OS to bind to: every build looks like a
/// different application, the user is re-prompted for access each time, and the
/// thing they learn is to click "Always Allow" — which is exactly the
/// protection the keychain was providing. An ad-hoc-signed bundle can also be
/// modified on disk without detection, and a modified Astral reads the keychain
/// *as* Astral.
///
/// Set `APPLE_SIGNING_IDENTITY` (and the notarization variables — see
/// `apps/desktop/src-tauri/SIGNING.md`) and this goes quiet. Only a warning:
/// failing the build would leave contributors without an Apple Developer
/// account unable to produce a release binary at all, and the local build is
/// not the one that ships.
fn warn_if_macos_release_is_ad_hoc_signed() {
    println!("cargo:rerun-if-env-changed=APPLE_SIGNING_IDENTITY");

    let targeting_macos = std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos");
    let release = std::env::var("PROFILE").as_deref() == Ok("release");
    let signed = std::env::var("APPLE_SIGNING_IDENTITY")
        .map(|v| !v.trim().is_empty())
        .unwrap_or(false);

    if targeting_macos && release && !signed {
        println!(
            "cargo:warning=macOS release build is AD-HOC SIGNED (signingIdentity \"-\"). \
             Keychain ACLs cannot bind to it, so users get re-prompted for their BYOK keys \
             and the bundle can be modified undetected. Set APPLE_SIGNING_IDENTITY and \
             notarize before distributing — see apps/desktop/src-tauri/SIGNING.md."
        );
    }
}

/// Write `OUT_DIR/gateway_app_key.rs`: the gateway app key, XOR-masked.
///
/// `ASTRAL_GATEWAY_APP_KEY` (the secret) and `ASTRAL_GATEWAY_APP_KID` (its id)
/// come from the build environment. With neither set the build still succeeds
/// and the client sends no `X-Gateway-Sig`: that is the ordinary developer and
/// CI build. `ASTRAL_GATEWAY_REQUIRE_KEY=1` (set by the real release job only)
/// turns "absent" into a build failure, because a release that cannot sign is
/// locked out of a gated gateway. Malformed values always fail the build.
///
/// The key is never printed, not even in an error message.
fn embed_gateway_app_key() {
    for name in ["ASTRAL_GATEWAY_APP_KEY", "ASTRAL_GATEWAY_APP_KID", "ASTRAL_GATEWAY_REQUIRE_KEY"] {
        println!("cargo:rerun-if-env-changed={name}");
    }
    let get = |name: &str| std::env::var(name).unwrap_or_default();
    let (key, kid) = (get("ASTRAL_GATEWAY_APP_KEY"), get("ASTRAL_GATEWAY_APP_KID"));
    let required = matches!(get("ASTRAL_GATEWAY_REQUIRE_KEY").trim(), "1" | "true");

    let present = !key.is_empty() && !kid.is_empty();
    if required && !present {
        panic!(
            "ASTRAL_GATEWAY_REQUIRE_KEY is set, but ASTRAL_GATEWAY_APP_KEY and/or ASTRAL_GATEWAY_APP_KID is empty. \
             A release build without the gateway app key cannot sign its requests and would be locked out of the \
             gateway. Add the repository secret ASTRAL_GATEWAY_APP_KEY and the variable ASTRAL_GATEWAY_APP_KID \
             (see RELEASE.md)."
        );
    }
    if (!key.is_empty()) != (!kid.is_empty()) {
        panic!("set both ASTRAL_GATEWAY_APP_KEY and ASTRAL_GATEWAY_APP_KID, or neither");
    }

    let (masked, mask, kid) = if present {
        let kid_ok = (1..=16).contains(&kid.len()) && kid.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
        if !kid_ok {
            panic!("ASTRAL_GATEWAY_APP_KID must match [A-Za-z0-9_-]{{1,16}}");
        }
        if key.chars().count() < 32 {
            panic!("ASTRAL_GATEWAY_APP_KEY must be at least 32 characters (it is {})", key.chars().count());
        }
        if key.chars().any(|c| c.is_whitespace() || c.is_control()) {
            panic!("ASTRAL_GATEWAY_APP_KEY must not contain whitespace or control characters (a trailing newline from a paste?)");
        }
        let mask = random_bytes(key.len());
        let masked: Vec<u8> = key.bytes().zip(&mask).map(|(k, m)| k ^ m).collect();
        (masked, mask, kid)
    } else {
        (Vec::new(), Vec::new(), String::new())
    };

    let fmt = |bytes: &[u8]| bytes.iter().map(|b| b.to_string()).collect::<Vec<_>>().join(", ");
    let source = format!(
        "// Generated by build.rs. The key is masked; see gateway_auth/appkey.rs.\n\
         pub static APP_KEY_MASKED: [u8; {n}] = [{masked}];\n\
         pub static APP_KEY_MASK: [u8; {n}] = [{mask}];\n\
         pub const APP_KID: &str = \"{kid}\";\n",
        n = masked.len(),
        masked = fmt(&masked),
        mask = fmt(&mask),
    );
    let out = std::path::PathBuf::from(std::env::var("OUT_DIR").expect("cargo sets OUT_DIR")).join("gateway_app_key.rs");
    std::fs::write(out, source).expect("write gateway_app_key.rs");
}

/// `n` unpredictable bytes without a new dependency: `RandomState` is seeded
/// from the OS per instance, which is all a per-build mask needs.
fn random_bytes(n: usize) -> Vec<u8> {
    use std::hash::{BuildHasher, Hasher};
    let mut out = Vec::with_capacity(n + 8);
    let mut counter = 0u64;
    while out.len() < n {
        let mut h = std::collections::hash_map::RandomState::new().build_hasher();
        h.write_u64(counter);
        counter += 1;
        out.extend_from_slice(&h.finish().to_le_bytes());
    }
    out.truncate(n);
    out
}

/// MSVC builds get the manifest from the linker flags above, so tauri-build's
/// own is skipped; every other target keeps tauri-build's default (windows-gnu
/// does not understand those flags).
fn windows_attributes() -> tauri_build::WindowsAttributes {
    if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") {
        tauri_build::WindowsAttributes::new_without_app_manifest()
    } else {
        tauri_build::WindowsAttributes::new()
    }
}

/// MSVC only: the linker embeds a manifest that depends on Common-Controls v6
/// in every binary of this crate (app, examples, tests). The GNU toolchain
/// does not understand these flags and is left alone.
fn embed_windows_common_controls_manifest() {
    let os = std::env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    let env = std::env::var("CARGO_CFG_TARGET_ENV").unwrap_or_default();
    if os == "windows" && env == "msvc" {
        println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
        println!(
            "cargo:rustc-link-arg=/MANIFESTDEPENDENCY:type='win32' name='Microsoft.Windows.Common-Controls' version='6.0.0.0' processorArchitecture='*' publicKeyToken='6595b64144ccf1df' language='*'"
        );
    }
}
