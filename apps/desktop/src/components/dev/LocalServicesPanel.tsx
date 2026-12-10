/**
 * The Local services panel (#172): dev servers and containers on this machine
 * with their health, and Open / Copy URL / Check per row.
 *
 * A developer feature: the sidebar row and the floating panel exist only while
 * Developer mode is on. Everything the page said (`title`) is untrusted and is
 * rendered as a text node, never as markup. A saved login shows as a chip
 * from the password list (origin and username only; no password is ever read).
 */

import { type Component, For, Show, createEffect, createMemo, createSignal, onCleanup, onMount } from 'solid-js';

import { t } from '../../i18n';
import type { LocalService } from '../../lib/commands';
import {
  HEALTH_COLOR,
  OTHER_GROUP,
  baseName,
  canStop,
  groupServices,
  healthTone,
  loginChip,
  matchesFilter,
  rowHideKey,
  serviceUrl,
} from '../../lib/local-services';
import { passwordsList, type PasswordEntry } from '../../lib/passwords';
import { dataStore } from '../../store/data';
import {
  checkLocalService,
  localServicesChecking,
  localServicesCollapsed,
  localServicesError,
  localServicesHidden,
  localServicesProbes,
  localServicesShowAll,
  localServicesShowHidden,
  localServicesSnapshot,
  localServicesStops,
  setLocalServicesHidden,
  setLocalServicesShowAll,
  setLocalServicesShowHidden,
  startLocalServices,
  stopLocalService,
  toggleLocalServicesGroup,
} from '../../store/local-services';

const chipStyle = {
  display: 'inline-flex', 'align-items': 'center', padding: '1px 7px', 'border-radius': '999px',
  border: '1px solid var(--border)', background: 'var(--surface-2)', color: 'var(--text-secondary)',
  'font-size': 'var(--font-caption)', 'white-space': 'nowrap',
} as const;

const buttonStyle = {
  background: 'var(--surface-2)', border: '1px solid var(--border)', 'border-radius': 'var(--radius-md)',
  color: 'var(--text-primary)', cursor: 'pointer', 'font-family': 'inherit', 'font-size': 'var(--font-small)',
  padding: '3px 9px',
} as const;

const ghostButton = {
  background: 'transparent', border: 'none', color: 'var(--text-primary)', cursor: 'pointer', 'font-family': 'inherit',
  'font-size': 'var(--font-small)', padding: '3px 4px',
} as const;

/** Row actions show on hover and keyboard focus; they stay in the tab order while invisible. */
const PANEL_CSS = `
[data-services-panel] .svc-actions, [data-services-panel] .svc-act { opacity: 0; }
[data-services-panel] .svc-row:hover .svc-actions, [data-services-panel] .svc-row:focus-within .svc-actions,
[data-services-panel] .svc-head:hover .svc-act, [data-services-panel] .svc-head:focus-within .svc-act { opacity: 1; }
[data-services-panel] .svc-row:hover { background: var(--surface-2); }
`;

function uptime(ms: number | null | undefined): string {
  if (!ms) return '';
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 90) return `${s}s`;
  if (s < 5400) return `${Math.round(s / 60)}m`;
  if (s < 172800) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
}

