//! The layout contract, asserted at the window sizes it will actually see.
//!
//! Every case below is a real device state, and every assertion is a decision
//! rather than an exercise of the code: the column count, the width, the class,
//! and — for the foldables — how many surfaces there are and where content may
//! not go. A screenshot cannot catch a column that is 3dp too narrow; these can.

// Layout arithmetic is exact: every number here is produced by `floor` on
// values a platform reported as whole points, so comparing them is the
// assertion, not an approximation of one.
#![allow(clippy::float_cmp)]

use super::*;

/// Aliased so a local named `plan` can hold the result without shadowing the
/// function that produced it.
use super::plan as layout;

/// 360×780 — the narrowest Android phone still shipping, and the width
/// `MIN_COLUMN_WIDTH` was taken from.
#[test]
fn a_360dp_phone_is_one_column_and_below_the_floor() {
    let plan = layout(&Viewport::new(360.0, 780.0));
    assert_eq!(plan.regions.len(), 1);
    assert!(!plan.separated);
    assert_eq!(plan.window_class, WindowClass::Compact);
    assert!(plan.forbidden.is_empty());

    let r = plan.regions[0];
    assert_eq!(r.rect, Rect { x: 10.0, y: 10.0, width: 340.0, height: 760.0 });
    assert_eq!(r.columns, 1);
    assert_eq!(r.column_width_dp, 340.0);
    assert_eq!(r.tile_width_dp, 340.0);
    // 340 is 20dp short of the 360 floor. The honest answer is "one column, and
    // it will not hold a desktop panel", which is exactly what `cramped` says.
    assert!(
        r.cramped,
        "360dp minus the edge inset is below MIN_COLUMN_WIDTH and must say so"
    );
    assert_eq!(r.rows_visible, 2);
    assert_eq!(r.row_height_dp, 372.0);
}

/// 412×915 — the Pixel's width, and the common Android baseline.
#[test]
fn a_412dp_phone_clears_the_floor_at_one_column() {
    let r = layout(&Viewport::new(412.0, 915.0)).regions[0];
    assert_eq!(r.columns, 1);
    assert_eq!(r.column_width_dp, 392.0);
    assert!(
        !r.cramped,
        "392dp clears the 360 floor — this is the discrimination between a \
         360dp phone and a 412dp one, and it must not be lost"
    );
    assert_eq!(r.window_class, WindowClass::Compact);
}

/// 600×960 — a phablet in landscape, or a small tablet in portrait. Medium by
/// Material's reckoning, and still one column by ours: two columns need
/// 2×360 + 16 = 736dp of usable width, plus 20 of edge inset.
#[test]
fn a_600dp_phablet_is_medium_but_still_one_column() {
    let plan = layout(&Viewport::new(600.0, 960.0));
    assert_eq!(plan.window_class, WindowClass::Medium);
    let r = plan.regions[0];
    assert_eq!(r.columns, 1, "756dp is the second column's price; 600 cannot pay it");
    assert_eq!(r.column_width_dp, 580.0);
    assert_eq!(r.tile_width_dp, 580.0);
    assert!(!r.cramped);
}

/// 840×1120 — a tablet in portrait. The first width that earns a second column.
#[test]
fn an_840dp_tablet_is_two_columns() {
    let plan = layout(&Viewport::new(840.0, 1120.0));
    assert_eq!(plan.window_class, WindowClass::Expanded);
    let r = plan.regions[0];
    assert_eq!(r.columns, 2);
    assert_eq!(r.column_width_dp, 402.0);
    assert_eq!(r.tile_width_dp, 402.0);
    assert!(!r.cramped);
}

/// A tablet in split view at 320dp. The whole reason device class is an output:
/// this must lay out as a narrow phone, because that is what the window is.
#[test]
fn a_tablet_in_split_view_is_a_phone_width_window() {
    let split_view = layout(&Viewport::new(320.0, 1180.0));
    assert_eq!(split_view.window_class, WindowClass::Compact);
    let r = split_view.regions[0];
    assert_eq!(r.columns, 1);
    assert_eq!(r.column_width_dp, 300.0);
    assert!(r.cramped);

    // And the proof that nothing here can tell the two apart: an iPhone SE's
    // 320pt window and an iPad's 320pt split-view pane differ only in height,
    // and at equal height they are the same plan.
    assert_eq!(layout(&Viewport::new(320.0, 1180.0)), split_view);
}

