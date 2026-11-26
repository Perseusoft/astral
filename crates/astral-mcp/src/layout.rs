//! Viewports and the responsive layout validator (#39).
//!
//! **Viewports.** A saved test (its header or `tests.<id>` of
//! `.astral/config.json`) or a collection may list `viewports`: presets
//! (`mobile`, `tablet`, `desktop`) or custom `{width, height, dpr?, touch?,
//! userAgent?, name?}`. Runners expand the test × viewport matrix; absent
//! means one run at the engine's own size, as before. How a viewport is
//! applied depends on the host ([`crate::server::Host::set_viewport`]) and is
//! reported honestly per part ([`Emulation`]): Chrome over CDP emulates all of
//! it; the app resizes the panel and says the DPR, touch and user agent are
//! `notEmulated`.
//!
//! **Layout validator.** `js/layout.js` (one probe for every engine, appended
//! to the agent library) measures the page and returns findings for six
//! rules ([`RULES`]). It runs three ways: the `layout_check` MCP tool, the
//! `astral.expect.layout()` / `astral.assertLayout()` step, and
//! `layoutCheck: true` on a test or collection (a check after the test, per
//! viewport). Project-wide ignores and thresholds live in `layout` of
//! `.astral/config.json`. An engine that does not lay out pages (Lightpanda)
//! reports the check `skipped`, never `passed`.
//!
//! Everything the probe returns is page-derived: it is validated and capped
//! here ([`parse_probe`]) before it reaches a report or an agent.

use std::fmt::Write as _;

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use crate::capture::clean_text;

/// The rules, in the order findings are explained.
pub const RULES: [&str; 6] = ["horizontal-overflow", "overlap", "text-clipped", "offscreen", "tap-target", "small-text"];
/// Viewports per list.
pub const MAX_VIEWPORTS: usize = 8;
/// Findings kept per check (errors first).
pub const DEFAULT_MAX_FINDINGS: usize = 50;
pub const MAX_FINDINGS: usize = 200;
/// Selectors in `layout.ignore` (and per call).
pub const MAX_IGNORE: usize = 100;
/// The preset names.
pub const PRESETS: [&str; 3] = ["mobile", "tablet", "desktop"];
/// The `mobile` preset's user agent (Safari on an iPhone).
pub const MOBILE_UA: &str = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
/// Widths and heights accepted for a custom viewport.
pub const MIN_SIDE: u32 = 200;
pub const MAX_SIDE: u32 = 4096;

// ── Viewports ────────────────────────────────────────────────────────────────

/// One viewport of the matrix, in CSS pixels.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Viewport {
    /// `mobile` | `tablet` | `desktop` | a custom name (default `<w>x<h>`).
    pub name: String,
    pub width: u32,
    pub height: u32,
    /// Device pixel ratio (0.5–4).
    pub dpr: f64,
    /// A touch screen: tap-target checks apply and, where emulated, touch
    /// events and `(pointer: coarse)`.
    pub touch: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub user_agent: Option<String>,
}

// `dpr` is always finite (checked by every constructor), so equality is total.
impl Eq for Viewport {}

impl Viewport {
    /// A preset by name.
    #[must_use]
    pub fn preset(name: &str) -> Option<Self> {
        let (w, h, dpr, touch, ua) = match name {
            "mobile" => (390, 844, 3.0, true, Some(MOBILE_UA)),
            "tablet" => (820, 1180, 2.0, true, None),
            "desktop" => (1440, 900, 1.0, false, None),
            _ => return None,
        };
        Some(Self { name: name.to_owned(), width: w, height: h, dpr, touch, user_agent: ua.map(str::to_owned) })
    }

    /// CDP's `mobile` flag (meta viewport, overlay scrollbars): touch screens.
    #[must_use]
    pub fn mobile(&self) -> bool {
        self.touch
    }

    /// `small-text` applies: a phone-sized screen (≤ 600 CSS px wide).
    #[must_use]
    pub fn small_screen(&self) -> bool {
        self.width <= 600
    }

    /// `mobile 390x844 @3x touch`.
    #[must_use]
    pub fn label(&self) -> String {
        let dpr = if (self.dpr - self.dpr.round()).abs() < f64::EPSILON { format!("{}", self.dpr.round()) } else { format!("{:.2}", self.dpr) };
        format!("{} {}x{} @{dpr}x{}", self.name, self.width, self.height, if self.touch { " touch" } else { "" })
    }
}

