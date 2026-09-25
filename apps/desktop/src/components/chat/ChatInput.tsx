import { type Component, createSignal } from 'solid-js';
import { t } from '../../i18n';

interface ChatInputProps {
  onSend: (message: string) => void;
  disabled?: boolean;
}

const ChatInput: Component<ChatInputProps> = (props) => {
  const [value, setValue] = createSignal('');

  function send() {
    const trimmed = value().trim();
    if (!trimmed) return;
    props.onSend(trimmed);
    setValue('');
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  }

  return (
    <div class="shrink-0 border-t border-edge bg-surface px-4 py-3">
      <div class="flex items-center gap-3">
        <input
          type="text"
          placeholder={t('chatpanel.type_message')}
          value={value()}
          onInput={(e) => setValue(e.currentTarget.value)}
          onKeyDown={handleKeyDown}
          class="flex-1 rounded-lg bg-base border border-edge px-4 py-2.5 text-sm text-primary placeholder:text-muted outline-none focus:border-accent transition-colors"
        />
        <button
          onClick={send}
          disabled={!value().trim() || props.disabled}
          title={t('chatpanel.send_tip')}
          class="rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-40 disabled:cursor-not-allowed px-5 py-2.5 text-sm font-medium text-white transition-colors"
        >
          Send
        </button>
      </div>
    </div>
  );
};

export default ChatInput;
