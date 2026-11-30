/**
 * The "Streams" tab (#161): the WebSocket, server-sent event and streamed
 * fetch traffic of the tab, the same the agent reads with `streams_list` and
 * `stream_messages`.
 *
 * Left, the connections; right, the messages of the selected one, newest at
 * the bottom, followed automatically until the person scrolls up.
 *
 * Data: `devtoolsStreams` (main window only; credentials are redacted in
 * Rust). The view polls once a second while it is mounted (the drawer is open
 * on this tab) and the document is visible, reading only what is newer than
 * each stream's cursor, and keeps at most `MAX_KEPT_MESSAGES` per stream.
 * With capture not running on the page, Rust says "reload the tab": shown as
 * an empty state with a Reload button, and polling carries on so the view
 * recovers by itself.
 *
 * Message text is page data: always drawn as text nodes, never as HTML.
 */

import { type Component, For, Show, createEffect, createMemo, createSignal, onCleanup, onMount } from 'solid-js';

import { t } from '../../../i18n';
import { type StreamInfo, type StreamMessage, devtoolsStreams } from '../../../lib/commands';
import { formatBytes, formatClock, formatClockMs } from '../../../lib/devtools-format';
import {
  DEFAULT_STREAM_FILTER,
  type DirFilter,
  POLL_LIMIT,
  appendMessages,
  filterMessages,
  hexPreview,
  kindLabel,
  needsReload,
  prettyJson,
  streamLabel,
} from '../../../lib/devtools-streams';
import { browserStore } from '../../../store/browser';
import { EmptyState, MONO_BOX, MUTED_NOTE, TEXT_INPUT, chipStyle } from './shared';

export const STREAM_POLL_MS = 1000;
/** Pages fetched in one tick when a stream has a backlog. */
const MAX_PAGES_PER_TICK = 5;

const STATE_COLOR: Record<StreamInfo['state'], string> = {
  open: 'var(--green)',
  connecting: 'var(--amber, var(--text-muted))',
  reconnecting: 'var(--amber, var(--text-muted))',
  closed: 'var(--text-muted)',
};

const isVisible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';

