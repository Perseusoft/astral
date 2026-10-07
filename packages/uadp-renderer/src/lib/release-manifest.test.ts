import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ReleaseManifestError,
  clearReleaseManifestCache,
  displayVersion,
  fetchReleaseManifest,
  installerUrl,
  setReleaseManifestFetcher,
} from './release-manifest';

/**
 * `uadp:download` objects carry no version and no URL on purpose. Everything a
 * download row can say about a release has to come through here, so this is
 * where "a stale version is impossible" is either true or not.
 */

const MANIFEST_URL = 'https://downloads.perseusoft.tech/astral-releases/latest.json';

const validManifest = {
  version: '0.4.2',
  date: '2026-09-20T10:00:00Z',
  base_url: 'https://downloads.perseusoft.tech/astral-releases/v0.4.2',
  assets: {
    macos_arm: 'Astral_0.4.2_aarch64.dmg',
    windows: 'Astral_0.4.2_x64_en-US.msi',
  },
};

function mockFetch(impl: (url: string) => unknown): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => impl(url)),
  );
}

function jsonResponse(body: unknown, ok = true, status = 200): unknown {
  return { ok, status, json: async () => body };
}

afterEach(() => {
  clearReleaseManifestCache();
  setReleaseManifestFetcher(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('fetchReleaseManifest', () => {
  it('reads version, date and base_url from the manifest', async () => {
    mockFetch(() => jsonResponse(validManifest));
    const manifest = await fetchReleaseManifest(MANIFEST_URL);
    expect(manifest.version).toBe('0.4.2');
    expect(manifest.date).toBe('2026-09-20T10:00:00Z');
    expect(manifest.base_url).toBe(validManifest.base_url);
  });

  it('fetches once for every row that names the same manifest', async () => {
    const spy = vi.fn(async () => jsonResponse(validManifest));
    vi.stubGlobal('fetch', spy);
    await Promise.all([
      fetchReleaseManifest(MANIFEST_URL),
      fetchReleaseManifest(MANIFEST_URL),
      fetchReleaseManifest(MANIFEST_URL),
    ]);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('refetches when a retry forces it', async () => {
    const spy = vi.fn(async () => jsonResponse(validManifest));
    vi.stubGlobal('fetch', spy);
    await fetchReleaseManifest(MANIFEST_URL);
    await fetchReleaseManifest(MANIFEST_URL, { force: true });
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('reports an HTTP failure by reason', async () => {
    mockFetch(() => jsonResponse({}, false, 503));
    await expect(fetchReleaseManifest(MANIFEST_URL)).rejects.toMatchObject({ reason: 'http' });
  });

  it('reports an unreachable host by reason', async () => {
    mockFetch(() => {
      throw new Error('getaddrinfo ENOTFOUND');
    });
    await expect(fetchReleaseManifest(MANIFEST_URL)).rejects.toMatchObject({ reason: 'network' });
  });

  it('refuses a manifest with no version rather than inventing one', async () => {
    mockFetch(() => jsonResponse({ base_url: 'https://x', assets: {} }));
    const err = await fetchReleaseManifest(MANIFEST_URL).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ReleaseManifestError);
    expect((err as ReleaseManifestError).reason).toBe('malformed');
  });

  it('refuses a manifest with no base_url', async () => {
    mockFetch(() => jsonResponse({ version: '1.0.0', assets: {} }));
    await expect(fetchReleaseManifest(MANIFEST_URL)).rejects.toMatchObject({ reason: 'malformed' });
  });

  it('does not cache a failure, so a retry can succeed', async () => {
    let attempt = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        attempt += 1;
        if (attempt === 1) throw new Error('offline');
        return jsonResponse(validManifest);
      }),
    );
    await expect(fetchReleaseManifest(MANIFEST_URL)).rejects.toBeInstanceOf(ReleaseManifestError);
    await expect(fetchReleaseManifest(MANIFEST_URL)).resolves.toMatchObject({ version: '0.4.2' });
  });
});

describe('host fetcher', () => {
  it('reads through the host client instead of fetch when one is registered', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    setReleaseManifestFetcher(async () => validManifest);
    await expect(fetchReleaseManifest(MANIFEST_URL)).resolves.toMatchObject({ version: '0.4.2' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('classifies an HTTP failure reported by the host client', async () => {
    setReleaseManifestFetcher(async () => {
      throw new Error('HTTP 404 Not Found');
    });
    await expect(fetchReleaseManifest(MANIFEST_URL)).rejects.toMatchObject({ reason: 'http' });
  });

  it('classifies a body the host client could not parse', async () => {
    setReleaseManifestFetcher(async () => {
      throw new SyntaxError('Unexpected token < in JSON at position 0');
    });
    await expect(fetchReleaseManifest(MANIFEST_URL)).rejects.toMatchObject({ reason: 'malformed' });
  });

  it('treats anything else from the host client as unreachable', async () => {
    setReleaseManifestFetcher(async () => {
      throw new Error('Fetch failed: connection reset');
    });
    await expect(fetchReleaseManifest(MANIFEST_URL)).rejects.toMatchObject({ reason: 'network' });
  });
});

describe('displayVersion', () => {
  it('leaves a version that already carries its v prefix alone', () => {
    // This is what the live manifest publishes today.
    expect(displayVersion('v0.1.1')).toBe('v0.1.1');
  });

  it('adds the prefix when the manifest omits it', () => {
    expect(displayVersion('0.4.2')).toBe('v0.4.2');
  });

  it('shows nothing for an empty version', () => {
    expect(displayVersion('   ')).toBe('');
  });
});

describe('installerUrl', () => {
  it('joins base_url and the asset named by asset_key', async () => {
    mockFetch(() => jsonResponse(validManifest));
    const manifest = await fetchReleaseManifest(MANIFEST_URL);
    expect(installerUrl(manifest, 'macos_arm')).toBe(
      'https://downloads.perseusoft.tech/astral-releases/v0.4.2/Astral_0.4.2_aarch64.dmg',
    );
  });

  it('does not double the slash when base_url ends with one', async () => {
    mockFetch(() => jsonResponse({ ...validManifest, base_url: 'https://dl.example.com/v1/' }));
    const manifest = await fetchReleaseManifest(MANIFEST_URL);
    expect(installerUrl(manifest, 'windows')).toBe(
      'https://dl.example.com/v1/Astral_0.4.2_x64_en-US.msi',
    );
  });

  it('returns null for a platform the release skipped', async () => {
    mockFetch(() => jsonResponse(validManifest));
    const manifest = await fetchReleaseManifest(MANIFEST_URL);
    expect(installerUrl(manifest, 'linux_deb')).toBeNull();
  });
});

/**
 * One manifest, two consumers.
 *
 * `latest.json` answers two different questions from one document: the download
 * page asks "which installer do I link to", the Tauri updater asks "which
 * archive do I fetch and what signature covers it". The alternative was a second
 * file for the updater, which was rejected because two files describing one
 * release can disagree about it in silence.
 *
 * That only works if neither reader trips over the other's keys. The updater's
 * side is asserted in Rust against the plugin's own deserializer
 * (`apps/desktop/src-tauri/tests/release_manifest.rs`). This is the download
 * page's side, and both read the *same* file —
 * `.github/release-manifest.example.json`, which is the shape the release
 * workflow builds.
 */
describe('the shared release manifest', () => {
  const fixtureUrl = new URL('../../../../.github/release-manifest.example.json', import.meta.url);
  const fixture = JSON.parse(readFileSync(fixtureUrl, 'utf8')) as Record<string, unknown>;

  it('carries the updater keys the download page must ignore', () => {
    // Guards the fixture itself: without these this is not testing the shared
    // document, it is testing the old one.
    expect(fixture.platforms).toBeTypeOf('object');
    expect(fixture.pub_date).toBeTypeOf('string');
  });

  it('still resolves an installer URL with a platforms block present', async () => {
    mockFetch(() => jsonResponse(fixture));
    const manifest = await fetchReleaseManifest(MANIFEST_URL);

    expect(manifest.version).toBe('v0.9.9');
    expect(installerUrl(manifest, 'macos_arm')).toBe(
      'https://downloads.perseusoft.tech/astral-releases/v0.9.9/Astral_v0.9.9_aarch64.dmg',
    );
    expect(installerUrl(manifest, 'linux_deb')).toBe(
      'https://downloads.perseusoft.tech/astral-releases/v0.9.9/Astral_v0.9.9_linux.deb',
    );
  });

  it('does not mistake a platforms entry for a downloadable asset', async () => {
    mockFetch(() => jsonResponse(fixture));
    const manifest = await fetchReleaseManifest(MANIFEST_URL);

    // `assets` is the download page's namespace and `platforms` is the
    // updater's. A `.app.tar.gz` is not something to put behind a download
    // button, and nothing here should let it leak into one.
    expect(Object.keys(manifest.assets).sort()).toEqual([
      'linux_appimage',
      'linux_deb',
      'macos_arm',
      'macos_intel',
      'windows',
    ]);
    expect(installerUrl(manifest, 'darwin-aarch64')).toBeNull();
  });

  it('reads the date the download page names, not the one the updater names', async () => {
    mockFetch(() => jsonResponse(fixture));
    const manifest = await fetchReleaseManifest(MANIFEST_URL);
    expect(manifest.date).toBe(fixture.date);
    expect(fixture.date).toBe(fixture.pub_date);
  });
});
