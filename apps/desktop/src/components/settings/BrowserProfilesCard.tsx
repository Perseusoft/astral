import { type Component, For, Show, createSignal, onMount } from 'solid-js';

import { t } from '../../i18n';
import type { BrowserProfileDeleted, BrowserProfileInfo } from '../../lib/commands';
import { projectDisplayName } from '../../lib/browser-profile';
import { formatDateTime } from '../../lib/format-locale';
import { formatBytes } from '../../lib/resources-format';
import { Button } from '@astral/astral-ui';
import { SettingsCallout, SettingsGroup, SettingsRow } from './SettingsLayout';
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

  return (
    <SettingsGroup data-browser-profiles-card label={t('devmcp.section.profiles')}>
      <SettingsRow label={t('devmcp.profiles.title')} description={t('devmcp.profiles.desc')}>
        <Button variant="secondary" size="sm" onClick={() => void refreshBrowserProfiles()}>
          {t('devmcp.clients.refresh')}
        </Button>
      </SettingsRow>

      <Show when={browserProfilesError()}>
        <SettingsCallout variant="danger" onRetry={() => void refreshBrowserProfiles()} details={browserProfilesError()}>
          {t('devmcp.profiles.load_failed_short')}
        </SettingsCallout>
      </Show>

      <Show
        when={browserProfiles()}
        fallback={
          <Show when={!browserProfilesError()}>
            <div data-settings-row style={{ padding: '12px 16px', 'font-size': 'var(--font-small)', color: 'var(--text-muted)' }}>{t('devmcp.profiles.loading')}</div>
          </Show>
        }
      >
        {(list) => (
          <Show
            when={list().length > 0}
            fallback={
              <div data-settings-row data-browser-profiles-empty style={{ padding: '12px 16px', 'font-size': 'var(--font-small)', color: 'var(--text-muted)' }}>
                {t('devmcp.profiles.empty')}
              </div>
            }
          >
            <For each={list()}>
              {(p) => (
                <SettingsRow
                  data-browser-profile={p.id}
                  data-in-use={p.inUse ? 'true' : undefined}
                  label={
                    <span style={{ display: 'inline-flex', gap: '8px', 'align-items': 'baseline' }}>
                      {projectDisplayName(p)}
                      <Show when={p.label !== p.id}>
                        <span class="mono" style={{ 'font-size': '11px', 'font-weight': '400', color: 'var(--text-muted)' }}>{p.id}</span>
                      </Show>
                    </span>
                  }
                  description={
                    <>
                      {t('devmcp.profiles.created', { date: formatDateTime(p.createdAt) })}
                      {' · '}
                      {p.sizeBytes != null ? t('devmcp.profiles.size', { size: formatBytes(p.sizeBytes) }) : t('devmcp.profiles.size_unknown')}
                      <Show when={p.inUse}>
                        {' · '}
                        <span style={{ color: 'var(--success)' }}>
                          {p.openTabs.length === 1
                            ? t('devmcp.profiles.in_use_one')
                            : t('devmcp.profiles.in_use_many', { count: String(p.openTabs.length) })}
                        </span>
                      </Show>
                    </>
                  }
                >
                  <Show
                    when={confirming() === p.id}
                    fallback={
                      <Button
                        variant="secondary"
                        size="sm"
                        data-browser-profile-delete={p.id}
                        disabled={p.inUse || !!busy()}
                        title={p.inUse ? t('devmcp.profiles.delete_in_use_tip') : t('devmcp.profiles.delete_tip')}
                        onClick={() => setConfirming(p.id)}
                        style={{ color: 'var(--danger)' }}
                      >
                        {t('devmcp.profiles.delete')}
                      </Button>
                    }
                  >
                    <span style={{ 'font-size': 'var(--font-small)', color: 'var(--text-secondary)', 'max-width': '180px' }}>
                      {t('devmcp.profiles.confirm_delete', { name: projectDisplayName(p) })}
                    </span>
                    <Button
                      variant="danger"
                      size="sm"
                      data-browser-profile-confirm={p.id}
                      disabled={!!busy()}
                      onClick={() => void remove(p)}
                      style={{ background: 'var(--danger)', color: '#fff' }}
                    >
                      {busy() === p.id ? t('common.loading') : t('devmcp.profiles.delete')}
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setConfirming(null)}>
                      {t('common.cancel')}
                    </Button>
                  </Show>
                </SettingsRow>
              )}
            </For>
          </Show>
        )}
      </Show>

      <Show when={message()}>
        {(m) => (
          <SettingsCallout
            variant={m().tone === 'error' ? 'danger' : m().tone === 'warn' ? 'warning' : 'info'}
            data-browser-profile-message={m().tone}
            role={m().tone === 'ok' ? 'status' : 'alert'}
          >
            {m().text}
          </SettingsCallout>
        )}
      </Show>
    </SettingsGroup>
  );
};

export default BrowserProfilesCard;
