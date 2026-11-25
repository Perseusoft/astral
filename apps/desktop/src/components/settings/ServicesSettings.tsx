/**
 * Settings → Services. The UADP catalog, re-homed from the ⌘J menu.
 *
 * ## Why it moved, and why it was not deleted
 *
 * It headlined the "Conectores" menu, fifteen rows deep (nova, atlas, beacon,
 * echo, flame…), and the user's reading of that menu was:
 *
 *   *"noo lo de conectors era mas enfocado a los servicios de streaming no a
 *   los servicios que tenemos, esta raro eso"*
 *
 * The fifteen are protocol scaffolding. They are not something anybody browses
 * to, and putting them where the user expected Netflix is what made the menu
 * read as wrong.
 *
 * But they are not noise either, and deleting them would have thrown away the
 * only screen in the app that answers three real questions: which services the
 * registry holds, whether discovery **reached** anything this round, and which
 * services declare they need a sign-in Astral has not wired. That is
 * diagnostics, it belongs in Settings, and this is it — the same rows, the same
 * three-way verdict, the same `lib/connectors.ts` judgements, drawn in the
 * settings idiom instead of the menu's.
 *
 * ## It owns no list
 *
 * The catalog comes from Rust through `lib/connector-catalog.ts` and every
 * judgement about a row is `lib/connectors.ts`. Nothing about a UADP service is
 * written down in this file, for the reason `connector-catalog.ts`'s header
 * gives: discovery's result is a *live* fact and a TypeScript copy of it is a
 * second source of truth that goes wrong silently.
 *
 * ## The three-way verdict is the point
 *
 * `mind.rs:817-830` records what it cost when "nothing is registered" and
 * "I reached nothing" shared one representation: a user whose network had eaten
 * every manifest probe got a cheerful chat reply. `catalogVerdict` keeps them
 * apart, plus a third for "nobody said", and this pane renders all three.
 */

import { type Component, For, Show, createEffect, createSignal, onMount } from 'solid-js';
import { t } from '../../i18n';
import { dataStore } from '../../store/data';
import {
  connectorCatalog,
  resetConnectorCatalog,
  type ConnectorCatalog,
  type ConnectorService,
} from '../../lib/connector-catalog';
import {
  catalogIsLegacy,
  catalogVerdict,
  filterRows,
  readinessKey,
  uadpRows,
  type ConnectorReadiness,
  type ConnectorRow,
} from '../../lib/connectors';
import { CLOSE_SETTINGS_EVENT } from '../../lib/tour-steps';
import { Button } from '@astral/astral-ui';
import { SettingsCallout, SettingsGroup, SettingsPage } from './SettingsLayout';

/** Same states as the menu's, drawn with the status tokens so they follow the theme. */
function readinessColor(readiness: ConnectorReadiness): string {
  switch (readiness) {
    case 'ready':
      return 'var(--success)';
    case 'needs-session':
      return 'var(--warning)';
    case 'needs-link':
      return 'var(--accent)';
    case 'demo':
      return 'var(--info)';
    case 'unreachable':
      return 'var(--danger)';
    case 'unknown':
      return 'var(--text-muted)';
  }
}

