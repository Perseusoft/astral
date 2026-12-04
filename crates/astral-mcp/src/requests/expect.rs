//! Assertions on a response: status, `maxMs`, `contains`, headers and a
//! `jsonPath` subset (`$`, `.key`, `['key']`, `[n]`; `exists`, `equals`,
//! `notEquals`). No filters, wildcards or recursive descent: a path outside
//! the subset is an error at save time, not a silent pass.

use serde_json::Value;

use super::model::{Expect, HeaderCheck, JsonPathCheck, StatusItem, StatusSpec};

/// One path step.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Seg {
    Key(String),
    Index(usize),
}

/// Parse a path of the supported subset.
///
/// # Errors
///
/// Anything outside `$`, `.key`, `['key']`, `["key"]`, `[n]`.
pub fn parse_path(path: &str) -> Result<Vec<Seg>, String> {
    let unsupported = || format!("jsonPath {path:?} is not supported: use $, .key, ['key'] and [n] only (no wildcards, filters or ..)");
    let b = path.as_bytes();
    if b.first() != Some(&b'$') {
        return Err(format!("jsonPath {path:?} must start with $"));
    }
    let mut segs = Vec::new();
    let mut i = 1;
    while i < b.len() {
        match b[i] {
            b'.' => {
                let start = i + 1;
                let mut j = start;
                while j < b.len() && b[j] != b'.' && b[j] != b'[' {
                    j += 1;
                }
                let key = &path[start..j];
                if key.is_empty() || key == "*" || key.contains(['*', '?', '(', ')', '@', ',', ' ']) {
                    return Err(unsupported());
                }
                segs.push(Seg::Key(key.to_owned()));
                i = j;
            }
            b'[' => {
                let close = path[i..].find(']').map(|k| i + k).ok_or_else(unsupported)?;
                let inner = &path[i + 1..close];
                if let Some(q) = inner.chars().next().filter(|c| *c == '\'' || *c == '"') {
                    if inner.len() < 2 || !inner.ends_with(q) {
                        return Err(unsupported());
                    }
                    let key = &inner[1..inner.len() - 1];
                    if key.contains(q) || key.contains('\\') {
                        return Err(unsupported());
                    }
                    segs.push(Seg::Key(key.to_owned()));
                } else if !inner.is_empty() && inner.bytes().all(|c| c.is_ascii_digit()) {
                    segs.push(Seg::Index(inner.parse().map_err(|_| unsupported())?));
                } else {
                    return Err(unsupported());
                }
                i = close + 1;
            }
            _ => return Err(unsupported()),
        }
    }
    Ok(segs)
}

/// The value at `path`, `None` when a step is missing.
///
/// # Errors
///
/// The path is outside the subset.
pub fn json_path<'a>(v: &'a Value, path: &str) -> Result<Option<&'a Value>, String> {
    let mut cur = v;
    for s in parse_path(path)? {
        let next = match (&s, cur) {
            (Seg::Key(k), Value::Object(m)) => m.get(k),
            (Seg::Index(n), Value::Array(a)) => a.get(*n),
            _ => None,
        };
        match next {
            Some(n) => cur = n,
            None => return Ok(None),
        }
    }
    Ok(Some(cur))
}

impl Expect {
    /// Check that statuses and paths can be understood.
    ///
    /// # Errors
    ///
    /// A status that is not a code 100-599 or `"Nxx"`, a path outside the
    /// subset, a check that asserts nothing, `exists: false` with `equals`.
    pub fn validate(&self) -> Result<(), String> {
        match &self.status {
            None => {}
            Some(StatusSpec::One(i)) => check_item(i)?,
            Some(StatusSpec::Many(l)) => {
                if l.is_empty() {
                    return Err("expect.status list is empty".into());
                }
                l.iter().try_for_each(check_item)?;
            }
        }
        for c in &self.json_path {
            parse_path(&c.path)?;
            if c.exists.is_none() && c.equals.is_none() && c.not_equals.is_none() {
                return Err(format!("jsonPath {:?} asserts nothing: add exists, equals or notEquals", c.path));
            }
            if c.exists == Some(false) && (c.equals.is_some() || c.not_equals.is_some()) {
                return Err(format!("jsonPath {:?}: exists:false cannot be combined with equals or notEquals", c.path));
            }
        }
        for (h, c) in &self.headers {
            if c.contains.is_none() && c.equals.is_none() {
                return Err(format!("expect.headers.{h} asserts nothing: add contains or equals"));
            }
        }
        Ok(())
    }
}

