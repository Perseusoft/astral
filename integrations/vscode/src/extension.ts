// Astral Tests for VS Code (and Open VSX editors): Test Explorer over
// `astral-test`, env picker, CodeLens, report viewer and MCP registration.

import { existsSync } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';

import { runCollect } from './cli/process';
import { parseTestHeader } from './model/discovery';
import { openInAstral } from './mcp/openInAstral';
import { AstralCodeLens, TEST_FILE_SELECTOR } from './vscode/codelens';
import { AstralTests } from './vscode/controller';
import { EnvPicker } from './vscode/envPicker';
import { registerMcpProvider, setupMcp } from './vscode/mcp';
import { MissingBinaryError, Projects, findBinary, reportMissingBinary } from './vscode/projects';
import { openReportExternally, showReport } from './vscode/reportView';

interface TestRef {
  root: string;
  testId: string;
  name?: string;
}

export function activate(context: vscode.ExtensionContext): void {
  const log = vscode.window.createOutputChannel('Astral');
  const storage = context.storageUri ?? context.globalStorageUri;
  const projects = new Projects(log);
  const envs = new EnvPicker(context.workspaceState, projects);
  const tests = new AstralTests(projects, envs, log, storage);
  const version = String((context.extension.packageJSON as { version?: string }).version ?? '0.0.0');
  context.subscriptions.push(log, projects, envs, tests);

  const mcpRegistered = registerMcpProvider(context, log);

  /** A test from a command argument: a TestItem, a file Uri, or the active editor. */
  const testRef = async (arg: unknown): Promise<TestRef | undefined> => {
    if (arg && typeof arg === 'object' && 'id' in arg && 'children' in arg) {
      const n = tests.node(arg as vscode.TestItem);
      if (n?.kind === 'test' && n.testId) return { root: n.root, testId: n.testId, name: n.label };
      return undefined;
    }
    const uri = arg instanceof vscode.Uri ? arg : vscode.window.activeTextEditor?.document.uri;
    if (!uri) return undefined;
    const doc = await vscode.workspace.openTextDocument(uri);
    const header = parseTestHeader(doc.lineAt(0).text);
    let project = projects.forFile(uri.fsPath);
    if (!header) return undefined;
    if (!project?.listing) {
      const root = uri.fsPath.replace(/[\\/]\.astral[\\/]tests[\\/][^\\/]+$/, '');
      if (root !== uri.fsPath) project = await projects.refresh(root);
    }
    if (!project) return undefined;
    return { root: project.root, testId: header.id, name: header.name };
  };

  const pickTestWithReport = async (): Promise<TestRef | undefined> => {
    const withReports = tests.lastResults().filter((r) => r.reportHtml);
    if (withReports.length === 0) return undefined;
    const p = await vscode.window.showQuickPick(
      withReports.map((r) => ({ label: r.testId, description: r.status, detail: r.reportHtml, ref: { root: r.root, testId: r.testId } })),
      { title: vscode.l10n.t('Astral: report of…') },
    );
    return p?.ref;
  };

  /** The report.html of a test's last run (this session's, else the one on disk). */
  const reportOf = (ref: TestRef): string | undefined => {
    const last = tests.lastResult(ref.root, ref.testId)?.reportHtml;
    if (last && existsSync(last)) return last;
    const onDisk = path.join(tests.outDir(ref.root), ref.testId, 'report.html');
    return existsSync(onDisk) ? onDisk : undefined;
  };

  const withReport = async (arg: unknown, f: (file: string, ref: TestRef) => unknown): Promise<void> => {
    const ref = (await testRef(arg)) ?? (await pickTestWithReport());
    if (!ref) {
      void vscode.window.showInformationMessage(vscode.l10n.t('No Astral report yet: run a test first.'));
      return;
    }
    const file = reportOf(ref);
    if (!file) {
      void vscode.window.showInformationMessage(vscode.l10n.t('No report for {0} yet: run it first.', ref.testId));
      return;
    }
    await f(file, ref);
  };

  context.subscriptions.push(
    vscode.languages.registerCodeLensProvider(TEST_FILE_SELECTOR, new AstralCodeLens()),

    vscode.commands.registerCommand('astral.refresh', () => projects.discover()),
    vscode.commands.registerCommand('astral.pickEnv', () => envs.pick()),

    vscode.commands.registerCommand('astral.runFile', async (arg?: unknown) => {
      const ref = await testRef(arg);
      if (!ref) {
        void vscode.window.showWarningMessage(vscode.l10n.t('This file is not a saved Astral test (no astral-test header).'));
        return;
      }
      const items = tests.itemsForTest(ref.root, ref.testId);
      if (items.length === 0) {
        void vscode.window.showWarningMessage(vscode.l10n.t('{0} is not in the Astral project listing (see the Astral output).', ref.testId));
        return;
      }
      await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: vscode.l10n.t('Astral: running {0}', ref.testId), cancellable: true },
        (_p, token) => tests.run(new vscode.TestRunRequest([items[0]], undefined, tests.runProfile), token, undefined),
      );
    }),

    vscode.commands.registerCommand('astral.openReport', (arg?: unknown) =>
      withReport(arg, (file, ref) => showReport(file, vscode.l10n.t('Astral report: {0}', ref.name ?? ref.testId))),
    ),
    vscode.commands.registerCommand('astral.openReportExternal', (arg?: unknown) => withReport(arg, (file) => openReportExternally(file))),

    vscode.commands.registerCommand('astral.openInAstral', async (arg?: unknown) => {
      const ref = await testRef(arg);
      if (!ref) {
        void vscode.window.showWarningMessage(vscode.l10n.t('This file is not a saved Astral test (no astral-test header).'));
        return;
      }
      let bin: string;
      try {
        bin = findBinary('astral-mcp');
      } catch (e) {
        if (e instanceof MissingBinaryError) return reportMissingBinary(e);
        throw e;
      }
      const listing = projects.get(ref.root)?.listing;
      const env = listing ? envs.picked(listing) : undefined;
      try {
        const r = await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: vscode.l10n.t('Opening {0} in Astral…', ref.testId) }, () =>
          openInAstral(bin, { root: ref.root, testId: ref.testId, env }, version),
        );
        if (r.isError) throw new Error(r.text || 'test_open_in_astral failed');
        void vscode.window.showInformationMessage(vscode.l10n.t('{0} is open in Astral, paused: press Play there to watch it run.', ref.name ?? ref.testId));
      } catch (e) {
        const text = e instanceof Error ? e.message : String(e);
        log.appendLine(`[open] ${ref.testId}: ${text}`);
        void vscode.window.showErrorMessage(vscode.l10n.t('Could not open {0} in Astral: {1}', ref.testId, text));
      }
    }),

    vscode.commands.registerCommand('astral.doctor', async () => {
      let bin: string;
      try {
        bin = findBinary('astral-test');
      } catch (e) {
        if (e instanceof MissingBinaryError) {
          log.appendLine(`[doctor] ${e.message} ${e.hint}\n  searched: ${e.searched.join(', ')}`);
          log.show(true);
          return reportMissingBinary(e);
        }
        throw e;
      }
      log.show(true);
      const roots = projects.all().map((p) => p.root);
      const targets = roots.length ? roots : (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath);
      if (targets.length === 0) targets.push('.');
      for (const root of targets) {
        log.appendLine(`[doctor] ${bin} doctor ${root}`);
        const r = await runCollect(bin, ['doctor', root], root === '.' ? undefined : root);
        log.appendLine(r.stdout.trimEnd());
        if (r.stderr.trim()) log.appendLine(r.stderr.trimEnd());
        log.appendLine(`[doctor] exit ${r.code ?? '?'}`);
      }
    }),

    vscode.commands.registerCommand('astral.setupMcp', () => setupMcp(log, mcpRegistered)),

    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('astral.testBinary')) {
        projects.resetMissingReport();
        void projects.discover();
      }
    }),
  );

  void projects.discover();
}

export function deactivate(): void {
  // Runs are cancelled through their tokens; nothing else to tear down.
}
