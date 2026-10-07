import { type Component, For, Show, createSignal, createEffect } from 'solid-js';
import { Button } from '@astral/astral-ui';
import { byokLlmComplete, byokLlmHasKey, secretDelete, secretSet } from '../../lib/commands';
import type { ByokProvider } from '../../lib/commands';
import OpenRouterModelPicker from './OpenRouterModelPicker';
import { isProviderEnabled, setProviderEnabled } from '../../store/provider-toggles';
import { t } from '../../i18n';

// ---------------------------------------------------------------------------
// Provider metadata
// ---------------------------------------------------------------------------

interface ProviderMeta {
  id: ByokProvider;
  /** Brand name — never translated. */
  name: string;
  /** i18n key for the one-line description. */
  descKey: string;
  /**
   * The model the "Test" button pings — and nothing else.
   *
   * Not the model any chat turn uses. That is the user's pick from the model
   * picker, or the mind's own default. Worth stating because OpenRouter's
   * entry here is `meta-llama/llama-3.3-70b-instruct`, which is also what the
   * Astral gateway's own OpenRouter provider is configured with, so a status
   * line reading that model looks like it came from this table and did not.
   */
  defaultModel: string;
  docsUrl: string;
}

const PROVIDERS: ProviderMeta[] = [
  { id: 'groq',       name: 'Groq',       descKey: 'byok.provider.groq.desc',       defaultModel: 'llama-3.3-70b-versatile',           docsUrl: 'https://console.groq.com/keys' },
  { id: 'cerebras',   name: 'Cerebras',   descKey: 'byok.provider.cerebras.desc',   defaultModel: 'llama3.1-8b',                       docsUrl: 'https://cloud.cerebras.ai' },
  { id: 'gemini',     name: 'Gemini',     descKey: 'byok.provider.gemini.desc',     defaultModel: 'gemini-2.5-flash',                  docsUrl: 'https://aistudio.google.com/app/apikey' },
  { id: 'openai',     name: 'OpenAI',     descKey: 'byok.provider.openai.desc',     defaultModel: 'gpt-4o-mini',                       docsUrl: 'https://platform.openai.com/api-keys' },
  { id: 'mistral',    name: 'Mistral',    descKey: 'byok.provider.mistral.desc',    defaultModel: 'mistral-small-latest',              docsUrl: 'https://console.mistral.ai/api-keys' },
  { id: 'deepseek',   name: 'DeepSeek',   descKey: 'byok.provider.deepseek.desc',   defaultModel: 'deepseek-chat',                     docsUrl: 'https://platform.deepseek.com' },
  { id: 'xai',        name: 'xAI',        descKey: 'byok.provider.xai.desc',        defaultModel: 'grok-2-latest',                     docsUrl: 'https://console.x.ai' },
  { id: 'openrouter', name: 'OpenRouter', descKey: 'byok.provider.openrouter.desc', defaultModel: 'meta-llama/llama-3.3-70b-instruct', docsUrl: 'https://openrouter.ai/keys' },
  { id: 'anthropic',  name: 'Anthropic',  descKey: 'byok.provider.anthropic.desc',  defaultModel: 'claude-haiku-4-5',                  docsUrl: 'https://console.anthropic.com/api-keys' },
  { id: 'nvidia',     name: 'NVIDIA NIM', descKey: 'byok.provider.nvidia.desc',     defaultModel: 'meta/llama-3.3-70b-instruct',       docsUrl: 'https://build.nvidia.com/nim' },
];

// ---------------------------------------------------------------------------
// Type guard for OpenAI-compatible response
// ---------------------------------------------------------------------------

interface LlmChoice {
  message?: { content?: string };
}

interface LlmResponse {
  choices?: LlmChoice[];
}

function isLlmResponse(v: unknown): v is LlmResponse {
  return typeof v === 'object' && v !== null && 'choices' in v;
}

// ---------------------------------------------------------------------------
// Per-provider card state
// ---------------------------------------------------------------------------

