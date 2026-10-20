/**
 * The panel's arrangement menu — macOS's green-button menu, and the keyboard
 * path to everything snapping can do.
 *
 * ## Why this exists even though you can drag
 *
 * A drag-only feature is unusable without a pointer. Edge-snapping is lovely
 * with a mouse and completely unavailable to a keyboard user, a switch user, or
 * anyone driving the app through VoiceOver — and "arrange the canvas" is not a
 * decorative capability, it is how you make two answers readable side by side.
 * So this menu is not a convenience duplicate of the drag: it is the primary
 * interface, and the drag is the shortcut. Everything reachable by dragging a
 * panel to an edge is in here by name, reachable with Tab, arrow keys and Enter.
 *
 * Two groups, matching the two things the user can mean:
 *
 *   • **Move & Resize** — "put *this* panel there". One panel moves. Does not
 *     establish an arrangement; the user named a destination for one thing, not
 *     a division of the canvas.
 *   • **Fill & Arrange** — "divide the canvas like *this*". This panel takes the
 *     first slot and the frontmost others fill the rest. macOS asks you to click
 *     the other window at this point; Astral uses z-order instead, because
 *     panels already have one and asking the user to pick four windows in
 *     sequence to get quadrants is worse than putting the four they most
 *     recently touched into it.
 *
 * ## What an item that does not fit does
 *
 * It is disabled, with the reason as its tooltip and in its accessible
 * description — never silently substituted for a smaller arrangement. At 700px
 * of canvas there is no two-up, because half of 700 is 332 and a 332px panel
 * wraps every title to three lines. A menu item that quietly does something
 * other than its label is worse than one that is greyed out and says why.
 * Disabled items stay in the focus order deliberately: a keyboard user who
 * cannot reach the item cannot read the reason, and "why can I not do this" is
 * the question the label is there to answer.
 */

import { type Component, For, Show, createMemo, createSignal, onCleanup } from 'solid-js';
import { Portal } from 'solid-js/web';
import { t } from '../../i18n';
import { canvasSize } from '../../lib/canvas-bounds';
import {
  applyArrangement,
  isActiveArrangement,
  snapPanelTo,
  undoLayout,
} from '../../lib/arrange-actions';
import {
  MOVE_RESIZE_TARGETS,
  availableArrangements,
  snapRect,
  type ArrangementId,
  type SnapTarget,
} from '../../lib/panel-arrangement';
import { canUndoLayout } from '../../store/arrangement';
import { placePopup, toRect } from '../../lib/native-overlap';
import { nativeOcclusion } from '../../store/native-occlusion';

/** The menu's fixed width. */
const MENU_WIDTH = 236;

/** Label keys. Spelled out rather than derived from the id so every key is greppable. */
const TARGET_KEY: Record<SnapTarget, string> = {
  left: 'arrange.target.left',
  right: 'arrange.target.right',
  top: 'arrange.target.top',
  bottom: 'arrange.target.bottom',
  'top-left': 'arrange.target.top_left',
  'top-right': 'arrange.target.top_right',
  'bottom-left': 'arrange.target.bottom_left',
  'bottom-right': 'arrange.target.bottom_right',
  fill: 'arrange.target.fill',
  'left-third': 'arrange.target.left_third',
  'centre-third': 'arrange.target.centre_third',
  'right-third': 'arrange.target.right_third',
};

const ARRANGEMENT_KEY: Record<ArrangementId, string> = {
  fill: 'arrange.layout.fill',
  'two-up': 'arrange.layout.two_up',
  'stacked-two': 'arrange.layout.stacked_two',
  'three-up': 'arrange.layout.three_up',
  'focus-left': 'arrange.layout.focus_left',
  quadrants: 'arrange.layout.quadrants',
};

interface Item {
  key: string;
  label: string;
  enabled: boolean;
  checked?: boolean;
  /** A miniature of the shape, drawn from the same fractions that place it. */
  glyph: { x: number; y: number; w: number; h: number }[];
  run: () => void;
}

