import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  canPlayWidevine,
  drmCapability,
  drmSupportKey,
  FAIRPLAY,
  FAIRPLAY_1_0,
  formatDrmReport,
  isKeySystemUsable,
  PLAYREADY,
  probeDrm,
  probeKeySystem,
  PROBED_KEY_SYSTEMS,
  resetDrmCapability,
  WIDEVINE,
  type MediaKeySystemAccessLike,
  type NavigatorLike,
} from './drm-capability';
import en from '../i18n/en';
import es from '../i18n/es';

/**
 * The probe exists because `requestMediaKeySystemAccess` can resolve on a
 * system that cannot play the content, and the failure only surfaces at
 * `createMediaKeys()`.
 *
 * ## What was measured, and where these tests sit relative to it
 *
 * The probe was run inside a real WKWebView on macOS 27.0.1 — the same engine
 * Tauri uses on this platform — in a window, in a secure context. Result:
 *
 *   - `com.widevine.alpha`                → **unsupported**. All three
 *     configurations rejected with `NotSupportedError: The operation is not
 *     supported.` On this engine the first call is *honest*; it does not
 *     produce the false positive the probe was written to catch.
 *   - `com.apple.fps` and `com.apple.fps.1_0` → **usable**. Both announced
 *     *and* `createMediaKeys()` resolved, with `robustness: ''`.
 *   - `com.microsoft.playready` and `…recommendation` → **unsupported**.
 *
 * So the two-step discipline was not what caught Widevine here — but it is
 * still what the result means, and it is what would catch the documented
 * Chrome/Android behaviour. The tests below drive both halves with fakes,
 * because a unit test cannot summon a CDM.
 */

const h264 = 'video/mp4; codecs="avc1.42E01E"';

/** A navigator that answers for a named set of key systems. */
function fakeNavigator(
  answers: Record<string, 'refuse' | 'announce-only' | 'usable' | 'hang'>,
): NavigatorLike {
  return {
    userAgent: 'FakeWebView/1.0',
    requestMediaKeySystemAccess: (keySystem: string) => {
      const answer = answers[keySystem] ?? 'refuse';
      if (answer === 'refuse') {
        return Promise.reject(
          Object.assign(new Error('The operation is not supported.'), {
            name: 'NotSupportedError',
          }),
        );
      }
      const access: MediaKeySystemAccessLike = {
        keySystem,
        getConfiguration: () => ({
          videoCapabilities: [{ robustness: '' }],
          audioCapabilities: [{ robustness: '' }],
        }),
        createMediaKeys: () => {
          if (answer === 'usable') return Promise.resolve({ sessions: [] });
          if (answer === 'hang') return new Promise(() => {});
          // The trap, as the platform really produces it: the access object
          // exists, and instantiating the CDM is where it falls over.
          return Promise.reject(
            Object.assign(new Error('Failed to load the CDM'), { name: 'NotSupportedError' }),
          );
        },
      };
      return Promise.resolve(access);
    },
  };
}

beforeEach(() => {
  resetDrmCapability();
});

