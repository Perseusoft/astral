//! Assemble PNG frames into one animated PNG (APNG) without decoding them.
//!
//! `record: 'video'` keeps the tab's screenshots as PNG files. An APNG is a
//! PNG whose extra frames are the same compressed image data in `fdAT`
//! chunks, so the frames' `IDAT` bytes are copied as they are: no image
//! decoder, no encoder, constant memory (one frame at a time). Every browser
//! plays the result in an `<img>`. Frames whose header (size, colour type,
//! palette) differs from the first one's are skipped — a window resized
//! mid-run — and counted.

use std::io::Write;
use std::path::Path;

const SIGNATURE: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];

fn crc_table() -> [u32; 256] {
    let mut t = [0u32; 256];
    for (n, slot) in t.iter_mut().enumerate() {
        #[allow(clippy::cast_possible_truncation)]
        let mut c = n as u32;
        for _ in 0..8 {
            c = if c & 1 == 1 { 0xedb8_8320 ^ (c >> 1) } else { c >> 1 };
        }
        *slot = c;
    }
    t
}

/// CRC-32 (ISO 3309) of `parts`, as PNG chunks use it.
#[must_use]
pub fn crc32(parts: &[&[u8]]) -> u32 {
    let t = crc_table();
    let mut c = 0xffff_ffffu32;
    for p in parts {
        for b in *p {
            c = t[((c ^ u32::from(*b)) & 0xff) as usize] ^ (c >> 8);
        }
    }
    c ^ 0xffff_ffff
}

/// A PNG split into what an APNG needs.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PngParts {
    pub ihdr: Vec<u8>,
    pub plte: Option<Vec<u8>>,
    /// Ancillary chunks before the image data (`sRGB`, `iCCP`, `pHYs`, …):
    /// `(type, data)`.
    pub ancillary: Vec<([u8; 4], Vec<u8>)>,
    pub idat: Vec<Vec<u8>>,
}

impl PngParts {
    #[must_use]
    pub fn size(&self) -> (u32, u32) {
        let w = u32::from_be_bytes([self.ihdr[0], self.ihdr[1], self.ihdr[2], self.ihdr[3]]);
        let h = u32::from_be_bytes([self.ihdr[4], self.ihdr[5], self.ihdr[6], self.ihdr[7]]);
        (w, h)
    }
}

/// Split a PNG into chunks. `None` when it is not a well-formed PNG.
#[must_use]
pub fn parse(bytes: &[u8]) -> Option<PngParts> {
    if bytes.len() < 8 || bytes[..8] != SIGNATURE {
        return None;
    }
    let mut i = 8;
    let mut parts = PngParts { ihdr: Vec::new(), plte: None, ancillary: Vec::new(), idat: Vec::new() };
    while i + 12 <= bytes.len() {
        let len = u32::from_be_bytes([bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]]) as usize;
        let ty: [u8; 4] = [bytes[i + 4], bytes[i + 5], bytes[i + 6], bytes[i + 7]];
        let end = i.checked_add(12)?.checked_add(len)?;
        if end > bytes.len() {
            return None;
        }
        let data = &bytes[i + 8..i + 8 + len];
        match &ty {
            b"IHDR" if len == 13 => parts.ihdr = data.to_vec(),
            b"PLTE" => parts.plte = Some(data.to_vec()),
            b"IDAT" => parts.idat.push(data.to_vec()),
            b"IEND" => break,
            // Animation chunks of an input that is itself an APNG: not ours.
            b"acTL" | b"fcTL" | b"fdAT" => {}
            _ if parts.idat.is_empty() && ty[0].is_ascii_lowercase() => parts.ancillary.push((ty, data.to_vec())),
            _ => {}
        }
        i = end;
    }
    (parts.ihdr.len() == 13 && !parts.idat.is_empty()).then_some(parts)
}

