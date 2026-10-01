import type { Component, JSX } from 'solid-js';

/**
 * Line icons for Astral's own UADP service.
 *
 * `ext.astral.icon` names a glyph the landing page shows for each object
 * (`speech`, `brain`, `globe`, `key`, `panels`, `sparkles`, `link`,
 * `fingerprint`, `globe-alt`, `feather`, `devices`, `download`). These are those
 * glyphs, drawn at one stroke weight so a stepper, a feature grid and a download
 * list read as one family — matching the app's own `lib/icons.tsx` set rather
 * than introducing a second visual language.
 *
 * IMPORTANT: each icon is built from a FACTORY (`() => <path/>`), never a
 * pre-evaluated JSX value. Solid's JSX compiles to real DOM nodes, so a shared
 * `<path>` value would be one single node moved between mount points instead of
 * rendered in each. Same reasoning as `apps/desktop/src/lib/icons.tsx`.
 */

export interface AstralIconProps {
  size?: number;
  style?: JSX.CSSProperties;
  /** For glyphs a stylesheet animates — the download card's disclosure chevron. */
  class?: string;
}

function svg(children: () => JSX.Element): Component<AstralIconProps> {
  return (props) => (
    <svg
      class={props.class}
      width={props.size ?? 16}
      height={props.size ?? 16}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      style={{ 'flex-shrink': 0, ...props.style }}
    >
      {children()}
    </svg>
  );
}

// ── ext.astral.icon vocabulary ─────────────────────────────────────────────

/** `sparkles` — the product itself, and the "inside the browser" note. */
export const SparklesIcon = svg(() => <>
  <path d="M12 3.5l1.5 4.2 4.2 1.5-4.2 1.5L12 15l-1.5-4.3L6.3 9.2l4.2-1.5z" />
  <path d="M18.5 15.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z" />
</>);

/** `speech` — the user asking. */
export const SpeechIcon = svg(() => (
  <path d="M21 14.5a2.5 2.5 0 0 1-2.5 2.5H8l-4 4V5.5A2.5 2.5 0 0 1 6.5 3h12A2.5 2.5 0 0 1 21 5.5z" />
));

/** `brain` — intent matching. */
export const BrainIcon = svg(() => <>
  <path d="M12 5.5A3 3 0 0 0 6.2 6a3.6 3.6 0 0 0-2.1 5.1A3.6 3.6 0 0 0 4.6 17 3.5 3.5 0 0 0 12 18.4z" />
  <path d="M12 5.5A3 3 0 0 1 17.8 6a3.6 3.6 0 0 1 2.1 5.1A3.6 3.6 0 0 1 19.4 17 3.5 3.5 0 0 1 12 18.4z" />
</>);

/** `globe` — autodiscovery over the open web. */
export const GlobeIcon = svg(() => <>
  <circle cx="12" cy="12" r="9" />
  <path d="M3.2 12h17.6" />
  <path d="M12 3a15 15 0 0 1 0 18 15 15 0 0 1 0-18z" />
</>);

/** `globe-alt` — the many services reachable at once. */
export const GlobeAltIcon = svg(() => <>
  <circle cx="12" cy="12" r="9" />
  <path d="M3.6 9h16.8M3.6 15h16.8" />
  <path d="M12 3a13 13 0 0 1 0 18 13 13 0 0 1 0-18z" />
</>);

/** `key` — the passkey handshake. */
export const KeyIcon = svg(() => <>
  <circle cx="7.8" cy="16.2" r="3.3" />
  <path d="M10.2 13.8 20 4" />
  <path d="M16.5 4H20v3.5" />
</>);

/** `panels` — the rendered result. */
export const PanelsIcon = svg(() => <>
  <rect x="3" y="3.5" width="7.5" height="17" rx="1.6" />
  <rect x="13.5" y="3.5" width="7.5" height="8" rx="1.6" />
  <rect x="13.5" y="14" width="7.5" height="6.5" rx="1.6" />
</>);

