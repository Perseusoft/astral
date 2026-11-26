/**
 * Pairing a local app plugin (docs/Astral_Plugins.md §4.3, SDK §5).
 *
 * Two steps, both inside Astral:
 *
 *  1. **Permissions.** The scopes the plugin offers, ticked per its type's
 *     profile (§6.1): read/control/queue/library on for `music`, persistent
 *     writes (`library:write`, …) off. "Show the code in <app>" calls
 *     `plugin_pair_begin`, which makes the plugin show a 6-digit code in its
 *     own window.
 *  2. **Code.** The user types it here; `plugin_pair_complete` sends it with
 *     the chosen scopes and answers the new summary. The token never comes
 *     back to this side — Rust puts it in the keychain.
 *
 * The code is the user's proof of being in the same graphical session as the
 * plugin's window, so it is typed, never read from anywhere. Errors use the
 * SDK codes: a wrong code says how many attempts are left; an expired one
 * offers a new code.
 */

import { type Component, For, Show, createMemo, createSignal, onCleanup, onMount } from 'solid-js';
import { Portal } from 'solid-js/web';

import { t } from '../../i18n';
import { pluginPairBegin, pluginPairComplete, type PluginSummary } from '../../lib/commands';
import { readPluginError, scopeChoices, scopeLabelKey, type PluginError } from '../../lib/plugin-types';
import { upsertPluginSummary } from '../../store/plugins';

type Step = 'scopes' | 'code' | 'done';

/** Six digits, nothing else. Pasted spaces and dashes ("482 913") are dropped. */
export function cleanCode(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, 6);
}

