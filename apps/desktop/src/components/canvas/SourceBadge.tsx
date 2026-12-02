import { Show } from 'solid-js';
import { t } from '../../i18n';
import { derivedAgeSeconds, type DataSource } from '@astral/uadp-core';

interface Props {
  source: DataSource;
  /**
   * The first object's `derived` block, when the panel holds a derivation.
   * Decides what the violet pill SAYS (§24.8): read on this machine, or read
   * on Astral's gateway — and if the latter, how long ago, because that copy
   * may have been made for someone else.
   */
  derived?: unknown;
  /** Icon only: the label is dropped (the tooltip still says it). */
  compact?: boolean;
}

/** "3 min", "2 h", "1 d" — the age of a gateway derivation, for the tooltip. */
function ageWord(seconds: number): string {
  if (seconds < 60) return t('source.age_now');
  if (seconds < 3600) return t('source.age_min', { n: String(Math.floor(seconds / 60)) });
  if (seconds < 86_400) return t('source.age_hour', { n: String(Math.floor(seconds / 3600)) });
  return t('source.age_day', { n: String(Math.floor(seconds / 86_400)) });
}

function derivedTitle(derived: unknown): string {
  const by = (derived as { by?: unknown } | undefined)?.by;
  if (by !== 'gateway') return t('source.derived');
  const age = derivedAgeSeconds({ derived });
  return t('source.derived_gateway', { age: ageWord(age ?? 0) });
}

/** What the badge says in full: its tooltip, and its row in the panel's overflow menu. */
export function sourceBadgeTitle(source: DataSource, derived?: unknown): string {
  return source === 'native' ? t('source.native') : source === 'derived' ? derivedTitle(derived) : t('source.adapter');
}

/**
 * Visual indicator that distinguishes native UADP services from scraping
 * adapters. Renders nothing when source is 'unknown' (internal panels such
 * as synthesis, notes, or webview panels).
 *
 * - Green pill with shield icon  → native UADP (service implements the protocol)
 * - Amber pill with plug icon    → adapter     (service accessed via YAML scraping rules)
 * - Violet pill with prism icon  → derived     (the client read this off a page; nobody
 *                                              published it — Flexibility §24.3, point 1)
 */
export function SourceBadge(props: Props) {
  return (
    <Show when={props.source !== 'unknown'}>
      <div
        style={{
          display: 'inline-flex',
          'align-items': 'center',
          gap: '4px',
          padding: props.compact ? '2px 5px' : '2px 7px',
          'border-radius': '999px',
          'font-size': '10px',
          'font-weight': '500',
          'letter-spacing': '0.02em',
          'text-transform': 'uppercase',
          'line-height': '1',
          'white-space': 'nowrap',
          'flex-shrink': '0',
          background:
            props.source === 'native'
              ? 'rgba(34, 197, 94, 0.12)'
              : props.source === 'derived'
                ? 'rgba(167, 139, 250, 0.14)'
                : 'rgba(255, 184, 77, 0.14)',
          color:
            props.source === 'native' ? '#22c55e' : props.source === 'derived' ? '#a78bfa' : '#FFB84D',
          border:
            props.source === 'native'
              ? '1px solid rgba(34, 197, 94, 0.28)'
              : props.source === 'derived'
                ? '1px solid rgba(167, 139, 250, 0.32)'
                : '1px solid rgba(255, 184, 77, 0.32)',
        }}
        title={sourceBadgeTitle(props.source, props.derived)}
        aria-label={props.compact ? sourceBadgeTitle(props.source, props.derived) : undefined}
        data-source-badge={props.source}
        data-compact={props.compact ? 'true' : undefined}
      >
        <Show when={props.source === 'native'}>
          {/* Shield with checkmark — UADP native */}
          <svg
            width="9"
            height="9"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.2"
            stroke-linecap="round"
            stroke-linejoin="round"
            style={{ 'flex-shrink': '0' }}
          >
            <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
            <path d="m9 12 2 2 4-4" />
          </svg>
          <Show when={!props.compact}>UADP</Show>
        </Show>
        <Show when={props.source === 'adapter'}>
          {/* Plug / connector icon — scraping adapter */}
          <svg
            width="9"
            height="9"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.2"
            stroke-linecap="round"
            stroke-linejoin="round"
            style={{ 'flex-shrink': '0' }}
          >
            <path d="M9 2v6M15 2v6" />
            <path d="M5 8h14v4a7 7 0 0 1-14 0V8z" />
            <path d="M12 19v3" />
          </svg>
          <Show when={!props.compact}>Adapter</Show>
        </Show>
        <Show when={props.source === 'derived'}>
          {/* Prism — light in, spectrum out: the client derived this */}
          <svg
            width="9"
            height="9"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.2"
            stroke-linecap="round"
            stroke-linejoin="round"
            style={{ 'flex-shrink': '0' }}
          >
            <path d="M12 3 3 20h18L12 3z" />
            <path d="M2 12h3M19 10h3M19 14h3" />
          </svg>
          <Show when={!props.compact}>Derived</Show>
        </Show>
      </div>
    </Show>
  );
}
