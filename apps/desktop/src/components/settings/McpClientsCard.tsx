import { type Component, For, Show, createSignal, onMount } from 'solid-js';

import { t } from '../../i18n';
import {
  devmcpClientInstall,
  devmcpClientInstallSkills,
  devmcpClientTargets,
  devmcpClientUninstall,
  type McpClientChange,
  type McpClientId,
  type McpClientTarget,
} from '../../lib/commands';
import { isTauri } from '../../lib/platform';

/**
 * Settings → Developer → "Connect your AI tool".
 *
 * One row per client Rust knows (`devmcp/clients.rs`): whether it looks
 * installed, whether Astral is in its config and current, and one button —
 * Connect, Update or Disconnect. Every change is an explicit click; nothing
 * here runs on its own.
 *
 * After a change the card shows exactly what Rust did (`McpClientChange`):
 * the file and its backup, or the CLI command it ran, and that the client has
 * to be restarted to notice.
 *
 * `bridgeWarning` (from the Developer mode status) means the bridge path
 * cannot be written into a config — a missing sidecar, a translocated app.
 * Connecting is then disabled, and the warning says why; disconnecting stays
 * possible because it writes no path.
 */

const RISK = '#ef4444';
const OK = '#10b981';
const WARN = '#f59e0b';

type RowState = 'not_detected' | 'detected' | 'connected' | 'outdated';

export function clientState(target: McpClientTarget): RowState {
  if (target.installed) return target.upToDate ? 'connected' : 'outdated';
  return target.detected ? 'detected' : 'not_detected';
}

const STATE_COLOR: Record<RowState, string> = {
  not_detected: 'var(--text-ghost)',
  detected: 'var(--text-muted)',
  connected: OK,
  outdated: WARN,
};

