import { createStore } from 'solid-js/store';

export interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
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

  function updateMessage(id: string, content: string): void {
    setState(
      'messages',
      (msg) => msg.id === id,
      'content',
      content,
    );
  }

  function clearMessages(): void {
    setState('messages', []);
  }

  return {
    get messages() {
      return state.messages;
    },
    addMessage,
    updateMessage,
    clearMessages,
  };
}

export const chatStore = createChatStore();
