/**
 * Native Picture-in-Picture, verified against the OS rather than believed.
 *
 * ## Why this is not three lines
 *
 * For an `hls` or a `file` source, PiP ought to be free: the OS lifts the
 * `<video>` element out into its own always-on-top window and hands it back
 * when the user is done. No reparenting, no remount, no second decoder.
 *
 * The problem is that the WebKit entry point lies. In WKWebView,
 * `video.webkitSetPresentationMode('picture-in-picture')` returns without
 * error and fires `webkitpresentationmodechanged` in cases where no PiP window
 * ever appears — reported on Apple's developer forums and not fixed as of this
 * writing. A button wired straight to that call reports success and shows the
 * user nothing, which is the worst of the three possible outcomes: worse than
 * a missing feature, worse than an error.
 *
 * So every request here is followed by an independent read of the resulting
 * state — `document.pictureInPictureElement === video` on the standard path,
 * `video.webkitPresentationMode === 'picture-in-picture'` on WebKit's — polled
 * against a short deadline. Only that read counts as proof. The shape is
 * shared with the Widevine probe in `lib/drm-capability.ts`, which fails the
 * same way; see `measured.ts` for why they are the same bug.
 *
 * ## Two APIs, in a deliberate order
 *
 * 1. The standard `requestPictureInPicture()` / `exitPictureInPicture()`,
 *    gated on `document.pictureInPictureEnabled`. This is what WebView2 ships
 *    on Windows, and it reports failure by rejecting, which is honest.
 * 2. WebKit's `webkitSupportsPresentationMode('picture-in-picture')` +
 *    `webkitSetPresentationMode`. The macOS/iOS path, and the one that needs
 *    the verification above.
 * 3. Neither — and then the control is **not rendered at all**. A visibly
 *    disabled PiP button on Linux is a promise the build cannot keep and a
 *    support question we would answer forever.
 *
 * The standard path is preferred even where both exist, because its contract
 * is a promise that rejects and WebKit's is a setter that shrugs.
 *
 * ## What is deliberately not here: auto-PiP on tab switch
 *
 * `requestPictureInPicture()` requires a real user activation and rejects with
 * `NotAllowedError` when called from `visibilitychange`, which is not one. And
 * WKWebView ignores the `autopictureinpicture` attribute for inline playback —
 * it honours it only on the transition out of fullscreen. So "pop out
 * automatically when the user switches away" cannot be built from a visibility
 * handler, and wiring one would produce a feature that works in the dev
 * console (where the devtools click *is* an activation) and never in the
 * product. Making it real would need either the user to have granted a
 * standing permission the web platform does not expose, or a native path: a
 * Tauri command that drives AVPlayerViewController's PiP on the Rust side,
 * owning the decode outside the webview entirely. That is a different feature
 * with a different owner, and this module does not pretend to it.
 */

import { measureCapability, describe, type CapabilityVerdict } from './measured';

/** Which API, if any, this webview will take a PiP request through. */
export type PipMode = 'none' | 'standard' | 'webkit';

/** WebKit's non-standard presentation-mode surface, as far as we read it. */
export interface WebKitPresentationVideo {
  webkitSupportsPresentationMode?: (mode: string) => boolean;
  webkitSetPresentationMode?: (mode: string) => void;
  webkitPresentationMode?: string;
}

/** The parts of a `<video>` the PiP path touches. */
export interface PipVideoLike extends WebKitPresentationVideo {
  requestPictureInPicture?: () => Promise<unknown>;
  disablePictureInPicture?: boolean;
  readyState?: number;
}

/** The parts of `document` the PiP path touches. */
export interface PipDocumentLike {
  pictureInPictureEnabled?: boolean;
  pictureInPictureElement?: unknown;
  exitPictureInPicture?: () => Promise<void>;
}

/** Why a PiP request did not end with a window on screen. */
export type PipFailure =
  /** No API present. The control should never have been rendered. */
  | 'unsupported'
  /** The API rejected — usually `NotAllowedError`, i.e. no user activation. */
  | 'rejected'
  /**
   * The API accepted and the state never changed. The WKWebView liar case,
   * and the reason this module exists.
   */
  | 'unconfirmed';

export type PipResult =
  | { ok: true; mode: Exclude<PipMode, 'none'>; detail: string }
  | { ok: false; reason: PipFailure; mode: PipMode; detail: string };

/**
 * How long to wait for the OS to actually show the window.
 *
 * Measured against nothing — there is no published figure for how long
 * WKWebView takes to raise a PiP window, and it is a different number on a
 * cold AVKit than on a warm one. 1200ms is chosen to be longer than any
 * animation and shorter than a user's patience; it is a guess, and it is
 * tunable rather than buried.
 */
export const PIP_CONFIRM_TIMEOUT_MS = 1200;

/**
 * Which PiP API is genuinely present.
 *
 * `disablePictureInPicture` is checked because a `<video>` can opt out per
 * element, and a control that ignores it would request PiP on an element the
 * page has forbidden it for.
 */
