/**
 * The one page / group / row pattern every Settings tab is built from (#122).
 *
 *  - `SettingsPage`: the tab's container and header. Same padding, width and
 *    title treatment on every tab, so the left edge never moves between tabs.
 *  - `SettingsGroup`: an optional label outside a card that holds rows. Rows are
 *    separated by a hairline (the CSS lives in `index.css`, keyed on
 *    `data-settings-row`, so rows that come from child components still get it).
 *  - `SettingsRow`: label and description on the left, the control on the right;
 *    `stacked` puts a wide control under the text; `details` adds a "More
 *    information" disclosure for text that does not fit in two lines.
 *  - `SettingsCallout`: a status message inside a card (info, warning, danger),
 *    with an optional retry and the raw technical text behind a disclosure.
 *
 * The state of a control is shown by the control (a switch), never by colouring
 * the card around it.
 */
import { type JSX, Show, createSignal, createUniqueId, splitProps } from 'solid-js';
import { t } from '../../i18n';

type DivProps = Omit<JSX.HTMLAttributes<HTMLDivElement>, 'children' | 'title'>;

/* ── Page ─────────────────────────────────────────────────────────────────── */

export interface SettingsPageProps extends DivProps {
  title: string;
  /** One short line under the title. */
  subtitle?: string;
  /** Right of the title (a count, a refresh button). */
  actions?: JSX.Element;
  children: JSX.Element;
}

export function SettingsPage(props: SettingsPageProps): JSX.Element {
  const [local, rest] = splitProps(props, ['title', 'subtitle', 'actions', 'children', 'style']);
  return (
    <div
      {...rest}
      data-settings-page
      style={{
        display: 'flex',
        'flex-direction': 'column',
        gap: 'var(--space-5)',
        padding: 'var(--space-5)',
        'max-width': '600px',
        width: '100%',
        margin: '0 auto',
        'box-sizing': 'border-box',
        ...(local.style as JSX.CSSProperties | undefined),
      }}
    >
      <header data-settings-header style={{ display: 'flex', 'align-items': 'flex-start', gap: 'var(--space-3)' }}>
        <div style={{ flex: '1', 'min-width': '0' }}>
          <h2
            data-settings-title
            style={{
              margin: '0',
              'font-size': 'var(--font-h2)',
              'font-weight': '600',
              'line-height': '1.3',
              color: 'var(--text-primary)',
            }}
          >
            {local.title}
          </h2>
          <Show when={local.subtitle}>
            <p
              data-settings-subtitle
              style={{
                margin: '4px 0 0',
                'font-size': 'var(--font-small)',
                'line-height': '1.5',
                color: 'var(--text-muted)',
              }}
            >
              {local.subtitle}
            </p>
          </Show>
        </div>
        <Show when={local.actions}>
          <div style={{ 'flex-shrink': '0', display: 'flex', 'align-items': 'center', gap: 'var(--space-2)' }}>
            {local.actions}
          </div>
        </Show>
      </header>
      {local.children}
    </div>
  );
}

/* ── Group ────────────────────────────────────────────────────────────────── */

export interface SettingsGroupProps extends DivProps {
  /** Section label, sentence case. Omit for an unlabelled card. */
  label?: string;
  children: JSX.Element;
}

export function SettingsGroup(props: SettingsGroupProps): JSX.Element {
  const [local, rest] = splitProps(props, ['label', 'children', 'style']);
  const labelId = `settings-group-${createUniqueId()}`;
  return (
    <section
      {...(rest as JSX.HTMLAttributes<HTMLElement>)}
      data-settings-group
      aria-labelledby={local.label ? labelId : undefined}
      style={local.style}
    >
      <Show when={local.label}>
        <div
          id={labelId}
          data-settings-group-label
          style={{
            'font-size': '11px',
            'font-weight': '500',
            'line-height': '1.3',
            color: 'var(--text-muted)',
            margin: '0 0 var(--space-2)',
            padding: '0 var(--space-1)',
          }}
        >
          {local.label}
        </div>
      </Show>
      <div
        data-settings-card
        style={{
          background: 'var(--surface-1)',
          'border-radius': 'var(--radius-lg)',
          padding: '0',
          overflow: 'hidden',
        }}
      >
        {local.children}
      </div>
    </section>
  );
}

