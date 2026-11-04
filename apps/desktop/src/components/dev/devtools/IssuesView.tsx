/**
 * The "Problems" tab: the tab's Error Inbox, inside the drawer.
 *
 * Same cards as the header popover (`ErrorGroupList` from `ErrorInbox.tsx`):
 * kind, message, count, the action that triggered it, request status and
 * duration, source `file:line` with the code around it, Copy / Ask AI. The
 * drawer adds "Show in Network / Console" on each card and a summary line.
 *
 * The groups come from the parent: Rust's Error Inbox while Developer mode is
 * on (source-mapped, with snippets), otherwise ones built from the drawer's
 * own capture (`localIssues`), and the tab says which.
 */

import { type Accessor, type Component, Show, createMemo, createSignal } from 'solid-js';

import { t } from '../../../i18n';
import type { ErrorGroup } from '../../../lib/commands';
import { countLabel } from '../../../lib/devtools';
import { type ErrorFilter, matchesFilter } from '../../../lib/error-inbox';
import { formatNumber } from '../../../lib/format-locale';
import { ErrorGroupList } from '../ErrorInbox';
import { ASK_BTN, EmptyState, SMALL_BTN } from './shared';

export type IssuesSource = 'inbox' | 'local';

export const IssuesView: Component<{
  groups: Accessor<readonly ErrorGroup[]>;
  source: Accessor<IssuesSource>;
  loading: boolean;
  /** What the drawer recorded, for the "no problems" state. */
  recorded: Accessor<{ requests: number; messages: number }>;
  onCopy: (list: readonly ErrorGroup[]) => void;
  onAsk: (list: readonly ErrorGroup[]) => void;
  onReveal: (g: ErrorGroup) => void;
  revealLabel: (g: ErrorGroup) => string | null;
  /** Only Rust's inbox can be cleared from here. */
  onClear?: () => void;
}> = (props) => {
  const [filter, setFilter] = createSignal<ErrorFilter>('all');
  const visible = createMemo(() => props.groups().filter((g) => matchesFilter(g, filter())));
  const occurrences = createMemo(() => props.groups().reduce((n, g) => n + Math.max(1, g.count || 1), 0));
  const none = () => visible().length === 0;

  return (
    <div data-devtools-issues={props.source()} style={{ display: 'flex', 'flex-direction': 'column', height: '100%', 'min-height': '0' }}>
      <Show when={props.groups().length > 0}>
        <div style={{ display: 'flex', 'align-items': 'center', gap: '8px', padding: '6px 10px 6px 12px', 'flex-shrink': '0', 'flex-wrap': 'wrap' }}>
          <span data-devtools-issues-count style={{ 'font-size': '12px', 'font-weight': '700', color: 'var(--text-primary)' }}>
            {countLabel('devtools.issues.count', props.groups().length)}
          </span>
          <Show when={occurrences() > props.groups().length}>
            <span style={{ 'font-size': '10.5px', color: 'var(--text-muted)' }}>{t('devtools.issues.occurrences', { n: formatNumber(occurrences()) })}</span>
          </Show>
          <span style={{ flex: '1' }} />
          <button type="button" data-devtools-issues-copy disabled={none()} title={t('errors.copy_all_tip')} onClick={() => props.onCopy(visible())} style={{ ...SMALL_BTN, opacity: none() ? '0.5' : '1' }}>
            {t('errors.copy_all')}
          </button>
          <button type="button" data-devtools-issues-ask disabled={none()} title={t('devtools.issues.ask_all_tip')} onClick={() => props.onAsk(visible())} style={{ ...ASK_BTN, opacity: none() ? '0.5' : '1' }}>
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" />
            </svg>
            {t('devtools.issues.ask_all')}
          </button>
          <Show when={props.onClear}>
            <button type="button" data-devtools-issues-clear title={t('errors.clear_tip')} onClick={() => props.onClear?.()} style={SMALL_BTN}>
              {t('errors.clear')}
            </button>
          </Show>
        </div>
      </Show>
      <Show when={props.source() === 'local' && props.groups().length > 0}>
        <div data-devtools-issues-local role="note" style={{ margin: '0 12px 6px', 'font-size': '10.5px', color: 'var(--text-muted)', 'line-height': '1.4' }}>
          {t('devtools.issues.local_note')}
        </div>
      </Show>
      <ErrorGroupList
        groups={props.groups}
        filter={filter}
        setFilter={setFilter}
        loading={props.loading}
        expandFirst
        hideFiltersWhenEmpty
        empty={
          <EmptyState
            attr="data-devtools-issues-empty"
            icon="ok"
            title={t('devtools.issues.empty_title')}
            hint={t('devtools.issues.empty_hint')}
            footnote={
              props.recorded().requests + props.recorded().messages > 0
                ? t('devtools.issues.empty_stats', {
                    what: `${countLabel('devtools.net.sum.requests', props.recorded().requests)} · ${countLabel('devtools.console.sum.messages', props.recorded().messages)}`,
                  })
                : undefined
            }
          />
        }
        onCopy={props.onCopy}
        onAsk={props.onAsk}
        onReveal={props.onReveal}
        revealLabel={props.revealLabel}
      />
    </div>
  );
};
