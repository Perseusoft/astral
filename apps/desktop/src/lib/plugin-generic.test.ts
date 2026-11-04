import { describe, expect, it } from 'vitest';
import { buildParams, genericForms, parseParamType, resultObjects } from './plugin-generic';
import { fixtureGenericSummary } from './plugin-fixtures';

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

  it('skips deprecated endpoints and those without body_params', () => {
    const forms = genericForms({
      actions: [],
      endpoints: [
        { path: '/a', method: 'POST', bodyParams: { x: 'string' }, deprecated: true },
        { path: '/b', method: 'GET' },
        { path: '/c', method: 'POST', body_params: { y: 'string' } },
      ],
    });
    expect(forms.map((f) => f.action)).toEqual(['/c']);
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