const ArrangeMenu: Component<{ panelId: string; accent: string }> = (props) => {
  const [open, setOpen] = createSignal(false);
  const [focusIndex, setFocusIndex] = createSignal(0);
  let buttonRef: HTMLButtonElement | undefined;
  let menuRef: HTMLDivElement | undefined;
  /**
   * Where the menu opened, once measured. `null` for the one frame between
   * rendering it (to learn its height) and placing it — during which it is
   * invisible and flagged as still placing, so the native-webview occluder does
   * not hide a webview under the provisional spot only to show it again.
   */
  const [placed, setPlaced] = createSignal<{ left: number; top: number } | null>(null);

  /* Measured when the menu opens, not reactively: the canvas cannot change size
     while a menu is covering it, and re-measuring on every render would make
     every panel's menu a layout read. */
  const [canvas, setCanvas] = createSignal(canvasSize());

  const groups = createMemo<{ label: string; items: Item[] }[]>(() => {
    const size = canvas();
    const moveItems: Item[] = MOVE_RESIZE_TARGETS.map((target) => {
      const rect = snapRect(target, size);
      return {
        key: `t-${target}`,
        label: t(TARGET_KEY[target]),
        enabled: rect !== null,
        glyph: glyphForTarget(target),
        run: () => snapPanelTo(props.panelId, target),
      };
    });

    const arrangeItems: Item[] = availableArrangements(size).map((plan) => ({
      key: `a-${plan.id}`,
      label: t(ARRANGEMENT_KEY[plan.id]),
      enabled: plan.feasible,
      checked: isActiveArrangement(plan.id),
      glyph: glyphForArrangement(plan.id),
      run: () => applyArrangement(props.panelId, plan.id),
    }));

    const out = [
      { label: t('arrange.group.move'), items: moveItems },
      { label: t('arrange.group.fill'), items: arrangeItems },
    ];

    if (canUndoLayout()) {
      out.unshift({
        label: t('arrange.group.undo'),
        items: [
          {
            key: 'undo',
            label: t('arrange.undo'),
            enabled: true,
            glyph: [],
            run: () => void undoLayout(),
          },
        ],
      });
    }
    return out;
  });

  /** Flat list, because arrow keys move through the menu and not through groups. */
  const flat = createMemo(() => groups().flatMap((g) => g.items));

  function openMenu(focusFirst: boolean) {
    setCanvas(canvasSize());
    setPlaced(null);
    setFocusIndex(0);
    setOpen(true);
    if (focusFirst) {
      // After the Portal has rendered. One frame is enough and avoids a
      // dependency on the menu element existing synchronously.
      requestAnimationFrame(() => focusItem(0));
    }
  }

  function closeMenu(returnFocus: boolean) {
    setOpen(false);
    if (returnFocus) buttonRef?.focus();
  }

  function focusItem(index: number) {
    const items = flat();
    if (items.length === 0) return;
    const i = ((index % items.length) + items.length) % items.length;
    setFocusIndex(i);
    menuRef?.querySelector<HTMLElement>(`[data-index="${i}"]`)?.focus();
  }

  function activate(item: Item) {
    if (!item.enabled) return;
    item.run();
    closeMenu(true);
  }

  function onMenuKeyDown(e: KeyboardEvent) {
    const items = flat();
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        focusItem(focusIndex() + 1);
        break;
      case 'ArrowUp':
        e.preventDefault();
        focusItem(focusIndex() - 1);
        break;
      case 'Home':
        e.preventDefault();
        focusItem(0);
        break;
      case 'End':
        e.preventDefault();
        focusItem(items.length - 1);
        break;
      case 'Escape':
        e.preventDefault();
        closeMenu(true);
        break;
      case 'Tab':
        // A menu is a modal-ish surface: Tab dismisses it rather than walking
        // into whatever is behind it.
        closeMenu(true);
        break;
      default:
        break;
    }
  }

  function onButtonKeyDown(e: KeyboardEvent) {
    if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (open()) focusItem(0);
      else openMenu(true);
    }
  }

  // Click outside closes. Focus is NOT returned here — the user moved it
  // themselves, and yanking it back to this button would be the second thing
  // they did not ask for.
  const onDocPointerDown = (e: PointerEvent) => {
    if (!open()) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-arrange-menu]') || target === buttonRef) return;
    closeMenu(false);
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('pointerdown', onDocPointerDown);
    onCleanup(() => document.removeEventListener('pointerdown', onDocPointerDown));
  }

  const anchor = () => {
    const r = buttonRef?.getBoundingClientRect();
    if (!r) return { left: 0, top: 0 };
    // Right-aligned to the button, hanging below it. Nudged back on screen when
    // the panel is near the right edge, which is exactly where panels end up
    // once anyone uses this menu.
    const width = MENU_WIDTH;
    const left = Math.max(8, Math.min(r.right - width, window.innerWidth - width - 8));
    return { left, top: r.bottom + 6 };
  };

  /**
   * Choose where the menu opens, now that it has a height.
   *
   * A browser or streaming panel's body is a native webview, which draws above
   * every HTML pixel — so the conventional spot under this button is *inside*
   * that webview and the menu would be cut off by it. Prefer a spot that
   * crosses no native webview (beside the panel, when the window has room);
   * when there is none, keep the conventional spot and let the occluder
   * (`store/native-occlusion.ts`) hide just the webviews it crosses.
   */
  function place() {
    if (!menuRef || !buttonRef || !open()) return;
    const frame = buttonRef.closest<HTMLElement>('.astral-floating-panel');
    const height = menuRef.getBoundingClientRect().height || menuRef.offsetHeight;
    const p = placePopup({
      anchor: toRect(buttonRef.getBoundingClientRect()),
      size: { width: MENU_WIDTH, height },
      viewport: { width: window.innerWidth, height: window.innerHeight },
      obstacles: nativeOcclusion.surfaceRects(),
      frame: frame ? toRect(frame.getBoundingClientRect()) : undefined,
    });
    setPlaced({ left: p.left, top: p.top });
  }

  return (
    <>
      <button
        ref={buttonRef}
        class="icon-btn"
        aria-label={t('arrange.menu')}
        title={t('arrange.menu_tip')}
        aria-haspopup="menu"
        aria-expanded={open() ? 'true' : 'false'}
        onMouseDown={(e: MouseEvent) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          if (open()) closeMenu(false);
          else openMenu(false);
        }}
        onKeyDown={onButtonKeyDown}
        style={{
          width: '22px',
          height: '22px',
          background: open() ? `${props.accent}30` : 'transparent',
          border: 'none',
          "border-radius": '4px',
          color: open() ? props.accent : 'var(--text-muted)',
          display: 'flex',
          "align-items": 'center',
          "justify-content": 'center',
          cursor: 'pointer',
        }}
      >
        {/* A 2x2 grid — the shape of the thing the menu does. */}
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round">
          <rect x="3" y="3" width="8" height="8" rx="1.5" />
          <rect x="13" y="3" width="8" height="8" rx="1.5" />
          <rect x="3" y="13" width="8" height="8" rx="1.5" />
          <rect x="13" y="13" width="8" height="8" rx="1.5" />
        </svg>
      </button>

      <Show when={open()}>
        <Portal>
          <div
            ref={(el) => {
              menuRef = el;
              requestAnimationFrame(place);
            }}
            data-arrange-menu
            // Kept in step with NATIVE_PLACING_ATTR in store/native-occlusion.ts.
            data-native-placing={placed() ? undefined : ''}
            role="menu"
            aria-label={t('arrange.menu')}
            onKeyDown={onMenuKeyDown}
            style={{
              position: 'fixed',
              left: `${(placed() ?? anchor()).left}px`,
              top: `${(placed() ?? anchor()).top}px`,
              visibility: placed() ? 'visible' : 'hidden',
              width: `${MENU_WIDTH}px`,
              padding: '6px',
              background: 'var(--panel-bg)',
              "backdrop-filter": 'var(--panel-blur)',
              border: '1px solid var(--border-default)',
              "border-radius": '10px',
              "box-shadow": '0 12px 40px rgba(0,0,0,0.5)',
              "z-index": '10000',
              "user-select": 'none',
              animation: 'popover-up 140ms cubic-bezier(0.22, 1, 0.36, 1)',
            }}
          >
            <For each={groups()}>
              {(group) => (
                <div role="group" aria-label={group.label}>
                  <div
                    aria-hidden="true"
                    style={{
                      padding: '6px 8px 4px',
                      "font-size": '9px',
                      "font-weight": '700',
                      "letter-spacing": '0.08em',
                      "text-transform": 'uppercase',
                      color: 'var(--text-ghost)',
                    }}
                  >
                    {group.label}
                  </div>
                  <For each={group.items}>
                    {(item) => {
                      const index = () => flat().findIndex((i) => i.key === item.key);
                      return (
                        <button
                          // An arrangement is a choice among alternatives (one is
                          // in force), a move target is not — so they are
                          // different roles and a screen reader announces the
                          // active arrangement as selected.
                          role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
                          aria-checked={item.checked === undefined ? undefined : item.checked ? 'true' : 'false'}
                          data-index={index()}
                          tabIndex={index() === focusIndex() ? 0 : -1}
                          aria-disabled={item.enabled ? undefined : 'true'}
                          title={item.enabled ? item.label : t('arrange.unavailable')}
                          // The reason has to be *spoken*, not only hovered: a
                          // keyboard user reaching a greyed-out item otherwise
                          // learns nothing, which is why disabled items stay in
                          // the focus order at all.
                          aria-label={item.enabled ? undefined : `${item.label} — ${t('arrange.unavailable')}`}
                          onClick={() => activate(item)}
                          onFocus={() => setFocusIndex(index())}
                          style={{
                            display: 'flex',
                            "align-items": 'center',
                            gap: '10px',
                            width: '100%',
                            padding: '6px 8px',
                            background: 'transparent',
                            border: 'none',
                            "border-radius": '7px',
                            color: item.enabled ? 'var(--text-primary)' : 'var(--text-ghost)',
                            cursor: item.enabled ? 'pointer' : 'not-allowed',
                            "font-size": '11.5px',
                            "font-weight": '500',
                            "text-align": 'left',
                          }}
                          onMouseEnter={(e) => {
                            if (item.enabled) e.currentTarget.style.background = 'var(--border-subtle)';
                          }}
                          onMouseLeave={(e) => {
                            e.currentTarget.style.background = 'transparent';
                          }}
                        >
                          <Glyph cells={item.glyph} accent={props.accent} dim={!item.enabled} />
                          <span style={{ flex: '1' }}>{item.label}</span>
                          <Show when={item.checked}>
                            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke={props.accent} stroke-width="3" stroke-linecap="round">
                              <path d="M20 6 9 17l-5-5" />
                            </svg>
                          </Show>
                        </button>
                      );
                    }}
                  </For>
                </div>
              )}
            </For>
          </div>
        </Portal>
      </Show>
    </>
  );
};

