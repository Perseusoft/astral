/**
 * The chat's browser mode (#17, P1) — the main window's half.
 *
 * Rust runs the loop (`src-tauri/src/agent_runtime/browser_agent.rs`): the
 * user's own OpenRouter model asks for tool calls, the device runs them on one
 * browser tab, and `agent_browser_turn` resolves with the final answer. This
 * module keeps, per chat id:
 *
 *  • whether the mode is on and whether the privacy notice was accepted,
 *  • the running turn (its assistant message, its `turnId`, its steps),
 *  • the tab and sites the chat controls (from the turn result, the chat's own
 *    `open_tab` request, or the tab the user attached).
 *
 * The steps live on the assistant message (`Message.browser`) so they stay
 * with the answer after the turn ends; the copy here is the current turn's.
 *
 * Plain signals replaced whole, like `store/devmcp.ts`.
 */

import { createSignal } from 'solid-js';

import {
  CHAT_BROWSER_STEP_EVENT,
  agentBrowserReset,
  agentBrowserStop,
  agentBrowserTurn,
  type BrowserStepEvent,
} from '../lib/commands';
import {
  CHAT_ID,
  MAX_BROWSER_TEXT_BYTES,
  mergeStep,
  newChatId,
  parseBrowserTurnError,
  readStepEvent,
  settleSteps,
  utf8Length,
  type BrowserStep,
} from '../lib/browser-agent';
import { isTauri } from '../lib/platform';
import { t } from '../i18n';
import { browserStore } from './browser';
import { chatStore } from './chat';
import { dataStore, frontmostBrowserTabId } from './data';
import { findPanelOfTab, panelTabs } from '../lib/browser-tabs';
import { chatEnabled, registerChatOffHandler } from './chat-enabled';

/** Rust's `TAB_ID` rule for the ids it accepts. */
const TAB_ID = /^[A-Za-z0-9_-]{1,128}$/;

export interface BrowserChatState {
  /** Sends go to `agent_browser_turn` instead of the normal path. */
  enabled: boolean;
  /** The first-use privacy notice was accepted for this chat. */
  noticeAccepted: boolean;
  /** Give the model the frontmost browser tab when the chat has none yet. */
  attachFocused: boolean;
  running: boolean;
  /** The assistant message the running turn renders into. */
  msgId: string | null;
  turnId: string | null;
  /** The running (or last) turn's steps. */
  steps: BrowserStep[];
  /** The tab this chat controls, as far as the UI knows. */
  tabId: string | null;
  /** The sites this chat may use (`https://example.com`). */
  origins: string[];
}

const fresh = (): BrowserChatState => ({
  enabled: false,
  noticeAccepted: false,
  attachFocused: true,
  running: false,
  msgId: null,
  turnId: null,
  steps: [],
  tabId: null,
  origins: [],
});

const [chats, setChats] = createSignal<ReadonlyMap<string, BrowserChatState>>(new Map());
const [chatId, setChatId] = createSignal<string>(newChatId());
/** A chat whose user asked to turn the mode on and has not answered the notice yet. */
const [noticeFor, setNoticeFor] = createSignal<string | null>(null);

/** The id of the chat the panel shows (one conversation at a time today). */
export const currentChatId = (): string => chatId();

/** A chat's state; a chat never seen reads as the defaults. Reactive. */
export function browserChat(id: string = chatId()): BrowserChatState {
  return chats().get(id) ?? fresh();
}

function patch(id: string, change: Partial<BrowserChatState>): void {
  const next = new Map(chats());
  next.set(id, { ...(next.get(id) ?? fresh()), ...change });
  setChats(next);
}

/** Browser mode is on for the current chat. Reactive. */
export const browseEnabled = (): boolean => browserChat().enabled;

/** The current chat has a browser turn running. Reactive. */
export const browseRunning = (): boolean => browserChat().running;

/** Some chat has a browser turn running. Reactive. */
export const anyBrowseRunning = (): boolean => [...chats().values()].some((c) => c.running);

/** The privacy notice is waiting for an answer for the current chat. Reactive. */
export const privacyNoticePending = (): boolean => noticeFor() === chatId();

/**
 * Turn the mode on or off for the current chat. Turning it on the first time
 * in a chat shows the privacy notice instead; `acceptPrivacyNotice` finishes.
 * Returns whether the mode is on now.
 */
