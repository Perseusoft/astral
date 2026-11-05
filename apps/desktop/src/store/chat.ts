import { createStore } from 'solid-js/store';
import type { BrowserStep, BrowserTurnErrorCode } from '../lib/browser-agent';

export interface TokenUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  cost_usd?: number;
  model?: string;
  /**
   * The model the user picked, present only when it is NOT the one that
   * answered — set by Rust (`mark_model_not_used` in `agent_runtime/mind.rs`).
   *
   * What reaches here now is narrower than it was, because the cause is. A web
   * turn on a stored BYOK key runs on the model the user picked, on this
   * device; what is left is the operator-funded free tier — a user with no key,
   * or a key that could not be read — which answers from its own chain and must
   * say so. Reading "Llama" where you picked DeepSeek is indistinguishable from
   * reading a label you do not recognise, and the user ends up forming an
   * opinion of DeepSeek from Llama's answers.
   */
  requested_model?: string;
  /**
   * Why BYOK was bypassed on a turn the user expected it on.
   *
   * One value today, `"keychain_unavailable"` — the key could not be read from
   * this machine. Distinct from having no key at all, which is not a bypass of
   * anything and carries nothing.
   *
   * Written by Rust (`note_byok_fallback`) since the fallback was first made
   * non-silent, and read by nobody until now: the status line had no branch for
   * it, so the disclosure existed on the wire and nowhere a user could see it.
   * That is the same defect as a `tier` nobody emitted, in the opposite
   * direction.
   */
  byok_fallback?: string;
  /**
   * Who served the answer. The gateway's aliased provider id on an
   * operator-tier turn ("gemini", "turbo", "openrouter"); the model's own
   * vendor on a BYOK turn ("deepseek"), because on that path the question the
   * badge has to answer is whose model this was.
   */
  provider?: string;
  services_called?: string[];
  search_mode?: 'uadp' | 'web';
  response_time_ms?: number;
  result_count?: number;
  search_queries?: string[];
  pages_crawled?: number;
  llm_calls?: number;
}

export type ThoughtPhaseType =
  | 'identify'
  | 'fetch'
  | 'auth'
  | 'parse'
  | 'synthesize'
  | 'discover'
  | 'tool-call'
  | 'tool-result';

export type ThoughtPhaseStatus = 'pending' | 'active' | 'done' | 'error';

export interface ThoughtPhase {
  id: string;
  type: ThoughtPhaseType;
  label: string;
  detail?: string;
  status: ThoughtPhaseStatus;
  timestamp: number;
}

/**
 * How a message is presented, when it is not an answer.
 *
 * `notice` is for the lines Astral writes about itself rather than about the
 * reader's question — today, the one case where a turn could not reach any data
 * service. It is a variant rather than a new `role` because it still belongs to
 * the assistant's side of the conversation and still carries the agent's own
 * sentence; what changes is only that it is not dressed as an answer and is not
 * dressed as a crash.
 */
export type MessageVariant = 'notice';

/**
 * A browser-mode turn (#17) rendered in an assistant message: the live tool
 * steps, how it ended, and what Rust reported. Absent on every other message.
 */
export interface BrowserTurnView {
  chatId: string;
  /** Set from the first `chat-browser:step` of the turn. */
  turnId?: string;
  status: 'running' | 'done' | 'error' | 'stopped';
  steps: BrowserStep[];
  /** `error`/`stopped`: the code from Rust's `"<code>: <message>"`. */
  errorCode?: BrowserTurnErrorCode;
  /** Rust's message after the code (English), shown as details. */
  errorDetail?: string;
  toolCalls?: number;
  model?: string;
}

export interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
  usage?: TokenUsage;
  /** Agentic thought trace — populated from Tauri events during processing. */
  phases?: ThoughtPhase[];
  /** Absent for ordinary messages — see `MessageVariant`. */
  variant?: MessageVariant;
  /** Present only on a browser-mode turn's answer — see `BrowserTurnView`. */
  browser?: BrowserTurnView;
}

export interface ChatState {
  messages: Message[];
}

