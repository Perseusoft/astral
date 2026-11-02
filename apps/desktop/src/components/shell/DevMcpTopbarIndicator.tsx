import { type Component, Show } from 'solid-js';

import { t } from '../../i18n';
import { clientDisplayName, devmcpClients } from '../../store/devmcp';

/**
 * Top bar: "AI connected", while at least one MCP client is connected through
 * Developer mode. Pressing it opens Settings → Developer, where the clients
 * are listed and can be disconnected. Absent otherwise — no chrome for a mode
 * that is not doing anything.
 */
export const DevMcpTopbarIndicator: Component<{ onOpen: () => void }> = (props) => {
  const names = () => {
    const list = devmcpClients().map((c) => clientDisplayName(c.name) ?? t('devmcp.banner.someone'));
    return [...new Set(list)].join(', ');
  };
  return (
    <Show when={devmcpClients().length > 0}>
      <button
        type="button"
        data-devmcp-topbar
        onClick={() => props.onOpen()}
        title={t('devmcp.topbar.connected_tip', { client: names() })}
        aria-label={t('devmcp.topbar.connected_tip', { client: names() })}
        style={{
          display: 'inline-flex',
          'align-items': 'center',
          gap: '6px',
          height: '24px',
          padding: '0 9px',
          'margin-right': '6px',
          'border-radius': '999px',
          border: '1px solid rgba(139,92,246,0.45)',
          background: 'rgba(139,92,246,0.10)',
          color: '#8b5cf6',
          'font-size': '11px',
          'font-weight': '600',
          'font-family': 'inherit',
          cursor: 'pointer',
          'white-space': 'nowrap',
        }}
      >
        <span aria-hidden="true" style={{ width: '6px', height: '6px', 'border-radius': '50%', background: '#8b5cf6', animation: 'pulse 1.6s ease-in-out infinite' }} />
        {t('devmcp.topbar.connected')}
      </button>
    </Show>
  );
};
