import { createStore } from 'solid-js/store';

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
   * Web turns run on Astral's own tier, which uses its own chain and cannot be
   * sent a BYOK model id; so does a turn whose BYOK key could not be read.
   * Both answer with a model the user did not choose, and both must say so:
   * reading "Llama" where you picked DeepSeek is indistinguishable from
   * reading a label you do not recognise, and the user ends up forming an
   * opinion of DeepSeek from Llama's answers.
   */
  requested_model?: string;
  /** Public-aliased provider id from the gateway (e.g. "gemini", "turbo"). */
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

  function clearMessages(): void {
    setState('messages', []);
  }

  function restoreMessages(msgs: Message[]): void {
    setState('messages', msgs);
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
    clearMessages,
    restoreMessages,
  };
}

export const chatStore = createChatStore();
