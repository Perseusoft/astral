/** A compact icon button of the Requests panel (#212): the label is the accessible name and the tooltip. Styled by `RQ_CSS`. */

import type { Component, JSX } from 'solid-js';

export const IconButton: Component<{
  label: string;
  title?: string;
  onClick: (e: MouseEvent) => void;
  disabled?: boolean;
  danger?: boolean;
  attrs?: Record<string, string>;
  children: JSX.Element;
}> = (props) => (
  <button
    type="button"
    class="rq-ib"
    aria-label={props.label}
    title={props.title ?? props.label}
    disabled={props.disabled}
    data-danger={props.danger ? '' : undefined}
    onClick={(e) => props.onClick(e)}
    {...props.attrs}
  >
    {props.children}
  </button>
);

/** Icon buttons and drop markers, scoped to the panel. Same look as the Local services panel. */
export const RQ_CSS = `
[data-requests-panel] .rq-ib { display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; padding: 0; flex-shrink: 0;
  border: 1px solid transparent; border-radius: var(--radius-md); background: transparent; color: var(--text-secondary); cursor: pointer; }
[data-requests-panel] .rq-ib:hover:not(:disabled) { background: var(--surface-2); border-color: var(--border); color: var(--text-primary); }
[data-requests-panel] .rq-ib:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
[data-requests-panel] .rq-ib:disabled { opacity: 0.4; cursor: default; }
[data-requests-panel] .rq-ib[data-danger]:hover:not(:disabled) { color: var(--danger); border-color: var(--danger); background: color-mix(in srgb, var(--danger) 14%, transparent); }
[data-requests-panel] .rq-act { opacity: 0; }
[data-requests-panel] .rq-act[data-open] { opacity: 1; }
[data-requests-panel] .rq-hov:hover .rq-act, [data-requests-panel] .rq-hov:focus-within .rq-act { opacity: 1; }
[data-requests-panel] .rq-hov:hover { background: var(--surface-2); }
[data-requests-folder-actions-menu] .rq-mi { display: flex; align-items: center; gap: 8px; width: 100%; padding: 5px 8px; border: none; border-radius: var(--radius-md); background: transparent;
  color: var(--text-primary); cursor: pointer; font-family: inherit; font-size: var(--font-small); text-align: left; min-width: 0; }
[data-requests-folder-actions-menu] .rq-mi:hover:not(:disabled), [data-requests-folder-actions-menu] .rq-mi:focus-visible { background: var(--surface-2); outline: none; }
[data-requests-folder-actions-menu] .rq-mi:disabled { opacity: 0.5; cursor: default; }
[data-requests-folder-actions-menu] .rq-mi[data-danger] { color: var(--danger); }
[data-requests-folder-actions-menu] .rq-mi-text { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
[data-requests-folder-actions-menu] .rq-mi-note { flex-basis: 100%; font-size: var(--font-caption); color: var(--text-muted); white-space: normal; }
[data-requests-panel] [data-drop="before"] { box-shadow: inset 0 2px 0 var(--accent); }
[data-requests-panel] [data-drop="after"] { box-shadow: inset 0 -2px 0 var(--accent); }
[data-requests-panel] [data-drop="into"] { outline: 1px dashed var(--accent); outline-offset: -1px; background: var(--accent-bg); }
[data-requests-panel] [data-drop="denied"] { outline: 1px dashed var(--danger); outline-offset: -1px; background: color-mix(in srgb, var(--danger) 12%, transparent); cursor: not-allowed; }
[data-requests-panel] [data-dragging] { opacity: 0.4; }
`;
