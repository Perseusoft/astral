//! Netscape bookmark files (`<!DOCTYPE NETSCAPE-Bookmark-file-1>`): the format
//! every browser exports and imports.
//!
//! The format is not well-formed HTML — `<DT>` and `<p>` are never closed, and
//! some exporters emit stray `<DL>`s — so it is read with a small tag scanner
//! rather than an HTML tree builder, the way browsers' own importers read it:
//! an `<H3>` names the folder whose contents are the next `<DL>`, an `<A>` is a
//! bookmark in the innermost open `<DL>`, `</DL>` closes a folder. Everything
//! else (`<DD>` descriptions, `<HR>` separators, `<p>`, `<TITLE>`, `<H1>`) is
//! ignored.

use std::fmt::Write as _;

use super::{BookmarkError, BookmarkNode, ImportNode, Kind, Result, BOOKMARKS_BAR_ID, OTHER_BOOKMARKS_ID};

/// Deeper folders than this are flattened into their ancestor at this depth.
const MAX_DEPTH: usize = 64;

/// One open `<DL>` being filled.
struct Frame {
    /// `None` for the file's top level and for an anonymous `<DL>`, whose
    /// contents merge into the parent when it closes.
    header: Option<(String, Option<i64>)>,
    items: Vec<ImportNode>,
}

/// Parse a Netscape bookmark file into its top-level nodes.
///
/// # Errors
/// `Parse` if the text holds no `<DL>` and no `<A HREF>`: not a bookmark file.
pub fn parse(html: &str) -> Result<Vec<ImportNode>> {
    let mut frames = vec![Frame { header: None, items: Vec::new() }];
    let mut root_opened = false;
    let mut pending_folder: Option<(String, Option<i64>)> = None;
    let mut saw_structure = false;

    let mut rest = html;
    while let Some(lt) = rest.find('<') {
        rest = &rest[lt..];
        if let Some(after) = rest.strip_prefix("<!--") {
            rest = after.find("-->").map_or("", |end| &after[end + 3..]);
            continue;
        }
        let Some(tag) = Tag::read(rest) else {
            rest = &rest[1..];
            continue;
        };
        rest = &rest[tag.len..];
        match (tag.name.as_str(), tag.closing) {
            ("h3", false) => {
                let (text, after) = text_until(rest, "h3");
                rest = after;
                pending_folder = Some((text, tag.attr("add_date").and_then(seconds_to_ms)));
            }
            ("a", false) => {
                let (text, after) = text_until(rest, "a");
                rest = after;
                if let Some(href) = tag.attr("href") {
                    saw_structure = true;
                    let icon = tag.attr("icon_uri").or_else(|| tag.attr("icon")).map(str::to_owned);
                    let link = ImportNode::Link {
                        title: text,
                        url: href.trim().to_owned(),
                        added_at: tag.attr("add_date").and_then(seconds_to_ms),
                        icon,
                    };
                    if let Some(top) = frames.last_mut() {
                        top.items.push(link);
                    }
                }
                // An `<A>` between an `<H3>` and its `<DL>` means the H3 was
                // an empty folder without one.
                pending_folder = None;
            }
            ("dl", false) => {
                saw_structure = true;
                match pending_folder.take() {
                    Some(header) if frames.len() < MAX_DEPTH => {
                        frames.push(Frame { header: Some(header), items: Vec::new() });
                    }
                    None if !root_opened => root_opened = true,
                    // Too deep, or a `<DL>` with no `<H3>`: its contents merge
                    // into the enclosing folder.
                    _ => frames.push(Frame { header: None, items: Vec::new() }),
                }
            }
            ("dl", true) => close_frame(&mut frames),
            _ => {}
        }
    }
    while frames.len() > 1 {
        close_frame(&mut frames);
    }
    if !saw_structure {
        return Err(BookmarkError::Parse("not a Netscape bookmark file".into()));
    }
    Ok(frames.pop().map(|f| f.items).unwrap_or_default())
}

fn close_frame(frames: &mut Vec<Frame>) {
    if frames.len() <= 1 {
        return;
    }
    let Some(frame) = frames.pop() else { return };
    let Some(parent) = frames.last_mut() else { return };
    match frame.header {
        Some((title, added_at)) => parent.items.push(ImportNode::Folder { title, added_at, children: frame.items }),
        None => parent.items.extend(frame.items),
    }
}

