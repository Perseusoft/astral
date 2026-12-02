//! Native (trusted) input: what the server asks the host to deliver, and the
//! platform-neutral mapping from text and key names to key strokes.
//!
//! The host delivers these as real `NSEvent`s straight to the tab's
//! `WKWebView` (`-mouseDown:`/`-keyDown:`), which WebKit turns into DOM events
//! with `isTrusted === true`. Measured on macOS 27 (see
//! `tests/fixtures/webkit_harness.swift` and `devmcp/engine/mac.rs`):
//!
//! * delivered to the view itself, the events work while Astral is **not**
//!   the frontmost app and its window is not key — nothing is activated, no
//!   other app loses focus — and also for a hidden panel parked at
//!   (-100000, -100000), an ordered-out window, or a minimised one;
//! * routed through `-[NSWindow sendEvent:]` instead (what WebKit's own
//!   WebDriver does) they are swallowed unless the window is key in the
//!   active app, which would mean stealing focus. Not used.
//!
//! Key codes follow the US ANSI layout, as WebKit's WebDriver does; a
//! character with no key on that layout (é, 日, 😀) is sent with key code 0
//! and the character itself, which WebKit inserts as typed (`code` then reads
//! "KeyA", the same compromise WebDriver makes).

// Product names (WebKit, WebDriver, AppKit) are prose here, not identifiers.
#![allow(clippy::doc_markdown)]

use serde::Serialize;

/// Up to this many characters are typed one key stroke per character.
pub const PER_KEY_MAX_CHARS: usize = 500;
/// Longer text goes in chunks of this many characters per key stroke (WebKit
/// inserts a multi-character `characters` string as one `insertText`).
/// Measured: ~1 ms per stroke either way.
pub const CHUNK_CHARS: usize = 64;

/// Modifier keys held during a stroke.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[allow(clippy::struct_excessive_bools)] // four keys, four flags
pub struct Modifiers {
    pub shift: bool,
    pub control: bool,
    pub option: bool,
    pub command: bool,
}

/// One key pressed and released.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyStroke {
    /// macOS virtual key code (`kVK_*`).
    pub key_code: u16,
    /// `-[NSEvent characters]`.
    pub chars: String,
    /// `-[NSEvent charactersIgnoringModifiers]`.
    pub chars_ignoring_modifiers: String,
    pub modifiers: Modifiers,
}

/// What the server asks the host to deliver.
#[derive(Debug, Clone, PartialEq)]
pub enum NativeInput {
    /// A click (or double click) at a point in the tab's viewport, in CSS
    /// pixels from its top-left corner.
    Click { x: f64, y: f64, count: u8 },
    /// Key strokes to whatever has focus in the tab.
    Keys(Vec<KeyStroke>),
}

/// What the host saw while delivering.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeReport {
    /// Astral was the active (frontmost) app.
    pub app_active: bool,
    /// The tab's window was the key window.
    pub window_key: bool,
    /// The tab's view was inside the visible part of a visible window (false
    /// for hidden panels, minimised or ordered-out windows). Delivery works
    /// either way; this is reported so results say what happened.
    pub on_screen: bool,
}

