//! Which names and values are credentials.
//!
//! Redaction has to hide secrets without hiding the error a developer is
//! looking at. `{"error":{"code":"payment_gateway_error"}}` is the answer to
//! "why did checkout fail?"; `?code=4/0AX4Xf…&state=…` on an OAuth redirect is
//! a credential. So names are judged by where they appear, and values by what
//! they look like:
//!
//! * **Body keys** (JSON and form fields, `key: value` text):
//!   [`is_sensitive_body_key`]. A key is normalised (lower case, only `a-z0-9`,
//!   so `api_key`, `api-key` and `apiKey` are one name) and then
//!   - redacted whatever its scalar value when it *is* a credential name
//!     ([`CREDENTIAL_KEYS`]: `password`, `token`, `access_token`, `api_key`,
//!     `client_secret`, `session_id`, `otp`, `pin`, `cvv`, …);
//!   - redacted when it *contains* a credential word ([`CREDENTIAL_WORDS`]:
//!     `password`, `secret`, `token`, `apikey`, `privatekey`, `credential`,
//!     `cookie`, `sessionid`, `authorization`, …) and the value is a string —
//!     numbers such as `max_tokens: 100` survive;
//!   - redacted only when the value looks like a secret ([`looks_secret`])
//!     for the ambiguous names [`AMBIGUOUS_KEYS`] (`code`, `key`, `sig`):
//!     `"code":"payment_gateway_error"` and `"code":500` survive,
//!     `"code":"4/0AX4XfWh7…"` does not.
//! * **Query parameters**: [`is_sensitive_query_param`] — everything above,
//!   and `code`, `key`, `sig` and `*signature*` always: in a URL they are the
//!   OAuth authorization code, an API key, a signed-URL signature.
//! * **Values anywhere** ([`redact_secret_values`]): JWTs, `Bearer`/`Basic`/
//!   `Token` credentials, and API keys with a well-known prefix (`sk_live_`,
//!   `pk_live_`, `sk-…`, `ghp_`/`gho_`/…, `github_pat_`, `xoxb-`/…, `AKIA…`,
//!   `AIza…`, `glpat-`, `npm_`, `whsec_`, and the LLM providers' `gsk_` (Groq),
//!   `xai-`, `csk-` (Cerebras), `nvapi-`, `hf_` (Hugging Face)).
//! * **Registered literals** ([`set_literal_secrets`]): exact secret values
//!   the host knows (the user's stored provider keys), scrubbed from every
//!   tool result and report whatever their shape.
//!
//! Header names have their own, broader rule (`capture::is_sensitive_header`):
//! a header's whole purpose is often authentication. `js/capture.js` mirrors
//! these rules page-side; Rust re-applies them because the page owns that
//! copy.

use std::collections::HashMap;
use std::sync::{LazyLock, RwLock};

use regex::Regex;
use serde_json::Value;

pub const REDACTED: &str = "[redacted]";

/// Normalised names whose value is always a credential.
pub const CREDENTIAL_KEYS: &[&str] = &[
    "password", "passwd", "pwd", "passcode", "passphrase", "secret", "token", "accesstoken", "refreshtoken", "idtoken",
    "authtoken", "bearertoken", "sessiontoken", "apikey", "xapikey", "apisecret", "clientsecret", "privatekey", "secretkey",
    "accesskey", "secretaccesskey", "authorization", "proxyauthorization", "auth", "cookie", "setcookie", "session",
    "sessionid", "sid", "otp", "totp", "mfacode", "pin", "cvv", "cvc", "csrf", "csrftoken", "xsrf", "xsrftoken",
    "codeverifier", "signature", "credential", "credentials", "jwt",
];

/// Words that make a normalised name a credential when its value is a string.
/// Never short ones that are parts of ordinary words (`auth` is in `author`,
/// `sig` in `design`, `pin` in `shipping`).
pub const CREDENTIAL_WORDS: &[&str] =
    &["password", "passwd", "secret", "token", "apikey", "privatekey", "credential", "cookie", "sessionid", "authorization", "accesskey"];

/// Names that are a credential only when the value looks like one.
pub const AMBIGUOUS_KEYS: &[&str] = &["code", "key", "sig"];

fn normalize(name: &str) -> String {
    name.chars().filter(char::is_ascii_alphanumeric).map(|c| c.to_ascii_lowercase()).collect()
}

/// How a body key is treated.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KeyRule {
    /// Not a credential.
    Keep,
    /// Any scalar value is redacted.
    Always,
    /// String values are redacted.
    Strings,
    /// Values that look like secrets are redacted.
    IfSecretLooking,
}

