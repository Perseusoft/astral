/**
 * The UADP service catalog, read from Rust. Never written down here.
 *
 * ## Why this file holds no list of services
 *
 * Which UADP services exist is decided by discovery: `AstralMind` probes
 * `/.well-known/uadp.json` on the Cosmos origins and on whatever the user
 * registered, parses each manifest, and keeps the result in its registry. That
 * set changes while the process runs — a probe succeeds, a domain is
 * registered, a service changes what it declares. A TypeScript copy would be a
 * second source of truth for a *live* fact, and the failure mode is the worst
 * kind: a menu that lists a service Astral cannot reach, or omits one it can,
 * with nothing on screen to say which.
 *
 * So the catalog is fetched as data and this module's only job is to make that
 * fetch loud when it goes wrong. This is `components/video/embed-providers.ts`
 * applied to a second Rust-owned table, for the reasons its header gives.
 *
 * ## Loud, specifically
 *
 * A Rust agent is adding `uadp_services` in parallel with this being written,
 * which means the command name and the payload shape are both *expected* rather
 * than observed. Everything here therefore fails with a sentence that names the
 * mismatch — "the catalog's entry 3 has no `id`", not `undefined is not an
 * object`. A shape change should cost one readable line in the menu and one
 * grep.
 *
 * ## The two commands
 *
 * `uadp_services` is the contract above. `uadp_list_services` is what exists
 * today: a bare array, no wrapper, no `reached`, no `discovered_at`, no auth
 * fields, and `endpoints` as a **count** rather than a list. The older one is
 * read only when the newer one is *absent* — never when it is present and
 * disagrees, because that is the contract break this module exists to shout
 * about, and quietly falling back would hide it behind a working-looking menu.
 *
 * What the older command cannot answer is reported as not answered rather than
 * guessed. That is the whole subject of the next section.
 *
 * ## `reached` is not decoration
 *
 * `mind.rs:817-830` documents a bug this project already paid for: an empty
 * catalog and a greeting shared one representation, so a user whose network had
 * eaten every manifest probe got a cheerful chat reply instead of being told
 * Astral had reached nothing. `TurnRoute::NothingReachable` exists because of
 * it.
 *
 * The same two facts arrive here and must not merge again:
 *
 *  • `reached: true, services: []` — Astral talked to the network and there is
 *    genuinely nothing registered. "You have no connectors."
 *  • `reached: false, services: []` — Astral reached nothing. "I could not
 *    reach any." The opposite fact, and not the user's fault.
 *
 * And a third, which is new and belongs to this module rather than to Rust:
 *
 *  • `reached: null` — nobody said. The older command does not carry the field,
 *    so with an empty list the honest sentence is "I cannot tell", and
 *    inventing either of the two above would be re-committing the original bug
 *    with a different default. `reached` is consequently `boolean | null` here
 *    even though the contract types it `boolean`, and the renderer has three
 *    branches. `connector-catalog.test.ts` pins all three.
 */

import { invoke } from '@tauri-apps/api/core';

/** The command expected to return the catalog. A guess at the time of writing. */
export const CATALOG_COMMAND = 'uadp_services';

/**
 * The command that exists today, and all it can say.
 *
 * `agent_runtime/commands.rs` → `AstralMind::list_services`, which emits
 * `{ id, name, base_url, category, source, endpoints: <count>, keywords,
 * demo_only }`. Read only when `CATALOG_COMMAND` is missing.
 */
export const LEGACY_CATALOG_COMMAND = 'uadp_list_services';

/** One action a service publishes. */
export interface ConnectorEndpoint {
  path: string;
  /** Upper-cased. `GET` when the service did not say. */
  method: string;
  description: string | null;
  supportsSearch: boolean;
  authRequired: boolean;
}

