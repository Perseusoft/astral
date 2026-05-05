/**
 * Input — Astral design system primitive (Solid.js).
 * Optional label and error message. All colors via CSS custom properties.
 */
import { Component, JSX, Show, splitProps, createUniqueId } from 'solid-js';

export interface InputProps extends JSX.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
}

/**
 * Text input with optional label and inline error. Appearance adapts to
 * the active theme (dark / light) via CSS custom properties from index.css.
 */
export const Input: Component<InputProps> = (props) => {
  const [local, rest] = splitProps(props, ['label', 'error', 'style', 'id']);

  const inputId = local.id ?? createUniqueId();
  const hasError = () => !!local.error;

  const inputStyle = (): JSX.CSSProperties => ({
    display:          'block',
    width:            '100%',
    'box-sizing':     'border-box',
    padding:          '8px 12px',
    'font-family':    'inherit',
    'font-size':      'var(--font-body)',
    'line-height':    'var(--line-height-base)',
    color:            'var(--text-primary)',
    background:       'var(--input-bg-rest)',
    border:           hasError()
                        ? '1px solid var(--red)'
                        : '1px solid var(--input-border-rest)',
    'border-radius':  '8px',
    outline:          'none',
    transition:       'border-color 150ms ease-out, background 150ms ease-out, box-shadow 150ms ease-out',
  });

  // Focused / hover states are handled via event handlers because
  // Solid inline styles don't support pseudo-selectors.
  const onFocus = (e: FocusEvent) => {
    const el = e.currentTarget as HTMLInputElement;
    el.style.background    = 'var(--input-bg-focused)';
    el.style.borderColor   = hasError() ? 'var(--red)' : 'var(--input-border-focused)';
    el.style.boxShadow     = hasError()
      ? '0 0 0 3px rgba(226,75,74,0.18)'
      : '0 0 0 3px var(--accent-bg)';
  };

  const onBlur = (e: FocusEvent) => {
    const el = e.currentTarget as HTMLInputElement;
    el.style.background    = 'var(--input-bg-rest)';
    el.style.borderColor   = hasError() ? 'var(--red)' : 'var(--input-border-rest)';
    el.style.boxShadow     = 'none';
  };

  const onMouseEnter = (e: MouseEvent) => {
    const el = e.currentTarget as HTMLInputElement;
    if (document.activeElement !== el) {
      el.style.background  = 'var(--input-bg-hover)';
      el.style.borderColor = hasError() ? 'var(--red)' : 'var(--input-border-default)';
    }
  };

  const onMouseLeave = (e: MouseEvent) => {
    const el = e.currentTarget as HTMLInputElement;
    if (document.activeElement !== el) {
      el.style.background  = 'var(--input-bg-rest)';
      el.style.borderColor = hasError() ? 'var(--red)' : 'var(--input-border-rest)';
    }
  };

  return (
    <div style={{ display: 'flex', 'flex-direction': 'column', gap: '6px' }}>
      <Show when={local.label}>
        <label
          for={inputId}
          style={{
            'font-size':   'var(--font-small)',
            'font-weight': 'var(--font-weight-medium)',
            color:         'var(--text-secondary)',
          }}
        >
          {local.label}
        </label>
      </Show>

      <input
        id={inputId}
        style={{
          ...inputStyle(),
          ...(typeof local.style === 'object' ? local.style as JSX.CSSProperties : {}),
        }}
        aria-invalid={hasError()}
        aria-describedby={hasError() ? `${inputId}-error` : undefined}
        onFocus={onFocus}
        onBlur={onBlur}
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
        {...rest}
      />

      <Show when={hasError()}>
        <p
          id={`${inputId}-error`}
          style={{
            'font-size': 'var(--font-caption)',
            color:       'var(--red)',
            margin:      '0',
          }}
          role="alert"
        >
          {local.error}
        </p>
      </Show>
    </div>
  );
};
