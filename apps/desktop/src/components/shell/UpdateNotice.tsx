import { type Component, For, Show, createMemo, createSignal } from 'solid-js';
import { Portal } from 'solid-js/web';
import { t } from '../../i18n';
import {
  dismissUpdateNotice,
  formatProgress,
  installUpdate,
  updateError,
  updateNoticeVisible,
  updatePhase,
  updateProgress,
  updateStatus,
} from '../../store/updates';
import { parseReleaseNotes, sectionHeadingKey } from '../../lib/whats-new';
import { NOTICE_BUTTON, NOTICE_PRIMARY_BUTTON, noticeCardStyle, noticeCornerHost, asFlexItems } from '../../lib/notice-corner';
import InlineText from './InlineText';

/**
 * Non-modal notice (#111): an update is on offer. Sits in the same bottom-left
 * stack as the error report notice and looks like it.
 *
 * It only offers. "Update and restart" runs the existing path (`installUpdate`:
 * `update_install`, which downloads, verifies the signature and restarts, and
 * refuses if the offered version moved on); nothing installs by itself. "What's
 * new" unfolds the notes the updater already carries (`available.notes`).
 * "Later" hides it until the next launch or a check that finds another version.
 * The store's check is the only network use: this component never checks.
 */
const UpdateNotice: Component = () => {
  const [showNotes, setShowNotes] = createSignal(false);
  const offered = () => updateStatus()?.available ?? null;
  const busy = () => updatePhase() === 'downloading' || updatePhase() === 'installing';
  const sections = createMemo(() => parseReleaseNotes(offered()?.notes));

  const progressLine = () => {
    if (updatePhase() === 'installing') return t('settings.update.installing');
    const p = updateProgress();
    return t('settings.update.downloading', { progress: p ? formatProgress(p.downloaded, p.total) : '' });
  };

  return (
    <Portal mount={noticeCornerHost()} ref={asFlexItems}>
      <Show when={updateNoticeVisible() ? offered() : null} keyed>
        {(update) => (
          <div
            role="dialog"
            aria-modal="false"
            aria-label={t('update_notice.title', { version: update.version })}
            data-testid="update-notice"
            style={noticeCardStyle(1)}
          >
            <div style={{ 'font-size': 'var(--font-small)', 'font-weight': 'var(--font-weight-bold)', color: 'var(--text-primary)' }}>
              {t('update_notice.title', { version: update.version })}
            </div>
            <div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'line-height': '1.5' }}>
              {t('update_notice.body')}
            </div>
            <Show when={showNotes() && sections().length > 0}>
              <div
                data-update-notice-notes
                role="region"
                tabIndex={0}
                aria-label={t('settings.update.notes_label', { version: update.version })}
                style={{
                  'font-size': 'var(--font-caption)',
                  color: 'var(--text-secondary)',
                  'line-height': '1.5',
                  padding: '8px 10px',
                  background: 'rgba(255,255,255,0.04)',
                  'border-radius': '8px',
                  'max-height': '140px',
                  'overflow-y': 'auto',
                  'overscroll-behavior': 'contain',
                }}
              >
                <For each={sections()}>
                  {(section, i) => (
                    <div style={{ 'margin-top': i() === 0 ? '0' : '8px' }}>
                      <Show when={section.title}>
                        {(title) => (
                          <div style={{ 'font-weight': 'var(--font-weight-bold)', color: 'var(--accent-text)', 'text-transform': 'uppercase', 'letter-spacing': '0.06em', 'margin-bottom': '2px' }}>
                            {(() => {
                              const key = sectionHeadingKey(title());
                              return key ? t(key) : title();
                            })()}
                          </div>
                        )}
                      </Show>
                      <Show when={section.title !== null || section.items.length > 1} fallback={<div><InlineText text={section.items[0]} /></div>}>
                        <ul style={{ margin: '0', 'padding-left': '16px', 'list-style': 'disc outside' }}>
                          <For each={section.items}>{(item) => <li style={{ 'margin-top': '1px' }}><InlineText text={item} /></li>}</For>
                        </ul>
                      </Show>
                    </div>
                  )}
                </For>
              </div>
            </Show>
            <Show when={busy()}>
              <div role="status" style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>{progressLine()}</div>
            </Show>
            <Show when={!busy() && updateStatus()?.requires_privileges}>
              <div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-ghost)', 'line-height': '1.5' }}>
                {t('settings.update.privileges_note')}
              </div>
            </Show>
            <Show when={!busy() && updateError()}>
              <div role="status" style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'word-break': 'break-word' }}>
                {t('update_notice.failed', { error: updateError() ?? '' })}
              </div>
            </Show>
            <div style={{ display: 'flex', gap: '6px', 'flex-wrap': 'wrap' }}>
              <button
                style={{ ...NOTICE_PRIMARY_BUTTON, opacity: busy() ? '0.6' : '1', cursor: busy() ? 'wait' : 'pointer' }}
                disabled={busy()}
                title={t('settings.update.install_hint', { version: update.version })}
                onClick={() => void installUpdate()}
              >
                {t('update_notice.install')}
              </button>
              <Show when={sections().length > 0}>
                <button style={NOTICE_BUTTON} aria-expanded={showNotes()} onClick={() => setShowNotes(!showNotes())}>
                  {showNotes() ? t('update_notice.hide_notes') : t('update_notice.whats_new')}
                </button>
              </Show>
              <button style={{ ...NOTICE_BUTTON, opacity: busy() ? '0.6' : '1' }} disabled={busy()} onClick={dismissUpdateNotice}>
                {t('update_notice.later')}
              </button>
            </div>
          </div>
        )}
      </Show>
    </Portal>
  );
};

export default UpdateNotice;
