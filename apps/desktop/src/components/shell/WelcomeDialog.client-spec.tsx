// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * The "Don't show this at startup" checkbox, rendered for real: it is a labelled
 * checkbox, and ticking it then closing the dialog persists the opt-out.
 * Runs only under `apps/desktop/vitest.solid.config.ts`.
 */
const { default: WelcomeDialog } = await import('./WelcomeDialog');
const { welcomeStore } = await import('../../store/welcome');

let dispose: (() => void) | undefined;
afterEach(() => { dispose?.(); document.body.innerHTML = ''; localStorage.clear(); });

describe('WelcomeDialog hide-at-startup checkbox', () => {
  it('is a labelled checkbox that persists when the dialog closes', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    dispose = render(() => <WelcomeDialog />, host);
    welcomeStore.show();

    const box = host.querySelector<HTMLInputElement>('input[type="checkbox"]');
    expect(box).not.toBeNull();
    expect(box!.closest('label')?.textContent).toContain("Don't show this at startup");

    box!.checked = true;
    box!.dispatchEvent(new Event('change', { bubbles: true }));
    expect(welcomeStore.hideAtStartup).toBe(true);

    welcomeStore.dismiss();
    expect(localStorage.getItem('astral:welcome-hidden:v1')).toBe('1');
  });
});
