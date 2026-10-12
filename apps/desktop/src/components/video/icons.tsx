import type { Component, JSX } from 'solid-js';

/**
 * Player glyphs, in the shape `lib/icons.tsx` established.
 *
 * The factory-function rule from there applies here and is not optional: Solid
 * JSX compiles to real DOM node creation, so a pre-evaluated `<path />` held in
 * a module constant is *one* node. Render the same icon in the in-canvas
 * player and the popped-out window and the single node would move between them
 * — one of the two players would quietly lose its play button. Every icon
 * below therefore rebuilds its markup on each render.
 *
 * Separate from `lib/icons.tsx` rather than added to it because that file is
 * shared and this set is only the Mini TV's; adding eleven media glyphs to the
 * app-wide icon module would be nine imports nobody else wants.
 */

export interface IconProps {
  size?: number;
  style?: JSX.CSSProperties;
}

function stroke(renderChildren: () => JSX.Element, viewBox = '0 0 24 24'): Component<IconProps> {
  return (props) => (
    <svg
      width={props.size ?? 16}
      height={props.size ?? 16}
      viewBox={viewBox}
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      style={{ 'flex-shrink': 0, ...props.style }}
    >
      {renderChildren()}
    </svg>
  );
}

function filled(renderChildren: () => JSX.Element, viewBox = '0 0 24 24'): Component<IconProps> {
  return (props) => (
    <svg
      width={props.size ?? 16}
      height={props.size ?? 16}
      viewBox={viewBox}
      fill="currentColor"
      aria-hidden="true"
      style={{ 'flex-shrink': 0, ...props.style }}
    >
      {renderChildren()}
    </svg>
  );
}

/** Filled, not outlined: at 14px an outlined triangle reads as a smudge. */
export const PlayIcon = filled(() => <path d="M8 5v14l11-7z" />);
export const PauseIcon = filled(() => (
  <>
    <rect x="6" y="5" width="4" height="14" rx="1" />
    <rect x="14" y="5" width="4" height="14" rx="1" />
  </>
));

export const VolumeHighIcon = stroke(() => (
  <>
    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
    <path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07" />
  </>
));
export const VolumeLowIcon = stroke(() => (
  <>
    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
    <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
  </>
));
export const VolumeMuteIcon = stroke(() => (
  <>
    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
    <line x1="22" y1="9" x2="16" y2="15" />
    <line x1="16" y1="9" x2="22" y2="15" />
  </>
));

export const FullscreenEnterIcon = stroke(() => (
  <path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3" />
));
export const FullscreenExitIcon = stroke(() => (
  <path d="M8 3v3a2 2 0 0 1-2 2H3M16 3v3a2 2 0 0 0 2 2h3M8 21v-3a2 2 0 0 0-2-2H3M16 21v-3a2 2 0 0 1 2-2h3" />
));

/** The OS PiP glyph: a frame with a smaller frame in its corner. */
export const PictureInPictureIcon = stroke(() => (
  <>
    <path d="M21 10V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h6" />
    <rect x="12" y="13" width="9" height="7" rx="1.5" />
  </>
));

/** Speech-bubble-free subtitle glyph — a frame with two cue lines in it. */
export const SubtitlesIcon = stroke(() => (
  <>
    <rect x="2.5" y="5" width="19" height="14" rx="2" />
    <line x1="6" y1="14.5" x2="11" y2="14.5" />
    <line x1="13.5" y1="14.5" x2="18" y2="14.5" />
  </>
));

export const SettingsIcon = stroke(() => (
  <>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V10a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
  </>
));

export const RetryIcon = stroke(() => (
  <>
    <path d="M3 12a9 9 0 0 1 9-9 9 9 0 0 1 7.5 4" />
    <polyline points="20 3 20 8 15 8" />
    <path d="M21 12a9 9 0 0 1-9 9 9 9 0 0 1-7.5-4" />
    <polyline points="4 21 4 16 9 16" />
  </>
));

export const AlertIcon = stroke(() => (
  <>
    <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
    <line x1="12" y1="9" x2="12" y2="13" />
    <line x1="12" y1="17" x2="12.01" y2="17" />
  </>
));
