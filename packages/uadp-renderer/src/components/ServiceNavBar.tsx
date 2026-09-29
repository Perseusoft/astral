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
 * **It has to spend the width it has on words.** What a chip shows is the
 * publisher's MENU WORD — `short_label`, or the whole title when the publisher
 * declared no word (§21.2). The client never cuts a title down to length to
 * manufacture one: a title clipped at a character count is the publisher's copy
 * misquoted, and it is how "Agentic Banking — Your Finances…" came to be on
 * screen. The only cap left is the width of the bar itself, so a word is
 * clipped only when it genuinely does not fit. The title is not lost — it is in
 * the tooltip, in the accessible name, and in the question a press composes.
 *
 * **It has to admit there is more.** A publisher's menu is a selection, not its
 * sitemap (§21.3): the landing declares thirteen nodes and puts five entries in
 * its bar. Those five are drawn in the publisher's order, and when even they do
 * not fit, the ones that do not are dropped FROM THE END and never re-sorted —
 * the order is the one piece of editorial intent the format carries, and a bar
 * that re-packs it by width puts the entry the publisher placed first anywhere
 * at all. Everything dropped, and everything that was never primary, is behind
 * the button at the end of the bar: Astral's own vertical list of every place
 * the service published, in Astral's chrome and not the service's.
 *
 * ## Why a derived menu is drawn more quietly
 *
 * A manifest that declares `navigation.primary` has told us what its menu is.
 * One that does not has told us nothing, and the spec's derivation — the direct
 * children of `home` — is a guess the spec makes once so that every client
 * makes the same one (§21.4). It is still a guess, and a guess drawn with the
 * full confidence of a declared menu would be the client putting words in the
 * publisher's mouth. So a derived bar keeps the same words in the same order
 * and loses its fills: hairline chips on the page's own surface, which reads as
 * a list of places rather than as the publisher's menu.
 *
 * ## Why the language mark is said once
 *
 * The landing's nodes exist only in English, every one of them, so the first
 * version put "Solo en Inglés" on every chip in the bar — the same mark, once
 * per destination, next to labels roughly its own width. A mark that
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
   * Optional, and it decides what happens to an entry that does not fit. Wired:
   * the tail of the menu is dropped into this button, which is where the rest
   * of the service lives anyway. Not wired: nothing is dropped and the row
   * scrolls, because dropping an entry with nowhere to drop it is the client
   * deleting one of the publisher's five.
   */
  onShowAll?: () => void;
}

const LanguageMark: Component<{ language: string; tip: string }> = (props) => (
  <span class={`${ASTRAL_CHROME_CLASS} uadp-t-navbar-mark`} title={props.tip}>
    {rt('render.nav.only_in', { language: rLanguageName(props.language) })}
  </span>
);

