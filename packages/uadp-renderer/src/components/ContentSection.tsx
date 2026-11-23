import { Component, For, Show, createMemo, onCleanup } from 'solid-js';
import type { AstralComponentProps } from '../index';
import { astralExt } from '../lib/astral-sections';
import { MONO_STACK, astralAccentVars, ensureAstralStyles } from '../lib/astral-styles';
import { attachInkTreatment } from '../lib/ink-treatment';
import { parseSimpleMarkdown, type MarkdownSpan } from '../lib/simple-markdown';

ensureAstralStyles();

/**
 * Renderer for `uadp:content_section` — prose.
 *
 * The manifest asks for "heading as the section title (level 1 is larger than
 * level 2), body_md rendered as Markdown; inline code stays monospace."
 *
 * The Markdown goes through a small parser into real nodes rather than
 * `innerHTML`: this text arrives from a remote service, and a render path that
 * trusts it is a render path that executes it.
 */
export const ContentSectionComponent: Component<AstralComponentProps> = (props) => {
  const d = () => props.data as unknown as Record<string, unknown>;
  const ext = () => astralExt(props.data);
  const accent = () => ext().accent ?? props.config.theme.accent;
  const vars = createMemo(() => astralAccentVars(accent()));

  const heading = () => (d().heading ?? d().label ?? '') as string;
  const level = () => (d().level === 1 ? 1 : 2);
  const blocks = createMemo(() => parseSimpleMarkdown((d().body_md ?? d().body ?? '') as string));

  const Spans: Component<{ spans: MarkdownSpan[] }> = (p) => (
    <For each={p.spans}>
      {(span) => (
        <Show
          when={span.kind !== 'text'}
          fallback={<>{span.value}</>}
        >
          <Show
            when={span.kind === 'code'}
            fallback={<strong style={{ 'font-weight': 'var(--font-weight-semibold)', color: 'var(--text-primary)' }}>{span.value}</strong>}
          >
            <code
              style={{
                'font-family': MONO_STACK,
                'font-size': '0.92em',
                padding: '1px 5px',
                'border-radius': '4px',
                background: 'var(--surface-2)',
                border: '1px solid var(--border-subtle)',
                color: 'var(--text-primary)',
                'overflow-wrap': 'anywhere',
              }}
            >
              {span.value}
            </code>
          </Show>
        </Show>
      )}
    </For>
  );

  return (
    <section
      class="uadp-astral"
      data-uadp-type="uadp:content_section"
      style={{ ...vars(), display: 'flex', 'flex-direction': 'column', gap: '7px', 'min-width': '0' }}
    >
      <Show when={heading()}>
        <Show
          when={level() === 1}
          fallback={
            <h4
              // A section heading. Its treatment comes from `theme.ink.section`
              // and is applied only if it renders at large-text size — at 13px
              // it will not, so the measured accent is what it gets. That is
              // the rule working, not a fallback: the role is the service's,
              // the size is the reader's, and the treatment follows the size.
              ref={(el) => onCleanup(attachInkTreatment(el, 'section'))}
              style={{
                margin: '0',
                // 13px put a section heading half a point above its own body
                // text. A section of prose needs a step the eye can find.
                'font-size': 'calc(16px * var(--uadp-text-scale, 1))',
                'font-weight': 'var(--font-weight-semibold)',
                'line-height': '1.3',
                'overflow-wrap': 'anywhere',
              }}
            >
              {heading()}
            </h4>
          }
        >
          <h3
            ref={(el) => onCleanup(attachInkTreatment(el, 'title'))}
            style={{
              margin: '0',
              // A level-1 content_section is the page's headline — on the
              // landing it is the title of the manifesto, not a card's caption
              // — and 16px was neither. 24px is the size the page sets it at in
              // spirit and, not coincidentally, the size at which a service's
              // declared `title` treatment becomes admissible at all.
              'font-size': 'calc(24px * var(--uadp-text-scale, 1))',
              'font-weight': 'var(--font-weight-semibold)',
              'letter-spacing': '-0.015em',
              'line-height': '1.2',
              // No inline `color`. An inline declaration beats the stylesheet,
              // and the stylesheet is where the ink treatment lands — a
              // hard-coded `--text-primary` here is how a service's `accent`
              // heading silently rendered as plain white ink. Unthemed, this
              // inherits Astral's own primary ink exactly as before.
              'overflow-wrap': 'anywhere',
            }}
          >
            {heading()}
          </h3>
        </Show>
      </Show>

      <For each={blocks()}>
        {(block) => (
          <Show
            when={block.kind === 'list'}
            fallback={
              <p
                style={{
                  margin: '0',
                  'font-size': 'calc(12.5px * var(--uadp-text-scale, 1))',
                  'line-height': '1.7',
                  color: 'var(--text-secondary)',
                  'max-width': '68ch',
                }}
              >
                <Spans spans={block.kind === 'paragraph' ? block.spans : []} />
              </p>
            }
          >
            <ul
              // WebKit drops list semantics when list-style is none.
              role="list"
              style={{ margin: '0', padding: '0', display: 'flex', 'flex-direction': 'column', gap: '5px', 'max-width': '68ch' }}
            >
              <For each={block.kind === 'list' ? block.items : []}>
                {(item) => (
                  <li style={{ display: 'flex', gap: '9px', 'list-style': 'none', 'min-width': '0' }}>
                    {/* A drawn marker in the service's accent, not a text bullet. */}
                    <span
                      aria-hidden="true"
                      style={{
                        'flex-shrink': '0',
                        width: '5px',
                        height: '5px',
                        'border-radius': '1.5px',
                        'margin-top': '7px',
                        background: 'var(--uadp-a-ink)',
                      }}
                    />
                    <span
                      style={{
                        'font-size': 'calc(12.5px * var(--uadp-text-scale, 1))',
                        'line-height': '1.65',
                        color: 'var(--text-secondary)',
                        'min-width': '0',
                      }}
                    >
                      <Spans spans={item} />
                    </span>
                  </li>
                )}
              </For>
            </ul>
          </Show>
        )}
      </For>
    </section>
  );
};
