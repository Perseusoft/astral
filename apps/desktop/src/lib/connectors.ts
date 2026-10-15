/**
 * The families of connector, reduced to rows a menu can draw.
 *
 * ## Why this is arithmetic and not a component
 *
 * `lib/link-open.ts` set the precedent that this repo follows: the *decision*
 * lives in a pure module and is tested as arithmetic, while the *doing* lives
 * next to the machinery it drives. Everything interesting about this menu is a
 * judgement — which family a thing belongs to, whether it is usable right now,
 * and what the honest sentence is when it is not — and a judgement inside a
 * Solid component is a judgement nobody can test.
 *
 * So: no DOM, no `invoke`, no store imports. Rows in, rows out, i18n *keys*
 * rather than strings so the whole thing stays assertable in either language.
 *
 * ## What the menu is about, and what it stopped being about
 *
 * It opened as "every way Astral can connect to something", with fifteen UADP
 * demo services at the top. The user's reading of it, verbatim: *"lo de
 * conectors era mas enfocado a los servicios de streaming no a los servicios
 * que tenemos, esta raro eso."* They meant things you watch. The fifteen are
 * protocol scaffolding and seeing them headline a menu they expected to use for
 * streaming is what felt wrong.
 *
 * So the menu was refocused, not rewritten — the row model, the states and the
 * loud-failure parsing below are untouched. What changed is which families it
 * draws:
 *
 *  • **`streaming`** — the services the user named, from
 *    `lib/streaming-services.ts`. Every row states **how it plays** and
 *    **whether there is a session**, because those are the two things the user
 *    asked each row to say and the first is the difference they actually feel.
 *  • **`minitv`** — the embed providers from Rust's registry that no one would
 *    call a streaming service: Vimeo, Dailymotion, SoundCloud, Odysee,
 *    PeerTube. Real connectors, filed under "more sources". A provider row
 *    cannot play anything on its own — it needs a video id — so its state is
 *    `needs-link` and never `ready`.
 *  • **`browser`** — the sites the user has actually opened. See
 *    `store/visited-sites.ts`.
 *
 * `uadp` is still here, and is still tested here, but it is no longer in this
 * menu: it is genuine diagnostics — it reads the registry, says whether
 * discovery reached anything, and shows which services need a session — and it
 * moved to Settings → Services (`components/settings/ServicesSettings.tsx`).
 * Re-homed, not deleted.
 *
 * BYOK left entirely. It already lived in Settings → Keys, and this menu's copy
 * of it fired one `byokLlmHasKey` per provider on every open — ten macOS
 * keychain prompts for pressing ⌘J. `lib/byok-providers.ts` remains the shared
 * table; it was never the problem.
 *
 * ## "A row must never claim readiness it has not checked"
 *
 * Which is why `ConnectorReadiness` has `unknown` in it, and why three separate
 * things can produce it:
 *
 *  • a UADP service whose payload carried no `needs_auth` — the legacy
 *    `uadp_list_services` carries none at all,
 *  • a UADP catalog that does not know whether discovery reached anything,
 *  • a streaming row whose Mini TV claim cannot be confirmed because the video
 *    registry has not answered yet.
 *
 * In every one of those cases the row says "I cannot tell yet" rather than
 * picking the cheerful branch. The session signal carries the same discipline
 * one level deeper and has its own six-way verdict — see `lib/site-sessions.ts`,
 * where the trap is that visiting a site once without signing in leaves data,
 * so "we have data for this domain" is not "you are signed in".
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
import {
  CATALOG_COMMAND,
  LEGACY_CATALOG_COMMAND,
  type ConnectorCatalog,
  type ConnectorService,
} from './connector-catalog';
import {
  sessionDetailKey,
  sessionKey,
  sessionTone,
  sessionVerdict,
  type SessionTone,
  type SiteSessionReport,
} from './site-sessions';
import { resolvePlayback, type StreamingService } from './streaming-services';
import type { VisitedSite } from '../store/visited-sites';

export type ConnectorFamily = 'streaming' | 'minitv' | 'browser' | 'uadp';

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
  /** Unique across every family — the family prefix is part of it. */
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
  /**
   * The caveat this row has to state, as an i18n key.
   *
   * Two jobs, and both are the same job: when `actionKey` is null it is the
   * sentence saying why there is no button, and when there *is* a button it is
   * the sentence saying what the button will not do. A streaming row whose
   * Mini TV slug has vanished from Rust's registry still opens the site — it
   * just must not let the user believe the Mini TV is what they pressed.
   */
  blockedKey?: string;
  blockedParams?: Record<string, string>;
  /** A second, honest way in — "open the publisher's site", "open the site". */
  secondaryKey?: string;
  /**
   * The **mounted surface**'s label, when it is not already this row's primary
   * action.
   *
   * The mounted surface is a streaming service as a child webview *inside*
   * Astral's canvas — `streaming_app_mount` — and it is now the primary on six
   * of the eight, where it lives in `actionKey`. The two Mini TV rows keep
   * their own primary, because the Mini TV is a different, finished capability
   * and pressing it is how a link gets pasted, so for those two the mounted
   * surface needs a slot of its own and this is it.
   *
   * The invariant: `mountKey` is set exactly when `actionKey` is something
   * other than the mounted surface. Same shape as `appKey` below, and for the
   * same reason — it lets the component route the primary press by `readiness`
   * alone and keeps one row from offering the same action twice.
   */
  mountKey?: string;
  /**
   * The separate-window action's label. Set on **every** streaming row.
   *
   * Its own OS window — `streaming_app_open` — chromeless, host-allowlisted,
   * native fullscreen, on the same `WKWebsiteDataStore.default()` the mounted
   * surface uses, so a login made on one is already a login on the other.
   *
   * It used to be the primary on six rows, and it is not any more:
   * *"casi solo que lo abrio en una nueva venta tiene que abrirse como
   * componente de astral no abrir unannueva ventana"* — right contents, wrong
   * container. It is kept, and kept reachable on all eight, because it is the
   * only one of the two that has actually been **measured** opening
   * (`mediaTypesRequiringUserAction=0 elementFullscreen=true
   * popupsWithoutGesture=true defaultDataStore=true`, on both Netflix and
   * Crunchyroll), and throwing away measured ground to make a point about
   * primacy would be a bad trade. Demoted, not deleted.
   *
   * Because it is never the primary now, this is set unconditionally rather
   * than "only when not primary" — and its label has to carry the word
   * "window", so the user can tell which of the two containers they are about
   * to get. That distinction is the entire complaint this change answers.
   */
  appKey?: string;
  /**
   * How this service's video reaches the user — **only when it differs from
   * what the family paragraph already said.**
   *
   * Streaming rows, and deliberately *not* mandatory for them any more. It was,
   * and the result was six rows each repeating *"Plays as the full site in an
   * Astral browser panel — your own login, DRM as the service serves it"*,
   * directly under a family paragraph that had already said it. Six identical
   * four-line rows, with the one line that actually differed per row — the
   * session state — pushed to the bottom and skimmed past.
   *
   * So the browser-panel sentence is now stated once, at family level
   * (`connectors.streaming.body`), and a row carries `playKey` only when it has
   * something of its own to say:
   *
   *  • a **Mini TV** row, because that is a genuinely different capability and
   *    the two differ from each other too (YouTube keeps your place, Twitch
   *    restarts on pop-out),
   *  • a row whose Mini TV claim the registry **has not confirmed**, or
   *  • a row whose Mini TV claim the registry **no longer carries**.
   *
   * The honesty requirement this field exists for is unchanged: a row must
   * never leave "Astral frames this itself" and "Astral opens the site and you
   * sign in" indistinguishable. Saying the second one once, above the rows it
   * is true of, satisfies that; saying it six times did not satisfy it any
   * harder.
   */
  playKey?: string;
  playParams?: Record<string, string>;
  /**
   * Whether the user has a session on this service, as an i18n key.
   *
   * Six possible keys, never three and never two — see `lib/site-sessions.ts`.
   * The two that matter are `seen_cannot_tell` and `cannot_check`: data records
   * exist and Astral cannot read whether they amount to a login, which is
   * neither "signed in" nor "signed out" and must render as neither. They are
   * two keys and not one because "I looked for this service's sign-in cookie
   * and did not find it" and "I know no sign-in cookie for this service and
   * never will" are different admissions, and only the first leaves any chance
   * of a later positive answer.
   */
  sessionKey?: string;
  /**
   * The full explanation behind `sessionKey`, for the row's tooltip.
   *
   * The short line is what a row can afford; this is where the argument lives.
   * Splitting them is what keeps a five-line session paragraph from replacing
   * the five-line playback paragraph it was meant to make room for.
   */
  sessionDetailKey?: string;
  /** How confidently `sessionKey` may be painted. Never green for a guess. */
  sessionTone?: SessionTone;
}