const fn stroke_code(c: char) -> Option<(u16, bool)> {
    // (key code, needs shift) on the US ANSI layout.
    Some(match c {
        'a' => (0, false), 's' => (1, false), 'd' => (2, false), 'f' => (3, false), 'h' => (4, false),
        'g' => (5, false), 'z' => (6, false), 'x' => (7, false), 'c' => (8, false), 'v' => (9, false),
        'b' => (11, false), 'q' => (12, false), 'w' => (13, false), 'e' => (14, false), 'r' => (15, false),
        'y' => (16, false), 't' => (17, false), '1' => (18, false), '2' => (19, false), '3' => (20, false),
        '4' => (21, false), '6' => (22, false), '5' => (23, false), '=' => (24, false), '9' => (25, false),
        '7' => (26, false), '-' => (27, false), '8' => (28, false), '0' => (29, false), ']' => (30, false),
        'o' => (31, false), 'u' => (32, false), '[' => (33, false), 'i' => (34, false), 'p' => (35, false),
        'l' => (37, false), 'j' => (38, false), '\'' => (39, false), 'k' => (40, false), ';' => (41, false),
        '\\' => (42, false), ',' => (43, false), '/' => (44, false), 'n' => (45, false), 'm' => (46, false),
        '.' => (47, false), '`' => (50, false), ' ' => (49, false),
        '!' => (18, true), '@' => (19, true), '#' => (20, true), '$' => (21, true), '%' => (23, true),
        '^' => (22, true), '&' => (26, true), '*' => (28, true), '(' => (25, true), ')' => (29, true),
        '_' => (27, true), '+' => (24, true), '{' => (33, true), '}' => (30, true), '|' => (42, true),
        ':' => (41, true), '"' => (39, true), '<' => (43, true), '>' => (47, true), '?' => (44, true),
        '~' => (50, true),
        _ => return None,
    })
}

fn char_stroke(c: char) -> KeyStroke {
    let s = c.to_string();
    let (code, shift) = if c.is_ascii_uppercase() {
        (stroke_code(c.to_ascii_lowercase()).map_or(0, |(k, _)| k), true)
    } else {
        stroke_code(c).unwrap_or((0, false))
    };
    KeyStroke { key_code: code, chars: s.clone(), chars_ignoring_modifiers: s, modifiers: Modifiers { shift, ..Modifiers::default() } }
}

fn named(code: u16, ch: char) -> KeyStroke {
    KeyStroke { key_code: code, chars: ch.to_string(), chars_ignoring_modifiers: ch.to_string(), modifiers: Modifiers::default() }
}

/// The Return key.
#[must_use]
pub fn enter() -> KeyStroke {
    named(36, '\r')
}

/// Backspace (macOS "Delete"), which clears a selection.
#[must_use]
pub fn backspace() -> KeyStroke {
    named(51, '\u{7f}')
}

fn named_key(name: &str) -> Option<KeyStroke> {
    let lower = name.to_ascii_lowercase();
    Some(match lower.as_str() {
        "enter" | "return" => enter(),
        "tab" => named(48, '\t'),
        "escape" | "esc" => named(53, '\u{1b}'),
        "backspace" => backspace(),
        "delete" => named(117, '\u{f728}'),
        "space" | "spacebar" => named(49, ' '),
        "arrowup" | "up" => named(126, '\u{f700}'),
        "arrowdown" | "down" => named(125, '\u{f701}'),
        "arrowleft" | "left" => named(123, '\u{f702}'),
        "arrowright" | "right" => named(124, '\u{f703}'),
        "home" => named(115, '\u{f729}'),
        "end" => named(119, '\u{f72b}'),
        "pageup" => named(116, '\u{f72c}'),
        "pagedown" => named(121, '\u{f72d}'),
        f if f.len() >= 2 && f.starts_with('f') => {
            const F: [u16; 12] = [122, 120, 99, 118, 96, 97, 98, 100, 101, 109, 103, 111];
            let n: u32 = f[1..].parse().ok()?;
            let code = *F.get(usize::try_from(n.checked_sub(1)?).ok()?)?;
            named(code, char::from_u32(0xF704 + n - 1)?)
        }
        _ => return None,
    })
}

/// A parsed `press_key` combo.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Combo {
    pub stroke: KeyStroke,
    /// The key name as given, without modifiers (`Enter`, `a`).
    pub key: String,
}

impl Combo {
    /// Enter and Space are the keys that commonly activate a link, a button
    /// or a form, so they get a navigation settle window.
    #[must_use]
    pub fn may_navigate(&self) -> bool {
        matches!(self.stroke.key_code, 36 | 49 | 76)
    }