#[allow(clippy::trivially_copy_pass_by_ref)] // reads as `chunk(out, b"IHDR", …)`
fn chunk(out: &mut impl Write, ty: &[u8; 4], data: &[u8]) -> std::io::Result<()> {
    let len = u32::try_from(data.len()).map_err(|_| std::io::Error::other("chunk too large"))?;
    out.write_all(&len.to_be_bytes())?;
    out.write_all(ty)?;
    out.write_all(data)?;
    out.write_all(&crc32(&[ty, data]).to_be_bytes())
}

fn fctl(seq: u32, w: u32, h: u32, delay_ms: u64) -> Vec<u8> {
    let mut d = Vec::with_capacity(26);
    d.extend_from_slice(&seq.to_be_bytes());
    d.extend_from_slice(&w.to_be_bytes());
    d.extend_from_slice(&h.to_be_bytes());
    d.extend_from_slice(&0u32.to_be_bytes());
    d.extend_from_slice(&0u32.to_be_bytes());
    let delay = u16::try_from(delay_ms.clamp(10, 60_000)).unwrap_or(u16::MAX);
    d.extend_from_slice(&delay.to_be_bytes());
    d.extend_from_slice(&1000u16.to_be_bytes());
    d.push(0); // dispose: none
    d.push(0); // blend: source
    d
}

/// What [`assemble`] wrote.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Assembled {
    pub frames: usize,
    pub skipped: usize,
    pub bytes: u64,
}