fn check_item(i: &StatusItem) -> Result<(), String> {
    match i {
        StatusItem::Code(c) if (100..=599).contains(c) => Ok(()),
        StatusItem::Class(s) if class_digit(s).is_some() => Ok(()),
        StatusItem::Code(c) => Err(format!("expect.status {c} is not an HTTP status")),
        StatusItem::Class(s) => Err(format!("expect.status {s:?} is not a status class: use 2xx, 3xx, 4xx or 5xx")),
    }
}

fn class_digit(s: &str) -> Option<u16> {
    let b = s.as_bytes();
    (b.len() == 3 && (b'1'..=b'5').contains(&b[0]) && b[1..].eq_ignore_ascii_case(b"xx")).then(|| u16::from(b[0] - b'0'))
}

fn item_matches(i: &StatusItem, status: u16) -> bool {
    match i {
        StatusItem::Code(c) => *c == status,
        StatusItem::Class(s) => class_digit(s) == Some(status / 100),
    }
}

fn item_text(i: &StatusItem) -> String {
    match i {
        StatusItem::Code(c) => c.to_string(),
        StatusItem::Class(s) => s.to_ascii_lowercase(),
    }
}

/// `201,<800ms,contains,jsonPath×2,headers×1` for lists.
#[must_use]
pub fn expect_summary(e: &Expect) -> String {
    let mut p = Vec::new();
    match &e.status {
        Some(StatusSpec::One(i)) => p.push(item_text(i)),
        Some(StatusSpec::Many(l)) => p.push(l.iter().map(item_text).collect::<Vec<_>>().join("|")),
        None => {}
    }
    if let Some(ms) = e.max_ms {
        p.push(format!("<{ms}ms"));
    }
    if e.contains.is_some() {
        p.push("contains".into());
    }
    if !e.json_path.is_empty() {
        p.push(format!("jsonPath×{}", e.json_path.len()));
    }
    if !e.headers.is_empty() {
        p.push(format!("headers×{}", e.headers.len()));
    }
    p.join(",")
}

// ── evaluation ───────────────────────────────────────────────────────────────

/// What an expectation is checked against.
#[derive(Debug, Clone, Copy)]
pub struct ResponseView<'a> {
    pub status: u16,
    /// Header names in any case.
    pub headers: &'a [(String, String)],
    pub body: &'a str,
    /// The time to compare with `maxMs`: the median of a repeated run.
    pub ms: f64,
}

/// One checked assertion. `detail` never shows a value that looks secret.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct ExpectResult {
    pub check: String,
    pub pass: bool,
    pub detail: String,
}

impl ExpectResult {
    fn new(check: String, pass: bool, detail: String) -> Self {
        Self { check, pass, detail }
    }
}

/// `3/3` style tally.
#[must_use]
pub fn tally(results: &[ExpectResult]) -> (usize, usize) {
    (results.iter().filter(|r| r.pass).count(), results.len())
}

/// Evaluate every assertion; one result each, in a stable order.
#[must_use]
pub fn evaluate(e: &Expect, r: &ResponseView<'_>) -> Vec<ExpectResult> {
    let mut out = Vec::new();
    if let Some(s) = &e.status {
        let (items, text): (Vec<&StatusItem>, String) = match s {
            StatusSpec::One(i) => (vec![i], item_text(i)),
            StatusSpec::Many(l) => (l.iter().collect(), l.iter().map(item_text).collect::<Vec<_>>().join(" or ")),
        };
        let pass = items.iter().any(|i| item_matches(i, r.status));
        out.push(ExpectResult::new(format!("status {text}"), pass, format!("got {}", r.status)));
    }
    if let Some(max) = e.max_ms {
        #[allow(clippy::cast_precision_loss)]
        let pass = r.ms <= max as f64;
        out.push(ExpectResult::new(format!("time <= {max} ms"), pass, format!("got {:.0} ms", r.ms)));
    }
    if let Some(needle) = &e.contains {
        let pass = r.body.contains(needle.as_str());
        // The needle is the author's text; the body is never echoed.
        out.push(ExpectResult::new("body contains text".into(), pass, if pass { "found".into() } else { "not found in the body".into() }));
    }
    if !e.json_path.is_empty() {
        let parsed: Option<Value> = serde_json::from_str(r.body).ok();
        for c in &e.json_path {
            out.extend(json_checks(c, parsed.as_ref()));
        }
    }
    for (name, c) in &e.headers {
        out.extend(header_checks(name, c, r.headers));
    }
    out
}

