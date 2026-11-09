import { describe, expect, it } from 'vitest';

import { MCP_PROVIDER_API_VERSION, mcpClientFor, versionAtLeast } from '../src/model/compat';

describe('versionAtLeast', () => {
  it('compares dotted versions', () => {
    expect(versionAtLeast('1.101.0', MCP_PROVIDER_API_VERSION)).toBe(true);
    expect(versionAtLeast('1.105.2-insider', MCP_PROVIDER_API_VERSION)).toBe(true);
    expect(versionAtLeast('1.99.3', MCP_PROVIDER_API_VERSION)).toBe(false);
    expect(versionAtLeast('2.0', '1.101.0')).toBe(true);
  });
});

describe('mcpClientFor', () => {
  it('maps the editor to its astral-mcp setup client', () => {
    expect(mcpClientFor('Visual Studio Code')).toBe('vscode');
    expect(mcpClientFor('Cursor')).toBe('cursor');
    expect(mcpClientFor('Windsurf')).toBe('windsurf');
    expect(mcpClientFor('Antigravity')).toBe('antigravity');
    expect(mcpClientFor('VSCodium')).toBe('vscode');
  });
});
