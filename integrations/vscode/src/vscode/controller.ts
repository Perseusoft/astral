// The Test Explorer: items from the project listings, and two run profiles
// (Run with the configured engine, Run with screenshots = `--engine cdp`)
// that drive `astral-test run --reporter json` and map its NDJSON.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';

import { parseEventLine } from '../cli/ndjson';
import { displayCommand, runStreaming } from '../cli/process';
import type { Listing } from '../cli/types';
import { buildTree, testNodes, type TreeNode } from '../model/discovery';
import { RunMapper, type MessageSpec, type RunSink, type SourceLocation, type TestResult } from '../model/mapping';
import { buildRunArgs, planRun, type Engine, type Selection } from '../model/runPlan';
import type { EnvPicker } from './envPicker';
import { MissingBinaryError, findBinary, reportMissingBinary, type Projects } from './projects';

export const CONTROLLER_ID = 'astral';

export interface LastResult extends TestResult {
  root: string;
}

export class AstralTests implements vscode.Disposable {
  readonly controller = vscode.tests.createTestController(CONTROLLER_ID, 'Astral');
  private readonly nodes = new Map<string, TreeNode>();
  private readonly disposables: vscode.Disposable[] = [];
  /** The last result of each test, by `${root}\0${testId}`. */
  private readonly last = new Map<string, LastResult>();
  readonly runProfile: vscode.TestRunProfile;
  readonly screenshotProfile: vscode.TestRunProfile;

  constructor(
    private readonly projects: Projects,
    private readonly envs: EnvPicker,
    private readonly log: vscode.OutputChannel,
    private readonly storage: vscode.Uri,
  ) {
    this.controller.refreshHandler = async () => {
      await this.projects.discover();
    };
    this.runProfile = this.controller.createRunProfile(vscode.l10n.t('Run'), vscode.TestRunProfileKind.Run, (req, token) => this.run(req, token, undefined), true);
    this.screenshotProfile = this.controller.createRunProfile(vscode.l10n.t('Run with screenshots (cdp)'), vscode.TestRunProfileKind.Run, (req, token) => this.run(req, token, 'cdp'), false);
    this.disposables.push(this.controller, projects.onDidChange((root) => this.sync(root)));
  }

  // ------------------------------------------------------------------ items

  private sync(root: string | undefined): void {
    const states = root ? [this.projects.get(root)].filter((s) => !!s) : this.projects.all();
    if (!root) {
      // Drop projects that are gone.
      const keep = new Set(this.projects.all().map((p) => p.root));
      this.controller.items.forEach((item) => {
        const n = this.nodes.get(item.id);
        if (n && !keep.has(n.root)) this.controller.items.delete(item.id);
      });
    } else if (!this.projects.get(root)) {
      this.controller.items.forEach((item) => {
        if (this.nodes.get(item.id)?.root === root) this.controller.items.delete(item.id);
      });
    }
    for (const s of states) {
      if (!s) continue;
      if (s.listing) {
        this.controller.items.add(this.toItem(buildTree(s.listing, vscode.l10n.t('Ungrouped'))));
      } else {
        const id = `${s.root}::project`;
        const item = this.controller.createTestItem(id, path.basename(s.root), vscode.Uri.file(path.join(s.root, '.astral', 'config.json')));
        item.error = s.error;
        this.nodes.set(id, { id, kind: 'project', label: item.label, root: s.root, children: [] });
        this.controller.items.add(item);
      }
    }
  }

  private toItem(n: TreeNode): vscode.TestItem {
    const uri = n.file ? vscode.Uri.file(n.file) : n.kind === 'project' ? vscode.Uri.file(path.join(n.root, '.astral', 'config.json')) : undefined;
    const item = this.controller.createTestItem(n.id, n.label, uri);
    this.nodes.set(n.id, n);
    item.description = n.description;
    item.sortText = n.sortText;
    if (n.kind === 'test' || n.kind === 'invalid') item.range = new vscode.Range(0, 0, 0, 0);
    if (n.kind === 'invalid') item.error = n.error;
    else if (n.error) item.error = new vscode.MarkdownString().appendText(n.error);
    item.children.replace(n.children.map((c) => this.toItem(c)));
    return item;
  }

  node(item: vscode.TestItem): TreeNode | undefined {
    return this.nodes.get(item.id);
  }

