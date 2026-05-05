import { createStore } from 'solid-js/store';

export interface TokenUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  cost_usd?: number;
  model?: string;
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

export interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
  usage?: TokenUsage;
  /** Agentic thought trace — populated from Tauri events during processing. */
  phases?: ThoughtPhase[];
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

  function addMessage(role: 'user' | 'assistant', content: string): string {
    const id = generateId();
    setState('messages', (prev) => [
      ...prev,
      { id, role, content, timestamp: Date.now() },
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
    upsertPhase,
    finalizePhases,
    clearMessages,
    restoreMessages,
  };
}

export const chatStore = createChatStore();