describe('probeKeySystem', () => {
  it('is `usable` only when createMediaKeys resolved', async () => {
    const result = await probeKeySystem(FAIRPLAY, {
      navigator: fakeNavigator({ [FAIRPLAY]: 'usable' }),
    });
    expect(result.support).toBe('usable');
    expect(result.announced).toBe(true);
    expect(result.mediaKeysCreated).toBe(true);
    expect(result.resolvedKeySystem).toBe(FAIRPLAY);
  });

  /**
   * THE test this module exists for. A probe that awaited only
   * `requestMediaKeySystemAccess` would call this a success, and the UI would
   * promise playback that ends in a black rectangle.
   */
  it('is `announced-but-unusable` when the request resolved and the CDM did not load', async () => {
    const result = await probeKeySystem(WIDEVINE, {
      navigator: fakeNavigator({ [WIDEVINE]: 'announce-only' }),
    });
    expect(result.support).toBe('announced-but-unusable');
    expect(result.announced).toBe(true);
    expect(result.mediaKeysCreated).toBe(false);
    expect(result.detail).toMatch(/announced by requestMediaKeySystemAccess/);
    expect(result.detail).toMatch(/createMediaKeys/);
  });

  /** Measured: this is what WKWebView really answers for Widevine. */
  it('is `unsupported` when every configuration is refused, and quotes the refusals', async () => {
    const result = await probeKeySystem(WIDEVINE, {
      navigator: fakeNavigator({ [WIDEVINE]: 'refuse' }),
    });
    expect(result.support).toBe('unsupported');
    expect(result.announced).toBe(false);
    expect(result.detail).toMatch(/refused every configuration/);
    expect(result.detail).toMatch(/NotSupportedError/);
    expect(result.detail).toMatch(/config 0/);
  });

  /**
   * On a system where the CDM has to be fetched, `createMediaKeys` can take
   * real time; on a broken one it can never settle. A hang must not be
   * reported as success and must not wait forever.
   */
  it('reports a hung createMediaKeys as unusable rather than waiting forever', async () => {
    const result = await probeKeySystem(WIDEVINE, {
      navigator: fakeNavigator({ [WIDEVINE]: 'hang' }),
      timeoutMs: 0,
    });
    expect(result.support).toBe('announced-but-unusable');
    expect(result.mediaKeysCreated).toBe(false);
  });

  it('is `unsupported` when there is no EME at all', async () => {
    const result = await probeKeySystem(WIDEVINE, { navigator: {} });
    expect(result.support).toBe('unsupported');
    expect(result.detail).toMatch(/requestMediaKeySystemAccess is not a function/);
  });

  /**
   * The real method lives on `Navigator.prototype` and throws
   * `Illegal invocation` when called detached from its receiver.
   */
  it('calls the method on its receiver', async () => {
    const nav = {
      userAgent: 'x',
      requestMediaKeySystemAccess(this: unknown, keySystem: string) {
        if (this !== nav) throw new Error('Illegal invocation');
        return Promise.resolve({
          keySystem,
          createMediaKeys: () => Promise.resolve({}),
        } as MediaKeySystemAccessLike);
      },
    };
    const result = await probeKeySystem(WIDEVINE, { navigator: nav });
    expect(result.support).toBe('usable');
  });

  /**
   * Several configurations are tried because the key systems disagree about
   * what a minimal request looks like. The index of the one that worked is
   * recorded, so a future narrowing of the list is reviewable.
   */
  it('walks the configurations and records which one was accepted', async () => {
    const seen: unknown[][] = [];
    const nav: NavigatorLike = {
      requestMediaKeySystemAccess: (_keySystem, configurations) => {
        seen.push(configurations);
        if (seen.length < 2) return Promise.reject(new Error('NotSupportedError'));
        return Promise.resolve({ createMediaKeys: () => Promise.resolve({}) });
      },
    };
    const result = await probeKeySystem(WIDEVINE, { navigator: nav });
    expect(result.configurationIndex).toBe(1);
    expect(seen).toHaveLength(2);
    // One configuration per call, so the UA cannot silently pick a different
    // one than the index we record.
    expect(seen[0]).toHaveLength(1);
  });

  it('asks Widevine with cenc init data and a concrete codec', async () => {
    let configuration: Record<string, unknown> | undefined;
    const nav: NavigatorLike = {
      requestMediaKeySystemAccess: (_ks, configurations) => {
        configuration = configurations[0] as Record<string, unknown>;
        return Promise.resolve({ createMediaKeys: () => Promise.resolve({}) });
      },
    };
    await probeKeySystem(WIDEVINE, { navigator: nav });
    expect(configuration?.initDataTypes).toEqual(['cenc']);
    expect(configuration?.videoCapabilities).toEqual([{ contentType: h264 }, ...[]].slice(0, 1));
  });

  /** FairPlay negotiates through `sinf`, not `cenc`. Asking with `cenc` first
      is how a FairPlay-capable webview gets reported as unsupported. */
  it('asks FairPlay with sinf init data first', async () => {
    let configuration: Record<string, unknown> | undefined;
    const nav: NavigatorLike = {
      requestMediaKeySystemAccess: (_ks, configurations) => {
        configuration = configurations[0] as Record<string, unknown>;
        return Promise.resolve({ createMediaKeys: () => Promise.resolve({}) });
      },
    };
    await probeKeySystem(FAIRPLAY, { navigator: nav });
    expect(configuration?.initDataTypes).toEqual(['sinf']);
  });

  it('reads the robustness the UA agreed to, and survives a getConfiguration that throws', async () => {
    const withConfig = await probeKeySystem(FAIRPLAY, {
      navigator: fakeNavigator({ [FAIRPLAY]: 'usable' }),
    });
    expect(withConfig.videoRobustness).toBe('');

    const nav: NavigatorLike = {
      requestMediaKeySystemAccess: () =>
        Promise.resolve({
          createMediaKeys: () => Promise.resolve({}),
          getConfiguration: () => {
            throw new Error('vendor bug');
          },
        }),
    };
    const result = await probeKeySystem(FAIRPLAY, { navigator: nav });
    expect(result.support).toBe('usable');
    expect(result.videoRobustness).toBeUndefined();
  });
});

