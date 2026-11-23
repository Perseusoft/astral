import { Component, For, Show, createMemo, createSignal } from 'solid-js';
import type { AstralComponentProps } from '../index';
import { astralExt } from '../lib/astral-sections';
import { astralAccentVars, ensureAstralStyles } from '../lib/astral-styles';
import { createContainerWidth, externalRefusal, requestOpenLink } from '../lib/astral-chrome';
import { rt } from '../lib/i18n';
import { ExternalLinkIcon, SparklesIcon, astralIcon } from './AstralIcons';
import { RefusedLink } from './RefusedLink';

ensureAstralStyles();

interface Fact {
  label: string;
  value: string;
}

/**
 * Renderer for `uadp:knowledge_panel` — a product hero.
 *
 * The manifest asks for exactly this: "Hero. Headline from label, entity as the
 * big title, description as the paragraph, facts as a compact label/value list,
 * image_url as the logo, source_url as the link."
 *
 * Two things the raw fields do not solve, resolved here:
 *
 * 1. `label` ("ASTRAL : The Agentic Browser") repeats `entity` ("Astral"). The
 *    entity prefix is dropped when the label starts with it, so the pair reads
 *    "Astral / The Agentic Browser" instead of saying ASTRAL twice. The label is
 *    never rewritten — only its redundant head is trimmed, and only when it
 *    matches.
 * 2. `ext.astral.tagline` is also present as a fact. It is promoted to the deck,
 *    where the best line in the payload belongs, and the duplicate fact is
 *    dropped by value — so a service that stops duplicating it loses nothing.
 */