/* ── Row ──────────────────────────────────────────────────────────────────── */

export interface SettingsRowProps extends DivProps {
  label: JSX.Element;
  /** At most two lines; put anything longer in `details`. */
  description?: JSX.Element;
  /** The control, vertically centred on the right (or under the text if `stacked`). */
  children?: JSX.Element;
  /** Put a wide control under the text, left-aligned. */
  stacked?: boolean;
  /** A dependent sub-row, indented 16px. */
  nested?: boolean;
  /** Extra copy behind a "More information" disclosure. */
  details?: JSX.Element;
  /** Id for the label element, so a control can be `aria-labelledby` it. */
  labelId?: string;
}

export function SettingsRow(props: SettingsRowProps): JSX.Element {
  const [local, rest] = splitProps(props, [
    'label', 'description', 'children', 'stacked', 'nested', 'details', 'labelId', 'style',
  ]);
  const [open, setOpen] = createSignal(false);
  const detailsId = `settings-details-${createUniqueId()}`;

  const text = (
    <div style={{ flex: '1', 'min-width': '0' }}>
      <div
        id={local.labelId}
        data-settings-row-label
        style={{ 'font-size': 'var(--font-ui)', 'font-weight': '500', 'line-height': '1.4', color: 'var(--text-primary)' }}
      >
        {local.label}
      </div>
      <Show when={local.description}>
        <div
          data-settings-row-description
          style={{ 'font-size': 'var(--font-small)', 'font-weight': '400', 'line-height': '1.5', color: 'var(--text-muted)', 'margin-top': '2px' }}
        >
          {local.description}
        </div>
      </Show>
      <Show when={local.details}>
        <button
          type="button"
          data-settings-more
          aria-expanded={open()}
          aria-controls={detailsId}
          onClick={() => setOpen(!open())}
          style={{
            'margin-top': '4px',
            padding: '0',
            border: 'none',
            background: 'transparent',
            cursor: 'pointer',
            'font-family': 'inherit',
            'font-size': 'var(--font-small)',
            'font-weight': '500',
            color: 'var(--accent-text, var(--text-secondary))',
            'text-decoration': 'underline',
            'text-underline-offset': '2px',
          }}
        >
          {t('settings.row.more')}
        </button>
        <div
          id={detailsId}
          data-settings-details
          hidden={!open()}
          style={{
            display: open() ? 'block' : 'none',
            'margin-top': '6px',
            'font-size': 'var(--font-small)',
            'line-height': '1.5',
            color: 'var(--text-muted)',
            'word-break': 'break-word',
          }}
        >
          {local.details}
        </div>
      </Show>
    </div>
  );

  return (
    <div
      {...rest}
      data-settings-row
      data-nested={local.nested ? '' : undefined}
      data-stacked={local.stacked ? '' : undefined}
      style={{
        display: 'flex',
        'flex-direction': local.stacked ? 'column' : 'row',
        'align-items': local.stacked ? 'stretch' : 'center',
        gap: local.stacked ? 'var(--space-3)' : 'var(--space-4)',
        padding: `12px 16px 12px ${local.nested ? '32px' : '16px'}`,
        'min-height': local.description ? '52px' : '44px',
        'box-sizing': 'border-box',
        ...(local.style as JSX.CSSProperties | undefined),
      }}
    >
      {text}
      <Show when={local.children}>
        <div
          data-settings-row-control
          style={{
            display: 'flex',
            'align-items': 'center',
            'justify-content': local.stacked ? 'flex-start' : 'flex-end',
            gap: 'var(--space-2)',
            'flex-shrink': '0',
            'max-width': '100%',
          }}
        >
          {local.children}
        </div>
      </Show>
    </div>
  );
}

/* ── Callout ──────────────────────────────────────────────────────────────── */

export type SettingsCalloutVariant = 'info' | 'warning' | 'danger';

