/**
 * The chat's browser mode at the foot of the chat panel (#17): that it is on,
 * which site(s) the chat controls, the tab it would attach, Reset and Off.
 */

import { type Component, Show, createSignal } from 'solid-js';

import { t } from '../../i18n';
import { siteLabel, sitesSummary } from '../../lib/browser-agent';
import {
  boundTab,
  browserChat,
  focusedBrowserTab,
  resetBrowserChat,
  setAttachFocused,
  setBrowseMode,
} from '../../store/browser-agent';

const BROWSE = '#00C9DB';

const smallButton = {
  height: '20px',
  padding: '0 8px',
  'border-radius': '6px',
  border: '1px solid var(--border-subtle)',
  background: 'transparent',
  color: 'var(--text-secondary)',
  'font-size': '10px',
  'font-weight': '600',
  'font-family': 'inherit',
  cursor: 'pointer',
  'flex-shrink': '0',
} as const;

const BrowseModeBar: Component = () => {
  const [resetError, setResetError] = createSignal<string | null>(null);
  const chat = () => browserChat();
  const sites = () => sitesSummary(chat().origins);
  const focused = () => focusedBrowserTab();
  const focusedSite = () => {
    const f = focused();
    return f?.url ? siteLabel(f.url) : null;
  };

  const reset = () => {
    setResetError(null);
    resetBrowserChat().catch((e: unknown) => setResetError(String(e)));
  };

  return (
    <div
      data-browse-bar
      style={{
        'flex-shrink': '0',
        display: 'flex',
        'flex-direction': 'column',
        gap: '6px',
        padding: '8px 12px',
        'border-top': `1px solid ${BROWSE}33`,
        background: `${BROWSE}0c`,
      }}
    >
      <div style={{ display: 'flex', 'align-items': 'center', gap: '6px' }}>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke={BROWSE} stroke-width="2" stroke-linecap="round" aria-hidden="true">
          <circle cx="12" cy="12" r="10" />
          <path d="M2 12h20M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20" />
        </svg>
        <span style={{ 'font-size': '11px', 'font-weight': '700', color: BROWSE, flex: '1' }}>{t('browse.bar.title')}</span>
        <button type="button" data-browse-off style={smallButton} title={t('browse.bar.off_tip')} onClick={() => setBrowseMode(false)}>
          {t('browse.bar.off')}
        </button>
      </div>

      <Show
        when={sites()}
        fallback={
          <Show
            when={focused()}
            fallback={<span style={{ 'font-size': '10.5px', color: 'var(--text-muted)' }}>{t('browse.bar.will_open')}</span>}
          >
            <label style={{ display: 'flex', 'align-items': 'center', gap: '6px', 'font-size': '10.5px', color: 'var(--text-secondary)', cursor: 'pointer' }}>
              <input
                type="checkbox"
                data-browse-attach
                checked={chat().attachFocused}
                onChange={(e) => setAttachFocused(e.currentTarget.checked)}
                style={{ margin: '0', 'accent-color': BROWSE }}
              />
              <span style={{ overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap', 'min-width': '0' }}>
                {focusedSite() ? t('browse.bar.attach', { site: focusedSite()! }) : t('browse.bar.attach_tab')}
              </span>
            </label>
          </Show>
        }
      >
        {(s) => (
          <div style={{ display: 'flex', 'align-items': 'center', gap: '6px', 'min-width': '0' }}>
            <span
              data-browse-sites
              title={chat().origins.join('\n')}
              style={{
                display: 'inline-flex',
                'align-items': 'center',
                gap: '5px',
                padding: '2px 8px',
                'border-radius': '999px',
                background: `${BROWSE}1a`,
                border: `1px solid ${BROWSE}44`,
                color: BROWSE,
                'font-size': '10.5px',
                'font-weight': '600',
                overflow: 'hidden',
                'text-overflow': 'ellipsis',
                'white-space': 'nowrap',
                'min-width': '0',
              }}
            >
              <span aria-hidden="true" style={{ width: '5px', height: '5px', 'border-radius': '50%', background: boundTab() ? BROWSE : 'var(--text-ghost)', 'flex-shrink': '0' }} />
              {s().more > 0
                ? t('browse.bar.controlling_more', { site: s().first, count: String(s().more) })
                : t('browse.bar.controlling', { site: s().first })}
            </span>
            <span style={{ flex: '1' }} />
            <button
              type="button"
              data-browse-reset
              style={{ ...smallButton, opacity: chat().running ? '0.5' : '1', cursor: chat().running ? 'default' : 'pointer' }}
              disabled={chat().running}
              title={t('browse.bar.reset_tip')}
              onClick={reset}
            >
              {t('browse.bar.reset')}
            </button>
          </div>
        )}
      </Show>

      <Show when={resetError()}>
        <span role="alert" style={{ 'font-size': '10px', color: '#ef4444' }}>
          {t('browse.bar.reset_failed', { detail: resetError() ?? '' })}
        </span>
      </Show>
    </div>
  );
};

export default BrowseModeBar;
