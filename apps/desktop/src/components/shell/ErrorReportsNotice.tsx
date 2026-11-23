import { type Component, Show, createSignal } from 'solid-js';
import { Portal } from 'solid-js/web';
import { t } from '../../i18n';
import {
  closeReportView,
  dismissPending,
  errorReportJson,
  noticeVisible,
  errorReportViewIndex,
  pendingErrorReports,
  sendPending,
  viewNext,
  viewReport,
} from '../../store/error-reports';
import { ERROR_NOTICE_BOTTOM_PX, LAYER } from '../../lib/layers';

const BUTTON = {
  padding: '6px 10px',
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
 * Non-modal notice (#94): shown when the consent is `ask` and a report waits.
 * Send / Always send / Don't send / View, and View shows the exact JSON. Fixed
 * in a corner with `role="dialog"` so native webviews it crosses step aside
 * (see `store/native-occlusion.ts`); nothing else on the page is blocked.
 *
 * Stacked above the input row and placed clear of it (`lib/layers.ts`): at
 * z-index 1000, 16px from the bottom, the transparent input row took every
 * click on the buttons (#110).
 */
const ErrorReportsNotice: Component = () => {
  const [error, setError] = createSignal<string | null>(null);

  const send = async (always: boolean) => {
    setError(null);
    const failure = await sendPending(always);
    setError(failure === null ? null : t('error_reports.notice.send_failed', { error: failure }));
  };

  return (
    <Portal>
      <Show when={noticeVisible()}>
        <div
          role="dialog"
          aria-modal="false"
          aria-label={t('error_reports.notice.title')}
          data-testid="error-reports-notice"
          style={{
            position: 'fixed',
            right: '16px',
            bottom: `${ERROR_NOTICE_BOTTOM_PX}px`,
            'z-index': String(LAYER.errorReportsNotice),
            'max-width': '360px',
            padding: '14px 16px',
            'border-radius': '12px',
            background: 'var(--surface-2, var(--surface-1))',
            border: '1px solid var(--border-subtle)',
            'box-shadow': '0 8px 28px rgba(0,0,0,0.35)',
            display: 'flex',
            'flex-direction': 'column',
            gap: '8px',
          }}
        >
          <div style={{ 'font-size': 'var(--font-small)', 'font-weight': 'var(--font-weight-bold)', color: 'var(--text-primary)' }}>
            {t('error_reports.notice.title')}
          </div>
          <div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'line-height': '1.5' }}>
            {t('error_reports.notice.body', { count: String(pendingErrorReports().length) })}
          </div>
          <Show when={error()}>
            <div role="status" style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'word-break': 'break-word' }}>{error()}</div>
          </Show>
          <div style={{ display: 'flex', gap: '6px', 'flex-wrap': 'wrap' }}>
            <button style={{ ...BUTTON, background: 'var(--accent)', color: '#fff', 'border-color': 'transparent' }} onClick={() => void send(false)}>
              {t('error_reports.notice.send')}
            </button>
            <button style={BUTTON} onClick={() => void send(true)}>{t('error_reports.notice.always')}</button>
            <button style={BUTTON} onClick={() => void dismissPending()}>{t('error_reports.notice.dismiss')}</button>
            <button style={BUTTON} onClick={() => void viewReport()}>{t('error_reports.notice.view')}</button>
          </div>
        </div>
      </Show>
      <Show when={errorReportJson() !== null}>
        <div
          role="dialog"
          aria-modal="false"
          aria-label={t('error_reports.notice.view_title')}
          style={{
            position: 'fixed',
            right: '16px',
            bottom: `${ERROR_NOTICE_BOTTOM_PX}px`,
            'z-index': String(LAYER.errorReportsViewer),
            width: 'min(640px, calc(100vw - 32px))',
            'max-height': `min(70vh, calc(100vh - ${ERROR_NOTICE_BOTTOM_PX + 32}px))`,
            display: 'flex',
            'flex-direction': 'column',
            gap: '8px',
            padding: '14px 16px',
            'border-radius': '12px',
            background: 'var(--surface-2, var(--surface-1))',
            border: '1px solid var(--border-subtle)',
            'box-shadow': '0 8px 28px rgba(0,0,0,0.45)',
          }}
        >
          <div style={{ 'font-size': 'var(--font-small)', 'font-weight': 'var(--font-weight-bold)', color: 'var(--text-primary)' }}>
            {t('error_reports.notice.view_title')}
          </div>
          <pre
            tabindex="0"
            style={{ margin: '0', overflow: 'auto', 'font-size': '11px', 'line-height': '1.45', color: 'var(--text-secondary)', 'white-space': 'pre-wrap', 'word-break': 'break-word' }}
          >
            {errorReportJson()}
          </pre>
          <div style={{ display: 'flex', gap: '6px', 'align-items': 'center' }}>
            <Show when={pendingErrorReports().length > 1}>
              <button style={BUTTON} onClick={() => void viewNext(-1)}>{t('error_reports.notice.prev')}</button>
              <span style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>
                {t('error_reports.notice.position', { index: String(errorReportViewIndex() + 1), total: String(pendingErrorReports().length) })}
              </span>
              <button style={BUTTON} onClick={() => void viewNext(1)}>{t('error_reports.notice.next')}</button>
            </Show>
            <button style={BUTTON} onClick={closeReportView}>{t('error_reports.notice.close')}</button>
          </div>
        </div>
      </Show>
    </Portal>
  );
};

export default ErrorReportsNotice;
