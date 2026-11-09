// A minimal MCP client over stdio (newline-delimited JSON-RPC), enough to
// call one tool on the running Astral through `astral-mcp`. "Open in Astral"
// uses the app's existing `test_open_in_astral` tool: the app has no deep
// link for tests, and this is how agents already ask it to show one.
//
// The client advertises `roots` and answers `roots/list` with the project, so
// Astral resolves the test in the right project (it uses an MCP client's
// roots that hold `.astral/`).

import { LineSplitter } from '../cli/ndjson';

export const MCP_PROTOCOL_VERSION = '2025-06-18';

export interface Transport {
  write(line: string): void;
  close(): void;
}

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
}

export class McpError extends Error {
  constructor(
    message: string,
    readonly code?: number,
  ) {
    super(message);
  }
}

export interface ToolResult {
  isError: boolean;
  text: string;
  structured?: unknown;
}

export class McpClient {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly split = new LineSplitter();
  private closed = false;

  constructor(
    private readonly transport: Transport,
    private readonly roots: { uri: string; name: string }[],
    private readonly clientInfo = { name: 'astral-vscode', version: '0.0.0' },
  ) {}

  /** Feed stdout data from the server. */
  receive(chunk: string): void {
    for (const line of this.split.push(chunk)) this.onLine(line);
  }

  /** The server went away. */
  onClose(reason: string): void {
    this.closed = true;
    for (const p of this.pending.values()) p.reject(new McpError(reason));
    this.pending.clear();
  }

  private onLine(line: string): void {
    let msg: Record<string, unknown>;
    try {
      const v: unknown = JSON.parse(line);
      if (typeof v !== 'object' || v === null) return;
      msg = v as Record<string, unknown>;
    } catch {
      return;
    }
    // A request from the server.
    if (typeof msg.method === 'string' && msg.id !== undefined) {
      if (msg.method === 'roots/list') this.send({ jsonrpc: '2.0', id: msg.id, result: { roots: this.roots } });
      else if (msg.method === 'ping') this.send({ jsonrpc: '2.0', id: msg.id, result: {} });
      else this.send({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `method not supported: ${msg.method}` } });
      return;
    }
    if (typeof msg.id !== 'number') return; // Notifications: ignored.
    const p = this.pending.get(msg.id);
    if (!p) return;
    this.pending.delete(msg.id);
    const err = msg.error as { code?: number; message?: string } | undefined;
    if (err) p.reject(new McpError(err.message ?? 'MCP error', err.code));
    else p.resolve(msg.result);
  }

  private send(msg: unknown): void {
    if (!this.closed) this.transport.write(`${JSON.stringify(msg)}\n`);
  }

  request(method: string, params: unknown): Promise<unknown> {
    if (this.closed) return Promise.reject(new McpError('the MCP server is not running'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.send({ jsonrpc: '2.0', id, method, params });
    });
  }

  async initialize(): Promise<void> {
    await this.request('initialize', { protocolVersion: MCP_PROTOCOL_VERSION, capabilities: { roots: { listChanged: false } }, clientInfo: this.clientInfo });
    this.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
    const r = (await this.request('tools/call', { name, arguments: args })) as { content?: { type: string; text?: string }[]; isError?: boolean; structuredContent?: unknown } | undefined;
    const text = (r?.content ?? [])
      .filter((c) => c.type === 'text' && typeof c.text === 'string')
      .map((c) => c.text)
      .join('\n');
    return { isError: r?.isError === true, text, structured: r?.structuredContent };
  }

  close(): void {
    this.closed = true;
    this.transport.close();
  }
}

/** `file://` URI of a local path (roots/list). */
export function fileUri(path: string): string {
  const p = path.replace(/\\/g, '/');
  const withSlash = p.startsWith('/') ? p : `/${p}`;
  return `file://${encodeURI(withSlash).replace(/[?#]/g, encodeURIComponent)}`;
}
