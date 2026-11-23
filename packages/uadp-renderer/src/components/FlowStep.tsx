import { Component, Show, createMemo } from 'solid-js';
import type { AstralComponentProps } from '../index';
import { astralExt } from '../lib/astral-sections';
import { MONO_STACK, astralAccentVars, ensureAstralStyles } from '../lib/astral-styles';
import { hexAlpha, readableAccent, themeBackground } from '../lib/astral-theme';
import { rt } from '../lib/i18n';
import { astralIcon } from './AstralIcons';

ensureAstralStyles();

export type FlowStepOrientation = 'horizontal' | 'vertical';

export interface FlowStepProps extends AstralComponentProps {
  /** Set by the stepper; a step rendered on its own stays vertical. */
  orientation?: FlowStepOrientation;
  /** Last step draws no connector. */
  isLast?: boolean;
  /** Raw accent of the following step — the connector fades from this to that. */
  nextAccent?: string;
  /** How many steps the flow has, for the accessible label. */
  total?: number;
  /** Position in the entrance stagger. */
  animationIndex?: number;
  /** Off when the flow is re-rendered rather than newly arrived. */
  animate?: boolean;
}

/**
 * Renderer for `uadp:flow_step` — one stage of a flow.
 *
 * The manifest asks for "one stage in a five-step horizontal stepper (vertical
 * on narrow viewports), ordered by step … stage as a small uppercase eyebrow
 * tinted with ext.astral.accent, title in bold, body in monospace. Draw a
 * connector to next_id."
 *
 * Read the data before the word "eyebrow" decides the design: `stage` is "Ask",
 * `title` is "User". The stage is the step's *name* and the title is what acts
 * in it, so `stage` is set as this element's heading — small, uppercase, tinted,
 * exactly as asked — with `title` beneath it as its subject. That is a heading
 * and a subtitle, not a decorative kicker above a heading.
 *
 * `body` really is machine voice — a quoted request, matched service ids, a
 * well-known path, a token lifetime, a component list — so monospace is
 * carrying code, data and measurement rather than costume.
 */
