import { invoke } from '@tauri-apps/api/core';
import { language } from '../store/language';

/**
 * Ping the Tauri backend. Returns a greeting string.
 */
export const ping = (value: string): Promise<string> =>
  invoke('ping', { value });

/**
 * Send a turn to the Rust agent.
 *
 * `language` is the code from the language setting and tells AstralMind which
 * language to write the user-visible reply in. Read here rather than at every
 * call site so no caller can forget it — the failure mode is silent (an English
 * reply read aloud by a Spanish voice), which is exactly the kind of bug that
 * survives review. Rust re-validates it and falls back to English.
 */
export const agentSendText = (
  content: string,
  mode: string = 'uadp',
  agentId: string = 'default',
  /**
   * A one-turn override of the language above, for "ask this publisher for it
   * in Spanish". Null or omitted keeps the user's setting, which is what every
   * caller but the content-language badge wants. Rust re-validates the tag and
   * falls back to English, so a bad value costs a language and not a turn.
   */
  turnLanguage?: string | null,
): Promise<void> =>
  invoke('agent_send_text', {
    content,
    mode,
    agentId,
    language: turnLanguage && turnLanguage.trim() ? turnLanguage.trim() : language(),
  });

export interface ModelInfo {
  id: string;
  name: string;
  provider: string;
  requires_api_key: boolean;
  is_local: boolean;
  context_window: number;
}

export const agentGetModels = (): Promise<ModelInfo[]> =>
  invoke('agent_get_models');

/** Pass an empty string to reset to the default model (Auto). */
export const agentSetModel = (model: string, agentId: string = 'default'): Promise<void> =>
  invoke('agent_set_model', { model, agentId });

export const uadpRegisterDomain = (domain: string): Promise<void> =>
  invoke('uadp_register_domain', { domain });

/**
 * Fresh X-Gateway-Sig value for the gateway's cost-bearing routes
 * (/v1/agent/action, /v1/tts). Signed in Rust — the key never reaches TS;
 * the signature itself expires in 30s. Empty string when no key configured
 * or outside Tauri (web mode has no key and the gateway skips verification).
 */
export async function gatewaySigHeaders(): Promise<Record<string, string>> {
  try {
    const sig = await invoke<string>('gateway_sign');
    return sig ? { 'x-gateway-sig': sig } : {};
  } catch {
    return {};
  }
}

export const uadpListServices = (): Promise<unknown[]> =>
  invoke('uadp_list_services');

export type ByokProvider =
  | 'groq'
  | 'cerebras'
  | 'gemini'
  | 'openai'
  | 'mistral'
  | 'deepseek'
  | 'xai'
  | 'openrouter'
  | 'anthropic'
  | 'nvidia';

export const byokLlmComplete = (provider: ByokProvider, body: unknown): Promise<unknown> =>
  invoke<unknown>('byok_llm_complete', { provider, body });

export const byokLlmHasKey = (provider: ByokProvider): Promise<boolean> =>
  invoke<boolean>('byok_llm_has_key', { provider });

export type SecretScope = 'byok' | 'uadp' | 'session';

export const secretSet = (scope: SecretScope, key: string, value: string): Promise<void> =>
  invoke('secret_set', { scope, key, value });

export const secretGet = (scope: SecretScope, key: string): Promise<string | null> =>
  invoke('secret_get', { scope, key });

export const secretDelete = (scope: SecretScope, key: string): Promise<void> =>
  invoke('secret_delete', { scope, key });

export const secretList = (scope: SecretScope): Promise<string[]> =>
  invoke('secret_list', { scope });

// ── Browser commands ──────────────────────────────────────────────────────────

export async function browserTabOpen(args: { tabId: string; url?: string; x: number; y: number; w: number; h: number }): Promise<void> {
  await invoke('browser_tab_open', args);
}

export async function browserTabSetBounds(args: { tabId: string; x: number; y: number; w: number; h: number }): Promise<void> {
  await invoke('browser_tab_set_bounds', args);
}

export async function browserTabHide(tabId: string): Promise<void> {
  await invoke('browser_tab_hide', { tabId });
}

export async function browserTabsHideAll(): Promise<void> {
  await invoke('browser_tabs_hide_all');
}

export async function browserTabNavigate(tabId: string, url: string): Promise<void> {
  await invoke('browser_tab_navigate', { tabId, url });
}

export async function browserTabClose(tabId: string): Promise<void> {
  await invoke('browser_tab_close', { tabId });
}

export async function browserTabToggleDevtools(tabId: string): Promise<void> {
  await invoke('browser_tab_toggle_devtools', { tabId });
}

/**
 * Ask WebKit which of these domains hold website data, and which hold a cookie
 * whose *name* is known to mean "signed in".
 *
 * **Query-by-domain**: one probe per domain asked for, in the order asked. A
 * domain not in `domains` is not in the answer, which is why the caller must
 * pass the domains it is about to render and why `lib/site-sessions.ts` reads a
 * missing one as a contract break rather than as "never opened".
 *
 * Reads no cookie *value* — only names, domains and WebKit's own data-type
 * names cross the IPC boundary. `commands/web_session.rs` is the whole story.
 *
 * The raw shape is deliberately `unknown` here. This module is the thin
 * `invoke` wrapper; the parsing, the tri-state refusals and the verdict live in
 * `lib/site-sessions.ts`, which is where they can be tested without Tauri. A
 * typed return here would be a second, unchecked copy of that contract — the
 * frontend asserting a shape it never verified.
 */
export const browserSessionProbe = (domains: readonly string[]): Promise<unknown> =>
  invoke<unknown>('browser_session_probe', { domains: [...domains] });
