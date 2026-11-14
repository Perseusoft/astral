//! Astral as the operating system's default web browser (issue #83).
//!
//! This module is the receiving half, and it is deliberately free of platform
//! code so every rule in it is unit-tested on every OS: what counts as an
//! acceptable incoming link, how a command line is read, and the queue that
//! holds links which arrive before the frontend can open them. The per-OS
//! status and "make it the default" calls live in `commands/default_browser.rs`;
//! the OS registration itself lives in `Info.plist` (macOS),
//! `windows/installer-hooks.nsh` and `windows/default-browser.wxs` (Windows)
//! and `linux/astral.desktop` (Linux).
//!
//! ## What is accepted, and what is refused
//!
//! A link handed to a default browser is input from any program on the machine,
//! so it is treated as hostile. Only absolute `http` and `https` URLs with a
//! host are accepted, at most [`MAX_URL_LEN`] bytes, with no control characters.
//! Everything else is refused and logged, never executed, evaluated or opened by
//! another handler: `javascript:`, `data:`, `file:`, custom schemes, relative
//! paths and plain words.
//!
//! `file:` is refused on purpose. Astral registers for `.html`/`.htm` so that
//! the OS lists it as a browser, but a browser panel only ever loads `http(s)`
//! (`commands/browser.rs`), and there is no existing safe path that opens a local
//! file in a panel. Adding one would widen what a panel may read from disk, which
//! is a decision of its own, so a local HTML file handed to Astral is refused.

use std::collections::VecDeque;
use std::sync::Mutex;

use tauri::{AppHandle, Emitter, Manager, Runtime};

/// Longest URL accepted, in bytes. Browsers take far longer ones, but nothing a
/// person opens from another program needs more than this.
pub const MAX_URL_LEN: usize = 8192;

/// Most links read from one command line.
pub const MAX_URLS_PER_LAUNCH: usize = 16;

/// Most links held while the frontend is not ready. Past this the newest are
/// dropped, so a runaway sender cannot grow memory.
pub const MAX_QUEUED: usize = 64;

/// The event the frontend listens for: payload is the URL string.
pub const OPEN_URL_EVENT: &str = "default-browser:open-url";

/// `Some(normalised url)` when `raw` is an `http(s)` URL Astral may open.
pub fn validate_incoming(raw: &str) -> Option<String> {
    let raw = raw.trim();
    if raw.is_empty() || raw.len() > MAX_URL_LEN {
        return None;
    }
    // `Url::parse` silently strips tabs and newlines, which would let a value
    // pass here that is not the value that was sent.
    if raw.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return None;
    }
    let url = url::Url::parse(raw).ok()?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none_or(str::is_empty) {
        return None;
    }
    Some(url.to_string())
}

/// The acceptable links in a command line. `args[0]` is the executable and is
/// skipped; flags are skipped; at most [`MAX_URLS_PER_LAUNCH`] are returned.
pub fn urls_from_args(args: &[String]) -> Vec<String> {
    args.iter()
        .skip(1)
        .filter(|a| !a.starts_with('-'))
        .filter_map(|a| validate_incoming(a))
        .take(MAX_URLS_PER_LAUNCH)
        .collect()
}

/// Links waiting for the frontend. Until [`LinkQueue::mark_ready`] runs, a link
/// is held; afterwards it is passed straight through.
#[derive(Default)]
pub struct LinkQueue {
    inner: Mutex<QueueState>,
}

#[derive(Default)]
struct QueueState {
    ready: bool,
    pending: VecDeque<String>,
}

impl LinkQueue {
    /// `Some(url)` when it can be delivered now, `None` when it was queued (or
    /// dropped because the queue is full).
    pub fn push(&self, url: String) -> Option<String> {
        let mut state = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if state.ready {
            return Some(url);
        }
        if state.pending.len() < MAX_QUEUED {
            state.pending.push_back(url);
        } else {
            tracing::warn!("default browser: queue full, dropped a link");
        }
        None
    }

    /// The frontend is listening: hand over everything held, in arrival order,
    /// and deliver later links directly. One lock covers both steps, so a link
    /// is either in the returned list or delivered after it, never both, never
    /// neither.
    pub fn mark_ready(&self) -> Vec<String> {
        let mut state = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        state.ready = true;
        state.pending.drain(..).collect()
    }
}

/// Validate, then queue or deliver each value, and bring the window forward.
pub fn handle_incoming<R: Runtime, I, S>(app: &AppHandle<R>, values: I)
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let mut any = false;
    for raw in values {
        match validate_incoming(raw.as_ref()) {
            Some(url) => {
                any = true;
                if let Some(url) = app.state::<LinkQueue>().push(url) {
                    if let Err(error) = app.emit_to(crate::commands::browser::MAIN_WINDOW, OPEN_URL_EVENT, url) {
                        tracing::warn!(%error, "default browser: could not hand a link to the window");
                    }
                }
            }
            None => tracing::warn!("default browser: refused an incoming value that is not an http(s) URL"),
        }
    }
    if any {
        focus_main_window(app);
    }
}

