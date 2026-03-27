import { type Component, createSignal, Show } from 'solid-js';
import { invoke } from '@tauri-apps/api/core';
import { chatStore } from '../../store/chat';
import { dataStore } from '../../store/data';
import { agentStatus } from '../../store/agent-status';
import { t } from '../../i18n';

const InputBar: Component = () => {
  const [value, setValue] = createSignal('');
  const [processing, setProcessing] = createSignal(false);
  const [focused, setFocused] = createSignal(false);
  const [hovered, setHovered] = createSignal(false);
  let inputRef: HTMLInputElement | undefined;

  // Service keyword map — same logic as Rust backend
  const SVC_MAP: [string[], string, string][] = [
    [['video', 'videos', 'watch', 'stream', 'youtube'], 'stream', '/uadp/v1/search'],
    [['tweet', 'tweets', 'post', 'posts', 'social'], 'nova', '/uadp/v1/search'],
    [['saving', 'savings', 'account', 'balance', 'bank'], 'orbit', '/uadp/v1/accounts'],
    [['product', 'products', 'shop', 'shopping', 'price'], 'market', '/uadp/v1/search'],
    [['music', 'song', 'songs', 'playlist'], 'lyra', '/uadp/v1/search'],
    [['email', 'emails', 'mail', 'inbox'], 'echo', '/uadp/v1/search'],
    [['news', 'article', 'blog', 'blogs'], 'herald', '/uadp/v1/search'],
  ];
  const UADP_BASE = import.meta.env.VITE_UADP_BASE_URL || '';
  const PORTS: Record<string, number> = {
    nova: 4001, pulse: 4002, orbit: 4003, zinc: 4004, market: 4005,
    stream: 4006, echo: 4007, herald: 4008, lyra: 4009, vortex: 4010,
    beacon: 4011, compass: 4012, flame: 4013, atlas: 4014,
  };
  function svcUrl(svcId: string, path: string): string {
    if (UADP_BASE) return `${UADP_BASE}/${svcId}${path}`;
    return `http://localhost:${PORTS[svcId]}${path}`;
  }
  const STOP = new Set(['i','want','to','see','show','shoe','me','my','the','a','an','about','and','or','but','in','on','for','with','from','of','at','tell','give','get','find','search','look','watch','buy','is','are','was','be','have','has','do','does','not','im','can','need','think','know','videos','video','tweets','tweet','posts','news','blogs','blog','savings','balance','account','products','new','some','really','just','also','maybe','one','please','let','make']);

  async function browserProcess(content: string) {
    const lower = content.toLowerCase();
    const services: { id: string; ep: string }[] = [];
    const seen = new Set<string>();
    for (const [kws, svcId, ep] of SVC_MAP) {
      for (const kw of kws) {
        if (lower.includes(kw) && !seen.has(svcId)) {
          services.push({ id: svcId, ep }); seen.add(svcId); break;
        }
      }
    }
    const query = content.split(/\s+/)
      .map(w => w.replace(/[.,!?]/g, '').toLowerCase())
      .filter(w => w.length > 2 && !STOP.has(w))
      .join(' ');

    if (services.length === 0) {
      // No UADP services matched — gateway handles the chat response
      return;
    }
    const msgId = chatStore.messages[chatStore.messages.length - 1]?.id;
    if (msgId) chatStore.updateMessage(msgId, `Searching ${services.map(s => s.id).join(', ')}...`);
    agentStatus.setFetching();

    const results = await Promise.all(services.map(async (svc) => {
      if (!PORTS[svc.id] && !UADP_BASE) return null;
      const words = query.split(' ').filter(w => w.length > 2);
      const queries = [query, ...words.slice(0, words.length - 1).map((_, i) => words.slice(0, words.length - i).join('+'))];
      for (const w of words) { if (!queries.includes(w)) queries.push(w); }
      if (svc.ep.includes('search') && query) {
        for (const q of queries) {
          try {
            const resp = await fetch(`${svcUrl(svc.id, svc.ep)}?q=${q.replace(/ /g, '+')}`, { headers: { 'Authorization': 'Bearer dev-token' } });
            const data = await resp.json();
            if (Array.isArray(data?.items) && data.items.length > 0) return { id: svc.id, data };
          } catch {}
        }
      }
      try {
        const resp = await fetch(svcUrl(svc.id, svc.ep), { headers: { 'Authorization': 'Bearer dev-token' } });
        const data = await resp.json();
        if (data && (data.items?.length > 0 || data.type)) return { id: svc.id, data };
      } catch {}
      try {
        const resp = await fetch(svcUrl(svc.id, '/uadp/v1/feed'), { headers: { 'Authorization': 'Bearer dev-token' } });
        return { id: svc.id, data: await resp.json() };
      } catch { return null; }
    }));

    let count = 0;
    for (const r of results) { if (r) { dataStore.addRawData(r.id, r.data); count++; } }
    const summary = count > 0
      ? `Found data from ${results.filter(r => r).map(r => r!.id).join(', ')}.`
      : 'No results found.';
    if (msgId && count > 0) chatStore.updateMessage(msgId, summary);
  }

  const GATEWAY_URL = import.meta.env.VITE_GATEWAY_URL || 'https://astral-gateway.perseusoft.tech';
  const isTauri = () => !!(window as any).__TAURI_INTERNALS__ || !!(window as any).__TAURI__;

  /** Web-only: send chat to the gateway LLM and fetch UADP data in parallel. */
  async function webProcess(content: string) {
    const msgId = chatStore.messages[chatStore.messages.length - 1]?.id;

    // Chat via gateway + UADP data fetch in parallel
    const chatPromise = (async () => {
      try {
        agentStatus.setStreaming();
        const history = chatStore.messages
          .filter(m => m.content)
          .map(m => ({ role: m.role, content: m.content }))
          .slice(-20);
        const res = await fetch(`${GATEWAY_URL}/v1/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ messages: history }),
        });
        if (res.ok) {
          const data = await res.json();
          if (msgId) chatStore.updateMessage(msgId, data.content || 'No response.');
        } else if (res.status === 422) {
          const data = await res.json();
          if (msgId) chatStore.updateMessage(msgId, data.message);
        } else {
          if (msgId) chatStore.updateMessage(msgId, `Gateway error (${res.status})`);
        }
      } catch (e) {
        if (msgId) chatStore.updateMessage(msgId, `Could not reach gateway: ${e}`);
      }
    })();

    // Also try to fetch UADP data (non-blocking)
    const dataPromise = browserProcess(content);

    await Promise.all([chatPromise, dataPromise]);
  }

  async function handleSubmit() {
    const content = value().trim();
    if (!content || processing()) return;
    setValue('');
    setProcessing(true);
    agentStatus.setThinking(content);
    chatStore.addMessage('user', content);
    chatStore.addMessage('assistant', '');
    try {
      if (isTauri()) {
        await invoke('agent_send_text', { content, agentId: 'default' });
      } else {
        await webProcess(content);
        return;
      }
    } catch (e) {
      chatStore.addMessage('assistant', `Error: ${e}`);
    } finally {
      setProcessing(false);
      agentStatus.setIdle();
    }
  }

  const isActive = () => focused() || hovered() || processing();
  const hasText = () => value().trim().length > 0;

  return (
    <div style={{
      height: '80px',
      "flex-shrink": '0',
      display: 'flex',
      "align-items": 'center',
      "justify-content": 'center',
      padding: '0 24px',
      background: 'transparent',
      position: 'relative',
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
          <button style={{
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
