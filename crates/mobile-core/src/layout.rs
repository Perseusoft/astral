//! Where content goes, as arithmetic — the half of `panel-layout.ts` that is a
//! decision rather than a drag.
//!
//! # Why this is in Rust and not twice in Swift and Kotlin
//!
//! The desktop settled these numbers once, with the reasoning written down in
//! `apps/desktop/src/lib/panel-layout.ts`: 360 is the narrowest column worth
//! splitting a canvas into, because it is the floor `addRawData` already
//! applies to its own panels and below it a card list wraps every title to
//! three lines; 3 is the most columns that stay readable; 620 is where a text
//! column stops being comfortable. None of that is a taste call, and none of it
//! is any less true on a tablet than on a laptop. Written a second time in
//! Swift and a third time in Kotlin, those numbers drift — someone rounds 360
//! to 375 because that is an iPhone, someone else uses 328 because that is what
//! was left after padding, and the same account page is laid out three ways.
//! So they are published from here, once, as [`constants`].
//!
//! # The model
//!
//! **Device class is an output, never an input.** The only input is
//! [`Viewport`] — a measurement of the window Astral is drawing in, plus the
//! insets the system is covering, plus the fold if the platform can report one.
//! Everything else falls out of it. This is not pedantry:
//!
//!   * A tablet in split view *is* a phone-width window. An iPad at 320pt and
//!     an iPhone SE at 320pt must lay out identically, and they will, because
//!     nothing here can tell them apart.
//!   * A foldable is **two devices depending on its posture**. The same Pixel
//!     Fold is a 370dp phone shut, a 670dp tablet open flat, and two ~320dp
//!     panes half-opened. An enum of device names cannot say that; a hinge
//!     measurement can.
//!
//! So [`plan`] returns a list of [`Region`]s, not a column count. One region is
//! the ordinary case. Two regions is a window a hinge has separated, and each
//! one is then sized on its own — which is how "a foldable is two devices"
//! stops being a slogan and becomes the code path.
//!
//! A [`WindowClass`] label does exist, because a UI genuinely wants to pick
//! between a bottom bar and a side rail somewhere. It is derived from the
//! measurement, it is secondary, and it hangs off both the plan and each
//! region — a separated pane has its own class, and it is usually `Compact`
//! even when the window as a whole is `Expanded`.
//!
//! # The hinge
//!
//! A hinge is a physical constraint, not a styling hint. Two separate facts
//! come out of one:
//!
//!   * **Occlusion** — a hinge with thickness that hides pixels. Content placed
//!     there is not dimmed, it is *gone*. It becomes a [`Plan::forbidden`] box.
//!   * **Separation** — the window is two usable surfaces rather than one. True
//!     whenever the device is half-opened (two planes at an angle: a single
//!     list spanning them is unreadable and a single tap target across them is
//!     unhittable), and also when a flat device still has an occluding gap —
//!     the dual-screen case. False for a flat seamless fold, which is one
//!     continuous screen and must not be artificially cut in half.
//!
//! That predicate is Android's `FoldingFeature.isSeparating`, and it is
//! deliberately *derived here* from the primitives rather than accepted as an
//! input, so that the rule has one definition and iOS gets the same one the day
//! Apple ships a hinge.

/// Gap between two tiles, and between a tile and the region edge.
pub const GAP: f64 = 16.0;

/// Inset from the usable area's edge — the desktop's `EDGE`, kept.
pub const EDGE: f64 = 10.0;

/// The narrowest column worth splitting a region into.
///
/// 360 is not a taste call: it is the floor `addRawData` already applies to its
/// own panels, i.e. the narrowest width this app has ever considered a panel
/// readable at. Below it a card list wraps every title to three lines and the
/// header's six controls stop fitting.
pub const MIN_COLUMN_WIDTH: f64 = 360.0;

/// The shortest row worth splitting a region into. The desktop spawners' own
/// height floors are 320–440; 300 is just under the smallest of them, which is
/// the point where a panel still shows its header plus enough rows to be worth
/// opening.
pub const MIN_ROW_HEIGHT: f64 = 300.0;

/// Never more than three columns.
///
/// At three columns a 1236dp region gives 390dp cells — tight but readable. A
/// fourth takes it to 288 and the panels become unreadable at exactly the
/// moment the user is being shown how well Astral handles many services at
/// once. Four answers are laid out 2×2 instead, which is both readable and
/// symmetric.
pub const MAX_COLUMNS: u32 = 3;

