/**
 * Pure rules for the chat's browser mode (#17). No Solid, no IPC: the store
 * (`store/browser-agent.ts`) and the components use these, and the tests pin
 * them without a window.
 *
 * Contract: `src-tauri/src/agent_runtime/browser_agent.rs` (module docs).
 */

import type { BrowserStepEvent, BrowserStepErrorCode, BrowserStepStatus } from './commands';

/**
 * Session ids Rust gives Astral's own chat (`inprocess.rs`): `>= 2^40`, far
 * above any MCP socket session. Exact in a JS number (< 2^53).
 */
export const CHAT_SESSION_MIN = 2 ** 40;

/** The session belongs to Astral's chat, not to an external MCP client. */
export function isChatSession(sessionId: number): boolean {
  return Number.isFinite(sessionId) && sessionId >= CHAT_SESSION_MIN;
}

/** Rust's `valid_chat_id`. */
export const CHAT_ID = /^[A-Za-z0-9_-]{1,128}$/;

/** A fresh chat id Rust accepts. */
export function newChatId(): string {
  const rand = Math.random().toString(36).slice(2, 10).replace(/[^a-z0-9]/g, '') || '0';
  return `chat-${Date.now().toString(36)}-${rand}`;
}

/** Rust's `MAX_TEXT_LEN`, in UTF-8 bytes. */
export const MAX_BROWSER_TEXT_BYTES = 16_000;

export function utf8Length(text: string): number {
  return new TextEncoder().encode(text).length;
}

/* ── Errors ───────────────────────────────────────────────────────────────── */

export const BROWSER_TURN_ERROR_CODES = [
  'no_byok_key',
  'keychain_unavailable',
  'model_without_tools',
  'limit_reached',
  'stopped',
  'busy',
  'invalid_input',
  'llm_error',
] as const;

export type BrowserTurnErrorCode = (typeof BROWSER_TURN_ERROR_CODES)[number] | 'unknown';

export interface BrowserTurnError {
  code: BrowserTurnErrorCode;
  /** Rust's message after the code: English, for the details line only. */
  detail: string;
}

/**
 * `"<code>: <message>"` → code + detail. Anything else (a Tauri error object,
 * a command missing from an older build) is `unknown` with its text as detail.
 */
export function parseBrowserTurnError(raw: unknown): BrowserTurnError {
  const text =
    typeof raw === 'string'
      ? raw
      : raw instanceof Error
        ? raw.message
        : raw && typeof raw === 'object' && 'message' in raw && typeof (raw as { message: unknown }).message === 'string'
          ? (raw as { message: string }).message
          : String(raw ?? '');
  const m = /^([a-z_]+):\s?([\s\S]*)$/.exec(text.trim());
  if (m && (BROWSER_TURN_ERROR_CODES as readonly string[]).includes(m[1])) {
    return { code: m[1] as BrowserTurnErrorCode, detail: m[2].trim() };
  }
  return { code: 'unknown', detail: text.trim() };
}

/** What the error offers the user to do about it. */
export type BrowserErrorAction = 'open_keys' | 'pick_model' | null;

export function browserErrorAction(code: BrowserTurnErrorCode): BrowserErrorAction {
  switch (code) {
    case 'no_byok_key':
    case 'keychain_unavailable':
      return 'open_keys';
    case 'model_without_tools':
    case 'llm_error':
      return 'pick_model';
    default:
      return null;
  }
}

/** i18n key of the friendly sentence for an error code. */
export function browserErrorKey(code: BrowserTurnErrorCode): string {
  return `browse.error.${code}`;
}

/* ── Steps ────────────────────────────────────────────────────────────────── */

export interface BrowserStep {
  index: number;
  tool: string;
  args: string;
  status: BrowserStepStatus;
  result?: string;
  errorCode?: BrowserStepErrorCode;
  tabId?: string;
  ts: number;
}

/** A well-formed `chat-browser:step` payload, or `null`. */
export function readStepEvent(p: unknown): BrowserStepEvent | null {
  if (!p || typeof p !== 'object') return null;
  const e = p as Partial<BrowserStepEvent>;
  if (typeof e.chatId !== 'string' || typeof e.turnId !== 'string') return null;
  if (typeof e.index !== 'number' || !Number.isFinite(e.index) || e.index < 1) return null;
  if (e.status !== 'running' && e.status !== 'ok' && e.status !== 'error') return null;
  return {
    chatId: e.chatId,
    turnId: e.turnId,
    index: e.index,
    tool: typeof e.tool === 'string' ? e.tool : '',
    args: typeof e.args === 'string' ? e.args : '',
    status: e.status,
    ...(typeof e.result === 'string' ? { result: e.result } : {}),
    ...(typeof e.errorCode === 'string' ? { errorCode: e.errorCode } : {}),
    ...(typeof e.tabId === 'string' ? { tabId: e.tabId } : {}),
    ts: typeof e.ts === 'number' ? e.ts : Date.now(),
  };
}

/**
 * Fold one step event into the list: same `index` replaces (running → ok/
 * error), a new one is inserted in index order. A late `running` never
 * overwrites a finished step.
 */
export function mergeStep(steps: readonly BrowserStep[], e: BrowserStepEvent): BrowserStep[] {
  const step: BrowserStep = {
    index: e.index,
    tool: e.tool,
    args: e.args,
    status: e.status,
    ...(e.result !== undefined ? { result: e.result } : {}),
    ...(e.errorCode !== undefined ? { errorCode: e.errorCode } : {}),
    ...(e.tabId !== undefined ? { tabId: e.tabId } : {}),
    ts: e.ts,
  };
  const at = steps.findIndex((s) => s.index === e.index);
  if (at >= 0) {
    if (e.status === 'running' && steps[at].status !== 'running') return [...steps];
    const prev = steps[at];
    const next = [...steps];
    next[at] = { ...prev, ...step, args: step.args || prev.args, tool: step.tool || prev.tool };
    return next;
  }
  return [...steps, step].sort((a, b) => a.index - b.index);
}

/** Steps still `running` once the turn ended (stop, error) are shown as not finished. */
export function settleSteps(steps: readonly BrowserStep[]): BrowserStep[] {
  return steps.map((s) => (s.status === 'running' ? { ...s, status: 'error', errorCode: 'not_run' } : s));
}

/* ── Sites ────────────────────────────────────────────────────────────────── */

/** `https://www.example.com:8443` → `example.com:8443`. Garbage → itself. */
export function siteLabel(origin: string): string {
  try {
    const u = new URL(origin);
    return u.host.replace(/^www\./, '');
  } catch {
    return origin;
  }
}

/** The chip's text: the first site, plus how many more. */
export function sitesSummary(origins: readonly string[]): { first: string; more: number } | null {
  const labels = [...new Set(origins.map(siteLabel).filter(Boolean))];
  if (labels.length === 0) return null;
  return { first: labels[0], more: labels.length - 1 };
}

/** Ask the composer to open its model picker (model_without_tools, llm_error). */
export const OPEN_MODEL_PICKER_EVENT = 'astral:open-model-picker';
