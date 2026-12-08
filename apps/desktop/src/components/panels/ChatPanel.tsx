import { type Component, For, Show, createEffect, createSignal, onMount, onCleanup } from 'solid-js';
import { Dynamic } from 'solid-js/web';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { chatStore, type ThoughtPhase, type ThoughtPhaseStatus } from '../../store/chat';
import { dataStore } from '../../store/data';
import { agentStatus } from '../../store/agent-status';
import { t } from '../../i18n';
import { exampleQueries } from '../../lib/example-queries';
import ThoughtTrace from '../chat/ThoughtTrace';
import BrowserTurn from '../chat/BrowserTurn';
import BrowseModeBar from '../chat/BrowseModeBar';
import ChatConfirm from '../chat/ChatConfirm';
import { browseEnabled, newBrowserConversation, stopBrowserTurn } from '../../store/browser-agent';
import { asContentLanguageReport } from '../../lib/content-language';
import { serviceMapFrom } from '../../lib/service-map';
import { formatNumber } from '../../lib/format-locale';
import { agentErrorTone, parseAgentError, turnReachedTransport } from '../../lib/agent-error';
import { InfoIcon } from '../../lib/icons';
import { readUsagePayload } from '../../lib/usage-payload';
import { createTextDropTarget } from '../../lib/text-drag';
import { clearPanelFocus, focusPanel, isPanelFocused } from '../../store/panel-focus';

interface Props {
  mode: 'sidebar' | 'bubble';
  onModeChange: (mode: 'sidebar' | 'bubble' | 'hidden') => void;
}

