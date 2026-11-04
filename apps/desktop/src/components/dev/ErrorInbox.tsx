/**
 * Error Inbox (GitHub #25): a browser panel's error badge, and the list it opens.
 *
 * ## The badge
 *
 * Header chrome next to the RAM chip. Hidden while the tab has no errors or
 * Developer mode is off. Red with the unseen count while there are new ones;
 * after the list has been opened it stays as a quiet outline with the total,
 * so the list can be reopened. A new error makes it pulse once.
 *
 * ## The list
 *
 * A `position: fixed` `role="dialog"`, so `store/native-occlusion.ts` hides
 * the native webviews it crosses while it is open, placed with
 * `placePopup` beside the panel when the window has room (the same rule as
 * `BrowserDevMenu`). Its height is fixed for the time it is open: expanding a
 * row scrolls inside it rather than growing a box that was placed for a
 * smaller one.
 *
 * Copy / Ask build their text in `lib/error-inbox.ts`, which drops cookie and
 * authorization headers whatever Rust already did to them.
 */

import { type Accessor, type Component, type JSX, For, Show, createEffect, createMemo, createSignal, on, onCleanup } from 'solid-js';
import { Portal } from 'solid-js/web';

import { t } from '../../i18n';
import type { ErrorGroup, ErrorKind, ErrorRequest } from '../../lib/commands';
import {
  ERROR_FILTERS,
  type ErrorFilter,
  actionLine,
  buildAskPrompt,
  buildReportForAll,
  errorSubtitle,
  errorTitle,
  filterCounts,
  formatDuration,
  isSensitiveHeader,
  kindColor,
  matchesFilter,
  prettyBody,
  relativeTime,
  snippetStartLine,
  timingBars,
} from '../../lib/error-inbox';
import { formatDateTime } from '../../lib/format-locale';
import { placePopup, toRect } from '../../lib/native-overlap';
import {
  clearErrors,
  errorCounts,
  errorList,
  errorPulse,
  errorsActive,
  errorsLoading,
  openErrorInbox,
} from '../../store/devtools-errors';
import { nativeOcclusion } from '../../store/native-occlusion';

const WIDTH = 460;
const MAX_HEIGHT = 560;

/** InputBar sends this as a turn (`components/shell/InputBar.tsx`). */
export const SUBMIT_QUERY_EVENT = 'astral:submit-query';

/** Send a prompt to the Astral chat as the user's next turn. */
export function askAstral(text: string): void {
  window.dispatchEvent(new CustomEvent(SUBMIT_QUERY_EVENT, { detail: { text } }));
}

async function copyText(text: string): Promise<void> {
  await navigator.clipboard.writeText(text);
}

/* ── Small pieces ─────────────────────────────────────────────────────────── */

const KindIcon: Component<{ kind: ErrorKind; color: string }> = (p) => (
  <svg
    width="13"
    height="13"
    viewBox="0 0 24 24"
    fill="none"
    stroke={p.color}
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    style={{ 'flex-shrink': '0' }}
  >
    {p.kind === 'http' ? (
      <>
        <rect x="3" y="4" width="18" height="7" rx="1.5" />
        <rect x="3" y="13" width="18" height="7" rx="1.5" />
        <path d="M7 7.5h.01M7 16.5h.01" />
      </>
    ) : p.kind === 'slow' ? (
      <>
        <circle cx="12" cy="13" r="8" />
        <path d="M12 9v4l2.5 2M9 2h6" />
      </>
    ) : p.kind === 'network' ? (
      <>
        <path d="M2 2l20 20" />
        <path d="M8.5 16.5a5 5 0 0 1 7 0M5 13a10 10 0 0 1 5.2-2.8M19 13a10 10 0 0 0-2.2-1.6M12 20h.01" />
      </>
    ) : p.kind === 'resource' ? (
      <>
        <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
        <path d="M14 3v5h5M10 13l4 4M14 13l-4 4" />
      </>
    ) : p.kind === 'rejection' ? (
      <>
        <path d="M9 17H7A5 5 0 0 1 7 7h2M15 7h2a5 5 0 0 1 3.5 8.6" />
        <path d="M8 12h3M2 2l20 20" />
      </>
    ) : (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v6M12 16.5h.01" />
      </>
    )}
  </svg>
);