fn valid_viewport_name(s: &str) -> bool {
    !s.is_empty() && s.len() <= 40 && s.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

/// One viewport: a preset name, or `{width, height, dpr?, touch?, userAgent?, name?}`.
///
/// # Errors
///
/// A message naming `at` and what is wrong.
pub fn parse_viewport(v: &Value, at: &str) -> Result<Viewport, String> {
    match v {
        Value::String(s) => Viewport::preset(s).ok_or_else(|| format!("{at}: unknown viewport preset {:?} (presets: mobile, tablet, desktop; or {{\"width\": …, \"height\": …}})", s.chars().take(40).collect::<String>())),
        Value::Object(o) => {
            for k in o.keys() {
                if !matches!(k.as_str(), "name" | "width" | "height" | "dpr" | "touch" | "userAgent") {
                    return Err(format!("{at}: unknown key {k:?} (a viewport has width, height, dpr, touch, userAgent, name)"));
                }
            }
            let side = |k: &str| -> Result<u32, String> {
                let n = o.get(k).and_then(Value::as_u64).ok_or_else(|| format!("{at}.{k} must be an integer number of CSS pixels"))?;
                u32::try_from(n).ok().filter(|n| (MIN_SIDE..=MAX_SIDE).contains(n)).ok_or_else(|| format!("{at}.{k} must be between {MIN_SIDE} and {MAX_SIDE}"))
            };
            let (width, height) = (side("width")?, side("height")?);
            let dpr = match o.get("dpr") {
                None | Some(Value::Null) => 1.0,
                Some(d) => d.as_f64().filter(|d| d.is_finite() && (0.5..=4.0).contains(d)).ok_or_else(|| format!("{at}.dpr must be a number from 0.5 to 4"))?,
            };
            let touch = match o.get("touch") {
                None | Some(Value::Null) => false,
                Some(Value::Bool(b)) => *b,
                Some(_) => return Err(format!("{at}.touch must be true or false")),
            };
            let user_agent = match o.get("userAgent") {
                None | Some(Value::Null) => None,
                Some(Value::String(s)) if !s.trim().is_empty() && s.len() <= 400 && !s.chars().any(char::is_control) => Some(s.trim().to_owned()),
                Some(_) => return Err(format!("{at}.userAgent must be a non-empty string of at most 400 characters")),
            };
            let name = match o.get("name") {
                None | Some(Value::Null) => format!("{width}x{height}"),
                Some(Value::String(s)) if valid_viewport_name(s) => s.clone(),
                Some(_) => return Err(format!("{at}.name must be 1-40 letters, digits, . _ -")),
            };
            Ok(Viewport { name, width, height, dpr, touch, user_agent })
        }
        _ => Err(format!("{at} must be a preset name (mobile, tablet, desktop) or {{\"width\": …, \"height\": …}}")),
    }
}

/// A `viewports` list: 1 to [`MAX_VIEWPORTS`], names unique.
///
/// # Errors
///
/// As [`parse_viewport`], or a duplicate or an empty list.
pub fn parse_viewports(v: &Value, at: &str) -> Result<Vec<Viewport>, String> {
    let Value::Array(list) = v else { return Err(format!("{at} must be an array of viewports, e.g. [\"mobile\", \"desktop\"]")) };
    if list.is_empty() || list.len() > MAX_VIEWPORTS {
        return Err(format!("{at} must list 1 to {MAX_VIEWPORTS} viewports"));
    }
    let mut out: Vec<Viewport> = Vec::with_capacity(list.len());
    for (i, x) in list.iter().enumerate() {
        let vp = parse_viewport(x, &format!("{at}[{i}]"))?;
        if out.iter().any(|o| o.name == vp.name) {
            return Err(format!("{at} lists viewport {} twice", vp.name));
        }
        out.push(vp);
    }
    Ok(out)
}

/// How one part of a viewport was applied.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Applied {
    /// Emulated by the engine (CDP `Emulation.*`).
    Emulated,
    /// The tab itself was resized to the CSS size (the app's panels).
    Resized,
    /// Asked for, but this engine does not do it: the page saw its own value.
    NotEmulated,
}

impl Applied {
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Emulated => "emulated",
            Self::Resized => "resized",
            Self::NotEmulated => "notEmulated",
        }
    }
}

/// What a host did with a viewport, part by part, and what the page then
/// measured.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Emulation {
    pub size: Applied,
    pub dpr: Applied,
    pub touch: Applied,
    /// `None` when the viewport sets no user agent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub user_agent: Option<Applied>,
    /// The page's `innerWidth` × `innerHeight` and `devicePixelRatio`: as
    /// the host measured them once applied, then (in a test run's report)
    /// on the test's last page.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub measured: Option<Measured>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub notes: Vec<String>,
}

impl Emulation {
    /// Everything emulated (Chrome over CDP).
    #[must_use]
    pub fn full(vp: &Viewport) -> Self {
        Self { size: Applied::Emulated, dpr: Applied::Emulated, touch: Applied::Emulated, user_agent: vp.user_agent.as_ref().map(|_| Applied::Emulated), measured: None, notes: Vec::new() }
    }

    /// The panel resized; nothing else emulated (the app's engines).
    #[must_use]
    pub fn resized(vp: &Viewport) -> Self {
        Self { size: Applied::Resized, dpr: Applied::NotEmulated, touch: Applied::NotEmulated, user_agent: vp.user_agent.as_ref().map(|_| Applied::NotEmulated), measured: None, notes: Vec::new() }
    }

    /// `size emulated, dpr notEmulated, …`.
    #[must_use]
    pub fn line(&self) -> String {
        let mut s = format!("size {}, dpr {}, touch {}", self.size.as_str(), self.dpr.as_str(), self.touch.as_str());
        if let Some(u) = self.user_agent {
            let _ = write!(s, ", userAgent {}", u.as_str());
        }
        if let Some(m) = &self.measured {
            let _ = write!(s, " (page: {}x{} @{}x)", m.width, m.height, m.dpr);
        }
        s
    }
}

