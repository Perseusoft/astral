/**
 * The four families of connector, reduced to rows a menu can draw.
 *
 * ## Why this is arithmetic and not a component
 *
 * `lib/link-open.ts` set the precedent that this repo follows: the *decision*
 * lives in a pure module and is tested as arithmetic, while the *doing* lives
 * next to the machinery it drives. Everything interesting about the Conectores
 * menu is a judgement — which family a thing belongs to, whether it is usable
 * right now, and what the honest sentence is when it is not — and a judgement
 * inside a Solid component is a judgement nobody can test.
 *
 * So: no DOM, no `invoke`, no store imports. Rows in, rows out, i18n *keys*
 * rather than strings so the whole thing stays assertable in either language.
 *
 * ## The four families, and what each of them actually is
 *
 *  • **`uadp`** — the real protocol. Rows come from the Rust-owned catalog
 *    (`lib/connector-catalog.ts`); this module never writes a service down.
 *  • **`minitv`** — the eight embed providers from Rust's registry
 *    (`components/video/embed-providers.ts`). A provider row cannot play
 *    anything on its own: it needs a video id, so its state is `needs-link`
 *    and never `ready`.
 *  • **`byok`** — the ten key-bearing LLM providers from
 *    `lib/byok-providers.ts`, with key *presence* (never a key) from
 *    `byokLlmHasKey`.
 *  • **`browser`** — the sites the user has actually opened. Not a list of
 *    brands; see `store/visited-sites.ts` for why a curated grid of logos would
 *    have been a lie.
 *
 * ## "A row must never claim readiness it has not checked"
 *
 * Which is why `ConnectorReadiness` has `unknown` in it and why three of the
 * four families can produce it:
 *
 *  • a BYOK row before `byokLlmHasKey` has resolved — `configured: null`,
 *  • a UADP service whose payload carried no `needs_auth` — the legacy
 *    `uadp_list_services` carries none at all,
 *  • a UADP catalog that does not know whether discovery reached anything.
 *
 * In every one of those cases the row says "I cannot tell yet" rather than
 * picking the cheerful branch. That is the same discipline as `reached` in the
 * catalog module, and it comes from the same bug — see its header.
 *
 * ## What the live deployment actually contains
 *
 * Written down because every judgement in `uadpRow` was made against it, and
 * because the shape of the data is the only thing that makes those judgements
 * look like judgements rather than arbitrary branches. Measured 2026-10-13
 * against the fifteen manifests the Cosmos deployment and Astral's own landing
 * page publish:
 *
 *  • **15 services** — fourteen reference services under `UADP_BASE_URL` plus
 *    the landing manifest.
 *  • **8 declare `needsAuth`** (`echo`, `flame`, `herald`, `market`, `nova`,
 *    `orbit`, `pulse`, `zinc`) — derived from per-endpoint `authRequired`, not
 *    from an `auth` block.
 *  • **9 are `demoOnly`** — the nine declaring `quality.data_fidelity:
 *    "synthetic"`.
 *  • **5 are both** (`echo`, `flame`, `market`, `orbit`, `zinc`). This overlap
 *    is why the demo badge is computed before the readiness branches rather
 *    than inside one of them.
 *  • **1 publishes a `provider` block** (the landing manifest: PerseuSoft).
 *    Fourteen publish none, which is why `name` is a row's identity and
 *    `publisher` is an optional extra.
 *  • **1 declares an `auth.type`**, and the word it declares is `"none"`.
 *    Fourteen declare nothing — `authKind: null` — while still gating
 *    endpoints. "The manifest did not say" is therefore the *normal* case and
 *    is never rendered as "no sign-in needed"; see `authAffordance`.
 */

import { providerIdentity } from '@astral/uadp-renderer';

import type { EmbedProvider } from '../components/video/embed-providers';
import { BYOK_PROVIDERS } from './byok-providers';
import type { ByokProvider } from './commands';
import {
  CATALOG_COMMAND,
  LEGACY_CATALOG_COMMAND,
  type ConnectorCatalog,
  type ConnectorService,
} from './connector-catalog';
import type { VisitedSite } from '../store/visited-sites';

export type ConnectorFamily = 'uadp' | 'minitv' | 'byok' | 'browser';

/**
 * What a row is honestly able to do right now.
 *
 * Ordered loosely from "use it" to "cannot": the menu colours on this and
 * nothing else, so a new state must come with a colour and a sentence or it
 * will render as whatever the fallback is.
 */