export interface SettingsCalloutProps extends DivProps {
  variant: SettingsCalloutVariant;
  /** The localized one-line message. */
  children: JSX.Element;
  /** Danger: shows a "Try again" button. */
  onRetry?: () => void;
  /** Danger: the raw technical text, shown in mono behind "Details". */
  details?: string | null;
}

const STATUS_COLOR: Record<SettingsCalloutVariant, string> = {
  info: 'var(--info)',
  warning: 'var(--warning)',
  danger: 'var(--danger)',
};

function StatusIcon(props: { variant: SettingsCalloutVariant }): JSX.Element {
  return (
    <svg
      width="16" height="16" viewBox="0 0 24 24" fill="none"
      stroke={STATUS_COLOR[props.variant]} stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
      aria-hidden="true" style={{ 'flex-shrink': '0', 'margin-top': '1px' }}
    >
      <Show
        when={props.variant === 'warning'}
        fallback={
          <>
            <circle cx="12" cy="12" r="10" />
            <path d={props.variant === 'info' ? 'M12 16v-4M12 8h.01' : 'M12 8v4M12 16h.01'} />
          </>
        }
      >
        <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
        <path d="M12 9v4M12 17h.01" />
      </Show>
    </svg>
  );
}

export function SettingsCallout(props: SettingsCalloutProps): JSX.Element {
  const [local, rest] = splitProps(props, ['variant', 'children', 'onRetry', 'details', 'style']);
  const [open, setOpen] = createSignal(false);
  const detailsId = `settings-callout-${createUniqueId()}`;
  const linkButton = {
    padding: '0',
    border: 'none',
    background: 'transparent',
    cursor: 'pointer',
    'font-family': 'inherit',
    'font-size': 'var(--font-small)',
    'font-weight': '500',
    color: 'var(--text-primary)',
    'text-decoration': 'underline',
    'text-underline-offset': '2px',
  } as const;

  return (
    <div
      {...rest}
      data-settings-row
      data-settings-callout={local.variant}
      role={local.variant === 'danger' ? 'alert' : 'status'}
      style={{ padding: '12px 16px', 'box-sizing': 'border-box', ...(local.style as JSX.CSSProperties | undefined) }}
    >
      <div
        style={{
          display: 'flex',
          gap: 'var(--space-3)',
          padding: '10px 12px',
          'border-radius': 'var(--radius-md)',
          background: 'var(--surface-2)',
          'align-items': 'flex-start',
        }}
      >
        <StatusIcon variant={local.variant} />
        <div style={{ flex: '1', 'min-width': '0' }}>
          <div style={{ 'font-size': 'var(--font-small)', 'line-height': '1.5', color: 'var(--text-secondary)' }}>
            {local.children}
          </div>
          <Show when={local.variant === 'danger' && (local.onRetry || local.details)}>
            <div style={{ display: 'flex', gap: 'var(--space-3)', 'margin-top': '6px' }}>
              <Show when={local.onRetry}>
                <button type="button" data-settings-callout-retry onClick={() => local.onRetry?.()} style={linkButton}>
                  {t('settings.callout.retry')}
                </button>
              </Show>
              <Show when={local.details}>
                <button
                  type="button"
                  data-settings-callout-details
                  aria-expanded={open()}
                  aria-controls={detailsId}
                  onClick={() => setOpen(!open())}
                  style={linkButton}
                >
                  {t('settings.callout.details')}
                </button>
              </Show>
            </div>
            <Show when={local.details}>
              <pre
                id={detailsId}
                data-settings-callout-raw
                hidden={!open()}
                style={{
                  display: open() ? 'block' : 'none',
                  margin: '6px 0 0',
                  'font-family': 'var(--font-mono)',
                  'font-size': 'var(--font-caption)',
                  'line-height': '1.45',
                  color: 'var(--text-muted)',
                  'white-space': 'pre-wrap',
                  'word-break': 'break-word',
                }}
              >
                {local.details}
              </pre>
            </Show>
          </Show>
        </div>
      </div>
    </div>
  );
}