export const McpClientsCard: Component<{ bridgeWarning?: string; enabled: boolean }> = (props) => {
  const [targets, setTargets] = createSignal<McpClientTarget[] | null>(null);
  const [loadError, setLoadError] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal<McpClientId | null>(null);
  const [change, setChange] = createSignal<{ change: McpClientChange; name: string } | null>(null);
  const [skillsResult, setSkillsResult] = createSignal<{ id: McpClientId; action: McpClientChange['action']; note?: string } | null>(null);
  const [skillsFailure, setSkillsFailure] = createSignal<{ id: McpClientId; text: string } | null>(null);
  const [failure, setFailure] = createSignal<string | null>(null);

  async function load(): Promise<void> {
    if (!isTauri()) return;
    try {
      setTargets(await devmcpClientTargets());
      setLoadError(null);
    } catch (error) {
      setLoadError(String(error));
    }
  }

  onMount(() => void load());

  async function run(target: McpClientTarget, install: boolean): Promise<void> {
    if (busy()) return;
    setBusy(target.id);
    setFailure(null);
    setChange(null);
    try {
      const result = install ? await devmcpClientInstall(target.id) : await devmcpClientUninstall(target.id);
      setChange({ change: result, name: target.name });
    } catch (error) {
      setFailure(t('devmcp.clients.failed', { client: target.name, error: String(error) }));
    } finally {
      setBusy(null);
      await load();
    }
  }

  async function runSkills(target: McpClientTarget): Promise<void> {
    if (busy()) return;
    setBusy(target.id);
    setSkillsFailure(null);
    setSkillsResult(null);
    try {
      const result = await devmcpClientInstallSkills(target.id);
      setSkillsResult({ id: target.id, action: result.action, note: result.note });
    } catch (error) {
      setSkillsFailure({ id: target.id, text: t('devmcp.clients.skills.failed', { error: String(error) }) });
    } finally {
      setBusy(null);
      await load();
    }
  }

  const blocked = () => !!props.bridgeWarning;

  return (
    <div
      data-devmcp-clients-card
      style={{
        background: 'var(--surface-1)',
        border: '1px solid var(--border-subtle)',
        'border-radius': '12px',
        padding: '14px 16px',
        display: 'flex',
        'flex-direction': 'column',
        gap: '10px',
      }}
    >
      <div style={{ display: 'flex', 'align-items': 'center', gap: '8px' }}>
        <div style={{ flex: '1' }}>
          <div style={{ 'font-size': 'var(--font-small)', 'font-weight': 'var(--font-weight-bold)', color: 'var(--text-primary)' }}>
            {t('devmcp.clients.title')}
          </div>
          <div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'line-height': '1.5' }}>{t('devmcp.clients.desc')}</div>
        </div>
        <button
          type="button"
          data-devmcp-clients-refresh
          onClick={() => void load()}
          style={{
            padding: '3px 8px',
            'border-radius': '6px',
            border: '1px solid var(--border-subtle)',
            background: 'transparent',
            color: 'var(--text-muted)',
            'font-size': 'var(--font-caption)',
            'font-family': 'inherit',
            cursor: 'pointer',
            'flex-shrink': '0',
          }}
        >
          {t('devmcp.clients.refresh')}
        </button>
      </div>

      <Show when={props.bridgeWarning}>
        <div
          role="alert"
          data-devmcp-bridge-warning
          style={{
            padding: '8px 10px',
            'border-radius': '8px',
            background: 'rgba(239,68,68,0.08)',
            border: '1px solid rgba(239,68,68,0.35)',
            'font-size': 'var(--font-caption)',
            color: 'var(--text-secondary)',
            'line-height': '1.5',
          }}
        >
          <div style={{ 'font-weight': '700', color: RISK, 'margin-bottom': '2px' }}>{t('devmcp.clients.bridge_warning_title')}</div>
          {props.bridgeWarning}
        </div>
      </Show>

      <Show when={!props.enabled}>
        <div data-devmcp-clients-mode-off style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>{t('devmcp.clients.mode_off')}</div>
      </Show>

      <Show when={loadError()}>
        <div role="alert" style={{ 'font-size': 'var(--font-caption)', color: RISK }}>{t('devmcp.clients.load_failed', { error: loadError()! })}</div>
      </Show>

      <Show when={targets()} fallback={<Show when={!loadError()}><div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>{t('devmcp.clients.loading')}</div></Show>}>
        <ul style={{ margin: '0', padding: '0', 'list-style': 'none', display: 'flex', 'flex-direction': 'column' }}>
          <For each={targets()!}>
            {(target) => {
              const state = () => clientState(target);
              const installs = () => !target.installed || !target.upToDate;
              const label = () =>
                busy() === target.id
                  ? t('devmcp.clients.busy')
                  : !target.installed
                    ? t('devmcp.clients.connect')
                    : !target.upToDate
                      ? t('devmcp.clients.update')
                      : t('devmcp.clients.disconnect');
              // Writing the bridge path is what a warning forbids; removing an entry is always allowed.
              const disabled = () => !!busy() || (installs() && blocked());
              return (
                <li
                  data-devmcp-client-target={target.id}
                  data-state={state()}
                  style={{ display: 'flex', gap: '10px', 'align-items': 'center', padding: '8px 0', 'border-top': '1px solid var(--border-subtle)' }}
                >
                  <div style={{ flex: '1', 'min-width': '0' }}>
                    <div style={{ display: 'flex', 'align-items': 'center', gap: '6px', 'flex-wrap': 'wrap' }}>
                      <span style={{ 'font-size': 'var(--font-small)', 'font-weight': 'var(--font-weight-medium)', color: 'var(--text-primary)' }}>{target.name}</span>
                      <span data-devmcp-client-state style={{ display: 'inline-flex', 'align-items': 'center', gap: '4px', 'font-size': '10.5px', color: STATE_COLOR[state()] }}>
                        <span aria-hidden="true" style={{ width: '6px', height: '6px', 'border-radius': '50%', background: STATE_COLOR[state()] }} />
                        {t(`devmcp.clients.state.${state()}`)}
                      </span>
                      <Show when={!target.pathDocumented}>
                        <span
                          data-devmcp-unverified
                          title={t('devmcp.clients.unverified_tip')}
                          style={{ 'font-size': '9px', 'font-weight': '700', 'text-transform': 'uppercase', color: WARN, border: `1px solid ${WARN}66`, padding: '0 5px', 'border-radius': '999px' }}
                        >
                          {t('devmcp.clients.unverified')}
                        </span>
                      </Show>
                    </div>
                    <Show when={target.configPath}>
                      <div class="mono" style={{ 'font-size': '10px', color: 'var(--text-ghost)', 'word-break': 'break-all' }}>
                        {t('devmcp.clients.config_path', { path: target.configPath! })}
                      </div>
                    </Show>
                    <Show when={target.error}>
                      <div style={{ 'font-size': '10.5px', color: RISK }}>{t('devmcp.clients.config_error', { error: target.error! })}</div>
                    </Show>
                    <Show when={(target.skills ?? 'unsupported') !== 'unsupported'}>
                      <div data-devmcp-skills={target.skills} style={{ 'margin-top': '6px', display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
                        <Show when={target.skills === 'missing' || target.skills === 'outdated'}>
                          <div style={{ display: 'flex', gap: '8px', 'align-items': 'center' }}>
                            <div data-devmcp-skills-hint style={{ flex: '1', 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'line-height': '1.5' }}>
                              {t(target.skills === 'outdated' ? 'devmcp.clients.skills.outdated' : 'devmcp.clients.skills.suggest')}
                            </div>
                            <button
                              type="button"
                              data-devmcp-skills-action={target.id}
                              disabled={!!busy()}
                              onClick={() => void runSkills(target)}
                              style={{
                                padding: '4px 10px',
                                'border-radius': '7px',
                                border: '1px solid var(--accent)',
                                background: 'transparent',
                                color: 'var(--accent)',
                                opacity: busy() ? '0.45' : '1',
                                cursor: busy() ? 'not-allowed' : 'pointer',
                                'font-size': 'var(--font-caption)',
                                'font-weight': 'var(--font-weight-bold)',
                                'font-family': 'inherit',
                                'flex-shrink': '0',
                              }}
                            >
                              {busy() === target.id ? t('devmcp.clients.busy') : t(target.skills === 'outdated' ? 'devmcp.clients.update' : 'devmcp.clients.skills.install')}
                            </button>
                          </div>
                        </Show>
                        <Show when={target.skills === 'installed'}>
                          <div data-devmcp-skills-installed style={{ 'font-size': '10.5px', color: OK }}>
                            {t('devmcp.clients.skills.installed')}
                            <Show when={target.skillsPath}>
                              <span class="mono" style={{ color: 'var(--text-ghost)', 'word-break': 'break-all' }}>{' '}{target.skillsPath}</span>
                            </Show>
                          </div>
                        </Show>
                        <Show when={(target.skillsConflicts ?? []).length > 0}>
                          <div data-devmcp-skills-conflict style={{ 'font-size': '10.5px', color: WARN, 'line-height': '1.5' }}>
                            {t('devmcp.clients.skills.conflict')}
                            <For each={target.skillsConflicts}>
                              {(path) => (
                                <div class="mono" data-devmcp-skills-conflict-path style={{ 'font-size': '10px', color: 'var(--text-ghost)', 'word-break': 'break-all' }}>{path}</div>
                              )}
                            </For>
                          </div>
                        </Show>
                        <Show when={skillsResult()?.id === target.id}>
                          <div role="status" data-devmcp-skills-result={skillsResult()!.action} style={{ 'font-size': '10.5px', color: OK }}>
                            {t(skillsResult()!.action === 'unchanged' ? 'devmcp.clients.skills.unchanged' : skillsResult()!.action === 'updated' ? 'devmcp.clients.skills.updated' : 'devmcp.clients.skills.done')}
                            <Show when={skillsResult()!.note}>
                              <div data-devmcp-skills-note style={{ color: 'var(--text-muted)' }}>{skillsResult()!.note}</div>
                            </Show>
                          </div>
                        </Show>
                        <Show when={skillsFailure()?.id === target.id}>
                          <div role="alert" data-devmcp-skills-failure style={{ 'font-size': '10.5px', color: RISK }}>{skillsFailure()!.text}</div>
                        </Show>
                      </div>
                    </Show>
                  </div>
                  <button
                    type="button"
                    data-devmcp-client-action={target.id}
                    disabled={disabled()}
                    title={installs() && blocked() ? props.bridgeWarning : undefined}
                    onClick={() => void run(target, installs())}
                    style={{
                      padding: '5px 12px',
                      'border-radius': '7px',
                      border: `1px solid ${installs() ? 'var(--accent)' : 'var(--border-subtle)'}`,
                      background: installs() ? 'var(--accent)' : 'transparent',
                      color: installs() ? 'var(--on-accent)' : 'var(--text-secondary)',
                      opacity: disabled() ? '0.45' : '1',
                      cursor: disabled() ? 'not-allowed' : 'pointer',
                      'font-size': 'var(--font-caption)',
                      'font-weight': 'var(--font-weight-bold)',
                      'font-family': 'inherit',
                      'flex-shrink': '0',
                    }}
                  >
                    {label()}
                  </button>
                  <Show when={target.installed && !target.upToDate}>
                    <button
                      type="button"
                      data-devmcp-client-remove={target.id}
                      disabled={!!busy()}
                      onClick={() => void run(target, false)}
                      style={{
                        padding: '5px 10px',
                        'border-radius': '7px',
                        border: '1px solid var(--border-subtle)',
                        background: 'transparent',
                        color: 'var(--text-secondary)',
                        cursor: busy() ? 'not-allowed' : 'pointer',
                        'font-size': 'var(--font-caption)',
                        'font-family': 'inherit',
                        'flex-shrink': '0',
                      }}
                    >
                      {t('devmcp.clients.disconnect')}
                    </button>
                  </Show>
                </li>
              );
            }}
          </For>
        </ul>
      </Show>

      <Show when={failure()}>
        <div role="alert" data-devmcp-client-failure style={{ 'font-size': 'var(--font-caption)', color: RISK }}>{failure()}</div>
      </Show>

      <Show when={change()}>
        {(c) => (
          <div
            role="status"
            data-devmcp-client-change={c().change.action}
            style={{
              padding: '8px 10px',
              'border-radius': '8px',
              background: 'rgba(16,185,129,0.08)',
              border: '1px solid rgba(16,185,129,0.3)',
              display: 'flex',
              'flex-direction': 'column',
              gap: '3px',
              'font-size': 'var(--font-caption)',
              color: 'var(--text-secondary)',
            }}
          >
            <div style={{ 'font-weight': '700', color: 'var(--text-primary)' }}>
              {t(`devmcp.clients.change.${c().change.action}`, { client: c().name })}
            </div>
            <Show when={c().change.configPath}>
              <div class="mono" data-devmcp-change-file style={{ 'font-size': '10.5px', 'word-break': 'break-all' }}>
                {t('devmcp.clients.change.file', { path: c().change.configPath! })}
              </div>
            </Show>
            <Show when={c().change.backupPath}>
              <div class="mono" data-devmcp-change-backup style={{ 'font-size': '10.5px', 'word-break': 'break-all' }}>
                {t('devmcp.clients.change.backup', { path: c().change.backupPath! })}
              </div>
            </Show>
            <Show when={c().change.cliCommand?.length}>
              <div class="mono" data-devmcp-change-cli style={{ 'font-size': '10.5px', 'word-break': 'break-all' }}>
                {t('devmcp.clients.change.cli', { command: c().change.cliCommand!.join(' ') })}
              </div>
            </Show>
            <Show when={c().change.note}>
              <div style={{ 'font-size': '10.5px' }}>{t('devmcp.clients.change.note', { note: c().change.note! })}</div>
            </Show>
            <Show when={c().change.action === 'added' || c().change.action === 'updated' || c().change.action === 'removed'}>
              <div data-devmcp-restart-hint style={{ 'font-weight': '600', color: WARN }}>
                {t('devmcp.clients.restart_hint', { client: c().name })}
              </div>
            </Show>
          </div>
        )}
      </Show>
    </div>
  );
};

export default McpClientsCard;