/// How wide content will grow to fill a column it was handed.
///
/// Past 620 a text column stops being comfortable, so a column's leftover space
/// becomes margin instead. This is why a 670dp open foldable gets one 620dp
/// tile centred in 650dp of usable width rather than one 650dp slab.
pub const PREFERRED_TILE_WIDTH: f64 = 620.0;

/// Material's window-size-class breakpoint between compact and medium, on the
/// window's own width. Quoted here because the class is *reported*, and a
/// platform must be able to see the number it was reported from.
pub const MEDIUM_WIDTH: f64 = 600.0;

/// Breakpoint between medium and expanded.
pub const EXPANDED_WIDTH: f64 = 840.0;

/// The shared numbers, as data.
///
/// Published across the FFI so iOS and Android read the constants rather than
/// retyping them. A platform that wants to know *why* 360 reads the doc comment
/// on [`MIN_COLUMN_WIDTH`]; a platform that wants to lay something out reads
/// this.
#[derive(Debug, Clone, Copy, PartialEq, uniffi::Record)]
pub struct Constants {
    pub gap_dp: f64,
    pub edge_dp: f64,
    pub min_column_width_dp: f64,
    pub min_row_height_dp: f64,
    pub max_columns: u32,
    pub preferred_tile_width_dp: f64,
    pub medium_width_dp: f64,
    pub expanded_width_dp: f64,
}

/// Every number this module decides with.
#[must_use]
pub fn constants() -> Constants {
    Constants {
        gap_dp: GAP,
        edge_dp: EDGE,
        min_column_width_dp: MIN_COLUMN_WIDTH,
        min_row_height_dp: MIN_ROW_HEIGHT,
        max_columns: MAX_COLUMNS,
        preferred_tile_width_dp: PREFERRED_TILE_WIDTH,
        medium_width_dp: MEDIUM_WIDTH,
        expanded_width_dp: EXPANDED_WIDTH,
    }
}

/// A box in window coordinates: origin top-left, density-independent units
/// (`dp` on Android, points on iOS — the same number means the same physical
/// size, which is the whole reason neither platform passes pixels).
#[derive(Debug, Clone, Copy, PartialEq, Default, uniffi::Record)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl Rect {
    fn inset(self, by: f64) -> Self {
        Rect {
            x: self.x + by,
            y: self.y + by,
            width: (self.width - 2.0 * by).max(0.0),
            height: (self.height - 2.0 * by).max(0.0),
        }
    }

    fn is_usable(self) -> bool {
        self.width > 0.0 && self.height > 0.0
    }
}

/// What the system is covering: status bar, home indicator, display cutout,
/// IME. Measured by the platform, which is the only thing that knows.
///
/// Applied *before* [`EDGE`], so content clears the system chrome and then gets
/// its own breathing room — the two are different reasons and stacking them is
/// deliberate.
#[derive(Debug, Clone, Copy, PartialEq, Default, uniffi::Record)]
pub struct Insets {
    pub top: f64,
    pub bottom: f64,
    pub leading: f64,
    pub trailing: f64,
}

/// Which way a hinge runs across the window.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum FoldOrientation {
    /// A vertical crease: the window is split into a left half and a right half.
    /// `Galaxy Z Fold` open in portrait, `Surface Duo` book posture.
    Vertical,
    /// A horizontal crease: the window is split into a top half and a bottom
    /// half. Tabletop and laptop postures.
    Horizontal,
}

/// How far open the device is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum FoldPosture {
    /// Fully open: the two halves are coplanar.
    Flat,
    /// Bent, roughly 90–150°. Tabletop (horizontal hinge) or book (vertical).
    HalfOpened,
}

/// The hinge, as the platform measures it.
///
/// Every field is a measurement, not a conclusion. Android's `FoldingFeature`
/// supplies all of them directly; iOS supplies none today, which is exactly
/// what `fold: None` means — "no hinge was reported", not "there is no hinge".
#[derive(Debug, Clone, Copy, PartialEq, uniffi::Record)]
pub struct Fold {
    pub orientation: FoldOrientation,
    /// Distance from the window's leading edge (`Vertical`) or top edge
    /// (`Horizontal`) to where the hinge begins.
    pub start_dp: f64,
    /// How thick the hinge is across the window. `0` for a seamless crease that
    /// bends the display without interrupting it.
    pub thickness_dp: f64,
    pub posture: FoldPosture,
    /// Whether the hinge actually hides pixels. A seamless fold creases them;
    /// a two-panel device removes them. `FoldingFeature.occlusionType == FULL`.
    pub occludes: bool,
}

