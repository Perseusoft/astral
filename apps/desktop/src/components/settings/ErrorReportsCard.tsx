import { type Component, For, Show, createSignal, onMount } from 'solid-js';
import { t } from '../../i18n';
import { isTauri } from '../../lib/platform';
import {
  errorReportsDismiss,
  errorReportsPrepareManual,
  errorReportsSend,
  errorReportsShareLogs,
  type ErrorReportsConsent,
  type PreparedErrorReport,
} from '../../lib/commands';
import { errorReportsConsent, refreshErrorReports, sendVerdict, setConsent } from '../../store/error-reports';

const OPTIONS: readonly ErrorReportsConsent[] = ['ask', 'auto', 'never'];

const CARD = {
  background: 'var(--surface-1)',
  border: '1px solid var(--border-subtle)',
  'border-radius': '12px',
  padding: '14px 16px',
  display: 'flex',
  'flex-direction': 'column',
  gap: '10px',
} as const;

const BUTTON = {
  padding: '6px 12px',
  'border-radius': '7px',
  border: '1px solid var(--border-subtle)',
  background: 'transparent',
  color: 'var(--text-secondary)',
  cursor: 'pointer',
  'font-size': 'var(--font-caption)',
  'font-weight': 'var(--font-weight-bold)',
  'font-family': 'inherit',
} as const;

/**
 * Settings → General → Error reports (#94): the consent choice, "Share logs…"
 * (a redacted zip saved by hand) and "Send a report…" (a note, sent now).
 * Desktop app only: the commands do not exist anywhere else.
 */