/// The rule for a JSON/form/text key.
#[must_use]
pub fn body_key_rule(name: &str) -> KeyRule {
    let n = normalize(name);
    if n.is_empty() {
        KeyRule::Keep
    } else if CREDENTIAL_KEYS.contains(&n.as_str()) {
        KeyRule::Always
    } else if CREDENTIAL_WORDS.iter().any(|w| n.contains(w)) {
        KeyRule::Strings
    } else if AMBIGUOUS_KEYS.contains(&n.as_str()) {
        KeyRule::IfSecretLooking
    } else {
        KeyRule::Keep
    }
}

/// Is this body key a credential whatever (string) value it holds?
#[must_use]
pub fn is_sensitive_body_key(name: &str) -> bool {
    matches!(body_key_rule(name), KeyRule::Always | KeyRule::Strings)
}

/// Is this URL query parameter a credential?
#[must_use]
pub fn is_sensitive_query_param(name: &str) -> bool {
    let n = normalize(name);
    is_sensitive_body_key(name) || AMBIGUOUS_KEYS.contains(&n.as_str()) || n.contains("signature")
}

/// Does a value look like a generated secret rather than a word? At least
/// 16 characters of token alphabet with no spaces, not made only of words
/// and short numbers (`E_CARD_DECLINED_2`, `orders.list.v2`) — or a value
/// [`redact_secret_values`] would catch.
#[must_use]
pub fn looks_secret(v: &str) -> bool {
    let v = v.trim();
    let wordy = v
        .split(['_', '-', '.', '/', '~'])
        .all(|seg| seg.bytes().all(|b| b.is_ascii_alphabetic()) || (seg.len() <= 4 && seg.bytes().all(|b| b.is_ascii_digit())));
    let token_chars = v.len() >= 16
        && !wordy
        && v.bytes().all(|b| b.is_ascii_alphanumeric() || b"._~+/=-".contains(&b))
        && v.bytes().any(|b| b.is_ascii_digit())
        && v.bytes().any(|b| b.is_ascii_alphabetic());
    token_chars || redact_secret_values(v) != v
}

/// Should this scalar under this key be redacted?
#[must_use]
pub fn redact_scalar(key: &str, v: &Value) -> bool {
    match (body_key_rule(key), v) {
        (_, Value::Null) | (KeyRule::Keep, _) => false,
        (KeyRule::Always, _) | (KeyRule::Strings, Value::String(_)) => true,
        (KeyRule::IfSecretLooking, Value::String(s)) => looks_secret(s),
        _ => false,
    }
}

fn re(p: &str) -> Regex {
    Regex::new(p).expect("valid regex")
}

static JWT: LazyLock<Regex> = LazyLock::new(|| re(r"eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*"));
/// `Bearer …`, `Basic …`, `Token …` followed by a credential-shaped run.
static AUTH_SCHEME: LazyLock<Regex> = LazyLock::new(|| re(r"(?i)\b(bearer|basic|token)(\s+)([A-Za-z0-9._~+/=-]{8,})"));
static PREFIXED_KEY: LazyLock<Regex> = LazyLock::new(|| {
    re(concat!(
        r"\b(?:",
        r"(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{8,}",
        r"|whsec_[A-Za-z0-9]{16,}",
        r"|sk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}",
        r"|gh[pousr]_[A-Za-z0-9]{20,}",
        r"|github_pat_[A-Za-z0-9_]{20,}",
        r"|xox[abprs]-[A-Za-z0-9-]{10,}",
        r"|(?:AKIA|ASIA)[0-9A-Z]{16}",
        r"|AIza[0-9A-Za-z_-]{35}",
        r"|glpat-[A-Za-z0-9_-]{20,}",
        r"|npm_[A-Za-z0-9]{36}",
        // LLM providers. No lookbehind in this engine: each prefix is its own
        // alternative, so `csk-` is not swallowed by (or hidden from) `sk-`.
        r"|gsk_[A-Za-z0-9]{20,}",
        r"|xai-[A-Za-z0-9]{20,}",
        r"|csk-[A-Za-z0-9]{20,}",
        r"|nvapi-[A-Za-z0-9_-]{20,}",
        r"|hf_[A-Za-z0-9]{30,}",
        r")"
    ))
});

/// Shortest literal worth scrubbing: shorter ones would mask ordinary text.
pub const MIN_LITERAL_CHARS: usize = 8;