/** One UADP service, as Rust describes it. */
export interface ConnectorService {
  id: string;
  /** Display name. Not translated — it is the publisher's own. */
  name: string;
  baseUrl: string;
  category: string | null;
  /**
   * The manifest's publisher block, verbatim and unparsed.
   *
   * Typed `unknown` in the contract and kept that way: this menu shows a name
   * and a state, and nothing it draws depends on the publisher's shape. The
   * module that *does* parse publishers is `lib/service-map.ts`, and growing a
   * second parser here would be the duplication this file's header is about.
   */
  publisher: unknown | null;
  /** `'unknown'` when the backend sent a word that is neither of the two. */
  source: 'cosmos' | 'external' | 'unknown';
  /**
   * Whether the user must sign in before this service answers for them.
   *
   * `null` means **nobody said** — which is the only answer the legacy command
   * can give, and it must stay distinguishable from `false`. A row that renders
   * `null` as "ready" is a row claiming a readiness it has not checked.
   */
  needsAuth: boolean | null;
  /**
   * How to sign in: `passkey`, `oauth2`, `api_key`, … as the manifest spells it.
   *
   * Carried as the service's own string rather than mapped to an enum here,
   * because the menu's job is to send the user where this says and a flow
   * Astral does not implement must be *named* rather than silently bucketed
   * into one it does. See `authAffordance` in `lib/connectors.ts`.
   */
  authKind: string | null;
  endpoints: ConnectorEndpoint[];
  /**
   * How many endpoints the service has, even when they did not arrive singly.
   *
   * Separate from `endpoints.length` because the legacy command sends the count
   * and nothing else, and "6 endpoints, none of which I can show you" is a
   * fact, whereas an empty array rendered as "no endpoints" is a lie.
   */
  endpointCount: number;
  /**
   * Legacy `demo_only`: whether Demo Mode must be on for this to be routed to.
   *
   * `null` when the payload did not carry it. Kept because it is the one thing
   * the older command knows that the new contract does not mention, and a menu
   * that calls a demonstration service "ready" has mis-stated what the user
   * will get.
   */
  demoOnly: boolean | null;
}

export interface ConnectorCatalog {
  services: ConnectorService[];
  /** Epoch ms of the last discovery round, or `null` if none / not reported. */
  discoveredAt: number | null;
  /** See the module note. `null` means nobody said. */
  reached: boolean | null;
  /** Which command answered. The menu says so when it is the older one. */
  origin: typeof CATALOG_COMMAND | typeof LEGACY_CATALOG_COMMAND;
}

/** Thrown when the catalog cannot be trusted. Carries a sentence for the menu. */
export class ConnectorCatalogError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConnectorCatalogError';
  }
}

/* ────────────────────────────────────────────────────────────────────
 * Field readers
 * ──────────────────────────────────────────────────────────────────── */

/**
 * The first candidate key holding a non-empty string.
 *
 * Exists because the Rust field names are not settled — the contract is written
 * camelCase while every other Tauri payload in this repo is snake_case
 * (`ModelInfo.requires_api_key`, `list_services`' own `base_url`). Reading both
 * costs four `??`s and survives either side of a `rename_all` attribute.
 */
function firstString(...candidates: unknown[]): string | undefined {
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
  }
  return undefined;
}

/**
 * A boolean, or `null` when none of the candidates is one.
 *
 * `null` rather than `false` on purpose, and it is the most important three
 * lines in the file: `needsAuth` and `reached` both pass through here, and for
 * both of them "nobody said" is a different fact from "no". Defaulting either
 * to `false` is how the empty-catalog bug in `mind.rs` happened.
 */
function maybeBoolean(...candidates: unknown[]): boolean | null {
  for (const candidate of candidates) {
    if (typeof candidate === 'boolean') return candidate;
  }
  return null;
}

/** A finite non-negative integer, or `null`. */
function maybeCount(...candidates: unknown[]): number | null {
  for (const candidate of candidates) {
    const n = typeof candidate === 'string' ? Number(candidate) : candidate;
    if (typeof n === 'number' && Number.isFinite(n) && n >= 0) return Math.round(n);
  }
  return null;
}

/**
 * An epoch-millisecond timestamp, or `null`.
 *
 * Seconds are promoted to milliseconds: Rust's `SystemTime` serialises either
 * way depending on how it is written, and a timestamp read as 1970 renders as
 * "discovered 56 years ago", which looks like a bug in the clock rather than in
 * the unit. The threshold is the year 2001 in seconds — anything smaller is not
 * a plausible millisecond timestamp for a running app.
 */
