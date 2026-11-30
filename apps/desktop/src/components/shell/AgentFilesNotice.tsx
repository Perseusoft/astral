import { type Component, Show } from 'solid-js';
import { Portal } from 'solid-js/web';
import { t } from '../../i18n';
import {
  agentFilesBusy,
  agentFilesFailure,
  agentFilesNoticeVisible,
  agentFilesUpdated,
  dismissAgentFiles,
  updateAgentFiles,
  updatedMessageKey,
} from '../../store/agent-files';
import { NOTICE_BUTTON, NOTICE_PRIMARY_BUTTON, noticeCardStyle, noticeCornerHost, asFlexItems } from '../../lib/notice-corner';

/**
 * Non-modal notice (#167) in the bottom-left corner stack, after the error
 * report and update notices. After a refresh on startup it says what Astral
 * did ("Updated the Claude Code skill with what's new in 0.2.12"); when a
 * managed file is still old (auto-update off, or a write failed) it offers
 * Update. The card carries `role="dialog"` and `data-native-occluder` so native
 * webviews it crosses step aside, like the other corner notices.
 */
const AgentFilesNotice: Component = () => (
  <Portal mount={noticeCornerHost()} ref={asFlexItems}>
    <Show when={agentFilesNoticeVisible()}>
      <div
        role="dialog"
        aria-modal="false"
        data-native-occluder
        aria-label={t(agentFilesUpdated() ? 'agent_files.updated.title' : 'agent_files.outdated.title')}
        data-testid="agent-files-notice"
        style={noticeCardStyle(2)}
      >
        <div style={{ 'font-size': 'var(--font-small)', 'font-weight': 'var(--font-weight-bold)', color: 'var(--text-primary)' }}>
          {t(agentFilesUpdated() ? 'agent_files.updated.title' : 'agent_files.outdated.title')}
        </div>
        <div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'line-height': '1.5' }}>
          <Show when={agentFilesUpdated()} fallback={t('agent_files.outdated.body')}>
            {(u) => (
              <>
                <div>{t(updatedMessageKey(u()), { version: u().version })}</div>
                <Show when={u().failed > 0}>
                  <div>{t('agent_files.updated.failed', { count: String(u().failed) })}</div>
                </Show>
              </>
            )}
          </Show>
        </div>
        <Show when={agentFilesFailure()}>
          <div role="status" style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'word-break': 'break-word' }}>
            {t('agent_files.outdated.failed', { error: agentFilesFailure() ?? '' })}
          </div>
        </Show>
        <div style={{ display: 'flex', gap: '6px', 'flex-wrap': 'wrap' }}>
          <Show when={!agentFilesUpdated()}>
            <button style={NOTICE_PRIMARY_BUTTON} disabled={agentFilesBusy()} onClick={() => void updateAgentFiles()}>
              {t(agentFilesBusy() ? 'agent_files.outdated.busy' : 'agent_files.outdated.update')}
            </button>
          </Show>
          <button style={NOTICE_BUTTON} onClick={dismissAgentFiles}>{t('agent_files.dismiss')}</button>
        </div>
      </div>
    </Show>
  </Portal>
);

export default AgentFilesNotice;