export type ConnectorReadiness =
  /** Usable as-is, with nothing more from the user. */
  | 'ready'
  /** A BYOK provider with no key in the keychain. */
  | 'needs-key'
  /** A UADP service that says it needs the user signed in. */
  | 'needs-session'
  /** A Mini TV provider: real, registered, and inert until given a link. */
  | 'needs-link'
  /** Routable, but what comes back is demonstration data. */
  | 'demo'
  /** Nobody said. Never rendered as a positive claim. */
  | 'unknown'
  /** Astral could not reach it. */
  | 'unreachable';

/** One line in the menu. Everything user-visible is a key, never a string. */
export interface ConnectorRow {
  /** Unique across all four families — the family prefix is part of it. */
  key: string;
  family: ConnectorFamily;
  /**
   * The row's identity, and the only thing it is ever titled with. Never
   * translated.
   *
   * For a UADP service this is the manifest's `name`, which **every** service
   * has, rather than its `publisher`, which almost none do: of the fifteen
   * services the live deployment answers with, exactly one — Astral's own
   * landing manifest — publishes a `provider` block. A menu that titled rows by
   * publisher would therefore render fourteen rows as "unidentified source"
   * (§17.8), which is a true sentence about attribution and a useless one about
   * which connector you are looking at. See `publisher` below for the half of
   * that fact which is still worth showing.
   */
  name: string;
  /**
   * The publisher, when the manifest actually named one. Adds to a row; never
   * defines it.
   *
   * Absent on fourteen of fifteen today, which is exactly why it is optional
   * and why nothing above depends on it. Parsed by `providerIdentity` from
   * `@astral/uadp-renderer` rather than by a reader written here — that module
   * already owns the `{ name, domain }`-or-bare-string union and already
   * refuses a half-identity, and a second parser for a publisher block is the
   * duplication `connector-catalog.ts`'s header is about.
   */
  publisher?: { name: string; domain: string };
  /** The one-line "what this is". */
  subtitleKey: string;
  subtitleParams?: Record<string, string>;
  readiness: ConnectorReadiness;
  /**
   * The primary action's label, or `null` when the row has no working action.
   *
   * `null` is load-bearing: it is how a row refuses to render a button that
   * would do nothing. Fifteen logged instances of "built, tested, unreachable"
   * in this project are the argument, and a control that looks live and is not
   * is the same defect wearing a different hat.
   */
  actionKey: string | null;
  /** Facts the registry stated, as i18n keys. Rendered as small chips. */
  badgeKeys: string[];
  /** When `actionKey` is null: the sentence that says why. */
  blockedKey?: string;
  blockedParams?: Record<string, string>;
  /** A second, honest way in — today only "open the publisher's site". */
  secondaryKey?: string;
}

/* ────────────────────────────────────────────────────────────────────
 * A. UADP services
 * ──────────────────────────────────────────────────────────────────── */

/**
 * What Astral can offer a service that says it needs the user signed in.
 *
 * Today: **nothing that signs them in**, and the row says so. That is not
 * pessimism, it is what the code does. There is no Tauri command that starts a
 * sign-in: `commands/secret.rs` can *write* a secret under the `uadp` scope but
 * no screen does, `crates/identity-broker` is not reachable from the frontend
 * at all, and the only UADP authentication that exists is `AstralMind::
 * ensure_auth` — a Rust-internal email-plus-shared-secret handshake against the
 * reference deployment which `mind.rs:734-745` explicitly says must not be
 * called a passkey in the UI.
 *
 * So a `needsAuth` row gets the project's own tone — "no flow registered; this
 * is a wiring defect" — with the declared kind quoted, because `passkey`,
 * `oauth2` and `api_key` need three different things built and the row should
 * say which one is missing. "A passkey flow is not an API key field" was the
 * instruction, and naming the kind is how this honours it without inventing
 * either.
 *
 * The secondary offer is real and is deliberately *not* described as signing
 * in: a UADP service is reached with a signed token, not with a cookie from a
 * webview, so opening the publisher's site lets the user see who they are
 * dealing with and nothing more. Claiming it grants Astral access would be the
 * exact class of lie the rest of this menu avoids.
 */
