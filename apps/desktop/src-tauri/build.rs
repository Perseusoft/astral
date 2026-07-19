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

    tauri_build::build()
}
