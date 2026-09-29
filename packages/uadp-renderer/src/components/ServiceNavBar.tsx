import { For, Show, createEffect, createSignal, onCleanup, type Component } from 'solid-js';
import { ASTRAL_CHROME_CLASS } from '../lib/chrome-tokens';
import { rLanguageName, rt } from '../lib/i18n';
import { languageMarking } from '../lib/nav-language-mark';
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
 *
 * ## Three things this bar owes the reader, and how it pays them
 *
 * **It has to look pressable.** A destination issues an action; a row of tinted
 * words says nothing of the kind, and that is what the first version was. Each
 * destination is now a chip with a hit area, a border, a hover and a focus
 * state — drawn from `--uadp-t-border`, `--uadp-t-accent-soft` and the measured
 * accent, so the shape survives whatever colours the service picked. The one
 * entry that is NOT a button is the page you are already on, which is marked
 * as current and never offered.
 *
 * **It has to spend the width it has on words.** Labels are the service's own
 * page titles and some of them are a sentence. They are capped at the width of
 * the bar itself and nothing narrower: a label is clipped only when it is
 * genuinely wider than the row, never at a character count picked in advance.
 * The first version capped every chip at 24ch AND hung a language mark off it,
 * which is how four destinations came to occupy 1250 pixels with every one of
 * their titles cut mid-word.
 *
 * **It has to admit there is more.** One row of eleven destinations is a row
 * that scrolls, and a scroll nobody can see is a menu that hides nine pages.
 * So the bar carries, in Astral's chrome and not the service's, a button that
 * opens Astral's own vertical list of everything the service published, and a
 * fade at the scrolling edge when the row does not end where the bar does.
 *
 * ## Why the language mark is said once
 *
 * The landing publishes thirteen nodes and every single one of them exists only
 * in English, so the first version put "Solo en Inglés" on thirteen chips — the
 * same mark, thirteen times, next to labels roughly its own width. A mark that
 * appears on everything makes no distinction and teaches the reader to stop
 * seeing it, which is exactly the argument that already removed the language
 * badge from panels where nothing was being claimed. So: when the claim is
 * uniformly true of every destination in the bar, it is stated once, for the
 * bar. When it is true of some of them, it is stated on those. Either way the
 * per-destination detail stays in the tooltip, where it costs no pixels.
 */

export interface ServiceNavBarProps {
  menu: ServiceMenu;
  /** The publisher's name, for tooltips and the accessible name. */
  serviceName: string;
  /** Ask the agent for this destination. Identical semantics to the chrome menu. */
  onActivate: (destination: NavDestination) => void;
  /**
   * Open Astral's own list of every destination (the chrome menu).
   *
   * Optional: a host that has no such list simply gets no button, and the bar
   * is then a scrolling row and nothing more. When it is wired, the button is
   * the bar's honest admission that a single row is not the whole map.
   */
  onShowAll?: () => void;
}

/** Every destination the menu knows, in the service's own declaration order. */
function flatten(menu: ServiceMenu): NavDestination[] {
  return menu.groups.flatMap((group) => group.items);
}

const LanguageMark: Component<{ language: string; tip: string }> = (props) => (
  <span class={`${ASTRAL_CHROME_CLASS} uadp-t-navbar-mark`} title={props.tip}>
    {rt('render.nav.only_in', { language: rLanguageName(props.language) })}
  </span>
);

export const ServiceNavBar: Component<ServiceNavBarProps> = (props) => {
  const destinations = () => flatten(props.menu);
  /** Once for the bar, or per node, or not at all — see `nav-language-mark`. */
  const marking = () => languageMarking(destinations());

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

  /**
   * Whether the row ends past the edge of the bar.
   *
   * Measured rather than assumed: how many chips fit depends on the panel's
   * width, the reader's type size and the length of the publisher's own titles,
   * and no breakpoint knows any of those. It drives one thing — the fade at the
   * scrolling edge — so a bar whose destinations all fit does not pretend to
   * have more.
   */
  const [scrollable, setScrollable] = createSignal(false);
  let listEl: HTMLUListElement | undefined;
  const remeasure = (): void => {
    if (!listEl) return;
    setScrollable(listEl.scrollWidth > listEl.clientWidth + 1);
  };
  const attachList = (el: HTMLUListElement): void => {
    listEl = el;
    remeasure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => remeasure());
    observer.observe(el);
    onCleanup(() => observer.disconnect());
  };
  // The content can change width without the box doing so: a new menu, a
  // language switch, the display face finishing loading.
  createEffect(() => {
    destinations();
    props.menu.current;
    queueMicrotask(remeasure);
  });

  return (
    <nav
      class="uadp-t-navbar"
      aria-label={rt('render.nav.aria', { service: props.serviceName })}
      data-uadp-scrollable={scrollable() ? 'true' : 'false'}
    >
      <div class="uadp-t-navbar-scroll">
        <ul class="uadp-t-navbar-list" role="list" ref={attachList}>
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
                  <span class="uadp-t-navlink-label">{current().label}</span>
                </span>
              </li>
            )}
          </Show>

          <For each={destinations()}>
            {(destination) => (
              <li>
                <button
                  type="button"
                  class="uadp-t-navlink uadp-t-interactive"
                  title={tip(destination)}
                  aria-label={tip(destination)}
                  onClick={() => props.onActivate(destination)}
                >
                  <span class="uadp-t-navlink-label">{destination.label}</span>
                  {/* Only when this destination differs from the rest. When the
                      whole bar is in one language the bar says so once, below. */}
                  <Show when={marking().perNode(destination)}>
                    <LanguageMark
                      language={destination.servedLanguage ?? ''}
                      tip={rt('render.nav.only_in_tip', {
                        service: props.serviceName,
                        language: rLanguageName(destination.servedLanguage ?? ''),
                      })}
                    />
                  </Show>
                </button>
              </li>
            )}
          </For>
        </ul>
      </div>

      {/* Astral's end of the bar. Both of these are the client speaking — one
          states what the publisher cannot be allowed to restate, the other is
          the way out of a row into the full list — so both are drawn in
          Astral's tokens on Astral's surface, inside the service's bar. */}
      <Show when={marking().bar !== null || props.onShowAll}>
        <div class="uadp-t-navbar-end">
          <Show when={marking().bar}>
            {(language) => (
              <LanguageMark
                language={language()}
                tip={rt('render.nav.only_in_all_tip', {
                  service: props.serviceName,
                  language: rLanguageName(language()),
                })}
              />
            )}
          </Show>
          <Show when={props.onShowAll}>
            {(show) => (
              <button
                type="button"
                class={`${ASTRAL_CHROME_CLASS} uadp-t-navbar-all`}
                title={rt('render.nav.all_tip', {
                  count: String(props.menu.count),
                  service: props.serviceName,
                })}
                aria-label={rt('render.nav.all_tip', {
                  count: String(props.menu.count),
                  service: props.serviceName,
                })}
                onClick={() => show()()}
              >
                <svg
                  aria-hidden="true"
                  width="11"
                  height="11"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2.5"
                  stroke-linecap="round"
                >
                  <path d="M4 6h16M4 12h16M4 18h16" />
                </svg>
                {rt('render.nav.all', { count: String(props.menu.count) })}
              </button>
            )}
          </Show>
        </div>
      </Show>
    </nav>
  );
};
