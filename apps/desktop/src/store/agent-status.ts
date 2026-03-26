import { createSignal } from 'solid-js';
import { t } from '../i18n';

export type AgentStatus = 'idle' | 'thinking' | 'fetching' | 'streaming' | 'discovering';

const [status, setStatus] = createSignal<AgentStatus>('idle');
const [statusText, setStatusText] = createSignal(t('status.idle'));

export const agentStatus = {
  get status() { return status(); },
  get text() { return statusText(); },

  setIdle() {
    setStatus('idle');
    setStatusText(t('status.idle'));
  },
  setThinking(query: string) {
    setStatus('thinking');
    const short = query.length > 30 ? query.slice(0, 30) + '...' : query;
    setStatusText(t('status.thinking', { query: short }));
  },
  setFetching() {
    setStatus('fetching');
    setStatusText(t('status.fetching'));
  },
  setStreaming() {
    setStatus('streaming');
    setStatusText(t('status.streaming'));
  },
  setDiscovering(domains?: string[]) {
    setStatus('discovering');
    if (domains && domains.length > 0) {
      setStatusText(t('status.discovering_domains', { domains: domains.slice(0, 3).join(', ') }));
    } else {
      setStatusText(t('status.discovering'));
    }
  },
};