export const ServiceNavBar: Component<ServiceNavBarProps> = (props) => {
  const destinations = () => props.menu.primary.entries;
  const current = () => props.menu.primary.current;
  /** Once for the bar, or per node, or not at all — see `nav-language-mark`. */
  const marking = () => languageMarking(destinations());

  /** The page's own title, which is the title even when the chip shows a word. */
  const titleOf = (destination: NavDestination): string => destination.title ?? destination.label;

  const tip = (destination: NavDestination): string =>
    [
      // The bar shows the menu word; the tooltip says which page it is. A
      // section entry names both — the part, and the page the part is in.
      destination.section
        ? rt('render.nav.item_tip_section', {
            section: destination.label,
            place: titleOf(destination),
            service: props.serviceName,
          })
        : rt('render.nav.item_tip', { place: titleOf(destination), service: props.serviceName }),
      destination.description ?? '',
      destination.readable
        ? ''
        : rt('render.nav.only_in', { language: rLanguageName(destination.servedLanguage ?? '') }),
    ]
      .filter(Boolean)
      .join(' · ');

  /**
   * How much of the publisher's menu fits, and what happens to the rest.
   *
   * Measured rather than assumed: how many chips fit depends on the panel's
   * width, the reader's type size and the length of the publisher's own words,
   * and no breakpoint knows any of those — which is exactly why §21 gives the
   * publisher no `width`, `breakpoint` or `collapse_at` to guess with.
   *
   * What does not fit is DROPPED, from the end, into the button beside it. The
   * alternative was the row scrolling sideways under a fade, and a sideways
   * scroll inside a chat panel is a menu that hides itself: the fade was the
   * only thing saying so, it is four pixels of gradient, and nobody drags a
   * menu bar. A chip that is not drawn is one press away in Astral's list,
   * which is a place with a name and a scrollbar.
   *
   * It is done to the DOM rather than through a signal because the measurement
   * needs the chips at their natural width, and a chip that is hidden has none.
   * Every pass reveals the row, measures it, and hides the tail again — one
   * synchronous read-then-write, so nothing intermediate is ever painted.
   */
  const [scrollable, setScrollable] = createSignal(false);
  let listEl: HTMLUListElement | undefined;
  const remeasure = (): void => {
    const el = listEl;
    if (!el) return;
    const items = [...el.children].filter((c): c is HTMLElement => c instanceof HTMLElement);
    for (const item of items) item.style.removeProperty('display');

    const available = el.clientWidth;
    // Zero width is a bar that has not been laid out yet (or is in a hidden
    // panel). Hiding everything on that reading would empty the menu for good,
    // so nothing is decided until there is a box to decide against. And nothing
    // is dropped at all unless there is a list to drop it into — see `onShowAll`.
    if (available > 0 && props.onShowAll) {
      const gap = Number.parseFloat(getComputedStyle(el).columnGap) || 0;
      let used = 0;
      items.forEach((item, index) => {
        // `offsetWidth`, not the bounding rect: the region plays an entrance
        // animation that SCALES it, and a rect read mid-animation is every chip
        // two per cent narrow — enough to let one more "fit" and then overflow
        // when the animation lands. Layout width is the same before and after.
        used += (index === 0 ? 0 : gap) + item.offsetWidth;
        // The first chip is never dropped: a bar with nothing in it says less
        // than one clipped word does. Past that, `used` only grows, so the
        // first chip that does not fit and every chip after it go — which is
        // what "from the end" means when the order is the publisher's.
        if (index > 0 && used > available + 0.5) item.style.display = 'none';
      });
    }
    setScrollable(el.scrollWidth > el.clientWidth + 1);
  };
  const attachList = (el: HTMLUListElement): void => {
    listEl = el;
    remeasure();
    // A word gets wider when the service's own face finishes loading, and the
    // box it sits in does not change size when that happens — so the observer
    // below never hears about it and a bar measured in the fallback face keeps
    // a chip it can no longer hold.
    document.fonts?.ready.then(remeasure).catch(() => {});
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => remeasure());
    observer.observe(el);
    onCleanup(() => observer.disconnect());
  };
  // The content can change width without the box doing so: a new menu, a
  // language switch, the display face finishing loading.
  createEffect(() => {
    destinations();
    current();
    queueMicrotask(remeasure);
  });

  return (
    <nav
      class="uadp-t-navbar"
      aria-label={rt('render.nav.aria', { service: props.serviceName })}
      data-uadp-scrollable={scrollable() ? 'true' : 'false'}
      // A menu the publisher declared, or one we derived from its tree. The
      // stylesheet is where "more quietly" is spelt out.
      data-uadp-menu={props.menu.primary.declared ? 'declared' : 'derived'}
    >
      <div class="uadp-t-navbar-scroll">
        <ul class="uadp-t-navbar-list" role="list" ref={attachList}>
          {/* The page the reader is on, marked as current the way a site's own
              navigation marks it. Not a button: pressing it would re-ask for the
              page already on screen, which teaches people the bar is decorative. */}
          <Show when={current()}>
            {(here) => (
              <li>
                <span
                  class="uadp-t-navlink"
                  aria-current="page"
                  title={rt('render.nav.here_tip', {
                    place: titleOf(here()),
                    service: props.serviceName,
                  })}
                >
                  <span class="uadp-t-navlink-label">{here().label}</span>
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
