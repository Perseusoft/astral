/**
 * A local app plugin's panel (docs/Astral_Plugins.md §6.2 "UI por defecto", §7).
 *
 *  • Not connected → one calm sentence and the one useful button: "Open
 *    <app>" when it is closed (that is the normal case half the time, never a
 *    red error), "Open settings" to pair or reconnect.
 *  • `music` / `video` → tabs: Now playing (`music_player` via ComponentConfig
 *    + the queue), Library (paged), Playlists (the renderer's Playlist
 *    component), Search. A tab exists only when the manifest declares its
 *    action and the scope was granted (`lib/plugin-views.ts`).
 *  • Anything else → the `generic` floor: the manifest's actions as forms.
 *
 * Every row and button routes to `plugin_action` through the store. All
 * plugin text is drawn as text nodes.
 */

import { type Component, For, Match, Show, Switch, createEffect, createSignal, on, onCleanup } from 'solid-js';

import { AstralComponent, MusicPlayerComponent, formatClock } from '@astral/uadp-renderer';
import type { UadpObject } from '@astral/uadp-core';

import { t } from '../../i18n';
import type { PluginSummary } from '../../lib/commands';
import { OPEN_SETTINGS_EVENT } from '../../lib/tour-steps';
import { openSettingsTab } from '../../lib/connector-intents';
import { canLaunch, hostSupports } from '../../lib/plugin-types';
import {
  hasTypeView,
  musicCan,
  musicPlayerConfig,
  pluginViews,
  readPlaylists,
  readTrackPage,
  resultConfig,
  type Page,
  type PluginViewId,
  type TrackRow,
} from '../../lib/plugin-views';
import {
  controlPlugin,
  launchPlugin,
  pluginPlayback,
  pluginsStore,
  runPluginAction,
  sendPlayerAction,
} from '../../store/plugins';
import { PluginGenericActions } from './PluginGenericActions';

const SEARCH_MIN = 2;

const chip = (primary = false) => ({
  padding: '2px 8px',
  'border-radius': '6px',
  border: primary ? 'none' : '1px solid var(--border-subtle)',
  background: primary ? 'var(--accent)' : 'transparent',
  color: primary ? '#fff' : 'var(--text-secondary)',
  'font-size': '10px',
  'font-family': 'inherit',
  cursor: 'pointer',
  'flex-shrink': '0',
});

interface RowAction {
  id: string;
  label: string;
  run: (row: TrackRow) => void;
}

