/**
 * Telling Rust, on launch, which model the user already picked.
 *
 * ## The bug this closes, which is the one the user actually reported
 *
 * `store/model-choice.ts` persists the pick to `localStorage` and reads it back
 * into the signal when the module loads. That is half a restore. The other half
 * — `agent_set_model`, which is what the Rust side's `model_override` is set
 * by — was only ever called from the picker's own click handler
 * (`applyModelSwitch`). So the pick survived a restart on screen and nowhere
 * else:
 *
 *   - the picker drew DeepSeek, ticked, from `localStorage`;
 *   - `AstralMind::model_override` was `None`, because nothing had told it;
 *   - every BYOK turn therefore went to `DEFAULT_MODEL` (`openai/gpt-4o-mini`),
 *     not to DeepSeek;
 *   - and web mode's "your model did not answer this" chip could not render,
 *     because `mark_model_not_used` returns early when no model was picked —
 *     and as far as Rust was concerned, none had been.
 *
 * Installing a new build is a restart. That is the state the user was in both
 * times he reported it: *"aún pide llama a pesar que tengo seleccionado
 * deepseek."* The picker was right, the status line was right, and the two were
 * describing different processes.
 *
 * ## Why a refusal clears the pick instead of leaving it
 *
 * `agent_set_model` validates the id and can say no (a catalogue entry that has
 * since been withdrawn, a stored value from an older build with a narrower
 * alphabet). Leaving the tick where it is would recreate the whole defect in
 * miniature: a picker claiming a model the mind does not have. So a refusal
 * resets the stored choice to Auto and says so, which is at least true — Auto
 * is what the mind is actually on.
 *
 * ## Deps are injected
 *
 * The behaviour worth protecting is an ordering and a failure path, and neither
 * is observable without standing outside a Tauri runtime. Same reasoning as
 * `lib/model-switch.ts`, whose shape this mirrors on purpose.
 */

export interface ModelRestoreDeps {
  /** False in the browser build, where there is no Rust side to tell. */
  isTauri: () => boolean;
  /** The pick as persisted. Empty string means Auto. */
  stored: () => string;
  /** `agent_set_model`. Rejects an id the mind will not accept. */
  setModel: (id: string) => Promise<void>;
  /** Reset the persisted pick to Auto, after a refusal. */
  clear: () => void;
  /** Tell someone a stored pick was refused. Never only a silent drop. */
  onRefused?: (refusal: { id: string; reason: string }) => void;
}

/** What the restore did, for a caller that wants to log or assert on it. */
export type ModelRestore = 'not_tauri' | 'auto' | 'restored' | 'refused';

/**
 * Push the persisted model choice into the Rust agent.
 *
 * Idempotent and safe to call on every mount. Never throws: a failure here
 * must not take the launch with it.
 */
export async function restoreModelChoice(deps: ModelRestoreDeps): Promise<ModelRestore> {
  if (!deps.isTauri()) return 'not_tauri';

  const id = deps.stored().trim();
  // Auto is the mind's own default, so there is nothing to send. Sending an
  // empty string would work too (the command treats it as a reset), but a
  // launch that makes no IPC call at all is the honest representation of "the
  // user has not picked anything".
  if (!id) return 'auto';

  try {
    await deps.setModel(id);
    return 'restored';
  } catch (err) {
    deps.clear();
    deps.onRefused?.({ id, reason: describe(err) });
    return 'refused';
  }
}

/** The reason, as a human should read it. Mirrors `model-switch.ts`. */
function describe(err: unknown): string {
  if (typeof err === 'string') return err;
  if (err instanceof Error) return err.message;
  return String(err);
}
