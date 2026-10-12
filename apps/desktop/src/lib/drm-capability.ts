/**
 * Which DRM this webview can actually play, measured rather than announced.
 *
 * ## Why Astral needs to ask at all
 *
 * The Mini TV is meant to reach streaming services, and the ones users name
 * first — Crunchyroll, Netflix — deliver video encrypted with Widevine.
 * Widevine is not a part of macOS, iOS, Windows or Linux. It is a closed
 * library that ships *inside Chrome* and inside devices licensed by Google.
 * Tauri does not embed a browser engine; it uses the one the OS provides —
 * WKWebView on macOS and iOS, WebView2 on Windows, WebKitGTK on Linux. So on
 * macOS there is no Widevine CDM for the webview to load, and a Widevine
 * stream cannot play in Astral no matter how the player is written.
 *
 * Without this probe, that fact reaches the user as a black rectangle. With
 * it, the player can say the true thing: this build cannot decrypt this
 * service's video, here is what it can do instead.
 *
 * ## The trap, which is the whole reason this file is careful
 *
 * `navigator.requestMediaKeySystemAccess('com.widevine.alpha', config)` **can
 * resolve successfully on a system that cannot play Widevine at all.** The
 * call negotiates a configuration; it does not load the CDM. The failure
 * surfaces one step later, at `MediaKeySystemAccess.createMediaKeys()`, when
 * the library is actually instantiated. A probe that awaits only the first
 * call reports a false positive, and a false positive here is worse than no
 * probe: the UI would promise playback and then show the same black rectangle.
 *
 * So **only `createMediaKeys()` counts as proof**, and the three-state result
 * below exists to carry the difference between "the API said no" and "the API
 * said yes and then failed". The same discipline, for the same reason, is
 * applied to Picture-in-Picture in
 * `components/video/pip.ts`; the shared primitive lives in
 * `components/video/measured.ts`.
 *
 * ## What this file does not claim
 *
 * Nothing here is a statement about what *should* work. It is a measurement
 * harness. If it reports Widevine usable in WKWebView, then the paragraph
 * above is wrong and the measurement wins.
 */

import {
  measureCapability,
  describe,
  type CapabilityVerdict,
} from '../components/video/measured';

export type { CapabilityVerdict };

/** Widevine — Chrome, Android, licensed TVs. Not the OS webviews. */
export const WIDEVINE = 'com.widevine.alpha';
/** FairPlay Streaming, modern key system id. Apple platforms. */
export const FAIRPLAY = 'com.apple.fps';
/** FairPlay, the legacy spelling. Still the one some Safari builds answer to. */
export const FAIRPLAY_1_0 = 'com.apple.fps.1_0';
/** PlayReady — Windows, Edge, WebView2. */
export const PLAYREADY = 'com.microsoft.playready';
/**
 * PlayReady's "recommendation" variant.
 *
 * Probed separately because Edge answers this one with hardware-backed
 * robustness while the plain id can resolve with software robustness that most
 * services refuse. They are genuinely different answers.
 */
export const PLAYREADY_RECOMMENDATION = 'com.microsoft.playready.recommendation';

export const PROBED_KEY_SYSTEMS: readonly string[] = [
  WIDEVINE,
  FAIRPLAY,
  FAIRPLAY_1_0,
  PLAYREADY,
  PLAYREADY_RECOMMENDATION,
];

export interface DrmKeySystemResult {
  keySystem: string;
  /**
   * `unsupported` — `requestMediaKeySystemAccess` rejected. Honest answer.
   * `announced-but-unusable` — it resolved and `createMediaKeys()` did not.
   * `usable` — `createMediaKeys()` resolved. The only proof.
   */
  support: CapabilityVerdict;
  /** Did step one resolve? */
  announced: boolean;
  /** Did step two resolve? This, and only this, is what `usable` means. */
  mediaKeysCreated: boolean;
  /** One diagnostic sentence, untranslated, for logs and bug reports. */
  detail: string;
  /** The key-system string the UA echoed back, which can differ from the request. */
  resolvedKeySystem?: string;
  /** Robustness levels the UA agreed to, when it got that far. */
  videoRobustness?: string;
  audioRobustness?: string;
  /** Which of the candidate configurations the UA accepted, by index. */
  configurationIndex?: number;
}

