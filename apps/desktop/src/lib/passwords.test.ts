import { beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn(async (..._args: unknown[]) => undefined as unknown);
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...a: unknown[]) => invoke(...a) }));
const listen = vi.fn(async (..._args: unknown[]) => () => {});
vi.mock('@tauri-apps/api/event', () => ({ listen: (...a: unknown[]) => listen(...a) }));

import {
  filterEntries,
  groupByOrigin,
  onAvailable,
  onOfferSave,
  pickerEntries,
  PICKER_LIMIT,
  originOf,
  passwordsAdd,
  passwordsDelete,
  passwordsErrorMessage,
  passwordsFillTab,
  passwordsList,
  passwordsNeverList,
  passwordsNeverRemove,
  passwordsPendingResolve,
  passwordsSaveFromTab,
  passwordsTabState,
  passwordsUpdate,
  shouldShowKey,
  type PasswordEntry,
  type PasswordTabState,
} from './passwords';

const entry = (over: Partial<PasswordEntry>): PasswordEntry => ({
  id: 'id',
  origin: 'https://example.com',
  username: 'ana',
  createdAt: 1,
  updatedAt: 1,
  lastUsedAt: null,
  ...over,
});

const state = (over: Partial<PasswordTabState>): PasswordTabState => ({
  supported: true,
  eligible: true,
  reason: null,
  origin: 'https://example.com',
  hasPasswordField: false,
  entries: [],
  ...over,
});

beforeEach(() => {
  invoke.mockClear();
  listen.mockClear();
});

describe('passwords wrappers', () => {
  it('calls each command with the contract argument names', async () => {
    await passwordsList();
    await passwordsList('https://a.test');
    await passwordsAdd('https://a.test', 'ana', 'pw');
    await passwordsUpdate('i1', { username: 'bob' });
    await passwordsDelete('i1');
    await passwordsTabState('t1');
    await passwordsSaveFromTab('t1');
    await passwordsFillTab('t1', 'i1');
    await passwordsPendingResolve('t1', 'never', 'offer-1');
    await passwordsNeverList();
    await passwordsNeverRemove('https://a.test');
    expect(invoke.mock.calls).toEqual([
      ['passwords_list', {}],
      ['passwords_list', { origin: 'https://a.test' }],
      ['passwords_add', { origin: 'https://a.test', username: 'ana', password: 'pw' }],
      ['passwords_update', { id: 'i1', username: 'bob' }],
      ['passwords_delete', { id: 'i1' }],
      ['passwords_tab_state', { tabId: 't1' }],
      ['passwords_save_from_tab', { tabId: 't1' }],
      ['passwords_fill_tab', { tabId: 't1', id: 'i1' }],
      ['passwords_pending_resolve', { tabId: 't1', action: 'never', offerId: 'offer-1' }],
      ['passwords_never_list'],
      ['passwords_never_remove', { origin: 'https://a.test' }],
    ]);
  });

  it('subscribes to the two events and passes the payload through', async () => {
    const offers: unknown[] = [];
    await onOfferSave((p) => offers.push(p));
    await onAvailable(() => {});
    expect(listen.mock.calls.map((c) => c[0])).toEqual(['passwords:offer-save', 'passwords:available']);
    const cb = listen.mock.calls[0][1] as (e: { payload: unknown }) => void;
    cb({ payload: { tabId: 't', origin: 'o', username: 'u', isUpdate: false } });
    expect(offers).toEqual([{ tabId: 't', origin: 'o', username: 'u', isUpdate: false }]);
  });
});

describe('helpers', () => {
  it('strips the passwords prefix from errors', () => {
    expect(passwordsErrorMessage('passwords: not found')).toBe('not found');
    expect(passwordsErrorMessage(new Error('boom'))).toBe('boom');
    expect(passwordsErrorMessage(undefined)).toBe('');
  });

  it('shows the key when supported and eligible, with or without a password field yet', () => {
    expect(shouldShowKey(null)).toBe(false);
    expect(shouldShowKey(state({ supported: false, hasPasswordField: true }))).toBe(false);
    expect(shouldShowKey(state({ eligible: false, hasPasswordField: true }))).toBe(false);
    // A single-page app may draw its form later: the key is there to re-probe.
    expect(shouldShowKey(state({}))).toBe(true);
    expect(shouldShowKey(state({ hasPasswordField: true }))).toBe(true);
    expect(shouldShowKey(state({ entries: [entry({})] }))).toBe(true);
  });

  it('computes origins', () => {
    expect(originOf('https://a.test:8443/x?y')).toBe('https://a.test:8443');
    expect(originOf('about:blank')).toBeNull();
    expect(originOf(null)).toBeNull();
  });

  it('groups by site and filters by site or username', () => {
    const list = [
      entry({ id: '1', origin: 'https://b.test', username: 'zed' }),
      entry({ id: '2', origin: 'https://a.test', username: 'carl' }),
      entry({ id: '3', origin: 'https://a.test', username: 'ana' }),
    ];
    const groups = groupByOrigin(list);
    expect(groups.map((g) => g.origin)).toEqual(['https://a.test', 'https://b.test']);
    expect(groups[0].entries.map((e) => e.username)).toEqual(['ana', 'carl']);
    expect(filterEntries(list, 'ZED').map((e) => e.id)).toEqual(['1']);
    expect(filterEntries(list, 'a.test').map((e) => e.id)).toEqual(['2', '3']);
    expect(filterEntries(list, '  ')).toHaveLength(3);
  });

  it('the picker lists every other site, filtered, never the own origin of the page', () => {
    const list = [
      entry({ id: '1', origin: 'https://b.test', username: 'zed' }),
      entry({ id: '2', origin: 'http://localhost:3000', username: 'ana' }),
      entry({ id: '3', origin: 'https://a.test', username: 'ana' }),
    ];
    expect(pickerEntries(list, 'https://a.test', '').map((e) => e.id)).toEqual(['1', '2']);
    expect(pickerEntries(list, null, 'ana').map((e) => e.id)).toEqual(['3', '2']);
    expect(pickerEntries(list, 'https://a.test', 'localhost').map((e) => e.id)).toEqual(['2']);
    const many = Array.from({ length: PICKER_LIMIT + 20 }, (_, n) => entry({ id: `m${n}`, origin: `https://s${n}.test`, username: 'u' }));
    expect(pickerEntries(many, null, '')).toHaveLength(PICKER_LIMIT);
  });
});