/// What the page measured.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Measured {
    pub width: u32,
    pub height: u32,
    pub dpr: f64,
}

impl Measured {
    /// From the probe's or a page's `{width, height, dpr}`.
    #[must_use]
    pub fn of(v: &Value) -> Option<Self> {
        // Bounded to 0..=100000 first, so the cast is exact.
        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
        let side = |k: &str| v.get(k).and_then(Value::as_f64).filter(|n| n.is_finite() && *n >= 0.0 && *n <= 100_000.0).map(|n| n.round() as u32);
        Some(Self { width: side("width")?, height: side("height")?, dpr: v.get("dpr").and_then(Value::as_f64).filter(|d| d.is_finite() && *d > 0.0 && *d <= 10.0).unwrap_or(1.0) })
    }
}

/// The viewport a test run used (`report.json` `viewport`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewportRun {
    #[serde(flatten)]
    pub viewport: Viewport,
    pub emulation: Emulation,
}

/// Page-world body measuring the viewport (`{width, height, dpr}` as JSON).
pub const MEASURE_BODY: &str = "return JSON.stringify({ width: innerWidth, height: innerHeight, dpr: devicePixelRatio });";

// ── Project config: `layout` ─────────────────────────────────────────────────

/// `layout.thresholds` of `.astral/config.json`.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Thresholds {
    /// Intersections up to this many px (in either direction) are not an
    /// overlap; also the slack of every overflow rule. Default 1.
    pub overlap_px: f64,
    /// Tap targets under this (either side) are an error. Default 24 (WCAG 2.2 AA).
    pub tap_target_min_px: f64,
    /// …and under this a warning. Default 44.
    pub tap_target_warn_px: f64,
    /// Text under this computed size is `small-text` on small screens. Default 12.
    pub min_font_px: f64,
}

impl Default for Thresholds {
    fn default() -> Self {
        Self { overlap_px: 1.0, tap_target_min_px: 24.0, tap_target_warn_px: 44.0, min_font_px: 12.0 }
    }
}

/// `layout` of `.astral/config.json`.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LayoutConfig {
    /// CSS selectors whose elements (and their descendants) every check skips:
    /// intentional overlays, a chat widget, a cookie banner.
    pub ignore: Vec<String>,
    pub thresholds: Thresholds,
}

impl Eq for LayoutConfig {}

fn selector_list(v: &Value, at: &str) -> Result<Vec<String>, String> {
    let Value::Array(a) = v else { return Err(format!("{at} must be an array of CSS selectors")) };
    if a.len() > MAX_IGNORE {
        return Err(format!("{at} lists more than {MAX_IGNORE} selectors"));
    }
    a.iter()
        .enumerate()
        .map(|(i, s)| s.as_str().map(str::trim).filter(|s| !s.is_empty() && s.len() <= 300).map(str::to_owned).ok_or_else(|| format!("{at}[{i}] must be a CSS selector string (1-300 characters)")))
        .collect()
}

/// Parse `layout`.
///
/// # Errors
///
/// A message naming the offending key.
pub fn parse_layout_config(v: &Value, warnings: &mut Vec<String>) -> Result<LayoutConfig, String> {
    let Value::Object(o) = v else { return Err("layout must be an object: {\"ignore\": [\"<selector>\"], \"thresholds\": {…}}".into()) };
    let mut cfg = LayoutConfig::default();
    for (k, val) in o {
        match k.as_str() {
            "ignore" => cfg.ignore = selector_list(val, "layout.ignore")?,
            "thresholds" => {
                let Value::Object(t) = val else { return Err("layout.thresholds must be an object".into()) };
                for (tk, tv) in t {
                    let (slot, lo, hi) = match tk.as_str() {
                        "overlapPx" => (&mut cfg.thresholds.overlap_px, 0.0, 50.0),
                        "tapTargetMinPx" => (&mut cfg.thresholds.tap_target_min_px, 1.0, 200.0),
                        "tapTargetWarnPx" => (&mut cfg.thresholds.tap_target_warn_px, 1.0, 200.0),
                        "minFontPx" => (&mut cfg.thresholds.min_font_px, 1.0, 100.0),
                        other => {
                            warnings.push(format!("layout.thresholds: unknown key {other:?} ignored"));
                            continue;
                        }
                    };
                    *slot = tv.as_f64().filter(|n| n.is_finite() && (lo..=hi).contains(n)).ok_or_else(|| format!("layout.thresholds.{tk} must be a number from {lo} to {hi}"))?;
                }
                if cfg.thresholds.tap_target_warn_px < cfg.thresholds.tap_target_min_px {
                    return Err("layout.thresholds.tapTargetWarnPx must not be under tapTargetMinPx".into());
                }
            }
            other => warnings.push(format!("layout: unknown key {other:?} ignored")),
        }
    }
    Ok(cfg)
}

// ── Checks ───────────────────────────────────────────────────────────────────

