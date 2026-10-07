/**
 * Committing a model choice.
 *
 * The picker used to do this: set the local signal, then fire
 * `agent_set_model` at Rust and `.catch(console.error)` the result. Both halves
 * of that are the bug.
 *
 * A model id Rust refuses — and it refused every `~vendor/model-latest` alias
 * OpenRouter publishes — left the mind on its previous model while the picker
 * showed a tick next to the refused one. The user then asked a question, read
 * the status line, and saw a model he had not chosen, with no error anywhere
 * but the devtools console he does not have open. That is the worst available
 * outcome: he believes he is testing DeepSeek and is forming an opinion about
 * Llama.
 *
 * So the order is inverted. The backend is asked FIRST and awaited; the
 * selection is committed, and the session cleared, only once it has accepted.
 * A refusal changes nothing except that the user is told, by name, which model
 * was refused and why.
 *
 * The dependencies are injected rather than imported so this is testable
 * without a Tauri runtime — the behaviour being protected is an ordering, and
 * an ordering is only provable by observing it.
 */

export interface ModelSwitchDeps {
  /** False in the browser build, where there is no Rust side to tell. */
  isTauri: () => boolean;
  /** `agent_set_model`. Rejects when the id is not one the mind will accept. */
  setModel: (id: string) => Promise<void>;
  /** Persist the choice and light up the tick. Only ever called on success. */
  commit: (id: string) => void;
  /** Wipe chat + canvas for a clean slate. Only ever called on success. */
  clearSession: () => void;
  /** Tell the user, in the UI, that the model they picked was not accepted. */
  onRefused: (refusal: { id: string; reason: string }) => void;
}

/** Whether the switch took effect. */
export async function applyModelSwitch(
  id: string,
  fresh: boolean,
  deps: ModelSwitchDeps,
): Promise<boolean> {
  if (deps.isTauri()) {
    try {
      // Before anything the user can see changes. A rejected switch must not
      // cost them their conversation or move the tick.
      await deps.setModel(id);
    } catch (err) {
      deps.onRefused({ id, reason: describe(err) });
      return false;
    }
  }

  if (fresh) deps.clearSession();
  deps.commit(id);
  return true;
}

/**
 * The reason, as the user should read it.
 *
 * Tauri rejects an `invoke` with the command's `Err` string, so the useful
 * sentence is usually already there ("model id contains invalid characters").
 * An `Error` object and a bare string both reach here too, from the IPC layer
 * and from the command respectively.
 */
function describe(err: unknown): string {
  if (typeof err === 'string') return err;
  if (err instanceof Error) return err.message;
  return String(err);
}
