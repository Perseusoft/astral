// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * Settings → Developer → Projects (issue #32), against the in-memory backend.
 *
 * What it pins: projects list/add/remove; a project's envs, credentials and
 * field status (configured / missing) and its warnings; `{env}` fields with
 * no input (configure the ASTRAL_TEST_* variable); `{local}` fields refused
 * while git does not ignore the file; MCP-root projects not removable; the
 * help example being the docs' one; and above all that a keychain value is
 * **write-only** — it goes to `astral_secret_set` once, the
 * input is emptied right after, and the value never appears anywhere in the
 * DOM or in any answer the UI receives.
 *
 * Runs only under `apps/desktop/vitest.solid.config.ts`.
 */

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(() => Promise.reject('no tauri in this test')) }));

const { ProjectsCard, CONFIG_EXAMPLE, SCRIPT_EXAMPLE } = await import('./ProjectsCard');
const { existsSync, readFileSync } = await import('node:fs');
const { dirname, join } = await import('node:path');

/** The repo's docs/Astral_Tests.md, found upwards from the working directory (jsdom has no file URL). */
function readTestsDoc(): string {
  let dir = process.cwd();
  for (;;) {
    const candidate = join(dir, 'docs', 'Astral_Tests.md');
    if (existsSync(candidate)) return readFileSync(candidate, 'utf8');
    const up = dirname(dir);
    if (up === dir) throw new Error('docs/Astral_Tests.md not found');
    dir = up;
  }
}
const commands = await import('../../lib/commands');
const fixtures = await import('../../lib/tests-fixtures');
const { setLanguage } = await import('../../store/language');
import type { TestsBackend } from '../../lib/commands';

const SECRET = 'hunter2-Sup3r$ecret';

let dispose: (() => void) | undefined;
let host: HTMLDivElement;
let backend: ReturnType<typeof fixtures.createTestsFixtureBackend>;
let spy: ReturnType<typeof vi.fn>;
let answers: unknown[];

const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
};
const q = <T extends Element = HTMLElement>(sel: string) => host.querySelector(sel) as T | null;
const calls = (cmd: string) => spy.mock.calls.filter((c) => c[0] === cmd).map((c) => c[1] as Record<string, unknown>);
const type = (el: HTMLInputElement, value: string) => {
  el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
};

beforeEach(async () => {
  setLanguage('en');
  backend = fixtures.createTestsFixtureBackend();
  answers = [];
  spy = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
    const out = await backend.invoke(cmd, args);
    answers.push(out);
    return out;
  });
  commands.setTestsBackend({ invoke: spy as unknown as TestsBackend['invoke'] });
  host = document.createElement('div');
  document.body.appendChild(host);
  dispose = render(() => <ProjectsCard />, host);
  await settle();
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  host.remove();
  backend.dispose();
  commands.setTestsBackend(null);
  commands.setFolderPicker(null);
});

async function expandProject() {
  q<HTMLButtonElement>('[data-project-toggle]')!.click();
  await settle();
  expect(q('[data-project-config]')).not.toBeNull();
}

