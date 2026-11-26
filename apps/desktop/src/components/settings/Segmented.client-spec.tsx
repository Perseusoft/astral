// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSignal } from 'solid-js';
const { render } = await import('solid-js/web');
const { Segmented } = await import('@astral/astral-ui');

/**
 * Segmented as a keyboard-operable radiogroup: roving tabindex and arrow keys.
 * Runs only under `apps/desktop/vitest.solid.config.ts`.
 */
const OPTIONS = [
  { value: 'a', label: 'Alpha' },
  { value: 'b', label: 'Beta' },
  { value: 'c', label: 'Gamma' },
] as const;

let dispose: (() => void) | undefined;
let host: HTMLDivElement;
const onChange = vi.fn();
let value: () => string | null;

function mount(initial: string | null) {
  const [current, setCurrent] = createSignal<string | null>(initial);
  value = current;
  dispose = render(
    () => (
      <Segmented
        aria-label="Choice"
        options={OPTIONS}
        value={current()}
        onChange={(next) => { onChange(next); setCurrent(next); }}
      />
    ),
    host,
  );
}

const radios = () => [...host.querySelectorAll<HTMLElement>('[role="radio"]')];
const press = (el: Element, k: string) =>
  el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));

beforeEach(() => {
  onChange.mockReset();
  host = document.createElement('div');
  document.body.appendChild(host);
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  host.remove();
});

describe('Segmented keyboard', () => {
  it('makes only the selected radio a Tab stop', () => {
    mount('b');
    expect(radios().map((r) => r.tabIndex)).toEqual([-1, 0, -1]);
  });

  it('falls back to the first radio when nothing is selected', () => {
    mount(null);
    expect(radios().map((r) => r.tabIndex)).toEqual([0, -1, -1]);
  });

  it('moves, selects and focuses with the arrow keys, wrapping around', () => {
    mount('a');
    press(radios()[0], 'ArrowRight');
    expect(value()).toBe('b');
    expect(document.activeElement).toBe(radios()[1]);
    expect(radios().map((r) => r.tabIndex)).toEqual([-1, 0, -1]);
    press(radios()[1], 'ArrowDown');
    expect(value()).toBe('c');
    press(radios()[2], 'ArrowRight');
    expect(value()).toBe('a');
    press(radios()[0], 'ArrowLeft');
    expect(value()).toBe('c');
    press(radios()[2], 'ArrowUp');
    expect(value()).toBe('b');
    expect(onChange).toHaveBeenCalledTimes(5);
  });

  it('ignores other keys', () => {
    mount('a');
    press(radios()[0], 'x');
    expect(onChange).not.toHaveBeenCalled();
  });
});