/** `link` — the protocol itself. */
export const LinkIcon = svg(() => <>
  <path d="M10.6 13.4a4.5 4.5 0 0 0 6.36 0l2.5-2.5a4.5 4.5 0 0 0-6.36-6.36l-1.3 1.3" />
  <path d="M13.4 10.6a4.5 4.5 0 0 0-6.36 0l-2.5 2.5a4.5 4.5 0 0 0 6.36 6.36l1.3-1.3" />
</>);

/** `fingerprint` — keys that never leave the device. */
export const FingerprintIcon = svg(() => <>
  <path d="M4.6 8.4a9 9 0 0 1 14.8 0" />
  <path d="M7.3 10.7a6 6 0 0 1 9.4 0" />
  <path d="M10 13a3 3 0 0 1 4 0" />
  <path d="M12 15.4V21" />
</>);

/** `feather` — the configurable, weightless UI. */
export const FeatherIcon = svg(() => <>
  <path d="M20.2 12.2a6 6 0 0 0-8.49-8.49L5 10.5V19h8.5z" />
  <path d="M16 8 3 21" />
  <path d="M17.2 15H9.4" />
</>);

/** `devices` — one codebase, every platform. */
export const DevicesIcon = svg(() => <>
  <rect x="2" y="4" width="13" height="9.5" rx="1.8" />
  <path d="M2.5 17.5h12" />
  <rect x="17" y="8.5" width="5" height="11" rx="1.6" />
</>);

/** `download` — an installer. */
export const DownloadIcon = svg(() => <>
  <path d="M12 3.5v11" />
  <path d="M7.5 10.5 12 15l4.5-4.5" />
  <path d="M4 20h16" />
</>);

// ── Chrome icons (controls, not data) ──────────────────────────────────────

export const ExternalLinkIcon = svg(() => <>
  <path d="M18 13.5V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h5.5" />
  <path d="M15 3h6v6" />
  <path d="M10.5 13.5 21 3" />
</>);

export const CopyIcon = svg(() => <>
  <rect x="9" y="9" width="11.5" height="11.5" rx="2" />
  <path d="M5.5 15H5a2 2 0 0 1-2-2V5.5a2 2 0 0 1 2-2h7.5a2 2 0 0 1 2 2V6" />
</>);

export const CheckIcon = svg(() => <path d="m20 6.5-10.5 11L4 12" />);

/** The disclosure on a download card. Rotated 180deg by CSS when open. */
export const ChevronDownIcon = svg(() => <path d="m6 9 6 6 6-6" />);

export const RetryIcon = svg(() => <>
  <path d="M20.5 12a8.5 8.5 0 1 1-2.9-6.4" />
  <path d="M20.5 3.5V9H15" />
</>);

export const ShieldAlertIcon = svg(() => <>
  <path d="M12 3 4.5 6v5.5c0 4.4 3.1 8.3 7.5 9.5 4.4-1.2 7.5-5.1 7.5-9.5V6z" />
  <path d="M12 8.5v4" />
  <path d="M12 15.8h.01" />
</>);

/** Fallback glyph for an `ext.astral.icon` name we do not draw yet. */
export const DotIcon = svg(() => <>
  <circle cx="12" cy="12" r="7.5" />
  <circle cx="12" cy="12" r="2" />
</>);

// ── Resolver ───────────────────────────────────────────────────────────────

const BY_NAME: Record<string, Component<AstralIconProps>> = {
  sparkles: SparklesIcon,
  speech: SpeechIcon,
  brain: BrainIcon,
  globe: GlobeIcon,
  'globe-alt': GlobeAltIcon,
  key: KeyIcon,
  panels: PanelsIcon,
  link: LinkIcon,
  fingerprint: FingerprintIcon,
  feather: FeatherIcon,
  devices: DevicesIcon,
  download: DownloadIcon,
};

/**
 * Resolve an `ext.astral.icon` name to a drawn glyph.
 * An unknown name degrades to a neutral mark — never to a missing element and
 * never to a text character standing in for an icon.
 */
export function astralIcon(name: string | undefined): Component<AstralIconProps> {
  if (!name) return DotIcon;
  return BY_NAME[name] ?? DotIcon;
}
