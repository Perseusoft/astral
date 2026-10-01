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

/**
 * A turn that ended without producing anything to render.
 *
 * This is NOT a sixth `AgentStatus`, and keeping it out of that union is the
 * point: `status` answers "is the agent working", which a failed turn is not,
 * and every consumer of `status` — the topbar line, the presence strip, the
 * loading surface's own in-flight check — would have had to learn a new
 * terminal value it has nothing useful to do with.
 *
 * It exists because a loading state that simply disappears is worse than none:
 * the reader watched three steps start and then watched the screen go back to
 * how it was, with no statement about whether that was success or silence. A
 * panel being re-rendered already has somewhere to say so (`panel.refresh`
 * reaches `failed` and the panel keeps its content and adds a line). A turn
 * that was going to produce a *new* panel has nowhere, and this is it.
 *
 * `detail` is the agent's own words when it had any. They are more use than
 * anything the client could compose, and leaving them out is how "something
 * went wrong" screens happen.
 */
export interface TurnFailure {
  detail?: string;
  at: number;
}

const [failure, setFailure] = createSignal<TurnFailure | null>(null);

export const agentStatus = {
  get status() { return status(); },
  get text() {
    const l = line();
    return t(l.key, l.params);
  },
  /** The last turn that ended with nothing, until it is dismissed or superseded. */
  get failure() { return failure(); },

  setIdle() {
    setStatus('idle');
    setLine({ key: 'status.idle' });
  },
  setThinking(query: string) {
    setStatus('thinking');
    // A new turn supersedes the last one's failure. Carrying it across would
    // leave a notice about a question that is no longer the one being asked.
    setFailure(null);
    const short = query.length > 30 ? query.slice(0, 30) + '...' : query;
    setLine({ key: 'status.thinking', params: { query: short } });
  },
  /**
   * The turn ended without data. Records it and stops the work indicator — a
   * failure is not a kind of busy.
   */
  fail(detail?: string) {
    setFailure({ at: Date.now(), ...(detail ? { detail } : {}) });
    setStatus('idle');
    setLine({ key: 'status.idle' });
  },
  /** The reader saw the notice and dismissed it. */
  clearFailure() {
    setFailure(null);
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