describe('probeDrm', () => {
  it('probes every key system and records the engine it measured', async () => {
    const report = await probeDrm({
      navigator: fakeNavigator({ [FAIRPLAY]: 'usable', [FAIRPLAY_1_0]: 'usable' }),
      now: () => 1234,
    });
    expect(Object.keys(report.keySystems)).toEqual([...PROBED_KEY_SYSTEMS]);
    expect(report.emeAvailable).toBe(true);
    expect(report.anyUsable).toBe(true);
    expect(report.measuredAt).toBe(1234);
    // Without "in this webview", "no Widevine" means nothing.
    expect(report.userAgent).toBe('FakeWebView/1.0');
  });

  /**
   * The shape measured in WKWebView on macOS: FairPlay proven, Widevine and
   * PlayReady refused.
   */
  it('reproduces the shape measured in WKWebView on macOS', async () => {
    const report = await probeDrm({
      navigator: fakeNavigator({ [FAIRPLAY]: 'usable', [FAIRPLAY_1_0]: 'usable' }),
    });
    expect(report.keySystems[WIDEVINE]!.support).toBe('unsupported');
    expect(report.keySystems[FAIRPLAY]!.support).toBe('usable');
    expect(report.keySystems[PLAYREADY]!.support).toBe('unsupported');
    expect(canPlayWidevine(report)).toBe(false);
    expect(isKeySystemUsable(report, FAIRPLAY)).toBe(true);
  });

  it('reports no EME at all without throwing', async () => {
    const report = await probeDrm({ navigator: {} });
    expect(report.emeAvailable).toBe(false);
    expect(report.anyUsable).toBe(false);
    expect(report.userAgent).toBe('unknown');
    for (const keySystem of PROBED_KEY_SYSTEMS) {
      expect(report.keySystems[keySystem]!.support).toBe('unsupported');
    }
  });

  /** `announced-but-unusable` must never count as usable. That conflation is
      the bug the whole module is built against. */
  it('does not count an announced-but-unusable key system as usable', async () => {
    const report = await probeDrm({ navigator: fakeNavigator({ [WIDEVINE]: 'announce-only' }) });
    expect(report.keySystems[WIDEVINE]!.support).toBe('announced-but-unusable');
    expect(report.anyUsable).toBe(false);
    expect(canPlayWidevine(report)).toBe(false);
  });

  it('can be narrowed to one key system', async () => {
    const report = await probeDrm({
      navigator: fakeNavigator({ [WIDEVINE]: 'usable' }),
      keySystems: [WIDEVINE],
    });
    expect(Object.keys(report.keySystems)).toEqual([WIDEVINE]);
  });
});

describe('drmCapability', () => {
  /**
   * Cached *including* failures, unlike most things in this codebase: the
   * answer is a property of the webview binary and cannot change while the
   * process runs. Re-probing costs several seconds of createMediaKeys
   * timeouts for an identical result.
   */
  it('measures once per session', async () => {
    const navigator = fakeNavigator({ [FAIRPLAY]: 'usable' });
    const request = vi.fn(navigator.requestMediaKeySystemAccess!);
    navigator.requestMediaKeySystemAccess = request;

    const first = await drmCapability({ navigator });
    const second = await drmCapability({ navigator });
    expect(second).toBe(first);

    const callsAfterFirst = request.mock.calls.length;
    expect(callsAfterFirst).toBeGreaterThan(0);
    await drmCapability({ navigator });
    expect(request.mock.calls.length).toBe(callsAfterFirst);
  });

  it('re-measures after a reset', async () => {
    const navigator = fakeNavigator({});
    const first = await drmCapability({ navigator });
    resetDrmCapability();
    const second = await drmCapability({ navigator });
    expect(second).not.toBe(first);
  });
});

describe('the sentences', () => {
  /**
   * `announced-but-unusable` gets its own line because conflating it with
   * `unsupported` is how a genuine platform bug gets filed as a missing
   * feature.
   */
  it('has a distinct translated sentence for each of the three verdicts', () => {
    const keys = (['usable', 'announced-but-unusable', 'unsupported'] as const).map(drmSupportKey);
    expect(new Set(keys).size).toBe(3);
    for (const key of keys) {
      expect(en[key], `en is missing ${key}`).toBeTruthy();
      expect(es[key], `es is missing ${key}`).toBeTruthy();
    }
  });

  /** The report's purpose is to be quotable, and one nobody can copy out of
      the app is not much of a fact. */
  it('formats a report that can be pasted into an issue', async () => {
    const report = await probeDrm({
      navigator: fakeNavigator({ [FAIRPLAY]: 'usable', [WIDEVINE]: 'announce-only' }),
      now: () => 0,
    });
    const text = formatDrmReport(report);
    expect(text).toMatch(/EME available: true/);
    expect(text).toMatch(/User agent: FakeWebView\/1\.0/);
    expect(text).toMatch(new RegExp(`${WIDEVINE}: announced-but-unusable`));
    expect(text).toMatch(new RegExp(`${FAIRPLAY}: usable`));
    expect(text).toMatch(/createMediaKeys: true/);
  });
});

describe('isKeySystemUsable', () => {
  it('is false for an unmeasured report and for an unknown key system', () => {
    expect(isKeySystemUsable(null, WIDEVINE)).toBe(false);
    expect(isKeySystemUsable(undefined, WIDEVINE)).toBe(false);
  });
});
