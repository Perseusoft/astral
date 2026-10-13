/**
 * The catalog is read from Rust, so this file is about the two ways that hurts.
 *
 * **One: the shape changes.** `uadp_services` is being written by another agent
 * as this lands, so every field here is expected rather than observed. When the
 * two sides disagree the cost must be one readable sentence naming the
 * mismatch, not `undefined is not an object` three components away. These tests
 * assert the *content* of the error messages for that reason — they are the
 * feature, not decoration, and a refactor that keeps the throw but loses the
 * sentence has broken the thing being tested.
 *
 * **Two: `reached` and an empty list get confused.** `mind.rs:817-830` records
 * what that cost the first time: an outage and a greeting shared one
 * representation, so a user whose network had eaten every manifest probe got a
 * cheerful "I can help you find news…" instead of being told Astral had
 * reached nothing. The three-way split here is what stops this menu from
 * re-committing it, and `connectors.test.ts` carries it through to three
 * different sentences.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

import {
  CATALOG_COMMAND,
  ConnectorCatalogError,
  LEGACY_CATALOG_COMMAND,
  connectorCatalog,
  looksLikeMissingCommand,
  parseCatalog,
  parseDiscoveredAt,
  parseEndpoint,
  parseService,
  resetConnectorCatalog,
} from './connector-catalog';

/** The documented contract, as a payload. */
const SERVICE = {
  id: 'stream',
  name: 'Astral Stream',
  baseUrl: 'https://stream.example.com',
  category: 'uadp:media',
  publisher: null,
  source: 'cosmos',
  needsAuth: false,
  authKind: null,
  endpoints: [
    {
      path: '/videos',
      method: 'GET',
      description: 'Recent videos',
      supportsSearch: true,
      authRequired: false,
    },
  ],
};

beforeEach(() => {
  invoke.mockReset();
  resetConnectorCatalog();
});

afterEach(() => {
  resetConnectorCatalog();
});

/* ────────────────────────────────────────────────────────────────────
 * The happy path, in both spellings
 * ──────────────────────────────────────────────────────────────────── */

describe('parsing the documented contract', () => {
  it('reads a service, its endpoints and the wrapper', () => {
    const catalog = parseCatalog({
      services: [SERVICE],
      discoveredAt: 1_760_000_000_000,
      reached: true,
    });
    expect(catalog.services).toHaveLength(1);
    const [service] = catalog.services;
    expect(service.id).toBe('stream');
    expect(service.name).toBe('Astral Stream');
    expect(service.source).toBe('cosmos');
    expect(service.needsAuth).toBe(false);
    expect(service.endpoints[0]?.supportsSearch).toBe(true);
    expect(service.endpointCount).toBe(1);
    expect(catalog.reached).toBe(true);
    expect(catalog.discoveredAt).toBe(1_760_000_000_000);
  });

  /**
   * Every other Tauri payload in this repo is snake_case (`requires_api_key`,
   * `base_url`), while the contract for this one is written camelCase. Reading
   * both is four `??`s and it means the merge can land either way round
   * without this menu going blank.
   */
  it('reads snake_case as well, because the rest of the IPC surface is', () => {
    const catalog = parseCatalog({
      services: [
        {
          id: 'market',
          name: 'Market',
          base_url: 'https://market.example.com',
          needs_auth: true,
          auth_kind: 'passkey',
          endpoints: [
            { path: '/items', supports_search: true, auth_required: true },
          ],
        },
      ],
      discovered_at: 1_760_000_000_000,
      reached: false,
    });
    const [service] = catalog.services;
    expect(service.baseUrl).toBe('https://market.example.com');
    expect(service.needsAuth).toBe(true);
    expect(service.authKind).toBe('passkey');
    expect(service.endpoints[0]?.authRequired).toBe(true);
    expect(service.endpoints[0]?.method).toBe('GET'); // defaulted, not invented
    expect(catalog.reached).toBe(false);
  });

  /**
   * A bare array is the likeliest state of the world while the Rust side is
   * mid-merge: the services arrive, the wrapper has not been written yet. It is
   * accepted because the field that matters is then *absent* rather than
   * wrong — and absent has an honest rendering.
   */
  it('accepts a bare array and reports that nobody mentioned reach', () => {
    const catalog = parseCatalog([SERVICE]);
    expect(catalog.services).toHaveLength(1);
    expect(catalog.reached).toBeNull();
    expect(catalog.discoveredAt).toBeNull();
  });
});

