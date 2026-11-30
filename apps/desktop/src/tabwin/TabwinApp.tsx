/**
 * A placeholder chrome bar for a tab window: it works (title, address,
 * back/forward/reload, the tab strip of an agent window, "Return to canvas")
 * and is deliberately plain. The real design replaces it; the commands and
 * events it uses are the contract documented in `src-tauri/src/tabwin/mod.rs`
 * and `docs/Astral_Developer.md`.
 */
import { For, Show, createSignal, onCleanup, onMount } from 'solid-js';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { TABWIN_STATE_EVENT, type TabWinNavAction, type TabWinState } from './types';

/** The bar is 48 px (detached) or 84 px (agent: bar plus tab strip); Rust has these as its defaults. */
const POLL_MS = 1500;

export default function TabwinApp() {
  const [state, setState] = createSignal<TabWinState | null>(null);
  const active = () => state()?.tabs.find((t) => t.active) ?? null;

  const refresh = async () => {
    try {
      setState(await invoke<TabWinState>('tabwin_info'));
    } catch {
      /* the window is closing */
    }
  };
  const nav = (action: TabWinNavAction, url?: string) => {
    const tabId = active()?.tabId;
    if (tabId) void invoke('tabwin_nav', { tabId, action, url });
  };

  onMount(() => {
    void refresh();
    // A single-page app changes its address without a page load.
    const timer = setInterval(() => void refresh(), POLL_MS);
    let unlisten: (() => void) | undefined;
    let gone = false;
    void listen<TabWinState>(TABWIN_STATE_EVENT, (e) => setState(e.payload)).then((fn) => {
      if (gone) fn();
      else unlisten = fn;
    });
    onCleanup(() => {
      gone = true;
      clearInterval(timer);
      unlisten?.();
    });
  });

  const bar = { display: 'flex', 'align-items': 'center', gap: '6px', padding: '0 10px', height: '48px', 'box-sizing': 'border-box' } as const;
  return (
    <div style={{ font: '13px system-ui, sans-serif', background: '#1b1b1f', color: '#e8e8ec', height: '100vh', overflow: 'hidden' }}>
      <Show when={state()?.kind === 'agent'}>
        <div style={{ ...bar, height: '36px', 'border-bottom': '1px solid #333', 'overflow-x': 'auto' }}>
          <span style={{ opacity: 0.7 }}>{state()?.client ?? 'Agent'}</span>
          <For each={state()?.tabs ?? []}>
            {(tab) => (
              <button
                type="button"
                title={tab.url}
                onClick={() => void invoke('tabwin_activate_tab', { tabId: tab.tabId })}
                style={{ 'max-width': '180px', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap', background: tab.active ? '#34343c' : 'transparent', color: 'inherit', border: '1px solid #444', 'border-radius': '6px', padding: '2px 8px' }}
              >
                {tab.title || tab.url || tab.tabId}
              </button>
            )}
          </For>
        </div>
      </Show>
      <div style={bar}>
        <button type="button" aria-label="Back" onClick={() => nav('back')}>&lsaquo;</button>
        <button type="button" aria-label="Forward" onClick={() => nav('forward')}>&rsaquo;</button>
        <button type="button" aria-label="Reload" onClick={() => nav('reload')}>&#8635;</button>
        <input
          readOnly
          value={active()?.url ?? ''}
          style={{ flex: '1', background: '#26262c', color: 'inherit', border: '1px solid #444', 'border-radius': '6px', padding: '4px 8px' }}
        />
        <Show when={active()?.shared}>
          <span title="Shared with AI" style={{ color: '#7ad0ff' }}>AI</span>
        </Show>
        <Show when={state()?.kind === 'detached' && active()}>
          {(tab) => (
            <button type="button" onClick={() => void invoke('browser_attach', { tabId: tab().tabId })}>
              Return to canvas
            </button>
          )}
        </Show>
      </div>
    </div>
  );
}
