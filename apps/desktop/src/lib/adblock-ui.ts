// What the shield in a browser panel's toolbar shows (#19). Pure: the Rust side
// decides what is blocked; this only maps its answers to a look and a tooltip key.
import type { AdblockSiteState, AdblockStatus } from './adblock';

/**
 * `on`: blocking this page. `off`: the user (or the global switch) turned it off.
 * `exempt`: a local address, never blocked. `unsupported`: no blocking on this OS.
 * `lists`: blocking is on but the lists are not downloaded and compiled yet.
 */
export type ShieldKind = 'on' | 'off' | 'exempt' | 'unsupported' | 'lists';

export function shieldKind(status: AdblockStatus | null, site: AdblockSiteState): ShieldKind {
  if (status && !status.supported) return 'unsupported';
  if (site.exempt) return 'exempt';
  if (!site.enabled) return 'off';
  if (status && !status.ready) return 'lists';
  return 'on';
}

/** The i18n key of the tooltip for each look. */
export const SHIELD_TIP_KEY: Record<ShieldKind, string> = {
  on: 'adblock.shield.tip_on',
  off: 'adblock.shield.tip_off',
  exempt: 'adblock.shield.tip_exempt',
  unsupported: 'adblock.shield.tip_unsupported',
  lists: 'adblock.shield.tip_lists',
};
