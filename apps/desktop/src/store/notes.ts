/**
 * Notes, Todos & Multi-Clipboard store.
 * Persisted via localStorage (wired in App.tsx).
 */

import { createStore, produce } from 'solid-js/store';

export interface NoteItem {
  id: string;
  type: 'note' | 'todo' | 'clipboard';
  content: string;
  title?: string;
  sourceTitle?: string;
  sourceId?: string;
  done?: boolean;
  createdAt: number;
}

interface NotesState {
  items: NoteItem[];
}

function uid(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function createNotesStore() {
  const [state, setState] = createStore<NotesState>({ items: [] });

  function addNote(content: string, opts?: { title?: string; sourceTitle?: string; sourceId?: string }) {
    const item: NoteItem = {
      id: uid(), type: 'note', content,
      title: opts?.title ?? content.slice(0, 60),
      sourceTitle: opts?.sourceTitle, sourceId: opts?.sourceId,
      createdAt: Date.now(),
    };
    setState('items', prev => [item, ...prev]);
    return item.id;
  }

  function addTodo(content: string, opts?: { sourceTitle?: string; sourceId?: string }) {
    const item: NoteItem = {
      id: uid(), type: 'todo', content, done: false,
      sourceTitle: opts?.sourceTitle, sourceId: opts?.sourceId,
      createdAt: Date.now(),
    };
    setState('items', prev => [item, ...prev]);
    return item.id;
  }

  function addClipboard(content: string, opts?: { sourceTitle?: string }) {
    // Avoid duplicates
    const existing = state.items.find(i => i.type === 'clipboard' && i.content === content);
    if (existing) return existing.id;
    const item: NoteItem = {
      id: uid(), type: 'clipboard', content,
      sourceTitle: opts?.sourceTitle,
      createdAt: Date.now(),
    };
    setState('items', prev => [item, ...prev.slice(0, 49)]); // cap at 50
    return item.id;
  }

  function toggleDone(id: string) {
    setState('items', i => i.id === id, 'done', d => !d);
  }

  function removeItem(id: string) {
    setState('items', prev => prev.filter(i => i.id !== id));
  }

  function updateContent(id: string, content: string, title?: string) {
    setState('items', produce(items => {
      const item = items.find(i => i.id === id);
      if (item) {
        item.content = content;
        if (title !== undefined) item.title = title;
      }
    }));
  }

  function getByType(type: NoteItem['type']): NoteItem[] {
    return state.items.filter(i => i.type === type);
  }

  function restore(items: NoteItem[]) {
    setState('items', items);
  }

  function clear() {
    setState('items', []);
  }

  return {
    get items() { return state.items; },
    get notes() { return state.items.filter(i => i.type === 'note'); },
    get todos() { return state.items.filter(i => i.type === 'todo'); },
    get clipboard() { return state.items.filter(i => i.type === 'clipboard'); },
    addNote, addTodo, addClipboard, updateContent,
    toggleDone, removeItem, getByType,
    restore, clear,
  };
}

export const notesStore = createNotesStore();
