import { type Component, For, Show, createEffect, createSignal, onMount, onCleanup } from 'solid-js';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { chatStore } from '../../store/chat';
import { dataStore } from '../../store/data';
import { t } from '../../i18n';
import { asContentLanguageReport } from '../../lib/content-language';

interface AgentPanelProps { onClose: () => void }

const AgentPanel: Component<AgentPanelProps> = (props) => {
  const [streaming, setStreaming] = createSignal(false);
  const [streamMsgId, setStreamMsgId] = createSignal<string | null>(null);
  let scrollRef: HTMLDivElement | undefined;
  let resizeObs: ResizeObserver | undefined;
  const unlisteners: UnlistenFn[] = [];

  function attachAutoScroll() {
    if (!scrollRef || typeof ResizeObserver === 'undefined') return;
    const el = scrollRef;
    resizeObs?.disconnect();
    resizeObs = new ResizeObserver(() => {
      const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
      if (distanceFromBottom > 120) return;
      el.scrollTop = el.scrollHeight;
    });
    const inner = el.firstElementChild as Element | null;
    if (inner) resizeObs.observe(inner);
    resizeObs.observe(el);
  }

  onMount(async () => {
    const u1 = await listen<{ token: string; done: boolean }>('agent:token', (e) => {
      if (!e.payload.done) {
        setStreaming(true);
        const id = streamMsgId();
        if (id) {
          const current = chatStore.messages.find((m) => m.id === id);
          chatStore.updateMessage(id, (current?.content || '') + e.payload.token);
        }
      } else { setStreaming(false); setStreamMsgId(null); }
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
        let count = 0;
        for (const r of e.payload.results) {
          if (r.success && r.data) {
            dataStore.addRawData(
              r.action?.service_id || r.action?.serviceId || 'unknown',
              r.data,
              undefined,
              undefined,
              asContentLanguageReport(r.language),
              r.publisher,
              // §18 — see the note at the same call in ChatPanel.
              { navigation: r.navigation, i18n: r.i18n, contentLanguages: r.content_languages },
            );
            count++;
          }
        }
        if (count > 0) chatStore.addMessage('assistant', t('agent.results_loaded', { count: String(count) }));
      }
    });
    unlisteners.push(u3);

    const u4 = await listen<string>('agent:error', (e) => {
      chatStore.addMessage('assistant', `Error: ${e.payload}`);
      setStreaming(false); setStreamMsgId(null);
    });
    unlisteners.push(u4);
  });

  onCleanup(() => { unlisteners.forEach((fn) => fn()); resizeObs?.disconnect(); });

  createEffect(() => {
    const msgs = chatStore.messages;
    const _len = msgs.length;
    const _last = msgs[msgs.length - 1]?.content;
    if (scrollRef) {
      queueMicrotask(() => { if (scrollRef) scrollRef.scrollTop = scrollRef.scrollHeight; });
    }
  });
  createEffect(() => {
    const msgs = chatStore.messages;
    const last = msgs[msgs.length - 1];
    if (last && last.role === 'assistant' && last.content === '') { setStreamMsgId(last.id); setStreaming(true); }
  });

  return (
    <div class="animate-slide-up" style={{ background: 'var(--c-surface)', "border-top": '1px solid var(--c-edge)' }}>
      {/* Header */}
      <div class="flex items-center justify-between px-4 py-2" style={{ "border-bottom": '1px solid rgba(30,30,42,0.5)' }}>
        <div class="flex items-center gap-3">
          <span class="mono text-[11px] font-semibold tracking-wider" style={{ color: 'var(--c-accent)' }}>AGENT</span>
          <Show when={streaming()}>
            <span class="flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--c-dim)' }}>
              <span class="w-1.5 h-1.5 rounded-full animate-pulse-glow" style={{ background: 'var(--c-accent)' }} />
              streaming...
            </span>
          </Show>
        </div>
        <div class="flex items-center gap-2">
          <span class="mono text-[10px]" style={{ color: 'var(--c-dim)' }}>Ctrl+J</span>
          <button
            onClick={props.onClose}
            title={t('agentpanel.collapse')}
            aria-label={t('agentpanel.collapse')}
            class="w-6 h-6 rounded flex items-center justify-center transition-all"
            style={{ color: 'var(--c-dim)' }}
            onMouseEnter={(e) => { e.currentTarget.style.color = 'var(--c-primary)'; e.currentTarget.style.background = 'var(--c-hover)'; }}
            onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--c-dim)'; e.currentTarget.style.background = 'transparent'; }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 9l6 6 6-6" /></svg>
          </button>
        </div>
      </div>

      {/* Activity log */}
      <div ref={(el) => { scrollRef = el; attachAutoScroll(); }} class="max-h-[200px] overflow-y-auto px-4 py-2 space-y-1">
        <Show
          when={chatStore.messages.length > 0}
          fallback={<p class="mono text-[12px] py-2" style={{ color: 'var(--c-dim)' }}>waiting for input...</p>}
        >
          <For each={chatStore.messages}>
            {(msg) => (
              <div class="flex gap-3 py-0.5">
                <span
                  class="mono text-[11px] shrink-0 w-7 pt-0.5"
                  style={{ color: msg.role === 'user' ? 'var(--c-accent)' : 'var(--c-dim)' }}
                >
                  {msg.role === 'user' ? 'you' : 'ast'}
                </span>
                <p
                  class={`text-[13px] leading-relaxed whitespace-pre-wrap break-words min-w-0 ${streaming() && streamMsgId() === msg.id ? 'streaming-cursor' : ''}`}
                  style={{ color: msg.role === 'user' ? 'var(--c-primary)' : 'var(--c-muted)' }}
                >
                  {msg.content || '\u00A0'}
                </p>
              </div>
            )}
          </For>
        </Show>
      </div>
    </div>
  );
};

export default AgentPanel;