/* ────────────────────────────────────────────────────────────────────
 * `reached` — three states, never two
 * ──────────────────────────────────────────────────────────────────── */

describe('`reached` keeps three states apart', () => {
  it('true with an empty list means there is genuinely nothing', () => {
    expect(parseCatalog({ services: [], reached: true }).reached).toBe(true);
  });

  it('false with an empty list means Astral reached nothing', () => {
    expect(parseCatalog({ services: [], reached: false }).reached).toBe(false);
  });

  /**
   * The state that did not exist in the contract and had to.
   *
   * `maybeBoolean` returns `null` rather than defaulting to `false`, and this
   * is the test that stops someone "simplifying" it: a `?? false` here would
   * make every legacy-command read claim Astral reached nothing, which is a
   * network outage reported to a user whose network is fine.
   */
  it('absent is null — not false, which would be a different accusation', () => {
    const catalog = parseCatalog({ services: [] });
    expect(catalog.reached).toBeNull();
    expect(catalog.reached).not.toBe(false);
  });

  it('a non-boolean `reached` is treated as nobody having said', () => {
    expect(parseCatalog({ services: [], reached: 'yes' }).reached).toBeNull();
  });
});

/* ────────────────────────────────────────────────────────────────────
 * Loud, specifically
 * ──────────────────────────────────────────────────────────────────── */

describe('a shape disagreement is named', () => {
  it('names the command and the expected shape when the payload is not a catalog', () => {
    expect(() => parseCatalog(42)).toThrow(ConnectorCatalogError);
    expect(() => parseCatalog(42)).toThrow(/uadp_services. returned a number/);
    expect(() => parseCatalog(null)).toThrow(/returned null/);
  });

  it('names `services` when the wrapper is there and that field is not', () => {
    expect(() => parseCatalog({ discoveredAt: 1, reached: true })).toThrow(
      /whose .services. is undefined/,
    );
    expect(() => parseCatalog({ services: 'stream' })).toThrow(
      /whose .services. is a string/,
    );
  });

  /**
   * The `slug` case from `embed-providers.ts`, transposed. `id` is the identity
   * — the de-duplication key and the word the agent is asked about — so a row
   * without one is unusable and gets named, with the keys that *did* arrive
   * listed, because that is the one fact that locates the mismatch.
   */
  it('names the entry index and lists the keys that did arrive when `id` is missing', () => {
    let message = '';
    try {
      parseCatalog({ services: [{ name: 'Nameless', base_url: 'https://x.example' }] });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/entry 0 has no .id./);
    expect(message).toMatch(/found keys: name, base_url/);
  });

  it('names the type when an entry is not an object at all', () => {
    expect(() => parseCatalog({ services: ['stream'] })).toThrow(
      /entry 0 is a string, not an object/,
    );
    expect(() => parseCatalog({ services: [null] })).toThrow(/entry 0 is null/);
  });

  it('refuses a duplicated id and says why it matters', () => {
    expect(() =>
      parseCatalog({ services: [{ id: 'stream' }, { id: 'stream' }] }),
    ).toThrow(/lists .stream. twice — the id is the routing key/);
  });
});

/* ────────────────────────────────────────────────────────────────────
 * Tolerance, where tolerance is right
 * ──────────────────────────────────────────────────────────────────── */

describe('a field surprise costs that field, not the catalog', () => {
  it('falls back to the id for a name, rather than dropping the service', () => {
    const [service] = parseCatalog({ services: [{ id: 'herald' }] }).services;
    expect(service.name).toBe('herald');
    expect(service.baseUrl).toBe('');
    expect(service.category).toBeNull();
  });

  it('calls an unrecognised `source` unknown rather than guessing cosmos', () => {
    const [service] = parseCatalog({ services: [{ id: 'x', source: 'mirror' }] }).services;
    expect(service.source).toBe('unknown');
  });

  it('drops an endpoint with no path and keeps the rest', () => {
    const [service] = parseCatalog({
      services: [{ id: 'x', endpoints: [{ method: 'GET' }, { path: '/ok' }] }],
    }).services;
    expect(service.endpoints).toHaveLength(1);
    expect(service.endpoints[0]?.path).toBe('/ok');
    expect(parseEndpoint({ method: 'GET' })).toBeNull();
  });

  /**
   * The legacy command sends `endpoints` as a **count**. "6 endpoints, none of
   * which I can show you" is a fact; an empty array rendered as "no endpoints"
   * is a lie, which is why the two are separate fields.
   */
  it('reads a numeric `endpoints` as the count it is', () => {
    const service = parseService({ id: 'stream', endpoints: 6 }, 0);
    expect(service.endpoints).toEqual([]);
    expect(service.endpointCount).toBe(6);
  });

  it('promotes a seconds timestamp so it does not render as 1970', () => {
    expect(parseDiscoveredAt(1_760_000_000)).toBe(1_760_000_000_000);
    expect(parseDiscoveredAt(1_760_000_000_000)).toBe(1_760_000_000_000);
    expect(parseDiscoveredAt(0)).toBeNull();
    expect(parseDiscoveredAt('nope')).toBeNull();
  });
});

