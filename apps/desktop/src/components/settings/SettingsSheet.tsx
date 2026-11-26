/**
 * The Settings sheet: a modal dialog sliding in from the right, with a real
 * tablist over the six tabs (#122).
 *
 * Keyboard and focus, in one place:
 *  - focus moves to the selected tab on open and returns to whatever opened the
 *    sheet on close;
 *  - Tab / Shift+Tab cycle inside the sheet (a native keydown listener on the
 *    dialog, so keys from a portalled dialog such as the bookmarks import do not
 *    count);
 *  - Escape closes. The listener is on the document in the bubble phase and
 *    skips an event something else already handled: the other dialogs (What's
 *    new, bookmarks import, link chooser) take Escape in the capture phase and
 *    stop it, so one press never closes two layers;
 *  - on the tablist, ArrowLeft / ArrowRight move and select, Home / End jump.
 *
 * The tab bodies are lazy: the sheet itself is cheap, the panes are not.
 */
import { type Component, For, Suspense, Show, lazy, onCleanup, onMount } from 'solid-js';
import { t } from '../../i18n';
import { SETTINGS_TABS, type SettingsTab } from '../../lib/connector-intents';

const ByokSettings = lazy(() => import('./ByokSettings'));
const GeneralSettings = lazy(() => import('./GeneralSettings'));
const ServicesSettings = lazy(() => import('./ServicesSettings'));
const PluginsSettings = lazy(() => import('./PluginsSettings'));
const DeveloperSettings = lazy(() => import('./DeveloperSettings'));
const PasswordsSettings = lazy(() => import('./PasswordsSettings'));

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Whether the last input before the sheet opened was a key press. Tracked from
 * module load (the sheet is imported statically) so a keyboard shortcut that
 * opens it can show the focus ring on the selected tab from the first frame.
 */
let lastInputWasKey = false;
if (typeof document !== 'undefined') {
  document.addEventListener('keydown', () => { lastInputWasKey = true; }, true);
  document.addEventListener('pointerdown', () => { lastInputWasKey = false; }, true);
}

/**
 * Tab stops the trap may land on: not hidden, not inside a disabled fieldset,
 * and (when the dialog itself has layout) actually laid out.
 */
function tabStops(root: HTMLElement): HTMLElement[] {
  const hasLayout = root.getClientRects().length > 0; // false in jsdom: skip the layout test there
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) =>
      !el.hidden &&
      !el.closest('fieldset:disabled') &&
      (!hasLayout || el.getClientRects().length > 0),
  );
}

export interface SettingsSheetProps {
  tab: SettingsTab;
  onTab: (tab: SettingsTab) => void;
  onClose: () => void;
}

