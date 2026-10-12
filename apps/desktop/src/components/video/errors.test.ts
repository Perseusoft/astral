import { describe, expect, it } from 'vitest';
import {
  classifyHlsError,
  classifyMediaError,
  classifyPlayRejection,
  hlsDiagnostic,
  mediaErrorDiagnostic,
  playerError,
  type MiniTvErrorCode,
} from './errors';
import en from '../../i18n/en';
import es from '../../i18n/es';

/**
 * Every terminal state has a sentence, and a retry button only where a retry
 * can work.
 *
 * A player that spins forever is worse than one that says "the stream's
 * playlist could not be read": the spinner is indistinguishable from a slow
 * network, so the user waits, retries, and concludes the app is broken.
 */

const ALL_CODES: MiniTvErrorCode[] = [
  'no-mse',
  'network',
  'manifest',
  'media',
  'decode',
  'drm',
  'embed-origin',
  'provider-table',
  'bad-video-id',
  'autoplay-blocked',
  'unknown',
];

describe('the error table', () => {
  /** The whole point of the module: no code can be reached with no sentence. */
  it('has a translated sentence for every code, in both languages', () => {
    for (const code of ALL_CODES) {
      const { messageKey } = playerError(code);
      expect(en[messageKey], `en is missing ${messageKey}`).toBeTruthy();
      expect(es[messageKey], `es is missing ${messageKey}`).toBeTruthy();
    }
  });

  /**
   * `drm` and `no-mse` are properties of the build, not of the moment: no
   * number of presses adds a Widevine CDM to WKWebView. Offering the button
   * there is the dishonest version of this component.
   */
  it('refuses to offer a retry for the failures a retry cannot fix', () => {
    expect(playerError('drm').retryable).toBe(false);
    expect(playerError('no-mse').retryable).toBe(false);
    expect(playerError('decode').retryable).toBe(false);
    expect(playerError('bad-video-id').retryable).toBe(false);
  });

  it('offers a retry for the ones it can', () => {
    for (const code of ['network', 'manifest', 'media', 'embed-origin', 'provider-table'] as const) {
      expect(playerError(code).retryable, code).toBe(true);
    }
  });

  it('drops an empty detail rather than carrying a blank string', () => {
    expect(playerError('network', '   ').detail).toBeUndefined();
    expect(playerError('network', 'HTTP 403').detail).toBe('HTTP 403');
  });
});

describe('classifyHlsError', () => {
  it('maps the network family', () => {
    for (const details of [
      'manifestLoadError',
      'manifestLoadTimeOut',
      'levelLoadError',
      'fragLoadError',
      'fragLoadTimeOut',
      'keyLoadError',
      'subtitleTrackLoadError',
    ]) {
      expect(classifyHlsError({ details, fatal: true }).code, details).toBe('network');
    }
  });

  it('separates a playlist it cannot read from one it cannot reach', () => {
    expect(classifyHlsError({ details: 'manifestParsingError', fatal: true }).code).toBe('manifest');
    expect(classifyHlsError({ details: 'manifestIncompatibleCodecsError', fatal: true }).code).toBe(
      'manifest',
    );
  });

  it('maps the media family', () => {
    for (const details of [
      'bufferAppendError',
      'bufferAddCodecError',
      'fragParsingError',
      'fragDecryptError',
    ]) {
      expect(classifyHlsError({ details, fatal: true }).code, details).toBe('media');
    }
  });

  /**
   * hls.js reports some CDM failures as `otherError` with a `keySystem…`
   * detail. A DRM wall misreported as "unknown" is the exact silence this
   * module exists to prevent, so the detail prefix is checked before the type.
   */
  it('finds DRM by its detail even when the type says otherwise', () => {
    expect(classifyHlsError({ type: 'otherError', details: 'keySystemNoKeys', fatal: true }).code).toBe(
      'drm',
    );
    expect(
      classifyHlsError({ type: 'otherError', details: 'keySystemNoAccess', fatal: true }).code,
    ).toBe('drm');
    expect(classifyHlsError({ type: 'keySystemError', fatal: true }).code).toBe('drm');
  });

  /**
   * A stall is a wait, not a dead end — and hls.js marks some of them fatal.
   * Forcing them non-fatal is what makes the UI show "buffering" instead of an
   * error card over a stream that is about to recover.
   */
  it('forces a stall non-fatal whatever hls.js claimed', () => {
    for (const details of ['bufferStalledError', 'bufferSeekOverHole', 'bufferNudgeOnStall']) {
      const classified = classifyHlsError({ details, fatal: true });
      expect(classified.fatal, details).toBe(false);
    }
  });

  it('falls back to the type when the detail is unknown to us', () => {
    expect(classifyHlsError({ type: 'networkError', details: 'somethingNew', fatal: true }).code).toBe(
      'network',
    );
    expect(classifyHlsError({ type: 'mediaError', details: 'somethingNew', fatal: true }).code).toBe(
      'media',
    );
    expect(classifyHlsError({ type: 'muxError', fatal: true }).code).toBe('media');
  });

  it('is `unknown` for nothing at all, and says so in the detail', () => {
    expect(classifyHlsError(null).code).toBe('unknown');
    expect(classifyHlsError({}).code).toBe('unknown');
  });

  it('carries the fatal flag through', () => {
    expect(classifyHlsError({ details: 'fragLoadError', fatal: false }).fatal).toBe(false);
    expect(classifyHlsError({ details: 'fragLoadError', fatal: true }).fatal).toBe(true);
  });
});

