//! Optional search suggestions for the address bar (#120).
//!
//! Off by default; the frontend only calls this when the user turned the
//! setting on. What is sent: the half-typed text, to the engine the user
//! chose, from Rust (the page never sees it) and without cookies. What is
//! refused here, whatever the frontend asks:
//!
//!  * a tab on the ephemeral ("private") profile, or one Rust has no record of
//!    (unknown or still opening): nothing typed there leaves;
//!  * a caller that is not the main window;
//!  * an engine without a suggestion endpoint (only DuckDuckGo and Wikipedia
//!    have one), a text longer than [`MAX_QUERY_CHARS`], a language that is
//!    not a short ASCII code.
//!
//! The answer must be the `[query, [strings...]]` shape and `query` must be
//! what was typed; anything else is dropped (an empty list, not an error).
//! Timeout 500 ms, body capped, at most [`MAX_RESULTS`] strings.

use std::sync::OnceLock;
use std::time::Duration;

use astral_mcp::server::TabProfile;

/// The most strings handed back.
pub const MAX_RESULTS: usize = 6;
/// Longer text is not a search anyone needs suggestions for.
pub const MAX_QUERY_CHARS: usize = 120;
const TIMEOUT: Duration = Duration::from_millis(500);
const MAX_BODY_BYTES: usize = 32 * 1024;
/// Names the app and nothing about the user.
const USER_AGENT: &str = concat!("Astral/", env!("CARGO_PKG_VERSION"), " (search suggestions)");

fn main_only(webview: &tauri::Webview) -> Result<(), String> {
    if webview.label() == super::browser::MAIN_WINDOW {
        Ok(())
    } else {
        Err("search suggestions are only available to Astral's main window".into())
    }
}

/// `{lang}` is interpolated into a host name, so it is a 2-3 letter code or
/// nothing.
fn valid_lang(lang: &str) -> bool {
    (2..=3).contains(&lang.len()) && lang.bytes().all(|b| b.is_ascii_lowercase())
}

/// The endpoint for `engine`, or `None` when that engine has no suggestions.
fn suggestion_url(engine: &str, lang: &str, query: &str) -> Option<url::Url> {
    let (base, params): (String, Vec<(&str, &str)>) = match engine {
        "duckduckgo" => (
            "https://ac.duckduckgo.com/ac/".into(),
            vec![("q", query), ("type", "list")],
        ),
        "wikipedia" => {
            let lang = if valid_lang(lang) { lang } else { "en" };
            (
                format!("https://{lang}.wikipedia.org/w/api.php"),
                vec![("action", "opensearch"), ("search", query), ("format", "json")],
            )
        }
        _ => return None,
    };
    url::Url::parse_with_params(&base, params).ok()
}

/// Ephemeral tabs never send what is typed in them anywhere, and a tab Rust
/// has no record of (unknown, or still opening) is not assumed to be ordinary.
fn refuse_if_private(profile: Option<&TabProfile>) -> Result<(), String> {
    match profile {
        Some(TabProfile::Ephemeral) => Err("search suggestions are not available in private tabs".into()),
        None => Err("search suggestions are not available for an unknown tab".into()),
        Some(_) => Ok(()),
    }
}

/// One client for every request: no cookie store (so nothing persists between
/// requests), no redirects, a fixed User-Agent, a 500 ms timeout.
fn client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    if let Some(c) = CLIENT.get() {
        return Ok(c);
    }
    let built = reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .timeout(TIMEOUT)
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| e.to_string())?;
    Ok(CLIENT.get_or_init(|| built))
}

/// Keep the strings of a `[query, [strings...]]` answer, or nothing when the
/// shape is wrong or `query` is not what was typed.
fn validate_response(typed: &str, body: &[u8], max: usize) -> Vec<String> {
    let Ok(value) = serde_json::from_slice::<serde_json::Value>(body) else {
        return Vec::new();
    };
    let Some(parts) = value.as_array() else { return Vec::new() };
    if parts.first().and_then(|q| q.as_str()) != Some(typed) {
        return Vec::new();
    }
    let Some(list) = parts.get(1).and_then(|l| l.as_array()) else {
        return Vec::new();
    };
    list.iter()
        .filter_map(|s| s.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.chars().count() <= MAX_QUERY_CHARS * 2 && !s.chars().any(char::is_control))
        .take(max)
        .map(str::to_owned)
        .collect()
}

