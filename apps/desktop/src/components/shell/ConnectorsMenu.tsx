/**
 * The streaming menu — what you can watch, and how each one actually plays.
 *
 * ## What this was, and why it changed
 *
 * It opened as "Conectores": every way Astral can connect to something, with
 * fifteen UADP demo services (nova, atlas, beacon, echo, flame…) at the top,
 * then the Mini TV providers, then ten BYOK rows, then visited sites. The
 * user's reading of it, verbatim:
 *
 *   *"noo lo de conectors era mas enfocado a los servicios de streaming no a
 *   los servicios que tenemos, esta raro eso"*
 *
 * They meant **things you watch**. The fifteen are protocol scaffolding, and
 * seeing them headline a menu they expected to use for streaming is what felt
 * wrong. So this is a refocus and not a rewrite: the shell, the ⌘J shortcut,
 * the row model, the readiness states and the loud-failure parsing are all
 * unchanged. What changed is what the menu is *about*.
 *
 * ## Three families now
 *
 *  • **Streaming**, first and headline — the eight the user named. Every row
 *    says how it plays and whether there is a session.
 *  • **More sources** — the embed providers nobody calls a streaming service.
 *  • **Your sites** — where anything the user opens themselves lands.
 *
 * ## What left, and where it went
 *
 *  • **UADP services** → `components/settings/ServicesSettings.tsx`. Genuine
 *    diagnostics (it reads the registry, says whether discovery reached
 *    anything, shows which services need a session), re-homed rather than
 *    deleted, with its tests.
 *  • **BYOK** → nowhere, because it was already in Settings → Keys. The copy
 *    here fired one `byokLlmHasKey` per provider on every open, which is ten
 *    macOS keychain prompts for pressing ⌘J. That is why nothing in this file
 *    imports `byok-providers` or `byokLlmHasKey` any more, and why
 *    `connectors-reachable.test.ts` now asserts it never will again.
 *
 * ## Four ways in, and why the row has to keep them apart
 *
 * A streaming row can do four different things, and the whole honesty burden of
 * this component is that the user can tell which one they pressed:
 *
 *  • **Inside Astral** — `streaming_app_mount` → a child webview in the canvas,
 *    positioned by `components/streaming/StreamingPanelBody.tsx` over its
 *    placeholder, filling the content area, no URL bar and no browser
 *    furniture. The **primary** on six of the eight, and offered on the other
 *    two through `mountKey`.
 *  • **Its own window** — `streamingAppOpen` → `commands/streaming_app.rs`.
 *    Chromeless, the service in the title, native fullscreen, the same cookie
 *    jar. On **every** row through `appKey`, and the primary on none.
 *  • **The Mini TV** — Astral frames the player itself from Rust's video
 *    registry. The primary on the two rows the registry carries, because it is
 *    the finished path and the only one that keeps the playhead on pop-out.
 *  • **A browser panel** — `browser_tab_open`, a child WKWebView with an honest
 *    Safari UA and no allow-list. The **secondary** on every row, and labelled
 *    as the browser, because it is still the only route to the support,
 *    subscription and sign-in pages a closed host list hands to the system
 *    browser.
 *
 * ## Two demotions, in the order they were earned
 *
 * The browser panel was the primary first, and the user pressed it and said
 * *"vi que me levanto una pagin web pero no creo que haga streaming como app y
 * es lo que necesito que sea como app no pagina web"* — handed a web page,
 * having asked for an app. So the app window took the primary, and it worked
 * on the first press, measured: `mediaTypesRequiringUserAction=0
 * elementFullscreen=true popupsWithoutGesture=true defaultDataStore=true`.
 * And then: *"uff casi solo que lo abrio en una nueva venta tiene que abrirse
 * como componente de astral no abrir unannueva ventana"*.
 *
 * Right contents, wrong container. So the mounted surface is the primary now
 * and the window is the second offer — demoted, not deleted, because it is the
 * one of the two that has actually been **watched working**, and discarding
 * measured ground to make a point about primacy would be a bad trade. The two
 * labels carry "inside Astral" and "window" respectively, in both languages,
 * because these two are the *same webview in different containers* and the
 * container is the entire thing the user is choosing between.
 *
 * `playKey` still exists for the rows whose playback differs from what the
 * family paragraph said; `mountKey` is the mounted surface's slot on the two
 * rows whose primary is the Mini TV — see `ConnectorRow` for that invariant.
 *
 * ## What has never run
 *
 * `streaming_app_open` had never been executed when it was first wired here;
 * it has since been watched opening both Netflix and Crunchyroll.
 * **`streaming_app_mount` has never mounted anything** — it is compiled,
 * unit-tested on the Rust side, and this is its first caller. The tests here
 * and in `connectors-reachable.test.ts` prove the press reaches the command
 * with the argument spelled the way `#[tauri::command]` renames it
 * (`serviceId`, which would be a runtime missing-argument error invisible to
 * `tsc` if spelled the other way), and that the tab id Rust returns is the id
 * every later command is given. They do not prove a player appears, and nothing
 * in this repo can.
 *
 * ## What this component is, and is not
 *
 * It is *only* the drawing and the wiring. Every judgement — which family, what
 * state, which sentence — is in `lib/connectors.ts`, `lib/site-sessions.ts` and
 * `lib/streaming-services.ts` as pure functions, for the reason
 * `lib/link-open.ts` gives: a decision inside a component is a decision nobody
 * can test.
 *
 * It owns no list. The seeded eight come from `lib/streaming-services.ts`, the
 * embed providers from Rust via `components/video/embed-providers.ts`, the
 * sites from `store/visited-sites.ts`, and the session signal from Rust via
 * `lib/site-sessions.ts`. There is no fourth list in this file, and no brand
 * name either.
 *
 * ## Marks
 *
 * `providerMark` — the one resolver this app has, already shared by the model
 * picker and the input bar. It returns real artwork when the logo set covers a
 * vendor and a stable coloured initial when it does not, which is every
 * streaming brand today. No second logo mechanism was added and no brand's
 * favicon is hotlinked from their server; when artwork for one of these lands
 * in `lib/provider-logos.tsx`, every row here picks it up with no change.
 *
 * ## Why the native webviews are blocked while it is open
 *
 * `useBrowserBlocker`. A browser panel is an OS-layer WKWebView and renders
 * *above* all HTML whatever its z-index, so without this the menu would open
 * underneath any open browser panel — invisible, while appearing to do nothing.
 */

