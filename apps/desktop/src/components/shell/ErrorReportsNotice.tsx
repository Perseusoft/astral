import { type Component, Show, createEffect, createSignal, on, onCleanup } from 'solid-js';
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
import { LAYER, NOTICE_CORNER_BOTTOM_PX } from '../../lib/layers';
import { NOTICE_BUTTON, NOTICE_PRIMARY_BUTTON, noticeCardStyle, noticeCornerHost, asFlexItems } from '../../lib/notice-corner';

const BUTTON = NOTICE_BUTTON;

/**
 * Non-modal notice (#94): shown when the consent is `ask` and a report waits.
 * Send / Always send / Don't send / View, and View shows the exact JSON. Fixed
 * in a corner. The card carries `role="dialog"` and `data-native-occluder` so
 * native webviews it crosses step aside (`store/native-occlusion.ts`); the card
 * itself is not `position: fixed` (the corner host is), so the explicit flag is
 * what gets it tracked. Nothing else on the page is blocked.
 *
 * The viewer (no backdrop, closes only by its own button) is marked
 * `data-native-shell` so live pages mask it out instead of painting over it
 * (#185); it is not a blocker because nothing outside it is modal.
 *
 * Mounted into the bottom-left corner stack (`lib/notice-corner.ts`), above
 * the input row and clear of it (`lib/layers.ts`): at z-index 1000, 16px from
 * the bottom, the transparent input row took every click on the buttons (#110).
 */
const ErrorReportsNotice: Component = () => {
  const [error, setError] = createSignal<string | null>(null);

  const send = async (always: boolean) => {
    setError(null);
    const failure = await sendPending(always);
    setError(failure === null ? null : t('error_reports.notice.send_failed', { error: failure }));
  };

  // Transient "Copied" feedback; reset whenever another report is shown.
  const [copyState, setCopyState] = createSignal<'idle' | 'copied' | 'failed'>('idle');
  let copyTimer: ReturnType<typeof setTimeout> | undefined;
  const flashCopy = (state: 'copied' | 'failed') => {
    setCopyState(state);
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => setCopyState('idle'), 1500);
  };
  createEffect(on(errorReportJson, () => { clearTimeout(copyTimer); setCopyState('idle'); }, { defer: true }));
  onCleanup(() => clearTimeout(copyTimer));
  const copyReport = async () => {
    const text = errorReportJson();
    if (text === null) return;
    try {
      await navigator.clipboard.writeText(text);
      flashCopy('copied');
    } catch {
      flashCopy('failed');
    }
  };

  const dismiss = async () => {
    setError(null);
    const failure = await dismissPending();
    setError(failure === null ? null : t('error_reports.notice.dismiss_failed', { error: failure }));
  };

  return (
    <>
      <Portal mount={noticeCornerHost()} ref={asFlexItems}>
      <Show when={noticeVisible()}>
        <div
          role="dialog"
          aria-modal="false"
          data-native-occluder
          aria-label={t('error_reports.notice.title')}
          data-testid="error-reports-notice"
          style={noticeCardStyle(0)}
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
            <button style={NOTICE_PRIMARY_BUTTON} onClick={() => void send(false)}>
              {t('error_reports.notice.send')}
            </button>
            <button style={BUTTON} onClick={() => void send(true)}>{t('error_reports.notice.always')}</button>
            <button style={BUTTON} onClick={() => void dismiss()}>{t('error_reports.notice.dismiss')}</button>
            <button style={BUTTON} onClick={() => void viewReport()}>{t('error_reports.notice.view')}</button>
          </div>
        </div>
      </Show>
      </Portal>
      <Portal>
      <Show when={errorReportJson() !== null}>
        <div
          role="dialog"
          aria-modal="false"
          aria-label={t('error_reports.notice.view_title')}
          data-testid="error-report-viewer"
          data-native-shell
          style={{
            position: 'fixed',
            left: '16px',
            bottom: `${NOTICE_CORNER_BOTTOM_PX}px`,
            'z-index': String(LAYER.errorReportsViewer),
            width: 'min(640px, calc(100vw - 32px))',
            'max-height': `min(70vh, calc(100vh - ${NOTICE_CORNER_BOTTOM_PX + 32}px))`,
            display: 'flex',
            'flex-direction': 'column',
            gap: '8px',
            padding: '14px 16px',
            'border-radius': '12px',
            background: 'linear-gradient(var(--surface-2), var(--surface-2)), var(--bg)',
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
            <button
              style={BUTTON}
              aria-label={t('error_reports.notice.copy_aria')}
              data-testid="error-report-copy"
              onClick={() => void copyReport()}
            >
              {copyState() === 'copied'
                ? t('error_reports.notice.copied')
                : copyState() === 'failed'
                  ? t('error_reports.notice.copy_failed')
                  : t('error_reports.notice.copy')}
            </button>
            <button style={BUTTON} onClick={closeReportView}>{t('error_reports.notice.close')}</button>
          </div>
        </div>
      </Show>
      </Portal>
    </>
  );
};

export default ErrorReportsNotice;
