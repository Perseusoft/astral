//! `CHANGELOG.md`, compiled into the binary and parsed into release entries.
//!
//! The file is the repository's Keep a Changelog (see `cargo xtask bump`, which
//! writes the `## [X.Y.Z] - date` headings). It is embedded with `include_str!`
//! so the notes a build shows are exactly the notes that shipped with it — no
//! network, and nothing a server can change after the fact.
//!
//! Grammar handled:
//!
//! ```text
//! ## [0.1.11] - 2026-11-03      a release (date optional)
//! ## [Unreleased]              skipped: not a release
//! ### Added                    a section
//! - item text                  a bullet (`-` or `*`); indented lines continue it
//! [0.1.11]: https://…          link definitions: ignored
//! ```
//!
//! Bullet text has its inline Markdown removed — links become their text,
//! emphasis markers go — except code spans, which keep their backticks so the
//! UI can render them as code.

use serde::Serialize;

/// The repository's changelog, as of this build.
pub const EMBEDDED: &str = include_str!("../../../../CHANGELOG.md");

/// One `### Title` block of a release.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReleaseSection {
    /// "Added", "Changed", "Fixed", … as written.
    pub title: String,
    pub items: Vec<String>,
}

/// One released version.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReleaseEntry {
    /// Without a leading `v`, e.g. `0.1.11`.
    pub version: String,
    /// As written after the heading's ` - `, usually `YYYY-MM-DD`.
    pub date: Option<String>,
    pub sections: Vec<ReleaseSection>,
}

impl ReleaseEntry {
    /// The parsed version, if it is semver. Entries that are not are kept out
    /// of every version comparison.
    #[must_use]
    pub fn semver(&self) -> Option<semver::Version> {
        semver::Version::parse(&self.version).ok()
    }
}

/// `## [label] - date` → `(label, date)`.
fn release_heading(line: &str) -> Option<(&str, Option<&str>)> {
    let rest = line.strip_prefix("## ")?.trim();
    let rest = rest.strip_prefix('[')?;
    let end = rest.find(']')?;
    let label = rest[..end].trim();
    let date = rest[end + 1..]
        .trim()
        .trim_start_matches(['-', '–', '—'])
        .trim();
    Some((label, (!date.is_empty()).then_some(date)))
}

fn is_link_definition(line: &str) -> bool {
    let t = line.trim_start();
    t.starts_with('[') && t.contains("]: ")
}

/// Move a finished section into its entry, dropping it if it has no items.
fn close_section(entry: &mut Option<ReleaseEntry>, section: &mut Option<ReleaseSection>) {
    if let (Some(entry), Some(s)) = (entry.as_mut(), section.take()) {
        if !s.items.is_empty() {
            entry.sections.push(s);
        }
    }
}

/// Every released version in file order (newest first in a well-kept file).
/// `[Unreleased]` and headings that are not a version are skipped, and so are
/// empty sections.
#[must_use]
pub fn parse(text: &str) -> Vec<ReleaseEntry> {
    let mut entries: Vec<ReleaseEntry> = Vec::new();
    // `None` while inside a block we are not collecting (preamble, Unreleased).
    let mut current: Option<ReleaseEntry> = None;
    let mut section: Option<ReleaseSection> = None;

    for raw in text.lines() {
        let line = raw.trim_end();

        if line.starts_with("## ") {
            close_section(&mut current, &mut section);
            entries.extend(current.take());
            current = release_heading(line).and_then(|(label, date)| {
                let version = label.strip_prefix('v').unwrap_or(label);
                semver::Version::parse(version).ok().map(|_| ReleaseEntry {
                    version: version.to_owned(),
                    date: date.map(str::to_owned),
                    sections: Vec::new(),
                })
            });
            continue;
        }
        if current.is_none() {
            continue;
        }
        if let Some(title) = line.strip_prefix("### ") {
            close_section(&mut current, &mut section);
            section = Some(ReleaseSection { title: title.trim().to_owned(), items: Vec::new() });
            continue;
        }
        if is_link_definition(line) {
            continue;
        }

        let trimmed = line.trim_start();
        let bullet = trimmed.strip_prefix("- ").or_else(|| trimmed.strip_prefix("* "));
        if let Some(item) = bullet {
            // A bullet before any `###` lands in an untitled-section-turned-"Changed".
            let s = section.get_or_insert_with(|| ReleaseSection { title: "Changed".into(), items: Vec::new() });
            let item = strip_inline(item.trim());
            if !item.is_empty() {
                s.items.push(item);
            }
        } else if !trimmed.is_empty() && line.starts_with([' ', '\t']) {
            // Continuation of the previous bullet.
            if let Some(last) = section.as_mut().and_then(|s| s.items.last_mut()) {
                last.push(' ');
                last.push_str(&strip_inline(trimmed));
            }
        }
    }
    close_section(&mut current, &mut section);
    entries.extend(current.take());
    entries.retain(|e| !e.sections.is_empty());
    entries
}

