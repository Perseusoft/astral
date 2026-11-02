import { type Component, For, Show, createSignal, onCleanup, onMount } from 'solid-js';

import { t } from '../../i18n';
import type { DevMcpGroups, DevMcpScope, DevMcpSettings } from '../../lib/commands';
import { formatDateTime } from '../../lib/format-locale';
import BrowserProfilesCard from './BrowserProfilesCard';
import McpClientsCard from './McpClientsCard';
import {
  clientDisplayName,
  devmcpClients,
  devmcpStatusSignal,
  disconnectDevMcpClients,
  refreshDevMcpStatus,
  updateDevMcpSettings,
} from '../../store/devmcp';

/**
 * Settings → Developer: Developer mode / MCP.
 *
 * Every control writes the **whole** settings object through
 * `devmcp_set_settings`, which Rust saves and applies live (socket up or down,
 * capture re-synced, `tools/list_changed` sent). Nothing here enforces
 * anything — `crates/astral-mcp/src/policy.rs` checks every call — so the job
 * of this pane is to say plainly what each switch hands to an agent.
 *
 * While the mode is off, everything but the master switch sits in a disabled
 * `<fieldset>`: the choices are still visible (so the user can read what they
 * would be turning on), but cannot be changed until they turn it on.
 */

const SCOPES: readonly DevMcpScope[] = ['shared', 'browser', 'browser_and_streaming'];

/** In the order the pane lists them. The last two are off by default and marked risky. */
const GROUPS: ReadonlyArray<{ key: keyof DevMcpGroups; risky: boolean }> = [
  { key: 'read', risky: false },
  { key: 'navigate', risky: false },
  { key: 'interact', risky: false },
  { key: 'network', risky: false },
  { key: 'console', risky: false },
  { key: 'screenshot', risky: false },
  { key: 'evaluate', risky: true },
  { key: 'passwordFields', risky: true },
];

const CARD = {
  background: 'var(--surface-1)',
  border: '1px solid var(--border-subtle)',
  'border-radius': '12px',
  padding: '14px 16px',
} as const;

const TITLE = {
  'font-size': 'var(--font-small)',
  'font-weight': 'var(--font-weight-bold)',
  color: 'var(--text-primary)',
} as const;

const HINT = { 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'line-height': '1.5' } as const;

const RISK = '#ef4444';

interface SwitchProps {
  checked: boolean;
  label: string;
  disabled?: boolean;
  risky?: boolean;
  onToggle: () => void;
  testId?: string;
}

function ToggleSwitch(props: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={props.checked}
      aria-label={props.label}
      title={props.label}
      disabled={props.disabled}
      data-devmcp-switch={props.testId}
      onClick={() => props.onToggle()}
      style={{
        'flex-shrink': '0',
        width: '40px',
        height: '22px',
        'border-radius': '11px',
        border: 'none',
        cursor: props.disabled ? 'not-allowed' : 'pointer',
        background: props.checked ? (props.risky ? RISK : 'var(--accent)') : 'rgba(127,127,127,0.25)',
        position: 'relative',
        transition: 'background 200ms ease',
        padding: '0',
        opacity: props.disabled ? '0.5' : '1',
      }}
    >
      <span
        style={{
          position: 'absolute',
          top: '3px',
          left: props.checked ? '21px' : '3px',
          width: '16px',
          height: '16px',
          'border-radius': '50%',
          background: '#fff',
          transition: 'left 200ms ease',
          'box-shadow': '0 1px 3px rgba(0,0,0,0.3)',
        }}
      />
    </button>
  );
}

