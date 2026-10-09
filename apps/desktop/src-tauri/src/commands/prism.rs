//! Tauri command: derive a marked UADP object from a page the frontend already
//! fetched.
//!
//! Fetching stays in `fetch_url` — the SSRF guard, the browser-shaped headers
//! and the body cap live there and are not duplicated. This command takes the
//! HTML that came back and the URL it came from, and hands them to `prism`,
//! which runs on this machine: the page never leaves the device and no model
//! is involved. The result always carries `derived` (`UADP_Flexibility.md`
//! §24); when nothing on the page justified a type it is `uadp:web_page`, and
//! the frontend decides what to do with the floor.

use serde_json::Value;

/// Largest HTML body this command will refract. Matches `fetch_url`'s cap so a
/// page that got through there is never refused here.
const MAX_HTML_BYTES: usize = 5 * 1024 * 1024;

fn refract(url: &str, html: &str) -> Result<Value, String> {
    if html.len() > MAX_HTML_BYTES {
        return Err(format!(
            "Page too large to refract: over {} MB",
            MAX_HTML_BYTES / 1024 / 1024
        ));
    }
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    let capture = prism::Capture::new(url, html, now).map_err(|e| e.to_string())?;
    Ok(prism::Prism::new().refract(&capture).to_json())
}

/// May `url` be asked of the gateway's shared cache at all?
///
/// The same rule the service applies (`prism::cache::shareable_url`), asked
/// here first so that a URL carrying a token, a signature or a one-time code
/// never leaves the device — not even to be refused. `false` means the
/// frontend goes straight to the local path.
#[tauri::command]
pub fn prism_shareable(url: String) -> bool {
    prism::cache::shareable_url(&url).is_ok()
}

/// `url` is where `html` was fetched from, as the frontend got it back from
/// `fetch_url`. Returns the UADP+JSON object, marked.
#[tauri::command]
pub async fn prism_refract(url: String, html: String) -> Result<Value, String> {
    // Parsing a multi-megabyte page is CPU work; keep it off the async runtime.
    tokio::task::spawn_blocking(move || refract(&url, &html))
        .await
        .map_err(|e| format!("prism task failed: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_declared_article_comes_back_typed_and_marked() {
        let v = refract(
            "https://news.example/story",
            r#"<script type="application/ld+json">{"@type":"NewsArticle","headline":"H","datePublished":"2026-01-01"}</script>"#,
        )
        .unwrap();
        assert_eq!(v["uadp_type"], "uadp:article");
        assert_eq!(v["derived"]["by"], "client");
        assert_eq!(v["derived"]["method"], "declared");
        assert_eq!(v["derived"]["from"], "https://news.example/story");
    }

    #[test]
    fn a_bare_page_is_the_floor_not_an_error() {
        let v = refract("https://example.com/", "<title>Example Domain</title>").unwrap();
        assert_eq!(v["uadp_type"], "uadp:web_page");
        assert_eq!(v["label"], "Example Domain");
    }

    #[test]
    fn a_non_http_url_is_refused() {
        assert!(refract("file:///etc/passwd", "<title>x</title>").is_err());
    }

    #[test]
    fn the_shareable_rule_is_the_crates_rule() {
        assert!(prism_shareable("https://news.example/story?utm_source=x".into()));
        assert!(!prism_shareable("https://e.com/doc?token=abc".into()));
        assert!(!prism_shareable("https://u:p@e.com/".into()));
        assert!(!prism_shareable("file:///etc/passwd".into()));
    }

    #[test]
    fn an_oversized_body_is_refused_before_parsing() {
        let big = "x".repeat(MAX_HTML_BYTES + 1);
        assert!(refract("https://example.com/", &big).unwrap_err().contains("too large"));
    }
}
