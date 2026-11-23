import { For, Show, type Component } from 'solid-js';
import { ASTRAL_CHROME_CLASS, ASTRAL_CHROME_STRIP_CLASS } from '../lib/chrome-tokens';
import { rLanguageName, rt } from '../lib/i18n';
import { languageMarking } from '../lib/nav-language-mark';
import type { NavDestination, ServiceMenu } from '../lib/navigation-model';

/**
 * A service's own map of itself, rendered as somewhere the user can go.
 *
 * ## Why this is Astral's chrome and not the service's
 *
 * Everything else a service sends is content: cards, prose, prices. This is a
 * control surface — pressing a row makes Astral act on the user's behalf. A
 * menu the publisher can paint is a menu the publisher can shape into a
 * decision: make one destination look like the panel's close button, animate a
 * row until it is pressed, tint the "only in English" mark until it disappears.
 * The service already gets the whole body of the panel to look like itself; it
 * does not also get the steering.
 *
 * So the service's words go inside (node labels are its copy, forwarded
 * verbatim through its own `i18n` overlay) and every sentence AROUND them is
 * Astral's, in Astral's type, on Astral's surface. `.astral-chrome` is belt and
 * braces: this component is mounted outside any themed region today, and the
 * class means it would still be Astral's if someone ever nested it inside one.
 *
 * ## Why a list and not a tree
 *
 * Thirteen nodes with parents IS a tree, but a tree control answers "what is
 * the structure of this service", and nobody in a chat panel is asking that.
 * They are asking "is there more, and can I have it". So structural nodes —
 * the ones with children and no endpoint, which are unfetchable by definition —
 * become headings, their children become rows, and nothing expands or
 * collapses. Two levels, no state, no chevrons, and the whole map is legible at
 * a glance in a 320px panel.
 *
 * ## What a press does
 *
 * It asks. Astral does not open pages; `onActivate` is expected to put a
 * question to the agent, which is why the footer says so out loud — a control
 * that silently types into the user's own chat should tell them it will.
 */

export interface ServiceNavigationProps {
  menu: ServiceMenu;
  /** The publisher's name, for every tooltip. Already identified by the host. */
  serviceName: string;
  /** Ask the agent for this destination. */
  onActivate: (destination: NavDestination) => void;
}

/**
 * Vertical rhythm only — the horizontal inset comes from
 * `.astral-chrome-strip`, so these headings line up with every other strip in
 * the panel and keep doing so if the gutter token ever changes.
 */
const HEADING_STYLE = {
  'font-size': 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))',
  'font-weight': 'var(--font-weight-medium)',
  'letter-spacing': '0.06em',
  'text-transform': 'uppercase' as const,
  color: 'var(--text-ghost)',
  padding: '6px 0 2px',
};

/** The mark on a destination the user would not be able to read. */
const LanguageMark: Component<{ destination: NavDestination; serviceName: string }> = (props) => {
  const name = () => rLanguageName(props.destination.servedLanguage ?? '');
  return (
    <span
      class={ASTRAL_CHROME_CLASS}
      title={rt('render.nav.only_in_tip', { service: props.serviceName, language: name() })}
      aria-label={rt('render.nav.only_in_tip', { service: props.serviceName, language: name() })}
      style={{
        'flex-shrink': '0',
        'font-size': 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))',
        'line-height': '1.4',
        padding: '2px 6px',
        'border-radius': '999px',
        border: '1px solid var(--border-subtle)',
        background: 'var(--surface-2)',
        color: 'var(--text-muted)',
        'white-space': 'nowrap',
      }}
    >
      {rt('render.nav.only_in', { language: name() })}
    </span>
  );
};

const DestinationRow: Component<{
  destination: NavDestination;
  serviceName: string;
  /** False when the list says it once at the top instead. */
  marked: boolean;
  onActivate: (destination: NavDestination) => void;
}> = (props) => {
  /**
   * Tooltip and accessible name are the same sentence: what pressing does, the
   * service's own one-line description of the place, and the language caveat
   * when there is one. Joined with ' · ', the same shape the content-language
   * badge uses, so the two read alike wherever they meet.
   *
   * The description lives HERE rather than under the label. As a second line it
   * doubled every row, and ten nodes then needed scrolling in a panel where
   * four fit — which defeats the one thing this menu is for, showing at a
   * glance that the service has more.
   */
  const tip = (): string =>
    [
      rt('render.nav.item_tip', { place: props.destination.label, service: props.serviceName }),
      props.destination.description ?? '',
      props.destination.readable
        ? ''
        : rt('render.nav.only_in', { language: rLanguageName(props.destination.servedLanguage ?? '') }),
    ]
      .filter(Boolean)
      .join(' · ');

  return (
    <li style={{ 'list-style': 'none', margin: '0' }}>
      <button
        type="button"
        title={tip()}
        aria-label={tip()}
        onClick={() => props.onActivate(props.destination)}
        style={{
          display: 'flex',
          'align-items': 'center',
          gap: '8px',
          width: '100%',
          'min-height': '44px',
          // Horizontal space is the strip's gutter plus a hair, so the hover
          // highlight has room without the text drifting out of alignment with
          // the headings above it.
          padding: `8px 4px 8px ${props.destination.depth === 1 ? 18 : 4}px`,
          background: 'transparent',
          border: 'none',
          'border-radius': '6px',
          cursor: 'pointer',
          'text-align': 'left',
          color: 'var(--text-primary)',
          font: 'inherit',
          'font-size': 'var(--font-small)',
        }}
        onMouseEnter={(e) => {
          e.currentTarget.style.background = 'var(--surface-2)';
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.background = 'transparent';
        }}
      >
        <span
          aria-hidden="true"
          style={{
            'flex-shrink': '0',
            width: '5px',
            height: '5px',
            'border-radius': '50%',
            background: 'var(--text-ghost)',
          }}
        />
        <span
          style={{
            'min-width': '0',
            flex: '1',
            overflow: 'hidden',
            'text-overflow': 'ellipsis',
            'white-space': 'nowrap',
            'font-weight': 'var(--font-weight-medium)',
          }}
        >
          {props.destination.label}
        </span>
        <Show when={props.marked}>
          <LanguageMark destination={props.destination} serviceName={props.serviceName} />
        </Show>
        {/* The affordance for "this asks", not "this navigates": a speech
            bubble rather than a chevron. */}
        <svg
          aria-hidden="true"
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="var(--text-ghost)"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          style={{ 'flex-shrink': '0' }}
        >
          <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
        </svg>
      </button>
    </li>
  );
};

