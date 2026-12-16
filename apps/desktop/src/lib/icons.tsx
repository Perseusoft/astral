import type { Component, JSX } from 'solid-js';

/**
 * Small line-icon set (Feather-style, stroke="currentColor") used to replace
 * emoji throughout the app for a more formal, consistent look. Size/color
 * inherit from the parent via `currentColor` and an optional `size` prop.
 *
 * IMPORTANT: each icon's markup is built from a FACTORY FUNCTION (`() => <path .../>`),
 * not a pre-evaluated JSX value. Solid's JSX compiles straight to real DOM node
 * creation — a bare `<path .../>` passed as a value is a SINGLE shared node, so
 * reusing the same icon in more than one place on screen (e.g. the same icon in
 * several feed cards) would move that one node around instead of rendering it in
 * each spot. The factory re-creates the markup fresh on every render.
 */
export interface IconProps {
  size?: number;
  style?: JSX.CSSProperties;
}

function svg(renderChildren: () => JSX.Element, viewBox = '0 0 24 24'): Component<IconProps> {
  return (props) => (
    <svg
      width={props.size ?? 16} height={props.size ?? 16} viewBox={viewBox}
      fill="none" stroke="currentColor" stroke-width="2"
      stroke-linecap="round" stroke-linejoin="round"
      style={{ 'flex-shrink': 0, ...props.style }}
    >
      {renderChildren()}
    </svg>
  );
}

/** Solid-fill variant (no stroke) — for icons like rating stars that read as filled shapes. */
function filledSvg(renderChildren: () => JSX.Element, viewBox = '0 0 24 24'): Component<IconProps> {
  return (props) => (
    <svg width={props.size ?? 14} height={props.size ?? 14} viewBox={viewBox} fill="currentColor" style={{ 'flex-shrink': 0, ...props.style }}>
      {renderChildren()}
    </svg>
  );
}

export const HeartIcon = svg(() => <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />);

export const MessageCircleIcon = svg(() => <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />);

export const BookmarkIcon = svg(() => <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />);

export const EyeIcon = svg(() => <>
  <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
  <circle cx="12" cy="12" r="3" />
</>);

export const StarIcon = svg(() => <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />);

/** Filled — used for rating stars (active state reads as solid, not outlined). */
export const StarFilledIcon = filledSvg(() => <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />);

export const PackageIcon = svg(() => <>
  <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
  <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
  <line x1="12" y1="22.08" x2="12" y2="12" />
</>);

export const RepeatIcon = svg(() => <>
  <polyline points="17 1 21 5 17 9" /><path d="M3 11V9a4 4 0 0 1 4-4h14" />
  <polyline points="7 23 3 19 7 15" /><path d="M21 13v2a4 4 0 0 1-4 4H3" />
</>);

export const RepeatOneIcon = svg(() => <>
  <polyline points="17 1 21 5 17 9" /><path d="M3 11V9a4 4 0 0 1 4-4h14" />
  <polyline points="7 23 3 19 7 15" /><path d="M21 13v2a4 4 0 0 1-4 4H3" />
  <path d="M11 10h1v4" stroke-width="1.4" />
</>);

export const AlertTriangleIcon = svg(() => <>
  <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
  <line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" />
</>);

/**
 * For things the reader should know, not things that went wrong.
 *
 * Kept separate from `AlertTriangleIcon` deliberately: a triangle is the shape
 * this app uses for a failure, and a transient condition — "nothing could be
 * reached just now, ask again" — is not one. Same muted weight, different
 * shape, so the difference survives greyscale and colour blindness.
 */
export const InfoIcon = svg(() => <>
  <circle cx="12" cy="12" r="10" />
  <line x1="12" y1="11" x2="12" y2="16" /><line x1="12" y1="8" x2="12.01" y2="8" />
</>);

export const CheckIcon = svg(() => <polyline points="20 6 9 17 4 12" />);