type TestStatus = 'idle' | 'pending' | 'ok' | 'error';

interface CardState {
  configured: boolean;
  keyInput: string;
  testStatus: TestStatus;
  testError: string;
  saving: boolean;
  deleting: boolean;
}

// ---------------------------------------------------------------------------
// Single provider card
// ---------------------------------------------------------------------------

const ProviderCard: Component<{ meta: ProviderMeta; onReload: () => void }> = (props) => {
  const [state, setState] = createSignal<CardState>({
    configured: false,
    keyInput: '',
    testStatus: 'idle',
    testError: '',
    saving: false,
    deleting: false,
  });
  const [keyVisible, setKeyVisible] = createSignal(false);

  // Re-check whenever the selected provider changes (this card is reused
  // across providers, not remounted, since only one is shown at a time).
  createEffect(() => {
    const id = props.meta.id;
    setState({ configured: false, keyInput: '', testStatus: 'idle', testError: '', saving: false, deleting: false });
    byokLlmHasKey(id).then((configured) => setState(s => ({ ...s, configured })));
  });

  const update = (patch: Partial<CardState>) => setState(s => ({ ...s, ...patch }));

  async function handleSave() {
    const key = state().keyInput.trim();
    if (!key) return;
    update({ saving: true });
    try {
      await secretSet('byok', props.meta.id, key);
      update({ configured: true, keyInput: '', saving: false });
      props.onReload();
    } catch (err) {
      update({ saving: false });
      console.error('[byok] save failed', err);
    }
  }

  async function handleDelete() {
    update({ deleting: true });
    try {
      await secretDelete('byok', props.meta.id);
      update({ configured: false, deleting: false, testStatus: 'idle', testError: '' });
      props.onReload();
    } catch (err) {
      update({ deleting: false });
      console.error('[byok] delete failed', err);
    }
  }

  async function handleTest() {
    update({ testStatus: 'pending', testError: '' });
    try {
      const raw = await byokLlmComplete(props.meta.id, {
        model: props.meta.defaultModel,
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 5,
      });
      if (!isLlmResponse(raw)) {
        update({ testStatus: 'error', testError: t('byok.test.bad_shape') });
        return;
      }
      const content = raw.choices?.[0]?.message?.content;
      if (content !== undefined) {
        update({ testStatus: 'ok' });
      } else {
        update({ testStatus: 'error', testError: t('byok.test.no_choices') });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      update({ testStatus: 'error', testError: msg });
    }
  }

  const cardBorder = () =>
    state().configured
      ? '1px solid rgba(0, 201, 219, 0.2)'
      : '1px solid var(--border-subtle)';

  return (
    <div style={{
      background: 'var(--surface-1)',
      border: cardBorder(),
      'border-radius': '12px',
      padding: '14px 16px',
      display: 'flex',
      'flex-direction': 'column',
      gap: '10px',
      transition: 'border-color 200ms ease',
    }}>
      {/* Header row */}
      <div style={{ display: 'flex', 'align-items': 'flex-start', 'justify-content': 'space-between', gap: '8px' }}>
        <div>
          <div style={{ display: 'flex', 'align-items': 'center', gap: '8px' }}>
            <span style={{ 'font-size': 'var(--font-small)', 'font-weight': 'var(--font-weight-bold)', color: 'var(--text-primary)' }}>
              {props.meta.name}
            </span>
            <Show when={state().configured}>
              <span style={{
                'font-size': '9px', 'font-weight': '700', 'letter-spacing': '0.04em',
                'text-transform': 'uppercase', padding: '2px 6px', 'border-radius': '4px',
                background: 'rgba(0,201,219,0.12)', color: '#00C9DB',
                border: '1px solid rgba(0,201,219,0.25)',
              }}>
                {t('byok.configured')}
              </span>
            </Show>
            <Show when={!state().configured}>
              <span style={{
                'font-size': '9px', 'font-weight': '600', 'letter-spacing': '0.03em',
                'text-transform': 'uppercase', padding: '2px 6px', 'border-radius': '4px',
                background: 'rgba(255,255,255,0.04)', color: 'var(--text-muted)',
                border: '1px solid var(--border-subtle)',
              }}>
                {t('byok.not_configured')}
              </span>
            </Show>
          </div>
          <div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'margin-top': '2px' }}>
            {t(props.meta.descKey)}
          </div>
        </div>

        {/* Enable/disable — hides this provider's models from the picker
            without touching the stored key. Only meaningful once configured. */}
        <Show when={state().configured}>
          <div style={{ display: 'flex', 'align-items': 'center', gap: '6px', 'flex-shrink': '0' }}>
            <span style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>
              {isProviderEnabled(props.meta.id) ? t('byok.enabled') : t('byok.disabled')}
            </span>
            <button
              role="switch"
              aria-checked={isProviderEnabled(props.meta.id)}
              aria-label={isProviderEnabled(props.meta.id)
                ? t('byok.toggle.disable', { provider: props.meta.name })
                : t('byok.toggle.enable', { provider: props.meta.name })}
              title={isProviderEnabled(props.meta.id) ? t('byok.toggle.disable_hint') : t('byok.toggle.enable_hint')}
              onClick={() => setProviderEnabled(props.meta.id, !isProviderEnabled(props.meta.id))}
              style={{
                width: '32px', height: '18px', 'border-radius': '9px', border: 'none', cursor: 'pointer',
                background: isProviderEnabled(props.meta.id) ? 'var(--accent)' : 'rgba(255,255,255,0.12)',
                position: 'relative', transition: 'background 150ms ease', padding: '0',
              }}
            >
              <div style={{
                position: 'absolute', top: '2px',
                left: isProviderEnabled(props.meta.id) ? '16px' : '2px',
                width: '14px', height: '14px', 'border-radius': '50%', background: '#fff',
                transition: 'left 150ms ease', 'box-shadow': '0 1px 3px rgba(0,0,0,0.3)',
              }} />
            </button>
          </div>
        </Show>

        {/* Test status indicator */}
        <Show when={state().testStatus === 'ok'}>
          <div style={{ 'flex-shrink': '0', color: '#22c55e', display: 'flex', 'align-items': 'center', gap: '4px', 'font-size': 'var(--font-caption)', 'font-weight': 'var(--font-weight-semibold)' }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
              <path d="M20 6L9 17l-5-5"/>
            </svg>
            {t('byok.test.ok')}
          </div>
        </Show>
        <Show when={state().testStatus === 'error'}>
          <div style={{ 'flex-shrink': '0', color: '#ef4444', display: 'flex', 'align-items': 'center', gap: '4px', 'font-size': 'var(--font-caption)', 'font-weight': 'var(--font-weight-semibold)' }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
              <path d="M18 6 6 18M6 6l12 12"/>
            </svg>
            {t('byok.test.failed')}
          </div>
        </Show>
        <Show when={state().testStatus === 'pending'}>
          <div style={{ 'flex-shrink': '0', color: 'var(--text-muted)', 'font-size': '11px' }}>{t('byok.test.pending')}</div>
        </Show>
      </div>

      {/* Error message */}
      <Show when={state().testStatus === 'error' && state().testError}>
        <div style={{
          'font-size': 'var(--font-caption)', color: '#ef4444',
          background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.2)',
          'border-radius': '6px', padding: '6px 10px',
          'word-break': 'break-word',
        }}>
          {state().testError}
        </div>
      </Show>

      {/* Key input + actions */}
      <div style={{ display: 'flex', gap: '6px', 'align-items': 'center' }}>
        <Show when={state().configured}>
          <div style={{
            flex: '1', padding: '7px 10px',
            background: 'var(--surface-2, rgba(255,255,255,0.04))',
            border: '1px solid var(--border-subtle)',
            'border-radius': '7px',
            'font-size': 'var(--font-small)', color: 'var(--text-muted)',
            'letter-spacing': '0.12em',
          }}>
            ••••••••••••••••
          </div>
        </Show>
        <Show when={!state().configured}>
          <div style={{ flex: '1', position: 'relative', display: 'flex', 'align-items': 'center' }}>
            <input
              type={keyVisible() ? 'text' : 'password'}
              placeholder={t('byok.key.placeholder')}
              value={state().keyInput}
              onInput={(e) => update({ keyInput: e.currentTarget.value })}
              onKeyDown={(e) => { if (e.key === 'Enter') handleSave(); }}
              style={{
                flex: '1', width: '100%', padding: '7px 36px 7px 10px',
                background: 'var(--input-bg-rest)',
                border: '1px solid var(--input-border-rest)',
                'border-radius': '8px',
                color: 'var(--text-primary)',
                'font-size': 'var(--font-small)',
                'font-family': 'inherit',
                'line-height': 'var(--line-height-base)',
                outline: 'none',
                transition: 'border-color 150ms ease-out, background 150ms ease-out, box-shadow 150ms ease-out',
                'box-sizing': 'border-box',
              }}
              onFocus={(e) => {
                e.currentTarget.style.background = 'var(--input-bg-focused)';
                e.currentTarget.style.borderColor = 'var(--input-border-focused)';
                e.currentTarget.style.boxShadow = '0 0 0 3px var(--accent-bg)';
              }}
              onBlur={(e) => {
                e.currentTarget.style.background = 'var(--input-bg-rest)';
                e.currentTarget.style.borderColor = 'var(--input-border-rest)';
                e.currentTarget.style.boxShadow = 'none';
              }}
              onMouseEnter={(e) => {
                if (document.activeElement !== e.currentTarget) {
                  e.currentTarget.style.background = 'var(--input-bg-hover)';
                  e.currentTarget.style.borderColor = 'var(--input-border-default)';
                }
              }}
              onMouseLeave={(e) => {
                if (document.activeElement !== e.currentTarget) {
                  e.currentTarget.style.background = 'var(--input-bg-rest)';
                  e.currentTarget.style.borderColor = 'var(--input-border-rest)';
                }
              }}
            />
            <button
              type="button"
              onClick={() => setKeyVisible(v => !v)}
              title={keyVisible() ? t('byok.key.hide') : t('byok.key.show')}
              aria-label={keyVisible() ? t('byok.key.hide') : t('byok.key.show')}
              style={{
                position: 'absolute', right: '6px',
                background: 'none', border: 'none', cursor: 'pointer',
                color: 'var(--text-muted)', display: 'flex', 'align-items': 'center',
                padding: '4px',
              }}
            >
              {keyVisible()
                ? (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/>
                    <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/>
                    <path d="M1 1l22 22"/>
                  </svg>
                )
                : (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/>
                    <circle cx="12" cy="12" r="3"/>
                  </svg>
                )
              }
            </button>
          </div>
        </Show>

        <Show when={!state().configured}>
          <Button
            variant="primary"
            size="sm"
            disabled={!state().keyInput.trim() || state().saving}
            onClick={handleSave}
            title={t('byok.save_hint')}
            style={{ 'flex-shrink': '0', opacity: state().saving ? '0.6' : '1' }}
          >
            {state().saving ? t('common.saving') : t('common.save')}
          </Button>
        </Show>

        <Show when={state().configured}>
          <Button
            variant="danger"
            size="sm"
            disabled={state().deleting}
            onClick={handleDelete}
            title={t('byok.delete_hint', { provider: props.meta.name })}
            style={{ 'flex-shrink': '0', opacity: state().deleting ? '0.6' : '1' }}
          >
            {state().deleting ? t('common.removing') : t('common.delete')}
          </Button>
        </Show>

        <Button
          variant="secondary"
          size="sm"
          onClick={handleTest}
          disabled={!state().configured || state().testStatus === 'pending'}
          title={state().configured ? t('byok.test.with_model', { model: props.meta.defaultModel }) : t('byok.test.need_key')}
          style={{ 'flex-shrink': '0', opacity: (!state().configured || state().testStatus === 'pending') ? '0.5' : '1' }}
        >
          {t('byok.test')}
        </Button>
      </div>

      <Show when={props.meta.id === 'openrouter' && state().configured}>
        <OpenRouterModelPicker />
      </Show>
    </div>
  );
};

