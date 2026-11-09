// "Open in Astral": ask the running app to show a saved test in its Tests
// panel (loaded and paused; nothing runs until the user presses Play),
// through `astral-mcp` and the app's `test_open_in_astral` MCP tool.

import { spawn } from 'node:child_process';
import { basename } from 'node:path';
import { StringDecoder } from 'node:string_decoder';

import { McpClient, McpError, fileUri, type ToolResult } from './client';

export interface OpenRequest {
  root: string;
  testId: string;
  env?: string;
}

export async function openInAstral(mcpBinary: string, req: OpenRequest, version: string, timeoutMs = 20_000): Promise<ToolResult> {
  const child = spawn(mcpBinary, [], { stdio: ['pipe', 'pipe', 'pipe'], env: process.env, windowsHide: true });
  let stderr = '';
  const client = new McpClient(
    {
      write: (l) => child.stdin.write(l),
      close: () => {
        child.stdin.end();
        setTimeout(() => child.kill(), 2000).unref();
      },
    },
    [{ uri: fileUri(req.root), name: basename(req.root) }],
    { name: 'astral-vscode', version },
  );
  const dec = new StringDecoder('utf8');
  child.stdout.on('data', (b: Buffer) => client.receive(dec.write(b)));
  child.stderr.on('data', (b: Buffer) => (stderr = (stderr + b.toString('utf8')).slice(-2000)));
  child.on('error', (e) => client.onClose(`could not start astral-mcp: ${e.message}`));
  child.on('close', (code) => client.onClose(stderr.trim() || `astral-mcp exited with code ${code ?? '?'}`));

  const timer = new Promise<never>((_, reject) => setTimeout(() => reject(new McpError('Astral did not answer in time')), timeoutMs).unref());
  try {
    return await Promise.race([
      (async () => {
        await client.initialize();
        const args: Record<string, unknown> = { id: req.testId, project: req.root };
        if (req.env) args.env = req.env;
        return client.callTool('test_open_in_astral', args);
      })(),
      timer,
    ]);
  } finally {
    client.close();
  }
}
