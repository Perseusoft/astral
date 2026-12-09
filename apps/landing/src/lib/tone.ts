/**
 * Brand tones used by the data-driven cards and chips. A tone is a name, never a
 * colour: the colour comes from the theme tokens in `styles/global.css`, so a card
 * follows the active theme. `fill` is for surfaces and bars, `ink` for text.
 */
export type Tone = "accent" | "tangerine" | "horizon" | "teal" | "neutral";

// The helpers take a plain string because the cards declare their data as untyped literals.


/** Solid surface (bars, dots). */
export const fill = (tone: string): string => `var(--${tone})`;

/** Text and icon colour: the readable variant of the tone in the active theme. */
export const ink = (tone: string): string => `var(--${tone}-ink)`;

/** The tone's fill at the given percentage over the page, for borders and tinted backgrounds. */
export const tint = (tone: Tone, percent: number): string =>
  `color-mix(in srgb, var(--${tone}) ${percent}%, transparent)`;