export interface DrmCapabilityReport {
  /** Is EME present on `navigator` at all? */
  emeAvailable: boolean;
  /** Per key system, keyed by the id that was probed. */
  keySystems: Record<string, DrmKeySystemResult>;
  /** Shorthand: can anything here decrypt anything? */
  anyUsable: boolean;
  /** `Date.now()` at the end of the probe. */
  measuredAt: number;
  /**
   * `navigator.userAgent`, trimmed to what identifies the engine.
   *
   * Recorded because the whole point of this report is to be quotable. "No
   * Widevine" means nothing without "in this webview".
   */
  userAgent: string;
}

/** Enough of `navigator` to probe. Injected so tests can lie to it. */
export interface NavigatorLike {
  requestMediaKeySystemAccess?: (
    keySystem: string,
    configurations: unknown[],
  ) => Promise<MediaKeySystemAccessLike>;
  userAgent?: string;
}

export interface MediaKeySystemAccessLike {
  keySystem?: string;
  createMediaKeys: () => Promise<unknown>;
  getConfiguration?: () => {
    videoCapabilities?: { robustness?: string }[];
    audioCapabilities?: { robustness?: string }[];
  };
}

/**
 * Candidate configurations, tried in order until one is announced.
 *
 * Several are needed because the key systems disagree about what a minimal
 * request looks like, and a single over-specified configuration produces
 * `unsupported` for reasons that have nothing to do with the CDM:
 *
 *   - Widevine wants `cenc` init data and a concrete codec string. `avc1` is
 *     used rather than a bare `video/mp4` because Chrome rejects the latter.
 *   - FairPlay wants `sinf` (and some builds `skd`), and historically refused
 *     requests carrying `audioCapabilities` it had not been asked about.
 *   - PlayReady's `recommendation` variant wants `HW_SECURE_ALL` robustness to
 *     answer at all on Edge, and refuses an empty robustness string.
 *
 * `distinctiveIdentifier` and `persistentState` are left `optional` rather
 * than `required`: requiring them narrows the answer to "can this play
 * *persistent* licensed content", which is a different and stricter question
 * than the one the UI asks.
 */
function configurationsFor(keySystem: string): unknown[] {
  const h264 = 'video/mp4; codecs="avc1.42E01E"';
  const aacAudio = 'audio/mp4; codecs="mp4a.40.2"';

  if (keySystem === FAIRPLAY || keySystem === FAIRPLAY_1_0) {
    return [
      {
        initDataTypes: ['sinf'],
        videoCapabilities: [{ contentType: h264 }],
        distinctiveIdentifier: 'optional',
        persistentState: 'optional',
        sessionTypes: ['temporary'],
      },
      // Older FairPlay negotiated through `skd` and refused `videoCapabilities`
      // it had not advertised.
      { initDataTypes: ['skd'], videoCapabilities: [{ contentType: h264 }] },
      { initDataTypes: ['cenc'], videoCapabilities: [{ contentType: h264 }] },
    ];
  }

  if (keySystem === PLAYREADY_RECOMMENDATION) {
    return [
      {
        initDataTypes: ['cenc'],
        videoCapabilities: [{ contentType: h264, robustness: 'HW_SECURE_ALL' }],
        audioCapabilities: [{ contentType: aacAudio, robustness: 'HW_SECURE_CRYPTO' }],
        distinctiveIdentifier: 'optional',
        persistentState: 'optional',
      },
      {
        initDataTypes: ['cenc'],
        videoCapabilities: [{ contentType: h264, robustness: 'SW_SECURE_DECODE' }],
      },
    ];
  }

  // Widevine, PlayReady, and anything added later.
  return [
    {
      initDataTypes: ['cenc'],
      videoCapabilities: [{ contentType: h264 }],
      audioCapabilities: [{ contentType: aacAudio }],
      distinctiveIdentifier: 'optional',
      persistentState: 'optional',
      sessionTypes: ['temporary'],
    },
    { initDataTypes: ['cenc'], videoCapabilities: [{ contentType: h264 }] },
    { initDataTypes: ['keyids'], videoCapabilities: [{ contentType: h264 }] },
  ];
}