const SMALL_BTN = {
  display: 'inline-flex',
  'align-items': 'center',
  gap: '5px',
  padding: '3px 8px',
  'border-radius': '6px',
  border: '1px solid var(--border-default)',
  background: 'transparent',
  color: 'var(--text-secondary)',
  cursor: 'pointer',
  'font-size': '10.5px',
  'font-weight': '600',
  'font-family': 'inherit',
  'white-space': 'nowrap',
} as const;

const SECTION_LABEL = {
  'font-size': '9px',
  'font-weight': '700',
  'letter-spacing': '0.08em',
  'text-transform': 'uppercase',
  color: 'var(--text-muted)',
  margin: '0 0 4px',
} as const;

const MONO_BOX = {
  margin: '0',
  padding: '6px 8px',
  'border-radius': '6px',
  background: 'var(--surface-2)',
  border: '1px solid var(--border-subtle)',
  'font-size': '10.5px',
  'line-height': '1.5',
  color: 'var(--text-secondary)',
  'white-space': 'pre-wrap',
  'word-break': 'break-word',
  'overflow-wrap': 'anywhere',
} as const;

const HeaderTable: Component<{ title: string; headers: [string, string][]; which: 'request' | 'response' }> = (p) => (
  <div>
    <div style={SECTION_LABEL}>{p.title}</div>
    <Show when={p.headers.length > 0} fallback={<div style={{ 'font-size': '10.5px', color: 'var(--text-muted)' }}>{t('errors.detail.no_headers')}</div>}>
      <table data-error-headers={p.which} class="mono" style={{ width: '100%', 'border-collapse': 'collapse', 'font-size': '10.5px', 'table-layout': 'fixed' }}>
        <tbody>
          <For each={p.headers}>
            {([name, value]) => (
              <tr style={{ 'border-top': '1px solid var(--border-subtle)' }}>
                <th scope="row" style={{ width: '38%', 'text-align': 'left', 'font-weight': '600', color: 'var(--text-secondary)', padding: '3px 6px 3px 0', 'vertical-align': 'top', 'overflow-wrap': 'anywhere' }}>
                  {name}
                </th>
                <td style={{ color: 'var(--text-primary)', padding: '3px 0', 'overflow-wrap': 'anywhere' }}>
                  {isSensitiveHeader(name) ? <em style={{ color: 'var(--text-muted)' }}>{t('errors.detail.redacted')}</em> : value}
                </td>
              </tr>
            )}
          </For>
        </tbody>
      </table>
    </Show>
  </div>
);