const SettingsSheet: Component<SettingsSheetProps> = (props) => {
  let dialogRef: HTMLDivElement | undefined;
  let tablistRef: HTMLDivElement | undefined;
  const tabId = (id: string) => `settings-tab-${id}`;

  onMount(() => {
    // Remember the opener, restore it on close.
    const returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const onDocKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      props.onClose();
    };
    const onTrap = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || !dialogRef) return;
      const items = tabStops(dialogRef);
      if (items.length === 0) {
        e.preventDefault();
        dialogRef.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      const inside = !!active && dialogRef.contains(active);
      if (e.shiftKey && (active === first || !inside)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !inside)) {
        e.preventDefault();
        first.focus();
      }
    };
    // The tab ring is for keyboard use: the programmatic focus on open must not
    // paint it. `data-kbd` is set by a key press inside the sheet and cleared by
    // a pointer press (the CSS lives in index.css).
    const onKbd = () => dialogRef?.setAttribute('data-kbd', '');
    const onPointer = () => dialogRef?.removeAttribute('data-kbd');
    document.addEventListener('keydown', onDocKey);
    dialogRef?.addEventListener('keydown', onKbd, true);
    dialogRef?.addEventListener('pointerdown', onPointer, true);
    dialogRef?.addEventListener('keydown', onTrap);

    // Opened from the keyboard: the ring on the selected tab is wanted.
    if (lastInputWasKey) dialogRef?.setAttribute('data-kbd', '');
    tablistRef?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();

    onCleanup(() => {
      document.removeEventListener('keydown', onDocKey);
      dialogRef?.removeEventListener('keydown', onTrap);
      dialogRef?.removeEventListener('keydown', onKbd, true);
      dialogRef?.removeEventListener('pointerdown', onPointer, true);
      if (returnTo?.isConnected) returnTo.focus();
    });
  });

  function onTabKeyDown(e: KeyboardEvent) {
    const ids = SETTINGS_TABS.map((x) => x.id);
    const i = ids.indexOf(props.tab);
    let next = -1;
    if (e.key === 'ArrowRight') next = (i + 1) % ids.length;
    else if (e.key === 'ArrowLeft') next = (i - 1 + ids.length) % ids.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = ids.length - 1;
    if (next < 0) return;
    e.preventDefault();
    const id = ids[next];
    props.onTab(id);
    queueMicrotask(() => tablistRef?.querySelector<HTMLElement>(`#${tabId(id)}`)?.focus());
  }

  return (
    <>
      <div
        onClick={() => props.onClose()}
        style={{
          position: 'fixed', inset: '0',
          background: 'rgba(0,0,0,0.45)',
          'z-index': '9996',
          'backdrop-filter': 'blur(2px)',
        }}
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-sheet-title"
        tabindex="-1"
        data-settings-sheet
        class="animate-slide-right"
        style={{
          position: 'fixed', top: '0', right: '0', bottom: '0',
          width: '680px', 'max-width': '100vw',
          'z-index': '9997',
          display: 'flex', 'flex-direction': 'column',
          background: 'var(--bg)',
          'border-left': '1px solid var(--border-subtle)',
          'box-shadow': '-12px 0 40px rgba(0,0,0,0.4)',
          outline: 'none',
        }}
      >
        {/* Sheet header */}
        <div style={{
          padding: '14px 18px',
          display: 'flex', 'align-items': 'center',
          'border-bottom': '1px solid var(--border-subtle)',
          'flex-shrink': '0',
        }}>
          <span
            id="settings-sheet-title"
            style={{ 'font-size': 'var(--font-body)', 'font-weight': '600', color: 'var(--text-primary)', flex: '1' }}
          >
            {t('settings.title')}
          </span>
          <button
            type="button"
            data-settings-close
            onClick={() => props.onClose()}
            title={t('settings.close')}
            aria-label={t('settings.close')}
            style={{
              width: '28px', height: '28px',
              display: 'inline-flex', 'align-items': 'center', 'justify-content': 'center',
              background: 'transparent',
              border: 'none',
              'border-radius': 'var(--radius-md)',
              cursor: 'pointer',
              color: 'var(--text-muted)',
              padding: '0',
              transition: 'background 150ms',
            }}
            onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--surface-hover)'; }}
            onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
              <path d="M18 6 6 18M6 6l12 12"/>
            </svg>
          </button>
        </div>

        {/* Tab bar */}
        <div
          ref={tablistRef}
          role="tablist"
          aria-label={t('settings.sheet.tabs_label')}
          onKeyDown={onTabKeyDown}
          style={{
            display: 'flex', gap: '4px', padding: '10px 18px 0', 'flex-shrink': '0',
            'border-bottom': '1px solid var(--border-subtle)',
          }}
        >
          <For each={SETTINGS_TABS}>
            {(tab) => {
              const active = () => props.tab === tab.id;
              return (
                <>
                <button
                  type="button"
                  role="tab"
                  id={tabId(tab.id)}
                  aria-selected={active() ? 'true' : 'false'}
                  aria-controls="settings-panel"
                  tabindex={active() ? 0 : -1}
                  onClick={() => props.onTab(tab.id)}
                  aria-describedby={`${tabId(tab.id)}-tip`}
                  style={{
                    padding: '8px 14px 10px', border: 'none', background: 'transparent',
                    cursor: 'pointer', 'font-size': 'var(--font-small)', 'font-family': 'inherit',
                    'font-weight': '500',
                    color: active() ? 'var(--text-primary)' : 'var(--text-muted)',
                    'border-bottom': `2px solid ${active() ? 'var(--accent)' : 'transparent'}`,
                    'margin-bottom': '-1px', transition: 'color 120ms ease',
                  }}
                  onMouseEnter={(e) => { if (!active()) e.currentTarget.style.color = 'var(--text-primary)'; }}
                  onMouseLeave={(e) => { if (!active()) e.currentTarget.style.color = 'var(--text-muted)'; }}
                >
                  {t(tab.labelKey)}
                </button>
                {/* The description is read by assistive tech but never painted: a hover
                    tooltip on the selected tab covered the page title. It sits beside the
                    tab, not in it, so the tab's own text stays just its name. */}
                <span id={`${tabId(tab.id)}-tip`} hidden>{t(`${tab.labelKey}_tip`)}</span>
                </>
              );
            }}
          </For>
        </div>

        {/* Scrollable content */}
        <div
          id="settings-panel"
          role="tabpanel"
          aria-labelledby={tabId(props.tab)}
          // Always reserve the scrollbar so the page's left edge is identical on tabs that scroll and tabs that do not.
          style={{ flex: '1', 'overflow-y': 'scroll', 'overflow-x': 'hidden', 'scrollbar-gutter': 'stable' }}
        >
          <Suspense>
            <Show when={props.tab === 'general'}><GeneralSettings /></Show>
            <Show when={props.tab === 'services'}><ServicesSettings /></Show>
            <Show when={props.tab === 'plugins'}><PluginsSettings /></Show>
            <Show when={props.tab === 'keys'}><ByokSettings /></Show>
            <Show when={props.tab === 'passwords'}><PasswordsSettings /></Show>
            <Show when={props.tab === 'developer'}><DeveloperSettings /></Show>
          </Suspense>
        </div>
      </div>
    </>
  );
};

export default SettingsSheet;
