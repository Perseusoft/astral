/**
 * The drawer's AI strip: whether AI agents can read this tab (and the switch
 * to change it), and the two ways to hand the whole tab to an AI: "Ask AI
 * about this tab" (the Astral chat) and "Copy summary for AI" (clipboard).
 *
 * The switch is the panel header's "Share with AI" (`DevShareToggle`): same
 * state (`store/devmcp.ts` `isTabReachable` / `isTabShared`) and same action
 * (`setTabSharedWithAi`). With Developer mode off it says so and opens
 * Settings › Developer; when the scope already covers every browser tab it
 * shows as on and opens Settings too, since there is nothing to toggle here.
 */

import { type Component, Show } from 'solid-js';

import { t } from '../../../i18n';
import { countLabel } from '../../../lib/devtools';
import { OPEN_SETTINGS_EVENT } from '../../../lib/tour-steps';
import { devmcpClients, devmcpEnabled, devmcpSettings, isTabReachable, isTabShared, setTabSharedWithAi } from '../../../store/devmcp';
import { ASK_BTN, SMALL_BTN } from './shared';

/** The colour Developer mode's agent chrome uses (`DevMcpPanelChrome.tsx`). */
const AGENT = '#8b5cf6';

type Access = 'devmode-off' | 'shared' | 'not-shared' | 'widened';

function openDeveloperSettings(): void {
  window.dispatchEvent(new CustomEvent(OPEN_SETTINGS_EVENT, { detail: { tab: 'developer' } }));
}

export const AiBar: Component<{
  tabId: string;
  /** There is something to summarise. */
  hasData: boolean;
  onAsk: () => void;
  onCopy: () => void;
}> = (props) => {
  const access = (): Access => {
    if (!devmcpEnabled()) return 'devmode-off';
    if ((devmcpSettings()?.scope ?? 'shared') !== 'shared') return isTabReachable(props.tabId) ? 'widened' : 'not-shared';
    return isTabShared(props.tabId) ? 'shared' : 'not-shared';
  };
  const on = () => access() === 'shared' || access() === 'widened';
  const label = () => (access() === 'devmode-off' ? t('devtools.ai.devmode_off') : t(on() ? 'devtools.ai.on' : 'devtools.ai.off'));
  const tip = () => {
    switch (access()) {
      case 'devmode-off':
        return t('devtools.ai.devmode_off_tip');
      case 'widened':
        return t('devtools.ai.widened_tip');
      case 'shared':
        return t('devtools.ai.on_tip');
      default:
        return t('devtools.ai.off_tip');
    }
  };

  function onChip() {
    switch (access()) {
      case 'shared':
        void setTabSharedWithAi(props.tabId, false);
        return;
      case 'not-shared':
        void setTabSharedWithAi(props.tabId, true);
        return;
      default:
        openDeveloperSettings();
    }
  }

  const clients = () => (devmcpEnabled() ? devmcpClients().length : 0);

  return (
    <div
      data-devtools-ai-bar
      style={{
        display: 'flex',
        'align-items': 'center',
        gap: '8px',
        padding: '4px 8px',
        'border-bottom': '1px solid var(--border-subtle)',
        background: on() ? `color-mix(in srgb, ${AGENT} 6%, transparent)` : 'var(--surface-1)',
        'flex-shrink': '0',
        'min-width': '0',
        overflow: 'hidden',
      }}
    >
      <button
        type="button"
        data-devtools-ai-access={access()}
        data-devtools-devmode-off={access() === 'devmode-off' ? '' : undefined}
        aria-pressed={access() === 'devmode-off' ? undefined : on() ? 'true' : 'false'}
        title={tip()}
        onClick={onChip}
        style={{
          display: 'inline-flex',
          'align-items': 'center',
          gap: '6px',
          height: '22px',
          padding: '0 9px 0 6px',
          'border-radius': '999px',
          border: `1px solid ${on() ? `${AGENT}88` : 'var(--border-default)'}`,
          background: on() ? `${AGENT}1f` : 'transparent',
          color: on() ? AGENT : 'var(--text-secondary)',
          'font-size': '10.5px',
          'font-weight': '700',
          'font-family': 'inherit',
          cursor: 'pointer',
          'white-space': 'nowrap',
          'flex-shrink': '0',
        }}
      >
        {/* A switch knob: reads as on/off at a glance. */}
        <Show
          when={access() !== 'devmode-off'}
          fallback={
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <rect x="5" y="11" width="14" height="10" rx="2" />
              <path d="M8 11V7a4 4 0 0 1 8 0v4" />
            </svg>
          }
        >
          <span
            aria-hidden="true"
            style={{
              position: 'relative',
              width: '20px',
              height: '12px',
              'border-radius': '999px',
              background: on() ? AGENT : 'var(--border-default)',
              transition: 'background 120ms',
              'flex-shrink': '0',
            }}
          >
            <span
              style={{
                position: 'absolute',
                top: '2px',
                left: on() ? '10px' : '2px',
                width: '8px',
                height: '8px',
                'border-radius': '50%',
                background: '#fff',
                transition: 'left 120ms',
              }}
            />
          </span>
        </Show>
        {label()}
      </button>
      <Show when={on()}>
        <span class="mono" data-devtools-ai-tab title={t('devtools.ai.tab_id_tip')} style={{ 'font-size': '10px', color: 'var(--text-muted)', 'white-space': 'nowrap', overflow: 'hidden', 'text-overflow': 'ellipsis', 'min-width': '0' }}>
          tabId: {props.tabId}
        </span>
      </Show>
      <Show when={clients() > 0}>
        <span data-devtools-ai-clients style={{ display: 'inline-flex', 'align-items': 'center', gap: '4px', 'font-size': '10px', color: AGENT, 'white-space': 'nowrap' }}>
          <span aria-hidden="true" style={{ width: '6px', height: '6px', 'border-radius': '50%', background: AGENT }} />
          {countLabel('devtools.ai.agents', clients())}
        </span>
      </Show>
      <span style={{ flex: '1' }} />
      <button
        type="button"
        data-devtools-ai-copy
        disabled={!props.hasData}
        title={t('devtools.ai.copy_summary_tip')}
        onClick={() => props.onCopy()}
        style={{ ...SMALL_BTN, opacity: props.hasData ? '1' : '0.5', cursor: props.hasData ? 'pointer' : 'not-allowed' }}
      >
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect x="9" y="9" width="12" height="12" rx="2" />
          <path d="M5 15V5a2 2 0 0 1 2-2h10" />
        </svg>
        {t('devtools.ai.copy_summary')}
      </button>
      <button
        type="button"
        data-devtools-ai-ask
        disabled={!props.hasData}
        title={t('devtools.ai.ask_tab_tip')}
        onClick={() => props.onAsk()}
        style={{ ...ASK_BTN, opacity: props.hasData ? '1' : '0.5', cursor: props.hasData ? 'pointer' : 'not-allowed' }}
      >
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" />
        </svg>
        {t('devtools.ai.ask_tab')}
      </button>
    </div>
  );
};
