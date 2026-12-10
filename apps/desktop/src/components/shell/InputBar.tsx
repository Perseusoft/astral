import { type Component, createSignal, createEffect, Show, For, onMount, onCleanup } from 'solid-js';
import { Dynamic, Portal } from 'solid-js/web';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { chatStore } from '../../store/chat';
import { dataStore } from '../../store/data';
import { agentStatus } from '../../store/agent-status';
import { t } from '../../i18n';
import { isTauri } from '../../lib/platform';
import { TALK_MODE_ENABLED } from '../../lib/features';
import { agentSendText, agentSetModel } from '../../lib/commands';
import { gatewayFetch } from '../../lib/gateway-fetch';
import { applyModelSwitch } from '../../lib/model-switch';
import { searchMode, setMode } from '../../store/search-mode';
import { chatEnabled } from '../../store/chat-enabled';
import { demoMode } from '../../store/demoMode';
import { useBrowserBlocker, normalizeUserUrl } from '../../store/browser';
import { modelChoice, setModelChoice } from '../../store/model-choice';
import { talkMode, setTalkMode, isSpeaking, speak, stopSpeaking } from '../../store/voice';
import { speechLang, voiceGreeting, language } from '../../store/language';
import ModelPickerDialog from './ModelPickerDialog';
import { visibleModels } from '../../store/openrouter-models';
import { exampleQueries } from '../../lib/example-queries';
import { labelForProvider } from '../../lib/model-labels';
import { providerMark } from '../../lib/provider-mark';
import { useSpeechRecognition } from '../../hooks/useSpeechRecognition';
import { asContentLanguageReport, contentLanguageRequest } from '../../lib/content-language';
import { translateContent } from '../../store/content-language';

interface GatewayProvider {
  id: string;
  name?: string;
  cooldown?: boolean;
  cooldown_ms?: number;
}

import { selectionStore, setActionBarHidden } from '../../store/selection';
import { createTextDropTarget } from '../../lib/text-drag';
import { runAgentAction } from '../../lib/agent-action';
import { declaredHintsFrom } from '../../lib/declared-hints';
import { serviceMapFrom } from '../../lib/service-map';
import { OPEN_MODEL_PICKER_EVENT } from '../../lib/browser-agent';
import {
  browseEnabled,
  newBrowserConversation,
  privacyNoticePending,
  runBrowserTurn,
  toggleBrowseMode,
} from '../../store/browser-agent';
import BrowsePrivacyNotice from '../chat/BrowsePrivacyNotice';
import { LAYER } from '../../lib/layers';

/** Browser mode's accent (#17) — the same cyan the Web mode uses for "the open web". */
const BROWSE = '#00C9DB';