fn header_checks(name: &str, c: &HeaderCheck, headers: &[(String, String)]) -> Vec<ExpectResult> {
    let found = headers.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str());
    let mut out = Vec::new();
    if let Some(n) = &c.contains {
        let pass = found.is_some_and(|v| v.to_ascii_lowercase().contains(&n.to_ascii_lowercase()));
        out.push(ExpectResult::new(format!("header {name} contains {n:?}"), pass, if found.is_some() { "header present".into() } else { "header missing".into() }));
    }
    if let Some(n) = &c.equals {
        let pass = found.is_some_and(|v| v == n);
        out.push(ExpectResult::new(format!("header {name} equals {n:?}"), pass, if found.is_some() { "header present".into() } else { "header missing".into() }));
    }
    out
}

fn json_checks(c: &JsonPathCheck, body: Option<&Value>) -> Vec<ExpectResult> {
    let mut out = Vec::new();
    let Some(body) = body else {
        // One failure per assertion, so the tally matches the file.
        for what in wanted(c) {
            out.push(ExpectResult::new(format!("{} {what}", c.path), false, "the body is not JSON".into()));
        }
        return out;
    };
    let found = match json_path(body, &c.path) {
        Ok(f) => f,
        Err(e) => {
            return wanted(c).into_iter().map(|what| ExpectResult::new(format!("{} {what}", c.path), false, e.clone())).collect();
        }
    };
    if let Some(want) = c.exists {
        let pass = found.is_some() == want;
        out.push(ExpectResult::new(format!("{} {}", c.path, if want { "exists" } else { "does not exist" }), pass, if found.is_some() { "present".into() } else { "missing".into() }));
    }
    if let Some(eq) = &c.equals {
        let pass = found.is_some_and(|f| json_eq(f, eq));
        out.push(ExpectResult::new(format!("{} equals {}", c.path, show(eq)), pass, describe(&c.path, found)));
    }
    if let Some(ne) = &c.not_equals {
        // A missing value is different from anything.
        let pass = !found.is_some_and(|f| json_eq(f, ne));
        out.push(ExpectResult::new(format!("{} not equals {}", c.path, show(ne)), pass, describe(&c.path, found)));
    }
    out
}

fn wanted(c: &JsonPathCheck) -> Vec<&'static str> {
    let mut w = Vec::new();
    if c.exists.is_some() {
        w.push("exists");
    }
    if c.equals.is_some() {
        w.push("equals");
    }
    if c.not_equals.is_some() {
        w.push("not equals");
    }
    w
}

/// Numbers compare by value (`1` equals `1.0`); everything else structurally.
fn json_eq(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => x == y || x.as_f64() == y.as_f64(),
        (Value::Array(x), Value::Array(y)) => x.len() == y.len() && x.iter().zip(y).all(|(p, q)| json_eq(p, q)),
        (Value::Object(x), Value::Object(y)) => x.len() == y.len() && x.iter().all(|(k, p)| y.get(k).is_some_and(|q| json_eq(p, q))),
        _ => a == b,
    }
}

/// An expected value for a check name, short.
fn show(v: &Value) -> String {
    let s = v.to_string();
    if s.chars().count() > 60 { format!("{}…", s.chars().take(60).collect::<String>()) } else { s }
}

