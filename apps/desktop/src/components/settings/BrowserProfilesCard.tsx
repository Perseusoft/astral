import { type Component, For, Show, createSignal, onMount } from 'solid-js';

import { t } from '../../i18n';
import type { BrowserProfileDeleted, BrowserProfileInfo } from '../../lib/commands';
import { projectDisplayName } from '../../lib/browser-profile';
import { formatDateTime } from '../../lib/format-locale';
import { formatBytes } from '../../lib/resources-format';
import {
  browserProfiles,
  browserProfilesError,
  deleteBrowserProfile,
  refreshBrowserProfiles,
} from '../../store/browser-profiles';

/**
 * Settings → Developer → Browser profiles: the project jars Rust knows, and
 * deleting one.
 *
 * Rust refuses a delete while a tab uses the profile, so the button is
 * disabled then (and Rust's message is shown if it refuses anyway). A delete
 * has three honest outcomes, and the card says which one happened:
 *
 *  • gone now;
 *  • `removalPendingRestart` — macOS keeps the store of a webview this session
 *    used; its contents were wiped now and the folder goes at the next launch;
 *  • `warning` — the data could not be proven gone. Shown as a warning, never
 *    as a clean delete.
 */

const RISK = '#ef4444';
const WARN = '#f59e0b';

/** The sentence for a delete result. */
export function deleteOutcome(name: string, r: BrowserProfileDeleted): { text: string; tone: 'ok' | 'warn' } {
  if (r.warning) return { text: t('devmcp.profiles.delete_warning', { name, warning: r.warning }), tone: 'warn' };
  if (r.removalPendingRestart) return { text: t('devmcp.profiles.pending_restart', { name }), tone: 'ok' };
  return { text: t('devmcp.profiles.deleted', { name }), tone: 'ok' };
}

