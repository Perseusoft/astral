// NDJSON events → Test Explorer results. The sink is the subset of
// vscode.TestRun the mapping needs, so this module runs (and is tested)
// without VS Code.

import type { Failure, RunEndEvent, RunEvent, StepEndEvent, TestEndEvent } from '../cli/types';
import { failureLine } from './location';

export interface SourceLocation {
  file: string;
  /** 0-based. */
  line: number;
}

/** A TestMessage to be. `markdown` texts are untrusted: render without commands or HTML. */
export interface MessageSpec {
  text: string;
  markdown?: boolean;
  expected?: string;
  actual?: string;
  location?: SourceLocation;
}

export interface RunSink<T> {
  started(item: T): void;
  passed(item: T, durationMs: number): void;
  failed(item: T, messages: MessageSpec[], durationMs: number): void;
  errored(item: T, messages: MessageSpec[], durationMs?: number): void;
  skipped(item: T): void;
  /** Output lines (`\r\n` endings), attached to a test when given. */
  output(text: string, item?: T, location?: SourceLocation): void;
}

export interface TestResult {
  testId: string;
  status: TestEndEvent['status'];
  reportHtml?: string;
  reportDir?: string;
  file?: string;
}

const NL = '\r\n';

function fmtMs(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`;
}

function oneLine(s: string): string {
  return s.replace(/\r?\n/g, ' ⏎ ');
}

/**
 * Escape text for inline Markdown (it is page / test content, untrusted):
 * no emphasis, links, images, HTML or code spans can come out of it.
 */
export function mdEscape(s: string): string {
  return oneLine(s).replace(/[\\`*_[\]<>|~#!]/g, (c) => `\\${c}`);
}