function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function createChatStore() {
  const [state, setState] = createStore<ChatState>({
    messages: [],
  });

  function addMessage(
    role: 'user' | 'assistant',
    content: string,
    variant?: MessageVariant,
  ): string {
    const id = generateId();
    setState('messages', (prev) => [
      ...prev,
      { id, role, content, timestamp: Date.now(), ...(variant ? { variant } : {}) },
    ]);
    return id;
  }

  function updateMessage(id: string, content: string, usage?: TokenUsage): void {
    setState(
      'messages',
      (msg) => msg.id === id,
      'content',
      content,
    );
    if (usage) {
      setState(
        'messages',
        (msg) => msg.id === id,
        'usage',
        usage,
      );
    }
  }

  /**
   * Change how an existing message is presented.
   *
   * Needed because a turn's assistant message is created empty, before anyone
   * knows whether it will end as an answer or as a notice about not reaching
   * anything. Pass `undefined` to put a message back to ordinary.
   */
  function setVariant(id: string, variant?: MessageVariant): void {
    setState('messages', (msg) => msg.id === id, 'variant', variant);
  }

  /**
   * Add or update a thought phase on a message.
   * If a phase with the same `phaseId` already exists, it is replaced.
   * Otherwise the phase is appended.
   */
  function upsertPhase(msgId: string, phase: ThoughtPhase): void {
    setState('messages', (msg) => msg.id === msgId, (msg) => {
      const existing = msg.phases ?? [];
      const idx = existing.findIndex((p) => p.id === phase.id);
      const next = idx >= 0
        ? existing.map((p, i) => (i === idx ? phase : p))
        : [...existing, phase];
      return { ...msg, phases: next };
    });
  }

  /**
   * Mark all active phases on a message as 'done' (called when the agent
   * emits its final response).
   */
  function finalizePhases(msgId: string): void {
    setState('messages', (msg) => msg.id === msgId, (msg) => {
      if (!msg.phases) return msg;
      return {
        ...msg,
        phases: msg.phases.map((p) =>
          p.status === 'active' ? { ...p, status: 'done' as ThoughtPhaseStatus } : p
        ),
      };
    });
  }

  /**
   * The assistant message a browser-mode turn renders into. Created with its
   * `browser` view so ChatPanel does not seed the normal turn's thought trace.
   */
  function addBrowserTurn(chatId: string): string {
    const id = generateId();
    setState('messages', (prev) => [
      ...prev,
      { id, role: 'assistant', content: '', timestamp: Date.now(), browser: { chatId, status: 'running', steps: [] } },
    ]);
    return id;
  }

  /** Replace a browser turn's view; a message without one is left alone. */
  function updateBrowserTurn(id: string, fn: (prev: BrowserTurnView) => BrowserTurnView): void {
    setState('messages', (msg) => msg.id === id, (msg) => (msg.browser ? { ...msg, browser: fn(msg.browser) } : msg));
  }

  function clearMessages(): void {
    setState('messages', []);
  }

  function restoreMessages(msgs: Message[]): void {
    // A browser turn saved mid-run did not survive the restart: Rust forgot it.
    setState(
      'messages',
      msgs.map((m) =>
        m.browser?.status === 'running'
          ? {
              ...m,
              browser: {
                ...m.browser,
                status: 'stopped' as const,
                errorCode: 'stopped' as const,
                steps: m.browser.steps.map((st) => (st.status === 'running' ? { ...st, status: 'error' as const, errorCode: 'not_run' as const } : st)),
              },
            }
          : m,
      ),
    );
  }

  return {
    get messages() {
      return state.messages;
    },
    get totalTokens() {
      return state.messages.reduce((sum, m) => sum + (m.usage?.total_tokens ?? 0), 0);
    },
    get totalCost() {
      return state.messages.reduce((sum, m) => sum + (m.usage?.cost_usd ?? 0), 0);
    },
    addMessage,
    updateMessage,
    setVariant,
    upsertPhase,
    finalizePhases,
    addBrowserTurn,
    updateBrowserTurn,
    clearMessages,
    restoreMessages,
  };
}

export const chatStore = createChatStore();