/// What was found, without echoing a secret: numbers, booleans, null and
/// short non-secret strings are shown; the rest by type and size.
fn describe(path: &str, found: Option<&Value>) -> String {
    let last_key = path.rsplit(['.', '[']).next().unwrap_or("").trim_matches(['\'', '"', ']']);
    match found {
        None => "missing".into(),
        Some(Value::Null) => "got null".into(),
        Some(Value::Bool(b)) => format!("got {b}"),
        Some(Value::Number(n)) => format!("got {n}"),
        Some(Value::String(s)) if s.chars().count() <= 40 && !crate::redact::looks_secret(s) && !crate::redact::is_sensitive_body_key(last_key) => format!("got {}", show(&Value::String(s.clone()))),
        Some(Value::String(s)) => format!("got a string of {} characters", s.chars().count()),
        Some(Value::Array(a)) => format!("got an array of {}", a.len()),
        Some(Value::Object(m)) => format!("got an object with {} keys", m.len()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn exp(v: Value) -> Expect {
        let e: Expect = serde_json::from_value(v).unwrap();
        e.validate().unwrap();
        e
    }

    fn view<'a>(status: u16, body: &'a str, headers: &'a [(String, String)], ms: f64) -> ResponseView<'a> {
        ResponseView { status, headers, body, ms }
    }

    fn passes(e: &Expect, v: &ResponseView<'_>) -> Vec<bool> {
        evaluate(e, v).iter().map(|r| r.pass).collect()
    }

    #[test]
    fn path_subset_parses() {
        assert_eq!(parse_path("$").unwrap(), vec![]);
        assert_eq!(parse_path("$.a.b[0]['c d'][\"e\"]").unwrap(), vec![Seg::Key("a".into()), Seg::Key("b".into()), Seg::Index(0), Seg::Key("c d".into()), Seg::Key("e".into())]);
        for bad in ["a.b", "$..a", "$.a[*]", "$.a[?(@.x)]", "$.a[1:2]", "$.", "$.a[", "$.a[-1]", "$['a]", "$.*", "$.a,b"] {
            assert!(parse_path(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn json_path_exists_equals_not_equals_with_arrays() {
        let body = r#"{"id":"o-1","status":"pending","qty":2,"price":2.0,"items":[{"sku":"A"},{"sku":"B"}],"deletedAt":null,"a b":{"c":true}}"#;
        let e = exp(json!({"jsonPath": [
            {"path":"$.id","exists":true},
            {"path":"$.status","equals":"pending"},
            {"path":"$.status","notEquals":"shipped"},
            {"path":"$.qty","equals":2.0},
            {"path":"$.price","equals":2},
            {"path":"$.items[1].sku","equals":"B"},
            {"path":"$.items[0]","equals":{"sku":"A"}},
            {"path":"$.items","equals":[{"sku":"A"},{"sku":"B"}]},
            {"path":"$['a b'].c","equals":true},
            {"path":"$.deletedAt","equals":null},
            {"path":"$.deletedAt","exists":true},
            {"path":"$.nope","exists":false},
            {"path":"$.nope","notEquals":"x"},
            {"path":"$.items[2]","exists":false}
        ]}));
        let r = view(200, body, &[], 1.0);
        assert!(passes(&e, &r).iter().all(|p| *p), "{:#?}", evaluate(&e, &r));
        let bad = exp(json!({"jsonPath": [
            {"path":"$.nope","exists":true},
            {"path":"$.status","equals":"shipped"},
            {"path":"$.status","notEquals":"pending"},
            {"path":"$.items[5]","equals":1},
            {"path":"$.id","exists":false},
            {"path":"$.nope","equals":null}
        ]}));
        assert_eq!(passes(&bad, &r), vec![false; 6]);
    }

    #[test]
    fn json_path_on_a_non_json_body_fails_every_assertion() {
        let e = exp(json!({"jsonPath": [{"path":"$.a","exists":true,"equals":1}]}));
        let res = evaluate(&e, &view(200, "<html>", &[], 1.0));
        assert_eq!(res.len(), 2);
        assert!(res.iter().all(|r| !r.pass && r.detail.contains("not JSON")));
    }

    #[test]
    fn status_number_class_and_list() {
        let h: &[(String, String)] = &[];
        assert_eq!(passes(&exp(json!({"status": 201})), &view(201, "", h, 0.0)), vec![true]);
        assert_eq!(passes(&exp(json!({"status": 201})), &view(200, "", h, 0.0)), vec![false]);
        assert_eq!(passes(&exp(json!({"status": "2xx"})), &view(204, "", h, 0.0)), vec![true]);
        assert_eq!(passes(&exp(json!({"status": "2XX"})), &view(301, "", h, 0.0)), vec![false]);
        let list = exp(json!({"status": [200, "3xx", 404]}));
        for (s, ok) in [(200, true), (302, true), (404, true), (500, false), (201, false)] {
            assert_eq!(passes(&list, &view(s, "", h, 0.0)), vec![ok], "{s}");
        }
        for bad in [json!({"status": "6xx"}), json!({"status": "20x"}), json!({"status": 99}), json!({"status": []})] {
            let e: Expect = serde_json::from_value(bad).unwrap();
            assert!(e.validate().is_err());
        }
    }

    #[test]
    fn max_ms_compares_the_given_time_which_callers_set_to_the_median() {
        let e = exp(json!({"maxMs": 800}));
        let h: &[(String, String)] = &[];
        assert_eq!(passes(&e, &view(200, "", h, 800.0)), vec![true]);
        assert_eq!(passes(&e, &view(200, "", h, 800.4)), vec![false]);
        // 10 runs: one slow outlier does not fail the median, which is what maxMs sees.
        let samples = [100.0, 110.0, 105.0, 120.0, 95.0, 2000.0, 101.0, 99.0, 102.0, 98.0];
        let st = super::super::stats::Stats::of(&samples).unwrap();
        assert_eq!(passes(&e, &view(200, "", h, st.median)), vec![true]);
        assert_eq!(passes(&e, &view(200, "", h, st.max)), vec![false]);
    }

    #[test]
    fn contains_and_headers() {
        let hs = vec![("Content-Type".to_owned(), "application/json; charset=utf-8".to_owned())];
        let e = exp(json!({"contains": "pending", "headers": {"content-type": {"contains": "JSON"}, "x-missing": {"equals": "a"}, "Content-Type": {"equals": "text/html"}}}));
        let res = evaluate(&e, &view(200, r#"{"s":"pending"}"#, &hs, 1.0));
        let by: Vec<(&str, bool)> = res.iter().map(|r| (r.check.as_str(), r.pass)).collect();
        assert_eq!(
            by,
            vec![
                ("body contains text", true),
                ("header Content-Type equals \"text/html\"", false),
                ("header content-type contains \"JSON\"", true),
                ("header x-missing equals \"a\"", false)
            ]
        );
        assert!(!passes(&exp(json!({"contains": "zzz"})), &view(200, "abc", &hs, 1.0))[0]);
    }

    #[test]
    fn details_do_not_echo_secret_looking_values() {
        let body = r#"{"token":"abcdEFGH1234ijklMNOP5678","note":"ready","apiKey":"short"}"#;
        let e = exp(json!({"jsonPath": [{"path":"$.token","equals":"x"},{"path":"$.note","equals":"x"},{"path":"$.apiKey","equals":"x"}]}));
        let res = evaluate(&e, &view(200, body, &[], 1.0));
        assert!(!res[0].detail.contains("abcdEFGH"), "{:?}", res[0]);
        assert_eq!(res[1].detail, "got \"ready\"");
        assert!(!res[2].detail.contains("short"), "{:?}", res[2]);
    }

    #[test]
    fn validation_rejects_empty_checks() {
        for bad in [
            json!({"jsonPath": [{"path":"$.a"}]}),
            json!({"jsonPath": [{"path":"$.a","exists":false,"equals":1}]}),
            json!({"jsonPath": [{"path":"$..a","exists":true}]}),
            json!({"headers": {"x": {}}}),
        ] {
            let e: Expect = serde_json::from_value(bad).unwrap();
            assert!(e.validate().is_err());
        }
    }

    #[test]
    fn tally_counts() {
        let e = exp(json!({"status": 200, "contains": "x"}));
        let res = evaluate(&e, &view(200, "abc", &[], 0.0));
        assert_eq!(tally(&res), (1, 2));
    }
}