const RequestBlock: Component<{ request: ErrorRequest }> = (p) => {
  const r = () => p.request;
  const body = createMemo(() => (r().responseBodyPreview ? prettyBody(r().responseBodyPreview!) : null));
  const bars = createMemo(() => timingBars(r()));
  const statusColor = () => ((r().status ?? 0) >= 500 ? 'var(--red)' : (r().status ?? 0) >= 400 ? 'var(--amber)' : 'var(--text-primary)');
  return (
    <section data-error-request style={{ display: 'flex', 'flex-direction': 'column', gap: '8px' }}>
      <div>
        <div style={SECTION_LABEL}>{t('errors.detail.request')}</div>
        <div class="mono" style={{ display: 'flex', gap: '6px', 'align-items': 'baseline', 'flex-wrap': 'wrap', 'font-size': '11px' }}>
          <span style={{ 'font-weight': '700', color: 'var(--text-primary)' }}>{r().method.toUpperCase()}</span>
          <span data-error-request-url style={{ color: 'var(--text-secondary)', 'overflow-wrap': 'anywhere', flex: '1 1 200px', 'min-width': '0' }}>{r().url}</span>
        </div>
        <div style={{ display: 'flex', gap: '14px', 'margin-top': '4px', 'font-size': '10.5px', color: 'var(--text-muted)' }}>
          <Show when={r().status != null}>
            <span>
              {t('errors.detail.status')}{' '}
              <strong data-error-request-status class="mono" style={{ color: statusColor() }}>{r().status}</strong>
            </span>
          </Show>
          <Show when={r().durationMs != null}>
            <span>
              {t('errors.detail.duration')}{' '}
              <strong data-error-request-duration class="mono" style={{ color: 'var(--text-primary)' }}>{formatDuration(r().durationMs!)}</strong>
            </span>
          </Show>
        </div>
      </div>
      <Show when={bars().length > 0}>
        <div data-error-server-timing>
          <div style={SECTION_LABEL}>Server-Timing</div>
          <For each={bars()}>
            {(b) => (
              <div title={b.desc ?? b.name} style={{ display: 'grid', 'grid-template-columns': '84px 1fr 56px', gap: '6px', 'align-items': 'center', 'font-size': '10.5px', padding: '1px 0' }}>
                <span class="mono" style={{ color: 'var(--text-secondary)', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>{b.name}</span>
                <span style={{ height: '6px', 'border-radius': '3px', background: 'var(--surface-2)', overflow: 'hidden' }}>
                  <span style={{ display: 'block', height: '100%', width: `${b.pct}%`, background: 'var(--amber)', 'border-radius': '3px' }} />
                </span>
                <span class="mono" style={{ color: 'var(--text-primary)', 'text-align': 'right' }}>{formatDuration(b.dur)}</span>
              </div>
            )}
          </For>
        </div>
      </Show>
      <HeaderTable which="request" title={t('errors.detail.request_headers')} headers={r().requestHeaders ?? []} />
      <HeaderTable which="response" title={t('errors.detail.response_headers')} headers={r().responseHeaders ?? []} />
      <Show when={body()}>
        {(b) => (
          <div>
            <div style={SECTION_LABEL}>{t('errors.detail.response_body')}{b().json ? ' · JSON' : ''}</div>
            <pre data-error-response-body class="mono" tabindex="0" style={{ ...MONO_BOX, 'max-height': '180px', overflow: 'auto' }}>
              {b().text}
            </pre>
          </div>
        )}
      </Show>
    </section>
  );
};

const SourceBlock: Component<{ group: ErrorGroup }> = (p) => {
  const src = () => p.group.source!;
  return (
    <section data-error-source>
      <div style={SECTION_LABEL}>{t('errors.detail.source')}</div>
      <Show
        when={src().resolved}
        fallback={
          <div data-error-source-raw class="mono" style={{ 'font-size': '10.5px', color: 'var(--text-secondary)', 'overflow-wrap': 'anywhere' }}>
            {src().url}:{src().line}:{src().col}
          </div>
        }
      >
        {(res) => (
          <>
            <div data-error-source-resolved class="mono" style={{ 'font-size': '11px', color: 'var(--text-primary)', 'font-weight': '600', 'overflow-wrap': 'anywhere' }}>
              {res().file}:{res().line}:{res().col}
            </div>
            <Show when={res().snippet?.length}>
              <div data-error-snippet class="mono" style={{ ...MONO_BOX, 'white-space': 'pre', 'overflow-x': 'auto', padding: '4px 0', 'margin-top': '4px' }}>
                <For each={res().snippet!}>
                  {(line, i) => {
                    const n = () => snippetStartLine(res()) + i();
                    const hit = () => n() === res().line;
                    return (
                      <div
                        data-snippet-line={n()}
                        data-hit={hit() ? 'true' : undefined}
                        style={{
                          display: 'flex',
                          padding: '0 8px',
                          background: hit() ? 'color-mix(in srgb, var(--red) 16%, transparent)' : 'transparent',
                          'border-left': `2px solid ${hit() ? 'var(--red)' : 'transparent'}`,
                          color: hit() ? 'var(--text-primary)' : 'var(--text-secondary)',
                        }}
                      >
                        <span aria-hidden="true" style={{ width: '34px', 'flex-shrink': '0', color: 'var(--text-muted)', 'user-select': 'none' }}>{n()}</span>
                        <span>{line}</span>
                      </div>
                    );
                  }}
                </For>
              </div>
            </Show>
            <div class="mono" style={{ 'margin-top': '3px', 'font-size': '10px', color: 'var(--text-muted)', 'overflow-wrap': 'anywhere' }}>
              {t('errors.detail.compiled')}: {src().url}:{src().line}:{src().col}
            </div>
          </>
        )}
      </Show>
    </section>
  );
};

/* ── One group ────────────────────────────────────────────────────────────── */

function sourceTitle(group: ErrorGroup): string {
  const s = group.source!;
  return s.resolved ? `${s.resolved.file}:${s.resolved.line}:${s.resolved.col}` : `${s.url}:${s.line}:${s.col}`;
}

/** `index.tsx:42`: the source-mapped file's last segment when there is one. */
function shortSource(group: ErrorGroup): string | null {
  const s = group.source;
  if (!s) return null;
  const file = s.resolved ? s.resolved.file : s.url;
  const line = s.resolved ? s.resolved.line : s.line;
  const name = file.split(/[\\/]/).filter(Boolean).pop() ?? file;
  return `${name.split('?')[0]}:${line}`;
}

export const GroupRow: Component<{
  group: ErrorGroup;
  expanded: boolean;
  now: number;
  onToggle: () => void;
  onCopy: (g: ErrorGroup) => void;
  onAsk: (g: ErrorGroup) => void;
  /** "Show in Network / Console": jump to the row this card came from. */
  onReveal?: (g: ErrorGroup) => void;
  revealLabel?: string | null;
}> = (p) => {
  const g = () => p.group;
  const color = () => kindColor(g());
  const isRequest = () => !!g().request && ['http', 'slow', 'network'].includes(g().kind);
  const detailsId = () => `error-details-${g().id}`;
  const src = () => shortSource(g());
  const duration = () => (g().request?.durationMs != null ? formatDuration(g().request!.durationMs!) : null);
  return (
    <li data-error-group={g().id} data-kind={g().kind} style={{ 'border-top': '1px solid var(--border-subtle)', 'list-style': 'none' }}>
      <button
        type="button"
        data-error-toggle
        aria-expanded={p.expanded ? 'true' : 'false'}
        aria-controls={detailsId()}
        onClick={() => p.onToggle()}
        style={{
          display: 'flex',
          gap: '8px',
          width: '100%',
          padding: '8px 10px',
          background: p.expanded ? 'var(--surface-1)' : 'transparent',
          border: 'none',
          color: 'inherit',
          'font-family': 'inherit',
          'text-align': 'left',
          cursor: 'pointer',
          'align-items': 'flex-start',
        }}
      >
        <span title={t(`errors.kind.${g().kind}`)} style={{ 'margin-top': '1px' }}>
          <KindIcon kind={g().kind} color={color()} />
        </span>
        <span style={{ flex: '1', 'min-width': '0', display: 'flex', 'flex-direction': 'column', gap: '2px' }}>
          <span
            data-error-title
            class={isRequest() ? 'mono' : undefined}
            style={{
              'font-size': '11.5px',
              'font-weight': '600',
              color: 'var(--text-primary)',
              overflow: 'hidden',
              'text-overflow': 'ellipsis',
              'white-space': p.expanded ? 'normal' : 'nowrap',
              'overflow-wrap': 'anywhere',
            }}
          >
            {errorTitle(g())}
          </span>
          <Show when={errorSubtitle(g())}>
            {(sub) => (
              <span data-error-subtitle style={{ 'font-size': '10.5px', color: 'var(--text-secondary)', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>{sub()}</span>
            )}
          </Show>
          <Show when={g().action}>
            {(a) => (
              <span data-error-action style={{ 'font-size': '10.5px', color: 'var(--text-muted)', display: 'inline-flex', gap: '4px', 'align-items': 'center' }}>
                <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M9 9l5 12 1.8-5.2L21 14z" />
                  <path d="M4 4l3 3M4 11h3M11 4v3" />
                </svg>
                {actionLine(a())}
              </span>
            )}
          </Show>
          <Show when={duration() || src()}>
            <span data-error-facts style={{ display: 'flex', gap: '8px', 'flex-wrap': 'wrap', 'font-size': '10px', color: 'var(--text-muted)' }}>
              <Show when={duration()}>
                <span class="mono" data-error-facts-duration style={{ color: g().kind === 'slow' ? 'var(--amber)' : 'var(--text-secondary)' }}>
                  {duration()}
                </span>
              </Show>
              <Show when={src()}>
                <span class="mono" data-error-facts-source title={sourceTitle(g())} style={{ color: 'var(--text-secondary)', 'text-decoration': 'underline dotted', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap', 'max-width': '240px' }}>
                  {src()}
                </span>
              </Show>
            </span>
          </Show>
        </span>
        <span style={{ display: 'flex', 'flex-direction': 'column', 'align-items': 'flex-end', gap: '2px', 'flex-shrink': '0' }}>
          <Show when={g().count > 1}>
            <span
              data-error-count
              aria-label={t('errors.count_tip', { n: String(g().count) })}
              class="mono"
              style={{ 'font-size': '10px', 'font-weight': '700', color: color(), padding: '0 5px', 'border-radius': '999px', border: `1px solid ${color()}` }}
            >
              ×{g().count}
            </span>
          </Show>
          <span data-error-time title={formatDateTime(g().lastTs)} style={{ 'font-size': '10px', color: 'var(--text-muted)', 'white-space': 'nowrap' }}>
            {relativeTime(g().lastTs, p.now)}
          </span>
        </span>
      </button>

      <Show when={p.expanded}>
        <div
          id={detailsId()}
          data-error-details
          style={{ padding: '4px 10px 10px 31px', display: 'flex', 'flex-direction': 'column', gap: '10px', background: 'var(--surface-1)' }}
        >
          {/* The full message, when the row could not show all of it. */}
          <Show when={g().message.includes('\n') || g().message.length > 100}>
            <pre data-error-message class="mono" style={{ ...MONO_BOX, 'max-height': '120px', overflow: 'auto' }}>{g().message}</pre>
          </Show>
          <div style={{ 'font-size': '10.5px', color: 'var(--text-muted)', 'overflow-wrap': 'anywhere' }}>
            {t('errors.detail.page')}: <span class="mono" style={{ color: 'var(--text-secondary)' }}>{g().pageUrl}</span>
            {' · '}
            {t('errors.detail.first_seen', { time: formatDateTime(g().firstTs) })}
          </div>
          <Show when={g().source}>
            <SourceBlock group={g()} />
          </Show>
          <Show when={g().stack?.trim()}>
            <details data-error-stack>
              <summary style={{ ...SECTION_LABEL, cursor: 'pointer', margin: '0' }}>{t('errors.detail.stack')}</summary>
              <pre class="mono" tabindex="0" style={{ ...MONO_BOX, 'margin-top': '4px', 'max-height': '200px', overflow: 'auto' }}>{g().stack}</pre>
            </details>
          </Show>
          <Show when={g().request}>{(r) => <RequestBlock request={r()} />}</Show>
          <div style={{ display: 'flex', gap: '6px', 'flex-wrap': 'wrap' }}>
            <button type="button" data-error-copy style={SMALL_BTN} onClick={() => p.onCopy(g())}>
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <rect x="9" y="9" width="12" height="12" rx="2" />
                <path d="M5 15V5a2 2 0 0 1 2-2h10" />
              </svg>
              {t('errors.copy')}
            </button>
            <button
              type="button"
              data-error-ask
              style={{ ...SMALL_BTN, border: '1px solid var(--accent)', color: 'var(--accent-text)', background: 'var(--accent-bg)' }}
              onClick={() => p.onAsk(g())}
            >
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" />
              </svg>
              {t('errors.ask')}
            </button>
            <Show when={p.onReveal && p.revealLabel}>
              <button type="button" data-error-reveal style={SMALL_BTN} onClick={() => p.onReveal?.(g())}>
                {p.revealLabel}
              </button>
            </Show>
          </div>
        </div>
      </Show>
    </li>
  );
};

/* ── Filter chips + cards (the popover and the DevTools drawer) ─────────── */

/**
 * The inbox's body: filter chips, then one card per group, newest first.
 * Shared by the header popover and the drawer's "Problems" tab, which owns
 * the filter (so its "copy all" sees what is shown) and passes the empty state.
 */
export const ErrorGroupList: Component<{
  groups: Accessor<readonly ErrorGroup[]>;
  filter: Accessor<ErrorFilter>;
  setFilter: (f: ErrorFilter) => void;
  loading?: boolean;
  /** Shown when there are no groups at all. */
  empty: JSX.Element;
  onCopy: (list: readonly ErrorGroup[]) => void;
  onAsk: (list: readonly ErrorGroup[]) => void;
  onReveal?: (g: ErrorGroup) => void;
  revealLabel?: (g: ErrorGroup) => string | null;
  /** Open the newest card on first show. */
  expandFirst?: boolean;
  /** No filter chips while there is nothing to filter. */
  hideFiltersWhenEmpty?: boolean;
}> = (props) => {
  const [expanded, setExpanded] = createSignal<ReadonlySet<string>>(new Set());
  const [now, setNow] = createSignal(Date.now());
  const clock = setInterval(() => setNow(Date.now()), 15_000);
  onCleanup(() => clearInterval(clock));

  const counts = createMemo(() => filterCounts(props.groups()));
  const visible = createMemo(() => props.groups().filter((g) => matchesFilter(g, props.filter())));

  // With `expandFirst`, the newest card is open until the user opens or
  // closes one: the list may still be swapping its source (the drawer's own
  // capture, then Rust's inbox) when it first shows.
  const [touched, setTouched] = createSignal(false);
  const open = (): ReadonlySet<string> => {
    if (touched() || !props.expandFirst) return expanded();
    const first = visible()[0];
    return first ? new Set([first.id]) : expanded();
  };

  function toggle(id: string) {
    const next = new Set(open());
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setTouched(true);
    setExpanded(next);
  }

  return (
    <>
      <Show when={!props.hideFiltersWhenEmpty || props.groups().length > 0}>
      <div role="group" aria-label={t('errors.filter_label')} style={{ display: 'flex', gap: '4px', padding: '0 10px 8px 12px', 'flex-wrap': 'wrap', 'flex-shrink': '0' }}>
        <For each={ERROR_FILTERS}>
          {(f) => {
            const active = () => props.filter() === f;
            return (
              <button
                type="button"
                data-error-filter={f}
                aria-pressed={active() ? 'true' : 'false'}
                onClick={() => props.setFilter(f)}
                style={{
                  display: 'inline-flex',
                  gap: '5px',
                  'align-items': 'center',
                  padding: '2px 8px',
                  'border-radius': '999px',
                  border: `1px solid ${active() ? 'var(--accent)' : 'var(--border-default)'}`,
                  background: active() ? 'var(--accent-bg)' : 'transparent',
                  color: active() ? 'var(--accent-text)' : 'var(--text-secondary)',
                  'font-size': '10.5px',
                  'font-weight': '600',
                  'font-family': 'inherit',
                  cursor: 'pointer',
                }}
              >
                {t(`errors.filter.${f}`)}
                <span data-error-filter-count class="mono" style={{ 'font-size': '9.5px', opacity: '0.8' }}>{counts()[f]}</span>
              </button>
            );
          }}
        </For>
      </div>
      </Show>

      <div data-error-list-scroll style={{ flex: '1', 'min-height': '0', 'overflow-y': 'auto' }}>
        <Show
          when={!props.loading || props.groups().length > 0}
          fallback={<div style={{ padding: '16px 12px', 'font-size': '11px', color: 'var(--text-muted)' }}>{t('common.loading')}</div>}
        >
          <Show
            when={visible().length > 0}
            fallback={
              props.groups().length === 0 ? (
                props.empty
              ) : (
                <div data-error-empty style={{ padding: '18px 12px', 'font-size': '11px', color: 'var(--text-muted)', 'text-align': 'center' }}>
                  {t('errors.empty_filter')}
                </div>
              )
            }
          >
            <ul data-error-list style={{ margin: '0', padding: '0' }}>
              <For each={visible()}>
                {(g) => (
                  <GroupRow
                    group={g}
                    now={now()}
                    expanded={open().has(g.id)}
                    onToggle={() => toggle(g.id)}
                    onCopy={(x) => props.onCopy([x])}
                    onAsk={(x) => props.onAsk([x])}
                    onReveal={props.onReveal}
                    revealLabel={props.revealLabel?.(g) ?? null}
                  />
                )}
              </For>
            </ul>
          </Show>
        </Show>
      </div>
    </>
  );
};

/* ── The list ─────────────────────────────────────────────────────────────── */

export const ErrorInboxPopover: Component<{
  tabId: string;
  anchor: () => HTMLElement | undefined;
  onClose: (returnFocus: boolean) => void;
}> = (props) => {
  const [filter, setFilter] = createSignal<ErrorFilter>('all');
  const [note, setNote] = createSignal<{ text: string; tone: 'ok' | 'error' } | null>(null);
  const [placed, setPlaced] = createSignal<{ left: number; top: number } | null>(null);
  let boxRef: HTMLDivElement | undefined;
  let noteTimer: ReturnType<typeof setTimeout> | undefined;

  const closeInbox = openErrorInbox(props.tabId);
  onCleanup(closeInbox);
  onCleanup(() => {
    if (noteTimer) clearTimeout(noteTimer);
  });

  const height = () => Math.min(MAX_HEIGHT, Math.max(240, Math.round((typeof window !== 'undefined' ? window.innerHeight : 800) * 0.7)));
  const groups = () => errorList(props.tabId)?.groups ?? [];
  const visible = createMemo(() => groups().filter((g) => matchesFilter(g, filter())));

  function place() {
    const anchor = props.anchor();
    if (!boxRef || !anchor) return;
    const frame = anchor.closest<HTMLElement>('.astral-floating-panel');
    const p = placePopup({
      anchor: toRect(anchor.getBoundingClientRect()),
      size: { width: WIDTH, height: height() },
      viewport: { width: window.innerWidth, height: window.innerHeight },
      obstacles: nativeOcclusion.surfaceRects(),
      frame: frame ? toRect(frame.getBoundingClientRect()) : undefined,
    });
    setPlaced({ left: p.left, top: p.top });
  }

  const fallbackPos = () => {
    const r = props.anchor()?.getBoundingClientRect();
    if (!r) return { left: 8, top: 8 };
    return { left: Math.max(8, Math.min(r.right - WIDTH, window.innerWidth - WIDTH - 8)), top: r.bottom + 6 };
  };

  function flash(text: string, tone: 'ok' | 'error') {
    setNote({ text, tone });
    if (noteTimer) clearTimeout(noteTimer);
    noteTimer = setTimeout(() => setNote(null), 2_400);
  }

  async function copy(list: readonly ErrorGroup[]) {
    if (list.length === 0) return;
    try {
      await copyText(buildReportForAll(list));
      flash(t(list.length === 1 ? 'errors.copied' : 'errors.copied_many', { n: String(list.length) }), 'ok');
    } catch (error) {
      flash(t('errors.copy_failed', { error: String(error) }), 'error');
    }
  }

  function ask(list: readonly ErrorGroup[]) {
    if (list.length === 0) return;
    askAstral(buildAskPrompt(list));
    props.onClose(false);
  }

  const onDocPointerDown = (e: PointerEvent) => {
    const target = e.target as HTMLElement | null;
    if (!target) return;
    if (target.closest('[data-error-inbox]') || props.anchor()?.contains(target)) return;
    props.onClose(false);
  };
  document.addEventListener('pointerdown', onDocPointerDown);
  onCleanup(() => document.removeEventListener('pointerdown', onDocPointerDown));

  const onResize = () => place();
  window.addEventListener('resize', onResize);
  onCleanup(() => window.removeEventListener('resize', onResize));

  return (
    <Portal>
      <div
        ref={(el) => {
          boxRef = el;
          requestAnimationFrame(() => {
            place();
            el.querySelector<HTMLElement>('[data-error-filter][aria-pressed="true"]')?.focus();
          });
        }}
        data-error-inbox={props.tabId}
        data-native-placing={placed() ? undefined : ''}
        role="dialog"
        aria-label={t('errors.title')}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            props.onClose(true);
          }
        }}
        style={{
          position: 'fixed',
          left: `${(placed() ?? fallbackPos()).left}px`,
          top: `${(placed() ?? fallbackPos()).top}px`,
          visibility: placed() ? 'visible' : 'hidden',
          width: `${WIDTH}px`,
          height: `${height()}px`,
          display: 'flex',
          'flex-direction': 'column',
          background: 'var(--panel-bg)',
          'backdrop-filter': 'var(--panel-blur)',
          border: '1px solid var(--border-default)',
          'border-radius': '10px',
          'box-shadow': '0 12px 40px rgba(0,0,0,0.45)',
          'z-index': '10000',
          animation: 'popover-up 140ms cubic-bezier(0.22, 1, 0.36, 1)',
          'box-sizing': 'border-box',
          overflow: 'hidden',
          color: 'var(--text-primary)',
        }}
      >
        {/* Header */}
        <div style={{ display: 'flex', 'align-items': 'center', gap: '6px', padding: '10px 10px 6px 12px' }}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--red)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="9" />
            <path d="M12 7v6M12 16.5h.01" />
          </svg>
          <span style={{ 'font-size': '12.5px', 'font-weight': '700', flex: '1' }}>{t('errors.title')}</span>
          <button
            type="button"
            data-error-copy-all
            disabled={visible().length === 0}
            onClick={() => void copy(visible())}
            title={t('errors.copy_all_tip')}
            style={{ ...SMALL_BTN, opacity: visible().length === 0 ? '0.5' : '1', cursor: visible().length === 0 ? 'not-allowed' : 'pointer' }}
          >
            {t('errors.copy_all')}
          </button>
          <button
            type="button"
            data-error-clear
            disabled={groups().length === 0}
            onClick={() => void clearErrors(props.tabId)}
            title={t('errors.clear_tip')}
            style={{ ...SMALL_BTN, opacity: groups().length === 0 ? '0.5' : '1', cursor: groups().length === 0 ? 'not-allowed' : 'pointer' }}
          >
            {t('errors.clear')}
          </button>
          <button
            type="button"
            data-error-close
            aria-label={t('common.close')}
            title={t('common.close')}
            onClick={() => props.onClose(true)}
            style={{ ...SMALL_BTN, border: 'none', padding: '3px 5px' }}
          >
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>

        <ErrorGroupList
          groups={groups}
          filter={filter}
          setFilter={setFilter}
          loading={errorsLoading(props.tabId)}
          empty={
            <div data-error-empty style={{ padding: '18px 12px', 'font-size': '11px', color: 'var(--text-muted)', 'text-align': 'center' }}>
              {t('errors.empty')}
            </div>
          }
          onCopy={(list) => void copy(list)}
          onAsk={ask}
        />

        <div
          role="status"
          data-error-note={note()?.tone}
          style={{
            padding: note() ? '6px 12px' : '0',
            'border-top': note() ? '1px solid var(--border-subtle)' : 'none',
            'font-size': '10.5px',
            color: note()?.tone === 'error' ? 'var(--red)' : 'var(--green)',
          }}
        >
          {note()?.text ?? ''}
        </div>
      </div>
    </Portal>
  );
};

/* ── The badge ────────────────────────────────────────────────────────────── */

export const ErrorBadge: Component<{ tabId: string | null }> = (props) => {
  const [open, setOpen] = createSignal(false);
  let buttonRef: HTMLButtonElement | undefined;

  const c = () => errorCounts(props.tabId);
  const shown = () => !!props.tabId && errorsActive() && (c().total > 0 || open());
  const hot = () => c().unseen > 0;
  const label = () =>
    hot()
      ? t('errors.badge_tip', { unseen: String(c().unseen), total: String(c().total) })
      : t('errors.badge_tip_seen', { total: String(c().total) });
  const text = () => {
    const n = hot() ? c().unseen : c().total;
    return n > 99 ? '99+' : String(n);
  };

  // A brief pulse on every new error. Web Animations, so a second error
  // during the first pulse restarts it; skipped for reduced motion.
  createEffect(
    on(
      () => errorPulse(props.tabId),
      (at) => {
        if (!at || !buttonRef || typeof buttonRef.animate !== 'function') return;
        if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
        buttonRef.animate(
          [
            { transform: 'scale(1)', boxShadow: '0 0 0 0 rgba(226,75,74,0.55)' },
            { transform: 'scale(1.18)', boxShadow: '0 0 0 5px rgba(226,75,74,0.25)' },
            { transform: 'scale(1)', boxShadow: '0 0 0 8px rgba(226,75,74,0)' },
          ],
          { duration: 700, easing: 'ease-out' },
        );
      },
      { defer: true },
    ),
  );

  // Dev mode turned off, or the panel lost its tab, while open.
  createEffect(() => {
    if (open() && (!props.tabId || !errorsActive())) setOpen(false);
  });

  function close(returnFocus: boolean) {
    setOpen(false);
    if (returnFocus) buttonRef?.focus();
  }

  return (
    <Show when={shown()}>
      <button
        ref={buttonRef}
        type="button"
        data-error-badge={props.tabId!}
        data-unseen={String(c().unseen)}
        data-total={String(c().total)}
        data-pulsing={errorPulse(props.tabId) ? 'true' : undefined}
        title={label()}
        aria-label={label()}
        aria-haspopup="dialog"
        aria-expanded={open() ? 'true' : 'false'}
        onMouseDown={(e: MouseEvent) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(!open());
        }}
        style={{
          display: 'inline-flex',
          'align-items': 'center',
          gap: '3px',
          height: '18px',
          'min-width': '18px',
          padding: '0 6px',
          'margin-right': '2px',
          'border-radius': '999px',
          border: `1px solid ${hot() ? 'var(--red)' : 'var(--border-default)'}`,
          background: hot() ? 'var(--red)' : 'transparent',
          color: hot() ? '#fff' : 'var(--text-muted)',
          'font-size': '10px',
          'font-weight': '700',
          'font-family': 'inherit',
          cursor: 'pointer',
          'white-space': 'nowrap',
          'flex-shrink': '0',
          'justify-content': 'center',
        }}
      >
        <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M12 6v8M12 18.5h.01" />
        </svg>
        <span class="mono" data-error-badge-count>{text()}</span>
      </button>
      <Show when={open() && props.tabId}>
        {(tabId) => <ErrorInboxPopover tabId={tabId()} anchor={() => buttonRef} onClose={close} />}
      </Show>
    </Show>
  );
};

export default ErrorBadge;
