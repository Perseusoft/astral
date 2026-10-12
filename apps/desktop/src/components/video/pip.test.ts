import { describe, expect, it, vi } from 'vitest';
import {
  describePipResult,
  detectPipMode,
  exitPip,
  isPipActive,
  pipFailureKey,
  requestPip,
  type PipDocumentLike,
  type PipVideoLike,
} from './pip';
import en from '../../i18n/en';
import es from '../../i18n/es';

/**
 * PiP, with the API treated as a liar.
 *
 * ## What was measured on this machine and what these tests stand in for
 *
 * A real WKWebView on macOS 27.0.1, with a decoded video track in a real
 * window, was measured directly (see the report accompanying this branch):
 *
 *   - `document.pictureInPictureEnabled` is **true** and
 *     `video.requestPictureInPicture` **is a function** — the standard API is
 *     present in WKWebView on macOS.
 *   - `video.webkitSupportsPresentationMode('picture-in-picture')` returns
 *     **false** even with `readyState === 4` and the video playing. WebKit's
 *     legacy query is useless in that embedding, which is exactly why the
 *     standard path is checked first here.
 *   - `requestPictureInPicture()` rejects with
 *     `NotAllowedError: The request is not triggered by a user activation.`
 *     when called without a gesture.
 *
 * What could **not** be measured is the reported WKWebView case where the API
 * accepts and no window appears — that needs a genuine user activation, which
 * a headless harness has no way to produce. So the `unconfirmed` path below is
 * driven by a fake that reproduces that behaviour exactly: a setter that
 * returns cleanly while the state stays `inline`. The logic is covered; the
 * platform behaviour it defends against is taken on report, not on
 * measurement, and this comment is the boundary.
 */

/** A clock the test drives, so nothing waits on a real timer. */
function fakeClock() {
  let now = 0;
  return {
    now: () => now,
    // Advances the clock, then defers a macrotask — see `MeasureOptions.sleep`
    // on why a microtask-resolved sleep would make the deadline win every race.
    sleep: (ms: number) => {
      now += ms;
      return new Promise<void>((resolve) => setTimeout(resolve, 0));
    },
  };
}

function standardVideo(overrides: Partial<PipVideoLike> = {}): PipVideoLike {
  return { requestPictureInPicture: () => Promise.resolve(), ...overrides };
}

describe('detectPipMode', () => {
  /** The order matters: the standard API reports failure by rejecting, which
      is honest, and WebKit's setter shrugs. */
  it('prefers the standard API when both are present', () => {
    const video = standardVideo({
      webkitSetPresentationMode: () => {},
      webkitSupportsPresentationMode: () => true,
    });
    expect(detectPipMode(video, { pictureInPictureEnabled: true })).toBe('standard');
  });

  /** Measured: this is WKWebView on macOS 27. */
  it('finds the standard API with pictureInPictureEnabled true', () => {
    expect(detectPipMode(standardVideo(), { pictureInPictureEnabled: true })).toBe('standard');
  });

  it('ignores the standard API when the document has it switched off', () => {
    expect(detectPipMode(standardVideo(), { pictureInPictureEnabled: false })).toBe('none');
  });

  it('falls back to WebKit when only that exists and it says yes', () => {
    const video: PipVideoLike = {
      webkitSetPresentationMode: () => {},
      webkitSupportsPresentationMode: () => true,
    };
    expect(detectPipMode(video, {})).toBe('webkit');
  });

  /**
   * Measured on this machine: WebKit answers false here even for a playing
   * video. Honouring that answer is the difference between a hidden control
   * and a button that cannot work.
   */
  it('is `none` when WebKit says the element does not support it', () => {
    const video: PipVideoLike = {
      webkitSetPresentationMode: () => {},
      webkitSupportsPresentationMode: () => false,
    };
    expect(detectPipMode(video, {})).toBe('none');
  });

  it('is `none` for the setter without the query, which no shipping WebKit has', () => {
    expect(detectPipMode({ webkitSetPresentationMode: () => {} }, {})).toBe('none');
  });

  it('is `none` when the query throws', () => {
    const video: PipVideoLike = {
      webkitSetPresentationMode: () => {},
      webkitSupportsPresentationMode: () => {
        throw new Error('not here');
      },
    };
    expect(detectPipMode(video, {})).toBe('none');
  });

  /** A `<video>` can opt out per element, and a control that ignores it would
      request PiP on an element the page forbade it for. */
  it('respects disablePictureInPicture', () => {
    expect(
      detectPipMode(standardVideo({ disablePictureInPicture: true }), {
        pictureInPictureEnabled: true,
      }),
    ).toBe('none');
  });

  it('is `none` for nothing at all', () => {
    expect(detectPipMode(null, null)).toBe('none');
    expect(detectPipMode({}, {})).toBe('none');
  });
});

describe('isPipActive', () => {
  /** Both reads, regardless of the detected mode: a webview can expose the
      standard entry point and reflect the result only in WebKit's property. */
  it('reads both the standard element and WebKit’s property', () => {
    const video = standardVideo();
    expect(isPipActive(video, { pictureInPictureElement: video })).toBe(true);
    expect(isPipActive({ webkitPresentationMode: 'picture-in-picture' }, {})).toBe(true);
  });

  it('is false for inline, for a different element, and for nothing', () => {
    const video = standardVideo({ webkitPresentationMode: 'inline' });
    expect(isPipActive(video, { pictureInPictureElement: {} })).toBe(false);
    expect(isPipActive(video, {})).toBe(false);
    expect(isPipActive(null, {})).toBe(false);
  });

  it('does not count fullscreen as picture-in-picture', () => {
    expect(isPipActive({ webkitPresentationMode: 'fullscreen' }, {})).toBe(false);
  });
});

