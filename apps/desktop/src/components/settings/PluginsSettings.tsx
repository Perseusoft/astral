/**
 * Settings → Plugins (docs/Astral_Plugins.md §7, §9).
 *
 * Every local app plugin Rust has found: name, type badge ("Música"), version,
 * state (not open / discovered / connected / error), and what can be done
 * from here — pair, reconnect, disconnect, forget, open the app, open its
 * panel. A connected music/video plugin also shows the §7.1 opt-in "pause
 * Astral's video when <app> starts playing" (off by default), the conformance
 * gaps ("HomeFi does not declare `seek`") and its Activity (audit lines).
 *
 * The list is Rust's (`plugins_list` + `plugin:presence`); nothing about a
 * plugin is written down here. Names, versions and gap messages come from the
 * plugin process and are drawn as text.
 */

import { type Component, For, Show, createSignal, onMount } from 'solid-js';

import { t } from '../../i18n';
import { pluginAudit, type PluginAuditLine, type PluginSummary } from '../../lib/commands';
import {
  canLaunch,
  gapsOf,
  isPaired,
  profileOf,
  scopeLabelKey,
  statusLabelKey,
  statusTone,
  type StatusTone,
} from '../../lib/plugin-types';
import { CLOSE_SETTINGS_EVENT } from '../../lib/tour-steps';
import { formatDate } from '../../lib/format-locale';
import { dataStore } from '../../store/data';
import {
  PAUSE_ASTRAL_VIDEO_OPTION,
  launchPlugin,
  pluginsStore,
  refreshPlugins,
  revokePlugin,
  setPluginOption,
} from '../../store/plugins';
import { PluginPairDialog } from '../plugins/PluginPairDialog';

const TONE: Record<StatusTone, string> = {
  ok: '#22c55e',
  info: '#60a5fa',
  error: '#FF8A8A',
  muted: 'var(--text-muted)',
};

const smallButton = (primary = false) => ({
  padding: '3px 9px',
  'border-radius': '6px',
  border: primary ? '1px solid var(--accent)' : '1px solid var(--border-subtle)',
  background: primary ? 'var(--accent)' : 'transparent',
  color: primary ? 'var(--on-accent)' : 'var(--text-secondary, var(--text-muted))',
  'font-size': 'var(--font-caption)',
  'font-family': 'inherit',
  cursor: 'pointer',
});

export const TypeBadge: Component<{ type: string }> = (props) => (
  <span
    data-plugin-type-badge={profileOf(props.type).id}
    style={{
      'font-size': '9px', 'font-weight': '600', 'letter-spacing': '0.04em', 'text-transform': 'uppercase',
      padding: '1px 6px', 'border-radius': '999px', border: '1px solid var(--border-subtle)', color: 'var(--text-secondary)',
    }}
  >
    {t(profileOf(props.type).labelKey)}
  </span>
);

export const StatusPill: Component<{ summary: PluginSummary }> = (props) => (
  <span
    data-plugin-status={props.summary.status}
    style={{ display: 'inline-flex', 'align-items': 'center', gap: '5px', 'font-size': 'var(--font-caption)', color: TONE[statusTone(props.summary.status)] }}
  >
    <span style={{ width: '6px', height: '6px', 'border-radius': '50%', background: TONE[statusTone(props.summary.status)] }} />
    {t(statusLabelKey(props.summary.status))}
  </span>
);

const Activity: Component<{ pluginId: string }> = (props) => {
  const [lines, setLines] = createSignal<PluginAuditLine[] | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  onMount(() => {
    pluginAudit(props.pluginId, 20)
      .then((l) => setLines(Array.isArray(l) ? l.slice(-20).reverse() : []))
      .catch((e) => setError(typeof e === 'string' ? e : String(e)));
  });
  return (
    <div data-plugin-activity style={{ display: 'flex', 'flex-direction': 'column', gap: '2px', 'font-size': '10px', color: 'var(--text-muted)' }}>
      <Show when={error()}>{(e) => <span>{e()}</span>}</Show>
      <Show when={lines() && lines()!.length === 0}>
        <span>{t('plugins.settings.activity_empty')}</span>
      </Show>
      <For each={lines() ?? []}>
        {(l) => (
          <span class="mono">
            {formatDate(l.ts, { hour: '2-digit', minute: '2-digit', second: '2-digit' })} · {String(l.tool)} · {String(l.via)}
            <Show when={!l.ok}>
              <span style={{ color: '#FF8A8A' }}> · {t('plugins.settings.activity_failed')}{l.error ? `: ${String(l.error)}` : ''}</span>
            </Show>
          </span>
        )}
      </For>
    </div>
  );
};

