/**
 * Applying an arrangement: the one place that moves panels in bulk.
 *
 * Everything here is a four-line function over `panel-arrangement.ts` and
 * `dataStore`. It is a separate module from both for one reason: `store/data.ts`
 * reads the active arrangement to decide where the next answer goes, and
 * `store/arrangement.ts` must therefore not know about `dataStore`. This file is
 * where the two meet, and it is imported only by components.
 *
 * The ordering in every function below is the same and is load-bearing:
 *
 *   1. snapshot the canvas (for undo),
 *   2. move and resize,
 *   3. *then* record the arrangement.
 *
 * Step 3 comes last because `movePanel` and `resizePanel` revoke the active
 * arrangement — the user having dragged a panel is exactly the signal that the
 * shape on screen is no longer the shape they picked, and the honest way to get
 * that is for every move to clear it rather than for moves to carry a flag
 * saying whether they count.
 */

import { dataStore } from '../store/data';
import {
  activeArrangement,
  captureLayout,
  rememberArrangement,
  restoreArrangement,
  takeLayout,
  type PanelBox,
} from '../store/arrangement';
import { canvasSize } from './canvas-bounds';
import {
  assignArrangement,
  planArrangement,
  snapRect,
  type ArrangementId,
  type SnapTarget,
} from './panel-arrangement';
import type { Rect } from './panel-layout';
import { slotOf, unsnapGeometry } from './panel-snap';

/** Every panel on the canvas, frontmost first — the order arrangements fill slots in. */
function frontToBack(): string[] {
  return dataStore.panels
    .filter((p) => !p.hidden)
    .slice()
    .sort((a, b) => b.zIndex - a.zIndex)
    .map((p) => p.id);
}

function visibleBoxes(): PanelBox[] {
  return dataStore.panels
    .filter((p) => !p.hidden)
    .map((p) => ({ id: p.id, x: p.x, y: p.y, width: p.width, height: p.height }));
}

function place(panelId: string, rect: Rect): void {
  // Hand-placing a panel takes it out of any snap group it was linked in.
  dataStore.clearSnap(panelId);
  dataStore.movePanel(panelId, rect.x, rect.y);
  dataStore.resizePanel(panelId, rect.width, rect.height);
}

/**
 * Send one panel to one region — a snap, or a "Left Half" from the menu.
 *
 * Returns false when the target is not available at this canvas size, so a
 * caller that got there through a stale menu does nothing rather than producing
 * a 300px-wide panel. A single panel's placement does not establish an
 * arrangement: the user said where *this* one goes, not how the canvas is
 * divided, and claiming otherwise would start placing later answers into slots
 * they never asked for.
 */
export function snapPanelTo(panelId: string, target: SnapTarget): boolean {
  const canvas = canvasSize();
  const rect = snapRect(target, canvas);
  if (!rect) return false;
  captureLayout(visibleBoxes());
  const slot = slotOf(target);
  // Halves, quarters and fill are slots that stay linked; thirds are one-off placements.
  if (slot) dataStore.snapPanel(panelId, slot, canvas);
  else place(panelId, rect);
  dataStore.bringToFront(panelId);
  return true;
}

/**
 * Divide the canvas and fill it from the front.
 *
 * `leadId` takes the first slot — it is the panel whose menu was used. Panels
 * past the last slot keep their position and size; see `assignArrangement`.
 */
export function applyArrangement(leadId: string, id: ArrangementId): boolean {
  const canvas = canvasSize();
  const plan = planArrangement(id, canvas);
  if (!plan.feasible) return false;
  captureLayout(visibleBoxes());
  for (const { panelId, rect } of assignArrangement(plan, leadId, frontToBack())) {
    place(panelId, rect);
  }
  rememberArrangement(id, canvas);
  dataStore.bringToFront(leadId);
  return true;
}

/**
 * Put the canvas back the way it was before the last arrange or snap.
 *
 * Panels that have since been closed are skipped silently — there is nothing
 * useful to say about a geometry belonging to a panel that no longer exists, and
 * failing the whole undo because one of four panels was closed would make the
 * feature unreliable in exactly the situation where it is most wanted.
 */
export function undoLayout(): boolean {
  const snap = takeLayout();
  if (!snap) return false;
  const live = new Set(dataStore.panels.map((p) => p.id));
  for (const box of snap.boxes) {
    if (!live.has(box.id)) continue;
    place(box.id, box);
  }
  restoreArrangement(snap.arrangement);
  return true;
}

/** Whether this arrangement is the one currently in force, for the menu's tick. */
export function isActiveArrangement(id: ArrangementId): boolean {
  return activeArrangement()?.id === id;
}

/**
 * Leave the snap slot and get the pre-snap size back (Ctrl+Option+Down).
 * Returns false for a panel that is not snapped.
 */
export function restorePanelFromSnap(panelId: string): boolean {
  const panel = dataStore.panels.find((p) => p.id === panelId);
  if (!panel?.snap) return false;
  const pre = dataStore.preSnapSize(panelId) ?? { width: panel.width, height: panel.height };
  const canvas = canvasSize();
  captureLayout(visibleBoxes());
  const rect = unsnapGeometry({ x: panel.x + panel.width / 2, y: panel.y }, panel, pre, canvas);
  dataStore.clearSnap(panelId);
  dataStore.movePanel(panelId, rect.x, rect.y);
  dataStore.resizePanel(panelId, rect.width, rect.height);
  return true;
}