export const LocalServicesPanel: Component = () => {
  const [needle, setNeedle] = createSignal('');
  const [logins, setLogins] = createSignal<PasswordEntry[]>([]);
  const [copied, setCopied] = createSignal<string | null>(null);

  onMount(() => {
    const stop = startLocalServices();
    onCleanup(stop);
  });

  // Saved logins: origin and username only. Reloaded with each scan; a failure leaves the chips off.
  createEffect(() => {
    void localServicesSnapshot()?.ts;
    passwordsList().then(setLogins, () => setLogins([]));
  });

  const probeOf = (svc: LocalService) => localServicesProbes()[svc.key] ?? svc.probe;
  const isHidden = (s: LocalService) =>
    localServicesHidden().has(`r:${rowHideKey(s)}`) || (!!s.project && localServicesHidden().has(`g:${s.project.root}`));
  const matching = createMemo(() =>
    (localServicesSnapshot()?.services ?? []).filter((s) => matchesFilter(s, probeOf(s), needle())),
  );
  /** Hidden rows in the current scan, whatever the filter says: the number the toggle shows. */
  const hiddenCount = createMemo(() => (localServicesSnapshot()?.services ?? []).filter(isHidden).length);
  const rows = createMemo(() => matching().filter((s) => localServicesShowHidden() || !isHidden(s)));
  const groups = createMemo(() => groupServices(rows()));

  const open = (svc: LocalService) => {
    const url = serviceUrl(svc, probeOf(svc));
    if (url) dataStore.spawnBrowserPanel(url);
  };
  const copy = async (svc: LocalService) => {
    const url = serviceUrl(svc, probeOf(svc));
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(svc.key);
      setTimeout(() => setCopied((k) => (k === svc.key ? null : k)), 1500);
    } catch {
      /* clipboard refused: nothing to show */
    }
  };

  const healthLabel = (svc: LocalService) => {
    const p = probeOf(svc);
    if (!p) return t('services.health_unprobed');
    if (p.skipped) return t('services.health_skipped');
    if (p.error) return t('services.health_error', { error: p.error });
    if (p.redirect === 'off-loopback') return t('services.redirect_off');
    if (p.redirect) return `${t('services.health_status', { status: String(p.status ?? ''), ms: String(p.ms) })}. ${t('services.redirect_to', { path: p.redirect })}`;
    return t('services.health_status', { status: String(p.status ?? ''), ms: String(p.ms) });
  };

  const secondLine = (svc: LocalService) => {
    const parts: string[] = [];
    if (svc.container) {
      const c = svc.container;
      parts.push(c.image);
      if (c.composeProject) parts.push(c.composeProject);
      parts.push(c.state);
      const up = uptime(c.createdTs * 1000);
      if (up && c.state === 'running') parts.push(up);
    } else if (svc.process) {
      parts.push(svc.process.name);
      const dir = baseName(svc.process.cwd);
      if (dir) parts.push(dir);
    }
    return parts.join(' · ');
  };

  const nameOf = (svc: LocalService) => svc.container?.name ?? svc.process?.name ?? svc.key;
  const heading = (svc: LocalService) => probeOf(svc)?.title || nameOf(svc);
  /** The page chose its title, so the process or container that owns the port is always shown beside it. */
  const showName = (svc: LocalService) => !!probeOf(svc)?.title;

  const dockerText = () => {
    const d = localServicesSnapshot()?.docker;
    if (!d) return '';
    switch (d.state) {
      case 'ok': return t('services.docker_ok');
      case 'absent': return t('services.docker_absent');
      case 'unsupported': return t('services.docker_unsupported');
      default: return d.error ? `${t('services.docker_unreachable')}: ${d.error}` : t('services.docker_unreachable');
    }
  };

  const renderRow = (svc: LocalService, inHiddenGroup: boolean) => {
    const chip = () => loginChip(logins(), svc.port);
    const url = () => serviceUrl(svc, probeOf(svc));
    const busy = () => localServicesChecking().has(svc.key);
    const hideId = `r:${rowHideKey(svc)}`;
    const rowHidden = () => localServicesHidden().has(hideId);
    const stop = () => localServicesStops()[svc.key];
    return (
      <div role="listitem" data-services-row={svc.key} data-hidden={rowHidden() || inHiddenGroup ? '' : undefined} style={{ opacity: rowHidden() ? '0.55' : '1', 'border-bottom': '1px solid var(--border)' }}>
        <div class="svc-row" style={{ position: 'relative', display: 'flex', 'align-items': 'center', gap: 'var(--space-2)', 'min-width': '0', padding: '4px var(--space-2)', 'border-radius': 'var(--radius-md)' }}>
          <span
            data-services-dot={healthTone(probeOf(svc))}
            role="img"
            aria-label={healthLabel(svc)}
            title={healthLabel(svc)}
            style={{ width: '9px', height: '9px', 'border-radius': '50%', 'flex-shrink': '0', background: HEALTH_COLOR[healthTone(probeOf(svc))] }}
          />
          <Show when={svc.port !== null}>
            <span class="mono" data-services-port style={{ 'font-size': 'var(--font-small)', color: 'var(--text-secondary)', 'flex-shrink': '0' }}>:{svc.port}</span>
          </Show>
          {/* Page text is untrusted: a text node, clipped, never markup. */}
          <span data-services-title style={{ 'flex-shrink': '1', 'min-width': '0', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap', 'font-size': 'var(--font-ui)', 'font-weight': '500' }}>
            {heading(svc)}
          </span>
          <span data-services-meta class="mono" title={secondLine(svc)} style={{ flex: '1', 'min-width': '0', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap', 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>
            {secondLine(svc)}
          </span>
          <Show when={svc.agent}>
            <span data-services-agent title={t('services.agent_title', { name: svc.agent ?? '' })} style={chipStyle}>{t('services.agent_chip', { name: svc.agent ?? '' })}</span>
          </Show>
          <Show when={chip()}>
            {(c) => (
              <span data-services-login title={c().kind === 'exact' ? t('services.login_title') : t('services.login_other_title')} style={chipStyle}>
                {(() => {
                  const v = c();
                  return v.kind === 'exact' ? t('services.login_chip', { user: v.username }) : t('services.login_other', { n: String(v.count) });
                })()}
              </span>
            )}
          </Show>
          <div class="svc-actions" data-services-actions style={{ position: 'absolute', right: '4px', top: '50%', transform: 'translateY(-50%)', display: 'flex', gap: '4px', background: 'var(--surface-1)', 'box-shadow': '-8px 0 8px var(--surface-1)' }}>
            <button type="button" data-services-open disabled={!url()} title={url() ? t('services.open_title', { url: url() ?? '' }) : undefined} onClick={() => open(svc)} style={buttonStyle}>
              {t('services.open')}
            </button>
            <button type="button" data-services-copy disabled={!url()} onClick={() => void copy(svc)} style={buttonStyle}>
              {copied() === svc.key ? t('services.copied') : t('services.copy')}
            </button>
            <button type="button" data-services-check disabled={busy() || svc.port === null} title={t('services.check_title')} onClick={() => void checkLocalService(svc.key)} style={buttonStyle}>
              {busy() ? t('services.checking') : t('services.check')}
            </button>
            <Show when={canStop(svc)}>
              <button type="button" data-services-stop disabled={stop()?.phase === 'stopping'} title={t('services.stop_title')} onClick={() => void stopLocalService(svc.key)} style={buttonStyle}>
                {t('services.stop')}
              </button>
            </Show>
            <Show when={!inHiddenGroup}>
              <button type="button" data-services-hide title={t('services.hide_hint')} onClick={() => setLocalServicesHidden(hideId, !rowHidden())} style={buttonStyle}>
                {rowHidden() ? t('services.unhide') : t('services.hide')}
              </button>
            </Show>
          </div>
        </div>
        <Show when={stop()}>
          {(st) => (
            <div data-services-stop-state={st().phase} role={st().phase === 'error' ? 'alert' : 'status'} style={{ display: 'flex', gap: 'var(--space-2)', 'align-items': 'center', padding: '0 var(--space-2) 4px 25px', 'font-size': 'var(--font-caption)', color: st().phase === 'error' ? 'var(--danger)' : 'var(--text-secondary)' }}>
              <Show when={st().phase === 'stopping'}>{t('services.stopping')}</Show>
              <Show when={st().phase === 'error'}>{(st() as { message: string }).message}</Show>
              <Show when={st().phase === 'still'}>
                <span>{t('services.still_running')}</span>
                <button type="button" data-services-force-stop title={t('services.force_stop_title')} onClick={() => void stopLocalService(svc.key, true)} style={buttonStyle}>
                  {t('services.force_stop')}
                </button>
              </Show>
            </div>
          )}
        </Show>
      </div>
    );
  };

  return (
    <div
      data-services-panel
      style={{ flex: '1', 'min-height': '0', display: 'flex', 'flex-direction': 'column', background: 'var(--surface-1)', color: 'var(--text-primary)' }}
    >
      <div style={{ display: 'flex', gap: 'var(--space-2)', 'align-items': 'center', padding: 'var(--space-2) var(--space-3)', 'border-bottom': '1px solid var(--border)' }}>
        <input
          type="search"
          data-services-filter
          aria-label={t('services.filter')}
          placeholder={t('services.filter_placeholder')}
          value={needle()}
          onInput={(e) => setNeedle(e.currentTarget.value)}
          style={{
            flex: '1', 'min-width': '0', background: 'var(--surface-2)', border: '1px solid var(--border)', 'border-radius': 'var(--radius-md)',
            color: 'var(--text-primary)', padding: '4px 8px', 'font-family': 'inherit', 'font-size': 'var(--font-small)',
          }}
        />
        <Show when={hiddenCount() > 0 || localServicesShowHidden()}>
          <label title={t('services.show_hidden_hint')} style={{ display: 'flex', gap: '4px', 'align-items': 'center', 'font-size': 'var(--font-small)', color: 'var(--text-secondary)', cursor: 'pointer', 'white-space': 'nowrap' }}>
            <input
              type="checkbox"
              data-services-show-hidden
              checked={localServicesShowHidden()}
              onChange={(e) => setLocalServicesShowHidden(e.currentTarget.checked)}
            />
            {t('services.show_hidden', { n: String(hiddenCount()) })}
          </label>
        </Show>
        <label title={t('services.show_all_hint')} style={{ display: 'flex', gap: '4px', 'align-items': 'center', 'font-size': 'var(--font-small)', color: 'var(--text-secondary)', cursor: 'pointer', 'white-space': 'nowrap' }}>
          <input
            type="checkbox"
            data-services-show-all
            checked={localServicesShowAll()}
            onChange={(e) => setLocalServicesShowAll(e.currentTarget.checked)}
          />
          {t('services.show_all')}
        </label>
      </div>

      <style>{PANEL_CSS}</style>
      <div role="list" style={{ flex: '1', 'min-height': '0', 'overflow-y': 'auto', padding: 'var(--space-2)' }}>
        <Show when={localServicesError()}>
          <div role="alert" data-services-error style={{ color: 'var(--danger)', 'font-size': 'var(--font-small)', padding: 'var(--space-2)' }}>
            {t('services.error', { error: localServicesError() ?? '' })}
          </div>
        </Show>
        <Show when={localServicesSnapshot() === null && !localServicesError()}>
          <div data-services-loading style={{ color: 'var(--text-muted)', 'font-size': 'var(--font-small)', padding: 'var(--space-3)' }}>{t('services.loading')}</div>
        </Show>
        <Show when={localServicesSnapshot() !== null && (localServicesSnapshot()?.services.length ?? 0) === 0}>
          <div data-services-empty style={{ padding: 'var(--space-4) var(--space-3)', 'text-align': 'center' }}>
            <div style={{ 'font-size': 'var(--font-ui)', 'font-weight': '500' }}>{t('services.empty')}</div>
            <div style={{ 'font-size': 'var(--font-small)', color: 'var(--text-muted)', 'margin-top': 'var(--space-1)' }}>{t('services.empty_hint')}</div>
          </div>
        </Show>
        <Show when={(localServicesSnapshot()?.services.length ?? 0) > 0 && rows().length === 0 && (needle().trim() !== '' || hiddenCount() === 0)}>
          <div data-services-no-match style={{ color: 'var(--text-muted)', 'font-size': 'var(--font-small)', padding: 'var(--space-3)' }}>{t('services.no_match')}</div>
        </Show>

        <Show when={rows().length === 0 && needle().trim() === '' && hiddenCount() > 0}>
          <div data-services-all-hidden style={{ color: 'var(--text-muted)', 'font-size': 'var(--font-small)', padding: 'var(--space-3)' }}>{t('services.all_hidden', { n: String(hiddenCount()) })}</div>
        </Show>
        <For each={groups()}>
          {(group) => {
            const isCollapsed = () => localServicesCollapsed().has(group.id);
            const groupHidden = () => group.id !== OTHER_GROUP && localServicesHidden().has(`g:${group.id}`);
            const title = () => group.project?.name ?? t('services.group_other');
            return (
              <section data-services-group={group.id} data-hidden={groupHidden() ? '' : undefined} style={{ opacity: groupHidden() ? '0.55' : '1', 'margin-bottom': 'var(--space-1)' }}>
                <div class="svc-head" style={{ display: 'flex', 'align-items': 'center', gap: 'var(--space-2)', padding: '2px var(--space-1)', 'min-width': '0' }}>
                  <button
                    type="button"
                    data-services-group-toggle
                    aria-expanded={!isCollapsed()}
                    title={group.project?.root}
                    onClick={() => toggleLocalServicesGroup(group.id)}
                    style={{ ...ghostButton, flex: '1', 'min-width': '0', display: 'flex', 'align-items': 'center', gap: 'var(--space-2)', 'text-align': 'left', 'font-weight': '600' }}
                  >
                    <span aria-hidden="true" style={{ width: '10px', color: 'var(--text-muted)' }}>{isCollapsed() ? '▸' : '▾'}</span>
                    <span data-services-group-name style={{ overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>{title()}</span>
                    <Show when={group.project}>
                      {(pr) => <span data-services-group-kind style={{ 'font-weight': '400', color: 'var(--text-muted)', 'font-size': 'var(--font-caption)' }}>{t(`services.kind_${pr().kind}`)}</span>}
                    </Show>
                    <span data-services-group-count style={{ 'font-weight': '400', color: 'var(--text-muted)', 'font-size': 'var(--font-caption)' }}>{group.rows.length}</span>
                  </button>
                  <Show when={group.id !== OTHER_GROUP}>
                    <button
                      type="button"
                      data-services-group-hide
                      class="svc-act"
                      title={t('services.hide_hint')}
                      onClick={() => setLocalServicesHidden(`g:${group.id}`, !groupHidden())}
                      style={buttonStyle}
                    >
                      {groupHidden() ? t('services.unhide_group') : t('services.hide_group')}
                    </button>
                  </Show>
                </div>
                <Show when={!isCollapsed()}>
                  <For each={group.rows}>{(svc) => renderRow(svc, groupHidden())}</For>
                </Show>
              </section>
            );
          }}
        </For>
      </div>

      <div data-services-footer style={{ padding: 'var(--space-2) var(--space-3)', 'border-top': '1px solid var(--border)', 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', display: 'flex', gap: 'var(--space-2)' }}>
        <span data-services-docker>{dockerText()}</span>
        <Show when={localServicesSnapshot()?.truncated}>
          <span>· {t('services.truncated')}</span>
        </Show>
      </div>
    </div>
  );
};

export default LocalServicesPanel;
