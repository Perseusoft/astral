/**
 * The inline confirmation the browsing agent asks for (#22): what it is about
 * to do, on which site, and Allow / Decline. Decline is focused first and is
 * the primary-looking button, so pressing Enter on open never allows. The
 * summary carries words from the page, so it is text, never HTML or markdown.
 */

import { type Component, For, Show, createEffect } from 'solid-js';

import { t } from '../../i18n';
import { chatConfirms, respondToConfirm, type ConfirmEntry } from '../../store/chat-confirm';

const BROWSE = '#00C9DB';

const button = {
  height: '24px',
  padding: '0 12px',
  'border-radius': '6px',
  'font-size': '11px',
  'font-weight': '600',
  'font-family': 'inherit',
  cursor: 'pointer',
} as const;

const Prompt: Component<{ entry: ConfirmEntry }> = (props) => {
  let decline: HTMLButtonElement | undefined;
  createEffect(() => decline?.focus());
  const titleId = () => `chat-confirm-${props.entry.id}-title`;
  const descId = () => `chat-confirm-${props.entry.id}-desc`;
  return (
    <div
      role="alertdialog"
      aria-labelledby={titleId()}
      aria-describedby={descId()}
      data-chat-confirm={props.entry.id}
      style={{ display: 'flex', 'flex-direction': 'column', gap: '6px', padding: '8px 10px', border: `1px solid ${BROWSE}55`, background: `${BROWSE}0D`, 'border-radius': '8px' }}
    >
      <div id={titleId()} style={{ 'font-size': '10.5px', 'font-weight': '700', color: BROWSE }}>
        {t('chat.confirm.title')}
      </div>
      <div id={descId()} data-chat-confirm-summary style={{ 'font-size': '11.5px', color: 'var(--text-primary)', 'word-break': 'break-word', 'white-space': 'pre-wrap' }}>
        {props.entry.summary}
      </div>
      <Show when={props.entry.origin}>
        <div data-chat-confirm-origin class="mono" style={{ 'font-size': '10px', color: 'var(--text-muted)', 'word-break': 'break-all' }}>
          {t('chat.confirm.origin', { origin: props.entry.origin ?? '' })}
        </div>
      </Show>
      <div style={{ display: 'flex', gap: '8px' }}>
        <button
          type="button"
          ref={decline}
          data-chat-confirm-decline
          onClick={() => void respondToConfirm(props.entry.id, false)}
          style={{ ...button, border: `1px solid ${BROWSE}`, background: BROWSE, color: '#04181b' }}
        >
          {t('chat.confirm.decline')}
        </button>
        <button
          type="button"
          data-chat-confirm-allow
          onClick={() => void respondToConfirm(props.entry.id, true)}
          style={{ ...button, border: '1px solid var(--border-subtle)', background: 'transparent', color: 'var(--text-secondary)' }}
        >
          {t('chat.confirm.allow')}
        </button>
      </div>
    </div>
  );
};

const Outcome: Component<{ entry: ConfirmEntry }> = (props) => (
  <div role="status" data-chat-confirm-outcome={props.entry.state} style={{ 'font-size': '10px', color: 'var(--text-ghost)' }}>
    {t(`chat.confirm.${props.entry.state}` as 'chat.confirm.allowed')}
    {' · '}
    <span class="mono">{props.entry.tool}</span>
  </div>
);

const ChatConfirm: Component = () => (
  <Show when={chatConfirms().length > 0}>
    <div data-chat-confirms style={{ display: 'flex', 'flex-direction': 'column', gap: '8px' }}>
      <For each={chatConfirms()}>
        {(entry) => (
          <Show when={entry.state === 'pending'} fallback={<Outcome entry={entry} />}>
            <Prompt entry={entry} />
          </Show>
        )}
      </For>
    </div>
  </Show>
);

export default ChatConfirm;
