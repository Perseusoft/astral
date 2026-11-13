//! The documents `guide_export` writes for Office-style tools: a Word file
//! (`docx`) and one self-contained HTML page to copy into Microsoft Loop,
//! Notion or Confluence.
//!
//! Both are built from [`crate::guide::Doc`] (the guide as structure, secrets
//! masked) and the screenshots, already read into memory. Nothing here
//! touches the file system.
//!
//! The `.docx` is written by hand: a `.docx` is a ZIP of a few XML parts, and
//! the parts this needs (content types, relationships, styles, one document)
//! are small and fixed, so this adds no dependency. The ZIP uses stored
//! (uncompressed) entries: PNG data is already compressed and the XML is
//! small. Every piece of text is XML-escaped.

use std::collections::BTreeMap;
use std::fmt::Write as _;

use crate::guide::Doc;

/// One screenshot, read and checked.
#[derive(Debug, Clone)]
pub struct Image {
    pub bytes: Vec<u8>,
    pub width: u32,
    pub height: u32,
}

/// One run: its guide and the screenshots it names (by file name).
#[derive(Debug, Clone)]
pub struct DocRun {
    pub doc: Doc,
    pub images: BTreeMap<String, Image>,
}

/// Pixel size of a PNG, `None` when `b` is not one (signature, a leading
/// 13-byte `IHDR`, non-zero size).
#[must_use]
pub fn png_size(b: &[u8]) -> Option<(u32, u32)> {
    const SIG: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];
    if b.len() < 33 || b[..8] != SIG || b[8..12] != [0, 0, 0, 13] || &b[12..16] != b"IHDR" {
        return None;
    }
    let w = u32::from_be_bytes(b[16..20].try_into().ok()?);
    let h = u32::from_be_bytes(b[20..24].try_into().ok()?);
    (w > 0 && h > 0 && w < 1 << 24 && h < 1 << 24).then_some((w, h))
}

/// Steps and pictures in the document (a picture shown twice counts twice).
#[must_use]
pub fn counts(runs: &[DocRun]) -> (usize, usize) {
    let steps = runs.iter().map(|r| r.doc.steps.len()).sum();
    let images = runs
        .iter()
        .map(|r| {
            let d = &r.doc;
            let in_steps: usize = d
                .steps
                .iter()
                .map(|s| {
                    s.items
                        .iter()
                        .filter(|i| shot(r, i.shot.as_deref()))
                        .count()
                        + usize::from(shot(r, s.fallback_shot.as_deref()))
                })
                .sum();
            in_steps + usize::from(shot(r, d.result_shot.as_deref()))
        })
        .sum();
    (steps, images)
}

/// Distinct screenshots across the runs (what a docx embeds).
#[must_use]
pub fn distinct(runs: &[DocRun]) -> usize {
    runs.iter().map(|r| r.images.len()).sum()
}

/// What marks a file as written by `guide_export`: the `generator` meta of an
/// HTML page, the `Application` of a docx's `docProps/app.xml`.
pub const GENERATOR: &str = "Astral guide_export";
const HTML_MARKER: &str = "<meta name=\"generator\" content=\"Astral guide_export\">";
const APP_MARKER: &str = "<Application>Astral guide_export</Application>";
const APP_PART: &str = "docProps/app.xml";

/// Is this the start of an HTML page `guide_export` wrote? Give it the first
/// bytes of the file (4 KiB is enough: the marker is in the head).
#[must_use]
pub fn is_marked_html(prefix: &[u8]) -> bool {
    let head = &prefix[..prefix.len().min(4096)];
    String::from_utf8_lossy(head).contains(HTML_MARKER)
}

/// Is this a docx `guide_export` wrote? Reads the end of the archive and its
/// central directory (at most 1 MiB), then `docProps/app.xml` if it is a small
/// stored entry; nothing else is read or inflated.
pub fn is_marked_docx<R: std::io::Read + std::io::Seek>(r: &mut R, len: u64) -> bool {
    marked_docx(r, len).unwrap_or(false)
}

fn marked_docx<R: std::io::Read + std::io::Seek>(r: &mut R, len: u64) -> Option<bool> {
    use std::io::SeekFrom;
    let le16 = |b: &[u8], o: usize| usize::from(u16::from_le_bytes([b[o], b[o + 1]]));
    let le32 =
        |b: &[u8], o: usize| u64::from(u32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]]));
    if len < 22 {
        return Some(false);
    }
    let tail_len = len.min(22 + 65_535);
    r.seek(SeekFrom::Start(len - tail_len)).ok()?;
    let mut tail = vec![0u8; usize::try_from(tail_len).ok()?];
    r.read_exact(&mut tail).ok()?;
    let eocd = (0..=tail.len() - 22)
        .rev()
        .find(|&i| tail[i..i + 4] == [0x50, 0x4b, 0x05, 0x06])?;
    let (n, cd_size, cd_off) = (
        le16(&tail, eocd + 10),
        le32(&tail, eocd + 12),
        le32(&tail, eocd + 16),
    );
    if cd_size > 1 << 20 || cd_off.checked_add(cd_size)? > len {
        return Some(false);
    }
    r.seek(SeekFrom::Start(cd_off)).ok()?;
    let mut cd = vec![0u8; usize::try_from(cd_size).ok()?];
    r.read_exact(&mut cd).ok()?;
    let mut p = 0usize;
    for _ in 0..n {
        if p + 46 > cd.len() || le32(&cd, p) != 0x0201_4b50 {
            return Some(false);
        }
        let (method, size, nlen, xlen, clen) = (
            le16(&cd, p + 10),
            le32(&cd, p + 24),
            le16(&cd, p + 28),
            le16(&cd, p + 30),
            le16(&cd, p + 32),
        );
        let off = le32(&cd, p + 42);
        let name = cd.get(p + 46..p + 46 + nlen)?;
        if name == APP_PART.as_bytes() {
            if method != 0
                || size > 4096
                || le32(&cd, p + 20) != size
                || off.checked_add(30 + 512 + size)? > len + 512
            {
                return Some(false);
            }
            let mut lh = [0u8; 30];
            r.seek(SeekFrom::Start(off)).ok()?;
            r.read_exact(&mut lh).ok()?;
            if le32(&lh, 0) != 0x0403_4b50 {
                return Some(false);
            }
            let skip = u64::try_from(le16(&lh, 26) + le16(&lh, 28)).ok()?;
            if off + 30 + skip + size > len {
                return Some(false);
            }
            r.seek(SeekFrom::Start(off + 30 + skip)).ok()?;
            let mut data = vec![0u8; usize::try_from(size).ok()?];
            r.read_exact(&mut data).ok()?;
            return Some(String::from_utf8_lossy(&data).contains(APP_MARKER));
        }
        p += 46 + nlen + xlen + clen;
    }
    Some(false)
}

