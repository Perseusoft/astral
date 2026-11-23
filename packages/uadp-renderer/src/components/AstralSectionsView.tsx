import { Component, For, Match, Show, Switch, createMemo } from 'solid-js';
import type { ComponentConfig, UadpObject } from '@astral/uadp-core';
import { defaultConfigs } from '../defaults/index';
import {
  astralExt,
  downloadGridColumns,
  downloadGridMaxWidthPx,
  groupAstralSections,
  isDownloadForPlatform,
  orderDownloads,
  type AstralSectionGroup,
} from '../lib/astral-sections';
import { MONO_STACK, astralAccentVars, ensureAstralStyles } from '../lib/astral-styles';
import { createContainerWidth, detectDevicePlatform } from '../lib/astral-chrome';
import { releaseManifestState } from '../lib/release-manifest-store';
import { rt } from '../lib/i18n';
import { RetryIcon, ShieldAlertIcon } from './AstralIcons';
import { ContentSectionComponent } from './ContentSection';
import { DownloadComponent } from './Download';
import { FeatureComponent } from './Feature';
import { FlowStepComponent } from './FlowStep';
import { KnowledgePanelComponent } from './KnowledgePanel';

ensureAstralStyles();

/** Section heading copy, keyed by the manifest's own section ids. */
const SECTION_LABEL_KEY: Record<string, string> = {
  overview: 'astral.section.overview',
  how_it_works: 'astral.section.how_it_works',
  features: 'astral.section.features',
  protocol: 'astral.section.protocol',
  downloads: 'astral.section.downloads',
};

/**
 * A panel narrower than this cannot hold five steps side by side: each column
 * needs roughly 130px before the monospace bodies start wrapping into slivers.
 * Panels open at 360–480px, so the stepper is vertical until the reader widens
 * or maximises the panel — degrading, as the manifest asks, rather than breaking.
 */
const STEPPER_HORIZONTAL_MIN = 640;
const FEATURES_THREE_COL_MIN = 660;
const FEATURES_TWO_COL_MIN = 430;

export interface AstralSectionsViewProps {
  /** The mixed feed, exactly as the service returned it. */
  items: UadpObject[];
  /**
   * Host override for theming. Each item still prefers its own
   * `ext.astral.accent`, which is the colour the service declared for it.
   */
  config?: ComponentConfig;
}

function configFor(item: UadpObject, override?: ComponentConfig): ComponentConfig {
  if (override) return override;
  return defaultConfigs[item.uadp_type] ?? defaultConfigs['uadp:unknown'];
}

/**
 * Last-resort item renderer for a type that turns up inside an Astral section
 * without a component of its own. Deliberately plain, and deliberately not
 * `UnknownComponent`: that one is styled for a Tailwind page, and dropping it
 * into a floating panel would look like a bug.
 */