export function authAffordance(authKind: string | null): {
  blockedKey: string;
  blockedParams?: Record<string, string>;
} {
  const kind = authKind?.trim().toLowerCase() ?? '';
  // `null` / empty — "the manifest did not say". The **normal** case, not an
  // edge: fourteen of the fifteen services the live deployment answers with
  // carry no `auth` block at all while still declaring `authRequired` on
  // individual endpoints (`mind.rs::manifest_auth_kind` records the same
  // measurement from the other side). This is reached only when `needsAuth` is
  // already true, so the sentence it selects says "needs a sign-in and does not
  // say how" — never "no sign-in needed", which is the one reading an absent
  // `auth` block must not be given.
  if (!kind) return { blockedKey: 'connectors.uadp.auth.unnamed' };
  // `"none"` is the opposite statement and the only `authKind` any manifest
  // currently publishes: the service explicitly declared that it authenticates
  // nothing. Reaching here means it declared that *and* gated an endpoint
  // behind `authRequired`, which is the manifest contradicting itself — so the
  // row says that, rather than falling through to `unknown_kind` and telling
  // the user Astral does not recognise a word it recognises perfectly well.
  //
  // Not reachable against today's deployment: the one service declaring
  // `"none"` (Astral's landing manifest) gates no endpoint, so `needsAuth` is
  // false and this function is never called for it. Handled anyway, because the
  // combination costs one branch here and an untraceably wrong sentence there.
  if (kind === 'none') return { blockedKey: 'connectors.uadp.auth.declared_none' };
  if (kind.includes('passkey') || kind.includes('webauthn')) {
    return { blockedKey: 'connectors.uadp.auth.passkey' };
  }
  if (kind.includes('oauth')) return { blockedKey: 'connectors.uadp.auth.oauth' };
  if (kind.includes('key') || kind.includes('token') || kind.includes('bearer')) {
    return { blockedKey: 'connectors.uadp.auth.api_key' };
  }
  return { blockedKey: 'connectors.uadp.auth.unknown_kind', blockedParams: { kind: authKind! } };
}

/** `https://svc.example.com/x` → `svc.example.com`. Falls back to the raw string. */
export function hostOfBaseUrl(baseUrl: string): string {
  try {
    return new URL(baseUrl).hostname.replace(/^www\./, '');
  } catch {
    return baseUrl;
  }
}

/**
 * One row per UADP service.
 *
 * `reached: false` is not applied per service here — it is a statement about
 * the *round*, not about any one manifest, and a catalog that reached nothing
 * has no services to mark. It is rendered by `catalogVerdict` instead.
 */
export function uadpRows(catalog: ConnectorCatalog): ConnectorRow[] {
  return catalog.services.map((service) => uadpRow(service));
}

function uadpRow(service: ConnectorService): ConnectorRow {
  const badgeKeys: string[] = [];
  if (service.source === 'cosmos') badgeKeys.push('connectors.badge.cosmos');
  if (service.source === 'external') badgeKeys.push('connectors.badge.external');
  if (service.endpoints.some((e) => e.supportsSearch)) {
    badgeKeys.push('connectors.badge.searchable');
  }
  // The demo badge is pushed **here**, into the badges every branch below
  // inherits, and not inside the `demoOnly` branch where it used to live.
  //
  // Measured against the live deployment on 2026-10-13: of fifteen services,
  // nine are `demoOnly` and eight are `needsAuth`, and *five of them are both*
  // (`echo`, `flame`, `market`, `orbit`, `zinc`). Those five take the
  // `needs-session` early return, so while this badge was computed one branch
  // lower they were the five rows that never said they were demonstration
  // services — which is the precise contradiction `demoOnly` was added to the
  // Rust payload to prevent: the menu offering a connector the router then
  // refuses when Demo Mode is off.
  //
  // `readiness` still goes to `needs-session` for those five, because a single
  // dot can only carry one state and "you are not signed in" is the one that
  // changes what the user should do next. The badge carries the other fact,
  // which is what badges are for: readiness is advice, badges are the registry
  // speaking. Saying one must not cost the other.
  if (service.demoOnly === true) badgeKeys.push('connectors.badge.demo');

  const subtitleParams: Record<string, string> = {
    host: hostOfBaseUrl(service.baseUrl),
    count: String(service.endpointCount),
  };
  if (service.category) subtitleParams.category = service.category;

  const base: ConnectorRow = {
    key: `uadp:${service.id}`,
    family: 'uadp',
    name: service.name,
    subtitleKey: service.category
      ? 'connectors.uadp.subtitle_category'
      : 'connectors.uadp.subtitle',
    subtitleParams,
    readiness: 'ready',
    actionKey: 'connectors.uadp.action',
    badgeKeys,
    // Only when the manifest actually named a publisher. `providerIdentity`
    // returns null for a half-identity — a name with no checkable domain, or a
    // domain with no name — and that refusal is kept rather than softened: a
    // publisher line the client could not verify, painted into Astral's own
    // chrome, reads as something Astral checked. Fourteen of fifteen services
    // have no `provider` block at all and simply get no line.
    ...(() => {
      const identity = providerIdentity(service.publisher);
      return identity ? { publisher: identity } : {};
    })(),
  };

  // A service that needs a session is not usable, however reachable it is.
  // Checked before `demoOnly` because "sign in" is the stronger statement:
  // a demonstration service the user cannot reach is still unreachable. The
  // demo *badge* is no longer lost to this ordering — see `badgeKeys` above.
  if (service.needsAuth === true) {
    const { blockedKey, blockedParams } = authAffordance(service.authKind);
    return {
      ...base,
      readiness: 'needs-session',
      actionKey: null,
      blockedKey,
      ...(blockedParams ? { blockedParams } : {}),
      // Only when there is a site to open. A `baseUrl` that is not an http(s)
      // URL gets no button rather than a button that cannot be pressed.
      ...(/^https?:\/\//i.test(service.baseUrl)
        ? { secondaryKey: 'connectors.uadp.open_site' }
        : {}),
    };
  }

  // Nothing gated, but what comes back is demonstration data. The badge is
  // already in `badgeKeys`; this branch is only about the readiness dot.
  if (service.demoOnly === true) {
    return { ...base, readiness: 'demo' };
  }

  // `null` means the payload carried no `needs_auth` — which is every service
  // on the legacy command. Still actionable (asking the agent for it is always
  // allowed, and the agent will say if it cannot), but the row does not claim
  // it is ready.
  if (service.needsAuth === null) {
    return { ...base, readiness: 'unknown' };
  }

  return base;
}