/// Remove inline Markdown from one line of bullet text, keeping code spans
/// (with their backticks) untouched.
#[must_use]
pub fn strip_inline(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(tick) = rest.find('`') {
        out.push_str(&strip_outside_code(&rest[..tick]));
        let after = &rest[tick..];
        // Width of the opening run (`` ` `` or ``` `` ```), and its matching close.
        let run = after.len() - after.trim_start_matches('`').len();
        let fence = &after[..run];
        if let Some(close) = after[run..].find(fence) {
            let end = run + close + run;
            out.push_str(&after[..end]);
            rest = &after[end..];
        } else {
            // An unmatched backtick is just a character.
            out.push_str(fence);
            rest = &after[run..];
        }
    }
    out.push_str(&strip_outside_code(rest));
    out.trim().to_owned()
}

/// Links, images, autolinks, bold, italic (`*`), strikethrough and escapes.
/// Single underscores are left alone: `snake_case` is far more common in this
/// project's prose than `_emphasis_`.
fn strip_outside_code(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        match c {
            '\\' if i + 1 < chars.len() && chars[i + 1].is_ascii_punctuation() => {
                out.push(chars[i + 1]);
                i += 2;
            }
            '!' if chars.get(i + 1) == Some(&'[') => {
                // Image: keep its alt text like a link.
                i += 1;
            }
            '[' => {
                if let Some((label, next)) = link_at(&chars, i) {
                    out.push_str(&strip_outside_code(&label));
                    i = next;
                } else {
                    out.push(c);
                    i += 1;
                }
            }
            '<' => {
                let close = chars[i + 1..].iter().position(|&x| x == '>').map(|p| i + 1 + p);
                let inner: String = close.map(|e| chars[i + 1..e].iter().collect()).unwrap_or_default();
                if close.is_some() && (inner.starts_with("http://") || inner.starts_with("https://") || inner.starts_with("mailto:")) {
                    out.push_str(inner.trim_start_matches("mailto:"));
                    i = close.unwrap_or(i) + 1;
                } else {
                    out.push(c);
                    i += 1;
                }
            }
            '*' => i += 1,
            '_' if chars.get(i + 1) == Some(&'_') => i += 2,
            '~' if chars.get(i + 1) == Some(&'~') => i += 2,
            _ => {
                out.push(c);
                i += 1;
            }
        }
    }
    out
}

