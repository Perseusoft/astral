// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * Settings → Developer, rendered for real, with every `invoke` watched.
 *
 * What it pins: each control sends `devmcp_set_settings` with the **whole**
 * settings object (Rust deserialises `Settings`, and a partial object would
 * silently reset the missing fields to their defaults), everything but the
 * master switch is disabled while the mode is off, the risky groups are
 * marked, an unsupported platform says so and cannot be switched on, and the
 * connection block shows Rust's command, clients and audit log.
 *
 * Runs only under `apps/desktop/vitest.solid.config.ts`.
 */

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

const { default: DeveloperSettings, parseSlowApiMs, parseTestRunsKeep, SLOW_API_MAX_MS, SLOW_API_MIN_MS } = await import('./DeveloperSettings');
const dev = await import('../../store/devmcp');
const { setLanguage } = await import('../../store/language');
import type { DevMcpSettings, DevMcpStatus } from '../../lib/commands';

const settings = (over: Partial<DevMcpSettings> = {}): DevMcpSettings => ({
  enabled: true,
  scope: 'shared',
  groups: {
    read: true,
    navigate: true,
    interact: true,
    network: true,
    console: true,
    screenshot: true,
    evaluate: false,
    fetch: false,
    passwordFields: false,
  },
  ...over,
});

const status = (over: Partial<DevMcpStatus> = {}): DevMcpStatus => ({
  settings: settings(),
  listening: true,
  platformSupported: true,
  connectCommand: 'claude mcp add astral -- "/Applications/Astral.app/astral-mcp"',
  auditLogPath: '/Users/me/Library/Application Support/astral/devmcp-audit.jsonl',
  clients: [],
  sharedTabs: [],
  ...over,
});

let current: DevMcpStatus;
let dispose: (() => void) | undefined;
let host: HTMLDivElement;

const calls = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd);
const sent = () => calls('devmcp_set_settings').map((c) => (c[1] as { settings: DevMcpSettings }).settings);
const q = <T extends Element = HTMLElement>(sel: string) => host.querySelector<T & HTMLElement>(sel);
const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
};

function mount(s: DevMcpStatus): void {
  current = s;
  dev.applyDevMcpStatus(s);
  dispose = render(() => <DeveloperSettings />, host);
}

