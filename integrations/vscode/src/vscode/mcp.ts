// The astral-mcp server for the editor's agent. In VS Code >= 1.101 it is
// registered with the MCP server definition provider API (no file written);
// elsewhere (older engines, forks without the API) `Astral: Set Up MCP`
// runs `astral-mcp setup --client <editor> --project <folder>`.

import * as vscode from 'vscode';

import { runCollect } from '../cli/process';
import { MCP_PROVIDER_API_VERSION, mcpClientFor, versionAtLeast } from '../model/compat';
import { MissingBinaryError, findBinary, reportMissingBinary } from './projects';

// The API is newer than the @types/vscode this extension compiles against
// (engines ^1.85 for the forks), so it is typed here and feature-detected.
type McpStdioServerDefinitionCtor = new (label: string, command: string, args?: string[], env?: Record<string, string | number | null>, version?: string) => object;

interface McpServerDefinitionProvider {
  onDidChangeMcpServerDefinitions?: vscode.Event<void>;
  provideMcpServerDefinitions(token: vscode.CancellationToken): vscode.ProviderResult<object[]>;
}

interface LmWithMcp {
  registerMcpServerDefinitionProvider?: (id: string, provider: McpServerDefinitionProvider) => vscode.Disposable;
}

export const MCP_PROVIDER_ID = 'astral.mcp';

/** The provider API, when this editor has it. */
function mcpApi(): { register: NonNullable<LmWithMcp['registerMcpServerDefinitionProvider']>; Stdio: McpStdioServerDefinitionCtor } | undefined {
  if (!versionAtLeast(vscode.version, MCP_PROVIDER_API_VERSION)) return undefined;
  const api = vscode as unknown as { lm?: LmWithMcp; McpStdioServerDefinition?: McpStdioServerDefinitionCtor };
  const register = api.lm?.registerMcpServerDefinitionProvider;
  const Stdio = api.McpStdioServerDefinition;
  if (typeof register !== 'function' || typeof Stdio !== 'function') return undefined;
  return { register: register.bind(api.lm), Stdio };
}

/** Register the provider if possible. Returns whether it was. */
export function registerMcpProvider(context: vscode.ExtensionContext, log: vscode.OutputChannel): boolean {
  const api = mcpApi();
  if (!api) {
    log.appendLine(`[mcp] ${vscode.env.appName} ${vscode.version}: no MCP server definition provider API; use "Astral: Set Up MCP".`);
    return false;
  }
  const changed = new vscode.EventEmitter<void>();
  const version = String((context.extension.packageJSON as { version?: string }).version ?? '0.0.0');
  context.subscriptions.push(
    changed,
    vscode.workspace.onDidChangeConfiguration((e) => e.affectsConfiguration('astral.mcpBinary') && changed.fire()),
    api.register(MCP_PROVIDER_ID, {
      onDidChangeMcpServerDefinitions: changed.event,
      provideMcpServerDefinitions: () => {
        try {
          // No env and no args: the bridge authenticates with the app's
          // local socket token at run time; nothing secret is configured here.
          return [new api.Stdio('Astral', findBinary('astral-mcp'), [], {}, version)];
        } catch (e) {
          log.appendLine(`[mcp] ${e instanceof Error ? e.message : String(e)}`);
          return [];
        }
      },
    }),
  );
  log.appendLine(`[mcp] registered the Astral MCP server provider (${vscode.env.appName} ${vscode.version}).`);
  return true;
}

/** `Astral: Set Up MCP`: write the editor's MCP config with `astral-mcp setup`. */
export async function setupMcp(log: vscode.OutputChannel, providerRegistered: boolean): Promise<void> {
  if (providerRegistered) {
    const write = vscode.l10n.t('Write .vscode/mcp.json anyway');
    const pick = await vscode.window.showInformationMessage(
      vscode.l10n.t('This editor already lists the Astral MCP server through the extension (MCP: List Servers). Writing a project config as well is only needed to share it with others.'),
      write,
    );
    if (pick !== write) return;
  }
  let bin: string;
  try {
    bin = findBinary('astral-mcp');
  } catch (e) {
    if (e instanceof MissingBinaryError) return reportMissingBinary(e);
    throw e;
  }
  const folders = vscode.workspace.workspaceFolders ?? [];
  if (folders.length === 0) {
    void vscode.window.showWarningMessage(vscode.l10n.t('Open a folder first: the MCP config is written to the project.'));
    return;
  }
  const folder =
    folders.length === 1 ? folders[0] : await vscode.window.showWorkspaceFolderPick({ placeHolder: vscode.l10n.t('Project to set up') });
  if (!folder) return;
  const client = mcpClientFor(vscode.env.appName);
  const args = ['setup', '--client', client, '--project', folder.uri.fsPath];
  log.appendLine(`[mcp] ${bin} ${args.join(' ')}`);
  const r = await runCollect(bin, args, folder.uri.fsPath);
  log.appendLine(r.stdout.trimEnd());
  if (r.stderr.trim()) log.appendLine(r.stderr.trimEnd());
  if (r.code === 0) {
    void vscode.window.showInformationMessage(vscode.l10n.t('Astral MCP server set up for {0} ({1}).', folder.name, client));
  } else {
    log.show(true);
    void vscode.window.showErrorMessage(vscode.l10n.t('astral-mcp setup failed (exit {0}). See the Astral output.', String(r.code)));
  }
}
