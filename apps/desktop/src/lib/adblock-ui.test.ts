import { describe, expect, it } from 'vitest';
import { shieldKind } from './adblock-ui';
import type { AdblockSiteState, AdblockStatus } from './adblock';

const status = (o: Partial<AdblockStatus> = {}): AdblockStatus => ({ enabled: true, supported: true, lists: [], ready: true, ...o });
const site = (o: Partial<AdblockSiteState> = {}): AdblockSiteState => ({ host: 'example.com', enabled: true, setBy: 'global', exempt: false, ...o });

describe('shieldKind', () => {
  it('is on when blocking applies and the lists are ready', () => {
    expect(shieldKind(status(), site())).toBe('on');
  });
  it('is off when the site state is disabled', () => {
    expect(shieldKind(status(), site({ enabled: false, setBy: 'site' }))).toBe('off');
  });
  it('is exempt for local addresses', () => {
    expect(shieldKind(status(), site({ exempt: true, enabled: false }))).toBe('exempt');
  });
  it('is unsupported on platforms without blocking, before anything else', () => {
    expect(shieldKind(status({ supported: false, ready: false }), site({ exempt: true }))).toBe('unsupported');
  });
  it('says the lists are missing only while blocking would apply', () => {
    expect(shieldKind(status({ ready: false }), site())).toBe('lists');
    expect(shieldKind(status({ ready: false }), site({ enabled: false }))).toBe('off');
  });
});