/// Write `out` as an APNG of `frames` (`(path, delay in ms until the next
/// frame)`), looping forever. Frames that cannot be read, or whose header
/// differs from the first readable one, are skipped.
///
/// # Errors
///
/// I/O errors writing `out`, or no readable frame at all.
#[allow(clippy::many_single_char_names)] // w, h, n, o, p: PNG vocabulary
pub fn assemble(frames: &[(std::path::PathBuf, u64)], out: &Path) -> std::io::Result<Assembled> {
    // Pass 1: which frames match the first one's header (reads headers only
    // when possible, but a PNG's palette may come later: parse fully, one at a
    // time, keeping nothing).
    let mut first: Option<PngParts> = None;
    let mut keep = Vec::new();
    let mut skipped = 0;
    for (i, (path, _)) in frames.iter().enumerate() {
        let Some(p) = std::fs::read(path).ok().and_then(|b| parse(&b)) else {
            skipped += 1;
            continue;
        };
        match &first {
            None => {
                first = Some(PngParts { idat: Vec::new(), ..p });
                keep.push(i);
            }
            Some(f) if f.ihdr == p.ihdr && f.plte == p.plte => keep.push(i),
            Some(_) => skipped += 1,
        }
    }
    let Some(first) = first else { return Err(std::io::Error::other("no readable frame")) };
    let (w, h) = first.size();
    let n = u32::try_from(keep.len()).map_err(|_| std::io::Error::other("too many frames"))?;

    let tmp = out.with_extension("tmp");
    let file = std::fs::File::create(&tmp)?;
    let mut o = std::io::BufWriter::new(file);
    o.write_all(&SIGNATURE)?;
    chunk(&mut o, b"IHDR", &first.ihdr)?;
    let mut actl = Vec::with_capacity(8);
    actl.extend_from_slice(&n.to_be_bytes());
    actl.extend_from_slice(&0u32.to_be_bytes());
    chunk(&mut o, b"acTL", &actl)?;
    for (ty, data) in &first.ancillary {
        chunk(&mut o, ty, data)?;
    }
    if let Some(p) = &first.plte {
        chunk(&mut o, b"PLTE", p)?;
    }
    let mut seq = 0u32;
    for (k, &i) in keep.iter().enumerate() {
        let (path, delay) = &frames[i];
        let Some(p) = std::fs::read(path).ok().and_then(|b| parse(&b)) else { continue };
        chunk(&mut o, b"fcTL", &fctl(seq, w, h, *delay))?;
        seq += 1;
        for data in &p.idat {
            if k == 0 {
                chunk(&mut o, b"IDAT", data)?;
            } else {
                let mut d = Vec::with_capacity(data.len() + 4);
                d.extend_from_slice(&seq.to_be_bytes());
                d.extend_from_slice(data);
                chunk(&mut o, b"fdAT", &d)?;
                seq += 1;
            }
        }
    }
    chunk(&mut o, b"IEND", &[])?;
    o.flush()?;
    drop(o);
    std::fs::rename(&tmp, out)?;
    let bytes = std::fs::metadata(out).map_or(0, |m| m.len());
    Ok(Assembled { frames: keep.len(), skipped, bytes })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn png(w: u32, h: u32, idat: &[&[u8]]) -> Vec<u8> {
        let mut v = SIGNATURE.to_vec();
        let mut ihdr = Vec::new();
        ihdr.extend_from_slice(&w.to_be_bytes());
        ihdr.extend_from_slice(&h.to_be_bytes());
        ihdr.extend_from_slice(&[8, 6, 0, 0, 0]);
        chunk(&mut v, b"IHDR", &ihdr).unwrap();
        chunk(&mut v, b"sRGB", &[0]).unwrap();
        for d in idat {
            chunk(&mut v, b"IDAT", d).unwrap();
        }
        chunk(&mut v, b"IEND", &[]).unwrap();
        v
    }

    fn chunks(b: &[u8]) -> Vec<(String, Vec<u8>)> {
        let mut i = 8;
        let mut out = Vec::new();
        while i + 12 <= b.len() {
            let len = u32::from_be_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]]) as usize;
            let ty = &b[i + 4..i + 8];
            let data = &b[i + 8..i + 8 + len];
            let crc = u32::from_be_bytes([b[i + 8 + len], b[i + 9 + len], b[i + 10 + len], b[i + 11 + len]]);
            assert_eq!(crc, crc32(&[ty, data]), "valid CRC");
            out.push((String::from_utf8(ty.to_vec()).unwrap(), data.to_vec()));
            i += 12 + len;
        }
        out
    }

    #[test]
    fn crc_matches_the_reference() {
        assert_eq!(crc32(&[b"IEND"]), 0xae42_6082);
        assert_eq!(crc32(&[b"123456789"]), 0xcbf4_3926);
    }

    #[test]
    fn frames_become_one_looping_apng_and_mismatched_ones_are_skipped() {
        let tmp = tempfile::tempdir().unwrap();
        let f = |n: &str, b: Vec<u8>| {
            let p = tmp.path().join(n);
            std::fs::write(&p, b).unwrap();
            p
        };
        let frames = vec![
            (f("1.png", png(4, 3, &[b"AAA", b"BB"])), 250),
            (f("2.png", png(4, 3, &[b"CCC"])), 250),
            (f("3.png", png(5, 3, &[b"DDD"])), 250),
            (f("4.png", b"not a png".to_vec()), 250),
            (f("5.png", png(4, 3, &[b"EEE"])), 0),
        ];
        let out = tmp.path().join("rec.png");
        let r = assemble(&frames, &out).unwrap();
        assert_eq!((r.frames, r.skipped), (3, 2));
        let b = std::fs::read(&out).unwrap();
        let c = chunks(&b);
        let types: Vec<&str> = c.iter().map(|(t, _)| t.as_str()).collect();
        assert_eq!(types, ["IHDR", "acTL", "sRGB", "fcTL", "IDAT", "IDAT", "fcTL", "fdAT", "fcTL", "fdAT", "IEND"]);
        assert_eq!(c[1].1, [0, 0, 0, 3, 0, 0, 0, 0], "3 frames, loop forever");
        // Sequence numbers run 0..: fcTL 0, fcTL 1, fdAT 2, fcTL 3, fdAT 4.
        let seqs: Vec<u32> = c.iter().filter(|(t, _)| t == "fcTL" || t == "fdAT").map(|(_, d)| u32::from_be_bytes([d[0], d[1], d[2], d[3]])).collect();
        assert_eq!(seqs, [0, 1, 2, 3, 4]);
        assert_eq!(&c[7].1[4..], b"CCC");
        assert!(assemble(&[(tmp.path().join("missing.png"), 1)], &tmp.path().join("x.png")).is_err());
        assert!(parse(&png(1, 1, &[b"x"])).is_some() && parse(b"\x89PNG").is_none());
    }
}