/** Inline code that its content cannot close (paths, URLs, locators). */
export function mdCode(s: string): string {
  const text = oneLine(s);
  const longest = Math.max(0, ...Array.from(text.matchAll(/`+/g), (m) => m[0].length));
  const fence = '`'.repeat(longest + 1);
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${text}${pad}${fence}`;
}

/** A fenced code block that its content cannot close. */
export function mdFence(s: string, lang = 'text'): string {
  const longest = Math.max(2, ...Array.from(s.matchAll(/`+/g), (m) => m[0].length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}${lang}\n${s}\n${fence}`;
}

/** The detail message of a failure: where, what, and the evidence. */
export function failureDetails(f: Failure, reportHtml?: string): string | undefined {
  const parts: string[] = [];
  const head: string[] = [];
  if (f.step !== undefined) head.push(`**Step ${f.step}${f.stepName ? ` · ${mdEscape(f.stepName)}` : ''}**`);
  head.push(`(${f.kind})`);
  parts.push(head.join(' '));
  if (f.assertion) parts.push(`Expectation: ${mdCode(f.assertion)}`);
  if (f.target) parts.push(`Target: ${mdCode(f.target)}`);
  if (f.url) parts.push(`URL: ${mdCode(f.url)}${f.title ? ` · ${mdEscape(f.title)}` : ''}`);
  if (f.hint) parts.push(`Hint: ${mdEscape(f.hint)}`);
  if (f.failingRequests?.length) {
    parts.push(['Failing requests:', ...f.failingRequests.map((r) => `- ${mdCode(`${r.method} ${r.url}`)}${r.status !== undefined ? ` → ${r.status}` : ''}`)].join('\n'));
  }
  if (f.errors?.length) {
    parts.push(['Errors:', ...f.errors.map((e) => `- ${mdEscape(`${e.kind} ×${e.count} ${e.message}`)}`)].join('\n'));
  }
  if (f.console?.length) {
    parts.push(['Console:', ...f.console.map((c) => `- ${mdEscape(`${c.level}: ${c.text}`)}`)].join('\n'));
  }
  if (f.domExcerpt) parts.push(`DOM excerpt:\n\n${mdFence(f.domExcerpt)}`);
  const files: string[] = [];
  if (f.screenshot) files.push(`Screenshot: ${mdCode(f.screenshot)}`);
  if (f.domSnapshot) files.push(`DOM snapshot: ${mdCode(f.domSnapshot)}`);
  if (reportHtml) files.push(`Report: ${mdCode(reportHtml)} (Astral: Open Report)`);
  if (files.length) parts.push(files.join('  \n'));
  return parts.length > 1 ? parts.join('\n\n') : undefined;
}

/** The messages of a failed (or errored) test. */
export function failureMessages(f: Failure, location: SourceLocation | undefined, reportHtml?: string): MessageSpec[] {
  const msgs: MessageSpec[] = [];
  const headline = f.message || `${f.kind} failure`;
  if (f.expected !== undefined && f.actual !== undefined) {
    msgs.push({ text: headline, expected: f.expected, actual: f.actual, location });
  } else {
    const extra = f.actual !== undefined ? ` (actual: ${f.actual})` : '';
    msgs.push({ text: headline + extra, location });
  }
  const details = failureDetails(f, reportHtml);
  if (details) msgs.push({ text: details, markdown: true, location });
  return msgs;
}

export interface MapperOptions {
  /** The source of a test file, to locate the failing step. */
  readSource?: (file: string) => string | undefined;
}

/**
 * Feeds one `astral-test run` into a sink. `itemsFor` returns the explorer
 * items a test id stands for (a test in two requested collections is two
 * items). Call `finish` when the process exits.
 */
export class RunMapper<T> {
  private readonly pending = new Set<string>();
  private readonly ended = new Set<string>();
  private readonly files = new Map<string, string>();
  private readonly sourceCache = new Map<string, string | undefined>();
  readonly results = new Map<string, TestResult>();
  runEnd: RunEndEvent | undefined;
  invalidLines = 0;

  constructor(
    private readonly sink: RunSink<T>,
    private readonly itemsFor: (testId: string) => T[],
    expected: string[],
    private readonly opts: MapperOptions = {},
  ) {
    for (const id of expected) this.pending.add(id);
  }

  private each(testId: string, f: (item: T) => void): void {
    for (const item of this.itemsFor(testId)) f(item);
  }

  private source(file: string | undefined): string | undefined {
    if (!file || !this.opts.readSource) return undefined;
    if (!this.sourceCache.has(file)) this.sourceCache.set(file, this.opts.readSource(file));
    return this.sourceCache.get(file);
  }

  private locate(testId: string, f: Failure): SourceLocation | undefined {
    const file = this.files.get(testId);
    const src = this.source(file);
    if (!file || src === undefined) return undefined;
    const line = failureLine(src, f);
    return line === undefined ? undefined : { file, line };
  }

  /** A line that was not an event (logged, otherwise ignored). */
  invalid(line: string, reason: string): void {
    this.invalidLines++;
    this.sink.output(`[astral] ignored output (${reason}): ${line.slice(0, 200)}${NL}`);
  }

  handle(ev: RunEvent): void {
    switch (ev.type) {
      case 'run_start': {
        for (const id of ev.tests) this.pending.add(id);
        const env = ev.env ? ` on ${ev.env.name} (${ev.env.baseUrl})${ev.env.protected ? ' [protected]' : ''}` : '';
        const engine = ev.engine ? ` · ${ev.engine.kind} ${ev.engine.product}` : '';
        this.sink.output(`▶ ${ev.project?.name ?? 'Astral'}: ${ev.tests.length} test(s)${env}${engine}${NL}`);
        return;
      }
      case 'test_start':
        this.pending.add(ev.testId);
        if (ev.file) this.files.set(ev.testId, ev.file);
        this.each(ev.testId, (i) => this.sink.started(i));
        this.each(ev.testId, (i) => this.sink.output(`● ${ev.name}${ev.index ? ` (${ev.index}/${ev.total ?? '?'})` : ''}${NL}`, i));
        return;
      case 'step_start':
        return;
      case 'step_end':
        this.stepEnd(ev);
        return;
      case 'test_end':
        this.testEnd(ev);
        return;
      case 'run_end':
        this.runEnd = ev;
        {
          const t = ev.totals;
          this.sink.output(`■ ${ev.status}: ${t.passed} passed, ${t.failed} failed, ${t.skipped} skipped, ${t.errors} errors · ${fmtMs(ev.durationMs)}${NL}`);
          if (ev.error) this.sink.output(`  ${ev.error.kind}: ${oneLine(ev.error.message)}${ev.error.hint ? ` — ${oneLine(ev.error.hint)}` : ''}${NL}`);
        }
        return;
    }
  }

  private stepEnd(ev: StepEndEvent): void {
    const mark = ev.status === 'passed' ? '✓' : '✗';
    const err = ev.error ? ` — ${oneLine(ev.error)}` : '';
    const file = this.files.get(ev.testId);
    const src = this.source(file);
    const site = file && src !== undefined ? failureLine(src, { kind: 'script', message: '', step: ev.step, stepName: ev.name }) : undefined;
    const loc = file && site !== undefined ? { file, line: site } : undefined;
    this.each(ev.testId, (i) => this.sink.output(`  ${mark} ${ev.step}. ${ev.name} (${fmtMs(ev.durationMs)})${err}${NL}`, i, loc));
  }

  private testEnd(ev: TestEndEvent): void {
    this.pending.delete(ev.testId);
    this.ended.add(ev.testId);
    this.results.set(ev.testId, { testId: ev.testId, status: ev.status, reportHtml: ev.reportHtml, reportDir: ev.reportDir, file: this.files.get(ev.testId) });
    for (const w of ev.warnings ?? []) this.each(ev.testId, (i) => this.sink.output(`  ⚠ ${oneLine(w)}${NL}`, i));
    if (ev.reportHtml) this.each(ev.testId, (i) => this.sink.output(`  report: ${ev.reportHtml}${NL}`, i));
    switch (ev.status) {
      case 'passed':
        this.each(ev.testId, (i) => this.sink.passed(i, ev.durationMs));
        return;
      case 'skipped': {
        const reason = ev.skipReason ?? 'skipped';
        this.each(ev.testId, (i) => {
          this.sink.output(`  ○ skipped: ${oneLine(reason)}${NL}`, i);
          this.sink.skipped(i);
        });
        return;
      }
      case 'failed':
      case 'error': {
        const f: Failure = ev.failure ?? { kind: ev.status === 'failed' ? 'assertion' : 'engine', message: `${ev.status} without details` };
        if (f.kind === 'stopped') {
          this.each(ev.testId, (i) => {
            this.sink.output(`  ○ stopped${NL}`, i);
            this.sink.skipped(i);
          });
          return;
        }
        const msgs = failureMessages(f, this.locate(ev.testId, f), ev.reportHtml);
        this.each(ev.testId, (i) => (ev.status === 'failed' ? this.sink.failed(i, msgs, ev.durationMs) : this.sink.errored(i, msgs, ev.durationMs)));
        return;
      }
    }
  }

  /**
   * The process exited. Tests that never got a `test_end` are errored with
   * the run's error (usage, config, engine) or the exit, or skipped when the
   * run ended cleanly without them (`--bail`, cancellation).
   */
  finish(exit: { code: number | null; signal?: string | null; stderrTail?: string; cancelled?: boolean }): void {
    const left = [...this.pending].filter((id) => !this.ended.has(id));
    let msg: MessageSpec | undefined;
    if (this.runEnd?.error) {
      const e = this.runEnd.error;
      msg = { text: `${e.message}${e.hint ? `\n\n${e.hint}` : ''}` };
    } else if (!this.runEnd && !exit.cancelled) {
      const how = exit.signal ? `was killed (${exit.signal})` : `exited with code ${exit.code ?? '?'}`;
      msg = { text: `astral-test ${how} before the run ended.${exit.stderrTail ? `\n\n${exit.stderrTail}` : ''}` };
    }
    for (const id of left) {
      this.pending.delete(id);
      this.each(id, (i) => (msg ? this.sink.errored(i, [msg]) : this.sink.skipped(i)));
    }
  }
}