export function parseDiscoveredAt(value: unknown): number | null {
  const n = maybeCount(value);
  if (n === null || n === 0) return null;
  return n < 1_000_000_000_000 ? n * 1000 : n;
}

function describeShape(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (Array.isArray(value)) return 'an array';
  return `a ${typeof value}`;
}

/* ────────────────────────────────────────────────────────────────────
 * Parsing
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Parse one endpoint row. Tolerant: a malformed one costs itself, not the service.
 *
 * Returns `null` for an entry with no `path`, because the path is the only part
 * that identifies it and an endpoint row reading "GET (unnamed)" tells the user
 * nothing they can act on.
 */
export function parseEndpoint(raw: unknown): ConnectorEndpoint | null {
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Record<string, unknown>;
  const path = firstString(row.path, row.endpoint, row.route);
  if (!path) return null;
  return {
    path,
    method: (firstString(row.method, row.verb) ?? 'GET').toUpperCase(),
    description: firstString(row.description, row.desc, row.summary) ?? null,
    supportsSearch: (row.supports_search ?? row.supportsSearch) === true,
    authRequired: (row.auth_required ?? row.authRequired) === true,
  };
}

/**
 * Parse one service.
 *
 * `id` is the only field whose absence throws. It is the identity — the key the
 * menu de-duplicates on and the word the agent is asked about — and a row
 * without one cannot be acted on, so it gets `embed-providers.ts`'s treatment
 * for a missing `slug`: name the entry, list the keys that did arrive.
 */
export function parseService(raw: unknown, index: number): ConnectorService {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ConnectorCatalogError(
      `the UADP catalog's entry ${index} is ${describeShape(raw)}, not an object — ` +
        `\`${CATALOG_COMMAND}\` must return a list of service records`,
    );
  }
  const row = raw as Record<string, unknown>;

  const id = firstString(row.id, row.service_id, row.serviceId);
  if (!id) {
    throw new ConnectorCatalogError(
      `the UADP catalog's entry ${index} has no \`id\` — ` +
        `found keys: ${Object.keys(row).join(', ') || '(none)'}`,
    );
  }

  const sourceWord = firstString(row.source)?.toLowerCase();
  const source: ConnectorService['source'] =
    sourceWord === 'cosmos' || sourceWord === 'external' ? sourceWord : 'unknown';

  const rawEndpoints = row.endpoints;
  const endpoints = Array.isArray(rawEndpoints)
    ? rawEndpoints.map(parseEndpoint).filter((e): e is ConnectorEndpoint => e !== null)
    : [];
  // `endpoints` as a bare number is the legacy command's spelling, and it is a
  // count, not a list. Read as one rather than treated as a shape error: the
  // legacy path is a supported source here, and 0 is a real answer.
  const endpointCount = Array.isArray(rawEndpoints)
    ? endpoints.length
    : (maybeCount(rawEndpoints, row.endpoint_count, row.endpointCount) ?? 0);

  return {
    id,
    name: firstString(row.name, row.display_name, row.displayName, row.label) ?? id,
    baseUrl: firstString(row.base_url, row.baseUrl, row.url, row.origin) ?? '',
    category: firstString(row.category) ?? null,
    publisher: row.publisher ?? null,
    source,
    needsAuth: maybeBoolean(row.needs_auth, row.needsAuth, row.requires_auth, row.requiresAuth),
    authKind: firstString(row.auth_kind, row.authKind, row.auth_type, row.authType) ?? null,
    endpoints,
    endpointCount,
    demoOnly: maybeBoolean(row.demo_only, row.demoOnly),
  };
}

/**
 * Parse the whole catalog from `uadp_services`.
 *
 * A bare array is accepted as well as the documented wrapper, because a Rust
 * command that has not yet grown its wrapper is the likeliest state of the
 * world while that agent is still working — and because the field that matters,
 * `reached`, is then *absent* rather than wrong, which this module already has
 * an honest answer for.
 */
