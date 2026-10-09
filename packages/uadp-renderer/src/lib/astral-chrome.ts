/**
 * Small host-environment helpers shared by the Astral service components.
 *
 * Kept separate from the components so each one is testable and so the
 * Tauri-specific bits (opening a URL in the OS browser) live in exactly one
 * place.
 */

import { createSignal, onCleanup, type Accessor } from 'solid-js';
import { rt } from './i18n';

/**
 * The only two schemes a service-supplied URL may leave the app through.
 *
 * Every caller of `openExternal` passes a string that arrived in untrusted
 * JSON: `uadp:feature.url`, `uadp:knowledge_panel` source links, a download's
 * href. Inside Tauri the opener hands that string to the OPERATING SYSTEM, not
 * to a browser tab — so `file://`, `smb://` and any custom protocol some
 * installed application registered are all reachable from a field a publisher
 * controls. "It opens a web page" is what every call site assumes; this is what
 * makes that true.
 */
const OPENABLE_PROTOCOLS: readonly string[] = ['http:', 'https:'];

/** Why a URL was not opened, or null when it is safe to open. */
export type ExternalRefusal = 'empty' | 'unparseable' | 'scheme';

/**
 * Judge a URL without opening it.
 *
 * Parsed with `URL` and judged on `protocol`, never string-matched: a prefix
 * test is exactly how the endpoint schemas got fooled, and `https:/\evil` or a
 * leading-whitespace scheme are the sort of thing that beats `startsWith`. The
 * parser is the one thing in the browser that already agrees with what the OS
 * will do with the string.
 */
export function externalRefusal(url: string): ExternalRefusal | null {
  if (!url || !url.trim()) return 'empty';
  let parsed: URL;
  try {
    // No base. A relative href is relative to the SERVICE's origin, which the
    // client does not know, and resolving it against the app's own origin would
    // turn a service path into `tauri://localhost/...` — a destination the
    // service never named. "I cannot tell where this points" is the truth.
    parsed = new URL(url);
  } catch {
    return 'unparseable';
  }
  return OPENABLE_PROTOCOLS.includes(parsed.protocol) ? null : 'scheme';
}

/**
 * What to tell the user about a link Astral will not open.
 *
 * Every call site shows this instead of the link, before the click rather than
 * after it: a control that refuses on press is still a control that looked
 * pressable, and the point is that the reader can see which links are web
 * pages and which are something else a publisher put in a URL field.
 */
export function externalRefusalTip(refusal: ExternalRefusal, url: string): string {
  return rt(refusal === 'scheme' ? 'render.link.refused_scheme_tip' : 'render.link.refused_tip', {
    url: url.slice(0, 200),
  });
}

/**
 * Open a URL outside the app, if it is the kind of URL that may be opened.
 *
 * Inside Tauri the opener plugin hands it to the OS browser; everywhere else
 * (the playground, a plain Vite dev server) `window.open` is the fallback.
 *
 * **This is no longer what a link click does.** It is the escape, not the
 * default — see `requestOpenLink`, which is what the components call. Direct
 * callers that remain are the ones where the OS really is the right handler:
 * a `uadp:download`'s installer (`components/Download.tsx`), where the
 * destination is a binary and an embedded webview is not a download manager.
 * Anything that is a *page* goes through `requestOpenLink`.
 *
 * Refusals are returned, not swallowed. A link that silently does nothing is a
 * bug report from a confused user; a link that says it was refused is a
 * security signal, and the caller is the only one that can put that sentence
 * where the user is looking.
 */
