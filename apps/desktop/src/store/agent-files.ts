import { createSignal } from 'solid-js';
import {
  AGENT_FILES_UPDATED_EVENT,
  devmcpAgentFilesStatus,
  devmcpAgentFilesUpdate,
  type AgentFilesStatus,
  type AgentFilesUpdated,
} from '../lib/commands';
import { isTauri } from '../lib/platform';

/**
 * The agent files Astral installed (#167): the Claude Code skill and subagent
 * and the AGENTS.md section.
 *
 * Two notices share one card:
 * - **updated**: Rust refreshed them on this start (a new version, with the
 *   Developer setting `autoUpdateAgentFiles` on). Rust hands that result over
 *   once, and also emits {@link AGENT_FILES_UPDATED_EVENT}; either one lands here.
 * - **outdated**: some managed file is still not this version's text (the
 *   setting is off, a project's `.claude` was not reached, or a write failed).
 *   The card offers Update, which calls the one command that does the refresh.
 *
 * Every call is guarded: an older backend, the playground or a browser build
 * has none of these commands, and a notice must never get in the way of the app.
 */

const [updated, setUpdated] = createSignal<AgentFilesUpdated | null>(null);
const [outdatedCount, setOutdatedCount] = createSignal(0);
const [busy, setBusy] = createSignal(false);
const [failure, setFailure] = createSignal<string | null>(null);
const [hidden, setHidden] = createSignal(false);

export { updated as agentFilesUpdated, outdatedCount as agentFilesOutdated, busy as agentFilesBusy, failure as agentFilesFailure };

/** The card shows when something was just updated or something is still old. */
export function agentFilesNoticeVisible(): boolean {
  return !hidden() && (updated() !== null || outdatedCount() > 0);
}

/** The i18n key of the sentence for an update. */
export function updatedMessageKey(u: Pick<AgentFilesUpdated, 'skills' | 'instructions'>): string {
  if (u.skills && u.instructions) return 'agent_files.updated.both';
  return u.instructions ? 'agent_files.updated.instructions' : 'agent_files.updated.skills';
}

function apply(status: AgentFilesStatus): void {
  setOutdatedCount(status.outdated.length);
  if (status.updated) {
    setUpdated(status.updated);
    setHidden(false);
  } else if (status.outdated.length === 0) {
    // Everything is current again (a click, or the CLI): an old "outdated" card has no reason to stay.
    if (updated() === null) setHidden(false);
  }
}

export async function refreshAgentFiles(): Promise<void> {
  if (!isTauri()) return;
  try {
    apply(await devmcpAgentFilesStatus());
  } catch (err: unknown) {
    if (import.meta.env?.DEV) console.warn('[agent-files] unavailable:', err);
  }
}

/** Ask once now and follow Rust's "updated" event. Returns the unsubscribe. */
export function startAgentFilesWatch(): () => void {
  if (!isTauri()) return () => {};
  let off: (() => void) | undefined;
  let stopped = false;
  void refreshAgentFiles();
  void (async () => {
    try {
      const { listen } = await import('@tauri-apps/api/event');
      const un = await listen<AgentFilesUpdated>(AGENT_FILES_UPDATED_EVENT, (e) => {
        setUpdated(e.payload);
        setHidden(false);
        void refreshAgentFiles();
      });
      if (stopped) un();
      else off = un;
    } catch (err: unknown) {
      if (import.meta.env?.DEV) console.warn('[agent-files] no event channel:', err);
    }
  })();
  return () => {
    stopped = true;
    off?.();
  };
}

/** The notice's Update button. A failure is kept for the card to show. */
export async function updateAgentFiles(): Promise<void> {
  if (busy()) return;
  setBusy(true);
  setFailure(null);
  try {
    const status = await devmcpAgentFilesUpdate();
    setUpdated(null);
    apply(status);
    // Nothing outdated left and nothing changed: nothing to say.
    if (!status.updated && status.outdated.length === 0) setHidden(true);
  } catch (err: unknown) {
    setFailure(String(err));
  } finally {
    setBusy(false);
  }
}

export function dismissAgentFiles(): void {
  setHidden(true);
  setUpdated(null);
  setFailure(null);
}

/** Back to the start, for tests. */
export function resetAgentFiles(): void {
  setUpdated(null);
  setOutdatedCount(0);
  setBusy(false);
  setFailure(null);
  setHidden(false);
}