export const KnowledgePanelComponent: Component<AstralComponentProps> = (props) => {
  const d = () => props.data as unknown as Record<string, unknown>;
  const ext = () => astralExt(props.data);
  const accent = () => ext().accent ?? props.config.theme.accent;
  const vars = createMemo(() => astralAccentVars(accent()));
  const [width, attachWidth] = createContainerWidth(520);
  const [logoFailed, setLogoFailed] = createSignal(false);

  const entity = () => (d().entity ?? d().label ?? '') as string;
  const description = () => (d().description ?? '') as string;
  const imageUrl = () => (d().image_url ?? '') as string;
  const sourceUrl = () => (d().source_url ?? '') as string;

  /** `label` with a leading repetition of `entity` trimmed off. */
  const descriptor = createMemo(() => {
    const label = (d().label ?? '') as string;
    const name = entity();
    if (!label) return '';
    if (!name) return label;
    const head = label.slice(0, name.length);
    if (head.toLowerCase() !== name.toLowerCase()) return label;
    const rest = label.slice(name.length).replace(/^\s*[:·—–|-]\s*/, '');
    return rest || label;
  });

  const facts = createMemo<Fact[]>(() => {
    const raw = d().facts;
    if (!Array.isArray(raw)) return [];
    const tagline = ext().tagline;
    return raw
      .filter((f): f is Record<string, unknown> => !!f && typeof f === 'object')
      .map((f) => ({ label: String(f.label ?? ''), value: String(f.value ?? '') }))
      .filter((f) => f.label !== '' || f.value !== '')
      // The deck already says this, larger.
      .filter((f) => !tagline || f.value !== tagline);
  });

  const factColumns = () => (width() >= 440 ? 2 : 1);

  const hostOf = (url: string): string => {
    try {
      return new URL(url).host;
    } catch {
      return url;
    }
  };

  const LogoGlyph = () => {
    const Icon = astralIcon(ext().icon);
    return <Icon size={20} style={{ color: 'var(--uadp-a-ink)' }} />;
  };

  return (
    <section
      ref={attachWidth}
      class="uadp-astral"
      data-uadp-type="uadp:knowledge_panel"
      style={{
        ...vars(),
        display: 'flex',
        'flex-direction': 'column',
        gap: '12px',
        padding: '18px 18px 20px',
        'border-radius': '12px',
        border: '1px solid var(--border-subtle)',
        background: 'var(--surface-1)',
      }}
    >
      {/* Lockup: logo, name, release stage */}
      <div style={{ display: 'flex', 'align-items': 'center', gap: '12px', 'flex-wrap': 'wrap' }}>
        <div
          style={{
            width: '40px',
            height: '40px',
            'border-radius': '11px',
            display: 'flex',
            'align-items': 'center',
            'justify-content': 'center',
            'flex-shrink': '0',
            background: 'var(--surface-2)',
            border: '1px solid var(--uadp-a-edge)',
            'box-shadow': '0 2px 8px rgba(0, 0, 0, 0.18)',
          }}
        >
          <Show when={imageUrl() && !logoFailed()} fallback={<LogoGlyph />}>
            <img loading="lazy" decoding="async"
              src={imageUrl()}
              alt=""
              aria-hidden="true"
              width="22"
              height="22"
              onError={() => setLogoFailed(true)}
              style={{ width: '22px', height: '22px', display: 'block' }}
            />
          </Show>
        </div>

        <div style={{ display: 'flex', 'flex-direction': 'column', gap: '3px', 'min-width': '0' }}>
          <div style={{ display: 'flex', 'align-items': 'baseline', gap: '8px', 'flex-wrap': 'wrap' }}>
            <h2
              style={{
                margin: '0',
                'font-size': 'calc(26px * var(--uadp-text-scale, 1))',
                'font-weight': 'var(--font-weight-semibold)',
                'letter-spacing': '-0.02em',
                'line-height': '1.1',
                color: 'var(--text-primary)',
                'overflow-wrap': 'anywhere',
              }}
            >
              {entity()}
            </h2>
            <Show when={ext().status}>
              <span
                title={rt('astral.hero.status_tip')}
                style={{
                  'font-size': 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))',
                  'font-weight': 'var(--font-weight-semibold)',
                  'text-transform': 'uppercase',
                  'letter-spacing': '0.08em',
                  color: 'var(--uadp-a-ink)',
                  background: 'var(--uadp-a-soft)',
                  border: '1px solid var(--uadp-a-edge)',
                  padding: '2px 7px',
                  'border-radius': '999px',
                  'white-space': 'nowrap',
                }}
              >
                {ext().status}
              </span>
            </Show>
          </div>
          <Show when={descriptor()}>
            <span
              style={{
                'font-size': 'max(min(11px, 10px), calc(11px * var(--uadp-text-scale, 1)))',
                'font-weight': 'var(--font-weight-semibold)',
                'text-transform': 'uppercase',
                'letter-spacing': '0.1em',
                color: 'var(--text-muted)',
                'overflow-wrap': 'anywhere',
              }}
            >
              {descriptor()}
            </span>
          </Show>
        </div>
      </div>

      {/* Deck — the payload's strongest line */}
      <Show when={ext().tagline}>
        <p
          style={{
            margin: '2px 0 0',
            'font-size': 'calc(15px * var(--uadp-text-scale, 1))',
            'font-weight': 'var(--font-weight-medium)',
            'line-height': '1.4',
            'letter-spacing': '-0.01em',
            color: 'var(--text-primary)',
            'max-width': '46ch',
          }}
        >
          {ext().tagline}
        </p>
      </Show>

      <Show when={description()}>
        <p
          style={{
            margin: '0',
            'font-size': 'calc(13px * var(--uadp-text-scale, 1))',
            'line-height': '1.65',
            color: 'var(--text-secondary)',
            'max-width': '68ch',
          }}
        >
          {description()}
        </p>
      </Show>

      {/* Facts — a spec sheet, not a row of cards */}
      <Show when={facts().length > 0}>
        <dl
          aria-label={rt('astral.hero.facts')}
          style={{
            margin: '4px 0 0',
            display: 'grid',
            'grid-template-columns': `repeat(${factColumns()}, minmax(0, 1fr))`,
            'column-gap': '20px',
          }}
        >
          <For each={facts()}>
            {(fact) => (
              <div
                style={{
                  display: 'flex',
                  'flex-direction': 'column',
                  gap: '1px',
                  padding: '7px 0',
                  'border-top': '1px solid var(--border-subtle)',
                  'min-width': '0',
                }}
              >
                <dt
                  style={{
                    'font-size': 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))',
                    'font-weight': 'var(--font-weight-semibold)',
                    'text-transform': 'uppercase',
                    'letter-spacing': '0.09em',
                    color: 'var(--text-muted)',
                  }}
                >
                  {fact.label}
                </dt>
                <dd
                  // No tabular figures here: these values are prose ("14 UADP
                  // services"), and Space Grotesk's tabular "1" opens a gap
                  // wide enough to read as "1 4".
                  style={{
                    margin: '0',
                    'font-size': 'calc(12.5px * var(--uadp-text-scale, 1))',
                    'line-height': '1.45',
                    color: 'var(--text-primary)',
                    'overflow-wrap': 'anywhere',
                  }}
                >
                  {fact.value}
                </dd>
              </div>
            )}
          </For>
        </dl>
      </Show>

      {/* Links out */}
      <Show when={sourceUrl() || ext().playground_url}>
        <div style={{ display: 'flex', 'align-items': 'center', gap: '16px', 'flex-wrap': 'wrap', 'margin-top': '2px' }}>
          {/* Both hrefs below arrived in service JSON and both end up at the OS
              opener, so both are judged before they are drawn. See RefusedLink. */}
          <Show when={sourceUrl() && !externalRefusal(sourceUrl())}
            fallback={
              <Show when={sourceUrl()}>
                <RefusedLink url={sourceUrl()} refusal={externalRefusal(sourceUrl())!} label={hostOf(sourceUrl())} />
              </Show>
            }
          >
            <a
              class="uadp-astral-link uadp-astral-link-accent"
              href={sourceUrl()}
              title={rt('astral.hero.open_site', { host: hostOf(sourceUrl()) })}
              onClick={(e) => {
                e.preventDefault();
                // The publisher's own page. Readable: it is the canonical
                // article behind the panel, so "read it in Astral" is a real
                // offer rather than a card that re-renders what is on screen.
                void requestOpenLink({
                  url: sourceUrl(),
                  title: hostOf(sourceUrl()),
                  domain: hostOf(sourceUrl()),
                  readable: true,
                  modifiers: { altKey: e.altKey, metaKey: e.metaKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey },
                });
              }}
              style={{
                display: 'inline-flex',
                'align-items': 'center',
                gap: '6px',
                'font-size': 'calc(12px * var(--uadp-text-scale, 1))',
                'font-weight': 'var(--font-weight-medium)',
                cursor: 'pointer',
              }}
            >
              <ExternalLinkIcon size={13} />
              {hostOf(sourceUrl())}
            </a>
          </Show>
          <Show when={ext().playground_url && !externalRefusal(ext().playground_url ?? '')}
            fallback={
              <Show when={ext().playground_url}>
                <RefusedLink
                  url={ext().playground_url ?? ''}
                  refusal={externalRefusal(ext().playground_url ?? '')!}
                  label={rt('astral.hero.open_playground')}
                />
              </Show>
            }
          >
            <a
              class="uadp-astral-link uadp-astral-link-quiet"
              href={ext().playground_url}
              title={rt('astral.hero.open_playground')}
              onClick={(e) => {
                e.preventDefault();
                // `readable: false`. The playground is an interactive web app,
                // not a page with an article in it — there is nothing for the
                // deriver to extract, so offering "read it as UADP" would be
                // offering an empty panel. It opens in Astral's own browser.
                void requestOpenLink({
                  url: ext().playground_url ?? '',
                  title: rt('astral.hero.playground'),
                  readable: false,
                  modifiers: { altKey: e.altKey, metaKey: e.metaKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey },
                });
              }}
              style={{
                display: 'inline-flex',
                'align-items': 'center',
                gap: '6px',
                'font-size': 'calc(12px * var(--uadp-text-scale, 1))',
                cursor: 'pointer',
              }}
            >
              <SparklesIcon size={13} />
              {rt('astral.hero.playground')}
            </a>
          </Show>
        </div>
      </Show>
    </section>
  );
};
