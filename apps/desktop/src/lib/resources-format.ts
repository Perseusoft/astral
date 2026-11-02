/**
 * Resources view — the pure half: units, thresholds and grouping.
 *
 * Everything here reads a `ResourcesSnapshot` as Rust sent it. There is
 * deliberately no function that adds tab figures together: a tab's
 * `footprintBytes` is its WebContent **process's** number, shared with every
 * tab in `sharedWith`, and the only honest total is Rust's `totals`, computed
 * over de-duplicated processes.
 */

import type { ProcessKind, ProcessUsage, ResourcesSnapshot, TabUsage } from './commands';

/** A process at or above this footprint is highlighted. */
export const HEAVY_PROCESS_BYTES = 750 * 1024 * 1024;
/** A panel chip turns amber at this footprint. */
export const HEAVY_TAB_BYTES = 500 * 1024 * 1024;
/** A panel with this many DOM nodes is highlighted in the Components list. */
export const HEAVY_DOM_NODES = 5_000;

/** Binary units, as Activity Monitor reads them: "182 MB", "1.2 GB". */
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return '—';
  const kb = 1024;
  const mb = kb * 1024;
  const gb = mb * 1024;
  if (bytes >= gb) return `${(bytes / gb).toFixed(bytes >= 10 * gb ? 0 : 1)} GB`;
  if (bytes >= mb) return `${Math.round(bytes / mb)} MB`;
  if (bytes >= kb) return `${Math.round(bytes / kb)} KB`;
  return `${Math.round(bytes)} B`;
}

/** `null` (first sample of a process) reads as a dash, never as 0 %. */
export function formatCpu(percent: number | null | undefined): string {
  if (percent == null || !Number.isFinite(percent)) return '—';
  return `${percent >= 10 ? Math.round(percent) : percent.toFixed(1)} %`;
}

/** Display order of the process groups. */
export const PROCESS_KIND_ORDER: readonly ProcessKind[] = ['ui', 'webcontent', 'networking', 'gpu', 'other'];

export type ResourceSort = 'memory' | 'cpu';

/** Processes, sorted (largest first) by memory or by CPU; unknown CPU sorts last. */
export function sortProcesses(processes: readonly ProcessUsage[], by: ResourceSort): ProcessUsage[] {
  const out = [...processes];
  if (by === 'memory') out.sort((a, b) => b.footprintBytes - a.footprintBytes || a.pid - b.pid);
  else out.sort((a, b) => (b.cpuPercent ?? -1) - (a.cpuPercent ?? -1) || b.footprintBytes - a.footprintBytes);
  return out;
}

/** The tab rows of the web views a process hosts, in the process's own order. */
export function tabsOfProcess(snapshot: ResourcesSnapshot, process: ProcessUsage): TabUsage[] {
  const byLabel = new Map(snapshot.tabs.map((t) => [t.label, t]));
  return process.webviews.map((label) => byLabel.get(label)).filter((t): t is TabUsage => !!t);
}

/** Labels of the tabs a tab shares its process with, minus itself. */
export function sharedPeers(tab: TabUsage): string[] {
  return tab.sharedWith.filter((l) => l !== tab.label);
}
