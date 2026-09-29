import { describe, it, expect } from 'vitest';
import { absoluteMarkUrl, serviceMapFrom } from './service-map';

/**
 * The two transports, and what each one puts on the wire.
 *
 * Rust (`agent:action_result`) resolves the gateway's answer before it emits,
 * so `mark_url` is absolute. The gateway's `/v1/chat` forwards the path it
 * serves, so `mark_url` is root-relative. Both have to reach the same store
 * field, which is the whole bug this file guards.
 */
const GATEWAY = 'http://localhost:4030';
const ABSOLUTE = 'https://astral-gateway.perseusoft.tech/v1/mark/9f2c4a';
const RELATIVE = '/v1/mark/9f2c4a';

describe('absoluteMarkUrl — the shapes a mark may arrive in', () => {
  it('passes an absolute https URL through, which is what Rust emits', () => {
    expect(absoluteMarkUrl(ABSOLUTE, GATEWAY)).toBe(ABSOLUTE);
  });

  it('passes an absolute http URL through — a local gateway is not https', () => {
    expect(absoluteMarkUrl(`${GATEWAY}/v1/mark/9f2c4a`, GATEWAY)).toBe(`${GATEWAY}/v1/mark/9f2c4a`);
  });

  it('joins a root-relative path to the gateway origin, which is what /v1/chat sends', () => {
    expect(absoluteMarkUrl(RELATIVE, GATEWAY)).toBe(`${GATEWAY}${RELATIVE}`);
  });

  it('does not double the slash when the configured gateway has a trailing one', () => {
    expect(absoluteMarkUrl(RELATIVE, `${GATEWAY}/`)).toBe(`${GATEWAY}${RELATIVE}`);
  });

  it('tolerates surrounding whitespace rather than refusing a good URL', () => {
    expect(absoluteMarkUrl(`  ${ABSOLUTE}  `, GATEWAY)).toBe(ABSOLUTE);
  });

  // Every refusal below must be `undefined`, never an empty string: an absent
  // key leaves the panel's mark untouched and the lockup draws the monogram.
  // A present-but-blank key would be the transport asserting "no mark", which
  // it has not been told.
  const refused: ReadonlyArray<readonly [string, unknown]> = [
    ['nothing at all', undefined],
    ['null', null],
    ['an empty string', ''],
    ['whitespace only', '   '],
    ['a protocol-relative host', '//evil.example/logo.png'],
    ['a data URL', 'data:image/png;base64,iVBORw0KGgo='],
    ['a javascript URL', 'javascript:alert(1)'],
    ['a javascript URL dressed as a path', ' javascript:alert(1)'],
    ['a file URL', 'file:///etc/passwd'],
    ['a bare filename', 'logo.png'],
    ['a service-relative path', 'assets/brand/mark.svg'],
    ['a number', 42],
    ['an object', { url: ABSOLUTE }],
  ];

  for (const [what, value] of refused) {
    it(`refuses ${what}, so the mark stays absent`, () => {
      expect(absoluteMarkUrl(value, GATEWAY)).toBeUndefined();
    });
  }

  it('refuses a scheme-only string that cannot be parsed as a URL', () => {
    expect(absoluteMarkUrl('https://', GATEWAY)).toBeUndefined();
  });
});

describe('serviceMapFrom — the bag every transport hands the store', () => {
  it('carries an absolute mark from a Tauri-shaped result', () => {
    expect(serviceMapFrom({ mark_url: ABSOLUTE }, GATEWAY).markUrl).toBe(ABSOLUTE);
  });

  it('carries a relative mark from a gateway-shaped result, joined to the origin', () => {
    expect(serviceMapFrom({ mark_url: RELATIVE }, GATEWAY).markUrl).toBe(`${GATEWAY}${RELATIVE}`);
  });

  it('omits the key entirely when the result carries no mark', () => {
    const map = serviceMapFrom({ navigation: { nodes: [] } }, GATEWAY);
    expect('markUrl' in map).toBe(false);
  });

  it('omits the key when the mark is refused, rather than blanking a good one', () => {
    const map = serviceMapFrom({ mark_url: 'data:image/png;base64,AAAA' }, GATEWAY);
    expect('markUrl' in map).toBe(false);
  });

  it('forwards navigation and i18n verbatim — they are the manifest’s own blocks', () => {
    const navigation = { primary: [{ node: 'home' }] };
    const i18n = { es: { home: 'Inicio' } };
    const map = serviceMapFrom({ navigation, i18n }, GATEWAY);
    expect(map.navigation).toBe(navigation);
    expect(map.i18n).toBe(i18n);
  });

  it('keeps content languages when they are a list of tags', () => {
    expect(serviceMapFrom({ content_languages: ['es', 'en'] }, GATEWAY).contentLanguages)
      .toEqual(['es', 'en']);
  });

  it('drops content languages that are not a list of tags', () => {
    const map = serviceMapFrom({ content_languages: ['es', 7] }, GATEWAY);
    expect('contentLanguages' in map).toBe(false);
  });

  it('distinguishes "not told" from "told nothing": a bare result yields an empty bag', () => {
    expect(serviceMapFrom({}, GATEWAY)).toEqual({});
    expect(serviceMapFrom(undefined, GATEWAY)).toEqual({});
  });

  it('reads a full Tauri result the way the action_result listeners do', () => {
    const result = {
      success: true,
      data: { items: [] },
      publisher: { name: 'Astral' },
      navigation: { primary: [] },
      i18n: {},
      content_languages: ['en'],
      mark_url: ABSOLUTE,
    };
    expect(serviceMapFrom(result, GATEWAY)).toEqual({
      navigation: result.navigation,
      i18n: result.i18n,
      contentLanguages: ['en'],
      markUrl: ABSOLUTE,
    });
  });
});
