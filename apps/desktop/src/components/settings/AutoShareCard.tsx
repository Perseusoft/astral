/**
 * Settings → Developer → auto-share by origin (#162): a new browser tab whose
 * origin is on this list is shared with the AI from the start.
 *
 * Rust owns the setting and validates it again on save (`autoshare.rs`); this
 * card mirrors the rules so a bad origin is explained before the round trip.
 * A public origin is only saved after the person confirms the warning, which
 * is the one place `confirmedPublic: true` is set. Always writes the whole
 * object and shows what Rust returned (origins normalised, duplicates folded).
 */
import { type Component, For, Show, createSignal, onMount } from 'solid-js';
import { Switch } from '@astral/astral-ui';

import { t } from '../../i18n';
import { type DevMcpAutoShare, devmcpGetAutoShare, devmcpSetAutoShare } from '../../lib/commands';
import { AUTO_SHARE_MAX_RULES, parseAutoShareOrigin } from '../../lib/autoshare-origin';
import { SettingsGroup, SettingsRow } from './SettingsLayout';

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

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const AutoShareCard: Component = () => {
  const [config, setConfig] = createSignal<DevMcpAutoShare | null>(null);
  const [draft, setDraft] = createSignal('');
  const [error, setError] = createSignal<string | null>(null);
  const [pendingPublic, setPendingPublic] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);

  onMount(async () => {
    try {
      setConfig(await devmcpGetAutoShare());
    } catch (err) {
      setConfig({ enabled: false, rules: [] });
      setError(t('autoshare.load_failed', { error: message(err) }));
    }
  });

  /** Save the whole setting; on success mirror what Rust stored. Resolves true when saved. */
  async function save(next: DevMcpAutoShare): Promise<boolean> {
    if (busy()) return false;
    setBusy(true);
    try {
      setConfig(await devmcpSetAutoShare(next));
      setError(null);
      return true;
    } catch (err) {
      setError(t('autoshare.save_failed', { error: message(err) }));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function commit(origin: string, confirmedPublic: boolean) {
    const current = config();
    if (!current) return;
    if (await save({ ...current, rules: [...current.rules, { origin, confirmedPublic }] })) {
      setDraft('');
      setPendingPublic(null);
    }
  }

  async function add() {
    const current = config();
    if (!current || busy()) return;
    setPendingPublic(null);
    const parsed = parseAutoShareOrigin(draft());
    if (!parsed.ok) {
      setError(t(`autoshare.err.${parsed.reason}`));
      return;
    }
    if (current.rules.some((r) => r.origin === parsed.origin)) {
      setError(t('autoshare.dup', { origin: parsed.origin }));
      return;
    }
    if (current.rules.length >= AUTO_SHARE_MAX_RULES) {
      setError(t('autoshare.limit', { max: String(AUTO_SHARE_MAX_RULES) }));
      return;
    }
    setError(null);
    if (parsed.local) await commit(parsed.origin, false);
    else setPendingPublic(parsed.origin);
  }

  return (
    <SettingsGroup data-autoshare-card label={t('autoshare.title')}>
      <SettingsRow label={<span id="autoshare-title">{t('autoshare.title')}</span>} description={t('autoshare.desc')} />
      <SettingsRow label={t('autoshare.enable')} description={t('autoshare.enable_desc')}>
        <Switch
          checked={config()?.enabled ?? false}
          disabled={!config() || busy()}
          aria-label={t('autoshare.enable')}
          data-autoshare-enabled
          onChange={() => {
            const current = config();
            if (current) void save({ ...current, enabled: !current.enabled });
          }}
        />
      </SettingsRow>
      <div data-settings-row style={{ display: 'flex', 'flex-direction': 'column', gap: '12px', padding: '12px 16px', 'box-sizing': 'border-box' }}>
        <Show when={error()}>
          {(text) => (
            <div role="alert" data-autoshare-error style={{ 'font-size': 'var(--font-caption)', color: 'var(--danger)' }}>
              {text()}
            </div>
          )}
        </Show>

        <Show when={config()?.rules.length} fallback={<div data-autoshare-empty style={HINT}>{t('autoshare.empty')}</div>}>
          <ul aria-labelledby="autoshare-title" style={{ 'list-style': 'none', margin: '0', padding: '0' }}>
            <For each={config()?.rules ?? []}>
              {(rule) => (
                <li
                  data-autoshare-rule={rule.origin}
                  style={{ 'border-top': '1px solid var(--border-subtle)', padding: '8px 0', display: 'flex', 'align-items': 'center', gap: '8px', 'flex-wrap': 'wrap' }}
                >
                  <code class="mono" style={{ flex: '1', 'min-width': '0', 'font-size': '11px', color: 'var(--text-secondary)', 'overflow-wrap': 'anywhere' }}>
                    {rule.origin}
                  </code>
                  <span
                    data-autoshare-kind={rule.confirmedPublic ? 'public' : 'local'}
                    style={{
                      'font-size': '10px',
                      'font-weight': '600',
                      'text-transform': 'uppercase',
                      color: rule.confirmedPublic ? 'var(--warning)' : 'var(--text-muted)',
                      border: '1px solid var(--border-default)',
                      padding: '1px 6px',
                      'border-radius': '999px',
                      'white-space': 'nowrap',
                    }}
                  >
                    {rule.confirmedPublic ? t('autoshare.public') : t('autoshare.local')}
                  </span>
                  <button
                    type="button"
                    data-autoshare-remove
                    disabled={busy()}
                    style={BTN}
                    aria-label={t('autoshare.remove_named', { origin: rule.origin })}
                    onClick={() => {
                      const current = config();
                      if (current) void save({ ...current, rules: current.rules.filter((r) => r.origin !== rule.origin) });
                    }}
                  >
                    {t('autoshare.remove')}
                  </button>
                </li>
              )}
            </For>
          </ul>
        </Show>

        <Show when={pendingPublic()}>
          {(origin) => (
            <div
              role="alertdialog"
              aria-labelledby="autoshare-confirm-title"
              data-autoshare-confirm
              style={{
                display: 'flex',
                'flex-direction': 'column',
                gap: '8px',
                padding: '10px 12px',
                'border-radius': '8px',
                border: '1px solid color-mix(in srgb, var(--warning) 50%, transparent)',
              }}
            >
              <strong id="autoshare-confirm-title" style={{ 'font-size': 'var(--font-caption)', color: 'var(--warning)' }}>
                {t('autoshare.confirm_title', { origin: origin() })}
              </strong>
              <div style={HINT}>{t('autoshare.confirm_body', { origin: origin() })}</div>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  data-autoshare-confirm-ok
                  disabled={busy()}
                  style={{ ...BTN, color: 'var(--text-primary)', background: 'var(--surface-2)' }}
                  onClick={() => void commit(origin(), true)}
                >
                  {t('autoshare.confirm_ok')}
                </button>
                <button type="button" data-autoshare-confirm-cancel style={BTN} onClick={() => setPendingPublic(null)}>
                  {t('autoshare.confirm_cancel')}
                </button>
              </div>
            </div>
          )}
        </Show>

        <form
          style={{ display: 'flex', gap: '8px', 'align-items': 'center' }}
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <input
            type="text"
            data-autoshare-input
            aria-label={t('autoshare.input_label')}
            placeholder={t('autoshare.placeholder')}
            spellcheck={false}
            autocomplete="off"
            value={draft()}
            disabled={!config()}
            onInput={(e) => {
              setDraft(e.currentTarget.value);
              setPendingPublic(null);
            }}
            class="mono"
            style={{
              flex: '1',
              'min-width': '0',
              padding: '5px 8px',
              'border-radius': '7px',
              border: '1px solid var(--border-default)',
              background: 'var(--surface-1)',
              color: 'var(--text-primary)',
              'font-size': '12px',
            }}
          />
          <button
            type="submit"
            data-autoshare-add
            disabled={busy() || !config() || !draft().trim()}
            style={{ ...BTN, color: 'var(--text-primary)', background: 'var(--surface-2)' }}
          >
            {t('autoshare.add')}
          </button>
        </form>
      </div>
    </SettingsGroup>
  );
};

export default AutoShareCard;