describe('requestPip', () => {
  it('succeeds only once the state actually changed', async () => {
    const video = standardVideo();
    const doc: PipDocumentLike = { pictureInPictureEnabled: true };
    video.requestPictureInPicture = () => {
      doc.pictureInPictureElement = video;
      return Promise.resolve();
    };
    const result = await requestPip(video, doc, fakeClock());
    expect(result).toMatchObject({ ok: true, mode: 'standard' });
  });

  /**
   * The WKWebView liar, reproduced: the setter returns cleanly, the state
   * stays `inline`. A player that trusted the call would show the user a
   * success and no window.
   */
  it('reports `unconfirmed` when the API accepts and nothing happens', async () => {
    const video: PipVideoLike = {
      webkitSupportsPresentationMode: () => true,
      webkitSetPresentationMode: vi.fn(),
      webkitPresentationMode: 'inline',
    };
    const result = await requestPip(video, {}, { ...fakeClock(), timeoutMs: 300 });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('unconfirmed');
      expect(result.mode).toBe('webkit');
      expect(result.detail).toMatch(/the state never changed within 300ms/);
    }
    expect(video.webkitSetPresentationMode).toHaveBeenCalledWith('picture-in-picture');
  });

  /**
   * Measured on this machine: this is the real rejection WKWebView produces
   * without a gesture. It must read as `rejected`, not as a mystery.
   */
  it('reports `rejected` for the no-user-activation refusal', async () => {
    const video = standardVideo({
      requestPictureInPicture: () =>
        Promise.reject(
          Object.assign(new Error('The request is not triggered by a user activation.'), {
            name: 'NotAllowedError',
          }),
        ),
    });
    const result = await requestPip(video, { pictureInPictureEnabled: true }, fakeClock());
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('rejected');
      expect(result.detail).toMatch(/NotAllowedError/);
    }
  });

  it('reports `unsupported` without calling anything when no API exists', async () => {
    const result = await requestPip({}, {}, fakeClock());
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('unsupported');
      expect(result.mode).toBe('none');
      expect(result.detail).toMatch(/exposes no Picture-in-Picture API/);
    }
  });

  it('accepts a state that lands a few reads after the promise', async () => {
    const doc: PipDocumentLike = { pictureInPictureEnabled: true };
    const video = standardVideo();
    let reads = 0;
    video.requestPictureInPicture = () => Promise.resolve();
    Object.defineProperty(doc, 'pictureInPictureElement', {
      get: () => (++reads >= 3 ? video : undefined),
    });
    const result = await requestPip(video, doc, { ...fakeClock(), timeoutMs: 1000 });
    expect(result.ok).toBe(true);
  });
});

describe('exitPip', () => {
  it('is a no-op when already inline', async () => {
    const result = await exitPip(standardVideo(), { pictureInPictureEnabled: true }, fakeClock());
    expect(result).toMatchObject({ ok: true, detail: 'already inline' });
  });

  it('takes the standard way out when the document owns the element', async () => {
    const video = standardVideo();
    const doc: PipDocumentLike = {
      pictureInPictureEnabled: true,
      pictureInPictureElement: video,
      exitPictureInPicture: () => {
        doc.pictureInPictureElement = undefined;
        return Promise.resolve();
      },
    };
    const result = await exitPip(video, doc, fakeClock());
    expect(result.ok).toBe(true);
  });

  it('takes WebKit’s way out when that is the only one', async () => {
    const video: PipVideoLike = {
      webkitSupportsPresentationMode: () => true,
      webkitPresentationMode: 'picture-in-picture',
      webkitSetPresentationMode: (mode) => {
        video.webkitPresentationMode = mode;
      },
    };
    const result = await exitPip(video, {}, fakeClock());
    expect(result.ok).toBe(true);
    expect(video.webkitPresentationMode).toBe('inline');
  });

  /**
   * A player that thinks it is inline while the OS window is still up will
   * double-render the video, so a failed exit has to be known.
   */
  it('reports `unconfirmed` when the exit does not take', async () => {
    const video: PipVideoLike = {
      webkitSupportsPresentationMode: () => true,
      webkitPresentationMode: 'picture-in-picture',
      webkitSetPresentationMode: () => {
        /* accepted, ignored */
      },
    };
    const result = await exitPip(video, {}, { ...fakeClock(), timeoutMs: 200 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('unconfirmed');
  });
});

describe('pipFailureKey', () => {
  /**
   * `unconfirmed` gets its own sentence on purpose: "the system did not open
   * the window" is the truth, and it is the sentence that stops a user from
   * pressing the button nine more times.
   */
  it('has a distinct translated sentence for each reason', () => {
    const keys = (['unsupported', 'rejected', 'unconfirmed'] as const).map(pipFailureKey);
    expect(new Set(keys).size).toBe(3);
    for (const key of keys) {
      expect(en[key], `en is missing ${key}`).toBeTruthy();
      expect(es[key], `es is missing ${key}`).toBeTruthy();
    }
  });
});

describe('describePipResult', () => {
  it('says what was asked and what came back', () => {
    expect(describePipResult({ ok: true, mode: 'standard', detail: 'confirmed immediately' })).toBe(
      'pip entered via standard (confirmed immediately)',
    );
    expect(
      describePipResult({ ok: false, reason: 'unconfirmed', mode: 'webkit', detail: 'no change' }),
    ).toBe('pip unconfirmed via webkit (no change)');
  });
});