    /// Keys a browser treats as "go back/forward" when no text field has
    /// focus: Backspace, and Alt or Cmd with the left/right arrow. Sent
    /// natively to a page with nothing editable focused, they leave the page.
    #[must_use]
    pub fn leaves_page_unfocused(&self) -> bool {
        let m = &self.stroke.modifiers;
        self.stroke.key_code == 51 || (matches!(self.stroke.key_code, 123 | 124) && (m.option || m.command))
    }
}

/// Parse `Shift+Tab`, `Control+a`, `Enter`, `é`… into one key stroke.
///
/// # Errors
///
/// An unknown key name or modifier, with the accepted forms.
pub fn parse_combo(combo: &str) -> Result<Combo, String> {
    const HELP: &str = "use names like Enter, Tab, Escape, Backspace, ArrowDown, PageUp, F5, a single character, with Shift+/Control+/Alt+/Meta+ prefixes";
    let combo = combo.trim();
    if combo.is_empty() {
        return Err(format!("empty key: {HELP}"));
    }
    // A lone "+" is the plus key, and "Shift++" is Shift and plus.
    let (mods_part, key) = match combo.strip_suffix("++") {
        Some(rest) => (Some(rest), "+"),
        None if combo == "+" => (None, "+"),
        None => match combo.rsplit_once('+') {
            Some((m, k)) if !k.is_empty() => (Some(m), k),
            Some(_) => return Err(format!("unsupported key {combo:?}: {HELP}")),
            None => (None, combo),
        },
    };
    let mut mods = Modifiers::default();
    if let Some(m) = mods_part {
        let parts: Vec<&str> = m.split('+').collect();
        if parts.len() > 3 {
            return Err(format!("too many modifiers in {combo:?}"));
        }
        for p in parts {
            match p.to_ascii_lowercase().as_str() {
                "shift" => mods.shift = true,
                "control" | "ctrl" => mods.control = true,
                "alt" | "option" | "opt" => mods.option = true,
                "meta" | "cmd" | "command" => mods.command = true,
                _ => return Err(format!("unknown modifier {p:?}: {HELP}")),
            }
        }
    }
    let mut chars = key.chars();
    let mut stroke = match (chars.next(), chars.next()) {
        (Some(c), None) => char_stroke(c),
        _ => named_key(key).ok_or_else(|| format!("unsupported key {key:?}: {HELP}"))?,
    };
    stroke.modifiers.shift |= mods.shift;
    stroke.modifiers.control = mods.control;
    stroke.modifiers.option = mods.option;
    stroke.modifiers.command = mods.command;
    if mods.control {
        // What AppKit reports for Control+letter: the C0 control character.
        if let Some(c) = stroke.chars_ignoring_modifiers.chars().next().filter(char::is_ascii_alphabetic) {
            let code = (c.to_ascii_lowercase() as u32) - u32::from(b'a') + 1;
            if let Some(cc) = char::from_u32(code) {
                stroke.chars = cc.to_string();
            }
        }
    }
    Ok(Combo { stroke, key: key.to_owned() })
}

/// Key strokes that type `text` into the focused field.
///
/// Up to [`PER_KEY_MAX_CHARS`] characters: one stroke per character, so the
/// page sees keydown/keypress/beforeinput/input/keyup for each. Longer text:
/// chunks of [`CHUNK_CHARS`] characters per stroke. A newline is an Enter
/// stroke in a multi-line field and dropped in a single-line one (where it
/// would submit the form, which is what `submit` is for).
///
/// # Errors
///
/// When the text holds a tab or another control character, which a key
/// stroke would turn into navigation or a shortcut rather than text: the
/// caller types such text synthetically.
pub fn text_strokes(text: &str, multiline: bool) -> Result<Vec<KeyStroke>, String> {
    if let Some(c) = text.chars().find(|c| c.is_control() && *c != '\n' && *c != '\r') {
        return Err(format!("the text contains the control character U+{:04X}, which a native key stroke would not insert as text", u32::from(c)));
    }
    let chunked = text.chars().count() > PER_KEY_MAX_CHARS;
    let mut out = Vec::new();
    let mut chunk = String::new();
    let flush = |chunk: &mut String, out: &mut Vec<KeyStroke>| {
        if !chunk.is_empty() {
            out.push(KeyStroke { key_code: 0, chars: chunk.clone(), chars_ignoring_modifiers: chunk.clone(), modifiers: Modifiers::default() });
            chunk.clear();
        }
    };
    let mut prev_cr = false;
    for c in text.chars() {
        if c == '\r' || c == '\n' {
            // CRLF is one line break.
            let is_lf_after_cr = c == '\n' && prev_cr;
            prev_cr = c == '\r';
            if is_lf_after_cr || !multiline {
                continue;
            }
            flush(&mut chunk, &mut out);
            out.push(enter());
            continue;
        }
        prev_cr = false;
        if chunked {
            chunk.push(c);
            if chunk.chars().count() >= CHUNK_CHARS {
                flush(&mut chunk, &mut out);
            }
        } else {
            out.push(char_stroke(c));
        }
    }
    flush(&mut chunk, &mut out);
    Ok(out)
}

