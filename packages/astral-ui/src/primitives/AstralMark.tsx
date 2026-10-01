/**
 * AstralMark — the product's own mark, as geometry rather than as a file.
 *
 * It is drawn inline for one reason: the places that need it are the places
 * that run before anything has loaded. A loading state that waits on an image
 * request to say "Astral is working" has the failure mode built into it — a
 * slow network, a CSP that blocks the origin, a packaged build whose asset path
 * moved, and the one screen whose whole job is reassurance renders a broken
 * image. Paths in the bundle cannot miss, cannot 404 and cost no request.
 *
 * It also must never be a *remote* fetch. Astral refuses to load a service's
 * declared logo from the publisher's own URL (§20.3) because a per-render
 * request reports the reader to that publisher on every paint; its own mark is
 * held to the same standard for the simpler reason that a browser chrome
 * element should not depend on a network at all.
 *
 * The mark is the client speaking, so it carries its own disc: the glyph's
 * gradient runs from amber through tangerine to horizon, none of which is
 * readable against an arbitrary surface, and the disc is what makes it legible
 * in the light theme and the dark one without either being special-cased.
 *
 * ## Why the gradient ids are generated
 *
 * SVG `<defs>` ids are document-global. The two hand-written copies of this
 * mark that used to live in `Canvas.tsx` had to be hand-suffixed (`ea-grad`,
 * `ea-grad2`) precisely because the second one stole the first one's paint the
 * moment both were mounted — a bug that is invisible until someone renders two
 * of them, and then looks like a theme bug rather than an id collision.
 * `createUniqueId()` removes the class of mistake instead of the instance.
 */
import { type Component, type JSX, Show, createUniqueId, splitProps } from 'solid-js';

export interface AstralMarkProps {
  /** Edge length in CSS pixels. The artwork is square. */
  size?: number;
  /**
   * The accessible name.
   *
   * Omit it and the mark is marked `aria-hidden`, which is the correct default:
   * in nearly every place it appears there is a visible label beside it, and a
   * screen reader announcing "Astral" before every one of them is noise.
   */
  title?: string;
  /** Draw the dark disc behind the glyph. On by default — see above. */
  disc?: boolean;
  class?: string;
  style?: JSX.CSSProperties;
}

export const AstralMark: Component<AstralMarkProps> = (props) => {
  const [local] = splitProps(props, ['size', 'title', 'disc', 'class', 'style']);
  const uid = createUniqueId();
  const grad = `astral-mark-grad-${uid}`;
  const eye = `astral-mark-eye-${uid}`;
  const bg = `astral-mark-bg-${uid}`;
  const size = () => local.size ?? 96;
  const withDisc = () => local.disc !== false;

  return (
    <svg
      viewBox="0 0 300 300"
      width={size()}
      height={size()}
      class={local.class}
      style={local.style}
      role={local.title ? 'img' : undefined}
      aria-label={local.title}
      aria-hidden={local.title ? undefined : 'true'}
    >
      <Show when={local.title}>
        <title>{local.title}</title>
      </Show>
      <defs>
        <linearGradient id={grad} x1="0.5" y1="1" x2="0.5" y2="0">
          <stop offset="0" stop-color="#FFB84D" />
          <stop offset="0.45" stop-color="#FF7A3D" />
          <stop offset="1" stop-color="#00C9DB" />
        </linearGradient>
        <radialGradient id={eye} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stop-color="#FFFFFF" />
          <stop offset="0.4" stop-color="#FFB84D" />
          <stop offset="1" stop-color="#FF7A3D" />
        </radialGradient>
        <radialGradient id={bg} cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stop-color="#0d0a1a" />
          <stop offset="1" stop-color="#060612" />
        </radialGradient>
      </defs>
      <Show when={withDisc()}>
        <ellipse
          cx="150"
          cy="150"
          rx="110"
          ry="110"
          fill={`url(#${bg})`}
          stroke="rgba(255,122,61,0.15)"
          stroke-width="1"
        />
      </Show>
      <path
        d="M 65 6 L 125 125 L 101 125 L 65 42 L 29 125 L 5 125 Z"
        transform="translate(85,85)"
        fill={`url(#${grad})`}
      />
      <ellipse cx="150" cy="180" rx="8" ry="8" fill={`url(#${eye})`} />
    </svg>
  );
};