/// A start or end tag with lowercase name and attributes.
struct Tag {
    name: String,
    closing: bool,
    attrs: Vec<(String, String)>,
    /// Bytes consumed, `<` to `>` inclusive.
    len: usize,
}

impl Tag {
    fn read(s: &str) -> Option<Tag> {
        let bytes = s.as_bytes();
        let mut i = 1;
        let closing = bytes.get(i) == Some(&b'/');
        if closing {
            i += 1;
        }
        let name_start = i;
        while i < bytes.len() && bytes[i].is_ascii_alphanumeric() {
            i += 1;
        }
        if i == name_start {
            // `<!DOCTYPE …>`, `<?xml …>`, or a stray `<` in text: skip to `>`.
            let end = s.find('>')?;
            return Some(Tag { name: String::new(), closing: false, attrs: Vec::new(), len: end + 1 });
        }
        let name = s[name_start..i].to_ascii_lowercase();
        let mut attrs = Vec::new();
        loop {
            while i < bytes.len() && (bytes[i].is_ascii_whitespace() || bytes[i] == b'/') {
                i += 1;
            }
            match bytes.get(i) {
                None => return None,
                Some(b'>') => return Some(Tag { name, closing, attrs, len: i + 1 }),
                Some(_) => {}
            }
            let key_start = i;
            while i < bytes.len() && !bytes[i].is_ascii_whitespace() && !matches!(bytes[i], b'=' | b'>' | b'/') {
                i += 1;
            }
            let key = s[key_start..i].to_ascii_lowercase();
            while i < bytes.len() && bytes[i].is_ascii_whitespace() {
                i += 1;
            }
            let mut value = String::new();
            if bytes.get(i) == Some(&b'=') {
                i += 1;
                while i < bytes.len() && bytes[i].is_ascii_whitespace() {
                    i += 1;
                }
                if let Some(&q @ (b'"' | b'\'')) = bytes.get(i) {
                    let start = i + 1;
                    let end = s[start..].find(char::from(q)).map_or(s.len(), |e| start + e);
                    value = decode_entities(&s[start..end]);
                    i = (end + 1).min(s.len());
                } else {
                    let start = i;
                    while i < bytes.len() && !bytes[i].is_ascii_whitespace() && bytes[i] != b'>' {
                        i += 1;
                    }
                    value = decode_entities(&s[start..i]);
                }
            }
            if !key.is_empty() {
                attrs.push((key, value));
            }
        }
    }

    fn attr(&self, name: &str) -> Option<&str> {
        self.attrs.iter().find(|(k, _)| k == name).map(|(_, v)| v.as_str())
    }
}

/// The text up to `</name>` (tags inside dropped, entities decoded, whitespace
/// collapsed), and what follows it. A missing end tag ends the text at the
/// next tag, so one broken entry cannot swallow the rest of the file.
fn text_until<'a>(s: &'a str, name: &str) -> (String, &'a str) {
    let bytes = s.as_bytes();
    let mut from = 0;
    // Scanned tag by tag rather than by lowercasing the rest of the file,
    // which would make a large file quadratic.
    let (body_end, after_start) = loop {
        let Some(offset) = s[from..].find('<') else { break (s.len(), s.len()) };
        let at = from + offset;
        let tail = &bytes[at + 1..];
        if tail.first() == Some(&b'/') && starts_with_tag(&tail[1..], name.as_bytes()) {
            let end = s[at..].find('>').map_or(s.len(), |e| at + e + 1);
            break (at, end);
        }
        let structural = [&b"dt"[..], b"dl", b"h3", b"a"];
        if structural.iter().any(|t| starts_with_tag(tail, t)) || (tail.first() == Some(&b'/') && starts_with_tag(&tail[1..], b"dl")) {
            break (at, at);
        }
        from = at + 1;
    };
    let body = &s[..body_end];
    let after = &s[after_start..];
    let mut text = String::new();
    let mut in_tag = false;
    for c in body.chars() {
        match c {
            '<' => in_tag = true,
            '>' => in_tag = false,
            c if !in_tag => text.push(c),
            _ => {}
        }
    }
    let text = decode_entities(&text);
    (text.split_whitespace().collect::<Vec<_>>().join(" "), after)
}