// ── GDK (Linux, WebKitGTK) ──────────────────────────────────────────────────

/// What one [`KeyStroke`] becomes on WebKitGTK (`devmcp/engine/gtk.rs`).
///
/// Platform-neutral so the mapping is tested on every OS; the desktop app
/// turns a [`GdkKey::Press`] into a `GdkEventKey` pair handed to the view.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum GdkKey {
    /// A key press and release: an X keysym (`GDK_KEY_*`) and the modifiers
    /// held. Characters are typed by their keysym, which GTK's input method
    /// commits as text.
    Press { keyval: u32, modifiers: Modifiers },
    /// Text with no key of its own (a long chunk from [`text_strokes`]):
    /// inserted whole with WebKit's `InsertText` editing command, one
    /// `beforeinput`/`input` pair, as `Input.insertText` does over CDP.
    Insert(String),
}

/// `gdk_unicode_to_keyval`: Latin-1 characters are their own keysym, every
/// other character is `0x0100_0000 | code point`, which GDK maps back to the
/// character (`gdk_keyval_to_unicode`).
#[must_use]
pub fn unicode_keyval(c: char) -> u32 {
    let cp = u32::from(c);
    if (0x20..=0x7e).contains(&cp) || (0xa0..=0xff).contains(&cp) {
        cp
    } else {
        0x0100_0000 | cp
    }
}

/// The X keysym of a named key, by macOS key code (what [`KeyStroke`] carries).
const fn gdk_named(mac_code: u16, shift: bool) -> Option<u32> {
    Some(match mac_code {
        36 => 0xff0d,             // Return
        76 => 0xff8d,             // KP_Enter
        48 if shift => 0xfe20,    // ISO_Left_Tab (what GTK reports for Shift+Tab)
        48 => 0xff09,             // Tab
        53 => 0xff1b,             // Escape
        51 => 0xff08,             // BackSpace
        117 => 0xffff,            // Delete
        126 => 0xff52,            // Up
        125 => 0xff54,            // Down
        123 => 0xff51,            // Left
        124 => 0xff53,            // Right
        115 => 0xff50,            // Home
        119 => 0xff57,            // End
        116 => 0xff55,            // Prior (Page Up)
        121 => 0xff56,            // Next (Page Down)
        122 => 0xffbe,            // F1
        120 => 0xffbf,
        99 => 0xffc0,
        118 => 0xffc1,
        96 => 0xffc2,
        97 => 0xffc3,
        98 => 0xffc4,
        100 => 0xffc5,
        101 => 0xffc6,
        109 => 0xffc7,
        103 => 0xffc8,
        111 => 0xffc9,            // F12
        _ => return None,
    })
}

