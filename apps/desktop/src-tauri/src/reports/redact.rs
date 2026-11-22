//! Redaction: applied to every string that leaves the machine (an error report,
//! the "Share logs" zip). Over-redacting is the safe failure, so each rule
//! prefers to mask too much.
//!
//! Order matters: the home directory goes first (a path may contain anything),
//! URLs next (a query string is where tokens live), then the credential shapes.

use std::sync::OnceLock;

use regex::{Captures, Regex};

const MASK: &str = "[redacted]";

struct Rules {
    home_generic: Regex,
    home_windows: Regex,
    url: Regex,
    email: Regex,
    bearer: Regex,
    assignment: Regex,
    json_assignment: Regex,
    hex_run: Regex,
    token_run: Regex,
}

fn rules() -> &'static Rules {
    static RULES: OnceLock<Rules> = OnceLock::new();
    RULES.get_or_init(|| {
        // The patterns are literals checked by the unit tests; `expect` cannot fire at run time.
        let re = |p: &str| Regex::new(p).expect("redaction pattern compiles");
        Rules {
            // `/Users/<name>`, `/home/<name>`, `C:\Users\<name>` (any drive, either slash).
            home_generic: re(r"(?i)(?:/Users/|/home/)[^/\\\s:;,]+"),
            // A Windows user name may hold spaces (`C:\Users\Ada Lovelace\…`): take the whole segment.
            home_windows: re(r#"(?i)[a-z]:[\\/]+Users[\\/]+[^/\\:;,"'<>|*?\r\n]+"#),
            url: re(r#"[A-Za-z][A-Za-z0-9+.\-]*://[^\s"'<>)\]]+"#),
            email: re(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(?:\.[A-Za-z0-9\-]+)+"),
            bearer: re(r"(?i)\bbearer\s+[A-Za-z0-9._~+/\-]+=*"),
            // `api_key=…`, `token=…`, `client_secret: "…"`-style, up to the next separator.
            assignment: re(r#"(?i)\b([A-Za-z0-9_\-]*(?:key|token|secret|password|passwd|pwd|authorization|cookie|set-cookie|session|sid|auth|credential|credentials))(\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s,;&"']+)"#),
            json_assignment: re(r#"(?i)("[A-Za-z0-9_\-]*(?:key|token|secret|password|passwd|pwd|authorization|cookie|session|sid|auth|credential)"\s*:\s*)("(?:[^"\\]|\\.)*")"#),
            hex_run: re(r"\b[0-9a-fA-F]{24,}\b"),
            token_run: re(r"[A-Za-z0-9+/_=\-]{24,}"),
        }
    })
}

/// Replace the home directory (and any `/Users/<name>`-shaped path) with `~`.
/// The home match ignores case (macOS and Windows file systems do).
fn redact_home(s: &str, home: Option<&str>) -> String {
    let mut out = s.to_owned();
    if let Some(home) = home.filter(|h| h.len() > 3) {
        let flipped = if home.contains('\\') { home.replace('\\', "/") } else { home.replace('/', "\\") };
        for variant in [home, flipped.as_str()] {
            if let Ok(re) = Regex::new(&format!("(?i){}", regex::escape(variant))) {
                out = re.replace_all(&out, "~").into_owned();
            }
        }
    }
    let out = rules().home_windows.replace_all(&out, "~").into_owned();
    rules().home_generic.replace_all(&out, "~").into_owned()
}

/// `scheme://host[:port]/path`, no userinfo, query or fragment.
fn redact_url(raw: &str) -> String {
    // Trailing sentence punctuation is not part of the URL.
    let trimmed = raw.trim_end_matches(['.', ',', ';', ':', '!', '\'']);
    let tail = &raw[trimmed.len()..];
    let cut = |s: &str| s.split(['?', '#']).next().unwrap_or_default().to_owned();
    let kept = match url::Url::parse(trimmed) {
        Ok(u) if u.host_str().is_some() => {
            let port = u.port().map(|p| format!(":{p}")).unwrap_or_default();
            format!("{}://{}{}{}", u.scheme(), u.host_str().unwrap_or_default(), port, u.path())
        }
        // Not a URL we can take apart (`file:///…`, a half URL): drop what follows `?`/`#`
        // and any `user:pass@`.
        _ => {
            let c = cut(trimmed);
            match c.split_once("://") {
                Some((scheme, rest)) => {
                    let rest = match rest.split_once('/') {
                        Some((auth, path)) => format!("{}/{path}", auth.rsplit('@').next().unwrap_or(auth)),
                        None => rest.rsplit('@').next().unwrap_or(rest).to_owned(),
                    };
                    format!("{scheme}://{rest}")
                }
                None => c,
            }
        }
    };
    format!("{kept}{tail}")
}

/// A long run is masked when it looks like random data rather than a word or a
/// path segment: it has a digit, or mixed case.
fn looks_random(run: &str) -> bool {
    let digit = run.bytes().any(|b| b.is_ascii_digit());
    let upper = run.bytes().any(|b| b.is_ascii_uppercase());
    let lower = run.bytes().any(|b| b.is_ascii_lowercase());
    digit || (upper && lower)
}

/// Redact one string with an explicit home directory (tests pass their own).
#[must_use]
pub fn redact_with_home(input: &str, home: Option<&str>) -> String {
    let r = rules();
    // The registered literals (the user's stored keys), JWTs, `Basic|Bearer|Token` credentials and
    // prefixed API keys first (before the key/value pass could cut a scheme off its credential), then
    // `key: value` pairs.
    let s = astral_mcp::redact::redact_text(&astral_mcp::redact::redact_secret_values(input));
    let s = redact_home(&s, home);
    let s = r.url.replace_all(&s, |c: &Captures| redact_url(&c[0])).into_owned();
    let s = r.email.replace_all(&s, "[email]").into_owned();
    let s = r.bearer.replace_all(&s, format!("Bearer {MASK}")).into_owned();
    let s = r.json_assignment.replace_all(&s, |c: &Captures| format!("{}\"{MASK}\"", &c[1])).into_owned();
    let s = r.assignment.replace_all(&s, |c: &Captures| format!("{}{}{MASK}", &c[1], &c[2])).into_owned();
    let s = r.hex_run.replace_all(&s, MASK).into_owned();
    r.token_run
        .replace_all(&s, |c: &Captures| if looks_random(&c[0]) { MASK.to_owned() } else { c[0].to_owned() })
        .into_owned()
}

/// Redact one string with the current user's home directory.
#[must_use]
pub fn redact(input: &str) -> String {
    let home = dirs::home_dir().map(|h| h.display().to_string());
    redact_with_home(input, home.as_deref())
}

/// Truncate to at most `max` UTF-16 code units (what JavaScript's `.length`
/// counts, which is how the gateway measures), never splitting a character.
#[must_use]
pub fn cap_utf16(input: &str, max: usize) -> String {
    let mut used = 0usize;
    let mut out = String::new();
    for c in input.chars() {
        used += c.len_utf16();
        if used > max {
            break;
        }
        out.push(c);
    }
    out
}

/// Redact, then truncate to at most `max` UTF-16 code units.
#[must_use]
pub fn redact_capped(input: &str, max: usize) -> String {
    cap_utf16(&redact(input), max)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn r(s: &str) -> String {
        redact_with_home(s, Some("/Users/ada"))
    }

    #[test]
    fn home_directory_becomes_tilde() {
        assert_eq!(r("open /Users/ada/Library/Application Support/astral/astral.log"), "open ~/Library/Application Support/astral/astral.log");
        // Someone else's home, or one we were not told about.
        assert_eq!(r("/home/bob/.config/x"), "~/.config/x");
        assert_eq!(redact_with_home(r"C:\Users\Bob\AppData\Local\astral", None), r"~\AppData\Local\astral");
        assert_eq!(redact_with_home(r"D:\Users\ada\x", Some(r"D:\Users\ada")), r"~\x");
    }

    #[test]
    fn urls_keep_scheme_host_and_path_only() {
        assert_eq!(r("GET https://api.example.com/v1/items?token=abc&x=1#frag failed"), "GET https://api.example.com/v1/items failed");
        assert_eq!(r("http://user:pw@localhost:4030/health?a=b"), "http://localhost:4030/health");
        assert_eq!(r("see (https://example.com/a/b?q=secret)."), "see (https://example.com/a/b).");
        assert_eq!(r("fetch https://example.com/x?y=1, then"), "fetch https://example.com/x, then");
    }

    #[test]
    fn emails_are_masked() {
        assert_eq!(r("sent to jane.doe+tag@mail.example.org today"), "sent to [email] today");
    }

    #[test]
    fn bearer_tokens_are_masked() {
        let h = r("Authorization: Bearer abc.def-123_xyz");
        assert!(h.starts_with("Authorization:") && !h.contains("abc.def"), "{h}");
        assert_eq!(r("header bearer Zm9vYmFy== ok"), "header bearer [redacted] ok");
    }

    #[test]
    fn key_token_secret_password_values_are_masked() {
        assert_eq!(r("api_key=sk-12345 next"), "api_key=[redacted] next");
        assert_eq!(r("token=abc&name=x"), "token=[redacted]&name=x");
        assert_eq!(r("client_secret = \"hello world\" tail"), "client_secret = [redacted] tail");
        assert_eq!(r("password=hunter2"), "password=[redacted]");
        assert_eq!(r(r#"{"accessToken":"abc def","ok":true}"#), r#"{"accessToken":"[redacted]","ok":true}"#);
        // Not a credential name.
        assert_eq!(r("monkey=banana"), "monkey=[redacted]", "ends in key: masked on purpose");
        assert_eq!(r("mode=fast"), "mode=fast");
    }

    #[test]
    fn long_hex_and_base64_runs_are_masked() {
        assert_eq!(r("id 3dcecb2e13d74eb1bc0e537693415b5c end"), "id [redacted] end");
        assert_eq!(r("blob dGhpcyBpcyBhIHZlcnkgbG9uZyBiYXNlNjQgc3RyaW5n end"), "blob [redacted] end");
        assert_eq!(r("a uuid 3dcecb2e-13d7-4eb1-bc0e-537693415b5c end"), "a uuid [redacted] end");
        // 23 characters stays; 24 goes.
        assert_eq!(r("abcdefghijklmnopqrstuv1"), "abcdefghijklmnopqrstuv1");
        assert_eq!(r("abcdefghijklmnopqrstuvw1"), "[redacted]");
    }

    #[test]
    fn ordinary_code_text_is_left_alone() {
        let line = "2026-11-18T10:11:12.123456Z ERROR astral_desktop::devmcp: src/agent_runtime/browser_agent.rs turn failed";
        assert_eq!(r(line), line);
    }

    #[test]
    fn capped_by_utf16_units_never_splitting_a_character() {
        assert_eq!(redact_capped("héllo wörld", 5), "héllo");
        // Each emoji is two UTF-16 units.
        assert_eq!(redact_capped("😀😀😀", 5), "😀😀");
        assert_eq!(redact_capped("😀😀😀", 6).encode_utf16().count(), 6);
        assert_eq!(redact_capped("a😀", 2), "a");
    }

    #[test]
    fn credentials_in_debug_and_header_shapes_are_masked() {
        assert_eq!(r("password: hunter2"), "password: [redacted]");
        let login = r(r#"Login { password: "hunter2" }"#);
        assert!(!login.contains("hunter2") && login.starts_with("Login { password:"), "{login}");
        let basic = r("Authorization: Basic dXNlcjpwYXNz");
        assert!(!basic.contains("dXNlcjpwYXNz") && basic.starts_with("Authorization:"), "{basic}");
        let cookie = r("cookie: sid=abc123");
        assert!(!cookie.contains("abc123"), "{cookie}");
        assert!(!r("Set-Cookie: session=abc123; Path=/").contains("abc123"));
        assert!(!r("session_id=zzz999").contains("zzz999"));
        let jwt = ["eyJhbGciOiJIUzI1NiJ9", "eyJzdWIiOiIxMjM0NTYifQ", "c2lnbmF0dXJlc2lnbmF0dXJl"].join(".");
        assert!(!r(&format!("token seen {jwt} here")).contains("eyJ"));
        // Provider-style keys, built by concatenation so no secret-shaped literal sits in the source.
        let sk = ["sk", "-", "proj", "ABCDEFGH1234567890abcdef"].concat();
        let gsk = ["gsk", "_", "ABCDEFGH1234567890abcdefXYZ"].concat();
        let out = r(&format!("keys {sk} and {gsk}"));
        assert!(!out.contains("ABCDEFGH"), "{out}");
    }

    #[test]
    fn a_registered_literal_is_masked_whatever_its_shape() {
        astral_mcp::redact::set_literal_secrets("reports-test", ["plain literal 42"]);
        assert_eq!(r("the value plain literal 42 leaked"), "the value [redacted] leaked");
        astral_mcp::redact::set_literal_secrets("reports-test", Vec::<String>::new());
    }

    #[test]
    fn home_matching_ignores_case_and_windows_names_may_hold_spaces() {
        assert_eq!(redact_with_home("/USERS/ADA/x", Some("/Users/ada")), "~/x");
        assert_eq!(redact_with_home(r"C:\Users\Ada Lovelace\AppData\x", None), r"~\AppData\x");
        assert_eq!(redact_with_home(r"c:/users/Ada Lovelace/x", None), "~/x");
    }

    #[test]
    fn redaction_is_idempotent() {
        let once = r("Bearer abc123 at https://x.io/p?token=zz /Users/ada/f jane@x.io");
        assert_eq!(r(&once), once);
    }
}