/// 1546×836 — the window from the demo that started `panel-layout.ts`: one
/// question, two services answering, and two panels landing on top of each
/// other. Three columns, and none of them narrow.
#[test]
fn the_desktop_window_from_the_bug_report_is_three_columns() {
    let r = layout(&Viewport::new(1546.0, 836.0)).regions[0];
    assert_eq!(r.columns, MAX_COLUMNS);
    assert_eq!(r.column_width_dp, 498.0);
    assert!(r.column_width_dp > MIN_COLUMN_WIDTH);
}

/// A fourth column is never offered, however wide the window.
#[test]
fn no_window_is_wide_enough_for_a_fourth_column() {
    for width in [1600.0, 2400.0, 3840.0, 10_000.0] {
        let r = layout(&Viewport::new(width, 1200.0)).regions[0];
        assert_eq!(r.columns, MAX_COLUMNS, "at {width}dp");
        assert_eq!(
            r.tile_width_dp,
            r.column_width_dp.min(PREFERRED_TILE_WIDTH),
            "at {width}dp"
        );
    }
    // Past 620 the leftover becomes margin rather than a wider text column. At
    // 1600dp three columns are 516 each and the tile fills them; it is only on
    // a genuinely wide window that the cap bites.
    assert_eq!(layout(&Viewport::new(1600.0, 1200.0)).regions[0].tile_width_dp, 516.0);
    for width in [2400.0, 3840.0, 10_000.0] {
        let r = layout(&Viewport::new(width, 1200.0)).regions[0];
        assert_eq!(r.tile_width_dp, PREFERRED_TILE_WIDTH, "at {width}dp");
        assert!(r.column_width_dp > PREFERRED_TILE_WIDTH, "at {width}dp");
    }
}

/* ── Foldables ───────────────────────────────────────────────────────────── */

fn fold(orientation: FoldOrientation, start: f64, thickness: f64, posture: FoldPosture, occludes: bool) -> Fold {
    Fold { orientation, start_dp: start, thickness_dp: thickness, posture, occludes }
}

/// A Fold shut is a phone, and a narrow one.
#[test]
fn a_fold_closed_is_a_phone() {
    let plan = layout(&Viewport::new(370.0, 840.0));
    assert!(!plan.separated);
    assert_eq!(plan.window_class, WindowClass::Compact);
    let r = plan.regions[0];
    assert_eq!(r.columns, 1);
    assert_eq!(r.column_width_dp, 350.0);
    assert!(r.cramped, "350dp is below the 360 floor");
}

/// A Fold open flat, with a seamless crease. One continuous screen: the hinge is
/// reported, it is **not** separating, and the window must not be cut in half.
///
/// This is the case a device-name enum gets wrong. `Galaxy Z Fold` open is one
/// 670dp surface, and splitting it into two 320dp panes because the word "fold"
/// appeared would halve a screen the hardware did not halve.
#[test]
fn a_fold_open_flat_and_seamless_is_one_surface() {
    let viewport = Viewport {
        fold: Some(fold(FoldOrientation::Vertical, 335.0, 0.0, FoldPosture::Flat, false)),
        ..Viewport::new(670.0, 840.0)
    };
    let plan = layout(&viewport);
    assert!(!plan.separated, "a flat seamless crease hides no pixels and bends no plane");
    assert_eq!(plan.regions.len(), 1);
    assert!(plan.forbidden.is_empty());
    assert_eq!(plan.window_class, WindowClass::Medium);

    let r = plan.regions[0];
    assert_eq!(r.columns, 1);
    assert_eq!(r.column_width_dp, 650.0);
    // 650dp of column, 620dp of content, 30dp of margin — past 620 a text column
    // stops being comfortable.
    assert_eq!(r.tile_width_dp, PREFERRED_TILE_WIDTH);
}

/// The same 670dp window, half-opened. Now it is two devices.
///
/// Nothing about the pixels changed — the crease still hides none. What changed
/// is that the two halves are at an angle, so one list spanning them is read off
/// two planes and one tap target across them cannot be hit.
#[test]
fn a_fold_half_opened_is_two_surfaces_even_with_no_gap() {
    let viewport = Viewport {
        fold: Some(fold(FoldOrientation::Vertical, 335.0, 0.0, FoldPosture::HalfOpened, false)),
        ..Viewport::new(670.0, 840.0)
    };
    let plan = layout(&viewport);
    assert!(plan.separated);
    assert_eq!(plan.regions.len(), 2);
    assert!(
        plan.forbidden.is_empty(),
        "a seamless crease forbids nothing; it separates, and that is carried by \
         there being two regions"
    );

    // Reading order: left pane first.
    assert_eq!(plan.regions[0].rect, Rect { x: 10.0, y: 10.0, width: 315.0, height: 820.0 });
    assert_eq!(plan.regions[1].rect, Rect { x: 345.0, y: 10.0, width: 315.0, height: 820.0 });
    for r in &plan.regions {
        assert_eq!(r.columns, 1);
        assert_eq!(r.column_width_dp, 315.0);
        assert!(r.cramped, "each pane is narrower than one readable column");
        assert_eq!(r.window_class, WindowClass::Compact);
    }
    // The window is Medium; each of its halves is Compact. That is the whole
    // point of the class being per-region as well as per-window.
    assert_eq!(plan.window_class, WindowClass::Medium);
}