describe('projects', () => {
  it('adds the folder chosen in the OS picker, and nothing when it is cancelled', async () => {
    const titles: string[] = [];
    let next: string | null = null;
    commands.setFolderPicker(async (title) => {
      titles.push(title);
      return next;
    });
    const pick = q<HTMLButtonElement>('[data-projects-pick]')!;
    expect(pick.textContent).toBe('Choose folder…');
    // The picker is the primary action: it comes before the paste field.
    expect(pick.compareDocumentPosition(q('#projects-add-input')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    pick.click();
    await settle();
    expect(titles).toEqual(['Choose a project folder']);
    expect(calls('astral_projects_add')).toEqual([]);

    next = '/Users/dev/code/picked';
    pick.click();
    await settle();
    expect(calls('astral_projects_add')).toEqual([{ root: '/Users/dev/code/picked' }]);
    expect(q('[data-project-row="/Users/dev/code/picked"]')).not.toBeNull();
    expect(q('[data-projects-error]')).toBeNull();
  });

  it('says so when the folder picker cannot open', async () => {
    commands.setFolderPicker(async () => {
      throw new Error('dialog unavailable');
    });
    q<HTMLButtonElement>('[data-projects-pick]')!.click();
    await settle();
    expect(q('[data-projects-error]')?.textContent).toBe('Could not open the folder picker: dialog unavailable');
    expect(calls('astral_projects_add')).toEqual([]);
  });

  it('lists, adds and removes folders', async () => {
    expect(q(`[data-project-row="${fixtures.FIXTURE_PROJECT}"]`)).not.toBeNull();
    // An MCP client's root is listed, marked, and not removable here.
    const mcp = q(`[data-project-row="${fixtures.FIXTURE_MCP_PROJECT}"]`)!;
    expect(mcp.querySelector('[data-project-origin="mcp"]')).not.toBeNull();
    expect(mcp.querySelector('[data-project-remove]')).toBeNull();
    const input = q<HTMLInputElement>('#projects-add-input')!;
    type(input, '/Users/dev/code/shop');
    await settle();
    q<HTMLFormElement>('[data-projects-add]')!.requestSubmit();
    await settle();
    expect(calls('astral_projects_add')).toEqual([{ root: '/Users/dev/code/shop' }]);
    expect(q('[data-project-row="/Users/dev/code/shop"] [data-project-no-config]')).not.toBeNull();
    expect(input.value).toBe('');

    type(input, 'relative/path');
    await settle();
    q<HTMLFormElement>('[data-projects-add]')!.requestSubmit();
    await settle();
    expect(q('[data-projects-error]')?.textContent).toContain('absolute path');
    expect(q('[data-projects-error]')?.textContent).toContain('"relative/path"');

    q<HTMLButtonElement>('[data-project-row="/Users/dev/code/shop"] [data-project-remove]')!.click();
    await settle();
    expect(calls('astral_projects_remove')).toEqual([{ root: '/Users/dev/code/shop' }]);
    expect(q('[data-project-row="/Users/dev/code/shop"]')).toBeNull();
  });

  it('shows envs, credentials with their status, and warnings', async () => {
    await expandProject();
    expect(q('[data-project-env="local"]')?.textContent).toContain('http://localhost:3000');
    expect(q('[data-project-env="staging"]')).not.toBeNull();
    expect(q('[data-credential-field="devlab.demo.password"] [data-field-status]')?.getAttribute('data-field-status')).toBe('missing');
    expect(q('[data-credential-field="devlab.demo.otpSecret"] [data-field-status]')?.getAttribute('data-field-status')).toBe('set');
    expect(q('[data-credential-ready]')?.getAttribute('data-credential-ready')).toBe('incomplete');
    // Keychain fields take a value here.
    expect(q('[data-credential-field="devlab.demo.password"] [data-secret-input]')).not.toBeNull();
    // Env fields never do: configure the ASTRAL_TEST_* variable instead.
    expect(q('[data-credential-field="devlab.demo.otpSecret"] [data-secret-input]')).toBeNull();
    expect(q('[data-credential-field="devlab.demo.otpSecret"] [data-field-env-hint]')?.textContent).toContain('ASTRAL_TEST_DEVLAB_OTP');
    // Local fields only while git ignores secrets.local.json (it does not here).
    expect(q('[data-credential-field="devlab.demo.pin"] [data-secret-input]')).toBeNull();
    expect(q('[data-credential-field="devlab.demo.pin"] [data-field-local-hint]')?.textContent).toContain('.gitignore');
    expect(q('[data-project-warnings]')?.textContent).toContain('secrets.local.json');
  });

  it('the help example is the one in docs/Astral_Tests.md', () => {
    const docs = readTestsDoc();
    expect(docs).toContain(CONFIG_EXAMPLE);
    expect(SCRIPT_EXAMPLE).toContain("astral.fill({locator, credential: 'devlab.demo', field: 'password'})");
    const cfg = JSON.parse(CONFIG_EXAMPLE) as { credentials: Record<string, { fields?: Record<string, unknown> }> };
    for (const ref of Object.values(cfg.credentials).flatMap((c) => Object.values(c.fields ?? {}))) {
      if (typeof ref === 'object' && ref && 'env' in ref) expect(String((ref as { env: string }).env)).toMatch(/^ASTRAL_TEST_/);
    }
  });

  it('the help example carries no secret values, only references', () => {
    const cfg = JSON.parse(CONFIG_EXAMPLE) as { credentials: Record<string, Record<string, unknown>> };
    for (const cred of Object.values(cfg.credentials)) {
      for (const [field, value] of Object.entries(cred)) {
        if (field === 'username') continue;
        expect(typeof value, field).toBe('object');
      }
    }
  });
});

describe('a keychain field is write-only', () => {
  it('saves once, empties the input, and never shows the value', async () => {
    await expandProject();
    const input = q<HTMLInputElement>('[data-secret-input]')!;
    expect(input.type).toBe('password');
    expect(input.value).toBe('');
    expect(input.getAttribute('autocomplete')).toBe('new-password');
    expect(q<HTMLButtonElement>('[data-secret-save]')?.disabled).toBe(true);

    type(input, SECRET);
    await settle();
    expect(q<HTMLButtonElement>('[data-secret-save]')?.disabled).toBe(false);
    q<HTMLFormElement>('[data-secret-field="devlab.demo.password"]')!.requestSubmit();
    await settle();

    expect(calls('astral_secret_set')).toEqual([
      { projectRoot: fixtures.FIXTURE_PROJECT, credential: 'devlab.demo', field: 'password', value: SECRET },
    ]);
    expect(backend.secretWrites).toHaveLength(1);

    const after = q<HTMLInputElement>('[data-credential-field="devlab.demo.password"] [data-secret-input]')!;
    expect(after.value).toBe('');
    expect(q('[data-credential-field="devlab.demo.password"] [data-field-status]')?.getAttribute('data-field-status')).toBe('set');
    expect(q('[data-secret-note]')?.textContent).toBe('Saved to the keychain.');

    // Nowhere: not in the markup, not in any attribute, not in any answer.
    expect(host.innerHTML).not.toContain(SECRET);
    expect(document.body.innerHTML).not.toContain(SECRET);
    for (const el of host.querySelectorAll('input')) expect((el as HTMLInputElement).value).not.toContain(SECRET);
    expect(JSON.stringify(answers)).not.toContain(SECRET);
    // Exactly one command carried it.
    const carriers = spy.mock.calls.filter((c) => JSON.stringify(c[1] ?? {}).includes(SECRET));
    expect(carriers.map((c) => c[0])).toEqual(['astral_secret_set']);
  });

  it('a failed save says so and does not leak the value into the message', async () => {
    await expandProject();
    spy.mockImplementationOnce(() => Promise.reject(new Error('keychain locked')));
    const input = q<HTMLInputElement>('[data-secret-input]')!;
    type(input, SECRET);
    await settle();
    q<HTMLFormElement>('[data-secret-field="devlab.demo.password"]')!.requestSubmit();
    await settle();
    expect(q('[data-secret-note="error"]')?.textContent).toContain('keychain locked');
    expect(host.innerHTML).not.toContain(SECRET);
    expect(q('[data-credential-field="devlab.demo.password"] [data-field-status]')?.getAttribute('data-field-status')).toBe('missing');
  });

  it('a set field can be removed from the keychain', async () => {
    await expandProject();
    type(q<HTMLInputElement>('[data-secret-input]')!, SECRET);
    await settle();
    q<HTMLFormElement>('[data-secret-field="devlab.demo.password"]')!.requestSubmit();
    await settle();
    q<HTMLButtonElement>('[data-secret-clear]')!.click();
    await settle();
    expect(calls('astral_secret_clear')).toEqual([{ projectRoot: fixtures.FIXTURE_PROJECT, credential: 'devlab.demo', field: 'password' }]);
    expect(q('[data-credential-field="devlab.demo.password"] [data-field-status]')?.getAttribute('data-field-status')).toBe('missing');
  });
});
