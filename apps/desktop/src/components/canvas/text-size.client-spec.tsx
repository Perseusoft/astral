// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
const { render } = await import('solid-js/web');
const { createSignal } = await import('solid-js');
const { ServiceThemedRegion, AstralComponent, defaultConfigs } = await import('@astral/uadp-renderer');

/**
 * A real Post inside a real ServiceThemedRegion: the user's text size reaches
 * the region as `--uadp-text-scale`, live, and the component's own sizes read
 * that variable. jsdom does not resolve `var()` or `calc()`, so the computed
 * pixel value is not asserted here; the variable and the declaration are.
 *
 * Runs only under `apps/desktop/vitest.solid.config.ts`.
 */

const post = {
  uadp_type: 'uadp:post',
  id: 'p1',
  ts: '2026-01-01T00:00:00Z',
  label: 'Hello',
  ext: {},
  text: 'Hello world',
  author: { name: 'Ada' },
};

let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  document.body.innerHTML = '';
});

describe('text size in a service panel', () => {
  it('changes the region scale live and the Post sizes follow it', () => {
    const [size, setSize] = createSignal('normal');
    const host = document.createElement('div');
    document.body.appendChild(host);
    dispose = render(
      () => (
        <ServiceThemedRegion provider="example.com" textSize={size()}>
          <AstralComponent
            // eslint-disable-next-line @typescript-eslint/no-explicit-any -- minimal fixture
            data={post as any}
            config={defaultConfigs['uadp:post']!}
          />
        </ServiceThemedRegion>
      ),
      host,
    );

    const region = host.querySelector('.uadp-theme-region') as HTMLElement;
    expect(region.style.getPropertyValue('--uadp-text-scale')).toBe('');
    expect(region.style.fontSize).toBe('');

    setSize('large');
    expect(region.style.getPropertyValue('--uadp-text-scale')).toBe('1.1429');
    expect(region.style.fontSize).toContain('var(--uadp-text-scale');

    const sized = [...region.querySelectorAll<HTMLElement>('*')].filter((el) =>
      el.getAttribute('style')?.includes('--uadp-text-scale'),
    );
    expect(sized.length).toBeGreaterThan(0);
    expect(region.textContent).toContain('Hello world');

    setSize('normal');
    expect(region.style.getPropertyValue('--uadp-text-scale')).toBe('');
  });
});
