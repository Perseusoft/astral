import { type Component, Show, For, createSignal, createMemo } from 'solid-js';
import type { DataItem, FloatingPanel } from '../../store/data';
import { defaultConfigs, resolveComponent, UnknownComponent } from '@astral/uadp-renderer';
import { BASE_FIELDS, MAX_CHARS, MAX_LINES, parseJsonLine, toCappedLines } from '../../lib/uadp-json';
import { declaredIgnored } from '../../lib/declared-ignored';
import { t } from '../../i18n';

/**
 * "How is this rendered?" — the inspector that opens the curtain on UADP.
 *
 * Astral's whole pitch is that it renders structured protocol objects instead
 * of HTML, and that claim is invisible from the outside: the user sees a card.
 * This overlay shows the three artefacts behind any rendered item, explicitly
 * labelled and explicitly separated:
 *
 *   1. what the service sent      → the raw UADP object
 *   2. what the service declared  → `ai_hints` from its manifest
 *   3. what Astral actually used  → the built-in `ComponentConfig` for the type
 *
 * (2) and (3) are deliberately NOT presented as cause and effect. Today the
 * hints arrive and the layout still comes from the built-in config per type;
 * the closing note says so in one line. That gap is the interesting part — the
 * protocol carries the instruction even where the client has not caught up.
 *
 * Theme tokens only (light + dark), scrollable at any panel width, and every
 * string goes through `t()`.
 */

function valueColor(raw: string): string {
  const v = raw.trim().replace(/,$/, '');
  if (v === '' || v === '{' || v === '}' || v === '[' || v === ']') return 'var(--text-ghost)';
  if (v.startsWith('"')) return 'var(--horizon)';
  if (v === 'true' || v === 'false' || v === 'null') return 'var(--amber)';
  if (/^-?\d/.test(v)) return 'var(--amber)';
  return 'var(--text-secondary)';
}

/**
 * Pretty-printed, colourised, capped JSON.
 *
 * `highlight` marks top-level keys that should stand out — used to make the
 * UADP base fields visually distinct from a service's own extensions.
 */
const JsonBlock: Component<{ value: unknown; highlight?: readonly string[] }> = (props) => {
  const capped = createMemo(() => toCappedLines(props.value));
  const highlighted = createMemo(() => new Set(props.highlight ?? []));

  return (
    <div>
      <div
        class="mono"
        style={{
          background: 'var(--surface-1)',
          border: '1px solid var(--border-subtle)',
          'border-radius': '8px',
          padding: '8px 10px',
          'font-size': '10.5px',
          'line-height': '1.55',
          color: 'var(--text-secondary)',
          // Long values WRAP rather than scrolling sideways. Horizontal scroll
          // inside a block that itself sits in a vertically-scrolling panel is
          // miserable to drive with a trackpad, and UADP payloads are full of
          // long URLs and body text — the part you most want to read was the
          // part you could not reach.
          'overflow-x': 'hidden',
          'overscroll-behavior': 'contain',
        }}
      >
        <For each={capped().lines}>
          {(line) => {
            const parsed = parseJsonLine(line);
            // Base fields get the accent; a service's own keys stay muted, so
            // the guaranteed part of the object reads apart from the ext.* part.
            const isBase = parsed.topLevel && highlighted().has(parsed.key!);
            return (
              // pre-wrap keeps the indentation that makes the nesting readable
              // while letting a long string break; anywhere is needed because a
              // URL has no spaces to break on.
              <div style={{ 'white-space': 'pre-wrap', 'overflow-wrap': 'anywhere', 'word-break': 'normal' }}>
                <span>{parsed.indent}</span>
                <Show when={parsed.key !== undefined}>
                  <span
                    style={{
                      color: isBase ? 'var(--accent)' : 'var(--text-muted)',
                      'font-weight': isBase ? 'var(--font-weight-semibold)' : 'var(--font-weight-regular)',
                    }}
                  >
                    "{parsed.key}"
                  </span>
                  <span style={{ color: 'var(--text-ghost)' }}>{parsed.separator}</span>
                </Show>
                <span style={{ color: valueColor(parsed.rest) }}>{parsed.rest}</span>
              </div>
            );
          }}
        </For>
      </div>
      <Show when={capped().truncated}>
        <div
          style={{
            'font-size': 'var(--font-caption)',
            color: 'var(--text-muted)',
            'margin-top': '4px',
          }}
        >
          {t('inspector.truncated', { lines: String(MAX_LINES), chars: String(MAX_CHARS) })}
        </div>
      </Show>
    </div>
  );
};

