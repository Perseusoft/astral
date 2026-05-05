/**
 * Data source inference — determines whether a panel's data came from a
 * native UADP service (implements /.well-known/uadp.json) or via a
 * scraping/adapter layer.
 *
 * Inference rules (no network call needed):
 *  - serviceId is in SERVICE_IDS  → 'native'   (registered UADP services)
 *  - serviceId is 'astral' or 'webview' → 'unknown' (internal, no badge)
 *  - anything else                → 'adapter'  (external scraping adapter)
 */

import { SERVICE_IDS } from './services';

export type DataSource = 'native' | 'adapter' | 'unknown';

/**
 * Infer whether a panel's data came from a native UADP service or an
 * adapter, based solely on the `serviceId` stored in the panel.
 *
 * Returns `'unknown'` for internal Astral panels (synthesis, notes,
 * webview) which should not show any source badge.
 */
export function inferDataSource(serviceId: string): DataSource {
  // Internal Astral panels — no badge
  if (serviceId === 'astral' || serviceId === 'webview') return 'unknown';
  // Registered UADP services — native protocol
  if (SERVICE_IDS.includes(serviceId)) return 'native';
  // Anything else — adapter / scraping
  return 'adapter';
}
