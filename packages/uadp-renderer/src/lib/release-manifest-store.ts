/**
 * One resolution state per release manifest, shared by every row that names it.
 *
 * Five download rows pointing at the same `manifest_url` are five views of one
 * fact: either the release is known or it is not. Keeping the state per row
 * meant one outage printed the same sentence five times and a retry on one row
 * left the other four stale. This holds the state once, so the list can say it
 * once and retry it once.
 */

import { createSignal, type Accessor } from 'solid-js';
import {
  ReleaseManifestError,
  fetchReleaseManifest,
  type ReleaseManifest,
  type ReleaseManifestErrorReason,
} from './release-manifest';

export type ReleaseManifestState =
  | { status: 'loading' }
  | { status: 'ready'; manifest: ReleaseManifest }
  | { status: 'error'; reason: ReleaseManifestErrorReason };

export interface ReleaseManifestEntry {
  state: Accessor<ReleaseManifestState>;
  /** Re-read the manifest, bypassing the cache. */
  retry: () => void;
}

const entries = new Map<string, ReleaseManifestEntry>();

/**
 * Get (and on first call, start) the resolution for a manifest URL.
 * Safe to call from any number of components: they all get the same signal.
 */
export function releaseManifestState(url: string): ReleaseManifestEntry {
  const existing = entries.get(url);
  if (existing) return existing;

  const [state, setState] = createSignal<ReleaseManifestState>({ status: 'loading' });

  const run = (force: boolean): void => {
    setState({ status: 'loading' });
    fetchReleaseManifest(url, { force })
      .then((manifest) => setState({ status: 'ready', manifest }))
      .catch((err: unknown) => {
        setState({
          status: 'error',
          reason: err instanceof ReleaseManifestError ? err.reason : 'network',
        });
      });
  };

  const entry: ReleaseManifestEntry = { state, retry: () => run(true) };
  entries.set(url, entry);
  run(false);
  return entry;
}

/** Test seam: forget every tracked manifest. */
export function clearReleaseManifestStates(): void {
  entries.clear();
}
