//! `record: 'video'` test runs: the tab's PNG frames → an H.264 `.mp4`, with
//! the system's own encoder (AVFoundation `AVAssetWriter`). macOS only; other
//! platforms keep `Host::encode_video`'s default and the run has its animated
//! PNG and the report's frame player.
//!
//! No new crate: AVFoundation, CoreVideo and CoreMedia are system frameworks,
//! reached through `objc2` (already in the binary) by selector, and the frames
//! are decoded with `NSBitmapImageRep` (already used for screenshots).

#[cfg(target_os = "macos")]
pub use imp::encode_mp4;

/// Off macOS there is no native encoder.
///
/// # Errors
///
/// Always.
#[cfg(not(target_os = "macos"))]
pub fn encode_mp4(_frames: &[(std::path::PathBuf, u64)], _out: &std::path::Path) -> Result<(), String> {
    Err("native video encoding is only available on macOS".into())
}

#[cfg(target_os = "macos")]
mod imp {
    use std::ffi::c_void;
    use std::path::{Path, PathBuf};
    use std::time::Duration;

    use block2::RcBlock;
    use objc2::encode::{Encode, Encoding, RefEncode};
    use objc2::rc::{autoreleasepool, Retained};
    use objc2::runtime::{AnyClass, AnyObject, Bool};
    use objc2::msg_send;
    use objc2_app_kit::{NSBitmapFormat, NSBitmapImageRep};
    use objc2_foundation::{NSData, NSDictionary, NSError, NSNumber, NSString, NSURL};

    #[link(name = "AVFoundation", kind = "framework")]
    extern "C" {}
    #[link(name = "CoreMedia", kind = "framework")]
    extern "C" {}
    #[link(name = "CoreVideo", kind = "framework")]
    extern "C" {
        fn CVPixelBufferCreate(allocator: *const c_void, width: usize, height: usize, format: u32, attributes: *const c_void, out: *mut PixelBuffer) -> i32;
        fn CVPixelBufferLockBaseAddress(buffer: PixelBuffer, flags: u64) -> i32;
        fn CVPixelBufferUnlockBaseAddress(buffer: PixelBuffer, flags: u64) -> i32;
        fn CVPixelBufferGetBaseAddress(buffer: PixelBuffer) -> *mut c_void;
        fn CVPixelBufferGetBytesPerRow(buffer: PixelBuffer) -> usize;
        fn CVPixelBufferRelease(buffer: PixelBuffer);
    }

    /// `kCVPixelFormatType_32BGRA`.
    const BGRA: u32 = u32::from_be_bytes(*b"BGRA");
    /// `AVAssetWriterStatusCompleted`.
    const COMPLETED: isize = 2;

    /// `CVPixelBufferRef`.
    #[repr(transparent)]
    #[derive(Clone, Copy)]
    struct PixelBuffer(*mut c_void);

    struct CvBuffer;
    // SAFETY: `struct __CVBuffer` is opaque; this is only ever used behind a pointer.
    unsafe impl RefEncode for CvBuffer {
        const ENCODING_REF: Encoding = Encoding::Pointer(&Encoding::Struct("__CVBuffer", &[]));
    }
    // SAFETY: a `CVPixelBufferRef` is a pointer to `struct __CVBuffer`.
    unsafe impl Encode for PixelBuffer {
        const ENCODING: Encoding = CvBuffer::ENCODING_REF;
    }

    /// `CMTime`.
    #[repr(C)]
    #[derive(Clone, Copy)]
    struct CmTime {
        value: i64,
        timescale: i32,
        flags: u32,
        epoch: i64,
    }
    // SAFETY: the layout and encoding of `CMTime` (`{?=qiIq}`).
    unsafe impl Encode for CmTime {
        const ENCODING: Encoding = Encoding::Struct("?", &[i64::ENCODING, i32::ENCODING, u32::ENCODING, i64::ENCODING]);
    }

    fn ms(t: u64) -> CmTime {
        CmTime { value: i64::try_from(t).unwrap_or(i64::MAX), timescale: 1000, flags: 1, epoch: 0 }
    }

    /// One frame decoded to tightly packed BGRA rows of `w` × `h`.
    struct Frame {
        w: usize,
        h: usize,
        bgra: Vec<u8>,
    }

