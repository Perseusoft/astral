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
import { Button } from '@astral/astral-ui';
import { SettingsCallout, SettingsGroup, SettingsRow } from './SettingsLayout';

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

const OK = 'var(--success)';
const WARN = 'var(--warning)';

type RowState = 'not_detected' | 'detected' | 'connected' | 'outdated';

export function clientState(target: McpClientTarget): RowState {
  if (target.installed) return target.upToDate ? 'connected' : 'outdated';
  return target.detected ? 'detected' : 'not_detected';
}

/** The status dot. The word next to it carries the meaning; the colour only helps. */
const STATE_COLOR: Record<RowState, string> = {
  not_detected: 'var(--control-off)',
  detected: 'var(--info)',
  connected: OK,
  outdated: WARN,
};

const SMALL = { 'font-size': 'var(--font-small)', 'line-height': '1.5' } as const;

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
    <SettingsGroup data-devmcp-clients-card label={t('devmcp.section.tools')}>
      <SettingsRow label={t('devmcp.clients.title')} description={t('devmcp.clients.desc')}>
        <Button variant="secondary" size="sm" data-devmcp-clients-refresh onClick={() => void load()}>
          {t('devmcp.clients.refresh')}
        </Button>
      </SettingsRow>

      <Show when={props.bridgeWarning}>
        <SettingsCallout variant="danger" data-devmcp-bridge-warning>
          <strong style={{ 'font-weight': '600', color: 'var(--text-primary)' }}>{t('devmcp.clients.bridge_warning_title')}</strong>{' '}
          {props.bridgeWarning}
        </SettingsCallout>
      </Show>

      <Show when={!props.enabled}>
        <SettingsCallout variant="info" data-devmcp-clients-mode-off>
          {t('devmcp.clients.mode_off')}
        </SettingsCallout>
      </Show>

      <Show when={loadError()}>
        <SettingsCallout variant="danger" onRetry={() => void load()} details={loadError()}>
          {t('devmcp.clients.load_failed_short')}
        </SettingsCallout>
      </Show>

      <Show
        when={targets()}
        fallback={
          <Show when={!loadError()}>
            <div data-settings-row style={{ padding: '12px 16px', ...SMALL, color: 'var(--text-muted)' }}>{t('devmcp.clients.loading')}</div>
          </Show>
        }
      >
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
              <SettingsRow
                data-devmcp-client-target={target.id}
                data-state={state()}
                label={
                  <span style={{ display: 'inline-flex', 'align-items': 'center', gap: '8px', 'flex-wrap': 'wrap' }}>
                    {target.name}
                    <Show when={!target.pathDocumented}>
                      <span
                        data-devmcp-unverified
                        title={t('devmcp.clients.unverified_tip')}
                        style={{ 'font-size': '10px', 'font-weight': '600', 'text-transform': 'uppercase', color: WARN, border: '1px solid color-mix(in srgb, var(--warning) 40%, transparent)', padding: '0 6px', 'border-radius': '999px' }}
                      >
                        {t('devmcp.clients.unverified')}
                      </span>
                    </Show>
                  </span>
                }
                description={
                  <>
                    <span data-devmcp-client-state style={{ display: 'inline-flex', 'align-items': 'center', gap: '6px' }}>
                      <span aria-hidden="true" style={{ width: '8px', height: '8px', 'border-radius': '50%', background: STATE_COLOR[state()] }} />
                      {t(`devmcp.clients.state.${state()}`)}
                    </span>
                    <Show when={target.configPath}>
                      <div class="mono" style={{ 'font-size': '11px', color: 'var(--text-muted)', 'word-break': 'break-all', 'margin-top': '2px' }}>
                        {t('devmcp.clients.config_path', { path: target.configPath! })}
                      </div>
                    </Show>
                    <Show when={target.error}>
                      <div style={{ color: 'var(--danger)', 'margin-top': '2px' }}>{t('devmcp.clients.config_error', { error: target.error! })}</div>
                    </Show>
                    <Show when={(target.skills ?? 'unsupported') !== 'unsupported'}>
                      <div data-devmcp-skills={target.skills} style={{ 'margin-top': '8px', display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
                        <Show when={target.skills === 'missing' || target.skills === 'outdated'}>
                          <div style={{ display: 'flex', gap: '8px', 'align-items': 'center' }}>
                            <div data-devmcp-skills-hint style={{ flex: '1', ...SMALL, color: 'var(--text-muted)' }}>
                              {t(target.skills === 'outdated' ? 'devmcp.clients.skills.outdated' : 'devmcp.clients.skills.suggest')}
                            </div>
                            <Button
                              variant="secondary"
                              size="sm"
                              data-devmcp-skills-action={target.id}
                              disabled={!!busy()}
                              onClick={() => void runSkills(target)}
                              style={{ 'flex-shrink': '0' }}
                            >
                              {busy() === target.id ? t('devmcp.clients.busy') : t(target.skills === 'outdated' ? 'devmcp.clients.update' : 'devmcp.clients.skills.install')}
                            </Button>
                          </div>
                        </Show>
                        <Show when={target.skills === 'installed'}>
                          <div data-devmcp-skills-installed style={{ color: OK }}>
                            {t('devmcp.clients.skills.installed')}
                            <Show when={target.skillsPath}>
                              <span class="mono" style={{ color: 'var(--text-muted)', 'word-break': 'break-all' }}>{' '}{target.skillsPath}</span>
                            </Show>
                          </div>
                        </Show>
                        <Show when={(target.skillsConflicts ?? []).length > 0}>
                          <div data-devmcp-skills-conflict style={{ color: WARN }}>
                            {t('devmcp.clients.skills.conflict')}
                            <For each={target.skillsConflicts}>
                              {(path) => (
                                <div class="mono" data-devmcp-skills-conflict-path style={{ 'font-size': '11px', color: 'var(--text-muted)', 'word-break': 'break-all' }}>{path}</div>
                              )}
                            </For>
                          </div>
                        </Show>
                        <Show when={skillsResult()?.id === target.id}>
                          <div role="status" data-devmcp-skills-result={skillsResult()!.action} style={{ color: OK }}>
                            {t(skillsResult()!.action === 'unchanged' ? 'devmcp.clients.skills.unchanged' : skillsResult()!.action === 'updated' ? 'devmcp.clients.skills.updated' : 'devmcp.clients.skills.done')}
                            <Show when={skillsResult()!.note}>
                              <div data-devmcp-skills-note style={{ color: 'var(--text-muted)' }}>{skillsResult()!.note}</div>
                            </Show>
                          </div>
                        </Show>
                        <Show when={skillsFailure()?.id === target.id}>
                          <div role="alert" data-devmcp-skills-failure style={{ color: 'var(--danger)' }}>{skillsFailure()!.text}</div>
                        </Show>
                      </div>
                    </Show>
                  </>
                }
              >
                {/* Secondary on purpose: the page's one primary action is the mode switch. */}
                <Button
                  variant="secondary"
                  size="sm"
                  data-devmcp-client-action={target.id}
                  disabled={disabled()}
                  title={installs() && blocked() ? props.bridgeWarning : undefined}
                  onClick={() => void run(target, installs())}
                >
                  {label()}
                </Button>
                <Show when={target.installed && !target.upToDate}>
                  <Button
                    variant="ghost"
                    size="sm"
                    data-devmcp-client-remove={target.id}
                    disabled={!!busy()}
                    onClick={() => void run(target, false)}
                  >
                    {t('devmcp.clients.disconnect')}
                  </Button>
                </Show>
              </SettingsRow>
            );
          }}
        </For>
      </Show>

      <Show when={failure()}>
        <SettingsCallout variant="danger" data-devmcp-client-failure>{failure()}</SettingsCallout>
      </Show>

      <Show when={change()}>
        {(c) => (
          <SettingsCallout variant="info" data-devmcp-client-change={c().change.action}>
            <div style={{ display: 'flex', 'flex-direction': 'column', gap: '3px' }}>
              <div style={{ 'font-weight': '600', color: 'var(--text-primary)' }}>
                {t(`devmcp.clients.change.${c().change.action}`, { client: c().name })}
              </div>
              <Show when={c().change.configPath}>
                <div class="mono" data-devmcp-change-file style={{ 'font-size': '11px', 'word-break': 'break-all' }}>
                  {t('devmcp.clients.change.file', { path: c().change.configPath! })}
                </div>
              </Show>
              <Show when={c().change.backupPath}>
                <div class="mono" data-devmcp-change-backup style={{ 'font-size': '11px', 'word-break': 'break-all' }}>
                  {t('devmcp.clients.change.backup', { path: c().change.backupPath! })}
                </div>
              </Show>
              <Show when={c().change.cliCommand?.length}>
                <div class="mono" data-devmcp-change-cli style={{ 'font-size': '11px', 'word-break': 'break-all' }}>
                  {t('devmcp.clients.change.cli', { command: c().change.cliCommand!.join(' ') })}
                </div>
              </Show>
              <Show when={c().change.note}>
                <div>{t('devmcp.clients.change.note', { note: c().change.note! })}</div>
              </Show>
              <Show when={c().change.action === 'added' || c().change.action === 'updated' || c().change.action === 'removed'}>
                <div data-devmcp-restart-hint style={{ 'font-weight': '600', color: WARN }}>
                  {t('devmcp.clients.restart_hint', { client: c().name })}
                </div>
              </Show>
            </div>
          </SettingsCallout>
        )}
      </Show>
    </SettingsGroup>
  );
};

export default McpClientsCard;
