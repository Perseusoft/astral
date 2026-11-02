import { describe, expect, it } from 'vitest';

import {
  canonicalProjectId,
  isDefaultProfile,
  parseTabProfile,
  projectIdFromName,
  sameProfile,
  webHostOf,
} from './browser-profile';

/**
 * The UI's mirror of `browser_profile.rs` `validate_project_id`, and the
 * reading of persisted profiles. Rust re-validates every id; these only decide
 * what the UI offers and what a saved session can bring back.
 */
describe('project ids', () => {
  it('accepts what Rust accepts, canonically lowercase', () => {
    expect(canonicalProjectId('MyApp')).toBe('myapp');
    expect(canonicalProjectId(' shop.staging_2-b ')).toBe('shop.staging_2-b');
    expect(canonicalProjectId('a'.repeat(64))).toBe('a'.repeat(64));
  });

  it('refuses what Rust refuses', () => {
    for (const bad of ['', '   ', '-lead', '.dot', 'a b', 'a/b', '../x', 'é', 'a'.repeat(65)]) {
      expect(canonicalProjectId(bad), bad).toBeNull();
    }
  });

  it('derives an id from a typed name', () => {
    expect(projectIdFromName('My App (staging)')).toBe('my-app-staging');
    expect(projectIdFromName('Café Olé')).toBe('cafe-ole');
    expect(projectIdFromName('  --x--  ')).toBe('x');
    expect(projectIdFromName('!!!')).toBeNull();
    expect(projectIdFromName('x'.repeat(100))!.length).toBe(64);
  });
});

describe('profiles', () => {
  it('default is the absence of a profile too', () => {
    expect(isDefaultProfile(undefined)).toBe(true);
    expect(isDefaultProfile({ kind: 'default' })).toBe(true);
    expect(isDefaultProfile({ kind: 'ephemeral' })).toBe(false);
  });

  it('compares project ids canonically and ignores labels', () => {
    expect(sameProfile({ kind: 'project', id: 'Shop', label: 'A' }, { kind: 'project', id: 'shop' })).toBe(true);
    expect(sameProfile(undefined, { kind: 'default' })).toBe(true);
    expect(sameProfile({ kind: 'ephemeral' }, { kind: 'default' })).toBe(false);
  });

  it('reads persisted values defensively', () => {
    expect(parseTabProfile({ kind: 'project', id: 'Shop', label: ' Shop ' })).toEqual({ kind: 'project', id: 'shop', label: 'Shop' });
    expect(parseTabProfile({ kind: 'project', id: 'shop' })).toEqual({ kind: 'project', id: 'shop' });
    expect(parseTabProfile({ kind: 'ephemeral' })).toEqual({ kind: 'ephemeral' });
    expect(parseTabProfile({ kind: 'project', id: '../etc' })).toBeUndefined();
    expect(parseTabProfile({ kind: 'default' })).toBeUndefined();
    expect(parseTabProfile('project')).toBeUndefined();
    expect(parseTabProfile(null)).toBeUndefined();
  });
});

describe('webHostOf', () => {
  it('is the host of http(s) pages only, like Rust host_of', () => {
    expect(webHostOf('https://app.example.com/x?y')).toBe('app.example.com');
    expect(webHostOf('http://localhost:3000/')).toBe('localhost');
    expect(webHostOf('about:blank')).toBeNull();
    expect(webHostOf('astral://x')).toBeNull();
    expect(webHostOf('not a url')).toBeNull();
    expect(webHostOf(null)).toBeNull();
  });
});