import {
  type Component,
  For,
  Show,
  createEffect,
  createSignal,
  onCleanup,
  onMount,
  untrack,
} from 'solid-js';
import { Dynamic } from 'solid-js/web';
import { t } from '../../i18n';
import { dataStore } from '../../store/data';
import { useBrowserBlocker } from '../../store/browser';
import { forgetSite, visitedSites } from '../../store/visited-sites';
import {
  browserRows,
  filterRows,
  minitvRows,
  readinessKey,
  streamingRows,
  type ConnectorFamily,
  type ConnectorReadiness,
  type ConnectorRow,
} from '../../lib/connectors';
import {
  resetSiteSessions,
  siteSessions,
  type SessionTone,
  type SiteSessionReport,
} from '../../lib/site-sessions';
import {
  STREAMING_SERVICES,
  unclaimedProviders,
  type StreamingService,
} from '../../lib/streaming-services';
import { providerMark } from '../../lib/provider-mark';
import {
  embedProviders,
  resetEmbedProviders,
  type EmbedProvider,
} from '../video/embed-providers';
import { OPEN_CONNECTORS_EVENT, openSettingsTab } from '../../lib/connector-intents';
import { OPEN_SETTINGS_EVENT } from '../../lib/tour-steps';
import { performLinkAction } from '../../lib/link-router';
import { isPlayableLink } from '../../lib/minitv-source';
import { streamingAppOpen } from '../../lib/commands';

/* ────────────────────────────────────────────────────────────────────
 * Colour
 * ──────────────────────────────────────────────────────────────────── */

/**
 * One colour per readiness state, and a deliberate choice about which are green.
 *
 * `unknown` is grey, not green. It is the state a streaming row has while the
 * video registry has not answered, and painting it with the ready colour would
 * be the row claiming a capability nobody has confirmed.
 */
function readinessColor(readiness: ConnectorReadiness): string {
  switch (readiness) {
    case 'ready':
      return '#3DDC84';
    case 'needs-session':
      return '#FFB020';
    case 'needs-link':
      return 'var(--accent)';
    case 'demo':
      return '#9B8AFB';
    case 'unreachable':
      return '#FF5C5C';
    case 'unknown':
      return 'var(--text-muted)';
  }
}

/**
 * One colour per session tone, and `uncertain` is the only one that matters.
 *
 * It is amber and never green, because it is what "you have been here and
 * Astral cannot tell whether you are signed in" looks like — and a green dot
 * beside that sentence would tell a logged-out user they are logged in, which
 * is the exact two-states-one-representation bug `mind.rs:817-830` records.
 */
function sessionColor(tone: SessionTone): string {
  switch (tone) {
    case 'known':
      return '#3DDC84';
    case 'uncertain':
      return '#FFB020';
    case 'none':
      return 'var(--text-muted)';
  }
}

/* ────────────────────────────────────────────────────────────────────
 * The menu
 * ──────────────────────────────────────────────────────────────────── */

