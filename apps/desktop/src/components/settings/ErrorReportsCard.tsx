import { type Component, Show, createSignal, onMount } from 'solid-js';
import { t } from '../../i18n';
import { Button, Segmented } from '@astral/astral-ui';
import { isTauri } from '../../lib/platform';
import {
  errorReportsDismiss,
  errorReportsPrepareManual,
  errorReportsSend,
  errorReportsShareLogs,
  type ErrorReportsConsent,
  type PreparedErrorReport,
} from '../../lib/commands';
import { SettingsCallout, SettingsRow, type SettingsCalloutVariant } from './SettingsLayout';
import { errorReportsConsent, refreshErrorReports, sendVerdict, setConsent } from '../../store/error-reports';

const OPTIONS: readonly ErrorReportsConsent[] = ['ask', 'auto', 'never'];

interface Notice {
  variant: SettingsCalloutVariant;
  text: string;
  /** The raw technical text, kept under "Details". */
  raw?: string;
}

/**
 * Settings → General → Privacy → Error reports (#94): the consent choice, "Share logs…"
 * (a redacted zip saved by hand) and "Send a report…" (a note, sent now).
 * Desktop app only: the commands do not exist anywhere else. Renders rows for a
 * `SettingsGroup`, not a card of its own.
 */
const ErrorReportsCard: Component = () => {
  const [message, setMessage] = createSignal<Notice | null>(null);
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
      setMessage({ variant: 'danger', text: t('settings.error_reports.consent_failed'), raw: String(e) });
    }
  };

  const share = async () => {
    setBusy(true);
    try {
      const path = await errorReportsShareLogs();
      setMessage(path ? { variant: 'info', text: t('settings.error_reports.share_done', { path }) } : null);
    } catch (e) {
      setMessage({ variant: 'danger', text: t('settings.error_reports.share_failed_short'), raw: String(e) });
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
      setMessage({ variant: 'danger', text: t('settings.error_reports.send_failed_short'), raw: String(e) });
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
        setMessage({ variant: 'info', text: t('settings.error_reports.sent') });
        setPrepared(null);
        setWriting(false);
        setNote('');
      } else if (verdict === 'gone') {
        setMessage({ variant: 'info', text: t('settings.error_reports.gone') });
        setPrepared(null);
      } else {
        setMessage({ variant: 'danger', text: t('settings.error_reports.send_failed_short'), raw: out.error ?? undefined });
      }
    } catch (e) {
      setMessage({ variant: 'danger', text: t('settings.error_reports.send_failed_short'), raw: String(e) });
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

  const field = {
    'font-family': 'inherit',
    'font-size': 'var(--font-small)',
    padding: '8px',
    'border-radius': 'var(--radius-md)',
    border: '1px solid var(--border-default)',
    background: 'var(--surface-2)',
    color: 'var(--text-primary)',
    resize: 'vertical',
    width: '100%',
    'box-sizing': 'border-box',
  } as const;

  return (
    <Show when={isTauri()}>
      <SettingsRow
        data-testid="error-reports-card"
        stacked
        label={t('settings.error_reports')}
        description={t('settings.error_reports.summary')}
        details={t('settings.error_reports.hint')}
      >
        <Segmented<ErrorReportsConsent>
          aria-label={t('settings.error_reports')}
          value={errorReportsConsent()}
          onChange={(option) => void choose(option)}
          options={OPTIONS.map((option) => ({
            value: option,
            label: t(`settings.error_reports.${option}`),
            tip: t(`settings.error_reports.${option}_tip`),
          }))}
        />
      </SettingsRow>

      <SettingsRow label={t('settings.error_reports.actions')} description={t('settings.error_reports.actions_desc')}>
        <Button variant="secondary" size="sm" disabled={busy()} title={t('settings.error_reports.share_logs_hint')} onClick={() => void share()}>
          {t('settings.error_reports.share_logs')}
        </Button>
        <Button variant="secondary" size="sm" disabled={busy()} aria-expanded={writing()} onClick={() => setWriting(!writing())}>
          {t('settings.error_reports.send')}
        </Button>
      </SettingsRow>

      <Show when={writing() && !prepared()}>
        <SettingsRow stacked nested label={<label for="error-report-note">{t('settings.error_reports.note_label')}</label>}>
          <div style={{ display: 'flex', 'flex-direction': 'column', gap: 'var(--space-2)', width: '100%' }}>
            <textarea
              id="error-report-note"
              rows={3}
              maxLength={2000}
              placeholder={t('settings.error_reports.note_placeholder')}
              value={note()}
              onInput={(e) => setNote(e.currentTarget.value)}
              style={field}
            />
            <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
              <Button variant="secondary" size="sm" disabled={busy() || note().trim() === ''} onClick={() => void review()}>
                {t('settings.error_reports.write_report')}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setWriting(false)}>
                {t('settings.error_reports.cancel')}
              </Button>
            </div>
          </div>
        </SettingsRow>
      </Show>

      <Show when={prepared()}>
        {(p) => (
          <SettingsRow stacked nested label={t('settings.error_reports.review_title')}>
            <div style={{ display: 'flex', 'flex-direction': 'column', gap: 'var(--space-2)', width: '100%' }}>
              <pre
                tabindex="0"
                data-testid="error-report-review"
                style={{ margin: '0', 'max-height': '260px', overflow: 'auto', 'font-family': 'var(--font-mono)', 'font-size': '11px', 'line-height': '1.45', color: 'var(--text-secondary)', 'white-space': 'pre-wrap', 'word-break': 'break-word' }}
              >
                {p().json}
              </pre>
              <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
                <Button variant="secondary" size="sm" disabled={busy()} onClick={() => void confirm()}>
                  {t('settings.error_reports.confirm_send')}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => void cancel()}>
                  {t('settings.error_reports.cancel')}
                </Button>
              </div>
            </div>
          </SettingsRow>
        )}
      </Show>

      <Show when={message()}>
        {(m) => (
          <SettingsCallout variant={m().variant} details={m().raw}>
            {m().text}
          </SettingsCallout>
        )}
      </Show>
    </Show>
  );
};

export default ErrorReportsCard;
