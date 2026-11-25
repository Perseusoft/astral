// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
const { render } = await import('solid-js/web');

/**
 * The shared Settings page / group / row / callout pattern.
 * Runs only under `apps/desktop/vitest.solid.config.ts`.
 */
const { SettingsCallout, SettingsGroup, SettingsPage, SettingsRow } = await import('./SettingsLayout');
const { setLanguage } = await import('../../store/language');

let dispose: (() => void) | undefined;
let host: HTMLDivElement;

beforeEach(() => {
  setLanguage('en');
  host = document.createElement('div');
  document.body.appendChild(host);
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  host.remove();
});

describe('SettingsPage and SettingsGroup', () => {
  it('renders the title, the subtitle and a labelled group', () => {
    dispose = render(
      () => (
        <SettingsPage title="General" subtitle="Application-wide preferences.">
          <SettingsGroup label="Navigation">
            <SettingsRow label="Search engine" />
          </SettingsGroup>
        </SettingsPage>
      ),
      host,
    );
    expect(host.querySelector('[data-settings-title]')?.textContent).toBe('General');
    expect(host.querySelector('[data-settings-subtitle]')?.textContent).toBe('Application-wide preferences.');
    const group = host.querySelector('section[data-settings-group]')!;
    const labelId = group.getAttribute('aria-labelledby')!;
    expect(host.querySelector(`#${labelId}`)?.textContent).toBe('Navigation');
  });
});

describe('SettingsRow', () => {
  it('shows the label, the description and the control', () => {
    dispose = render(
      () => (
        <SettingsRow label="Language" description="Sets the interface language.">
          <button>Control</button>
        </SettingsRow>
      ),
      host,
    );
    expect(host.querySelector('[data-settings-row-label]')?.textContent).toBe('Language');
    expect(host.querySelector('[data-settings-row-description]')?.textContent).toBe('Sets the interface language.');
    expect(host.querySelector('[data-settings-row-control] button')?.textContent).toBe('Control');
    expect(host.querySelector<HTMLElement>('[data-settings-row]')!.style.minHeight).toBe('52px');
  });

  it('is shorter without a description and indents a nested row', () => {
    dispose = render(() => <SettingsRow label="Plain" nested />, host);
    const row = host.querySelector<HTMLElement>('[data-settings-row]')!;
    expect(row.style.minHeight).toBe('44px');
    expect(row.style.paddingLeft).toBe('32px');
  });

  it('keeps extra copy behind a More information button with aria-expanded', () => {
    dispose = render(() => <SettingsRow label="Demo" description="Short." details="The long explanation." />, host);
    const more = host.querySelector<HTMLButtonElement>('[data-settings-more]')!;
    const details = host.querySelector<HTMLElement>('[data-settings-details]')!;
    expect(more.textContent).toBe('More information');
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(more.getAttribute('aria-controls')).toBe(details.id);
    expect(details.hidden).toBe(true);

    more.click();
    expect(more.getAttribute('aria-expanded')).toBe('true');
    expect(details.hidden).toBe(false);
    expect(details.textContent).toBe('The long explanation.');

    more.click();
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(details.hidden).toBe(true);
  });

  it('draws no disclosure when there are no details', () => {
    dispose = render(() => <SettingsRow label="Plain" description="Short." />, host);
    expect(host.querySelector('[data-settings-more]')).toBeNull();
  });
});

describe('SettingsCallout', () => {
  it('a danger callout shows the localized message, retries, and hides the raw text under Details', () => {
    let retried = 0;
    dispose = render(
      () => (
        <SettingsCallout variant="danger" onRetry={() => { retried++; }} details="Command update_check not found">
          Astral could not check for updates.
        </SettingsCallout>
      ),
      host,
    );
    const callout = host.querySelector<HTMLElement>('[data-settings-callout="danger"]')!;
    expect(callout.getAttribute('role')).toBe('alert');
    expect(callout.textContent).toContain('Astral could not check for updates.');

    const raw = host.querySelector<HTMLElement>('[data-settings-callout-raw]')!;
    expect(raw.hidden).toBe(true);
    const detailsButton = host.querySelector<HTMLButtonElement>('[data-settings-callout-details]')!;
    expect(detailsButton.getAttribute('aria-expanded')).toBe('false');
    detailsButton.click();
    expect(detailsButton.getAttribute('aria-expanded')).toBe('true');
    expect(raw.hidden).toBe(false);
    expect(raw.textContent).toBe('Command update_check not found');

    host.querySelector<HTMLButtonElement>('[data-settings-callout-retry]')!.click();
    expect(retried).toBe(1);
  });

  it('an info callout has no retry and no details controls', () => {
    dispose = render(() => <SettingsCallout variant="info" details="raw">Note.</SettingsCallout>, host);
    expect(host.querySelector('[data-settings-callout-retry]')).toBeNull();
    expect(host.querySelector('[data-settings-callout-details]')).toBeNull();
    expect(host.querySelector('[data-settings-callout]')?.getAttribute('role')).toBe('status');
  });
});