const ConnectorsMenu: Component = () => {
  const [open, setOpen] = createSignal(false);
  const [query, setQuery] = createSignal('');

  // Rust's embed provider table. `null` is "has not answered", which is a
  // different fact from "answered with nothing" and is what `resolvePlayback`
  // refuses to turn into a claim either way.
  const [providers, setProviders] = createSignal<readonly EmbedProvider[] | null>(null);
  const [providerError, setProviderError] = createSignal<string | null>(null);

  // The per-domain session signal. `null` until it has been asked for; after
  // that it is always a report, and an unavailable one carries its reason.
  const [sessions, setSessions] = createSignal<SiteSessionReport | null>(null);

  // The Mini TV row awaiting a pasted link, and what was typed into it.
  const [linkFor, setLinkFor] = createSignal<string | null>(null);
  const [linkValue, setLinkValue] = createSignal('');
  const [linkError, setLinkError] = createSignal<string | null>(null);

  /**
   * The row whose app window Rust refused, and the sentence it refused with.
   *
   * Keyed by row because the menu stays open on failure: `streaming_app_open`
   * rejects with a string already written for a human, and the one place that
   * sentence is worth anything is under the button that produced it. A thrown
   * error swallowed into a `console.error` here would be the menu's version of
   * "built, tested, unreachable" — a button that does nothing, silently.
   *
   * Not a record of which windows are *open*: `streaming_app.rs` asks the
   * frontend not to keep one, because a second call focuses the existing window
   * and Tauri's registry is the single copy of that fact.
   */
  const [appError, setAppError] = createSignal<{ key: string; message: string } | null>(null);

  // The "open something new" field.
  const [siteValue, setSiteValue] = createSignal('');

  let searchRef: HTMLInputElement | undefined;

  useBrowserBlocker('connectors-menu', open);

  /* ── Loading ──────────────────────────────────────────────────── */

  function loadProviders(): void {
    setProviderError(null);
    embedProviders()
      .then((next) => setProviders(next))
      .catch((error: unknown) => {
        // Left at `null`, not set to `[]`. An empty array would say "the
        // registry carries no providers", which would downgrade YouTube and
        // Twitch to browser-only rows on the strength of a failed fetch.
        setProviders(null);
        setProviderError(error instanceof Error ? error.message : String(error));
      });
  }

  /**
   * The domains this menu is about to render a session state for.
   *
   * `browser_session_probe` is **query-by-domain** — it answers only about what
   * it is asked, in the order asked — so this is not a convenience, it is the
   * argument. A domain left out of it comes back absent, and
   * `lib/site-sessions.ts` reads an absent domain as `not-probed`, which is a
   * named defect rather than a cheerful "never opened". So the list handed to
   * Rust and the list drawn on screen are the same list, read from the same
   * table, and `sessionProbeDomains` is exported-by-reading in the client spec
   * to assert exactly that.
   *
   * Only the streaming family: it is the only one whose rows carry a session
   * state. Visited sites draw visit counts, which they already have.
   */
  const sessionProbeDomains = (): string[] => STREAMING_SERVICES.map((s) => s.domain);

  /**
   * Ask Rust which of those domains hold data, and where it can tell, whether
   * there is a session.
   *
   * Never rejects: `siteSessions` resolves into `{ available: false, reason }`
   * for a command that is missing, failing or answering with a shape that
   * disagrees. A build without the Rust side is not a failure the user can fix,
   * and every row falls back to "Astral cannot report sign-in state", which the
   * row says in words rather than guessing one of the other five verdicts.
   */
  function loadSessions(): void {
    siteSessions(sessionProbeDomains())
      .then((report) => setSessions(report))
      .catch((error: unknown) => {
        setSessions({
          available: false,
          reason: error instanceof Error ? error.message : String(error),
        });
      });
  }

  function reload(): void {
    // The provider table is a compile-time registry in Rust and is only
    // re-fetched when it previously *failed* — a retry of a bad merge.
    if (providerError() || providers() === null) {
      resetEmbedProviders();
      loadProviders();
    }
    // Sessions are the opposite: they change while the app runs, and being
    // right about them now is the entire reason the row exists.
    resetSiteSessions();
    loadSessions();
  }

  /**
   * Load when the menu opens, and only then.
   *
   * `untrack` is load-bearing, not tidiness. `reload()` reads `providerError()`
   * and `providers()` to decide whether the provider table is worth re-fetching,
   * and it also *writes* both. Tracked, that is a loop: a failed table sets the
   * error, the effect re-runs because it read the error, the retry clears the
   * error, the effect re-runs again — a retry storm against Rust for as long as
   * the menu is open, with the error box blinking in and out so that the one
   * thing the user needed to see was the thing they could not read.
   *
   * This was not theoretical. It is what the first run of this menu did.
   */
  createEffect(() => {
    if (!open()) return;
    untrack(() => reload());
  });

  /* ── Opening and closing ──────────────────────────────────────── */

  function show(): void {
    setOpen(true);
    setQuery('');
    setLinkFor(null);
    setLinkError(null);
    // A refusal from a previous visit is stale the moment the menu reopens —
    // the window system may well say yes this time.
    setAppError(null);
    setTimeout(() => searchRef?.focus(), 60);
  }

  function hide(): void {
    setOpen(false);
    setLinkFor(null);
    setLinkValue('');
    setLinkError(null);
    setAppError(null);
    setSiteValue('');
  }

  onMount(() => {
    const onOpenRequest = (): void => show();
    window.addEventListener(OPEN_CONNECTORS_EVENT, onOpenRequest);

    const onKey = (e: KeyboardEvent): void => {
      // ⌘J / Ctrl+J. Checked against every other global shortcut in the app
      // before being picked: ⌘L is the URL pill (`Topbar`), ⌘T a new browser
      // panel (`App.tsx`), ⌘K the command bar, ⌘Z the canvas arrangement undo,
      // and the Mini TV's own shortcuts are bare keys that refuse any modifier
      // (`components/video/shortcuts.ts`). J was free.
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        if (open()) hide();
        else show();
      }
      if (e.key === 'Escape' && open()) {
        e.preventDefault();
        hide();
      }
    };
    window.addEventListener('keydown', onKey);

    onCleanup(() => {
      window.removeEventListener(OPEN_CONNECTORS_EVENT, onOpenRequest);
      window.removeEventListener('keydown', onKey);
    });
  });

  /* ── Rows ─────────────────────────────────────────────────────── */

  const streamingOf = (key: string): StreamingService | undefined =>
    STREAMING_SERVICES.find((s) => `streaming:${s.id}` === key);

  /**
   * "More sources" is the registry minus what streaming already claimed.
   *
   * Subtraction rather than a second hand-written list, so a provider Rust adds
   * tomorrow shows up here on its own instead of silently belonging to neither
   * section.
   */
  const moreProviders = (): EmbedProvider[] => unclaimedProviders(providers() ?? []);

  const allRows = (): ConnectorRow[] => [
    ...streamingRows(STREAMING_SERVICES, providers(), sessions()),
    ...minitvRows(moreProviders()),
    ...browserRows(visitedSites()),
  ];

  const rowsFor = (family: ConnectorFamily): ConnectorRow[] =>
    filterRows(allRows().filter((r) => r.family === family), query());

  /* ── Actions ──────────────────────────────────────────────────── */

  /** A browser panel, which is the honest route for six of the eight. */
  function openSite(url: string): void {
    if (!url.trim()) return;
    dataStore.spawnBrowserPanel(url.trim());
    hide();
  }

  function openStreamingSite(row: ConnectorRow): void {
    const service = streamingOf(row.key);
    if (service) openSite(service.url);
  }

  /**
   * Inside Astral — the primary, and the answer to the correction that
   * followed the app window working.
   *
   * *"uff casi solo que lo abrio en una nueva venta tiene que abrirse como
   * componente de astral no abrir unannueva ventana"*: the window was right
   * about everything except being a window. So this spawns a `kind:
   * 'streaming'` panel and `components/streaming/StreamingPanelBody.tsx`
   * mounts the service into it.
   *
   * ## Why this does not call `streaming_app_mount` itself
   *
   * The command needs `x, y, w, h` — the frame to attach the child webview at —
   * and this menu has no idea where the panel will be until the panel has been
   * laid out and measured. `BrowserPanelBody` has the same shape for the same
   * reason: the surface that owns the placeholder is the only thing that can
   * answer "where". A geometry guessed here would be a webview in the wrong
   * place on the first frame, which on this surface is not cosmetic — the
   * clip rule hides a webview that overhangs the canvas.
   *
   * ## And why there is no error branch here
   *
   * There is nothing to catch. The mount happens one layer down and
   * `store/streaming.ts` keeps Rust's refusal sentence, which the surface
   * renders where the player would have been. A failure therefore lands on the
   * panel the user just opened rather than in a menu that has closed — the
   * opposite of `openStreamingApp` below, which awaits precisely because *it*
   * is the thing that would close too early.
   */
  function openStreamingMounted(row: ConnectorRow): void {
    const service = streamingOf(row.key);
    if (!service) return;
    setAppError(null);
    dataStore.spawnStreamingPanel(service.id, service.name);
    hide();
  }

  /**
   * The app window — what the user asked this feature to be.
   *
   * *"no creo que haga streaming como app y es lo que necesito que sea como app
   * no pagina web"*: they pressed a streaming row, got a floating panel with a
   * URL bar, and read it as a web page. `streaming_app_open` is the answer —
   * its own Astral window, no chrome, the service in the title, fullscreen,
   * their existing session.
   *
   * Three things this deliberately does:
   *
   *  • passes `service.id` and nothing else. Rust owns the table, so the id is
   *    the only way in and a URL is not a parameter this command has;
   *  • **awaits before hiding.** Closing the menu first would throw the
   *    refusal sentence into a menu that no longer exists, and the user would
   *    be left pressing a button that appears to do nothing — which is the
   *    exact defect class this project has logged fifteen times;
   *  • keeps no note of what it opened. A second press focuses the window Rust
   *    already built.
   */
  async function openStreamingApp(row: ConnectorRow): Promise<void> {
    const service = streamingOf(row.key);
    if (!service) return;
    setAppError(null);
    try {
      await streamingAppOpen(service.id);
      hide();
    } catch (e) {
      // Rust's own sentence, shown as-is — it names either the id it does not
      // know or what the window system refused.
      setAppError({
        key: row.key,
        message: t('connectors.streaming.app_failed', {
          service: service.name,
          error: e instanceof Error ? e.message : String(e),
        }),
      });
    }
  }

  /** The link is parsed by the parser that already exists. */
  function playPastedLink(row: ConnectorRow): void {
    const url = linkValue().trim();
    if (!url) return;
    if (!isPlayableLink(url)) {
      // Named rather than silently opened in a browser panel: the user pressed
      // a Mini TV action, and a surprise browser window is not what they asked
      // for. `playableChannel` owns every URL shape Astral recognises, so this
      // sentence is the registry's answer, not a guess made here.
      setLinkError(t('connectors.minitv.unrecognised', { provider: row.name }));
      return;
    }
    setLinkError(null);
    performLinkAction('minitv', { url });
    hide();
  }

  /** Open the link field for a row that needs one. */
  function askForLink(row: ConnectorRow): void {
    setLinkError(null);
    setLinkValue('');
    setLinkFor(linkFor() === row.key ? null : row.key);
  }

  function activate(row: ConnectorRow): void {
    switch (row.family) {
      case 'streaming': {
        // `needs-link` is the Mini TV branch: the row has no video in it, so
        // pressing it opens the field that will. Everything else opens the
        // service *inside* Astral — and `needs-link` is exactly the set of rows
        // that carry `mountKey`, so those two offer the mounted surface on a
        // button of their own instead of losing it.
        if (row.readiness === 'needs-link') askForLink(row);
        else openStreamingMounted(row);
        return;
      }
      case 'minitv':
        askForLink(row);
        return;
      case 'browser': {
        const site = visitedSites().find((s) => `browser:${s.host}` === row.key);
        if (site) openSite(site.url);
        return;
      }
      case 'uadp':
        // Not drawn by this menu any more — see Settings → Services.
        return;
    }
  }

  function activateSecondary(row: ConnectorRow): void {
    if (row.family === 'streaming') openStreamingSite(row);
  }

  /**
   * The `mountKey` button — the mounted surface on a row whose primary is the
   * Mini TV.
   *
   * Same function the primary calls on the other six, so there is one path to
   * `streaming_app_mount` and not two that can drift.
   */
  function activateMount(row: ConnectorRow): void {
    if (row.family === 'streaming') openStreamingMounted(row);
  }

  /**
   * The `appKey` button — the service in a window of its own, on every row.
   *
   * No longer any row's primary, and that is the point: the window works and is
   * measured, so it is not being thrown away, but *"tiene que abrirse como
   * componente de astral"* means it is not what a press should land on.
   */
  function activateApp(row: ConnectorRow): void {
    if (row.family === 'streaming') void openStreamingApp(row);
  }

  /* ── Pieces ───────────────────────────────────────────────────── */

  /**
   * The brand mark, from the one resolver this app has.
   *
   * No artwork for any streaming brand is in `provider-logos.tsx` today, so
   * every one of these draws the coloured initial `providerMark` falls back to.
   * That is deliberate: a second logo table, or a favicon fetched from the
   * brand's own server on every paint, would both be new mechanisms where one
   * already exists.
   *
   * ## The colour is the brand's, and that is the whole fix
   *
   * The initial used to be painted by `hashColor`, so Netflix was a purple N,
   * Prime Video a green P and Disney+ a magenta D. In a menu whose job is
   * letting someone find a brand at a glance, a wrong-coloured initial is worse
   * than useless — people scan for Netflix red. `provider-icon.ts`'s `KNOWN`
   * table now has an entry per streaming brand, so the letter arrives on the
   * brand's own colour and nothing in this component changed to get it.
   *
   * ## The ring
   *
   * `box-shadow`, not `border`, so it costs no layout — and two rings, not one,
   * because a single themed token cannot do this job. Apple TV+'s mark is
   * `#16161A`: against the dark surface it is a near-black square on a
   * near-black background and it needs a *light* edge, while against the light
   * theme it needs nothing. The reverse is true of a bright mark on the light
   * theme. So the inset rim is white and the outer ring is black, each at a low
   * alpha: whichever one is against its own background disappears, and the
   * other draws the edge. No new theme token, and correct in both themes
   * without either theme knowing about it.
   *
   * `var(--border-subtle)` was the first attempt and it is `rgba(255,255,255,
   * 0.06)` in the dark theme, which is not an edge — the Apple TV+ square
   * simply had no outline.
   */
  const Mark: Component<{ seed: string }> = (p) => {
    const mark = () => providerMark(p.seed);
    return (
      <span
        aria-hidden="true"
        style={{
          display: 'inline-flex',
          'align-items': 'center',
          'justify-content': 'center',
          width: '22px',
          height: '22px',
          'border-radius': '6px',
          background: mark().color,
          'box-shadow': 'inset 0 0 0 1px rgba(255,255,255,0.22), 0 0 0 1px rgba(0,0,0,0.3)',
          // Not hardcoded white. Prime Video's `#00A8E1` and Crunchyroll's
          // `#F47521` are their real brand colours and both are far too light
          // to carry a white letter; `providerMark` flips the ink rather than
          // distorting the brand. See `provider-mark.ts`.
          color: mark().ink,
          'font-size': '11px',
          'font-weight': '700',
          'line-height': '1',
          'flex-shrink': '0',
        }}
      >
        <Show when={mark().logo} fallback={mark().badge.letter}>
          {(logo) => <Dynamic component={logo().Icon} size={13} />}
        </Show>
      </span>
    );
  };

  /**
   * Whether the user has a session, in the words `lib/site-sessions.ts` chose.
   *
   * Six possible sentences, never two. The ones that earn the extra four are
   * "Astral looked for this service's sign-in cookie and did not find it" and
   * "Astral has no way to tell for this service" — which are different
   * admissions, are both neither signed in nor signed out, and are both painted
   * amber so neither can be mistaken for either.
   *
   * It sits inside the row's text column, directly under the domain, because it
   * is the one line that differs per row. It used to sit below a four-line row
   * of boilerplate, which is where a reader stops looking.
   */
  const SessionLine: Component<{ row: ConnectorRow }> = (p) => (
    <div
      // The whole argument, one hover away. The row draws the short verdict;
      // `sessionDetailKey` is why it says that and what it refuses to claim.
      // The first version of this copy put all of it on the row, which wrapped
      // to three lines on five of the eight services and rebuilt the wall of
      // repeated text this menu was being cleaned up to remove.
      title={p.row.sessionDetailKey ? t(p.row.sessionDetailKey) : undefined}
      style={{
        display: 'flex',
        'align-items': 'baseline',
        gap: '5px',
        'margin-top': '3px',
        cursor: p.row.sessionDetailKey ? 'help' : 'default',
      }}
    >
      <span
        style={{
          width: '5px',
          height: '5px',
          'border-radius': '50%',
          background: sessionColor(p.row.sessionTone!),
          'flex-shrink': '0',
          transform: 'translateY(-2px)',
        }}
      />
      <span
        style={{
          'font-size': 'var(--font-caption)',
          color: sessionColor(p.row.sessionTone!),
          'line-height': '1.5',
          overflow: 'hidden',
          'text-overflow': 'ellipsis',
          'white-space': 'nowrap',
        }}
      >
        {t(p.row.sessionKey!)}
      </span>
    </div>
  );

  const Row: Component<{ row: ConnectorRow; seed?: string }> = (p) => (
    <div
      style={{
        display: 'flex',
        'flex-direction': 'column',
        gap: '6px',
        padding: '10px 12px',
        'border-radius': '10px',
        border: '1px solid var(--border-subtle)',
        background: 'var(--surface-1)',
      }}
    >
      {/*
        `flex-start`, not `center`. The text column is three lines now (name,
        domain, session state) and centring put the brand mark level with the
        session sentence instead of with the name it belongs to — which reads
        as a mark attached to the wrong thing.
      */}
      <div style={{ display: 'flex', 'align-items': 'flex-start', gap: '10px' }}>
        <Show when={p.seed}>{(seed) => <Mark seed={seed()} />}</Show>
        <span
          title={t(readinessKey(p.row.readiness))}
          style={{
            width: '7px',
            height: '7px',
            'border-radius': '50%',
            background: readinessColor(p.row.readiness),
            'flex-shrink': '0',
            'margin-top': '8px',
          }}
        />
        <div style={{ 'min-width': '0', flex: '1' }}>
          <div
            style={{
              'font-size': 'var(--font-small)',
              'font-weight': '500',
              color: 'var(--text-primary)',
              overflow: 'hidden',
              'text-overflow': 'ellipsis',
              'white-space': 'nowrap',
            }}
          >
            {p.row.name}
          </div>
          <div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>
            {t(p.row.subtitleKey, p.row.subtitleParams)}
          </div>

          {/* The one line that differs per row. See `SessionLine`. */}
          <Show when={p.row.sessionKey && p.row.sessionTone}>
            <SessionLine row={p.row} />
          </Show>

          {/*
            How it plays — only when this row has something of its own to say.
            Six of the eight play the same way and that sentence is the family's,
            said once in `connectors.streaming.body`; it used to be repeated on
            every one of the six, which pushed each row to four lines and buried
            the session line above. What survives here is a Mini TV (a genuinely
            different capability, and the two differ from each other), or a Mini
            TV claim the registry has not confirmed. Leaving "Astral frames this"
            and "Astral opens the site and you sign in" indistinguishable would
            be the row claiming an integration Astral has not built — which the
            family paragraph is what prevents.
          */}
          <Show when={p.row.playKey}>
            <div
              style={{
                'font-size': 'var(--font-caption)',
                color: 'var(--text-secondary, var(--text-muted))',
                'line-height': '1.5',
                'margin-top': '2px',
              }}
            >
              {t(p.row.playKey!, p.row.playParams)}
            </div>
          </Show>
        </div>

        {/* What the registry said about this row. */}
        <div style={{ display: 'flex', gap: '4px', 'flex-wrap': 'wrap', 'justify-content': 'flex-end' }}>
          <For each={p.row.badgeKeys}>
            {(key) => (
              <span
                style={{
                  'font-size': '9px',
                  padding: '1px 5px',
                  'border-radius': '4px',
                  background: 'var(--border-subtle)',
                  color: 'var(--text-muted)',
                  'white-space': 'nowrap',
                }}
              >
                {t(key)}
              </span>
            )}
          </For>
        </div>

        <span
          style={{
            'font-size': '9px',
            color: readinessColor(p.row.readiness),
            'white-space': 'nowrap',
          }}
        >
          {t(readinessKey(p.row.readiness))}
        </span>

        <Show
          when={p.row.actionKey}
          fallback={
            /* No action, so no button. The sentence says why instead — see
               `ConnectorRow.actionKey`. */
            <span style={{ 'font-size': '9px', color: 'var(--text-ghost, var(--text-muted))' }}>
              {t('connectors.no_action')}
            </span>
          }
        >
          <button
            onClick={() => activate(p.row)}
            style={{
              padding: '4px 10px',
              'border-radius': '7px',
              border: '1px solid var(--border-subtle)',
              background: 'var(--surface-2)',
              color: 'var(--text-primary)',
              'font-size': 'var(--font-caption)',
              'font-family': 'inherit',
              cursor: 'pointer',
              'flex-shrink': '0',
            }}
          >
            {t(p.row.actionKey!)}
          </button>
        </Show>
      </div>

      {/* The caveat this row has to state, when it has one. */}
      <Show when={p.row.blockedKey}>
        <div
          style={{
            'font-size': 'var(--font-caption)',
            color: '#FFB020',
            'line-height': '1.5',
          }}
        >
          {t(p.row.blockedKey!, p.row.blockedParams)}
        </div>
      </Show>

      {/* Inside Astral, on the rows whose primary is the Mini TV. Drawn first
          of the extra ways in, and with a solid border, because of the four it
          is the one the user asked for by name. */}
      <Show when={p.row.mountKey}>
        <button
          onClick={() => activateMount(p.row)}
          style={{
            'align-self': 'flex-start',
            padding: '3px 8px',
            'border-radius': '6px',
            border: '1px solid var(--border-subtle)',
            background: 'var(--surface-2)',
            color: 'var(--text-primary)',
            'font-size': 'var(--font-caption)',
            'font-family': 'inherit',
            cursor: 'pointer',
          }}
        >
          {t(p.row.mountKey!)}
        </button>
      </Show>

      {/* The same service in a window of its own — on every row, and never the
          primary any more. Drawn below the mounted surface and above the
          browser panel, which is the order of how much each one is "the app":
          inside Astral, its own window, the full site. The label carries the
          word "window" in both languages precisely so this and the one above
          can never read as the same button. */}
      <Show when={p.row.appKey}>
        <button
          onClick={() => activateApp(p.row)}
          style={{
            'align-self': 'flex-start',
            padding: '3px 8px',
            'border-radius': '6px',
            border: '1px solid var(--border-subtle)',
            background: 'transparent',
            color: 'var(--text-secondary, var(--text-muted))',
            'font-size': 'var(--font-caption)',
            'font-family': 'inherit',
            cursor: 'pointer',
          }}
        >
          {t(p.row.appKey!)}
        </button>
      </Show>

      {/* Rust refused to open the window, in Rust's own words. */}
      <Show when={appError()?.key === p.row.key}>
        <div style={{ 'font-size': 'var(--font-caption)', color: '#FF5C5C', 'line-height': '1.5' }}>
          {appError()!.message}
        </div>
      </Show>

      {/* The second honest way in — the full site, in a browser panel. */}
      <Show when={p.row.secondaryKey}>
        <button
          onClick={() => activateSecondary(p.row)}
          style={{
            'align-self': 'flex-start',
            padding: '3px 8px',
            'border-radius': '6px',
            border: '1px solid var(--border-subtle)',
            background: 'transparent',
            color: 'var(--text-secondary, var(--text-muted))',
            'font-size': 'var(--font-caption)',
            'font-family': 'inherit',
            cursor: 'pointer',
          }}
        >
          {t(p.row.secondaryKey!)}
        </button>
      </Show>

      {/* A provider row cannot play anything until it is given a link. */}
      <Show when={linkFor() === p.row.key}>
        <div style={{ display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
          <div style={{ display: 'flex', gap: '6px' }}>
            <input
              type="text"
              autofocus
              value={linkValue()}
              onInput={(e) => setLinkValue(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  playPastedLink(p.row);
                }
              }}
              placeholder={t('connectors.minitv.link_placeholder', { provider: p.row.name })}
              style={{
                flex: '1',
                padding: '6px 9px',
                background: 'var(--input-bg-rest)',
                border: '1px solid var(--input-border-rest)',
                'border-radius': '7px',
                color: 'var(--text-primary)',
                'font-size': 'var(--font-caption)',
                'font-family': 'inherit',
                outline: 'none',
              }}
            />
            <button
              onClick={() => playPastedLink(p.row)}
              style={{
                padding: '4px 10px',
                'border-radius': '7px',
                border: '1px solid var(--accent)',
                background: 'var(--accent-bg, transparent)',
                color: 'var(--accent)',
                'font-size': 'var(--font-caption)',
                'font-family': 'inherit',
                cursor: 'pointer',
              }}
            >
              {t('connectors.minitv.play')}
            </button>
          </div>
          <div style={{ 'font-size': '9px', color: 'var(--text-muted)' }}>
            {t('connectors.minitv.link_hint')}
          </div>
          <Show when={linkError()}>
            <div style={{ 'font-size': 'var(--font-caption)', color: '#FF5C5C' }}>{linkError()}</div>
          </Show>
        </div>
      </Show>
    </div>
  );

  const SectionHeader: Component<{ titleKey: string; bodyKey: string; count: number }> = (p) => (
    <div style={{ display: 'flex', 'flex-direction': 'column', gap: '2px', 'margin-top': '4px' }}>
      <div style={{ display: 'flex', 'align-items': 'baseline', gap: '6px' }}>
        <span
          style={{
            'font-size': 'var(--font-small)',
            'font-weight': 'var(--font-weight-bold)',
            color: 'var(--text-primary)',
          }}
        >
          {t(p.titleKey)}
        </span>
        <span style={{ 'font-size': '9px', color: 'var(--text-muted)' }}>{p.count}</span>
      </div>
      <p style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', margin: '0', 'line-height': '1.5' }}>
        {t(p.bodyKey)}
      </p>
    </div>
  );

  /** A loud, specific failure from a Rust table. Never a silent empty list. */
  const TableFailure: Component<{ message: string; onRetry: () => void }> = (p) => (
    <div
      style={{
        display: 'flex',
        'flex-direction': 'column',
        gap: '6px',
        padding: '10px 12px',
        'border-radius': '10px',
        border: '1px solid rgba(255,92,92,0.3)',
        background: 'rgba(255,92,92,0.06)',
      }}
    >
      <div style={{ 'font-size': 'var(--font-caption)', color: '#FF8A8A', 'line-height': '1.6' }}>
        {p.message}
      </div>
      <button
        onClick={p.onRetry}
        style={{
          'align-self': 'flex-start',
          padding: '3px 9px',
          'border-radius': '6px',
          border: '1px solid rgba(255,92,92,0.4)',
          background: 'transparent',
          color: '#FF8A8A',
          'font-size': 'var(--font-caption)',
          'font-family': 'inherit',
          cursor: 'pointer',
        }}
      >
        {t('connectors.retry')}
      </button>
    </div>
  );

  const Note: Component<{ text: string }> = (p) => (
    <div
      style={{
        padding: '9px 11px',
        'border-radius': '9px',
        border: '1px solid var(--border-subtle)',
        background: 'var(--surface-1)',
        'font-size': 'var(--font-caption)',
        color: 'var(--text-muted)',
        'line-height': '1.6',
      }}
    >
      {p.text}
    </div>
  );

  /** The seed `providerMark` resolves a streaming row's mark from. */
  const seedFor = (row: ConnectorRow): string | undefined =>
    row.family === 'streaming' ? row.key.slice('streaming:'.length) : undefined;

  /* ── Render ───────────────────────────────────────────────────── */

  return (
    <>
      {/* The pill in the topbar. ⌘L's neighbour, and the same shape. */}
      <div
        data-tour="connectors"
        onClick={show}
        title={t('topbar.connectors.tip')}
        style={{
          display: 'flex',
          'align-items': 'center',
          gap: '6px',
          padding: '3px 9px',
          'border-radius': '999px',
          background: 'var(--surface-1)',
          border: '1px solid var(--border-subtle)',
          cursor: 'pointer',
          'margin-left': '4px',
          transition: 'all 200ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
      >
        {/* A screen with a play mark on it: what this menu is now about. */}
        <svg
          width="11"
          height="11"
          viewBox="0 0 24 24"
          fill="none"
          stroke="var(--text-muted)"
          stroke-width="1.8"
          stroke-linecap="round"
          stroke-linejoin="round"
          style={{ 'flex-shrink': '0' }}
        >
          <rect x="2" y="4" width="20" height="14" rx="2" />
          <path d="M8 21h8" />
          <path d="M10 8.5v5l4-2.5z" />
        </svg>
        <div
          style={{
            display: 'flex',
            'align-items': 'center',
            gap: '6px',
            'font-size': '10px',
            color: 'var(--text-muted)',
            'font-weight': '500',
          }}
        >
          <span>{t('topbar.connectors.label')}</span>
          <span
            style={{
              padding: '1px 4px',
              'border-radius': '3px',
              background: 'var(--border-subtle)',
              color: 'var(--text-ghost)',
              'font-size': '9px',
              'font-family': 'ui-monospace, monospace',
            }}
          >
            ⌘J
          </span>
        </div>
      </div>

      <Show when={open()}>
        <div
          onClick={hide}
          style={{
            position: 'fixed',
            inset: '0',
            background: 'rgba(0,0,0,0.45)',
            'z-index': '9996',
            'backdrop-filter': 'blur(2px)',
          }}
        />
        <div
          role="dialog"
          aria-label={t('connectors.title')}
          style={{
            position: 'fixed',
            top: '48px',
            left: '50%',
            transform: 'translateX(-50%)',
            width: '720px',
            'max-width': 'calc(100vw - 32px)',
            'max-height': 'calc(100vh - 96px)',
            'z-index': '9997',
            display: 'flex',
            'flex-direction': 'column',
            background: 'var(--bg)',
            border: '1px solid var(--border-subtle)',
            'border-radius': '14px',
            'box-shadow': '0 24px 60px rgba(0,0,0,0.5)',
            overflow: 'hidden',
          }}
        >
          {/* Header */}
          <div
            style={{
              padding: '14px 18px 10px',
              'border-bottom': '1px solid var(--border-subtle)',
              'flex-shrink': '0',
              display: 'flex',
              'flex-direction': 'column',
              gap: '8px',
            }}
          >
            <div style={{ display: 'flex', 'align-items': 'center', gap: '8px' }}>
              <span
                style={{
                  'font-size': 'var(--font-body)',
                  'font-weight': 'var(--font-weight-bold)',
                  color: 'var(--text-primary)',
                  flex: '1',
                }}
              >
                {t('connectors.title')}
              </span>
              <button
                onClick={hide}
                title={t('connectors.close')}
                aria-label={t('connectors.close')}
                style={{
                  background: 'rgba(255,255,255,0.06)',
                  border: '1px solid rgba(255,255,255,0.08)',
                  'border-radius': '8px',
                  cursor: 'pointer',
                  color: 'var(--text-muted)',
                  padding: '4px 8px',
                  display: 'flex',
                }}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </div>
            <p
              style={{
                'font-size': 'var(--font-caption)',
                color: 'var(--text-muted)',
                margin: '0',
                'line-height': '1.55',
              }}
            >
              {t('connectors.subtitle')}
            </p>
            <input
              ref={searchRef}
              type="text"
              value={query()}
              onInput={(e) => setQuery(e.currentTarget.value)}
              placeholder={t('connectors.search_placeholder')}
              style={{
                padding: '7px 10px',
                background: 'var(--input-bg-rest)',
                border: '1px solid var(--input-border-rest)',
                'border-radius': '8px',
                color: 'var(--text-primary)',
                'font-size': 'var(--font-small)',
                'font-family': 'inherit',
                outline: 'none',
              }}
            />
          </div>

          {/* Families */}
          <div
            style={{
              flex: '1',
              overflow: 'auto',
              padding: '14px 18px 18px',
              display: 'flex',
              'flex-direction': 'column',
              gap: '10px',
            }}
          >
            {/* ── A. Streaming ────────────────────────────────── */}
            <SectionHeader
              titleKey="connectors.streaming.title"
              bodyKey="connectors.streaming.body"
              count={rowsFor('streaming').length}
            />
            {/*
              Said once, at the top of the family, rather than on each of eight
              rows: Astral can only report a session where it can read one, and
              a build with no `browser_session_probe` command has no signal at
              all. The rows still say `no-information` individually; this names
              why, and carries the parser's own sentence when the mismatch is a
              shape disagreement rather than a missing command.
            */}
            <Show when={sessions() && !sessions()!.available}>
              {/*
                The reason is appended rather than swallowed. `site-sessions.ts`
                puts the parser's mismatch sentence there — "probe 2 has
                `signed_in: "yes"`, which is neither a boolean nor null" — and a
                contract break that only ever reaches a `tracing::warn` nobody
                reads is a contract break that ships.
              */}
              <Note
                text={`${t('connectors.session.unavailable_note')} ${
                  (sessions() as { available: false; reason: string }).reason
                }`}
              />
            </Show>
            <Show when={providerError()}>
              <TableFailure
                message={providerError()!}
                onRetry={() => {
                  resetEmbedProviders();
                  loadProviders();
                }}
              />
            </Show>
            <For each={rowsFor('streaming')}>
              {(row) => <Row row={row} seed={seedFor(row)} />}
            </For>

            {/* ── B. More sources ─────────────────────────────── */}
            <SectionHeader
              titleKey="connectors.minitv.title"
              bodyKey="connectors.minitv.body"
              count={rowsFor('minitv').length}
            />
            <For each={rowsFor('minitv')}>{(row) => <Row row={row} />}</For>

            {/* ── C. Your sites ───────────────────────────────── */}
            <SectionHeader
              titleKey="connectors.browser.title"
              bodyKey="connectors.browser.body"
              count={rowsFor('browser').length}
            />
            <div style={{ display: 'flex', gap: '6px' }}>
              <input
                type="text"
                value={siteValue()}
                onInput={(e) => setSiteValue(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    openSite(siteValue());
                  }
                }}
                placeholder={t('connectors.browser.placeholder')}
                style={{
                  flex: '1',
                  padding: '7px 10px',
                  background: 'var(--input-bg-rest)',
                  border: '1px solid var(--input-border-rest)',
                  'border-radius': '8px',
                  color: 'var(--text-primary)',
                  'font-size': 'var(--font-small)',
                  'font-family': 'inherit',
                  outline: 'none',
                }}
              />
              <button
                onClick={() => openSite(siteValue())}
                style={{
                  padding: '5px 12px',
                  'border-radius': '8px',
                  border: '1px solid var(--accent)',
                  background: 'transparent',
                  color: 'var(--accent)',
                  'font-size': 'var(--font-caption)',
                  'font-family': 'inherit',
                  cursor: 'pointer',
                }}
              >
                {t('connectors.browser.open')}
              </button>
            </div>
            <Show
              when={rowsFor('browser').length > 0}
              fallback={<Note text={t('connectors.browser.empty')} />}
            >
              <For each={rowsFor('browser')}>
                {(row) => (
                  <div style={{ display: 'flex', 'align-items': 'stretch', gap: '6px' }}>
                    <div style={{ flex: '1', 'min-width': '0' }}>
                      <Row row={row} />
                    </div>
                    <button
                      onClick={() => forgetSite(row.key.slice('browser:'.length))}
                      title={t('connectors.browser.forget')}
                      aria-label={t('connectors.browser.forget')}
                      style={{
                        padding: '0 8px',
                        'border-radius': '8px',
                        border: '1px solid var(--border-subtle)',
                        background: 'transparent',
                        color: 'var(--text-muted)',
                        cursor: 'pointer',
                        'flex-shrink': '0',
                      }}
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <path d="M18 6 6 18M6 6l12 12" />
                      </svg>
                    </button>
                  </div>
                )}
              </For>
            </Show>

            {/*
              Where the UADP services went, and a way to get there. Said in the
              menu they used to live in, because a feature that moves without a
              forwarding address is a feature the user concludes was deleted —
              and a forwarding address that cannot be pressed is the same thing
              one step slower.
            */}
            <div
              style={{
                padding: '9px 11px',
                'border-radius': '9px',
                border: '1px solid var(--border-subtle)',
                background: 'var(--surface-1)',
                display: 'flex',
                'flex-direction': 'column',
                gap: '6px',
              }}
            >
              <div
                style={{
                  'font-size': 'var(--font-caption)',
                  color: 'var(--text-muted)',
                  'line-height': '1.6',
                }}
              >
                {t('connectors.uadp.moved')}
              </div>
              <button
                onClick={() => {
                  openSettingsTab(OPEN_SETTINGS_EVENT, 'services');
                  hide();
                }}
                style={{
                  'align-self': 'flex-start',
                  padding: '3px 8px',
                  'border-radius': '6px',
                  border: '1px solid var(--border-subtle)',
                  background: 'transparent',
                  color: 'var(--text-secondary, var(--text-muted))',
                  'font-size': 'var(--font-caption)',
                  'font-family': 'inherit',
                  cursor: 'pointer',
                }}
              >
                {t('connectors.uadp.moved_action')}
              </button>
            </div>
          </div>
        </div>
      </Show>
    </>
  );
};

export default ConnectorsMenu;
