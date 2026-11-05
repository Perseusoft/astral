/**
 * The chat's browser mode (#17): the pure rules — error parsing against the
 * codes in `browser_agent.rs`, step folding, chat session ids, site labels.
 */
import { describe, expect, it } from 'vitest';

import type { BrowserStepEvent } from './commands';
import {
  BROWSER_TURN_ERROR_CODES,
  CHAT_ID,
  browserErrorAction,
  isChatSession,
  mergeStep,
  newChatId,
  parseBrowserTurnError,
  readStepEvent,
  settleSteps,
  siteLabel,
  sitesSummary,
  utf8Length,
} from './browser-agent';
import en from '../i18n/en';

const ev = (over: Partial<BrowserStepEvent> = {}): BrowserStepEvent => ({
  chatId: 'c',
  turnId: 't',
  index: 1,
  tool: 'snapshot',
  args: 'tabId=panel-1',
  status: 'running',
  ts: 1,
  ...over,
});

describe('parseBrowserTurnError', () => {
  it.each(BROWSER_TURN_ERROR_CODES)('reads %s', (code) => {
    expect(parseBrowserTurnError(`${code}: something happened`)).toEqual({ code, detail: 'something happened' });
  });

  it('keeps the rest of a multi-colon message', () => {
    expect(parseBrowserTurnError('llm_error: HTTP 502: bad gateway')).toEqual({ code: 'llm_error', detail: 'HTTP 502: bad gateway' });
  });

  it('reads Rust exact strings', () => {
    expect(parseBrowserTurnError('stopped: the user stopped the chat').code).toBe('stopped');
    expect(parseBrowserTurnError('no_byok_key: add an OpenRouter key in Settings → BYOK to let the chat use the browser').code).toBe('no_byok_key');
  });

  it('anything else is unknown, with its text', () => {
    expect(parseBrowserTurnError('Command agent_browser_turn not found')).toEqual({ code: 'unknown', detail: 'Command agent_browser_turn not found' });
    expect(parseBrowserTurnError('weird_code: x').code).toBe('unknown');
    expect(parseBrowserTurnError(new Error('boom'))).toEqual({ code: 'unknown', detail: 'boom' });
    expect(parseBrowserTurnError({ message: 'busy: again' }).code).toBe('busy');
    expect(parseBrowserTurnError(undefined).code).toBe('unknown');
  });

  it('every code (and unknown) has a friendly sentence', () => {
    for (const code of [...BROWSER_TURN_ERROR_CODES, 'unknown']) expect(en[`browse.error.${code}`]).toBeTruthy();
  });

  it('offers the right way out', () => {
    expect(browserErrorAction('no_byok_key')).toBe('open_keys');
    expect(browserErrorAction('keychain_unavailable')).toBe('open_keys');
    expect(browserErrorAction('model_without_tools')).toBe('pick_model');
    expect(browserErrorAction('stopped')).toBeNull();
    expect(browserErrorAction('limit_reached')).toBeNull();
  });
});

describe('steps', () => {
  it('running then ok replaces the same index', () => {
    let s = mergeStep([], ev());
    s = mergeStep(s, ev({ status: 'ok', result: '- button "Pay"' }));
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ index: 1, status: 'ok', result: '- button "Pay"', args: 'tabId=panel-1' });
  });

  it('keeps index order whatever the arrival order', () => {
    const s = mergeStep(mergeStep([], ev({ index: 2, tool: 'click' })), ev({ index: 1 }));
    expect(s.map((x) => x.index)).toEqual([1, 2]);
  });

  it('a late running never undoes a finished step', () => {
    const done = mergeStep([], ev({ status: 'error', errorCode: 'denied', result: 'no' }));
    expect(mergeStep(done, ev())[0].status).toBe('error');
  });

  it('settles steps left running as not run', () => {
    const s = settleSteps(mergeStep(mergeStep([], ev({ status: 'ok' })), ev({ index: 2 })));
    expect(s.map((x) => [x.status, x.errorCode])).toEqual([['ok', undefined], ['error', 'not_run']]);
  });

  it('reads only well-formed payloads', () => {
    expect(readStepEvent(ev())).toEqual(ev());
    expect(readStepEvent({ ...ev(), index: 0 })).toBeNull();
    expect(readStepEvent({ ...ev(), status: 'weird' })).toBeNull();
    expect(readStepEvent({ ...ev(), chatId: 3 })).toBeNull();
    expect(readStepEvent(null)).toBeNull();
  });
});

describe('chat ids and sessions', () => {
  it('a chat session is >= 2^40', () => {
    expect(isChatSession(2 ** 40)).toBe(true);
    expect(isChatSession(2 ** 40 - 1)).toBe(false);
    expect(isChatSession(1)).toBe(false);
  });

  it('new chat ids are ones Rust accepts', () => {
    for (let i = 0; i < 20; i++) expect(newChatId()).toMatch(CHAT_ID);
  });

  it('counts UTF-8 bytes like Rust', () => {
    expect(utf8Length('añ')).toBe(3);
  });
});

describe('sites', () => {
  it('labels an origin by host', () => {
    expect(siteLabel('https://www.example.com')).toBe('example.com');
    expect(siteLabel('http://localhost:5173')).toBe('localhost:5173');
    expect(siteLabel('not a url')).toBe('not a url');
  });

  it('summarises several', () => {
    expect(sitesSummary([])).toBeNull();
    expect(sitesSummary(['https://a.example'])).toEqual({ first: 'a.example', more: 0 });
    expect(sitesSummary(['https://a.example', 'https://www.a.example', 'https://b.example'])).toEqual({ first: 'a.example', more: 1 });
  });
});