export const ServiceNavigation: Component<ServiceNavigationProps> = (props) => {
  /**
   * Said once at the top when it is true of every destination, per node when it
   * is not — the same rule the themed bar follows, out of the same module.
   *
   * Ten rows of "Only in English" under a heading that could carry one is the
   * failure mode this list shares with the bar: a mark on everything
   * distinguishes nothing. The per-row tooltip keeps saying it either way.
   */
  const marking = () => languageMarking(props.menu.groups.flatMap((group) => group.items));

  return (
    <nav
      class={`${ASTRAL_CHROME_CLASS} ${ASTRAL_CHROME_STRIP_CLASS}`}
      aria-label={rt('render.nav.aria', { service: props.serviceName })}
      style={{
        display: 'flex',
        'flex-direction': 'column',
        // A share of the PANEL, not of the window: these panels float and
        // resize independently, and `45vh` of a tall screen swallowed a short
        // panel whole. The host gives the panel a definite height, so a
        // percentage resolves against the thing the reader is actually looking
        // at. Whatever does not fit scrolls.
        'max-height': '45%',
        'min-height': '0',
        overflow: 'auto',
        'padding-block': '6px 8px',
        background: 'var(--surface-1)',
        'border-bottom': '1px solid var(--border-subtle)',
      }}
    >
      <div
        style={{
          ...HEADING_STYLE,
          display: 'flex',
          'align-items': 'baseline',
          gap: '6px',
          'flex-wrap': 'wrap',
        }}
      >
        <span>{rt('render.nav.title', { service: props.serviceName })}</span>
        <Show when={marking().bar}>
          {(language) => (
            <span
              class={ASTRAL_CHROME_CLASS}
              title={rt('render.nav.only_in_all_tip', {
                service: props.serviceName,
                language: rLanguageName(language()),
              })}
              style={{
                'font-size': 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))',
                'font-weight': 'var(--font-weight-regular)',
                'letter-spacing': 'normal',
                'text-transform': 'none',
                padding: '1px 6px',
                'border-radius': '999px',
                border: '1px solid var(--border-subtle)',
                background: 'var(--surface-2)',
                color: 'var(--text-muted)',
                'white-space': 'nowrap',
              }}
            >
              {rt('render.nav.only_in', { language: rLanguageName(language()) })}
            </span>
          )}
        </Show>
      </div>

      {/* Where the user already is. Stated, never offered — a menu that lists
          the page you are reading teaches you it is decorative. */}
      <Show when={props.menu.current}>
        {(current) => (
          <div
            title={rt('render.nav.here_tip', { place: current().label, service: props.serviceName })}
            aria-label={rt('render.nav.here_tip', { place: current().label, service: props.serviceName })}
            style={{
              display: 'flex',
              'align-items': 'center',
              gap: '6px',
              padding: '4px 0 6px',
              'font-size': 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))',
              color: 'var(--text-muted)',
              'min-width': '0',
            }}
          >
            <span style={{ 'flex-shrink': '0' }}>{rt('render.nav.here')}</span>
            <span
              style={{
                color: 'var(--text-secondary)',
                overflow: 'hidden',
                'text-overflow': 'ellipsis',
                'white-space': 'nowrap',
              }}
            >
              {current().label}
            </span>
          </div>
        )}
      </Show>

      <For each={props.menu.groups}>
        {(group) => (
          <>
            <Show when={group.label}>
              <div style={HEADING_STYLE}>{group.label}</div>
            </Show>
            <ul style={{ margin: '0', padding: '0', display: 'flex', 'flex-direction': 'column' }}>
              <For each={group.items}>
                {(destination) => (
                  <DestinationRow
                    destination={destination}
                    serviceName={props.serviceName}
                    marked={marking().perNode(destination)}
                    onActivate={props.onActivate}
                  />
                )}
              </For>
            </ul>
          </>
        )}
      </For>

      {/* Two sentences Astral owes the reader: what a press does, and — when
          the service published no map — that this list is only as complete as
          the links that happened to arrive. */}
      <p
        style={{
          margin: '6px 0 0',
          'font-size': 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))',
          'line-height': '1.5',
          color: 'var(--text-ghost)',
        }}
      >
        {rt('render.nav.asks_agent')}
        <Show when={!props.menu.mapped}>
          {' '}
          {rt('render.nav.partial', { service: props.serviceName })}
        </Show>
      </p>
    </nav>
  );
};
