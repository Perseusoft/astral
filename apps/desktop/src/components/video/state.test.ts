import { describe, expect, it } from 'vitest';
import {
  initialStateFromSnapshot,
  resolveInitialState,
  RESUME_END_GUARD_SECONDS,
  resumePosition,
  snapshotPlayback,
} from './state';
import { AUTO_LEVEL } from './quality';
import { SUBTITLES_OFF } from './subtitles';

/**
 * The handoff contract.
 *
 * Picture-in-Picture is a second Tauri window, which is a second webview,
 * which is a second `<video>`. The element cannot move, so popping out means:
 * snapshot, tear down, rebuild from the snapshot. Everything here is the
 * arithmetic of that round trip, and every defended field below corresponds to
 * a state the element is really in at the worst moment — the user clicks "pop
 * out" during a stall, or before metadata, or on a live stream.
 */

const fallback = { volume: 1, muted: false, playbackRate: 1 };

describe('snapshotPlayback', () => {
  it('reads a playing element', () => {
    const snapshot = snapshotPlayback(
      { currentTime: 125.5, paused: false, volume: 0.4, muted: false, playbackRate: 1.5, duration: 1800 },
      { preferredLevel: 2, preferredSubtitle: 1, now: () => 1000 },
    );
    expect(snapshot).toEqual({
      currentTime: 125.5,
      paused: false,
      volume: 0.4,
      muted: false,
      playbackRate: 1.5,
      preferredLevel: 2,
      preferredSubtitle: 1,
      duration: 1800,
      live: false,
      takenAt: 1000,
    });
  });

  /**
   * A snapshot of nothing must not tell the receiver to start playing — that
   * is how a pop-out from an un-started video autoplays in a window the user
   * has not looked at yet.
   */
  it('treats absent media as paused at zero', () => {
    const snapshot = snapshotPlayback(null);
    expect(snapshot.paused).toBe(true);
    expect(snapshot.currentTime).toBe(0);
    expect(snapshot.duration).toBeNull();
  });

  it('survives the NaNs an element has before metadata', () => {
    const snapshot = snapshotPlayback({
      currentTime: Number.NaN,
      duration: Number.NaN,
      volume: Number.NaN,
      playbackRate: Number.NaN,
      paused: true,
    });
    expect(snapshot.currentTime).toBe(0);
    expect(snapshot.duration).toBeNull();
    expect(snapshot.volume).toBe(1);
    expect(snapshot.playbackRate).toBe(1);
  });

  /** `Infinity` duration is the platform's own way of saying live. */
  it('reads live off an infinite duration even when the caller did not say', () => {
    const snapshot = snapshotPlayback({ duration: Number.POSITIVE_INFINITY, paused: false });
    expect(snapshot.live).toBe(true);
    expect(snapshot.duration).toBeNull();
  });

  it('honours an explicit live flag', () => {
    expect(snapshotPlayback({ duration: 60 }, { live: true }).live).toBe(true);
  });

  it('clamps a volume outside 0–1', () => {
    expect(snapshotPlayback({ volume: 5 }).volume).toBe(1);
    expect(snapshotPlayback({ volume: -1 }).volume).toBe(1); // below the floor → fallback
  });

  /**
   * `null`, not `-1`: "this source has no levels" and "the user chose auto"
   * are different facts, and a receiver that cannot tell them apart will show
   * a quality menu for a `file` source.
   */
  it('carries null for a source with no levels or no subtitles', () => {
    const snapshot = snapshotPlayback({ paused: true });
    expect(snapshot.preferredLevel).toBeNull();
    expect(snapshot.preferredSubtitle).toBeNull();
  });
});

describe('initialStateFromSnapshot', () => {
  it('reproduces the snapshot as an instruction', () => {
    const snapshot = snapshotPlayback(
      { currentTime: 90, paused: false, volume: 0.5, muted: true, playbackRate: 1.25, duration: 600 },
      { preferredLevel: AUTO_LEVEL, preferredSubtitle: 0, now: () => 0 },
    );
    expect(initialStateFromSnapshot(snapshot)).toEqual({
      startAt: 90,
      paused: false,
      volume: 0.5,
      muted: true,
      playbackRate: 1.25,
      preferredLevel: AUTO_LEVEL,
      preferredSubtitle: 0,
    });
  });

  /**
   * Seeking into a live stream lands wherever the sliding window happens to be
   * and usually stalls, so a live snapshot carries no position at all.
   */
  it('drops the position for a live stream', () => {
    const snapshot = snapshotPlayback({ currentTime: 900, paused: false }, { live: true });
    expect(initialStateFromSnapshot(snapshot).startAt).toBeUndefined();
  });
});

