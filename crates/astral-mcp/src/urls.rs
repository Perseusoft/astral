//! Which URLs an agent may open or navigate to.
//!
//! Stricter than the human URL bar (`commands/browser.rs::normalize_url`):
//! no search fallback (a typo should be an error the agent sees, not a Google
//! search), and the result must be `http`/`https` with a host and no
//! credentials. `file:`, `javascript:`, `data:`, `blob:`, `about:`, custom
//! schemes and `user:pass@` URLs are refused. Loopback is allowed on purpose:
//! "test my local dev server" is the main use of Developer mode.

use url::Url;

pub const MAX_URL_LEN: usize = 4096;

/// Parse and vet a URL an agent asked for.
///
/// A bare host (`example.com`, `localhost:3000`) gets `https://`, except
/// loopback, which gets `http://`.
///
/// # Errors
///
/// A sentence for the agent saying why the URL was refused.
pub fn agent_url(input: &str) -> Result<Url, String> {
    let s = input.trim();
    if s.is_empty() {
        return Err("empty URL".into());
    }
    if s.len() > MAX_URL_LEN {
        return Err(format!("URL longer than {MAX_URL_LEN} characters"));
    }
    if s.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("URL contains whitespace or control characters".into());
    }
    let has_scheme = s.find("://").is_some_and(|i| s[..i].chars().all(|c| c.is_ascii_alphanumeric() || "+-.".contains(c)));
    let lower = s.to_ascii_lowercase();
    let candidate = if has_scheme {
        s.to_owned()
    } else if ["javascript:", "data:", "file:", "blob:", "about:", "vbscript:", "view-source:"].iter().any(|p| lower.starts_with(p)) {
        return Err("only http and https URLs can be opened".into());
    } else if lower.starts_with("localhost") || lower.starts_with("127.") || lower.starts_with("[::1]") {
        format!("http://{s}")
    } else {
        format!("https://{s}")
    };
    let url = Url::parse(&candidate).map_err(|e| format!("not a URL: {e}"))?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(format!("only http and https URLs can be opened, not {}:", url.scheme()));
    }
    if url.host_str().is_none_or(str::is_empty) {
        return Err("the URL has no host".into());
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("URLs with embedded credentials are refused".into());
    }
    Ok(url)
}

#[cfg(test)]
mod tests {
    use super::agent_url;

    #[test]
    fn accepts_web_urls_and_bare_hosts() {
        assert_eq!(agent_url("https://example.com/a?b=1").unwrap().as_str(), "https://example.com/a?b=1");
        assert_eq!(agent_url("example.com").unwrap().as_str(), "https://example.com/");
        assert_eq!(agent_url("localhost:5173/x").unwrap().as_str(), "http://localhost:5173/x");
        assert_eq!(agent_url("http://127.0.0.1:8080").unwrap().as_str(), "http://127.0.0.1:8080/");
    }

    #[test]
    fn refuses_everything_else() {
        for bad in [
            "",
            "file:///etc/passwd",
            "javascript:alert(1)",
            "JavaScript:alert(1)",
            "data:text/html,<script>1</script>",
            "blob:https://e.com/uuid",
            "about:blank",
            "ftp://e.com",
            "astral://settings",
            "tauri://localhost",
            "https://user:pw@e.com",
            "https://e.com/a b",
            "https://e.com/\na",
            "view-source:https://e.com",
        ] {
            assert!(agent_url(bad).is_err(), "{bad:?} must be refused");
        }
        assert!(agent_url(&format!("https://e.com/{}", "a".repeat(5000))).is_err());
    }
}
