import { For, Show, type Component } from 'solid-js';
import { externalRefusal, externalRefusalTip, requestOpenLink } from '../lib/astral-chrome';
import { ASTRAL_CHROME_CLASS, ASTRAL_CHROME_STRIP_CLASS } from '../lib/chrome-tokens';
import { rLanguageName, rt } from '../lib/i18n';
import { objectLinks, type ObjectLink } from '../lib/navigation-model';

/**
 * One object's own `links[]`, next to the object that published them.
 *
 * The manifest's `navigation` is the service's map; this is the object's
 * pointer — "the full version of this", "the next step", "the page a human
 * would read". Different scope, different placement: the map belongs to the
 * panel and sits in its header, these belong to a single object and sit with
 * it. Rendering both in the same strip would attribute one object's editorial
 * "related" links to the whole service.
 *
 * Which is also why this is only mounted where the panel IS one object. In a
 * twenty-item feed the same two `related` links repeat on every card, and a row
 * of chips under each one is twenty copies of the same noise; the destinations
 * that matter service-wide are already in the menu.
 *
 * Astral's chrome, for the same reason as the menu: every chip here either
 * spends a turn of the agent or leaves the app for a web page, and a service
 * must not be able to make the second look like the first.
 */

export interface ObjectLinksProps {
  /** The object's `links` base field, verbatim and unvalidated. */
  links: unknown;
  /** The publisher's name, for the tooltips. */
  serviceName: string;
  /** The user's language tag — decides what "also in Spanish" means. */
  userLanguage: string;
  /** The service's declared content languages, when the client knows them. */
  contentLanguages?: readonly string[];
  /** Ask the agent for an in-service destination. */
  onActivate: (link: ObjectLink) => void;
}

/** A word for the relation, so a bare label is never the only explanation. */
function relLabel(link: ObjectLink): string {
  if (link.rel === 'alternate') {
    return rt('render.links.rel.alternate', { language: rLanguageName(link.languages[0] ?? '') });
  }
  return rt(`render.links.rel.${link.rel}`);
}

const LinkChip: Component<{
  link: ObjectLink;
  serviceName: string;
  onActivate: (link: ObjectLink) => void;
}> = (props) => {
  /**
   * An external link is only external if it is a web page. `href` is a string a
   * publisher wrote, and inside Tauri it reaches the OS handler, so it is
   * judged before the chip is drawn rather than after it is pressed.
   */
  const refusal = () =>
    props.link.external ? externalRefusal(props.link.href ?? '') : null;

  const tip = (): string =>
    [
      relLabel(props.link),
      refusal()
        ? externalRefusalTip(refusal()!, props.link.href ?? '')
        : props.link.external
          ? rt('render.links.external_tip', { url: props.link.href ?? '' })
          : rt('render.links.ask_tip', { place: props.link.label, service: props.serviceName }),
    ]
      .filter(Boolean)
      .join(' · ');

  const activate = (e: MouseEvent | KeyboardEvent): void => {
    if (refusal()) return;
    if (props.link.external && props.link.href) {
      // An object's `external` link is "the page a human would read", which is
      // the single best candidate for the UADP read in the whole protocol — and
      // it used to be the one thing guaranteed to leave the app. Through the
      // host now, like every other page link.
      void requestOpenLink({
        url: props.link.href,
        title: props.link.label,
        readable: true,
        modifiers: { altKey: e.altKey, metaKey: e.metaKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey },
      });
      return;
    }
    props.onActivate(props.link);
  };

  return (
    <button
      type="button"
      title={tip()}
      aria-label={tip()}
      disabled={refusal() !== null}
      onClick={(e) => activate(e)}
      style={{
        display: 'inline-flex',
        'align-items': 'center',
        gap: '6px',
        'min-height': '44px',
        'max-width': '100%',
        padding: '6px 12px',
        'border-radius': '999px',
        border: '1px solid var(--border-subtle)',
        background: 'var(--surface-2)',
        color: refusal() ? 'var(--text-muted)' : 'var(--text-secondary)',
        font: 'inherit',
        'font-size': 'var(--font-caption)',
        cursor: refusal() ? 'not-allowed' : 'pointer',
      }}
      onMouseEnter={(e) => {
        e.currentTarget.style.borderColor = 'var(--border-default)';
        e.currentTarget.style.color = 'var(--text-primary)';
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.borderColor = 'var(--border-subtle)';
        e.currentTarget.style.color = 'var(--text-secondary)';
      }}
    >
      <Show
        when={props.link.external}
        fallback={
          <svg aria-hidden="true" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
          </svg>
        }
      >
        <svg aria-hidden="true" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
          <path d="M15 3h6v6M10 14 21 3" />
        </svg>
      </Show>
      <span style={{ overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>
        {props.link.rel === 'canonical' ? rt('render.links.rel.canonical') : props.link.label}
      </span>
    </button>
  );
};

export const ObjectLinks: Component<ObjectLinksProps> = (props) => {
  const links = (): ObjectLink[] =>
    objectLinks(props.links, props.userLanguage, props.contentLanguages ?? []);

  return (
    <Show when={links().length > 0}>
      <div
        class={`${ASTRAL_CHROME_CLASS} ${ASTRAL_CHROME_STRIP_CLASS}`}
        aria-label={rt('render.links.aria', { service: props.serviceName })}
        style={{
          display: 'flex',
          'align-items': 'center',
          gap: '6px',
          'flex-wrap': 'wrap',
          'flex-shrink': '0',
          'padding-block': '4px',
          'border-top': '1px solid var(--border-subtle)',
          background: 'var(--surface-1)',
        }}
      >
        {/* The panel's resize grip sits in the bottom-right corner. The inner
            row stops short of it so the last chip is never half under a grip;
            the strip itself stays full width, because a border that ends 18px
            early looks like a rendering fault. */}
        <div
          style={{
            display: 'flex',
            'align-items': 'center',
            gap: '6px',
            'flex-wrap': 'wrap',
            'min-width': '0',
            flex: '1',
            'margin-right': '18px',
          }}
        >
          <span
            style={{
              'font-size': 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))',
              'letter-spacing': '0.06em',
              'text-transform': 'uppercase',
              color: 'var(--text-ghost)',
              'flex-shrink': '0',
            }}
          >
            {rt('render.links.title')}
          </span>
          <For each={links()}>
            {(link) => (
              <LinkChip link={link} serviceName={props.serviceName} onActivate={props.onActivate} />
            )}
          </For>
        </div>
      </div>
    </Show>
  );
};