/// A two-panel device open flat — Surface Duo. Flat, but the hinge genuinely
/// removes pixels, so it both separates and forbids.
#[test]
fn an_occluding_hinge_separates_and_forbids_even_when_flat() {
    let viewport = Viewport {
        fold: Some(fold(FoldOrientation::Vertical, 323.0, 24.0, FoldPosture::Flat, true)),
        ..Viewport::new(670.0, 840.0)
    };
    let plan = layout(&viewport);
    assert!(plan.separated);
    assert_eq!(plan.regions.len(), 2);
    assert_eq!(
        plan.forbidden,
        vec![Rect { x: 323.0, y: 0.0, width: 24.0, height: 840.0 }],
        "content placed on an occluding hinge is not dimmed, it is gone"
    );

    // Neither region overlaps the forbidden band, and both clear it by EDGE.
    let band = plan.forbidden[0];
    let left = plan.regions[0].rect;
    let right = plan.regions[1].rect;
    assert_eq!(left.x + left.width, band.x - EDGE);
    assert_eq!(right.x, band.x + band.width + EDGE);
    assert!(left.width > 0.0 && right.width > 0.0);
}

/// Tabletop: a horizontal hinge, half-opened. Two stacked surfaces in reading
/// order, content above and controls below — which is the posture's whole point.
#[test]
fn tabletop_posture_is_two_stacked_surfaces() {
    let viewport = Viewport {
        fold: Some(fold(FoldOrientation::Horizontal, 420.0, 0.0, FoldPosture::HalfOpened, false)),
        ..Viewport::new(670.0, 840.0)
    };
    let plan = layout(&viewport);
    assert!(plan.separated);
    assert_eq!(plan.regions.len(), 2);

    let top = plan.regions[0];
    let bottom = plan.regions[1];
    assert_eq!(top.rect, Rect { x: 10.0, y: 10.0, width: 650.0, height: 400.0 });
    assert_eq!(bottom.rect, Rect { x: 10.0, y: 430.0, width: 650.0, height: 400.0 });
    assert!(top.rect.y + top.rect.height < bottom.rect.y, "reading order is top then bottom");

    // Full width in each half, so the columns are unaffected and only the rows
    // change: one visible row per half instead of two in the whole window.
    for r in [top, bottom] {
        assert_eq!(r.columns, 1);
        assert_eq!(r.column_width_dp, 650.0);
        assert_eq!(r.tile_width_dp, PREFERRED_TILE_WIDTH);
        assert_eq!(r.rows_visible, 1);
        assert_eq!(r.row_height_dp, 400.0);
    }
    assert_eq!(
        layout(&Viewport::new(670.0, 840.0)).regions[0].rows_visible,
        2,
        "the unfolded window fits two rows; the hinge costs one"
    );
}

/// An occluding horizontal hinge forbids a full-width band.
#[test]
fn a_horizontal_hinge_forbids_a_full_width_band() {
    let viewport = Viewport {
        fold: Some(fold(FoldOrientation::Horizontal, 400.0, 30.0, FoldPosture::HalfOpened, true)),
        ..Viewport::new(670.0, 840.0)
    };
    let plan = layout(&viewport);
    assert_eq!(
        plan.forbidden,
        vec![Rect { x: 0.0, y: 400.0, width: 670.0, height: 30.0 }]
    );
    assert_eq!(plan.regions[0].rect.height, 380.0);
    assert_eq!(plan.regions[1].rect.y, 440.0);
}

/// A hinge so close to an edge that one side has nothing usable left is not a
/// split. Handing a caller a zero-width surface is worse than treating the
/// window as whole — it is a surface with nowhere to draw.
#[test]
fn a_hinge_that_leaves_one_side_empty_does_not_split() {
    for start in [0.0, 4.0, 670.0, 900.0] {
        let viewport = Viewport {
            fold: Some(fold(FoldOrientation::Vertical, start, 6.0, FoldPosture::HalfOpened, true)),
            ..Viewport::new(670.0, 840.0)
        };
        let plan = layout(&viewport);
        assert_eq!(plan.regions.len(), 1, "hinge at {start}dp");
        assert!(!plan.separated, "hinge at {start}dp");
        for r in &plan.regions {
            assert!(r.rect.width > 0.0 && r.rect.height > 0.0, "hinge at {start}dp");
        }
    }
}

