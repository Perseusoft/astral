//! Subtitles and a video for a guide run that recorded one: `subtitles.vtt`,
//! `subtitles.srt` and, when `ffmpeg` is on `PATH`, `guide.mp4`.
//!
//! Everything is built from the **sealed** report (secrets already masked) and
//! written inside the run folder only.
//!
//! **What a cue says.** The text on screen while a step runs is the marker's
//! caption (`click «Sign in»`), which is also the instruction the guide shows,
//! so a cue is that instruction in the guide's language. A step with no
//! captioned action (only `astral.expect`, say) has one cue with the step's
//! title, over the step. Step titles are not repeated on the captioned
//! actions: they are not on screen.
//!
//! **When.** The video's clock starts at its first frame. A cue starts a little
//! before its action's timestamp (the marker is drawn, and the "before" picture
//! taken, before the action is stamped) and lasts until the next cue, the end
//! of the step or [`MAX_CUE_MS`], whichever comes first.
//!
//! **The video.** `ffmpeg` encodes the recorded frames at their own timing
//! (H.264, `yuv420p`, even dimensions) and carries the subtitles as a soft
//! `mov_text` track: they are never burned into the picture. Without `ffmpeg`
//! the subtitles are still written and the report says why there is no video.

use std::fmt::Write as _;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use crate::guide::{GUIDE_MP4, SUBTITLES_SRT, SUBTITLES_VTT};
use crate::testrun::{GuideMedia, Pace, Report};

/// A cue starts this long before its action's timestamp.
const LEAD_MS: i64 = 500;
/// A cue never lasts longer than this.
pub const MAX_CUE_MS: u64 = 6000;
/// The last cue lasts at least this long.
const MIN_CUE_MS: u64 = 800;
/// How long `ffmpeg` may take, all attempts together.
pub const ENCODE_DEADLINE: Duration = Duration::from_secs(180);

/// [`ENCODE_DEADLINE`], or `ASTRAL_GUIDE_ENCODE_TIMEOUT_MS` (100 ms to 180 s) when set.
#[must_use]
pub fn encode_deadline() -> Duration {
    std::env::var("ASTRAL_GUIDE_ENCODE_TIMEOUT_MS").ok().and_then(|v| v.parse::<u64>().ok()).map_or(ENCODE_DEADLINE, |ms| Duration::from_millis(ms.clamp(100, 180_000)))
}

/// Why an encode attempt ended.
enum Stop {
    /// Out of time or cancelled: no other attempt is made.
    Final(String),
    /// This attempt failed; another may work (other flags, no subtitles).
    Failed(String),
}
/// The first frame of each step is held this long (when pacing is on).
const STEP_HOLD_MS: u64 = 800;
/// The concat list `ffmpeg` reads (removed afterwards).
const FRAMES_LIST: &str = "guide-frames.ffconcat";

/// One subtitle: `[start_ms, end_ms)` from the video's first frame.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Cue {
    pub start_ms: u64,
    pub end_ms: u64,
    pub text: String,
}

/// The cues of a guide run, or none when it has no recorded frames.
#[must_use]
pub fn cues(r: &Report) -> Vec<Cue> {
    let Some(v) = r.video.as_ref() else { return Vec::new() };
    let Some(t0) = v.frames.first().map(|f| f.ts) else { return Vec::new() };
    let total = if v.duration_ms > 0 { v.duration_ms } else { v.frames.last().map_or(0, |f| u64::try_from(f.ts - t0).unwrap_or(0) + 250) };
    let rel = |ms: i64| u64::try_from(ms.saturating_sub(t0)).unwrap_or(0);
    // (start, step end, text), in time order.
    let mut raw: Vec<(u64, u64, String)> = Vec::new();
    for st in &r.steps {
        let step_end = rel(st.ended_at.max(st.started_at));
        let caps = crate::guide::captioned(st);
        if caps.is_empty() {
            let title = crate::guide::heading(r, st);
            raw.push((rel(st.started_at), step_end, title));
            continue;
        }
        for (ts, ms, text) in caps {
            // Show the result of the action for a moment after it.
            raw.push((rel(ts.saturating_sub(LEAD_MS)), step_end.max(rel(ts) + ms + 1500), text));
        }
    }
    raw.sort_by_key(|c| c.0);
    let mut out: Vec<Cue> = Vec::new();
    for (i, (start, step_end, text)) in raw.iter().enumerate() {
        let start = out.last().map_or(*start, |p| (*start).max(p.end_ms));
        if start >= total {
            continue;
        }
        // A cue ends where the next begins: a fast run gives short cues, never
        // cues that drift away from their action. The last one stays a moment.
        let next = raw.get(i + 1).map(|n| n.0);
        let mut end = (*step_end).min(next.unwrap_or(u64::MAX)).min(start + MAX_CUE_MS);
        if next.is_none() {
            end = end.max(start + MIN_CUE_MS);
        }
        let end = end.min(total).max(start + 1);
        let text = text.trim();
        if text.is_empty() {
            continue;
        }
        out.push(Cue { start_ms: start, end_ms: end, text: text.to_owned() });
    }
    out
}

