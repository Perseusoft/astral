/**
 * Select: compact native select styled with tokens. Native on purpose, so the
 * platform popup, keyboard and screen-reader behaviour come for free
 * (`color-scheme` in index.css keeps the popup on the right theme).
 */
import { Component, JSX, splitProps } from 'solid-js';

export type SelectProps = JSX.SelectHTMLAttributes<HTMLSelectElement>;

export const Select: Component<SelectProps> = (props) => {
  const [local, rest] = splitProps(props, ['style', 'children']);
  return (
    <select
      {...rest}
      style={{
        height: '32px',
        padding: '0 var(--space-3, 12px)',
        'font-family': 'var(--font-sans, system-ui, sans-serif)',
        'font-size': 'var(--font-ui, 13px)',
        'font-weight': '500',
        color: 'var(--text-primary)',
        background: 'var(--surface-2)',
        border: '1px solid var(--border-default)',
        'border-radius': 'var(--radius-md, 8px)',
        cursor: 'pointer',
        outline: 'none',
        ...(local.style as JSX.CSSProperties | undefined),
      }}
    >
      {local.children}
    </select>
  );
};