/**
 * What to say about the catalog as a whole.
 *
 * Three outcomes, three sentences, and the first two are the entire reason this
 * function exists rather than an `if (services.length === 0)` in the component.
 * `mind.rs:817-830` records what it cost when "nothing is registered" and
 * "I reached nothing" shared one representation: the user whose network had
 * eaten every probe got a cheerful chat reply. They are opposite facts and they
 * get opposite sentences.
 *
 * `'ok'` means there are rows to draw, and the caller draws them.
 */
export type CatalogVerdict =
  /** Services to show. */
  | { kind: 'ok' }
  /** Discovery ran, reached the network, and there is genuinely nothing. */
  | { kind: 'empty'; messageKey: string }
  /** Discovery reached nothing. Not the user's fault, and not the same thing. */
  | { kind: 'unreachable'; messageKey: string }
  /** Nobody said which of the two it is, so the menu does not pick one. */
  | { kind: 'unknown'; messageKey: string; params: Record<string, string> };

export function catalogVerdict(catalog: ConnectorCatalog): CatalogVerdict {
  if (catalog.services.length > 0) return { kind: 'ok' };
  if (catalog.reached === false) {
    return { kind: 'unreachable', messageKey: 'connectors.uadp.unreachable' };
  }
  if (catalog.reached === true) {
    return { kind: 'empty', messageKey: 'connectors.uadp.empty' };
  }
  return {
    kind: 'unknown',
    messageKey: 'connectors.uadp.reach_unknown',
    params: { command: catalog.origin },
  };
}

/**
 * Whether the menu should admit it is reading the older command.
 *
 * Not a cosmetic note: on the legacy path every service's auth state is
 * `unknown` and the reach verdict cannot be given, so the user is looking at a
 * less certain list and is owed the reason.
 */
export function catalogIsLegacy(catalog: ConnectorCatalog): boolean {
  return catalog.origin === LEGACY_CATALOG_COMMAND;
}

/** The newer command's name, for the legacy notice. */
export const EXPECTED_CATALOG_COMMAND = CATALOG_COMMAND;

/* ────────────────────────────────────────────────────────────────────
 * B. Mini TV
 * ──────────────────────────────────────────────────────────────────── */

/**
 * One row per embed provider.
 *
 * Always `needs-link`, never `ready`, and that is the honest state rather than
 * a limitation of this module: Rust's registry owns each provider's id grammar
 * (`id_parts`, `id_patterns`) and a provider with no video id has nothing to
 * frame. The row's primary action therefore asks for a link and hands it to
 * `playableChannel` — which is `lib/minitv-source.ts`, the parser that already
 * exists. **No URL grammar is written here**, for the reason
 * `embed-providers.ts` was created: a TypeScript copy of a Rust-owned id shape
 * is a second source of truth for a security boundary, and it fails quietly.
 *
 * The three badges are the three facts the registry states that change what the
 * user should expect, and the third is the one nobody would guess: with no time
 * API there is no way to read the playhead, so popping the video out
 * **restarts it from the beginning**. That is an acceptable outcome and an
 * unacceptable surprise, so the row says it before it is pressed.
 *
 * `archive` never appears. It is in `WITHHELD` in `crates/prism/src/video.rs`,
 * deliberately absent from the table this reads, and a Rust test asserts it
 * stays absent — so there is nothing to filter here and nothing to add.
 */
