import { type Component, createSignal } from 'solid-js';
import { invoke } from '@tauri-apps/api/core';
import { chatStore } from '../../store/chat';

const CommandBar: Component = () => {
  const [value, setValue] = createSignal('');
  const [focused, setFocused] = createSignal(false);
  const [processing, setProcessing] = createSignal(false);
  let inputRef: HTMLInputElement | undefined;

  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
      e.preventDefault();
      inputRef?.focus();
    }
  });

  async function handleSubmit() {
    const content = value().trim();
    if (!content || processing()) return;
    setValue('');
    setProcessing(true);
    chatStore.addMessage('user', content);
    chatStore.addMessage('assistant', '');
    try {
      await invoke('agent_send_text', { content, agentId: 'default' });
    } catch (e) {
      chatStore.addMessage('assistant', `Error: ${e}`);
    } finally {
      setProcessing(false);
    }
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSubmit(); }
    if (e.key === 'Escape') { setValue(''); inputRef?.blur(); }
  }

  return (
    <div
      class="shrink-0 h-12 flex items-center px-4 transition-colors duration-200"
      style={{
        background: focused() ? 'var(--c-surface)' : 'var(--c-base)',
        "border-bottom": focused() ? '1px solid rgba(240,192,64,0.3)' : '1px solid var(--c-edge)',
      }}
    >
      <span
        class="mono text-xs mr-3 select-none transition-colors"
        style={{ color: processing() ? 'var(--c-accent)' : 'rgba(240,192,64,0.5)' }}
      >
        &gt;
      </span>

      <input
        ref={inputRef}
        type="text"
        placeholder="Ask Astral anything... (Ctrl+K)"
        value={value()}
        onInput={(e) => setValue(e.currentTarget.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onKeyDown={handleKeyDown}
        disabled={processing()}
        style={{
          background: 'transparent',
          color: 'var(--c-primary)',
          "font-size": '15px',
          "font-weight": '500',
          border: 'none',
          outline: 'none',
          flex: '1',
          "font-family": "'Space Grotesk', system-ui, sans-serif",
        }}
      />

      <div class="flex items-center gap-2 mono text-[11px]" style={{ color: 'var(--c-dim)' }}>
        <span class="w-1.5 h-1.5 rounded-full" style={{ background: 'var(--c-ok)' }} />
        <span>cosmos</span>
      </div>
    </div>
  );
};

export default CommandBar;
