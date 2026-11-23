import {
  Show,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  onMount,
  type Component,
  type JSX,
} from 'solid-js';
import { ensureServiceThemeStyles } from '../lib/service-theme-styles';
import { providerIdentity, type ProviderIdentity } from '../lib/provider-identity';
import { attributionRendered, type AttributionProof } from '../lib/service-attribution';
import {
  prefersReducedMotion,
  resolveServiceTheme,
  type ResolvedServiceTheme,
  type ServiceThemeLevel,
} from '../lib/service-theme';
import { currentColorScheme, themeBackground } from '../lib/astral-theme';
import { createContainerWidth } from '../lib/astral-chrome';
import { rt } from '../lib/i18n';
import { textSizeBasePx, textSizeVars } from '../lib/text-size';
import { attachAmbientRunner } from '../lib/ambient';
import { ServiceBrandLockup } from './ServiceBrandLockup';
import { ServiceNavBar } from './ServiceNavBar';
import type { NavDestination, ServiceMenu } from '../lib/navigation-model';

/**
 * The one place a service's declared identity is allowed to become paint.
 *
 * The component does three things in a fixed order, and the order is the
 * security property:
 *
 *   1. it reads the provider's name and domain out of the manifest;
 *   2. it renders them in Astral's own chrome — Astral's tokens, Astral's type,
 *      no service variable in scope — as a sibling *before* the themed element;
 *   3. only then, and only if that header is genuinely on screen with both the
 *      name and the domain in its text, does it hand the resolver the proof that
 *      unlocks `palette.*.surface`.
 *
 * Step 3 reads `textContent` from the mounted header, not from the props that
 * were supposed to produce it. So a header that did not render, rendered empty,
 * or was skipped because the manifest would not say who it is, yields no proof,
 * and the resolver emits no surface variables at all. There is no flag to forget
 * and no lint to ignore: the region simply keeps Astral's background.
 *
 * Everything the service does get is scoped to one element's `style` attribute.
 * Two of these side by side in one chat are independent — custom properties
 * inherit down, never across — which is the other half of the same promise: a
 * reader can always tell which surface belongs to whom.
 */
export interface ServiceThemedRegionProps {
  /** The manifest's `provider` field, verbatim. String or `{ name, domain }`. */
  provider: unknown;
  /** The manifest's `ai_hints.rendering.theme`, verbatim and unvalidated. */
  theme?: unknown;
  /** The user's `service_theme` preference. Defaults to `full`. */
  level?: ServiceThemeLevel;
  /** `ComponentConfig.density`. Outranks the service's declared spacing. */
  density?: 'comfortable' | 'compact' | 'spacious';
  /** Force a colour scheme. Defaults to the host document's. */
  scheme?: 'light' | 'dark';
  /**
   * The app's own `reduce_motion` preference (`UserPreferences.reduce_motion`).
   *
   * ORed with `prefers-reduced-motion`, never ANDed: the OS asking for stillness
   * is a stronger statement than a checkbox in one app, so this prop can only
   * ever add reduction. Passing `false` — or nothing — does not re-animate a
   * machine whose owner told it to stop.
   *
   * Without it the resolver only hears the media query, which meant Astral's own
   * setting had to be imposed from outside with `!important` CSS while the
   * resolver went on emitting motion it had been told not to. A resolver that
   * disagrees with the rendered result is a resolver whose report is a lie.
   */
  reducedMotion?: boolean;
  /**
   * The user's text size (`UserPreferences.font_size`). Rescales Astral's type
   * tokens inside this region only, so the app chrome never moves, and is the
   * base a service's `typography.scale` is applied to. Defaults to `normal`.
   */
  textSize?: string;
  /** Overrides the base type size in px that `textSize` implies. The service only picks the ratio. */
  baseFontPx?: number;
  /**
   * A brand mark a mark proxy has already fetched (§20.3) — a URL belonging to
   * whoever read the manifest, never one belonging to the service.
   *
   * The region hands it to the resolver, which refuses anything that is not
   * http(s) and withholds it entirely without an attribution proof, exactly as
   * it withholds the wordmark and the halo. Omit it and the lockup is the
   * monogram, which is a complete rendering.
   */
  markSrc?: string | null;
  /**
   * Set false to suppress the header. This is not an override: with no header
   * there is no proof, so the region renders the service's colours, type and
   * motion on *Astral's* background. Turning attribution off costs the service
   * its surface, which is the incentive we want.
   */
  showAttribution?: boolean;
  /**
   * The service's map of itself, so the region can draw the page's own menu bar
   * (§18 as page content, §20 for its treatment).
   *
   * This is the SAME `ServiceMenu` the chrome affordance renders — one model,
   * two registers. The bar is drawn inside the region, in the service's
   * palette, inset from every edge; Astral's own controls stay outside. Omit it
   * (or omit `onNavigate`) and the region simply has no bar, which is what
   * happens for a panel that is one object rather than a page.
   */
  menu?: ServiceMenu;
  /** What a destination in the themed bar does. Must compose a question, never fetch. */
  onNavigate?: (destination: NavDestination) => void;
  /**
   * Open Astral's own list of every destination, from the end of the themed bar.
   *
   * A bar is one row and a service can publish more places than fit in one; the
   * button that admits it is Astral's, in Astral's tokens, because the way out
   * of a publisher's menu must not be paintable by that publisher. Without this
   * the bar simply scrolls and says nothing about the rest.
   */
  onShowAllNavigation?: () => void;
  class?: string;
  children?: JSX.Element;
}