const Row: Component<{ summary: PluginSummary; onPair: (s: PluginSummary) => void }> = (props) => {
  const s = () => props.summary;
  const [confirming, setConfirming] = createSignal(false);
  const [showActivity, setShowActivity] = createSignal(false);
  const [note, setNote] = createSignal<string | null>(null);
  const gaps = () => gapsOf(s());
  const nowPlaying = () => profileOf(s().type).nowPlaying;

  async function disconnect() {
    setConfirming(false);
    const e = await revokePlugin(s().id);
    setNote(e ? e.message : null);
  }

  async function open() {
    const e = await launchPlugin(s().id);
    setNote(e ? e.message : null);
  }

  return (
    <div
      data-plugin-row={s().id}
      style={{
        display: 'flex', 'flex-direction': 'column', gap: '6px', padding: '10px 12px',
        'border-radius': '10px', border: '1px solid var(--border-subtle)', background: 'var(--surface-1, transparent)',
      }}
    >
      <div style={{ display: 'flex', 'align-items': 'center', gap: '8px', 'flex-wrap': 'wrap' }}>
        <span data-plugin-name style={{ 'font-size': 'var(--font-small)', 'font-weight': '600', color: 'var(--text-primary)' }}>
          {s().name}
        </span>
        <TypeBadge type={s().type} />
        <Show when={s().version}>
          <span class="mono" style={{ 'font-size': '10px', color: 'var(--text-muted)' }}>
            {t('plugins.settings.version', { version: s().version! })}
          </span>
        </Show>
        <span style={{ 'margin-left': 'auto' }}>
          <StatusPill summary={s()} />
        </span>
      </div>

      <Show when={s().message}>
        <div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'line-height': '1.5' }}>{s().message}</div>
      </Show>

      <Show when={isPaired(s()) && s().scopes.length > 0}>
        <div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'line-height': '1.5' }}>
          <span style={{ color: 'var(--text-secondary)' }}>{t('plugins.settings.permissions')}: </span>
          {s().scopes.map((sc) => (scopeLabelKey(sc) ? t(scopeLabelKey(sc)!) : sc)).join(' · ')}
        </div>
      </Show>

      <Show when={gaps().length > 0}>
        <div data-plugin-gaps style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>
          {t('plugins.settings.gaps', { app: s().name, actions: gaps().map((g) => g.action).join(', ') })}
        </div>
      </Show>

      <Show when={nowPlaying() && isPaired(s())}>
        <label style={{ display: 'flex', 'align-items': 'center', gap: '6px', 'font-size': 'var(--font-caption)', color: 'var(--text-secondary)', cursor: 'pointer' }}>
          <input
            type="checkbox"
            data-plugin-pause-video
            checked={s().options?.[PAUSE_ASTRAL_VIDEO_OPTION] === true}
            onChange={(e) => void setPluginOption(s().id, PAUSE_ASTRAL_VIDEO_OPTION, e.currentTarget.checked)}
          />
          {t('plugins.settings.pause_video', { app: s().name })}
        </label>
      </Show>

      <Show
        when={!confirming()}
        fallback={
          <div data-plugin-confirm-disconnect style={{ display: 'flex', 'flex-direction': 'column', gap: '6px' }}>
            <span style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-secondary)' }}>
              {t('plugins.confirm.disconnect', { app: s().name })}
            </span>
            <div style={{ display: 'flex', gap: '6px' }}>
              <button data-plugin-confirm-yes style={smallButton(true)} onClick={() => void disconnect()}>
                {s().status === 'unauthorized' ? t('plugins.action.forget') : t('plugins.action.disconnect')}
              </button>
              <button style={smallButton()} onClick={() => setConfirming(false)}>{t('common.cancel')}</button>
            </div>
          </div>
        }
      >
        <div style={{ display: 'flex', gap: '6px', 'flex-wrap': 'wrap' }}>
          <Show when={s().status === 'discovered' || s().status === 'pairing'}>
            <button data-plugin-pair-open style={smallButton(true)} onClick={() => props.onPair(s())}>
              {t('plugins.action.pair')}
            </button>
          </Show>
          <Show when={s().status === 'unauthorized'}>
            <button data-plugin-pair-open style={smallButton(true)} onClick={() => props.onPair(s())}>
              {t('plugins.action.reconnect')}
            </button>
          </Show>
          <Show when={canLaunch(s())}>
            <button data-plugin-launch style={smallButton(true)} onClick={() => void open()}>
              {t('plugins.action.open_app', { app: s().name })}
            </button>
          </Show>
          <Show when={s().status === 'connected'}>
            <button
              data-plugin-open-panel
              style={smallButton()}
              onClick={() => {
                dataStore.openPluginPanel(s().id, s().name);
                window.dispatchEvent(new CustomEvent(CLOSE_SETTINGS_EVENT));
              }}
            >
              {t('plugins.action.open_panel')}
            </button>
          </Show>
          <Show when={isPaired(s())}>
            <button data-plugin-disconnect style={smallButton()} onClick={() => setConfirming(true)}>
              {s().status === 'unauthorized' ? t('plugins.action.forget') : t('plugins.action.disconnect')}
            </button>
            <button style={smallButton()} aria-expanded={showActivity()} onClick={() => setShowActivity((v) => !v)}>
              {t('plugins.settings.activity')}
            </button>
          </Show>
        </div>
      </Show>

      <Show when={note()}>
        <div role="alert" style={{ 'font-size': 'var(--font-caption)', color: '#FF8A8A' }}>{note()}</div>
      </Show>
      <Show when={showActivity()}>
        <Activity pluginId={s().id} />
      </Show>
    </div>
  );
};

