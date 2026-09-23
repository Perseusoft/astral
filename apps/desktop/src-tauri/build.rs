fn main() {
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

    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(
            tauri_build::AppManifest::new().commands(&[
                "ping",
                "fetch_url",
                "browser_tab_open",
                "browser_tab_hide",
                "browser_tabs_hide_all",
                "browser_tab_set_bounds",
                "browser_tab_navigate",
                "browser_tab_close",
                "browser_tab_toggle_devtools",
                "gateway_sign",
                "secret_set",
                "secret_get",
                "secret_delete",
                "secret_list",
                "byok_llm_complete",
                "byok_llm_has_key",
                "agent_send_text",
                "agent_send_design_delta",
                "agent_get_models",
                "agent_set_model",
                "uadp_register_domain",
                "uadp_list_services",
            ]),
        ),
    )
    .expect("failed to run tauri-build");
}
