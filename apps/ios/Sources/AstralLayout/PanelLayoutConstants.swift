import CoreGraphics

/// The numbers Astral lays panels out with, on every surface it runs on.
///
/// These are not iOS numbers. They are transcribed from
/// `apps/desktop/src/lib/panel-layout.ts`, which carries the reasoning for each
/// one in its own comments, and they are repeated here rather than re-derived so
/// that an iPad and a desktop window of the same canvas width reach the same
/// conclusion. If one of them changes, it changes in that file first and this
/// one follows; `PanelLayoutConstants.sourceOfTruth` names the file so a reader
/// of this module is never left guessing where 360 came from.
///
/// The one number that is genuinely iOS's and not the desktop's is
/// ``minimumTouchTarget``: 44pt, from Apple's Human Interface Guidelines. A
/// pointer can hit a 20pt control and a thumb cannot.
public enum PanelLayoutConstants {
    /// Where these values live, and where a change to them belongs.
    public static let sourceOfTruth = "apps/desktop/src/lib/panel-layout.ts"

    /// The narrowest column worth splitting a canvas into.
    ///
    /// 360 is the floor the desktop already applies — the narrowest width it has
    /// ever considered a panel readable at. Below it a card list wraps every
    /// title to three lines. It is a floor on the *canvas*, not a device
    /// threshold: a 360pt-wide window gets one column for the same reason a
    /// 360pt-wide column inside a 1366pt window does.
    public static let minColumnWidth: CGFloat = 360

    /// The shortest row worth splitting a canvas into.
    public static let minRowHeight: CGFloat = 300

    /// Never more than three columns. A fourth takes a 1236pt canvas to 288pt
    /// cells, which is unreadable at exactly the moment Astral is showing off
    /// how many services answered at once.
    public static let maxColumns: Int = 3

    /// How wide a panel grows to fill a cell it was handed. Past this a text
    /// column stops being comfortable and the cell's leftover space becomes
    /// margin instead.
    public static let preferredTileWidth: CGFloat = 620

    /// Gap between two panels, and between a panel and the canvas edge.
    public static let gap: CGFloat = 16

    /// Inset from the canvas edge.
    public static let edge: CGFloat = 10

    /// The sidebar width a wide window pays for when it shows one.
    ///
    /// 320 is the width iPadOS itself uses for a `NavigationSplitView` sidebar,
    /// so Astral's matches the system's rather than inventing a third value.
    public static let sidebarWidth: CGFloat = 320

    /// However far Dynamic Type scales the sidebar, it stops here: past 400pt a
    /// sidebar is taking width from the thing the user actually came to read.
    public static let maxSidebarWidth: CGFloat = 400

    /// The smallest square a finger is expected to hit, from the HIG.
    public static let minimumTouchTarget: CGFloat = 44
}