export const BrowserProfilesCard: Component = () => {
  const [confirming, setConfirming] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal<string | null>(null);
  const [message, setMessage] = createSignal<{ text: string; tone: 'ok' | 'warn' | 'error' } | null>(null);

  onMount(() => void refreshBrowserProfiles());

  async function remove(p: BrowserProfileInfo): Promise<void> {
    const name = projectDisplayName(p);
    setBusy(p.id);
    setMessage(null);
    try {
      setMessage(deleteOutcome(name, await deleteBrowserProfile(p.id)));
    } catch (error) {
      setMessage({ text: t('devmcp.profiles.delete_failed', { name, error: String(error) }), tone: 'error' });
    } finally {
      setBusy(null);
      setConfirming(null);
    }
  }

  const SMALL_BTN = {
    padding: '4px 10px',
    'border-radius': '7px',
    'font-size': 'var(--font-caption)',
    'font-family': 'inherit',
    'flex-shrink': '0',
  } as const;

  return (
    <div
      data-browser-profiles-card
      style={{
        background: 'var(--surface-1)',
        border: '1px solid var(--border-subtle)',
        'border-radius': '12px',
        padding: '14px 16px',
        display: 'flex',
        'flex-direction': 'column',
        gap: '8px',
      }}
    >
      <div style={{ display: 'flex', 'align-items': 'center', gap: '8px' }}>
        <div style={{ flex: '1' }}>
          <div style={{ 'font-size': 'var(--font-small)', 'font-weight': 'var(--font-weight-bold)', color: 'var(--text-primary)' }}>{t('devmcp.profiles.title')}</div>
          <div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'line-height': '1.5' }}>{t('devmcp.profiles.desc')}</div>
        </div>
        <button
          type="button"
          onClick={() => void refreshBrowserProfiles()}
          style={{ ...SMALL_BTN, border: '1px solid var(--border-subtle)', background: 'transparent', color: 'var(--text-muted)', cursor: 'pointer' }}
        >
          {t('devmcp.clients.refresh')}
        </button>
      </div>

      <Show when={browserProfilesError()}>
        <div role="alert" style={{ 'font-size': 'var(--font-caption)', color: RISK }}>{t('devmcp.profiles.load_failed', { error: browserProfilesError()! })}</div>
      </Show>

      <Show
        when={browserProfiles()}
        fallback={<Show when={!browserProfilesError()}><div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>{t('devmcp.profiles.loading')}</div></Show>}
      >
        {(list) => (
          <Show when={list().length > 0} fallback={<div data-browser-profiles-empty style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>{t('devmcp.profiles.empty')}</div>}>
            <ul style={{ margin: '0', padding: '0', 'list-style': 'none' }}>
              <For each={list()}>
                {(p) => (
                  <li
                    data-browser-profile={p.id}
                    data-in-use={p.inUse ? 'true' : undefined}
                    style={{ display: 'flex', gap: '10px', 'align-items': 'center', padding: '8px 0', 'border-top': '1px solid var(--border-subtle)' }}
                  >
                    <div style={{ flex: '1', 'min-width': '0' }}>
                      <div style={{ display: 'flex', gap: '6px', 'align-items': 'baseline' }}>
                        <span style={{ 'font-size': 'var(--font-small)', 'font-weight': 'var(--font-weight-medium)', color: 'var(--text-primary)' }}>{projectDisplayName(p)}</span>
                        <Show when={p.label !== p.id}>
                          <span class="mono" style={{ 'font-size': '10px', color: 'var(--text-ghost)' }}>{p.id}</span>
                        </Show>
                      </div>
                      <div style={{ 'font-size': '10.5px', color: 'var(--text-muted)' }}>
                        {t('devmcp.profiles.created', { date: formatDateTime(p.createdAt) })}
                        {' · '}
                        {p.sizeBytes != null ? t('devmcp.profiles.size', { size: formatBytes(p.sizeBytes) }) : t('devmcp.profiles.size_unknown')}
                        <Show when={p.inUse}>
                          {' · '}
                          <span style={{ color: '#10b981' }}>
                            {p.openTabs.length === 1
                              ? t('devmcp.profiles.in_use_one')
                              : t('devmcp.profiles.in_use_many', { count: String(p.openTabs.length) })}
                          </span>
                        </Show>
                      </div>
                    </div>
                    <Show
                      when={confirming() === p.id}
                      fallback={
                        <button
                          type="button"
                          data-browser-profile-delete={p.id}
                          disabled={p.inUse || !!busy()}
                          title={p.inUse ? t('devmcp.profiles.delete_in_use_tip') : t('devmcp.profiles.delete_tip')}
                          onClick={() => setConfirming(p.id)}
                          style={{
                            ...SMALL_BTN,
                            border: `1px solid ${RISK}55`,
                            background: `${RISK}10`,
                            color: RISK,
                            opacity: p.inUse ? '0.45' : '1',
                            cursor: p.inUse ? 'not-allowed' : 'pointer',
                          }}
                        >
                          {t('devmcp.profiles.delete')}
                        </button>
                      }
                    >
                      <div style={{ display: 'flex', gap: '6px', 'align-items': 'center' }}>
                        <span style={{ 'font-size': '10.5px', color: 'var(--text-secondary)', 'max-width': '200px' }}>
                          {t('devmcp.profiles.confirm_delete', { name: projectDisplayName(p) })}
                        </span>
                        <button
                          type="button"
                          data-browser-profile-confirm={p.id}
                          disabled={!!busy()}
                          onClick={() => void remove(p)}
                          style={{ ...SMALL_BTN, border: `1px solid ${RISK}`, background: RISK, color: '#fff', cursor: 'pointer' }}
                        >
                          {busy() === p.id ? t('common.loading') : t('devmcp.profiles.delete')}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirming(null)}
                          style={{ ...SMALL_BTN, border: '1px solid var(--border-subtle)', background: 'transparent', color: 'var(--text-muted)', cursor: 'pointer' }}
                        >
                          {t('common.cancel')}
                        </button>
                      </div>
                    </Show>
                  </li>
                )}
              </For>
            </ul>
          </Show>
        )}
      </Show>

      <Show when={message()}>
        {(m) => (
          <div
            role={m().tone === 'ok' ? 'status' : 'alert'}
            data-browser-profile-message={m().tone}
            style={{ 'font-size': 'var(--font-caption)', color: m().tone === 'error' ? RISK : m().tone === 'warn' ? WARN : '#10b981', 'line-height': '1.5' }}
          >
            {m().text}
          </div>
        )}
      </Show>
    </div>
  );
};

export default BrowserProfilesCard;
