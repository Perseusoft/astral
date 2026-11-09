// Projects in the workspace: every folder with `.astral/config.json`, listed
// with `astral-test list --json` and refreshed when the config or a test
// file changes.

import * as vscode from 'vscode';

import { resolveBinary, installHint, type BinaryName } from '../cli/binary';
import { parseListing } from '../cli/ndjson';
import { nodeLookupEnv, runCollect } from '../cli/process';
import type { Listing } from '../cli/types';
import { projectRootOf, projectRootOfFile } from '../model/discovery';

const INSTALL_GUIDE = 'https://github.com/Perseusoft/astral/blob/main/docs/Astral_Test_Runner.md#instalaci%C3%B3n';

export interface ProjectState {
  root: string;
  listing?: Listing;
  /** Why it could not be listed. */
  error?: string;
}

export class MissingBinaryError extends Error {
  constructor(
    readonly binary: BinaryName,
    readonly searched: string[],
    readonly settingInvalid?: string,
  ) {
    super(
      settingInvalid
        ? vscode.l10n.t('{0} not found at {1} (setting {2}).', binary, settingInvalid, binary === 'astral-test' ? 'astral.testBinary' : 'astral.mcpBinary')
        : vscode.l10n.t('{0} was not found on the PATH or in the usual install folders.', binary),
    );
  }
  get hint(): string {
    return installHint(this.binary);
  }
}

/** The configured (or found) binary, or throws MissingBinaryError. */
export function findBinary(name: BinaryName): string {
  const key = name === 'astral-test' ? 'testBinary' : 'mcpBinary';
  const setting = vscode.workspace.getConfiguration('astral').get<string>(key) ?? '';
  const r = resolveBinary(name, setting, nodeLookupEnv());
  if (!r.path) throw new MissingBinaryError(name, r.searched, r.settingInvalid);
  return r.path;
}

/** Tell the user a binary is missing, with what to do. */
export async function reportMissingBinary(e: MissingBinaryError): Promise<void> {
  const settings = vscode.l10n.t('Open Settings');
  const guide = vscode.l10n.t('Install Guide');
  const pick = await vscode.window.showErrorMessage(`${e.message} ${e.hint}`, settings, guide);
  if (pick === settings) await vscode.commands.executeCommand('workbench.action.openSettings', e.binary === 'astral-test' ? 'astral.testBinary' : 'astral.mcpBinary');
  if (pick === guide) await vscode.env.openExternal(vscode.Uri.parse(INSTALL_GUIDE));
}

export class Projects implements vscode.Disposable {
  private readonly states = new Map<string, ProjectState>();
  private readonly emitter = new vscode.EventEmitter<string | undefined>();
  /** Fires with a root when one project changed, undefined for all. */
  readonly onDidChange = this.emitter.event;
  private readonly disposables: vscode.Disposable[] = [];
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private missingReported = false;

  constructor(private readonly log: vscode.OutputChannel) {
    const configWatcher = vscode.workspace.createFileSystemWatcher('**/.astral/config.json');
    const testWatcher = vscode.workspace.createFileSystemWatcher('**/.astral/tests/*.astral.js');
    const onConfig = (uri: vscode.Uri): void => {
      const root = projectRootOf(uri.fsPath);
      if (root) this.schedule(root);
    };
    const onTest = (uri: vscode.Uri): void => {
      const root = projectRootOfFile(uri.fsPath);
      if (root && this.states.has(root)) this.schedule(root);
    };
    configWatcher.onDidCreate(onConfig);
    configWatcher.onDidChange(onConfig);
    configWatcher.onDidDelete((uri) => {
      const root = projectRootOf(uri.fsPath);
      if (root && this.states.delete(root)) this.emitter.fire(root);
    });
    testWatcher.onDidCreate(onTest);
    testWatcher.onDidChange(onTest);
    testWatcher.onDidDelete(onTest);
    this.disposables.push(configWatcher, testWatcher, this.emitter, vscode.workspace.onDidChangeWorkspaceFolders(() => void this.discover()));
  }

  all(): ProjectState[] {
    return [...this.states.values()].sort((a, b) => a.root.localeCompare(b.root));
  }

  get(root: string): ProjectState | undefined {
    return this.states.get(root);
  }

  /** The project a file belongs to. */
  forFile(path: string): ProjectState | undefined {
    const root = projectRootOfFile(path);
    if (root && this.states.has(root)) return this.states.get(root);
    return this.all().find((p) => path.startsWith(p.root + '/') || path.startsWith(p.root + '\\'));
  }

  private schedule(root: string): void {
    clearTimeout(this.timers.get(root));
    this.timers.set(
      root,
      setTimeout(() => {
        this.timers.delete(root);
        void this.refresh(root);
      }, 300),
    );
  }

  /** Find every project in the workspace and list them. */
  async discover(): Promise<void> {
    const found = await vscode.workspace.findFiles('**/.astral/config.json', '{**/node_modules/**,**/target/**,**/.git/**}');
    const roots = new Set(found.map((u) => projectRootOf(u.fsPath)).filter((r): r is string => !!r));
    for (const r of [...this.states.keys()]) if (!roots.has(r)) this.states.delete(r);
    await Promise.all([...roots].map((r) => this.refresh(r, false)));
    this.emitter.fire(undefined);
  }

  /** List one project again. */
  async refresh(root: string, fire = true): Promise<ProjectState> {
    const state: ProjectState = { root };
    try {
      const bin = findBinary('astral-test');
      const r = await runCollect(bin, ['list', root, '--json'], root);
      if (r.error) throw r.error;
      if (r.code !== 0) throw new Error(r.stderr.trim() || r.stdout.trim() || vscode.l10n.t('astral-test list exited with code {0}', String(r.code)));
      state.listing = parseListing(r.stdout);
    } catch (e) {
      state.error = e instanceof Error ? e.message : String(e);
      if (e instanceof MissingBinaryError) {
        state.error = `${e.message} ${e.hint}`;
        if (!this.missingReported) {
          this.missingReported = true;
          void reportMissingBinary(e);
        }
      }
      this.log.appendLine(`[list] ${root}: ${state.error}`);
    }
    this.states.set(root, state);
    if (fire) this.emitter.fire(root);
    return state;
  }

  /** Forget that the missing binary was reported (the setting changed). */
  resetMissingReport(): void {
    this.missingReported = false;
  }

  dispose(): void {
    for (const t of this.timers.values()) clearTimeout(t);
    this.disposables.forEach((d) => d.dispose());
  }
}
