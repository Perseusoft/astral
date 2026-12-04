import { type Component, For, Show, createSignal, onCleanup, onMount } from 'solid-js';
import { Switch } from '@astral/astral-ui';

import { t } from '../../i18n';
import {
  DEFAULT_ACTION_CUES,
  DEFAULT_AGENT_WINDOWS,
  DEFAULT_AUTO_UPDATE_AGENT_FILES,
  DEFAULT_BACKGROUND_SERVICE,
  DEFAULT_SLOW_API_MS,
  devmcpBackgroundRestart,
  devmcpBackgroundStatus,
  type BackgroundStatus,
  type DevMcpGroups,
  type DevMcpScope,
  type DevMcpSettings,
} from '../../lib/commands';
import { formatDateTime } from '../../lib/format-locale';
import ProjectsCard from './ProjectsCard';
import UploadFoldersCard from './UploadFoldersCard';
import AutoShareCard from './AutoShareCard';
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
import { SettingsCallout, SettingsGroup, SettingsPage, SettingsRow } from './SettingsLayout';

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

/** Bounds of the Error Inbox's slow-API threshold. */
export const SLOW_API_MIN_MS = 100;
export const SLOW_API_MAX_MS = 120_000;

/** A typed threshold as a value Rust can take, or `null` when it is not one. */
export function parseSlowApiMs(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return n >= SLOW_API_MIN_MS && n <= SLOW_API_MAX_MS ? n : null;
}

/** Bounds of the test-run retention (`policy.rs` `TEST_RUNS_KEEP_RANGE`). */
export const TEST_RUNS_KEEP_MIN = 1;
export const TEST_RUNS_KEEP_MAX = 1000;
/** `testRunsKeep` when Rust did not say (`DEFAULT_TEST_RUNS_KEEP`). */
export const DEFAULT_TEST_RUNS_KEEP = 50;

/** A typed retention as a value Rust can take, or `null` when it is not one. */
export function parseTestRunsKeep(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return n >= TEST_RUNS_KEEP_MIN && n <= TEST_RUNS_KEEP_MAX ? n : null;
}

/** Bounds of the action-cue pause (`moveMs`); Rust clamps to the same range. */
export const CUE_MOVE_MIN_MS = 0;
export const CUE_MOVE_MAX_MS = 1000;

/** A typed pause as a whole number clamped to the allowed range, or `null` when it is not a number. */
export function parseCueMoveMs(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  return Math.min(CUE_MOVE_MAX_MS, Math.max(CUE_MOVE_MIN_MS, Number(trimmed)));
}

const SCOPES: readonly DevMcpScope[] = ['shared', 'browser', 'browser_and_streaming'];

/** In the order the pane lists them. The last five are off by default and marked risky. */
const GROUPS: ReadonlyArray<{ key: keyof DevMcpGroups; risky: boolean }> = [
  { key: 'read', risky: false },
  { key: 'navigate', risky: false },
  { key: 'interact', risky: false },
  { key: 'network', risky: false },
  { key: 'console', risky: false },
  { key: 'screenshot', risky: false },
  { key: 'services', risky: false },
  { key: 'requests', risky: false },
  { key: 'evaluate', risky: true },
  { key: 'fetch', risky: true },
  { key: 'passwordFields', risky: true },
  { key: 'upload', risky: true },
  { key: 'tabsManage', risky: true },
  { key: 'streamSend', risky: true },
];

const HINT = { 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'line-height': '1.5' } as const;

/**
 * Monospace text that wraps instead of scrolling or clipping: breaks at spaces
 * first, and inside a long token (a path) only when it has to.
 */
const WRAPPING_CODE = {
  display: 'block',
  flex: '1',
  'min-width': '0',
  margin: '0',
  'white-space': 'pre-wrap',
  'overflow-wrap': 'anywhere',
  'word-break': 'normal',
  'user-select': 'all',
} as const;

// Status colours come from the tokens, so they follow the theme and keep contrast.
const RISK = 'var(--danger)';
const OK = 'var(--success)';

/** A small pill: a status word, never colour alone. */
const pill = (color: string) => ({
  'font-size': '10px',
  'font-weight': '600',
  'text-transform': 'uppercase',
  'letter-spacing': '0.04em',
  color,
  border: `1px solid color-mix(in srgb, ${color} 40%, transparent)`,
  background: `color-mix(in srgb, ${color} 8%, transparent)`,
  padding: '1px 6px',
  'border-radius': '999px',
  'white-space': 'nowrap',
}) as const;