/* ────────────────────────────────────────────────────────────────────
 * The two commands
 * ──────────────────────────────────────────────────────────────────── */

describe('which command answers', () => {
  it('prefers the new command and records that it answered', async () => {
    invoke.mockResolvedValueOnce({ services: [SERVICE], reached: true });
    const catalog = await connectorCatalog();
    expect(invoke).toHaveBeenCalledWith(CATALOG_COMMAND);
    expect(catalog.origin).toBe(CATALOG_COMMAND);
  });

  /**
   * A command Tauri has never heard of is a merge still in flight, and the
   * older command knows the services. Falling back keeps the menu useful on
   * today's binary.
   */
  it('falls back to the legacy command when the new one is not registered', async () => {
    invoke.mockImplementation((name: string) => {
      if (name === CATALOG_COMMAND) {
        return Promise.reject('Command uadp_services not found');
      }
      return Promise.resolve([{ id: 'stream', name: 'Stream', endpoints: 4, demo_only: true }]);
    });
    const catalog = await connectorCatalog();
    expect(catalog.origin).toBe(LEGACY_CATALOG_COMMAND);
    expect(catalog.services[0]?.endpointCount).toBe(4);
    expect(catalog.services[0]?.demoOnly).toBe(true);
    // The legacy payload cannot say either of these, and says so.
    expect(catalog.reached).toBeNull();
    expect(catalog.services[0]?.needsAuth).toBeNull();
  });

  /**
   * The most important line in this file.
   *
   * A command that *answered* with the wrong shape must not be quietly traded
   * for the legacy path: that would hide the contract break behind a
   * working-looking menu, which is the whole failure this module was written to
   * prevent. The shape complaint wins.
   */
  it('does NOT fall back when the new command answered with a bad shape', async () => {
    invoke.mockImplementation((name: string) => {
      if (name === CATALOG_COMMAND) return Promise.resolve({ services: 'nope' });
      return Promise.resolve([SERVICE]);
    });
    await expect(connectorCatalog()).rejects.toThrow(/whose .services. is a string/);
    expect(invoke).not.toHaveBeenCalledWith(LEGACY_CATALOG_COMMAND);
  });

  it('wraps a real failure of the new command instead of hunting for the old one', async () => {
    invoke.mockRejectedValueOnce('the registry lock was poisoned');
    await expect(connectorCatalog()).rejects.toThrow(
      /could not read the UADP catalog from .uadp_services.: the registry lock was poisoned/,
    );
    expect(invoke).not.toHaveBeenCalledWith(LEGACY_CATALOG_COMMAND);
  });

  it('names both commands when neither can be called', async () => {
    invoke.mockRejectedValue('Command not found');
    await expect(connectorCatalog()).rejects.toThrow(
      /neither .uadp_services. nor .uadp_list_services. could be called/,
    );
  });

  /**
   * A failure is never cached: the command can be missing because the Rust side
   * has not finished merging, and the next open of the menu is the cheapest
   * possible retry.
   */
  it('does not cache a failure', async () => {
    // Exactly one rejection is queued: a non-missing-command failure throws
    // without trying the legacy path, so a second queued rejection would be
    // consumed by the *retry* below and prove nothing.
    invoke.mockRejectedValueOnce('boom');
    await expect(connectorCatalog()).rejects.toThrow();
    invoke.mockResolvedValueOnce({ services: [SERVICE], reached: true });
    await expect(connectorCatalog()).resolves.toMatchObject({ reached: true });
    // Two calls, not one: the failed promise was dropped rather than cached.
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('distinguishes a missing command from a command that failed', () => {
    expect(looksLikeMissingCommand('Command uadp_services not found')).toBe(true);
    expect(looksLikeMissingCommand('not allowed on this platform')).toBe(true);
    expect(looksLikeMissingCommand('the service returned 503')).toBe(false);
    expect(looksLikeMissingCommand('timed out after 30s')).toBe(false);
  });
});
