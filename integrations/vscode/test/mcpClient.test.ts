import { describe, expect, it } from 'vitest';

import { McpClient, fileUri } from '../src/mcp/client';

function harness() {
  const sent: Record<string, unknown>[] = [];
  let closed = false;
  const client = new McpClient(
    { write: (l) => sent.push(JSON.parse(l) as Record<string, unknown>), close: () => (closed = true) },
    [{ uri: 'file:///w/app', name: 'app' }],
    { name: 'astral-vscode', version: '0.1.0' },
  );
  const reply = (msg: unknown) => client.receive(`${JSON.stringify(msg)}\n`);
  return { client, sent, reply, isClosed: () => closed };
}

describe('McpClient', () => {
  it('initializes, answers roots/list with the project and calls a tool', async () => {
    const { client, sent, reply } = harness();
    const init = client.initialize();
    expect(sent[0]).toMatchObject({ method: 'initialize', params: { capabilities: { roots: {} }, clientInfo: { name: 'astral-vscode' } } });
    reply({ jsonrpc: '2.0', id: sent[0].id, result: { protocolVersion: '2025-06-18', capabilities: {} } });
    await init;
    expect(sent[1]).toEqual({ jsonrpc: '2.0', method: 'notifications/initialized' });

    const call = client.callTool('test_open_in_astral', { id: 'login', project: '/w/app' });
    expect(sent[2]).toMatchObject({ method: 'tools/call', params: { name: 'test_open_in_astral', arguments: { id: 'login', project: '/w/app' } } });
    // The server asks for roots while handling the call.
    reply({ jsonrpc: '2.0', id: 0, method: 'roots/list' });
    expect(sent[3]).toEqual({ jsonrpc: '2.0', id: 0, result: { roots: [{ uri: 'file:///w/app', name: 'app' }] } });
    reply({ jsonrpc: '2.0', id: sent[2].id, result: { content: [{ type: 'text', text: '{"opened":"login"}' }] } });
    await expect(call).resolves.toEqual({ isError: false, text: '{"opened":"login"}', structured: undefined });
  });

  it('surfaces tool and JSON-RPC errors', async () => {
    const { client, sent, reply } = harness();
    const a = client.callTool('test_open_in_astral', { id: 'x' });
    reply({ jsonrpc: '2.0', id: sent[0].id, result: { isError: true, content: [{ type: 'text', text: 'no test x' }] } });
    await expect(a).resolves.toMatchObject({ isError: true, text: 'no test x' });
    const b = client.callTool('t', {});
    reply({ jsonrpc: '2.0', id: sent[1].id, error: { code: -32000, message: 'Astral is not running' } });
    await expect(b).rejects.toThrow('Astral is not running');
  });

  it('rejects pending calls when the server exits', async () => {
    const { client } = harness();
    const p = client.callTool('t', {});
    client.onClose('astral-mcp exited with code 1');
    await expect(p).rejects.toThrow('exited with code 1');
  });

  it('refuses server requests it does not implement', () => {
    const { sent, reply } = harness();
    reply({ jsonrpc: '2.0', id: 'a', method: 'sampling/createMessage', params: {} });
    expect(sent[0]).toMatchObject({ id: 'a', error: { code: -32601 } });
  });
});

describe('fileUri', () => {
  it('encodes paths', () => {
    expect(fileUri('/w/my app')).toBe('file:///w/my%20app');
    expect(fileUri('C:\\w\\app')).toBe('file:///C:/w/app');
  });
});