/// Exact secret values the host registered, by source.
static LITERALS: LazyLock<RwLock<HashMap<String, Vec<String>>>> = LazyLock::new(|| RwLock::new(HashMap::new()));

/// Register the literal secret values of one `source` (e.g. `"byok"`),
/// replacing what that source registered before; an empty list clears it.
/// Every tool result, audit-adjacent text and report passes through
/// [`redact_secret_values`] / [`scrub_literals`], so a registered value never
/// leaves the app even when it has no recognisable shape. Values shorter than
/// [`MIN_LITERAL_CHARS`] are ignored. The values live in memory only.
pub fn set_literal_secrets<I, S>(source: &str, values: I)
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let mut vals: Vec<String> = values.into_iter().map(|v| v.as_ref().trim().to_owned()).filter(|v| v.chars().count() >= MIN_LITERAL_CHARS).collect();
    // Longest first: a value that contains another is masked whole.
    vals.sort_by_key(|v| std::cmp::Reverse(v.len()));
    vals.dedup();
    let mut map = LITERALS.write().unwrap_or_else(std::sync::PoisonError::into_inner);
    if vals.is_empty() {
        map.remove(source);
    } else {
        map.insert(source.to_owned(), vals);
    }
}

/// Most literals one source keeps through [`add_literal_secrets`]; the oldest
/// are dropped past it.
pub const MAX_ADDED_LITERALS: usize = 512;

/// Add literal secret values to `source`, keeping what it registered before
/// (process lifetime: nothing removes them but [`set_literal_secrets`] with
/// the same source). Saved requests (#173) register every secret they resolve
/// here, so a value written to a server in one run and read back in a later
/// run that never used it is still scrubbed. Values shorter than
/// [`MIN_LITERAL_CHARS`] are ignored; at most [`MAX_ADDED_LITERALS`] are kept.
pub fn add_literal_secrets<I, S>(source: &str, values: I)
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let new: Vec<String> = values.into_iter().map(|v| v.as_ref().trim().to_owned()).filter(|v| v.chars().count() >= MIN_LITERAL_CHARS).collect();
    if new.is_empty() {
        return;
    }
    let mut map = LITERALS.write().unwrap_or_else(std::sync::PoisonError::into_inner);
    let list = map.entry(source.to_owned()).or_default();
    for v in new {
        if !list.contains(&v) {
            list.push(v);
        }
    }
    // Longest first, so a value that contains another is masked whole; past
    // the cap the shortest go (a session with 512 distinct secrets is not a
    // case this has to serve well, only safely bounded).
    list.sort_by_key(|v| std::cmp::Reverse(v.len()));
    list.truncate(MAX_ADDED_LITERALS);
}

/// Mask the registered literal secrets in `s` (see [`set_literal_secrets`]).
#[must_use]
pub fn scrub_literals(s: &str) -> String {
    let map = LITERALS.read().unwrap_or_else(std::sync::PoisonError::into_inner);
    let mut out = std::borrow::Cow::Borrowed(s);
    for v in map.values().flatten() {
        if out.contains(v.as_str()) {
            out = std::borrow::Cow::Owned(out.replace(v.as_str(), REDACTED));
        }
    }
    out.into_owned()
}

/// Replace credential-shaped values wherever they appear in text, and the
/// literal secrets the host registered.
#[must_use]
pub fn redact_secret_values(s: &str) -> String {
    let s = scrub_literals(s);
    let s = JWT.replace_all(&s, "[redacted-jwt]");
    let s = AUTH_SCHEME.replace_all(&s, |c: &regex::Captures<'_>| {
        // After "Bearer"/"Basic" a long run is a credential; after "token" it
        // may be prose ("token validation_failed"), so it needs digits too.
        let prose_ok = !c[1].eq_ignore_ascii_case("token") || (c[3].bytes().any(|b| b.is_ascii_digit()) && c[3].bytes().any(|b| b.is_ascii_alphabetic()));
        if prose_ok {
            format!("{}{}{REDACTED}", &c[1], &c[2])
        } else {
            c[0].to_owned()
        }
    });
    PREFIXED_KEY.replace_all(&s, REDACTED).into_owned()
}

