import { beforeEach, describe, expect, it } from 'vitest';
import { OCCLUSION_LOG_MAX, occluderKind, occlusionLog, type HideReason } from './occlusion-log';

describe('occlusionLog', () => {
  beforeEach(() => occlusionLog.resetForTests());

  it('records every reason with its tab id', () => {
    const reasons: HideReason[] = ['popup', 'sibling', 'sidebar', 'global', 'minimized', 'offcanvas', 'reader', 'closing'];
    reasons.forEach((r, i) => occlusionLog.recordHide(`p${i}`, r));
    expect(occlusionLog.entries().map((e) => e.reason)).toEqual(reasons);
    expect(occlusionLog.reasonOf('p0')).toBe('popup');
  });

  it('records transitions only, and a show after a hide', () => {
    occlusionLog.recordShow('a'); // never hidden: nothing
    occlusionLog.recordHide('a', 'popup', 'popup');
    occlusionLog.recordHide('a', 'popup', 'popup'); // same reason: nothing
    occlusionLog.recordHide('a', 'sibling');
    occlusionLog.recordShow('a');
    expect(occlusionLog.entries().map((e) => e.reason)).toEqual(['popup', 'sibling', null]);
    expect(occlusionLog.reasonOf('a')).toBeNull();
  });

  it('is bounded to the most recent entries', () => {
    for (let i = 0; i < OCCLUSION_LOG_MAX + 50; i++) {
      occlusionLog.recordHide('a', 'popup');
      occlusionLog.recordShow('a');
    }
    const e = occlusionLog.entries();
    expect(e).toHaveLength(OCCLUSION_LOG_MAX);
    expect(e[e.length - 1].reason).toBeNull();
  });

  it('keeps no URL or title: entries only have the fixed fields', () => {
    occlusionLog.recordHide('panel-1', 'popup', occluderKind('devtools-resize:https://secret.example/x'));
    const [entry] = occlusionLog.entries();
    expect(Object.keys(entry).sort()).toEqual(['occluder', 'reason', 'tabId', 'ts']);
    expect(JSON.stringify(entry)).not.toMatch(/https?:|secret/);
  });

  it('reduces popup ids to a static kind', () => {
    expect(occluderKind('popup-12')).toBe('popup');
    expect(occluderKind('devtools-resize:tab-9')).toBe('devtools-resize');
  });

  it('forget drops the tab state', () => {
    occlusionLog.recordHide('a', 'global');
    occlusionLog.forget('a');
    expect(occlusionLog.reasonOf('a')).toBeNull();
  });
});