/** The number inputs of the Advanced group. */
const NUMBER_INPUT = (invalid: boolean, width: string) => ({
  width,
  height: '32px',
  padding: '0 10px',
  'border-radius': 'var(--radius-md)',
  border: `1px solid ${invalid ? RISK : 'var(--border-default)'}`,
  background: 'var(--surface-2)',
  color: 'var(--text-primary)',
  'font-size': 'var(--font-ui)',
  'font-family': 'inherit',
  'text-align': 'right',
  'box-sizing': 'border-box',
}) as const;

interface SwitchProps {
  checked: boolean;
  label: string;
  disabled?: boolean;
  risky?: boolean;
  onToggle: () => void;
  testId?: string;
  /** Id(s) of the text that explains the switch, for `aria-describedby`. */
  describedBy?: string;
}

function ToggleSwitch(props: SwitchProps) {
  return (
    <Switch
      checked={props.checked}
      onChange={() => props.onToggle()}
      aria-label={props.label}
      aria-describedby={props.describedBy}
      title={props.label}
      disabled={props.disabled}
      locked={props.disabled}
      data-devmcp-switch={props.testId}
      style={props.checked && props.risky && !props.disabled ? { background: RISK } : undefined}
    />
  );
}

interface CopyButtonProps {
  /** The attribute that tags the button for tests, e.g. `data-devmcp-copy`. */
  attr: string;
  text: () => string | undefined;
  /** Tooltip and accessible name, e.g. "Copy the command". */
  label: string;
}

/** A small "Copy" button that says "Copied" (with a check) for 1.5 s after it worked. */
function CopyButton(props: CopyButtonProps) {
  const [copied, setCopied] = createSignal(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(timer));

  async function copy(): Promise<void> {
    const text = props.text();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      clearTimeout(timer);
      timer = setTimeout(() => setCopied(false), 1_500);
    } catch (error) {
      console.warn('[devmcp] could not copy to the clipboard:', error);
    }
  }

  return (
    <button
      type="button"
      {...{ [props.attr]: '' }}
      title={props.label}
      aria-label={copied() ? t('devmcp.connection.copied') : props.label}
      onClick={() => void copy()}
      style={{
        display: 'inline-flex',
        'align-items': 'center',
        gap: '5px',
        'flex-shrink': '0',
        padding: '3px 8px',
        'border-radius': '6px',
        border: '1px solid var(--border-default)',
        background: 'var(--surface-2)',
        color: copied() ? 'var(--text-primary)' : 'var(--text-secondary)',
        cursor: 'pointer',
        'font-size': 'var(--font-caption)',
        'font-family': 'inherit',
        'line-height': '1.4',
      }}
    >
      <Show
        when={copied()}
        fallback={
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <rect x="9" y="9" width="13" height="13" rx="2" />
            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
          </svg>
        }
      >
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--success)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <polyline points="20 6 9 17 4 12" />
        </svg>
      </Show>
      <span aria-live="polite">{copied() ? t('devmcp.connection.copied') : t('devmcp.connection.copy')}</span>
    </button>
  );
}
/** What the background service's status line says. */
export function backgroundStateText(st: BackgroundStatus | null, on: boolean): string {
  if (!on) return t('devmcp.background.state.off');
  if (!st) return t('devmcp.background.state.unknown');
  if (st.note) return st.note;
  if (st.gaveUp) return t('devmcp.background.state.gave_up');
  switch (st.state) {
    case 'running':
      return t('devmcp.background.state.running');
    case 'idle':
      return t('devmcp.background.state.idle');
    case 'crashed':
      return t('devmcp.background.state.crashed');
    default:
      return t('devmcp.background.state.not_installed');
  }
}