// ---------------------------------------------------------------------------
// ByokSettings panel
// ---------------------------------------------------------------------------

const ByokSettings: Component = () => {
  const [reload, setReload] = createSignal(0);
  const forceReload = () => setReload(n => n + 1);
  const [selected, setSelected] = createSignal<ByokProvider>('openrouter');
  const [configuredIds, setConfiguredIds] = createSignal<Set<ByokProvider>>(new Set());

  // Recompute the "configured" badges whenever any card saves/deletes a key.
  createEffect(() => {
    reload();
    Promise.all(PROVIDERS.map((p) => byokLlmHasKey(p.id).then((ok) => [p.id, ok] as const)))
      .then((results) => setConfiguredIds(new Set(results.filter(([, ok]) => ok).map(([id]) => id))));
  });

  const selectedMeta = () => PROVIDERS.find((p) => p.id === selected()) ?? PROVIDERS[0];

  return (
    <div style={{
      display: 'flex',
      'flex-direction': 'column',
      gap: '14px',
      padding: '20px',
      'max-width': '640px',
      width: '100%',
      margin: '0 auto',
      'box-sizing': 'border-box',
    }}>
      {/* Section heading */}
      <div>
        <div style={{ display: 'flex', 'align-items': 'center', gap: '8px', 'margin-bottom': '4px' }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0 3 3L22 7l-3-3m-3.5 3.5L19 4"/>
          </svg>
          <span style={{ 'font-size': 'var(--font-h1)', 'font-weight': 'var(--font-weight-bold)', color: 'var(--text-primary)' }}>
            {t('byok.title')}
          </span>
        </div>
        <p style={{ 'font-size': 'var(--font-small)', color: 'var(--text-muted)', margin: '0' }}>
          {t('byok.subtitle')}
        </p>
      </div>

      {/* Security banner */}
      <div style={{
        display: 'flex',
        gap: '10px',
        'align-items': 'flex-start',
        padding: '12px 14px',
        background: 'rgba(0,201,219,0.06)',
        border: '1px solid rgba(0,201,219,0.18)',
        'border-radius': '10px',
      }}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#00C9DB" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style={{ 'flex-shrink': '0', 'margin-top': '1px' }}>
          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
          <path d="m9 12 2 2 4-4"/>
        </svg>
        <p style={{ 'font-size': 'var(--font-caption)', color: '#00C9DB', margin: '0', 'line-height': '1.6' }}>
          {t('byok.security')}
        </p>
      </div>

      {/* Provider select */}
      <div style={{ display: 'flex', 'flex-direction': 'column', gap: '6px' }}>
        <label style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>{t('byok.provider_label')}</label>
        <select
          value={selected()}
          onChange={(e) => setSelected(e.currentTarget.value as ByokProvider)}
          style={{
            padding: '9px 12px',
            background: 'var(--input-bg-rest)',
            border: '1px solid var(--input-border-rest)',
            'border-radius': '8px',
            color: 'var(--text-primary)',
            'font-size': 'var(--font-small)',
            'font-family': 'inherit',
            outline: 'none',
            cursor: 'pointer',
          }}
        >
          <For each={PROVIDERS}>
            {(p) => <option value={p.id}>{p.name}{configuredIds().has(p.id) ? t('byok.option.configured_suffix') : ''}</option>}
          </For>
        </select>
      </div>

      {/* Selected provider's card */}
      <ProviderCard meta={selectedMeta()} onReload={forceReload} />

      {/* Bottom hint */}
      <p style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-ghost, var(--text-muted))', margin: '0', 'text-align': 'center' }}>
        {t('byok.footer')}
      </p>
    </div>
  );
};

export default ByokSettings;
