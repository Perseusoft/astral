/**
 * Download click analytics.
 *
 * GA4 is loaded in `src/layouts/BaseLayout.astro` (gtag.js, `anonymize_ip: true`).
 * Its automatic "File downloads" measurement will never fire for us: that
 * feature matches a fixed extension list (pdf, zip, exe, mp4, docx, …) and
 * `.dmg`, `.msi`, `.AppImage` and `.deb` are not on it. So every download event
 * this site reports has to be sent explicitly, from here.
 *
 * Two hard rules, in priority order:
 *
 *  1. **The download must happen.** This module is called from a link's
 *     `onClick` and does not touch the event: no `preventDefault`, no
 *     `event_callback`, no `await`, no timer. The browser handles the
 *     navigation exactly as it would with no handler attached at all. Every
 *     path through `trackDownload` returns a boolean and swallows its own
 *     errors, so a broken or hostile `gtag` cannot propagate an exception into
 *     Solid's event delegation and cannot cancel the click.
 *
 *  2. **`gtag` may not exist.** This audience is developers; ad blockers strip
 *     googletagmanager.com outright, which leaves `window.gtag` undefined (or,
 *     with some blockers, replaced by a non-function stub). We look it up on
 *     every call and type-check it rather than assuming it.
 *
 * On why there is no `event_callback`: pairing it with `preventDefault` to make
 * the beacon land before navigation trades a reliable download for a slightly
 * more reliable metric, and that is the wrong trade. It is also unnecessary —
 * gtag.js sends GA4 hits with `navigator.sendBeacon`/keepalive fetch, which
 * survive page unload, and these downloads do not unload the page anyway (the
 * response is a binary attachment, so the browser starts a transfer and leaves
 * the document in place).
 */

/** Where the version string in the event came from. */
export type VersionSource =
  /** `latest.json` was fetched successfully; this is the real release. */
  | "manifest"
  /** The manifest fetch failed, so `FALLBACK_VERSION` was used. */
  | "fallback";

/** Where the asset filename in the event came from. */
export type AssetSource =
  /** Listed in the manifest's `assets` map. */
  | "manifest"
  /** Not in the map; composed from the platform's filename suffix. */
  | "derived";

/** Which of the two link sites on the page was clicked. */
export type LinkLocation =
  /** The big gradient CTA for the detected OS. */
  | "primary_button"
  /** A chip in the "other platforms" row. */
  | "platform_list";

export interface DownloadClick {
  /** Platform key, e.g. `macos_arm`, `windows`, `linux_deb`. */
  platform: string;
  /** Human label for the platform, e.g. `Linux · Debian/Ubuntu`. */
  platformLabel: string;
  /** Release version, e.g. `v0.1.0-alpha.1`. */
  version: string;
  versionSource: VersionSource;
  assetSource: AssetSource;
  /** Bare filename, e.g. `Astral_v0.1.0-alpha.1_aarch64.dmg`. */
  fileName: string;
  linkLocation: LinkLocation;
}

/**
 * The GA4 event name. Deliberately not `file_download`: that name belongs to
 * GA4's automatic measurement, and reusing it would mix our hand-sent hits in
 * with a stream we do not control.
 */
export const DOWNLOAD_EVENT_NAME = "astral_download";

/**
 * Event parameters, flat and string-valued — GA4 wants scalars.
 *
 * Nothing here identifies a person. Platform, version, which source the version
 * and filename came from, the filename itself, and which button was clicked.
 * No user agent, no IP (GA4 is configured with `anonymize_ip`), no email, no id.
 *
 * `release_version` rather than `app_version`, because `app_version` is an
 * automatically collected parameter name on the Firebase/GA4 side and a custom
 * parameter of the same name is asking for a collision.
 */
export interface DownloadEventParams {
  platform: string;
  platform_label: string;
  release_version: string;
  /** `manifest` = live `latest.json`. `fallback` = hardcoded FALLBACK_VERSION. */
  version_source: VersionSource;
  /** `manifest` = filename from the manifest's assets map. `derived` = composed. */
  asset_source: AssetSource;
  file_name: string;
  /** Lowercase, no leading dot: `dmg`, `msi`, `appimage`, `deb`. */
  file_extension: string;
  link_location: LinkLocation;
}

/** `Astral_v0.1.0_linux.AppImage` -> `appimage`. Empty string when unknowable. */
export function fileExtensionOf(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  if (dot < 0 || dot === fileName.length - 1) return "";
  return fileName.slice(dot + 1).toLowerCase();
}

/** Pure: click detail in, GA4 parameter object out. Separated so it is testable. */
export function buildDownloadEventParams(click: DownloadClick): DownloadEventParams {
  return {
    platform: click.platform,
    platform_label: click.platformLabel,
    release_version: click.version,
    version_source: click.versionSource,
    asset_source: click.assetSource,
    file_name: click.fileName,
    file_extension: fileExtensionOf(click.fileName),
    link_location: click.linkLocation,
  };
}

type GtagFn = (...args: unknown[]) => void;

/**
 * Look up `gtag` without assuming anything about it.
 *
 * `globalThis` rather than `window` so this is safe to import during Astro's
 * SSR pass, where there is no `window` at all. The try/catch covers the
 * pathological case of a getter on the global that throws.
 */
function resolveGtag(): GtagFn | null {
  try {
    const candidate = (globalThis as { gtag?: unknown }).gtag;
    return typeof candidate === "function" ? (candidate as GtagFn) : null;
  } catch {
    return null;
  }
}

/**
 * Send the download event. Never throws, never blocks, never returns a promise.
 *
 * @param gtag Injectable for tests. Defaults to looking up the global, which is
 *             re-resolved on every call — gtag.js loads `async`, so an early
 *             click can legitimately find it missing and a later one find it.
 * @returns `true` if the event was handed to gtag, `false` if it could not be
 *          (no gtag, or gtag threw). Callers are expected to ignore this; it
 *          exists so tests can assert the no-gtag path without side effects.
 */
export function trackDownload(
  click: DownloadClick,
  gtag: GtagFn | null = resolveGtag(),
): boolean {
  if (!gtag) return false;
  try {
    gtag("event", DOWNLOAD_EVENT_NAME, buildDownloadEventParams(click));
    return true;
  } catch {
    // An ad blocker's stub, a quota error inside gtag, anything. The download
    // is what matters and it is already on its way.
    return false;
  }
}

/**
 * Build the `onClick` listener for a download link.
 *
 * Exists as a named function, rather than an inline arrow in the component, so
 * the property that actually matters can be tested: dispatching a cancelable
 * click at this listener must leave the event uncancelled, so the browser
 * follows the href. The listener deliberately takes no event parameter — it has
 * no handle to call `preventDefault` on even by accident.
 *
 * `getClick` is a thunk because the component's version and asset provenance
 * live in signals that can change after mount (the manifest arrives
 * asynchronously); the detail must be read at click time, not at bind time.
 */
export function createDownloadClickHandler(getClick: () => DownloadClick): () => void {
  return () => {
    try {
      trackDownload(getClick());
    } catch {
      // `getClick` itself failing must not reach the browser either.
    }
  };
}
