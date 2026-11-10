import { describe, expect, it, vi } from 'vitest';
import en from '../i18n/en';
import { gatewayRefusalMessage } from './gateway-refusal';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('gatewayRefusalMessage', () => {
  it('returns the gateway message when the body has one', async () => {
    const res = json(401, { error: 'install_invalid', reason: 'revoked', retry: 'never', message: 'This install was turned off.' });
    expect(await gatewayRefusalMessage(res)).toBe('This install was turned off.');
  });

  it('falls back to the free-tier string for install refusals with no message', async () => {
    for (const error of ['install_required', 'install_invalid']) {
      expect(await gatewayRefusalMessage(json(401, { error }))).toBe(en['gateway.refused.install']);
    }
    expect(en['gateway.refused.install']).toMatch(/provider key in Settings/);
  });

  it('falls back to the signature string for bad_signature', async () => {
    expect(await gatewayRefusalMessage(json(401, { error: 'bad_signature', reason: 'clock_skew' }))).toBe(
      en['gateway.refused.signature'],
    );
  });

  it('returns null for every other response', async () => {
    expect(await gatewayRefusalMessage(json(200, { error: 'install_required' }))).toBeNull();
    expect(await gatewayRefusalMessage(json(429, { error: 'enroll_rate_limited' }))).toBeNull();
    expect(await gatewayRefusalMessage(json(401, { error: 'unauthorized' }))).toBeNull();
    expect(await gatewayRefusalMessage(json(401, 'text'))).toBeNull();
    expect(await gatewayRefusalMessage(new Response('<html>nope</html>', { status: 401 }))).toBeNull();
    expect(await gatewayRefusalMessage(new Response(null, { status: 413 }))).toBeNull();
  });

  it('leaves the body readable for the caller', async () => {
    const res = json(401, { error: 'install_required' });
    await gatewayRefusalMessage(res);
    expect(await res.json()).toEqual({ error: 'install_required' });
  });
});

describe('a caller: synthesizeEdge', () => {
  it('throws the helper message instead of the bare status', async () => {
    vi.resetModules();
    vi.doMock('./gateway-fetch', () => ({
      gatewayFetch: async () => json(401, { error: 'install_invalid', reason: 'revoked', message: 'Turned off by the operator.' }),
    }));
    const { synthesizeEdge } = await import('./tts');
    await expect(synthesizeEdge('hello')).rejects.toThrow('Turned off by the operator.');
    vi.doUnmock('./gateway-fetch');
  });

  it('keeps the status message for other failures', async () => {
    vi.resetModules();
    vi.doMock('./gateway-fetch', () => ({ gatewayFetch: async () => new Response('x', { status: 500 }) }));
    const { synthesizeEdge } = await import('./tts');
    await expect(synthesizeEdge('hello')).rejects.toThrow('TTS gateway error: 500');
    vi.doUnmock('./gateway-fetch');
  });
});
