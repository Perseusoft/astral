import { describe, expect, it } from 'vitest';
import { buildParams, genericForms, parseParamType, resultObjects } from './plugin-generic';
import { fixtureGenericSummary } from './plugin-fixtures';
import type { PluginEndpoint } from './commands';

describe('body_params → fields (Astral_Plugins.md §6.7)', () => {
  it('reads the manifest type language', () => {
    expect(parseParamType('format', 'pdf|html')).toEqual({ name: 'format', kind: 'choice', required: true, options: ['pdf', 'html'] });
    expect(parseParamType('pages', 'number?')).toEqual({ name: 'pages', kind: 'number', required: false, options: [] });
    expect(parseParamType('open', 'boolean?')).toMatchObject({ kind: 'boolean', required: false });
    expect(parseParamType('path', 'string')).toMatchObject({ kind: 'text', required: true });
    expect(parseParamType('x', 'whatever')).toMatchObject({ kind: 'text' });
  });

  it('one form per endpoint with body_params; POSTs confirm, GETs do not', () => {
    const forms = genericForms(fixtureGenericSummary());
    expect(forms.map((f) => [f.action, f.method, f.confirm])).toEqual([
      ['export.run', 'POST', true],
      ['export.list', 'GET', false],
    ]);
    expect(forms[0].description).toBe('Export the current project to PDF');
  });

  it('one form per callable endpoint; granted and confirm come from Rust', () => {
    const ep = (action: string, method: 'GET' | 'POST', over: Partial<PluginEndpoint> = {}): PluginEndpoint => ({
      action, path: `/uadp/v1/${action}`, method, scope: null, scopes: [], granted: true, confirm: false,
      description: null, bodyParams: null, ...over,
    });
    const forms = genericForms({
      actions: ['a.get', 'b.post', 'c.write'],
      endpoints: [
        ep('a.get', 'GET'),
        // A POST Rust does not mark as a persistent write runs without a prompt.
        ep('b.post', 'POST', { bodyParams: { y: 'string', n: 3 } }),
        ep('c.write', 'POST', { confirm: true, granted: false, scopes: ['x:write'] }),
        // Listed but not callable: not offered.
        ep('d.gone', 'GET'),
      ],
    });
    expect(forms.map((f) => [f.action, f.fields.length, f.confirm, f.granted])).toEqual([
      ['a.get', 0, false, true],
      ['b.post', 2, false, true],
      ['c.write', 0, true, false],
    ]);
    expect(forms[2].scopes).toEqual(['x:write']);
  });
});

describe('buildParams', () => {
  const [run] = genericForms(fixtureGenericSummary());

  it('coerces and leaves empty optionals out', () => {
    expect(buildParams(run, { format: 'html', path: ' /tmp/out ', pages: '3', open_after: true })).toEqual({
      ok: true,
      params: { format: 'html', path: '/tmp/out', pages: 3, open_after: true },
    });
    expect(buildParams(run, { format: 'pdf', path: 'x', pages: '' })).toEqual({ ok: true, params: { format: 'pdf', path: 'x' } });
  });

  it('names what is missing or invalid', () => {
    expect(buildParams(run, { format: 'docx', pages: 'many' })).toEqual({ ok: false, missing: ['path'], invalid: ['format', 'pages'] });
  });
});

describe('resultObjects', () => {
  it('reads a UadpResponse, a bare object and refuses the rest', () => {
    const a = { uadp_type: 'uadp:download', id: '1' };
    expect(resultObjects({ items: [a, { nope: 1 }], cursor: null })).toEqual([a]);
    expect(resultObjects(a)).toEqual([a]);
    expect(resultObjects({ accepted: true })).toEqual([]);
    expect(resultObjects('x')).toEqual([]);
  });
});