const ErrorReportsCard: Component = () => {
  const [message, setMessage] = createSignal<string | null>(null);
  const [writing, setWriting] = createSignal(false);
  const [note, setNote] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  /** The stored report the user is reviewing: nothing is sent until they confirm. */
  const [prepared, setPrepared] = createSignal<PreparedErrorReport | null>(null);

  onMount(() => void refreshErrorReports());

  const choose = async (c: ErrorReportsConsent) => {
    try {
      await setConsent(c);
    } catch (e) {
      setMessage(String(e));
    }
  };

  const share = async () => {
    setBusy(true);
    try {
      const path = await errorReportsShareLogs();
      setMessage(path ? t('settings.error_reports.share_done', { path }) : null);
    } catch (e) {
      setMessage(t('settings.error_reports.share_failed', { error: String(e) }));
    } finally {
      setBusy(false);
    }
  };

  /** Step one: store the report and show its exact JSON. */
  const review = async () => {
    setBusy(true);
    try {
      setPrepared(await errorReportsPrepareManual(note()));
      setMessage(null);
    } catch (e) {
      setMessage(t('settings.error_reports.send_failed', { error: String(e) }));
    } finally {
      setBusy(false);
    }
  };

  /** Step two, on the user's word: send exactly that report. */
  const confirm = async () => {
    const p = prepared();
    if (!p) return;
    setBusy(true);
    try {
      const out = await errorReportsSend([p.id]);
      const verdict = sendVerdict(out);
      if (verdict === 'sent') {
        setMessage(t('settings.error_reports.sent'));
        setPrepared(null);
        setWriting(false);
        setNote('');
      } else if (verdict === 'gone') {
        setMessage(t('settings.error_reports.gone'));
        setPrepared(null);
      } else {
        setMessage(t('settings.error_reports.send_failed', { error: out.error ?? '' }));
      }
    } catch (e) {
      setMessage(t('settings.error_reports.send_failed', { error: String(e) }));
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    const p = prepared();
    setPrepared(null);
    setWriting(false);
    if (p) await errorReportsDismiss([p.id]).catch(() => undefined);
  };

  return (
    <Show when={isTauri()}>
      <div data-testid="error-reports-card" style={CARD}>
        <div style={{ display: 'flex', 'align-items': 'center', gap: '12px' }}>
          <div style={{ flex: '1', 'min-width': '0' }}>
            <div style={{ 'font-size': 'var(--font-small)', 'font-weight': 'var(--font-weight-bold)', color: 'var(--text-primary)', 'margin-bottom': '2px' }}>
              {t('settings.error_reports')}
            </div>
            <div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'line-height': '1.5' }}>
              {t('settings.error_reports.hint')}
            </div>
          </div>
          <div
            role="radiogroup"
            aria-label={t('settings.error_reports')}
            style={{ 'flex-shrink': '0', display: 'flex', gap: '2px', padding: '2px', 'border-radius': '9px', background: 'rgba(255,255,255,0.06)' }}
          >
            <For each={OPTIONS}>
              {(option) => {
                const active = () => errorReportsConsent() === option;
                const tip = t(`settings.error_reports.${option}_tip`);
                return (
                  <button
                    role="radio"
                    aria-checked={active()}
                    title={tip}
                    aria-label={tip}
                    onClick={() => void choose(option)}
                    style={{
                      padding: '6px 12px',
                      'border-radius': '7px',
                      border: 'none',
                      cursor: 'pointer',
                      'font-size': 'var(--font-caption)',
                      'font-weight': 'var(--font-weight-bold)',
                      'font-family': 'inherit',
                      color: active() ? '#fff' : 'var(--text-secondary)',
                      background: active() ? 'var(--accent)' : 'transparent',
                      'white-space': 'nowrap',
                    }}
                  >
                    {t(`settings.error_reports.${option}`)}
                  </button>
                );
              }}
            </For>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '8px', 'flex-wrap': 'wrap' }}>
          <button style={BUTTON} disabled={busy()} title={t('settings.error_reports.share_logs_hint')} onClick={() => void share()}>
            {t('settings.error_reports.share_logs')}
          </button>
          <button style={BUTTON} disabled={busy()} onClick={() => setWriting(!writing())}>
            {t('settings.error_reports.send')}
          </button>
        </div>

        <Show when={writing() && !prepared()}>
          <label style={{ display: 'flex', 'flex-direction': 'column', gap: '6px', 'font-size': 'var(--font-caption)', color: 'var(--text-secondary)' }}>
            {t('settings.error_reports.note_label')}
            <textarea
              rows={3}
              maxLength={2000}
              placeholder={t('settings.error_reports.note_placeholder')}
              value={note()}
              onInput={(e) => setNote(e.currentTarget.value)}
              style={{ 'font-family': 'inherit', 'font-size': 'var(--font-small)', padding: '8px', 'border-radius': '8px', border: '1px solid var(--border-subtle)', background: 'var(--surface-0, transparent)', color: 'var(--text-primary)', resize: 'vertical' }}
            />
          </label>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button style={BUTTON} disabled={busy() || note().trim() === ''} onClick={() => void review()}>
              {t('settings.error_reports.write_report')}
            </button>
            <button style={BUTTON} onClick={() => setWriting(false)}>
              {t('settings.error_reports.cancel')}
            </button>
          </div>
        </Show>

        <Show when={prepared()}>
          {(p) => (
            <>
              <div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-secondary)', 'font-weight': 'var(--font-weight-bold)' }}>
                {t('settings.error_reports.review_title')}
              </div>
              <pre
                tabindex="0"
                data-testid="error-report-review"
                style={{ margin: '0', 'max-height': '260px', overflow: 'auto', 'font-size': '11px', 'line-height': '1.45', color: 'var(--text-secondary)', 'white-space': 'pre-wrap', 'word-break': 'break-word' }}
              >
                {p().json}
              </pre>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button style={BUTTON} disabled={busy()} onClick={() => void confirm()}>
                  {t('settings.error_reports.confirm_send')}
                </button>
                <button style={BUTTON} onClick={() => void cancel()}>
                  {t('settings.error_reports.cancel')}
                </button>
              </div>
            </>
          )}
        </Show>

        <Show when={message()}>
          <div role="status" style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'line-height': '1.5', 'word-break': 'break-word' }}>
            {message()}
          </div>
        </Show>
      </div>
    </Show>
  );
};

export default ErrorReportsCard;
