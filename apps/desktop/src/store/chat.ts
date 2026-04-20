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

export interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
  usage?: TokenUsage;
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
    clearMessages,
    restoreMessages,
  };
}

export const chatStore = createChatStore();