export function setBrowseMode(on: boolean): boolean {
  const id = chatId();
  // Its steps render in the chat. With the agentic chat off there is nowhere to
  // show them, so turning the mode on does nothing (Settings → General has the switch).
  if (on && !chatEnabled()) return false;
  if (!on) {
    if (noticeFor() === id) setNoticeFor(null);
    patch(id, { enabled: false });
    return false;
  }
  if (!browserChat(id).noticeAccepted) {
    setNoticeFor(id);
    return false;
  }
  patch(id, { enabled: true });
  showChat();
  return true;
}

export function toggleBrowseMode(): boolean {
  return setBrowseMode(!browseEnabled());
}

export function acceptPrivacyNotice(): void {
  const id = noticeFor();
  if (!id || !chatEnabled()) return;
  setNoticeFor(null);
  patch(id, { noticeAccepted: true, enabled: true });
  showChat();
}

export function dismissPrivacyNotice(): void {
  setNoticeFor(null);
}

// Turning the agentic chat off takes Browse mode and its privacy notice with it (#209).
registerChatOffHandler(() => {
  setBrowseMode(false);
  dismissPrivacyNotice();
});

export function setAttachFocused(on: boolean): void {
  patch(chatId(), { attachFocused: on });
}

/** Ask the shell to show the chat sidebar, where the steps render. */
export const SHOW_CHAT_EVENT = 'astral:show-chat';
function showChat(): void {
  if (!chatEnabled()) return;
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(SHOW_CHAT_EVENT));
}

/* ── Tabs ─────────────────────────────────────────────────────────────────── */

/** The tab is open in some browser panel (a panel holds tabs since #214). */
function panelExists(tabId: string): boolean {
  return !!findPanelOfTab(dataStore.panels, tabId);
}

function originOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : null;
  } catch {
    return null;
  }
}

export interface FocusedTab {
  tabId: string;
  url: string | null;
}

/** The frontmost visible browser panel, the tab "attach" would give the chat. Reactive. */
export function focusedBrowserTab(): FocusedTab | null {
  const id = frontmostBrowserTabId(dataStore.panels);
  if (!id || !TAB_ID.test(id)) return null;
  const panel = findPanelOfTab(dataStore.panels, id);
  const opened = panel ? panelTabs(panel).find((t) => t.id === id)?.url : undefined;
  return { tabId: id, url: browserStore.currentUrl(id) ?? (opened || null) };
}

/** The tab the chat controls, if its panel is still open. Reactive. */
export function boundTab(id: string = chatId()): string | null {
  const tab = browserChat(id).tabId;
  return tab && panelExists(tab) ? tab : null;
}

/** The chat whose tab this is, or `null`. */
export function chatOwningTab(tabId: string): string | null {
  for (const [id, c] of chats()) if (c.tabId === tabId) return id;
  return null;
}

/**
 * A chat's `open_tab` asked for a panel (`devmcp:open-tab-request` with
 * `owner.kind === 'chat'`): it is that chat's tab now, and its site one of
 * the chat's sites.
 */
export function noteChatTabOpened(id: string, tabId: string, url: string): void {
  if (!CHAT_ID.test(id)) return;
  const prev = browserChat(id);
  const origin = originOf(url);
  patch(id, {
    tabId,
    origins: origin && !prev.origins.includes(origin) ? [...prev.origins, origin] : prev.origins,
  });
}

/* ── Turns ────────────────────────────────────────────────────────────────── */

/** `chat-browser:step`: folded into the running turn of that chat, if it is the one. */
export function applyStepEvent(raw: unknown): void {
  const e: BrowserStepEvent | null = readStepEvent(raw);
  if (!e) return;
  const c = chats().get(e.chatId);
  if (!c || !c.running || !c.msgId) return;
  if (c.turnId && c.turnId !== e.turnId) return;
  const steps = mergeStep(c.steps, e);
  const change: Partial<BrowserChatState> = { turnId: e.turnId, steps };
  if (e.tabId && TAB_ID.test(e.tabId) && !c.tabId) change.tabId = e.tabId;
  patch(e.chatId, change);
  chatStore.updateBrowserTurn(c.msgId, (v) => ({ ...v, turnId: e.turnId, steps }));
}

/**
 * Send one message in browser mode: the user's bubble, an assistant bubble
 * that shows the steps live, then the answer or a friendly error. Resolves
 * when the turn is over; never rejects.
 */
