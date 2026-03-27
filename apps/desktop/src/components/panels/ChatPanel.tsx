import { type Component, For, Show, createEffect, createSignal, onMount, onCleanup } from 'solid-js';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { chatStore } from '../../store/chat';
import { dataStore } from '../../store/data';
import { agentStatus } from '../../store/agent-status';
import { t } from '../../i18n';

interface Props {
  mode: 'sidebar' | 'bubble';
  onModeChange: (mode: 'sidebar' | 'bubble' | 'hidden') => void;
}

const ChatPanel: Component<Props> = (props) => {
  const [streaming, setStreaming] = createSignal(false);
  const [streamMsgId, setStreamMsgId] = createSignal<string | null>(null);
  let scrollRef: HTMLDivElement | undefined;
  const unlisteners: UnlistenFn[] = [];

  onMount(async () => {
    if (!(window as any).__TAURI_INTERNALS__ && !(window as any).__TAURI__) return;

    const u1 = await listen<{ token: string; done: boolean }>('agent:token', (e) => {
      if (!e.payload.done) {
        setStreaming(true);
        agentStatus.setStreaming();
        const id = streamMsgId();
        if (id) {
          const current = chatStore.messages.find((m) => m.id === id);
          chatStore.updateMessage(id, (current?.content || '') + e.payload.token);
        }
      } else { setStreaming(false); setStreamMsgId(null); agentStatus.setIdle(); }
    });
    unlisteners.push(u1);

    const u2 = await listen<{ text: string }>('agent:response', (e) => {
      const id = streamMsgId();
      if (id && e.payload.text) chatStore.updateMessage(id, e.payload.text);
      setStreaming(false); setStreamMsgId(null);
    });
    unlisteners.push(u2);

    const u3 = await listen<{ results: any[] }>('agent:action_result', (e) => {
      if (e.payload.results) {
        agentStatus.setFetching();
        for (const r of e.payload.results) {
          if (r.success && r.data) {
            const svcId = r.action?.service_id || r.action?.serviceId || 'unknown';
            const hints = { category: r.hints?.category, ...(r.hints?.rendering || {}) };
            dataStore.addRawData(svcId, r.data, hints);
          }
        }
      }
    });
    unlisteners.push(u3);

    const u5 = await listen<{ services: string[]; query: string }>('agent:searching', (e) => {
      agentStatus.setFetching();
      const svcs = e.payload.services.join(', ');
      const id = streamMsgId();
      if (id) chatStore.updateMessage(id, `Searching ${svcs} for "${e.payload.query}"...`);
    });
    unlisteners.push(u5);

    const u6 = await listen<{ query: string; status: string; domains?: string[]; count?: number }>('agent:discovering', (e) => {
      const id = streamMsgId();
      const { status: dStatus, domains, count } = e.payload;
      if (dStatus === 'searching') {
        agentStatus.setDiscovering();
        if (id) chatStore.updateMessage(id, `No connected services matched. Discovering UADP services...`);
      } else if (dStatus === 'probing' && domains) {
        agentStatus.setDiscovering(domains);
        if (id) chatStore.updateMessage(id, `Probing ${domains.slice(0, 3).join(', ')} for UADP...`);
      } else if (dStatus === 'found' && count) {
        agentStatus.setFetching();
        if (id) chatStore.updateMessage(id, `Discovered ${count} new UADP service${count > 1 ? 's' : ''}! Fetching data...`);
      } else if (dStatus === 'none_found') {
        if (id) chatStore.updateMessage(id, '');
      }
    });
    unlisteners.push(u6);

    const u4 = await listen<string>('agent:error', (e) => {
      chatStore.addMessage('assistant', `Error: ${e.payload}`);
      setStreaming(false); setStreamMsgId(null);
    });
    unlisteners.push(u4);
  });

  onCleanup(() => unlisteners.forEach((fn) => fn()));

  createEffect(() => {
    const _len = chatStore.messages.length;
    if (scrollRef) setTimeout(() => { if (scrollRef) scrollRef.scrollTop = scrollRef.scrollHeight; }, 50);
  });

  createEffect(() => {
    const msgs = chatStore.messages;
    const last = msgs[msgs.length - 1];
    if (last && last.role === 'assistant' && last.content === '') {
      setStreamMsgId(last.id);
      setStreaming(true);
    }
  });

  // Track message count to know which are "new"
  const [renderedCount, setRenderedCount] = createSignal(0);
  createEffect(() => {
    const len = chatStore.messages.length;
    // Delay updating so new messages trigger entrance animation
    setTimeout(() => setRenderedCount(len), 10);
  });

  return (
    <div style={{
      width: '280px',
      "flex-shrink": '0',
      display: 'flex',
      "flex-direction": 'column',
      background: 'var(--bg)',
      "border-left": '1px solid var(--border-subtle)',
      animation: 'chat-slide-in 300ms cubic-bezier(0.22, 1, 0.36, 1)',
    }}>
      {/* Header */}
      <div style={{
        height: '36px', "flex-shrink": '0',
        display: 'flex', "align-items": 'center', "justify-content": 'space-between',
        padding: '0 12px',
        background: 'var(--surface-1)',
        "border-bottom": '1px solid var(--border-subtle)',
      }}>
        <div style={{ display: 'flex', "align-items": 'center', gap: '6px' }}>
          <span style={{ "font-size": '12px', "font-weight": '500', color: 'var(--text-secondary)' }}>Chat</span>
          <Show when={streaming()}>
            <div style={{ display: 'flex', "align-items": 'center', gap: '2px' }}>
              <span class="dot-1" style={{ width: '3px', height: '3px', "border-radius": '50%', background: 'var(--accent)' }} />
              <span class="dot-2" style={{ width: '3px', height: '3px', "border-radius": '50%', background: 'var(--accent)' }} />
              <span class="dot-3" style={{ width: '3px', height: '3px', "border-radius": '50%', background: 'var(--accent)' }} />
            </div>
          </Show>
        </div>
        <div style={{ display: 'flex', gap: '2px' }}>
          <button
            style={{ width: '20px', height: '20px', display: 'flex', "align-items": 'center', "justify-content": 'center', background: 'none', border: 'none', color: 'var(--text-ghost)', cursor: 'pointer', "font-size": '9px' }}
            onClick={() => chatStore.clearMessages()}
            title="Clear chat"
          >&#x2298;</button>
          <button
            style={{ width: '20px', height: '20px', display: 'flex', "align-items": 'center', "justify-content": 'center', background: 'none', border: 'none', color: 'var(--text-ghost)', cursor: 'pointer', "font-size": '12px' }}
            onClick={() => props.onModeChange('hidden')}
          >&times;</button>
        </div>
      </div>

      {/* Messages */}
      <div
        ref={scrollRef}
        style={{
          flex: '1', "overflow-y": 'auto', padding: '12px',
          display: 'flex', "flex-direction": 'column', gap: '6px',
        }}
      >
        <Show
          when={chatStore.messages.length > 0}
          fallback={
            <div style={{ display: 'flex', "flex-direction": 'column', "align-items": 'center', "justify-content": 'center', height: '100%', gap: '8px' }}>
              <div class="animate-orb" style={{ width: '20px', height: '20px', "border-radius": '50%', background: 'var(--accent)', opacity: '0.3' }} />
              <span style={{ "font-size": '11px', color: 'var(--text-ghost)' }}>{t('chat.empty')}</span>
            </div>
          }
        >
          <For each={chatStore.messages}>
            {(msg, idx) => {
              const isUser = msg.role === 'user';
              const isStreaming = () => streaming() && streamMsgId() === msg.id;
              const isEmpty = () => !msg.content;
              const isNew = () => idx() >= renderedCount() - 2; // Last 2 messages are "new"

              return (
                <div
                  class={isNew() ? (isUser ? 'chat-msg-user-enter' : 'chat-msg-ai-enter') : ''}
                  style={{
                    display: 'flex',
                    "justify-content": isUser ? 'flex-end' : 'flex-start',
                  }}
                >
                  {/* AI avatar dot */}
                  <Show when={!isUser}>
                    <div style={{
                      width: '18px', height: '18px', "flex-shrink": '0', "margin-right": '6px', "margin-top": '2px',
                      display: 'flex', "align-items": 'center', "justify-content": 'center',
                    }}>
                      <div
                        class={isStreaming() ? 'animate-orb' : ''}
                        style={{
                          width: '6px', height: '6px', "border-radius": '50%',
                          background: 'var(--accent)',
                          opacity: isStreaming() ? '1' : '0.4',
                          transition: 'opacity 0.3s ease',
                        }}
                      />
                    </div>
                  </Show>

                  <div
                    class={isStreaming() ? 'streaming-cursor' : ''}
                    style={{
                      "max-width": '85%',
                      padding: isEmpty() ? '10px 14px' : '8px 12px',
                      "font-size": '11px',
                      "line-height": '1.6',
                      "word-break": 'break-word',
                      "white-space": 'pre-wrap',
                      background: isUser
                        ? 'rgba(255,122,61,0.12)'
                        : isStreaming()
                        ? 'rgba(255,255,255,0.05)'
                        : 'var(--surface-1)',
                      color: isUser ? 'var(--text-primary)' : 'var(--text-secondary)',
                      border: isUser
                        ? '1px solid rgba(255,122,61,0.2)'
                        : isStreaming()
                        ? '1px solid rgba(255,122,61,0.15)'
                        : '1px solid var(--border-subtle)',
                      "border-radius": isUser ? '12px 12px 2px 12px' : '2px 12px 12px 12px',
                      "box-shadow": isStreaming()
                        ? '0 0 12px rgba(255,122,61,0.08)'
                        : '0 1px 3px rgba(0,0,0,0.1)',
                      transition: 'border-color 0.3s ease, box-shadow 0.3s ease, background 0.3s ease',
                    }}
                  >
                    {msg.content || ''}
                    {/* Thinking/building indicator */}
                    <Show when={isEmpty() && !isUser}>
                      <div style={{ display: 'flex', "align-items": 'center', gap: '8px' }}>
                        <div class="shimmer" style={{
                          width: '100%', height: '8px', "border-radius": '4px',
                          opacity: '0.6',
                        }} />
                      </div>
                      <div class="shimmer" style={{
                        width: '70%', height: '8px', "border-radius": '4px', "margin-top": '6px',
                        opacity: '0.4',
                      }} />
                    </Show>
                  </div>
                </div>
              );
            }}
          </For>
        </Show>
      </div>
    </div>
  );
};

export default ChatPanel;