impl Fold {
    /// Whether this hinge makes the window two surfaces instead of one.
    ///
    /// Android calls this `isSeparating`, and the definition is reproduced here
    /// rather than taken as input so that one implementation answers it for
    /// both platforms. Half-opened always separates: the halves are at an angle
    /// to each other, so a row of content crossing the crease is being read off
    /// two planes at once. Flat separates only when the hinge eats pixels —
    /// otherwise the display is continuous and cutting it in half would be
    /// Astral inventing a constraint the hardware does not have.
    #[must_use]
    pub fn separates(&self) -> bool {
        match self.posture {
            FoldPosture::HalfOpened => true,
            FoldPosture::Flat => self.occludes && self.thickness_dp > 0.0,
        }
    }

    /// The band the hinge covers, within `window`.
    fn band(&self, window: Rect) -> Rect {
        match self.orientation {
            FoldOrientation::Vertical => Rect {
                x: window.x + self.start_dp,
                y: window.y,
                width: self.thickness_dp,
                height: window.height,
            },
            FoldOrientation::Horizontal => Rect {
                x: window.x,
                y: window.y + self.start_dp,
                width: window.width,
                height: self.thickness_dp,
            },
        }
    }
}

/// A label for a window's width, derived from the measurement.
///
/// Secondary by construction. It exists because a UI has to choose a navigation
/// idiom somewhere and "bottom bar below 600, side rail above" is a reasonable
/// rule — but it is a *consequence* of [`Viewport::width_dp`], never a thing a
/// caller gets to assert. Nothing in [`plan`] reads it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum WindowClass {
    /// Under 600dp. Phones, and any larger device whose window is this narrow —
    /// split view, a freeform window, one pane of a separated foldable.
    Compact,
    /// 600–839dp. Phablets in landscape, small tablets, a large tablet in
    /// two-thirds split view.
    Medium,
    /// 840dp and up. Tablets and desktops.
    Expanded,
}

impl WindowClass {
    fn of(width_dp: f64) -> Self {
        if width_dp >= EXPANDED_WIDTH {
            WindowClass::Expanded
        } else if width_dp >= MEDIUM_WIDTH {
            WindowClass::Medium
        } else {
            WindowClass::Compact
        }
    }
}

/// The only input: a window, measured.
#[derive(Debug, Clone, Copy, PartialEq, uniffi::Record)]
pub struct Viewport {
    /// The width of the window Astral is drawing in — **not** the screen. On
    /// Android that is the activity's bounds from `WindowMetricsCalculator`, on
    /// iOS the scene's `UIWindow.bounds` or a SwiftUI `GeometryReader`. Passing
    /// the screen instead is the single mistake that breaks split view, and it
    /// is why the field is not called `screen_width`.
    pub width_dp: f64,
    pub height_dp: f64,
    /// What the system is covering. Required, with no default: "nothing is
    /// covered" is wrong on every phone shipped since 2017, and a field that
    /// defaults to the wrong answer is a field nobody fills in.
    pub insets: Insets,
    /// The hinge, when the platform reported one. `None` means *no hinge was
    /// reported* — which is what iOS will send until Apple ships one — and never
    /// "this device does not fold".
    #[uniffi(default = None)]
    pub fold: Option<Fold>,
}

impl Viewport {
    /// A window with no system chrome and no hinge — the shape most tests and
    /// most phones have.
    #[must_use]
    pub fn new(width_dp: f64, height_dp: f64) -> Self {
        Viewport {
            width_dp,
            height_dp,
            insets: Insets::default(),
            fold: None,
        }
    }
}

