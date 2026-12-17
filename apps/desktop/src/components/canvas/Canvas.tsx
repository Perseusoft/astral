import { type Component, Show, For, createEffect, createSignal, onCleanup, onMount, untrack } from 'solid-js';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { AstralMark } from '@astral/astral-ui';
import { dataStore } from '../../store/data';
import FloatingPanel from './FloatingPanel';
import CanvasActionBar from './CanvasActionBar';
import SelectionToolbar from './SelectionToolbar';
import SynthesisActionBar from './SynthesisActionBar';
import { AgenticRenderCard, AgenticTurnFailure } from './AgenticRender';
import { t } from '../../i18n';
import { devmcpEnabled } from '../../store/devmcp';
import { demoMode } from '../../store/demoMode';
import { agentStatus } from '../../store/agent-status';
import { createDeferredVisibility } from '../../lib/deferred-visibility';
import { parseAgentError } from '../../lib/agent-error';
import { isTauri } from '../../lib/platform';
import { TALK_MODE_ENABLED } from '../../lib/features';
import { snapPreview } from '../../store/arrangement';
import { restorePanelFromSnap, snapPanelTo, undoLayout } from '../../lib/arrange-actions';
import { canvasOrigin, canvasSize, measuredCanvasSize } from '../../lib/canvas-bounds';
import type { Size } from '../../lib/panel-layout';
import { dividerHandles, ratioFromPointer, snapShortcut, type Axis } from '../../lib/panel-snap';
import { installTextDragSource } from '../../lib/text-drag';

