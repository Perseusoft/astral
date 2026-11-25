/**
 * Segmented: a single-choice radiogroup. Track `--surface-2`, selected segment
 * `--accent` with `--on-accent` ink. Each radio's accessible name is its
 * visible label; the optional `tip` is exposed as `title` (a description, not
 * a replacement name).
 */
import { For, JSX } from 'solid-js';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  /** Longer explanation; shown as a tooltip, never used as the name. */
  tip?: string;
}

export interface SegmentedProps<T extends string> {
  options: readonly SegmentedOption<T>[];
  value: T | null;
  onChange: (next: T) => void;
  'aria-label': string;
  style?: JSX.CSSProperties;
}

export function Segmented<T extends string>(props: SegmentedProps<T>): JSX.Element {
  return (
    <div
      role="radiogroup"
      aria-label={props['aria-label']}
      style={{
        'flex-shrink': '0',
        display: 'flex',
        gap: '2px',
        padding: '2px',
        'border-radius': 'var(--radius-md, 8px)',
        background: 'var(--surface-2)',
        border: '1px solid var(--border-default)',
        ...props.style,
      }}
    >
      <For each={props.options}>
        {(option) => {
          const active = () => props.value === option.value;
          return (
            <button
              type="button"
              role="radio"
              aria-checked={active()}
              title={option.tip}
              onClick={() => props.onChange(option.value)}
              style={{
                padding: '6px 12px',
                'border-radius': 'var(--radius-sm, 6px)',
                border: 'none',
                cursor: 'pointer',
                'font-size': 'var(--font-small, 12px)',
                'font-weight': '600',
                'font-family': 'inherit',
                color: active() ? 'var(--on-accent)' : 'var(--text-secondary)',
                background: active() ? 'var(--accent)' : 'transparent',
                transition: 'background 200ms ease, color 200ms ease',
                'white-space': 'nowrap',
              }}
            >
              {option.label}
            </button>
          );
        }}
      </For>
    </div>
  );
}