/**
 * How long `createMediaKeys()` is given.
 *
 * It is a promise that, on a system where the CDM has to be downloaded, can
 * take real time — and on a broken one, can never settle. Neither "wait
 * forever" nor "fail in 50ms" is right, and a timeout is reported in `detail`
 * so that it is never mistaken for a clean rejection.
 */
const CREATE_MEDIA_KEYS_TIMEOUT_MS = 4000;

export interface ProbeOptions {
  navigator?: NavigatorLike;
  keySystems?: readonly string[];
  now?: () => number;
  /** Per-key-system cap on `createMediaKeys()`. */
  timeoutMs?: number;
}

/**
 * Measure one key system. Two steps, and the second is the one that counts.
 */
export async function probeKeySystem(
  keySystem: string,
  options: ProbeOptions = {},
): Promise<DrmKeySystemResult> {
  const nav = options.navigator ?? (globalThis.navigator as NavigatorLike | undefined);
  const request = nav?.requestMediaKeySystemAccess;
  if (typeof request !== 'function') {
    return {
      keySystem,
      support: 'unsupported',
      announced: false,
      mediaKeysCreated: false,
      detail: 'navigator.requestMediaKeySystemAccess is not a function — no EME in this webview',
    };
  }

  const configurations = configurationsFor(keySystem);
  let access: MediaKeySystemAccessLike | null = null;
  let configurationIndex = -1;
  const refusals: string[] = [];

  for (let i = 0; i < configurations.length; i++) {
    try {
      // `.call(nav, …)` because the real method is on `Navigator.prototype`
      // and throws `Illegal invocation` when detached from its receiver.
      access = await request.call(nav, keySystem, [configurations[i]]);
      configurationIndex = i;
      break;
    } catch (error) {
      refusals.push(`config ${i}: ${describe(error)}`);
    }
  }

  if (!access) {
    return {
      keySystem,
      support: 'unsupported',
      announced: false,
      mediaKeysCreated: false,
      detail: `requestMediaKeySystemAccess refused every configuration — ${refusals.join('; ')}`,
    };
  }

  const configuration = readConfiguration(access);

  // The proof. `createMediaKeys` is where the CDM is really loaded, and where
  // a system that announced support without having one fails.
  const measurement = await measureCapability<unknown>({
    announce: () => access!.createMediaKeys(),
    // Nothing further to read: a resolved `createMediaKeys` *is* the state
    // change. The confirm step is a constant `true`, and this is the one case
    // in the codebase where that is honest rather than lazy — the value it
    // returns is the CDM instance itself.
    confirm: (keys) => keys != null,
    timeoutMs: options.timeoutMs ?? CREATE_MEDIA_KEYS_TIMEOUT_MS,
    // One attempt, no polling: the promise settles or it does not.
    pollMs: 250,
    now: options.now,
  });

  const created = measurement.verdict === 'usable';
  return {
    keySystem,
    support: created ? 'usable' : 'announced-but-unusable',
    announced: true,
    mediaKeysCreated: created,
    resolvedKeySystem: access.keySystem,
    configurationIndex,
    ...configuration,
    detail: created
      ? `requestMediaKeySystemAccess and createMediaKeys both succeeded (config ${configurationIndex})`
      : `announced by requestMediaKeySystemAccess (config ${configurationIndex}) but createMediaKeys ${measurement.detail}`,
  };
}

function readConfiguration(access: MediaKeySystemAccessLike): {
  videoRobustness?: string;
  audioRobustness?: string;
} {
  try {
    const config = access.getConfiguration?.();
    return {
      videoRobustness: config?.videoCapabilities?.[0]?.robustness,
      audioRobustness: config?.audioCapabilities?.[0]?.robustness,
    };
  } catch {
    // `getConfiguration` is spec'd not to throw, but it is a vendor
    // implementation and this is a diagnostic field, not a load-bearing one.
    return {};
  }
}

