/**
 * Switch: the one on/off control. 40x24 track, `--control-off` when off,
 * `--accent` when on, white knob. Disabled keeps the off track colour and
 * dims the label, never a faded accent. Locked and on is the one exception: a
 * muted accent track (with the lock glyph) so it still reads as "on". Extra attributes (`data-*`, `title`,
 * `aria-label`) land on the button so existing test hooks keep working.
 */
import { Component, JSX, Show, splitProps } from 'solid-js';

export interface SwitchProps
  extends Omit<JSX.ButtonHTMLAttributes<HTMLButtonElement>, 'onChange' | 'role' | 'children'> {
  checked: boolean;
  onChange: (next: boolean) => void;
  /** Optional visible label rendered next to the track. */
  label?: JSX.Element;
  /**
   * The switch is unavailable because of something else (a mode that is off),
   * not because it is broken: shows a lock glyph on the knob and keeps the
   * `--control-off` track at full opacity instead of fading it.
   */
  locked?: boolean;
}

export const Switch: Component<SwitchProps> = (props) => {
  const [local, rest] = splitProps(props, ['checked', 'onChange', 'label', 'style', 'disabled', 'locked']);
  // The track is only ever --accent when on and enabled; disabled falls back to
  // the off colour so it cannot be mistaken for a live "on".
  const trackOn = () => local.checked && !local.disabled && !local.locked;
  const lockedOn = () => local.checked && !!local.locked;

  return (
    <span
      style={{
        display: 'inline-flex',
        'align-items': 'center',
        gap: 'var(--space-2, 8px)',
        'flex-shrink': '0',
      }}
    >
      <button
        type="button"
        {...rest}
        role="switch"
        data-locked={local.locked ? '' : undefined}
        aria-checked={local.checked}
        disabled={local.disabled}
        onClick={() => local.onChange(!local.checked)}
        style={{
          position: 'relative',
          width: '40px',
          height: '24px',
          'flex-shrink': '0',
          padding: '0',
          border: 'none',
          'border-radius': '12px',
          cursor: local.disabled ? 'not-allowed' : 'pointer',
          // On and locked reads as "on, but not yours to change": the accent at
          // reduced strength over the off colour, plus the lock on the knob.
          background: lockedOn()
            ? 'color-mix(in srgb, var(--accent) 45%, var(--control-off))'
            : trackOn() ? 'var(--accent)' : 'var(--control-off)',
          transition: 'background 200ms ease',
          opacity: local.disabled && !local.label && !local.locked ? '0.5' : '1',
          ...(local.style as JSX.CSSProperties | undefined),
        }}
      >
        <span
          aria-hidden="true"
          style={{
            position: 'absolute',
            top: '3px',
            left: local.checked ? '19px' : '3px',
            width: '18px',
            height: '18px',
            'border-radius': '50%',
            background: '#fff',
            transition: 'left 200ms ease',
            'box-shadow': '0 1px 3px rgba(0,0,0,0.3)',
            display: 'flex',
            'align-items': 'center',
            'justify-content': 'center',
          }}
        >
          <Show when={local.locked}>
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#5A5A66" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" data-switch-lock>
              <rect x="5" y="11" width="14" height="10" rx="2" />
              <path d="M8 11V7a4 4 0 0 1 8 0v4" />
            </svg>
          </Show>
        </span>
      </button>
      <Show when={local.label}>
        <span
          style={{
            'font-size': 'var(--font-ui, 13px)',
            color: 'var(--text-primary)',
            opacity: local.disabled ? '0.5' : '1',
          }}
        >
          {local.label}
        </span>
      </Show>
    </span>
  );
};