const ChatPanel: Component<Props> = (props) => {
  const [streaming, setStreaming] = createSignal(false);
  const [streamMsgId, setStreamMsgId] = createSignal<string | null>(null);

  // ── Thought-trace helpers ─────────────────────────────────────────────────
  /** Counter so each phase within a message gets a stable unique id. */
  let phaseSeq = 0;

  function makePhaseId(type: ThoughtPhase['type']): string {
    return `${type}-${++phaseSeq}`;
  }

  /** Push a new active phase (or replace one by id) on the current streaming message. */
  function pushPhase(
    type: ThoughtPhase['type'],
    label: string,
    detail?: string,
    status: ThoughtPhaseStatus = 'active',
    phaseId?: string,
  ): string {
    const id = streamMsgId();
    if (!id) return phaseId ?? makePhaseId(type);
    const phase: ThoughtPhase = {
      id: phaseId ?? makePhaseId(type),
      type,
      label,
      detail,
      status,
      timestamp: Date.now(),
    };
    chatStore.upsertPhase(id, phase);
    return phase.id;
  }

  /**
   * Resolve a phase while preserving its original label/type.
   * We look up the existing phase from the store before overwriting.
   */
  function resolvePhaseFull(phaseId: string): void {
    const id = streamMsgId();
    if (!id) return;
    const msg = chatStore.messages.find((m) => m.id === id);
    const existing = msg?.phases?.find((p) => p.id === phaseId);
    if (existing) {
      chatStore.upsertPhase(id, { ...existing, status: 'done' });
    }
  }

  /** Desktop resize handle: drag the left edge to widen/narrow the sidebar. */
  const WIDTH_KEY = 'astral:chat-width';
  const MIN_W = 260;
  const MAX_W = 560;
  const readStoredWidth = (): number => {
    if (typeof window === 'undefined') return 320;
    const raw = Number(localStorage.getItem(WIDTH_KEY));
    if (Number.isFinite(raw) && raw >= MIN_W && raw <= MAX_W) return raw;
    return 320;
  };
  const [chatWidth, setChatWidth] = createSignal<number>(readStoredWidth());
  const [isResizing, setIsResizing] = createSignal(false);

  function onResizeStart(e: MouseEvent) {
    e.preventDefault();
    setIsResizing(true);
    const startX = e.clientX;
    const startW = chatWidth();
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'ew-resize';
    const onMove = (ev: MouseEvent) => {
      // Dragging the handle leftwards (negative deltaX) grows the chat.
      const next = Math.min(MAX_W, Math.max(MIN_W, startW - (ev.clientX - startX)));
      setChatWidth(next);
    };
    const onUp = () => {
      setIsResizing(false);
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      document.body.style.userSelect = prevUserSelect;
      document.body.style.cursor = '';
      try { localStorage.setItem(WIDTH_KEY, String(chatWidth())); } catch {}
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }

  let scrollRef: HTMLDivElement | undefined;
  let resizeObs: ResizeObserver | undefined;
  const unlisteners: UnlistenFn[] = [];

  /** Observe content size changes so streaming tokens (which don't always
   *  re-trigger reactive effects predictably) still pin the view to bottom. */
  function attachAutoScroll() {
    if (!scrollRef || typeof ResizeObserver === 'undefined') return;
    const el = scrollRef;
    resizeObs?.disconnect();
    resizeObs = new ResizeObserver(() => {
      const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
      if (distanceFromBottom > 120) return; // user scrolled up reading history
      el.scrollTop = el.scrollHeight;
    });
    // Observe the inner content (firstElementChild) so grows are detected
    const inner = el.firstElementChild as Element | null;
    if (inner) resizeObs.observe(inner);
    resizeObs.observe(el);
  }

  onMount(async () => {
    const hasTauri = !!(window as any).__TAURI_INTERNALS__ || !!(window as any).__TAURI__;
    if (!hasTauri) return;

    const u1 = await listen<{ token: string; done: boolean }>('agent:token', (e) => {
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

    // Placeholder sentinels: content that may be safely overwritten by the
    // real answer. Localized so the check still works in Spanish. 'Searching'
    // is a bare prefix sentinel, not displayed copy — leave it untranslated.
    const thinkingPhrases = () => [
      t('thinking.1'), t('thinking.2'), t('thinking.3'), t('thinking.4'), t('thinking.5'),
      'Searching', '',
    ];

    const u2 = await listen<{ text: string; usage?: { prompt_tokens: number; completion_tokens: number } }>('agent:response', (e) => {
      if (!e.payload.text) return;

      // Find the target message
      const id = streamMsgId();
      const targetId = id
        ?? chatStore.messages.filter(m => m.role === 'assistant' && !m.browser).pop()?.id;

      if (targetId) {
        // Only update if the current content is empty/thinking — don't overwrite
        // a good contextual message from agent:action_result with a generic LLM response
        const current = chatStore.messages.find(m => m.id === targetId);
        const currentContent = current?.content ?? '';
        const isPlaceholder = !currentContent || thinkingPhrases().some(p => currentContent.startsWith(p));
        const isGeneric = e.payload.text.includes('Check the panels') || e.payload.text === 'Done.';

        // If current message already has real content and the new response is generic, skip it
        if (!isPlaceholder && isGeneric) {
          // Finalize thought trace even when skipping the text update
          chatStore.finalizePhases(targetId);
          setStreaming(false); setStreamMsgId(null); agentStatus.setIdle();
          return;
        }

        // Every field the backend sends and the status line can draw — see
        // `readUsagePayload`, which is where the list lives and is tested.
        chatStore.updateMessage(targetId, e.payload.text, readUsagePayload(e.payload.usage));

        // Synthesize phase: mark done and collapse trace
        pushPhase('synthesize', t('phase.synthesize'), undefined, 'done');
        chatStore.finalizePhases(targetId);
      }
      setStreaming(false); setStreamMsgId(null);
      agentStatus.setIdle();
    });
    unlisteners.push(u2);

    // Track active fetch/discover phase ids so we can resolve them on action_result
    let activeFetchPhaseId: string | null = null;
    let activeDiscoverPhaseId: string | null = null;

    const u3 = await listen<{ results: any[] }>('agent:action_result', (e) => {
      if (e.payload.results) {
        agentStatus.setFetching();
        // Two lists, because they answer two different questions. `services` is
        // who was called (what the usage line reports); `rendered` is who put
        // something on the canvas. They differ whenever a service answers with
        // nothing, and the sentence the user reads must only name the second —
        // "I found 20 results on Herald and Stream" when Stream returned an
        // empty list is a promise the canvas does not keep.
        const services: string[] = [];
        const rendered: string[] = [];
        let totalItems = 0;
        // Say how many answers are coming before creating any of them. The store
        // then splits the canvas between them instead of placing each one blind:
        // two services answering one question used to land on top of each other,
        // because the first panel took a width that left the second nowhere to
        // go and the search gave up rather than making them both narrower.
        dataStore.beginArrival(e.payload.results.filter((r) => r.success && r.data).length);
        for (const r of e.payload.results) {
          if (r.success && r.data) {
            const svcId = r.service || (typeof r.action === 'string' ? r.action : r.action?.service_id) || 'unknown';
            // `hints` is the flattened form the layout heuristics consume.
            // `r.hints` is the service's `ai_hints` block verbatim — kept as-is
            // so the UADP inspector can show what the service actually declared
            // (the flattening drops `description` and `key_concepts`).
            const hints = { category: r.hints?.category, ...(r.hints?.rendering || {}) };
            const landed = dataStore.addRawData(
              svcId,
              r.data,
              hints,
              r.hints ?? undefined,
              asContentLanguageReport(r.language),
              r.publisher,
              // §18 and §20.3, the same seam as `publisher`: the Rust agent
              // reads the manifest, emits `publisher` from it, and alongside it
              // `navigation`, `i18n`, `languages.content` and the gateway URL
              // for the service's brand mark. Read optimistically — an absent
              // key is "not told", so the menu falls back to the response's
              // `links` and the lockup falls back to the monogram.
              serviceMapFrom(r),
            );
            services.push(svcId);
            // Count what the store rendered, not what this file guesses is in the
            // body. The guess it replaces was `r.data?.items ?? [r.data]` — one
            // envelope key against the store's list of twenty-two — so a service
            // answering under any other key was reported as a single result while
            // the agent's own count said twenty. Nobody can act on a number no
            // layer agrees with.
            totalItems += landed.itemCount;
            if (landed.itemCount > 0) rendered.push(svcId);
          }
        }
        // The arrival is over: a panel the user opens later is placed on its own
        // merits, not into a leftover cell from a turn that has finished.
        dataStore.endArrival();

        // Resolve active thought-trace phases
        if (activeFetchPhaseId) {
          resolvePhaseFull(activeFetchPhaseId);
          activeFetchPhaseId = null;
        }
        if (activeDiscoverPhaseId) {
          resolvePhaseFull(activeDiscoverPhaseId);
          activeDiscoverPhaseId = null;
        }
        // Mark a parse phase as done — data is processed
        if (services.length > 0) {
          pushPhase(
            'parse',
            t(totalItems === 1 ? 'phase.parsed_one' : 'phase.parsed', { count: String(totalItems) }),
            services.join(', '),
            'done',
          );
        }

        // Update chat with a friendly summary — find target message
        const id = streamMsgId()
          ?? chatStore.messages.filter(m => m.role === 'assistant' && !m.browser).pop()?.id;
        if (id && services.length > 0) {
          const uniqueSvcs = [...new Set(services)];
          const svcNames = uniqueSvcs.map(s => s.charAt(0).toUpperCase() + s.slice(1));

          // Build a friendly, context-aware message. Each branch is a whole
          // sentence — never assembled from translated fragments, because word
          // order differs between languages. The trailing tip is a complete
          // clause appended to an unterminated sentence, which reads correctly
          // in both.
          const svcList = svcNames.join(t('chat.summary.and'));
          // The services that actually drew something, for the sentence that
          // points at panels. Falls back to everyone called only when the
          // distinction is moot (nothing rendered anywhere), where the next
          // branch is the one that runs anyway.
          const renderedList = [...new Set(rendered)]
            .map(s => s.charAt(0).toUpperCase() + s.slice(1))
            .join(t('chat.summary.and')) || svcList;
          let summary: string;
          if (totalItems === 0) {
            // The store rendered nothing, so say so. This used to be reachable
            // only by accident: the count came from a guess at the body, and a
            // body whose list sat under an unread key counted as one result —
            // the turn claimed a find and left the canvas untouched.
            summary = t('chat.summary.none', { services: svcList });
          } else {
            const shape =
              totalItems === 1 ? 'chat.summary.found_one'
              : totalItems > 5 ? 'chat.summary.found_many'
              : 'chat.summary.found';
            summary = t(shape, { count: String(totalItems), services: renderedList });

            // Add contextual suggestions based on services
            if (uniqueSvcs.includes('stream') && !uniqueSvcs.includes('market')) {
              summary += t('chat.summary.tip.market');
            } else if (uniqueSvcs.includes('market') && !uniqueSvcs.includes('herald')) {
              summary += t('chat.summary.tip.herald');
            } else if (uniqueSvcs.includes('herald') && !uniqueSvcs.includes('stream')) {
              summary += t('chat.summary.tip.stream');
            } else if (uniqueSvcs.includes('orbit') && !uniqueSvcs.includes('zinc')) {
              summary += t('chat.summary.tip.zinc');
            } else {
              summary += '.';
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
            // What landed, from the store that landed it — the same number the
            // sentence above used, so the line and the prose cannot disagree.
            result_count: totalItems,
          };

          chatStore.updateMessage(id, summary, usage);
          chatStore.finalizePhases(id);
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
      if (id) {
        // Resolve the seed "identify" phase now that we know what to fetch
        const msg = chatStore.messages.find((m) => m.id === id);
        const identifyPhase = msg?.phases?.find((p) => p.id === `identify-${id}`);
        if (identifyPhase) {
          chatStore.upsertPhase(id, { ...identifyPhase, status: 'done' });
        }
        // Keep the placeholder message empty — thought trace shows status
        chatStore.updateMessage(id, '');
        activeFetchPhaseId = pushPhase(
          'fetch',
          t('phase.searching', { services: svcs }),
          `"${e.payload.query}"`,
          'active',
        );
      }
    });
    unlisteners.push(u5);

    const u6 = await listen<{ query: string; status: string; domains?: string[]; count?: number }>('agent:discovering', (e) => {
      const id = streamMsgId();
      const { status: dStatus, domains, count } = e.payload;
      if (dStatus === 'searching') {
        agentStatus.setDiscovering();
        if (id) {
          chatStore.updateMessage(id, '');
          activeDiscoverPhaseId = pushPhase('discover', t('phase.discover'), undefined, 'active');
        }
      } else if (dStatus === 'probing' && domains) {
        agentStatus.setDiscovering(domains);
        if (id) {
          // Update existing discover phase detail
          const domainStr = domains.slice(0, 3).join(', ');
          activeDiscoverPhaseId = pushPhase(
            'discover',
            t('phase.probing'),
            domainStr,
            'active',
            activeDiscoverPhaseId ?? undefined,
          );
        }
      } else if (dStatus === 'found' && count) {
        agentStatus.setFetching();
        if (activeDiscoverPhaseId) {
          resolvePhaseFull(activeDiscoverPhaseId);
          activeDiscoverPhaseId = null;
        }
        pushPhase(
          'discover',
          t(count === 1 ? 'phase.found_one' : 'phase.found', { count: String(count) }),
          undefined,
          'done',
        );
      } else if (dStatus === 'none_found') {
        if (activeDiscoverPhaseId) {
          resolvePhaseFull(activeDiscoverPhaseId);
          activeDiscoverPhaseId = null;
        }
      }
    });
    unlisteners.push(u6);

    /* A turn that ended without an answer.

       This is the surface the user actually reads, so it is the one that decides
       whether a transient network condition looks like a broken product. It used
       to render every payload as `Error: …`, including the sentence Rust sends
       when discovery reached no UADP service at all — so the shipped v0.1.2
       answer to "could you reach anything?" was the word "Error" followed by a
       calm explanation, which is two different claims in one bubble.

       Two registers now. A turn that never reached a transport and came with the
       agent's own words shows them as a notice, verbatim: Rust already wrote and
       localised that sentence, and re-wrapping it in frontend copy would either
       translate it twice or shout over it. Anything else keeps `error.prefixed`,
       because a failure that reads gently is a failure the reader will not
       report. `lib/agent-error.ts` holds the test for which — including what it
       can and cannot know from a payload that carries no severity. */
    const u4 = await listen('agent:error', (e) => {
      const id = streamMsgId();
      const report = parseAgentError(e.payload);
      const phases = id
        ? chatStore.messages.find((m) => m.id === id)?.phases
        : undefined;
      const tone = agentErrorTone(report, {
        reachedTransport: turnReachedTransport(phases),
      });

      if (id) {
        chatStore.finalizePhases(id);
        // A red `fetch` step is a claim that a fetch happened. For a notice none
        // did — the trace keeps the steps it really saw and stops there.
        if (tone === 'error') {
          pushPhase('fetch', t('phase.error'), report.detail, 'error');
        }
      }

      const text = tone === 'notice' && report.detail
        ? report.detail
        : report.detail
        ? t('error.prefixed', { detail: report.detail })
        : t('error.generic');

      // The turn's own bubble, if it is still waiting to be filled. Appending a
      // second message instead left the empty placeholder on screen underneath
      // its thought trace — a blank bubble that reads as an answer still on its
      // way, directly above the sentence saying none is coming.
      const pending = id ? chatStore.messages.find((m) => m.id === id) : undefined;
      if (id && pending && !pending.content) {
        chatStore.updateMessage(id, text);
        chatStore.setVariant(id, tone === 'notice' ? 'notice' : undefined);
      } else {
        chatStore.addMessage('assistant', text, tone === 'notice' ? 'notice' : undefined);
      }
      setStreaming(false); setStreamMsgId(null);
    });
    unlisteners.push(u4);
  });

  onCleanup(() => { unlisteners.forEach((fn) => fn()); resizeObs?.disconnect(); });

  /**
   * Auto-scroll to bottom whenever a message is added OR the content of
   * the last message changes (streaming, post-fetch updates).
   * Tracking just `.length` missed updates to existing messages — so a
   * thinking-dots message growing into a full answer wouldn't scroll.
   * We also skip the jump if the user has scrolled up >120px (reading
   * history), to avoid yanking them back down mid-read.
   */
  createEffect(() => {
    const msgs = chatStore.messages;
    const last = msgs[msgs.length - 1];
    // Track reactivity of both length and the last message's content.
    const _signature = `${msgs.length}:${last?.content?.length ?? 0}`;
    void _signature;

    if (!scrollRef) return;
    const el = scrollRef;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const userIsReading = distanceFromBottom > 120;
    if (userIsReading) return;

    // Two frames: let SolidJS commit DOM, then scroll.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (scrollRef) scrollRef.scrollTop = scrollRef.scrollHeight;
      });
    });
  });

  createEffect(() => {
    const msgs = chatStore.messages;
    const last = msgs[msgs.length - 1];
    // A browser-mode turn (#17) draws its own steps; it is not this flow's.
    if (last && last.role === 'assistant' && last.content === '' && !last.browser) {
      setStreamMsgId(last.id);
      setStreaming(true);
      // Seed the thought trace with an "identify" phase so the user immediately
      // sees that the agent is working — even before the first Tauri event fires.
      chatStore.upsertPhase(last.id, {
        id: `identify-${last.id}`,
        type: 'identify',
        label: t('phase.identify'),
        status: 'active',
        timestamp: Date.now(),
      });
    }
  });

  // Track message count to know which are "new"
  const [renderedCount, setRenderedCount] = createSignal(0);
  createEffect(() => {
    const len = chatStore.messages.length;
    // Delay updating so new messages trigger entrance animation
    setTimeout(() => setRenderedCount(len), 10);
  });

  /* Text dragged out of a panel lands here. What that does and why it is not
     "paste it into the input" is argued in `lib/text-drag.ts`; in one line, the
     text becomes context for the next question rather than the question itself. */
  const [dropOver, setDropOver] = createSignal(false);
  const drop = createTextDropTarget(setDropOver);

  // The same single focus signal the floating panels use: focusing the chat
  // moves the ring off a canvas panel and the other way round.
  const focused = () => isPanelFocused('chat');
  onCleanup(() => clearPanelFocus('chat'));

  return (
    <div class="astral-chat-panel" data-tour="chat" data-native-shell
      ref={(el) => {
        // Capture phase: inner handlers that stop propagation must not skip it.
        el.addEventListener('pointerdown', () => focusPanel('chat'), true);
      }}
      onFocusIn={() => focusPanel('chat')}
      onDragEnter={drop.onDragEnter}
      onDragOver={drop.onDragOver}
      onDragLeave={drop.onDragLeave}
      onDrop={drop.onDrop}
      style={{
      width: `${chatWidth()}px`,
      "flex-shrink": '0',
      display: 'flex',
      "flex-direction": 'column',
      background: 'var(--bg)',
      // Ring = border colour + inset glow: the width never changes.
      "border-left": `1px solid ${focused() ? 'var(--panel-focus-ring)' : 'var(--border-subtle)'}`,
      "box-shadow": focused() ? 'inset 0 0 0 2px var(--panel-focus-glow)' : 'none',
      position: 'relative',
      // Stack above any FloatingPanel HTML that might escape the canvas
      // overflow (e.g. browser panels dragged across the edge). Native browser
      // webviews are clipped via JS bounds — this ensures the rest of the
      // FloatingPanel chrome (header, address bar) is also covered.
      "z-index": '1000',
      animation: 'chat-slide-in 300ms cubic-bezier(0.22, 1, 0.36, 1)',
    }}>
      {/* Dragging text over the chat. Says what the drop will do, not just that a
          drop is possible — "attached as context" is a different promise from
          "pasted", and the user has to be able to tell which one they are about
          to get before they let go. */}
      <Show when={dropOver()}>
        <div
          aria-hidden="true"
          style={{
            position: 'absolute',
            inset: '0',
            "z-index": '50',
            display: 'flex',
            "align-items": 'center',
            "justify-content": 'center',
            padding: '20px',
            background: 'rgba(14,10,24,0.72)',
            border: '2px dashed rgba(255,122,61,0.7)',
            "backdrop-filter": 'blur(4px)',
            "pointer-events": 'none',
            animation: 'actionbar-in 140ms ease',
          }}
        >
          <div style={{ display: 'flex', "flex-direction": 'column', "align-items": 'center', gap: '8px', "text-align": 'center' }}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#FF7A3D" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8" />
            </svg>
            <span style={{ "font-size": '12px', "font-weight": '600', color: '#FF7A3D' }}>{t('chat.drop.title')}</span>
            <span style={{ "font-size": '10.5px', color: 'var(--text-secondary)', "max-width": '190px', "line-height": '1.5' }}>
              {t('chat.drop.hint')}
            </span>
          </div>
        </div>
      </Show>

      {/* Resize handle — drag the left edge to widen the sidebar (desktop only) */}
      <div
        class={`astral-chat-resize-handle ${isResizing() ? 'dragging' : ''}`}
        onMouseDown={onResizeStart}
        role="separator"
        title={t('chat.resize')}
        aria-label={t('chat.resize')}
      />

      {/* Header */}
      <div style={{
        height: '36px', "flex-shrink": '0',
        display: 'flex', "align-items": 'center', "justify-content": 'space-between',
        padding: '0 12px',
        background: 'var(--surface-1)',
        "border-bottom": '1px solid var(--border-subtle)',
      }}>
        <div style={{ display: 'flex', "align-items": 'center', gap: '6px' }}>
          <span style={{ "font-size": 'var(--font-small)', "font-weight": 'var(--font-weight-medium)', color: 'var(--text-secondary)' }}>{t('chat.title')}</span>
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
              {t('chat.usage.tok', { count: formatNumber(chatStore.totalTokens) })}
              <Show when={chatStore.totalCost > 0}>
                {` · $${chatStore.totalCost.toFixed(4)}`}
              </Show>
            </span>
          </Show>
        </div>
        <div style={{ display: 'flex', gap: '2px' }}>
          <button
            class="icon-btn"
            aria-label={t('chat.clear')}
            style={{ width: '20px', height: '20px', "font-size": '9px' }}
            onClick={() => {
              chatStore.clearMessages();
              // A new conversation is a new chat for browser mode too.
              newBrowserConversation();
            }}
            title={t('chat.clear')}
          >&#x2298;</button>
          <button
            class="icon-btn"
            aria-label={t('chat.hide')}
            style={{ width: '20px', height: '20px', "font-size": 'var(--font-small)' }}
            onClick={() => props.onModeChange('hidden')}
            title={t('chat.hide')}
          >&times;</button>
        </div>
      </div>

      {/* Messages */}
      <div
        class="astral-chat-messages"
        ref={(el) => { scrollRef = el; attachAutoScroll(); }}
        style={{
          flex: '1 1 0', "min-height": '0',
          "overflow-y": 'auto', padding: '12px',
          display: 'flex', "flex-direction": 'column', gap: '6px',
        }}
      >
        <Show
          when={chatStore.messages.length > 0}
          fallback={
            <div style={{
              display: 'flex', "flex-direction": 'column', "align-items": 'center',
              "justify-content": 'center', height: '100%', gap: '14px', padding: '16px 8px',
            }}>
              <div class="animate-orb" style={{ width: '20px', height: '20px', "border-radius": '50%', background: 'var(--accent)', opacity: '0.3' }} />
              <span style={{ "font-size": 'var(--font-caption)', color: 'var(--text-ghost)' }}>{t('chat.empty')}</span>

              {/* Example query chips — one per UADP service */}
              <div style={{
                "margin-top": '8px', "padding-top": '14px',
                "border-top": '1px solid var(--border-subtle)',
                display: 'flex', "flex-direction": 'column',
                "align-items": 'center', gap: '8px', width: '100%',
              }}>
                <span style={{
                  "font-size": '10px', color: 'var(--text-ghost)',
                  "letter-spacing": '0.12em', "text-transform": 'uppercase',
                }}>
                  {t('chat.try_asking')}
                </span>
                <div style={{
                  display: 'flex', "flex-wrap": 'wrap',
                  "justify-content": 'center', gap: '6px', "max-width": '100%',
                }}>
                  <For each={exampleQueries()}>
                    {(ex) => (
                      <button
                        onClick={() => {
                          window.dispatchEvent(
                            new CustomEvent('astral:submit-query', { detail: { text: ex.query } })
                          );
                        }}
                        title={t('input.examples.run', { query: ex.query })}
                        style={{
                          display: 'inline-flex', "align-items": 'center', gap: '5px',
                          padding: '5px 10px', "border-radius": '999px',
                          background: `${ex.color}10`,
                          border: `1px solid ${ex.color}30`,
                          color: 'var(--text-secondary)',
                          "font-size": 'var(--font-caption)', "font-weight": 'var(--font-weight-medium)',
                          cursor: 'pointer',
                          transition: 'all 180ms ease',
                        }}
                        onMouseEnter={(e) => {
                          e.currentTarget.style.background = `${ex.color}22`;
                          e.currentTarget.style.borderColor = `${ex.color}60`;
                          e.currentTarget.style.color = 'var(--text-primary)';
                          e.currentTarget.style.transform = 'translateY(-1px)';
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.background = `${ex.color}10`;
                          e.currentTarget.style.borderColor = `${ex.color}30`;
                          e.currentTarget.style.color = 'var(--text-secondary)';
                          e.currentTarget.style.transform = 'translateY(0)';
                        }}
                      >
                        <span style={{ display: 'inline-flex', color: ex.color, "font-weight": '700' }}>
                          {typeof ex.glyph === 'string' ? ex.glyph : <Dynamic component={ex.glyph} size={12} />}
                        </span>
                        {ex.label}
                      </button>
                    )}
                  </For>
                </div>
              </div>
            </div>
          }
        >
          <For each={chatStore.messages}>
            {(msg, idx) => {
              const isUser = msg.role === 'user';
              /* Astral talking about itself, not answering. Today: a turn that
                 could not reach any data service. Quieter than an answer and
                 quieter still than a failure — transparent instead of a filled
                 bubble, a dashed edge, and a round info mark rather than the
                 triangle this app reserves for things that broke. The wording is
                 untouched: it arrives already written and already localised from
                 `ReplyLanguage::services_unreachable_reply()`, and the job here
                 is only to stop shouting over it. */
              const isNotice = () => msg.variant === 'notice';
              const isStreaming = () => streaming() && streamMsgId() === msg.id;
              const isEmpty = () => !msg.content;
              const isNew = () => idx() >= renderedCount() - 2; // Last 2 messages are "new"
              // Motion: fade-in the bubble for new assistant messages.
              // We use a per-message signal so the class is removed after the animation
              // and subsequent reactive updates (streaming tokens) don't re-trigger it.
              const [bubbleEntered, setBubbleEntered] = createSignal(false);
              if (!isUser && isNew()) {
                setTimeout(() => setBubbleEntered(true), 260);
              } else {
                // Already-rendered messages start as entered
                setBubbleEntered(true);
              }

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
                    {/* Thought trace — shown above bubble for assistant messages that have phases */}
                    <Show when={!isUser && msg.phases && msg.phases.length > 0}>
                      <ThoughtTrace
                        phases={msg.phases!}
                        allDone={msg.phases!.every((p) => p.status === 'done' || p.status === 'error')}
                      />
                    </Show>

                    <div
                      class={`${isStreaming() ? 'streaming-cursor' : ''}${!isUser && !bubbleEntered() ? ' message-entering' : ''}`}
                      role={isNotice() ? 'status' : undefined}
                      style={{
                        padding: isEmpty() ? '10px 14px' : '8px 12px',
                        "font-size": 'var(--font-caption)',
                        "line-height": '1.6',
                        "word-break": 'break-word',
                        "white-space": 'pre-wrap',
                        display: isNotice() ? 'flex' : undefined,
                        "align-items": isNotice() ? 'flex-start' : undefined,
                        gap: isNotice() ? '7px' : undefined,
                        background: isUser
                          ? 'rgba(255,122,61,0.12)'
                          : isNotice()
                          ? 'transparent'
                          : isStreaming()
                          ? 'rgba(255,255,255,0.05)'
                          : 'var(--surface-1)',
                        color: isUser ? 'var(--text-primary)' : 'var(--text-secondary)',
                        border: isUser
                          ? '1px solid rgba(255,122,61,0.2)'
                          : isNotice()
                          ? '1px dashed var(--border-default)'
                          : isStreaming()
                          ? '1px solid rgba(255,122,61,0.15)'
                          : '1px solid var(--border-subtle)',
                        "border-radius": isUser ? '12px 12px 2px 12px' : '2px 12px 12px 12px',
                        "box-shadow": isNotice()
                          ? 'none'
                          : isStreaming()
                          ? '0 0 12px rgba(255,122,61,0.08)'
                          : '0 1px 3px rgba(0,0,0,0.1)',
                        transition: 'border-color 0.3s ease, box-shadow 0.3s ease, background 0.3s ease',
                      }}
                    >
                      <Show when={isNotice()}>
                        <InfoIcon
                          size={13}
                          style={{ color: 'var(--text-muted)', "margin-top": '3px' }}
                        />
                      </Show>
                      {/* Wrapped in its own box only for the notice, which lays
                          its icon and sentence out as a row. */}
                      {msg.browser
                        ? (
                          // Browser mode (#17): live steps, Stop, then the answer.
                          <BrowserTurn
                            view={msg.browser}
                            content={msg.content}
                            onStop={() => void stopBrowserTurn(msg.browser!.chatId)}
                          />
                        )
                        : isNotice()
                        ? <span style={{ "min-width": '0' }}>{msg.content}</span>
                        : (msg.content || '')}
                      {/* Thinking/building indicator — only shown when there are no phases yet */}
                      <Show when={isEmpty() && !isUser && !msg.browser && (!msg.phases || msg.phases.length === 0)}>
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
                        <Show when={msg.usage!.provider}>
                          {(() => {
                            const p = msg.usage!.provider!;
                            const m = msg.usage!.model;
                            const label = p === 'gemini' ? 'Gemini' : p === 'turbo' ? 'Local' : p.charAt(0).toUpperCase() + p.slice(1);
                            const color = p === 'gemini' ? '#4285F4' : p === 'turbo' ? '#76b900' : 'var(--accent)';
                            // Hide model when backend has aliased it to the same string (e.g. "turbo").
                            const showModel = m && m !== p;
                            return (
                              <>
                                <span style={{
                                  display: 'inline-flex', "align-items": 'center', gap: '3px',
                                  padding: '1px 6px', "border-radius": '4px',
                                  background: `${color}22`, color,
                                  "font-weight": '600', "font-size": '8.5px',
                                  "letter-spacing": '0.03em',
                                  "margin-right": '4px',
                                }}>
                                  <span style={{ width: '4px', height: '4px', "border-radius": '50%', background: color }} />
                                  {label}{showModel ? ` · ${m}` : ''}
                                </span>
                              </>
                            );
                          })()}
                        </Show>
                        {/* The model the user picked, when it is not the one
                            above. Astral never substitutes a model quietly:
                            this is the line that stops "Openrouter ·
                            meta-llama/llama-3.3-70b-instruct" from reading as
                            the DeepSeek the user chose. */}
                        <Show when={msg.usage!.requested_model}>
                          {(requested) => (
                            <span
                              title={t('chat.usage.substituted_tip', {
                                chosen: requested(),
                                actual: msg.usage!.model ?? t('common.other'),
                              })}
                              style={{
                                display: 'inline-flex', "align-items": 'center', gap: '3px',
                                padding: '1px 6px', "border-radius": '4px',
                                background: 'rgba(226,75,74,0.15)',
                                color: '#e2555a',
                                border: '1px solid rgba(226,75,74,0.3)',
                                "font-weight": '600', "font-size": '8.5px',
                                "letter-spacing": '0.03em',
                                "margin-right": '4px',
                                cursor: 'help',
                              }}
                            >
                              {t('chat.usage.substituted', { model: requested() })}
                            </span>
                          )}
                        </Show>
                        {/* Why the pick was bypassed, when there is a reason
                            beyond "no key stored". Rust has stamped this since
                            the keychain fallback stopped being silent and
                            nothing drew it, so the disclosure lived on the wire
                            and on no screen. */}
                        <Show when={msg.usage!.byok_fallback}>
                          <span
                            title={t('chat.usage.byok_fallback_tip')}
                            style={{
                              display: 'inline-flex', "align-items": 'center', gap: '3px',
                              padding: '1px 6px', "border-radius": '4px',
                              background: 'rgba(245,158,11,0.15)',
                              color: '#f59e0b',
                              border: '1px solid rgba(245,158,11,0.3)',
                              "font-weight": '600', "font-size": '8.5px',
                              "letter-spacing": '0.03em',
                              "margin-right": '4px',
                              cursor: 'help',
                            }}
                          >
                            {t('chat.usage.byok_fallback')}
                          </span>
                        </Show>
                        {t('chat.usage.tokens', { count: formatNumber(msg.usage!.total_tokens) })}
                        <Show when={msg.usage!.cost_usd !== undefined && msg.usage!.cost_usd! > 0}>
                          {` \u00B7 $${msg.usage!.cost_usd!.toFixed(6)}`}
                        </Show>
                        <Show when={msg.usage!.response_time_ms}>
                          {` \u00B7 ${(msg.usage!.response_time_ms! / 1000).toFixed(1)}s`}
                        </Show>
                        <Show when={msg.usage!.services_called && msg.usage!.services_called!.length > 0}>
                          {' \u00B7 ' + t(msg.usage!.services_called!.length === 1 ? 'chat.usage.services_one' : 'chat.usage.services', { count: String(msg.usage!.services_called!.length) })}
                          {' \u00B7 '}
                          <span
                            style={{ cursor: 'pointer', "text-decoration": 'underline', color: 'var(--accent)' }}
                            title={t('chat.usage.reopen_tip')}
                            onClick={() => {
                              // Re-submit the original query to reopen panels
                              const userMsg = chatStore.messages.find(m => m.timestamp < msg.timestamp && m.role === 'user');
                              if (userMsg) {
                                window.dispatchEvent(new CustomEvent('astral:submit-query', { detail: { text: userMsg.content } }));
                              }
                            }}
                          >{t('chat.usage.reopen')}</span>
                        </Show>
                        <Show when={msg.usage!.result_count}>
                          {' \u00B7 ' + t(msg.usage!.result_count === 1 ? 'chat.usage.results_one' : 'chat.usage.results', { count: String(msg.usage!.result_count) })}
                        </Show>
                        <Show when={msg.usage!.pages_crawled !== undefined && msg.usage!.pages_crawled! > 0}>
                          {' \u00B7 ' + t(msg.usage!.pages_crawled === 1 ? 'chat.usage.pages_one' : 'chat.usage.pages', { count: String(msg.usage!.pages_crawled) })}
                        </Show>
                        <Show when={msg.usage!.search_queries && msg.usage!.search_queries!.length > 0}>
                          {' \u00B7 ' + t(msg.usage!.search_queries!.length === 1 ? 'chat.usage.searches_one' : 'chat.usage.searches', { count: String(msg.usage!.search_queries!.length) })}
                        </Show>
                      </span>
                    </Show>
                  </div>
                </div>
              );
            }}
          </For>
        </Show>
        {/* The browsing agent asks before it acts (#22). */}
        <ChatConfirm />
      </div>

      {/* Browser mode (#17): the site(s) this chat controls, Reset, Off. */}
      <Show when={browseEnabled()}>
        <BrowseModeBar />
      </Show>
    </div>
  );
};

export default ChatPanel;