export function minitvRows(providers: readonly EmbedProvider[]): ConnectorRow[] {
  return providers.map((provider) => {
    const badgeKeys: string[] = [];
    if (provider.liveCapable) badgeKeys.push('connectors.badge.live');
    if (provider.audioOnly) badgeKeys.push('connectors.badge.audio_only');
    if (!provider.timeApi) badgeKeys.push('connectors.badge.no_time_api');
    // Rust asks for this one explicitly: a borrowed player id "may stop working
    // without notice, and the UI should be able to say so".
    if (provider.borrowedPlayerId) badgeKeys.push('connectors.badge.borrowed_id');
    return {
      key: `minitv:${provider.slug}`,
      family: 'minitv',
      name: provider.displayName,
      subtitleKey: 'connectors.minitv.subtitle',
      subtitleParams: { slug: provider.slug },
      readiness: 'needs-link',
      actionKey: 'connectors.minitv.action',
      badgeKeys,
    };
  });
}

/* ────────────────────────────────────────────────────────────────────
 * C. BYOK
 * ──────────────────────────────────────────────────────────────────── */

/**
 * One row per BYOK provider.
 *
 * `configured` is a map of provider id → whether the OS keychain holds a key,
 * from `byokLlmHasKey`. A provider absent from the map has **not been checked
 * yet** and gets `unknown`, not `needs-key`: the check is an async IPC call and
 * a row that says "needs your key" while the answer is still in flight is a row
 * telling the user to do something they may have already done.
 *
 * No key value is read, displayed, or round-tripped anywhere in this file.
 * There is no command that would return one — keys are write-only from
 * TypeScript (`CLAUDE.md`, BYOK section) — and this module only ever sees the
 * boolean.
 */
export function byokRows(
  configured: ReadonlyMap<ByokProvider, boolean>,
): ConnectorRow[] {
  return BYOK_PROVIDERS.map((provider) => {
    const has = configured.get(provider.id);
    const readiness: ConnectorReadiness =
      has === undefined ? 'unknown' : has ? 'ready' : 'needs-key';
    return {
      key: `byok:${provider.id}`,
      family: 'byok',
      name: provider.name,
      subtitleKey: provider.descKey,
      readiness,
      // One action either way, and it is the same one: open the BYOK settings
      // for this provider. Adding a key and replacing a key are the same screen,
      // and a second key-entry UI in this menu would be a second place for the
      // keychain write to be got wrong.
      actionKey: has === true ? 'connectors.byok.action_manage' : 'connectors.byok.action_add',
      badgeKeys: [],
    };
  });
}

/* ────────────────────────────────────────────────────────────────────
 * D. By browser
 * ──────────────────────────────────────────────────────────────────── */

/**
 * One row per site the user has opened.
 *
 * Always `ready`, and for once that claim needs no checking: the row exists
 * *because* a page on that host loaded in Astral's own webview. The evidence is
 * the row.
 */
export function browserRows(sites: readonly VisitedSite[]): ConnectorRow[] {
  return sites.map((site) => ({
    key: `browser:${site.host}`,
    family: 'browser',
    name: site.host,
    subtitleKey:
      site.visits > 1 ? 'connectors.browser.subtitle_many' : 'connectors.browser.subtitle_once',
    subtitleParams: { visits: String(site.visits) },
    readiness: 'ready',
    actionKey: 'connectors.browser.action',
    badgeKeys: [],
  }));
}

/* ────────────────────────────────────────────────────────────────────
 * Search
 * ──────────────────────────────────────────────────────────────────── */

/**
 * Filter rows by what the user typed.
 *
 * Matches the display name and the key, so `youtube` finds YouTube whether the
 * user is thinking of the brand or the slug. Deliberately not fuzzy: a menu
 * whose filter guesses is a menu that hides a row the user can see should be
 * there.
 */
export function filterRows(rows: readonly ConnectorRow[], query: string): ConnectorRow[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...rows];
  return rows.filter(
    (row) =>
      row.name.toLowerCase().includes(needle) || row.key.toLowerCase().includes(needle),
  );
}

/** The i18n key for a readiness state's short label. */
export function readinessKey(readiness: ConnectorReadiness): string {
  return `connectors.state.${readiness.replace(/-/g, '_')}`;
}