export async function runBrowserTurn(text: string): Promise<void> {
  const id = chatId();
  const content = text.trim();
  if (!content) return;
  const st = browserChat(id);

  chatStore.addMessage('user', content);
  const msgId = chatStore.addBrowserTurn(id);

  const fail = (code: 'busy' | 'invalid_input', detail: string) =>
    chatStore.updateBrowserTurn(msgId, (v) => ({ ...v, status: 'error', errorCode: code, errorDetail: detail }));

  if (st.running) {
    fail('busy', '');
    return;
  }
  if (utf8Length(content) > MAX_BROWSER_TEXT_BYTES) {
    fail('invalid_input', t('browse.error.too_long'));
    return;
  }

  // A tab only when the chat has none: Rust refuses a second one.
  const focused = st.attachFocused && !boundTab(id) ? focusedBrowserTab() : null;
  patch(id, { running: true, msgId, turnId: null, steps: [] });

  try {
    const r = await agentBrowserTurn({ chatId: id, text: content, ...(focused ? { tabId: focused.tabId } : {}) });
    chatStore.updateMessage(msgId, r.message);
    chatStore.updateBrowserTurn(msgId, (v) => ({
      ...v,
      status: 'done',
      steps: settleSteps(v.steps),
      toolCalls: r.toolCalls,
      model: r.model,
    }));
    patch(id, { tabId: r.tabId ?? browserChat(id).tabId, origins: Array.isArray(r.origins) ? r.origins : browserChat(id).origins });
  } catch (error) {
    const err = parseBrowserTurnError(error);
    chatStore.updateBrowserTurn(msgId, (v) => ({
      ...v,
      status: err.code === 'stopped' ? 'stopped' : 'error',
      steps: settleSteps(v.steps),
      errorCode: err.code,
      errorDetail: err.detail,
    }));
    // Rust bound the attached tab before the loop started; only a refused
    // input means it did not.
    if (focused && err.code !== 'invalid_input' && err.code !== 'busy') {
      const prev = browserChat(id);
      const origin = originOf(focused.url);
      patch(id, {
        tabId: prev.tabId ?? focused.tabId,
        origins: origin && !prev.origins.includes(origin) ? [...prev.origins, origin] : prev.origins,
      });
    }
  } finally {
    const c = browserChat(id);
    patch(id, { running: false, msgId: null, turnId: null, steps: settleSteps(c.steps) });
  }
}

/** Stop a chat's running turn (the turn then ends with `stopped`). */
export async function stopBrowserTurn(id: string = chatId()): Promise<void> {
  try {
    await agentBrowserStop(id);
  } catch (error) {
    console.warn('[browser-agent] agent_browser_stop failed:', error);
  }
}

/** Stop every running chat turn — the panel banner's Stop for a chat. */
export async function stopAllBrowserTurns(): Promise<void> {
  const running = [...chats()].filter(([, c]) => c.running).map(([id]) => id);
  await Promise.all(running.map((id) => stopBrowserTurn(id)));
}

/**
 * Forget the chat's browser history, tab and sites (Rust), and say so in the
 * chat. Rejects with Rust's message (`busy` while a turn runs).
 */
export async function resetBrowserChat(id: string = chatId()): Promise<void> {
  if (browserChat(id).running) throw new Error('busy: this chat is already working on a browser turn');
  if (isTauri()) await agentBrowserReset(id);
  patch(id, { tabId: null, origins: [], steps: [], turnId: null });
  chatStore.addMessage('assistant', t('browse.reset.done'), 'notice');
}

/**
 * The chat was cleared: a new conversation gets a new id (and its own notice
 * and mode); the old one is stopped and forgotten in Rust.
 */
export function newBrowserConversation(): void {
  const old = chatId();
  const c = chats().get(old);
  setChatId(newChatId());
  if (noticeFor() === old) setNoticeFor(null);
  if (!c || !isTauri()) return;
  void (async () => {
    if (c.running) await stopBrowserTurn(old);
    try {
      await agentBrowserReset(old);
    } catch {
      // `busy` until the stopped turn unwinds; Rust drops it with the app.
    }
  })();
}

/* ── Wiring ───────────────────────────────────────────────────────────────── */

/** Listen to `chat-browser:step`. Call once from the app shell; returns the cleanup. */
export function installBrowserAgentBridge(): () => void {
  if (typeof window === 'undefined' || !isTauri()) return () => {};
  let disposed = false;
  let stop: (() => void) | null = null;
  void (async () => {
    try {
      const { listen } = await import('@tauri-apps/api/event');
      const un = await listen<BrowserStepEvent>(CHAT_BROWSER_STEP_EVENT, (e) => applyStepEvent(e.payload));
      if (disposed) un();
      else stop = un;
    } catch (error) {
      console.warn('[browser-agent] step listener unavailable:', error);
    }
  })();
  return () => {
    disposed = true;
    stop?.();
  };
}

/** Cold start, for tests. */
export function resetBrowserAgentForTests(id = 'chat-test'): void {
  setChats(new Map());
  setChatId(id);
  setNoticeFor(null);
}