/// What one check looks at, beyond the project's config.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct CheckOptions {
    /// Only these rules (default all).
    pub rules: Vec<String>,
    /// More selectors to skip, on top of `layout.ignore`.
    pub ignore: Vec<String>,
    /// Findings kept (default [`DEFAULT_MAX_FINDINGS`]).
    pub max: Option<usize>,
}

impl CheckOptions {
    /// `{rules, ignore, maxFindings}` of a tool call or `astral.expect.layout`.
    ///
    /// # Errors
    ///
    /// An unknown rule or a bad selector list.
    pub fn from_args(args: &Value) -> Result<Self, String> {
        let mut o = Self::default();
        if let Some(r) = args.get("rules").filter(|v| !v.is_null()) {
            let list = r.as_array().ok_or("rules must be an array of rule names")?;
            for x in list {
                let name = x.as_str().unwrap_or_default();
                if !RULES.contains(&name) {
                    return Err(format!("unknown layout rule {:?}: use {}", name.chars().take(40).collect::<String>(), RULES.join(", ")));
                }
                if !o.rules.iter().any(|y| y == name) {
                    o.rules.push(name.to_owned());
                }
            }
        }
        if let Some(i) = args.get("ignore").filter(|v| !v.is_null()) {
            o.ignore = selector_list(i, "ignore")?;
        }
        if let Some(m) = args.get("maxFindings").and_then(Value::as_u64) {
            o.max = Some(usize::try_from(m).unwrap_or(MAX_FINDINGS).clamp(1, MAX_FINDINGS));
        }
        Ok(o)
    }
}

/// The probe's arguments (`layoutCheck` op).
#[must_use]
pub fn probe_args(opts: &CheckOptions, cfg: &LayoutConfig, vp: Option<&Viewport>) -> Value {
    let mut ignore = cfg.ignore.clone();
    ignore.extend(opts.ignore.iter().cloned());
    ignore.truncate(MAX_IGNORE);
    let t = cfg.thresholds;
    json!({
        "rules": opts.rules,
        "ignore": ignore,
        "overlapPx": t.overlap_px,
        "tapMin": t.tap_target_min_px,
        "tapWarn": t.tap_target_warn_px,
        "minFont": t.min_font_px,
        "max": opts.max.unwrap_or(DEFAULT_MAX_FINDINGS),
        // A declared viewport decides which rules apply, whatever the engine
        // could emulate; without one the page's own media queries do.
        "touch": vp.map(|v| v.touch),
        "smallText": vp.map(Viewport::small_screen),
    })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Severity {
    Error,
    Warning,
}

/// A box in CSS px, document coordinates.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Rect {
    pub x: i64,
    pub y: i64,
    pub w: i64,
    pub h: i64,
}

/// One layout problem.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Finding {
    pub rule: String,
    pub severity: Severity,
    /// A CSS selector for the element (page-derived).
    pub selector: String,
    pub rect: Rect,
    /// The viewport it was found at.
    pub viewport: String,
    /// What is wrong, in English.
    pub message: String,
    /// A suggested CSS fix, in English.
    pub fix: String,
    /// The other element, for `overlap`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub related: Option<String>,
    /// The element's own text, first 80 characters (page-derived).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
}

impl Finding {
    /// `error overlap #pay [mobile] overlaps … — fix: …`.
    #[must_use]
    pub fn line(&self) -> String {
        format!(
            "{} {} {} at {},{} {}x{} [{}]: {} — fix: {}",
            match self.severity {
                Severity::Error => "error",
                Severity::Warning => "warning",
            },
            self.rule,
            self.selector,
            self.rect.x,
            self.rect.y,
            self.rect.w,
            self.rect.h,
            self.viewport,
            self.message,
            self.fix
        )
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CheckStatus {
    Passed,
    Failed,
    /// Not checked (an engine without layout): never a pass.
    Skipped,
}

impl CheckStatus {
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Passed => "passed",
            Self::Failed => "failed",
            Self::Skipped => "skipped",
        }
    }
}

/// One layout check: `report.json` `layout[]`, the `layout_check` result.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LayoutCheck {
    pub status: CheckStatus,
    /// The viewport's name, or the page's `<w>x<h>` when none was set.
    pub viewport: String,
    /// Why it was skipped.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    /// The rules checked.
    #[serde(default)]
    pub rules: Vec<String>,
    pub errors: usize,
    pub warnings: usize,
    /// Findings found (more than `findings` holds when `truncated`).
    pub total: usize,
    #[serde(default)]
    pub truncated: bool,
    pub findings: Vec<Finding>,
    /// The page as measured: `{width, height, dpr}`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub measured: Option<Measured>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    /// The screenshot with the findings outlined (a file of the run folder).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub screenshot: Option<String>,
    /// `layout.ignore` / `ignore` selectors the page could not parse.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub invalid_ignore: Vec<String>,
    /// The step it belongs to (0: outside any step).
    #[serde(default)]
    pub step: usize,
    pub ts: i64,
}

impl Eq for LayoutCheck {}

