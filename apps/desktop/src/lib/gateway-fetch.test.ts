import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...a: unknown[]) => invoke(...a) }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn(), save: vi.fn() }));

import { gatewayFetch } from './gateway-fetch';

const URL_ = 'http://gw.test/v1/agent/action?x=1';
const fetchMock = vi.fn();

function setTauri(on: boolean) {
  const w = globalThis as unknown as { window?: Record<string, unknown> };
  if (on) w.window = { __TAURI_INTERNALS__: {} };
  else delete w.window;
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  invoke.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  setTauri(true);
  invoke.mockImplementation(async (cmd: string) =>
    cmd === 'gateway_auth_headers' ? { 'X-Gateway-Sig': 'v2.k.1.aa', 'X-Astral-Install': 'tok' } : cmd === 'gateway_auth_invalidate' ? true : undefined,
  );
});
afterEach(() => {
  setTauri(false);
  vi.unstubAllGlobals();
});

const SIGNED = { 'X-Gateway-Sig': 'v2.k.1.aa', 'X-Astral-Install': 'tok' };
const sentHeaders = (call: number) => new Headers((fetchMock.mock.calls[call][1] as RequestInit).headers);
const cmds = () => invoke.mock.calls.map((c) => c[0]);

describe('gatewayFetch', () => {
  it('merges auth headers and keeps the caller headers', async () => {
    fetchMock.mockResolvedValue(json(200, {}));
    await gatewayFetch(URL_, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Astral-Device-Id': 'dev1', Authorization: 'Bearer t' },
      body: '{}',
    });
    const h = sentHeaders(0);
    expect(h.get('x-gateway-sig')).toBe('v2.k.1.aa');
    expect(h.get('x-astral-install')).toBe('tok');
    expect(h.get('content-type')).toBe('application/json');
    expect(h.get('x-astral-device-id')).toBe('dev1');
    expect(h.get('authorization')).toBe('Bearer t');
  });

  it('signs the exact bytes it sends, including non-ASCII, and the path with the query', async () => {
    fetchMock.mockResolvedValue(json(200, {}));
    const body = JSON.stringify({ text: 'ñandú 日本語 \u{1F600}' });
    await gatewayFetch(URL_, { method: 'post', body });
    const args = invoke.mock.calls.find((c) => c[0] === 'gateway_auth_headers')![1];
    expect(args).toEqual({ method: 'POST', path: '/v1/agent/action?x=1', body, origin: 'http://gw.test' });
    expect(args.body).toBe((fetchMock.mock.calls[0][1] as RequestInit).body);
  });

  it('signs an empty body for a request without one', async () => {
    fetchMock.mockResolvedValue(json(200, {}));
    await gatewayFetch('http://gw.test/v1/quota');
    expect(invoke).toHaveBeenCalledWith('gateway_auth_headers', { method: 'GET', path: '/v1/quota', body: '', origin: 'http://gw.test' });
  });

  it('returns a successful response untouched', async () => {
    const ok = new Response('stream', { status: 200 });
    fetchMock.mockResolvedValue(ok);
    expect(await gatewayFetch(URL_, { method: 'POST', body: '{}' })).toBe(ok);
  });

  it('records the server clock on clock_skew and retries once', async () => {
    fetchMock
      .mockResolvedValueOnce(json(401, { error: 'bad_signature', reason: 'clock_skew', server_time: 1234 }))
      .mockResolvedValueOnce(json(200, { ok: true }));
    const res = await gatewayFetch(URL_, { method: 'POST', body: '{}' });
    expect(res.status).toBe(200);
    expect(invoke).toHaveBeenCalledWith('gateway_auth_clock');
    // The body's server_time goes nowhere: the webview cannot set the signer's clock.
    expect(JSON.stringify(invoke.mock.calls)).not.toContain('1234');
    expect(cmds()).toEqual(['gateway_auth_headers', 'gateway_auth_clock', 'gateway_auth_headers']);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not retry when the clock resync is refused (rate limited)', async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'gateway_auth_clock') throw 'the last attempt to read the gateway\'s clock failed a moment ago';
      return SIGNED;
    });
    fetchMock.mockResolvedValue(json(401, { error: 'bad_signature', reason: 'clock_skew', server_time: 1234 }));
    const res = await gatewayFetch(URL_, { method: 'POST', body: '{}' });
    expect(res.status).toBe(401);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(['install_required', 'install_invalid'])('invalidates on %s with retry enrol and retries once', async (error) => {
    fetchMock
      .mockResolvedValueOnce(json(401, { error, retry: 'enrol' }))
      .mockResolvedValueOnce(json(200, {}));
    const res = await gatewayFetch(URL_, { method: 'POST', body: '{}' });
    expect(res.status).toBe(200);
    expect(invoke).toHaveBeenCalledWith('gateway_auth_invalidate', { reason: 'enrol' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not retry when invalidate says it is not worthwhile', async () => {
    invoke.mockImplementation(async (cmd: string) => (cmd === 'gateway_auth_invalidate' ? false : SIGNED));
    fetchMock.mockResolvedValue(json(401, { error: 'install_invalid', retry: 'enrol' }));
    const res = await gatewayFetch(URL_, { method: 'POST', body: '{}' });
    expect(res.status).toBe(401);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('never makes more than one retry; a second 401 is returned as is', async () => {
    fetchMock.mockImplementation(async () => json(401, { error: 'bad_signature', reason: 'clock_skew', server_time: 5 }));
    const res = await gatewayFetch(URL_, { method: 'POST', body: '{}' });
    expect(res.status).toBe(401);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(invoke.mock.calls.filter((c) => c[0] === 'gateway_auth_clock')).toHaveLength(1);
  });

  it('retry never: marks revoked, no retry, the caller reads the message', async () => {
    fetchMock.mockResolvedValue(json(401, { error: 'install_invalid', retry: 'never', message: 'Use your own key' }));
    invoke.mockImplementation(async (cmd: string) => (cmd === 'gateway_auth_invalidate' ? false : SIGNED));
    const res = await gatewayFetch(URL_, { method: 'POST', body: '{}' });
    expect(invoke).toHaveBeenCalledWith('gateway_auth_invalidate', { reason: 'never' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((await res.json()).message).toBe('Use your own key');
  });

  it('leaves the 401 body readable by the caller after a failed retry', async () => {
    fetchMock.mockImplementation(async () => json(401, { error: 'bad_signature', reason: 'mismatch' }));
    const res = await gatewayFetch(URL_, { method: 'POST', body: '{}' });
    expect(await res.json()).toEqual({ error: 'bad_signature', reason: 'mismatch' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('sends no auth headers and does not call invoke outside Tauri', async () => {
    setTauri(false);
    fetchMock.mockResolvedValue(json(200, {}));
    await gatewayFetch(URL_, { method: 'POST', headers: { 'X-A': '1' }, body: '{}' });
    expect(invoke).not.toHaveBeenCalled();
    const h = sentHeaders(0);
    expect(h.get('x-gateway-sig')).toBeNull();
    expect(h.get('x-a')).toBe('1');
  });

  it('passes the origin of the URL it is about to call, normalised by URL', async () => {
    fetchMock.mockResolvedValue(json(200, {}));
    await gatewayFetch('HTTPS://GW.Example.test:443/v1/llm', { method: 'POST', body: '{}' });
    expect(invoke).toHaveBeenCalledWith('gateway_auth_headers', { method: 'POST', path: '/v1/llm', body: '{}', origin: 'https://gw.example.test' });
  });

  // The dev setup: Rust is enrolled at one gateway, the webview calls another.
  // Rust refuses the origin, the request goes out unsigned, and its 401 is the
  // caller's: nothing is invalidated, resynced or retried.
  it.each([
    { error: 'install_required', retry: 'enrol' },
    { error: 'install_invalid', retry: 'enrol' },
    { error: 'install_invalid', retry: 'never' },
    { error: 'bad_signature', reason: 'clock_skew', server_time: 9 },
  ])('a 401 on an unsigned (origin mismatch) request triggers no invalidate, no resync and no retry: %j', async (refusal) => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'gateway_auth_headers') throw 'this request is not for the gateway this install is enrolled at';
      return true;
    });
    fetchMock.mockResolvedValue(json(401, refusal));
    const res = await gatewayFetch('http://localhost:4030/v1/llm', { method: 'POST', body: '{}' });
    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe(refusal.error);
    expect(cmds()).toEqual(['gateway_auth_headers']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sentHeaders(0).get('x-gateway-sig')).toBeNull();
  });

  it('a 401 on a request that was signed is still handled (the matching origin keeps working)', async () => {
    fetchMock.mockResolvedValueOnce(json(401, { error: 'install_invalid', retry: 'enrol' })).mockResolvedValueOnce(json(200, {}));
    const res = await gatewayFetch(URL_, { method: 'POST', body: '{}' });
    expect(res.status).toBe(200);
    expect(cmds()).toEqual(['gateway_auth_headers', 'gateway_auth_invalidate', 'gateway_auth_headers']);
  });

  it('still sends the request when gateway_auth_headers rejects', async () => {
    invoke.mockRejectedValue('free tier unavailable');
    fetchMock.mockResolvedValue(json(200, {}));
    const res = await gatewayFetch(URL_, { method: 'POST', body: '{}' });
    expect(res.status).toBe(200);
    expect(sentHeaders(0).get('x-gateway-sig')).toBeNull();
  });
});