export function parseCatalog(
  raw: unknown,
  origin: ConnectorCatalog['origin'] = CATALOG_COMMAND,
): ConnectorCatalog {
  let list: unknown[];
  let reached: boolean | null = null;
  let discoveredAt: number | null = null;

  if (Array.isArray(raw)) {
    list = raw;
  } else if (raw && typeof raw === 'object') {
    const body = raw as Record<string, unknown>;
    const services = body.services ?? body.items;
    if (!Array.isArray(services)) {
      throw new ConnectorCatalogError(
        `\`${origin}\` returned an object whose \`services\` is ${describeShape(services)}, ` +
          `expected an array — the contract is ` +
          `{ services: ConnectorService[], discoveredAt: number | null, reached: boolean }`,
      );
    }
    list = services;
    reached = maybeBoolean(body.reached);
    discoveredAt = parseDiscoveredAt(body.discovered_at ?? body.discoveredAt);
  } else {
    throw new ConnectorCatalogError(
      `\`${origin}\` returned ${describeShape(raw)}, expected ` +
        `{ services: [...], discoveredAt, reached } or an array of services`,
    );
  }

  const services = list.map(parseService);
  const seen = new Set<string>();
  for (const service of services) {
    if (seen.has(service.id)) {
      throw new ConnectorCatalogError(
        `the UADP catalog lists \`${service.id}\` twice — the id is the routing key ` +
          `and must be unique`,
      );
    }
    seen.add(service.id);
  }

  return { services, discoveredAt, reached, origin };
}

/**
 * Does this rejection mean "no such command" rather than "the command failed"?
 *
 * Tauri rejects an unregistered command with a plain string, and the difference
 * matters enormously: a missing command is a merge still in flight and the
 * legacy path should be tried, while a command that *ran* and failed is news
 * the user is owed. Matched on text because that is all Tauri gives — and kept
 * narrow, so a service outage never reads as a missing command.
 */
export function looksLikeMissingCommand(error: unknown): boolean {
  const text = (error instanceof Error ? error.message : String(error ?? '')).toLowerCase();
  return (
    text.includes('not found') ||
    text.includes('not allowed') ||
    text.includes('unknown command') ||
    text.includes('command not') ||
    text.includes('is not a function')
  );
}

let catalogPromise: Promise<ConnectorCatalog> | null = null;

/**
 * The catalog, fetched once per menu open.
 *
 * Cached across re-renders of the menu but **not** for the life of the window,
 * unlike the embed provider table: that one is a compile-time registry in Rust
 * and cannot change, while this one is the live result of discovery and changes
 * on its own. `resetConnectorCatalog()` is what the menu's reopen and its retry
 * button both call, and a failure is never cached — the next open is the
 * cheapest possible retry.
 */
export function connectorCatalog(): Promise<ConnectorCatalog> {
  catalogPromise ??= fetchCatalog().catch((error: unknown) => {
    catalogPromise = null;
    throw error;
  });
  return catalogPromise;
}

async function fetchCatalog(): Promise<ConnectorCatalog> {
  try {
    return parseCatalog(await invoke<unknown>(CATALOG_COMMAND), CATALOG_COMMAND);
  } catch (error: unknown) {
    // A shape complaint about a command that answered is the thing this module
    // exists to say. It is never traded for the legacy path.
    if (error instanceof ConnectorCatalogError) throw error;
    if (!looksLikeMissingCommand(error)) {
      throw new ConnectorCatalogError(
        `could not read the UADP catalog from \`${CATALOG_COMMAND}\`: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  // `uadp_services` is not registered yet. The older command is, and it knows
  // the services even though it cannot say whether discovery reached them.
  try {
    return parseCatalog(
      await invoke<unknown>(LEGACY_CATALOG_COMMAND),
      LEGACY_CATALOG_COMMAND,
    );
  } catch (error: unknown) {
    if (error instanceof ConnectorCatalogError) throw error;
    throw new ConnectorCatalogError(
      `neither \`${CATALOG_COMMAND}\` nor \`${LEGACY_CATALOG_COMMAND}\` could be called — ` +
        `the first is not registered in \`main.rs\` and the second answered: ${
          error instanceof Error ? error.message : String(error)
        }`,
    );
  }
}

/** Test seam, and the hook the menu's retry and reopen both call. */
export function resetConnectorCatalog(): void {
  catalogPromise = null;
}