impl LayoutCheck {
    /// A check that could not run here.
    #[must_use]
    pub fn skipped(viewport: &str, reason: &str) -> Self {
        Self {
            status: CheckStatus::Skipped,
            viewport: viewport.to_owned(),
            reason: Some(reason.to_owned()),
            rules: Vec::new(),
            errors: 0,
            warnings: 0,
            total: 0,
            truncated: false,
            findings: Vec::new(),
            measured: None,
            url: None,
            screenshot: None,
            invalid_ignore: Vec::new(),
            step: 0,
            ts: crate::server::now_ms(),
        }
    }

    /// `layout [mobile]: failed — 3 errors, 1 warning` and a line per finding.
    #[must_use]
    pub fn summary(&self, max_lines: usize) -> String {
        let mut s = format!("layout [{}]: {}", self.viewport, self.status.as_str());
        match self.status {
            CheckStatus::Skipped => {
                let _ = write!(s, " — {}", self.reason.as_deref().unwrap_or("not checked"));
            }
            _ => {
                let _ = write!(s, " — {} error{}, {} warning{}", self.errors, if self.errors == 1 { "" } else { "s" }, self.warnings, if self.warnings == 1 { "" } else { "s" });
            }
        }
        for f in self.findings.iter().take(max_lines) {
            s.push_str("\n- ");
            s.push_str(&f.line());
        }
        if self.findings.len() > max_lines || self.truncated {
            let _ = write!(s, "\n… {} findings in all", self.total.max(self.findings.len()));
        }
        s
    }

    /// The boxes the probe outlines on the screenshot.
    #[must_use]
    pub fn marks_args(&self) -> Value {
        // One box per rect: findings on the same box share one label.
        let mut boxes: Vec<(Rect, Severity, Vec<&str>)> = Vec::new();
        for f in self.findings.iter().take(100) {
            match boxes.iter_mut().find(|(r, _, _)| *r == f.rect) {
                Some((_, sev, rules)) => {
                    if f.severity == Severity::Error {
                        *sev = Severity::Error;
                    }
                    if !rules.contains(&f.rule.as_str()) {
                        rules.push(&f.rule);
                    }
                }
                None => boxes.push((f.rect, f.severity, vec![f.rule.as_str()])),
            }
        }
        let boxes: Vec<Value> = boxes
            .into_iter()
            .map(|(r, sev, rules)| json!({ "x": r.x, "y": r.y, "w": r.w, "h": r.h, "severity": if sev == Severity::Warning { "warning" } else { "error" }, "label": rules.join(", ") }))
            .collect();
        json!({ "boxes": boxes })
    }
}

fn int(v: &Value, k: &str) -> i64 {
    #[allow(clippy::cast_possible_truncation)]
    v.get(k).and_then(Value::as_f64).filter(|n| n.is_finite()).map_or(0, |n| n.clamp(-1_000_000.0, 1_000_000.0).round() as i64)
}

/// Validate what `layoutCheck` returned (page-derived) into a check at
/// `viewport` (the declared viewport's name; `None`: the page's size).
///
/// # Errors
///
/// A result that is not the probe's shape.
pub fn parse_probe(v: &Value, viewport: Option<&str>) -> Result<LayoutCheck, String> {
    let Value::Object(o) = v else { return Err("the layout probe returned no result".into()) };
    let measured = o.get("viewport").and_then(Measured::of);
    let name = viewport.map_or_else(|| measured.map_or_else(|| "page".to_owned(), |m| format!("{}x{}", m.width, m.height)), str::to_owned);
    let list = o.get("findings").and_then(Value::as_array).ok_or("the layout probe returned no findings list")?;
    let mut findings = Vec::with_capacity(list.len().min(MAX_FINDINGS));
    for f in list.iter().take(MAX_FINDINGS) {
        let rule = f.get("rule").and_then(Value::as_str).unwrap_or_default();
        let Some(rule) = RULES.iter().find(|r| **r == rule) else { continue };
        let severity = if f.get("severity").and_then(Value::as_str) == Some("warning") { Severity::Warning } else { Severity::Error };
        let s = |k: &str, max: usize| f.get(k).and_then(Value::as_str).map(|x| clean_text(x, max, false)).filter(|x| !x.is_empty());
        let rect = f.get("rect").map_or(Rect { x: 0, y: 0, w: 0, h: 0 }, |r| Rect { x: int(r, "x"), y: int(r, "y"), w: int(r, "w").max(0), h: int(r, "h").max(0) });
        findings.push(Finding {
            rule: (*rule).to_owned(),
            severity,
            selector: s("selector", 300).unwrap_or_else(|| "(unknown element)".into()),
            rect,
            viewport: name.clone(),
            message: s("message", 400).unwrap_or_default(),
            fix: s("fix", 400).unwrap_or_default(),
            related: s("related", 300),
            text: s("text", 80),
        });
    }
    findings.sort_by_key(|f| f.severity != Severity::Error);
    let errors = findings.iter().filter(|f| f.severity == Severity::Error).count();
    let warnings = findings.len() - errors;
    let total = o.get("total").and_then(Value::as_u64).and_then(|n| usize::try_from(n).ok()).unwrap_or(findings.len()).max(findings.len());
    let rules = o
        .get("rules")
        .and_then(Value::as_array)
        .map_or_else(|| RULES.iter().map(|r| (*r).to_owned()).collect(), |a| a.iter().filter_map(Value::as_str).filter(|r| RULES.contains(r)).map(str::to_owned).collect());
    // The probe counts errors before it caps the list: a capped list may hide some.
    let all_errors = o.get("errors").and_then(Value::as_u64).and_then(|n| usize::try_from(n).ok()).unwrap_or(errors).max(errors);
    Ok(LayoutCheck {
        status: if all_errors > 0 { CheckStatus::Failed } else { CheckStatus::Passed },
        viewport: name,
        reason: None,
        rules,
        errors: all_errors,
        warnings,
        total,
        truncated: o.get("truncated").and_then(Value::as_bool).unwrap_or(false) || total > findings.len(),
        findings,
        measured,
        url: o.get("url").and_then(Value::as_str).map(|u| crate::capture::redact_url(&clean_text(u, 500, false))),
        screenshot: None,
        invalid_ignore: o.get("invalidIgnore").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).take(20).map(|s| clean_text(s, 120, false)).collect()).unwrap_or_default(),
        step: 0,
        ts: crate::server::now_ms(),
    })
}

