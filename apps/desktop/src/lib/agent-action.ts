/**
 * Client for POST /v1/agent/action — streams synthesis markdown from the
 * gateway into a target panel. See packages/astral-gateway/src/routes/chat.ts.
 */

import { dataStore } from '../store/data';
import type { DataItem } from '../store/data';
import { gatewayFetch } from './gateway-fetch';
import { gatewayRefusalMessage } from './gateway-refusal';
import { language } from '../store/language';
import { t } from '../i18n';

export type AgentAction = 'summarize' | 'compare' | 'join' | 'speech' | 'chart' | 'translate' | 'ask';

function gatewayUrl(): string {
  // Tauri serves the app at tauri://localhost so window.location.hostname is
  // 'localhost' in BOTH dev and prod. import.meta.env.DEV is the correct flag.
  return (
    (import.meta as any).env.VITE_GATEWAY_URL ||
    (import.meta.env.DEV
      ? 'http://localhost:4030'
      : 'https://astral-gateway.perseusoft.tech')
  );
}

const MAX_BODY_CHARS = 11_000; // gateway validates at 12000, leave margin

function extractBody(item: DataItem): { title: string; body: string; source?: string } {
  const d = item.data as Record<string, any>;
  const title = (d.title ?? d.label ?? d.headline ?? d.subject ?? t('common.untitled')) as string;
  let body =
    (d.body_md ?? d.body_markdown ?? d.body ?? d.content ?? d.summary ?? d.description ?? '') as string;
  if (body.length > MAX_BODY_CHARS) body = body.slice(0, MAX_BODY_CHARS) + '\n\n…(truncated)';
  return { title, body, source: item.serviceId };
}

/**
 * Runs an agentic action over `sources` and streams the resulting
 * markdown into a freshly-spawned synthesis panel. Returns the panel id.
 */
export async function runAgentAction(
  action: AgentAction,
  sources: DataItem[],
  opts?: { provider?: string; customPrompt?: string },
): Promise<string> {
  const title = opts?.customPrompt
    ? `${opts.customPrompt.slice(0, 50)}${opts.customPrompt.length > 50 ? '…' : ''}`
    : undefined;
  const panelId = dataStore.spawnSynthesisPanel(action, sources, title);
  try {
    const res = await gatewayFetch(`${gatewayUrl()}/v1/agent/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action,
        items: sources.map(s => ({ id: s.id, ...extractBody(s) })),
        provider: opts?.provider,
        custom_prompt: opts?.customPrompt,
        // The language the synthesis is WRITTEN in. For `translate` this is
        // not the target language — that still comes from the user's own
        // instruction in `custom_prompt`; see ACTION_PROMPTS.translate.
        language: language(),
      }),
    });
    if (!res.ok || !res.body) {
      // The gateway turning this install away has its own sentence; anything
      // else keeps the raw text.
      const err = (await gatewayRefusalMessage(res)) ?? (await res.text().catch(() => res.statusText));
      dataStore.updateSynthesis(panelId, { status: 'error', error: err });
      return panelId;
    }

    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      // Parse SSE frames (data: ... \n\n)
      const frames = buf.split('\n\n');
      buf = frames.pop() ?? '';
      for (const frame of frames) {
        const line = frame.split('\n').find(l => l.startsWith('data:'));
        if (!line) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        try {
          const json = JSON.parse(payload);
          const chunk =
            json.choices?.[0]?.delta?.content ??
            json.choices?.[0]?.message?.content ??
            '';
          if (chunk) dataStore.appendSynthesisMarkdown(panelId, chunk);
        } catch {
          // Non-JSON frame (e.g. keep-alive) — ignore.
        }
      }
    }
    dataStore.updateSynthesis(panelId, { status: 'done' });
  } catch (e: any) {
    dataStore.updateSynthesis(panelId, { status: 'error', error: e?.message ?? String(e) });
  }
  return panelId;
}
