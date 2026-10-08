import { describe, expect, it } from 'vitest';
import { readUsagePayload } from './usage-payload';

/**
 * The exact payload Rust emits for the reported turn: web mode, answered by
 * the Astral gateway's own chain, with the user's pick recorded beside it.
 */
const WEB_TURN_THAT_SUBSTITUTED = {
  prompt_tokens: 4200,
  completion_tokens: 370,
  total_tokens: 4570,
  cost_usd: 0,
  tier: 'astral_free',
  provider: 'openrouter',
  model: 'meta-llama/llama-3.3-70b-instruct',
  requested_model: '~deepseek/deepseek-flash-latest',
  search_mode: 'web',
  response_time_ms: 4200,
  result_count: 10,
  search_queries: ['macbook pro'],
};

describe('readUsagePayload', () => {
  it('carries the model the user picked across to the status line', () => {
    const usage = readUsagePayload(WEB_TURN_THAT_SUBSTITUTED);

    // Dropping this field here is indistinguishable, in the UI, from never
    // having emitted it: the status line reads "meta-llama/llama-3.3-70b-instruct"
    // and the user has no way to know he asked for DeepSeek.
    expect(usage?.requested_model).toBe('~deepseek/deepseek-flash-latest');
    expect(usage?.model).toBe('meta-llama/llama-3.3-70b-instruct');
  });

  it('keeps every other field the status line draws', () => {
    const usage = readUsagePayload(WEB_TURN_THAT_SUBSTITUTED);

    expect(usage).toMatchObject({
      total_tokens: 4570,
      provider: 'openrouter',
      search_mode: 'web',
      response_time_ms: 4200,
      result_count: 10,
      search_queries: ['macbook pro'],
    });
  });

  it('leaves requested_model absent on a turn the chosen model answered', () => {
    const usage = readUsagePayload({
      prompt_tokens: 100,
      completion_tokens: 50,
      total_tokens: 150,
      provider: 'deepseek',
      model: 'deepseek/deepseek-v4.1-flash',
    });

    expect(usage?.requested_model).toBeUndefined();
  });

  /**
   * The web turn this change produces for a user with a key: the user's own
   * model answered, so the status line names it and claims nothing.
   */
  it('carries a BYOK web turn with the model that answered and no substitution', () => {
    const usage = readUsagePayload({
      prompt_tokens: 1800,
      completion_tokens: 140,
      total_tokens: 1940,
      cost_usd: 0.000231,
      model: 'deepseek/deepseek-v4.1-flash',
      provider: 'deepseek',
      search_mode: 'web',
      response_time_ms: 4800,
      result_count: 10,
      search_queries: ['macbook pro'],
    });

    expect(usage?.model).toBe('deepseek/deepseek-v4.1-flash');
    expect(usage?.provider).toBe('deepseek');
    expect(usage?.requested_model, 'nothing was displaced').toBeUndefined();
    expect(usage?.byok_fallback).toBeUndefined();
    expect(usage?.cost_usd, 'the user is the one paying now').toBeGreaterThan(0);
  });

  /**
   * Written by Rust since the keychain fallback stopped being silent, and read
   * by nobody until this change — so the disclosure was on the wire and on no
   * screen, which is the same defect as a field read on one side and written on
   * neither.
   */
  it('carries the reason BYOK was bypassed, which used to be dropped here', () => {
    const usage = readUsagePayload({
      prompt_tokens: 10,
      completion_tokens: 5,
      model: 'meta-llama/llama-3.3-70b-instruct',
      byok_fallback: 'keychain_unavailable',
    });

    expect(usage?.byok_fallback).toBe('keychain_unavailable');
  });

  it('derives the total when the backend sent only the parts', () => {
    expect(readUsagePayload({ prompt_tokens: 10, completion_tokens: 5 })?.total_tokens).toBe(15);
  });

  it('refuses a search_mode it cannot draw', () => {
    expect(readUsagePayload({ search_mode: 'telepathy' })?.search_mode).toBeUndefined();
  });

  it('has nothing to report when the turn carried no usage', () => {
    expect(readUsagePayload(undefined)).toBeUndefined();
    expect(readUsagePayload(null)).toBeUndefined();
  });
});
