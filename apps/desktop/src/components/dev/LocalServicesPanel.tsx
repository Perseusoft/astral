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
  baseName,
  healthTone,
  loginChip,
  matchesFilter,
  serviceUrl,
} from '../../lib/local-services';
import { passwordsList, type PasswordEntry } from '../../lib/passwords';
import { dataStore } from '../../store/data';
import {
  checkLocalService,
  localServicesChecking,
  localServicesError,
  localServicesProbes,
  localServicesShowAll,
  localServicesSnapshot,
  setLocalServicesShowAll,
  startLocalServices,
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
  const rows = createMemo(() =>
    (localServicesSnapshot()?.services ?? []).filter((s) => matchesFilter(s, probeOf(s), needle())),
  );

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
        <Show when={(localServicesSnapshot()?.services.length ?? 0) > 0 && rows().length === 0}>
          <div data-services-no-match style={{ color: 'var(--text-muted)', 'font-size': 'var(--font-small)', padding: 'var(--space-3)' }}>{t('services.no_match')}</div>
        </Show>

        <For each={rows()}>
          {(svc) => {
            const chip = () => loginChip(logins(), svc.port);
            const url = () => serviceUrl(svc, probeOf(svc));
            const busy = () => localServicesChecking().has(svc.key);
            return (
              <div
                role="listitem"
                data-services-row={svc.key}
                style={{ display: 'flex', 'flex-direction': 'column', gap: '4px', padding: 'var(--space-2)', 'border-radius': 'var(--radius-md)', 'border-bottom': '1px solid var(--border)' }}
              >
                <div style={{ display: 'flex', 'align-items': 'center', gap: 'var(--space-2)', 'min-width': '0' }}>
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
                  <span data-services-title style={{ flex: '1', 'min-width': '0', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap', 'font-size': 'var(--font-ui)', 'font-weight': '500' }}>
                    {heading(svc)}
                  </span>
                  <Show when={showName(svc)}>
                    <span class="mono" data-services-name title={nameOf(svc)} style={{ 'flex-shrink': '0', 'max-width': '40%', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap', 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>
                      {nameOf(svc)}
                    </span>
                  </Show>
                </div>
                <div data-services-meta class="mono" style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
                  {secondLine(svc)}
                </div>
                <div style={{ display: 'flex', 'flex-wrap': 'wrap', gap: '4px', 'align-items': 'center' }}>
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
                  <span style={{ flex: '1' }} />
                  <button type="button" data-services-open disabled={!url()} title={url() ? t('services.open_title', { url: url() ?? '' }) : undefined} onClick={() => open(svc)} style={buttonStyle}>
                    {t('services.open')}
                  </button>
                  <button type="button" data-services-copy disabled={!url()} onClick={() => void copy(svc)} style={buttonStyle}>
                    {copied() === svc.key ? t('services.copied') : t('services.copy')}
                  </button>
                  <button type="button" data-services-check disabled={busy() || svc.port === null} title={t('services.check_title')} onClick={() => void checkLocalService(svc.key)} style={buttonStyle}>
                    {busy() ? t('services.checking') : t('services.check')}
                  </button>
                </div>
              </div>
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