  /** Every test item for a test id in a project. */
  itemsForTest(root: string, testId: string): vscode.TestItem[] {
    const out: vscode.TestItem[] = [];
    const walk = (c: vscode.TestItemCollection): void =>
      c.forEach((i) => {
        const n = this.nodes.get(i.id);
        if (n?.kind === 'test' && n.root === root && n.testId === testId) out.push(i);
        walk(i.children);
      });
    walk(this.controller.items);
    return out;
  }

  lastResult(root: string, testId: string): LastResult | undefined {
    return this.last.get(`${root}\0${testId}`);
  }

  lastResults(): LastResult[] {
    return [...this.last.values()];
  }

  /** The `--out` folder of a project. */
  outDir(root: string): string {
    const h = createHash('sha256').update(root).digest('hex').slice(0, 10);
    const slug = path.basename(root).replace(/[^\w.-]+/g, '-').slice(0, 40) || 'project';
    return path.join(this.storage.fsPath, 'runs', `${slug}-${h}`);
  }

  // -------------------------------------------------------------------- run

  private engine(override: Engine | undefined): Engine {
    if (override) return override;
    const e = vscode.workspace.getConfiguration('astral').get<string>('engine');
    return e === 'lite' || e === 'cdp' ? e : 'auto';
  }

  /** The request, per project: what to run and which items stand for each test. */
  private collect(request: vscode.TestRunRequest): Map<string, { selections: Selection[]; leaves: vscode.TestItem[] }> {
    const excluded = new Set((request.exclude ?? []).map((i) => i.id));
    const include: vscode.TestItem[] = [];
    if (request.include) include.push(...request.include);
    else this.controller.items.forEach((i) => include.push(i));
    const per = new Map<string, { selections: Selection[]; leaves: vscode.TestItem[] }>();
    const leavesOf = (item: vscode.TestItem): vscode.TestItem[] => {
      if (excluded.has(item.id)) return [];
      const n = this.nodes.get(item.id);
      if (n?.kind === 'test') return [item];
      const out: vscode.TestItem[] = [];
      item.children.forEach((c) => out.push(...leavesOf(c)));
      return out;
    };
    for (const item of include) {
      const n = this.nodes.get(item.id);
      if (!n || excluded.has(item.id)) continue;
      const entry = per.get(n.root) ?? { selections: [], leaves: [] };
      per.set(n.root, entry);
      const leaves = leavesOf(item);
      entry.leaves.push(...leaves.filter((l) => !entry.leaves.includes(l)));
      const leafIds = leaves.map((l) => this.nodes.get(l.id)?.testId).filter((x): x is string => !!x);
      const all = testNodes(n).map((t) => t.testId).filter((x): x is string => !!x);
      const partial = leafIds.length !== all.length;
      if (n.kind === 'project' && !partial) entry.selections.push({ kind: 'project' });
      else if (n.kind === 'collection' && n.collectionId) {
        const exclude = all.filter((id) => !leafIds.includes(id));
        entry.selections.push({ kind: 'collection', id: n.collectionId, exclude });
      } else for (const id of leafIds) entry.selections.push({ kind: 'test', id });
    }
    return per;
  }

  private toMessage(item: vscode.TestItem, m: MessageSpec): vscode.TestMessage {
    const msg =
      m.expected !== undefined && m.actual !== undefined
        ? vscode.TestMessage.diff(m.text, m.expected, m.actual)
        : new vscode.TestMessage(m.markdown ? untrustedMarkdown(m.text) : m.text);
    msg.location = m.location ? toLocation(m.location) : item.uri ? new vscode.Location(item.uri, item.range?.start ?? new vscode.Position(0, 0)) : undefined;
    return msg;
  }

