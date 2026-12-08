/**
 * Stacking layers shared by shell elements that live in different subtrees
 * but can cover each other (#110).
 *
 * The input row is `position: relative` with a z-index, full width and 80px
 * tall at the bottom of the window, with a transparent background. The error
 * report notice is portalled into `<body>` and fixed in a corner. Both stack
 * in the root stacking context, so whichever has the higher z-index takes the clicks where they overlap, even where the one on top
 * paints nothing. In 0.2.8 the notice was at 1000 and the row at 1002: the
 * notice was drawn (the row is transparent) but every click on its buttons
 * landed on the row and only focused the chat input.
 */
export const LAYER = {
  /** `.astral-input-row` (InputBar). Its children stack inside it. */
  inputRow: 1002,
  /** The corner notice stack (error report, update): above the input row, below the modal dialogs (10000). */
  cornerNotices: 1100,
  /** The "Exactly what would be sent" viewer, opened from the notice (marked `data-native-shell`, so live pages are masked off it). */
  errorReportsViewer: 1101,
  /** Full-window modal dialogs and their backdrops start here. */
  modal: 10000,
} as const;

/**
 * Distance of the corner notices from the bottom edge: it clears the
 * input row (80px at its tallest, `index.css`) so it never covers the pill's
 * send and voice buttons either.
 */
export const NOTICE_CORNER_BOTTOM_PX = 96;