/* ────────────────────────────────────────────────────────────────────
 * A. Streaming — the headline family
 * ──────────────────────────────────────────────────────────────────── */

/**
 * One row per seeded streaming service.
 *
 * Each row answers the two questions the user asked for: **how does this
 * play**, and **do I have a session**. Everything else on the row exists to
 * keep those two from being misread.
 *
 * ## Four ways in, and the order of them is the user's correction
 *
 * A streaming row offers, in this order:
 *
 *  1. **Inside Astral** (`actionKey` on six, `mountKey` on the Mini TV two) —
 *     `streaming_app_mount`, a child webview in the canvas. The primary,
 *     because *"tiene que abrirse como componente de astral no abrir unannueva
 *     ventana"*.
 *  2. **Its own window** (`appKey`, on all eight) — `streaming_app_open`.
 *     Demoted from primary, kept because it is the only one of the two that has
 *     been watched working.
 *  3. **The Mini TV** (`actionKey` on two) — Astral frames the player itself.
 *     Still the primary where the registry carries it; it is the only route
 *     that keeps the playhead on pop-out.
 *  4. **A browser panel** (`secondaryKey`, on all eight) — the full site, with
 *     an address bar, which is still the only route to the support,
 *     subscription and sign-in pages a closed host list hands to Safari.
 *
 * The first two are the same webview in two containers, so their labels have to
 * say which container. Being handed the wrong one is the entire complaint.
 *
 * ## The first question is answered once, not once per row
 *
 * Six of the eight play the same way — the service's own site in a browser
 * panel — and that sentence belongs to the family, not to each row. Every one
 * of them carrying it produced six identical paragraphs stacked under a family
 * paragraph saying the same thing, four lines per row, with the session state
 * (the one line that differs) at the bottom of each. So `playKey` is set only
 * where the row has something of its own: a Mini TV, an unconfirmed Mini TV, or
 * a Mini TV claim the registry has lost. A plain browser-panel row leaves it
 * unset and reads: mark, name, domain, session state, action.
 *
 * ## The playback branch
 *
 * `resolvePlayback` owns it, and all four of its answers get a different
 * sentence here. The two that are easy to get wrong:
 *
 *  • `registry-unread` — the provider table has not answered. The row claims
 *    no Mini TV (it cannot confirm one) and does not downgrade to "browser
 *    only" either (it has not been told that). `readiness` is `unknown`, which
 *    is the state this module already has for exactly this shape of ignorance.
 *  • `registry-missing` — the registry answered and does not carry the slug
 *    this table claims. The row keeps a working action — opening the site is a
 *    capability that never depends on the registry — and states the
 *    disagreement, naming the slug, in the style `embed-providers.ts` asks for.
 *    A row that silently kept offering the Mini TV would 404 on press.
 *
 * ## The badges are the registry's, not ours
 *
 * A `minitv` resolution carries the provider record precisely so the badges
 * come from `video.rs` and not from a second opinion written here. `pop-out
 * restarts` is the one nobody would guess: with no time API there is no way to
 * read the playhead, so popping the video out starts it again from the
 * beginning. Acceptable outcome, unacceptable surprise — so the row says it
 * before it is pressed.
 */
