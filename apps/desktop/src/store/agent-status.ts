import { createSignal } from 'solid-js';
import { t } from '../i18n';

export type AgentStatus = 'idle' | 'thinking' | 'fetching' | 'streaming' | 'discovering';

/**
 * What the agent is doing, and the line the topbar shows for it.
 *
 * We store the i18n KEY plus its params, never the rendered string: `text` is
 * a getter that calls `t()` on read. Storing the rendered string would freeze
 * it in whatever language was active when the status last changed, so an idle
 * agent would keep saying "ready — ask me anything" after a switch to Spanish.
 */
interface StatusLine {
  key: string;
  params?: Record<string, string>;
}

const [status, setStatus] = createSignal<AgentStatus>('idle');
const [line, setLine] = createSignal<StatusLine>({ key: 'status.idle' });

export const agentStatus = {
  get status() { return status(); },
  get text() {
    const l = line();
    return t(l.key, l.params);
  },

  setIdle() {
    setStatus('idle');
    setLine({ key: 'status.idle' });
  },
  setThinking(query: string) {
    setStatus('thinking');
    const short = query.length > 30 ? query.slice(0, 30) + '...' : query;
    setLine({ key: 'status.thinking', params: { query: short } });
  },
  setFetching() {
    setStatus('fetching');
    setLine({ key: 'status.fetching' });
  },
  setStreaming() {
    setStatus('streaming');
    setLine({ key: 'status.streaming' });
  },
  setDiscovering(domains?: string[]) {
    setStatus('discovering');
    if (domains && domains.length > 0) {
      setLine({ key: 'status.discovering_domains', params: { domains: domains.slice(0, 3).join(', ') } });
    } else {
      setLine({ key: 'status.discovering' });
    }
  },
};
