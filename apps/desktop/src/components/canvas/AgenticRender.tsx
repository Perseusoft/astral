/**
 * The moment between the question and the panel.
 *
 * This is the second-most-seen screen in the product and until now it was
 * nothing: a menu destination composes a question, submits it as the user's own
 * turn, and then the canvas sits exactly as it was until a panel appears. The
 * agentic model is working during that gap and nothing on screen says so.
 *
 * What it says is the part that matters. A spinner means "wait", which is the
 * one thing this gap does *not* need explaining — the reader already knows they
 * are waiting. What they cannot see is that a question went to an agent, that
 * the agent is talking to a service over UADP, and that a panel is being
 * composed out of structured objects instead of a page being downloaded. That
 * distinction is the entire thesis of the product and this is the one surface
 * on which a user watches it happen, so it is spelled out, in their language,
 * with the steps the transports actually reported (`lib/agentic-render.ts`).
 *
 * ## Two registers, and why they are not the same
 *
 * A panel that is being re-rendered has a reader in the middle of it. The rule
 * established for reload holds here without amendment: a refresh never costs
 * content that was still readable, it writes in the margin. So a panel in
 * flight gets `AgenticRenderStrip` — Astral's chrome, above the body, additive,
 * with every item exactly where it was.
 *
 * A turn that is going to produce a *new* panel has nothing to lose, and gets
 * the full `AgenticRenderCard`: the mark, the sentence, the three steps. It
 * floats over the canvas and is `pointer-events: none`, because there is
 * nothing on it to press and panels underneath must stay usable.
 *
 * ## Astral's chrome, not the service's
 *
 * Both wear `.astral-chrome`. The card renders before any service identity is
 * known — which is most of the time it is on screen — and the strip renders
 * inside a panel whose body may be painted in a publisher's declared theme. A
 * statement by Astral about what Astral is doing is not something a publisher
 * may style, for the same reason the reload button and the attribution line are
 * not.
 *
 * ## Motion
 *
 * The mark breathes and the active step carries a soft sheen. Both are
 * decorative, both are gated on `motionReduced()` in JS rather than only in
 * CSS, and the rest frame is not a frozen animation: step state is carried by
 * shape and by text (a filled ring for active, a check for done, a hollow dot
 * for waiting), so the still version reads as "working" on its own. The app
 * setting can only add stillness to what the OS asked for — `motionReduced()`
 * is the OR of the two — which is the rule everywhere else in this app.
 */
import { type Component, For, Show } from 'solid-js';
import { AstralMark } from '@astral/astral-ui';
import { t } from '../../i18n';
import {
  AGENTIC_STEPS,
  agenticStepLabelKey,
  agenticStepState,
  agenticStepStateKey,
  type AgenticStepId,
  type AgenticStepState,
} from '../../lib/agentic-render';
import type { AgentStatus } from '../../store/agent-status';
import { motionReduced } from '../../store/render-prefs';
import { AlertTriangleIcon } from '../../lib/icons';

// ---------------------------------------------------------------------------
// Step marker
// ---------------------------------------------------------------------------

/**
 * The dot beside a step.
 *
 * Three distinguishable shapes, not three shades of the same one. Colour alone
 * fails for the reader who cannot separate those hues and fails again for the
 * reader whose motion is reduced and therefore has no pulse to go by, and the
 * state is also on the element as text for anything reading the page aloud.
 */
const StepDot: Component<{ state: AgenticStepState }> = (props) => {
  const live = () => props.state === 'active' && !motionReduced();
  return (
    <span
      aria-hidden="true"
      style={{
        width: '14px',
        height: '14px',
        "flex-shrink": '0',
        display: 'inline-flex',
        "align-items": 'center',
        "justify-content": 'center',
        color: props.state === 'pending' ? 'var(--text-muted)' : 'var(--accent-text)',
      }}
    >
      <Show
        when={props.state !== 'done'}
        fallback={
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="20 6 9 17 4 12" />
          </svg>
        }
      >
        <span
          class={live() ? 'astral-agentic-dot' : undefined}
          style={{
            width: props.state === 'active' ? '9px' : '7px',
            height: props.state === 'active' ? '9px' : '7px',
            "border-radius": '50%',
            border: '1.5px solid currentColor',
            background: props.state === 'active' ? 'currentColor' : 'transparent',
            display: 'inline-block',
          }}
        />
      </Show>
    </span>
  );
};

// ---------------------------------------------------------------------------
// The step list
// ---------------------------------------------------------------------------