/// The GDK form of one key stroke.
///
/// * A multi-character chunk (key code 0) is [`GdkKey::Insert`].
/// * A printable character is its keysym (Shift kept, so `Z` stays `Z`);
///   with Control held the keysym is the bare character's, as X reports
///   Control+A (the C0 character in `chars` is AppKit's, not X's).
/// * A named key (Enter, Tab, arrows, F-keys…) is its keysym by key code.
/// * Anything else is inserted as text.
#[must_use]
pub fn gdk_key(stroke: &KeyStroke) -> GdkKey {
    let bare = if stroke.chars_ignoring_modifiers.is_empty() { &stroke.chars } else { &stroke.chars_ignoring_modifiers };
    if stroke.key_code == 0 && bare.chars().count() > 1 {
        return GdkKey::Insert(stroke.chars.clone());
    }
    let single = bare.chars().next().filter(|_| bare.chars().count() == 1);
    let printable = single.filter(|c| !c.is_control() && !('\u{f700}'..='\u{f8ff}').contains(c));
    let modifiers = stroke.modifiers;
    if let Some(c) = printable {
        let c = if modifiers.shift && c.is_ascii_alphabetic() { c.to_ascii_uppercase() } else { c };
        return GdkKey::Press { keyval: unicode_keyval(c), modifiers };
    }
    match gdk_named(stroke.key_code, modifiers.shift) {
        Some(keyval) => GdkKey::Press { keyval, modifiers },
        None => GdkKey::Insert(stroke.chars.clone()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn history_keys_are_the_ones_that_leave_a_page_without_a_focused_field() {
        let leaves = |k: &str| parse_combo(k).unwrap().leaves_page_unfocused();
        assert!(leaves("Backspace") && leaves("Shift+Backspace"));
        assert!(leaves("Alt+ArrowLeft") && leaves("Meta+ArrowLeft") && leaves("Alt+ArrowRight"));
        assert!(!leaves("ArrowLeft") && !leaves("Shift+ArrowLeft") && !leaves("Enter") && !leaves("Escape") && !leaves("a"));
    }

    #[test]
    fn named_keys_and_characters() {
        let c = parse_combo("Enter").unwrap();
        assert_eq!((c.stroke.key_code, c.stroke.chars.as_str()), (36, "\r"));
        assert!(c.may_navigate());
        let c = parse_combo("Shift+Tab").unwrap();
        assert_eq!(c.stroke.key_code, 48);
        assert!(c.stroke.modifiers.shift && !c.may_navigate());
        assert_eq!(parse_combo("ArrowDown").unwrap().stroke.chars, "\u{f701}");
        assert_eq!(parse_combo("f5").unwrap().stroke.key_code, 96);
        assert_eq!(parse_combo("F12").unwrap().stroke.chars, "\u{f70f}");
        let z = parse_combo("Z").unwrap().stroke;
        assert_eq!((z.key_code, z.modifiers.shift, z.chars.as_str()), (6, true, "Z"));
        let e = parse_combo("é").unwrap().stroke;
        assert_eq!((e.key_code, e.chars.as_str()), (0, "é"));
        assert_eq!(parse_combo("+").unwrap().stroke.key_code, 24);
        let sp = parse_combo("Shift++").unwrap().stroke;
        assert!(sp.modifiers.shift && sp.chars == "+");
    }

    #[test]
    fn modifiers_and_control_characters() {
        let c = parse_combo("Control+a").unwrap().stroke;
        assert!(c.modifiers.control);
        assert_eq!(c.chars, "\u{1}");
        assert_eq!(c.chars_ignoring_modifiers, "a");
        let m = parse_combo("Cmd+Shift+z").unwrap().stroke;
        assert!(m.modifiers.command && m.modifiers.shift);
        assert!(parse_combo("Hyper+a").is_err());
        assert!(parse_combo("Shift+").is_err());
        assert!(parse_combo("Shift+Control+Alt+Meta+a").is_err());
        assert!(parse_combo("NotAKey").is_err());
        assert!(parse_combo("").is_err());
    }

    #[test]
    fn text_is_one_stroke_per_character_with_shift_for_capitals() {
        let s = text_strokes("aZ!é日😀", false).unwrap();
        let chars: Vec<&str> = s.iter().map(|k| k.chars.as_str()).collect();
        assert_eq!(chars, ["a", "Z", "!", "é", "日", "😀"]);
        assert!(s[1].modifiers.shift && s[2].modifiers.shift && !s[0].modifiers.shift);
        assert_eq!(s[2].key_code, 18);
        assert_eq!(s[4].key_code, 0);
    }

    #[test]
    fn newlines_follow_the_field() {
        let one = text_strokes("a\nb\r\nc", false).unwrap();
        assert_eq!(one.iter().map(|k| k.chars.as_str()).collect::<String>(), "abc");
        let multi = text_strokes("a\nb\r\nc", true).unwrap();
        assert_eq!(multi.iter().filter(|k| k.key_code == 36).count(), 2);
        assert!(text_strokes("a\tb", true).is_err());
        assert!(text_strokes("bell\u{7}", true).is_err());
    }

    #[test]
    fn long_text_goes_in_chunks() {
        let long = "x".repeat(PER_KEY_MAX_CHARS + 100);
        let s = text_strokes(&long, false).unwrap();
        assert_eq!(s.len(), (PER_KEY_MAX_CHARS + 100).div_ceil(CHUNK_CHARS));
        assert_eq!(s.iter().map(|k| k.chars.chars().count()).sum::<usize>(), PER_KEY_MAX_CHARS + 100);
        let lines = format!("{}\n{}", "a".repeat(300), "b".repeat(300));
        let s = text_strokes(&lines, true).unwrap();
        assert_eq!(s.iter().filter(|k| k.key_code == 36).count(), 1);
    }

    #[test]
    fn empty_text_is_no_strokes() {
        assert!(text_strokes("", false).unwrap().is_empty());
    }

    #[test]
    fn gdk_keys_are_keysyms() {
        let k = |c: &str| gdk_key(&parse_combo(c).unwrap().stroke);
        let press = |keyval, modifiers| GdkKey::Press { keyval, modifiers };
        let none = Modifiers::default();
        let shift = Modifiers { shift: true, ..Modifiers::default() };
        assert_eq!(k("a"), press(u32::from('a'), none));
        assert_eq!(k("Z"), press(u32::from('Z'), shift));
        assert_eq!(k("Enter"), press(0xff0d, none));
        assert_eq!(k("Tab"), press(0xff09, none));
        assert_eq!(k("Shift+Tab"), press(0xfe20, shift));
        assert_eq!(k("Backspace"), press(0xff08, none));
        assert_eq!(k("ArrowDown"), press(0xff54, none));
        assert_eq!(k("F12"), press(0xffc9, none));
        assert_eq!(k("é"), press(0xe9, none), "Latin-1 is its own keysym");
        assert_eq!(k("日"), press(0x0100_65e5, none));
        let ctrl_a = k("Control+a");
        assert_eq!(ctrl_a, press(u32::from('a'), Modifiers { control: true, ..Modifiers::default() }), "the bare letter, not AppKit's C0");
    }

    #[test]
    fn gdk_text_strokes_and_chunks() {
        let s = text_strokes("aZ!😀", false).unwrap();
        let keys: Vec<GdkKey> = s.iter().map(gdk_key).collect();
        assert_eq!(keys[2], GdkKey::Press { keyval: u32::from('!'), modifiers: Modifiers { shift: true, ..Modifiers::default() } });
        assert_eq!(keys[3], GdkKey::Press { keyval: 0x0101_f600, modifiers: Modifiers::default() });
        let long = text_strokes(&"x".repeat(PER_KEY_MAX_CHARS + 1), false).unwrap();
        assert!(matches!(gdk_key(&long[0]), GdkKey::Insert(ref t) if t.len() == CHUNK_CHARS));
        assert_eq!(unicode_keyval(' '), 0x20);
        assert_eq!(unicode_keyval('\u{a0}'), 0xa0);
        assert_eq!(unicode_keyval('€'), 0x0100_20ac);
    }
}
