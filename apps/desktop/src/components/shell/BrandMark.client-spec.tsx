// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * The brand tile, rendered for real, for each of the eight services.
 *
 * `streaming-services.test.ts` proves the resolver answers for every service;
 * this proves the answer reaches the DOM — that a logo service paints an
 * `<svg>` whose path is the one in the table and whose fill follows the tile's
 * ink, and that a letter service paints its letter and no `<svg>`.
 *
 * ## What it does not prove
 *
 * That the path is the right company's mark, that it is centred in the tile,
 * or that it is legible at 13px. jsdom has no layout and no pixels. Those were
 * not observed by any test in this repository.
 *
 * Runs only under `apps/desktop/vitest.solid.config.ts`.
 */

const { BrandMark } = await import('./BrandMark');
const { STREAMING_SERVICES } = await import('../../lib/streaming-services');
const { providerMark } = await import('../../lib/provider-mark');

let dispose: (() => void) | undefined;
let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  host.remove();
});

/** jsdom normalises `#RRGGBB` in inline styles to `rgb(r, g, b)`. */
function rgb(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return `rgb(${r}, ${g}, ${b})`;
}

describe('BrandMark paints every service', () => {
  for (const service of STREAMING_SERVICES) {
    it(`paints ${service.name}`, () => {
      dispose = render(() => <BrandMark seed={service.id} size={22} />, host);
      const tile = host.querySelector<HTMLElement>(`[data-brand-mark="${service.id}"]`);
      expect(tile, `${service.name} rendered no tile`).not.toBeNull();

      const mark = providerMark(service.id);
      expect(tile!.style.background, `${service.name}'s tile is not its brand colour`).toBe(
        rgb(mark.color),
      );
      expect(tile!.style.color, `${service.name}'s glyph is not in the resolved ink`).toBe(
        rgb(mark.ink),
      );

      const path = tile!.querySelector('svg path');
      if (mark.logo) {
        expect(path, `${service.name} has artwork but painted no <path>`).not.toBeNull();
        expect(path!.getAttribute('d'), `${service.name} painted an empty path`).toBe(
          mark.logo.path,
        );
        // The ink reaches the logo only through `currentColor`.
        expect(path!.getAttribute('fill')).toBe('currentColor');
        expect(tile!.querySelector('svg')!.getAttribute('viewBox')).toBe('0 0 24 24');
      } else {
        expect(path, `${service.name} has no artwork but painted an <svg>`).toBeNull();
        expect(tile!.textContent, `${service.name} painted no letter`).toBe(mark.badge.letter);
      }
    });
  }

  it('paints Crunchyroll\'s logo in near-black and Netflix\'s in white', () => {
    dispose = render(
      () => (
        <>
          <BrandMark seed="crunchyroll" size={22} />
          <BrandMark seed="netflix" size={22} />
        </>
      ),
      host,
    );
    const ink = (id: string): string =>
      host.querySelector<HTMLElement>(`[data-brand-mark="${id}"]`)!.style.color;
    expect(ink('crunchyroll')).toBe(rgb('#101014'));
    expect(ink('netflix')).toBe(rgb('#FFFFFF'));
  });
});