/// `[label](url)` or `[label][ref]` starting at `start` → (label, index after).
fn link_at(chars: &[char], start: usize) -> Option<(String, usize)> {
    let mut depth = 0usize;
    let mut close = None;
    for (offset, &c) in chars[start..].iter().enumerate() {
        match c {
            '[' => depth += 1,
            ']' => {
                depth -= 1;
                if depth == 0 {
                    close = Some(start + offset);
                    break;
                }
            }
            _ => {}
        }
    }
    let close = close?;
    let label: String = chars[start + 1..close].iter().collect();
    let end_char = match chars.get(close + 1) {
        Some('(') => ')',
        Some('[') => ']',
        _ => return None,
    };
    let end = chars[close + 2..].iter().position(|&c| c == end_char)? + close + 2;
    Some((label, end + 1))
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = "\
# Changelog

Intro paragraph with a [link](https://example.com).

## [Unreleased]

### Added

- Not released yet.

## [0.1.11] - 2026-11-03

### Added

- **Bold** and *italic* and a [link](https://x.y/z) and `code_span *kept*`.
- A bullet that wraps
  onto a second line.

### Fixed

* Star bullet.

### Removed

## [0.1.10] - 2026-10-21

### Fixed

- Menus.

## [0.1.0-alpha.1] - 2026-05-09

### Added

- First preview.

[Unreleased]: https://github.com/o/r/compare/v0.1.11...HEAD
[0.1.11]: https://github.com/o/r/compare/v0.1.10...v0.1.11
";

    #[test]
    fn releases_are_parsed_in_order_and_unreleased_is_skipped() {
        let entries = parse(SAMPLE);
        let versions: Vec<&str> = entries.iter().map(|e| e.version.as_str()).collect();
        assert_eq!(versions, ["0.1.11", "0.1.10", "0.1.0-alpha.1"]);
        assert_eq!(entries[0].date.as_deref(), Some("2026-11-03"));
    }

    #[test]
    fn sections_and_items_are_structured_and_empty_sections_dropped() {
        let e = &parse(SAMPLE)[0];
        let titles: Vec<&str> = e.sections.iter().map(|s| s.title.as_str()).collect();
        assert_eq!(titles, ["Added", "Fixed"]);
        assert_eq!(
            e.sections[0].items,
            [
                "Bold and italic and a link and `code_span *kept*`.",
                "A bullet that wraps onto a second line.",
            ]
        );
        assert_eq!(e.sections[1].items, ["Star bullet."]);
    }

    #[test]
    fn link_definitions_do_not_leak_into_the_last_release() {
        let last = parse(SAMPLE).pop().unwrap();
        assert_eq!(last.sections.len(), 1);
        assert_eq!(last.sections[0].items, ["First preview."]);
    }

    #[test]
    fn a_heading_without_a_date_and_with_a_v_prefix_parses() {
        let entries = parse("## [v1.2.3]\n### Fixed\n- A.\n## [not-a-version]\n### Fixed\n- B.\n");
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].version, "1.2.3");
        assert_eq!(entries[0].date, None);
    }

    #[test]
    fn inline_markdown_is_stripped_but_code_is_kept() {
        assert_eq!(strip_inline("see [the docs](https://a.b) now"), "see the docs now");
        assert_eq!(strip_inline("**bold** __also__ ~~gone~~"), "bold also gone");
        assert_eq!(strip_inline("keep `a*b*c` and ``x ` y``"), "keep `a*b*c` and ``x ` y``");
        assert_eq!(strip_inline("snake_case_names stay"), "snake_case_names stay");
        assert_eq!(strip_inline("an unmatched ` tick"), "an unmatched ` tick");
        assert_eq!(strip_inline("<https://astral.perseusoft.tech>"), "https://astral.perseusoft.tech");
        assert_eq!(strip_inline("a [ref link][1] and [plain] brackets"), "a ref link and [plain] brackets");
        assert_eq!(strip_inline(r"escaped \*star\*"), "escaped *star*");
    }

    #[test]
    fn camel_case_on_the_wire() {
        let json = serde_json::to_value(&parse(SAMPLE)[0]).unwrap();
        assert_eq!(json["version"], "0.1.11");
        assert_eq!(json["sections"][0]["title"], "Added");
        assert!(json["sections"][0]["items"].is_array());
    }

    /// The file this build embeds parses, every release in it has a semver
    /// version, and the build's own version is in it once released.
    #[test]
    fn the_embedded_changelog_parses() {
        let entries = parse(EMBEDDED);
        assert!(entries.len() >= 10, "expected the backfilled history, got {}", entries.len());
        assert!(entries.iter().all(|e| e.semver().is_some()));
        assert!(entries.iter().all(|e| e.date.is_some()), "every release carries a date");
        let versions: Vec<semver::Version> = entries.iter().filter_map(ReleaseEntry::semver).collect();
        assert!(versions.windows(2).all(|w| w[0] > w[1]), "releases must be newest first: {versions:?}");
        let current = semver::Version::parse(env!("CARGO_PKG_VERSION")).unwrap();
        assert!(
            versions.contains(&current),
            "CHANGELOG.md has no [{current}] section — bump with `cargo xtask bump`, which writes it"
        );
    }
}
