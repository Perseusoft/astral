import { describe, expect, it } from 'vitest';

import type { SavedTest, TestsFinishedEvent, TestsProgressEvent } from './commands';
import {
  DEFAULT_SLOW_MO_MS,
  applyFinished,
  applyProgress,
  blankRun,
  clampSlowMo,
  folderName,
  groupTests,
  hoursLeft,
  isDeveloperModeError,
  isRunActive,
  lastRunGlyph,
  parseTicketRef,
  releasePause,
  requestPause,
  runProgress,
  startRun,
  toMs,
} from './saved-tests';

const test = (over: Partial<SavedTest>): SavedTest => ({
  id: 'x',
  slug: 'x',
  name: 'x',
  temporary: false,
  record: 'off',
  credentials: [],
  author: 'agent',
  createdAt: 1_000,
  ...over,
});

describe('parseTicketRef', () => {
  it('links owner/repo#n to the GitHub issue', () => {
    expect(parseTicketRef('Perseusoft/astral#32')).toEqual({
      label: 'Perseusoft/astral#32',
      url: 'https://github.com/Perseusoft/astral/issues/32',
    });
  });

  it('normalises a GitHub issue or PR URL', () => {
    expect(parseTicketRef('https://github.com/Perseusoft/astral/issues/32#issuecomment-1')?.url).toBe(
      'https://github.com/Perseusoft/astral/issues/32',
    );
    expect(parseTicketRef('https://github.com/a/b/pull/7')).toEqual({ label: 'a/b#7', url: 'https://github.com/a/b/issues/7' });
  });

  it('shows anything else as text, without a link', () => {
    expect(parseTicketRef('#32')).toEqual({ label: '#32', url: null });
    expect(parseTicketRef('JIRA-12')).toEqual({ label: 'JIRA-12', url: null });
    expect(parseTicketRef('https://evil.example/a/b/issues/1')).toEqual({ label: 'https://evil.example/a/b/issues/1', url: null });
    expect(parseTicketRef('javascript:alert(1)//a/b#1')?.url).toBeNull();
    expect(parseTicketRef('a/..#1')?.url).toBeNull();
  });

  it('is null for nothing', () => {
    expect(parseTicketRef(undefined)).toBeNull();
    expect(parseTicketRef('   ')).toBeNull();
  });
});

describe('groupTests', () => {
  it('groups by ticket, then project, then other; newest first', () => {
    const groups = groupTests([
      test({ id: 'a', ticket: 'o/r#1', projectRoot: '/p/app', createdAt: 10 }),
      test({ id: 'b', projectRoot: '/p/app/', createdAt: 50 }),
      test({ id: 'c', ticket: 'o/r#1', createdAt: 30 }),
      test({ id: 'd', createdAt: 99 }),
      test({ id: 'e', ticket: 'https://github.com/o/r/issues/1', createdAt: 5 }),
    ]);
    expect(groups.map((g) => [g.kind, g.label, g.tests.map((t) => t.id)])).toEqual([
      ['project', 'app', ['b']],
      ['ticket', 'o/r#1', ['c', 'a', 'e']],
      ['other', '', ['d']],
    ]);
    expect(groups[1].ticket?.url).toBe('https://github.com/o/r/issues/1');
  });

  it('is empty for no tests', () => {
    expect(groupTests([])).toEqual([]);
  });
});

describe('small helpers', () => {
  it('clampSlowMo keeps 0–2000 and defaults garbage', () => {
    expect(clampSlowMo(-5)).toBe(0);
    expect(clampSlowMo(5000)).toBe(2000);
    expect(clampSlowMo('750')).toBe(750);
    expect(clampSlowMo('nope')).toBe(DEFAULT_SLOW_MO_MS);
    expect(clampSlowMo(undefined)).toBe(DEFAULT_SLOW_MO_MS);
  });

  it('toMs reads epoch ms, epoch seconds and ISO', () => {
    expect(toMs(1_700_000_000_000)).toBe(1_700_000_000_000);
    expect(toMs(1_700_000_000)).toBe(1_700_000_000_000);
    expect(toMs('2026-11-04T12:00:00Z')).toBe(Date.UTC(2026, 10, 4, 12));
    expect(toMs('garbage')).toBeNull();
    expect(toMs(undefined)).toBeNull();
  });

  it('hoursLeft rounds up and stops at zero', () => {
    const now = Date.UTC(2026, 10, 4);
    expect(hoursLeft(now + 10 * 3_600_000 + 1, now)).toBe(11);
    expect(hoursLeft(now - 5, now)).toBe(0);
    expect(hoursLeft(undefined, now)).toBeNull();
  });

  it('folderName and glyphs', () => {
    expect(folderName('/a/b/c/')).toBe('c');
    expect(folderName('C:\\code\\app')).toBe('app');
    expect(lastRunGlyph('passed')).toBe('✅');
    expect(lastRunGlyph('failed')).toBe('❌');
    expect(lastRunGlyph(undefined)).toBeNull();
  });

  it('isDeveloperModeError recognises the tests_run refusals', () => {
    expect(isDeveloperModeError('tests are off: turn on Developer mode, scripts and tests in Astral → Settings → Developer')).toBe(true);
    expect(isDeveloperModeError('tests run through Developer mode: turn it on (with scripts and tests) in Settings → Developer')).toBe(true);
    expect(isDeveloperModeError('no test login')).toBe(false);
    expect(isDeveloperModeError(null)).toBe(false);
  });
});

