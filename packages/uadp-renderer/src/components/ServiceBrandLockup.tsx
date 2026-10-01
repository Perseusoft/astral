import { Show, onCleanup, type Component } from 'solid-js';
import { rt } from '../lib/i18n';
import type { ResolvedBrand } from '../lib/service-theme';
import { attachInkTreatment } from '../lib/ink-treatment';

/**
 * The service's own lockup: a mark, a wordmark, and what sits behind them
 * (§20.3).
 *
 * ## The mark is never fetched from the service, and a monogram is not a failure
 *
 * `brand.mark.path` names a file on the service's origin. This component never
 * resolves it — not once, not lazily, not "just for the logo". A per-render
 * image URL the service controls is a beacon: the request reports that this
 * device, at this moment, rendered content only that service publishes, and its
 * timing and caching fingerprint the machine. It is the same objection that
 * keeps remote fonts and `provider.logo_url` out of the renderer, and it does
 * not weaken because the asset is prettier.
 *
 * The spec's answer is that the mark is fetched by whichever party fetched the
 * MANIFEST, at that moment, through a proxy — so the bytes disclose nothing the
 * manifest fetch had not already disclosed. That proxy exists: the gateway
 * fetches the declared path on the same cache miss that read the manifest,
 * checks it against `THEME_FLOOR`, and serves it back from its own origin under
 * a key that is identical for every reader. What arrives here is `markSrc`, a
 * URL belonging to that proxy, and this component's rule is unchanged — it
 * draws the `src` it is HANDED and never one it derives.
 *
 * `markSrc` is still absent more often than not, and the drawn result is then
 * the monogram: the first letter of the wordmark (or of the provider's name) in
 * the display face, on the raised surface, clipped by the declared `shape`. Two
 * ordinary reasons for that, neither an error — the transport that fetched this
 * data did not ask the proxy for a mark, or the proxy refused the one declared.
 * Today it refuses every SVG, because serving one without rasterising it would
 * admit SMIL and CSS keyframes into an `<img>`, and SVG is what most services
 * publish. So the monogram is the common case by design: it costs no fetch, it
 * is drawn from text the manifest already committed to, and a lockup that is
 * monogram-plus-wordmark is a complete rendering rather than a degraded one.
 * The same box holds either, so a mark arriving causes no layout shift.
 *
 * ## Why the wordmark is text
 *
 * Because it is a word. It is not the provider name — that is chrome and stays
 * chrome, outside this region entirely — and it is not an image. Rendering it
 * as text is what lets Astral measure its ink, hold a gradient to a contrast
 * floor along its whole ramp, and hand it to a screen reader.
 */

export interface ServiceBrandLockupProps {
  brand: ResolvedBrand;
  /** The publisher's name, for the accessible name when there is no wordmark. */
  serviceName: string;
}

export const ServiceBrandLockup: Component<ServiceBrandLockupProps> = (props) => {
  const wordmark = () => props.brand.wordmark;

  return (
    // The halo is declared on the lockup as well as on the halo itself. The
    // stylesheet derives the lockup's padding and its min-height from the
    // halo's geometry, and a lockup that declared none should not be paying for
    // clear space nothing paints into — a branded panel is drawn once per
    // service, and a bank that asked for no halo would otherwise carry a
    // landing page's header height.
    <div class="uadp-t-lockup uadp-t-enter" data-halo={props.brand.halo}>
      <Show when={props.brand.halo !== 'none'}>
        <div class="uadp-t-lockup-halo" data-halo={props.brand.halo} aria-hidden="true" />
      </Show>

      <div
        class="uadp-t-mark"
        data-shape={props.brand.markShape}
        // With a wordmark beside it the mark is decoration and says nothing new;
        // without one it IS the identity and needs a name.
        {...(wordmark() ? { 'aria-hidden': 'true' } : { role: 'img', 'aria-label': props.serviceName })}
        title={
          props.brand.markSrc
            ? undefined
            : rt('render.brand.monogram_tip', { service: props.serviceName })
        }
      >
        <Show
          when={props.brand.markSrc}
          fallback={<span class="uadp-t-monogram">{props.brand.monogram}</span>}
        >
          {(src) => <img src={src()} alt="" />}
        </Show>
      </div>

      <Show when={wordmark()}>
        {(mark) => (
          <p
            class="uadp-t-wordmark"
            // The size rule of §20.2 is satisfied by construction here: the
            // stylesheet sets this at 26px, which clears the large-text
            // threshold at every density, so a gradient is admissible. The
            // helper still runs, so that a future restyle cannot quietly put a
            // 3:1 ramp across 14px glyphs.
            ref={(el) => {
              onCleanup(attachInkTreatment(el, { declared: mark().treatment }));
            }}
            title={
              props.brand.neutralised
                ? rt('render.brand.neutralised_tip', { service: props.serviceName })
                : undefined
            }
          >
            {mark().text}
          </p>
        )}
      </Show>
    </div>
  );
};