/**
 * The little diagram beside each item.
 *
 * Drawn from the same fractions that do the placing, so the picture cannot
 * disagree with the result — the one way a menu like this goes quietly wrong.
 */
const Glyph: Component<{ cells: { x: number; y: number; w: number; h: number }[]; accent: string; dim: boolean }> = (
  props,
) => (
  <svg width="16" height="13" viewBox="0 0 16 13" aria-hidden="true" style={{ "flex-shrink": '0', opacity: props.dim ? '0.4' : '1' }}>
    <rect x="0.5" y="0.5" width="15" height="12" rx="1.5" fill="none" stroke="var(--border-default)" />
    <For each={props.cells}>
      {(c) => <rect x={1 + c.x * 14} y={1 + c.y * 11} width={c.w * 14} height={c.h * 11} rx="1" fill={props.accent} opacity="0.75" />}
    </For>
  </svg>
);

function glyphForTarget(target: SnapTarget): { x: number; y: number; w: number; h: number }[] {
  const halves: Partial<Record<SnapTarget, { x: number; y: number; w: number; h: number }>> = {
    left: { x: 0, y: 0, w: 0.5, h: 1 },
    right: { x: 0.5, y: 0, w: 0.5, h: 1 },
    top: { x: 0, y: 0, w: 1, h: 0.5 },
    bottom: { x: 0, y: 0.5, w: 1, h: 0.5 },
    'top-left': { x: 0, y: 0, w: 0.5, h: 0.5 },
    'top-right': { x: 0.5, y: 0, w: 0.5, h: 0.5 },
    'bottom-left': { x: 0, y: 0.5, w: 0.5, h: 0.5 },
    'bottom-right': { x: 0.5, y: 0.5, w: 0.5, h: 0.5 },
    fill: { x: 0, y: 0, w: 1, h: 1 },
    'left-third': { x: 0, y: 0, w: 1 / 3, h: 1 },
    'centre-third': { x: 1 / 3, y: 0, w: 1 / 3, h: 1 },
    'right-third': { x: 2 / 3, y: 0, w: 1 / 3, h: 1 },
  };
  const cell = halves[target];
  return cell ? [cell] : [];
}