fn stamp(ms: u64, sep: char) -> String {
    format!("{:02}:{:02}:{:02}{sep}{:03}", ms / 3_600_000, ms / 60_000 % 60, ms / 1000 % 60, ms % 1000)
}

/// A cue's lines with no empty line (it would end the cue).
fn lines(text: &str) -> Vec<String> {
    text.replace("\r\n", "\n").replace('\r', "\n").split('\n').map(str::trim).filter(|l| !l.is_empty()).map(str::to_owned).collect()
}

/// `WebVTT` text escaping: `&`, `<` and `>` (so `-->` and tags cannot appear).
fn vtt_text(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

/// The cues as `WebVTT`.
#[must_use]
pub fn vtt(cues: &[Cue]) -> String {
    let mut o = String::from("WEBVTT\n\n");
    for c in cues {
        let _ = write!(o, "{} --> {}\n{}\n\n", stamp(c.start_ms, '.'), stamp(c.end_ms, '.'), lines(&vtt_text(&c.text)).join("\n"));
    }
    o
}

/// The cues as `SubRip`. SRT has no escapes: `<` and `>` (which players read as
/// tags) become the single angle quotes `‹` and `›`.
#[must_use]
pub fn srt(cues: &[Cue]) -> String {
    let mut o = String::new();
    for (i, c) in cues.iter().enumerate() {
        let text = c.text.replace('<', "‹").replace('>', "›");
        let _ = write!(o, "{}\n{} --> {}\n{}\n\n", i + 1, stamp(c.start_ms, ','), stamp(c.end_ms, ','), lines(&text).join("\n"));
    }
    o
}

/// Extra time the video holds a frame, as `(point on the real timeline in ms,
/// extra ms)`, sorted by point. The paced timeline is the real one plus every
/// extra whose point is at or before it ([`stretch`]); the subtitles and the
/// video are both laid out on it, so they stay in sync.
pub type Holds = Vec<(u64, u64)>;

/// Time to read `text` under `p`.
fn reading_ms(text: &str, p: &Pace) -> u64 {
    (p.min_ms + p.per_char_ms * u64::try_from(text.chars().count()).unwrap_or(u64::MAX / 1000)).min(p.max_ms)
}

/// Pacing with every number zero is "off": the video keeps the run's timing.
fn is_off(p: &Pace) -> bool {
    p.min_ms == 0 && p.per_char_ms == 0
}

/// The holds that give each cue its reading time (its frame is held for at
/// least `max(recorded duration, reading time)`) and the first frame of each
/// step a short one. The run itself is never slowed down.
#[must_use]
pub fn holds(r: &Report, cues: &[Cue], p: &Pace) -> Holds {
    let Some(t0) = r.video.as_ref().and_then(|v| v.frames.first()).map(|f| f.ts) else { return Vec::new() };
    if is_off(p) {
        return Vec::new();
    }
    let mut h: Holds = cues.iter().filter_map(|c| Some((c.end_ms, reading_ms(&c.text, p).checked_sub(c.end_ms - c.start_ms)?)).filter(|(_, x)| *x > 0)).collect();
    h.extend(r.steps.iter().map(|st| (u64::try_from(st.started_at.saturating_sub(t0)).unwrap_or(0), STEP_HOLD_MS)));
    h.sort_unstable();
    // One entry per point.
    let mut out: Holds = Vec::new();
    for (pt, x) in h {
        match out.last_mut() {
            Some(l) if l.0 == pt => l.1 += x,
            _ => out.push((pt, x)),
        }
    }
    out
}

/// A real time on the paced timeline.
#[must_use]
pub fn stretch(t: u64, holds: &[(u64, u64)]) -> u64 {
    t + holds.iter().take_while(|(p, _)| *p <= t).map(|(_, x)| x).sum::<u64>()
}

/// The cues on the paced timeline: each starts where its action does and ends
/// where its hold does; none overlaps the next.
#[must_use]
pub fn paced_cues(cues: &[Cue], holds: &[(u64, u64)]) -> Vec<Cue> {
    let mut out: Vec<Cue> = Vec::new();
    for c in cues {
        let start = out.last().map_or(stretch(c.start_ms, holds), |p| stretch(c.start_ms, holds).max(p.end_ms));
        let end = stretch(c.end_ms, holds).max(start + 1);
        out.push(Cue { start_ms: start, end_ms: end, text: c.text.clone() });
    }
    out
}

/// Where to look besides `PATH`: a desktop app started from Finder has a
/// minimal `PATH` that lacks Homebrew's folders.
const EXTRA_DIRS: &[&str] = &["/opt/homebrew/bin", "/usr/local/bin"];

/// `ffmpeg` (`ffmpeg.exe` on Windows) in an **absolute** `PATH` entry (a
/// relative one, which `.` or an empty entry would make the working directory,
/// is skipped) or in [`EXTRA_DIRS`]; it must be a regular file with an execute
/// bit, and the canonical path is what gets run.
#[must_use]
pub fn find_ffmpeg() -> Option<PathBuf> {
    // `ASTRAL_FFMPEG=/absolute/path/to/ffmpeg` names the program (a build that
    // keeps it off PATH, or a test's stand-in).
    if let Some(p) = std::env::var_os("ASTRAL_FFMPEG").map(PathBuf::from).filter(|p| p.is_absolute()) {
        return std::fs::canonicalize(&p).ok().filter(|r| r.is_file() && is_executable(r));
    }
    let path = std::env::var_os("PATH").unwrap_or_default();
    let dirs: Vec<PathBuf> = std::env::split_paths(&path).chain(EXTRA_DIRS.iter().map(PathBuf::from)).collect();
    find_ffmpeg_in(&dirs)
}

fn find_ffmpeg_in(dirs: &[PathBuf]) -> Option<PathBuf> {
    let name = if cfg!(windows) { "ffmpeg.exe" } else { "ffmpeg" };
    dirs.iter().filter(|d| d.is_absolute()).map(|d| d.join(name)).find_map(|p| {
        let real = std::fs::canonicalize(&p).ok()?;
        (real.is_file() && is_executable(&real)).then_some(real)
    })
}

#[cfg(unix)]
fn is_executable(p: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt as _;
    std::fs::metadata(p).is_ok_and(|m| m.permissions().mode() & 0o111 != 0)
}

#[cfg(not(unix))]
fn is_executable(_: &Path) -> bool {
    true
}

/// The concat list for the frames: each file for as long as it was on screen,
/// plus the holds (a frame is split where a hold falls and shown again for its
/// extra time).
#[allow(clippy::case_sensitive_file_extension_comparisons)] // Astral writes lowercase names
fn concat_list(r: &Report, holds: &[(u64, u64)]) -> Option<String> {
    let video = r.video.as_ref()?;
    let t0 = video.frames.first()?.ts;
    let ok = |f: &str| f.starts_with("frames/") && !f.contains("..") && f.ends_with(".png") && f.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '.' | '_' | '-'));
    let frames: Vec<_> = video.frames.iter().filter(|f| ok(&f.file)).collect();
    let last = frames.last()?;
    let rel = |ts: i64| u64::try_from(ts.saturating_sub(t0)).unwrap_or(0);
    let tail = u64::try_from(1000 / i64::try_from(video.fps.max(1)).unwrap_or(4)).unwrap_or(250);
    // (file, ms) segments in paced order.
    let mut segs: Vec<(&str, u64)> = Vec::new();
    let mut pending = holds.iter().peekable();
    for (i, f) in frames.iter().enumerate() {
        let from = rel(f.ts);
        let to = frames.get(i + 1).map_or(from + tail, |n| rel(n.ts).max(from + 1));
        let is_last = i + 1 == frames.len();
        let mut cur = from;
        // A hold at the very start belongs to the first frame; one past the
        // end to the last.
        while let Some(&&(p, x)) = pending.peek() {
            if p > to && !is_last {
                break;
            }
            pending.next();
            let p = p.clamp(from, to);
            if p > cur {
                segs.push((&f.file, p - cur));
                cur = p;
            }
            segs.push((&f.file, x));
        }
        if to > cur {
            segs.push((&f.file, to - cur));
        }
    }
    let mut o = String::from("ffconcat version 1.0\n");
    let mut merged: Vec<(&str, u64)> = Vec::new();
    for (file, d) in segs {
        match merged.last_mut() {
            Some(l) if l.0 == file => l.1 += d,
            _ => merged.push((file, d)),
        }
    }
    for (file, d) in &merged {
        let _ = write!(o, "file '{file}'\nduration {}.{:03}\n", d / 1000, d % 1000);
    }
    // The concat demuxer drops the last duration unless the file is repeated.
    let _ = writeln!(o, "file '{}'", last.file);
    Some(o)
}

