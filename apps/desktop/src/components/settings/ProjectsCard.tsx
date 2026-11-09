/**
 * Settings → Developer → Projects (issue #32): the folders whose
 * `.astral/config.json` saved tests read, and per project its environments,
 * credentials and their status.
 *
 * ## Secrets are write-only
 *
 * A `{keychain}` field gets a password input and "Save to keychain"; a
 * `{local}` one, "Save to secrets.local.json" (only while git ignores that
 * file — Rust refuses otherwise). The value goes to Rust once
 * (`astral_secret_set`), the input is emptied the moment that succeeds, and
 * nothing ever reads a value back — the config only says `set: true/false`.
 * There is no "show" toggle on purpose. An `{env}` field has no input at all:
 * its value comes from an `ASTRAL_TEST_*` variable set before Astral starts.
 *
 * ## Picking a folder
 *
 * The primary action is "Choose folder…", the OS folder picker
 * (`tauri-plugin-dialog`; the capability grants `dialog:allow-open` and
 * nothing else). Pasting a path is the secondary option. Either way the path
 * goes to `astral_projects_add` and Rust validates it: it trims, strips one
 * layer of quotes/backticks, accepts `file://` URLs, `~` and shell-escaped
 * spaces, then canonicalizes and requires an existing folder that is not the
 * file-system root — and a refusal quotes what it received. (Dropping a folder
 * on the input is not wired: `dragDropEnabled` is off for the main window, so
 * Tauri reports no dropped paths.) Projects an MCP client exposes as roots
 * (`origin: 'mcp'`) are listed too, but only folders added here can be
 * removed here.
 */

import { type Component, For, Index, Match, Show, Switch, createSignal, onMount } from 'solid-js';

import { t } from '../../i18n';
import {
  astralConfigGet,
  astralProjectsAdd,
  astralProjectsList,
  astralProjectsRemove,
  pickFolder,
  astralSecretClear,
  astralSecretSet,
  type AstralCredentialField,
  type AstralProject,
  type AstralProjectConfig,
  type CredentialSource,
} from '../../lib/commands';

const CARD = {
  background: 'var(--surface-1)',
  border: '1px solid var(--border-subtle)',
  'border-radius': '12px',
  padding: '14px 16px',
} as const;

const TITLE = { 'font-size': 'var(--font-small)', 'font-weight': 'var(--font-weight-bold)', color: 'var(--text-primary)' } as const;
const SUBTITLE = { 'font-size': 'var(--font-caption)', 'font-weight': 'var(--font-weight-bold)', color: 'var(--text-secondary)', margin: '0' } as const;
const HINT = { 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'line-height': '1.5' } as const;

const BTN = {
  padding: '5px 10px',
  'border-radius': '7px',
  border: '1px solid var(--border-default)',
  background: 'transparent',
  color: 'var(--text-secondary)',
  cursor: 'pointer',
  'font-size': 'var(--font-caption)',
  'font-weight': 'var(--font-weight-semibold)',
  'font-family': 'inherit',
  'white-space': 'nowrap',
} as const;

const INPUT = {
  flex: '1',
  'min-width': '0',
  padding: '6px 10px',
  'border-radius': '8px',
  border: '1px solid var(--border-default)',
  background: 'var(--surface-2)',
  color: 'var(--text-primary)',
  'font-size': 'var(--font-small)',
  'font-family': 'inherit',
} as const;

const OK = 'var(--green)';
const MISSING = 'var(--amber)';

/**
 * The help's example: the one in `docs/Astral_Tests.md`. No secret appears in
 * it — only SecretRefs (`keychain`, `env` with an `ASTRAL_TEST_*` name, `local`).
 */