export async function openExternal(url: string): Promise<ExternalRefusal | null> {
  const refusal = externalRefusal(url);
  if (refusal) {
    console.warn(`[astral] refused to open a ${refusal} URL from service data: ${url}`);
    return refusal;
  }
  try {
    const { openUrl } = await import('@tauri-apps/plugin-opener');
    await openUrl(url);
  } catch {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
  return null;
}

// ---------------------------------------------------------------------------
// Opening a link inside Astral
// ---------------------------------------------------------------------------

/** The event the host app listens for. One name, so it is greppable both ways. */
export const OPEN_LINK_EVENT = 'astral:open-link';

/** What a component knows about the link it is asking the host to open. */
export interface OpenLinkRequest {
  url: string;
  /** The headline beside the link, when there is one. Used by the chooser. */
  title?: string;
  /** The publisher's host, when the object already carries it. */
  domain?: string;
  favicon?: string;
  /**
   * Whether deriving this URL into UADP is a meaningful offer.
   *
   * Defaults to true — most links in a UADP object are pages with an article
   * in them. Pass false for an interactive web app, and for the *original* of
   * a page the user is already reading as UADP: offering to derive what is
   * already on screen is a control that appears to do nothing.
   */
  readable?: boolean;
  /** The modifier flags from the click, verbatim. The host decides what they mean. */
  modifiers?: { altKey?: boolean; metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean };
}

/**
 * Ask the host app to open a link, rather than opening it here.
 *
 * ## Why this replaced `openExternal` at almost every call site
 *
 * Astral is a browser. Handing a web result to the operating system is the one
 * action that concedes the product's whole reason for existing, so it stopped
 * being what a click does: the host offers the UADP read and its own browser
 * panel, and reaches the OS only when the user says so. This function is the
 * seam, because the components cannot make that decision — the preference, the
 * chooser and the browser panels all live in the app, and this package is
 * type-checked and published without it.
 *
 * ## The scheme guard still runs first
 *
 * `url` is a string out of untrusted service JSON and this is still the point
 * where it leaves the component, so it is judged exactly as `openExternal`
 * judges it. A `file://` or a custom protocol is refused here and never
 * reaches the host — which matters more than before, not less: one of the
 * host's four destinations is still the OS handler.
 *
 * ## The fallback, and how it knows
 *
 * The event is `cancelable`; a host that handles links calls
 * `preventDefault()`, which makes `dispatchEvent` return false. Outside such a
 * host — the playground, a plain Vite page, a test — nothing cancels it and
 * this falls through to `openExternal`, so a link in the playground still
 * works instead of becoming a dead card.
 */
export async function requestOpenLink(request: OpenLinkRequest): Promise<ExternalRefusal | null> {
  const refusal = externalRefusal(request.url);
  if (refusal) {
    console.warn(`[astral] refused to open a ${refusal} URL from service data: ${request.url}`);
    return refusal;
  }
  if (typeof window !== 'undefined') {
    const event = new CustomEvent<OpenLinkRequest>(OPEN_LINK_EVENT, {
      detail: { readable: true, ...request },
      cancelable: true,
    });
    // false ⇒ someone called preventDefault ⇒ the host owns this link now.
    if (!window.dispatchEvent(event)) return null;
  }
  return openExternal(request.url);
}

/** Copy text to the clipboard. Returns false when the platform refuses. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Device platform
// ---------------------------------------------------------------------------

export type DevicePlatform = 'macos' | 'windows' | 'linux' | 'android' | 'ios';

/**
 * Which OS family this build is running on, matched against
 * `uadp:download.platform`.
 *
 * Deliberately platform-only: the CPU architecture is not reliably observable
 * from a webview (Apple Silicon still reports "Intel Mac OS X" in most user
 * agents), and guessing it would highlight the wrong installer — worse than
 * highlighting both macOS rows and letting the reader pick their chip.
 */
export function detectDevicePlatform(): DevicePlatform | null {
  if (typeof navigator === 'undefined') return null;
  const ua = `${navigator.userAgent} ${navigator.platform ?? ''}`.toLowerCase();
  if (/android/.test(ua)) return 'android';
  if (/iphone|ipad|ipod/.test(ua)) return 'ios';
  if (/mac os x|macintosh|macos/.test(ua)) return 'macos';
  if (/windows|win32|win64/.test(ua)) return 'windows';
  if (/linux|x11|ubuntu|fedora/.test(ua)) return 'linux';
  return null;
}

// ---------------------------------------------------------------------------
// Container width
// ---------------------------------------------------------------------------

/**
 * Track the rendered width of an element.
 *
 * Astral's panels float and resize, so layout decisions cannot come from the
 * viewport: a 1600px window can hold a 280px panel. Every breakpoint in these
 * components is a container query done in JS, which is also why they degrade the
 * same way when a panel is dragged narrow as when the window is.
 */
export function createContainerWidth(
  initial = 0,
): [Accessor<number>, (el: HTMLElement) => void] {
  const [width, setWidth] = createSignal(initial);

  const attach = (el: HTMLElement): void => {
    if (typeof ResizeObserver === 'undefined') {
      setWidth(el.clientWidth);
      return;
    }
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) setWidth(Math.round(entry.contentRect.width));
    });
    observer.observe(el);
    setWidth(Math.round(el.getBoundingClientRect().width));
    onCleanup(() => observer.disconnect());
  };

  return [width, attach];
}