/// One surface content may be laid out in.
#[derive(Debug, Clone, Copy, PartialEq, uniffi::Record)]
pub struct Region {
    /// Where it is, in window coordinates, already clear of the insets, the
    /// edge inset and the hinge.
    pub rect: Rect,
    /// How many columns of content fit side by side. Always at least 1.
    pub columns: u32,
    /// How wide one column is, with [`GAP`] between columns accounted for.
    pub column_width_dp: f64,
    /// How wide the *content* in a column should actually be — the column
    /// width, capped at [`PREFERRED_TILE_WIDTH`]. The difference is margin, not
    /// a gap to fill: two 620dp tiles filling a wide region read as a decision,
    /// one 900dp slab reads as a bug.
    pub tile_width_dp: f64,
    /// How many rows of content are visible without scrolling. May be 0 on a
    /// window shorter than one readable row — a landscape phone with the
    /// keyboard up — and a caller that sees 0 should scroll, not shrink.
    pub rows_visible: u32,
    /// How tall one row is when `rows_visible` of them share the region.
    pub row_height_dp: f64,
    /// `true` when this region is narrower than [`MIN_COLUMN_WIDTH`], so its one
    /// column is *below* the floor rather than merely at it.
    ///
    /// Not an error and not a reason to refuse to draw. It is the signal that a
    /// desktop-shaped panel will not be readable here and the compact,
    /// full-bleed presentation is the right one. Every 360dp phone is in this
    /// state; so is a tablet in a 320dp split view, which is the point.
    pub cramped: bool,
    /// This region's own width class. A separated pane is usually `Compact`
    /// even when [`Plan::window_class`] says `Expanded`.
    ///
    /// Named `window_class` and not `class`, because `class` is a reserved word
    /// in both Swift and Kotlin and the generated bindings come out as
    /// ``region.`class` `` — which is the sort of thing you only find out by
    /// generating the bindings and reading them.
    pub window_class: WindowClass,
}

/// The layout decision for one measured window.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct Plan {
    /// Surfaces to lay content out in, in reading order: left-to-right for a
    /// vertical hinge, top-to-bottom for a horizontal one. Never empty — a
    /// window too small for anything still yields one region, clamped, because
    /// a caller with nowhere to draw is worse off than a caller with somewhere
    /// cramped.
    pub regions: Vec<Region>,
    /// Boxes nothing may be placed in.
    ///
    /// A list, and not an `Option<Rect>` named `hinge`, because the question it
    /// answers — "where can content not go?" — will one day also be answered by
    /// a camera cutout or an under-display sensor, and the shape of the answer
    /// should not have to change when that happens. Today it holds the hinge
    /// band when, and only when, the hinge actually hides pixels.
    pub forbidden: Vec<Rect>,
    /// Whether a hinge made this window two surfaces. Equivalent to
    /// `regions.len() > 1`, stated so a caller does not have to infer intent
    /// from a length.
    pub separated: bool,
    /// The whole window's width class. Derived and secondary — see
    /// [`WindowClass`]. Named for the reserved word it would otherwise collide
    /// with on both platforms — see [`Region::window_class`].
    pub window_class: WindowClass,
}

/// Measure a window, get a layout.
///
/// Pure: same input, same output, no clock, no globals, no platform calls. That
/// is what lets the awkward cases be asserted — a 320dp split view, a Fold
/// half-opened, a hinge so close to the edge that one pane has no usable width
/// left — rather than discovered on a device.
#[must_use]
pub fn plan(viewport: &Viewport) -> Plan {
    let window = Rect {
        x: 0.0,
        y: 0.0,
        width: viewport.width_dp.max(0.0),
        height: viewport.height_dp.max(0.0),
    };
    // Insets first: they describe system chrome, and a hinge is measured in
    // window coordinates, so the hinge has to be applied to a box that is still
    // in those coordinates.
    let safe = Rect {
        x: window.x + viewport.insets.leading,
        y: window.y + viewport.insets.top,
        width: (window.width - viewport.insets.leading - viewport.insets.trailing).max(0.0),
        height: (window.height - viewport.insets.top - viewport.insets.bottom).max(0.0),
    };

    let window_class = WindowClass::of(window.width);

    let separating = viewport.fold.filter(Fold::separates);
    let (panes, forbidden) = match separating {
        None => (vec![safe], Vec::new()),
        Some(fold) => split(safe, &fold),
    };

    // Each pane is then treated as a window in its own right — inset by EDGE
    // and sized independently. A half-opened foldable is two devices, and this
    // is the line where that stops being a sentence.
    let regions: Vec<Region> = panes
        .iter()
        .map(|pane| region(pane.inset(EDGE)))
        .collect();

    Plan {
        separated: regions.len() > 1,
        regions,
        forbidden,
        window_class,
    }
}