export const FlowStepComponent: Component<FlowStepProps> = (props) => {
  const d = () => props.data as unknown as Record<string, unknown>;
  const ext = () => astralExt(props.data);
  const accent = () => ext().accent ?? props.config.theme.accent;
  const vars = createMemo(() => astralAccentVars(accent()));
  const horizontal = () => props.orientation === 'horizontal';
  /**
   * Only a step inside a stepper draws a connector. A step dispatched on its own
   * has nothing to connect to, and a rail running off into nothing would be a
   * promise the page does not keep.
   */
  const showConnector = () => props.orientation !== undefined && props.isLast !== true;

  const step = () => (typeof d().step === 'number' ? (d().step as number) : null);
  const stage = () => (d().stage ?? d().label ?? '') as string;
  const title = () => (d().title ?? '') as string;
  const body = () => (d().body ?? '') as string;

  /**
   * The connector fades from this step's ink to the next step's, so the colour
   * literally hands over at each stage. Uses the measured ink, not the raw
   * accent: a 1px rail in raw amber is invisible on the light theme.
   */
  const connectorBackground = createMemo(() => {
    const bg = themeBackground();
    const from = readableAccent(accent(), bg);
    const to = props.nextAccent ? readableAccent(props.nextAccent, bg) : from;
    const axis = horizontal() ? '90deg' : '180deg';
    return `linear-gradient(${axis}, ${hexAlpha(from, 'a6')}, ${hexAlpha(to, '59')})`;
  });

  const delay = () => `${(props.animationIndex ?? 0) * 90}ms`;

  const accessibleLabel = () => {
    const n = step();
    if (n === null) return stage();
    return props.total
      ? rt('astral.flow.step_of', { n: String(n), total: String(props.total), stage: stage() })
      : rt('astral.flow.step', { n: String(n), stage: stage() });
  };

  const Icon = () => {
    const Glyph = astralIcon(ext().icon);
    return <Glyph size={12} style={{ color: 'var(--uadp-a-ink)' }} />;
  };

  const Dot = () => (
    <div
      class={props.animate === false ? undefined : 'uadp-astral-anim-node'}
      style={{
        width: '26px',
        height: '26px',
        'border-radius': '999px',
        'flex-shrink': '0',
        display: 'flex',
        'align-items': 'center',
        'justify-content': 'center',
        background: 'var(--uadp-a-soft)',
        border: '1px solid var(--uadp-a-edge)',
        'animation-delay': delay(),
      }}
    >
      <span
        class="uadp-astral-num"
        aria-hidden="true"
        style={{
          'font-family': MONO_STACK,
          'font-size': 'max(min(11px, 10px), calc(11px * var(--uadp-text-scale, 1)))',
          'font-weight': 'var(--font-weight-semibold)',
          'line-height': '1',
          color: 'var(--uadp-a-ink)',
        }}
      >
        {step() ?? '·'}
      </span>
    </div>
  );

  const Connector = () => (
    <div
      aria-hidden="true"
      // `uadp-t-connector` is the role `ambient.connector: flow` attaches to
      // (§20.4): the line between flow steps, drawn toward `next_id`. It is a
      // class and not a behaviour — whether anything travels along it is
      // decided by the region's ambient attributes and its run controller.
      class={[
        props.animate === false
          ? ''
          : horizontal()
            ? 'uadp-astral-anim-rail-x'
            : 'uadp-astral-anim-rail-y',
        'uadp-t-connector',
        horizontal() ? '' : 'uadp-t-connector-y',
      ]
        .filter(Boolean)
        .join(' ')}
      style={
        horizontal()
          ? {
              flex: '1',
              height: '1px',
              margin: '0 7px',
              'min-width': '8px',
              background: connectorBackground(),
              'animation-delay': delay(),
            }
          : {
              width: '1px',
              flex: '1',
              margin: '7px 0 0',
              'min-height': '10px',
              background: connectorBackground(),
              'animation-delay': delay(),
            }
      }
    />
  );

  const Content = () => (
    <div style={{ display: 'flex', 'flex-direction': 'column', gap: '3px', 'min-width': '0' }}>
      {/* The rail shows the sequence; this says it. */}
      <span class="uadp-astral-sr">{accessibleLabel()}</span>
      <h4
        style={{
          margin: '0',
          display: 'flex',
          'align-items': 'center',
          gap: '5px',
          'font-size': 'max(min(10.5px, 10px), calc(10.5px * var(--uadp-text-scale, 1)))',
          'font-weight': 'var(--font-weight-semibold)',
          'text-transform': 'uppercase',
          'letter-spacing': '0.1em',
          color: 'var(--uadp-a-ink)',
        }}
      >
        <Icon />
        <span style={{ 'overflow-wrap': 'anywhere' }}>{stage()}</span>
      </h4>
      <Show when={title()}>
        <span
          style={{
            'font-size': 'calc(13px * var(--uadp-text-scale, 1))',
            'font-weight': 'var(--font-weight-medium)',
            'line-height': '1.3',
            color: 'var(--text-primary)',
            'overflow-wrap': 'anywhere',
          }}
        >
          {title()}
        </span>
      </Show>
      <Show when={body()}>
        <span
          style={{
            'font-family': MONO_STACK,
            'font-size': 'max(min(11px, 10px), calc(11px * var(--uadp-text-scale, 1)))',
            'line-height': '1.5',
            color: 'var(--text-secondary)',
            'overflow-wrap': 'anywhere',
          }}
        >
          {body()}
        </span>
      </Show>
      <Show when={ext().subsystem}>
        <span
          title={rt('astral.flow.subsystem')}
          style={{
            'font-family': MONO_STACK,
            'font-size': 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))',
            'line-height': '1.4',
            color: 'var(--text-muted)',
            'overflow-wrap': 'anywhere',
          }}
        >
          {ext().subsystem}
        </span>
      </Show>
    </div>
  );

  return (
    <li
      class="uadp-astral"
      data-uadp-type="uadp:flow_step"
      style={{
        ...vars(),
        'list-style': 'none',
        'min-width': '0',
        ...(horizontal()
          ? { flex: '1', display: 'flex', 'flex-direction': 'column', gap: '9px', 'padding-right': '2px' }
          : { display: 'grid', 'grid-template-columns': '26px minmax(0, 1fr)', 'column-gap': '12px' }),
      }}
    >
      <Show
        when={horizontal()}
        fallback={
          <>
            <div style={{ display: 'flex', 'flex-direction': 'column', 'align-items': 'center', 'align-self': 'stretch' }}>
              <Dot />
              <Show when={showConnector()}>
                <Connector />
              </Show>
            </div>
            <div style={{ "padding-bottom": showConnector() ? "18px" : "0", "min-width": "0" }}>
              <Content />
            </div>
          </>
        }
      >
        <>
          <div style={{ display: 'flex', 'align-items': 'center' }}>
            <Dot />
            <Show when={showConnector()}>
              <Connector />
            </Show>
          </div>
          <Content />
        </>
      </Show>
    </li>
  );
};