/// A `key: value` / `key=value` pair in free text (a truncated JSON body, an
/// HTML error page, a log line): the key, and a JSON string or a bare run up
/// to a delimiter.
static TEXT_KV: LazyLock<Regex> =
    LazyLock::new(|| re(r#"("?)([A-Za-z_][\w.-]{0,63})("?\s*[:=]\s*)("(?:[^"\\]|\\.)*"?|[^\s,&;}\]"]+)"#));

/// Redact credential `key: value` pairs and credential-shaped values in text
/// that did not parse as JSON or a form.
#[must_use]
pub fn redact_text(s: &str) -> String {
    let s = TEXT_KV.replace_all(s, |c: &regex::Captures<'_>| {
        let value = &c[4];
        let quoted = value.starts_with('"');
        let inner = value.trim_matches('"');
        let redact = match body_key_rule(&c[2]) {
            KeyRule::Keep => false,
            KeyRule::Always => true,
            // A bare number after a credential word ("max_tokens: 100") is not a secret.
            KeyRule::Strings => quoted || !inner.bytes().all(|b| b.is_ascii_digit() || b == b'.'),
            KeyRule::IfSecretLooking => looks_secret(inner),
        };
        if redact {
            format!("{}{}{}{}", &c[1], &c[2], &c[3], if quoted { "\"[redacted]\"" } else { REDACTED })
        } else {
            c[0].to_owned()
        }
    });
    redact_secret_values(&s)
}

/// Walk a JSON value: credential keys by [`redact_scalar`], every string by
/// [`redact_secret_values`].
pub fn redact_json(v: &mut Value) {
    redact_json_at(v, 0);
}

fn redact_json_at(v: &mut Value, depth: usize) {
    if depth > 64 {
        return;
    }
    match v {
        Value::Object(map) => {
            for (k, val) in map.iter_mut() {
                if !val.is_object() && !val.is_array() && redact_scalar(k, val) {
                    *val = Value::String(REDACTED.to_owned());
                } else {
                    redact_json_at(val, depth + 1);
                }
            }
        }
        Value::Array(items) => items.iter_mut().for_each(|x| redact_json_at(x, depth + 1)),
        Value::String(s) => {
            let r = redact_secret_values(s);
            if r != *s {
                *s = r;
            }
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn added_literals_accumulate_per_source_and_ignore_short_values() {
        let src = "redact-add-test";
        add_literal_secrets(src, ["fake-added-literal-one"]);
        add_literal_secrets(src, ["fake-added-literal-two", "short", "fake-added-literal-one"]);
        let out = scrub_literals("a fake-added-literal-one b fake-added-literal-two c short");
        assert_eq!(out, format!("a {REDACTED} b {REDACTED} c short"));
        assert_eq!(LITERALS.read().unwrap()[src].len(), 2, "no duplicates");
        // A value that contains another is masked whole.
        add_literal_secrets(src, ["fake-added-literal-one-longer"]);
        assert_eq!(scrub_literals("fake-added-literal-one-longer"), REDACTED);
        set_literal_secrets(src, Vec::<String>::new());
        assert!(scrub_literals("fake-added-literal-two").contains("fake-added"));
    }

    #[test]
    fn error_codes_survive_and_credentials_do_not() {
        let mut v = json!({
            "error": {"code": "payment_gateway_error", "message": "Gateway timeout", "status": 502},
            "code": 500,
            "errorCode": "E_CARD_DECLINED",
            "key": "orders.list",
            "access_token": "abc",
            "refreshToken": "r",
            "user": {"password": "p", "pin": 1234, "author": "Ana", "design": "x", "shipping": "y"},
            "usage": {"max_tokens": 100, "total_tokens": 42},
            "token_count": 3,
            "oauth": {"code": "4/0AX4XfWh7Qm3Lp9TzKc2vB8nY1sR6dE5uI0oP"},
            "api-key": "k",
            "note": "Bearer abcdef123456 and sk_live_51HxYzAbCdEfGh12"
        });
        redact_json(&mut v);
        assert_eq!(v["error"]["code"], "payment_gateway_error");
        assert_eq!(v["error"]["message"], "Gateway timeout");
        assert_eq!(v["code"], 500);
        assert_eq!(v["errorCode"], "E_CARD_DECLINED");
        assert_eq!(v["key"], "orders.list");
        assert_eq!(v["user"]["author"], "Ana");
        assert_eq!(v["user"]["design"], "x");
        assert_eq!(v["user"]["shipping"], "y");
        assert_eq!(v["usage"]["max_tokens"], 100);
        assert_eq!(v["token_count"], 3);
        for p in ["/access_token", "/refreshToken", "/user/password", "/user/pin", "/oauth/code", "/api-key"] {
            assert_eq!(v.pointer(p).unwrap(), REDACTED, "{p}");
        }
        let note = v["note"].as_str().unwrap();
        assert!(!note.contains("abcdef123456") && !note.contains("sk_live_51"), "{note}");
    }

    #[test]
    fn query_params_treat_ambiguous_names_as_credentials() {
        for k in ["code", "key", "sig", "X-Amz-Signature", "access_token", "client_secret", "id_token", "password"] {
            assert!(is_sensitive_query_param(k), "{k}");
        }
        for k in ["state", "q", "page", "redirect_uri", "author", "design"] {
            assert!(!is_sensitive_query_param(k), "{k}");
        }
    }

    #[test]
    fn values_with_known_shapes() {
        let jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U";
        for secret in [
            jwt,
            "ghp_abcdefghijklmnopqrstuvwxyz0123456789",
            "xoxb-1234567890-abcdefghij",
            "AKIAIOSFODNN7EXAMPLE",
            "AIzaSyA1234567890abcdefghijklmnopqrstuv",
            "sk-proj-abcdefghijklmnopqrstuvwx",
            "pk_live_1234567890abcdef",
            "gsk_abcdefghijklmnopqrstuvwxyz0123456789ABCDEF",
            "xai-abcdefghijklmnopqrstuvwxyz0123456789",
            "csk-abcdefghijklmnopqrstuvwxyz0123456789",
            "nvapi-abcdefghijklmnopqrstuvwxyz_0123456789-AB",
            "hf_abcdefghijklmnopqrstuvwxyzABCDEFGH",
        ] {
            let out = redact_secret_values(&format!("x {secret} y"));
            assert!(!out.contains(secret), "{secret} -> {out}");
        }
        assert_eq!(redact_secret_values("token validation_failed"), "token validation_failed");
        assert_eq!(redact_secret_values("Basic realm=\"x\""), "Basic realm=\"x\"");
        assert!(!looks_secret("payment_gateway_error"));
        assert!(!looks_secret("E_CARD_DECLINED_2"));
        assert!(looks_secret("a1b2c3d4e5f6a7b8c9d0"));
    }

    #[test]
    fn provider_keys_are_caught_in_context_and_ordinary_words_survive() {
        for text in [
            "GROQ_API_KEY=gsk_abcdefghijklmnopqrstuvwxyz0123456789",
            "{\"key\":\"csk-abcdefghijklmnopqrstuvwxyz0123456789\"}",
            "(csk-abcdefghijklmnopqrstuvwxyz0123456789)",
            "csk-abcdefghijklmnopqrstuvwxyz0123456789",
        ] {
            let out = redact_secret_values(text);
            assert!(!out.contains("abcdefghijklmnopqrstuvwxyz0123456789"), "{text} -> {out}");
        }
        for ok in ["task-abcdefghijklmnopqrstuvwxyz0123", "the hf_ prefix", "xai-short", "disk-abcdefghijklmnopqrstuvwxyz0123"] {
            assert_eq!(redact_secret_values(ok), ok, "{ok}");
        }
    }

    #[test]
    fn registered_literals_are_scrubbed_by_source_and_clearable() {
        // Process-wide state: use a source and values no other test touches.
        let secret = "literal-9f8e-test-value";
        set_literal_secrets("redact-test", [secret, "short"]);
        let out = redact_text(&format!("error from provider: {secret} rejected; short stays"));
        assert!(!out.contains(secret) && out.contains("short stays"), "{out}");
        let mut v = json!({"message": format!("bad key {secret}"), "n": 1});
        redact_json(&mut v);
        assert!(!v.to_string().contains(secret), "{v}");
        assert!(!scrub_literals(secret).contains("9f8e"));
        // Replacing the source's set drops the old value.
        set_literal_secrets("redact-test", Vec::<String>::new());
        assert_eq!(scrub_literals(secret), secret);
    }

    #[test]
    fn free_text_pairs() {
        let t = redact_text(r#"{"error":{"code":"payment_gateway_error","session_id":"s1","apiKey":"k-123","max_tokens": 100, "x":"#);
        assert!(t.contains(r#""code":"payment_gateway_error""#), "{t}");
        assert!(t.contains(r#""max_tokens": 100"#), "{t}");
        assert!(!t.contains("s1\"") && !t.contains("k-123"), "{t}");
        let h = redact_text("<p>Set-Cookie: sid=abc123; HttpOnly</p> code=payment_failed code=a1b2c3d4e5f6a7b8c9d0");
        assert!(!h.contains("abc123") && h.contains("code=payment_failed") && !h.contains("a1b2c3d4e5f6a7b8c9d0"), "{h}");
    }
}