fn run_ffmpeg(ffmpeg: &Path, dir: &Path, args: &[&str], deadline: Instant, cancel: &AtomicBool) -> Result<(), Stop> {
    let log = dir.join("guide-ffmpeg.log");
    let file = std::fs::File::create(&log).map_err(|e| Stop::Failed(format!("could not run ffmpeg: {e}")))?;
    let mut child = Command::new(ffmpeg).current_dir(dir).args(args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::from(file)).spawn().map_err(|e| Stop::Failed(format!("could not start ffmpeg: {e}")))?;
    let status = loop {
        match child.try_wait() {
            Ok(Some(s)) => break Ok(s),
            Ok(None) if cancel.load(Ordering::Relaxed) => {
                let _ = child.kill();
                let _ = child.wait();
                break Err(Stop::Final("the run was stopped".to_owned()));
            }
            Ok(None) if Instant::now() >= deadline => {
                let _ = child.kill();
                let _ = child.wait();
                break Err(Stop::Final("ffmpeg did not finish in time".to_owned()));
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(25)),
            Err(e) => break Err(Stop::Failed(format!("ffmpeg: {e}"))),
        }
    };
    let tail = std::fs::read_to_string(&log).unwrap_or_default();
    let _ = std::fs::remove_file(&log);
    match status {
        Ok(s) if s.success() => Ok(()),
        Ok(s) => {
            let last = tail.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("no message");
            Err(Stop::Failed(format!("ffmpeg failed ({s}): {}", last.replace(dir.to_string_lossy().as_ref(), ".").chars().take(300).collect::<String>())))
        }
        Err(e) => Err(e),
    }
}