const NARROW_PX = 420;

export const ServiceThemedRegion: Component<ServiceThemedRegionProps> = (props) => {
  ensureServiceThemeStyles();

  const identity = createMemo<ProviderIdentity | null>(() => providerIdentity(props.provider));

  // Null until the header is mounted AND its rendered text names the provider.
  const [proof, setProof] = createSignal<AttributionProof | null>(null);
  let headerEl: HTMLElement | undefined;

  const verifyHeader = (): void => {
    // `isConnected` matters: when the header is removed the ref is not called
    // again, so a plain `headerEl.textContent` would keep vouching for a
    // detached node — a proof for text nobody can see, which is the one failure
    // mode this whole mechanism exists to prevent.
    const onScreen = headerEl?.isConnected === true ? headerEl.textContent : null;
    setProof(attributionRendered(identity(), onScreen));
  };

  onMount(verifyHeader);
  // A live panel can change under the reader: the manifest reloads with a
  // different provider, the header is switched off, or the UI language changes
  // and the text re-renders. Re-verify instead of holding a proof for text that
  // is no longer on screen — `rt()` is read here precisely so that a language
  // switch retriggers this.
  createEffect(() => {
    identity();
    void props.showAttribution;
    rt('render.attribution.from');
    queueMicrotask(verifyHeader);
  });
  onCleanup(() => setProof(null));

  const [width, attachWidth] = createContainerWidth();

  const [osReduced, setOsReduced] = createSignal(prefersReducedMotion());
  /** OR, in one direction only: the OS wins, the app setting can only add. */
  const reduced = () => osReduced() || props.reducedMotion === true;
  onMount(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setOsReduced(query.matches);
    query.addEventListener('change', update);
    update();
    onCleanup(() => query.removeEventListener('change', update));
  });

  const resolved = createMemo<ResolvedServiceTheme>(() =>
    resolveServiceTheme(props.theme, {
      scheme: props.scheme ?? currentColorScheme(),
      attribution: proof(),
      level: props.level ?? 'full',
      reducedMotion: reduced(),
      chromeBackground: themeBackground(),
      density: props.density,
      baseFontPx: props.baseFontPx ?? textSizeBasePx(props.textSize),
      markSrc: props.markSrc ?? null,
    }),
  );

  const themedBy = () => identity()?.name ?? '';

  /**
   * How long to wait before the first ambient frame.
   *
   * "After entrance, never during" (§20.4): the reader should see one thing
   * arrive and then rest, not two motions at once. The wait is read back from
   * the resolution itself — the entrance duration plus the last staggered
   * item's delay — so a service that asked for a long, cascading entrance gets
   * its ambience correspondingly later instead of on a guessed timer.
   */
  const settleMs = (): number => {
    const vars = resolved().vars;
    const ms = (name: string): number => Number.parseFloat(vars[name] ?? '0') || 0;
    return ms('--uadp-t-duration') + ms('--uadp-t-stagger') * 8;
  };

  const ambientActive = () =>
    Object.values(resolved().identity.ambient).some((role) => role !== 'still');

  /**
   * The page's own menu bar — drawn only when there is a map AND the service's
   * theme actually applies.
   *
   * The second condition is the important one, and it is the *surface* rather
   * than merely a valid theme. A bar painted on the page's own background reads
   * as part of the page; the same bar on Astral's background, inside the panel
   * body, reads as a control Astral is offering — and a reader would have no
   * way to tell it from the chrome strip a few pixels above it. So wherever the
   * surface is refused (no attribution proof, nothing declared,
   * `service_theme: off`) there is no themed bar, and the map is offered
   * exactly as it was before: through Astral's own affordance, outside the
   * region, in Astral's own tokens.
   */
  const navBar = () => {
    const menu = props.menu;
    const onNavigate = props.onNavigate;
    if (!menu || !onNavigate || menu.count === 0) return null;
    if (!resolved().report.surfacePainted) return null;
    return { menu, onNavigate };
  };

  return (
    <div class="uadp-theme-wrap" style={{ 'min-width': '0', 'max-width': '100%' }}>
      {/* Astral's chrome. Painted in Astral's tokens, outside the themed
          element below, and the source of the proof that lets it have a
          surface at all. */}
      {props.showAttribution === false ? null : (
        <div
          ref={(el) => {
            headerEl = el;
          }}
          class="uadp-attribution"
          data-uadp-attribution={identity()?.domain ?? 'unknown'}
          title={
            identity()
              ? rt('render.attribution.tooltip', {
                  name: identity()!.name,
                  domain: identity()!.domain,
                })
              : rt('render.attribution.unknown_tooltip')
          }
        >
          {identity() ? (
            <>
              <span>{rt('render.attribution.from')}</span>
              <span class="uadp-attribution-name">{identity()!.name}</span>
              <span class="uadp-attribution-domain">{identity()!.domain}</span>
            </>
          ) : (
            <span class="uadp-attribution-name">{rt('render.attribution.unknown')}</span>
          )}
          {resolved().report.surfacePainted ? (
            // The tooltip carries the explanation; the visible text stays the
            // accessible name. An aria-label here would replace "Styled by X"
            // with a paragraph for screen-reader users, which is worse.
            <span
              class="uadp-attribution-mark"
              title={rt('render.attribution.themed_tooltip', { name: themedBy() })}
            >
              {rt('render.attribution.themed', { name: themedBy() })}
            </span>
          ) : null}
        </div>
      )}

      {/* The service's region. Everything it declared lives in this element's
          style attribute and inherits no further than its own subtree. */}
      <div
        ref={(el) => {
          attachWidth(el);
          // The run controller: in view, document visible, one panel at a time,
          // and a loop that ends after a minute without interaction. The
          // stylesheet paints nothing ambient unless this says so, so removing
          // it is a full stop at the rest frame rather than a slower cycle.
          const runner = attachAmbientRunner(el, {
            enabled: ambientActive(),
            settleMs: settleMs(),
          });
          createEffect(() => runner.setEnabled(ambientActive()));
          onCleanup(() => runner.dispose());
        }}
        class={`uadp-theme-region${props.class ? ` ${props.class}` : ''}`}
        // The user's size first, the resolution after: a service's declared scale
        // is already computed from the same base, so it wins where it speaks.
        style={{ ...textSizeVars(props.textSize), ...resolved().vars }}
        data-uadp-width={width() > 0 && width() < NARROW_PX ? 'narrow' : 'regular'}
        {...resolved().attrs}
      >
        {/* The service's identity as the page draws it: lockup first, then the
            page's own menu bar, then its content. Both are inside the region's
            boundary and neither can reach the panel edge, which is where
            Astral's chrome lives. */}
        <Show when={resolved().identity.brand}>
          {(brand) => <ServiceBrandLockup brand={brand()} serviceName={themedBy()} />}
        </Show>

        <Show when={navBar()}>
          {(nav) => (
            <ServiceNavBar
              menu={nav().menu}
              serviceName={themedBy() || rt('render.attribution.unknown')}
              onActivate={nav().onNavigate}
              {...(props.onShowAllNavigation ? { onShowAll: props.onShowAllNavigation } : {})}
            />
          )}
        </Show>

        {props.children}
      </div>
    </div>
  );
};