const PluginsSettings: Component = () => {
  const [pairing, setPairing] = createSignal<PluginSummary | null>(null);

  onMount(() => {
    void refreshPlugins();
  });

  return (
    <div data-plugins-settings style={{ padding: '18px', display: 'flex', 'flex-direction': 'column', gap: '10px' }}>
      <div style={{ display: 'flex', 'flex-direction': 'column', gap: '3px' }}>
        <div style={{ display: 'flex', 'align-items': 'baseline', gap: '6px' }}>
          <span style={{ 'font-size': 'var(--font-small)', 'font-weight': 'var(--font-weight-bold)', color: 'var(--text-primary)' }}>
            {t('plugins.settings.title')}
          </span>
          <span style={{ 'font-size': '9px', color: 'var(--text-muted)' }}>{pluginsStore.list().length}</span>
          <button style={{ ...smallButton(), 'margin-left': 'auto' }} onClick={() => void refreshPlugins()}>
            {t('plugins.settings.refresh')}
          </button>
        </div>
        <p style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', margin: '0', 'line-height': '1.55' }}>
          {t('plugins.settings.body')}
        </p>
      </div>

      <Show when={pluginsStore.listError()}>
        {(e) => (
          <div data-plugins-unavailable style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'line-height': '1.55' }}>
            {t('plugins.settings.unavailable', { error: e() })}
          </div>
        )}
      </Show>

      <Show when={pluginsStore.loaded() && !pluginsStore.listError() && pluginsStore.list().length === 0}>
        <div data-plugins-empty style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'line-height': '1.55' }}>
          {t('plugins.settings.empty')}
        </div>
      </Show>

      {/* Keyed by id, so a presence update re-renders a row in place instead of
          remounting it (and losing an open confirmation). */}
      <For each={pluginsStore.list().map((p) => p.id)}>
        {(id) => <Show when={pluginsStore.get(id)}>{(s) => <Row summary={s()} onPair={setPairing} />}</Show>}
      </For>

      <Show when={pairing()}>
        {(s) => <PluginPairDialog summary={s()} onClose={() => setPairing(null)} />}
      </Show>
    </div>
  );
};

export default PluginsSettings;
