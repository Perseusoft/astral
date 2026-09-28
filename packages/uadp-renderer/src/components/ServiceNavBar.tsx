import { For, Show, type Component } from 'solid-js';
import { ASTRAL_CHROME_CLASS } from '../lib/chrome-tokens';
import { rLanguageName, rt } from '../lib/i18n';
import type { NavDestination, ServiceMenu } from '../lib/navigation-model';

/**
 * The service's menu bar, rendered as the page's own — themed, inside the
 * region, in the publisher's palette and type.
 *
 * ## Why this exists alongside `ServiceNavigation`
 *
 * `ServiceNavigation` is Astral's chrome: a header affordance and a disclosure
 * strip, in Astral's own styling, saying "there is more of this service and I
 * can fetch it for you". That is a *control* the client offers, and it stays
 * exactly as it was.
 *
 * This is something else. A site's menu bar is part of how the page presents
 * itself — it is the first thing a reader recognises about a publication — and
 * rendering the page without it drops content, not just chrome. So the same
 * model is drawn twice, in two registers: the page showing you its own shape,
 * and Astral offering to take you somewhere.
 *
 * Both read the SAME `ServiceMenu`. There is deliberately no second builder:
 * two implementations of "what places does this service have" would drift, and
 * the one that drifted would be the one a publisher could shape.
 *
 * ## What keeps the two from being confused
 *
 *   - **Astral's controls are never in here.** Reload, translate, the language
 *     badge, the attribution line and the "more from this service" button live
 *     outside the themed region entirely, in Astral's tokens.
 *   - **This bar never reaches the panel's edge.** It is inset on all four
 *     sides inside the page's box, with its own border, so it reads as part of
 *     the page rather than as a strip of client chrome — which is what every
 *     Astral strip is.
 *   - **A press cannot do anything but ask.** Activation composes a question
 *     and issues it as the user's own turn, visibly, in the chat. That is the
 *     same contract the chrome menu has, and it is what keeps the blast radius
 *     of a hostile menu at "asked a question you can see".
 *   - **The one claim the service must not be able to repaint** — "this page is
 *     only in English" — is rendered in `.astral-chrome` even here, because a
 *     publisher who could tint that mark could tint it away.
 */

export interface ServiceNavBarProps {
  menu: ServiceMenu;
  /** The publisher's name, for tooltips and the accessible name. */
  serviceName: string;
  /** Ask the agent for this destination. Identical semantics to the chrome menu. */
  onActivate: (destination: NavDestination) => void;
}

/** Every destination the menu knows, in the service's own declaration order. */
function flatten(menu: ServiceMenu): NavDestination[] {
  return menu.groups.flatMap((group) => group.items);
}

const LanguageMark: Component<{ destination: NavDestination; serviceName: string }> = (props) => {
  const name = () => rLanguageName(props.destination.servedLanguage ?? '');
  return (
    <span
      class={`${ASTRAL_CHROME_CLASS} uadp-t-navlink-mark`}
      title={rt('render.nav.only_in_tip', { service: props.serviceName, language: name() })}
    >
      {rt('render.nav.only_in', { language: name() })}
    </span>
  );
};

export const ServiceNavBar: Component<ServiceNavBarProps> = (props) => {
  const tip = (destination: NavDestination): string =>
    [
      rt('render.nav.item_tip', { place: destination.label, service: props.serviceName }),
      destination.description ?? '',
      destination.readable
        ? ''
        : rt('render.nav.only_in', { language: rLanguageName(destination.servedLanguage ?? '') }),
    ]
      .filter(Boolean)
      .join(' · ');

  return (
    <nav class="uadp-t-navbar" aria-label={rt('render.nav.aria', { service: props.serviceName })}>
      <ul class="uadp-t-navbar-list" role="list">
        {/* The page the reader is on, marked as current the way a site's own
            navigation marks it. Not a button: pressing it would re-ask for the
            page already on screen, which teaches people the bar is decorative. */}
        <Show when={props.menu.current}>
          {(current) => (
            <li>
              <span
                class="uadp-t-navlink"
                aria-current="page"
                title={rt('render.nav.here_tip', {
                  place: current().label,
                  service: props.serviceName,
                })}
              >
                {current().label}
              </span>
            </li>
          )}
        </Show>

        <For each={flatten(props.menu)}>
          {(destination) => (
            <li>
              <button
                type="button"
                class="uadp-t-navlink uadp-t-interactive"
                title={tip(destination)}
                aria-label={tip(destination)}
                onClick={() => props.onActivate(destination)}
              >
                <span
                  style={{
                    'min-width': '0',
                    overflow: 'hidden',
                    'text-overflow': 'ellipsis',
                  }}
                >
                  {destination.label}
                </span>
                <Show when={!destination.readable}>
                  <LanguageMark destination={destination} serviceName={props.serviceName} />
                </Show>
              </button>
            </li>
          )}
        </For>
      </ul>
    </nav>
  );
};