export const SparkleIcon = svg(() => <path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8" />);

export const MailIcon = svg(() => <>
  <path d="M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z" />
  <polyline points="22 6 12 13 2 6" />
</>);

export const CalendarIcon = svg(() => <>
  <rect x="3" y="4" width="18" height="18" rx="2" /><line x1="16" y1="2" x2="16" y2="6" />
  <line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" />
</>);

export const UtensilsIcon = svg(() => <>
  <path d="M3 2v7c0 1.1.9 2 2 2h0a2 2 0 0 0 2-2V2M5 12v10M9 2v20M17 2a5 5 0 0 0-5 5v6h5M17 13v9" />
</>);

export const ShoppingCartIcon = svg(() => <>
  <circle cx="8" cy="21" r="1" /><circle cx="19" cy="21" r="1" />
  <path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12" />
</>);

export const NewspaperIcon = svg(() => <>
  <path d="M4 22h16a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v16a2 2 0 0 1-2 2zm0 0a2 2 0 0 1-2-2v-9c0-1.1.9-2 2-2h2" />
  <path d="M14 2v6l-2-1-2 1V2" />
</>);

export const ExternalLinkIcon = svg(() => <>
  <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
  <polyline points="15 3 21 3 21 9" />
  <line x1="10" y1="14" x2="21" y2="3" />
</>);

export const CopyIcon = svg(() => <>
  <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
  <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
</>);

export const RefreshIcon = svg(() => <>
  <polyline points="23 4 23 10 17 10" />
  <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
</>);

export const StopSquareIcon = svg(() => <rect x="5" y="5" width="14" height="14" rx="2" ry="2" />);

export const EyeOffIcon = svg(() => <>
  <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
  <line x1="1" y1="1" x2="23" y2="23" />
</>);

export const ZapIcon = svg(() => <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />);

export const GripIcon = svg(() => <>
  <circle cx="9" cy="6" r="1" /><circle cx="15" cy="6" r="1" />
  <circle cx="9" cy="12" r="1" /><circle cx="15" cy="12" r="1" />
  <circle cx="9" cy="18" r="1" /><circle cx="15" cy="18" r="1" />
</>);

export const PlusIcon = svg(() => <>
  <line x1="12" y1="5" x2="12" y2="19" />
  <line x1="5" y1="12" x2="19" y2="12" />
</>);

export const PencilIcon = svg(() => <>
  <path d="M12 20h9" />
  <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
</>);

export const TrashIcon = svg(() => <>
  <polyline points="3 6 5 6 21 6" />
  <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6m5 0V4a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v2" />
</>);

export const MoveIcon = svg(() => <>
  <polyline points="15 10 20 15 15 20" />
  <path d="M4 4v7a4 4 0 0 0 4 4h12" />
</>);

export const ResetIcon = svg(() => <>
  <polyline points="1 4 1 10 7 10" />
  <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
</>);

export const XIcon = svg(() => <>
  <line x1="18" y1="6" x2="6" y2="18" />
  <line x1="6" y1="6" x2="18" y2="18" />
</>);

export const DownloadIcon = svg(() => <>
  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
  <polyline points="7 10 12 15 17 10" />
  <line x1="12" y1="15" x2="12" y2="3" />
</>);

export const FolderIcon = svg(() => <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />);

export const FolderPlusIcon = svg(() => <>
  <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
  <line x1="12" y1="11" x2="12" y2="17" />
  <line x1="9" y1="14" x2="15" y2="14" />
</>);

export const ChevronRightIcon = svg(() => <polyline points="9 18 15 12 9 6" />);

export const ChevronDownIcon = svg(() => <polyline points="6 9 12 15 18 9" />);

export const PlayIcon = svg(() => <polygon points="5 3 19 12 5 21 5 3" />);

export const MoreIcon = svg(() => <>
  <circle cx="5" cy="12" r="1.3" fill="currentColor" />
  <circle cx="12" cy="12" r="1.3" fill="currentColor" />
  <circle cx="19" cy="12" r="1.3" fill="currentColor" />
</>);

export const SaveIcon = svg(() => <>
  <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
  <polyline points="17 21 17 13 7 13 7 21" />
  <polyline points="7 3 7 8 15 8" />
</>);

export const SendIcon = svg(() => <>
  <line x1="22" y1="2" x2="11" y2="13" />
  <polygon points="22 2 15 22 11 13 2 9 22 2" />
</>);

export const SidebarIcon = svg(() => <>
  <rect x="3" y="4" width="18" height="16" rx="2" />
  <line x1="9" y1="4" x2="9" y2="20" />
</>);

export const SaveAsIcon = svg(() => <>
  <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
  <polyline points="7 3 7 8 15 8" />
  <line x1="12" y1="12" x2="12" y2="18" />
  <line x1="9" y1="15" x2="15" y2="15" />
</>);

/**
 * Private browsing (#213): a hat with a pair of glasses, the usual "incognito"
 * idea drawn from scratch (a brim, a crown and two lenses). Line style like the
 * rest of the set, so it inherits `currentColor`.
 */
export const PrivateIcon = svg(() => <>
  <path d="M3 10.5h18" />
  <path d="M5.5 10.5 7.2 4.5a1 1 0 0 1 1-.75h7.6a1 1 0 0 1 1 .75l1.7 6" />
  <circle cx="7.5" cy="16.5" r="3" />
  <circle cx="16.5" cy="16.5" r="3" />
  <path d="M10.5 16c.9-.6 2.1-.6 3 0" />
</>);