beforeEach(() => {
  setLanguage('en');
  invoke.mockReset();
  invoke.mockImplementation((cmd: string, args?: { settings?: DevMcpSettings }) => {
    if (cmd === 'devmcp_status') return Promise.resolve(current);
    if (cmd === 'devmcp_set_settings') {
      current = { ...current, settings: args!.settings! };
      return Promise.resolve(current);
    }
    return Promise.resolve(null);
  });
  dev.resetDevMcpForTests();
  (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  host.remove();
  delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
});

describe('while the mode is off', () => {
  it('only the master switch can be used', () => {
    mount(status({ settings: settings({ enabled: false }), listening: false }));
    expect(q<HTMLButtonElement>('[data-devmcp-switch="enabled"]')!.disabled).toBe(false);
    expect(q<HTMLFieldSetElement>('fieldset[data-devmcp-controls]')!.disabled).toBe(true);
    for (const el of host.querySelectorAll<HTMLButtonElement>('[data-devmcp-scope], [data-devmcp-group] button, [data-devmcp-disconnect]')) {
      expect(el.disabled, el.outerHTML.slice(0, 60)).toBe(true);
    }
    expect(q('[data-devmcp-connection]')!.textContent).toContain('Off');
  });

  it('the master switch turns it on with the whole settings object', async () => {
    mount(status({ settings: settings({ enabled: false }), listening: false }));
    q('[data-devmcp-switch="enabled"]')!.click();
    await settle();
    expect(sent()).toEqual([settings({ enabled: true })]);
    expect(q<HTMLFieldSetElement>('fieldset[data-devmcp-controls]')!.disabled).toBe(false);
  });

  it('warns what a connected AI can do', () => {
    mount(status({ settings: settings({ enabled: false }) }));
    expect(q('[data-devmcp-warning]')!.textContent).toMatch(/read and act on every page/);
  });
});

describe('while the mode is on', () => {
  it('a scope sends the whole settings with that scope', async () => {
    mount(status());
    const radio = q<HTMLButtonElement>('[data-devmcp-scope="browser"]')!;
    expect(radio.getAttribute('aria-checked')).toBe('false');
    radio.click();
    await settle();
    expect(sent()).toEqual([settings({ scope: 'browser' })]);
    expect(radio.getAttribute('aria-checked')).toBe('true');
  });

  it('each scope has its consequence written under it', () => {
    mount(status());
    expect(q('[data-devmcp-scope="browser"]')!.textContent).toMatch(/logged in/);
    expect(q('[data-devmcp-scope="browser_and_streaming"]')!.textContent).toMatch(/streaming/);
    expect(q('[data-devmcp-scope="shared"]')!.textContent).toMatch(/AI opens itself/);
  });

  it('a group switch sends the whole settings with that group flipped', async () => {
    mount(status());
    q('[data-devmcp-switch="evaluate"]')!.click();
    await settle();
    const s = settings();
    expect(sent()).toEqual([{ ...s, groups: { ...s.groups, evaluate: true } }]);
  });

  it('shows the upload group, off, risky, and saves it with the whole settings object', async () => {
    mount(status());
    const row = q('[data-devmcp-group="upload"]')!;
    expect(row.getAttribute('data-risky')).toBe('true');
    expect(q('[data-devmcp-switch="upload"]')!.getAttribute('aria-checked')).toBe('false');
    q('[data-devmcp-switch="upload"]')!.click();
    await settle();
    expect(sent().at(-1)!.groups.upload).toBe(true);
    expect(sent().at(-1)!.groups.read).toBe(true);
  });

  it('marks evaluate, fetch, password fields, upload, manage tabs and stream send as risky, and only those', () => {
    mount(status());
    const risky = [...host.querySelectorAll('[data-devmcp-group][data-risky="true"]')].map((el) => el.getAttribute('data-devmcp-group'));
    expect(risky).toEqual(['evaluate', 'fetch', 'passwordFields', 'upload', 'tabsManage', 'streamSend']);
    expect(host.querySelectorAll('[data-devmcp-risky]')).toHaveLength(6);
    expect(q('[data-devmcp-switch="evaluate"]')!.getAttribute('aria-checked')).toBe('false');
    expect(q('[data-devmcp-switch="passwordFields"]')!.getAttribute('aria-checked')).toBe('false');
  });

  it('shows the local services switch on by default, not risky, and saves it off', async () => {
    mount(status());
    const sw = q('[data-devmcp-switch="services"]')!;
    expect(sw.getAttribute('aria-checked')).toBe('true');
    expect(q('[data-devmcp-group="services"]')!.getAttribute('data-risky')).toBeNull();
    sw.click();
    await settle();
    expect(sent().at(-1)!.groups.services).toBe(false);
  });

  it('shows the saved API requests switch on by default, not risky, and saves it off keeping the retention', async () => {
    mount({ ...status(), settings: { ...status().settings, requestRunsKeep: 321 } });
    const sw = q('[data-devmcp-switch="requests"]')!;
    expect(sw.getAttribute('aria-checked')).toBe('true');
    expect(q('[data-devmcp-group="requests"]')!.getAttribute('data-risky')).toBeNull();
    sw.click();
    await settle();
    expect(sent().at(-1)!.groups.requests).toBe(false);
    expect(sent().at(-1)!.requestRunsKeep).toBe(321);
  });

  it('shows a refusal and puts the switch back', async () => {
    mount(status());
    invoke.mockImplementation((cmd: string) =>
      cmd === 'devmcp_set_settings' ? Promise.reject('could not save Developer settings: read-only') : Promise.resolve(current),
    );
    q('[data-devmcp-switch="read"]')!.click();
    await settle();
    expect(q('[data-devmcp-error]')!.textContent).toMatch(/read-only/);
    expect(q('[data-devmcp-switch="read"]')!.getAttribute('aria-checked')).toBe('true');
  });
});

describe('connection', () => {
  it('shows listening, the command, the clients and the audit log', () => {
    mount(status({ clients: [{ sessionId: 3, name: 'claude-code', version: '2.0.1', connectedAt: Date.UTC(2026, 10, 2, 9, 30) }] }));
    expect(q('[data-devmcp-connection]')!.getAttribute('data-devmcp-connection')).toBe('ok');
    expect(q('[data-devmcp-command]')!.textContent).toBe(current.connectCommand);
    const client = q('[data-devmcp-client="3"]')!;
    expect(client.textContent).toContain('Claude Code');
    expect(client.textContent).toContain('2.0.1');
    expect(client.textContent).toMatch(/since/);
    expect(q('[data-devmcp-audit]')!.textContent).toBe(current.auditLogPath);
  });

  it('copies the command, says so for a moment, then goes back', async () => {
    mount(status());
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const button = q<HTMLButtonElement>('[data-devmcp-copy]')!;
    expect(button.getAttribute('aria-label')).toBe('Copy the command');
    vi.useFakeTimers();
    try {
      button.click();
      await vi.advanceTimersByTimeAsync(0);
      expect(writeText).toHaveBeenCalledWith(current.connectCommand);
      expect(button.textContent).toBe('Copied');
      expect(button.getAttribute('aria-label')).toBe('Copied');
      await vi.advanceTimersByTimeAsync(1_600);
      expect(button.textContent).toBe('Copy');
    } finally {
      vi.useRealTimers();
    }
  });

  it('renders a long command in full, wrapping rather than scrolling or clipping', () => {
    const long =
      'claude mcp add --scope user astral -- "/Users/someone/Develop/PerseuSoft/GitHub/astral/target/debug/astral-mcp"';
    mount(status({ connectCommand: long }));
    const code = q('[data-devmcp-command]')!;
    expect(code.textContent).toBe(long);
    // Every box from the code up to the card: nothing may scroll sideways,
    // refuse to wrap, or cap the height.
    const card = q('[data-devmcp-connection-card]')!;
    for (let el: HTMLElement | null = code; el && el !== card.parentElement; el = el.parentElement) {
      const style = el.style;
      expect(style.overflowX || style.overflow, el.outerHTML.slice(0, 60)).not.toMatch(/auto|scroll|hidden/);
      expect(style.whiteSpace, el.outerHTML.slice(0, 60)).not.toBe('nowrap');
      expect(style.textOverflow).not.toBe('ellipsis');
      expect(style.height).toBe('');
      expect(style.maxHeight).toBe('');
    }
    expect(code.style.whiteSpace).toBe('pre-wrap');
    expect(code.style.overflowWrap).toBe('anywhere');
    // The copy control sits inside the block, not beside it.
    expect(q('[data-devmcp-command-block] [data-devmcp-copy]')).not.toBeNull();
  });

  it('presents the command as the manual alternative to the Connect buttons', () => {
    mount(status());
    expect(host.textContent).toContain('Set up from the terminal');
    expect(host.textContent).toMatch(/same as the Connect button above/);
  });

  it('wraps the audit log path, keeps it whole in the tooltip, and copies it', async () => {
    mount(status());
    const audit = q('[data-devmcp-audit]')!;
    expect(audit.getAttribute('title')).toBe(current.auditLogPath);
    expect(audit.style.whiteSpace).toBe('pre-wrap');
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    q('[data-devmcp-audit-copy]')!.click();
    await settle();
    expect(writeText).toHaveBeenCalledWith(current.auditLogPath);
  });

  it('Disconnect all is neutral, not red, while nobody is connected', () => {
    mount(status());
    const button = q<HTMLButtonElement>('[data-devmcp-disconnect]')!;
    expect(button.disabled).toBe(true);
    expect(button.style.color).toBe('var(--text-muted)');
    dev.applyClientEvent({ sessionId: 1, state: 'connected', clientName: 'cursor', ts: 1 });
    expect(button.disabled).toBe(false);
    expect(button.style.color).not.toBe('var(--text-muted)');
  });

  it('Disconnect all calls devmcp_disconnect, and is off with nobody to disconnect', async () => {
    mount(status());
    expect(q<HTMLButtonElement>('[data-devmcp-disconnect]')!.disabled).toBe(true);
    dev.applyClientEvent({ sessionId: 1, state: 'connected', clientName: 'cursor', ts: 1 });
    const button = q<HTMLButtonElement>('[data-devmcp-disconnect]')!;
    expect(button.disabled).toBe(false);
    button.click();
    await settle();
    expect(calls('devmcp_disconnect')).toEqual([['devmcp_disconnect']]);
    expect(q('[data-devmcp-no-clients]')).not.toBeNull();
  });

  it('says so honestly when the platform is not supported, and cannot be switched on', () => {
    mount(status({ settings: settings({ enabled: false }), listening: false, platformSupported: false }));
    expect(q('[data-devmcp-unsupported]')).not.toBeNull();
    expect(q('[data-devmcp-connection]')!.textContent).toContain('Not supported');
    expect(q<HTMLButtonElement>('[data-devmcp-switch="enabled"]')!.disabled).toBe(true);
  });

  it('shows Rust\'s error', () => {
    mount(status({ listening: false, error: 'socket path too long' }));
    expect(q('[data-devmcp-connection]')!.getAttribute('data-devmcp-connection')).toBe('error');
    expect(q('[data-devmcp-connection]')!.textContent).toContain('socket path too long');
  });

  it('asks Rust for the status when it opens', async () => {
    mount(status());
    await settle();
    expect(calls('devmcp_status').length).toBeGreaterThanOrEqual(1);
  });
});

describe('Error Inbox: slow API threshold', () => {
  const input = () => q<HTMLInputElement>('[data-devmcp-slow-api]')!;
  const type = (value: string) => {
    input().value = value;
    input().dispatchEvent(new Event('input', { bubbles: true }));
  };

  it('shows the default when Rust did not send one, and Rust\'s value when it did', () => {
    mount(status());
    expect(input().value).toBe('1500');
    dispose?.();
    mount(status({ settings: { ...settings(), slowApiMs: 3000 } }));
    expect(input().value).toBe('3000');
  });

  it('saves the whole settings with the new threshold on blur', async () => {
    mount(status());
    type('2500');
    input().dispatchEvent(new FocusEvent('blur'));
    await settle();
    expect(sent()).toEqual([{ ...settings(), slowApiMs: 2500 }]);
  });

  it('refuses a value out of range and says why', async () => {
    mount(status());
    type('5');
    input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await settle();
    expect(sent()).toEqual([]);
    expect(q('[data-devmcp-slow-api-invalid]')).not.toBeNull();
    expect(input().getAttribute('aria-invalid')).toBe('true');
  });

  it('is disabled while Developer mode is off', () => {
    mount(status({ settings: settings({ enabled: false }) }));
    expect(input().disabled).toBe(true);
  });

  it('takes the range Rust clamps to, 100..=120000', () => {
    expect([SLOW_API_MIN_MS, SLOW_API_MAX_MS]).toEqual([100, 120_000]);
    expect(parseSlowApiMs('100')).toBe(100);
    expect(parseSlowApiMs('120000')).toBe(120_000);
    expect(parseSlowApiMs('99')).toBeNull();
    expect(parseSlowApiMs('120001')).toBeNull();
    mount(status());
    expect(input().max).toBe('120000');
    expect(input().min).toBe('100');
  });
});

describe('code mode: scripts and compact tools', () => {
  const sw = (key: string) => q<HTMLButtonElement>(`[data-devmcp-switch="${key}"]`)!;
  const withCode = (script: boolean, compactTools: boolean): DevMcpSettings => {
    const s = settings();
    return { ...s, groups: { ...s.groups, script }, compactTools };
  };

  it('reads both as off when the backend does not send them', () => {
    mount(status());
    expect(sw('script').getAttribute('aria-checked')).toBe('false');
    expect(sw('compactTools').getAttribute('aria-checked')).toBe('false');
    expect(sw('compactTools').disabled).toBe(true);
    expect(q('[data-devmcp-compact-needs-script]')).not.toBeNull();
  });

  it('is not marked risky, and says it saves tokens', () => {
    mount(status());
    expect(q('[data-devmcp-group="script"]')!.getAttribute('data-risky')).toBeNull();
    expect(q('[data-devmcp-script-hint]')!.textContent).toBe('Recommended to save tokens');
    expect(q('[data-devmcp-group="script"]')!.textContent).toMatch(/no network or disk/);
  });

  it('turning scripts on sends the whole settings with script on, and unlocks compact mode', async () => {
    mount(status());
    sw('script').click();
    await settle();
    expect(sent()).toEqual([withCode(true, false)]);
    expect(sw('script').getAttribute('aria-checked')).toBe('true');
    expect(sw('compactTools').disabled).toBe(false);
    expect(q('[data-devmcp-compact-needs-script]')).toBeNull();
  });

  it('compact mode sends the whole settings with compactTools on', async () => {
    mount(status({ settings: withCode(true, false) }));
    sw('compactTools').click();
    await settle();
    expect(sent()).toEqual([withCode(true, true)]);
    expect(sw('compactTools').getAttribute('aria-checked')).toBe('true');
  });

  it('cannot be switched on while scripts are off', async () => {
    mount(status());
    sw('compactTools').click();
    await settle();
    expect(sent()).toEqual([]);
  });

  it('turning scripts off turns compact mode off in the same write', async () => {
    mount(status({ settings: withCode(true, true) }));
    sw('script').click();
    await settle();
    expect(sent()).toEqual([withCode(false, false)]);
    expect(sw('compactTools').getAttribute('aria-checked')).toBe('false');
    expect(sw('compactTools').disabled).toBe(true);
  });

  it('shows a stale compactTools as off while scripts are off', () => {
    mount(status({ settings: withCode(false, true) }));
    expect(sw('compactTools').getAttribute('aria-checked')).toBe('false');
  });

  it('both are disabled while Developer mode is off', () => {
    mount(status({ settings: { ...withCode(true, false), enabled: false } }));
    expect(sw('script').disabled).toBe(true);
    expect(sw('compactTools').disabled).toBe(true);
  });

  // Rust resets `groups.script` and `compactTools` to false whenever a
  // `devmcp_set_settings` payload omits them, so every other control must
  // carry them through untouched.
  it('every other control keeps script and compactTools in its write', async () => {
    mount(status({ settings: withCode(true, true) }));
    const slow = () => q<HTMLInputElement>('[data-devmcp-slow-api]')!;

    q('[data-devmcp-scope="browser"]')!.click();
    await settle();
    sw('evaluate').click();
    await settle();
    slow().value = '2500';
    slow().dispatchEvent(new Event('input', { bubbles: true }));
    slow().dispatchEvent(new FocusEvent('blur'));
    await settle();
    sw('enabled').click();
    await settle();

    const writes = sent();
    expect(writes).toHaveLength(4);
    for (const w of writes) {
      expect(w.groups.script).toBe(true);
      expect(w.compactTools).toBe(true);
    }
    const base = withCode(true, true);
    expect(writes[3]).toEqual({
      ...base,
      enabled: false,
      scope: 'browser',
      groups: { ...base.groups, evaluate: true },
      slowApiMs: 2500,
    });
  });

  it('speaks Spanish', async () => {
    await (await import('../../i18n')).loadLocale('es');
    setLanguage('es');
    mount(status());
    expect(q('[data-devmcp-group="script"]')!.textContent).toContain('Scripts (modo código)');
    expect(q('[data-devmcp-script-hint]')!.textContent).toBe('Recomendado para ahorrar tokens');
    expect(q('[data-devmcp-compact]')!.textContent).toContain('Modo compacto');
  });
});

describe('test runs: the tests group and retention', () => {
  const sw = (key: string) => q<HTMLButtonElement>(`[data-devmcp-switch="${key}"]`)!;
  const keep = () => q<HTMLInputElement>('[data-devmcp-test-runs-keep]')!;
  const withTests = (script: boolean, tests?: boolean, testRunsKeep?: number): DevMcpSettings => {
    const s = settings();
    const groups = tests === undefined ? { ...s.groups, script } : { ...s.groups, script, tests };
    return testRunsKeep === undefined ? { ...s, groups } : { ...s, groups, testRunsKeep };
  };
  const type = async (value: string) => {
    keep().value = value;
    keep().dispatchEvent(new Event('input', { bubbles: true }));
    keep().dispatchEvent(new FocusEvent('blur'));
    await settle();
  };

  it('takes the range Rust clamps to, 1..=1000', () => {
    expect(parseTestRunsKeep('1')).toBe(1);
    expect(parseTestRunsKeep('1000')).toBe(1000);
    expect(parseTestRunsKeep('0')).toBeNull();
    expect(parseTestRunsKeep('1001')).toBeNull();
    expect(parseTestRunsKeep('5.5')).toBeNull();
  });

  it('is locked and reads off while scripts are off, and reads on by default with scripts on', () => {
    mount(status());
    expect(sw('tests').getAttribute('aria-checked')).toBe('false');
    expect(sw('tests').disabled).toBe(true);
    expect(q('[data-devmcp-tests-needs-script]')).not.toBeNull();
    expect(keep().disabled).toBe(true);
    dispose?.();
    mount(status({ settings: withTests(true) }));
    expect(sw('tests').getAttribute('aria-checked')).toBe('true');
    expect(sw('tests').disabled).toBe(false);
    expect(keep().value).toBe('50');
    expect(keep().disabled).toBe(false);
  });

  it('the switch sends the whole settings with tests flipped', async () => {
    mount(status({ settings: withTests(true, true, 20) }));
    sw('tests').click();
    await settle();
    expect(sent()).toEqual([withTests(true, false, 20)]);
    expect(sw('tests').getAttribute('aria-checked')).toBe('false');
    expect(keep().disabled).toBe(true);
  });

  it('a valid retention sends the whole settings with testRunsKeep; an invalid one sends nothing', async () => {
    mount(status({ settings: { ...withTests(true, true), compactTools: true, slowApiMs: 3000 } }));
    await type('2000');
    expect(sent()).toEqual([]);
    expect(q('[data-devmcp-test-runs-keep-invalid]')).not.toBeNull();
    await type('120');
    expect(sent()).toEqual([{ ...withTests(true, true, 120), compactTools: true, slowApiMs: 3000 }]);
    expect(q('[data-devmcp-test-runs-keep-invalid]')).toBeNull();
  });

  it('every other control keeps tests and testRunsKeep in its write', async () => {
    mount(status({ settings: withTests(true, false, 7) }));
    q('[data-devmcp-scope="browser"]')!.click();
    await settle();
    sw('compactTools').click();
    await settle();
    sw('script').click();
    await settle();
    const writes = sent();
    expect(writes).toHaveLength(3);
    for (const w of writes) {
      expect(w.groups.tests).toBe(false);
      expect(w.testRunsKeep).toBe(7);
    }
  });

  it('speaks Spanish', async () => {
    await (await import('../../i18n')).loadLocale('es');
    setLanguage('es');
    mount(status());
    expect(q('[data-devmcp-tests]')!.textContent).toContain('Ejecuciones de pruebas');
  });
});

describe('action cues (#112)', () => {
  const sw = () => q<HTMLButtonElement>('[data-devmcp-switch="actionCues"]')!;
  const input = () => q<HTMLInputElement>('[data-devmcp-cue-move]')!;
  const type = (value: string) => {
    input().value = value;
    input().dispatchEvent(new Event('input', { bubbles: true }));
    input().dispatchEvent(new FocusEvent('blur'));
  };

  it('renders enabled with 180 ms by default', () => {
    mount(status({ settings: settings({ actionCues: { enabled: true, moveMs: 180 } }) }));
    expect(sw().getAttribute('aria-checked')).toBe('true');
    expect(input().value).toBe('180');
  });

  it('renders the defaults for an older settings object without actionCues', () => {
    mount(status());
    expect(sw().getAttribute('aria-checked')).toBe('true');
    expect(input().value).toBe('180');
  });

  it('toggling off sends actionCues.enabled=false with the whole settings', async () => {
    mount(status());
    sw().click();
    await settle();
    expect(sent()).toEqual([{ ...settings(), actionCues: { enabled: false, moveMs: 180 } }]);
    expect(sw().getAttribute('aria-checked')).toBe('false');
    expect(q('[data-devmcp-cue-move]')).toBeNull();
  });

  it('changing the pause sends the value', async () => {
    mount(status());
    type('300');
    await settle();
    expect(sent()).toEqual([{ ...settings(), actionCues: { enabled: true, moveMs: 300 } }]);
  });

  it('clamps a pause above the maximum', async () => {
    mount(status());
    type('5000');
    await settle();
    expect(sent()).toEqual([{ ...settings(), actionCues: { enabled: true, moveMs: 1000 } }]);
  });

  it('refuses text that is not a number', async () => {
    mount(status());
    type('abc');
    await settle();
    expect(sent()).toEqual([]);
  });
});

describe('agent windows (#165)', () => {
  const sw = () => q<HTMLButtonElement>('[data-devmcp-switch="agentWindows"]')!;

  it('renders on for a settings object that does not carry it, with its explanation', () => {
    mount(status());
    expect(sw().getAttribute('aria-checked')).toBe('true');
    expect(q('[data-devmcp-agent-windows]')!.textContent).toContain("Open each agent's tabs in its own window");
    expect(q('#devmcp-agent-windows-desc')!.textContent).toContain('test in parallel');
  });

  it('renders off when Rust says so', () => {
    mount(status({ settings: settings({ agentWindows: false }) }));
    expect(sw().getAttribute('aria-checked')).toBe('false');
  });

  it('turning it off sends agentWindows=false with the whole settings', async () => {
    mount(status());
    sw().click();
    await settle();
    expect(sent()).toEqual([{ ...settings(), agentWindows: false }]);
    expect(sw().getAttribute('aria-checked')).toBe('false');
  });

  it('turning it back on sends agentWindows=true', async () => {
    mount(status({ settings: settings({ agentWindows: false }) }));
    sw().click();
    await settle();
    expect(sent()).toEqual([{ ...settings(), agentWindows: true }]);
  });
});

describe('auto-update of agent files (#167)', () => {
  const sw = () => q<HTMLButtonElement>('[data-devmcp-switch="autoUpdateAgentFiles"]')!;

  it('renders on for a settings object that does not carry it, with its explanation', () => {
    mount(status());
    expect(sw().getAttribute('aria-checked')).toBe('true');
    expect(q('[data-devmcp-auto-update-agent-files]')!.textContent).toContain('Keep the agent files Astral installed up to date');
  });

  it('turning it off sends autoUpdateAgentFiles=false with the whole settings', async () => {
    mount(status());
    sw().click();
    await settle();
    expect(sent()).toEqual([{ ...settings(), autoUpdateAgentFiles: false }]);
  });

  it('renders off when Rust says so', () => {
    mount(status({ settings: settings({ autoUpdateAgentFiles: false }) }));
    expect(sw().getAttribute('aria-checked')).toBe('false');
  });
});

describe('background service (#160)', () => {
  const sw = () => q<HTMLButtonElement>('[data-devmcp-switch="backgroundService"]')!;
  const restartBtn = () => q<HTMLButtonElement>('[data-devmcp-background-restart]')!;
  const stateText = () => q('[data-devmcp-background-state]')!.textContent ?? '';
  type Bg = import('../../lib/commands').BackgroundStatus;
  const bg = (over: Partial<Bg> = {}): Bg => ({ installed: true, state: 'idle', gaveUp: false, versionMismatch: false, ...over });

  function withBackground(first: Bg, afterRestart?: Bg) {
    const base = invoke.getMockImplementation()!;
    invoke.mockImplementation((cmd: string, args?: unknown) => {
      if (cmd === 'devmcp_background_status') return Promise.resolve(first);
      if (cmd === 'devmcp_background_restart') return Promise.resolve(afterRestart ?? bg());
      return base(cmd, args);
    });
  }

  it('renders on by default for a settings object that does not carry it, with its state', async () => {
    withBackground(bg({ state: 'running' }));
    mount(status());
    await settle();
    expect(sw().getAttribute('aria-checked')).toBe('true');
    expect(q('[data-devmcp-background-service]')!.textContent).toContain('Keep agents available in the background');
    expect(stateText()).toContain('Running');
  });

  it('turning it off sends backgroundService=false with the whole settings and asks for the status again', async () => {
    withBackground(bg());
    mount(status());
    await settle();
    sw().click();
    await settle();
    expect(sent()).toEqual([{ ...settings(), backgroundService: false }]);
    expect(calls('devmcp_background_status').length).toBeGreaterThanOrEqual(2);
    expect(stateText()).toContain('Off');
  });

  it('says it stopped after repeated crashes, with the last error, and Restart asks Rust', async () => {
    withBackground(bg({ state: 'crashed', gaveUp: true, lastError: 'panic: boom' }), bg({ state: 'idle' }));
    mount(status());
    await settle();
    expect(stateText()).toContain('Background service stopped after repeated crashes');
    expect(q('[data-devmcp-background-error]')!.textContent).toContain('panic: boom');
    expect(restartBtn().disabled).toBe(false);
    restartBtn().click();
    await settle();
    expect(calls('devmcp_background_restart')).toHaveLength(1);
    expect(stateText()).toContain('Stopped until an agent needs it');
    expect(q('[data-devmcp-background-error]')).toBeNull();
  });

  it('shows why it is not installed (a development build) and a version mismatch', async () => {
    withBackground(bg({ installed: false, state: 'off', note: 'Development build: not installed.' }));
    mount(status());
    await settle();
    expect(stateText()).toContain('Development build');
    dispose?.();
    host.innerHTML = '';
    withBackground(bg({ state: 'running', versionMismatch: true }));
    mount(status());
    await settle();
    expect(q('[data-devmcp-background-version]')).not.toBeNull();
  });

  it('is locked while Developer mode is off', async () => {
    withBackground(bg());
    mount(status({ settings: settings({ enabled: false }), listening: false }));
    await settle();
    expect(stateText()).toContain('Off');
    expect(restartBtn().disabled).toBe(true);
  });

  it('speaks Spanish', async () => {
    setLanguage('es');
    withBackground(bg({ state: 'crashed', gaveUp: true }));
    mount(status());
    await settle();
    expect(q('[data-devmcp-background-service]')!.textContent).toContain('Mantener los agentes disponibles en segundo plano');
    expect(stateText()).toContain('se detuvo tras caerse varias veces');
  });
});
