//! `snapshot_diff`: what changed in a tab since this session's last snapshot.
//!
//! Works on the snapshot text itself. Refs are stable within a document
//! (`agent.js` never renumbers), so an element line is keyed by its ref: same
//! ref and same line = unchanged, same ref and a different line = changed
//! (new name, value or state), a ref only on one side = added or removed. A
//! line with no ref (text, options) is keyed by the ref of the element it sits
//! under plus its content; a text removed and a text added under the same
//! element pair up as one change.

// Product names (WebKit, WebDriver, AppKit) are prose here, not identifiers.
#![allow(clippy::doc_markdown)]

use std::collections::{HashMap, HashSet};
use std::fmt::Write as _;

#[derive(Debug, Clone, PartialEq, Eq)]
struct Line {
    depth: usize,
    /// The line without its indentation, `- ` and child marker.
    content: String,
    ref_: Option<String>,
    /// Ref of the nearest element line above at a lower depth.
    parent: Option<String>,
    key: String,
}

fn ref_in(content: &str) -> Option<String> {
    let i = content.find("[ref=e")?;
    let rest = &content[i + 5..];
    let end = rest.find(']')?;
    let r = &rest[..end];
    (r.len() > 1 && r[1..].chars().all(|c| c.is_ascii_digit())).then(|| r.to_owned())
}

fn parse(tree: &str) -> Vec<Line> {
    let raw: Vec<(usize, &str)> = tree
        .lines()
        .filter_map(|l| {
            let trimmed = l.trim_start_matches(' ');
            let depth = (l.len() - trimmed.len()) / 2;
            trimmed.strip_prefix("- ").map(|c| (depth, c))
        })
        .collect();
    let mut out = Vec::with_capacity(raw.len());
    // Stack of (depth, ref) of open element lines.
    let mut stack: Vec<(usize, Option<String>)> = Vec::new();
    let mut seen: HashMap<String, usize> = HashMap::new();
    for (i, (depth, content)) in raw.iter().enumerate() {
        let has_kids = raw.get(i + 1).is_some_and(|(d, _)| d > depth);
        let content = if has_kids { content.strip_suffix(':').unwrap_or(content) } else { content };
        while stack.last().is_some_and(|(d, _)| d >= depth) {
            stack.pop();
        }
        let parent = stack.iter().rev().find_map(|(_, r)| r.clone());
        let ref_ = if content.starts_with("text: ") { None } else { ref_in(content) };
        let key = if let Some(r) = &ref_ {
            r.clone()
        } else {
            let base = format!("{}\u{1f}{content}", parent.as_deref().unwrap_or("root"));
            let n = seen.entry(base.clone()).or_insert(0);
            *n += 1;
            format!("{base}\u{1f}{n}")
        };
        stack.push((*depth, ref_.clone()));
        out.push(Line { depth: *depth, content: content.to_owned(), ref_, parent, key });
    }
    out
}

/// The changes between two snapshots of the same document.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Diff {
    /// New lines, in tree order, indented relative to the first added line
    /// of their run, each run headed by where it went.
    pub added: Vec<String>,
    pub removed: Vec<String>,
    /// `old → new` for elements whose line changed, and texts that changed
    /// under the same element.
    pub changed: Vec<String>,
}

impl Diff {
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.added.is_empty() && self.removed.is_empty() && self.changed.is_empty()
    }

    /// Text for the agent, at most `max_lines` change lines.
    #[must_use]
    pub fn render(&self, max_lines: usize) -> String {
        if self.is_empty() {
            return "no changes since your last snapshot of this tab".into();
        }
        let mut s = format!("{} added, {} removed, {} changed", self.added.iter().filter(|l| l.starts_with("+ ")).count(), self.removed.len(), self.changed.len());
        let mut n = 0;
        let mut more = 0;
        for (sigil, lines) in [("", &self.changed), ("", &self.removed), ("", &self.added)] {
            for l in lines {
                if n >= max_lines {
                    more += 1;
                    continue;
                }
                let _ = write!(s, "\n{sigil}{l}");
                n += 1;
            }
        }
        if more > 0 {
            let _ = write!(s, "\n… {more} more change lines: take a full snapshot");
        }
        s
    }
}

fn place(parent: Option<&String>) -> String {
    parent.map_or_else(|| " (at the top)".to_owned(), |p| format!(" (in {p})"))
}