/// Every region a plan returns is drawable, at every size and posture worth
/// worrying about. No negative widths, no zero columns, always at least one
/// region.
#[test]
fn a_plan_always_returns_at_least_one_drawable_region() {
    let postures = [
        None,
        Some(fold(FoldOrientation::Vertical, 100.0, 20.0, FoldPosture::HalfOpened, true)),
        Some(fold(FoldOrientation::Horizontal, 100.0, 20.0, FoldPosture::HalfOpened, true)),
        Some(fold(FoldOrientation::Vertical, 0.0, 0.0, FoldPosture::Flat, false)),
    ];
    for width in [0.0, 1.0, 40.0, 200.0, 360.0, 672.0, 1280.0, 4000.0] {
        for height in [0.0, 1.0, 60.0, 300.0, 840.0, 2000.0] {
            for posture in postures {
                let plan = layout(&Viewport { fold: posture, ..Viewport::new(width, height) });
                assert!(!plan.regions.is_empty(), "{width}×{height} {posture:?}");
                for r in &plan.regions {
                    assert!(r.columns >= 1);
                    assert!(r.column_width_dp >= 0.0);
                    assert!(r.tile_width_dp <= r.column_width_dp.max(0.0));
                    assert!(r.row_height_dp > 0.0);
                    assert!(r.rect.width >= 0.0 && r.rect.height >= 0.0);
                }
            }
        }
    }
}

/// A negative or absurd measurement cannot make the plan panic or return
/// nonsense. The input crosses an FFI boundary from two UI toolkits; it is not
/// trusted.
#[test]
fn a_nonsense_measurement_degrades_instead_of_panicking() {
    for (w, h) in [(-100.0, -100.0), (f64::NAN, 800.0), (f64::INFINITY, 800.0)] {
        let plan = layout(&Viewport::new(w, h));
        assert_eq!(plan.regions.len(), 1);
        assert!(plan.regions[0].columns >= 1);
    }
}

/* ── Insets ──────────────────────────────────────────────────────────────── */

/// System chrome is cleared first, then the content gets its own `EDGE`. Two
/// different reasons to inset, stacked deliberately.
#[test]
fn insets_are_cleared_before_the_edge_inset() {
    let viewport = Viewport {
        insets: Insets { top: 47.0, bottom: 34.0, leading: 0.0, trailing: 0.0 },
        ..Viewport::new(412.0, 915.0)
    };
    let r = layout(&viewport).regions[0];
    assert_eq!(r.rect.y, 57.0, "47dp of status bar, then 10dp of edge");
    assert_eq!(r.rect.height, 915.0 - 47.0 - 34.0 - 2.0 * EDGE);
    assert_eq!(r.rect.x, EDGE);
    // The class describes the window, not the content box — a notch does not
    // change which navigation idiom is right.
    assert_eq!(layout(&viewport).window_class, WindowClass::Compact);
}

/// Landscape insets eat width, and a window can be pushed below the floor by
/// them alone.
#[test]
fn landscape_insets_can_push_a_region_below_the_floor() {
    let viewport = Viewport {
        insets: Insets { top: 0.0, bottom: 21.0, leading: 59.0, trailing: 59.0 },
        ..Viewport::new(932.0, 430.0)
    };
    let plan = layout(&viewport);
    assert_eq!(plan.window_class, WindowClass::Expanded, "the window is 932dp wide");
    let r = plan.regions[0];
    assert_eq!(r.rect.width, 932.0 - 118.0 - 2.0 * EDGE);
    assert_eq!(r.columns, 2, "794dp of usable width is two columns, not three");
    assert_eq!(r.rows_visible, 1, "409dp of usable height is one row");
}

/* ── The constants themselves ────────────────────────────────────────────── */

#[test]
fn the_published_constants_are_the_ones_this_module_decides_with() {
    let c = constants();
    assert_eq!(c.gap_dp, GAP);
    assert_eq!(c.edge_dp, EDGE);
    assert_eq!(c.min_column_width_dp, MIN_COLUMN_WIDTH);
    assert_eq!(c.min_row_height_dp, MIN_ROW_HEIGHT);
    assert_eq!(c.max_columns, MAX_COLUMNS);
    assert_eq!(c.preferred_tile_width_dp, PREFERRED_TILE_WIDTH);
    assert_eq!(c.medium_width_dp, MEDIUM_WIDTH);
    assert_eq!(c.expanded_width_dp, EXPANDED_WIDTH);
}

