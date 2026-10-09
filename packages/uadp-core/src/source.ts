/**
 * Data source inference — determines whether a panel's data came from a
 * native UADP service (implements /.well-known/uadp.json) or via a
 * scraping/adapter layer.
 *
 * Inference rules (no network call needed):
 *  - serviceId is in SERVICE_IDS  → 'native'   (registered UADP services)
 *  - serviceId is 'astral' or 'webview' → 'unknown' (internal, no badge)
 *  - serviceId is 'prism' or 'web-agentic' → 'derived' (the client derived it from HTML)
 *  - anything else                → 'adapter'  (external scraping adapter)
 */

import { SERVICE_IDS } from './services';

export type DataSource = 'native' | 'adapter' | 'derived' | 'unknown';

/**
 * Panels whose objects ASTRAL derived from a page that published no UADP
 * (Flexibility §24): `prism` on the desktop, `prism-gateway` from the
 * gateway's shared cache, the gateway's Readability route. None is a service,
 * native or adapted; the badge says Astral did it, and the object's own
 * `derived.by` says on which side (§24.8).
 */
const DERIVED_SERVICE_IDS = ['prism', 'prism-gateway', 'web-agentic'] as const;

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
  // Derived by the client, not published by anyone
  if ((DERIVED_SERVICE_IDS as readonly string[]).includes(serviceId)) return 'derived';
  // Registered UADP services — native protocol
  if (SERVICE_IDS.includes(serviceId)) return 'native';
  // Anything else — adapter / scraping
  return 'adapter';
}