    fn decode(path: &Path) -> Option<Frame> {
        let bytes = std::fs::read(path).ok()?;
        autoreleasepool(|_| {
            let data = NSData::with_bytes(&bytes);
            let rep = NSBitmapImageRep::imageRepWithData(&data)?;
            // SAFETY: `rep` is a live bitmap; its buffer is `bytesPerRow *
            // pixelsHigh` bytes for a meshed (non-planar) image, which is
            // checked before reading.
            unsafe {
                let (w, h) = (usize::try_from(rep.pixelsWide()).ok()?, usize::try_from(rep.pixelsHigh()).ok()?);
                let spp = usize::try_from(rep.samplesPerPixel()).ok()?;
                if rep.isPlanar() || rep.bitsPerSample() != 8 || !(spp == 3 || spp == 4) || w == 0 || h == 0 {
                    return None;
                }
                let fmt = rep.bitmapFormat();
                if fmt.contains(NSBitmapFormat::FloatingPointSamples) {
                    return None;
                }
                let alpha_first = fmt.contains(NSBitmapFormat::AlphaFirst);
                let row = usize::try_from(rep.bytesPerRow()).ok()?;
                let bpp = usize::try_from(rep.bitsPerPixel()).ok()? / 8;
                if bpp < spp || row < w * bpp {
                    return None;
                }
                let src = std::slice::from_raw_parts(rep.bitmapData(), row * h);
                let mut bgra = vec![0u8; w * h * 4];
                for y in 0..h {
                    for x in 0..w {
                        let s = &src[y * row + x * bpp..y * row + x * bpp + spp];
                        let (r, g, b) = if spp == 4 && alpha_first { (s[1], s[2], s[3]) } else { (s[0], s[1], s[2]) };
                        let d = &mut bgra[(y * w + x) * 4..(y * w + x) * 4 + 4];
                        d.copy_from_slice(&[b, g, r, 255]);
                    }
                }
                Some(Frame { w, h, bgra })
            }
        })
    }

    fn ns(s: &str) -> Retained<NSString> {
        NSString::from_str(s)
    }

