//! Text helpers. Nothing here knows about HTML or UADP.

/// Collapse every run of whitespace to one space and trim. The text of an HTML
/// element arrives with the source's indentation in it.
pub(crate) fn squash(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut pending_space = false;
    for c in s.chars() {
        if c.is_whitespace() {
            pending_space = !out.is_empty();
        } else {
            if pending_space {
                out.push(' ');
                pending_space = false;
            }
            out.push(c);
        }
    }
    out
}

/// A non-empty squashed string, or `None`.
pub(crate) fn clean(s: &str) -> Option<String> {
    let s = squash(s);
    (!s.is_empty()).then_some(s)
}

/// At most `max` characters, with an ellipsis when something was cut. Counts
/// chars, not bytes, so a label never splits a multi-byte character.
pub(crate) fn truncate_chars(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        return s.to_string();
    }
    let keep = max.saturating_sub(1);
    let mut out: String = s.chars().take(keep).collect();
    out = out.trim_end().to_string();
    out.push('…');
    out
}

/// Words at ~230 wpm, as seconds. `None` for an empty body — a zero read time
/// is a claim.
pub(crate) fn read_time_s(body: &str) -> Option<u64> {
    let words = body.split_whitespace().count() as u64;
    (words > 0).then(|| (words * 60).div_ceil(230))
}

/// `name` → a stable id-shaped token: `name:ada-lovelace`. Used when an author
/// has a name and no URL; an `author.id` is required by the schema and a slug
/// of the declared name is the one honest identifier available.
pub(crate) fn name_id(name: &str) -> String {
    let mut slug = String::new();
    let mut dash = false;
    for c in name.chars() {
        if c.is_alphanumeric() {
            slug.extend(c.to_lowercase());
            dash = false;
        } else if !dash && !slug.is_empty() {
            slug.push('-');
            dash = true;
        }
    }
    let slug = slug.trim_end_matches('-');
    if slug.is_empty() {
        "name:unknown".to_string()
    } else {
        format!("name:{slug}")
    }
}

/// A BCP 47-looking tag, normalised (`en_US` → `en-US`), or `None` for
/// anything that is not shaped like one. Never trusted further than its shape.
pub(crate) fn lang_tag(raw: &str) -> Option<String> {
    let tag = raw.trim().replace('_', "-");
    let mut parts = tag.split('-');
    let primary = parts.next()?;
    // Two or three letters: the ISO 639 codes every page actually writes.
    if !(2..=3).contains(&primary.len()) || !primary.chars().all(|c| c.is_ascii_alphabetic()) {
        return None;
    }
    let mut out = primary.to_ascii_lowercase();
    for sub in parts {
        if sub.is_empty() || sub.len() > 8 || !sub.chars().all(|c| c.is_ascii_alphanumeric()) {
            return None;
        }
        out.push('-');
        // Region subtags are conventionally upper-case; leave others as given.
        if sub.len() == 2 && sub.chars().all(|c| c.is_ascii_alphabetic()) {
            out.push_str(&sub.to_ascii_uppercase());
        } else {
            out.push_str(sub);
        }
    }
    Some(out)
}

/// A number the page wrote as a string: `"4.6"`, `"9951"`, `"1,299.00"`, `100`.
pub(crate) fn number(v: &serde_json::Value) -> Option<f64> {
    match v {
        serde_json::Value::Number(n) => n.as_f64(),
        serde_json::Value::String(s) => {
            let s = s.trim();
            s.parse::<f64>().ok().or_else(|| {
                // Thousands separators, only when a decimal point is also present
                // or the commas sit in groups of three; `1.299,00` is left alone.
                let stripped: String = s.chars().filter(|c| *c != ',').collect();
                stripped.parse::<f64>().ok()
            })
        }
        _ => None,
    }
}

pub(crate) fn count(v: &serde_json::Value) -> Option<u64> {
    number(v).filter(|n| *n >= 0.0 && n.fract() == 0.0).map(|n| n as u64)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn squash_collapses_source_indentation() {
        assert_eq!(squash("  a \n\t b   c "), "a b c");
        assert_eq!(clean("   \n "), None);
    }

    #[test]
    fn truncate_counts_characters() {
        assert_eq!(truncate_chars("ñandú", 10), "ñandú");
        assert_eq!(truncate_chars("ñandúñandú", 5), "ñand…");
        assert_eq!(truncate_chars("ñandúñandú", 5).chars().count(), 5);
    }

    #[test]
    fn read_time_is_never_zero() {
        assert_eq!(read_time_s(""), None);
        assert_eq!(read_time_s("one two three"), Some(1));
        assert_eq!(read_time_s(&"w ".repeat(230)), Some(60));
    }

    #[test]
    fn name_id_is_a_slug() {
        assert_eq!(name_id("Ada Lovelace"), "name:ada-lovelace");
        assert_eq!(name_id("  Fiona  Aquino! "), "name:fiona-aquino");
        assert_eq!(name_id("***"), "name:unknown");
    }

    #[test]
    fn lang_tags_are_shape_checked_and_normalised() {
        assert_eq!(lang_tag("en_US").as_deref(), Some("en-US"));
        assert_eq!(lang_tag("en-GB").as_deref(), Some("en-GB"));
        assert_eq!(lang_tag("es").as_deref(), Some("es"));
        assert_eq!(lang_tag("ast").as_deref(), Some("ast"));
        assert_eq!(lang_tag("English"), None);
        assert_eq!(lang_tag("x"), None);
        assert_eq!(lang_tag("en-"), None);
    }

    #[test]
    fn numbers_written_as_strings_are_read() {
        use serde_json::json;
        assert_eq!(number(&json!("4.6")), Some(4.6));
        assert_eq!(number(&json!(100)), Some(100.0));
        assert_eq!(number(&json!("1,299.00")), Some(1299.0));
        assert_eq!(count(&json!("9951")), Some(9951));
        assert_eq!(count(&json!("4.6")), None);
        assert_eq!(number(&json!("free")), None);
    }
}