/** A numbered section with a title, one explanatory line, and its content. */
const Section: Component<{ n: number; title: string; subtitle: string; color: string; children: any }> = (
  props,
) => (
  <section style={{ display: 'flex', 'flex-direction': 'column', gap: '8px' }}>
    <div style={{ display: 'flex', 'align-items': 'baseline', gap: '8px' }}>
      <span
        class="mono"
        style={{
          'flex-shrink': '0',
          width: '18px',
          height: '18px',
          display: 'inline-flex',
          'align-items': 'center',
          'justify-content': 'center',
          'border-radius': '5px',
          background: `${props.color}22`,
          border: `1px solid ${props.color}55`,
          color: props.color,
          'font-size': '10px',
          'font-weight': 'var(--font-weight-semibold)',
        }}
      >
        {props.n}
      </span>
      <div style={{ 'min-width': '0' }}>
        <div
          style={{
            'font-size': 'var(--font-small)',
            'font-weight': 'var(--font-weight-semibold)',
            color: 'var(--text-primary)',
          }}
        >
          {props.title}
        </div>
        <div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'line-height': '1.5' }}>
          {props.subtitle}
        </div>
      </div>
    </div>
    <div style={{ display: 'flex', 'flex-direction': 'column', gap: '10px', 'padding-left': '26px' }}>
      {props.children}
    </div>
  </section>
);

/** Small uppercase caption above a JSON block. */
const BlockLabel: Component<{ text: string }> = (props) => (
  <div
    style={{
      'font-size': '9.5px',
      'font-weight': 'var(--font-weight-semibold)',
      'letter-spacing': 'var(--letter-spacing-wide)',
      'text-transform': 'uppercase',
      color: 'var(--text-ghost)',
      'margin-bottom': '4px',
    }}
  >
    {props.text}
  </div>
);

/**
 * Rebuild the UADP object the way the renderer sees it: the service's payload
 * plus the four guaranteed base fields, filled in from the item when the
 * payload omitted them (exactly what FloatingPanel does before rendering).
 */
function baseFieldsOf(item: DataItem): Record<string, unknown> {
  const d = item.data;
  return {
    uadp_type: item.uadpType,
    id: (d.id as string) ?? item.id,
    ts: (d.ts as number | string) ?? item.receivedAt,
    label: d.label ?? d.title ?? d.name ?? d.subject ?? null,
  };
}

/** The service's own payload — everything that is not a base field or `ext`. */
function payloadOf(item: DataItem): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(item.data)) {
    if ((BASE_FIELDS as readonly string[]).includes(k) || k === 'ext') continue;
    out[k] = v;
  }
  return out;
}

interface Props {
  panel: FloatingPanel;
  items: DataItem[];
  color: string;
  onClose: () => void;
}