  async run(request: vscode.TestRunRequest, token: vscode.CancellationToken, engineOverride: Engine | undefined): Promise<void> {
    const run = this.controller.createTestRun(request);
    const sink: RunSink<vscode.TestItem> = {
      started: (i) => run.started(i),
      passed: (i, d) => run.passed(i, d),
      failed: (i, msgs, d) => run.failed(i, msgs.map((m) => this.toMessage(i, m)), d),
      errored: (i, msgs, d) => run.errored(i, msgs.map((m) => this.toMessage(i, m)), d),
      skipped: (i) => run.skipped(i),
      output: (t, i, loc) => run.appendOutput(t, loc ? toLocation(loc) : undefined, i),
    };
    try {
      const per = this.collect(request);
      let bin: string;
      try {
        bin = findBinary('astral-test');
      } catch (e) {
        if (e instanceof MissingBinaryError) {
          const msg = new vscode.TestMessage(`${e.message} ${e.hint}`);
          for (const { leaves } of per.values()) leaves.forEach((l) => run.errored(l, msg));
          void reportMissingBinary(e);
          return;
        }
        throw e;
      }

      // Plan every project first, so one confirmation covers the request.
      const plans = [...per.entries()].flatMap(([root, { selections, leaves }]) => {
        const listing = this.projects.get(root)?.listing;
        if (!listing) return [];
        const picked = this.envs.picked(listing);
        return [{ root, listing, leaves, plan: planRun(listing, selections, picked) }];
      });
      const protectedRuns = plans.flatMap((p) => p.plan.needsConfirmation);
      if (protectedRuns.length > 0) {
        const envNames = [...new Set(protectedRuns.map((r) => r.env))].join(', ');
        const ok = vscode.l10n.t('Run on protected env');
        const answer = await vscode.window.showWarningMessage(
          vscode.l10n.t('Run {0} readOnly test(s) on protected env {1}?', String(new Set(protectedRuns.map((r) => r.testId)).size), envNames),
          {
            modal: true,
            detail: vscode.l10n.t(
              '{0}\n\nProtected envs (e.g. production) only run tests marked readOnly. Tests that are not readOnly are not run.',
              [...new Set(protectedRuns.map((r) => r.testId))].join(', '),
            ),
          },
          ok,
        );
        if (answer !== ok) {
          for (const p of plans) p.leaves.forEach((l) => run.skipped(l));
          run.appendOutput(vscode.l10n.t('Run on a protected env cancelled.') + '\r\n');
          return;
        }
      }

      for (const { root, listing, leaves, plan } of plans) {
        const itemsFor = (testId: string): vscode.TestItem[] => leaves.filter((l) => this.nodes.get(l.id)?.testId === testId);
        for (const r of plan.refused) {
          for (const i of itemsFor(r.testId)) {
            run.appendOutput(`○ ${r.testId}: ${r.reason}\r\n`, undefined, i);
            run.skipped(i);
          }
        }
        for (const inv of plan.invocations) for (const id of inv.tests) itemsFor(id).forEach((i) => run.enqueued(i));
        for (const inv of plan.invocations) {
          if (token.isCancellationRequested) {
            inv.tests.forEach((id) => itemsFor(id).forEach((i) => run.skipped(i)));
            continue;
          }
          await this.invoke(bin, root, listing, inv, this.engine(engineOverride), sink, itemsFor, token);
        }
      }
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e);
      this.log.appendLine(`[run] ${text}`);
      void vscode.window.showErrorMessage(vscode.l10n.t('Astral run failed: {0}', text));
    } finally {
      run.end();
    }
  }

  private async invoke(
    bin: string,
    root: string,
    listing: Listing,
    inv: Parameters<typeof buildRunArgs>[1],
    engine: Engine,
    sink: RunSink<vscode.TestItem>,
    itemsFor: (testId: string) => vscode.TestItem[],
    token: vscode.CancellationToken,
  ): Promise<void> {
    const out = this.outDir(root);
    const args = buildRunArgs(root, inv, engine, out);
    this.log.appendLine(`[run] ${displayCommand(bin, args)}`);
    const mapper = new RunMapper(sink, itemsFor, inv.tests, {
      readSource: (file) => {
        try {
          return readFileSync(file, 'utf8');
        } catch {
          return undefined;
        }
      },
    });
    const exit = await runStreaming(bin, args, {
      cwd: root,
      token,
      onLine: (line) => {
        const p = parseEventLine(line);
        if (p.ok) mapper.handle(p.event);
        else mapper.invalid(p.line, p.reason);
      },
      onStderr: (t) => this.log.append(t),
    });
    if (exit.spawnError) this.log.appendLine(`[run] could not start ${bin}: ${exit.spawnError.message}`);
    mapper.finish({ code: exit.code, signal: exit.signal, stderrTail: exit.spawnError?.message ?? exit.stderrTail, cancelled: exit.cancelled });
    for (const r of mapper.results.values()) this.last.set(`${root}\0${r.testId}`, { ...r, root });
    this.log.appendLine(`[run] ${listing.project.name}: exit ${exit.code ?? exit.signal ?? '?'}`);
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}

function toLocation(l: SourceLocation): vscode.Location {
  return new vscode.Location(vscode.Uri.file(l.file), new vscode.Position(l.line, 0));
}

/** Markdown from test and page content: no command links, no HTML. */
export function untrustedMarkdown(text: string): vscode.MarkdownString {
  const md = new vscode.MarkdownString(text);
  md.isTrusted = false;
  md.supportHtml = false;
  md.supportThemeIcons = false;
  return md;
}