/// Split a safe area along a hinge. Returns the panes and the boxes nothing may
/// be placed in.
fn split(safe: Rect, fold: &Fold) -> (Vec<Rect>, Vec<Rect>) {
    let band = fold.band(safe);
    let (first, second) = match fold.orientation {
        FoldOrientation::Vertical => (
            Rect {
                x: safe.x,
                y: safe.y,
                width: (band.x - safe.x).max(0.0),
                height: safe.height,
            },
            Rect {
                x: band.x + band.width,
                y: safe.y,
                width: (safe.x + safe.width - (band.x + band.width)).max(0.0),
                height: safe.height,
            },
        ),
        FoldOrientation::Horizontal => (
            Rect {
                x: safe.x,
                y: safe.y,
                width: safe.width,
                height: (band.y - safe.y).max(0.0),
            },
            Rect {
                x: safe.x,
                y: band.y + band.height,
                width: safe.width,
                height: (safe.y + safe.height - (band.y + band.height)).max(0.0),
            },
        ),
    };

    // A hinge the window does not actually straddle — reported outside the safe
    // area, or so close to an edge that one side has nothing left once inset —
    // is not a split. Reporting a 4dp-wide pane would hand the caller a surface
    // it cannot draw in, which is worse than treating the window as whole. The
    // test is applied to the pane *after* `EDGE`, because that is the box
    // content actually gets.
    let drawable = |pane: Rect| pane.inset(EDGE).is_usable();
    if !drawable(first) || !drawable(second) {
        let pane = if drawable(first) {
            first
        } else if drawable(second) {
            second
        } else {
            safe
        };
        return (vec![pane], occlusion(fold, band));
    }

    (vec![first, second], occlusion(fold, band))
}

/// The hinge band, but only when it hides pixels.
///
/// A seamless crease forbids nothing: the pixels are there, they are just bent.
/// What a seamless crease does do is *separate*, and that is carried by there
/// being two regions rather than by a forbidden box.
fn occlusion(fold: &Fold, band: Rect) -> Vec<Rect> {
    if fold.occludes && band.width > 0.0 && band.height > 0.0 {
        vec![band]
    } else {
        Vec::new()
    }
}

/// Size one pane: columns across, rows down.
///
/// The column arithmetic is `tile()` from `panel-layout.ts`, number for number.
/// `floor((w + GAP) / (MIN + GAP))` is how many minimum-width columns fit when
/// the gaps *between* them are paid for and the trailing one is not — the form
/// that does not miss by three pixels.
fn region(rect: Rect) -> Region {
    let cols_that_fit = ((rect.width + GAP) / (MIN_COLUMN_WIDTH + GAP)).floor().max(0.0);
    let rows_that_fit = ((rect.height + GAP) / (MIN_ROW_HEIGHT + GAP)).floor().max(0.0);

    // At least one column is always offered: on a window narrower than one
    // readable column there is no arrangement that helps, and a single clamped
    // column is still better than nothing to draw in. `cramped` is how the
    // caller learns which of the two it got.
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let columns = (cols_that_fit.min(f64::from(MAX_COLUMNS)) as u32).max(1);
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    let rows_visible = rows_that_fit.min(f64::from(u32::MAX)) as u32;

    let column_width =
        ((rect.width - f64::from(columns - 1) * GAP) / f64::from(columns)).floor().max(0.0);
    let row_height = if rows_visible > 0 {
        ((rect.height - f64::from(rows_visible - 1) * GAP) / f64::from(rows_visible))
            .floor()
            .max(0.0)
    } else {
        // Nothing fits: the row is still as tall as a row has to be, and the
        // caller scrolls. Shrinking below the floor would produce a panel with
        // a header and no content.
        MIN_ROW_HEIGHT
    };

    Region {
        rect,
        columns,
        column_width_dp: column_width,
        tile_width_dp: column_width.min(PREFERRED_TILE_WIDTH),
        rows_visible,
        row_height_dp: row_height,
        cramped: cols_that_fit < 1.0,
        window_class: WindowClass::of(rect.width),
    }
}

#[cfg(test)]
#[path = "layout_tests.rs"]
mod tests;