export const PluginPairDialog: Component<{
  summary: PluginSummary;
  onClose: () => void;
  onPaired?: (summary: PluginSummary) => void;
}> = (props) => {
  const app = () => props.summary.name;
  const initial = scopeChoices(props.summary);
  const [checked, setChecked] = createSignal<ReadonlySet<string>>(new Set(initial.filter((c) => c.checked).map((c) => c.scope)));
  const [step, setStep] = createSignal<Step>('scopes');
  const [pairingId, setPairingId] = createSignal<string | null>(null);
  const [deadline, setDeadline] = createSignal(0);
  const [now, setNow] = createSignal(Date.now());
  const [code, setCode] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  /** The plugin said so (410, or the last attempt failed), whatever our clock says. */
  const [killed, setKilled] = createSignal(false);
  /** `429 rate_limited` (SDK C2): no new code until this time. */
  const [retryAt, setRetryAt] = createSignal(0);
  const waitSeconds = createMemo(() => Math.max(0, Math.ceil((retryAt() - now()) / 1000)));
  let codeInput: HTMLInputElement | undefined;

  const chosen = () => initial.map((c) => c.scope).filter((s) => checked().has(s));
  const secondsLeft = createMemo(() => Math.max(0, Math.ceil((deadline() - now()) / 1000)));
  const expired = () => step() === 'code' && (killed() || (deadline() > 0 && secondsLeft() === 0));

  onMount(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // Capture phase + stopPropagation: when this dialog is open inside the
        // Settings sheet, Escape closes only the dialog, not the sheet.
        e.preventDefault();
        e.stopPropagation();
        props.onClose();
      }
    };
    document.addEventListener('keydown', onKey, true);
    onCleanup(() => {
      clearInterval(tick);
      document.removeEventListener('keydown', onKey, true);
    });
  });

  function toggle(scope: string, on: boolean) {
    const next = new Set(checked());
    if (on) next.add(scope);
    else next.delete(scope);
    setChecked(next);
  }

  function say(e: PluginError) {
    switch (e.code) {
      case 'code_invalid':
        setError(
          e.attemptsLeft !== null
            ? t('plugins.pair.code_invalid', { n: String(e.attemptsLeft) })
            : t('plugins.pair.code_invalid_plain'),
        );
        // The third miss closes the pairing on the plugin's side (SDK C3):
        // the only way on is a new code.
        if (e.attemptsLeft === 0) {
          setKilled(true);
          setError(t('plugins.pair.attempts_exhausted', { app: app() }));
        }
        return;
      case 'rate_limited':
        setNow(Date.now());
        setRetryAt(Date.now() + (e.retryAfterMs ?? 60_000));
        setError(null);
        return;
      case 'pairing_expired':
        setKilled(true);
        setError(t('plugins.pair.expired'));
        return;
      case 'pairing_in_progress':
        setError(t('plugins.pair.in_progress', { app: app() }));
        return;
      case 'pairing_disabled':
        setError(t('plugins.pair.disabled', { app: app() }));
        return;
      default:
        setError(e.message || t('error.generic'));
    }
  }

  async function begin() {
    if (busy() || waitSeconds() > 0) return;
    if (chosen().length === 0) {
      setError(t('plugins.pair.none_selected'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const started = await pluginPairBegin(props.summary.id, chosen());
      setPairingId(started.pairingId);
      const secs = Number.isFinite(started.expiresIn) && started.expiresIn > 0 ? started.expiresIn : 120;
      setNow(Date.now());
      setDeadline(Date.now() + secs * 1000);
      setKilled(false);
      setCode('');
      setStep('code');
      queueMicrotask(() => codeInput?.focus());
    } catch (e) {
      say(readPluginError(e));
    } finally {
      setBusy(false);
    }
  }

  async function complete() {
    const id = pairingId();
    if (!id || busy() || code().length !== 6 || expired()) return;
    setBusy(true);
    setError(null);
    try {
      const raw = await pluginPairComplete(props.summary.id, id, code(), chosen());
      const summary = upsertPluginSummary(raw) ?? props.summary;
      setStep('done');
      props.onPaired?.(summary);
    } catch (e) {
      setCode('');
      say(readPluginError(e));
    } finally {
      setBusy(false);
    }
  }

  const button = (primary: boolean) => ({
    padding: '6px 14px',
    'border-radius': '8px',
    border: primary ? 'none' : '1px solid var(--border-subtle)',
    background: primary ? 'var(--accent)' : 'transparent',
    color: primary ? '#fff' : 'var(--text-secondary)',
    'font-size': 'var(--font-small)',
    'font-family': 'inherit',
    cursor: 'pointer',
  });

  return (
    <Portal>
      <div
        data-plugin-pair-backdrop
        onClick={(e) => {
          if (e.target === e.currentTarget) props.onClose();
        }}
        style={{
          position: 'fixed', inset: '0', 'z-index': '10050', background: 'rgba(0,0,0,0.45)',
          display: 'flex', 'align-items': 'center', 'justify-content': 'center',
        }}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="plugin-pair-title"
          data-plugin-pair={props.summary.id}
          data-step={step()}
          style={{
            position: 'fixed', width: '380px', 'max-width': 'calc(100vw - 32px)', padding: '18px',
            'box-sizing': 'border-box', background: 'var(--surface-1, var(--bg))',
            border: '1px solid var(--border-subtle)', 'border-radius': '12px',
            'box-shadow': '0 20px 50px rgba(0,0,0,0.45)', display: 'flex', 'flex-direction': 'column', gap: '12px',
          }}
        >
          <div id="plugin-pair-title" style={{ 'font-size': 'var(--font-body, 14px)', 'font-weight': '600', color: 'var(--text-primary)' }}>
            {t('plugins.pair.title', { app: app() })}
          </div>

          <Show when={step() === 'scopes'}>
            <div style={{ 'font-size': 'var(--font-small)', color: 'var(--text-secondary)' }}>
              {t('plugins.pair.scopes_intro', { app: app() })}
            </div>
            <div style={{ display: 'flex', 'flex-direction': 'column', gap: '6px' }}>
              <For each={initial}>
                {(choice) => (
                  <label style={{ display: 'flex', 'align-items': 'flex-start', gap: '8px', 'font-size': 'var(--font-small)', color: 'var(--text-primary)', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      data-scope={choice.scope}
                      checked={checked().has(choice.scope)}
                      onChange={(e) => toggle(choice.scope, e.currentTarget.checked)}
                      style={{ 'margin-top': '2px' }}
                    />
                    <span style={{ display: 'flex', 'flex-direction': 'column', gap: '1px' }}>
                      <span>{scopeLabelKey(choice.scope) ? t(scopeLabelKey(choice.scope)!) : choice.scope}</span>
                      <span class="mono" style={{ 'font-size': '10px', color: 'var(--text-muted)' }}>
                        {choice.scope}
                        <Show when={choice.sensitive}>
                          <span style={{ color: '#F5A524' }}> · {t('plugins.pair.sensitive')}</span>
                        </Show>
                      </span>
                    </span>
                  </label>
                )}
              </For>
            </div>
          </Show>

          <Show when={step() === 'code'}>
            <label for="plugin-pair-code" style={{ 'font-size': 'var(--font-small)', color: 'var(--text-secondary)' }}>
              {t('plugins.pair.code_intro', { app: app() })}
            </label>
            <input
              id="plugin-pair-code"
              ref={codeInput}
              data-plugin-pair-code
              type="text"
              inputmode="numeric"
              autocomplete="one-time-code"
              aria-label={t('plugins.pair.code_label')}
              maxLength={7}
              value={code()}
              disabled={expired()}
              onInput={(e) => {
                const v = cleanCode(e.currentTarget.value);
                e.currentTarget.value = v;
                setCode(v);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void complete();
              }}
              style={{
                'font-size': '22px', 'letter-spacing': '0.4em', 'text-align': 'center', padding: '8px',
                'font-variant-numeric': 'tabular-nums', 'border-radius': '8px',
                border: '1px solid var(--input-border-rest, var(--border-subtle))',
                background: 'var(--input-bg-rest, transparent)', color: 'var(--text-primary)', 'font-family': 'inherit',
              }}
            />
            <div data-plugin-pair-expiry style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>
              {expired() ? t('plugins.pair.expired') : t('plugins.pair.expires', { seconds: String(secondsLeft()) })}
            </div>
          </Show>

          <Show when={step() === 'done'}>
            <div data-plugin-pair-done style={{ 'font-size': 'var(--font-small)', color: 'var(--text-primary)' }}>
              {t('plugins.pair.done', { app: app() })}
            </div>
          </Show>

          <Show when={waitSeconds() > 0}>
            <div role="status" data-plugin-pair-wait style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-secondary)' }}>
              {t('plugins.pair.rate_limited', { app: app(), seconds: String(waitSeconds()) })}
            </div>
          </Show>

          <Show when={error()}>
            <div role="alert" data-plugin-pair-error style={{ 'font-size': 'var(--font-caption)', color: '#FF8A8A', 'line-height': '1.5' }}>
              {error()}
            </div>
          </Show>

          <div style={{ display: 'flex', 'justify-content': 'flex-end', gap: '6px' }}>
            <Show
              when={step() !== 'done'}
              fallback={
                <button data-plugin-pair-close style={button(true)} onClick={() => props.onClose()}>
                  {t('common.close')}
                </button>
              }
            >
              <button data-plugin-pair-cancel style={button(false)} onClick={() => props.onClose()}>
                {t('common.cancel')}
              </button>
              <Show when={step() === 'scopes'}>
                <button data-plugin-pair-begin style={{ ...button(true), opacity: busy() || waitSeconds() > 0 ? '0.6' : '1' }} disabled={busy() || waitSeconds() > 0} onClick={() => void begin()}>
                  {t('plugins.pair.request', { app: app() })}
                </button>
              </Show>
              <Show when={step() === 'code' && expired()}>
                <button data-plugin-pair-renew style={{ ...button(true), opacity: waitSeconds() > 0 ? '0.6' : '1' }} disabled={busy() || waitSeconds() > 0} onClick={() => void begin()}>
                  {t('plugins.pair.new_code')}
                </button>
              </Show>
              <Show when={step() === 'code' && !expired()}>
                <button
                  data-plugin-pair-submit
                  style={{ ...button(true), opacity: code().length === 6 && !busy() ? '1' : '0.5' }}
                  disabled={code().length !== 6 || busy()}
                  onClick={() => void complete()}
                >
                  {busy() ? t('plugins.pair.working') : t('plugins.pair.submit')}
                </button>
              </Show>
            </Show>
          </div>
        </div>
      </div>
    </Portal>
  );
};
