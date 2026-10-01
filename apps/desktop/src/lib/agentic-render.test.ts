import { describe, expect, it } from 'vitest';
import {
  AGENTIC_STEPS,
  agenticStepLabelKey,
  agenticStepState,
  agenticStepStateKey,
} from './agentic-render';
import type { AgentStatus } from '../store/agent-status';
import en from '../i18n/en';
import es from '../i18n/es';

const ALL_STATUSES: readonly AgentStatus[] = [
  'idle',
  'thinking',
  'fetching',
  'streaming',
  'discovering',
];

describe('agentic step state', () => {
  it('marks exactly one step active while the agent is working', () => {
    for (const status of ALL_STATUSES) {
      if (status === 'idle') continue;
      const active = AGENTIC_STEPS.filter((s) => agenticStepState(s, status) === 'active');
      expect(active, `status ${status}`).toHaveLength(1);
    }
  });

  it('walks forward and never backwards as a turn progresses', () => {
    // 'ask' is done the moment the fetch starts and stays done.
    expect(agenticStepState('ask', 'thinking')).toBe('active');
    expect(agenticStepState('ask', 'discovering')).toBe('done');
    expect(agenticStepState('ask', 'fetching')).toBe('done');
    expect(agenticStepState('ask', 'streaming')).toBe('done');

    expect(agenticStepState('fetch', 'thinking')).toBe('pending');
    expect(agenticStepState('fetch', 'discovering')).toBe('active');
    expect(agenticStepState('fetch', 'fetching')).toBe('active');
    expect(agenticStepState('fetch', 'streaming')).toBe('done');

    expect(agenticStepState('compose', 'thinking')).toBe('pending');
    expect(agenticStepState('compose', 'fetching')).toBe('pending');
    expect(agenticStepState('compose', 'streaming')).toBe('active');
  });

  it('reads as finished once the turn is over', () => {
    // The loading surface outlives the turn by a few hundred ms. The frame it
    // holds in that tail must say "done", not "never started".
    for (const step of AGENTIC_STEPS) {
      expect(agenticStepState(step, 'idle')).toBe('done');
    }
  });

  it('shares one step between discovery and fetching', () => {
    // Discovery is probing for a manifest before a fetch can be addressed —
    // part of reaching the service, not a fourth thing. Giving it its own row
    // would make the list grow under a reader mid-sentence.
    expect(agenticStepState('fetch', 'discovering')).toBe(
      agenticStepState('fetch', 'fetching'),
    );
  });
});

describe('agentic step labels', () => {
  it('names the publisher only when one is known', () => {
    expect(agenticStepLabelKey('fetch', 'fetching', false)).toBe('agentic.step.fetch');
    expect(agenticStepLabelKey('fetch', 'fetching', true)).toBe('agentic.step.fetch_service');
  });

  it('says it is still looking while discovery runs, named or not', () => {
    // There is no service to name yet — that is what discovery means.
    expect(agenticStepLabelKey('fetch', 'discovering', false)).toBe('agentic.step.discover');
    expect(agenticStepLabelKey('fetch', 'discovering', true)).toBe('agentic.step.discover');
  });

  it('resolves every key it can produce in both dictionaries', () => {
    const keys = new Set<string>();
    for (const status of ALL_STATUSES) {
      for (const step of AGENTIC_STEPS) {
        keys.add(agenticStepLabelKey(step, status, false));
        keys.add(agenticStepLabelKey(step, status, true));
        keys.add(agenticStepStateKey(agenticStepState(step, status)));
      }
    }
    keys.add('agentic.render.title');
    keys.add('agentic.render.source');
    keys.add('agentic.render.aria');
    keys.add('agentic.failed.title');
    keys.add('agentic.failed');
    keys.add('agentic.failed_detail');
    keys.add('agentic.failed_dismiss');

    for (const key of keys) {
      expect(en[key], `missing from en.ts: ${key}`).toBeTypeOf('string');
      expect(es[key], `missing from es.ts: ${key}`).toBeTypeOf('string');
    }
  });

  it('only the service variant interpolates a service', () => {
    // A sentence with an unfilled {service} in it is worse than one without
    // the name — the fetch step is the one place the publisher is named.
    expect(en['agentic.step.fetch']).not.toContain('{service}');
    expect(es['agentic.step.fetch']).not.toContain('{service}');
    expect(en['agentic.step.fetch_service']).toContain('{service}');
    expect(es['agentic.step.fetch_service']).toContain('{service}');
  });
});