let cached: Promise<DrmCapabilityReport> | null = null;

/**
 * The full report, measured once per session.
 *
 * Cached including failures, unlike most things in this codebase: the answer
 * cannot change while the process runs, because it is a property of the webview
 * binary. Re-probing would cost several seconds of `createMediaKeys` timeouts
 * for an identical result. `resetDrmCapability()` exists for tests.
 */
export function drmCapability(options?: ProbeOptions): Promise<DrmCapabilityReport> {
  cached ??= probeDrm(options);
  return cached;
}

export function resetDrmCapability(): void {
  cached = null;
}

/** Run the probe. Prefer `drmCapability()` unless you mean to re-measure. */
export async function probeDrm(options: ProbeOptions = {}): Promise<DrmCapabilityReport> {
  const nav = options.navigator ?? (globalThis.navigator as NavigatorLike | undefined);
  const now = options.now ?? (() => Date.now());
  const keySystems = options.keySystems ?? PROBED_KEY_SYSTEMS;
  const emeAvailable = typeof nav?.requestMediaKeySystemAccess === 'function';

  const results: Record<string, DrmKeySystemResult> = {};
  // Sequential on purpose. Several CDMs instantiated at once is a real way to
  // make a webview stutter, and this can run while a video is playing.
  for (const keySystem of keySystems) {
    results[keySystem] = await probeKeySystem(keySystem, { ...options, navigator: nav });
  }

  return {
    emeAvailable,
    keySystems: results,
    anyUsable: Object.values(results).some((r) => r.support === 'usable'),
    measuredAt: now(),
    userAgent: nav?.userAgent ?? 'unknown',
  };
}

/** Was this key system proven, not merely announced? */
export function isKeySystemUsable(
  report: DrmCapabilityReport | null | undefined,
  keySystem: string,
): boolean {
  return report?.keySystems[keySystem]?.support === 'usable';
}

/**
 * Can this build play a Widevine service at all?
 *
 * The question the UI asks before offering Crunchyroll or Netflix. Named for
 * the service side rather than the key system because that is how the feature
 * is discussed, and because the honest answer to "can I watch Netflix in
 * Astral" is a property of Widevine and nothing else.
 */
export function canPlayWidevine(report: DrmCapabilityReport | null | undefined): boolean {
  return isKeySystemUsable(report, WIDEVINE);
}

/**
 * The sentence to show for a key system, as an i18n key.
 *
 * `announced-but-unusable` gets its own line because conflating it with
 * `unsupported` is how a genuine platform bug gets filed as a missing feature.
 */
export function drmSupportKey(support: CapabilityVerdict): string {
  switch (support) {
    case 'usable':
      return 'video.drm.usable';
    case 'announced-but-unusable':
      return 'video.drm.announced_only';
    case 'unsupported':
      return 'video.drm.unsupported';
  }
}

/**
 * The report as a block of text to paste into an issue.
 *
 * This exists because the report's whole purpose is to turn a guess about
 * WKWebView into a quotable fact, and a fact nobody can copy out of the app is
 * not much of one.
 */
export function formatDrmReport(report: DrmCapabilityReport): string {
  const lines = [
    `EME available: ${report.emeAvailable}`,
    `User agent: ${report.userAgent}`,
    `Measured at: ${new Date(report.measuredAt).toISOString()}`,
    '',
  ];
  for (const keySystem of Object.keys(report.keySystems)) {
    const result = report.keySystems[keySystem]!;
    lines.push(`${keySystem}: ${result.support}`);
    lines.push(`  announced: ${result.announced}  createMediaKeys: ${result.mediaKeysCreated}`);
    if (result.videoRobustness) lines.push(`  video robustness: ${result.videoRobustness}`);
    if (result.audioRobustness) lines.push(`  audio robustness: ${result.audioRobustness}`);
    lines.push(`  ${result.detail}`);
  }
  return lines.join('\n');
}