export const StreamsView: Component<{ tabId: string }> = (props) => {
  const [streams, setStreams] = createSignal<StreamInfo[]>([]);
  const [loaded, setLoaded] = createSignal(false);
  const [problem, setProblem] = createSignal<null | { reload: boolean; text: string }>(null);
  const [selected, setSelected] = createSignal<string | null>(null);
  const [byStream, setByStream] = createSignal<Record<string, StreamMessage[]>>({});
  const [filter, setFilter] = createSignal({ ...DEFAULT_STREAM_FILTER });
  const cursors = new Map<string, number>();
  let busy = false;
  let scroller: HTMLDivElement | undefined;
  let stick = true;

  const current = createMemo(() => streams().find((s) => s.id === selected()) ?? null);
  const messages = createMemo(() => filterMessages(byStream()[selected() ?? ''] ?? [], filter()));

  async function pullMessages(id: string) {
    for (let page = 0; page < MAX_PAGES_PER_TICK; page++) {
      const since = cursors.get(id);
      const res = await devtoolsStreams(props.tabId, id, since, POLL_LIMIT);
      cursors.set(id, res.nextSince);
      if (res.messages.length > 0) setByStream((prev) => ({ ...prev, [id]: appendMessages(prev[id] ?? [], res.messages) }));
      if (!res.more) break;
    }
  }

  async function tick() {
    if (busy || !isVisible()) return;
    busy = true;
    try {
      const { streams: list } = await devtoolsStreams(props.tabId);
      setStreams(list);
      setProblem(null);
      setLoaded(true);
      if (selected() === null && list.length > 0) setSelected(list[0].id);
      const id = selected();
      if (id && list.some((s) => s.id === id)) await pullMessages(id);
    } catch (error) {
      setLoaded(true);
      setProblem({ reload: needsReload(error), text: String(error) });
    } finally {
      busy = false;
    }
  }

  onMount(() => {
    void tick();
    const timer = setInterval(() => void tick(), STREAM_POLL_MS);
    const onVisibility = () => {
      if (isVisible()) void tick();
    };
    document.addEventListener('visibilitychange', onVisibility);
    onCleanup(() => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    });
  });

  // A newly selected stream is read at once, without waiting for the next tick.
  createEffect(() => {
    if (selected()) void tick();
  });

  // Follow the newest message unless the person scrolled up.
  createEffect(() => {
    messages();
    if (stick && scroller) queueMicrotask(() => scroller && (scroller.scrollTop = scroller.scrollHeight));
  });

  function onScroll() {
    if (!scroller) return;
    stick = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 24;
  }

  function pick(id: string) {
    setSelected(id);
    stick = true;
  }

  function onListKeyDown(e: KeyboardEvent) {
    const ids = streams().map((s) => s.id);
    if (ids.length === 0) return;
    const i = Math.max(0, ids.indexOf(selected() ?? ''));
    let next = -1;
    if (e.key === 'ArrowDown') next = Math.min(ids.length - 1, i + 1);
    else if (e.key === 'ArrowUp') next = Math.max(0, i - 1);
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = ids.length - 1;
    if (next < 0) return;
    e.preventDefault();
    pick(ids[next]);
    const target = Array.from((e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[data-stream-id]')).find((el) => el.dataset.streamId === ids[next]);
    target?.focus();
  }

  const dirs: { key: DirFilter; label: () => string }[] = [
    { key: 'all', label: () => t('devtools.streams.dir_all') },
    { key: 'out', label: () => t('devtools.streams.dir_out') },
    { key: 'in', label: () => t('devtools.streams.dir_in') },
  ];

  return (
    <div data-streams-view style={{ display: 'flex', height: '100%', 'min-height': '0' }}>
      <Show
        when={!problem()}
        fallback={
          <EmptyState
            attr="data-streams-problem"
            icon="network"
            title={problem()!.reload ? t('devtools.streams.reload_title') : t('devtools.streams.error_title')}
            hint={problem()!.reload ? t('devtools.streams.reload_hint') : problem()!.text}
            action={problem()!.reload ? { label: t('devtools.streams.reload'), onClick: () => void browserStore.reload(props.tabId) } : undefined}
          />
        }
      >
        <Show
          when={streams().length > 0}
          fallback={
            <EmptyState
              attr="data-streams-empty"
              icon="network"
              title={loaded() ? t('devtools.streams.empty_title') : t('common.loading')}
              hint={loaded() ? t('devtools.streams.empty_hint') : undefined}
            />
          }
        >
          <div
            role="listbox"
            aria-label={t('devtools.streams.list_label')}
            data-streams-list
            onKeyDown={onListKeyDown}
            style={{ width: '38%', 'min-width': '170px', 'max-width': '320px', overflow: 'auto', 'border-right': '1px solid var(--border-subtle)', 'flex-shrink': '0' }}
          >
            <For each={streams()}>
              {(s) => (
                <div
                  role="option"
                  tabindex={selected() === s.id ? 0 : -1}
                  aria-selected={selected() === s.id}
                  data-stream-id={s.id}
                  data-stream-state={s.state}
                  title={s.url}
                  onClick={() => pick(s.id)}
                  style={{
                    padding: '5px 8px',
                    cursor: 'pointer',
                    'font-size': '10.5px',
                    background: selected() === s.id ? 'var(--accent-bg)' : 'transparent',
                    'border-bottom': '1px solid var(--border-subtle)',
                    outline: 'none',
                  }}
                >
                  <div style={{ display: 'flex', gap: '6px', 'align-items': 'center', 'min-width': '0' }}>
                    <span data-stream-kind style={{ 'font-weight': '700', color: 'var(--horizon)', 'flex-shrink': '0' }}>{kindLabel(s.kind)}</span>
                    <span style={{ overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap', color: 'var(--text-primary)', flex: '1' }}>{streamLabel(s.url)}</span>
                    <span style={{ color: STATE_COLOR[s.state], 'flex-shrink': '0' }}>{t(`devtools.streams.state_${s.state}`)}</span>
                  </div>
                  <div style={{ ...MUTED_NOTE, 'margin-top': '2px' }}>
                    {`↑ ${s.sent}  ↓ ${s.received}  ·  ${formatBytes(s.bytes)}`}
                  </div>
                </div>
              )}
            </For>
          </div>

          <div style={{ flex: '1', 'min-width': '0', display: 'flex', 'flex-direction': 'column' }}>
            <div style={{ display: 'flex', gap: '6px', 'align-items': 'center', padding: '4px 8px', 'border-bottom': '1px solid var(--border-subtle)', 'flex-shrink': '0' }}>
              <input
                type="search"
                data-streams-filter
                aria-label={t('devtools.streams.filter')}
                placeholder={t('devtools.streams.filter')}
                value={filter().text}
                onInput={(e) => setFilter({ ...filter(), text: e.currentTarget.value })}
                style={{ ...TEXT_INPUT, flex: '1' }}
              />
              <div role="group" aria-label={t('devtools.streams.direction')} style={{ display: 'flex', gap: '4px' }}>
                <For each={dirs}>
                  {(d) => (
                    <button type="button" data-streams-dir={d.key} aria-pressed={filter().dir === d.key} onClick={() => setFilter({ ...filter(), dir: d.key })} style={chipStyle(filter().dir === d.key)}>
                      {d.label()}
                    </button>
                  )}
                </For>
              </div>
            </div>
            <Show when={current()?.dropped}>
              <div role="note" style={{ ...MUTED_NOTE, padding: '3px 8px' }}>{t('devtools.streams.dropped', { n: String(current()!.dropped) })}</div>
            </Show>
            <div ref={scroller} onScroll={onScroll} data-streams-messages role="log" aria-label={t('devtools.streams.messages_label')} style={{ flex: '1', 'min-height': '0', overflow: 'auto' }}>
              <Show
                when={messages().length > 0}
                fallback={<div style={{ ...MUTED_NOTE, padding: '10px' }}>{t(filter().text || filter().dir !== 'all' ? 'devtools.streams.no_match' : 'devtools.streams.no_messages')}</div>}
              >
                <For each={messages()}>{(m) => <MessageRow m={m} />}</For>
              </Show>
            </div>
          </div>
        </Show>
      </Show>
    </div>
  );
};

const MessageRow: Component<{ m: StreamMessage }> = (props) => {
  const m = () => props.m;
  const arrow = () => (m().dir === 'out' ? '↑' : m().dir === 'in' ? '↓' : '•');
  const arrowLabel = () => t(m().dir === 'out' ? 'devtools.streams.sent' : m().dir === 'in' ? 'devtools.streams.received' : 'devtools.streams.event');
  const pretty = createMemo(() => prettyJson(m().data));
  const summary = () => {
    const x = m();
    if (x.type === 'binary') return `${t('devtools.streams.binary')} ${formatBytes(x.size)}`;
    if (x.dir === 'meta') return [x.type, x.code, x.reason, x.note].filter((p) => p !== undefined && p !== '').join(' ');
    return (x.event ? `${x.event}: ` : '') + (x.data ?? '').replace(/\s+/g, ' ').slice(0, 160);
  };
  return (
    <div data-stream-message data-dir={m().dir} data-initiator={m().initiator} style={{ padding: '3px 8px', 'border-bottom': '1px solid var(--border-subtle)', 'font-size': '10.5px', 'font-family': 'var(--font-mono, monospace)' }}>
      <div style={{ display: 'flex', gap: '6px', 'align-items': 'baseline' }}>
        <span role="img" aria-label={arrowLabel()} title={arrowLabel()} style={{ color: m().dir === 'out' ? 'var(--accent-text)' : m().dir === 'in' ? 'var(--green)' : 'var(--text-muted)', 'flex-shrink': '0' }}>{arrow()}</span>
        <time title={formatClockMs(m().ts)} style={{ color: 'var(--text-muted)', 'flex-shrink': '0' }}>{formatClock(m().ts)}</time>
        <Show when={m().initiator === 'agent'}>
          <span data-stream-ai title={t('devtools.streams.agent_sent')} aria-label={t('devtools.streams.agent_sent')} style={{ 'font-size': '9px', 'font-weight': '700', padding: '0 4px', 'border-radius': '4px', color: 'var(--accent-text)', background: 'var(--accent-bg)', border: '1px solid var(--accent)', 'flex-shrink': '0' }}>
            AI
          </span>
        </Show>
        <Show
          when={pretty()}
          fallback={<span style={{ flex: '1', 'min-width': '0', 'overflow-wrap': 'anywhere', color: 'var(--text-secondary)' }}>{summary()}</span>}
        >
          {(json) => (
            <details data-stream-json style={{ flex: '1', 'min-width': '0' }}>
              <summary style={{ cursor: 'pointer', color: 'var(--text-secondary)', 'overflow-wrap': 'anywhere' }}>{summary()}</summary>
              <pre style={{ ...MONO_BOX, 'margin-top': '3px' }}>{json()}</pre>
            </details>
          )}
        </Show>
        <span style={{ color: 'var(--text-muted)', 'flex-shrink': '0' }}>{formatBytes(m().size)}</span>
      </div>
      <Show when={m().type === 'binary' && m().hex}>
        <div data-stream-hex style={{ color: 'var(--text-muted)', 'padding-left': '14px' }}>{hexPreview(m().hex, m().size)}</div>
      </Show>
      <Show when={m().truncated}>
        <div style={{ ...MUTED_NOTE, 'padding-left': '14px' }}>{t('devtools.streams.truncated')}</div>
      </Show>
    </div>
  );
};
