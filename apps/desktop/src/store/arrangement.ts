/**
 * The arrangement the user chose, and the one layout they can get back.
 *
 * Deliberately thin and deliberately ignorant of `dataStore`: it holds state and
 * nothing else. `lib/arrange-actions.ts` is what reads panels, moves them, and
 * records here; `store/data.ts` reads `activeArrangement()` to decide where the
 * next answer goes. If this module imported `dataStore` the two would be a cycle,
 * and the arrival rule below is precisely the thing that needs both.
 *
 * ## Why there is undo, and why there is exactly one level of it
 *
 * Moving one panel is self-reversing: you can see where it was and drag it back.
 * Applying an arrangement is not. "Quadrants" rewrites the position *and size* of
 * up to four panels in one click, and the numbers it overwrote are gone — a user
 * who spent a minute arranging three panels around a chart cannot reconstruct
 * them by eye. A destructive bulk operation with no way back is the kind of thing
 * people stop using rather than complain about, so there is a way back.
 *
 * One level, not a stack, and the reasoning is about scope rather than effort. A
 * general undo stack immediately raises "what else is undoable?" — closing a
 * panel, hiding one to the sidebar, asking a question that replaced a panel's
 * contents, switching model (which clears the session). Each of those is a
 * different kind of loss with a different right answer, and a Cmd-Z that
 * sometimes restores geometry and sometimes resurrects a panel is worse than one
 * that always does the same small thing. So this undoes *the last arrangement or
 * snap*, it is labelled as that in the menu, and it covers nothing else.
 *
 * The snapshot is of **every visible panel**, not only the ones the arrangement
 * named: a snap moves one panel but an arrangement moves several, and restoring
 * "the canvas as it was" is the only description a user can hold in their head.
 */

import { createSignal } from 'solid-js';
import {
  freeSlots,
  planArrangement,
  type ArrangementId,
  type ArrangementPlan,
  type SnapTarget,
} from '../lib/panel-arrangement';
import type { ExistingPanel, Rect, Size } from '../lib/panel-layout';

/* ── The snap preview ────────────────────────────────────────────────────── */

export interface SnapPreview {
  target: SnapTarget;
  /** Where the panel will land, in canvas coordinates. */
  rect: Rect;
  /** Which panel is being dragged — so only the canvas draws the preview, once. */
  panelId: string;
}

/**
 * The region a dragged panel is currently proposing to fill, if any.
 *
 * Lives here rather than in `FloatingPanel` because the panel being dragged is
 * the one thing that must NOT draw it: the preview belongs behind every panel and
 * above the canvas, and a panel's own box is `overflow: hidden`. `Canvas` renders
 * it; the panel only sets it.
 */
export const [snapPreview, setSnapPreview] = createSignal<SnapPreview | null>(null, {
  /* Written on every mousemove of a drag, so it must not notify on every
     mousemove. The rect is a function of the target and the canvas box, and the
     canvas box is measured once at mousedown — so an unchanged target means an
     unchanged preview, and the overlay should not be touched. Without this the
     canvas re-renders sixty times a second for as long as a panel is held near
     an edge, which is the exact moment the drag has to stay smooth. */
  equals: (a, b) => a === b || (!!a && !!b && a.target === b.target && a.panelId === b.panelId),
});

/** True while a snap is armed — read by the drop-to-merge affordance, which stands down. */
export const snapArmed = (): boolean => snapPreview() !== null;

/* ── The active arrangement ──────────────────────────────────────────────── */

export interface ActiveArrangement {
  id: ArrangementId;
  /** The canvas it was chosen for. A different one invalidates it. */
  canvas: Size;
}

const [active, setActive] = createSignal<ActiveArrangement | null>(null);

/** The arrangement the user last applied, or null if they have not or have since edited it. */
export const activeArrangement = active;

export function rememberArrangement(id: ArrangementId, canvas: Size): void {
  setActive({ id, canvas });
}

/**
 * The user changed the shape by hand — the arrangement on screen is no longer
 * the one they picked, so Astral stops claiming it is.
 *
 * Called from `movePanel` / `resizePanel`, which means applying an arrangement
 * clears it and then re-sets it (see `arrange-actions.ts`, which records after
 * it moves). That ordering is load-bearing and is why this is a plain setter
 * rather than something clever with suppression flags.
 */
export function forgetArrangement(): void {
  setActive(null);
}

/**
 * Put back an arrangement that was in force before an undo.
 *
 * Same ordering caveat as `rememberArrangement`: the caller moves the panels
 * first and restores the claim afterwards, because moving a panel is what
 * revokes it.
 */
export function restoreArrangement(a: ActiveArrangement | null): void {
  setActive(a);
}

/**
 * The plan for the active arrangement at the canvas size it is being read at —
 * or null if there is none, or it no longer fits.
 *
 * Re-planned rather than cached because the window can be resized after the
 * choice, and a set of cells computed for a canvas 300px wider would place the
 * next answer off the edge. If the chosen division is no longer feasible at the
 * current size the arrangement is simply not in force; it is not silently
 * downgraded to a different one.
 */
export function activePlan(canvas: Size): ArrangementPlan | null {
  const a = active();
  if (!a) return null;
  const plan = planArrangement(a.id, canvas);
  return plan.feasible ? plan : null;
}

/**
 * Cells of the active arrangement that nothing is sitting in.
 *
 * This is the whole of "an explicit arrangement is stickier than an inferred
 * one". See `freeSlots` in `lib/panel-arrangement.ts` for why it is bounded the
 * way it is — in one line: empty slots are where the user said the next thing
 * goes, and once they are full the arrangement stops getting a say, because
 * cramming the question just asked to preserve an earlier menu click is the
 * wrong trade and is the same trade `planArrival` already refuses.
 */
export function freeArrangementSlots(canvas: Size, panels: readonly ExistingPanel[]): Rect[] {
  const plan = activePlan(canvas);
  return plan ? freeSlots(plan, panels) : [];
}

/* ── Undo ────────────────────────────────────────────────────────────────── */

export interface PanelBox {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LayoutSnapshot {
  boxes: PanelBox[];
  /** The arrangement that was in force before, so undo restores that claim too. */
  arrangement: ActiveArrangement | null;
}

const [snapshot, setSnapshot] = createSignal<LayoutSnapshot | null>(null);

/** Whether there is an arrangement to undo. Drives the menu item and the shortcut. */
export const canUndoLayout = (): boolean => snapshot() !== null;

/** Take the one snapshot, replacing any older one. Called before every arrange and snap. */
export function captureLayout(boxes: PanelBox[]): void {
  setSnapshot({ boxes: boxes.map((b) => ({ ...b })), arrangement: active() });
}

/**
 * Hand back the snapshot and forget it.
 *
 * Consumed rather than kept so undo cannot be pressed twice and restore a
 * layout that is already on screen — which looks like nothing happening and
 * teaches the user the shortcut is unreliable.
 *
 * The caller is responsible for `restoreArrangement(snap.arrangement)` *after*
 * it has finished moving panels.
 */
export function takeLayout(): LayoutSnapshot | null {
  const snap = snapshot();
  if (!snap) return null;
  setSnapshot(null);
  return snap;
}

/** Forget the snapshot without applying it — a new session has nothing to restore. */
export function clearLayoutUndo(): void {
  setSnapshot(null);
}