export const CONFIG_EXAMPLE = `{
  "project": "devlab",
  "envs": {
    "local":   { "baseUrl": "http://127.0.0.1:4555" },
    "staging": { "baseUrl": "https://staging.devlab.test" },
    "prod":    { "baseUrl": "https://devlab.test", "protected": true }
  },
  "defaultEnv": "local",
  "collections": {
    "smoke": { "name": "Smoke", "tests": ["login-demo", "home-loads"] }
  },
  "credentials": {
    "devlab.demo": {
      "username": "demo@devlab.test",
      "password": { "local": "devlab.demo.password" },
      "otpSecret": { "keychain": "devlab.demo.otp" },
      "fields": { "company": "ACME", "pin": { "env": "ASTRAL_TEST_DEVLAB_PIN" } }
    }
  }
}`;

/** How a script uses a credential, as in the docs. */
export const SCRIPT_EXAMPLE = "await astral.fill({locator, credential: 'devlab.demo', field: 'password'});";

/** Whether a field takes a value here: keychain always, local only while git ignores the file. */
export function writableSource(source: CredentialSource, localIgnored: boolean): 'keychain' | 'local' | null {
  if (source === 'keychain') return 'keychain';
  if (source === 'local' && localIgnored) return 'local';
  return null;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * One keychain field: a password input that is emptied as soon as the value
 * is saved. Never prefilled, never echoed.
 */
export const SecretField: Component<{
  projectRoot: string;
  credential: string;
  field: AstralCredentialField;
  /** Where the value goes, for the labels. Rust decides from the config either way. */
  target: 'keychain' | 'local';
  onChanged: () => void;
}> = (props) => {
  const [value, setValue] = createSignal('');
  const [saving, setSaving] = createSignal(false);
  const [note, setNote] = createSignal<{ text: string; tone: 'ok' | 'error' } | null>(null);
  let inputRef: HTMLInputElement | undefined;
  const inputId = () => `secret-${props.projectRoot}-${props.credential}-${props.field.field}`.replace(/[^A-Za-z0-9_-]/g, '_');

  const clearInput = () => {
    setValue('');
    if (inputRef) inputRef.value = '';
  };

  async function save(e?: Event) {
    e?.preventDefault();
    const v = value();
    if (!v || saving()) return;
    setSaving(true);
    setNote(null);
    try {
      await astralSecretSet(props.projectRoot, props.credential, props.field.field, v);
      clearInput();
      setNote({ text: t(`projects.secret_saved.${props.target}`), tone: 'ok' });
      props.onChanged();
    } catch (error) {
      setNote({ text: t(`projects.secret_failed.${props.target}`, { error: message(error) }), tone: 'error' });
    } finally {
      setSaving(false);
    }
  }

  async function clear() {
    setNote(null);
    try {
      await astralSecretClear(props.projectRoot, props.credential, props.field.field);
      setNote({ text: t(`projects.secret_cleared.${props.target}`), tone: 'ok' });
      props.onChanged();
    } catch (error) {
      setNote({ text: t(`projects.secret_failed.${props.target}`, { error: message(error) }), tone: 'error' });
    }
  }

  return (
    <form data-secret-field={`${props.credential}.${props.field.field}`} onSubmit={save} style={{ display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
      <label for={inputId()} style={{ ...HINT, color: 'var(--text-secondary)' }}>
        {t('projects.secret_label', { field: `${props.credential}.${props.field.field}` })}
      </label>
      <div style={{ display: 'flex', gap: '6px' }}>
        <input
          ref={inputRef}
          id={inputId()}
          type="password"
          autocomplete="new-password"
          spellcheck={false}
          data-secret-input
          placeholder={props.field.set ? t('projects.secret_placeholder_replace') : t('projects.secret_placeholder')}
          onInput={(e) => setValue(e.currentTarget.value)}
          style={INPUT}
        />
        <button type="submit" data-secret-save disabled={!value() || saving()} style={{ ...BTN, opacity: !value() || saving() ? '0.5' : '1', cursor: !value() || saving() ? 'not-allowed' : 'pointer' }}>
          {t(`projects.secret_save.${props.target}`)}
        </button>
        <Show when={props.field.set}>
          <button type="button" data-secret-clear style={BTN} aria-label={t(`projects.secret_clear_named.${props.target}`, { field: `${props.credential}.${props.field.field}` })} onClick={() => void clear()}>
            {t('projects.secret_clear')}
          </button>
        </Show>
      </div>
      <span role="status" aria-live="polite" data-secret-note={note()?.tone} style={{ 'font-size': '10.5px', color: note()?.tone === 'error' ? 'var(--red)' : 'var(--green)', 'min-height': '1em' }}>
        {note()?.text ?? ''}
      </span>
    </form>
  );
};

const FieldStatus: Component<{ field: AstralCredentialField }> = (props) => (
  <span
    data-field-status={props.field.set === true ? 'set' : 'missing'}
    style={{ 'font-size': '10px', 'font-weight': '700', color: props.field.set === true ? OK : MISSING, 'white-space': 'nowrap' }}
  >
    {props.field.set === true ? t('projects.field_set') : t('projects.field_missing')}
  </span>
);

/** What to do with a field that takes no value here. */
const FieldHint: Component<{ field: AstralCredentialField; localIgnored: boolean }> = (props) => (
  <Switch>
    <Match when={props.field.source === 'env'}>
      <div data-field-env-hint style={HINT}>
        {t('projects.env_hint', { name: props.field.reference ?? 'ASTRAL_TEST_*' })}
      </div>
    </Match>
    <Match when={props.field.source === 'local' && !props.localIgnored}>
      <div data-field-local-hint style={{ ...HINT, color: MISSING }}>{t('projects.local_not_ignored')}</div>
    </Match>
  </Switch>
);

const ProjectConfigView: Component<{ root: string; config: AstralProjectConfig; reload: () => void }> = (props) => (
  <div data-project-config={props.root} style={{ display: 'flex', 'flex-direction': 'column', gap: '12px', 'padding-top': '8px' }}>
    <Show when={props.config.warnings.length > 0}>
      <div role="note" aria-label={t('projects.warnings')} data-project-warnings style={{ padding: '8px 10px', 'border-radius': '8px', border: '1px solid var(--amber)', color: 'var(--amber)', 'font-size': 'var(--font-caption)' }}>
        <ul style={{ margin: '0', 'padding-left': '16px', display: 'flex', 'flex-direction': 'column', gap: '2px' }}>
          <For each={props.config.warnings}>{(w) => <li>{w}</li>}</For>
        </ul>
      </div>
    </Show>

    <section aria-label={t('projects.envs')} style={{ display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
      <h4 style={SUBTITLE}>{t('projects.envs')}</h4>
      <Show when={props.config.envs.length > 0} fallback={<div style={HINT}>{t('projects.no_envs')}</div>}>
        <ul style={{ 'list-style': 'none', margin: '0', padding: '0', display: 'flex', 'flex-direction': 'column', gap: '2px' }}>
          <For each={props.config.envs}>
            {(env) => (
              <li data-project-env={env.name} style={{ display: 'flex', gap: '8px', 'align-items': 'baseline', 'font-size': 'var(--font-caption)' }}>
                <span style={{ color: 'var(--text-primary)', 'font-weight': '600' }}>{env.name}</span>
                <Show when={env.name === props.config.defaultEnv}>
                  <span style={{ 'font-size': '9.5px', color: 'var(--accent-text)' }}>{t('projects.default')}</span>
                </Show>
                <span class="mono" style={{ color: 'var(--text-muted)', 'overflow-wrap': 'anywhere' }}>{env.baseUrl}</span>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </section>

    <section aria-label={t('projects.credentials')} style={{ display: 'flex', 'flex-direction': 'column', gap: '8px' }}>
      <h4 style={SUBTITLE}>{t('projects.credentials')}</h4>
      <Show when={props.config.credentials.length > 0} fallback={<div style={HINT}>{t('projects.no_credentials')}</div>}>
        {/* `Index`, not `For`: a reload after a save hands back new objects,
            and `For` would rebuild the field and drop its "Saved" note. */}
        <Index each={props.config.credentials}>
          {(cred) => (
            <div data-project-credential={cred().name} style={{ border: '1px solid var(--border-subtle)', 'border-radius': '8px', padding: '8px 10px', display: 'flex', 'flex-direction': 'column', gap: '6px' }}>
              <div style={{ display: 'flex', gap: '8px', 'align-items': 'baseline', 'flex-wrap': 'wrap' }}>
                <span class="mono" style={{ 'font-size': 'var(--font-small)', color: 'var(--text-primary)', 'font-weight': '600' }}>{cred().name}</span>
                <Show when={cred().username}>
                  {(u) => <span style={HINT}>{t('projects.username', { user: u() })}</span>}
                </Show>
                <span style={{ flex: '1' }} />
                <span data-credential-ready={cred().ready ? 'ready' : 'incomplete'} style={{ 'font-size': '10px', 'font-weight': '700', color: cred().ready ? OK : MISSING }}>
                  {cred().ready ? t('projects.credential_ready') : t('projects.credential_incomplete')}
                </span>
              </div>
              <ul style={{ 'list-style': 'none', margin: '0', padding: '0', display: 'flex', 'flex-direction': 'column', gap: '6px' }}>
                <Index each={cred().fields}>
                  {(f) => (
                    <li data-credential-field={`${cred().name}.${f().field}`} style={{ display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
                      <div style={{ display: 'flex', gap: '8px', 'align-items': 'baseline' }}>
                        <span class="mono" style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-secondary)' }}>{f().field}</span>
                        <span style={{ 'font-size': '10px', color: 'var(--text-ghost)' }}>
                          {t(`projects.source.${f().source}`)}
                          <Show when={f().reference}>{(ref) => <> · <span class="mono" data-field-reference>{ref()}</span></>}</Show>
                        </span>
                        <span style={{ flex: '1' }} />
                        <FieldStatus field={f()} />
                      </div>
                      <Show
                        when={writableSource(f().source, props.config.secretsLocal.ignored)}
                        fallback={<FieldHint field={f()} localIgnored={props.config.secretsLocal.ignored} />}
                      >
                        {(target) => <SecretField projectRoot={props.root} credential={cred().name} field={f()} target={target()} onChanged={props.reload} />}
                      </Show>
                    </li>
                  )}
                </Index>
              </ul>
            </div>
          )}
        </Index>
      </Show>
    </section>
  </div>
);

const ProjectRow: Component<{ project: AstralProject; onRemoved: () => void }> = (props) => {
  const [open, setOpen] = createSignal(false);
  const [config, setConfig] = createSignal<AstralProjectConfig | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const bodyId = () => `project-body-${props.project.root.replace(/[^A-Za-z0-9_-]/g, '_')}`;

  async function load() {
    try {
      setConfig(await astralConfigGet(props.project.root));
      setError(null);
    } catch (e) {
      setError(message(e));
    }
  }

  async function remove() {
    try {
      await astralProjectsRemove(props.project.root);
      props.onRemoved();
    } catch (e) {
      setError(message(e));
    }
  }

  return (
    <li data-project-row={props.project.root} style={{ 'border-top': '1px solid var(--border-subtle)', padding: '8px 0' }}>
      <div style={{ display: 'flex', 'align-items': 'center', gap: '8px' }}>
        <button
          type="button"
          data-project-toggle
          aria-expanded={open()}
          aria-controls={bodyId()}
          onClick={() => {
            const next = !open();
            setOpen(next);
            if (next) void load();
          }}
          style={{ ...BTN, border: 'none', padding: '2px 0', flex: '1', 'min-width': '0', 'text-align': 'left', display: 'flex', 'align-items': 'center', gap: '8px', color: 'var(--text-primary)' }}
        >
          <span aria-hidden="true" style={{ display: 'inline-block', transition: 'transform 150ms', transform: open() ? 'rotate(90deg)' : 'none' }}>›</span>
          <span style={{ 'min-width': '0' }}>
            <span style={{ display: 'block', 'font-size': 'var(--font-small)' }}>{props.project.name}</span>
            <span class="mono" style={{ display: 'block', 'font-size': '10.5px', color: 'var(--text-muted)', 'font-weight': '400', 'overflow-wrap': 'anywhere' }}>{props.project.root}</span>
          </span>
        </button>
        <Show when={props.project.origin === 'mcp'}>
          <span data-project-origin="mcp" title={t('projects.origin_mcp_hint')} style={{ 'font-size': '10px', color: 'var(--text-ghost)', 'white-space': 'nowrap' }}>{t('projects.origin_mcp')}</span>
        </Show>
        <Show when={!props.project.hasConfig}>
          <span data-project-no-config style={{ 'font-size': '10px', color: MISSING }}>{t('projects.no_config')}</span>
        </Show>
        <Show when={props.project.hasConfig && props.project.warnings.length > 0}>
          <span data-project-warning-count style={{ 'font-size': '10px', color: MISSING, 'white-space': 'nowrap' }}>{t('projects.warning_count', { n: String(props.project.warnings.length) })}</span>
        </Show>
        <Show when={props.project.origin !== 'mcp'}>
          <button type="button" data-project-remove style={BTN} aria-label={t('projects.remove_named', { name: props.project.name })} onClick={() => void remove()}>
            {t('projects.remove')}
          </button>
        </Show>
      </div>
      <Show when={props.project.error}>
        {(err) => <div role="alert" data-project-config-error style={{ 'font-size': 'var(--font-caption)', color: 'var(--red)', 'margin-top': '4px', 'overflow-wrap': 'anywhere' }}>{err()}</div>}
      </Show>
      <Show when={error()}>
        {(err) => <div role="alert" style={{ 'font-size': 'var(--font-caption)', color: 'var(--red)', 'margin-top': '4px' }}>{err()}</div>}
      </Show>
      <div id={bodyId()} hidden={!open()}>
        <Show when={open()}>
          <Show when={config()} fallback={<div style={{ ...HINT, 'padding-top': '6px' }}>{t('common.loading')}</div>}>
            {(cfg) => <ProjectConfigView root={props.project.root} config={cfg()} reload={() => void load()} />}
          </Show>
        </Show>
      </div>
    </li>
  );
};

export const ProjectsCard: Component = () => {
  const [projects, setProjects] = createSignal<AstralProject[] | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const [draft, setDraft] = createSignal('');
  const [adding, setAdding] = createSignal(false);

  async function refresh() {
    try {
      setProjects(await astralProjectsList());
      setError(null);
    } catch (e) {
      setError(message(e));
      setProjects((p) => p ?? []);
    }
  }

  /** Add `root` (validated in Rust); `true` when it was added. */
  async function addRoot(root: string): Promise<boolean> {
    setAdding(true);
    try {
      await astralProjectsAdd(root);
      await refresh();
      return true;
    } catch (err) {
      setError(t('projects.add_failed', { error: message(err) }));
      return false;
    } finally {
      setAdding(false);
    }
  }

  async function add(e: Event) {
    e.preventDefault();
    const root = draft().trim();
    if (!root || adding()) return;
    if (await addRoot(root)) setDraft('');
  }

  async function choose() {
    if (adding()) return;
    let picked: string | null;
    try {
      picked = await pickFolder(t('projects.pick_title'));
    } catch (err) {
      setError(t('projects.pick_failed', { error: message(err) }));
      return;
    }
    if (picked) await addRoot(picked);
  }

  onMount(() => void refresh());

  return (
    <section data-projects-card aria-labelledby="projects-title" style={{ ...CARD, display: 'flex', 'flex-direction': 'column', gap: '10px' }}>
      <div>
        <h3 id="projects-title" style={{ ...TITLE, margin: '0 0 2px' }}>{t('projects.title')}</h3>
        <div style={HINT}>{t('projects.desc')}</div>
      </div>

      <Show when={error()}>
        {(err) => <div role="alert" data-projects-error style={{ 'font-size': 'var(--font-caption)', color: 'var(--red)' }}>{err()}</div>}
      </Show>

      <Show when={projects()} fallback={<div style={HINT}>{t('common.loading')}</div>}>
        {(list) => (
          <Show when={list().length > 0} fallback={<div data-projects-empty style={HINT}>{t('projects.empty')}</div>}>
            <ul style={{ 'list-style': 'none', margin: '0', padding: '0' }}>
              <For each={list()}>{(p) => <ProjectRow project={p} onRemoved={() => void refresh()} />}</For>
            </ul>
          </Show>
        )}
      </Show>

      <div style={{ display: 'flex', 'align-items': 'center', gap: '8px', 'flex-wrap': 'wrap' }}>
        <button
          type="button"
          data-projects-pick
          onClick={() => void choose()}
          disabled={adding()}
          style={{ ...BTN, color: 'var(--text-primary)', background: 'var(--surface-2)', opacity: adding() ? '0.5' : '1' }}
        >
          {t('projects.pick')}
        </button>
        <span style={HINT}>{t('projects.pick_hint')}</span>
      </div>

      <form data-projects-add onSubmit={add} style={{ display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
        <label for="projects-add-input" style={{ ...HINT, color: 'var(--text-secondary)' }}>{t('projects.add_label')}</label>
        <div style={{ display: 'flex', gap: '6px' }}>
          <input
            id="projects-add-input"
            type="text"
            spellcheck={false}
            autocomplete="off"
            placeholder={t('projects.add_placeholder')}
            value={draft()}
            onInput={(e) => setDraft(e.currentTarget.value)}
            class="mono"
            style={INPUT}
          />
          <button type="submit" data-projects-add-btn disabled={!draft().trim() || adding()} style={{ ...BTN, opacity: !draft().trim() || adding() ? '0.5' : '1' }}>
            {t('projects.add')}
          </button>
        </div>
      </form>

      <details data-projects-help>
        <summary style={{ ...SUBTITLE, cursor: 'pointer' }}>{t('projects.help_title')}</summary>
        <div style={{ display: 'flex', 'flex-direction': 'column', gap: '6px', 'margin-top': '6px' }}>
          <p style={{ ...HINT, margin: '0' }}>{t('projects.help_intro')}</p>
          <pre class="mono" data-projects-example style={{ margin: '0', padding: '8px 10px', background: 'var(--surface-2)', 'border-radius': '8px', 'font-size': '10.5px', color: 'var(--text-secondary)', overflow: 'auto' }}>
            {CONFIG_EXAMPLE}
          </pre>
          <p style={{ ...HINT, margin: '0' }}>{t('projects.help_sources')}</p>
          <ul data-projects-sources style={{ ...HINT, margin: '0', 'padding-left': '16px', display: 'flex', 'flex-direction': 'column', gap: '2px' }}>
            <li><code class="mono">{'{ "keychain": "<id>" }'}</code> — {t('projects.help_source.keychain')}</li>
            <li><code class="mono">{'{ "env": "ASTRAL_TEST_<NAME>" }'}</code> — {t('projects.help_source.env')}</li>
            <li><code class="mono">{'{ "local": "<key>" }'}</code> — {t('projects.help_source.local')}</li>
          </ul>
          <p style={{ ...HINT, margin: '0' }}>{t('projects.help_script')}</p>
          <pre class="mono" data-projects-script-example style={{ margin: '0', padding: '8px 10px', background: 'var(--surface-2)', 'border-radius': '8px', 'font-size': '10.5px', color: 'var(--text-secondary)', overflow: 'auto' }}>
            {SCRIPT_EXAMPLE}
          </pre>
          <p style={{ ...HINT, margin: '0' }}>{t('projects.help_script_fields')}</p>
        </div>
      </details>
    </section>
  );
};

export default ProjectsCard;