const Canvas: Component = () => {
  const visiblePanels = () => dataStore.panels.filter(p => !p.hidden && ((p.kind !== 'tests' && p.kind !== 'services' && p.kind !== 'requests') || devmcpEnabled()));
  const hasPanels = () => visiblePanels().length > 0;

  /* ── The agentic render state (canvas register) ──────────────────────────
     Two latches, and both are about honesty rather than taste.

     **It has to be a render turn.** Astral answers plenty of questions without
     fetching anything — a greeting, a follow-up about what is already on
     screen. Painting "agentic rendering from the UADP protocol" over those
     would be the client claiming a protocol exchange that never happened, on
     the one screen whose entire job is to make that exchange visible. So the
     card waits for a transport to say it actually reached out (`fetching` /
     `discovering`) and latches on that for the rest of the turn. The cost is
     that the first seconds of a slow turn show nothing here; the topbar's
     status line already covers them, and an empty canvas that is honest beats
     a full one that is not.

     The gate is exact on the Tauri path, where `fetching`/`discovering` are set
     from `agent:searching`, `agent:action_result` and `agent:discovering` —
     events that happened. It is optimistic on the web path, where `webProcess`
     declares `fetching` before the one round trip it makes, because the client
     there cannot see inside the gateway's loop at all. Named rather than
     papered over: on web this card can appear for a turn that fetched nothing.

     **A panel may have claimed the turn.** Re-rendering an existing panel has
     its own register — a strip in that panel's own margin, with its content
     intact underneath — and it reports its own failure too. Two surfaces
     narrating one turn is one surface too many, so the canvas stands down for
     the whole of a turn a panel armed, including the tail where the panel has
     already moved from `pending` to `failed`. */
  const panelPending = () =>
    dataStore.panels.some((p) => p.refresh?.status === 'pending');

  const [renderTurn, setRenderTurn] = createSignal(false);
  const [panelOwned, setPanelOwned] = createSignal(false);

  createEffect(() => {
    const status = agentStatus.status;
    if (status === 'thinking') {
      // A new turn is a new question: forget what the last one turned out to be.
      setRenderTurn(false);
      // The panel register arms itself *before* the question is submitted, so
      // by the time the agent is thinking the claim is already on the panel.
      // Read untracked: this latch follows the turn, not every later change to
      // some unrelated panel's refresh state.
      setPanelOwned(untrack(panelPending));
    }
    if (status === 'fetching' || status === 'discovering') setRenderTurn(true);
  });

  // A panel can also claim a turn that is already running — a reload pressed
  // while another question is still out.
  createEffect(() => {
    if (panelPending()) setPanelOwned(true);
  });

  const loading = createDeferredVisibility(
    () => renderTurn() && !panelOwned() && agentStatus.status !== 'idle',
  );

  const failed = () => renderTurn() && !panelOwned() && agentStatus.failure !== null;

  // A turn that ends in an error is the one case where the agent has words of
  // its own, and they are worth more than anything this component could write.
  // The same event FloatingPanel uses to fail a pending reload — a turn aimed
  // at an existing panel is reported there, a turn aimed at a new one here.
  //
  // Those words used to be thrown away right here. This listener declared
  // `{ message?: string }` while Rust emits a bare string, so `e.payload.message`
  // was always `undefined` and the card fell back to the generic
  // `agentic.failed` line — the agent said something specific and the one
  // component built to repeat it said "nothing to render". `parseAgentError`
  // reads either shape, so whichever the emitter sends, the sentence arrives.
  //
  // ## Why the render-turn gate below is left exactly as it is
  //
  // The sentence that prompted this fix — "I couldn't reach any of your data
  // services just now" — is emitted from routing, before any transport is
  // touched, so `renderTurn()` never arms and this card does not appear for it.
  // That was examined and kept, not overlooked. The card's whole claim is
  // "agentic rendering from the UADP protocol" over three steps, and an outage
  // turn performed none of them; opening it for a turn that never started would
  // make this component assert the exchange it exists to witness, which is the
  // one thing the rule above forbids. The chat panel does report the outage, in
  // the agent's own words, and two surfaces narrating one turn is already one
  // too many (see `panelOwned`).
  //
  // The fix is still worth having regardless of that gate: any `agent:error`
  // that arrives *after* `agent:searching` — a fetch that broke mid-flight —
  // does arm the gate, and that card now shows what broke instead of a shrug.
  /* ── Arrangement: the two things that belong to the canvas, not to a panel ──
     The snap preview is drawn here because the panel being dragged must not draw
     it: a panel's box is `overflow: hidden`, and the preview is a region of the
     *canvas* that happens to be where that panel is going.

     Undo is here because it is a canvas-level operation — an arrangement moved
     several panels and "put it back" is about all of them. It is one level and
     covers only arrange/snap; the reasoning for that boundary is in
     `store/arrangement.ts`.

     The guard on the event target is not optional. Cmd-Z inside the chat input
     is the user asking to undo their typing, and stealing it to rearrange the
     canvas would be the single most annoying thing in this changeset. */
  /* ── Snap layouts (#164): keyboard, window resize, shared dividers ─────────
     Ctrl+Option (Ctrl+Alt) with an arrow or U/I/J/K snaps the focused panel;
     see `snapShortcut`. The focused panel is the one the key event came from,
     else the frontmost visible one. Letter keys are ignored while typing: on
     Windows and Linux Ctrl+Alt is AltGr, which composes characters. */
  const [canvasBox, setCanvasBox] = createSignal(canvasSize());
  const handleList = () => {
    canvasBox(); // re-read when the canvas is resized
    return dividerHandles(visiblePanels(), canvasSize());
  };

  onMount(() => {
    const onSnapKey = (e: KeyboardEvent) => {
      if (e.getModifierState?.('AltGraph')) return;
      const action = snapShortcut(e);
      if (!action) return;
      const el = e.target as HTMLElement | null;
      if (e.code.startsWith('Key') && el?.closest('input, textarea, [contenteditable="true"]')) return;
      const fromTarget = el?.closest<HTMLElement>('[data-panel-id]')?.dataset.panelId;
      const front = visiblePanels().slice().sort((a, b) => b.zIndex - a.zIndex)[0]?.id;
      const id = fromTarget ?? front;
      if (!id) return;
      const handled = 'snap' in action ? snapPanelTo(id, action.snap) : restorePanelFromSnap(id);
      if (handled) e.preventDefault();
    };
    document.addEventListener('keydown', onSnapKey);

    // A window (or sidebar) resize changes the canvas; snapped panels follow it
    // proportionally. One recompute per frame.
    let frame = 0;
    let previous: Size | null = null;
    const relayout = () => {
      frame = 0;
      const size = canvasSize();
      setCanvasBox(size);
      dataStore.relayoutSnapped(size);
      // Free panels are stored in px: pull them back inside, and let a
      // maximized one follow the canvas.
      // Only against a measured canvas: a guessed size would shrink panels for nothing.
      const measured = measuredCanvasSize();
      if (measured) dataStore.clampToCanvas(measured, previous);
      previous = measured ?? previous;
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(relayout);
    };
    const el = document.querySelector('.astral-canvas');
    const observer = typeof ResizeObserver !== 'undefined' && el ? new ResizeObserver(schedule) : null;
    if (el) observer?.observe(el);
    schedule();
    onCleanup(() => {
      document.removeEventListener('keydown', onSnapKey);
      observer?.disconnect();
      if (frame) cancelAnimationFrame(frame);
    });
  });

  function startDividerDrag(axis: Axis, e: MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    const canvas = canvasSize();
    const origin = canvasOrigin();
    let lastPoint = axis === 'x' ? e.clientX - origin.x : e.clientY - origin.y;
    let frame = 0;
    const apply = () => {
      frame = 0;
      dataStore.setSnapDivider(axis, ratioFromPointer(axis, lastPoint, canvas), canvas);
    };
    const onMove = (ev: MouseEvent) => {
      lastPoint = axis === 'x' ? ev.clientX - origin.x : ev.clientY - origin.y;
      if (!frame) frame = requestAnimationFrame(apply);
    };
    const onUp = () => {
      if (frame) {
        cancelAnimationFrame(frame);
        apply();
      }
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  onMount(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
      if (e.key.toLowerCase() !== 'z') return;
      const el = e.target as HTMLElement | null;
      if (el?.closest('input, textarea, [contenteditable="true"]')) return;
      if (undoLayout()) e.preventDefault();
    };
    document.addEventListener('keydown', onKeyDown);
    // Annotates the WebView's own text drags with their source panel — see
    // `lib/text-drag.ts` for why this is a document listener and not a prop.
    const detachDragSource = installTextDragSource();
    onCleanup(() => {
      document.removeEventListener('keydown', onKeyDown);
      detachDragSource();
    });
  });

  onMount(() => {
    if (!isTauri()) return;
    const unlisteners: UnlistenFn[] = [];
    listen('agent:error', (e) => {
      agentStatus.fail(parseAgentError(e.payload).detail);
    }).then((u) => unlisteners.push(u));
    onCleanup(() => unlisteners.forEach((fn) => fn()));
  });

  return (
    <div class="astral-canvas" style={{
      position: 'relative',
      width: '100%',
      height: '100%',
      overflow: 'hidden',
    }}>
      {/* Snap preview — the region a dragged panel is proposing to fill.
          Below every panel and above the canvas, and pointer-transparent, so the
          drag it belongs to is unaffected by it. It shows the exact rectangle the
          panel will take, computed by the same `snapRect` that will place it, so
          what is previewed is what lands. */}
      <Show when={snapPreview()}>
        {(preview) => (
          <div
            aria-hidden="true"
            style={{
              position: 'absolute',
              left: `${preview().rect.x}px`,
              top: `${preview().rect.y}px`,
              width: `${preview().rect.width}px`,
              height: `${preview().rect.height}px`,
              "border-radius": '10px',
              border: '2px dashed rgba(255,122,61,0.75)',
              background: 'rgba(255,122,61,0.10)',
              "box-shadow": 'inset 0 0 40px rgba(255,122,61,0.08)',
              "pointer-events": 'none',
              "z-index": '1',
              transition: 'left 120ms ease, top 120ms ease, width 120ms ease, height 120ms ease',
            }}
          />
        )}
      </Show>
      {/* Shared dividers: the gap between two snapped neighbours. Dragging it
          resizes both sides at once. */}
      <For each={handleList()}>
        {(h) => (
          <div
            data-snap-divider={h.axis}
            onMouseDown={(e) => startDividerDrag(h.axis, e)}
            style={{
              position: 'absolute',
              left: `${h.rect.x}px`,
              top: `${h.rect.y}px`,
              width: `${h.rect.width}px`,
              height: `${h.rect.height}px`,
              cursor: h.axis === 'x' ? 'col-resize' : 'row-resize',
              "z-index": '100000',
            }}
          />
        )}
      </For>
      <Show when={hasPanels()} fallback={demoMode() ? <EmptyCanvas /> : <EmptyCanvasNonDemo />}>
        <For each={visiblePanels()}>
          {(panel) => <FloatingPanel panel={panel} />}
        </For>
      </Show>
      {/* Above every panel and below every bar. The loading face does not take
          pointer events (see `.astral-agentic-card`), so the panels it floats
          over stay draggable and readable while a new one is being composed. */}
      <Show when={loading() || failed()}>
        <div
          style={{
            position: 'absolute',
            left: '50%',
            top: '50%',
            transform: 'translate(-50%, -50%)',
            "z-index": '900',
            display: 'flex',
            "justify-content": 'center',
            "pointer-events": 'none',
          }}
        >
          <Show
            when={loading()}
            fallback={
              <AgenticTurnFailure
                {...(agentStatus.failure?.detail ? { detail: agentStatus.failure.detail } : {})}
                onDismiss={() => agentStatus.clearFailure()}
              />
            }
          >
            <AgenticRenderCard status={agentStatus.status} />
          </Show>
        </div>
      </Show>
      <CanvasActionBar />
      <SynthesisActionBar />
      <SelectionToolbar />
    </div>
  );
};

