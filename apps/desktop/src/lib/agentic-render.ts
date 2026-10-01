/**
 * What an agentic turn is doing, said as three steps.
 *
 * The loading state this feeds is the screen on which Astral's entire claim is
 * either visible or not. A browser downloads a page; Astral puts a question to
 * an agent, the agent talks to a service over UADP, and a panel is composed
 * from the structured objects that come back. Those are three different things
 * happening to three different parties, and a spinner says none of them.
 *
 * Every step here is derived from `agentStatus`, which the transports already
 * drive from events they actually received — `agent:searching`,
 * `agent:discovering`, `agent:token`. Nothing is timed, interpolated or eased
 * towards a finish: a step is active because something said it started. That
 * restraint is why there are three steps and not five. "Validating the
 * response", "applying your layout" and the rest would be plausible, would look
 * better, and would be invented.
 *
 * The one place the mapping is not one-to-one is discovery. `discovering` is
 * Astral probing domains for a `/.well-known/uadp.json` before any fetch can be
 * addressed — part of reaching the service, not a fourth thing. It shares the
 * fetch step and changes only the sentence, so the list never grows or shrinks
 * under the reader while they are reading it.
 */
import type { AgentStatus } from '../store/agent-status';

export type AgenticStepId = 'ask' | 'fetch' | 'compose';

/** The steps, in the order they happen. */
export const AGENTIC_STEPS: readonly AgenticStepId[] = ['ask', 'fetch', 'compose'];

export type AgenticStepState = 'done' | 'active' | 'pending';

/**
 * Which step a status is at, as an index into `AGENTIC_STEPS`.
 *
 * `idle` is past the end rather than before it. The loading surface outlives
 * the turn by design (see `deferred-visibility`), and the frame it holds during
 * that tail should read as "finished", not as "never started".
 */
function stepIndex(status: AgentStatus): number {
  switch (status) {
    case 'thinking':
      return 0;
    case 'discovering':
    case 'fetching':
      return 1;
    case 'streaming':
      return 2;
    case 'idle':
      return AGENTIC_STEPS.length;
  }
}

/** Where a given step stands, for a given observed status. */
export function agenticStepState(step: AgenticStepId, status: AgentStatus): AgenticStepState {
  const at = stepIndex(status);
  const mine = AGENTIC_STEPS.indexOf(step);
  if (mine < at) return 'done';
  if (mine === at) return 'active';
  return 'pending';
}

/**
 * The i18n key for a step's sentence.
 *
 * `named` is whether the publisher this turn is aimed at is known — true when
 * a panel is being re-rendered, false on the canvas, where the agent has not
 * yet decided which service answers. Naming a service we have not chosen would
 * be the same invention the step list avoids.
 */
export function agenticStepLabelKey(
  step: AgenticStepId,
  status: AgentStatus,
  named: boolean,
): string {
  switch (step) {
    case 'ask':
      return 'agentic.step.ask';
    case 'fetch':
      if (status === 'discovering') return 'agentic.step.discover';
      return named ? 'agentic.step.fetch_service' : 'agentic.step.fetch';
    case 'compose':
      return 'agentic.step.compose';
  }
}

/** The i18n key describing a step state, for assistive technology. */
export function agenticStepStateKey(state: AgenticStepState): string {
  return `agentic.step.state.${state}`;
}