/// Encode `guide.mp4` in `dir` from the report's frames, with the subtitles as
/// a soft track when they can be muxed (else without).
fn encode(r: &Report, holds: &[(u64, u64)], dir: &Path, ffmpeg: &Path, lang: &str, deadline: Instant, cancel: &AtomicBool) -> Result<(), String> {
    let list = concat_list(r, holds).ok_or("no usable frames")?;
    let list_path = dir.join(FRAMES_LIST);
    std::fs::write(&list_path, list).map_err(|e| format!("could not write the frame list: {e}"))?;
    let out = format!("{GUIDE_MP4}.part.mp4");
    let vf = "scale=trunc(iw/2)*2:trunc(ih/2)*2";
    // Soft subtitles first, then none; each with the current and the older
    // spelling of the frame-timing flag. One deadline for all of them, and no
    // other attempt after a timeout or a stop.
    let mut why = String::new();
    let mut done = false;
    'attempts: for with_subs in [true, false] {
        for sync in [["-fps_mode", "vfr"], ["-vsync", "vfr"]] {
            let mut a = vec!["-y", "-loglevel", "error", "-f", "concat", "-safe", "1", "-i", FRAMES_LIST];
            if with_subs {
                a.extend(["-f", "webvtt", "-i", SUBTITLES_VTT]);
            }
            a.extend(["-map", "0:v"]);
            if with_subs {
                a.extend(["-map", "1:0", "-c:s", "mov_text", "-metadata:s:s:0", lang]);
            }
            a.extend(["-c:v", "libx264", "-pix_fmt", "yuv420p", "-vf", vf]);
            a.extend(sync);
            a.extend(["-movflags", "+faststart", &out]);
            match run_ffmpeg(ffmpeg, dir, &a, deadline, cancel) {
                Ok(()) => {
                    done = true;
                    break 'attempts;
                }
                Err(Stop::Final(e)) => {
                    why = e;
                    break 'attempts;
                }
                Err(Stop::Failed(e)) => why = e,
            }
        }
    }
    let _ = std::fs::remove_file(&list_path);
    if done {
        std::fs::rename(dir.join(&out), dir.join(GUIDE_MP4)).map_err(|e| format!("could not write {GUIDE_MP4}: {e}"))
    } else {
        let _ = std::fs::remove_file(dir.join(&out));
        Err(why)
    }
}

/// ISO 639-2 code for the subtitle track's `language` tag.
fn iso3(code: &str) -> &'static str {
    match code {
        "es" => "language=spa",
        "pl" => "language=pol",
        _ => "language=eng",
    }
}

