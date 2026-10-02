/**
 * Reading `agent:error`, and deciding how loudly to say it.
 *
 * ## One channel, two payload shapes
 *
 * The Rust side emits this event with a **bare string**: the localised sentence
 * from `ReplyLanguage::services_unreachable_reply()`, sent when discovery
 * reached no UADP service at all and the turn therefore has nothing to answer
 * with. A string was chosen deliberately — four of the six listeners on this
 * event declare `string`, and the one surface a user actually reads would have
 * rendered an object as `Error: [object Object]`.
 *
 * Two listeners declare an object instead (`{ message, panel_id, service_id }`
 * in `FloatingPanel`, `{ message }` in `Canvas`), which is how `Canvas` came to
 * drop the sentence entirely: `e.payload?.message` on a string is `undefined`.
 * Rather than pick a winner, this reads both shapes and hands back one record,
 * so adding a scoped emitter later costs no listener a change.
 *
 * ## Telling a transient outage from a real failure
 *
 * Be plain about what the payload can and cannot say.
 *
 * A bare sentence carries no severity. There is no `kind`, no `code`, no
 * `severity` field, so the tone cannot be read off the payload — and matching
 * the sentence's text would mean copying Rust's localised copy into the
 * frontend, where it would rot the first time it is reworded.
 *
 * What *can* be observed is how far the turn got before the event arrived, and
 * that distinction is exactly the one the two cases differ on:
 *
 * - The outage fires from `route_turn`, before any transport is touched. No
 *   `agent:searching` and no `agent:action_result` have been seen, so the turn's
 *   thought trace holds nothing but its seeded `identify` phase.
 * - A failure during a fetch arrives after `agent:searching` has already put a
 *   `fetch` phase on the trace, i.e. after something was actually reached.
 *
 * So: nothing reached + the agent supplied its own words → a notice in its
 * words. Anything else → an error, said as one. The trace is used rather than
 * `agentStatus.status` on purpose; `Canvas` also listens to this event and its
 * handler calls `agentStatus.fail()`, which drops the status to `idle` — read
 * live, the tone would depend on which listener Tauri happened to call first.
 *
 * This is a reading of circumstance, not a contract, and it has one blind spot:
 * a *real* failure emitted before the first transport event would read calm.
 * Nothing in `apps/desktop/src-tauri` does that today — `report_nothing_reachable`
 * is the only emitter of `agent:error` in the whole crate — but a census is not
 * a guarantee. To make it one, Rust needs to say which it is, e.g.
 * `{ "kind": "services_unreachable", "message": "…" }`, or any payload carrying
 * `severity: "notice" | "error"`. Both are already honoured below
 * (`declaredTone`), so that change needs no work on this side.
 */

/** How loudly the reader should be told. */
export type AgentErrorTone = 'notice' | 'error';

/** `agent:error`, normalised across the shapes its listeners declare. */
export interface AgentErrorReport {
  /** The agent's own words, when it had any. Never an empty string. */
  detail?: string;
  /** Present when the emitter scoped the failure to one panel. */
  panelId?: string;
  /** Present when the emitter scoped the failure to one service. */
  serviceId?: string;
  /**
   * The tone the emitter asked for, when it asked for one. Absent for every
   * payload Rust sends today — see the module note.
   */
  declaredTone?: AgentErrorTone;
}

/** Phase types that only exist because a transport reported something. */
const TRANSPORT_PHASES: ReadonlySet<string> = new Set([
  'fetch',
  'parse',
  'auth',
  'tool-call',
  'tool-result',
]);

function readString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function readDeclaredTone(record: Record<string, unknown>): AgentErrorTone | undefined {
  // A named kind is the clearest thing an emitter can send, and the one the
  // Rust outage path would use if it ever moves off a bare string.
  if (record.kind === 'services_unreachable') return 'notice';
  const tone = readString(record.severity) ?? readString(record.tone);
  if (tone === 'notice' || tone === 'error') return tone;
  return undefined;
}

/**
 * Read an `agent:error` payload without caring which shape it came in.
 *
 * A bare string is the sentence. An object may carry it under `message` or
 * `detail`, plus the scoping keys `FloatingPanel` declares. Anything else — a
 * null, a number, an array — yields a report with no words, which the caller
 * then has to handle as "something failed and said nothing".
 */
export function parseAgentError(payload: unknown): AgentErrorReport {
  const direct = readString(payload);
  if (direct) return { detail: direct };
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return {};

  const record = payload as Record<string, unknown>;
  const detail = readString(record.message) ?? readString(record.detail);
  const panelId = readString(record.panel_id) ?? readString(record.panelId);
  const serviceId = readString(record.service_id) ?? readString(record.serviceId);
  const declaredTone = readDeclaredTone(record);

  return {
    ...(detail ? { detail } : {}),
    ...(panelId ? { panelId } : {}),
    ...(serviceId ? { serviceId } : {}),
    ...(declaredTone ? { declaredTone } : {}),
  };
}

/**
 * Did this turn get far enough for a transport to report anything?
 *
 * Derived from the thought trace, which is written from events that actually
 * arrived. A turn holding only its seeded `identify` phase never reached a
 * service; one holding a `fetch` phase did.
 */
export function turnReachedTransport(
  phases?: readonly { readonly type: string }[],
): boolean {
  return !!phases?.some((p) => TRANSPORT_PHASES.has(p.type));
}

/**
 * How loudly to say it. See the module note for why this is circumstance.
 *
 * `reachedTransport` is the caller's answer to `turnReachedTransport` for the
 * turn the event belongs to.
 */
export function agentErrorTone(
  report: AgentErrorReport,
  context: { reachedTransport: boolean },
): AgentErrorTone {
  if (report.declaredTone) return report.declaredTone;
  // No words of its own means there is nothing calm to show the reader; a bare
  // "could not" with no subject is a failure, and reads as one.
  if (!report.detail) return 'error';
  // Scoped to a panel or a service: that thing was being talked to, so this is
  // a failure of an exchange rather than the absence of one.
  if (report.panelId || report.serviceId) return 'error';
  return context.reachedTransport ? 'error' : 'notice';
}