describe('run reducer', () => {
  const started = () =>
    startRun({ runId: 'r1', tabId: 'tab-1' }, { testId: 't', steps: ['one', 'two', 'three'], stepMode: false, record: 'steps', now: 1 });
  // stepIndex is 1-based, as Rust sends it; 0 = before the first step.
  const ev = (over: Partial<TestsProgressEvent>): TestsProgressEvent => ({
    runId: 'r1',
    testId: 't',
    stepIndex: 1,
    stepName: 'one',
    status: 'running',
    ...over,
  });
  const fin = (over: Partial<TestsFinishedEvent>): TestsFinishedEvent => ({
    runId: 'r1',
    testId: 't',
    status: 'passed',
    reportHtml: '/r.html',
    summary: 'ok',
    ...over,
  });

  it('starts with every parsed step pending', () => {
    const r = started();
    expect(r.phase).toBe('starting');
    expect(r.tabId).toBe('tab-1');
    expect(r.steps.map((s) => s.status)).toEqual(['pending', 'pending', 'pending']);
    expect(isRunActive(r)).toBe(true);
  });

  it('marks the current step, its action, and closes earlier running steps', () => {
    let r = applyProgress(started(), ev({ action: { kind: 'click', label: 'click Login' } }));
    expect(r.phase).toBe('running');
    expect(r.current).toBe(0);
    expect(r.action?.label).toBe('click Login');
    r = applyProgress(r, ev({ stepIndex: 2, stepName: 'two' }));
    expect(r.steps.map((s) => s.status)).toEqual(['passed', 'running', 'pending']);
    expect(r.current).toBe(1);
    expect(r.action).toBeNull();
  });

  it('stepIndex 0 (the run started) names no step', () => {
    const r = applyProgress(started(), ev({ stepIndex: 0, stepName: '' }));
    expect(r.phase).toBe('running');
    expect(r.current).toBeNull();
    expect(r.steps.map((s) => s.status)).toEqual(['pending', 'pending', 'pending']);
  });

  it('a pause is requested, then held at the next action', () => {
    let r = applyProgress(started(), ev({}));
    r = requestPause(r);
    expect(r.pauseRequested).toBe(true);
    expect(r.phase).toBe('running');
    r = applyProgress(r, ev({ status: 'paused', reportId: 'folder-1' }));
    expect(r.phase).toBe('paused');
    expect(r.pauseRequested).toBe(false);
    expect(r.steps[0].status).toBe('paused');
    expect(r.reportId).toBe('folder-1');
    r = releasePause(r, false);
    expect(r.phase).toBe('running');
    expect(r.steps[0].status).toBe('running');
    expect(r.stepMode).toBe(false);
  });

  it('step mode holds before each step, by the next step\'s index', () => {
    let r = applyProgress(started(), ev({ stepIndex: 1, status: 'paused' }));
    expect(r.steps.map((s) => s.status)).toEqual(['paused', 'pending', 'pending']);
    r = releasePause(r, true);
    expect(r.stepMode).toBe(true);
    r = applyProgress(r, ev({ stepIndex: 1, status: 'running' }));
    r = applyProgress(r, ev({ stepIndex: 1, status: 'passed' }));
    r = applyProgress(r, ev({ stepIndex: 2, stepName: 'two', status: 'paused' }));
    expect(r.steps.map((s) => s.status)).toEqual(['passed', 'paused', 'pending']);
    expect(r.current).toBe(1);
  });

  it('a pause outside any step does not reopen the finished step it names', () => {
    let r = applyProgress(started(), ev({ status: 'passed' }));
    r = applyProgress(r, ev({ status: 'paused' }));
    expect(r.phase).toBe('paused');
    expect(r.steps[0].status).toBe('passed');
  });

  it('trusts the event over the parsed names: renames and appends', () => {
    const r = applyProgress(started(), ev({ stepIndex: 5, stepName: 'five', status: 'running' }));
    expect(r.steps).toHaveLength(5);
    expect(r.steps[4]).toEqual({ name: 'five', status: 'running' });
    expect(r.steps[3]).toEqual({ name: '', status: 'pending' });
  });

  it('records a step failure with its error', () => {
    const r = applyProgress(started(), ev({ stepIndex: 3, stepName: 'three', status: 'failed', error: 'boom' }));
    expect(r.steps[2]).toEqual({ name: 'three', status: 'failed', error: 'boom' });
    expect(r.error).toBe('boom');
    expect(runProgress(r)).toEqual({ done: 1, total: 3, failed: 1 });
  });

  it('ignores other runs and events after the end', () => {
    const r = started();
    expect(applyProgress(r, ev({ runId: 'other' }))).toBe(r);
    const done = applyFinished(r, fin({}));
    expect(applyProgress(done, ev({}))).toBe(done);
  });

  it('finishing settles in-flight steps by the outcome and keeps the evidence', () => {
    const running = applyProgress(started(), ev({}));
    const passed = applyFinished(running, fin({ video: '/v.mp4' }));
    expect(passed.phase).toBe('passed');
    expect(passed.steps[0].status).toBe('passed');
    expect(passed.finished).toEqual({ reportHtml: '/r.html', summary: 'ok', video: '/v.mp4' });
    expect(isRunActive(passed)).toBe(false);

    expect(applyFinished(running, fin({ status: 'failed' })).steps[0].status).toBe('failed');
    const stopped = applyFinished(running, fin({ status: 'stopped' }));
    expect(stopped.phase).toBe('stopped');
    expect(stopped.steps[0].status).toBe('pending');
    expect(stopped.finished?.video).toBeUndefined();
    // A stopped run may have no report at all.
    expect(applyFinished(running, fin({ status: 'stopped', reportHtml: '' })).finished?.reportHtml).toBe('');
  });

  it('builds a blank view for a run started elsewhere', () => {
    const r = applyProgress(blankRun('r1', 't', 5), ev({ stepIndex: 2, stepName: 'two' }));
    expect(r.steps.map((s) => [s.name, s.status])).toEqual([
      ['', 'pending'],
      ['two', 'running'],
    ]);
  });
});
