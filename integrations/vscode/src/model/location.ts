// Where in an `.astral.js` file a failure happened. The CLI reports the
// failing step (index and name), the assertion (`noErrors: …`, `url: …`) and
// the target of a failed action (`button "Pay"`); the source tells the line.

import type { Failure } from '../cli/types';

export interface StepSite {
  /** 1-based, in source order. */
  index: number;
  name: string;
  /** 0-based line of `astral.step(`. */
  line: number;
}

const STEP_RE = /astral\.step\(\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1/g;

function lineAt(source: string, offset: number): number {
  let n = 0;
  for (let i = 0; i < offset; i++) if (source.charCodeAt(i) === 10) n++;
  return n;
}

function unescapeJs(s: string): string {
  return s.replace(/\\(.)/g, '$1');
}

/** Every `astral.step('<name>', …)` call in the source. */
export function findSteps(source: string): StepSite[] {
  const out: StepSite[] = [];
  for (const m of source.matchAll(STEP_RE)) {
    out.push({ index: out.length + 1, name: unescapeJs(m[2]), line: lineAt(source, m.index ?? 0) });
  }
  return out;
}

function pickStep(steps: StepSite[], failure: Pick<Failure, 'step' | 'stepName'>): StepSite | undefined {
  const byIndex = failure.step ? steps[failure.step - 1] : undefined;
  if (byIndex && (!failure.stepName || byIndex.name === failure.stepName)) return byIndex;
  if (failure.stepName) {
    const byName = steps.find((s) => s.name === failure.stepName);
    if (byName) return byName;
  }
  return byIndex;
}

/** The quoted name in a target like `button "Pay"`. */
function targetName(target: string | undefined): string | undefined {
  const m = target ? /"([^"]+)"/.exec(target) : null;
  return m ? m[1] : undefined;
}

function containsLiteral(line: string, text: string): boolean {
  return line.includes(`'${text}'`) || line.includes(`"${text}"`) || line.includes(`\`${text}\``);
}

/**
 * The 0-based line of the failure in `source`: the failing expectation or
 * action inside the failing step when it can be found, else the step's line.
 * Undefined when the failure is outside any step the source shows.
 */
export function failureLine(source: string, failure: Failure): number | undefined {
  const steps = findSteps(source);
  const step = pickStep(steps, failure);
  if (!step) return undefined;
  const next = steps.find((s) => s.line > step.line);
  const lines = source.split(/\r?\n/);
  const end = next ? next.line : lines.length;
  const range: { n: number; text: string }[] = [];
  for (let n = step.line; n < end; n++) range.push({ n, text: lines[n] ?? '' });

  // An expectation: `noErrors: no new errors` → `expect.noErrors(`.
  const fn = failure.assertion ? /^\s*([A-Za-z]+)\s*:/.exec(failure.assertion)?.[1] : undefined;
  if (fn) {
    const calls = range.filter((l) => l.text.includes(`expect.${fn}(`));
    if (calls.length > 0) {
      const withExpected = failure.expected ? calls.find((l) => containsLiteral(l.text, failure.expected ?? '') || l.text.includes(failure.expected ?? '\u0000')) : undefined;
      return (withExpected ?? calls[0]).n;
    }
  }
  // An action on a target: `button "Pay"` → the line naming 'Pay'.
  const name = targetName(failure.target);
  if (name) {
    // The step's own line may repeat the name (`astral.step('Sign out', …)`):
    // prefer the body, fall back to the step line for one-line steps.
    const hit = range.slice(1).find((l) => containsLiteral(l.text, name)) ?? range.find((l) => containsLiteral(l.text, name));
    if (hit) return hit.n;
  }
  return step.line;
}