fn shot(r: &DocRun, f: Option<&str>) -> bool {
    f.is_some_and(|f| r.images.contains_key(f))
}

// ── XML and HTML text ───────────────────────────────────────────────────────

/// Text for an XML text node or attribute: the five markup characters
/// escaped, characters XML 1.0 cannot hold dropped.
fn xml_esc(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            '\t'
            | '\n'
            | '\r'
            | '\u{20}'..='\u{D7FF}'
            | '\u{E000}'..='\u{FFFD}'
            | '\u{10000}'..='\u{10FFFF}' => out.push(c),
            _ => {}
        }
    }
    out
}

fn html_esc(s: &str) -> String {
    crate::report_html::esc(s)
        .chars()
        .filter(|c| !c.is_control() || matches!(c, '\n' | '\t'))
        .collect()
}

// ── ZIP (stored) and CRC-32 ─────────────────────────────────────────────────

fn crc32(data: &[u8]) -> u32 {
    let mut table = [0u32; 256];
    for (i, slot) in table.iter_mut().enumerate() {
        let mut c = u32::try_from(i).unwrap_or(0);
        for _ in 0..8 {
            c = if c & 1 == 1 {
                0xEDB8_8320 ^ (c >> 1)
            } else {
                c >> 1
            };
        }
        *slot = c;
    }
    !data.iter().fold(!0u32, |c, &b| {
        table[usize::try_from((c ^ u32::from(b)) & 0xFF).unwrap_or(0)] ^ (c >> 8)
    })
}