/// `bytes` begins with tag name `name` (case-insensitive) and the name ends there.
fn starts_with_tag(bytes: &[u8], name: &[u8]) -> bool {
    bytes.len() >= name.len()
        && bytes[..name.len()].eq_ignore_ascii_case(name)
        && bytes.get(name.len()).is_none_or(|b| !b.is_ascii_alphanumeric())
}

fn seconds_to_ms(raw: &str) -> Option<i64> {
    let secs: i64 = raw.trim().parse().ok()?;
    // Some exporters write microseconds (Firefox's PRTime) here.
    let secs = if secs > 100_000_000_000 { secs / 1_000_000 } else { secs };
    secs.checked_mul(1000)
}

fn decode_entities(s: &str) -> String {
    if !s.contains('&') {
        return s.to_owned();
    }
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(amp) = rest.find('&') {
        out.push_str(&rest[..amp]);
        rest = &rest[amp..];
        let decoded = rest.find(';').filter(|&semi| semi <= 10).and_then(|semi| {
            let entity = &rest[1..semi];
            let c = match entity {
                "amp" => Some('&'),
                "lt" => Some('<'),
                "gt" => Some('>'),
                "quot" => Some('"'),
                "apos" => Some('\''),
                "nbsp" => Some(' '),
                _ => entity
                    .strip_prefix("#x")
                    .or_else(|| entity.strip_prefix("#X"))
                    .and_then(|h| u32::from_str_radix(h, 16).ok())
                    .or_else(|| entity.strip_prefix('#').and_then(|d| d.parse().ok()))
                    .and_then(char::from_u32),
            };
            c.map(|c| (c, semi))
        });
        if let Some((c, semi)) = decoded {
            out.push(c);
            rest = &rest[semi + 1..];
        } else {
            out.push('&');
            rest = &rest[1..];
        }
    }
    out.push_str(rest);
    out
}

fn escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            c => out.push(c),
        }
    }
    out
}

/// Write the live tree (`[bar, other]`) as a Netscape bookmark file, the way
/// Chrome does: the bar as a `PERSONAL_TOOLBAR_FOLDER`, the contents of Other
/// bookmarks at the top level. Returns the file and how many bookmarks it holds.
#[must_use]
pub fn write(tree: &[BookmarkNode]) -> (String, usize) {
    let mut out = String::from(
        "<!DOCTYPE NETSCAPE-Bookmark-file-1>\n\
         <!-- This is an automatically generated file.\n     It will be read and overwritten.\n     DO NOT EDIT! -->\n\
         <META HTTP-EQUIV=\"Content-Type\" CONTENT=\"text/html; charset=UTF-8\">\n\
         <TITLE>Bookmarks</TITLE>\n<H1>Bookmarks</H1>\n<DL><p>\n",
    );
    let mut count = 0;
    for root in tree {
        if root.bookmark.id == BOOKMARKS_BAR_ID {
            write_node(&mut out, root, 1, true, &mut count);
        } else if root.bookmark.id == OTHER_BOOKMARKS_ID {
            for child in &root.children {
                write_node(&mut out, child, 1, false, &mut count);
            }
        } else {
            write_node(&mut out, root, 1, false, &mut count);
        }
    }
    out.push_str("</DL><p>\n");
    (out, count)
}