describe('resumePosition', () => {
  it('passes a position in the middle through', () => {
    expect(resumePosition(120, 600)).toBe(120);
  });

  it('is null for a start of zero, which is not a resume', () => {
    expect(resumePosition(0, 600)).toBeNull();
    expect(resumePosition(undefined, 600)).toBeNull();
    expect(resumePosition(Number.NaN, 600)).toBeNull();
    expect(resumePosition(-5, 600)).toBeNull();
  });

  /**
   * Resuming at `duration` fires `ended` immediately and the second window
   * opens on a finished video.
   */
  it('keeps a guard before the end', () => {
    expect(resumePosition(600, 600)).toBe(600 - RESUME_END_GUARD_SECONDS);
    expect(resumePosition(599.9, 600)).toBe(600 - RESUME_END_GUARD_SECONDS);
  });

  it('is null when the whole media is shorter than the guard', () => {
    expect(resumePosition(1.5, 1.5)).toBeNull();
  });

  it('is null for a live stream regardless of the position', () => {
    expect(resumePosition(900, null, true)).toBeNull();
  });

  it('passes the position through when the duration is not yet known', () => {
    expect(resumePosition(120, null)).toBe(120);
    expect(resumePosition(120, Number.NaN)).toBe(120);
  });
});

describe('resolveInitialState', () => {
  it('falls back to the remembered preferences', () => {
    expect(resolveInitialState(undefined, { volume: 0.3, muted: true, playbackRate: 1.5 })).toEqual({
      startAt: 0,
      paused: false,
      volume: 0.3,
      muted: true,
      playbackRate: 1.5,
      preferredLevel: AUTO_LEVEL,
      preferredSubtitle: SUBTITLES_OFF,
    });
  });

  /** The user pressed play once; a handoff should not make them press it again. */
  it('defaults to playing, not paused', () => {
    expect(resolveInitialState({}, fallback).paused).toBe(false);
  });

  it('lets an explicit instruction win over the remembered value', () => {
    expect(resolveInitialState({ volume: 0.1, muted: false }, { volume: 0.9, muted: true, playbackRate: 1 })).toMatchObject(
      { volume: 0.1, muted: false },
    );
  });

  it('accepts muted: false against a remembered mute', () => {
    expect(resolveInitialState({ muted: false }, { volume: 1, muted: true, playbackRate: 1 }).muted).toBe(
      false,
    );
  });

  it('sanitises an instruction it cannot use', () => {
    const resolvedState = resolveInitialState(
      { startAt: -10, volume: 9, playbackRate: 0 },
      fallback,
    );
    expect(resolvedState.startAt).toBe(0);
    expect(resolvedState.volume).toBe(1);
    expect(resolvedState.playbackRate).toBe(1);
  });

  it('keeps an explicit null level as auto and null subtitle as off', () => {
    const resolvedState = resolveInitialState(
      { preferredLevel: null, preferredSubtitle: null },
      fallback,
    );
    expect(resolvedState.preferredLevel).toBe(AUTO_LEVEL);
    expect(resolvedState.preferredSubtitle).toBe(SUBTITLES_OFF);
  });
});

describe('the full round trip', () => {
  /**
   * What the pop-out actually does, end to end: read the element, hand the
   * instruction to a new player, and get the same state back.
   */
  it('reproduces a mid-stream state exactly', () => {
    const live = {
      currentTime: 412.25,
      paused: false,
      volume: 0.35,
      muted: false,
      playbackRate: 1.25,
      duration: 3600,
    };
    const snapshot = snapshotPlayback(live, {
      preferredLevel: 1,
      preferredSubtitle: 2,
      now: () => 500,
    });
    const instruction = initialStateFromSnapshot(snapshot);
    const resolvedState = resolveInitialState(instruction, fallback);

    expect(resolvedState.startAt).toBe(412.25);
    expect(resolvedState.paused).toBe(false);
    expect(resolvedState.volume).toBe(0.35);
    expect(resolvedState.playbackRate).toBe(1.25);
    expect(resolvedState.preferredLevel).toBe(1);
    expect(resolvedState.preferredSubtitle).toBe(2);
    expect(resumePosition(resolvedState.startAt, snapshot.duration)).toBe(412.25);
  });
});
