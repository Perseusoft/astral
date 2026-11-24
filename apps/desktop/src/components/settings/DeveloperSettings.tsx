import { type Component, For, Show, createSignal, onCleanup, onMount } from 'solid-js';

import { t } from '../../i18n';
import { DEFAULT_ACTION_CUES, DEFAULT_SLOW_API_MS, type DevMcpGroups, type DevMcpScope, type DevMcpSettings } from '../../lib/commands';
import { formatDateTime } from '../../lib/format-locale';
import ProjectsCard from './ProjectsCard';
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

const SUBTITLE = {
  'font-size': 'var(--font-caption)',
  'font-weight': 'var(--font-weight-bold)',
  color: 'var(--text-secondary)',
} as const;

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

const RISK = '#ef4444';
const OK = '#10b981';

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
    <button
      type="button"
      role="switch"
      aria-checked={props.checked}
      aria-label={props.label}
      aria-describedby={props.describedBy}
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
        background: 'var(--surface-1)',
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
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke={OK} stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <polyline points="20 6 9 17 4 12" />
        </svg>
      </Show>
      <span aria-live="polite">{copied() ? t('devmcp.connection.copied') : t('devmcp.connection.copy')}</span>
    </button>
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

              {/* Code mode: not marked risky — a script can only call the
                  tools the groups above allow, on the tabs the scope allows,
                  and every inner call is audited like a direct one. */}
              <div
                data-devmcp-group="script"
                style={{ display: 'flex', 'flex-direction': 'column', gap: '8px', padding: '8px 0', 'border-top': '1px solid var(--border-subtle)' }}
              >
                <div style={{ display: 'flex', 'align-items': 'center', gap: '12px' }}>
                  <div style={{ flex: '1', 'min-width': '0' }}>
                    <div style={{ display: 'flex', 'align-items': 'center', gap: '6px', 'flex-wrap': 'wrap' }}>
                      <span id="devmcp-script-title" style={{ 'font-size': 'var(--font-small)', 'font-weight': 'var(--font-weight-medium)', color: 'var(--text-primary)' }}>
                        {t('devmcp.group.script')}
                      </span>
                      <span
                        data-devmcp-script-hint
                        style={{
                          'font-size': '9px',
                          'font-weight': '700',
                          'text-transform': 'uppercase',
                          'letter-spacing': '0.04em',
                          // The themed green: OK (#10b981) is too light to read as text on the light theme.
                          color: 'var(--green)',
                          border: '1px solid color-mix(in srgb, var(--green) 40%, transparent)',
                          background: 'color-mix(in srgb, var(--green) 8%, transparent)',
                          padding: '1px 6px',
                          'border-radius': '999px',
                        }}
                      >
                        {t('devmcp.group.script_hint')}
                      </span>
                    </div>
                    <div id="devmcp-script-desc" style={HINT}>{t('devmcp.group.script_desc')}</div>
                  </div>
                  <ToggleSwitch
                    testId="script"
                    checked={scriptOn()}
                    label={t('devmcp.group.script')}
                    describedBy="devmcp-script-desc"
                    disabled={!enabled()}
                    onToggle={() => void setScript(!scriptOn())}
                  />
                </div>

                <div
                  data-devmcp-compact
                  data-available={scriptOn() ? 'true' : 'false'}
                  style={{
                    display: 'flex',
                    'align-items': 'center',
                    gap: '12px',
                    'margin-left': '14px',
                    'padding-left': '12px',
                    'border-left': '2px solid var(--border-subtle)',
                    opacity: scriptOn() ? '1' : '0.55',
                    transition: 'opacity 200ms ease',
                  }}
                >
                  <div style={{ flex: '1', 'min-width': '0' }}>
                    <div style={{ 'font-size': 'var(--font-small)', 'font-weight': 'var(--font-weight-medium)', color: 'var(--text-primary)' }}>
                      {t('devmcp.compact.title')}
                    </div>
                    <div id="devmcp-compact-desc" style={HINT}>{t('devmcp.compact.desc')}</div>
                    <Show when={!scriptOn()}>
                      <div id="devmcp-compact-needs" data-devmcp-compact-needs-script style={{ ...HINT, color: 'var(--text-secondary)' }}>
                        {t('devmcp.compact.needs_script')}
                      </div>
                    </Show>
                  </div>
                  <ToggleSwitch
                    testId="compactTools"
                    checked={compactOn()}
                    label={t('devmcp.compact.title')}
                    describedBy={scriptOn() ? 'devmcp-compact-desc' : 'devmcp-compact-desc devmcp-compact-needs'}
                    disabled={!enabled() || !scriptOn()}
                    onToggle={() => void setCompact(!compactOn())}
                  />
                </div>

                {/* Test runs: nested under Scripts like compact mode — they
                    are `astral.test` inside run_script. */}
                <div
                  data-devmcp-tests
                  data-available={scriptOn() ? 'true' : 'false'}
                  style={{
                    display: 'flex',
                    'flex-direction': 'column',
                    gap: '8px',
                    'margin-left': '14px',
                    'padding-left': '12px',
                    'border-left': '2px solid var(--border-subtle)',
                    opacity: scriptOn() ? '1' : '0.55',
                    transition: 'opacity 200ms ease',
                  }}
                >
                  <div style={{ display: 'flex', 'align-items': 'center', gap: '12px' }}>
                    <div style={{ flex: '1', 'min-width': '0' }}>
                      <div style={{ 'font-size': 'var(--font-small)', 'font-weight': 'var(--font-weight-medium)', color: 'var(--text-primary)' }}>
                        {t('devmcp.tests.title')}
                      </div>
                      <div id="devmcp-tests-desc" style={HINT}>{t('devmcp.tests.desc')}</div>
                      <Show when={!scriptOn()}>
                        <div id="devmcp-tests-needs" data-devmcp-tests-needs-script style={{ ...HINT, color: 'var(--text-secondary)' }}>
                          {t('devmcp.tests.needs_script')}
                        </div>
                      </Show>
                    </div>
                    <ToggleSwitch
                      testId="tests"
                      checked={testsOn()}
                      label={t('devmcp.tests.title')}
                      describedBy={scriptOn() ? 'devmcp-tests-desc' : 'devmcp-tests-desc devmcp-tests-needs'}
                      disabled={!enabled() || !scriptOn()}
                      onToggle={() => void setTests(!testsOn())}
                    />
                  </div>

                  <div style={{ display: 'flex', 'align-items': 'center', gap: '12px', 'flex-wrap': 'wrap' }}>
                    <div style={{ flex: '1', 'min-width': '180px' }}>
                      <label
                        for="devmcp-test-runs-keep"
                        style={{ display: 'block', 'font-size': 'var(--font-small)', 'font-weight': 'var(--font-weight-medium)', color: 'var(--text-primary)' }}
                      >
                        {t('devmcp.tests.keep_title')}
                      </label>
                      <div id="devmcp-test-runs-keep-desc" style={HINT}>{t('devmcp.tests.keep_desc')}</div>
                      <Show when={keepInvalid()}>
                        <div role="alert" data-devmcp-test-runs-keep-invalid style={{ ...HINT, color: RISK }}>
                          {t('devmcp.tests.keep_invalid', { min: String(TEST_RUNS_KEEP_MIN), max: String(TEST_RUNS_KEEP_MAX) })}
                        </div>
                      </Show>
                    </div>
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
                      style={{
                        width: '90px',
                        padding: '6px 10px',
                        'border-radius': '8px',
                        border: `1px solid ${keepInvalid() ? RISK : 'var(--border-default)'}`,
                        background: 'var(--surface-2)',
                        color: 'var(--text-primary)',
                        'font-size': 'var(--font-small)',
                        'font-family': 'inherit',
                        'text-align': 'right',
                      }}
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Error Inbox */}
          <div data-devmcp-errors-card style={{ ...CARD, display: 'flex', 'align-items': 'center', gap: '12px', 'flex-wrap': 'wrap' }}>
            <div style={{ flex: '1', 'min-width': '220px' }}>
              <label for="devmcp-slow-api" style={{ ...TITLE, display: 'block', 'margin-bottom': '2px' }}>
                {t('devmcp.slow_api.title')}
              </label>
              <div id="devmcp-slow-api-desc" style={HINT}>{t('devmcp.slow_api.desc')}</div>
              <Show when={slowInvalid()}>
                <div role="alert" data-devmcp-slow-api-invalid style={{ ...HINT, color: RISK }}>
                  {t('devmcp.slow_api.invalid', { min: String(SLOW_API_MIN_MS), max: String(SLOW_API_MAX_MS) })}
                </div>
              </Show>
            </div>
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
              style={{
                width: '110px',
                padding: '6px 10px',
                'border-radius': '8px',
                border: `1px solid ${slowInvalid() ? RISK : 'var(--border-default)'}`,
                background: 'var(--surface-2)',
                color: 'var(--text-primary)',
                'font-size': 'var(--font-small)',
                'font-family': 'inherit',
                'text-align': 'right',
              }}
            />
          </div>

          {/* Action cues */}
          <div data-devmcp-cues-card style={{ ...CARD, display: 'flex', 'flex-direction': 'column', gap: '12px' }}>
            <div style={{ display: 'flex', 'align-items': 'center', gap: '12px' }}>
              <div style={{ flex: '1', 'min-width': '0' }}>
                <div style={TITLE}>{t('devmcp.cues.title')}</div>
                <div id="devmcp-cues-desc" style={HINT}>{t('devmcp.cues.desc')}</div>
              </div>
              <ToggleSwitch
                testId="actionCues"
                checked={cues().enabled}
                label={t('devmcp.cues.title')}
                describedBy="devmcp-cues-desc"
                disabled={!enabled()}
                onToggle={() => void setCuesEnabled(!cues().enabled)}
              />
            </div>
            <Show when={cues().enabled}>
              <div style={{ display: 'flex', 'align-items': 'center', gap: '12px', 'flex-wrap': 'wrap' }}>
                <div style={{ flex: '1', 'min-width': '180px' }}>
                  <label
                    for="devmcp-cue-move"
                    style={{ display: 'block', 'font-size': 'var(--font-small)', 'font-weight': 'var(--font-weight-medium)', color: 'var(--text-primary)' }}
                  >
                    {t('devmcp.cues.move_title')}
                  </label>
                  <div id="devmcp-cue-move-desc" style={HINT}>{t('devmcp.cues.move_desc')}</div>
                  <Show when={cueInvalid()}>
                    <div role="alert" data-devmcp-cue-move-invalid style={{ ...HINT, color: RISK }}>
                      {t('devmcp.cues.move_invalid', { min: String(CUE_MOVE_MIN_MS), max: String(CUE_MOVE_MAX_MS) })}
                    </div>
                  </Show>
                </div>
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
                  style={{
                    width: '90px',
                    padding: '6px 10px',
                    'border-radius': '8px',
                    border: `1px solid ${cueInvalid() ? RISK : 'var(--border-default)'}`,
                    background: 'var(--surface-2)',
                    color: 'var(--text-primary)',
                    'font-size': 'var(--font-small)',
                    'font-family': 'inherit',
                    'text-align': 'right',
                  }}
                />
              </div>
            </Show>
          </div>

          {/* Connection */}
          <div data-devmcp-connection-card style={{ ...CARD, display: 'flex', 'flex-direction': 'column', gap: '12px' }}>
            <div style={{ display: 'flex', 'align-items': 'center', gap: '8px', 'flex-wrap': 'wrap' }}>
              <span style={{ ...TITLE, flex: '1' }}>{t('devmcp.connection.title')}</span>
              <span
                data-devmcp-connection={connectionLine().tone}
                style={{
                  display: 'inline-flex',
                  'align-items': 'center',
                  gap: '6px',
                  'font-size': 'var(--font-caption)',
                  color: connectionLine().tone === 'error' ? RISK : connectionLine().tone === 'ok' ? OK : 'var(--text-muted)',
                }}
              >
                <span
                  aria-hidden="true"
                  style={{
                    width: '7px',
                    height: '7px',
                    'border-radius': '50%',
                    background: connectionLine().tone === 'error' ? RISK : connectionLine().tone === 'ok' ? OK : 'var(--text-ghost)',
                  }}
                />
                {connectionLine().text}
              </span>
            </div>

            {/* The manual alternative to the one-click Connect buttons in
                McpClientsCard above. The block wraps instead of scrolling: a
                bundle or `target/debug` path is longer than the card is wide,
                and a single clipped line with a scrollbar over it cannot be read. */}
            <section aria-labelledby="devmcp-manual-title" style={{ display: 'flex', 'flex-direction': 'column', gap: '6px' }}>
              <div id="devmcp-manual-title" style={SUBTITLE}>{t('devmcp.connection.manual_title')}</div>
              <div style={HINT}>{t('devmcp.connection.command_label')}</div>
              <div
                data-devmcp-command-block
                style={{
                  'border-radius': '8px',
                  border: '1px solid var(--border-default)',
                  background: 'var(--surface-2)',
                  'min-width': '0',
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
            </section>

            <section
              aria-labelledby="devmcp-clients-title"
              style={{ display: 'flex', 'flex-direction': 'column', gap: '6px', 'border-top': '1px solid var(--border-subtle)', 'padding-top': '12px' }}
            >
              <div style={{ display: 'flex', 'align-items': 'center', gap: '8px' }}>
                <div id="devmcp-clients-title" style={{ ...SUBTITLE, flex: '1' }}>{t('devmcp.connection.clients_title')}</div>
                <button
                  type="button"
                  data-devmcp-disconnect
                  title={t('devmcp.connection.disconnect_tip')}
                  disabled={!canDisconnect()}
                  onClick={() => void disconnectDevMcpClients().catch(() => {})}
                  style={{
                    padding: '4px 10px',
                    'border-radius': '7px',
                    // Red only when there is something to cut off. With nobody
                    // connected it is an unavailable action, not a warning.
                    border: `1px solid ${canDisconnect() ? `${RISK}66` : 'var(--border-subtle)'}`,
                    background: canDisconnect() ? `${RISK}14` : 'transparent',
                    color: canDisconnect() ? RISK : 'var(--text-muted)',
                    cursor: canDisconnect() ? 'pointer' : 'not-allowed',
                    'font-size': 'var(--font-caption)',
                    'font-weight': 'var(--font-weight-bold)',
                    'font-family': 'inherit',
                    'flex-shrink': '0',
                  }}
                >
                  {t('devmcp.connection.disconnect_all')}
                </button>
              </div>
              <Show
                when={devmcpClients().length > 0}
                fallback={<div data-devmcp-no-clients style={HINT}>{t('devmcp.connection.no_clients')}</div>}
              >
                <ul data-devmcp-clients style={{ margin: '0', padding: '0', 'list-style': 'none', display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
                  <For each={devmcpClients()}>
                    {(client) => (
                      <li
                        data-devmcp-client={client.sessionId}
                        style={{ display: 'flex', gap: '4px 8px', 'flex-wrap': 'wrap', 'align-items': 'baseline', 'font-size': 'var(--font-small)' }}
                      >
                        <span aria-hidden="true" style={{ width: '6px', height: '6px', 'border-radius': '50%', background: OK, 'flex-shrink': '0', 'align-self': 'center' }} />
                        <span style={{ color: 'var(--text-primary)', 'font-weight': 'var(--font-weight-medium)' }}>
                          {clientDisplayName(client.name) ?? t('devmcp.connection.unknown_client')}
                        </span>
                        <Show when={client.version}>
                          <span class="mono" style={{ 'font-size': '10px', color: 'var(--text-muted)' }}>{client.version}</span>
                        </Show>
                        <span style={{ ...HINT, 'margin-left': 'auto' }}>
                          {t('devmcp.connection.client_since', { time: formatDateTime(client.connectedAt) })}
                        </span>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
            </section>

            <Show when={status()?.auditLogPath}>
              {(path) => (
                <section style={{ display: 'flex', 'flex-direction': 'column', gap: '4px', 'border-top': '1px solid var(--border-subtle)', 'padding-top': '12px' }}>
                  <div style={HINT}>{t('devmcp.connection.audit_log')}</div>
                  <div style={{ display: 'flex', gap: '8px', 'align-items': 'flex-start' }}>
                    <code
                      data-devmcp-audit
                      title={path()}
                      style={{ ...WRAPPING_CODE, 'font-size': '11px', 'line-height': '1.6', color: 'var(--text-secondary)', 'padding-top': '2px' }}
                    >
                      {path()}
                    </code>
                    <CopyButton attr="data-devmcp-audit-copy" text={path} label={t('devmcp.connection.copy_path_tip')} />
                  </div>
                </section>
              )}
            </Show>
          </div>
        </fieldset>

        {/* Project profiles work with or without Developer mode. */}
        <BrowserProfilesCard />

        {/* Saved-test projects (.astral/config.json), issue #32. */}
        <ProjectsCard />
      </Show>
    </div>
  );
};

export default DeveloperSettings;
