import { describe, expect, it } from 'vitest';
import {
  PLUGIN_TYPES,
  canLaunch,
  hostSupports,
  isWriteScope,
  normalizeSummary,
  pluginTypeOf,
  readPluginError,
  scopeChoices,
  scopeLabelKey,
  statusTone,
} from './plugin-types';
import { fixtureMusicSummary } from './plugin-fixtures';
import en from '../i18n/en';
import es from '../i18n/es';

describe('the type registry (Astral_Plugins.md §6.1)', () => {
  it('knows the six types and reads anything else as generic', () => {
    expect(Object.keys(PLUGIN_TYPES).sort()).toEqual(['generic', 'messaging', 'music', 'notes', 'tasks', 'video']);
    expect(pluginTypeOf('music')).toBe('music');
    expect(pluginTypeOf('vinyl')).toBe('generic');
    expect(pluginTypeOf('__proto__')).toBe('generic');
    expect(pluginTypeOf(undefined)).toBe('generic');
  });

  it('has a badge label in both languages for every type', () => {
    for (const p of Object.values(PLUGIN_TYPES)) {
      expect(en[p.labelKey], p.labelKey).toBeTruthy();
      expect(es[p.labelKey], p.labelKey).toBeTruthy();
    }
    expect(es['plugins.type.music']).toBe('Música');
  });

  it('describes every scope it ticks or offers by default, in both languages', () => {
    for (const p of Object.values(PLUGIN_TYPES)) {
      for (const scope of [...p.defaultScopes, ...p.optionalScopes]) {
        const key = scopeLabelKey(scope);
        expect(key, scope).not.toBeNull();
        expect(en[key!], key!).toBeTruthy();
        expect(es[key!], key!).toBeTruthy();
      }
    }
  });
});

describe('scopeChoices — the pairing dialog defaults', () => {
  it('music: read, control, queue and library ticked; library:write offered unticked', () => {
    const choices = scopeChoices(fixtureMusicSummary());
    expect(choices.filter((c) => c.checked).map((c) => c.scope)).toEqual([
      'player:read',
      'player:control',
      'queue:write',
      'library:read',
    ]);
    expect(choices.find((c) => c.scope === 'library:write')).toEqual({ scope: 'library:write', checked: false, sensitive: true });
  });

  it('falls back to the profile when the plugin did not say what it offers', () => {
    const choices = scopeChoices({ type: 'tasks', offeredScopes: null });
    expect(choices).toEqual([
      { scope: 'tasks:read', checked: true, sensitive: false },
      { scope: 'tasks:write', checked: false, sensitive: true },
    ]);
  });

  it('generic: reads ticked, writes unticked, garbage dropped', () => {
    const choices = scopeChoices({ type: 'generic', offeredScopes: ['export:read', 'export:write', 'EVIL SCOPE', 'export:read'] });
    expect(choices).toEqual([
      { scope: 'export:read', checked: true, sensitive: false },
      { scope: 'export:write', checked: false, sensitive: true },
    ]);
    expect(isWriteScope('message:send')).toBe(true);
    expect(isWriteScope('player:control')).toBe(false);
  });

  it('messaging: the elevated dm:read is never ticked by default', () => {
    const choices = scopeChoices({ type: 'messaging', offeredScopes: ['inbox:read', 'dm:read', 'message:send'] });
    expect(choices.map((c) => [c.scope, c.checked])).toEqual([
      ['inbox:read', true],
      ['dm:read', false],
      ['message:send', false],
    ]);
  });
});

describe('normalizeSummary', () => {
  it('reads the §10.5 row and the assumed extras', () => {
    const s = normalizeSummary({
      ...fixtureMusicSummary(),
      gaps: ['seek', { action: 'queue.list', required: false, message: 'no queue' }, 7],
      endpoints: [{ path: '/uadp/v1/export', method: 'post', body_params: { format: 'pdf|html', 'bad key': 'x' } }],
      accent: 'red; background:url(x)',
    })!;
    expect(s.gaps).toEqual([{ action: 'seek' }, { action: 'queue.list', required: false, message: 'no queue' }]);
    expect(s.endpoints![0]).toMatchObject({ method: 'POST', bodyParams: { format: 'pdf|html' } });
    expect(s.accent).toBeNull();
  });

  it('caps the plugin-controlled name', () => {
    expect(normalizeSummary({ id: 'a', name: 'x'.repeat(500) })!.name.length).toBeLessThanOrEqual(80);
    expect(normalizeSummary({ id: '', name: 'x' })).toBeNull();
  });
});

describe('what the UI offers', () => {
  it('controls need the action, the scope and a connection', () => {
    const s = fixtureMusicSummary();
    expect(hostSupports(s, 'toggle')).toBe(true);
    expect(hostSupports({ ...s, scopes: ['player:read'] }, 'toggle')).toBe(false);
    expect(hostSupports({ ...s, actions: ['playback.state'] }, 'toggle')).toBe(false);
    expect(hostSupports({ ...s, status: 'unreachable' }, 'toggle')).toBe(false);
  });

  it('"Open <app>" only when absent and launchable', () => {
    const s = fixtureMusicSummary();
    expect(canLaunch(s)).toBe(false);
    expect(canLaunch({ ...s, status: 'absent' })).toBe(true);
    expect(canLaunch({ ...s, status: 'absent', canLaunch: false })).toBe(false);
    expect(canLaunch({ ...s, status: 'absent', canLaunch: null, pairedAt: null })).toBe(false);
  });

  it('unauthorized and unreachable read as errors; absent is just muted', () => {
    expect(statusTone('unauthorized')).toBe('error');
    expect(statusTone('unreachable')).toBe('error');
    expect(statusTone('absent')).toBe('muted');
    expect(statusTone('connected')).toBe('ok');
  });
});

describe('readPluginError', () => {
  it('reads a JSON body, a sentence naming a code, and plain text', () => {
    expect(readPluginError('{"error":"code_invalid","message":"Wrong code","attempts_left":2}')).toEqual({
      code: 'code_invalid',
      message: 'Wrong code',
      attemptsLeft: 2,
      retryAfterMs: null,
    });
    expect(readPluginError('{"error":"rate_limited","message":"Wait","retry_after_ms":42000}')).toMatchObject({
      code: 'rate_limited',
      retryAfterMs: 42000,
    });
    expect(readPluginError('plugin answered 410 pairing_expired').code).toBe('pairing_expired');
    expect(readPluginError(new Error('boom'))).toEqual({ code: null, message: 'boom', attemptsLeft: null, retryAfterMs: null });
    expect(readPluginError({ error: 'busy', message: 'Reindexing' })).toMatchObject({ code: 'busy', message: 'Reindexing' });
  });
});
