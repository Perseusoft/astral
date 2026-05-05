import { type Component, For, Show, createSignal, onMount } from 'solid-js';
import { byokLlmComplete, byokLlmHasKey, secretDelete, secretSet } from '../../lib/commands';
import type { ByokProvider } from '../../lib/commands';

// ---------------------------------------------------------------------------
// Provider metadata
// ---------------------------------------------------------------------------

interface ProviderMeta {
  id: ByokProvider;
  name: string;
  description: string;
  defaultModel: string;
  docsUrl: string;
}

const PROVIDERS: ProviderMeta[] = [
  { id: 'groq',       name: 'Groq',       description: 'Ultra-fast inference via GroqCloud.',                  defaultModel: 'llama-3.3-70b-versatile',                docsUrl: 'https://console.groq.com/keys' },
  { id: 'cerebras',   name: 'Cerebras',   description: 'Wafer-scale AI chips, extremely low latency.',          defaultModel: 'llama3.1-8b',                            docsUrl: 'https://cloud.cerebras.ai' },
  { id: 'gemini',     name: 'Gemini',     description: 'Google DeepMind multimodal models.',                   defaultModel: 'gemini-2.5-flash',                       docsUrl: 'https://aistudio.google.com/app/apikey' },
  { id: 'openai',     name: 'OpenAI',     description: 'GPT-4o and GPT-4o-mini.',                              defaultModel: 'gpt-4o-mini',                            docsUrl: 'https://platform.openai.com/api-keys' },
  { id: 'mistral',    name: 'Mistral',    description: 'Open-weight models from Mistral AI.',                  defaultModel: 'mistral-small-latest',                   docsUrl: 'https://console.mistral.ai/api-keys' },
  { id: 'deepseek',   name: 'DeepSeek',   description: 'Cost-efficient reasoning & chat models.',               defaultModel: 'deepseek-chat',                          docsUrl: 'https://platform.deepseek.com' },
  { id: 'xai',        name: 'xAI',        description: 'Grok models from xAI.',                                defaultModel: 'grok-2-latest',                          docsUrl: 'https://console.x.ai' },
  { id: 'openrouter', name: 'OpenRouter', description: 'Unified API routing to 200+ models.',                  defaultModel: 'meta-llama/llama-3.3-70b-instruct',      docsUrl: 'https://openrouter.ai/keys' },
  { id: 'ollama',     name: 'Ollama',     description: 'Local models running on your machine.',                 defaultModel: 'llama3.2',                               docsUrl: 'https://ollama.com' },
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

  onMount(async () => {
    const configured = await byokLlmHasKey(props.meta.id);
    setState(s => ({ ...s, configured }));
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
        update({ testStatus: 'error', testError: 'Unexpected response shape.' });
        return;
      }
      const content = raw.choices?.[0]?.message?.content;
      if (content !== undefined) {
        update({ testStatus: 'ok' });
      } else {
        update({ testStatus: 'error', testError: 'No choices in response.' });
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
            <span style={{ 'font-size': '13px', 'font-weight': '700', color: 'var(--text-primary)' }}>
              {props.meta.name}
            </span>
            <Show when={state().configured}>
              <span style={{
                'font-size': '9px', 'font-weight': '700', 'letter-spacing': '0.04em',
                'text-transform': 'uppercase', padding: '2px 6px', 'border-radius': '4px',
                background: 'rgba(0,201,219,0.12)', color: '#00C9DB',
                border: '1px solid rgba(0,201,219,0.25)',
              }}>
                Configured
              </span>
            </Show>
            <Show when={!state().configured}>
              <span style={{
                'font-size': '9px', 'font-weight': '600', 'letter-spacing': '0.03em',
                'text-transform': 'uppercase', padding: '2px 6px', 'border-radius': '4px',
                background: 'rgba(255,255,255,0.04)', color: 'var(--text-muted)',
                border: '1px solid var(--border-subtle)',
              }}>
                Not configured
              </span>
            </Show>
          </div>
          <div style={{ 'font-size': '11px', color: 'var(--text-muted)', 'margin-top': '2px' }}>
            {props.meta.description}
          </div>
        </div>

        {/* Test status indicator */}
        <Show when={state().testStatus === 'ok'}>
          <div style={{ 'flex-shrink': '0', color: '#22c55e', display: 'flex', 'align-items': 'center', gap: '4px', 'font-size': '11px', 'font-weight': '600' }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
              <path d="M20 6L9 17l-5-5"/>
            </svg>
            OK
          </div>
        </Show>
        <Show when={state().testStatus === 'error'}>
          <div style={{ 'flex-shrink': '0', color: '#ef4444', display: 'flex', 'align-items': 'center', gap: '4px', 'font-size': '11px', 'font-weight': '600' }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
              <path d="M18 6 6 18M6 6l12 12"/>
            </svg>
            Failed
          </div>
        </Show>
        <Show when={state().testStatus === 'pending'}>
          <div style={{ 'flex-shrink': '0', color: 'var(--text-muted)', 'font-size': '11px' }}>Testing…</div>
        </Show>
      </div>

      {/* Error message */}
      <Show when={state().testStatus === 'error' && state().testError}>
        <div style={{
          'font-size': '11px', color: '#ef4444',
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
            'font-size': '12px', color: 'var(--text-muted)',
            'letter-spacing': '0.12em',
          }}>
            ••••••••••••••••
          </div>
        </Show>
        <Show when={!state().configured}>
          <div style={{ flex: '1', position: 'relative', display: 'flex', 'align-items': 'center' }}>
            <input
              type={keyVisible() ? 'text' : 'password'}
              placeholder="Paste your key..."
              value={state().keyInput}
              onInput={(e) => update({ keyInput: e.currentTarget.value })}
              onKeyDown={(e) => { if (e.key === 'Enter') handleSave(); }}
              style={{
                flex: '1', width: '100%', padding: '7px 36px 7px 10px',
                background: 'var(--surface-2, rgba(255,255,255,0.04))',
                border: '1px solid var(--border-subtle)',
                'border-radius': '7px',
                color: 'var(--text-primary)',
                'font-size': '12px',
                outline: 'none',
                transition: 'border-color 150ms ease',
                'box-sizing': 'border-box',
              }}
              onFocus={(e) => { e.currentTarget.style.borderColor = 'var(--accent)'; }}
              onBlur={(e) => { e.currentTarget.style.borderColor = 'var(--border-subtle)'; }}
            />
            <button
              type="button"
              onClick={() => setKeyVisible(v => !v)}
              aria-label={keyVisible() ? 'Hide key' : 'Show key'}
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
          <button
            disabled={!state().keyInput.trim() || state().saving}
            onClick={handleSave}
            style={{
              padding: '7px 14px',
              'border-radius': '7px',
              border: 'none',
              background: state().keyInput.trim() ? 'var(--accent)' : 'rgba(255,255,255,0.06)',
              color: state().keyInput.trim() ? '#fff' : 'var(--text-muted)',
              'font-size': '12px', 'font-weight': '600',
              cursor: state().keyInput.trim() ? 'pointer' : 'not-allowed',
              transition: 'background 150ms ease, color 150ms ease',
              'flex-shrink': '0',
              opacity: state().saving ? '0.6' : '1',
            }}
          >
            {state().saving ? 'Saving…' : 'Save'}
          </button>
        </Show>

        <Show when={state().configured}>
          <button
            disabled={state().deleting}
            onClick={handleDelete}
            style={{
              padding: '7px 14px',
              'border-radius': '7px',
              border: '1px solid rgba(239,68,68,0.3)',
              background: 'rgba(239,68,68,0.08)',
              color: '#ef4444',
              'font-size': '12px', 'font-weight': '600',
              cursor: 'pointer',
              transition: 'background 150ms ease',
              'flex-shrink': '0',
              opacity: state().deleting ? '0.6' : '1',
            }}
            onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(239,68,68,0.14)'; }}
            onMouseLeave={(e) => { e.currentTarget.style.background = 'rgba(239,68,68,0.08)'; }}
          >
            {state().deleting ? 'Removing…' : 'Delete'}
          </button>
        </Show>

        <button
          onClick={handleTest}
          disabled={!state().configured || state().testStatus === 'pending'}
          title={state().configured ? `Test with ${props.meta.defaultModel}` : 'Save a key first'}
          style={{
            padding: '7px 14px',
            'border-radius': '7px',
            border: '1px solid var(--border-subtle)',
            background: 'transparent',
            color: state().configured ? 'var(--text-secondary)' : 'var(--text-muted)',
            'font-size': '12px', 'font-weight': '600',
            cursor: state().configured ? 'pointer' : 'not-allowed',
            transition: 'background 150ms ease, border-color 150ms ease',
            'flex-shrink': '0',
            opacity: (!state().configured || state().testStatus === 'pending') ? '0.5' : '1',
          }}
          onMouseEnter={(e) => { if (state().configured) e.currentTarget.style.background = 'rgba(255,255,255,0.05)'; }}
          onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
        >
          Test
        </button>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// ByokSettings panel
// ---------------------------------------------------------------------------

const ByokSettings: Component = () => {
  const [reload, setReload] = createSignal(0);
  const forceReload = () => setReload(n => n + 1);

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
          <span style={{ 'font-size': '15px', 'font-weight': '700', color: 'var(--text-primary)' }}>
            API Keys (BYOK)
          </span>
        </div>
        <p style={{ 'font-size': '12px', color: 'var(--text-muted)', margin: '0' }}>
          Bring your own LLM provider keys. Astral bypasses its server-side pool and calls your chosen provider directly.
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
        <p style={{ 'font-size': '11px', color: '#00C9DB', margin: '0', 'line-height': '1.6' }}>
          Your keys are stored in your device's secure keychain (macOS Keychain / Windows Credential Manager / Linux libsecret).
          They never leave your computer — not even Astral's servers can see them.
        </p>
      </div>

      {/* Provider cards */}
      <For each={PROVIDERS}>
        {(meta) => (
          <ProviderCard meta={meta} onReload={forceReload} />
        )}
      </For>

      {/* Bottom hint */}
      <p style={{ 'font-size': '10px', color: 'var(--text-ghost, var(--text-muted))', margin: '0', 'text-align': 'center' }}>
        Keys are encrypted at rest. Astral never transmits them to any server.
      </p>
    </div>
  );
};

export default ByokSettings;