fn write_node(out: &mut String, node: &BookmarkNode, depth: usize, toolbar: bool, count: &mut usize) {
    let indent = "    ".repeat(depth);
    let b = &node.bookmark;
    let added = b.created_at / 1000;
    let modified = b.updated_at / 1000;
    match b.kind {
        Kind::Folder => {
            let flag = if toolbar { " PERSONAL_TOOLBAR_FOLDER=\"true\"" } else { "" };
            let _ = writeln!(
                out,
                "{indent}<DT><H3 ADD_DATE=\"{added}\" LAST_MODIFIED=\"{modified}\"{flag}>{}</H3>",
                escape(&b.title)
            );
            let _ = writeln!(out, "{indent}<DL><p>");
            for child in &node.children {
                write_node(out, child, depth + 1, false, count);
            }
            let _ = writeln!(out, "{indent}</DL><p>");
        }
        Kind::Bookmark => {
            let Some(url) = b.url.as_deref() else { return };
            let icon = b.favicon_url.as_deref().map(|i| format!(" ICON_URI=\"{}\"", escape(i))).unwrap_or_default();
            let _ = writeln!(
                out,
                "{indent}<DT><A HREF=\"{}\" ADD_DATE=\"{added}\" LAST_MODIFIED=\"{modified}\"{icon}>{}</A>",
                escape(url),
                escape(&b.title)
            );
            *count += 1;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn titles(nodes: &[ImportNode]) -> Vec<String> {
        nodes
            .iter()
            .map(|n| match n {
                ImportNode::Folder { title, children, .. } => format!("{title}[{}]", titles(children).join(",")),
                ImportNode::Link { title, .. } => title.clone(),
            })
            .collect()
    }

    const CHROME_EXPORT: &str = r#"<!DOCTYPE NETSCAPE-Bookmark-file-1>
<!-- This is an automatically generated file.
     It will be read and overwritten.
     DO NOT EDIT! -->
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
    <DT><H3 ADD_DATE="1700000000" LAST_MODIFIED="1700000001" PERSONAL_TOOLBAR_FOLDER="true">Bookmarks bar</H3>
    <DL><p>
        <DT><A HREF="https://example.com/" ADD_DATE="1700000002" ICON="data:image/png;base64,AAAA">Example &amp; Co</A>
        <DT><H3 ADD_DATE="1700000003">Dev</H3>
        <DL><p>
            <DT><A HREF="https://doc.rust-lang.org/">Rust &#8211; docs</A>
            <DD>A description that is ignored
            <DT><H3>Empty</H3>
            <DL><p>
            </DL><p>
        </DL><p>
    </DL><p>
    <HR>
    <DT><A href='https://news.ycombinator.com' add_date=1700000004>HN</A>
</DL><p>
"#;

    #[test]
    fn parses_nested_folders_dates_and_entities() {
        let nodes = parse(CHROME_EXPORT).unwrap();
        assert_eq!(titles(&nodes), ["Bookmarks bar[Example & Co,Dev[Rust – docs,Empty[]]]", "HN"]);
        let ImportNode::Folder { added_at, children, .. } = &nodes[0] else { panic!("folder") };
        assert_eq!(*added_at, Some(1_700_000_000_000));
        let ImportNode::Link { url, added_at, icon, .. } = &children[0] else { panic!("link") };
        assert_eq!(url, "https://example.com/");
        assert_eq!(*added_at, Some(1_700_000_002_000));
        assert!(icon.as_deref().is_some_and(|i| i.starts_with("data:")));
        let ImportNode::Link { url, added_at, .. } = &nodes[1] else { panic!("link") };
        assert_eq!((url.as_str(), *added_at), ("https://news.ycombinator.com", Some(1_700_000_004_000)));
    }

    #[test]
    fn tolerates_unclosed_lists_and_missing_end_tags() {
        let html = "<DL><p><DT><H3>A</H3><DL><p><DT><A HREF=\"https://a.example\">one\n<DT><A HREF=\"https://b.example\">two</a>";
        let nodes = parse(html).unwrap();
        assert_eq!(titles(&nodes), ["A[one,two]"]);
    }

    #[test]
    fn a_file_without_bookmarks_is_refused() {
        assert!(matches!(parse("<html><body>hello</body></html>"), Err(BookmarkError::Parse(_))));
    }

    fn depth(n: &[ImportNode]) -> usize {
        n.iter()
            .map(|x| match x {
                ImportNode::Folder { children, .. } => 1 + depth(children),
                ImportNode::Link { .. } => 0,
            })
            .max()
            .unwrap_or(0)
    }

    #[test]
    fn deep_nesting_is_capped() {
        let mut html = String::from("<DL>");
        for i in 0..200 {
            let _ = write!(html, "<DT><H3>f{i}</H3><DL>");
        }
        html.push_str("<DT><A HREF=\"https://deep.example\">deep</A>");
        let nodes = parse(&html).unwrap();
        assert_eq!(ImportNode::count_links(&nodes), 1);
        assert!(depth(&nodes) < MAX_DEPTH);
    }

    #[test]
    fn escapes_what_it_writes() {
        assert_eq!(escape(r#"a<b>&"c""#), "a&lt;b&gt;&amp;&quot;c&quot;");
        assert_eq!(decode_entities("a&lt;b&gt;&amp;&quot;c&quot; &#x41;&#66; &bogus; & x"), "a<b>&\"c\" AB &bogus; & x");
    }
}
