/**
 * The chat's in-conversation confirmation (#22), the main window's half.
 *
 * Rust owns the decision (`src-tauri/src/agent_runtime/chat_confirm.rs`): when
 * the browsing agent is about to do something that needs the user (submitting a
 * form), it emits `chat:confirm-request`, waits up to 120 s, and declines on
 * its own after that or when the turn is stopped. At most 8 are pending.
 * This module mirrors the pending requests and keeps each one's outcome as a
 * small line once `chat:confirm-resolved` arrives.
 *
 * Nothing here is persisted. The `summary` holds page-controlled words and is
 * only ever rendered as text.
 */

import { createSignal } from 'solid-js';

import {
  CHAT_CONFIRM_REQUEST_EVENT,
  CHAT_CONFIRM_RESOLVED_EVENT,
  chatConfirmRespond,
  type ChatConfirmRequest,
  type ChatConfirmResolved,
} from '../lib/commands';
import { isTauri } from '../lib/platform';

export type ConfirmState = 'pending' | 'allowed' | 'declined' | 'timeout' | 'expired';

export interface ConfirmEntry extends ChatConfirmRequest {
  state: ConfirmState;
}

/** Resolved lines kept after the prompt closes. */
const MAX_RESOLVED = 20;

const [entries, setEntries] = createSignal<ConfirmEntry[]>([]);

export const chatConfirms = (): ConfirmEntry[] => entries();

const OUTCOMES = new Set(['allowed', 'declined', 'timeout']);

export function applyConfirmRequest(req: ChatConfirmRequest): void {
  if (!req || typeof req.id !== 'string' || typeof req.summary !== 'string') return;
  setEntries((list) => {
    if (list.some((e) => e.id === req.id)) return list;
    const entry: ConfirmEntry = {
      id: req.id,
      tool: String(req.tool ?? ''),
      summary: req.summary,
      origin: typeof req.origin === 'string' ? req.origin : null,
      state: 'pending',
    };
    const next = [...list, entry];
    const resolved = next.filter((e) => e.state !== 'pending');
    const drop = new Set(resolved.slice(0, Math.max(0, resolved.length - MAX_RESOLVED)).map((e) => e.id));
    return next.filter((e) => !drop.has(e.id));
  });
}

function settle(id: string, state: ConfirmState): void {
  setEntries((list) => list.map((e) => (e.id === id && e.state === 'pending' ? { ...e, state } : e)));
}

export function applyConfirmResolved(res: ChatConfirmResolved): void {
  if (!res || typeof res.id !== 'string' || !OUTCOMES.has(res.outcome)) return;
  settle(res.id, res.outcome);
}

/** Send the user's answer. A rejection means Rust no longer waits on it: show it as expired. */
export async function respondToConfirm(id: string, allow: boolean): Promise<void> {
  try {
    await chatConfirmRespond(id, allow);
  } catch {
    settle(id, 'expired');
  }
}

/** Listen to both events. Call once from the app shell; returns the cleanup. */
export function installChatConfirmBridge(): () => void {
  if (typeof window === 'undefined' || !isTauri()) return () => {};
  let disposed = false;
  const stops: Array<() => void> = [];
  void (async () => {
    try {
      const { listen } = await import('@tauri-apps/api/event');
      const pair = await Promise.all([
        listen<ChatConfirmRequest>(CHAT_CONFIRM_REQUEST_EVENT, (e) => applyConfirmRequest(e.payload)),
        listen<ChatConfirmResolved>(CHAT_CONFIRM_RESOLVED_EVENT, (e) => applyConfirmResolved(e.payload)),
      ]);
      if (disposed) pair.forEach((un) => un());
      else stops.push(...pair);
    } catch (error) {
      console.warn('[chat-confirm] listeners unavailable:', error);
    }
  })();
  return () => {
    disposed = true;
    stops.splice(0).forEach((un) => un());
  };
}

/** Cold start, for tests. */
export function resetChatConfirmForTests(): void {
  setEntries([]);
}