/// Write the subtitles (and, with `ffmpeg`, `guide.mp4`) of the **sealed**
/// report `r` into its run folder `dir`.
///
/// `None` when the run has no recorded frames to time the subtitles against.
/// A missing `ffmpeg` or a failed encode is a warning in the result, never an
/// error: the subtitles are still there.
#[must_use]
pub fn build(r: &Report, dir: &Path, ffmpeg: Option<&Path>) -> Option<GuideMedia> {
    build_with(r, dir, ffmpeg, Instant::now() + ENCODE_DEADLINE, &AtomicBool::new(false))
}

/// [`build`] with the encode's overall `deadline` and a `cancel` flag (a
/// stopped run kills `ffmpeg`).
#[must_use]
pub fn build_with(r: &Report, dir: &Path, ffmpeg: Option<&Path>, deadline: Instant, cancel: &AtomicBool) -> Option<GuideMedia> {
    let cues = cues(r);
    if cues.is_empty() {
        return None;
    }
    let mut media = GuideMedia { video: None, vtt: SUBTITLES_VTT.into(), srt: SUBTITLES_SRT.into(), warnings: Vec::new() };
    let write = |cues: &[Cue]| -> bool {
        [(SUBTITLES_VTT, vtt(cues)), (SUBTITLES_SRT, srt(cues))].into_iter().all(|(name, body)| {
            let r = crate::testrun::write_private(&dir.join(name), body.as_bytes());
            if let Err(e) = &r {
                tracing::warn!(error = %e, file = name, "guide video: could not write the subtitles");
            }
            r.is_ok()
        })
    };
    // Without ffmpeg there is no paced video: the subtitles keep the
    // recording's own timing (recording.png, recording.mp4).
    let Some(f) = ffmpeg else {
        if !write(&cues) {
            return None;
        }
        media.warnings.push(format!("{GUIDE_MP4} was not written: ffmpeg was not found on PATH (the subtitles were written; install ffmpeg to get the video)"));
        return Some(media);
    };
    let pace = r.guide.as_ref().and_then(|g| g.pace).unwrap_or_default();
    let hs = holds(r, &cues, &pace);
    // The subtitles follow the paced timeline of the video they ride on.
    if !write(&paced_cues(&cues, &hs)) {
        return None;
    }
    let lang = iso3(r.guide.as_ref().map_or("en", |g| g.lang.as_str()));
    match encode(r, &hs, dir, f, lang, deadline, cancel) {
        Ok(()) => media.video = Some(GUIDE_MP4.into()),
        Err(e) => {
            // No paced video: the subtitles go back to the recording's timing.
            if !write(&cues) {
                return None;
            }
            media.warnings.push(format!("{GUIDE_MP4} was not written: {e}"));
        }
    }
    Some(media)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testrun::{Action, Evidence, Frame, GuideInfo, Status, Step, Video, MASK};

    fn action(ts: i64, ms: u64, caption: &str) -> Action {
        Action { tool: "click".into(), target: None, detail: None, ok: true, error: None, ms, ts, caption: Some(caption.into()), point: None, shot: None, navigated: false, guide_shot: None, guide_caption: None }
    }

    fn step(index: usize, name: &str, started: i64, ended: i64, actions: Vec<Action>) -> Step {
        Step { index, name: name.into(), status: Status::Passed, started_at: started, ended_at: ended, duration_ms: 0, error: None, failed_assertion: None, assertions: vec![], actions, evidence: Evidence::default() }
    }

    /// A 10 s video starting at epoch 100_000.
    fn report() -> Report {
        let mut r = Report::new("20261104-153012-demo".into(), "Demo".into(), 0, "run1".into());
        r.guide = Some(GuideInfo { lang: "pl".into(), ..GuideInfo::default() });
        r.video = Some(Video { frames: (0..40).map(|i| Frame { file: format!("frames/{:06}.png", i + 1), ts: 100_000 + i * 250 }).collect(), fps: 4, duration_ms: 10_000, ..Video::default() });
        r.steps = vec![
            step(1, "Open the page", 100_000, 102_000, vec![action(101_000, 200, "przejdź do http://127.0.0.1:4555/")]),
            step(2, "Sign in", 102_000, 108_000, vec![action(103_000, 100, "wpisz «a@b.c» w polu «E-mail»"), action(105_000, 100, "kliknij «Zaloguj»")]),
            step(3, "Check", 108_000, 109_000, vec![]),
        ];
        r
    }

    #[test]
    fn stamps_are_hh_mm_ss_with_a_dot_for_vtt_and_a_comma_for_srt() {
        assert_eq!(stamp(0, '.'), "00:00:00.000");
        assert_eq!(stamp(3_723_456, ','), "01:02:03,456");
        assert_eq!(stamp(59_999, '.'), "00:00:59.999");
    }

    #[test]
    fn cues_follow_the_captions_on_screen_from_the_first_frame() {
        let c = cues(&report());
        // Step 1: 1000 ms in, lead 500 → 500; step 2 at 3000/5000; step 3 has no caption → its title over the step.
        assert_eq!(c.len(), 4, "{c:?}");
        assert_eq!((c[0].start_ms, c[0].text.as_str()), (500, "Przejdź do http://127.0.0.1:4555/"));
        assert_eq!(c[1].text, "Wpisz «a@b.c» w polu «E-mail»");
        assert_eq!(c[2].text, "Kliknij «Zaloguj»");
        assert_eq!((c[3].start_ms, c[3].text.as_str()), (8000, "Check"));
        for w in c.windows(2) {
            assert!(w[0].end_ms <= w[1].start_ms, "cues never overlap: {w:?}");
        }
        assert!(c.iter().all(|x| x.end_ms > x.start_ms && x.end_ms - x.start_ms <= MAX_CUE_MS && x.end_ms <= 10_000));
    }

    #[test]
    fn a_step_with_no_caption_uses_its_translated_title() {
        let mut r = report();
        r.guide.as_mut().unwrap().step_titles.insert("Check".into(), "Sprawdzenie".into());
        assert_eq!(cues(&r).last().unwrap().text, "Sprawdzenie");
    }

    #[test]
    fn a_guide_caption_wins_like_in_the_guide() {
        let mut r = report();
        r.steps[1].actions[0].guide_caption = Some("wpisz swoje hasło w polu «Hasło»".into());
        assert_eq!(cues(&r)[1].text, "Wpisz swoje hasło w polu «Hasło»");
    }

    #[test]
    fn no_frames_no_cues() {
        let mut r = report();
        r.video.as_mut().unwrap().frames.clear();
        assert!(cues(&r).is_empty());
        r.video = None;
        assert!(cues(&r).is_empty());
    }

    #[test]
    fn vtt_has_its_header_dotted_stamps_and_escapes_markup() {
        let c = vec![
            Cue { start_ms: 1250, end_ms: 3000, text: "Kliknij «Zaloguj & <b>wyjdź</b> -->»".into() },
            Cue { start_ms: 3_661_001, end_ms: 3_662_000, text: "line one\n\n  line two\r\nthree".into() },
        ];
        let v = vtt(&c);
        assert!(v.starts_with("WEBVTT\n\n00:00:01.250 --> 00:00:03.000\n"), "{v}");
        assert!(v.contains("Kliknij «Zaloguj &amp; &lt;b&gt;wyjdź&lt;/b&gt; --&gt;»\n"), "{v}");
        assert!(v.contains("01:01:01.001 --> 01:01:02.000\nline one\nline two\nthree\n\n"), "{v}");
        assert!(!v.contains("<b>") && !v.contains("\n\n\n"));
    }

    #[test]
    fn srt_numbers_cues_uses_commas_and_never_leaves_tags() {
        let c = vec![Cue { start_ms: 0, end_ms: 900, text: "a <i>b</i>".into() }, Cue { start_ms: 1000, end_ms: 2000, text: "x\ny".into() }];
        assert_eq!(srt(&c), "1\n00:00:00,000 --> 00:00:00,900\na ‹i›b‹/i›\n\n2\n00:00:01,000 --> 00:00:02,000\nx\ny\n\n");
    }

    #[test]
    fn a_secret_is_never_in_the_subtitles() {
        let mut r = report();
        r.steps[1].actions[0].caption = Some("wpisz «hunter2hunter2» w polu «Hasło»".into());
        r.steps[1].actions[1].caption = Some("kliknij «hunter2hunter2»".into());
        r.steps[1].name = "Sign in as hunter2hunter2".into();
        // What the run writes is built from the sealed report.
        let sealed = r.sealed(&["hunter2hunter2".into()]);
        let all = format!("{}{}", vtt(&cues(&sealed)), srt(&cues(&sealed)));
        assert!(!all.contains("hunter2hunter2"), "{all}");
        assert!(all.contains(MASK), "{all}");
    }

    #[test]
    fn the_frame_list_keeps_each_frames_time_and_the_last_one_twice() {
        let mut r = report();
        r.video.as_mut().unwrap().frames = vec![Frame { file: "frames/000001.png".into(), ts: 1000 }, Frame { file: "frames/000002.png".into(), ts: 1400 }, Frame { file: "../evil.png".into(), ts: 1500 }, Frame { file: "frames/000003.png".into(), ts: 1900 }];
        let l = concat_list(&r, &[]).unwrap();
        assert_eq!(l, "ffconcat version 1.0\nfile 'frames/000001.png'\nduration 0.400\nfile 'frames/000002.png'\nduration 0.500\nfile 'frames/000003.png'\nduration 0.250\nfile 'frames/000003.png'\n");
    }

    fn listed_ms(list: &str) -> u64 {
        list.lines().filter_map(|l| l.strip_prefix("duration ")).map(|d| (d.parse::<f64>().unwrap() * 1000.0).round() as u64).sum()
    }

    #[test]
    fn pacing_holds_each_cue_for_its_reading_time_and_the_subtitles_follow_the_same_timeline() {
        let r = report();
        let real = cues(&r);
        let p = Pace::default();
        let hs = holds(&r, &real, &p);
        let paced = paced_cues(&real, &hs);
        assert_eq!(paced.len(), real.len());
        for (c, pc) in real.iter().zip(&paced) {
            let want = reading_ms(&c.text, &p).max(c.end_ms - c.start_ms);
            assert!(pc.end_ms - pc.start_ms >= want.saturating_sub(1) || pc.end_ms - pc.start_ms >= reading_ms(&c.text, &p), "{c:?} -> {pc:?}");
            assert!(pc.end_ms - pc.start_ms >= 1200, "at least the minimum reading time: {pc:?}");
        }
        for w in paced.windows(2) {
            assert!(w[0].end_ms <= w[1].start_ms, "paced cues never overlap: {w:?}");
        }
        // The video is the real timeline plus every hold, and the cues end inside it.
        let list = concat_list(&r, &hs).unwrap();
        let total = listed_ms(&list); // the repeated last file has no duration line
        let real_total = 39 * 250 + 250;
        assert_eq!(total, real_total + hs.iter().map(|h| h.1).sum::<u64>(), "{list}");
        assert!(paced.last().unwrap().end_ms <= total, "{paced:?} in {total}");
        // A step's first frame is held about 0.8 s.
        assert!(hs.iter().any(|h| h.1 >= STEP_HOLD_MS));
        // Longer text, longer hold, capped.
        assert_eq!(reading_ms("", &p), 1200);
        assert_eq!(reading_ms(&"x".repeat(20), &p), 1200 + 20 * 55);
        assert_eq!(reading_ms(&"x".repeat(500), &p), 8000);
    }

    #[test]
    fn pacing_off_keeps_the_runs_own_timing() {
        let r = report();
        let real = cues(&r);
        let off = Pace { min_ms: 0, per_char_ms: 0, max_ms: 0 };
        assert!(holds(&r, &real, &off).is_empty());
        assert_eq!(paced_cues(&real, &[]), real);
        assert_eq!(concat_list(&r, &[]).unwrap().matches("duration").count(), 40);
    }

    #[test]
    fn a_hold_splits_the_frame_it_falls_in() {
        let mut r = report();
        r.video.as_mut().unwrap().frames = vec![Frame { file: "frames/000001.png".into(), ts: 1000 }, Frame { file: "frames/000002.png".into(), ts: 2000 }];
        let l = concat_list(&r, &[(500, 3000), (5000, 100)]).unwrap();
        assert_eq!(l, "ffconcat version 1.0\nfile 'frames/000001.png'\nduration 4.000\nfile 'frames/000002.png'\nduration 0.350\nfile 'frames/000002.png'\n");
        assert_eq!(stretch(499, &[(500, 3000)]), 499);
        assert_eq!(stretch(500, &[(500, 3000)]), 3500);
    }

    #[test]
    fn without_ffmpeg_the_subtitles_are_written_and_a_warning_says_why() {
        let d = tempfile::tempdir().unwrap();
        let m = build(&report(), d.path(), None).unwrap();
        assert!(m.video.is_none() && m.warnings.len() == 1 && m.warnings[0].contains("ffmpeg was not found"), "{m:?}");
        assert!(std::fs::read_to_string(d.path().join("subtitles.vtt")).unwrap().starts_with("WEBVTT"));
        assert!(std::fs::read_to_string(d.path().join("subtitles.srt")).unwrap().starts_with("1\n"));
        assert!(!d.path().join("guide.mp4").exists());
    }

    #[test]
    fn a_failing_ffmpeg_is_a_warning_and_leaves_no_partial_file() {
        let d = tempfile::tempdir().unwrap();
        std::fs::create_dir(d.path().join("frames")).unwrap();
        // `false` exits 1 whatever it is given (a stand-in encoder that fails).
        let Some(f) = std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()).map(|p| p.join("false")).find(|p| p.is_file()) else { return };
        let m = build(&report(), d.path(), Some(&f)).unwrap();
        assert!(m.video.is_none() && m.warnings[0].contains("guide.mp4 was not written: ffmpeg failed"), "{m:?}");
        let names: Vec<_> = std::fs::read_dir(d.path()).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        assert!(names.iter().all(|n| matches!(n.as_str(), "frames" | "subtitles.vtt" | "subtitles.srt")), "{names:?}");
    }

    #[cfg(unix)]
    fn fake_ffmpeg(dir: &Path, body: &str) -> PathBuf {
        use std::os::unix::fs::PermissionsExt as _;
        let p = dir.join("ffmpeg");
        std::fs::write(&p, format!("#!/bin/sh\n{body}\n")).unwrap();
        std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
        std::fs::canonicalize(&p).unwrap()
    }

    #[cfg(unix)]
    #[test]
    fn a_slow_encode_stops_at_the_deadline_once_and_leaves_the_subtitles() {
        let d = tempfile::tempdir().unwrap();
        let bin = tempfile::tempdir().unwrap();
        let slow = fake_ffmpeg(bin.path(), "sleep 30");
        let t = Instant::now();
        let m = build_with(&report(), d.path(), Some(&slow), Instant::now() + Duration::from_millis(700), &AtomicBool::new(false)).unwrap();
        // One deadline for every attempt, and no retry after a timeout.
        assert!(t.elapsed() < Duration::from_secs(5), "{:?}", t.elapsed());
        assert!(m.video.is_none() && m.warnings[0].contains("did not finish in time"), "{m:?}");
        assert!(d.path().join("subtitles.vtt").is_file() && !d.path().join("guide.mp4").exists() && !d.path().join("guide.mp4.part.mp4").exists());
        // The subtitles are back on the recording's own timing (no paced video).
        assert!(std::fs::read_to_string(d.path().join("subtitles.vtt")).unwrap().contains("00:00:00.500 --> "));
    }

    #[cfg(unix)]
    #[test]
    fn a_stopped_run_kills_ffmpeg() {
        let d = tempfile::tempdir().unwrap();
        let bin = tempfile::tempdir().unwrap();
        let slow = fake_ffmpeg(bin.path(), "sleep 30");
        let stop = AtomicBool::new(true);
        let t = Instant::now();
        let m = build_with(&report(), d.path(), Some(&slow), Instant::now() + Duration::from_secs(60), &stop).unwrap();
        assert!(t.elapsed() < Duration::from_secs(5) && m.warnings[0].contains("the run was stopped"), "{m:?}");
    }

    #[cfg(unix)]
    #[test]
    fn ffmpeg_is_found_only_as_an_absolute_executable_file() {
        use std::os::unix::fs::PermissionsExt as _;
        let a = tempfile::tempdir().unwrap();
        let b = tempfile::tempdir().unwrap();
        // A file without the execute bit is skipped.
        std::fs::write(a.path().join("ffmpeg"), "#!/bin/sh\n").unwrap();
        std::fs::set_permissions(a.path().join("ffmpeg"), std::fs::Permissions::from_mode(0o644)).unwrap();
        assert_eq!(find_ffmpeg_in(&[a.path().to_path_buf()]), None);
        // A relative entry (the working directory, "." or empty) is skipped.
        assert_eq!(find_ffmpeg_in(&[PathBuf::new(), PathBuf::from("."), PathBuf::from("bin")]), None);
        let good = fake_ffmpeg(b.path(), "exit 0");
        assert_eq!(find_ffmpeg_in(&[PathBuf::from("."), a.path().to_path_buf(), b.path().to_path_buf()]), Some(good.clone()));
        // A symlink is resolved: the canonical file is what runs.
        let l = tempfile::tempdir().unwrap();
        std::os::unix::fs::symlink(&good, l.path().join("ffmpeg")).unwrap();
        assert_eq!(find_ffmpeg_in(&[l.path().to_path_buf()]), Some(good));
    }

    #[test]
    fn a_frame_list_never_names_a_path_that_leaves_the_frames_folder() {
        let mut r = report();
        r.video.as_mut().unwrap().frames = vec![Frame { file: "frames/../../etc/x.png".into(), ts: 1000 }, Frame { file: "frames/000001.png".into(), ts: 1400 }];
        let l = concat_list(&r, &[]).unwrap();
        assert!(!l.contains("..") && l.contains("frames/000001.png"), "{l}");
    }

    #[test]
    fn a_run_with_no_frames_writes_nothing() {
        let d = tempfile::tempdir().unwrap();
        let mut r = report();
        r.video = None;
        assert!(build(&r, d.path(), None).is_none());
        assert_eq!(std::fs::read_dir(d.path()).unwrap().count(), 0);
    }
}
