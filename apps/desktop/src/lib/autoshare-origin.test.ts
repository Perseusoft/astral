import { describe, expect, it } from 'vitest';
import { isLocalHostname, parseAutoShareOrigin } from './autoshare-origin';

describe('parseAutoShareOrigin', () => {
  it('normalises a local origin', () => {
    expect(parseAutoShareOrigin('  http://LOCALHOST:8013/ ')).toEqual({ ok: true, origin: 'http://localhost:8013', local: true });
    expect(parseAutoShareOrigin('https://app.localhost:443')).toEqual({ ok: true, origin: 'https://app.localhost', local: true });
    expect(parseAutoShareOrigin('http://127.0.0.1:3000')).toMatchObject({ ok: true, local: true });
  });

  it('marks a public origin', () => {
    expect(parseAutoShareOrigin('https://Example.com:443')).toEqual({ ok: true, origin: 'https://example.com', local: false });
    expect(parseAutoShareOrigin('http://localhost.evil.test')).toMatchObject({ ok: true, local: false });
  });

  it('refuses what Rust refuses', () => {
    expect(parseAutoShareOrigin('')).toEqual({ ok: false, reason: 'empty' });
    expect(parseAutoShareOrigin('https://*.example.com')).toEqual({ ok: false, reason: 'wildcard' });
    expect(parseAutoShareOrigin('localhost:8013')).toMatchObject({ ok: false });
    expect(parseAutoShareOrigin('not a url')).toEqual({ ok: false, reason: 'invalid' });
    expect(parseAutoShareOrigin('ftp://localhost')).toEqual({ ok: false, reason: 'scheme' });
    for (const bad of ['http://localhost:8013/app', 'http://localhost?x=1', 'http://localhost/#a', 'http://u:p@localhost', 'http://localhost/?']) {
      expect(parseAutoShareOrigin(bad), bad).toEqual({ ok: false, reason: 'bare' });
    }
  });
});

describe('isLocalHostname', () => {
  it('only accepts this machine', () => {
    expect(isLocalHostname('localhost.')).toBe(true);
    expect(isLocalHostname('127.0.0.2')).toBe(false);
    expect(isLocalHostname('evil-localhost')).toBe(false);
  });
});
