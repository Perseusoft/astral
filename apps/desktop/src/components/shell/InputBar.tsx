import { type Component, createSignal, Show, onMount, onCleanup } from 'solid-js';
import { chatStore } from '../../store/chat';
import { dataStore } from '../../store/data';
import { agentStatus } from '../../store/agent-status';
import { t } from '../../i18n';
import { isTauri } from '../../lib/platform';
import { agentSendText } from '../../lib/commands';
import { searchMode } from '../../store/search-mode';

const InputBar: Component = () => {
  const [value, setValue] = createSignal('');
  const [processing, setProcessing] = createSignal(false);
  const [focused, setFocused] = createSignal(false);
  const [hovered, setHovered] = createSignal(false);
  let inputRef: HTMLInputElement | undefined;

  onMount(() => {
    const handleExternalQuery = (e: CustomEvent<{ text: string }>) => {
      setValue(e.detail.text);
      // Submit after Solid picks up the new value
      setTimeout(() => handleSubmit(), 0);
    };
    window.addEventListener('astral:submit-query', handleExternalQuery as EventListener);
    onCleanup(() => window.removeEventListener('astral:submit-query', handleExternalQuery as EventListener));

    // Auto-focus the input on launch
    setTimeout(() => inputRef?.focus(), 300);

    // Dynamic greeting from the LLM on first open (not hardcoded)
    if (chatStore.messages.length === 0 && !isTauri()) {
      const greetingId = chatStore.addMessage('assistant', '');
      fetch(`${GATEWAY_URL}/v1/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: [{ role: 'user', content: 'greet me, introduce yourself briefly' }],
        }),
      })
        .then(res => res.json())
        .then(result => {
          chatStore.updateMessage(greetingId, result.content || 'Hey! I\'m Astral. What can I find for you?');
        })
        .catch(() => {
          chatStore.updateMessage(greetingId, 'Hey! I\'m Astral, your AI agent. Tell me what you\'re looking for!');
        });
    }
  });

  // In Tauri mode, all queries go through Rust AstralMind via IPC (agent_send_text).
  // AstralMind handles UADP autodiscovery, service matching, and data fetching.
  // In web mode, queries go through the gateway's agentic LLM flow.

  const GATEWAY_URL = import.meta.env.VITE_GATEWAY_URL || (window.location.hostname === 'localhost' ? 'http://localhost:4030' : 'https://astral-gateway.perseusoft.tech');

  /**
   * Web-only: agentic flow via gateway.
   * The LLM decides what UADP services to call, gateway executes them,
   * returns chat response + data results.
   */
  async function webProcess(content: string, mode: string) {
    const msgId = chatStore.messages[chatStore.messages.length - 1]?.id;

    // Thinking status messages that progress over time
    const thinkingMessages = [
      'Thinking...',
      'Thinking deeply...',
      'Searching services...',
      'Still working on it...',
      'Processing multiple sources...',
    ];
    let thinkingIdx = 0;
    const thinkingInterval = setInterval(() => {
      thinkingIdx++;
      if (thinkingIdx < thinkingMessages.length && msgId) {
        chatStore.updateMessage(msgId, thinkingMessages[thinkingIdx]);
      }
    }, 3000);

    try {
      agentStatus.setFetching();
      if (msgId) chatStore.updateMessage(msgId, thinkingMessages[0]);

      const history = chatStore.messages
        .filter(m => m.content && !thinkingMessages.includes(m.content))
        .map(m => ({
          role: m.role,
          // Truncate long assistant messages to avoid blowing up the context
          content: m.role === 'assistant' && m.content.length > 500
            ? m.content.slice(0, 500) + '...'
            : m.content,
        }))
        .slice(-10);

      console.log('[astral] sending to gateway:', { url: `${GATEWAY_URL}/v1/chat`, messages: history.length, lastMsg: history[history.length - 1]?.content?.slice(0, 50) });

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 90000);

      const res = await fetch(`${GATEWAY_URL}/v1/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: history, mode }),
        signal: controller.signal,
      });

      clearTimeout(timeout);

      if (res.status === 422) {
        const err = await res.json();
        if (msgId) chatStore.updateMessage(msgId, err.message);
        return;
      }

      if (res.status === 429) {
        if (msgId) chatStore.updateMessage(msgId, 'Too many requests. Please wait a moment and try again.');
        return;
      }

      if (!res.ok) {
        const body = await res.json().catch(() => null);
        const errMsg = body?.error || `Error (${res.status})`;
        if (errMsg.includes('429') || errMsg.includes('Rate limit') || errMsg.includes('Too Many')) {
          if (msgId) chatStore.updateMessage(msgId, 'The AI is busy right now. Please try again in a minute.');
        } else {
          if (msgId) chatStore.updateMessage(msgId, `Something went wrong. Please try again.`);
        }
        return;
      }

      const result = await res.json();
      console.log('[astral] gateway response:', { content: result.content?.slice(0, 80), dataCount: result.data?.length ?? 0, model: result.model, usage: result.usage });

      // Update chat with the agent's response
      if (msgId) {
        const usage = result.usage ? {
          prompt_tokens: result.usage.prompt_tokens,
          completion_tokens: result.usage.completion_tokens,
          total_tokens: (result.usage.prompt_tokens ?? 0) + (result.usage.completion_tokens ?? 0),
          services_called: result.data?.filter((d: any) => d.success).map((d: any) => d.serviceId) ?? [],
        } : undefined;
        chatStore.updateMessage(msgId, result.content || 'Done.', usage);
      }

      // Render data panels from UADP services (decided by the LLM)
      if (result.data && Array.isArray(result.data)) {
        const categoryMap: Record<string, string> = {
          nova: 'social:reading', pulse: 'social:visual', orbit: 'banking', zinc: 'banking',
          market: 'commerce', stream: 'media:video', echo: 'messaging', herald: 'news',
          lyra: 'media:music', vortex: 'media:vod', beacon: 'communication:email',
          compass: 'transport', flame: 'food:delivery', atlas: 'productivity:calendar',
        };
        for (const svcResult of result.data) {
          if (svcResult.success && svcResult.data) {
            console.log(`[astral] Rendering panel: ${svcResult.serviceId}`, svcResult.data);
            dataStore.addRawData(svcResult.serviceId, svcResult.data, { category: categoryMap[svcResult.serviceId] || '' });
          } else {
            console.warn(`[astral] Service failed:`, svcResult.serviceId, svcResult);
          }
        }
        console.log(`[astral] Total panels: ${dataStore.panels.length}`);
      } else {
        console.log('[astral] No data array in response');
      }
    } catch (e: any) {
      console.error('[astral] Gateway error:', e?.message || e, `URL: ${GATEWAY_URL}/v1/chat`);
      if (e?.name === 'AbortError') {
        if (msgId) chatStore.updateMessage(msgId, 'Request timed out. The AI might be overloaded — try again in a moment.');
      } else {
        if (msgId) chatStore.updateMessage(msgId, `Could not reach the gateway (${GATEWAY_URL}). ${e?.message || 'Check your connection.'}`);
      }
    } finally {
      clearInterval(thinkingInterval);
    }
  }

  async function handleSubmit() {
    const content = value().trim();
    if (!content || processing()) return;
    setValue('');
    setProcessing(true);
    agentStatus.setThinking(content);
    chatStore.addMessage('user', content);
    chatStore.addMessage('assistant', '');

    const mode = searchMode();
    console.log(`[astral] submit: "${content}" (mode: ${mode})`);
    console.log(`[astral] history: ${chatStore.messages.length} messages`);
    console.log(`[astral] gateway: ${GATEWAY_URL}`);

    try {
      if (isTauri()) {
        console.log('[astral] → agentSendText (Tauri IPC)');
        await agentSendText(content, mode);
      } else {
        console.log('[astral] → webProcess (Gateway HTTP)');
        await webProcess(content, mode);
        return;
      }
    } catch (e) {
      console.error('[astral] submit error:', e);
      chatStore.addMessage('assistant', `Error: ${e}`);
    } finally {
      setProcessing(false);
      agentStatus.setIdle();
    }
  }

  const isActive = () => focused() || hovered() || processing();
  const hasText = () => value().trim().length > 0;

  return (
    <div
      onClick={() => inputRef?.focus()}
      style={{
        height: '80px',
        "flex-shrink": '0',
        display: 'flex',
        "align-items": 'center',
        "justify-content": 'center',
        padding: '0 24px',
        background: 'transparent',
        position: 'relative',
        cursor: 'text',
      }}>
      {/* Ambient glow behind the input */}
      <div class={isActive() ? 'input-glow-active' : 'input-glow-idle'} style={{
        position: 'absolute',
        left: '50%', top: '50%',
        width: isActive() ? '500px' : '300px',
        height: isActive() ? '60px' : '30px',
        transform: 'translate(-50%, -50%)',
        background: `radial-gradient(ellipse, ${isActive() ? 'rgba(255,122,61,0.15)' : 'rgba(255,122,61,0.05)'}, transparent 70%)`,
        "border-radius": '50%',
        "pointer-events": 'none',
        transition: 'all 0.5s cubic-bezier(0.4, 0, 0.2, 1)',
        filter: isActive() ? 'blur(20px)' : 'blur(15px)',
      }} />

      {/* Main input container */}
      <div
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        class={processing() ? 'input-processing' : ''}
        style={{
          width: '100%',
          "max-width": '640px',
          height: '44px',
          display: 'flex',
          "align-items": 'center',
          gap: '10px',
          padding: '0 6px 0 18px',
          "border-radius": '22px',
          background: focused() ? 'rgba(255,255,255,0.07)' : hovered() ? 'rgba(255,255,255,0.05)' : 'rgba(255,255,255,0.03)',
          border: `1px solid ${focused() ? 'rgba(255,122,61,0.4)' : hovered() ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.08)'}`,
          "box-shadow": focused()
            ? '0 0 0 3px rgba(255,122,61,0.1), 0 8px 32px rgba(0,0,0,0.3), inset 0 1px 0 rgba(255,255,255,0.05)'
            : hovered()
            ? '0 4px 16px rgba(0,0,0,0.2), inset 0 1px 0 rgba(255,255,255,0.03)'
            : '0 2px 8px rgba(0,0,0,0.15)',
          transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
          position: 'relative',
          "z-index": '1',
        }}
      >
        {/* AI sparkle indicator */}
        <div style={{
          width: '18px', height: '18px', "flex-shrink": '0',
          display: 'flex', "align-items": 'center', "justify-content": 'center',
          opacity: isActive() ? '1' : '0.3',
          transition: 'opacity 0.3s ease',
        }}>
          <Show when={processing()} fallback={
            <svg viewBox="0 0 64 64" width="16" height="16">
              <defs>
                <linearGradient id="input-a-grad" x1="0.5" y1="1" x2="0.5" y2="0">
                  <stop offset="0" stop-color="#FFB84D"/>
                  <stop offset="0.5" stop-color="#FF7A3D"/>
                  <stop offset="1" stop-color="#00C9DB"/>
                </linearGradient>
              </defs>
              <path d="M 32 6 L 58 58 L 46 58 L 32 23 L 18 58 L 6 58 Z" fill="url(#input-a-grad)"/>
              <ellipse cx="32" cy="45" rx="4" ry="4" fill="#FFB84D"/>
            </svg>
          }>
            <div class="animate-orb" style={{ width: '10px', height: '10px', "border-radius": '50%', background: 'var(--accent)' }} />
          </Show>
        </div>

        {/* Input field */}
        <input
          ref={inputRef}
          type="text"
          placeholder={t('input.placeholder')}
          value={value()}
          onInput={(e) => setValue(e.currentTarget.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleSubmit(); } }}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          disabled={processing()}
          style={{
            flex: '1',
            background: 'transparent',
            border: 'none',
            outline: 'none',
            color: 'var(--text-primary)',
            "font-size": '13px',
            "font-family": 'inherit',
            "letter-spacing": '0.01em',
          }}
        />

        {/* Right side buttons */}
        <div style={{ display: 'flex', "align-items": 'center', gap: '4px' }}>
          {/* Mic button */}
          <button
            aria-label="Voice input"
            style={{
            width: '32px', height: '32px', "border-radius": '50%',
            display: 'flex', "align-items": 'center', "justify-content": 'center',
            background: 'transparent', border: 'none',
            color: 'var(--text-muted)', cursor: 'pointer',
            transition: 'all 0.2s ease',
          }}
            onMouseEnter={(e) => { e.currentTarget.style.color = 'var(--accent)'; e.currentTarget.style.background = 'rgba(255,122,61,0.1)'; }}
            onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--text-muted)'; e.currentTarget.style.background = 'transparent'; }}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
              <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
              <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
              <line x1="12" x2="12" y1="19" y2="22" />
            </svg>
          </button>

          {/* Send button */}
          <button
            onClick={handleSubmit}
            disabled={processing() || !hasText()}
            style={{
              width: '32px', height: '32px', "border-radius": '50%',
              display: 'flex', "align-items": 'center', "justify-content": 'center',
              background: hasText() ? 'var(--accent)' : 'transparent',
              color: hasText() ? '#fff' : 'var(--text-ghost)',
              cursor: hasText() ? 'pointer' : 'default',
              border: hasText() ? 'none' : '1px solid var(--border-subtle)',
              transition: 'all 0.25s cubic-bezier(0.4, 0, 0.2, 1)',
              transform: hasText() ? 'scale(1)' : 'scale(0.9)',
              "box-shadow": hasText() ? '0 2px 8px rgba(255,122,61,0.4)' : 'none',
            }}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="m5 12 7-7 7 7" />
              <path d="M12 19V5" />
            </svg>
          </button>
        </div>
      </div>
    </div>
  );
};

export default InputBar;
