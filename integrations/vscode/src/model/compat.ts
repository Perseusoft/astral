// Editor compatibility decisions, without VS Code: which engine version has
// which API, and which `astral-mcp setup --client` a fork corresponds to.

/** `a >= b` for dotted versions (`1.101.0-insider` compares as 1.101.0). */
export function versionAtLeast(a: string, b: string): boolean {
  const parse = (v: string): number[] => v.split(/[-+]/)[0].split('.').map((n) => Number.parseInt(n, 10) || 0);
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return d > 0;
  }
  return true;
}

/**
 * `vscode.lm.registerMcpServerDefinitionProvider` and
 * `McpStdioServerDefinition` were finalised in VS Code 1.101 (May 2025).
 * Forks report the VS Code version they are based on; some ship it without
 * the API, so the extension also checks that the functions exist.
 */
export const MCP_PROVIDER_API_VERSION = '1.101.0';

export type McpSetupClient = 'vscode' | 'cursor' | 'windsurf' | 'antigravity';

/** The `astral-mcp setup --client` for the editor (`vscode.env.appName`). */
export function mcpClientFor(appName: string): McpSetupClient {
  const n = appName.toLowerCase();
  if (n.includes('cursor')) return 'cursor';
  if (n.includes('windsurf')) return 'windsurf';
  if (n.includes('antigravity')) return 'antigravity';
  return 'vscode';
}