export const UadpInspector: Component<Props> = (props) => {
  const [index, setIndex] = createSignal(0);

  const item = createMemo<DataItem | undefined>(() => props.items[Math.min(index(), props.items.length - 1)]);
  const ext = createMemo(() => {
    const e = item()?.data.ext;
    return e && typeof e === 'object' && Object.keys(e as object).length > 0 ? e : null;
  });

  /**
   * Section 2 shows the manifest's `ai_hints` verbatim (`declaredHints`). Older
   * sessions and the gateway path only ever stored the flattened `hints`, so
   * fall back to those rather than claiming the service declared nothing.
   */
  const declared = createMemo<unknown>(() => {
    const raw = props.panel.declaredHints;
    if (raw && Object.keys(raw).length > 0) return raw;
    const flat = props.panel.hints ?? {};
    const cleaned = Object.fromEntries(Object.entries(flat).filter(([, v]) => v !== undefined && v !== ''));
    return Object.keys(cleaned).length > 0 ? cleaned : null;
  });

  /**
   * What this build did not read in what the service declared (§23.5).
   *
   * Shown in section 2 because it belongs beside the declaration it is about,
   * and phrased as a fact about ASTRAL — "this client does not read X" —
   * because that is the only thing a reader can honestly say here. A key from
   * a vocabulary newer than this build and a typo in a manifest are
   * indistinguishable from the reading chair; only the publisher's own lint
   * can tell them apart, and a publisher who used a newer field correctly must
   * not be shown as having done something wrong.
   */
  const ignored = createMemo<string[]>(() => declaredIgnored(props.panel));

  const config = createMemo(() => {
    const type = item()?.uadpType ?? 'uadp:unknown';
    return defaultConfigs[type] ?? defaultConfigs['uadp:unknown'];
  });

  /** True when no renderer is registered for this type — config is a fallback. */
  const isFallbackRenderer = createMemo(() => {
    const type = item()?.uadpType;
    return !type || resolveComponent(type) === UnknownComponent;
  });

  return (
    <div
      // Sits below the 36px drag header so the panel can still be moved and
      // closed while the inspector is open.
      style={{
        position: 'absolute',
        left: '0',
        right: '0',
        top: '36px',
        bottom: '0',
        'z-index': '150',
        background: 'var(--panel-bg)',
        'backdrop-filter': 'var(--panel-blur)',
        '-webkit-backdrop-filter': 'var(--panel-blur)',
        display: 'flex',
        'flex-direction': 'column',
      }}
      onMouseDown={(e: MouseEvent) => e.stopPropagation()}
    >
      {/* Inspector header */}
      <div
        style={{
          'flex-shrink': '0',
          display: 'flex',
          'align-items': 'center',
          gap: '8px',
          padding: '8px 10px',
          'border-bottom': `1px solid ${props.color}40`,
          background: 'var(--surface-1)',
        }}
      >
        <svg
          width="13"
          height="13"
          viewBox="0 0 24 24"
          fill="none"
          stroke={props.color}
          stroke-width="1.8"
          stroke-linecap="round"
          stroke-linejoin="round"
          style={{ 'flex-shrink': '0' }}
        >
          <path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2" />
          <path d="m9 9 3 6 3-6" />
        </svg>
        <div style={{ 'min-width': '0', flex: '1' }}>
          <div
            style={{
              'font-size': 'var(--font-small)',
              'font-weight': 'var(--font-weight-semibold)',
              color: 'var(--text-primary)',
              overflow: 'hidden',
              'text-overflow': 'ellipsis',
              'white-space': 'nowrap',
            }}
          >
            {t('inspector.open')}
          </div>
          <div
            class="mono"
            style={{
              'font-size': '10px',
              color: 'var(--text-ghost)',
              overflow: 'hidden',
              'text-overflow': 'ellipsis',
              'white-space': 'nowrap',
            }}
          >
            {props.panel.serviceId} · {item()?.uadpType ?? '—'}
          </div>
        </div>

        {/* Item pager — an inspector shows one object at a time */}
        <Show when={props.items.length > 1}>
          <div style={{ display: 'flex', 'align-items': 'center', gap: '2px', 'flex-shrink': '0' }}>
            <button
              class="icon-btn"
              style={{ width: '20px', height: '20px' }}
              aria-label={t('inspector.prev_item')}
              title={t('inspector.prev_item')}
              onClick={() => setIndex((i) => (i - 1 + props.items.length) % props.items.length)}
            >
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
                <path d="m15 18-6-6 6-6" />
              </svg>
            </button>
            <span class="mono" style={{ 'font-size': '10px', color: 'var(--text-muted)', 'white-space': 'nowrap' }}>
              {t('inspector.item_of', { current: String(index() + 1), total: String(props.items.length) })}
            </span>
            <button
              class="icon-btn"
              style={{ width: '20px', height: '20px' }}
              aria-label={t('inspector.next_item')}
              title={t('inspector.next_item')}
              onClick={() => setIndex((i) => (i + 1) % props.items.length)}
            >
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
                <path d="m9 18 6-6-6-6" />
              </svg>
            </button>
          </div>
        </Show>

        <button
          class="icon-btn"
          style={{ width: '22px', height: '22px', 'flex-shrink': '0' }}
          aria-label={t('inspector.close')}
          title={t('inspector.close')}
          onClick={() => props.onClose()}
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      </div>

      {/* Body — the only vertical scroller; `contain` stops it chaining into
          the canvas when it bottoms out. */}
      <div
        style={{
          flex: '1',
          'overflow-y': 'auto',
          'overscroll-behavior': 'contain',
          padding: '12px 10px 16px',
          display: 'flex',
          'flex-direction': 'column',
          gap: '18px',
        }}
      >
        <Show
          when={item()}
          fallback={
            <div style={{ 'font-size': 'var(--font-small)', color: 'var(--text-muted)', padding: '12px 0' }}>
              {t('inspector.empty')}
            </div>
          }
        >
          {(current) => (
            <>
              {/* ── 1 · What the service sent ── */}
              <Section n={1} title={t('inspector.sent.title')} subtitle={t('inspector.sent.subtitle')} color={props.color}>
                <div>
                  <BlockLabel text={t('inspector.sent.base')} />
                  <JsonBlock value={baseFieldsOf(current())} highlight={BASE_FIELDS} />
                </div>
                <div>
                  <BlockLabel text={t('inspector.sent.payload')} />
                  <JsonBlock value={payloadOf(current())} />
                </div>
                <div>
                  <BlockLabel text={t('inspector.sent.ext')} />
                  <Show
                    when={ext()}
                    fallback={
                      <div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>
                        {t('inspector.sent.no_ext')}
                      </div>
                    }
                  >
                    <JsonBlock value={ext()} />
                  </Show>
                </div>
              </Section>

              {/* ── 2 · Declared by the service ── */}
              <Section
                n={2}
                title={t('inspector.declared.title')}
                subtitle={t('inspector.declared.subtitle')}
                color={props.color}
              >
                <Show
                  when={declared()}
                  fallback={
                    <div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>
                      {t('inspector.declared.empty')}
                    </div>
                  }
                >
                  <JsonBlock value={declared()} />
                </Show>

                {/* Nothing at all when this build read every key and every
                    word — which is the normal case, and the quiet one. */}
                <Show when={ignored().length > 0}>
                  <div>
                    <BlockLabel text={t('inspector.declared.ignored')} />
                    <div
                      style={{
                        'font-size': 'var(--font-caption)',
                        'line-height': '1.6',
                        color: 'var(--text-muted)',
                        'margin-bottom': '6px',
                      }}
                    >
                      {t('inspector.declared.ignored_note')}
                    </div>
                    <div
                      class="mono"
                      style={{
                        display: 'flex',
                        'flex-direction': 'column',
                        gap: '2px',
                        background: 'var(--surface-1)',
                        border: '1px solid var(--border-subtle)',
                        'border-radius': '8px',
                        padding: '8px 10px',
                        'font-size': '10.5px',
                        'line-height': '1.55',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      <For each={ignored()}>
                        {(path) => (
                          <div style={{ 'white-space': 'pre-wrap', 'overflow-wrap': 'anywhere' }}>{path}</div>
                        )}
                      </For>
                    </div>
                  </div>
                </Show>
              </Section>

              {/* ── 3 · Used by Astral ── */}
              <Section
                n={3}
                title={t('inspector.used.title')}
                subtitle={t('inspector.used.subtitle', { type: current().uadpType })}
                color={props.color}
              >
                <Show when={isFallbackRenderer()}>
                  <div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>
                    {t('inspector.used.fallback')}
                  </div>
                </Show>
                <JsonBlock value={config()} />
              </Section>

              {/* The one honest line about 2 vs 3. */}
              <div
                style={{
                  'border-top': '1px dashed var(--border-default)',
                  'padding-top': '10px',
                  'font-size': 'var(--font-caption)',
                  'line-height': '1.6',
                  color: 'var(--text-muted)',
                }}
              >
                {t('inspector.note')}
              </div>
            </>
          )}
        </Show>
      </div>
    </div>
  );
};

/**
 * Demo Mode strip above the rendered component. Deliberately discreet — one
 * line, panel accent, no banner — because it sits on top of real content.
 */
export const InspectorDemoBar: Component<{ uadpType: string; color: string; onOpen: () => void }> = (props) => (
  <button
    onClick={() => props.onOpen()}
    title={t('inspector.open')}
    aria-label={t('inspector.open')}
    // The gutter comes from the shared strip class, not from a number typed
    // here: every full-width row of Astral chrome lines up with every other,
    // and none of them can quietly lose its inset when it moves.
    class="astral-chrome-strip"
    style={{
      'flex-shrink': '0',
      display: 'flex',
      'align-items': 'center',
      gap: '6px',
      width: '100%',
      'padding-block': '4px',
      background: 'var(--surface-1)',
      border: 'none',
      'border-bottom': '1px solid var(--border-subtle)',
      cursor: 'pointer',
      'text-align': 'left',
      'font-family': 'inherit',
      transition: 'background 150ms ease',
    }}
    onMouseDown={(e: MouseEvent) => e.stopPropagation()}
    onMouseEnter={(e) => {
      e.currentTarget.style.background = 'var(--surface-2)';
    }}
    onMouseLeave={(e) => {
      e.currentTarget.style.background = 'var(--surface-1)';
    }}
  >
    <span
      style={{
        width: '5px',
        height: '5px',
        'border-radius': '50%',
        background: props.color,
        'flex-shrink': '0',
      }}
    />
    <span
      class="mono"
      style={{
        'font-size': '9.5px',
        color: 'var(--text-ghost)',
        overflow: 'hidden',
        'text-overflow': 'ellipsis',
        'white-space': 'nowrap',
      }}
    >
      {props.uadpType}
    </span>
    <span
      style={{
        'margin-left': 'auto',
        'font-size': 'var(--font-caption)',
        color: 'var(--text-muted)',
        'white-space': 'nowrap',
        overflow: 'hidden',
        'text-overflow': 'ellipsis',
      }}
    >
      {t('inspector.open')} →
    </span>
  </button>
);
