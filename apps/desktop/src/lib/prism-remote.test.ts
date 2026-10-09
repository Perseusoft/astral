/**
 * The property this module is for: there is no answer from the gateway, and
 * no absence of one, that stops the local path from running. Every row below
 * that ends in `object: null` is a row where `App.tsx` goes on to fetch and
 * refract on the device exactly as it did before the cache existed.
 */

import { describe, expect, it } from 'vitest';
import { refractViaGateway, type RemoteOptions } from './prism-remote';

const gatewayObject = {
  uadp_type: 'uadp:article',
  id: 'https://news.example/s',
  ts: 1,
  label: 'x',
  ext: {},
  derived: { by: 'gateway', from: 'https://news.example/s', ts: 1, method: 'declared' },
};

function options(over: Partial<RemoteOptions> = {}): RemoteOptions {
  return {
    gatewayUrl: 'http://gw.test/',
    language: 'es-ES',
    shareable: async () => true,
    signHeaders: async () => ({ 'x-gateway-sig': 'sig' }),
    ...over,
  };
}

const answering = (status: number, body: unknown) => async () =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });

describe('refractViaGateway', () => {
  it('asks the gateway with the URL, the language and the signature, and reports a hit', async () => {
    let seen: { input: string; init: RequestInit } | null = null;
    const out = await refractViaGateway(
      'https://news.example/s',
      options({
        fetchImpl: async (input, init) => {
          seen = { input, init };
          return new Response(JSON.stringify({ ok: true, cached: true, age_s: 30, object: gatewayObject }));
        },
      })
    );
    expect(out).toEqual({ status: 'hit', object: gatewayObject });
    expect(seen!.input).toBe('http://gw.test/v1/prism/refract');
    expect(JSON.parse(String(seen!.init.body))).toEqual({ url: 'https://news.example/s', language: 'es-ES' });
    expect((seen!.init.headers as Record<string, string>)['x-gateway-sig']).toBe('sig');
  });

  it('reports a fresh derivation as such', async () => {
    const out = await refractViaGateway(
      'https://news.example/s',
      options({ fetchImpl: answering(200, { ok: true, cached: false, age_s: 0, object: gatewayObject }) })
    );
    expect(out.status).toBe('derived');
  });

  it('never sends a URL that is itself a secret', async () => {
    let sent = false;
    const out = await refractViaGateway(
      'https://e.com/doc?token=abc',
      options({
        shareable: async () => false,
        fetchImpl: async () => {
          sent = true;
          return new Response('{}');
        },
      })
    );
    expect(out).toEqual({ status: 'kept_local', object: null });
    expect(sent).toBe(false);
  });

  it('treats a failing shareable check as not shareable', async () => {
    let sent = false;
    const out = await refractViaGateway(
      'https://e.com/',
      options({
        shareable: async () => {
          throw new Error('invoke unavailable');
        },
        fetchImpl: async () => {
          sent = true;
          return new Response('{}');
        },
      })
    );
    expect(out.status).toBe('kept_local');
    expect(sent).toBe(false);
  });

  it('still asks when there is no local rule to consult (playground): the service applies the same one', async () => {
    const out = await refractViaGateway(
      'https://e.com/',
      options({ shareable: null, fetchImpl: answering(200, { ok: false, reason: 'personal', detail: 'token' }) })
    );
    expect(out).toMatchObject({ status: 'refused', object: null });
  });

  it('falls back on every way the gateway can fail', async () => {
    const cases: [string, RemoteOptions['fetchImpl']][] = [
      ['connection refused', async () => { throw new Error('ECONNREFUSED'); }],
      ['404 — gateway older than this build', answering(404, { error: 'NOT_FOUND' })],
      ['500', answering(500, 'boom')],
      ['not JSON', answering(200, '<html>')],
      ['no ok field', answering(200, { hello: 1 })],
      ['service unavailable', answering(200, { ok: false, reason: 'unavailable', detail: 'PRISM_SERVICE_URL' })],
      ['site blocked the datacentre', answering(200, { ok: false, reason: 'fetch_failed', detail: 'HTTP 403' })],
    ];
    for (const [what, fetchImpl] of cases) {
      const out = await refractViaGateway('https://e.com/', options({ fetchImpl }));
      expect(out.object, what).toBeNull();
      expect(['unreachable', 'refused'], what).toContain(out.status);
    }
  });

  it('gives up in bounded time when the gateway hangs', async () => {
    const started = Date.now();
    const out = await refractViaGateway(
      'https://e.com/',
      options({
        timeoutMs: 100,
        fetchImpl: (_input, init) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () => reject(new DOMException('timeout', 'TimeoutError')));
          }),
      })
    );
    expect(out.status).toBe('unreachable');
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('hands the floor back to the device, which may read the real page', async () => {
    const floor = { ...gatewayObject, uadp_type: 'uadp:web_page' };
    const out = await refractViaGateway(
      'https://e.com/',
      options({ fetchImpl: answering(200, { ok: true, cached: true, age_s: 5, object: floor }) })
    );
    expect(out).toEqual({ status: 'floor', object: null });
  });

  it('renders nothing from this route that is not marked as the gateway’s own', async () => {
    for (const by of ['client', 'service', undefined]) {
      const object = { ...gatewayObject, derived: { ...gatewayObject.derived, by } };
      const out = await refractViaGateway(
        'https://e.com/',
        options({ fetchImpl: answering(200, { ok: true, cached: true, age_s: 5, object }) })
      );
      expect(out.object, String(by)).toBeNull();
    }
  });
});