const DeveloperSettings: Component = () => {
  const [saveError, setSaveError] = createSignal<string | null>(null);
  const [copied, setCopied] = createSignal(false);
  let copiedTimer: ReturnType<typeof setTimeout> | undefined;

  onMount(() => {
    // The pane may be the first thing to ask (an HMR reload, a missed event).
    void refreshDevMcpStatus();
  });
  onCleanup(() => clearTimeout(copiedTimer));

  const status = () => devmcpStatusSignal();
  const settings = (): DevMcpSettings | null => status()?.settings ?? null;
  const enabled = () => !!settings()?.enabled;
  const supported = () => status()?.platformSupported !== false;

  async function save(patch: (current: DevMcpSettings) => DevMcpSettings): Promise<void> {
    const current = settings();
    if (!current) return;
    setSaveError(null);
    try {
      await updateDevMcpSettings(patch(current));
    } catch (error) {
      setSaveError(t('devmcp.save_failed', { error: String(error) }));
    }
  }

  const setEnabled = (value: boolean) => save((s) => ({ ...s, enabled: value }));
  const setScope = (scope: DevMcpScope) => save((s) => ({ ...s, scope }));
  const setGroup = (key: keyof DevMcpGroups, value: boolean) =>
    save((s) => ({ ...s, groups: { ...s.groups, [key]: value } }));

  async function copyCommand(): Promise<void> {
    const command = status()?.connectCommand;
    if (!command) return;
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      clearTimeout(copiedTimer);
      copiedTimer = setTimeout(() => setCopied(false), 1_500);
    } catch (error) {
      console.warn('[devmcp] could not copy the connect command:', error);
    }
  }

  const connectionLine = (): { text: string; tone: 'ok' | 'muted' | 'error' } => {
    const s = status();
    if (!s) return { text: t('devmcp.loading'), tone: 'muted' };
    if (!s.platformSupported) return { text: t('devmcp.connection.unsupported'), tone: 'muted' };
    if (s.error) return { text: t('devmcp.connection.error', { error: s.error }), tone: 'error' };
    if (!s.settings.enabled) return { text: t('devmcp.connection.off'), tone: 'muted' };
    if (s.listening) return { text: t('devmcp.connection.listening'), tone: 'ok' };
    return { text: t('devmcp.connection.not_listening'), tone: 'muted' };
  };

  return (
    <div
      data-devmcp-settings
      style={{
        display: 'flex',
        'flex-direction': 'column',
        gap: '14px',
        padding: '20px',
        'max-width': '640px',
        width: '100%',
        margin: '0 auto',
        'box-sizing': 'border-box',
      }}
    >
      <div>
        <div style={{ display: 'flex', 'align-items': 'center', gap: '8px', 'margin-bottom': '4px' }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <polyline points="16 18 22 12 16 6" />
            <polyline points="8 6 2 12 8 18" />
          </svg>
          <span style={{ 'font-size': 'var(--font-h1)', 'font-weight': 'var(--font-weight-bold)', color: 'var(--text-primary)' }}>
            {t('devmcp.title')}
          </span>
        </div>
        <div style={HINT}>{t('devmcp.subtitle')}</div>
      </div>

      <Show when={settings()} fallback={<div data-devmcp-loading style={HINT}>{t('devmcp.loading')}</div>}>
        {/* Master switch */}
        <div style={{ ...CARD, display: 'flex', 'flex-direction': 'column', gap: '10px', 'border-color': enabled() ? 'var(--accent)' : 'var(--border-subtle)' }}>
          <div style={{ display: 'flex', 'align-items': 'center', gap: '12px' }}>
            <div style={{ flex: '1', 'min-width': '0' }}>
              <div style={{ ...TITLE, 'margin-bottom': '2px' }}>{t('devmcp.enable.title')}</div>
              <div style={HINT}>{t('devmcp.enable.desc')}</div>
            </div>
            <ToggleSwitch
              testId="enabled"
              checked={enabled()}
              label={t(enabled() ? 'devmcp.enable.off_hint' : 'devmcp.enable.on_hint')}
              // Turning it on where it cannot work would only produce an error;
              // turning it off always has to be possible.
              disabled={!supported() && !enabled()}
              onToggle={() => void setEnabled(!enabled())}
            />
          </div>
          <div
            role="note"
            data-devmcp-warning
            style={{
              display: 'flex',
              gap: '8px',
              padding: '8px 10px',
              'border-radius': '8px',
              background: 'rgba(245,158,11,0.10)',
              border: '1px solid rgba(245,158,11,0.30)',
              'font-size': 'var(--font-caption)',
              color: 'var(--text-secondary)',
              'line-height': '1.5',
            }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#f59e0b" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style={{ 'flex-shrink': '0', 'margin-top': '1px' }} aria-hidden="true">
              <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
              <path d="M12 9v4M12 17h.01" />
            </svg>
            <span>{t('devmcp.enable.warning')}</span>
          </div>
          <Show when={!supported()}>
            <div data-devmcp-unsupported style={{ ...HINT, color: 'var(--text-secondary)' }}>{t('devmcp.unsupported')}</div>
          </Show>
          <Show when={saveError()}>
            <div role="alert" data-devmcp-error style={{ ...HINT, color: RISK }}>{saveError()}</div>
          </Show>
        </div>

        {/* Connect your AI tool — directly under the master switch, and usable
            whatever the switch says: it only edits the tool's config file, so
            "turn on, then Connect" is two clicks with nothing to scroll to. */}
        <McpClientsCard bridgeWarning={status()?.bridgeWarning} enabled={enabled()} />

        <fieldset
          data-devmcp-controls
          disabled={!enabled()}
          style={{
            border: 'none',
            margin: '0',
            padding: '0',
            'min-width': '0',
            display: 'flex',
            'flex-direction': 'column',
            gap: '14px',
            opacity: enabled() ? '1' : '0.55',
            transition: 'opacity 200ms ease',
          }}
        >
          <Show when={!enabled()}>
            <div style={HINT}>{t('devmcp.disabled_note')}</div>
          </Show>

          {/* Scope */}
          <div style={CARD}>
            <div style={{ ...TITLE, 'margin-bottom': '8px' }} id="devmcp-scope-title">{t('devmcp.scope.title')}</div>
            <div role="radiogroup" aria-labelledby="devmcp-scope-title" style={{ display: 'flex', 'flex-direction': 'column', gap: '6px' }}>
              <For each={SCOPES}>
                {(scope) => {
                  const active = () => settings()?.scope === scope;
                  return (
                    <button
                      type="button"
                      role="radio"
                      aria-checked={active()}
                      data-devmcp-scope={scope}
                      disabled={!enabled()}
                      onClick={() => void setScope(scope)}
                      style={{
                        display: 'flex',
                        gap: '10px',
                        'align-items': 'flex-start',
                        'text-align': 'left',
                        padding: '8px 10px',
                        'border-radius': '8px',
                        border: `1px solid ${active() ? 'var(--accent)' : 'var(--border-subtle)'}`,
                        background: active() ? 'rgba(255,122,61,0.06)' : 'transparent',
                        cursor: enabled() ? 'pointer' : 'not-allowed',
                        'font-family': 'inherit',
                        color: 'inherit',
                      }}
                    >
                      <span
                        aria-hidden="true"
                        style={{
                          'flex-shrink': '0',
                          'margin-top': '2px',
                          width: '12px',
                          height: '12px',
                          'border-radius': '50%',
                          border: `2px solid ${active() ? 'var(--accent)' : 'var(--text-ghost)'}`,
                          background: active() ? 'var(--accent)' : 'transparent',
                          'box-shadow': active() ? 'inset 0 0 0 2px var(--surface-1)' : 'none',
                        }}
                      />
                      <span style={{ display: 'flex', 'flex-direction': 'column', gap: '2px', 'min-width': '0' }}>
                        <span style={{ 'font-size': 'var(--font-small)', 'font-weight': 'var(--font-weight-medium)', color: 'var(--text-primary)' }}>
                          {t(`devmcp.scope.${scope}`)}
                        </span>
                        <span style={HINT}>{t(`devmcp.scope.${scope}_note`)}</span>
                      </span>
                    </button>
                  );
                }}
              </For>
            </div>
          </div>

          {/* Tool groups */}
          <div style={CARD}>
            <div style={{ ...TITLE, 'margin-bottom': '8px' }}>{t('devmcp.groups.title')}</div>
            <div style={{ display: 'flex', 'flex-direction': 'column' }}>
              <For each={GROUPS}>
                {(group) => {
                  const on = () => !!settings()?.groups[group.key];
                  return (
                    <div
                      data-devmcp-group={group.key}
                      data-risky={group.risky ? 'true' : undefined}
                      style={{
                        display: 'flex',
                        'align-items': 'center',
                        gap: '12px',
                        padding: '8px 0',
                        'border-top': '1px solid var(--border-subtle)',
                      }}
                    >
                      <div style={{ flex: '1', 'min-width': '0' }}>
                        <div style={{ display: 'flex', 'align-items': 'center', gap: '6px' }}>
                          <span style={{ 'font-size': 'var(--font-small)', 'font-weight': 'var(--font-weight-medium)', color: 'var(--text-primary)' }}>
                            {t(`devmcp.group.${group.key}`)}
                          </span>
                          <Show when={group.risky}>
                            <span
                              data-devmcp-risky
                              style={{
                                'font-size': '9px',
                                'font-weight': '700',
                                'text-transform': 'uppercase',
                                'letter-spacing': '0.04em',
                                color: RISK,
                                border: `1px solid ${RISK}66`,
                                background: `${RISK}14`,
                                padding: '1px 6px',
                                'border-radius': '999px',
                              }}
                            >
                              {t('devmcp.risky')}
                            </span>
                          </Show>
                        </div>
                        <div style={HINT}>{t(`devmcp.group.${group.key}_desc`)}</div>
                      </div>
                      <ToggleSwitch
                        testId={group.key}
                        checked={on()}
                        risky={group.risky}
                        label={t(`devmcp.group.${group.key}`)}
                        disabled={!enabled()}
                        onToggle={() => void setGroup(group.key, !on())}
                      />
                    </div>
                  );
                }}
              </For>
            </div>
          </div>

          {/* Connection */}
          <div style={{ ...CARD, display: 'flex', 'flex-direction': 'column', gap: '10px' }}>
            <div style={{ display: 'flex', 'align-items': 'center', gap: '8px' }}>
              <span style={{ ...TITLE, flex: '1' }}>{t('devmcp.connection.title')}</span>
              <span
                data-devmcp-connection={connectionLine().tone}
                style={{
                  display: 'inline-flex',
                  'align-items': 'center',
                  gap: '6px',
                  'font-size': 'var(--font-caption)',
                  color: connectionLine().tone === 'error' ? RISK : connectionLine().tone === 'ok' ? '#10b981' : 'var(--text-muted)',
                }}
              >
                <span
                  aria-hidden="true"
                  style={{
                    width: '7px',
                    height: '7px',
                    'border-radius': '50%',
                    background: connectionLine().tone === 'error' ? RISK : connectionLine().tone === 'ok' ? '#10b981' : 'var(--text-ghost)',
                  }}
                />
                {connectionLine().text}
              </span>
            </div>

            <div>
              <div style={{ ...HINT, 'margin-bottom': '4px' }}>{t('devmcp.connection.command_label')}</div>
              <div style={{ display: 'flex', gap: '6px', 'align-items': 'stretch' }}>
                <code
                  data-devmcp-command
                  class="mono"
                  style={{
                    flex: '1',
                    'min-width': '0',
                    padding: '6px 8px',
                    'border-radius': '6px',
                    background: 'var(--surface-2)',
                    border: '1px solid var(--border-subtle)',
                    'font-size': '11px',
                    color: 'var(--text-primary)',
                    overflow: 'auto',
                    'white-space': 'nowrap',
                    'user-select': 'all',
                  }}
                >
                  {status()?.connectCommand}
                </code>
                <button
                  type="button"
                  data-devmcp-copy
                  title={t('devmcp.connection.copy_tip')}
                  onClick={() => void copyCommand()}
                  style={{
                    padding: '0 10px',
                    'border-radius': '6px',
                    border: '1px solid var(--border-subtle)',
                    background: 'transparent',
                    color: 'var(--text-secondary)',
                    cursor: enabled() ? 'pointer' : 'not-allowed',
                    'font-size': 'var(--font-caption)',
                    'font-family': 'inherit',
                  }}
                >
                  {copied() ? t('devmcp.connection.copied') : t('devmcp.connection.copy')}
                </button>
              </div>
            </div>

            <div>
              <div style={{ ...HINT, 'font-weight': 'var(--font-weight-bold)', 'margin-bottom': '4px' }}>
                {t('devmcp.connection.clients_title')}
              </div>
              <Show
                when={devmcpClients().length > 0}
                fallback={<div data-devmcp-no-clients style={HINT}>{t('devmcp.connection.no_clients')}</div>}
              >
                <ul data-devmcp-clients style={{ margin: '0', padding: '0', 'list-style': 'none', display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
                  <For each={devmcpClients()}>
                    {(client) => (
                      <li data-devmcp-client={client.sessionId} style={{ display: 'flex', gap: '8px', 'align-items': 'baseline', 'font-size': 'var(--font-small)' }}>
                        <span aria-hidden="true" style={{ width: '6px', height: '6px', 'border-radius': '50%', background: '#10b981', 'flex-shrink': '0', 'align-self': 'center' }} />
                        <span style={{ color: 'var(--text-primary)', 'font-weight': 'var(--font-weight-medium)' }}>
                          {clientDisplayName(client.name) ?? t('devmcp.connection.unknown_client')}
                        </span>
                        <Show when={client.version}>
                          <span class="mono" style={{ 'font-size': '10px', color: 'var(--text-ghost)' }}>{client.version}</span>
                        </Show>
                        <span style={{ ...HINT, 'margin-left': 'auto' }}>
                          {t('devmcp.connection.client_since', { time: formatDateTime(client.connectedAt) })}
                        </span>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
            </div>

            <div style={{ display: 'flex', 'justify-content': 'flex-end' }}>
              <button
                type="button"
                data-devmcp-disconnect
                title={t('devmcp.connection.disconnect_tip')}
                disabled={!enabled() || devmcpClients().length === 0}
                onClick={() => void disconnectDevMcpClients().catch(() => {})}
                style={{
                  padding: '6px 12px',
                  'border-radius': '7px',
                  border: `1px solid ${RISK}55`,
                  background: `${RISK}10`,
                  color: RISK,
                  cursor: enabled() && devmcpClients().length > 0 ? 'pointer' : 'not-allowed',
                  opacity: enabled() && devmcpClients().length > 0 ? '1' : '0.5',
                  'font-size': 'var(--font-caption)',
                  'font-weight': 'var(--font-weight-bold)',
                  'font-family': 'inherit',
                }}
              >
                {t('devmcp.connection.disconnect_all')}
              </button>
            </div>

            <Show when={status()?.auditLogPath}>
              <div>
                <div style={HINT}>{t('devmcp.connection.audit_log')}</div>
                <code data-devmcp-audit class="mono" style={{ 'font-size': '11px', color: 'var(--text-secondary)', 'word-break': 'break-all', 'user-select': 'all' }}>
                  {status()!.auditLogPath}
                </code>
              </div>
            </Show>
          </div>
        </fieldset>

        {/* Project profiles work with or without Developer mode. */}
        <BrowserProfilesCard />
      </Show>
    </div>
  );
};

export default DeveloperSettings;