const StepRow: Component<{ step: AgenticStepId; status: AgentStatus; service?: string }> = (props) => {
  const state = () => agenticStepState(props.step, props.status);
  const label = () =>
    t(agenticStepLabelKey(props.step, props.status, !!props.service), {
      service: props.service ?? '',
    });

  // No sheen sweeps across this row, and that is a contrast decision rather
  // than a taste one: anything translucent painted over a step's text lowers
  // the ratio of the one sentence on screen that has to be read. The row says
  // "active" with a surface, a weight and a filled dot, none of which touch the
  // ink.
  return (
    <li
      aria-current={state() === 'active' ? 'step' : undefined}
      style={{
        display: 'flex',
        "align-items": 'flex-start',
        gap: '9px',
        "border-radius": '6px',
        padding: '3px 6px',
        background: state() === 'active' ? 'var(--surface-hover)' : 'transparent',
      }}
    >
      <span style={{ "padding-top": '2px', display: 'inline-flex' }}>
        <StepDot state={state()} />
      </span>
      <span
        style={{
          "font-size": 'var(--font-small)',
          "line-height": '1.45',
          "min-width": '0',
          color: state() === 'active' ? 'var(--text-primary)' : 'var(--text-secondary)',
          "font-weight": state() === 'active' ? 'var(--font-weight-medium)' : 'var(--font-weight-regular)',
        }}
      >
        {label()}
        {/* The state in words, for anything that cannot see a shape. */}
        <span class="astral-sr-only"> — {t(agenticStepStateKey(state()))}</span>
      </span>
    </li>
  );
};

// ---------------------------------------------------------------------------
// The lockup — mark, sentence, steps
// ---------------------------------------------------------------------------

const Lockup: Component<{ status: AgentStatus; service?: string }> = (props) => (
  <>
    <div
      style={{
        position: 'relative',
        display: 'flex',
        "align-items": 'center',
        "justify-content": 'center',
        "flex-shrink": '0',
      }}
    >
      <Show when={!motionReduced()}>
        <span
          class="astral-agentic-halo"
          aria-hidden="true"
          style={{
            position: 'absolute',
            inset: '-14px',
            "border-radius": '50%',
            background: 'radial-gradient(circle, var(--accent-bg) 0%, transparent 70%)',
            "pointer-events": 'none',
          }}
        />
      </Show>
      <AstralMark
        size={56}
        class={motionReduced() ? undefined : 'astral-agentic-mark'}
        style={{ position: 'relative', display: 'block' }}
      />
    </div>

    <div style={{ "text-align": 'center', "max-width": '100%' }}>
      <div
        style={{
          "font-size": 'var(--font-h2)',
          "font-weight": 'var(--font-weight-semibold)',
          color: 'var(--text-primary)',
          "letter-spacing": 'var(--letter-spacing-wide)',
          "line-height": '1.25',
        }}
      >
        {t('agentic.render.title')}
      </div>
      <div
        style={{
          "font-size": 'var(--font-small)',
          color: 'var(--text-secondary)',
          "margin-top": '3px',
          "line-height": '1.4',
        }}
      >
        {t('agentic.render.source')}
      </div>
    </div>

    <ol
      style={{
        display: 'flex',
        "flex-direction": 'column',
        gap: '2px',
        margin: '0',
        padding: '0',
        "list-style": 'none',
        width: '100%',
      }}
    >
      <For each={AGENTIC_STEPS}>
        {(step) => (
          <StepRow
            step={step}
            status={props.status}
            {...(props.service ? { service: props.service } : {})}
          />
        )}
      </For>
    </ol>
  </>
);

// ---------------------------------------------------------------------------
// The canvas card — a turn with no panel yet
// ---------------------------------------------------------------------------

export interface AgenticRenderCardProps {
  status: AgentStatus;
}

export const AgenticRenderCard: Component<AgenticRenderCardProps> = (props) => (
  <div
    class="astral-chrome astral-agentic-card"
    role="status"
    aria-live="polite"
    aria-label={t('agentic.render.aria')}
  >
    <Lockup status={props.status} />
  </div>
);

// ---------------------------------------------------------------------------
// The canvas failure notice — the same card, saying what happened instead
// ---------------------------------------------------------------------------

export interface AgenticTurnFailureProps {
  detail?: string;
  onDismiss: () => void;
}

/**
 * A turn ended with nothing to render.
 *
 * Deliberately the same card in the same place, and deliberately the same
 * sentence shape as `panel.reload_failed`: name the thing that did not answer,
 * say what the reader still has, offer a way to put the notice away. A second
 * vocabulary for the same event would make two failures look like two problems.
 *
 * Unlike the loading face this one IS interactive, so it takes its pointer
 * events back.
 */