export function detectPipMode(
  video: PipVideoLike | null | undefined,
  doc: PipDocumentLike | null | undefined,
): PipMode {
  if (!video || !doc) return 'none';
  if (video.disablePictureInPicture === true) return 'none';

  if (doc.pictureInPictureEnabled === true && typeof video.requestPictureInPicture === 'function') {
    return 'standard';
  }

  // `webkitSupportsPresentationMode` is the only honest half of WebKit's API:
  // it answers false on iPhone (where inline PiP does not exist) and on a
  // video with no video track. Calling it is cheap and it is the gate Apple
  // documents.
  if (typeof video.webkitSetPresentationMode === 'function') {
    const supports = video.webkitSupportsPresentationMode;
    if (typeof supports !== 'function') {
      // The setter without the query. Not a combination any shipping WebKit
      // has, and not one worth guessing at.
      return 'none';
    }
    try {
      if (supports.call(video, 'picture-in-picture')) return 'webkit';
    } catch {
      return 'none';
    }
  }
  return 'none';
}

/**
 * Is the video in PiP right now, according to the state and not to an event?
 *
 * Both reads are done regardless of the detected mode: a webview can expose
 * the standard entry point and reflect the result only in WebKit's property,
 * and the point of this module is not to assume.
 */
export function isPipActive(
  video: PipVideoLike | null | undefined,
  doc: PipDocumentLike | null | undefined,
): boolean {
  if (!video) return false;
  if (doc?.pictureInPictureElement && doc.pictureInPictureElement === video) return true;
  return video.webkitPresentationMode === 'picture-in-picture';
}

export interface PipRequestOptions {
  timeoutMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Ask for PiP and only report success once the state agrees.
 *
 * Must be called synchronously inside a user gesture's handler. An `await`
 * before this point spends the activation and the standard path will reject
 * with `NotAllowedError` — which this reports as `rejected`, honestly, rather
 * than as a mystery.
 */
export async function requestPip(
  video: PipVideoLike | null | undefined,
  doc: PipDocumentLike | null | undefined,
  options: PipRequestOptions = {},
): Promise<PipResult> {
  const mode = detectPipMode(video, doc);
  if (mode === 'none' || !video) {
    return {
      ok: false,
      reason: 'unsupported',
      mode: 'none',
      detail: 'this webview exposes no Picture-in-Picture API',
    };
  }

  const measurement = await measureCapability<void>({
    announce: async () => {
      if (mode === 'standard') {
        await video.requestPictureInPicture!();
        return;
      }
      // WebKit's setter is synchronous and returns nothing. A throw from it is
      // believable; a return is not, which is what the confirm step is for.
      video.webkitSetPresentationMode!('picture-in-picture');
    },
    confirm: () => isPipActive(video, doc),
    timeoutMs: options.timeoutMs ?? PIP_CONFIRM_TIMEOUT_MS,
    now: options.now,
    sleep: options.sleep,
  });

  return pipResultFrom(measurement.verdict, mode, measurement.detail);
}

/**
 * Leave PiP, confirming the same way.
 *
 * Exiting fails more quietly than entering: the user has already moved on, so
 * a failure here is logged and surfaced as a stuck button rather than as a
 * dialog. It still has to be *known*, because a player that thinks it is
 * inline while the OS window is still up will double-render the video.
 */
export async function exitPip(
  video: PipVideoLike | null | undefined,
  doc: PipDocumentLike | null | undefined,
  options: PipRequestOptions = {},
): Promise<PipResult> {
  const mode = detectPipMode(video, doc);
  if (!video || !isPipActive(video, doc)) {
    return { ok: true, mode: mode === 'none' ? 'standard' : mode, detail: 'already inline' };
  }

  const measurement = await measureCapability<void>({
    announce: async () => {
      if (typeof doc?.exitPictureInPicture === 'function' && doc.pictureInPictureElement === video) {
        await doc.exitPictureInPicture();
        return;
      }
      if (typeof video.webkitSetPresentationMode === 'function') {
        video.webkitSetPresentationMode('inline');
        return;
      }
      throw new Error('no way out of Picture-in-Picture was exposed');
    },
    confirm: () => !isPipActive(video, doc),
    timeoutMs: options.timeoutMs ?? PIP_CONFIRM_TIMEOUT_MS,
    now: options.now,
    sleep: options.sleep,
  });

  return pipResultFrom(measurement.verdict, mode === 'none' ? 'webkit' : mode, measurement.detail);
}

function pipResultFrom(verdict: CapabilityVerdict, mode: PipMode, detail: string): PipResult {
  if (verdict === 'usable') {
    return { ok: true, mode: mode === 'none' ? 'standard' : mode, detail };
  }
  return {
    ok: false,
    reason: verdict === 'unsupported' ? 'rejected' : 'unconfirmed',
    mode,
    detail,
  };
}

/**
 * The i18n key for what to tell the user when PiP did not happen.
 *
 * `unconfirmed` gets its own sentence on purpose. "The system did not open the
 * window" is the truth, and it is the sentence that stops a user from pressing
 * the button nine more times.
 */
export function pipFailureKey(reason: PipFailure): string {
  switch (reason) {
    case 'unsupported':
      return 'video.pip.unsupported';
    case 'rejected':
      return 'video.pip.rejected';
    case 'unconfirmed':
      return 'video.pip.unconfirmed';
  }
}

/** A line for the log, in the codebase's voice: what we asked, what we got. */
export function describePipResult(result: PipResult): string {
  return result.ok
    ? `pip entered via ${result.mode} (${result.detail})`
    : `pip ${result.reason} via ${result.mode} (${result.detail})`;
}

export { describe as describeThrown };
