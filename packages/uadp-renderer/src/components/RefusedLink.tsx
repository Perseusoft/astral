import type { Component } from 'solid-js';
import { externalRefusalTip, type ExternalRefusal } from '../lib/astral-chrome';
import { ASTRAL_CHROME_CLASS } from '../lib/chrome-tokens';
import { rt } from '../lib/i18n';

/**
 * What a link looks like when Astral will not follow it.
 *
 * A service-supplied URL reaches the operating system through the Tauri opener,
 * so `http(s)` is the whole allowlist: `file://`, `smb://` and whatever custom
 * scheme an installed application registered are all things a publisher could
 * put in a `url` field, and handing one to the OS hands it to that application.
 *
 * The refusal is drawn rather than swallowed, and drawn BEFORE the press. A
 * link that does nothing when clicked is a bug report from a confused user; a
 * link that says it was refused is a signal they can act on. It wears
 * `.astral-chrome` because it is Astral speaking about a service's data, inside
 * a region that service may be painting.
 */
export interface RefusedLinkProps {
  /** The href exactly as the service published it. Shown in the tooltip. */
  url: string;
  refusal: ExternalRefusal;
  /** The label the link would have had. */
  label: string;
}

export const RefusedLink: Component<RefusedLinkProps> = (props) => {
  const tip = (): string => externalRefusalTip(props.refusal, props.url);
  return (
    <span
      class={ASTRAL_CHROME_CLASS}
      title={tip()}
      aria-label={tip()}
      data-refused-scheme={props.refusal}
      style={{
        display: 'inline-flex',
        'align-items': 'center',
        gap: '5px',
        'align-self': 'flex-start',
        'max-width': '100%',
        'font-size': 'max(min(11px, 10px), calc(11px * var(--uadp-text-scale, 1)))',
        color: 'var(--text-muted)',
        cursor: 'not-allowed',
      }}
    >
      <svg aria-hidden="true" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="12" cy="12" r="9" />
        <path d="m5.6 5.6 12.8 12.8" />
      </svg>
      <span style={{ overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
        {props.label}
      </span>
      <span style={{ color: 'var(--text-ghost)', 'white-space': 'nowrap' }}>
        {rt('render.link.refused')}
      </span>
    </span>
  );
};