/// A ZIP archive of `entries` (name, bytes), stored without compression.
///
/// # Errors
///
/// More than 65,000 entries or more than 1 GiB in all (the plain ZIP format's
/// limits are far larger; this is a guard, not the format's edge).
pub fn zip_stored(entries: &[(String, Vec<u8>)]) -> Result<Vec<u8>, String> {
    let total: usize = entries.iter().map(|(n, b)| n.len() + b.len()).sum();
    if entries.len() > 65_000 || total > 1 << 30 {
        return Err("the document is too large to write".into());
    }
    let u32_of =
        |n: usize| u32::try_from(n).map_err(|_| "the document is too large to write".to_owned());
    let u16_of =
        |n: usize| u16::try_from(n).map_err(|_| "a name in the archive is too long".to_owned());
    let mut out: Vec<u8> = Vec::with_capacity(total + 100 * entries.len());
    let mut central: Vec<u8> = Vec::new();
    for (name, data) in entries {
        let offset = u32_of(out.len())?;
        let (crc, size, nlen) = (crc32(data), u32_of(data.len())?, u16_of(name.len())?);
        // Local header: version 2.0, no flags, stored, 1980-01-01 00:00.
        out.extend_from_slice(&0x0403_4b50u32.to_le_bytes());
        out.extend_from_slice(&[20, 0, 0, 0, 0, 0, 0, 0, 0x21, 0]);
        out.extend_from_slice(&crc.to_le_bytes());
        out.extend_from_slice(&size.to_le_bytes());
        out.extend_from_slice(&size.to_le_bytes());
        out.extend_from_slice(&nlen.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(name.as_bytes());
        out.extend_from_slice(data);
        central.extend_from_slice(&0x0201_4b50u32.to_le_bytes());
        central.extend_from_slice(&[20, 0, 20, 0, 0, 0, 0, 0, 0, 0, 0x21, 0]);
        central.extend_from_slice(&crc.to_le_bytes());
        central.extend_from_slice(&size.to_le_bytes());
        central.extend_from_slice(&size.to_le_bytes());
        central.extend_from_slice(&nlen.to_le_bytes());
        central.extend_from_slice(&[0; 12]);
        central.extend_from_slice(&offset.to_le_bytes());
        central.extend_from_slice(name.as_bytes());
    }
    let cd_offset = u32_of(out.len())?;
    let cd_size = u32_of(central.len())?;
    let n = u16_of(entries.len())?;
    out.extend_from_slice(&central);
    out.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
    out.extend_from_slice(&[0, 0, 0, 0]);
    out.extend_from_slice(&n.to_le_bytes());
    out.extend_from_slice(&n.to_le_bytes());
    out.extend_from_slice(&cd_size.to_le_bytes());
    out.extend_from_slice(&cd_offset.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    Ok(out)
}

// ── docx ────────────────────────────────────────────────────────────────────

const NS_W: &str = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const NS_R: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG_REL: &str = "http://schemas.openxmlformats.org/package/2006/relationships";
const XML_DECL: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n";

/// A4 with 2 cm margins, in twips (1/1440 inch).
const PAGE_W: u64 = 11_906;
const PAGE_H: u64 = 16_838;
const MARGIN: u64 = 1_134;
/// English Metric Units per twip and per pixel (96 dpi).
const EMU_TWIP: u64 = 635;
const EMU_PX: u64 = 9_525;

/// Size in EMU of a `w` x `h` pixel picture: its natural size at 96 dpi, cut
/// to the text width (and to the text height, so it fits a page), keeping the
/// aspect ratio.
#[must_use]
pub fn fit_emu(w: u32, h: u32) -> (u64, u64) {
    let max_w = u128::from((PAGE_W - 2 * MARGIN) * EMU_TWIP);
    let max_h = u128::from((PAGE_H - 2 * MARGIN) * EMU_TWIP) * 9 / 10;
    let (cx, cy) = (
        u128::from(w) * u128::from(EMU_PX),
        u128::from(h) * u128::from(EMU_PX),
    );
    let (cx, cy) = if cx > max_w || cy > max_h {
        if cx * max_h > cy * max_w {
            (max_w, (cy * max_w / cx).max(1))
        } else {
            ((cx * max_h / cy).max(1), max_h)
        }
    } else {
        (cx, cy)
    };
    (
        u64::try_from(cx).unwrap_or(0),
        u64::try_from(cy).unwrap_or(0),
    )
}

/// `text` as `w:r` runs: a line break for each `\\n`, `\\r\\n` or lone `\\r`, a tab for each `\\t`.
fn runs_of(text: &str, props: &str) -> String {
    let text = text.replace("\r\n", "\n").replace('\r', "\n");
    let mut out = String::new();
    for (i, line) in text.split('\n').enumerate() {
        let br = if i > 0 { "<w:br/>" } else { "" };
        let body: Vec<String> = line
            .split('\t')
            .map(|seg| format!("<w:t xml:space=\"preserve\">{}</w:t>", xml_esc(seg)))
            .collect();
        let _ = write!(out, "<w:r>{props}{br}{}</w:r>", body.join("<w:tab/>"));
    }
    out
}

fn para(style: Option<&str>, ppr_extra: &str, runs: &str) -> String {
    let style = style.map_or_else(String::new, |s| format!("<w:pStyle w:val=\"{s}\"/>"));
    format!("<w:p><w:pPr>{style}{ppr_extra}</w:pPr>{runs}</w:p>")
}

struct Docx {
    body: String,
    /// (part name inside `word/`, bytes); one per distinct picture.
    media: Vec<(String, Vec<u8>)>,
    /// (run, file) -> relationship id.
    rids: BTreeMap<(usize, String), String>,
    drawings: u32,
}

impl Docx {
    fn picture(&mut self, run: usize, r: &mut DocRun, file: &str, alt: &str) {
        let Some(img) = r.images.get_mut(file) else {
            return;
        };
        let rid = if let Some(id) = self.rids.get(&(run, file.to_owned())) {
            id.clone()
        } else {
            let n = self.media.len() + 1;
            self.media.push((
                format!("media/image{n}.png"),
                std::mem::take(&mut img.bytes),
            ));
            let id = format!("rId{}", n + 1);
            self.rids.insert((run, file.to_owned()), id.clone());
            id
        };
        self.drawings += 1;
        let id = self.drawings;
        let (cx, cy) = fit_emu(img.width, img.height);
        let alt = xml_esc(alt);
        let _ = write!(
            self.body,
            "<w:p><w:pPr><w:keepNext/></w:pPr><w:r><w:drawing>\
<wp:inline distT=\"0\" distB=\"0\" distL=\"0\" distR=\"0\"><wp:extent cx=\"{cx}\" cy=\"{cy}\"/>\
<wp:docPr id=\"{id}\" name=\"Picture {id}\" descr=\"{alt}\"/>\
<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect=\"1\"/></wp:cNvGraphicFramePr>\
<a:graphic><a:graphicData uri=\"http://schemas.openxmlformats.org/drawingml/2006/picture\">\
<pic:pic><pic:nvPicPr><pic:cNvPr id=\"{id}\" name=\"Picture {id}\" descr=\"{alt}\"/><pic:cNvPicPr/></pic:nvPicPr>\
<pic:blipFill><a:blip r:embed=\"{rid}\"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>\
<pic:spPr><a:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"{cx}\" cy=\"{cy}\"/></a:xfrm>\
<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>\
</a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>"
        );
    }
}

fn styles_xml() -> String {
    let heading = |id: &str, name: &str, size: u32, before: u32| {
        format!(
            "<w:style w:type=\"paragraph\" w:styleId=\"{id}\"><w:name w:val=\"{name}\"/><w:basedOn w:val=\"Normal\"/><w:next w:val=\"Normal\"/><w:qFormat/>\
<w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before=\"{before}\" w:after=\"120\"/></w:pPr><w:rPr><w:b/><w:sz w:val=\"{size}\"/><w:szCs w:val=\"{size}\"/></w:rPr></w:style>"
        )
    };
    format!(
        "{XML_DECL}<w:styles xmlns:w=\"{NS_W}\"><w:docDefaults><w:rPrDefault><w:rPr>\
<w:rFonts w:ascii=\"Calibri\" w:hAnsi=\"Calibri\" w:eastAsia=\"Calibri\" w:cs=\"Calibri\"/><w:sz w:val=\"22\"/><w:szCs w:val=\"22\"/></w:rPr></w:rPrDefault>\
<w:pPrDefault><w:pPr><w:spacing w:after=\"120\" w:line=\"276\" w:lineRule=\"auto\"/></w:pPr></w:pPrDefault></w:docDefaults>\
<w:style w:type=\"paragraph\" w:default=\"1\" w:styleId=\"Normal\"><w:name w:val=\"Normal\"/><w:qFormat/></w:style>{}{}</w:styles>",
        heading("Heading1", "heading 1", 40, 240),
        heading("Heading2", "heading 2", 30, 280),
    )
}

/// The document body: every run's guide, picture parts collected.
fn docx_body(runs: &mut [DocRun]) -> Docx {
    let mut d = Docx {
        body: String::new(),
        media: Vec::new(),
        rids: BTreeMap::new(),
        drawings: 0,
    };
    for (n, r) in runs.iter_mut().enumerate() {
        let doc = r.doc.clone();
        let doc = &doc;
        if n > 0 {
            d.body
                .push_str("<w:p><w:r><w:br w:type=\"page\"/></w:r></w:p>");
        }
        d.body
            .push_str(&para(Some("Heading1"), "", &runs_of(&doc.title, "")));
        if let Some((label, text)) = &doc.warning {
            let shade = "<w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"FFF4E5\"/>";
            let red = "<w:rPr><w:b/><w:color w:val=\"B3261E\"/></w:rPr>";
            d.body.push_str(&para(
                None,
                shade,
                &format!(
                    "{}{}",
                    runs_of(label, red),
                    runs_of(&format!(" {text}"), red)
                ),
            ));
        }
        for p in &doc.intro {
            d.body.push_str(&para(None, "", &runs_of(p, "")));
        }
        if let Some(note) = &doc.note {
            d.body
                .push_str(&para(None, "", &runs_of(note, "<w:rPr><w:i/></w:rPr>")));
        }
        for st in &doc.steps {
            d.body
                .push_str(&para(Some("Heading2"), "", &runs_of(&st.heading, "")));
            for (i, it) in st.items.iter().enumerate() {
                d.body.push_str(&para(
                    None,
                    "<w:keepNext/>",
                    &runs_of(&format!("{}. {}", i + 1, it.text), ""),
                ));
                if let Some(f) = &it.shot {
                    d.picture(n, r, f, doc.screenshot_alt);
                }
            }
            if let Some(f) = &st.fallback_shot {
                d.picture(n, r, f, doc.screenshot_alt);
            }
            if let Some(f) = &st.failed {
                d.body.push_str(&para(
                    None,
                    "",
                    &runs_of(f, "<w:rPr><w:b/><w:color w:val=\"B3261E\"/></w:rPr>"),
                ));
            }
        }
        d.body.push_str(&para(
            Some("Heading2"),
            "",
            &runs_of(doc.result_heading, ""),
        ));
        match &doc.result_shot {
            Some(f) if r.images.contains_key(f) => d.picture(n, r, f, doc.result_alt),
            _ => d
                .body
                .push_str(&para(None, "", &runs_of(doc.result_text, ""))),
        }
    }
    d
}

/// The guides as one `.docx`, and how many pictures it embeds (distinct
/// screenshots: one relationship each).
///
/// # Errors
///
/// The document is too large for the ZIP writer.
pub fn docx(title: &str, runs: &mut [DocRun]) -> Result<(Vec<u8>, usize), String> {
    let d = docx_body(runs);
    let document = format!(
        "{XML_DECL}<w:document xmlns:w=\"{NS_W}\" xmlns:r=\"{NS_R}\" \
xmlns:wp=\"http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing\" \
xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" \
xmlns:pic=\"http://schemas.openxmlformats.org/drawingml/2006/picture\"><w:body>{}\
<w:sectPr><w:pgSz w:w=\"{PAGE_W}\" w:h=\"{PAGE_H}\"/><w:pgMar w:top=\"{MARGIN}\" w:right=\"{MARGIN}\" w:bottom=\"{MARGIN}\" w:left=\"{MARGIN}\" w:header=\"567\" w:footer=\"567\" w:gutter=\"0\"/></w:sectPr>\
</w:body></w:document>",
        d.body
    );
    let mut rels = format!(
        "{XML_DECL}<Relationships xmlns=\"{PKG_REL}\"><Relationship Id=\"rId1\" Type=\"{REL}/styles\" Target=\"styles.xml\"/>"
    );
    for (i, (name, _)) in d.media.iter().enumerate() {
        let _ = write!(
            rels,
            "<Relationship Id=\"rId{}\" Type=\"{REL}/image\" Target=\"{name}\"/>",
            i + 2
        );
    }
    rels.push_str("</Relationships>");
    let content_types = format!(
        "{XML_DECL}<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">\
<Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>\
<Default Extension=\"xml\" ContentType=\"application/xml\"/><Default Extension=\"png\" ContentType=\"image/png\"/>\
<Override PartName=\"/word/document.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml\"/>\
<Override PartName=\"/word/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml\"/>\
<Override PartName=\"/docProps/core.xml\" ContentType=\"application/vnd.openxmlformats-package.core-properties+xml\"/>\
<Override PartName=\"/docProps/app.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.extended-properties+xml\"/></Types>"
    );
    let root_rels = format!(
        "{XML_DECL}<Relationships xmlns=\"{PKG_REL}\"><Relationship Id=\"rId1\" Type=\"{REL}/officeDocument\" Target=\"word/document.xml\"/>\
<Relationship Id=\"rId2\" Type=\"{PKG_REL}/metadata/core-properties\" Target=\"docProps/core.xml\"/>\
<Relationship Id=\"rId3\" Type=\"{REL}/extended-properties\" Target=\"docProps/app.xml\"/></Relationships>"
    );
    let core = format!(
        "{XML_DECL}<cp:coreProperties xmlns:cp=\"http://schemas.openxmlformats.org/package/2006/metadata/core-properties\" \
xmlns:dc=\"http://purl.org/dc/elements/1.1/\"><dc:title>{}</dc:title></cp:coreProperties>",
        xml_esc(title)
    );
    let mut entries: Vec<(String, Vec<u8>)> = vec![
        ("[Content_Types].xml".into(), content_types.into_bytes()),
        ("_rels/.rels".into(), root_rels.into_bytes()),
        ("docProps/core.xml".into(), core.into_bytes()),
        (
            APP_PART.into(),
            format!("{XML_DECL}<Properties xmlns=\"http://schemas.openxmlformats.org/officeDocument/2006/extended-properties\">{APP_MARKER}</Properties>").into_bytes(),
        ),
        ("word/document.xml".into(), document.into_bytes()),
        ("word/styles.xml".into(), styles_xml().into_bytes()),
        ("word/_rels/document.xml.rels".into(), rels.into_bytes()),
    ];
    let media = d.media.len();
    entries.extend(d.media.into_iter().map(|(n, b)| (format!("word/{n}"), b)));
    Ok((zip_stored(&entries)?, media))
}

// ── HTML ────────────────────────────────────────────────────────────────────

/// The Copy button's script. Static: it holds no guide content, and its
/// SHA-256 is what the page's CSP allows.
pub const COPY_SCRIPT: &str = "document.getElementById('copy').addEventListener('click',async function(){\
var a=document.getElementById('guide'),s=document.getElementById('status');\
try{await navigator.clipboard.write([new ClipboardItem({'text/html':new Blob([a.innerHTML],{type:'text/html'}),'text/plain':new Blob([a.innerText],{type:'text/plain'})})]);\
s.textContent='Copied. Paste it into the page.';}\
catch(e){var g=window.getSelection();g.removeAllRanges();var r=document.createRange();r.selectNodeContents(a);g.addRange(r);\
s.textContent='Could not copy automatically: the guide is selected, press Ctrl+C (Cmd+C on a Mac).';}});";

const HTML_STYLE: &str = "body{font:16px/1.55 system-ui,-apple-system,Segoe UI,sans-serif;color:#1c1f24;background:#fff;margin:0}\
main{max-width:820px;margin:0 auto;padding:24px 20px 64px}.bar{position:sticky;top:0;background:#fff;padding:12px 0;border-bottom:1px solid #e3e6ea;margin-bottom:24px}\
button{font:inherit;padding:8px 14px;border:1px solid #1a56db;background:#1a56db;color:#fff;border-radius:8px;cursor:pointer}#status{margin-left:12px;color:#444}\
h1{font-size:2rem;margin:1.2em 0 .5em}h2{font-size:1.35rem;margin:1.6em 0 .6em}li{margin:1em 0}img{display:block;max-width:100%;height:auto;margin:.7em 0 0;border:1px solid #d9dde2}\
.warn{background:#fff4e5;border:1px solid #f0b35a;padding:12px 16px}";

fn b64(b: &[u8]) -> String {
    use base64::Engine as _;
    base64::engine::general_purpose::STANDARD.encode(b)
}

/// `sha256-<base64>` of the copy script, for the CSP.
#[must_use]
pub fn script_hash() -> String {
    let d = ring::digest::digest(&ring::digest::SHA256, COPY_SCRIPT.as_bytes());
    format!("sha256-{}", b64(d.as_ref()))
}

fn html_text(s: &str) -> String {
    html_esc(&s.replace("\r\n", "\n").replace('\r', "\n")).replace('\n', "<br>")
}

/// Base64 of each distinct image, computed once however often it is shown.
type B64Cache = BTreeMap<(usize, String), String>;

fn html_img(cache: &mut B64Cache, n: usize, r: &DocRun, file: &str, alt: &str) -> String {
    r.images.get(file).map_or_else(String::new, |i| {
        let data = cache
            .entry((n, file.to_owned()))
            .or_insert_with(|| b64(&i.bytes));
        format!(
            "<img src=\"data:image/png;base64,{data}\" alt=\"{}\" width=\"{}\" height=\"{}\" style=\"max-width:100%;height:auto\">",
            html_esc(alt),
            i.width,
            i.height
        )
    })
}

/// The guides as one self-contained HTML page: inline CSS, screenshots as
/// `data:` URIs, one static script (the Copy button) allowed by hash, and a
/// CSP that allows nothing else.
#[must_use]
pub fn html(title: &str, runs: &[DocRun]) -> String {
    let lang = runs.first().map_or("en", |r| r.doc.lang);
    let mut h = format!(
        "<!doctype html><html lang=\"{lang}\"><head><meta charset=\"utf-8\">{HTML_MARKER}\
<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src '{}'; base-uri 'none'; form-action 'none'\">\
<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>{}</title><style>{HTML_STYLE}</style></head><body><main>\
<div class=\"bar\"><button id=\"copy\" type=\"button\">Copy for Loop / Notion / Confluence</button><span id=\"status\" role=\"status\"></span></div>\
<article id=\"guide\">",
        script_hash(),
        html_esc(title)
    );
    let mut cache = B64Cache::new();
    for (n, r) in runs.iter().enumerate() {
        let d = &r.doc;
        let _ = write!(
            h,
            "<section lang=\"{}\"><h1>{}</h1>",
            d.lang,
            html_esc(&d.title)
        );
        if let Some((label, text)) = &d.warning {
            let _ = write!(
                h,
                "<p class=\"warn\"><strong>{}</strong> {}</p>",
                html_esc(label),
                html_esc(text)
            );
        }
        for p in &d.intro {
            let _ = write!(h, "<p>{}</p>", html_text(p));
        }
        if let Some(n) = &d.note {
            let _ = write!(h, "<p><em>{}</em></p>", html_esc(n));
        }
        for st in &d.steps {
            let _ = write!(h, "<h2>{}</h2>", html_esc(&st.heading));
            if !st.items.is_empty() {
                h.push_str("<ol>");
                for it in &st.items {
                    let img = it
                        .shot
                        .as_deref()
                        .map(|f| html_img(&mut cache, n, r, f, d.screenshot_alt))
                        .unwrap_or_default();
                    let _ = write!(h, "<li>{}{img}</li>", html_text(&it.text));
                }
                h.push_str("</ol>");
            }
            if let Some(f) = &st.fallback_shot {
                let _ = write!(
                    h,
                    "<p>{}</p>",
                    html_img(&mut cache, n, r, f, d.screenshot_alt)
                );
            }
            if let Some(f) = &st.failed {
                let _ = write!(h, "<p><strong>{}</strong></p>", html_esc(f));
            }
        }
        let _ = write!(h, "<h2>{}</h2>", html_esc(d.result_heading));
        match d
            .result_shot
            .as_deref()
            .filter(|f| r.images.contains_key(*f))
        {
            Some(f) => {
                let _ = write!(h, "<p>{}</p>", html_img(&mut cache, n, r, f, d.result_alt));
            }
            None => {
                let _ = write!(h, "<p>{}</p>", html_esc(d.result_text));
            }
        }
        h.push_str("</section>");
    }
    let _ = write!(
        h,
        "</article></main><script>{COPY_SCRIPT}</script></body></html>"
    );
    h
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::guide::{DocItem, DocStep};

    /// A PNG header (signature, `IHDR`) of the given size: enough for `png_size`.
    pub(crate) fn png(w: u32, h: u32, tag: u8) -> Vec<u8> {
        let mut b = vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13];
        b.extend_from_slice(b"IHDR");
        b.extend_from_slice(&w.to_be_bytes());
        b.extend_from_slice(&h.to_be_bytes());
        b.extend_from_slice(&[8, 6, 0, 0, 0, 0, 0, 0, 0, tag]);
        b
    }

    fn doc(title: &str) -> Doc {
        Doc {
            lang: "en",
            title: title.into(),
            warning: None,
            intro: vec!["First <paragraph> & \"more\"".into(), "Second\nline".into()],
            note: None,
            steps: vec![
                DocStep {
                    heading: "1. Sign <in>".into(),
                    items: vec![
                        DocItem {
                            text: "Click \"Go\" & wait".into(),
                            shot: Some("a.png".into()),
                        },
                        DocItem {
                            text: "Type".into(),
                            shot: None,
                        },
                    ],
                    fallback_shot: None,
                    failed: None,
                },
                DocStep {
                    heading: "2. Pay".into(),
                    items: vec![DocItem {
                        text: "Click".into(),
                        shot: None,
                    }],
                    fallback_shot: Some("b.png".into()),
                    failed: Some("This step failed.".into()),
                },
            ],
            screenshot_alt: "Screenshot",
            result_heading: "Result",
            result_alt: "Final result",
            result_shot: Some("b.png".into()),
            result_text: "No final screenshot was recorded.",
        }
    }

    fn run(title: &str) -> DocRun {
        let mut images = BTreeMap::new();
        for (f, w, h, t) in [("a.png", 800, 600, 1), ("b.png", 3000, 5000, 2)] {
            images.insert(
                f.to_owned(),
                Image {
                    bytes: png(w, h, t),
                    width: w,
                    height: h,
                },
            );
        }
        DocRun {
            doc: doc(title),
            images,
        }
    }

    /// Entries of a stored ZIP, read from its central directory.
    pub(crate) fn unzip(z: &[u8]) -> Vec<(String, Vec<u8>)> {
        let le16 = |o: usize| usize::from(u16::from_le_bytes([z[o], z[o + 1]]));
        let le32 = |o: usize| u32::from_le_bytes([z[o], z[o + 1], z[o + 2], z[o + 3]]) as usize;
        let eocd = z.len() - 22;
        assert_eq!(le32(eocd), 0x0605_4b50);
        let (n, mut p) = (le16(eocd + 10), le32(eocd + 16));
        let mut out = Vec::new();
        for _ in 0..n {
            assert_eq!(le32(p), 0x0201_4b50);
            let (crc, size, nlen, off) = (
                le32(p + 16) as u32,
                le32(p + 24),
                le16(p + 28),
                le32(p + 42),
            );
            let name = String::from_utf8(z[p + 46..p + 46 + nlen].to_vec()).unwrap();
            assert_eq!(le32(off), 0x0403_4b50);
            let start = off + 30 + le16(off + 26) + le16(off + 28);
            let data = z[start..start + size].to_vec();
            assert_eq!(crc32(&data), crc, "{name}");
            out.push((name, data));
            p += 46 + nlen;
        }
        out
    }

    /// Every tag is closed in order and attributes are quoted: a cheap well-formedness check.
    fn well_formed(xml: &str) {
        let mut stack: Vec<String> = Vec::new();
        let mut rest = xml;
        if let Some(r) = rest.strip_prefix("<?xml") {
            rest = &r[r.find("?>").unwrap() + 2..];
        }
        while let Some(i) = rest.find('<') {
            let text = &rest[..i];
            assert!(
                !text.contains('>') && !text.contains('"') || stack.is_empty(),
                "stray markup in text: {text:?}"
            );
            let end = rest[i..].find('>').expect("unterminated tag") + i;
            let tag = &rest[i + 1..end];
            assert!(!tag.contains('<'), "{tag}");
            assert_eq!(tag.matches('"').count() % 2, 0, "{tag}");
            if let Some(name) = tag.strip_prefix('/') {
                assert_eq!(stack.pop().as_deref(), Some(name), "closing {name}");
            } else if !tag.ends_with('/') {
                stack.push(tag.split_whitespace().next().unwrap().to_owned());
            }
            rest = &rest[end + 1..];
        }
        assert!(stack.is_empty(), "unclosed {stack:?}");
    }

    #[test]
    fn crc32_matches_the_standard_check_value() {
        assert_eq!(crc32(b"123456789"), 0xCBF4_3926);
        assert_eq!(crc32(b""), 0);
    }

    #[test]
    fn png_size_reads_the_header_and_refuses_anything_else() {
        assert_eq!(png_size(&png(640, 480, 0)), Some((640, 480)));
        assert_eq!(png_size(b"png of x"), None);
        assert_eq!(png_size(&png(0, 5, 0)), None);
        let mut jpg = png(1, 1, 0);
        jpg[1] = b'X';
        assert_eq!(png_size(&jpg), None);
    }

    #[test]
    fn pictures_fit_the_text_width_and_keep_their_aspect_ratio() {
        let (max_w, _) = fit_emu(100_000, 1);
        assert_eq!(max_w, (PAGE_W - 2 * MARGIN) * EMU_TWIP);
        // Small: natural size at 96 dpi.
        assert_eq!(fit_emu(100, 50), (100 * EMU_PX, 50 * EMU_PX));
        // Wide: cut to the width, ratio kept.
        let (cx, cy) = fit_emu(2000, 1000);
        assert_eq!(cx, max_w);
        assert!(cx.abs_diff(2 * cy) <= 2, "{cx} {cy}");
        // Tall: cut to the page height.
        let (cx, cy) = fit_emu(1000, 20_000);
        assert!(
            cx < max_w && cy <= (PAGE_H - 2 * MARGIN) * EMU_TWIP && cy.abs_diff(20 * cx) <= 40,
            "{cx} {cy}"
        );
    }

    #[test]
    fn docx_has_the_package_parts_one_relationship_per_image_and_escaped_text() {
        let mut runs = [run("A <b> & \"q\" 'x'"), run("Second")];
        let counted = (counts(&runs), distinct(&runs));
        let (bytes, media) = docx("T <&\">", &mut runs).unwrap();
        let parts = unzip(&bytes);
        let names: Vec<&str> = parts.iter().map(|(n, _)| n.as_str()).collect();
        assert_eq!(names[0], "[Content_Types].xml");
        for n in [
            "_rels/.rels",
            "word/document.xml",
            "word/styles.xml",
            "word/_rels/document.xml.rels",
            "docProps/core.xml",
        ] {
            assert!(names.contains(&n), "{n} in {names:?}");
        }
        // a.png and b.png per run: 4 distinct pictures, though b.png is shown twice in each run.
        assert_eq!(media, 4);
        let get = |n: &str| {
            String::from_utf8(parts.iter().find(|(p, _)| p == n).unwrap().1.clone()).unwrap()
        };
        for n in [
            "[Content_Types].xml",
            "_rels/.rels",
            "word/document.xml",
            "word/styles.xml",
            "word/_rels/document.xml.rels",
            "docProps/core.xml",
        ] {
            well_formed(&get(n));
        }
        let rels = get("word/_rels/document.xml.rels");
        assert_eq!(rels.matches("relationships/image\"").count(), 4);
        assert_eq!(
            names
                .iter()
                .filter(|n| n.starts_with("word/media/"))
                .count(),
            4
        );
        for i in 1..=4 {
            assert!(
                rels.contains(&format!("Target=\"media/image{i}.png\"")),
                "{rels}"
            );
        }
        let xml = get("word/document.xml");
        // 2 + 1 + 1 pictures per run (a.png, b.png fallback, b.png result): 6 shown, 4 embedded.
        assert_eq!(xml.matches("<w:drawing>").count(), 6);
        assert_eq!(xml.matches("r:embed=\"").count(), 6);
        assert_eq!(counted, ((4, 6), 4));
        // Between runs, not after the last: one page break.
        assert_eq!(xml.matches("w:br w:type=\"page\"").count(), 1);
        assert_eq!(xml.matches("w:val=\"Heading1\"").count(), 2);
        assert_eq!(xml.matches("w:val=\"Heading2\"").count(), 6);
        // Escaping: no raw markup from the text survives.
        assert!(
            xml.contains("A &lt;b&gt; &amp; &quot;q&quot; &apos;x&apos;"),
            "{xml}"
        );
        assert!(xml.contains("1. Click &quot;Go&quot; &amp; wait"));
        assert!(xml.contains("First &lt;paragraph&gt; &amp; &quot;more&quot;"));
        assert!(xml.contains("Second</w:t></w:r><w:r><w:br/>"));
        assert!(!xml.contains("<b>") && !xml.contains("<in>"));
        assert!(get("docProps/core.xml").contains("<dc:title>T &lt;&amp;&quot;&gt;</dc:title>"));
        // Every embedded relationship id is declared.
        for part in xml.split("r:embed=\"").skip(1) {
            let id = part.split('"').next().unwrap();
            assert!(rels.contains(&format!("Id=\"{id}\"")), "{id}");
        }
        // The big screenshot is cut to the page; the media bytes are the screenshots.
        assert!(parts
            .iter()
            .any(|(n, b)| n == "word/media/image1.png" && *b == png(800, 600, 1)));
    }

    #[test]
    fn docx_text_drops_characters_xml_cannot_hold() {
        assert_eq!(xml_esc("a\u{0}b\u{8}c\u{1b}d\u{fffe}e\tf"), "abcde\tf");
        let mut runs = [run("Bell \u{7} title")];
        let (bytes, _) = docx("t", &mut runs).unwrap();
        let xml = String::from_utf8(
            unzip(&bytes)
                .into_iter()
                .find(|(n, _)| n == "word/document.xml")
                .unwrap()
                .1,
        )
        .unwrap();
        assert!(
            xml.contains("Bell  title") || xml.contains("Bell title"),
            "{xml}"
        );
        assert!(!xml.contains('\u{7}'));
    }

    #[test]
    fn a_failed_run_keeps_its_warning_in_both_formats() {
        let mut r = run("Pay");
        r.doc.warning = Some((
            "Warning.".into(),
            "This walkthrough did not complete: step 2 failed. Do not publish this guide as it is."
                .into(),
        ));
        let (bytes, _) = docx("Pay", &mut [r.clone()]).unwrap();
        let xml = String::from_utf8(
            unzip(&bytes)
                .into_iter()
                .find(|(n, _)| n == "word/document.xml")
                .unwrap()
                .1,
        )
        .unwrap();
        assert!(xml.contains("Do not publish this guide as it is."), "{xml}");
        assert!(html("Pay", &[r]).contains("Do not publish this guide as it is."));
    }

    #[test]
    fn html_is_self_contained_with_a_csp_that_matches_its_one_script() {
        let runs = [run("A <b> & \"q\" 'x'")];
        let h = html("T <&\"> '", &runs);
        assert!(h.starts_with("<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\">"));
        // The one script, and only it.
        assert_eq!(h.matches("<script").count(), 1);
        let s = h.find("<script>").unwrap() + "<script>".len();
        let script = &h[s..h.find("</script>").unwrap()];
        assert_eq!(script, COPY_SCRIPT);
        assert!(
            script.contains("text/html")
                && script.contains("text/plain")
                && script.contains("navigator.clipboard")
        );
        assert!(
            !script.contains("Sign") && !script.contains("Click"),
            "the script holds no guide content"
        );
        // The CSP names that script's hash.
        let csp = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src '";
        assert!(h.contains(&format!("{csp}{}'", script_hash())), "{h}");
        let d = ring::digest::digest(&ring::digest::SHA256, script.as_bytes());
        assert_eq!(script_hash(), format!("sha256-{}", b64(d.as_ref())));
        // Images are data URIs, nothing is fetched.
        assert_eq!(h.matches("data:image/png;base64,").count(), 3);
        for bad in [
            "src=\"http",
            "href=",
            "src=\"file",
            "url(",
            "@import",
            "<link",
            "<iframe",
            " onclick",
            "<form",
        ] {
            assert!(!h.contains(bad), "{bad}");
        }
        assert_eq!(h.matches("src=\"").count(), 3);
        // Escaped.
        assert!(
            h.contains("<title>T &lt;&amp;&quot;&gt; &#39;</title>"),
            "{h}"
        );
        assert!(h.contains("<h1>A &lt;b&gt; &amp; &quot;q&quot; &#39;x&#39;</h1>"));
        assert!(h.contains("Click &quot;Go&quot; &amp; wait"));
        assert!(
            h.contains("First &lt;paragraph&gt; &amp; &quot;more&quot;")
                && h.contains("Second<br>line")
        );
        assert!(!h.contains("<b>") && !h.contains("<in>"));
        assert!(h.contains("Copy for Loop / Notion / Confluence"));
    }

    #[test]
    fn html_takes_its_language_from_the_guide() {
        let mut r = run("Hola");
        r.doc.lang = "es";
        let h = html("Hola", &[r]);
        assert!(h.contains("<html lang=\"es\">") && h.contains("<section lang=\"es\">"));
    }

    #[test]
    fn docx_moves_picture_bytes_into_media_and_marks_itself() {
        let mut runs = [run("A")];
        let (bytes, media) = docx("A", &mut runs).unwrap();
        assert_eq!(media, 2);
        assert!(
            runs[0].images.values().all(|i| i.bytes.is_empty()),
            "bytes were moved, not cloned"
        );
        let mut cur = std::io::Cursor::new(bytes.clone());
        assert!(is_marked_docx(&mut cur, bytes.len() as u64));
        let parts = unzip(&bytes);
        let get = |n: &str| {
            String::from_utf8(parts.iter().find(|(p, _)| p == n).unwrap().1.clone()).unwrap()
        };
        well_formed(&get("docProps/app.xml"));
        assert!(get("[Content_Types].xml").contains("/docProps/app.xml"));
        assert!(get("_rels/.rels").contains("extended-properties"));
    }

    #[test]
    fn the_docx_marker_reader_refuses_anything_that_is_not_ours() {
        let marked =
            |z: &[u8]| is_marked_docx(&mut std::io::Cursor::new(z.to_vec()), z.len() as u64);
        let app = format!("<Properties><Application>Someone else</Application></Properties>");
        let other = zip_stored(&[("docProps/app.xml".into(), app.into_bytes())]).unwrap();
        assert!(!marked(&other));
        let none = zip_stored(&[(
            "word/document.xml".into(),
            b"<Application>Astral guide_export</Application>".to_vec(),
        )])
        .unwrap();
        assert!(!marked(&none), "the marker only counts in docProps/app.xml");
        let ours =
            zip_stored(&[("docProps/app.xml".into(), APP_MARKER.as_bytes().to_vec())]).unwrap();
        assert!(marked(&ours));
        // Garbage, short and truncated input never panic.
        assert!(!marked(b"PK"));
        assert!(!marked(&vec![0x50; 100]));
        assert!(!marked(&ours[..ours.len() - 10]));
        let mut lie = ours.clone();
        let n = lie.len();
        lie[n - 6..n - 2].copy_from_slice(&u32::MAX.to_le_bytes());
        assert!(
            !marked(&lie),
            "a central directory that points past the file"
        );
        // An oversized entry is not read.
        let big = zip_stored(&[("docProps/app.xml".into(), vec![b'x'; 5000])]).unwrap();
        assert!(!marked(&big));
    }

    #[test]
    fn the_html_marker_is_in_the_first_4_kib() {
        let h = html("T", &[run("A")]);
        assert!(is_marked_html(h.as_bytes()));
        assert!(
            h.find(HTML_MARKER).unwrap() < 4096
                && is_marked_html(&h.as_bytes()[..h.len().min(4096)])
        );
        assert!(!is_marked_html(b"<!doctype html><title>index</title>"));
        let late = format!("{}{HTML_MARKER}", " ".repeat(5000));
        assert!(!is_marked_html(late.as_bytes()));
    }

    #[test]
    fn tabs_and_lone_carriage_returns_in_text() {
        let mut r = run("T");
        r.doc.intro = vec!["a\tb\rc\r\nd\ne".into()];
        let (bytes, _) = docx("T", &mut [r.clone()]).unwrap();
        let xml = String::from_utf8(
            unzip(&bytes)
                .into_iter()
                .find(|(n, _)| n == "word/document.xml")
                .unwrap()
                .1,
        )
        .unwrap();
        assert!(xml.contains("<w:t xml:space=\"preserve\">a</w:t><w:tab/><w:t xml:space=\"preserve\">b</w:t></w:r><w:r><w:br/><w:t xml:space=\"preserve\">c</w:t></w:r><w:r><w:br/><w:t xml:space=\"preserve\">d</w:t></w:r><w:r><w:br/><w:t xml:space=\"preserve\">e</w:t>"), "{xml}");
        assert!(!xml.contains('\r') && !xml.contains('\t'));
        let h = html("T", &[r]);
        assert!(h.contains("a\tb<br>c<br>d<br>e"), "{h}");
        assert!(!h.contains('\r'));
    }

    #[test]
    fn html_encodes_each_distinct_image_once() {
        // The same screenshot shown three times is base64-encoded once (cache) and appears three times.
        let r = run("A");
        let h = html("A", &[r.clone()]);
        let uri = format!("data:image/png;base64,{}", b64(&r.images["b.png"].bytes));
        assert_eq!(h.matches(&uri).count(), 2);
    }
}