/// Why a host that does not render cannot check layout.
pub const NO_LAYOUT: &str = "this engine does not lay out pages (no rendering), so layout was not checked: run it with a rendering engine (astral-test --engine cdp, or the Astral app)";

// ── Which viewports a test runs at ───────────────────────────────────────────

/// The viewports and layout check of one saved test, as a runner expands
/// them: a collection's own `viewports` win, then `tests.<id>` of the
/// config, then the test's header. `layoutCheck` is on if any of them turns
/// it on. An empty list: one run at the engine's own size.
///
/// # Errors
///
/// A bad `viewports` value in the test's header.
pub fn plan_for(cfg: &crate::project::ProjectConfig, meta: &crate::saved::Meta, collection: Option<&crate::project::Collection>) -> Result<(Vec<Viewport>, bool), String> {
    let over = cfg.tests.get(&meta.id);
    let header = if meta.viewports.is_empty() { Vec::new() } else { parse_viewports(&Value::Array(meta.viewports.clone()), &format!("test {} viewports", meta.id))? };
    let viewports = collection
        .and_then(|c| (!c.viewports.is_empty()).then(|| c.viewports.clone()))
        .or_else(|| over.and_then(|o| (!o.viewports.is_empty()).then(|| o.viewports.clone())))
        .unwrap_or(header);
    let check = meta.layout_check || over.is_some_and(|o| o.layout_check) || collection.is_some_and(|c| c.layout_check);
    Ok((viewports, check))
}

/// A viewport argument of a tool (`viewport`): a preset name or an object.
///
/// # Errors
///
/// As [`parse_viewport`].
pub fn viewport_arg(args: &Map<String, Value>) -> Result<Option<Viewport>, String> {
    match args.get("viewport") {
        None | Some(Value::Null) => Ok(None),
        Some(v) => parse_viewport(v, "viewport").map(Some),
    }
}

// ── Running a check ──────────────────────────────────────────────────────────

/// The probe's time limit (it walks at most 6000 elements).
const PROBE_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(20);
const MARKS_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(5);
const SHOT_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(15);
/// After a host resizes a tab: time for the page to lay out again.
const SETTLE: std::time::Duration = std::time::Duration::from_millis(400);

impl<H: crate::server::Host> crate::server::Handler<H> {
    /// Run the probe in a tab at `vp` (already applied). With `shot`, also
    /// a full-page PNG with the findings outlined (when there are any and
    /// the host renders). A host that does not render gets a `skipped`
    /// check.
    ///
    /// # Errors
    ///
    /// The page did not answer, or answered nonsense.
    pub(crate) async fn layout_probe(&self, tab: &str, opts: &CheckOptions, cfg: &LayoutConfig, vp: Option<&Viewport>, shot: bool) -> Result<(LayoutCheck, Option<Vec<u8>>), String> {
        let host = &*self.shared.host;
        if !host.renders() {
            return Ok((LayoutCheck::skipped(vp.map_or("page", |v| v.name.as_str()), NO_LAYOUT), None));
        }
        let raw = self.page(tab, "layoutCheck", probe_args(opts, cfg, vp), PROBE_TIMEOUT).await?;
        let check = parse_probe(&raw, vp.map(|v| v.name.as_str()))?;
        let png = if shot && !check.findings.is_empty() {
            match self.page(tab, "layoutMarks", check.marks_args(), MARKS_TIMEOUT).await {
                Ok(_) => {
                    let png = tokio::time::timeout(SHOT_TIMEOUT, crate::shots::masked_screenshot(host, tab, true)).await.ok().and_then(Result::ok);
                    let _ = self.page(tab, "layoutClear", json!({}), MARKS_TIMEOUT).await;
                    png
                }
                Err(_) => None,
            }
        } else {
            None
        };
        Ok((check, png))
    }