#[tauri::command]
pub async fn search_suggest(
    webview: tauri::Webview,
    tab_id: String,
    engine: String,
    lang: String,
    query: String,
) -> Result<Vec<String>, String> {
    main_only(&webview)?;
    refuse_if_private(super::browser_profile::known_profile_of(&tab_id).as_ref())?;
    let typed = query.trim();
    if typed.is_empty() || typed.chars().count() > MAX_QUERY_CHARS {
        return Ok(Vec::new());
    }
    let Some(url) = suggestion_url(&engine, &lang, typed) else {
        return Ok(Vec::new());
    };
    // Any failure (offline, slow, odd status) is "no suggestions", not an error
    // the user needs to see while typing.
    let Ok(mut resp) = client()?.get(url).send().await else { return Ok(Vec::new()) };
    if !resp.status().is_success() || resp.content_length().is_some_and(|n| n as usize > MAX_BODY_BYTES) {
        return Ok(Vec::new());
    }
    // Read in chunks and stop past the cap, so a body without a length cannot
    // be buffered whole.
    let mut body: Vec<u8> = Vec::new();
    loop {
        match resp.chunk().await {
            Ok(Some(chunk)) => {
                if body.len() + chunk.len() > MAX_BODY_BYTES {
                    return Ok(Vec::new());
                }
                body.extend_from_slice(&chunk);
            }
            Ok(None) => break,
            Err(_) => return Ok(Vec::new()),
        }
    }
    Ok(validate_response(typed, &body, MAX_RESULTS))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_the_two_endpoints_with_the_text_encoded() {
        let ddg = suggestion_url("duckduckgo", "en", "a b&c=d").unwrap();
        assert_eq!(ddg.as_str(), "https://ac.duckduckgo.com/ac/?q=a+b%26c%3Dd&type=list");
        let wiki = suggestion_url("wikipedia", "es", "luna").unwrap();
        assert_eq!(
            wiki.as_str(),
            "https://es.wikipedia.org/w/api.php?action=opensearch&search=luna&format=json"
        );
    }

    #[test]
    fn an_odd_language_falls_back_to_english_and_cannot_change_the_host() {
        for lang in ["", "e", "EN", "en.evil.test", "es/../x", "toolong"] {
            let u = suggestion_url("wikipedia", lang, "x").unwrap();
            assert_eq!(u.host_str(), Some("en.wikipedia.org"), "lang {lang:?}");
        }
    }

    #[test]
    fn engines_without_an_endpoint_get_none() {
        for e in ["bing", "ecosia", "qwant", "youtube", "mdn", "", "https://x.test"] {
            assert!(suggestion_url(e, "en", "x").is_none(), "{e}");
        }
    }

    #[test]
    fn private_tabs_are_refused_and_others_are_not() {
        assert!(refuse_if_private(Some(&TabProfile::Ephemeral)).is_err());
        assert!(refuse_if_private(Some(&TabProfile::Default)).is_ok());
        assert!(refuse_if_private(Some(&TabProfile::Project { id: "p".into() })).is_ok());
    }

    #[test]
    fn an_unknown_tab_is_refused() {
        assert!(refuse_if_private(None).is_err());
        assert!(super::super::browser_profile::known_profile_of("no-such-tab-search-suggest").is_none());
    }

    #[test]
    fn accepts_the_expected_shape() {
        let body = br#"["rust",["rust lang","rustup","  ","rust book"]]"#;
        assert_eq!(validate_response("rust", body, 6), vec!["rust lang", "rustup", "rust book"]);
        assert_eq!(validate_response("rust", body, 2), vec!["rust lang", "rustup"]);
    }

    #[test]
    fn accepts_the_wikipedia_four_part_answer() {
        let body = br#"["luna",["Luna","Lunar"],["",""],["https://a","https://b"]]"#;
        assert_eq!(validate_response("luna", body, 6), vec!["Luna", "Lunar"]);
    }

    #[test]
    fn drops_a_query_that_is_not_what_was_typed() {
        let body = br#"["something else",["a","b"]]"#;
        assert!(validate_response("rust", body, 6).is_empty());
    }

    #[test]
    fn drops_every_other_shape() {
        for body in [
            &b"not json"[..],
            br#"{"q":"rust"}"#,
            br#"["rust"]"#,
            br#"["rust","a"]"#,
            br#"[1,["a"]]"#,
            br#"["rust",[1,2,null]]"#,
            br#"[]"#,
        ] {
            assert!(validate_response("rust", body, 6).is_empty(), "{}", String::from_utf8_lossy(body));
        }
    }

    #[test]
    fn drops_strings_with_control_characters() {
        let body = "[\"x\",[\"ok\",\"bad\\u0007bell\"]]";
        assert_eq!(validate_response("x", body.as_bytes(), 6), vec!["ok"]);
    }
}
