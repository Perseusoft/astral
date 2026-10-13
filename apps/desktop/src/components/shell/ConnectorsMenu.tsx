/**
 * Conectores — every way Astral can connect to something, in one list.
 *
 * ## The problem this exists to remove
 *
 * To watch something on Crunchyroll, the user had to be *told*: press ⌘L, type
 * the domain. Astral could already do it — `browser_tab_open` opens any URL as
 * a child webview with an honest Safari UA and no allow-list — but a capability
 * that has to be explained does not exist in the product. The same was true of
 * the UADP catalog (reachable only by asking the agent the right question), of
 * the eight Mini TV providers (reachable only by pasting a link you already
 * had) and of BYOK (reachable only if you knew Settings had a second tab).
 *
 * Four capabilities, four different doors, none of them labelled. This is the
 * label.
 *
 * ## What this component is, and is not
 *
 * It is *only* the drawing and the wiring. Every judgement — which family, what
 * state, which sentence — is in `lib/connectors.ts` as pure functions, for the
 * reason `lib/link-open.ts` gives: a decision inside a component is a decision
 * nobody can test, and the interesting part of this menu is entirely decisions.
 *
 * It owns no data. The UADP catalog comes from Rust via
 * `lib/connector-catalog.ts`, the Mini TV providers from Rust via
 * `components/video/embed-providers.ts`, the BYOK table from
 * `lib/byok-providers.ts` (which Settings also reads — one copy), and the sites
 * from `store/visited-sites.ts`. There is no fifth list in this file.
 *
 * Every action it fires already existed: `astral:submit-query`,
 * `dataStore.spawnBrowserPanel`, `performLinkAction`, the settings sheet's own
 * open event. Nothing here is a new path to anything.
 *
 * ## Why the native webviews are blocked while it is open
 *
 * `useBrowserBlocker`. A browser panel is an OS-layer WKWebView and renders
 * *above* all HTML whatever its z-index, so without this the menu would open
 * underneath any open browser panel — invisible, while appearing to do nothing.
 * The settings sheet and the model picker already do this; a full-screen
 * overlay that forgets is not a styling bug, it is an unreachable feature.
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
import { t } from '../../i18n';
import { dataStore } from '../../store/data';
import { useBrowserBlocker } from '../../store/browser';
import { forgetSite, visitedSites } from '../../store/visited-sites';
import { byokLlmHasKey, type ByokProvider } from '../../lib/commands';
import { BYOK_PROVIDERS } from '../../lib/byok-providers';
import {
  connectorCatalog,
  resetConnectorCatalog,
  type ConnectorCatalog,
  type ConnectorService,
} from '../../lib/connector-catalog';
import {
  browserRows,
  byokRows,
  catalogIsLegacy,
  catalogVerdict,
  filterRows,
  minitvRows,
  readinessKey,
  uadpRows,
  type ConnectorFamily,
  type ConnectorReadiness,
  type ConnectorRow,
} from '../../lib/connectors';
import {
  embedProviders,
  resetEmbedProviders,
  type EmbedProvider,
} from '../video/embed-providers';
import { focusByokProvider, OPEN_CONNECTORS_EVENT, openSettingsTab } from '../../lib/connector-intents';
import { OPEN_SETTINGS_EVENT } from '../../lib/tour-steps';
import { performLinkAction } from '../../lib/link-router';
import { isPlayableLink } from '../../lib/minitv-source';

/* ────────────────────────────────────────────────────────────────────
 * Readiness colour
 * ──────────────────────────────────────────────────────────────────── */

/**
 * One colour per state, and a deliberate choice about which ones are green.
 *
 * `unknown` is grey, not green. It is the state a BYOK row has before its
 * keychain check resolves and the state every service has on the legacy
 * catalog command, and painting it with the ready colour would be the row
 * claiming a readiness nobody has checked.
 */
