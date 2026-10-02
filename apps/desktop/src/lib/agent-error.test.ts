/**
 * `agent:error` is emitted by Rust as a bare string and declared by two
 * listeners as an object, so the first thing these tests pin is that neither
 * shape loses the sentence — the Canvas bug was exactly that, a `.message` read
 * against a string.
 *
 * The second thing they pin is the tone rule, including its blind spot. There is
 * no severity in the payload; the only honest signal available is whether the
 * turn had reached a transport when the event landed. These tests say what that
 * buys and where it stops.
 */
import { describe, expect, it } from 'vitest';
import {
  agentErrorTone,
  parseAgentError,
  turnReachedTransport,
} from './agent-error';

/** The real thing, as `ReplyLanguage::services_unreachable_reply()` sends it. */
const OUTAGE_EN =
  "I couldn't reach any of your data services just now, so I have nothing to " +
  'answer this with yet — the connection to them timed out rather than coming ' +
  "back empty. Your question is fine; ask it again and I'll retry the connection.";

const OUTAGE_ES =
  'Ahora mismo no he podido conectar con ninguno de tus servicios de datos, así ' +
  'que todavía no tengo con qué responder: la conexión se agotó, no es que no ' +
  'hubiera resultados. Tu pregunta está bien; vuelve a enviarla y lo intento de nuevo.';

describe('parseAgentError', () => {
  it('reads the bare string Rust actually emits', () => {
    expect(parseAgentError(OUTAGE_EN)).toEqual({ detail: OUTAGE_EN });
    expect(parseAgentError(OUTAGE_ES)).toEqual({ detail: OUTAGE_ES });
  });

  it('reads the object shape other listeners declare', () => {
    expect(parseAgentError({ message: 'herald timed out' })).toEqual({
      detail: 'herald timed out',
    });
    expect(parseAgentError({ detail: 'herald timed out' })).toEqual({
      detail: 'herald timed out',
    });
  });

  it('keeps the panel and service scope when the emitter sends one', () => {
    expect(
      parseAgentError({
        message: 'no answer',
        panel_id: 'panel-7',
        service_id: 'herald',
      }),
    ).toEqual({ detail: 'no answer', panelId: 'panel-7', serviceId: 'herald' });
  });

  it('accepts camelCase scope keys too', () => {
    expect(parseAgentError({ message: 'x', panelId: 'p', serviceId: 's' })).toEqual({
      detail: 'x',
      panelId: 'p',
      serviceId: 's',
    });
  });

  it('honours a tone the emitter declares, by kind or by severity', () => {
    expect(
      parseAgentError({ kind: 'services_unreachable', message: OUTAGE_EN }).declaredTone,
    ).toBe('notice');
    expect(parseAgentError({ severity: 'notice', message: 'x' }).declaredTone).toBe('notice');
    expect(parseAgentError({ severity: 'error', message: 'x' }).declaredTone).toBe('error');
    expect(parseAgentError({ tone: 'notice', message: 'x' }).declaredTone).toBe('notice');
    expect(parseAgentError({ severity: 'spicy', message: 'x' }).declaredTone).toBeUndefined();
  });

  it('treats blank and non-textual payloads as having said nothing', () => {
    expect(parseAgentError('')).toEqual({});
    expect(parseAgentError('   ')).toEqual({});
    expect(parseAgentError(null)).toEqual({});
    expect(parseAgentError(undefined)).toEqual({});
    expect(parseAgentError(42)).toEqual({});
    expect(parseAgentError(['a'])).toEqual({});
    expect(parseAgentError({ message: 7 })).toEqual({});
  });

  it('trims, so a trailing newline from Rust never becomes a blank line in chat', () => {
    expect(parseAgentError(`  ${OUTAGE_EN}\n`)).toEqual({ detail: OUTAGE_EN });
  });
});

describe('turnReachedTransport', () => {
  it('is false for a turn holding only its seeded identify phase', () => {
    expect(turnReachedTransport([{ type: 'identify' }])).toBe(false);
  });

  it('is false when there is no trace at all', () => {
    expect(turnReachedTransport()).toBe(false);
    expect(turnReachedTransport([])).toBe(false);
  });

  it('is true once a fetch, parse or tool step exists', () => {
    expect(turnReachedTransport([{ type: 'identify' }, { type: 'fetch' }])).toBe(true);
    expect(turnReachedTransport([{ type: 'parse' }])).toBe(true);
    expect(turnReachedTransport([{ type: 'tool-call' }])).toBe(true);
  });

  it('is false for discovery alone — looking for services is not reaching one', () => {
    expect(turnReachedTransport([{ type: 'discover' }])).toBe(false);
  });
});

describe('agentErrorTone', () => {
  it('reads the shipped outage as a notice', () => {
    const report = parseAgentError(OUTAGE_EN);
    expect(agentErrorTone(report, { reachedTransport: false })).toBe('notice');
  });

  it('reads the same sentence after a fetch started as an error', () => {
    const report = parseAgentError(OUTAGE_EN);
    expect(agentErrorTone(report, { reachedTransport: true })).toBe('error');
  });

  it('is an error when the agent had no words of its own', () => {
    expect(agentErrorTone(parseAgentError(null), { reachedTransport: false })).toBe('error');
  });

  it('is an error when the failure names a panel or a service', () => {
    expect(
      agentErrorTone(parseAgentError({ message: 'no answer', panel_id: 'p1' }), {
        reachedTransport: false,
      }),
    ).toBe('error');
    expect(
      agentErrorTone(parseAgentError({ message: 'no answer', service_id: 'herald' }), {
        reachedTransport: false,
      }),
    ).toBe('error');
  });

  it('lets a declared tone override the circumstance either way', () => {
    expect(
      agentErrorTone(parseAgentError({ kind: 'services_unreachable', message: OUTAGE_ES }), {
        reachedTransport: true,
      }),
    ).toBe('notice');
    expect(
      agentErrorTone(parseAgentError({ severity: 'error', message: 'boom' }), {
        reachedTransport: false,
      }),
    ).toBe('error');
  });

  it('documents the blind spot: a real failure before any transport reads calm', () => {
    // Nothing in src-tauri emits this today, and the fix is on the Rust side —
    // send `kind`/`severity`. Pinned so the gap is visible rather than assumed.
    expect(
      agentErrorTone(parseAgentError('provider returned 500'), { reachedTransport: false }),
    ).toBe('notice');
  });
});