export const AgenticTurnFailure: Component<AgenticTurnFailureProps> = (props) => {
  /* `agentic.failed_detail` supplies the full stop after `{detail}`, because the
     details this was built for are clauses ("herald timed out"). The agent's own
     sentences are whole sentences and arrive punctuated, so without this the
     card reads "…lo intento de nuevo.. Nada de tu lienzo ha cambiado." — which
     only became visible once the canvas stopped dropping the detail. */
  const clause = () => props.detail?.replace(/[\s.\u2026]+$/u, '') ?? '';

  return (
    <div
      class="astral-chrome astral-agentic-card astral-agentic-card-interactive"
      role="status"
      aria-live="polite"
    >
      <AstralMark size={40} style={{ opacity: '0.55', display: 'block' }} />
      <div style={{ "text-align": 'center' }}>
        <div
          style={{
            display: 'inline-flex',
            "align-items": 'center',
            gap: '7px',
            "font-size": 'var(--font-body)',
            "font-weight": 'var(--font-weight-semibold)',
            color: 'var(--text-primary)',
          }}
        >
          <AlertTriangleIcon size={14} />
          {t('agentic.failed.title')}
        </div>
        <div
          style={{
            "font-size": 'var(--font-small)',
            color: 'var(--text-secondary)',
            "margin-top": '5px',
            "line-height": '1.5',
          }}
        >
          {clause()
            ? t('agentic.failed_detail', { detail: clause() })
            : t('agentic.failed')}
        </div>
      </div>
      <button
        class="icon-btn"
        onClick={props.onDismiss}
        title={t('agentic.failed_dismiss')}
        aria-label={t('agentic.failed_dismiss')}
        style={{
          "font-size": 'var(--font-small)',
          color: 'var(--accent-text)',
          padding: '5px 12px',
          width: 'auto',
          height: 'auto',
          "border-radius": '6px',
          border: '1px solid var(--border-default)',
        }}
      >
        {t('agentic.failed_dismiss')}
      </button>
    </div>
  );
};

// ---------------------------------------------------------------------------
// The in-panel strip — a panel being re-rendered
// ---------------------------------------------------------------------------

export interface AgenticRenderStripProps {
  status: AgentStatus;
  /** The publisher being asked, named in the fetch step. */
  service: string;
}

/**
 * One line above a panel's body while that panel is being asked again.
 *
 * It names the step in progress rather than listing all three. The full list
 * belongs to the card, which owns a reader's whole attention; a panel has a
 * reader mid-sentence and a three-line banner shoving their content down the
 * screen is exactly the destruction this register exists to avoid.
 *
 * Nothing below it changes. The items, the language report and the publisher
 * are untouched until a better answer arrives, and if none ever does the only
 * change is the failure line that `panel.refresh` already draws.
 */
export const AgenticRenderStrip: Component<AgenticRenderStripProps> = (props) => {
  const active = (): AgenticStepId =>
    AGENTIC_STEPS.find((s) => agenticStepState(s, props.status) === 'active') ?? 'compose';
  const label = () =>
    t(agenticStepLabelKey(active(), props.status, true), { service: props.service });

  return (
    <div
      class="astral-chrome astral-chrome-strip"
      role="status"
      aria-live="polite"
      style={{
        display: 'flex',
        "align-items": 'center',
        "flex-wrap": 'wrap',
        "row-gap": '2px',
        "column-gap": '8px',
        "padding-block": '5px',
        "border-bottom": '1px solid var(--border-subtle)',
        background: 'var(--surface-1)',
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      <Show when={!motionReduced()}>
        <span class="astral-agentic-sheen" aria-hidden="true" />
      </Show>
      <AstralMark
        size={16}
        class={motionReduced() ? undefined : 'astral-agentic-mark'}
        style={{ "flex-shrink": '0', display: 'block', position: 'relative' }}
      />
      <span
        style={{
          "font-size": '10px',
          "font-weight": 'var(--font-weight-semibold)',
          color: 'var(--text-primary)',
          "letter-spacing": 'var(--letter-spacing-wide)',
          "flex-shrink": '0',
          position: 'relative',
        }}
      >
        {t('agentic.render.title')}
      </span>
      {/* Wraps rather than truncates. A panel can be 320px wide and the step
          sentence is the only new information on this line — "Fetching
          structured data from A…" is a strip that costs vertical space and
          says nothing. A second line is cheaper than a half-sentence. */}
      <span
        style={{
          "font-size": '10px',
          "line-height": '1.4',
          color: 'var(--text-secondary)',
          "min-width": '120px',
          flex: '1 1 auto',
          position: 'relative',
        }}
      >
        {label()}
      </span>
    </div>
  );
};