const EmptyCanvas: Component = () => (
  <div style={{
    display: 'flex',
    "flex-direction": 'column',
    "align-items": 'center',
    "justify-content": 'center',
    height: '100%',
    gap: '12px',
    "user-select": 'none',
  }}>
    {/* Brand logo with glow — full circle + A */}
    <div style={{
      "margin-bottom": '8px',
      animation: 'logoFloat 6s ease-in-out infinite',
      filter: 'drop-shadow(0 0 40px rgba(255,122,61,0.3)) drop-shadow(0 0 80px rgba(255,122,61,0.1))',
    }}>
      <AstralMark size={96} />
    </div>
    <h1 style={{ "font-size": 'var(--font-display)', "font-weight": 'var(--font-weight-semibold)', color: 'var(--text-primary)', "letter-spacing": '0.02em' }}>{t('canvas.hello')}</h1>
    {/* The default subtitle offers the user two ways in — type, or press the
        mic. With talk mode withheld there is no mic button to press, so the
        sentence would be instructing them to use a control that is not on
        screen. The shorter wording is the same sentence minus the half that
        stopped being true; both stay translated. */}
    <p style={{ "font-size": 'var(--font-small)', color: 'var(--text-muted)', "max-width": '240px', "text-align": 'center', "line-height": '1.6' }}>{TALK_MODE_ENABLED ? t('canvas.subtitle') : t('canvas.subtitle.typed')}</p>
  </div>
);

const EmptyCanvasNonDemo: Component = () => (
  <div style={{
    display: 'flex',
    "flex-direction": 'column',
    "align-items": 'center',
    "justify-content": 'center',
    height: '100%',
    gap: '12px',
    "user-select": 'none',
  }}>
    <div style={{
      "margin-bottom": '8px',
      animation: 'logoFloat 6s ease-in-out infinite',
      filter: 'drop-shadow(0 0 40px rgba(255,122,61,0.3)) drop-shadow(0 0 80px rgba(255,122,61,0.1))',
    }}>
      <AstralMark size={96} />
    </div>
    <h1 style={{ "font-size": 'var(--font-display)', "font-weight": 'var(--font-weight-semibold)', color: 'var(--text-primary)', "letter-spacing": '0.02em' }}>{t('canvas.hello')}</h1>
    <p style={{ "font-size": 'var(--font-small)', color: 'var(--text-muted)', "max-width": '300px', "text-align": 'center', "line-height": '1.6' }}>
      {t('canvas.subtitle.ready')}
    </p>
  </div>
);

export default Canvas;