/** Settings → Developer → "Keep agents available in the background" (#160). */
function BackgroundServiceRow(props: { on: boolean; disabled: boolean; onToggle: () => Promise<void> }) {
  const [st, setSt] = createSignal<BackgroundStatus | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  async function refresh() {
    try {
      setSt((await devmcpBackgroundStatus()) ?? null);
    } catch {
      setSt(null);
    }
  }
  onMount(() => void refresh());
  async function toggle() {
    setError(null);
    await props.onToggle();
    await refresh();
  }
  async function restart() {
    setBusy(true);
    setError(null);
    try {
      setSt((await devmcpBackgroundRestart()) ?? null);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  const crashed = () => props.on && st()?.state === 'crashed';
  return (
    <SettingsRow
      data-devmcp-background-service
      label={t('devmcp.background.title')}
      description={
        <span id="devmcp-background-desc">
          {t('devmcp.background.desc')}
          <span data-devmcp-background-state role="status" style={{ display: 'block', 'margin-top': '4px', color: crashed() ? RISK : 'var(--text-secondary)' }}>
            {backgroundStateText(st(), props.on)}
            <Show when={crashed() && st()?.lastError}>
              {(why) => <span data-devmcp-background-error style={{ display: 'block' }}>{t('devmcp.background.last_error', { error: why() })}</span>}
            </Show>
            <Show when={props.on && st()?.versionMismatch}>
              <span data-devmcp-background-version style={{ display: 'block' }}>{t('devmcp.background.version_mismatch')}</span>
            </Show>
            <Show when={error()}>{(e) => <span data-devmcp-background-restart-error style={{ display: 'block', color: RISK }}>{e()}</span>}</Show>
          </span>
        </span>
      }
    >
      <div style={{ display: 'flex', 'align-items': 'center', gap: '8px' }}>
        <button
          type="button"
          data-devmcp-background-restart
          disabled={props.disabled || !props.on || busy()}
          onClick={() => void restart()}
          title={t('devmcp.background.restart_tip')}
          style={{
            height: '28px',
            padding: '0 10px',
            'border-radius': 'var(--radius-md)',
            border: '1px solid var(--border-default)',
            background: 'transparent',
            color: props.disabled || !props.on ? 'var(--text-muted)' : 'var(--text-primary)',
            cursor: props.disabled || !props.on || busy() ? 'not-allowed' : 'pointer',
            'font-size': 'var(--font-small)',
            'font-family': 'inherit',
          }}
        >
          {t('devmcp.background.restart')}
        </button>
        <ToggleSwitch testId="backgroundService" checked={props.on} label={t('devmcp.background.title')} describedBy="devmcp-background-desc" disabled={props.disabled} onToggle={() => void toggle()} />
      </div>
    </SettingsRow>
  );
}

const DeveloperSettings: Component = () => {
  const [saveError, setSaveError] = createSignal<string | null>(null);

  onMount(() => {
    // The pane may be the first thing to ask (an HMR reload, a missed event).
    void refreshDevMcpStatus();
  });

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

  // Code mode. Both fields are optional (a backend from before #26 does not
  // send them), so they are read as `?? false`. Compact mode only means
  // something with scripts on, so turning scripts off turns it off in the
  // same write — a stale `compactTools: true` would hide every tool but
  // run_script the moment scripts came back on.
  const scriptOn = () => settings()?.groups.script ?? false;
  const compactOn = () => scriptOn() && (settings()?.compactTools ?? false);
  const setScript = (value: boolean) =>
    save((s) => ({
      ...s,
      groups: { ...s.groups, script: value },
      compactTools: value ? (s.compactTools ?? false) : false,
    }));
  const setCompact = (value: boolean) => save((s) => ({ ...s, compactTools: value }));

  // Test runs (#31): on by default (`?? true`) but only effective with
  // scripts on, so the switch reads off and is locked while scripts are off.
  // Unlike compact mode the stored value is left alone when scripts go off:
  // Rust ignores it then, and the user's choice comes back with scripts.
  const testsOn = () => scriptOn() && (settings()?.groups.tests ?? true);
  const setTests = (value: boolean) => save((s) => ({ ...s, groups: { ...s.groups, tests: value } }));

  const testRunsKeep = () => settings()?.testRunsKeep ?? DEFAULT_TEST_RUNS_KEEP;
  const [keepDraft, setKeepDraft] = createSignal<string | null>(null);
  const keepInvalid = () => {
    const d = keepDraft();
    return d !== null && parseTestRunsKeep(d) === null;
  };
  function commitKeep() {
    const d = keepDraft();
    if (d === null) return;
    const n = parseTestRunsKeep(d);
    if (n === null) return;
    setKeepDraft(null);
    if (n !== testRunsKeep()) void save((s) => ({ ...s, testRunsKeep: n }));
  }

  const slowApiMs = () => settings()?.slowApiMs ?? DEFAULT_SLOW_API_MS;
  const [slowDraft, setSlowDraft] = createSignal<string | null>(null);
  const slowInvalid = () => {
    const d = slowDraft();
    return d !== null && parseSlowApiMs(d) === null;
  };
  function commitSlowApi() {
    const d = slowDraft();
    if (d === null) return;
    const n = parseSlowApiMs(d);
    if (n === null) return;
    setSlowDraft(null);
    if (n !== slowApiMs()) void save((s) => ({ ...s, slowApiMs: n }));
  }

  const cues = () => settings()?.actionCues ?? DEFAULT_ACTION_CUES;
  const [cueDraft, setCueDraft] = createSignal<string | null>(null);
  const cueInvalid = () => {
    const d = cueDraft();
    return d !== null && parseCueMoveMs(d) === null;
  };
  // Each agent's tabs in a window of its own (#165). On unless Rust says otherwise.
  const agentWindowsOn = () => settings()?.agentWindows ?? DEFAULT_AGENT_WINDOWS;
  const setAgentWindows = (value: boolean) => save((s) => ({ ...s, agentWindows: value }));
  // Refresh the skill, subagent and AGENTS.md section Astral installed, when it updates (#167).
  const autoUpdateAgentFilesOn = () => settings()?.autoUpdateAgentFiles ?? DEFAULT_AUTO_UPDATE_AGENT_FILES;
  const setAutoUpdateAgentFiles = (value: boolean) => save((s) => ({ ...s, autoUpdateAgentFiles: value }));
  // Saved tests while Astral is closed: the background service (#160). On unless Rust says otherwise.
  const backgroundOn = () => settings()?.backgroundService ?? DEFAULT_BACKGROUND_SERVICE;
  const setBackground = (value: boolean) => save((s) => ({ ...s, backgroundService: value }));
  // A plain accessor: `on={a() && b()}` would compile to a memo, read from the switch's click handler.
  const backgroundRowOn = () => enabled() && backgroundOn();

  const setCuesEnabled = (value: boolean) =>
    save((s) => ({ ...s, actionCues: { ...(s.actionCues ?? DEFAULT_ACTION_CUES), enabled: value } }));
  function commitCue() {
    const d = cueDraft();
    if (d === null) return;
    const n = parseCueMoveMs(d);
    if (n === null) return;
    setCueDraft(null);
    if (n !== cues().moveMs) void save((s) => ({ ...s, actionCues: { ...(s.actionCues ?? DEFAULT_ACTION_CUES), moveMs: n } }));
  }

  const canDisconnect = () => enabled() && devmcpClients().length > 0;

  const connectionLine = (): { text: string; tone: 'ok' | 'muted' | 'error' } => {
    const s = status();
    if (!s) return { text: t('devmcp.loading'), tone: 'muted' };
    if (!s.platformSupported) return { text: t('devmcp.connection.unsupported'), tone: 'muted' };
    if (s.error) return { text: t('devmcp.connection.error', { error: s.error }), tone: 'error' };
    if (!s.settings.enabled) return { text: t('devmcp.connection.off'), tone: 'muted' };
    if (s.listening) return { text: t('devmcp.connection.listening'), tone: 'ok' };
    return { text: t('devmcp.connection.not_listening'), tone: 'muted' };
  };

  const lockedNote = () => (
    <Show when={!enabled()}>
      <div
        data-settings-row
        data-devmcp-locked-note
        style={{ display: 'flex', 'align-items': 'center', gap: '8px', padding: '10px 16px', 'font-size': 'var(--font-small)', color: 'var(--text-muted)' }}
      >
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style={{ 'flex-shrink': '0' }}>
          <rect x="5" y="11" width="14" height="10" rx="2" />
          <path d="M8 11V7a4 4 0 0 1 8 0v4" />
        </svg>
        <span>{t('devmcp.disabled_note')}</span>
      </div>
    </Show>
  );

  return (
    <SettingsPage data-devmcp-settings title={t('devmcp.title')} subtitle={t('devmcp.subtitle')}>

      <Show when={settings()} fallback={<div data-devmcp-loading style={HINT}>{t('devmcp.loading')}</div>}>
        {/* Mode: the master switch is the only primary action while the mode is off. */}
        <SettingsGroup label={t('devmcp.section.mode')}>
          <SettingsRow
            labelId="devmcp-enable-label"
            label={t('devmcp.enable.title')}
            description={t('devmcp.enable.desc')}
          >
            <ToggleSwitch
              testId="enabled"
              checked={enabled()}
              label={t(enabled() ? 'devmcp.enable.off_hint' : 'devmcp.enable.on_hint')}
              // Turning it on where it cannot work would only produce an error;
              // turning it off always has to be possible.
              disabled={!supported() && !enabled()}
              onToggle={() => void setEnabled(!enabled())}
            />
          </SettingsRow>
          <SettingsCallout variant="warning" data-devmcp-warning>
            {t('devmcp.enable.warning')}
          </SettingsCallout>
          <Show when={!supported()}>
            <SettingsCallout variant="info" data-devmcp-unsupported>
              {t('devmcp.unsupported')}
            </SettingsCallout>
          </Show>
          <Show when={saveError()}>
            <SettingsCallout variant="danger" data-devmcp-error>
              {saveError()}
            </SettingsCallout>
          </Show>
        </SettingsGroup>

        {/* Connect your AI tool: directly under the master switch, and usable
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
            gap: 'var(--space-5)',
          }}
        >
          {/* AI access: the scope. The reason the group is locked is written once, here. */}
          <SettingsGroup label={t('devmcp.section.access')} role="radiogroup">
            {lockedNote()}
            <For each={SCOPES}>
              {(scope) => {
                const active = () => settings()?.scope === scope;
                return (
                  <button
                    type="button"
                    role="radio"
                    aria-checked={active()}
                    data-settings-row
                    data-devmcp-scope={scope}
                    disabled={!enabled()}
                    onClick={() => void setScope(scope)}
                    style={{
                      gap: '12px',
                      'align-items': 'flex-start',
                      padding: '12px 16px',
                      'box-sizing': 'border-box',
                    }}
                  >
                    <span
                      aria-hidden="true"
                      style={{
                        'flex-shrink': '0',
                        'margin-top': '3px',
                        width: '14px',
                        height: '14px',
                        'border-radius': '50%',
                        'box-sizing': 'border-box',
                        border: `2px solid ${active() ? 'var(--accent)' : 'var(--control-off)'}`,
                        background: active() ? 'var(--accent)' : 'transparent',
                        'box-shadow': active() ? 'inset 0 0 0 2px var(--surface-1)' : 'none',
                      }}
                    />
                    <span style={{ display: 'flex', 'flex-direction': 'column', gap: '2px', 'min-width': '0' }}>
                      <span style={{ 'font-size': 'var(--font-ui)', 'font-weight': '500', color: 'var(--text-primary)' }}>
                        {t(`devmcp.scope.${scope}`)}
                      </span>
                      <span style={{ ...HINT, 'font-size': 'var(--font-small)' }}>{t(`devmcp.scope.${scope}_note`)}</span>
                    </span>
                  </button>
                );
              }}
            </For>
          </SettingsGroup>

          {/* Permissions: what the AI can do. */}
          <SettingsGroup label={t('devmcp.section.permissions')}>
            <For each={GROUPS}>
              {(group) => {
                const on = () => settings()?.groups[group.key] ?? (group.key === 'services' || group.key === 'requests');
                return (
                  <SettingsRow
                    data-devmcp-group={group.key}
                    data-risky={group.risky ? 'true' : undefined}
                    label={
                      <span style={{ display: 'inline-flex', 'align-items': 'center', gap: '8px', 'flex-wrap': 'wrap' }}>
                        {t(`devmcp.group.${group.key}`)}
                        <Show when={group.risky}>
                          <span data-devmcp-risky style={pill(RISK)}>{t('devmcp.risky')}</span>
                        </Show>
                      </span>
                    }
                    description={t(`devmcp.group.${group.key}_desc`)}
                  >
                    <ToggleSwitch
                      testId={group.key}
                      checked={on()}
                      risky={group.risky}
                      label={t(`devmcp.group.${group.key}`)}
                      disabled={!enabled()}
                      onToggle={() => void setGroup(group.key, !on())}
                    />
                  </SettingsRow>
                );
              }}
            </For>

            {/* Code mode: not marked risky — a script can only call the
                tools the groups above allow, on the tabs the scope allows,
                and every inner call is audited like a direct one. */}
            <SettingsRow
              data-devmcp-group="script"
              label={
                <span style={{ display: 'inline-flex', 'align-items': 'center', gap: '8px', 'flex-wrap': 'wrap' }}>
                  <span id="devmcp-script-title">{t('devmcp.group.script')}</span>
                  <span data-devmcp-script-hint style={pill('var(--success)')}>{t('devmcp.group.script_hint')}</span>
                </span>
              }
              description={<span id="devmcp-script-desc">{t('devmcp.group.script_desc')}</span>}
            >
              <ToggleSwitch
                testId="script"
                checked={scriptOn()}
                label={t('devmcp.group.script')}
                describedBy="devmcp-script-desc"
                disabled={!enabled()}
                onToggle={() => void setScript(!scriptOn())}
              />
            </SettingsRow>

            <SettingsRow
              nested
              data-devmcp-compact
              data-available={scriptOn() ? 'true' : 'false'}
              label={t('devmcp.compact.title')}
              description={
                <>
                  <span id="devmcp-compact-desc">{t('devmcp.compact.desc')}</span>
                  <Show when={!scriptOn()}>
                    <span id="devmcp-compact-needs" data-devmcp-compact-needs-script style={{ display: 'block', color: 'var(--text-secondary)' }}>
                      {t('devmcp.compact.needs_script')}
                    </span>
                  </Show>
                </>
              }
            >
              <ToggleSwitch
                testId="compactTools"
                checked={compactOn()}
                label={t('devmcp.compact.title')}
                describedBy={scriptOn() ? 'devmcp-compact-desc' : 'devmcp-compact-desc devmcp-compact-needs'}
                disabled={!enabled() || !scriptOn()}
                onToggle={() => void setCompact(!compactOn())}
              />
            </SettingsRow>

            {/* Test runs: nested under Scripts like compact mode — they are
                `astral.test` inside run_script. */}
            <SettingsRow
              nested
              data-devmcp-tests
              data-available={scriptOn() ? 'true' : 'false'}
              label={t('devmcp.tests.title')}
              description={
                <>
                  <span id="devmcp-tests-desc">{t('devmcp.tests.desc')}</span>
                  <Show when={!scriptOn()}>
                    <span id="devmcp-tests-needs" data-devmcp-tests-needs-script style={{ display: 'block', color: 'var(--text-secondary)' }}>
                      {t('devmcp.tests.needs_script')}
                    </span>
                  </Show>
                </>
              }
            >
              <ToggleSwitch
                testId="tests"
                checked={testsOn()}
                label={t('devmcp.tests.title')}
                describedBy={scriptOn() ? 'devmcp-tests-desc' : 'devmcp-tests-desc devmcp-tests-needs'}
                disabled={!enabled() || !scriptOn()}
                onToggle={() => void setTests(!testsOn())}
              />
            </SettingsRow>

            <SettingsRow
              nested
              label={<label for="devmcp-test-runs-keep">{t('devmcp.tests.keep_title')}</label>}
              description={
                <>
                  <span id="devmcp-test-runs-keep-desc">{t('devmcp.tests.keep_desc')}</span>
                  <Show when={keepInvalid()}>
                    <span role="alert" data-devmcp-test-runs-keep-invalid style={{ display: 'block', color: RISK }}>
                      {t('devmcp.tests.keep_invalid', { min: String(TEST_RUNS_KEEP_MIN), max: String(TEST_RUNS_KEEP_MAX) })}
                    </span>
                  </Show>
                </>
              }
            >
              <input
                id="devmcp-test-runs-keep"
                data-devmcp-test-runs-keep
                type="number"
                inputmode="numeric"
                min={TEST_RUNS_KEEP_MIN}
                max={TEST_RUNS_KEEP_MAX}
                step={1}
                disabled={!enabled() || !testsOn()}
                aria-describedby="devmcp-test-runs-keep-desc"
                aria-invalid={keepInvalid() ? 'true' : undefined}
                value={keepDraft() ?? String(testRunsKeep())}
                onInput={(e) => setKeepDraft(e.currentTarget.value)}
                onBlur={commitKeep}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitKeep();
                  } else if (e.key === 'Escape' && keepDraft() !== null) {
                    e.preventDefault();
                    setKeepDraft(null);
                  }
                }}
                style={NUMBER_INPUT(keepInvalid(), '90px')}
              />
            </SettingsRow>
          </SettingsGroup>

          {/* Folders an agent's upload may read from (#151). */}
          <UploadFoldersCard />

          {/* Share new tabs on listed origins with the AI automatically (#162). */}
          <AutoShareCard />

          {/* Advanced: Error Inbox threshold and action cues. */}
          <SettingsGroup label={t('devmcp.section.advanced')}>
            <SettingsRow
              data-devmcp-errors-card
              label={<label for="devmcp-slow-api">{t('devmcp.slow_api.title')}</label>}
              description={
                <>
                  <span id="devmcp-slow-api-desc">{t('devmcp.slow_api.desc')}</span>
                  <Show when={slowInvalid()}>
                    <span role="alert" data-devmcp-slow-api-invalid style={{ display: 'block', color: RISK }}>
                      {t('devmcp.slow_api.invalid', { min: String(SLOW_API_MIN_MS), max: String(SLOW_API_MAX_MS) })}
                    </span>
                  </Show>
                </>
              }
            >
              <input
                id="devmcp-slow-api"
                data-devmcp-slow-api
                type="number"
                inputmode="numeric"
                min={SLOW_API_MIN_MS}
                max={SLOW_API_MAX_MS}
                step={100}
                disabled={!enabled()}
                aria-describedby="devmcp-slow-api-desc"
                aria-invalid={slowInvalid() ? 'true' : undefined}
                value={slowDraft() ?? String(slowApiMs())}
                onInput={(e) => setSlowDraft(e.currentTarget.value)}
                onBlur={commitSlowApi}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitSlowApi();
                  } else if (e.key === 'Escape' && slowDraft() !== null) {
                    e.preventDefault();
                    setSlowDraft(null);
                  }
                }}
                style={NUMBER_INPUT(slowInvalid(), '110px')}
              />
            </SettingsRow>

            <SettingsRow
              data-devmcp-cues-card
              label={t('devmcp.cues.title')}
              description={<span id="devmcp-cues-desc">{t('devmcp.cues.desc')}</span>}
            >
              <ToggleSwitch
                testId="actionCues"
                checked={cues().enabled}
                label={t('devmcp.cues.title')}
                describedBy="devmcp-cues-desc"
                disabled={!enabled()}
                onToggle={() => void setCuesEnabled(!cues().enabled)}
              />
            </SettingsRow>
            <Show when={cues().enabled}>
              <SettingsRow
                nested
                label={<label for="devmcp-cue-move">{t('devmcp.cues.move_title')}</label>}
                description={
                  <>
                    <span id="devmcp-cue-move-desc">{t('devmcp.cues.move_desc')}</span>
                    <Show when={cueInvalid()}>
                      <span role="alert" data-devmcp-cue-move-invalid style={{ display: 'block', color: RISK }}>
                        {t('devmcp.cues.move_invalid', { min: String(CUE_MOVE_MIN_MS), max: String(CUE_MOVE_MAX_MS) })}
                      </span>
                    </Show>
                  </>
                }
              >
                <input
                  id="devmcp-cue-move"
                  data-devmcp-cue-move
                  type="number"
                  inputmode="numeric"
                  min={CUE_MOVE_MIN_MS}
                  max={CUE_MOVE_MAX_MS}
                  step={20}
                  disabled={!enabled()}
                  aria-describedby="devmcp-cue-move-desc"
                  aria-invalid={cueInvalid() ? 'true' : undefined}
                  value={cueDraft() ?? String(cues().moveMs)}
                  onInput={(e) => setCueDraft(e.currentTarget.value)}
                  onBlur={commitCue}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      commitCue();
                    } else if (e.key === 'Escape' && cueDraft() !== null) {
                      e.preventDefault();
                      setCueDraft(null);
                    }
                  }}
                  style={NUMBER_INPUT(cueInvalid(), '90px')}
                />
              </SettingsRow>
            </Show>

            <SettingsRow
              data-devmcp-agent-windows
              label={t('devmcp.agent_windows.title')}
              description={<span id="devmcp-agent-windows-desc">{t('devmcp.agent_windows.desc')}</span>}
            >
              <ToggleSwitch
                testId="agentWindows"
                checked={agentWindowsOn()}
                label={t('devmcp.agent_windows.title')}
                describedBy="devmcp-agent-windows-desc"
                disabled={!enabled()}
                onToggle={() => void setAgentWindows(!agentWindowsOn())}
              />
            </SettingsRow>

            <SettingsRow
              data-devmcp-auto-update-agent-files
              label={t('devmcp.auto_update_agent_files.title')}
              description={<span id="devmcp-auto-update-agent-files-desc">{t('devmcp.auto_update_agent_files.desc')}</span>}
            >
              <ToggleSwitch
                testId="autoUpdateAgentFiles"
                checked={autoUpdateAgentFilesOn()}
                label={t('devmcp.auto_update_agent_files.title')}
                describedBy="devmcp-auto-update-agent-files-desc"
                onToggle={() => void setAutoUpdateAgentFiles(!autoUpdateAgentFilesOn())}
              />
            </SettingsRow>

            <BackgroundServiceRow on={backgroundRowOn()} disabled={!enabled()} onToggle={() => setBackground(!backgroundOn())} />
          </SettingsGroup>

          {/* Connection */}
          <SettingsGroup label={t('devmcp.connection.title')}>
            <SettingsRow
              label={
                <span
                  data-devmcp-connection={connectionLine().tone}
                  style={{ display: 'inline-flex', 'align-items': 'center', gap: '8px' }}
                >
                  <span
                    aria-hidden="true"
                    style={{
                      width: '8px',
                      height: '8px',
                      'border-radius': '50%',
                      'flex-shrink': '0',
                      background: connectionLine().tone === 'error' ? RISK : connectionLine().tone === 'ok' ? OK : 'var(--text-ghost)',
                    }}
                  />
                  {connectionLine().text}
                </span>
              }
            />

            {/* The manual alternative to the one-click Connect buttons in
                McpClientsCard above. The block wraps instead of scrolling: a
                bundle or `target/debug` path is longer than the card is wide,
                and a single clipped line with a scrollbar over it cannot be read. */}
            <SettingsRow
              stacked
              data-devmcp-connection-card
              label={t('devmcp.connection.manual_title')}
              description={t('devmcp.connection.command_label')}
            >
              <div
                data-devmcp-command-block
                style={{
                  width: '100%',
                  'border-radius': 'var(--radius-md)',
                  border: '1px solid var(--border-default)',
                  background: 'var(--surface-2)',
                  'min-width': '0',
                  'box-sizing': 'border-box',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    'align-items': 'center',
                    gap: '8px',
                    padding: '4px 4px 4px 12px',
                    'border-bottom': '1px solid var(--border-subtle)',
                  }}
                >
                  <span style={{ flex: '1', 'font-size': 'var(--font-caption)', color: 'var(--text-secondary)' }}>
                    {t('devmcp.connection.terminal')}
                  </span>
                  <CopyButton
                    attr="data-devmcp-copy"
                    text={() => status()?.connectCommand}
                    label={t('devmcp.connection.copy_tip')}
                  />
                </div>
                <div style={{ display: 'flex', gap: '8px', padding: '10px 12px', 'font-size': '12px', 'line-height': '1.6' }}>
                  <span aria-hidden="true" class="mono" style={{ color: 'var(--text-muted)', 'user-select': 'none', 'flex-shrink': '0' }}>
                    $
                  </span>
                  <code data-devmcp-command style={{ ...WRAPPING_CODE, color: 'var(--text-primary)' }}>
                    {status()?.connectCommand}
                  </code>
                </div>
              </div>
            </SettingsRow>

            <SettingsRow label={<span id="devmcp-clients-title">{t('devmcp.connection.clients_title')}</span>}>
              <button
                type="button"
                data-devmcp-disconnect
                title={t('devmcp.connection.disconnect_tip')}
                disabled={!canDisconnect()}
                onClick={() => void disconnectDevMcpClients().catch(() => {})}
                style={{
                  height: '32px',
                  padding: '0 12px',
                  'border-radius': 'var(--radius-md)',
                  // Red only when there is something to cut off. With nobody
                  // connected it is an unavailable action, not a warning.
                  border: `1px solid ${canDisconnect() ? 'color-mix(in srgb, var(--danger) 45%, transparent)' : 'var(--border-subtle)'}`,
                  background: canDisconnect() ? 'color-mix(in srgb, var(--danger) 8%, transparent)' : 'transparent',
                  color: canDisconnect() ? RISK : 'var(--text-muted)',
                  cursor: canDisconnect() ? 'pointer' : 'not-allowed',
                  'font-size': 'var(--font-small)',
                  'font-weight': '500',
                  'font-family': 'inherit',
                  'flex-shrink': '0',
                }}
              >
                {t('devmcp.connection.disconnect_all')}
              </button>
            </SettingsRow>
            <Show
              when={devmcpClients().length > 0}
              fallback={
                <div data-settings-row data-devmcp-no-clients style={{ padding: '10px 16px', 'font-size': 'var(--font-small)', color: 'var(--text-muted)' }}>
                  {t('devmcp.connection.no_clients')}
                </div>
              }
            >
              <For each={devmcpClients()}>
                {(client) => (
                  <SettingsRow
                    data-devmcp-client={client.sessionId}
                    label={
                      <span style={{ display: 'inline-flex', 'align-items': 'center', gap: '8px' }}>
                        <span aria-hidden="true" style={{ width: '8px', height: '8px', 'border-radius': '50%', background: OK, 'flex-shrink': '0' }} />
                        {clientDisplayName(client.name) ?? t('devmcp.connection.unknown_client')}
                        <Show when={client.version}>
                          <span class="mono" style={{ 'font-size': '11px', 'font-weight': '400', color: 'var(--text-muted)' }}>{client.version}</span>
                        </Show>
                      </span>
                    }
                    description={t('devmcp.connection.client_since', { time: formatDateTime(client.connectedAt) })}
                  />
                )}
              </For>
            </Show>

            <Show when={status()?.auditLogPath}>
              {(path) => (
                <SettingsRow stacked label={t('devmcp.connection.audit_log')}>
                  <div style={{ display: 'flex', gap: '8px', 'align-items': 'flex-start', width: '100%' }}>
                    <code
                      data-devmcp-audit
                      title={path()}
                      style={{ ...WRAPPING_CODE, 'font-size': '11px', 'line-height': '1.6', color: 'var(--text-secondary)', 'padding-top': '2px' }}
                    >
                      {path()}
                    </code>
                    <CopyButton attr="data-devmcp-audit-copy" text={path} label={t('devmcp.connection.copy_path_tip')} />
                  </div>
                </SettingsRow>
              )}
            </Show>
          </SettingsGroup>
        </fieldset>

        {/* Project profiles work with or without Developer mode. */}
        <BrowserProfilesCard />

        {/* Saved-test projects (.astral/config.json), issue #32. */}
        <ProjectsCard />
      </Show>
    </SettingsPage>
  );
};

export default DeveloperSettings;