const ServicesSettings: Component = () => {
  const [catalog, setCatalog] = createSignal<ConnectorCatalog | null>(null);
  const [catalogError, setCatalogError] = createSignal<string | null>(null);
  const [query, setQuery] = createSignal('');

  function load(): void {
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

  function reload(): void {
    resetConnectorCatalog();
    load();
  }

  // Discovery's result changes while the process runs, so the pane re-reads it
  // every time it is mounted rather than trusting a cached round.
  onMount(() => reload());

  const serviceOf = (key: string): ConnectorService | undefined =>
    catalog()?.services.find((s) => `uadp:${s.id}` === key);

  const rows = (): ConnectorRow[] => {
    const c = catalog();
    return filterRows(c ? uadpRows(c) : [], query());
  };

  /**
   * The sentence about the catalog as a whole, or `null` when there are rows.
   *
   * `catalogVerdict` already decided which of the three it is; this only
   * translates. Keeping the decision there is what lets both this pane and its
   * test assert the same thing.
   */
  const notice = (): string | null => {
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

  /**
   * Astral has no "fetch this service" for a screen to call — see
   * `lib/service-navigation.ts`, which establishes that activating a UADP
   * destination puts a question to the agent in the user's own words through
   * `astral:submit-query`. This is that same path, naming the service, with the
   * settings sheet closed behind it so the answer is visible when it arrives.
   */
  function askForService(row: ConnectorRow): void {
    window.dispatchEvent(new CustomEvent(CLOSE_SETTINGS_EVENT));
    window.dispatchEvent(
      new CustomEvent('astral:submit-query', {
        detail: { text: t('connectors.uadp.intent', { service: row.name }) },
      }),
    );
  }

  function openPublisherSite(row: ConnectorRow): void {
    const service = serviceOf(row.key);
    if (!service || !/^https?:\/\//i.test(service.baseUrl)) return;
    window.dispatchEvent(new CustomEvent(CLOSE_SETTINGS_EVENT));
    dataStore.spawnBrowserPanel(service.baseUrl);
  }

  const Row: Component<{ row: ConnectorRow }> = (p) => (
    <div
      data-settings-row
      style={{ display: 'flex', 'flex-direction': 'column', gap: '8px', padding: '12px 16px', 'box-sizing': 'border-box' }}
    >
      <div style={{ display: 'flex', 'align-items': 'center', gap: '12px' }}>
        {/* Icon tile: the initial of the service, since a manifest carries no glyph Astral can trust. */}
        <span
          aria-hidden="true"
          style={{
            width: '32px',
            height: '32px',
            'flex-shrink': '0',
            display: 'inline-flex',
            'align-items': 'center',
            'justify-content': 'center',
            'border-radius': 'var(--radius-md)',
            background: 'var(--surface-2)',
            color: 'var(--text-secondary)',
            'font-size': 'var(--font-ui)',
            'font-weight': '600',
          }}
        >
          {p.row.name.trim().charAt(0).toUpperCase()}
        </span>
        <div style={{ 'min-width': '0', flex: '1' }}>
          <div
            style={{
              'font-size': 'var(--font-ui)',
              'font-weight': '500',
              color: 'var(--text-primary)',
              overflow: 'hidden',
              'text-overflow': 'ellipsis',
              'white-space': 'nowrap',
            }}
          >
            {p.row.name}
          </div>
          <div style={{ 'font-size': 'var(--font-small)', color: 'var(--text-muted)' }}>
            {t(p.row.subtitleKey, p.row.subtitleParams)}
          </div>
          {/*
            Who signs this, when the manifest said. A third line rather than
            part of the title: one of the fifteen UADP services publishes a
            `provider` block, so a title built on it would read "unidentified
            source" fourteen times (§17.8). The row is titled by `name`, which
            every service has, and this adds to it.
          */}
          <Show when={p.row.publisher}>
            <div
              style={{
                'font-size': 'var(--font-small)',
                color: 'var(--text-muted)',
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

        <div style={{ display: 'flex', gap: '4px', 'flex-wrap': 'wrap', 'justify-content': 'flex-end' }}>
          <For each={p.row.badgeKeys}>
            {(key) => (
              <span
                style={{
                  'font-size': '10px',
                  padding: '1px 6px',
                  'border-radius': '4px',
                  background: 'var(--surface-2)',
                  color: 'var(--text-muted)',
                  'white-space': 'nowrap',
                }}
              >
                {t(key)}
              </span>
            )}
          </For>
        </div>

        {/* The state is a dot and a word: the colour never carries it alone. */}
        <span
          style={{
            display: 'inline-flex',
            'align-items': 'center',
            gap: '6px',
            'font-size': 'var(--font-small)',
            color: 'var(--text-secondary)',
            'white-space': 'nowrap',
          }}
        >
          <span
            aria-hidden="true"
            style={{ width: '8px', height: '8px', 'border-radius': '50%', background: readinessColor(p.row.readiness), 'flex-shrink': '0' }}
          />
          {t(readinessKey(p.row.readiness))}
        </span>

        <Show
          when={p.row.actionKey}
          fallback={
            /* No action, so no button. The sentence says why instead. */
            <span style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>
              {t('connectors.no_action')}
            </span>
          }
        >
          <Button variant="secondary" size="sm" onClick={() => askForService(p.row)} style={{ 'flex-shrink': '0' }}>
            {t(p.row.actionKey!)}
          </Button>
        </Show>
      </div>

      {/* Why there is no button, when there is none. */}
      <Show when={p.row.blockedKey}>
        <div style={{ 'font-size': 'var(--font-small)', color: 'var(--warning)', 'line-height': '1.5', 'padding-left': '44px' }}>
          {t(p.row.blockedKey!, p.row.blockedParams)}
        </div>
      </Show>

      {/* The one honest secondary: open the publisher's own site. */}
      <Show when={p.row.secondaryKey}>
        <div style={{ 'padding-left': '44px' }}>
          <Button variant="ghost" size="sm" onClick={() => openPublisherSite(p.row)}>
            {t(p.row.secondaryKey!)}
          </Button>
        </div>
      </Show>
    </div>
  );

  // Keeps the search box from hiding every row the moment the catalog fails:
  // an error has no rows to filter and the query is irrelevant to it.
  createEffect(() => {
    if (catalogError()) setQuery('');
  });

  return (
    <SettingsPage
      title={t('connectors.uadp.title')}
      subtitle={t('connectors.uadp.body')}
      actions={<span style={{ 'font-size': 'var(--font-small)', color: 'var(--text-muted)' }}>{rows().length}</span>}
    >
      <SettingsGroup>
        {/* The search is the first row. */}
        <div data-settings-row style={{ display: 'flex', gap: '8px', padding: '12px 16px', 'box-sizing': 'border-box', 'align-items': 'center' }}>
          <input
            type="search"
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
            placeholder={t('settings.services.search_placeholder')}
            aria-label={t('settings.services.search_placeholder')}
            style={{
              flex: '1',
              'min-width': '0',
              height: '32px',
              padding: '0 10px',
              background: 'var(--surface-2)',
              border: '1px solid var(--border-default)',
              'border-radius': 'var(--radius-md)',
              color: 'var(--text-primary)',
              'font-size': 'var(--font-ui)',
              'font-family': 'inherit',
              outline: 'none',
              'box-sizing': 'border-box',
            }}
          />
          <Button variant="secondary" size="sm" onClick={reload}>
            {t('settings.services.refresh')}
          </Button>
        </div>

        {/* A specific failure from the Rust table, never a silent empty list. The
            raw sentence (it names the command and the field) is behind Details. */}
        <Show when={catalogError()}>
          <SettingsCallout variant="danger" onRetry={reload} details={catalogError()}>
            {t('settings.services.load_failed')}
          </SettingsCallout>
        </Show>

        <Show when={catalog() && catalogIsLegacy(catalog()!)}>
          <SettingsCallout variant="info">{t('connectors.uadp.legacy_notice')}</SettingsCallout>
        </Show>

        {/* The three-way verdict. `empty`, `unreachable` and `unknown` are
            different facts and get different sentences — see `catalogVerdict`,
            and `mind.rs:817-830` for what it cost when two of them shared one. */}
        <Show when={notice()}>{(text) => <SettingsCallout variant="info">{text()}</SettingsCallout>}</Show>

        <For each={rows()}>{(row) => <Row row={row} />}</For>

        <Show when={catalog() && !catalogError() && !notice() && rows().length === 0}>
          <div data-settings-row data-services-empty style={{ padding: '14px 16px', 'font-size': 'var(--font-small)', color: 'var(--text-muted)' }}>
            {t('settings.services.empty')}
          </div>
        </Show>
      </SettingsGroup>
    </SettingsPage>
  );
};

export default ServicesSettings;