/** A paged list of tracks. `load(null)` is the first page; `reloadKey` restarts it. */
const TrackList: Component<{
  load: (cursor: string | null) => Promise<unknown | null>;
  actions: RowAction[];
  reloadKey?: unknown;
  pluginId: string;
  /** `queue` | `library` | `search`, for tests and devtools. */
  list: string;
}> = (props) => {
  const [rows, setRows] = createSignal<TrackRow[]>([]);
  const [cursor, setCursor] = createSignal<string | null>(null);
  const [loading, setLoading] = createSignal(false);
  const [failed, setFailed] = createSignal(false);
  let generation = 0;

  async function fetchPage(next: string | null) {
    const mine = ++generation;
    setLoading(true);
    setFailed(false);
    const answer = await props.load(next);
    if (mine !== generation) return;
    setLoading(false);
    if (answer === null) {
      setFailed(true);
      return;
    }
    const page: Page<TrackRow> = readTrackPage(answer);
    setRows(next ? [...rows(), ...page.items] : page.items);
    setCursor(page.cursor);
  }

  createEffect(on(() => props.reloadKey, () => void fetchPage(null)));
  onCleanup(() => {
    generation++;
  });

  return (
    <div data-track-list={props.list} style={{ display: 'flex', 'flex-direction': 'column' }}>
      <For each={rows()}>
        {(row) => (
          <div data-track-row={row.id} style={{ display: 'flex', 'align-items': 'center', gap: '8px', padding: '6px 2px', 'border-bottom': '1px solid var(--border-subtle)' }}>
            <div style={{ flex: '1', 'min-width': '0' }}>
              <div style={{ 'font-size': 'var(--font-small)', color: 'var(--text-primary)', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>{row.title}</div>
              <Show when={row.artist}>
                <div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>{row.artist}</div>
              </Show>
            </div>
            <Show when={row.duration !== null}>
              <span style={{ 'font-size': '10px', color: 'var(--text-muted)', 'font-variant-numeric': 'tabular-nums' }}>{formatClock(row.duration!)}</span>
            </Show>
            <For each={props.actions}>
              {(a, i) => (
                <button data-row-action={a.id} style={chip(i() === 0)} onClick={() => a.run(row)}>
                  {a.label}
                </button>
              )}
            </For>
          </div>
        )}
      </For>
      <Show when={!loading() && !failed() && rows().length === 0}>
        <div style={{ padding: '10px 2px', 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>{t('plugins.panel.empty')}</div>
      </Show>
      <Show when={loading()}>
        <div style={{ padding: '10px 2px', 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>{t('common.loading')}</div>
      </Show>
      <Show when={failed()}>
        <div role="alert" style={{ padding: '10px 2px', 'font-size': 'var(--font-caption)', color: '#FF8A8A' }}>
          {t('plugins.panel.error', { message: pluginsStore.error(props.pluginId)?.message ?? t('error.generic') })}
        </div>
      </Show>
      <Show when={cursor() && !loading()}>
        <button data-load-more style={{ ...chip(), margin: '8px auto', padding: '4px 12px' }} onClick={() => void fetchPage(cursor())}>
          {t('plugins.panel.load_more')}
        </button>
      </Show>
    </div>
  );
};

const MusicView: Component<{ summary: PluginSummary }> = (props) => {
  const id = () => props.summary.id;
  const views = () => pluginViews(props.summary);
  const [tab, setTab] = createSignal<PluginViewId>('now');
  const [query, setQuery] = createSignal('');
  const [debounced, setDebounced] = createSignal('');
  let timer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(timer));

  // The queue changes when the song does, or when the plugin says so
  // (`plugin:queue`); reload it then, not on every position tick.
  const queueKey = () => `${pluginPlayback(id())?.item?.id ?? ''}#${pluginsStore.queueRevision(id())}`;

  const playActions = (): RowAction[] => {
    const out: RowAction[] = [];
    if (musicCan(props.summary, 'queueAdd') && hostSupports(props.summary, 'next')) {
      out.push({
        id: 'play',
        label: t('plugins.panel.play'),
        run: async (row) => {
          if ((await runPluginAction(id(), 'queue.add', { item_id: row.id, next: true })) !== null) {
            await controlPlugin(id(), 'next');
          }
        },
      });
    }
    if (musicCan(props.summary, 'queueAdd')) {
      out.push({
        id: 'play_next',
        label: t('plugins.panel.play_next'),
        run: (row) => void runPluginAction(id(), 'queue.add', { item_id: row.id, next: true }),
      });
    }
    return out;
  };

  const queueActions = (): RowAction[] => {
    const out: RowAction[] = [];
    if (musicCan(props.summary, 'queuePlay')) {
      out.push({ id: 'play_now', label: t('plugins.panel.play_now'), run: (row) => void runPluginAction(id(), 'queue.play', { item_id: row.id }) });
    }
    if (musicCan(props.summary, 'queueRemove')) {
      out.push({ id: 'remove', label: t('plugins.panel.remove'), run: (row) => void runPluginAction(id(), 'queue.remove', { item_id: row.id }) });
    }
    return out;
  };

  const [playlists, setPlaylists] = createSignal<Array<Record<string, unknown>> | null>(null);
  createEffect(
    on(tab, (v) => {
      if (v !== 'playlists' || playlists() !== null) return;
      void runPluginAction(id(), 'playlist.list', {}).then((r) => setPlaylists(r === null ? [] : readPlaylists(r)));
    }),
  );

  return (
    <div style={{ display: 'flex', 'flex-direction': 'column', gap: '10px', 'min-height': '0' }}>
      <Show when={views().length > 1}>
        <div role="tablist" style={{ display: 'flex', gap: '4px', 'border-bottom': '1px solid var(--border-subtle)' }}>
          <For each={views()}>
            {(v) => (
              <button
                role="tab"
                data-plugin-tab={v.id}
                aria-selected={tab() === v.id}
                onClick={() => setTab(v.id)}
                style={{
                  padding: '6px 10px', border: 'none', background: 'transparent', cursor: 'pointer', 'font-family': 'inherit',
                  'font-size': 'var(--font-caption)', color: tab() === v.id ? 'var(--accent)' : 'var(--text-muted)',
                  'border-bottom': `2px solid ${tab() === v.id ? 'var(--accent)' : 'transparent'}`, 'margin-bottom': '-1px',
                }}
              >
                {t(v.labelKey)}
              </button>
            )}
          </For>
        </div>
      </Show>

      <Switch>
        <Match when={tab() === 'now'}>
          <MusicPlayerComponent
            data={pluginsStore.state(id()) as UadpObject}
            config={musicPlayerConfig(props.summary, 'expanded')}
            appName={props.summary.name}
            supports={(c) => hostSupports(props.summary, c)}
            onAction={(a) => void sendPlayerAction(id(), a)}
          />
          <Show when={musicCan(props.summary, 'queueList')}>
            <div style={{ 'font-size': '10px', 'font-weight': '600', 'text-transform': 'uppercase', 'letter-spacing': '0.06em', color: 'var(--text-secondary)' }}>
              {t('plugins.panel.tab.queue')}
            </div>
            <TrackList
              pluginId={id()}
              list="queue"
              reloadKey={queueKey()}
              load={(cursor) => runPluginAction(id(), 'queue.list', cursor ? { cursor } : {})}
              actions={queueActions()}
            />
          </Show>
        </Match>
        <Match when={tab() === 'library'}>
          <TrackList
            pluginId={id()}
              list="library"
            load={(cursor) => runPluginAction(id(), 'library.list', cursor ? { cursor } : {})}
            actions={playActions()}
          />
        </Match>
        <Match when={tab() === 'playlists'}>
          <Show when={playlists()} fallback={<div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>{t('common.loading')}</div>}>
            {(lists) => (
              <Show when={lists().length > 0} fallback={<div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>{t('plugins.panel.empty')}</div>}>
                <div data-plugin-playlists style={{ display: 'flex', 'flex-direction': 'column', gap: '8px' }}>
                  <For each={lists()}>
                    {(p) => <AstralComponent data={p as unknown as UadpObject} config={resultConfig('uadp:playlist')} />}
                  </For>
                </div>
              </Show>
            )}
          </Show>
        </Match>
        <Match when={tab() === 'search'}>
          <input
            type="search"
            data-plugin-search
            placeholder={t('plugins.panel.search_placeholder', { app: props.summary.name })}
            value={query()}
            onInput={(e) => {
              const v = e.currentTarget.value;
              setQuery(v);
              clearTimeout(timer);
              timer = setTimeout(() => setDebounced(v.trim()), 300);
            }}
            style={{
              padding: '6px 10px', background: 'var(--input-bg-rest, transparent)', border: '1px solid var(--input-border-rest, var(--border-subtle))',
              'border-radius': '8px', color: 'var(--text-primary)', 'font-size': 'var(--font-small)', 'font-family': 'inherit',
            }}
          />
          <Show
            when={debounced().length >= SEARCH_MIN}
            fallback={<div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>{t('plugins.panel.search_min', { n: String(SEARCH_MIN) })}</div>}
          >
            <TrackList
              pluginId={id()}
              list="search"
              reloadKey={debounced()}
              load={(cursor) => runPluginAction(id(), 'search.catalog', cursor ? { q: debounced(), cursor } : { q: debounced() })}
              actions={playActions()}
            />
          </Show>
        </Match>
      </Switch>
    </div>
  );
};

const NotConnected: Component<{ summary: PluginSummary }> = (props) => {
  const [note, setNote] = createSignal<string | null>(null);
  const sentence = () => {
    switch (props.summary.status) {
      case 'absent':
        return t('plugins.panel.not_open', { app: props.summary.name });
      case 'unauthorized':
        return t('plugins.panel.unauthorized', { app: props.summary.name });
      case 'unreachable':
        return t('plugins.panel.unreachable', { app: props.summary.name });
      default:
        return t('plugins.panel.not_paired', { app: props.summary.name });
    }
  };
  return (
    <div data-plugin-not-connected={props.summary.status} style={{ display: 'flex', 'flex-direction': 'column', gap: '8px', 'align-items': 'flex-start', padding: '8px 0' }}>
      <div style={{ 'font-size': 'var(--font-small)', color: 'var(--text-secondary)' }}>{sentence()}</div>
      <Show
        when={canLaunch(props.summary)}
        fallback={
          <Show when={props.summary.status !== 'absent'}>
            <button style={chip(true)} onClick={() => openSettingsTab(OPEN_SETTINGS_EVENT, 'plugins')}>{t('plugins.panel.to_settings')}</button>
          </Show>
        }
      >
        <button
          data-plugin-launch
          style={chip(true)}
          onClick={async () => {
            const e = await launchPlugin(props.summary.id);
            setNote(e ? e.message : null);
          }}
        >
          {t('plugins.action.open_app', { app: props.summary.name })}
        </button>
      </Show>
      <Show when={note()}>
        <div role="alert" style={{ 'font-size': 'var(--font-caption)', color: '#FF8A8A' }}>{note()}</div>
      </Show>
    </div>
  );
};

export const PluginPanelBody: Component<{ pluginId: string }> = (props) => {
  const summary = () => pluginsStore.get(props.pluginId);
  return (
    <div data-plugin-panel={props.pluginId} style={{ flex: '1', overflow: 'auto', padding: '12px', display: 'flex', 'flex-direction': 'column', gap: '10px' }}>
      <Show when={summary()} fallback={<div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>{t('common.loading')}</div>}>
        {(s) => (
          <Show when={s().status === 'connected'} fallback={<NotConnected summary={s()} />}>
            <Show
              when={hasTypeView(s())}
              fallback={
                <>
                  <Show when={s().type !== 'generic'}>
                    <div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>{t('plugins.panel.no_view')}</div>
                  </Show>
                  <PluginGenericActions summary={s()} />
                </>
              }
            >
              <MusicView summary={s()} />
            </Show>
          </Show>
        )}
      </Show>
    </div>
  );
};
