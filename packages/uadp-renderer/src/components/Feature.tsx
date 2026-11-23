import { Component, Show, createMemo } from 'solid-js';
import type { AstralComponentProps } from '../index';
import { astralExt } from '../lib/astral-sections';
import { astralAccentVars, ensureAstralStyles } from '../lib/astral-styles';
import { externalRefusal, requestOpenLink } from '../lib/astral-chrome';
import { rt } from '../lib/i18n';
import { ExternalLinkIcon, astralIcon } from './AstralIcons';
import { RefusedLink } from './RefusedLink';

ensureAstralStyles();

export interface FeatureProps extends AstralComponentProps {
  /**
   * Draw the hairline above the tile. The grid turns it off for the first row so
   * the section rule is not doubled.
   */
  rule?: boolean;
}

/**
 * Renderer for `uadp:feature` — one capability.
 *
 * The manifest asks for "one tile in a three-column grid: title, body, an icon
 * named by ext.astral.icon tinted with ext.astral.accent. If url is present,
 * render it as a small outbound link."
 *
 * A tile, not a card: six identical bordered boxes of icon-heading-text is the
 * default every product page reaches for, and it would read as filler next to
 * the hero. The grid is ruled instead — a hairline above each tile, like a spec
 * sheet — so the columns are legible, the accents stay the loudest colour on the
 * row, and nothing is nested inside a box inside a panel.
 */
export const FeatureComponent: Component<FeatureProps> = (props) => {
  const d = () => props.data as unknown as Record<string, unknown>;
  const ext = () => astralExt(props.data);
  const accent = () => ext().accent ?? props.config.theme.accent;
  const vars = createMemo(() => astralAccentVars(accent()));

  const title = () => (d().title ?? d().label ?? '') as string;
  const body = () => (d().body ?? d().description ?? '') as string;
  const url = () => (d().url ?? '') as string;
  /**
   * The service supplies its own link wording ("View on GitHub →"); fall back to
   * ours. A trailing arrow in that copy is dropped because the link already
   * carries a drawn one — one affordance per link, not two.
   */
  const urlLabel = () => {
    const label = ext().url_label;
    if (!label) return rt('astral.feature.open_link');
    return label.replace(/\s*[→»›>]+\s*$/, '').trim() || label;
  };

  const Icon = () => {
    const Glyph = astralIcon(ext().icon);
    return <Glyph size={16} style={{ color: 'var(--uadp-a-ink)' }} />;
  };

  return (
    <article
      class="uadp-astral"
      data-uadp-type="uadp:feature"
      style={{
        ...vars(),
        display: 'flex',
        'flex-direction': 'column',
        gap: '6px',
        'min-width': '0',
        'padding-top': props.rule === false ? '0' : '12px',
        'border-top': props.rule === false ? 'none' : '1px solid var(--border-subtle)',
      }}
    >
      <div style={{ display: 'flex', 'align-items': 'center', gap: '8px', 'min-width': '0' }}>
        <Icon />
        <h4
          style={{
            margin: '0',
            'font-size': 'calc(13px * var(--uadp-text-scale, 1))',
            'font-weight': 'var(--font-weight-semibold)',
            'letter-spacing': '-0.005em',
            'line-height': '1.3',
            color: 'var(--text-primary)',
            'overflow-wrap': 'anywhere',
          }}
        >
          {title()}
        </h4>
      </div>

      <Show when={body()}>
        <p
          style={{
            margin: '0',
            'font-size': 'calc(12px * var(--uadp-text-scale, 1))',
            'line-height': '1.6',
            color: 'var(--text-secondary)',
            'max-width': '52ch',
          }}
        >
          {body()}
        </p>
      </Show>

      <Show when={url()}>
        {/* A `url` a publisher typed is a string, not a promise that it points
            at a web page. Refused schemes are shown refused rather than
            silently dropped — see RefusedLink. */}
        <Show
          when={!externalRefusal(url())}
          fallback={<RefusedLink url={url()} refusal={externalRefusal(url())!} label={urlLabel()} />}
        >
        <a
          class="uadp-astral-link uadp-astral-link-accent"
          href={url()}
          title={rt('astral.feature.open_link_tip', { title: title() })}
          onClick={(e) => {
            e.preventDefault();
            // Through the host, not out to the OS. A feature's `url` is a page
            // about the feature — exactly the kind of thing Astral can read.
            void requestOpenLink({
              url: url(),
              title: title(),
              readable: true,
              modifiers: { altKey: e.altKey, metaKey: e.metaKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey },
            });
          }}
          style={{
            display: 'inline-flex',
            'align-items': 'center',
            gap: '5px',
            'align-self': 'flex-start',
            'margin-top': '1px',
            'font-size': 'max(min(11px, 10px), calc(11px * var(--uadp-text-scale, 1)))',
            'font-weight': 'var(--font-weight-medium)',
            cursor: 'pointer',
          }}
        >
          <ExternalLinkIcon size={11} />
          {urlLabel()}
        </a>
        </Show>
      </Show>
    </article>
  );
};
