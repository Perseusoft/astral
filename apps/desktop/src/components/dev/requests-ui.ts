/** Shared inline styles of the Requests panel (#173), from the same tokens as the Tests and Local services panels. */

export const buttonStyle = {
  background: 'var(--surface-2)', border: '1px solid var(--border)', 'border-radius': 'var(--radius-md)',
  color: 'var(--text-primary)', cursor: 'pointer', 'font-family': 'inherit', 'font-size': 'var(--font-small)',
  padding: '3px 9px', 'white-space': 'nowrap',
} as const;

/** A button that shares a row: grows to fill it, and shrinks with an ellipsis instead of overflowing its column. */
export const fitButtonStyle = {
  flex: '1 1 auto', 'min-width': '0', overflow: 'hidden', 'text-overflow': 'ellipsis',
} as const;

export const primaryButtonStyle = {
  ...buttonStyle, background: 'var(--accent)', border: '1px solid var(--accent)', color: 'var(--accent-contrast, #fff)',
  'font-weight': '600',
} as const;

export const inputStyle = {
  background: 'var(--surface-2)', border: '1px solid var(--border)', 'border-radius': 'var(--radius-md)',
  color: 'var(--text-primary)', padding: '4px 8px', 'font-family': 'inherit', 'font-size': 'var(--font-small)',
  'min-width': '0', 'box-sizing': 'border-box',
} as const;

export const monoInputStyle = { ...inputStyle, 'font-family': 'var(--font-mono, monospace)' } as const;

export const chipStyle = {
  display: 'inline-flex', 'align-items': 'center', padding: '1px 7px', 'border-radius': '999px',
  border: '1px solid var(--border)', background: 'var(--surface-2)', color: 'var(--text-secondary)',
  'font-size': 'var(--font-caption)', 'white-space': 'nowrap',
} as const;

export const sectionLabelStyle = {
  'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'text-transform': 'uppercase',
  'letter-spacing': '0.04em', 'font-weight': '600',
} as const;