function readinessColor(readiness: ConnectorReadiness): string {
  switch (readiness) {
    case 'ready':
      return '#3DDC84';
    case 'needs-key':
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

/* ────────────────────────────────────────────────────────────────────
 * The menu
 * ──────────────────────────────────────────────────────────────────── */

const ConnectorsMenu: Component = () => {
  const [open, setOpen] = createSignal(false);
  const [query, setQuery] = createSignal('');

  // Family A — the Rust-owned UADP catalog.
  const [catalog, setCatalog] = createSignal<ConnectorCatalog | null>(null);
  const [catalogError, setCatalogError] = createSignal<string | null>(null);

  // Family B — the Rust-owned embed provider table.
  const [providers, setProviders] = createSignal<readonly EmbedProvider[]>([]);
  const [providerError, setProviderError] = createSignal<string | null>(null);

  // Family C — key *presence* only. A map with no entry for a provider means
  // "not checked yet", which `byokRows` renders as `unknown` rather than
  // "needs your key".
  const [byokKeys, setByokKeys] = createSignal<ReadonlyMap<ByokProvider, boolean>>(new Map());

  // The Mini TV row awaiting a pasted link, and what was typed into it.
  const [linkFor, setLinkFor] = createSignal<string | null>(null);
  const [linkValue, setLinkValue] = createSignal('');
  const [linkError, setLinkError] = createSignal<string | null>(null);

  // Family D — the "open something new" field.
  const [siteValue, setSiteValue] = createSignal('');

  let searchRef: HTMLInputElement | undefined;

  useBrowserBlocker('connectors-menu', open);

  /* ── Loading ──────────────────────────────────────────────────── */

  function loadCatalog(): void {
    setCatalogError(null);
    connectorCatalog()
      .then((next) => setCatalog(next))
      .catch((error: unknown) => {
        setCatalog(null);
        // The sentence the catalog module built, verbatim. It names the command
        // and the field, which is the whole point of it.
        setCatalogError(error instanceof Error ? error.message : String(error));
      });
  }

  function loadProviders(): void {
    setProviderError(null);
    embedProviders()
      .then((next) => setProviders(next))
      .catch((error: unknown) => {
        setProviders([]);
        setProviderError(error instanceof Error ? error.message : String(error));
      });
  }

  function loadByokKeys(): void {
    // One `invoke` per provider, which is what the settings panel already does.
    // Each resolves into the map on its own so a single slow or failing check
    // does not hold the other nine at "unknown".
    for (const provider of BYOK_PROVIDERS) {
      byokLlmHasKey(provider.id)
        .then((has) =>
          setByokKeys((prev) => {
            const next = new Map(prev);
            next.set(provider.id, has);
            return next;
          }),
        )
        .catch(() => {
          // A failed check is not a "no". Leaving the entry absent keeps the
          // row at `unknown`, which is the honest reading of a keychain that
          // would not answer — a locked login keyring, a Linux session with no
          // secret service. Telling the user to add a key they may already have
          // added would be worse than saying nothing.
        });
    }
  }

  function reload(): void {
    // The catalog is discovery's live result and can change between opens, so
    // it is re-fetched. The provider table is a compile-time registry in Rust
    // and is only reset when it previously *failed* — a retry of a bad merge.
    resetConnectorCatalog();
    loadCatalog();
    if (providerError() || providers().length === 0) {
      resetEmbedProviders();
      loadProviders();
    }
    loadByokKeys();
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
    setTimeout(() => searchRef?.focus(), 60);
  }

  function hide(): void {
    setOpen(false);
    setLinkFor(null);
    setLinkValue('');
    setLinkError(null);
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

  const serviceOf = (key: string): ConnectorService | undefined =>
    catalog()?.services.find((s) => `uadp:${s.id}` === key);

  const allRows = (): ConnectorRow[] => {
    const c = catalog();
    return [
      ...(c ? uadpRows(c) : []),
      ...minitvRows(providers()),
      ...byokRows(byokKeys()),
      ...browserRows(visitedSites()),
    ];
  };

  const rowsFor = (family: ConnectorFamily): ConnectorRow[] =>
    filterRows(allRows().filter((r) => r.family === family), query());

  /**
   * The sentence about the catalog as a whole, or `null` when there are rows.
   *
   * The `kind` switch is what makes the three states produce three different
   * strings; `catalogVerdict` already decided which, and this only translates.
   */
  const catalogNotice = (): string | null => {
    const c = catalog();
    if (!c) return null;
    const verdict = catalogVerdict(c);
    switch (verdict.kind) {
      case 'ok':
        return null;
      case 'unknown':
        return t(verdict.messageKey, verdict.params);
      default:
        return t(verdict.messageKey);
    }
  };

  /* ── Actions ──────────────────────────────────────────────────── */

  /**
   * Family A. Astral has no "fetch this service" for the client to call — see
   * `lib/service-navigation.ts`, which establishes that activating a UADP
   * destination puts a question to the agent in the user's own words through
   * `astral:submit-query`. This is the same path, naming the service.
   */
  function askForService(row: ConnectorRow): void {
    window.dispatchEvent(
      new CustomEvent('astral:submit-query', {
        detail: { text: t('connectors.uadp.intent', { service: row.name }) },
      }),
    );
    hide();
  }

  function openPublisherSite(row: ConnectorRow): void {
    const service = serviceOf(row.key);
    if (!service || !/^https?:\/\//i.test(service.baseUrl)) return;
    dataStore.spawnBrowserPanel(service.baseUrl);
    hide();
  }

  /** Family B. The link is parsed by the parser that already exists. */
  function playPastedLink(row: ConnectorRow): void {
    const url = linkValue().trim();
    if (!url) return;
    if (!isPlayableLink(url)) {
      // Named rather than silently opened in a browser panel: the user pressed
      // a Mini TV row, and a surprise browser window is not what they asked
      // for. `playableChannel` owns every URL shape Astral recognises, so this
      // sentence is the registry's answer, not a guess made here.
      setLinkError(t('connectors.minitv.unrecognised', { provider: row.name }));
      return;
    }
    setLinkError(null);
    performLinkAction('minitv', { url });
    hide();
  }

  /** Family C. The existing BYOK panel, opened on this provider. */
  function openByokFor(row: ConnectorRow): void {
    const id = row.key.slice('byok:'.length) as ByokProvider;
    focusByokProvider(id);
    openSettingsTab(OPEN_SETTINGS_EVENT, 'keys');
    hide();
  }

  /** Family D. A browser panel, which is the whole family. */
  function openSite(url: string): void {
    if (!url.trim()) return;
    dataStore.spawnBrowserPanel(url.trim());
    hide();
  }

  function activate(row: ConnectorRow): void {
    switch (row.family) {
      case 'uadp':
        askForService(row);
        return;
      case 'minitv':
        // Does not act: it opens the field that will. A provider row has no
        // video in it, and `needs-link` is that fact.
        setLinkError(null);
        setLinkValue('');
        setLinkFor(linkFor() === row.key ? null : row.key);
        return;
      case 'byok':
        openByokFor(row);
        return;
      case 'browser': {
        const site = visitedSites().find((s) => `browser:${s.host}` === row.key);
        if (site) openSite(site.url);
        return;
      }
    }
  }

  /* ── Pieces ───────────────────────────────────────────────────── */

  const Row: Component<{ row: ConnectorRow }> = (p) => (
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
      <div style={{ display: 'flex', 'align-items': 'center', gap: '10px' }}>
        <span
          title={t(readinessKey(p.row.readiness))}
          style={{
            width: '7px',
            height: '7px',
            'border-radius': '50%',
            background: readinessColor(p.row.readiness),
            'flex-shrink': '0',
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
          {/*
            Who signs this, when the manifest said. A third line rather than
            part of the title: one of the fifteen UADP services publishes a
            `provider` block, so a title built on it would read "unidentified
            source" fourteen times (§17.8). The row is titled by `name`, which
            every service has, and this adds to it.

            Both halves are shown — the declared name and the domain it claims —
            because the name alone is unverifiable and the pairing is the only
            thing a reader can eyeball. `providerIdentity` has already refused
            anything less than both.
          */}
          <Show when={p.row.publisher}>
            <div
              style={{
                'font-size': 'var(--font-caption)',
                color: 'var(--text-ghost, var(--text-muted))',
                overflow: 'hidden',
                'text-overflow': 'ellipsis',
                'white-space': 'nowrap',
              }}
            >
              {t('connectors.published_by', {
                publisher: p.row.publisher!.name,
                domain: p.row.publisher!.domain,
              })}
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

      {/* Why there is no button, when there is none. */}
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

      {/* The one honest secondary: open the publisher's own site. */}
      <Show when={p.row.secondaryKey}>
        <button
          onClick={() => openPublisherSite(p.row)}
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
          <path d="M9 2v6M15 2v6M7 8h10v4a5 5 0 0 1-10 0z" />
          <path d="M12 17v5" />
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
            {/* ── A. UADP ─────────────────────────────────────── */}
            <SectionHeader
              titleKey="connectors.uadp.title"
              bodyKey="connectors.uadp.body"
              count={rowsFor('uadp').length}
            />
            <Show when={catalogError()}>
              <TableFailure message={catalogError()!} onRetry={reload} />
            </Show>
            <Show when={catalog() && catalogIsLegacy(catalog()!)}>
              <Note text={t('connectors.uadp.legacy_notice')} />
            </Show>
            {/* The three-way verdict. `empty`, `unreachable` and `unknown` are
                different facts and get different sentences — see
                `catalogVerdict`, and `mind.rs:817-830` for what it cost when
                two of them shared one. */}
            <Show when={catalogNotice()}>
              {(notice) => <Note text={notice()} />}
            </Show>
            <For each={rowsFor('uadp')}>{(row) => <Row row={row} />}</For>

            {/* ── B. Mini TV ──────────────────────────────────── */}
            <SectionHeader
              titleKey="connectors.minitv.title"
              bodyKey="connectors.minitv.body"
              count={rowsFor('minitv').length}
            />
            <Show when={providerError()}>
              <TableFailure
                message={providerError()!}
                onRetry={() => {
                  resetEmbedProviders();
                  loadProviders();
                }}
              />
            </Show>
            <For each={rowsFor('minitv')}>{(row) => <Row row={row} />}</For>

            {/* ── C. BYOK ─────────────────────────────────────── */}
            <SectionHeader
              titleKey="connectors.byok.title"
              bodyKey="connectors.byok.body"
              count={rowsFor('byok').length}
            />
            <For each={rowsFor('byok')}>{(row) => <Row row={row} />}</For>

            {/* ── D. By browser ───────────────────────────────── */}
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
          </div>
        </div>
      </Show>
    </>
  );
};

export default ConnectorsMenu;