describe('hlsDiagnostic', () => {
  /**
   * `manifestLoadError` with a 403 and the same error on a timeout are
   * different problems with different fixes, and the user pasting this into an
   * issue should not have to know that.
   */
  it('includes the HTTP status, which is the fact that distinguishes the cause', () => {
    expect(
      hlsDiagnostic({
        details: 'manifestLoadError',
        response: { code: 403 },
        error: { message: 'Forbidden' },
      }),
    ).toBe('manifestLoadError · HTTP 403 · Forbidden');
  });

  it('degrades to whatever it has', () => {
    expect(hlsDiagnostic({ type: 'networkError' })).toBe('networkError');
    expect(hlsDiagnostic({ details: 'fragLoadTimeOut', reason: 'timeout after 20s' })).toBe(
      'fragLoadTimeOut · timeout after 20s',
    );
    expect(hlsDiagnostic(null)).toBe('');
  });

  it('omits a zero status rather than printing `HTTP 0`', () => {
    expect(hlsDiagnostic({ details: 'fragLoadError', response: { code: 0 } })).toBe('fragLoadError');
  });
});

describe('classifyMediaError', () => {
  it('maps the spec codes', () => {
    expect(classifyMediaError({ code: 2 }).code).toBe('network');
    expect(classifyMediaError({ code: 3 }).code).toBe('decode');
    expect(classifyMediaError({ code: 4 }).code).toBe('media');
  });

  /**
   * `MEDIA_ERR_ABORTED` is what fires when we tear the element down on
   * purpose during a handoff. Marked non-fatal so a clean teardown never
   * paints an error over the video the user just popped out.
   */
  it('treats a deliberate abort as not an error the user caused', () => {
    expect(classifyMediaError({ code: 1 }).fatal).toBe(false);
  });

  it('names the code in the diagnostic, because a bare number is unsearchable', () => {
    expect(mediaErrorDiagnostic({ code: 4, message: 'format not supported' })).toBe(
      'MEDIA_ERR_SRC_NOT_SUPPORTED · format not supported',
    );
    expect(mediaErrorDiagnostic({ code: 3 })).toBe('MEDIA_ERR_DECODE');
    expect(mediaErrorDiagnostic({ code: 99 })).toBe('MediaError 99');
    expect(mediaErrorDiagnostic(null)).toBe('');
  });

  it('is `unknown` for an element that reported nothing', () => {
    expect(classifyMediaError(null).code).toBe('unknown');
  });
});

describe('classifyPlayRejection', () => {
  /**
   * `NotAllowedError` means the webview wants a gesture. It is recoverable by
   * one click, so it must not render as an error — a red box over a one-click
   * fix is a lie about the state.
   */
  it('reads the autoplay policy as a wait, not a failure', () => {
    const error = classifyPlayRejection(
      Object.assign(new Error('play() needs a gesture'), { name: 'NotAllowedError' }),
    );
    expect(error.code).toBe('autoplay-blocked');
    expect(error.fatal).toBe(false);
  });

  it('reads an unsupported source as a real error', () => {
    const error = classifyPlayRejection(
      Object.assign(new Error('no decoder'), { name: 'NotSupportedError' }),
    );
    expect(error.code).toBe('media');
    expect(error.fatal).toBe(true);
  });

  /** `AbortError` is what a teardown mid-`play()` produces. Not the user's problem. */
  it('treats an abort from our own teardown as non-fatal', () => {
    const error = classifyPlayRejection(
      Object.assign(new Error('interrupted'), { name: 'AbortError' }),
    );
    expect(error.fatal).toBe(false);
  });

  /**
   * A silently ignored `play()` rejection is why "I pressed play and nothing
   * happened" tickets exist, so even the unclassifiable case keeps its message.
   */
  it('keeps the message for a rejection it cannot place', () => {
    expect(classifyPlayRejection(new Error('something odd')).detail).toContain('something odd');
    expect(classifyPlayRejection(undefined).detail).toContain('without a reason');
  });
});
