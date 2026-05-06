import { invoke } from '@tauri-apps/api/core';

/**
 * Ping the Tauri backend. Returns a greeting string.
 */
export const ping = (value: string): Promise<string> =>
  invoke('ping', { value });

export const agentSendText = (content: string, mode: string = 'uadp', agentId: string = 'default'): Promise<void> =>
  invoke('agent_send_text', { content, mode, agentId });

export const agentSetModel = (model: string): Promise<void> =>
  invoke('agent_set_model', { model });

export const uadpRegisterDomain = (domain: string): Promise<void> =>
  invoke('uadp_register_domain', { domain });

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
  | 'ollama';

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

export interface BrowserTab {
  label: string;
  url: string;
  title: string | null;
  createdAt: number;
}

interface RawTabInfo {
  label: string;
  url: string;
  title: string | null;
  created_at: number;
}

const fromRawTab = (t: RawTabInfo): BrowserTab => ({
  label: t.label,
  url: t.url,
  title: t.title,
  createdAt: t.created_at,
});

// ── New single-window architecture ───────────────────────────────────────────

/** Open the Astral Browser window (or focus if already open). */
export async function browserOpen(): Promise<void> {
  await invoke('browser_open');
}

/** Navigate the content webview to a URL. */
export async function browserContentNavigate(url: string): Promise<void> {
  await invoke('browser_content_navigate', { url });
}

/** Reload the content webview. */
export async function browserContentReload(): Promise<void> {
  await invoke('browser_content_reload');
}

/** Go back in the content webview's history. */
export async function browserContentBack(): Promise<void> {
  await invoke('browser_content_back');
}

/** Go forward in the content webview's history. */
export async function browserContentForward(): Promise<void> {
  await invoke('browser_content_forward');
}

/** Close the browser window entirely. */
export async function browserWindowClose(): Promise<void> {
  await invoke('browser_window_close');
}

/** Request the chrome webview to open a new tab (Cmd+T). */
export async function browserRequestNewTab(): Promise<void> {
  await invoke('browser_request_new_tab');
}

/** Toggle DevTools for the content webview. */
export async function browserToggleDevtools(): Promise<void> {
  await invoke('browser_toggle_devtools');
}

// ── Legacy aliases (TypeScript compatibility) ────────────────────────────────
// These delegate to the new single-window architecture.

export async function browserOpenTab(url: string): Promise<BrowserTab> {
  const raw = await invoke<RawTabInfo>('browser_open_tab', { url });
  return fromRawTab(raw);
}

export async function browserCloseTab(label: string): Promise<void> {
  await invoke('browser_close_tab', { label });
}

export async function browserFocusTab(label: string): Promise<void> {
  await invoke('browser_focus_tab', { label });
}

export async function browserNavigateTab(label: string, url: string): Promise<void> {
  await invoke('browser_navigate_tab', { label, url });
}

export async function browserListTabs(): Promise<BrowserTab[]> {
  const raws = await invoke<RawTabInfo[]>('browser_list_tabs');
  return raws.map(fromRawTab);
}
