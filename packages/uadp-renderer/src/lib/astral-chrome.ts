/**
 * Small host-environment helpers shared by the Astral service components.
 *
 * Kept separate from the components so each one is testable and so the
 * Tauri-specific bits (opening a URL in the OS browser) live in exactly one
 * place.
 */

import { createSignal, onCleanup, type Accessor } from 'solid-js';

/**
 * Open a URL outside the app.
 *
 * Inside Tauri the opener plugin hands it to the OS browser; everywhere else
 * (the playground, a plain Vite dev server) `window.open` is the fallback. Same
 * approach as `components/WebResult.tsx`.
 */
export async function openExternal(url: string): Promise<void> {
  if (!url) return;
  try {
    const { openUrl } = await import('@tauri-apps/plugin-opener');
    await openUrl(url);
  } catch {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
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
