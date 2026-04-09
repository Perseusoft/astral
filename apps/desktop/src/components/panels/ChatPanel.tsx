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
    const hasTauri = !!(window as any).__TAURI_INTERNALS__ || !!(window as any).__TAURI__;
    console.log('[ChatPanel] onMount, hasTauri:', hasTauri);
    if (!hasTauri) return;

    const u1 = await listen<{ token: string; done: boolean }>('agent:token', (e) => {
      console.log('[ChatPanel] agent:token received, done:', e.payload.done);
      if (!e.payload.done) {
        setStreaming(true);
        agentStatus.setStreaming();
        const id = streamMsgId();
        if (id) {
          const current = chatStore.messages.find((m) => m.id === id);
          chatStore.updateMessage(id, (current?.content || '') + e.payload.token);
        }
      }
      // Note: don't clear streamMsgId here — agent:response will handle it.
      // The done:true token arrives BEFORE agent:response in non-streaming flows.
    });
    unlisteners.push(u1);

    const thinkingPhrases = ['Thinking...', 'Thinking deeply...', 'Searching services...', 'Still working on it...', 'Processing multiple sources...', 'Searching', ''];

    const u2 = await listen<{ text: string; usage?: { prompt_tokens: number; completion_tokens: number } }>('agent:response', (e) => {
      console.log('[ChatPanel] agent:response received:', e.payload.text?.slice(0, 80), 'streamMsgId:', streamMsgId());
      if (!e.payload.text) return;

      // Find the target message
      const id = streamMsgId();
      const targetId = id
        ?? chatStore.messages.filter(m => m.role === 'assistant').pop()?.id;

      if (targetId) {
        // Only update if the current content is empty/thinking — don't overwrite
        // a good contextual message from agent:action_result with a generic LLM response
        const current = chatStore.messages.find(m => m.id === targetId);
        const currentContent = current?.content ?? '';
        const isPlaceholder = !currentContent || thinkingPhrases.some(p => currentContent.startsWith(p));
        const isGeneric = e.payload.text.includes('Check the panels') || e.payload.text === 'Done.';

        // If current message already has real content and the new response is generic, skip it
        if (!isPlaceholder && isGeneric) {
          setStreaming(false); setStreamMsgId(null); agentStatus.setIdle();
          return;
        }

        const pu = e.payload.usage as any;
        const usage = pu ? {
          prompt_tokens: pu.prompt_tokens ?? 0,
          completion_tokens: pu.completion_tokens ?? 0,
          total_tokens: pu.total_tokens ?? ((pu.prompt_tokens ?? 0) + (pu.completion_tokens ?? 0)),
          cost_usd: pu.cost_usd,
          model: pu.model,
          search_mode: pu.search_mode,
          response_time_ms: pu.response_time_ms,
          result_count: pu.result_count,
        } : undefined;
        chatStore.updateMessage(targetId, e.payload.text, usage);
      }
      setStreaming(false); setStreamMsgId(null);
      agentStatus.setIdle();
    });
    unlisteners.push(u2);

    const u3 = await listen<{ results: any[] }>('agent:action_result', (e) => {
      console.log('[ChatPanel] agent:action_result received!', e.payload.results?.length, 'results');
      console.log('[ChatPanel] payload:', JSON.stringify(e.payload).slice(0, 500));
      if (e.payload.results) {
        agentStatus.setFetching();
        const services: string[] = [];
        let totalItems = 0;
        for (const r of e.payload.results) {
          if (r.success && r.data) {
            const svcId = r.service || (typeof r.action === 'string' ? r.action : r.action?.service_id) || 'unknown';
            const hints = { category: r.hints?.category, ...(r.hints?.rendering || {}) };
            dataStore.addRawData(svcId, r.data, hints);
            services.push(svcId);
            const items = Array.isArray(r.data) ? r.data : (r.data?.items ?? [r.data]);
            totalItems += Array.isArray(items) ? items.length : 1;
          }
        }
        // Update chat with a friendly summary — find target message
        const id = streamMsgId()
          ?? chatStore.messages.filter(m => m.role === 'assistant').pop()?.id;
        if (id && services.length > 0) {
          const uniqueSvcs = [...new Set(services)];
          const svcNames = uniqueSvcs.map(s => s.charAt(0).toUpperCase() + s.slice(1));

          // Build a friendly, context-aware message
          let summary = '';
          if (totalItems === 0) {
            summary = `I checked ${svcNames.join(' and ')} but couldn't find anything matching that. Try rephrasing or I can search other services!`;
          } else {
            const itemWord = totalItems === 1 ? 'result' : 'results';
            const greeting = totalItems > 5 ? 'Great news!' : 'Here you go!';
            summary = `${greeting} I found ${totalItems} ${itemWord} on ${svcNames.join(' and ')}. Check out the panels on the left`;

            // Add contextual suggestions based on services
            if (uniqueSvcs.includes('stream') && !uniqueSvcs.includes('market')) {
              summary += ` — want me to check Market for prices too?`;
            } else if (uniqueSvcs.includes('market') && !uniqueSvcs.includes('herald')) {
              summary += ` — I can also search Herald for reviews if you want.`;
            } else if (uniqueSvcs.includes('herald') && !uniqueSvcs.includes('stream')) {
              summary += ` — want me to find related videos on Stream?`;
            } else if (uniqueSvcs.includes('orbit') && !uniqueSvcs.includes('zinc')) {
              summary += ` — I can also check Zinc for recent payments.`;
            } else {
              summary += `.`;
            }
          }

          // Estimate usage based on response size
          const responseJson = JSON.stringify(e.payload.results);
          const estimatedTokens = Math.ceil(responseJson.length / 4);
          const usage = {
            prompt_tokens: Math.ceil(estimatedTokens * 0.3),
            completion_tokens: Math.ceil(estimatedTokens * 0.7),
            total_tokens: estimatedTokens,
            services_called: uniqueSvcs,
          };

          chatStore.updateMessage(id, summary, usage);
          setStreaming(false);
          setStreamMsgId(null);
          agentStatus.setIdle();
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
          {/* Session totals */}
          <Show when={chatStore.totalTokens > 0}>
            <span style={{
              "font-size": '9px', color: 'var(--text-muted)',
              "margin-left": '6px', "font-family": 'ui-monospace, monospace',
            }}>
              {chatStore.totalTokens.toLocaleString()} tok
              <Show when={chatStore.totalCost > 0}>
                {` · $${chatStore.totalCost.toFixed(4)}`}
              </Show>
            </span>
          </Show>
        </div>
        <div style={{ display: 'flex', gap: '2px' }}>
          <button
            class="icon-btn"
            aria-label="Clear chat"
            style={{ width: '20px', height: '20px', "font-size": '9px' }}
            onClick={() => chatStore.clearMessages()}
            title="Clear chat"
          >&#x2298;</button>
          <button
            class="icon-btn"
            aria-label="Hide chat"
            style={{ width: '20px', height: '20px', "font-size": '12px' }}
            onClick={() => props.onModeChange('hidden')}
            title="Hide chat"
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

                  {/* Column wrapper: bubble + usage footer */}
                  <div style={{ display: 'flex', "flex-direction": 'column', "max-width": '85%' }}>
                    <div
                      class={isStreaming() ? 'streaming-cursor' : ''}
                      style={{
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

                    {/* Usage footer below bubble */}
                    <Show when={!isUser && msg.usage}>
                      <span style={{
                        "font-size": '9px',
                        color: 'var(--text-secondary)',
                        "margin-top": '3px',
                        "padding-left": '2px',
                        opacity: '0.7',
                      }}>
                        <Show when={msg.usage!.search_mode}>
                          <span style={{
                            color: msg.usage!.search_mode === 'uadp' ? 'var(--accent)' : '#00C9DB',
                            "font-weight": '600',
                          }}>
                            {msg.usage!.search_mode === 'uadp' ? 'UADP' : 'WEB'}
                          </span>
                          {' \u00B7 '}
                        </Show>
                        {msg.usage!.total_tokens.toLocaleString()} tokens
                        <Show when={msg.usage!.cost_usd !== undefined && msg.usage!.cost_usd! > 0}>
                          {` \u00B7 $${msg.usage!.cost_usd!.toFixed(6)}`}
                        </Show>
                        <Show when={msg.usage!.response_time_ms}>
                          {` \u00B7 ${(msg.usage!.response_time_ms! / 1000).toFixed(1)}s`}
                        </Show>
                        <Show when={msg.usage!.model}>
                          {` \u00B7 ${msg.usage!.model}`}
                        </Show>
                        <Show when={msg.usage!.services_called && msg.usage!.services_called!.length > 0}>
                          {` \u00B7 ${msg.usage!.services_called!.length} service${msg.usage!.services_called!.length !== 1 ? 's' : ''}`}
                          {' \u00B7 '}
                          <span
                            style={{ cursor: 'pointer', "text-decoration": 'underline', color: 'var(--accent)' }}
                            onClick={() => {
                              // Re-submit the original query to reopen panels
                              const userMsg = chatStore.messages.find(m => m.timestamp < msg.timestamp && m.role === 'user');
                              if (userMsg) {
                                window.dispatchEvent(new CustomEvent('astral:submit-query', { detail: { text: userMsg.content } }));
                              }
                            }}
                          >reopen</span>
                        </Show>
                        <Show when={msg.usage!.result_count}>
                          {` \u00B7 ${msg.usage!.result_count} results`}
                        </Show>
                        <Show when={msg.usage!.pages_crawled !== undefined && msg.usage!.pages_crawled! > 0}>
                          {` \u00B7 ${msg.usage!.pages_crawled} pages crawled`}
                        </Show>
                        <Show when={msg.usage!.search_queries && msg.usage!.search_queries!.length > 0}>
                          {` \u00B7 ${msg.usage!.search_queries!.length} search${msg.usage!.search_queries!.length !== 1 ? 'es' : ''}`}
                        </Show>
                      </span>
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