/// Compare two snapshot trees of one document.
#[must_use]
pub fn diff(old: &str, new: &str) -> Diff {
    let a = parse(old);
    let b = parse(new);
    let a_by: HashMap<&str, &Line> = a.iter().map(|l| (l.key.as_str(), l)).collect();
    let b_keys: HashSet<&str> = b.iter().map(|l| l.key.as_str()).collect();
    let mut d = Diff::default();

    // Changed elements: same ref, different line or a new parent.
    for l in &b {
        if let (Some(r), Some(old_l)) = (&l.ref_, a_by.get(l.key.as_str())) {
            if old_l.content != l.content {
                d.changed.push(format!("~ {} → {}", old_l.content, l.content));
            } else if old_l.parent != l.parent {
                d.changed.push(format!("~ {r} moved{}", place(l.parent.as_ref())));
            }
        }
    }

    // Removed: keys only in `a`. Texts are held back to pair with added ones.
    let mut removed_text: HashMap<Option<String>, Vec<&Line>> = HashMap::new();
    let removed_keys: HashSet<&str> = a.iter().filter(|l| !b_keys.contains(l.key.as_str())).map(|l| l.key.as_str()).collect();
    for l in &a {
        if !removed_keys.contains(l.key.as_str()) {
            continue;
        }
        // A line under an element that is itself removed goes with it.
        let parent_gone = l.parent.as_deref().is_some_and(|p| removed_keys.contains(p));
        if l.ref_.is_none() && !parent_gone {
            removed_text.entry(l.parent.clone()).or_default().push(l);
        } else if !parent_gone {
            d.removed.push(format!("- {}{}", l.content, place(l.parent.as_ref())));
        }
    }

    // Added: keys only in `b`, in tree order, nested runs indented.
    let added_keys: HashSet<&str> = b.iter().filter(|l| !a_by.contains_key(l.key.as_str())).map(|l| l.key.as_str()).collect();
    let mut run_base: Option<usize> = None;
    for l in &b {
        if !added_keys.contains(l.key.as_str()) {
            run_base = None;
            continue;
        }
        let parent_added = l.parent.as_deref().is_some_and(|p| added_keys.contains(p));
        if let (true, Some(base)) = (parent_added, run_base) {
            d.added.push(format!("  {}{}", "  ".repeat(l.depth.saturating_sub(base + 1)), l.content));
            continue;
        }
        if l.ref_.is_none() {
            if let Some(old) = removed_text.get_mut(&l.parent).and_then(|v| (!v.is_empty()).then(|| v.remove(0))) {
                d.changed.push(format!("~ {} → {}{}", old.content, l.content, place(l.parent.as_ref())));
                run_base = None;
                continue;
            }
        }
        d.added.push(format!("+ {}{}", l.content, place(l.parent.as_ref())));
        run_base = Some(l.depth);
    }
    for (parent, rest) in removed_text {
        for l in rest {
            d.removed.push(format!("- {}{}", l.content, place(parent.as_ref())));
        }
    }
    d.removed.sort();
    d
}

#[cfg(test)]
mod tests {
    use super::*;

    const OLD: &str = "- document \"T\" [url=https://a/]\n  - navigation \"Main\" [ref=e1]:\n    - link \"Home\" [ref=e2] [url=/]\n  - textbox \"Email\" [ref=e3]\n  - list [ref=e4]:\n    - link \"Old story\" [ref=e5] [url=/1]\n    - text: 3 comments\n  - button \"Load more\" [ref=e6]";

    #[test]
    fn identical_snapshots_have_no_changes() {
        let d = diff(OLD, OLD);
        assert!(d.is_empty());
        assert_eq!(d.render(50), "no changes since your last snapshot of this tab");
    }

    #[test]
    fn values_states_and_texts_change_in_place() {
        let new = OLD
            .replace("textbox \"Email\" [ref=e3]", "textbox \"Email\" [focused] [ref=e3]: \"a@b.c\"")
            .replace("text: 3 comments", "text: 4 comments");
        let d = diff(OLD, &new);
        assert!(d.added.is_empty() && d.removed.is_empty(), "{d:?}");
        assert_eq!(d.changed.len(), 2, "{d:?}");
        assert!(d.changed.iter().any(|c| c.contains("textbox \"Email\" [ref=e3] → textbox \"Email\" [focused] [ref=e3]: \"a@b.c\"")));
        assert!(d.changed.iter().any(|c| c.contains("text: 3 comments → text: 4 comments (in e4)")));
    }

    #[test]
    fn added_subtrees_are_one_run_under_their_parent_and_removals_name_where_they_were() {
        let new = OLD
            .replace("    - link \"Old story\" [ref=e5] [url=/1]\n    - text: 3 comments\n", "    - text: 3 comments\n    - listitem [ref=e7]:\n      - link \"New story\" [ref=e8] [url=/2]\n      - text: 0 comments\n");
        let d = diff(OLD, &new);
        assert_eq!(d.removed, vec!["- link \"Old story\" [ref=e5] [url=/1] (in e4)".to_owned()]);
        assert_eq!(d.added, vec!["+ listitem [ref=e7] (in e4)".to_owned(), "  link \"New story\" [ref=e8] [url=/2]".to_owned(), "  text: 0 comments".to_owned()]);
        let r = d.render(50);
        assert!(r.starts_with("1 added, 1 removed, 0 changed"), "{r}");
    }

    #[test]
    fn a_removed_container_does_not_list_its_children() {
        let new = OLD.replace("  - list [ref=e4]:\n    - link \"Old story\" [ref=e5] [url=/1]\n    - text: 3 comments\n", "");
        let d = diff(OLD, &new);
        assert_eq!(d.removed, vec!["- list [ref=e4] (at the top)".to_owned()], "{d:?}");
    }

    #[test]
    fn a_ref_under_a_new_parent_is_a_move() {
        let new = OLD.replace("  - button \"Load more\" [ref=e6]", "  - dialog [ref=e9]:\n    - button \"Load more\" [ref=e6]");
        let d = diff(OLD, &new);
        assert!(d.changed.iter().any(|c| c == "~ e6 moved (in e9)"), "{d:?}");
        assert_eq!(d.added, vec!["+ dialog [ref=e9] (at the top)".to_owned()]);
    }

    #[test]
    fn render_caps_the_lines() {
        let many = (0..100).fold(String::new(), |mut s, i| {
            let _ = write!(s, "\n  - button \"b{i}\" [ref=e{}]", 100 + i);
            s
        });
        let d = diff(OLD, &format!("{OLD}{many}"));
        let r = d.render(10);
        assert!(r.contains("100 added"));
        assert!(r.contains("… 90 more change lines"));
    }

    #[test]
    fn repeated_identical_texts_are_counted_not_merged() {
        let old = "- list [ref=e1]:\n  - text: |\n  - link \"a\" [ref=e2]\n  - text: |";
        let new = "- list [ref=e1]:\n  - text: |\n  - link \"a\" [ref=e2]\n  - text: |\n  - text: |";
        let d = diff(old, new);
        assert_eq!(d.added, vec!["+ text: | (in e1)".to_owned()]);
    }
}