    /// The `layout_check` tool.
    pub(crate) async fn layout_check_tool(&self, tab: &str, args: &Map<String, Value>, settings: &crate::policy::Settings) -> crate::server::ToolOut {
        let opts = CheckOptions::from_args(&Value::Object(args.clone()))?;
        let vp = viewport_arg(args)?;
        let project = crate::server::arg_str(args, "project");
        let cfg = match self.pick_project(project).await {
            Ok(Some((root, _))) => tokio::task::spawn_blocking(move || crate::project::load_config(&root)).await.map_err(|e| e.to_string())??.map(|c| c.layout).unwrap_or_default(),
            // Asked for a project that is not there: say so. Otherwise a
            // page outside any project is checked with the defaults.
            Err(e) if project.is_some() => return Err(e),
            Ok(None) | Err(_) => LayoutConfig::default(),
        };
        let shot = crate::server::arg_bool(args, "screenshot") && settings.groups.allows(crate::policy::ToolGroup::Screenshot);
        let host = &*self.shared.host;
        let emulation = match &vp {
            Some(v) => {
                let e = host.set_viewport(tab, Some(v)).await.map_err(|e| format!("could not set viewport {}: {e}", v.label()))?;
                tokio::time::sleep(SETTLE).await;
                Some(e)
            }
            None => None,
        };
        let result = self.layout_probe(tab, &opts, &cfg, vp.as_ref(), shot).await;
        if vp.is_some() {
            if let Err(e) = host.set_viewport(tab, None).await {
                tracing::debug!(error = %e, "devmcp: resetting the viewport after layout_check");
            }
        }
        let (check, png) = result?;
        let mut v = serde_json::to_value(&check).unwrap_or(Value::Null);
        if let Some(o) = v.as_object_mut() {
            o.insert("summary".into(), json!(check.summary(20)));
            if let (Some(vp), Some(e)) = (&vp, &emulation) {
                o.insert("emulation".into(), json!({ "viewport": vp, "applied": e, "line": e.line() }));
            }
            if crate::server::arg_bool(args, "screenshot") && !shot {
                o.insert("note".into(), json!("no screenshot: the screenshot tool group is off"));
            }
        }
        let what = format!("the layout check of tab {tab} (selectors, text and URLs are page-controlled)");
        Ok(match png {
            Some(png) => crate::server::Out::PageImage { what, value: v, png },
            None => crate::server::Out::Page(what, v),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn presets_match_the_spec() {
        let m = Viewport::preset("mobile").unwrap();
        assert_eq!((m.width, m.height, m.touch, m.user_agent.is_some()), (390, 844, true, true));
        assert!((m.dpr - 3.0).abs() < f64::EPSILON && m.small_screen() && m.mobile());
        let t = Viewport::preset("tablet").unwrap();
        assert_eq!((t.width, t.height, t.touch), (820, 1180, true));
        assert!((t.dpr - 2.0).abs() < f64::EPSILON && !t.small_screen());
        let d = Viewport::preset("desktop").unwrap();
        assert_eq!((d.width, d.height, d.touch, d.user_agent), (1440, 900, false, None));
        assert!(Viewport::preset("phone").is_none());
        assert_eq!(m.label(), "mobile 390x844 @3x touch");
    }

    #[test]
    fn custom_viewports_are_strict() {
        let v = parse_viewport(&json!({"width": 360, "height": 640, "dpr": 2.5, "touch": true, "userAgent": "UA/1"}), "v").unwrap();
        assert_eq!((v.name.as_str(), v.width, v.touch, v.user_agent.as_deref()), ("360x640", 360, true, Some("UA/1")));
        assert_eq!(parse_viewport(&json!({"name": "fold", "width": 280, "height": 653}), "v").unwrap().name, "fold");
        for bad in [
            json!({"width": 100, "height": 640}),
            json!({"width": 360}),
            json!({"width": 360, "height": 640, "dpr": 9}),
            json!({"width": 360, "height": 640, "touch": "yes"}),
            json!({"width": 360, "height": 640, "zoom": 2}),
            json!({"width": 360, "height": 640, "name": "a b"}),
            json!("phone"),
            json!(3),
        ] {
            assert!(parse_viewport(&bad, "v").is_err(), "{bad}");
        }
        assert!(parse_viewports(&json!([]), "vs").is_err());
        assert!(parse_viewports(&json!(["mobile", "mobile"]), "vs").unwrap_err().contains("twice"));
        assert_eq!(parse_viewports(&json!(["mobile", {"width": 1024, "height": 768}, "desktop"]), "vs").unwrap().len(), 3);
        assert!(parse_viewports(&json!("mobile"), "vs").is_err());
    }

    #[test]
    fn layout_config_parses_with_defaults_and_rejects_nonsense() {
        let mut w = Vec::new();
        let c = parse_layout_config(&json!({"ignore": [".chat", " #cookie "], "thresholds": {"overlapPx": 2, "minFontPx": 11, "nope": 1}}), &mut w).unwrap();
        assert_eq!(c.ignore, [".chat", "#cookie"]);
        assert!((c.thresholds.overlap_px - 2.0).abs() < f64::EPSILON && (c.thresholds.tap_target_min_px - 24.0).abs() < f64::EPSILON);
        assert_eq!(w.len(), 1);
        assert!(parse_layout_config(&json!({"ignore": ".chat"}), &mut w).is_err());
        assert!(parse_layout_config(&json!({"thresholds": {"tapTargetMinPx": 50, "tapTargetWarnPx": 40}}), &mut w).is_err());
        assert!(parse_layout_config(&json!({"thresholds": {"overlapPx": -1}}), &mut w).is_err());
    }

    #[test]
    fn probe_results_are_validated_capped_and_sorted() {
        let raw = json!({
            "viewport": {"width": 390, "height": 844, "dpr": 3},
            "url": "http://127.0.0.1:4555/layout/broken.html?token=abc",
            "rules": ["overlap", "tap-target", "bogus"],
            "findings": [
                {"rule": "tap-target", "severity": "warning", "selector": "#more", "rect": {"x": 1, "y": 2, "w": 30, "h": 30}, "message": "small", "fix": "bigger"},
                {"rule": "overlap", "severity": "error", "selector": "#a\u{0}", "rect": {"x": 1.4, "y": 2.6, "w": -3, "h": 9}, "message": "overlaps #b", "fix": "gap", "related": "#b"},
                {"rule": "not-a-rule", "severity": "error", "selector": "x"}
            ],
            "total": 3, "errors": 1, "truncated": false, "invalidIgnore": ["[["]
        });
        let c = parse_probe(&raw, Some("mobile")).unwrap();
        assert_eq!(c.status, CheckStatus::Failed);
        assert_eq!(c.findings.len(), 2, "unknown rules are dropped");
        assert_eq!(c.findings[0].rule, "overlap", "errors first");
        assert_eq!(c.findings[0].rect, Rect { x: 1, y: 3, w: 0, h: 9 });
        assert_eq!(c.findings[0].viewport, "mobile");
        assert_eq!(c.findings[0].related.as_deref(), Some("#b"));
        assert!(!c.findings[0].selector.contains('\u{0}'));
        assert_eq!((c.errors, c.warnings, c.rules.len()), (1, 1, 2));
        assert_eq!(c.measured, Some(Measured { width: 390, height: 844, dpr: 3.0 }));
        assert!(!c.url.as_deref().unwrap().contains("abc"), "URLs are redacted: {:?}", c.url);
        assert_eq!(c.invalid_ignore, ["[["]);
        assert!(c.summary(5).starts_with("layout [mobile]: failed — 1 error, 1 warning\n- error overlap #a"));
        let clean = parse_probe(&json!({"viewport": {"width": 1440, "height": 900, "dpr": 1}, "findings": [], "errors": 0}), None).unwrap();
        assert_eq!((clean.status, clean.viewport.as_str()), (CheckStatus::Passed, "1440x900"));
        let warn_only = parse_probe(&json!({"findings": [{"rule": "tap-target", "severity": "warning", "selector": "a"}]}), Some("tablet")).unwrap();
        assert_eq!(warn_only.status, CheckStatus::Passed, "warnings do not fail a check");
        assert!(parse_probe(&json!(null), None).is_err());
        assert_eq!(LayoutCheck::skipped("mobile", NO_LAYOUT).status, CheckStatus::Skipped);
        assert_eq!(c.marks_args()["boxes"][1]["severity"], "warning");
    }

    #[test]
    fn check_options_and_probe_args() {
        let o = CheckOptions::from_args(&json!({"rules": ["overlap", "overlap", "small-text"], "ignore": [".x"], "maxFindings": 9999})).unwrap();
        assert_eq!(o.rules, ["overlap", "small-text"]);
        assert_eq!(o.max, Some(MAX_FINDINGS));
        assert!(CheckOptions::from_args(&json!({"rules": ["contrast"]})).unwrap_err().contains("horizontal-overflow"));
        let cfg = LayoutConfig { ignore: vec![".chat".into()], thresholds: Thresholds::default() };
        let a = probe_args(&o, &cfg, Viewport::preset("mobile").as_ref());
        assert_eq!(a["ignore"], json!([".chat", ".x"]));
        assert_eq!((a["touch"].as_bool(), a["smallText"].as_bool()), (Some(true), Some(true)));
        let none = probe_args(&CheckOptions::default(), &LayoutConfig::default(), None);
        assert!(none["touch"].is_null() && none["smallText"].is_null(), "no viewport: the page decides");
    }

    #[test]
    fn emulation_reports_each_part() {
        let m = Viewport::preset("mobile").unwrap();
        let e = Emulation::resized(&m);
        assert_eq!(e.line(), "size resized, dpr notEmulated, touch notEmulated, userAgent notEmulated");
        let wire = serde_json::to_value(&e).unwrap();
        assert_eq!(wire["dpr"], "notEmulated");
        let d = Emulation::full(&Viewport::preset("desktop").unwrap());
        assert!(d.user_agent.is_none() && d.line() == "size emulated, dpr emulated, touch emulated");
        let run = ViewportRun { viewport: m, emulation: e };
        let v = serde_json::to_value(&run).unwrap();
        assert_eq!((v["name"].as_str(), v["width"].as_u64(), v["emulation"]["size"].as_str()), (Some("mobile"), Some(390), Some("resized")));
    }
}