    /// Encode `frames` (PNG files with their time in ms) into an H.264 `.mp4`.
    /// Frames of another size than the first are skipped. Blocking: run it
    /// off the async runtime.
    ///
    /// # Errors
    ///
    /// No readable frame, or AVFoundation refused or failed to write.
    pub fn encode_mp4(frames: &[(PathBuf, u64)], out: &Path) -> Result<(), String> {
        let first = frames.iter().find_map(|(p, _)| decode(p)).ok_or("no readable frame")?;
        // H.264 wants even dimensions.
        let (w, h) = (first.w & !1, first.h & !1);
        if w < 2 || h < 2 {
            return Err("frames are too small".into());
        }
        drop(first);
        let _ = std::fs::remove_file(out);
        autoreleasepool(|_| -> Result<(), String> {
            let cls = |name: &str| AnyClass::get(&std::ffi::CString::new(name).unwrap_or_default()).ok_or_else(|| format!("{name} is not available"));
            let url = NSURL::fileURLWithPath(&ns(&out.display().to_string()));
            let mut err: *mut NSError = std::ptr::null_mut();
            // SAFETY: documented AVFoundation selectors with the argument
            // types they declare; every object is checked for nil.
            unsafe {
                let writer: Option<Retained<AnyObject>> = msg_send![cls("AVAssetWriter")?, assetWriterWithURL: &*url, fileType: &*ns("public.mpeg-4"), error: &mut err];
                let writer = writer.ok_or_else(|| if err.is_null() { "AVAssetWriter refused the file".to_owned() } else { (*err).localizedDescription().to_string() })?;
                let keys = [ns("AVVideoCodecKey"), ns("AVVideoWidthKey"), ns("AVVideoHeightKey")];
                let codec = ns("avc1");
                let (nw, nh) = (NSNumber::new_usize(w), NSNumber::new_usize(h));
                let values: [&AnyObject; 3] = [&codec, &nw, &nh];
                let settings = NSDictionary::<NSString, AnyObject>::from_slices(&[&*keys[0], &*keys[1], &*keys[2]], &values);
                let input: Option<Retained<AnyObject>> = msg_send![cls("AVAssetWriterInput")?, assetWriterInputWithMediaType: &*ns("vide"), outputSettings: &*settings];
                let input = input.ok_or("AVAssetWriterInput refused the settings")?;
                let _: () = msg_send![&*input, setExpectsMediaDataInRealTime: Bool::NO];
                let nil: *const AnyObject = std::ptr::null();
                let adaptor: Option<Retained<AnyObject>> =
                    msg_send![cls("AVAssetWriterInputPixelBufferAdaptor")?, assetWriterInputPixelBufferAdaptorWithAssetWriterInput: &*input, sourcePixelBufferAttributes: nil];
                let adaptor = adaptor.ok_or("no pixel buffer adaptor")?;
                let can: Bool = msg_send![&*writer, canAddInput: &*input];
                if !can.as_bool() {
                    return Err("the writer refused the video input".into());
                }
                let _: () = msg_send![&*writer, addInput: &*input];
                let started: Bool = msg_send![&*writer, startWriting];
                if !started.as_bool() {
                    return Err("the writer did not start".into());
                }
                let _: () = msg_send![&*writer, startSessionAtSourceTime: ms(0)];
                let mut written = 0usize;
                let mut last = None;
                for (path, t) in frames {
                    if last.is_some_and(|l| *t <= l) {
                        continue;
                    }
                    let Some(f) = decode(path) else { continue };
                    if f.w & !1 != w || f.h & !1 != h {
                        continue;
                    }
                    let mut waited = 0;
                    loop {
                        let ready: Bool = msg_send![&*input, isReadyForMoreMediaData];
                        if ready.as_bool() || waited > 400 {
                            break;
                        }
                        std::thread::sleep(Duration::from_millis(5));
                        waited += 1;
                    }
                    let mut pb = PixelBuffer(std::ptr::null_mut());
                    if CVPixelBufferCreate(std::ptr::null(), w, h, BGRA, std::ptr::null(), &mut pb) != 0 || pb.0.is_null() {
                        continue;
                    }
                    CVPixelBufferLockBaseAddress(pb, 0);
                    let base = CVPixelBufferGetBaseAddress(pb).cast::<u8>();
                    let stride = CVPixelBufferGetBytesPerRow(pb);
                    if !base.is_null() && stride >= w * 4 {
                        for y in 0..h {
                            std::ptr::copy_nonoverlapping(f.bgra.as_ptr().add(y * f.w * 4), base.add(y * stride), w * 4);
                        }
                    }
                    CVPixelBufferUnlockBaseAddress(pb, 0);
                    let ok: Bool = msg_send![&*adaptor, appendPixelBuffer: pb, withPresentationTime: ms(*t)];
                    CVPixelBufferRelease(pb);
                    if ok.as_bool() {
                        written += 1;
                        last = Some(*t);
                    }
                }
                let _: () = msg_send![&*input, markAsFinished];
                if let Some(t) = last {
                    // Hold the last frame a moment instead of ending on it.
                    let _: () = msg_send![&*writer, endSessionAtSourceTime: ms(t + 250)];
                }
                let (tx, rx) = std::sync::mpsc::channel::<()>();
                let done = RcBlock::new(move || {
                    let _ = tx.send(());
                });
                let _: () = msg_send![&*writer, finishWritingWithCompletionHandler: &*done];
                rx.recv_timeout(Duration::from_secs(60)).map_err(|_| "the video did not finish writing")?;
                let status: isize = msg_send![&*writer, status];
                if status != COMPLETED || written == 0 {
                    let e: Option<Retained<NSError>> = msg_send![&*writer, error];
                    return Err(e.map_or_else(|| format!("the video writer ended with status {status} after {written} frames"), |e| e.localizedDescription().to_string()));
                }
            }
            Ok(())
        })
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        /// A real encode: two solid-colour frames written by AppKit itself.
        #[test]
        fn frames_become_an_mp4() {
            let dir = tempfile_dir();
            let mut frames = Vec::new();
            for (i, rgb) in [[255u8, 0, 0], [0, 0, 255], [0, 255, 0]].iter().enumerate() {
                let p = dir.join(format!("{i}.png"));
                std::fs::write(&p, solid_png(64, 48, *rgb)).unwrap();
                frames.push((p, i as u64 * 250));
            }
            let out = dir.join("out.mp4");
            encode_mp4(&frames, &out).unwrap();
            let bytes = std::fs::read(&out).unwrap();
            assert!(bytes.len() > 500 && bytes.windows(4).any(|w| w == b"ftyp") && bytes.windows(4).any(|w| w == b"avc1"), "{}", bytes.len());
            let _ = std::fs::remove_dir_all(&dir);
        }

        fn tempfile_dir() -> PathBuf {
            let d = std::env::temp_dir().join(format!("astral-video-test-{}", std::process::id()));
            std::fs::create_dir_all(&d).unwrap();
            d
        }

        /// An uncompressed-deflate PNG (stored blocks), RGB.
        fn solid_png(w: u32, h: u32, rgb: [u8; 3]) -> Vec<u8> {
            let mut raw = Vec::new();
            for _ in 0..h {
                raw.push(0);
                for _ in 0..w {
                    raw.extend_from_slice(&rgb);
                }
            }
            // zlib: header, stored blocks, adler32.
            let mut z = vec![0x78, 0x01];
            let chunks: Vec<&[u8]> = raw.chunks(65_535).collect();
            for (i, c) in chunks.iter().enumerate() {
                z.push(u8::from(i + 1 == chunks.len()));
                let n = u16::try_from(c.len()).unwrap();
                z.extend_from_slice(&n.to_le_bytes());
                z.extend_from_slice(&(!n).to_le_bytes());
                z.extend_from_slice(c);
            }
            let (mut a, mut b) = (1u32, 0u32);
            for x in &raw {
                a = (a + u32::from(*x)) % 65_521;
                b = (b + a) % 65_521;
            }
            z.extend_from_slice(&((b << 16) | a).to_be_bytes());
            let mut v = vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];
            let mut chunk = |ty: &[u8; 4], data: &[u8]| {
                v.extend_from_slice(&u32::try_from(data.len()).unwrap().to_be_bytes());
                v.extend_from_slice(ty);
                v.extend_from_slice(data);
                v.extend_from_slice(&astral_mcp::apng::crc32(&[ty, data]).to_be_bytes());
            };
            let mut ihdr = Vec::new();
            ihdr.extend_from_slice(&w.to_be_bytes());
            ihdr.extend_from_slice(&h.to_be_bytes());
            ihdr.extend_from_slice(&[8, 2, 0, 0, 0]);
            chunk(b"IHDR", &ihdr);
            chunk(b"IDAT", &z);
            chunk(b"IEND", &[]);
            v
        }
    }
}