function glyphForArrangement(id: ArrangementId): { x: number; y: number; w: number; h: number }[] {
  switch (id) {
    case 'fill':
      return [{ x: 0, y: 0, w: 1, h: 1 }];
    case 'two-up':
      return [
        { x: 0, y: 0, w: 0.47, h: 1 },
        { x: 0.53, y: 0, w: 0.47, h: 1 },
      ];
    case 'stacked-two':
      return [
        { x: 0, y: 0, w: 1, h: 0.45 },
        { x: 0, y: 0.55, w: 1, h: 0.45 },
      ];
    case 'three-up':
      return [
        { x: 0, y: 0, w: 0.3, h: 1 },
        { x: 0.35, y: 0, w: 0.3, h: 1 },
        { x: 0.7, y: 0, w: 0.3, h: 1 },
      ];
    case 'focus-left':
      return [
        { x: 0, y: 0, w: 0.47, h: 1 },
        { x: 0.53, y: 0, w: 0.47, h: 0.45 },
        { x: 0.53, y: 0.55, w: 0.47, h: 0.45 },
      ];
    case 'quadrants':
      return [
        { x: 0, y: 0, w: 0.47, h: 0.45 },
        { x: 0.53, y: 0, w: 0.47, h: 0.45 },
        { x: 0, y: 0.55, w: 0.47, h: 0.45 },
        { x: 0.53, y: 0.55, w: 0.47, h: 0.45 },
      ];
  }
}

export default ArrangeMenu;