/// The desktop is the source of these numbers, so the desktop is what they are
/// checked against — by reading its file.
///
/// This is the anti-drift guarantee the shared core exists for, made executable.
/// Change `MIN_COLUMN_WIDTH` here and this test fails until `panel-layout.ts`
/// agrees; change it there and it fails until this does. Two platforms reading
/// the constants from Rust plus one test reading them from TypeScript is three
/// implementations that cannot disagree.
#[test]
fn the_constants_match_the_desktop_source_they_came_from() {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../apps/desktop/src/lib/panel-layout.ts"
    );
    let source = std::fs::read_to_string(path)
        .unwrap_or_else(|e| panic!("the desktop layout source must be readable at {path}: {e}"));

    let declared = |name: &str| -> f64 {
        let needle = format!("export const {name} = ");
        let at = source
            .find(&needle)
            .unwrap_or_else(|| panic!("panel-layout.ts no longer declares {name}"));
        let rest = &source[at + needle.len()..];
        let end = rest.find(';').expect("a declaration ends in a semicolon");
        rest[..end]
            .trim()
            .parse()
            .unwrap_or_else(|e| panic!("{name} is not a number: {e}"))
    };

    assert_eq!(declared("GAP"), GAP);
    assert_eq!(declared("EDGE"), EDGE);
    assert_eq!(declared("MIN_COLUMN_WIDTH"), MIN_COLUMN_WIDTH);
    assert_eq!(declared("MIN_ROW_HEIGHT"), MIN_ROW_HEIGHT);
    assert_eq!(declared("MAX_COLUMNS"), f64::from(MAX_COLUMNS));
    assert_eq!(declared("PREFERRED_TILE_WIDTH"), PREFERRED_TILE_WIDTH);
}

/// The column arithmetic is `tile()` from `panel-layout.ts`, number for number.
/// Checked at the boundaries, because the bug that module was written to fix was
/// a loop bound off by three pixels.
#[test]
fn the_column_arithmetic_is_the_desktops_to_the_pixel() {
    // n columns need n*MIN + (n-1)*GAP of usable width, i.e. 2*EDGE more of
    // window. One dp below that is n-1 columns.
    for n in 1..=MAX_COLUMNS {
        let usable = f64::from(n) * MIN_COLUMN_WIDTH + f64::from(n - 1) * GAP;
        let window = usable + 2.0 * EDGE;
        assert_eq!(layout(&Viewport::new(window, 1200.0)).regions[0].columns, n, "at {window}dp");
        assert_eq!(
            layout(&Viewport::new(window - 1.0, 1200.0)).regions[0].columns,
            n.saturating_sub(1).max(1),
            "at {window}dp minus one"
        );
    }
}

/// `cramped` flips exactly at the floor, not near it.
#[test]
fn cramped_flips_exactly_at_the_floor() {
    let at_floor = MIN_COLUMN_WIDTH + 2.0 * EDGE;
    assert!(!layout(&Viewport::new(at_floor, 900.0)).regions[0].cramped);
    assert!(layout(&Viewport::new(at_floor - 1.0, 900.0)).regions[0].cramped);
}

/// The class breakpoints are read off the window, and off nothing else.
#[test]
fn the_window_class_is_read_off_the_window_width() {
    for (width, expected) in [
        (0.0, WindowClass::Compact),
        (320.0, WindowClass::Compact),
        (599.0, WindowClass::Compact),
        (600.0, WindowClass::Medium),
        (839.0, WindowClass::Medium),
        (840.0, WindowClass::Expanded),
        (1546.0, WindowClass::Expanded),
    ] {
        assert_eq!(layout(&Viewport::new(width, 900.0)).window_class, expected, "at {width}dp");
    }
}

/// `separates()` is the predicate, and it depends on posture and occlusion —
/// never on a device name, a screen size or a model number.
#[test]
fn separation_depends_only_on_posture_and_occlusion() {
    use FoldOrientation::Vertical as V;
    use FoldPosture::{Flat, HalfOpened};
    assert!(fold(V, 300.0, 0.0, HalfOpened, false).separates(), "bent planes separate");
    assert!(fold(V, 300.0, 20.0, HalfOpened, true).separates());
    assert!(fold(V, 300.0, 20.0, Flat, true).separates(), "a gap in a flat screen separates");
    assert!(!fold(V, 300.0, 0.0, Flat, false).separates(), "a flat crease does not");
    assert!(
        !fold(V, 300.0, 0.0, Flat, true).separates(),
        "an occlusion type with no thickness occludes nothing"
    );
}