export function streamingRows(
  services: readonly StreamingService[],
  /** `null` means the video registry has not answered — not that it is empty. */
  providers: readonly EmbedProvider[] | null,
  /** `null` means no session information at all, which rows state in words. */
  sessions: SiteSessionReport | null,
): ConnectorRow[] {
  return services.map((service) => {
    const resolution = resolvePlayback(service, providers);
    const verdict = sessionVerdict(sessions, service.domain);

    const base: ConnectorRow = {
      key: `streaming:${service.id}`,
      family: 'streaming',
      name: service.name,
      subtitleKey: 'connectors.streaming.subtitle',
      subtitleParams: { domain: service.domain },
      readiness: 'ready',
      // Inside Astral, as one of its own surfaces: `streaming_app_mount`
      // attaches the service as a child webview over a placeholder in the
      // canvas. *"tiene que abrirse como componente de astral no abrir
      // unannueva ventana"* — the separate window was right about everything
      // except the container, so the container is what changed and the window
      // moved to `appKey` on every row.
      actionKey: 'connectors.streaming.action_mounted',
      badgeKeys: [],
      // Its own window, on all eight. Never the primary any more, and labelled
      // as a window so the two are never one button. It is the only one of the
      // two that has been watched working, which is why it is still here.
      appKey: 'connectors.streaming.action_app',
      // And the browser panel stays, demoted and *named as the browser*. It is
      // still the only route to a support page, a subscription or a login that
      // the app window's closed host list hands to Safari — but the row must
      // never again leave "app window" and "browser panel" looking like the
      // same button, because being handed the second when they wanted the
      // first is the entire complaint this change answers.
      secondaryKey: 'connectors.streaming.open_site_browser',
      // No `playKey`: the how-it-plays sentence is the family's, said once in
      // `connectors.streaming.body`. See the field's own doc for what six
      // copies of it did to the row.
      sessionKey: sessionKey(verdict),
      sessionDetailKey: sessionDetailKey(verdict),
      sessionTone: sessionTone(verdict),
    };

    switch (resolution.kind) {
      case 'browser':
        return base;

      case 'minitv': {
        const provider = resolution.provider;
        const badgeKeys: string[] = [];
        if (provider.liveCapable) badgeKeys.push('connectors.badge.live');
        if (provider.audioOnly) badgeKeys.push('connectors.badge.audio_only');
        if (!provider.timeApi) badgeKeys.push('connectors.badge.no_time_api');
        if (provider.borrowedPlayerId) badgeKeys.push('connectors.badge.borrowed_id');
        return {
          ...base,
          // A provider alone plays nothing: Rust's registry owns the id grammar
          // and there is no video until a link supplies one.
          readiness: 'needs-link',
          actionKey: 'connectors.streaming.action_minitv',
          badgeKeys,
          playKey: provider.timeApi
            ? 'connectors.streaming.play.minitv_keeps_time'
            : 'connectors.streaming.play.minitv_restarts',
          // The Mini TV is this row's primary and stays that way: it is
          // finished, tested, and the only route that keeps the playhead when
          // the player is popped out. So the mounted surface — which Rust does
          // serve for both of these ids — gets its own slot rather than taking
          // the primary off a capability that works. `appKey` comes from
          // `base`, where the separate window now lives on every row.
          mountKey: 'connectors.streaming.action_mounted',
          // `secondaryKey` comes from `base`: the browser panel, still the
          // honest full-site route for anything none of the other three can
          // show.
        };
      }

      case 'registry-unread':
        return {
          ...base,
          readiness: 'unknown',
          playKey: 'connectors.streaming.play.registry_unread',
        };

      case 'registry-missing':
        // No `playKey` either: `blockedKey` below already states that the Mini
        // TV is not on offer and names the slug, and how the row does play is
        // the family's sentence. A `play.browser_fallback` line here would be
        // the third paragraph in a row saying the same thing twice.
        //
        // No `mountKey` either, and that is the invariant and not an omission:
        // this row's primary fell back to `base`'s mounted surface, so a second
        // "open inside Astral" button would be the same action offered twice.
        // `appKey` stays — the separate window is on every row and was never
        // this row's primary.
        return {
          ...base,
          blockedKey: 'connectors.streaming.registry_missing',
          blockedParams: { slug: resolution.slug, service: service.name },
        };
    }
  });
}

/* ────────────────────────────────────────────────────────────────────
 * B. UADP services — re-homed to Settings → Services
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
 * C. More sources — the embed providers nobody calls a streaming service
 * ──────────────────────────────────────────────────────────────────── */

/**
 * One row per embed provider.
 *
 * Called with the providers the streaming table has **not** claimed —
 * `unclaimedProviders` does that subtraction — so YouTube and Twitch appear
 * once, up in the headline family, and Vimeo, Dailymotion, SoundCloud, Odysee
 * and PeerTube appear here. They are real connectors; they are just not what
 * anyone means by "a streaming service", and filing them under the same
 * heading is what made the first version of this menu read as a list of
 * plumbing.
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
 * D. Your sites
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