const FallbackItem: Component<{ item: UadpObject }> = (props) => {
  const d = () => props.item as unknown as Record<string, unknown>;
  const body = () => (d().body ?? d().description ?? d().body_md ?? '') as string;
  return (
    <div style={{ display: 'flex', 'flex-direction': 'column', gap: '3px', 'min-width': '0' }}>
      <span style={{ 'font-size': 'calc(12.5px * var(--uadp-text-scale, 1))', 'font-weight': 'var(--font-weight-medium)', color: 'var(--text-primary)' }}>
        {props.item.label}
      </span>
      <Show when={body()}>
        <span style={{ 'font-size': 'calc(12px * var(--uadp-text-scale, 1))', 'line-height': '1.6', color: 'var(--text-secondary)' }}>{body()}</span>
      </Show>
      <span style={{ 'font-family': MONO_STACK, 'font-size': 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)' }}>
        {props.item.uadp_type}
      </span>
    </div>
  );
};

/**
 * The Astral service view: one mixed feed, presented the way the service asked.
 *
 * `ai_hints.rendering.config` in `/.well-known/uadp.json` names a presentation
 * per section — hero, stepper (horizontal, vertical when narrow), a
 * three-column grid, prose, a download list — and this is the client honouring
 * it instead of paging through twenty cards. The layout decisions come from the
 * manifest; the breakpoints come from the panel's own measured width, because
 * these panels float and resize independently of the window.
 */
export const AstralSectionsView: Component<AstralSectionsViewProps> = (props) => {
  const [width, attachWidth] = createContainerWidth(560);
  const groups = createMemo<AstralSectionGroup[]>(() => groupAstralSections(props.items));

  const featureColumns = () => {
    const w = width();
    if (w >= FEATURES_THREE_COL_MIN) return 3;
    if (w >= FEATURES_TWO_COL_MIN) return 2;
    return 1;
  };
  const stepperHorizontal = () => width() >= STEPPER_HORIZONTAL_MIN;

  const sectionLabel = (id: string): string => {
    const key = SECTION_LABEL_KEY[id];
    if (key) return rt(key);
    // A section the manifest did not declare: show the service's own id rather
    // than inventing a name for it.
    return id.replace(/_/g, ' ');
  };

  const Header: Component<{ group: AstralSectionGroup; first: boolean }> = (p) => (
    <header
      style={{
        display: 'flex',
        'align-items': 'center',
        gap: '10px',
        'margin-top': p.first ? '0' : '26px',
        'margin-bottom': '2px',
      }}
    >
      <h3
        style={{
          margin: '0',
          'font-size': 'max(min(10.5px, 10px), calc(10.5px * var(--uadp-text-scale, 1)))',
          'font-weight': 'var(--font-weight-semibold)',
          'text-transform': 'uppercase',
          'letter-spacing': '0.12em',
          color: 'var(--text-muted)',
          'white-space': 'nowrap',
        }}
      >
        {sectionLabel(p.group.id)}
      </h3>
      <span aria-hidden="true" style={{ flex: '1', height: '1px', background: 'var(--border-subtle)' }} />
      <Show when={p.group.items.length > 1}>
        <span
          class="uadp-astral-num"
          style={{ 'font-family': MONO_STACK, 'font-size': 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)' }}
        >
          {p.group.items.length}
        </span>
      </Show>
    </header>
  );

  const Stepper: Component<{ group: AstralSectionGroup }> = (p) => (
    <ol
      // WebKit drops list semantics when list-style is none; this keeps them.
      role="list"
      style={{
        margin: '0',
        padding: '0',
        display: 'flex',
        'flex-direction': stepperHorizontal() ? 'row' : 'column',
        gap: '0',
        'align-items': stepperHorizontal() ? 'flex-start' : 'stretch',
      }}
    >
      <For each={p.group.items}>
        {(item, index) => (
          <Show
            when={item.uadp_type === 'uadp:flow_step'}
            fallback={
              <li style={{ 'list-style': 'none', 'padding-bottom': '12px' }}>
                <FallbackItem item={item} />
              </li>
            }
          >
            <FlowStepComponent
              data={item}
              config={configFor(item, props.config)}
              orientation={stepperHorizontal() ? 'horizontal' : 'vertical'}
              isLast={index() === p.group.items.length - 1}
              nextAccent={astralExt(p.group.items[index() + 1] ?? item).accent}
              total={p.group.items.length}
              animationIndex={index()}
            />
          </Show>
        )}
      </For>
    </ol>
  );

  const FeatureGrid: Component<{ group: AstralSectionGroup }> = (p) => (
    <div
      style={{
        display: 'grid',
        'grid-template-columns': `repeat(${featureColumns()}, minmax(0, 1fr))`,
        'column-gap': '22px',
        'row-gap': '14px',
      }}
    >
      <For each={p.group.items}>
        {(item, index) => (
          <Show
            when={item.uadp_type === 'uadp:feature'}
            fallback={<FallbackItem item={item} />}
          >
            <FeatureComponent
              data={item}
              config={configFor(item, props.config)}
              rule={index() >= featureColumns()}
            />
          </Show>
        )}
      </For>
    </div>
  );

  /**
   * The downloads section: a grid of peers, with the reader's own build first.
   *
   * Two decisions live here rather than in the card, because both are
   * properties of the SET and a card cannot see its siblings.
   *
   * **Which one is theirs.** `detectDevicePlatform()` answers an OS, not a
   * chip — a UA string on an Apple Silicon Mac still says "Intel Mac OS X" —
   * so a service publishing two macOS builds has two cards that genuinely
   * match. Rather than guess, all matches are marked and all matches are
   * hoisted; the reader picks the architecture from the chip on the card, which
   * is the one thing they know and we do not. Order is otherwise the service's,
   * preserved within both halves.
   *
   * **Where the manifest failure is said.** Normally every card resolves
   * against one release manifest. When it cannot be read the grid says so once
   * and offers one retry, instead of repeating the same sentence under five
   * cards; the cards then simply carry no version, which is the honest state
   * for an object that never had one to print.
   */
  const DownloadGrid: Component<{ group: AstralSectionGroup }> = (p) => {
    const anyUnsigned = () => p.group.items.some((item) => astralExt(item).unsigned === true);

    const here = detectDevicePlatform();
    const isYours = (item: UadpObject) => isDownloadForPlatform(item, here);
    const ordered = createMemo(() => orderDownloads(p.group.items, here));
    const columns = () => downloadGridColumns(width(), p.group.items.length);

    const manifests = createMemo(() => {
      const urls = new Set<string>();
      for (const item of p.group.items) {
        const url = astralExt(item).resolve?.manifest_url;
        if (url) urls.add(url);
      }
      return [...urls].map((url) => ({ url, entry: releaseManifestState(url) }));
    });

    const failures = () =>
      manifests().filter((m) => m.entry.state().status === 'error');

    const reasonMessage = (reason: string): string => {
      switch (reason) {
        case 'http':
          return rt('astral.download.error.http');
        case 'malformed':
          return rt('astral.download.error.malformed');
        case 'timeout':
          return rt('astral.download.error.timeout');
        default:
          return rt('astral.download.error.network');
      }
    };

    return (
      <div style={{ display: 'flex', 'flex-direction': 'column', gap: '8px' }}>
        <Show when={anyUnsigned()}>
          <div
            style={{
              display: 'flex',
              'align-items': 'flex-start',
              gap: '8px',
              'font-size': 'max(min(11.5px, 10px), calc(11.5px * var(--uadp-text-scale, 1)))',
              'line-height': '1.55',
              color: 'var(--text-muted)',
              'max-width': '68ch',
            }}
          >
            <span style={{ 'margin-top': '1px', color: 'var(--text-muted)', display: 'flex' }}>
              <ShieldAlertIcon size={13} />
            </span>
            <span>{rt('astral.download.unsigned_notice')}</span>
          </div>
        </Show>

        {/* Said once for the whole grid: the cards below simply carry no
            version, which is the honest thing for an object that never had
            one to print. */}
        <For each={failures()}>
          {(failure) => (
            <div
              style={{
                display: 'flex',
                'align-items': 'center',
                gap: '10px',
                'flex-wrap': 'wrap',
                'font-size': 'max(min(11.5px, 10px), calc(11.5px * var(--uadp-text-scale, 1)))',
                'line-height': '1.55',
                color: 'var(--text-muted)',
                'max-width': '68ch',
              }}
            >
              <span>
                {reasonMessage(
                  (failure.entry.state() as { reason?: string }).reason ?? 'network',
                )}
              </span>
              <button
                type="button"
                class="uadp-astral-btn uadp-astral-btn-quiet"
                title={rt('astral.download.retry')}
                onClick={() => failure.entry.retry()}
              >
                <RetryIcon size={11} />
                {rt('astral.download.retry')}
              </button>
            </div>
          )}
        </For>

        <div
          class="uadp-astral-dl-grid"
          style={{
            'grid-template-columns': `repeat(${columns()}, minmax(0, 1fr))`,
            'max-width': `${downloadGridMaxWidthPx(columns())}px`,
          }}
        >
          <For each={ordered()}>
            {(item) => (
              <Show
                when={item.uadp_type === 'uadp:download'}
                fallback={<FallbackItem item={item} />}
              >
                <DownloadComponent
                  data={item}
                  config={configFor(item, props.config)}
                  yours={isYours(item)}
                />
              </Show>
            )}
          </For>
        </div>
      </div>
    );
  };

  const Prose: Component<{ group: AstralSectionGroup }> = (p) => (
    <div style={{ display: 'flex', 'flex-direction': 'column', gap: '16px' }}>
      <For each={p.group.items}>
        {(item) => (
          <Show
            when={item.uadp_type === 'uadp:content_section'}
            fallback={<FallbackItem item={item} />}
          >
            <ContentSectionComponent data={item} config={configFor(item, props.config)} />
          </Show>
        )}
      </For>
    </div>
  );

  const Hero: Component<{ group: AstralSectionGroup }> = (p) => (
    <div style={{ display: 'flex', 'flex-direction': 'column', gap: '10px' }}>
      <For each={p.group.items}>
        {(item) => (
          <Show
            when={item.uadp_type === 'uadp:knowledge_panel'}
            fallback={<FallbackItem item={item} />}
          >
            <KnowledgePanelComponent data={item} config={configFor(item, props.config)} />
          </Show>
        )}
      </For>
    </div>
  );

  /**
   * One item, drawn by whichever component owns its type.
   *
   * This is the difference between "a section the manifest did not declare" and
   * "a section that renders as nothing". The landing's index page uses the five
   * declared sections; every other page — the manifesto, the protocol spec, the
   * comparisons — groups its prose under section ids of its own (`intro`,
   * `theses`, `closing`), and those fell through to a fallback that printed the
   * object's label and its type. Eleven paragraphs of a manifesto rendered as
   * eleven type names. A section id the client does not recognise says nothing
   * about the ITEMS in it: their `uadp_type` is still a type this package has a
   * renderer for, and using it is the whole point of having one.
   */
  const SectionItem: Component<{ item: UadpObject }> = (p) => (
    <Switch fallback={<FallbackItem item={p.item} />}>
      <Match when={p.item.uadp_type === 'uadp:content_section'}>
        <ContentSectionComponent data={p.item} config={configFor(p.item, props.config)} />
      </Match>
      <Match when={p.item.uadp_type === 'uadp:knowledge_panel'}>
        <KnowledgePanelComponent data={p.item} config={configFor(p.item, props.config)} />
      </Match>
      <Match when={p.item.uadp_type === 'uadp:feature'}>
        <FeatureComponent data={p.item} config={configFor(p.item, props.config)} />
      </Match>
      <Match when={p.item.uadp_type === 'uadp:download'}>
        <DownloadComponent data={p.item} config={configFor(p.item, props.config)} />
      </Match>
      <Match when={p.item.uadp_type === 'uadp:flow_step'}>
        <FlowStepComponent
          data={p.item}
          config={configFor(p.item, props.config)}
          orientation="vertical"
          isLast
        />
      </Match>
    </Switch>
  );

  /** Anything the manifest did not declare still renders, as a plain stack. */
  const Loose: Component<{ group: AstralSectionGroup }> = (p) => (
    <div style={{ display: 'flex', 'flex-direction': 'column', gap: '16px' }}>
      <For each={p.group.items}>{(item) => <SectionItem item={item} />}</For>
    </div>
  );

  /**
   * Chrome between sections (rules, counts, focus rings) is tinted with the
   * feed's own leading accent — the overview's `ext.astral.accent`, which is the
   * service accent its manifest declares. No literal colour is invented here.
   */
  const rootAccent = () => {
    for (const item of props.items) {
      const declared = astralExt(item).accent;
      if (declared) return declared;
    }
    return props.config?.theme.accent ?? 'var(--accent)';
  };

  return (
    <div
      ref={attachWidth}
      class="uadp-astral"
      data-uadp-service="astral"
      style={{
        ...astralAccentVars(rootAccent()),
        display: 'flex',
        'flex-direction': 'column',
        padding: '12px 14px 20px',
        'min-width': '0',
      }}
    >
      <For each={groups()}>
        {(group, index) => (
          <>
            {/* The overview is the first thing on screen and names itself; a
                label above it would be a kicker over the product's own title.
                Every other section gets one, because its headings live inside
                its items. */}
            <Show when={!(group.id === 'overview' && index() === 0)}>
              <Header group={group} first={index() === 0} />
            </Show>
            <Switch fallback={<Loose group={group} />}>
              <Match when={group.id === 'overview'}>
                <Hero group={group} />
              </Match>
              <Match when={group.id === 'how_it_works'}>
                <Stepper group={group} />
              </Match>
              <Match when={group.id === 'features'}>
                <FeatureGrid group={group} />
              </Match>
              <Match when={group.id === 'protocol'}>
                <Prose group={group} />
              </Match>
              <Match when={group.id === 'downloads'}>
                <DownloadGrid group={group} />
              </Match>
            </Switch>
          </>
        )}
      </For>
    </div>
  );
};
