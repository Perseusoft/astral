import { type Component, For, Show, createSignal, createEffect } from 'solid-js';
import { Button, Select, Switch } from '@astral/astral-ui';
import { byokLlmComplete, byokLlmHasKey, secretDelete, secretSet } from '../../lib/commands';
import type { ByokProvider } from '../../lib/commands';
import OpenRouterModelPicker from './OpenRouterModelPicker';
import { isProviderEnabled, setProviderEnabled } from '../../store/provider-toggles';
import { t } from '../../i18n';
import {
  BYOK_PROVIDERS as PROVIDERS,
  type ByokProviderMeta as ProviderMeta,
} from '../../lib/byok-providers';
import { takeByokFocus } from '../../lib/connector-intents';
import { SettingsCallout, SettingsGroup, SettingsPage, SettingsRow } from './SettingsLayout';
import { enableChatForByok } from '../../store/chat-enabled';

// ---------------------------------------------------------------------------
// Provider metadata
// ---------------------------------------------------------------------------
//
// The table moved to `lib/byok-providers.ts` when the Conectores menu became
// its second reader. Aliased on import so the body of this file reads as it
// always did — the rename would have been a hundred-line diff saying nothing.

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
      // A key means the user wants to talk to that model: the chat comes on (#209).
      enableChatForByok();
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

  const enabled = () => isProviderEnabled(props.meta.id);

  return (
    <>
      {/* Enable/disable: hides this provider's models from the picker without
          touching the stored key. Only meaningful once configured. The provider's
          name and whether it has a key are in the Provider row above. */}
      <Show when={state().configured}>
        <SettingsRow
          label={enabled() ? t('byok.enabled') : t('byok.disabled')}
          description={enabled() ? t('byok.toggle.disable_hint') : t('byok.toggle.enable_hint')}
        >
          <Switch
            checked={enabled()}
            onChange={(next) => setProviderEnabled(props.meta.id, next)}
            aria-label={enabled()
              ? t('byok.toggle.disable', { provider: props.meta.name })
              : t('byok.toggle.enable', { provider: props.meta.name })}
            title={enabled() ? t('byok.toggle.disable_hint') : t('byok.toggle.enable_hint')}
          />
        </SettingsRow>
      </Show>

      {/* The key. Write-only: what is stored is never read back, only whether one exists. */}
      <SettingsRow stacked label={t('byok.key.label')}>
        <div style={{ display: 'flex', 'flex-direction': 'column', gap: '8px', width: '100%' }}>
          <div style={{ display: 'flex', gap: '8px', 'align-items': 'center' }}>
        <Show when={state().configured}>
          <div style={{
            flex: '1', padding: '7px 10px',
            background: 'var(--surface-2)',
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
            variant="secondary"
            size="sm"
            disabled={state().deleting}
            onClick={handleDelete}
            title={t('byok.delete_hint', { provider: props.meta.name })}
            style={{ 'flex-shrink': '0', color: 'var(--danger)', opacity: state().deleting ? '0.6' : '1' }}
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
          <Show when={state().testStatus === 'ok'}>
            <div role="status" style={{ color: 'var(--success)', display: 'flex', 'align-items': 'center', gap: '6px', 'font-size': 'var(--font-small)' }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true">
                <path d="M20 6L9 17l-5-5"/>
              </svg>
              {t('byok.test.ok')}
            </div>
          </Show>
          <Show when={state().testStatus === 'pending'}>
            <div style={{ color: 'var(--text-muted)', 'font-size': 'var(--font-small)' }}>{t('byok.test.pending')}</div>
          </Show>
        </div>
      </SettingsRow>

      <Show when={state().testStatus === 'error'}>
        <SettingsCallout variant="danger" details={state().testError || null}>
          {t('byok.test.failed')}
        </SettingsCallout>
      </Show>

      <Show when={props.meta.id === 'openrouter' && state().configured}>
        <div data-settings-row style={{ padding: '12px 16px', 'box-sizing': 'border-box' }}>
          <OpenRouterModelPicker />
        </div>
      </Show>
    </>
  );
};

// ---------------------------------------------------------------------------
// ByokSettings panel
// ---------------------------------------------------------------------------

const ByokSettings: Component = () => {
  const [reload, setReload] = createSignal(0);
  const forceReload = () => setReload(n => n + 1);
  // `takeByokFocus()` is a Conectores row saying "this provider". Read at
  // initialisation rather than in an effect because the sheet opens, then this
  // mounts: by the time any effect could run the user is already looking at
  // OpenRouter's card, and a select that jumps afterwards reads as a glitch.
  // Consumed on read, so a later unrelated visit to this tab starts where it
  // always did.
  const [selected, setSelected] = createSignal<ByokProvider>(takeByokFocus() ?? 'openrouter');
  const [configuredIds, setConfiguredIds] = createSignal<Set<ByokProvider>>(new Set());

  // Recompute the "configured" badges whenever any card saves/deletes a key.
  createEffect(() => {
    reload();
    Promise.all(PROVIDERS.map((p) => byokLlmHasKey(p.id).then((ok) => [p.id, ok] as const)))
      .then((results) => setConfiguredIds(new Set(results.filter(([, ok]) => ok).map(([id]) => id))));
  });

  const selectedMeta = () => PROVIDERS.find((p) => p.id === selected()) ?? PROVIDERS[0];

  return (
    <SettingsPage title={t('byok.title')} subtitle={t('byok.subtitle')}>
      <SettingsGroup>
        {/* One statement about where keys live; it replaces the old banner and the footnote that repeated it. */}
        <SettingsCallout variant="info" data-byok-security>{t('byok.security')}</SettingsCallout>

        <SettingsRow labelId="byok-provider-label" label={t('byok.provider_label')} description={t(selectedMeta().descKey)}>
          {/* Whether the selected provider has a key: a dot and a word, next to its name. */}
          <span
            data-byok-status={configuredIds().has(selected()) ? 'configured' : 'missing'}
            style={{ display: 'inline-flex', 'align-items': 'center', gap: '6px', 'font-size': 'var(--font-small)', color: 'var(--text-secondary)', 'white-space': 'nowrap' }}
          >
            <span
              aria-hidden="true"
              style={{ width: '8px', height: '8px', 'border-radius': '50%', background: configuredIds().has(selected()) ? 'var(--success)' : 'var(--control-off)' }}
            />
            {configuredIds().has(selected()) ? t('byok.configured') : t('byok.not_configured')}
          </span>
          <Select
            aria-labelledby="byok-provider-label"
            value={selected()}
            onChange={(e) => setSelected(e.currentTarget.value as ByokProvider)}
          >
            <For each={PROVIDERS}>
              {(p) => <option value={p.id} selected={selected() === p.id}>{p.name}{configuredIds().has(p.id) ? t('byok.option.configured_suffix') : ''}</option>}
            </For>
          </Select>
        </SettingsRow>

        {/* Selected provider's rows */}
        <ProviderCard meta={selectedMeta()} onReload={forceReload} />
      </SettingsGroup>
    </SettingsPage>
  );
};

export default ByokSettings;