/// Show, un-minimise and focus the main window.
pub fn focus_main_window<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window(crate::commands::browser::MAIN_WINDOW) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// Candidate `.desktop` names Astral may be installed under on Linux. The
/// bundler names the file after the product or the binary depending on the
/// version, so the status check and the setter try each.
pub fn desktop_file_candidates(binary_stem: Option<&str>) -> Vec<String> {
    let mut out = vec!["Astral.desktop".to_string(), "astral.desktop".to_string()];
    if let Some(stem) = binary_stem.filter(|s| !s.is_empty()) {
        out.push(format!("{stem}.desktop"));
    }
    out.dedup();
    out
}

/// Whether `xdg-settings get default-web-browser` output names Astral.
pub fn xdg_output_is_astral(output: &str, candidates: &[String]) -> bool {
    let value = output.trim();
    candidates.iter().any(|c| c.eq_ignore_ascii_case(value))
}

/// Whether a Windows `UserChoice` ProgId is the one the installer registers.
pub fn windows_progid_is_astral(prog_id: &str) -> bool {
    prog_id.trim().eq_ignore_ascii_case("AstralURL")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_http_and_https_only() {
        assert_eq!(validate_incoming("https://example.com/a?b=1#c").as_deref(), Some("https://example.com/a?b=1#c"));
        assert_eq!(validate_incoming("  http://example.com  ").as_deref(), Some("http://example.com/"));
        for bad in [
            "",
            "example.com",
            "javascript:alert(1)",
            "data:text/html,<script>1</script>",
            "file:///tmp/a.html",
            "ftp://example.com/",
            "mailto:a@b.c",
            "astral://x",
            "https://",
            "/tmp/a.html",
            "C:\\a.html",
            "--new-window",
        ] {
            assert_eq!(validate_incoming(bad), None, "{bad:?} must be refused");
        }
    }

    #[test]
    fn refuses_control_characters_and_embedded_whitespace() {
        assert_eq!(validate_incoming("https://exa\nmple.com/"), None);
        assert_eq!(validate_incoming("https://example.com/\t"), Some("https://example.com/".into()));
        assert_eq!(validate_incoming("https://example.com/a b"), None);
        assert_eq!(validate_incoming("https://example.com/\u{0}"), None);
    }

    #[test]
    fn caps_the_length() {
        let ok = format!("https://example.com/{}", "a".repeat(MAX_URL_LEN - 20));
        assert_eq!(ok.len(), MAX_URL_LEN);
        assert!(validate_incoming(&ok).is_some());
        assert!(validate_incoming(&format!("{ok}a")).is_none());
    }

    #[test]
    fn argv_skips_the_executable_and_flags() {
        let args: Vec<String> = ["/Applications/Astral", "--flag", "https://a.example/", "file:///x.html", "-psn_0_1", "http://b.example/"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        assert_eq!(urls_from_args(&args), vec!["https://a.example/".to_string(), "http://b.example/".to_string()]);
        // An executable path that looks like a URL is still the executable.
        assert!(urls_from_args(&["https://a.example/".to_string()]).is_empty());
        assert!(urls_from_args(&[]).is_empty());
    }

    #[test]
    fn argv_is_capped() {
        let mut args = vec!["astral".to_string()];
        args.extend((0..100).map(|i| format!("https://example.com/{i}")));
        assert_eq!(urls_from_args(&args).len(), MAX_URLS_PER_LAUNCH);
    }

    #[test]
    fn links_before_the_frontend_is_ready_are_queued_in_order_and_not_lost() {
        let q = LinkQueue::default();
        assert_eq!(q.push("https://a.example/".into()), None);
        assert_eq!(q.push("https://b.example/".into()), None);
        assert_eq!(q.mark_ready(), vec!["https://a.example/".to_string(), "https://b.example/".to_string()]);
        // Later links go straight through and are never queued twice.
        assert_eq!(q.push("https://c.example/".into()).as_deref(), Some("https://c.example/"));
        assert!(q.mark_ready().is_empty());
    }

    #[test]
    fn the_queue_is_bounded() {
        let q = LinkQueue::default();
        for i in 0..(MAX_QUEUED + 10) {
            q.push(format!("https://example.com/{i}"));
        }
        let held = q.mark_ready();
        assert_eq!(held.len(), MAX_QUEUED);
        assert_eq!(held[0], "https://example.com/0");
    }

    #[test]
    fn linux_status_matches_the_installed_desktop_file() {
        let c = desktop_file_candidates(Some("astral-desktop"));
        assert!(xdg_output_is_astral("Astral.desktop\n", &c));
        assert!(xdg_output_is_astral("astral-desktop.desktop", &c));
        assert!(!xdg_output_is_astral("firefox.desktop\n", &c));
        assert!(!xdg_output_is_astral("", &c));
    }

    #[test]
    fn windows_status_matches_the_registered_prog_id() {
        assert!(windows_progid_is_astral("AstralURL"));
        assert!(windows_progid_is_astral("astralurl "));
        assert!(!windows_progid_is_astral("ChromeHTML"));
        assert!(!windows_progid_is_astral("AstralURLx"));
    }
}