const InputBar: Component = () => {
  const [value, setValue] = createSignal('');
  const [processing, setProcessing] = createSignal(false);
  const [focused, setFocused] = createSignal(false);
  const [hovered, setHovered] = createSignal(false);
  const [examplesOpen, setExamplesOpen] = createSignal(false);
  const [modelPickerOpen, setModelPickerOpen] = createSignal(false);
  /** When set, a model switch is pending user confirmation about the conversation context. */
  const [pendingModel, setPendingModel] = createSignal<{ id: string } | null>(null);
  // Both are full-window modals (`position: fixed; inset: 0`), and a native
  // browser/streaming webview draws above all HTML — so, like every other
  // full-screen sheet, they move every native webview out of the way.
  useBrowserBlocker('input-model-picker', () => modelPickerOpen());
  useBrowserBlocker('input-model-switch', () => pendingModel() !== null);
  /** A model the backend refused. Shown, never only logged — see model-switch.ts. */
  const [modelNotice, setModelNotice] = createSignal<string | null>(null);

  /** Apply a model switch; when `fresh`, wipe the whole workspace for a clean slate:
   *  chat messages AND the canvas result panels (which are the visible session).
   *
   *  The ordering and the refusal handling live in `lib/model-switch.ts`; this
   *  only supplies the surfaces. Nothing visible changes until Rust has
   *  accepted the id. */
  function switchModel(id: string, fresh: boolean) {
    setModelNotice(null);
    void applyModelSwitch(id, fresh, {
      isTauri,
      setModel: agentSetModel,
      commit: setModelChoice,
      clearSession: () => {
        chatStore.clearMessages();
        newBrowserConversation();
        dataStore.clear();
      },
      onRefused: ({ id: refused, reason }) => {
        console.error('[astral] agentSetModel refused:', refused, reason);
        setModelNotice(
          t('input.model.refused', {
            model: displayModels().find((p) => p.id === refused)?.name ?? refused,
            id: refused,
            reason,
          }),
        );
      },
    }).finally(() => setPendingModel(null));
  }
  const [modePickerOpen, setModePickerOpen] = createSignal(false);
  const [providers, setProviders] = createSignal<GatewayProvider[]>([]);
  // Tauri: user-picked OpenRouter models (Settings → API Keys). Web: gateway provider chain.
  const displayModels = (): GatewayProvider[] => (isTauri() ? visibleModels() : providers());
  const currentModelName = () => {
    const choice = modelChoice();
    if (!choice) return t('input.model.auto_fallback');
    return displayModels().find((p) => p.id === choice)?.name ?? labelForProvider(choice);
  };
  /** One-time "press me" hint shown until the user has opened the examples. */
  const [hintVisible, setHintVisible] = createSignal(false);
  /** Motion: true while agent:searching is active — drives the sweep shimmer. */
  const [isSearching, setIsSearching] = createSignal(false);
  /** Motion: true while agent:error shake is active on the pill. */
  const [isShaking, setIsShaking] = createSignal(false);
  const inputBarUnlisteners: UnlistenFn[] = [];
  let inputRef: HTMLInputElement | undefined;

  // Voice input via Web Speech API (supported on macOS/Windows WebView; limited on Linux)
  // TODO: mic capability may require explicit Tauri WebView permission on some platforms.
  //       If the OS mic permission dialog does not appear in Tauri, add the `microphone`
  //       permission to apps/desktop/src-tauri/capabilities/default.json once Tauri
  //       exposes it — that is rust-engineer scope.
  /** Talk-mode failure surfaced in the UI — never only in the console. */
  const [voiceNotice, setVoiceNotice] = createSignal<string | null>(null);
  /** Utterance captured while the agent was still answering; sent when it frees up. */
  const [queuedUtterance, setQueuedUtterance] = createSignal<string | null>(null);

  const speech = useSpeechRecognition({
    // Getter, not a literal: changing the language in Settings takes effect on
    // the next recognition session without remounting the input bar.
    lang: speechLang,
    continuous: true,
    interimResults: true,
    alwaysListening: true,
    onFinal: (text) => {
      // NOTE: named `utterance`, not `t` — `t` is the translation function.
      const utterance = text.trim();
      if (!utterance) return;
      if (talkMode()) {
        // Anything transcribed while Astral is speaking is Astral's own voice
        // leaking back through the speakers — the mic is muted for exactly
        // that reason, but a result can still land in the gap between the TTS
        // starting and the guard closing the mic. Never submit it.
        if (isSpeaking()) return;
        // Cancel a reply whose audio is still being synthesized — the user has
        // moved on, they should not hear the previous answer start up now.
        stopSpeaking();
        if (processing()) {
          // A turn is still in flight. handleSubmit() would drop this on the
          // floor while leaving the transcript sitting in the box — which is
          // exactly what made talk mode feel like plain dictation. Hold it
          // and send it as soon as the agent is free.
          setQueuedUtterance(utterance);
          return;
        }
        setValue(utterance);
        setTimeout(() => handleSubmit(), 0);
      } else {
        setValue((prev) => (prev ? `${prev} ${utterance}` : utterance));
      }
    },
  });

  // Flush a queued utterance as soon as the agent finishes its turn.
  createEffect(() => {
    if (processing()) return;
    const queued = queuedUtterance();
    if (!queued) return;
    if (!talkMode()) { setQueuedUtterance(null); return; }
    setQueuedUtterance(null);
    // The user's follow-up supersedes the answer to the previous turn.
    stopSpeaking();
    setValue(queued);
    setTimeout(() => handleSubmit(), 0);
  });

  // Surface recognition failures instead of leaving talk mode dead and silent.
  createEffect(() => {
    const err = speech.error();
    if (!err) return;
    setVoiceNotice(err);
    // The session is gone; don't leave the button glowing as if it were live.
    if (talkMode()) setTalkMode(false);
  });

  // Echo guard: while Astral is speaking, pause the mic so it doesn't
  // transcribe its own voice and loop. Resume listening once it finishes,
  // as long as talk mode is still on. When talk mode goes off the mic must
  // stop here too — otherwise anything that turns it off outside the toggle
  // leaves a hot mic feeding the manual-dictation branch of onFinal.
  //
  // This effect belongs to the loop and to nothing else, so it does not run
  // while the loop is withheld: its `!talkMode()` branch stops the recognizer,
  // and with the feature off that branch would be permanently armed against
  // any other reason the mic might be open.
  createEffect(() => {
    if (!TALK_MODE_ENABLED) return;
    if (!talkMode()) {
      if (speech.isListening()) speech.stop();
      return;
    }
    if (isSpeaking()) {
      if (speech.isListening()) speech.stop();
    } else {
      // start() is idempotent — it will not open a second recognizer.
      speech.start();
    }
  });

  /**
   * A one-turn `Accept-Language` override, set by whoever dispatched the query.
   *
   * Null for every turn the user typed themselves. The only caller that sets it
   * is "ask the publisher for this in {language}" on a content-language badge,
   * and it is consumed by the send below and cleared immediately — an override
   * that outlived its turn would quietly change the language of everything
   * after it, which is the bug this is shaped to avoid.
   */
  const [turnLanguage, setTurnLanguage] = createSignal<string | null>(null);

  /**
   * Whether THIS turn should make the transport re-read the service manifest.
   *
   * Set by the panel reload button and by nothing else, and cleared the moment
   * the turn is sent. A reload already refetches the content; the manifest
   * behind it is cached for ten minutes, so a publisher who has just changed a
   * theme, added a page or added a language would press reload and see none of
   * it. Every other turn keeps the cache, because a manifest is a contract with
   * a version and re-reading it per question is a request per question.
   */
  const [turnRefreshManifest, setTurnRefreshManifest] = createSignal(false);

  // Language switched mid-conversation: re-open the session so the new BCP-47
  // tag applies to the very next utterance, no restart required.
  let appliedLang = language();
  createEffect(() => {
    const lang = language();
    if (lang === appliedLang) return;
    appliedLang = lang;
    if (talkMode() && !isSpeaking()) speech.restart();
  });

  /**
   * Toggle hands-free talk mode: greets, starts listening, speaks replies.
   *
   * Its only caller is the mic button, which is not rendered while
   * `TALK_MODE_ENABLED` is false. The guard is here as well so that the loop
   * cannot be started by a caller added later — a shortcut, a menu item, a
   * test — without the constant being flipped first.
   */
  const onTalkToggle = () => {
    if (!TALK_MODE_ENABLED) return;
    if (!speech.isSupported) {
      setVoiceNotice(t('voice.notice.unsupported'));
      return;
    }
    const next = !talkMode();
    setVoiceNotice(null);
    setQueuedUtterance(null);
    setTalkMode(next);
    if (next) {
      speak(voiceGreeting());
      speech.start();
    } else {
      speech.stop();
      stopSpeaking();
    }
  };

  const HINT_STORAGE_KEY = 'astral:examples-hint-dismissed';

  onMount(() => {
    const handleExternalQuery = (
      e: CustomEvent<{ text: string; language?: string; refreshManifest?: boolean }>,
    ) => {
      setValue(e.detail.text);
      // Only a reload sets this. See `turnRefreshManifest`.
      setTurnRefreshManifest(e.detail.refreshManifest === true);
      // A caller can ask for THIS turn in another language — "ask the publisher
      // for it in Spanish" from the content-language badge. It is deliberately
      // not written to the language store: one panel in another language is not
      // a decision to read the whole app in it. Cleared after the turn is sent
      // so the next question goes out in the user's own language again.
      setTurnLanguage(e.detail.language ?? null);
      // Submit after Solid picks up the new value
      setTimeout(() => handleSubmit(), 0);
    };
    window.addEventListener('astral:submit-query', handleExternalQuery as EventListener);
    onCleanup(() => window.removeEventListener('astral:submit-query', handleExternalQuery as EventListener));

    // Pre-fill input without submitting (for Note/Todo AI flow)
    const handlePrefill = (e: CustomEvent<{ text: string }>) => {
      setValue(e.detail.text);
      inputRef?.focus();
    };
    window.addEventListener('astral:prefill-input', handlePrefill as EventListener);
    onCleanup(() => window.removeEventListener('astral:prefill-input', handlePrefill as EventListener));

    // Browser mode's "pick another model" (a model without tool calling).
    const openModelPicker = () => {
      setModelPickerOpen(true);
      setModePickerOpen(false);
      setExamplesOpen(false);
    };
    window.addEventListener(OPEN_MODEL_PICKER_EVENT, openModelPicker);
    onCleanup(() => window.removeEventListener(OPEN_MODEL_PICKER_EVENT, openModelPicker));

    // Close popovers when clicking anywhere outside their roots.
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest('[data-examples-root]')) setExamplesOpen(false);
      // Model picker is a portaled modal that manages its own dismissal (backdrop).
      if (!target.closest('[data-mode-picker-root]')) setModePickerOpen(false);
    };
    document.addEventListener('click', onDocClick);
    onCleanup(() => {
      document.removeEventListener('click', onDocClick);
      inputBarUnlisteners.forEach((fn) => fn());
    });

    // Fetch available models for the picker.
    // In Tauri, the chat goes straight through Rust AstralMind → OpenRouter using the
    // BYOK key, so the picker lists whatever models the user enabled in
    // Settings → API Keys → OpenRouter (see store/openrouter-models.ts).
    // In web mode (no Tauri), chat goes through the gateway's provider chain instead.
    if (!isTauri()) {
      // Refresh every 15s so cooldown badges clear themselves after recovery.
      const loadProviders = () => {
        fetch(`${GATEWAY_URL}/v1/chat/providers`)
          .then((r) => r.json())
          .then((data: { providers: GatewayProvider[] }) => setProviders(data.providers ?? []))
          .catch(() => setProviders([]));
      };
      loadProviders();
      const refreshProviders = setInterval(loadProviders, 15_000);
      onCleanup(() => clearInterval(refreshProviders));
    }

    // Show the "press me" hint once, a short moment after first launch.
    if (localStorage.getItem(HINT_STORAGE_KEY) !== '1') {
      const id = setTimeout(() => setHintVisible(true), 1500);
      onCleanup(() => clearTimeout(id));
    }

    // Auto-focus the input on launch
    setTimeout(() => inputRef?.focus(), 300);

    // Motion: agent:searching — start sweep shimmer on the pill
    if (isTauri()) {
      listen<{ services: string[]; query: string }>('agent:searching', () => {
        setIsSearching(true);
      }).then((u) => { inputBarUnlisteners.push(u); });

      // Motion: clear searching shimmer when any terminal event arrives
      const clearSearching = () => setIsSearching(false);
      listen('agent:action_result', clearSearching).then((u) => { inputBarUnlisteners.push(u); });
      listen('agent:response', clearSearching).then((u) => { inputBarUnlisteners.push(u); });
      listen('agent:error', (e) => {
        clearSearching();
        // Shake the InputBar pill — used as fallback when no panel_id in error
        setIsShaking(true);
        setTimeout(() => setIsShaking(false), 320);
      }).then((u) => { inputBarUnlisteners.push(u); });
    }

    // Dynamic greeting from the LLM on first open (not hardcoded)
    if (chatStore.messages.length === 0 && !isTauri()) {
      const greetingId = chatStore.addMessage('assistant', '');
      gatewayFetch(`${GATEWAY_URL}/v1/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: [{ role: 'user', content: 'greet me, introduce yourself briefly' }],
          demoMode: demoMode(),
          // Even the greeting says which language we want back, so a service
          // reached on this turn is asked in the user's language too.
          content_language: contentLanguageRequest(translateContent()),
        }),
      })
        .then(res => res.json())
        .then(result => {
          chatStore.updateMessage(greetingId, result.content || t('chat.greeting.short'));
        })
        .catch(() => {
          chatStore.updateMessage(greetingId, t('chat.greeting.fallback'));
        });
    }
  });

  // In Tauri mode, all queries go through Rust AstralMind via IPC (agent_send_text).
  // AstralMind handles UADP autodiscovery, service matching, and data fetching.
  // In web mode, queries go through the gateway's agentic LLM flow.

  // Tauri serves the app at tauri://localhost so window.location.hostname is
  // 'localhost' in BOTH dev and prod. import.meta.env.DEV is the correct flag.
  const GATEWAY_URL = import.meta.env.VITE_GATEWAY_URL || (import.meta.env.DEV ? 'http://localhost:4030' : 'https://astral-gateway.perseusoft.tech');

  /**
   * Web-only: agentic flow via gateway.
   * The LLM decides what UADP services to call, gateway executes them,
   * returns chat response + data results.
   */
  async function webProcess(content: string, mode: string) {
    const msgId = chatStore.messages[chatStore.messages.length - 1]?.id;

    // Thinking status messages that progress over time
    const thinkingMessages = [
      t('thinking.1'),
      t('thinking.2'),
      t('thinking.3'),
      t('thinking.4'),
      t('thinking.5'),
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

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 90000);

      const choice = modelChoice();
      const res = await gatewayFetch(`${GATEWAY_URL}/v1/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: history,
          mode,
          demoMode: demoMode(),
          ...(choice ? { provider: choice } : {}),
          // §19: the gateway negotiates Accept-Language with every service it
          // calls on our behalf, and reports back what each one answered in.
          // `turnLanguage()` is the per-turn override — normally null, set only
          // when the user asked a publisher for another language by name.
          content_language: contentLanguageRequest(translateContent(), turnLanguage()),
          // §18: only a reload asks the gateway to re-read the manifest behind
          // the answer. Absent on every other turn, which is the cached default.
          ...(turnRefreshManifest() ? { refresh_manifest: true } : {}),
        }),
        signal: controller.signal,
      });

      clearTimeout(timeout);

      /**
       * The turn is over and it produced nothing.
       *
       * Two places have to hear it, which is why this is one call and not six
       * copies of two lines. The chat keeps the full sentence, as it always
       * has. `agentStatus.fail` is what lets the loading state END rather than
       * vanish: a surface that narrated three steps and then simply stopped
       * being there tells the reader less than never having appeared, because
       * they are left deciding for themselves whether it worked.
       */
      const fail = (message: string): void => {
        if (msgId) chatStore.updateMessage(msgId, message);
        agentStatus.fail(message);
      };

      if (res.status === 422) {
        const err = await res.json();
        fail(err.message);
        return;
      }

      if (res.status === 429) {
        fail(t('error.too_many_requests'));
        return;
      }

      if (!res.ok) {
        const body = await res.json().catch(() => null);
        const errMsg: string = body?.error || t('error.with_status', { status: String(res.status) });
        // Distinguish quota vs generic rate-limit — helps the user pick
        // another model from the dropdown instead of just "wait a minute".
        const isQuotaOut =
          /RESOURCE_EXHAUSTED|quota|limit.?:.?0|free_tier/i.test(errMsg);
        const isRateLimit =
          errMsg.includes('429') || /rate ?limit|too many/i.test(errMsg);

        const picked = choice || 'Auto';
        let msg: string;
        if (isQuotaOut && choice === 'gemini') {
          msg = t('error.quota.gemini');
        } else if (isQuotaOut) {
          msg = t('error.quota.model', { model: picked });
        } else if (isRateLimit) {
          msg = t('error.ai_busy');
        } else {
          msg = t('error.generic');
        }
        fail(msg);
        return;
      }

      const result = await res.json();

      // Update chat with the agent's response
      if (msgId) {
        const usage = result.usage ? {
          prompt_tokens: result.usage.prompt_tokens,
          completion_tokens: result.usage.completion_tokens,
          total_tokens: (result.usage.prompt_tokens ?? 0) + (result.usage.completion_tokens ?? 0),
          services_called: result.data?.filter((d: any) => d.success).map((d: any) => d.serviceId) ?? [],
          model: result.model,
          provider: result.provider,
          // Same rule as the Tauri path (`mark_model_not_used` in
          // `agent_runtime/mind.rs`): if the turn was not served by what the
          // user picked, the status line says which model they picked as well
          // as which one answered. The gateway 400s on a provider it does not
          // have — that lands in the `!res.ok` branch above — but a provider in
          // cooldown is NOT an error there: `callChatCompletion` falls through
          // to the rest of the chain, answers, and reports the provider that
          // really served it. That is the silent substitution on this path.
          ...(choice && result.provider && result.provider !== choice
            ? { requested_model: choice }
            : {}),
          response_time_ms: result.response_time_ms,
          search_mode: mode as 'uadp' | 'web',
        } : undefined;
        chatStore.updateMessage(msgId, result.content || t('common.done'), usage);
      }

      // Render data panels from UADP services (decided by the LLM)
      if (result.data && Array.isArray(result.data)) {
        const categoryMap: Record<string, string> = {
          nova: 'social:reading', pulse: 'social:visual', orbit: 'banking', zinc: 'banking',
          market: 'commerce', stream: 'media:video', echo: 'messaging', herald: 'news',
          lyra: 'media:music', vortex: 'media:vod', beacon: 'communication:email',
          compass: 'transport', flame: 'food:delivery', atlas: 'productivity:calendar',
        };
        // Same as the Tauri path in `ChatPanel`: the store is told how many
        // answers this turn has before the first panel is created, so several
        // services answering one question share the canvas instead of stacking.
        dataStore.beginArrival(
          result.data.filter((d: any) => d.success && d.data).length,
        );
        for (const svcResult of result.data) {
          if (svcResult.success && svcResult.data) {
            dataStore.addRawData(
              svcResult.serviceId,
              svcResult.data,
              { category: categoryMap[svcResult.serviceId] || '' },
              // §17/§20 — the service's own `ai_hints.rendering`, which is what
              // the themed region is built from. It used to be dropped here,
              // and the whole browser path was therefore unthemed: every
              // publisher rendered in Astral's tokens and nothing on screen
              // said which one you were reading beyond the attribution line.
              declaredHintsFrom(svcResult.rendering),
              asContentLanguageReport(svcResult.language),
              svcResult.publisher,
              // The service's map of itself (§18) and its mark (§20.3): the
              // manifest's `navigation` block, its `i18n` overlay,
              // `languages.content` and the gateway-hosted mark URL, all
              // forwarded from the same manifest read that produces
              // `publisher`. With them the menu lists every page the service
              // has, grouped under the publisher's own headings and labelled in
              // the reader's language, and the lockup draws the real artwork;
              // without them it falls back to the response's `links` and a
              // monogram. An absent key is left absent, which the store reads
              // as "not told" — different from a service that declares it has
              // no navigation.
              serviceMapFrom(svcResult, GATEWAY_URL),
            );
          } else {
            console.warn(`[astral] Service failed:`, svcResult.serviceId, svcResult);
          }
        }
        dataStore.endArrival();
      }
    } catch (e: any) {
      console.error('[astral] Gateway error:', e?.message || e, `URL: ${GATEWAY_URL}/v1/chat`);
      const message = e?.name === 'AbortError'
        ? t('error.timeout')
        : t('error.gateway_unreachable', { url: GATEWAY_URL, detail: e?.message || t('error.check_connection') });
      if (msgId) chatStore.updateMessage(msgId, message);
      agentStatus.fail(message);
    } finally {
      clearInterval(thinkingInterval);
    }
  }

  async function handleSubmit() {
    const content = value().trim();
    if (!content) return;
    if (processing()) {
      // Never silently drop a spoken utterance. In talk mode the user has no
      // way of knowing the agent was busy — hold it and send it when the turn
      // ends. Typed input stays in the box, as before.
      if (talkMode()) {
        setQueuedUtterance(content);
        setValue('');
      }
      return;
    }

    // The agentic chat is off (#209): the bar only searches and opens URLs. No agent turn runs
    // and nothing is written into the chat history.
    if (!chatEnabled()) {
      setValue('');
      dataStore.spawnBrowserPanel(normalizeUserUrl(content));
      return;
    }

    // Browser mode (#17): the chat drives a browser tab with on-device tools.
    // `runBrowserTurn` writes both bubbles and never rejects.
    if (isTauri() && browseEnabled()) {
      setValue('');
      setProcessing(true);
      agentStatus.setThinking(content);
      try {
        await runBrowserTurn(content);
      } finally {
        setProcessing(false);
        agentStatus.setIdle();
      }
      return;
    }

    // If items are selected, send as contextual AI action
    if (selectionStore.count > 0) {
      const sources = selectionStore.items.map(s => s.item);
      const prompt = content;
      setValue('');
      setProcessing(true);
      chatStore.addMessage('user', `${t('input.selection.prefix', { count: String(sources.length) })} ${prompt}`);
      try {
        // 'ask' — the user is asking a free-form question about the selection,
        // not requesting a summary. The gateway's 'summarize' fallback prompt
        // for custom prompts is deliberately terse ("nothing more, nothing
        // less"); 'ask' actually answers the question in depth.
        await runAgentAction('ask', sources, { customPrompt: prompt });
      } catch (e) {
        console.error('[astral] context action error:', e);
      } finally {
        setProcessing(false);
        selectionStore.clear();
      }
      return;
    }

    setValue('');
    setProcessing(true);
    agentStatus.setThinking(content);
    chatStore.addMessage('user', content);
    chatStore.addMessage('assistant', '');

    const mode = searchMode();

    try {
      if (isTauri()) {
        // The same one-turn override the gateway path uses: Rust re-validates
        // it and falls back to the app language, so a junk tag cannot break a
        // turn.
        await agentSendText(content, mode, 'default', turnLanguage());
      } else {
        await webProcess(content, mode);
        return;
      }
    } catch (e) {
      console.error('[astral] submit error:', e);
      const message = t('error.prefixed', { detail: String(e) });
      chatStore.addMessage('assistant', message);
      agentStatus.fail(message);
    } finally {
      setProcessing(false);
      agentStatus.setIdle();
      // The override belonged to this turn and nothing after it.
      setTurnLanguage(null);
      setTurnRefreshManifest(false);
    }
  }

  /** Dragged text can be dropped on the bar as well as on the chat sidebar. */
  const [dropOver, setDropOver] = createSignal(false);
  const inputDrop = createTextDropTarget(setDropOver);

  const isActive = () => focused() || hovered() || processing() || dropOver();
  const hasText = () => value().trim().length > 0;

  return (
    <div
      class="astral-input-row"
      data-native-shell
      onClick={() => inputRef?.focus()}
      /* The second drop target for dragged text. The chat sidebar is the obvious
         one, but it can be closed (`chatMode` 'hidden' / 'bubble') and the input
         bar never is — and the bar is where the attachment chip appears, so
         dropping on the thing that will show the result is the shorter gesture.
         Both land in the same place: `selectionStore`, as context for the next
         question. See `lib/text-drag.ts`. */
      onDragEnter={inputDrop.onDragEnter}
      onDragOver={inputDrop.onDragOver}
      onDragLeave={inputDrop.onDragLeave}
      onDrop={inputDrop.onDrop}
      style={{
        "flex-shrink": '0',
        display: 'flex',
        "align-items": 'center',
        "justify-content": 'center',
        background: 'transparent',
        position: 'relative',
        // Shared with the error report notice, which must stack above it (#110).
        "z-index": String(LAYER.inputRow),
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

      {/* Dragging text over the bar. One line, above the pill, in the same place
          the voice notice uses — and it names the outcome ("ask about this")
          rather than the mechanism, because the mechanism is not the part the
          user is deciding about mid-drag. */}
      <Show when={dropOver()}>
        <div
          aria-hidden="true"
          style={{
            position: 'absolute',
            bottom: 'calc(100% + 10px)',
            left: '50%',
            transform: 'translateX(-50%)',
            display: 'flex',
            "align-items": 'center',
            gap: '6px',
            padding: '6px 12px',
            background: 'rgba(14,10,24,0.92)',
            border: '1px solid rgba(255,122,61,0.45)',
            "border-radius": '999px',
            "backdrop-filter": 'blur(10px)',
            "pointer-events": 'none',
            "white-space": 'nowrap',
            animation: 'actionbar-in 140ms ease',
          }}
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#FF7A3D" stroke-width="2" stroke-linecap="round">
            <path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8" />
          </svg>
          <span style={{ "font-size": '11px', "font-weight": '600', color: '#FF7A3D' }}>{t('chat.drop.title')}</span>
        </div>
      </Show>

      {/* Voice notice — talk mode must never fail silently. Anything that
          prevents the loop from running (no speech API, denied mic, dead
          session) is said here, above the pill, with a way to dismiss it. */}
      <Show when={voiceNotice()}>
        {(notice) => (
          <div
            role="status"
            data-native-occluder
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'absolute',
              bottom: 'calc(100% + 10px)',
              left: '50%',
              transform: 'translateX(-50%)',
              "max-width": '560px',
              display: 'flex',
              "align-items": 'flex-start',
              gap: '10px',
              padding: '10px 12px',
              "border-radius": '10px',
              background: 'rgba(239,68,68,0.12)',
              border: '1px solid rgba(239,68,68,0.35)',
              color: 'var(--text-primary)',
              "font-size": 'var(--font-caption)',
              "line-height": '1.45',
              "backdrop-filter": 'blur(12px)',
              "z-index": '1003',
              cursor: 'default',
            }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#ef4444"
              stroke-width="2" stroke-linecap="round" style={{ "flex-shrink": '0', "margin-top": '1px' }}>
              <line x1="1" y1="1" x2="23" y2="23" />
              <path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6" />
              <path d="M17 16.95A7 7 0 0 1 5 12v-2m14 0v2a7 7 0 0 1-.11 1.23" />
              <line x1="12" y1="19" x2="12" y2="22" />
            </svg>
            <span style={{ flex: '1' }}>{notice()}</span>
            <button
              onClick={() => setVoiceNotice(null)}
              title={t('voice.notice.dismiss')}
              aria-label={t('voice.notice.dismiss')}
              style={{
                background: 'none', border: 'none', cursor: 'pointer', padding: '0',
                color: 'var(--text-muted)', display: 'flex', "flex-shrink": '0',
              }}
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </div>
        )}
      </Show>

      {/* Model notice — a model the backend would not accept. Said here rather
          than logged, because the alternative is a tick next to a model that
          is not answering and a status line the user has no reason to doubt. */}
      <Show when={modelNotice()}>
        {(notice) => (
          <div
            role="alert"
            data-native-occluder
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'absolute',
              bottom: 'calc(100% + 10px)',
              left: '50%',
              transform: 'translateX(-50%)',
              "max-width": '560px',
              display: 'flex',
              "align-items": 'flex-start',
              gap: '10px',
              padding: '10px 12px',
              "border-radius": '10px',
              background: 'rgba(239,68,68,0.12)',
              border: '1px solid rgba(239,68,68,0.35)',
              color: 'var(--text-primary)',
              "font-size": 'var(--font-caption)',
              "line-height": '1.45',
              "backdrop-filter": 'blur(12px)',
              "z-index": '1003',
              cursor: 'default',
            }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#ef4444"
              stroke-width="2" stroke-linecap="round" style={{ "flex-shrink": '0', "margin-top": '1px' }}>
              <circle cx="12" cy="12" r="10" />
              <path d="M12 8v4M12 16h.01" />
            </svg>
            <span style={{ flex: '1' }}>{notice()}</span>
            <button
              onClick={() => setModelNotice(null)}
              title={t('voice.notice.dismiss')}
              aria-label={t('voice.notice.dismiss')}
              style={{
                background: 'none', border: 'none', cursor: 'pointer', padding: '0',
                color: 'var(--text-muted)', display: 'flex', "flex-shrink": '0',
              }}
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </div>
        )}
      </Show>

      {/* Main input container.

          `input-talking-*` below are the loop's two resting states and belong
          to it alone — `talkMode()` is gated on TALK_MODE_ENABLED, so neither
          class is reachable while the feature is withheld and the pill keeps
          its ordinary idle / processing / searching appearance. */}
      <div
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        data-tour="input"
        class={`astral-input-pill ${processing() ? 'input-processing' : ''} ${isSearching() ? 'input-searching' : ''} ${isShaking() ? 'panel-error-shake' : ''} ${talkMode() ? (isSpeaking() ? 'input-talking-speaking' : 'input-talking-listening') : ''}`}
        style={{
          width: '100%',
          "max-width": '640px',
          height: '44px',
          display: 'flex',
          "align-items": 'center',
          gap: '10px',
          padding: '0 6px 0 18px',
          "border-radius": '22px',
          background: focused() ? 'var(--surface-2)' : hovered() ? 'var(--surface-hover)' : 'var(--surface-1)',
          border: `1px solid ${focused() ? 'rgba(255,122,61,0.4)' : 'var(--border-default)'}`,
          "box-shadow": focused()
            ? '0 0 0 3px rgba(255,122,61,0.1), 0 8px 32px rgba(0,0,0,0.3), inset 0 1px 0 var(--border-subtle)'
            : hovered()
            ? '0 4px 16px rgba(0,0,0,0.2), inset 0 1px 0 var(--border-subtle)'
            : '0 2px 8px rgba(0,0,0,0.15)',
          transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
          position: 'relative',
          "z-index": '1001',
        }}
      >
        {/* Sparkle button — opens the examples popover (kept visually distinct
            from the Astral brand mark, which now appears only in the welcome
            screen and the topbar drag region — not repeated as a UI icon). */}
        <div data-examples-root style={{ position: 'relative', "flex-shrink": '0' }}>
          <button
            aria-label={t('input.examples.aria')}
            title={t('input.examples.title')}
            onClick={(e) => {
              e.stopPropagation();
              setExamplesOpen(!examplesOpen());
              setHintVisible(false);
              localStorage.setItem(HINT_STORAGE_KEY, '1');
            }}
            class={!examplesOpen() && !processing() && hintVisible() ? 'astral-icon-pulse' : ''}
            style={{
              display: 'inline-flex', "align-items": 'center', gap: '4px',
              height: '28px', padding: '0 8px 0 6px',
              "border-radius": '999px',
              background: examplesOpen() ? 'rgba(255,122,61,0.12)' : 'var(--surface-2)',
              border: `1px solid ${examplesOpen() ? 'rgba(255,122,61,0.35)' : 'var(--border-default)'}`,
              cursor: 'pointer',
              transition: 'background 180ms ease, border-color 180ms ease',
            }}
            onMouseEnter={(e) => {
              if (!examplesOpen()) {
                e.currentTarget.style.background = 'var(--surface-hover)';
                e.currentTarget.style.borderColor = 'rgba(255,122,61,0.25)';
              }
            }}
            onMouseLeave={(e) => {
              if (!examplesOpen()) {
                e.currentTarget.style.background = 'var(--surface-2)';
                e.currentTarget.style.borderColor = 'var(--border-default)';
              }
            }}
          >
            <Show when={processing()} fallback={
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linecap="round" style={{ "flex-shrink": '0' }}>
                <path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8"/>
              </svg>
            }>
              <div class="animate-orb" style={{ width: '10px', height: '10px', "border-radius": '50%', background: 'var(--accent)' }} />
            </Show>
            {/* Chevron — signals this is an interactive button with a menu */}
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"
              style={{
                color: examplesOpen() ? 'var(--accent)' : 'var(--text-muted)',
                transform: examplesOpen() ? 'rotate(180deg)' : 'none',
                transition: 'transform 180ms ease, color 180ms ease',
                opacity: '0.9',
              }}>
              <path d="M6 9l6 6 6-6"/>
            </svg>
          </button>

          {/* First-time hint bubble ("Hey, press me!") */}
          <Show when={hintVisible() && !examplesOpen() && !processing()}>
            <div style={{
              position: 'absolute', bottom: 'calc(100% + 10px)', left: '-8px',
              "white-space": 'nowrap',
              padding: '6px 10px', "border-radius": '10px',
              background: 'linear-gradient(135deg, #FF7A3D, #FFB84D)',
              color: '#0a0a14',
              "font-size": 'var(--font-caption)', "font-weight": 'var(--font-weight-bold)',
              "letter-spacing": '0.02em',
              "box-shadow": '0 6px 20px rgba(255,122,61,0.4)',
              "z-index": '50',
              "animation": 'astral-hint-bounce 2.4s ease-in-out infinite',
            }}>
              {t('input.examples.hint')}
              <span style={{
                position: 'absolute', bottom: '-4px', left: '18px',
                width: '8px', height: '8px',
                background: '#FFB84D',
                transform: 'rotate(45deg)',
              }} />
            </div>
          </Show>

          {/* Examples popover */}
          <Show when={examplesOpen()}>
            <div
              class="animate-fade-up"
              data-native-occluder
              style={{
                position: 'absolute', bottom: 'calc(100% + 12px)', left: '-12px',
                "min-width": '300px', "max-width": '420px',
                padding: '10px',
                background: 'var(--panel-bg)',
                "backdrop-filter": 'var(--panel-blur)',
                border: '1px solid var(--border-subtle)',
                "border-radius": '14px',
                "box-shadow": '0 16px 40px rgba(0,0,0,0.45)',
                "z-index": '50',
              }}
            >
              <div style={{
                "font-size": '10px', color: 'var(--text-ghost)',
                "letter-spacing": '0.12em', "text-transform": 'uppercase',
                padding: '4px 6px 8px',
              }}>
                {t('input.examples.heading')}
              </div>
              <div style={{
                display: 'flex', "flex-wrap": 'wrap', gap: '6px',
              }}>
                <For each={exampleQueries()}>
                  {(ex) => (
                    <button
                      onClick={() => {
                        setExamplesOpen(false);
                        window.dispatchEvent(
                          new CustomEvent('astral:submit-query', { detail: { text: ex.query } })
                        );
                      }}
                      title={t('input.examples.run', { query: ex.query })}
                      style={{
                        display: 'inline-flex', "align-items": 'center', gap: '6px',
                        padding: '6px 11px', "border-radius": '999px',
                        background: `${ex.color}12`,
                        border: `1px solid ${ex.color}30`,
                        color: 'var(--text-primary)',
                        "font-size": 'var(--font-caption)', "font-weight": 'var(--font-weight-medium)',
                        cursor: 'pointer',
                        transition: 'all 160ms ease',
                      }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.background = `${ex.color}24`;
                        e.currentTarget.style.borderColor = `${ex.color}66`;
                        e.currentTarget.style.transform = 'translateY(-1px)';
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.background = `${ex.color}12`;
                        e.currentTarget.style.borderColor = `${ex.color}30`;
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
          </Show>
        </div>

        {/* Model + Mode pickers — hidden when selection is active to reduce clutter */}
        <Show when={selectionStore.count === 0}>
        <div data-model-picker-root style={{ position: 'relative', "flex-shrink": '0' }}>
          <button
            data-tour="model"
            aria-label={t('input.model.aria')}
            title={t('input.model.tooltip', { model: currentModelName() })}
            onClick={(e) => {
              e.stopPropagation();
              setModelPickerOpen(!modelPickerOpen());
              setExamplesOpen(false);
            }}
            style={{
              display: 'flex', "align-items": 'center', gap: '5px',
              padding: '4px 8px', "border-radius": '999px',
              background: modelPickerOpen() ? 'rgba(255,122,61,0.12)' : 'var(--surface-2)',
              border: `1px solid ${modelPickerOpen() ? 'rgba(255,122,61,0.35)' : 'var(--border-default)'}`,
              color: modelChoice() ? 'var(--accent)' : 'var(--text-secondary)',
              "font-size": 'var(--font-caption)', "font-weight": 'var(--font-weight-semibold)',
              "letter-spacing": '0.01em',
              cursor: 'pointer',
              transition: 'all 160ms ease',
              "white-space": 'nowrap',
            }}
            onMouseEnter={(e) => {
              if (!modelPickerOpen()) e.currentTarget.style.background = 'var(--surface-hover)';
            }}
            onMouseLeave={(e) => {
              if (!modelPickerOpen()) e.currentTarget.style.background = 'var(--surface-2)';
            }}
          >
            <Show
              when={modelChoice()}
              fallback={<span class="pill-label">{t('input.model.auto')}</span>}
            >
              {(choice) => {
                // One resolver, shared with ModelPickerDialog. It used to be
                // `choice().split('/')[0]` here, which turns the OpenRouter
                // alias `~deepseek/deepseek-flash-latest` into a vendor called
                // `~deepseek` — no logo, so the input bar drew a blue "D" while
                // the picker two inches away drew the DeepSeek mark. See
                // lib/provider-mark.ts.
                const mark = () => providerMark(choice());
                return (
                  <span style={{
                    display: 'inline-flex', "align-items": 'center', "justify-content": 'center',
                    width: '16px', height: '16px', "border-radius": '50%',
                    background: mark().color, color: '#fff',
                    "font-size": '9px', "font-weight": '700', "line-height": '1',
                    "flex-shrink": '0',
                  }}>
                    <Show when={mark().logo} fallback={mark().badge.letter}>
                      {(l) => <Dynamic component={l().Icon} size={10} />}
                    </Show>
                  </span>
                );
              }}
            </Show>
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"
              style={{ opacity: '0.6', transform: modelPickerOpen() ? 'rotate(180deg)' : 'none', transition: 'transform 180ms ease' }}>
              <path d="M6 9l6 6 6-6" />
            </svg>
          </button>

          <ModelPickerDialog
            open={modelPickerOpen()}
            models={displayModels()}
            current={modelChoice()}
            onClose={() => setModelPickerOpen(false)}
            onSelect={(id) => {
              // If there's an active conversation, confirm what to do with its
              // context before switching; otherwise switch immediately.
              if (id !== modelChoice() && chatStore.messages.length > 0) {
                setPendingModel({ id });
              } else {
                switchModel(id, false);
              }
            }}
          />

          {/* Model-switch context confirmation */}
          <Show when={pendingModel()}>
            {(pm) => {
              const label = () => {
                const mid = pm().id;
                if (!mid) return t('input.model.auto');
                return displayModels().find((p) => p.id === mid)?.name ?? labelForProvider(mid);
              };
              return (
                <Portal>
                  <div
                    onClick={() => setPendingModel(null)}
                    style={{
                      position: 'fixed', inset: '0', 'z-index': '10001',
                      background: 'rgba(0,0,0,0.5)', 'backdrop-filter': 'blur(3px)',
                      display: 'flex', 'align-items': 'center', 'justify-content': 'center',
                    }}
                  >
                    <div
                      class="animate-scale-in"
                      onClick={(e) => e.stopPropagation()}
                      style={{
                        width: '400px', 'max-width': 'calc(100vw - 48px)',
                        background: 'var(--panel-bg)', 'backdrop-filter': 'var(--panel-blur)',
                        border: '1px solid var(--border-subtle)', 'border-radius': '16px',
                        'box-shadow': 'var(--shadow-panel)', padding: '20px',
                        display: 'flex', 'flex-direction': 'column', gap: '14px',
                      }}
                    >
                      <div>
                        <div style={{ 'font-size': 'var(--font-h2)', 'font-weight': 'var(--font-weight-bold)', color: 'var(--text-primary)', 'margin-bottom': '4px' }}>
                          {t('input.model.switch_title', { model: label() })}
                        </div>
                        <div style={{ 'font-size': 'var(--font-small)', color: 'var(--text-muted)', 'line-height': '1.5' }}>
                          {t('input.model.switch_desc')}
                        </div>
                      </div>
                      <div style={{ display: 'flex', 'flex-direction': 'column', gap: '8px' }}>
                        <button
                          onClick={() => switchModel(pm().id, false)}
                          title={t('input.model.keep_tip')}
                          style={{
                            display: 'flex', 'align-items': 'center', gap: '10px', 'text-align': 'left',
                            padding: '12px 14px', 'border-radius': '11px', cursor: 'pointer',
                            // Ink on an accent fill is #0a0a14, never white and
                            // never `var(--bg)`: white measures 4.31:1 on the
                            // light accent and the page token flips to #f5f5f7
                            // there. #0a0a14 is 4.57:1 light / 7.60:1 dark, and is
                            // the same ink astral-ui's primary Button paints on
                            // the same fill. `--accent` cannot absorb this by
                            // darkening — that Button needs it light enough to
                            // carry #0a0a14 — so the ink moves, not the fill.
                            // Measured in styles/theme-contrast.test.ts.
                            background: 'var(--accent)', color: '#0a0a14', border: 'none',
                          }}
                        >
                          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></svg>
                          <span>
                            <span style={{ display: 'block', 'font-size': 'var(--font-small)', 'font-weight': 'var(--font-weight-bold)' }}>{t('input.model.keep')}</span>
                            <span style={{ display: 'block', 'font-size': 'var(--font-caption)', opacity: '0.85' }}>{t('input.model.keep_desc')}</span>
                          </span>
                        </button>
                        <button
                          onClick={() => switchModel(pm().id, true)}
                          title={t('input.model.fresh_tip')}
                          style={{
                            display: 'flex', 'align-items': 'center', gap: '10px', 'text-align': 'left',
                            padding: '12px 14px', 'border-radius': '11px', cursor: 'pointer',
                            background: 'var(--surface-1)', color: 'var(--text-primary)', border: '1px solid var(--border-subtle)',
                          }}
                          onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--surface-2)'; }}
                          onMouseLeave={(e) => { e.currentTarget.style.background = 'var(--surface-1)'; }}
                        >
                          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></svg>
                          <span>
                            <span style={{ display: 'block', 'font-size': 'var(--font-small)', 'font-weight': 'var(--font-weight-bold)' }}>{t('input.model.fresh')}</span>
                            <span style={{ display: 'block', 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>{t('input.model.fresh_desc')}</span>
                          </span>
                        </button>
                      </div>
                      <button
                        onClick={() => setPendingModel(null)}
                        title={t('input.model.cancel_tip')}
                        style={{ 'align-self': 'center', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', 'font-size': 'var(--font-caption)', padding: '4px' }}
                      >
                        {t('common.cancel')}
                      </button>
                    </div>
                  </div>
                </Portal>
              );
            }}
          </Show>
        </div>

        {/* Mode chip — paired with the model picker on the LEFT so the two
            agent-configuration surfaces (model + mode) live together.
            Lifts discoverability via a visible label + colored dot, while
            the send button inherits the mode's accent color downstream. */}
        <div data-mode-picker-root style={{ position: 'relative', "flex-shrink": '0' }}>
          <button
            data-tour="mode"
            aria-label={t('input.mode.aria')}
            title={searchMode() === 'uadp' ? t('input.mode.uadp.tooltip') : t('input.mode.web.tooltip')}
            onClick={(e) => {
              e.stopPropagation();
              setModePickerOpen(!modePickerOpen());
              setModelPickerOpen(false);
              setExamplesOpen(false);
            }}
            style={{
              display: 'inline-flex', "align-items": 'center', gap: '6px',
              padding: '4px 10px', "border-radius": '999px',
              background: modePickerOpen() ? 'var(--surface-hover)' : 'var(--surface-2)',
              border: `1px solid ${'var(--border-default)'}`,
              color: 'var(--text-secondary)',
              "font-size": 'var(--font-caption)', "font-weight": 'var(--font-weight-semibold)',
              "letter-spacing": '0.02em',
              cursor: 'pointer',
              transition: 'all 160ms ease',
              "white-space": 'nowrap',
            }}
            onMouseEnter={(e) => {
              if (!modePickerOpen()) e.currentTarget.style.background = 'var(--surface-hover)';
            }}
            onMouseLeave={(e) => {
              if (!modePickerOpen()) e.currentTarget.style.background = 'var(--surface-2)';
            }}
          >
            <span style={{
              width: '7px', height: '7px', "border-radius": '50%',
              background: searchMode() === 'uadp' ? 'var(--accent)' : '#00C9DB',
              "box-shadow": `0 0 6px ${searchMode() === 'uadp' ? 'rgba(255,122,61,0.6)' : 'rgba(0,201,219,0.6)'}`,
            }} />
            <span class="pill-label">{searchMode() === 'uadp' ? 'UADP' : 'Web'}</span>
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"
              style={{ opacity: '0.6', transform: modePickerOpen() ? 'rotate(180deg)' : 'none', transition: 'transform 180ms ease' }}>
              <path d="M6 9l6 6 6-6"/>
            </svg>
          </button>

          <Show when={modePickerOpen()}>
            <div
              class="animate-fade-up"
              data-native-occluder
              style={{
                position: 'absolute', bottom: 'calc(100% + 10px)', left: '0',
                width: '260px',
                padding: '6px',
                background: 'var(--panel-bg)',
                "backdrop-filter": 'var(--panel-blur)',
                border: '1px solid var(--border-subtle)',
                "border-radius": '12px',
                "box-shadow": '0 16px 40px rgba(0,0,0,0.45)',
                "z-index": '50',
                display: 'flex', "flex-direction": 'column', gap: '2px',
              }}
            >
              {/* UADP row */}
              <button
                onClick={() => { setMode('uadp'); setModePickerOpen(false); }}
                title={t('input.mode.uadp.tooltip')}
                style={{
                  display: 'flex', "align-items": 'flex-start', gap: '10px',
                  padding: '10px 12px', "border-radius": '8px', border: 'none',
                  background: searchMode() === 'uadp' ? 'rgba(255,122,61,0.12)' : 'transparent',
                  color: 'var(--text-primary)',
                  cursor: 'pointer', "text-align": 'left',
                  transition: 'background 160ms ease',
                }}
                onMouseEnter={(e) => { if (searchMode() !== 'uadp') e.currentTarget.style.background = 'var(--surface-2)'; }}
                onMouseLeave={(e) => { if (searchMode() !== 'uadp') e.currentTarget.style.background = 'transparent'; }}
              >
                <span style={{ "margin-top": '2px', "flex-shrink": '0', color: 'var(--accent)' }}>
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <polygon points="12 2 2 7 12 12 22 7 12 2"/>
                    <polyline points="2 17 12 22 22 17"/>
                    <polyline points="2 12 12 17 22 12"/>
                  </svg>
                </span>
                <span style={{ flex: '1', "min-width": '0' }}>
                  <span style={{
                    display: 'flex', "align-items": 'center', gap: '6px',
                    "font-size": 'var(--font-small)', "font-weight": 'var(--font-weight-semibold)',
                    color: searchMode() === 'uadp' ? 'var(--accent)' : 'var(--text-primary)',
                  }}>
                    UADP
                    <span style={{
                      "font-size": '9px', "font-weight": '700',
                      "letter-spacing": '0.05em', "text-transform": 'uppercase',
                      padding: '1px 5px', "border-radius": '4px',
                      background: 'rgba(255,122,61,0.15)',
                      color: 'var(--accent)',
                      border: '1px solid rgba(255,122,61,0.3)',
                    }}>
                      {t('common.default')}
                    </span>
                    <Show when={searchMode() === 'uadp'}>
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"
                        style={{ "margin-left": 'auto' }}>
                        <path d="M20 6L9 17l-5-5"/>
                      </svg>
                    </Show>
                  </span>
                  <span style={{
                    display: 'block', "margin-top": '2px',
                    "font-size": '10.5px', color: 'var(--text-muted)',
                    "line-height": '1.4',
                  }}>
                    {t('input.mode.uadp.desc')}
                  </span>
                </span>
              </button>

              {/* Web row */}
              <button
                onClick={() => { setMode('web'); setModePickerOpen(false); }}
                title={t('input.mode.web.tooltip')}
                style={{
                  display: 'flex', "align-items": 'flex-start', gap: '10px',
                  padding: '10px 12px', "border-radius": '8px', border: 'none',
                  background: searchMode() === 'web' ? 'rgba(0,201,219,0.12)' : 'transparent',
                  color: 'var(--text-primary)',
                  cursor: 'pointer', "text-align": 'left',
                  transition: 'background 160ms ease',
                }}
                onMouseEnter={(e) => { if (searchMode() !== 'web') e.currentTarget.style.background = 'var(--surface-2)'; }}
                onMouseLeave={(e) => { if (searchMode() !== 'web') e.currentTarget.style.background = 'transparent'; }}
              >
                <span style={{ "margin-top": '2px', "flex-shrink": '0', color: '#00C9DB' }}>
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <circle cx="12" cy="12" r="10"/>
                    <path d="M2 12h20"/>
                    <path d="M12 2a15 15 0 014 10 15 15 0 01-4 10 15 15 0 01-4-10 15 15 0 014-10z"/>
                  </svg>
                </span>
                <span style={{ flex: '1', "min-width": '0' }}>
                  <span style={{
                    display: 'flex', "align-items": 'center', gap: '6px',
                    "font-size": 'var(--font-small)', "font-weight": 'var(--font-weight-semibold)',
                    color: searchMode() === 'web' ? '#00C9DB' : 'var(--text-primary)',
                  }}>
                    Web
                    <Show when={searchMode() === 'web'}>
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                        <path d="M20 6L9 17l-5-5"/>
                      </svg>
                    </Show>
                  </span>
                  <span style={{
                    display: 'block', "margin-top": '2px',
                    "font-size": '10.5px', color: 'var(--text-muted)',
                    "line-height": '1.4',
                  }}>
                    {t('input.mode.web.desc')}
                  </span>
                </span>
              </button>
            </div>
          </Show>
        </div>

        </Show>
        {/* END model + mode pickers */}

        {/* Browse/Test (#17): sends drive a browser tab with on-device tools.
            Desktop only — the loop runs in Rust. The first time in a chat it
            asks first (privacy notice above the toggle). */}
        <Show when={isTauri()}>
          <div style={{ position: 'relative', "flex-shrink": '0' }}>
            <button
              type="button"
              data-browse-toggle
              aria-pressed={browseEnabled()}
              aria-label={t('browse.toggle.aria')}
              title={browseEnabled() ? t('browse.toggle.on_tip') : t('browse.toggle.off_tip')}
              onClick={(e) => {
                e.stopPropagation();
                toggleBrowseMode();
                setModePickerOpen(false);
                setExamplesOpen(false);
              }}
              style={{
                display: 'inline-flex', "align-items": 'center', gap: '5px',
                padding: '4px 10px', "border-radius": '999px',
                background: browseEnabled() ? `${BROWSE}22` : 'var(--surface-2)',
                border: `1px solid ${browseEnabled() ? `${BROWSE}66` : 'var(--border-default)'}`,
                color: browseEnabled() ? BROWSE : 'var(--text-secondary)',
                "font-size": 'var(--font-caption)', "font-weight": 'var(--font-weight-semibold)',
                cursor: 'pointer',
                transition: 'all 160ms ease',
                "white-space": 'nowrap',
              }}
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="10" />
                <path d="M2 12h20M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20" />
              </svg>
              <span class="pill-label">{t('browse.toggle.label')}</span>
            </button>
            <Show when={privacyNoticePending()}>
              <div
                class="animate-fade-up"
                style={{ position: 'absolute', bottom: 'calc(100% + 10px)', left: '0', "z-index": '30' }}
              >
                <BrowsePrivacyNotice />
              </div>
            </Show>
          </div>
        </Show>

        {/* Selection chip — compact in the bar, popover shows titles */}
        <Show when={selectionStore.count > 0}>
          {(() => {
            const [popoverOpen, setPopoverOpen] = createSignal(false);
            const togglePopover = (open?: boolean) => {
              const next = open ?? !popoverOpen();
              setPopoverOpen(next);
              setActionBarHidden(next);
            };
            // Close on click outside
            const onDocClick = (e: MouseEvent) => {
              if (!(e.target as HTMLElement).closest('[data-selection-popover]')) {
                togglePopover(false);
              }
            };
            if (typeof document !== 'undefined') {
              document.addEventListener('click', onDocClick);
              onCleanup(() => document.removeEventListener('click', onDocClick));
            }
            return (
              <div data-selection-popover style={{ position: 'relative', "flex-shrink": '0' }}>
                <button
                  onClick={(e) => { e.stopPropagation(); togglePopover(); }}
                  title={t('input.selection.tooltip')}
                  style={{
                    display: 'flex', "align-items": 'center', gap: '5px',
                    padding: '4px 10px', "border-radius": '20px',
                    background: 'rgba(255,184,77,0.1)',
                    border: '1px solid rgba(255,184,77,0.25)',
                    color: '#FFB84D', cursor: 'pointer',
                    "font-size": 'var(--font-caption)', "font-weight": 'var(--font-weight-semibold)',
                    transition: 'all 120ms ease',
                  }}
                  onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(255,184,77,0.18)'; }}
                  onMouseLeave={(e) => { e.currentTarget.style.background = 'rgba(255,184,77,0.1)'; }}
                >
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                    <path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8"/>
                  </svg>
                  {t('input.selection.count', { count: String(selectionStore.count) })}
                  <svg width="8" height="8" viewBox="0 0 24 24" fill="currentColor" style={{
                    transition: 'transform 150ms',
                    transform: popoverOpen() ? 'rotate(180deg)' : 'rotate(0)',
                  }}>
                    <path d="M6 9l6 6 6-6"/>
                  </svg>
                </button>

                {/* Clear button — 32×32 touch zone, icon stays visually small */}
                <button
                  onClick={() => selectionStore.clear()}
                  title={t('input.selection.clear')}
                  aria-label={t('input.selection.clear')}
                  style={{
                    position: 'absolute', top: '-12px', right: '-12px',
                    width: '32px', height: '32px', "border-radius": '50%',
                    background: 'var(--surface-1)', border: '1px solid var(--border-subtle)',
                    cursor: 'pointer', color: 'var(--text-ghost)',
                    display: 'flex', "align-items": 'center', "justify-content": 'center',
                    padding: '0',
                    "box-sizing": 'border-box',
                  }}
                >
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3">
                    <path d="M18 6 6 18M6 6l12 12"/>
                  </svg>
                </button>

                {/* Popover — selected items list */}
                <Show when={popoverOpen()}>
                  <div data-native-occluder style={{
                    position: 'absolute', bottom: 'calc(100% + 8px)', left: '0',
                    "min-width": '280px', "max-width": '380px',
                    background: 'var(--surface-1)', border: '1px solid var(--border-default)',
                    "border-radius": '12px', "box-shadow": '0 12px 40px rgba(0,0,0,0.5)',
                    padding: '8px 0', "z-index": '10000',
                    animation: 'popover-up 180ms cubic-bezier(0.22, 1, 0.36, 1)',
                  }}>
                    <div style={{
                      padding: '4px 12px 8px 12px',
                      "font-size": '9px', "text-transform": 'uppercase',
                      "letter-spacing": '0.06em', color: 'var(--text-ghost)', "font-weight": '600',
                    }}>
                      {t('input.selection.heading')}
                    </div>
                    <For each={selectionStore.items}>
                      {(sel) => {
                        const d = sel.item.data as any;
                        const title = (d.title ?? d.label ?? d.headline ?? d.subject ?? t('common.untitled')) as string;
                        const source = sel.item.serviceId;
                        return (
                          <div style={{
                            display: 'flex', "align-items": 'center', gap: '8px',
                            padding: '6px 12px',
                            transition: 'background 100ms',
                          }}
                            onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--surface-2)'; }}
                            onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
                          >
                            <div style={{
                              width: '5px', height: '5px', "border-radius": '50%',
                              background: '#FFB84D', "flex-shrink": '0',
                            }} />
                            <div style={{ flex: '1', "min-width": '0' }}>
                              <div style={{
                                "font-size": '11px', color: 'var(--text-primary)',
                                overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap',
                              }}>
                                {title}
                              </div>
                              <div style={{ "font-size": '9px', color: 'var(--text-ghost)' }}>
                                {source}
                              </div>
                            </div>
                            <button
                              onClick={(e) => { e.stopPropagation(); selectionStore.toggle(sel.panelId, sel.item); }}
                              title={t('input.selection.remove_one')}
                              aria-label={t('input.selection.remove_one')}
                              style={{
                                background: 'none', border: 'none', cursor: 'pointer',
                                color: 'var(--text-ghost)', display: 'flex', "flex-shrink": '0',
                              }}
                            >
                              <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                                <path d="M18 6 6 18M6 6l12 12"/>
                              </svg>
                            </button>
                          </div>
                        );
                      }}
                    </For>
                  </div>
                </Show>
              </div>
            );
          })()}
        </Show>

        {/* Voice status — waveform plus what the loop is actually doing, so the
            user can tell listening from speaking from "held until I'm free".

            `speech.isListening()` is deliberately left ungated: it is the
            recognizer's own state and would be the right condition for plain
            dictation too, which this strip would serve unchanged. Only the
            talk-mode half of the condition is gated, so with the feature off
            the strip is simply never reached — nothing opens the mic. */}
        <Show when={speech.isListening() || (talkMode() && (isSpeaking() || queuedUtterance()))}>
          <div style={{
            display: 'flex', 'align-items': 'center', gap: '6px',
            'font-size': '11px', color: 'var(--text-secondary)',
            'flex-shrink': '0', 'white-space': 'nowrap',
          }}>
            <span class="voice-waveform">
              <span /><span /><span /><span /><span />
            </span>
            {queuedUtterance()
              ? t('voice.heard_waiting')
              : isSpeaking()
              ? t('voice.speaking')
              : talkMode()
              ? t('voice.listening_talk')
              : t('voice.listening')}
          </div>
        </Show>

        {/* Input field */}
        <input
          ref={inputRef}
          type="text"
          placeholder={!chatEnabled() ? t('input.placeholder.search') : browseEnabled() && isTauri() ? t('browse.placeholder') : selectionStore.count > 0 ? t('input.placeholder.selection') : t('input.placeholder')}
          value={value()}
          onInput={(e) => setValue(e.currentTarget.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleSubmit(); } }}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          disabled={processing()}
          style={{
            flex: '1 1 0',
            "min-width": '0',
            width: '100%',
            background: 'transparent',
            border: 'none',
            outline: 'none',
            color: 'var(--text-primary)',
            "font-size": 'var(--font-small)',
            "font-family": 'inherit',
            "letter-spacing": '0.01em',
          }}
        />

        {/* Right side buttons */}
        <div style={{ display: 'flex', "align-items": 'center', gap: '4px' }}>
          {/* Single voice button — toggles hands-free talk mode (STT in, TTS out).
              Active = accent fill; pulses while Astral is listening or speaking.

              Withheld for this release (see lib/features.ts). It is removed
              from the row rather than disabled: a mic that is visibly there
              and does nothing is a worse answer than no mic, and the row is a
              flex line with a gap, so the send button simply becomes the only
              control and the field takes back the width. Nothing here is
              deleted — flipping TALK_MODE_ENABLED brings the button back
              exactly as it was, labels and all. */}
          <Show when={TALK_MODE_ENABLED}>
            <button
              data-tour="mic"
              onClick={onTalkToggle}
              aria-label={talkMode() ? t('voice.talk.aria_off') : t('voice.talk.aria_on')}
              aria-pressed={talkMode()}
              title={
                !speech.isSupported
                  ? t('voice.title.unsupported')
                  : speech.error()
                  ? t('voice.title.error', { detail: speech.error() ?? '' })
                  : talkMode()
                  ? t('voice.title.on', { lang: speechLang() })
                  : t('voice.title.off', { lang: speechLang() })
              }
              class={talkMode() && (speech.isListening() || isSpeaking()) ? 'mic-listening' : ''}
              style={{
                width: '40px', height: '40px', 'border-radius': '50%',
                display: 'flex', 'align-items': 'center', 'justify-content': 'center',
                background: talkMode() ? 'var(--accent)' : 'transparent',
                // Same ink on the same fill as the send button and the dialog above.
                color: talkMode() ? '#0a0a14' : (speech.error() ? '#ef4444' : 'var(--text-secondary)'),
                border: talkMode() ? '1px solid var(--accent)' : '1px solid transparent',
                cursor: 'pointer',
                opacity: speech.isSupported ? '1' : '0.45',
                // Deliberately clickable even when unsupported: `pointer-events:
                // none` also killed the tooltip, so the one explanation the user
                // could have gotten never rendered. Now the click explains itself.
                'pointer-events': 'auto',
                transition: 'all 0.2s ease',
                'flex-shrink': '0',
              }}
              onMouseEnter={(e) => { if (speech.isSupported && !talkMode()) { e.currentTarget.style.color = 'var(--text-primary)'; e.currentTarget.style.background = 'var(--surface-hover)'; } }}
              onMouseLeave={(e) => { if (!talkMode()) { e.currentTarget.style.color = speech.error() ? '#ef4444' : 'var(--text-secondary)'; e.currentTarget.style.background = 'transparent'; } }}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
                <rect x="9" y="2" width="6" height="11" rx="3"/>
                <path d="M5 10v2a7 7 0 0 0 14 0v-2"/>
                <line x1="12" y1="19" x2="12" y2="22"/>
              </svg>
            </button>
          </Show>

          {/* Send button — inherits the active mode's accent color so the
              chip → send visual connection is obvious. UADP = orange,
              Web = cyan. Same icon, same shape, color carries the mode. */}
          <button
            onClick={handleSubmit}
            disabled={processing() || !hasText()}
            title={searchMode() === 'uadp' ? t('input.send.uadp_tip') : t('input.send.web_tip')}
            aria-label={searchMode() === 'uadp' ? t('input.send.uadp') : t('input.send.web')}
            style={{
              width: '40px', height: '40px', "border-radius": '50%',
              display: 'flex', "align-items": 'center', "justify-content": 'center',
              background: hasText()
                ? (searchMode() === 'uadp' ? 'var(--accent)' : '#00C9DB')
                : 'transparent',
              // The arrow carries the mode, so it sits on both fills: #0a0a14 is
              // 4.57:1 on the light accent and 9.73:1 on the web-mode cyan, where
              // white was 4.31:1 and 2.02:1 — the cyan one failed even the 3:1
              // floor a glyph gets.
              color: hasText() ? '#0a0a14' : 'var(--text-ghost)',
              cursor: hasText() ? 'pointer' : 'default',
              border: hasText() ? 'none' : '1px solid var(--border-subtle)',
              transition: 'all 0.25s cubic-bezier(0.4, 0, 0.2, 1)',
              transform: hasText() ? 'scale(1)' : 'scale(0.9)',
              "box-shadow": hasText()
                ? (searchMode() === 'uadp'
                    ? '0 2px 10px rgba(255,122,61,0.45)'
                    : '0 2px 10px rgba(0,201,219,0.45)')
                : 'none',
            }}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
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
