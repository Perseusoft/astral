/**
 * A panel's `⋯` menu: site actions for everyone (open this page in a profile,
 * clear site data), the developer items while Developer mode is on, and
 * whatever the header had no room for (#163).
 *
 * ## Who sees what
 *
 * "Open this page in…" and "Clear site data" are ordinary browsing controls,
 * not developer tools, so a browser panel has this menu with Developer mode
 * off. Hard reload, Resources and the way to Developer mode settings are
 * developer-only (#158) and are drawn only while the mode is on.
 *
 * ## The header's overflow
 *
 * The panel header (`FloatingPanel`) measures itself and, when a badge does
 * not fit, hands it here as an `extra` entry: full text, same action. This
 * menu is therefore also what a panel without site actions (a streaming
 * panel's memory chip) shows when its header is narrow.
 *
 * ## One menu, several views
 *
 * "Open in ▸ Project ▸ <list>" and "Clear site data ▸ <kind> ▸ confirm" are
 * views that replace the menu's content (with a Back item) rather than flyout
 * submenus. A flyout is a second floating element beside the first, and over a
 * native webview each one has to be measured and avoided separately; one box
 * that changes content is one rect for `store/native-occlusion.ts` to track.
 * The box is `position: fixed` with `role="menu"`, so the occlusion watcher
 * hides exactly the webviews it crosses while it is open.
 *
 * ## Profiles cannot change in place
 *
 * Rust builds a webview on its data store once (`browser_tab_open`) and
 * refuses another profile for a live tab. "Open this page in…" therefore
 * opens a **new** panel with the same URL on the chosen profile, and offers to
 * close this one.
 *
 * ## Clearing is per registrable domain
 *
 * WebKit removes whole data records, keyed by registrable domain
 * (`browser_site_data.rs`). The confirmation says so, with the host, before
 * anything is removed.
 */

import { type Component, For, Match, Show, Switch, createMemo, createSignal, onCleanup } from 'solid-js';
import { Portal } from 'solid-js/web';

import { t } from '../../i18n';
import type { SiteDataKind, TabProfile } from '../../lib/commands';
import { canonicalProjectId, isDefaultProfile, projectDisplayName, projectIdFromName, webHostOf } from '../../lib/browser-profile';
import { OPEN_SETTINGS_EVENT } from '../../lib/tour-steps';
import { openSettingsTab } from '../../lib/connector-intents';
import { placePopup, toRect } from '../../lib/native-overlap';
import { cmdKeyLabel, isMac } from '../../lib/platform';
import { browserStore } from '../../store/browser';
import { devmcpEnabled } from '../../store/devmcp';
import { browserProfiles, openPanelInProfile, refreshBrowserProfiles } from '../../store/browser-profiles';
import { dataStore } from '../../store/data';
import { nativeOcclusion } from '../../store/native-occlusion';
import { detachTab, tabUrl } from '../../store/browser-tabs';
import { findPanelOfTab } from '../../lib/browser-tabs';
import { openResourcesView } from '../../store/resources';
import { profileName } from './PanelResourceChrome';

const MENU_WIDTH = 272;

/** What each "Clear site data" choice sends to Rust. */
export const CLEAR_CHOICES: ReadonlyArray<{ key: string; kinds: SiteDataKind[] }> = [
  { key: 'all', kinds: ['all'] },
  { key: 'cookies', kinds: ['cookies'] },
  { key: 'storage', kinds: ['localStorage', 'sessionStorage', 'indexedDB'] },
  { key: 'cache', kinds: ['cache'] },
  { key: 'serviceWorkers', kinds: ['serviceWorkers'] },
];

type View = 'main' | 'project' | 'clear' | 'confirm';

/** The hard-reload shortcut, as this keyboard labels it. */
export function hardReloadShortcutLabel(): string {
  return isMac() ? '⇧⌘R' : `Shift+${cmdKeyLabel()}+R`;
}

/** A header item that did not fit: its full text and, when it has one, its action. */
export interface OverflowEntry {
  id: string;
  label: string;
  onSelect?: () => void;
}

export const BrowserDevMenu: Component<{
  panelId: string;
  accent: string;
  /** Profile and site-data actions; false for panels that are not a web page. */
  siteActions?: boolean;
  /** Header items that moved here. */
  extra?: readonly OverflowEntry[];
}> = (props) => {
  const siteActions = () => props.siteActions !== false;
  const [open, setOpen] = createSignal(false);
  const [view, setView] = createSignal<View>('main');
  const [closeOld, setCloseOld] = createSignal(false);
  const [newName, setNewName] = createSignal('');
  const [creating, setCreating] = createSignal(false);
  const [clearChoice, setClearChoice] = createSignal<(typeof CLEAR_CHOICES)[number] | null>(null);
  const [status, setStatus] = createSignal<{ text: string; tone: 'ok' | 'error' } | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [placed, setPlaced] = createSignal<{ left: number; top: number } | null>(null);
  let buttonRef: HTMLButtonElement | undefined;
  let menuRef: HTMLDivElement | undefined;

  // `panelId` is a browser tab (the panel's shown one, #214) or a non-browser panel.
  const panel = () => findPanelOfTab(dataStore.panels, props.panelId) ?? dataStore.panels.find((p) => p.id === props.panelId);
  const profile = (): TabProfile | undefined => panel()?.browserProfile;
  const url = () => browserStore.currentUrl(props.panelId) ?? (panel()?.kind === 'browser' ? tabUrl(props.panelId) : null);
  const host = createMemo(() => webHostOf(url()));
  const newId = () => projectIdFromName(newName());

  function openMenu(focusFirst: boolean) {
    setView('main');
    setStatus(null);
    setCreating(false);
    setNewName('');
    setPlaced(null);
    setOpen(true);
    if (focusFirst) requestAnimationFrame(() => focusAt(0));
  }

  function closeMenu(returnFocus: boolean) {
    setOpen(false);
    if (returnFocus) buttonRef?.focus();
  }

  function go(next: View) {
    setStatus(null);
    setView(next);
    if (next === 'project') void refreshBrowserProfiles();
    requestAnimationFrame(() => {
      place();
      focusAt(0);
    });
  }

  /* ── Keyboard ───────────────────────────────────────────────────────── */

  const items = (): HTMLElement[] =>
    menuRef ? [...menuRef.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([disabled])')] : [];

  function focusAt(index: number) {
    const list = items();
    if (list.length === 0) return;
    list[((index % list.length) + list.length) % list.length].focus();
  }

  function onMenuKeyDown(e: KeyboardEvent) {
    if ((e.target as HTMLElement | null)?.tagName === 'INPUT' && e.key !== 'Escape') return;
    const list = items();
    const at = list.indexOf(document.activeElement as HTMLElement);
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        focusAt(at + 1);
        break;
      case 'ArrowUp':
        e.preventDefault();
        focusAt(at - 1);
        break;
      case 'Home':
        e.preventDefault();
        focusAt(0);
        break;
      case 'End':
        e.preventDefault();
        focusAt(list.length - 1);
        break;
      case 'Escape':
        e.preventDefault();
        if (view() === 'confirm') go('clear');
        else if (view() !== 'main') go('main');
        else closeMenu(true);
        break;
      case 'Tab':
        closeMenu(true);
        break;
      default:
        break;
    }
  }

  const onDocPointerDown = (e: PointerEvent) => {
    if (!open()) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-devmenu]') || (buttonRef && target && buttonRef.contains(target))) return;
    closeMenu(false);
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('pointerdown', onDocPointerDown);
    onCleanup(() => document.removeEventListener('pointerdown', onDocPointerDown));
  }

  function place() {
    if (!menuRef || !buttonRef || !open()) return;
    const frame = buttonRef.closest<HTMLElement>('.astral-floating-panel');
    const height = menuRef.getBoundingClientRect().height || menuRef.offsetHeight;
    const p = placePopup({
      anchor: toRect(buttonRef.getBoundingClientRect()),
      size: { width: MENU_WIDTH, height },
      viewport: { width: window.innerWidth, height: window.innerHeight },
      obstacles: nativeOcclusion.surfaceRects(),
      frame: frame ? toRect(frame.getBoundingClientRect()) : undefined,
    });
    setPlaced({ left: p.left, top: p.top });
  }

  const anchor = () => {
    const r = buttonRef?.getBoundingClientRect();
    if (!r) return { left: 0, top: 0 };
    return { left: Math.max(8, Math.min(r.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - 8)), top: r.bottom + 6 };
  };

  /* ── Actions ────────────────────────────────────────────────────────── */

  function openIn(next: TabProfile) {
    openPanelInProfile(props.panelId, next, { closeOld: closeOld() });
    closeMenu(false);
  }

  function createProject() {
    const id = newId();
    if (!id) return;
    const label = newName().trim();
    openIn(label && label !== id ? { kind: 'project', id, label } : { kind: 'project', id });
  }

  async function confirmClear() {
    const choice = clearChoice();
    if (!choice || busy()) return;
    setBusy(true);
    try {
      const result = await browserStore.clearSiteData(props.panelId, choice.kinds);
      setStatus({
        tone: 'ok',
        text:
          result.cleared.length > 0
            ? t('devmenu.clear.done', { domains: result.cleared.join(', ') })
            : t('devmenu.clear.done_none', { host: result.host }),
      });
      setView('main');
      requestAnimationFrame(place);
    } catch (error) {
      setStatus({ tone: 'error', text: t('devmenu.clear.failed', { error: String(error) }) });
    } finally {
      setBusy(false);
    }
  }

  /** "Open in new window" (#165): the page moves to a window of its own, not reloaded. */
  async function openInWindow() {
    try {
      // The shown tab: with others in the panel it gets a panel of its own first (#214).
      await detachTab(props.panelId);
      closeMenu(false);
    } catch (error) {
      setStatus({ tone: 'error', text: t('devmenu.new_window_failed', { error: String(error) }) });
    }
  }

  async function hardReload() {
    try {
      await browserStore.hardReload(props.panelId);
      closeMenu(true);
    } catch (error) {
      setStatus({ tone: 'error', text: t('devmenu.hard_reload_failed', { error: String(error) }) });
    }
  }

  /* ── Rendering ──────────────────────────────────────────────────────── */

  const Item: Component<{
    id: string;
    label: string;
    hint?: string;
    tip?: string;
    disabled?: boolean;
    submenu?: boolean;
    danger?: boolean;
    onSelect: () => void;
  }> = (p) => (
    <button
      type="button"
      role="menuitem"
      data-devmenu-item={p.id}
      disabled={p.disabled}
      title={p.tip ?? p.label}
      aria-haspopup={p.submenu ? 'menu' : undefined}
      onClick={() => {
        if (!p.disabled) p.onSelect();
      }}
      style={{
        display: 'flex',
        'align-items': 'center',
        gap: '8px',
        width: '100%',
        padding: '6px 8px',
        background: 'transparent',
        border: 'none',
        'border-radius': '7px',
        color: p.disabled ? 'var(--text-ghost)' : p.danger ? '#ef4444' : 'var(--text-primary)',
        cursor: p.disabled ? 'not-allowed' : 'pointer',
        'font-size': '11.5px',
        'font-weight': '500',
        'font-family': 'inherit',
        'text-align': 'left',
      }}
      onMouseEnter={(e) => {
        if (!p.disabled) e.currentTarget.style.background = 'var(--border-subtle)';
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.background = 'transparent';
      }}
      onFocus={(e) => {
        e.currentTarget.style.background = 'var(--border-subtle)';
      }}
      onBlur={(e) => {
        e.currentTarget.style.background = 'transparent';
      }}
    >
      <span style={{ flex: '1', 'min-width': '0', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap' }}>{p.label}</span>
      <Show when={p.hint}>
        <span class="mono" style={{ 'font-size': '10px', color: 'var(--text-ghost)', 'flex-shrink': '0' }}>{p.hint}</span>
      </Show>
      <Show when={p.submenu}>
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true" style={{ 'flex-shrink': '0', color: 'var(--text-ghost)' }}>
          <path d="m9 18 6-6-6-6" />
        </svg>
      </Show>
    </button>
  );

  const Heading: Component<{ text: string }> = (p) => (
    <div
      role="presentation"
      style={{
        padding: '6px 8px 4px',
        'font-size': '9px',
        'font-weight': '700',
        'letter-spacing': '0.08em',
        'text-transform': 'uppercase',
        color: 'var(--text-ghost)',
      }}
    >
      {p.text}
    </div>
  );

  const Note: Component<{ text: string; tone?: 'ok' | 'error' | 'muted' }> = (p) => (
    <div
      style={{
        padding: '4px 8px 6px',
        'font-size': '10.5px',
        'line-height': '1.45',
        color: p.tone === 'error' ? '#ef4444' : p.tone === 'ok' ? '#10b981' : 'var(--text-muted)',
      }}
    >
      {p.text}
    </div>
  );

  const Separator = () => <div role="separator" style={{ height: '1px', margin: '4px 6px', background: 'var(--border-subtle)' }} />;

  const BackItem = (p: { to: View }) => (
    <Item id="back" label={`← ${t('common.back')}`} onSelect={() => go(p.to)} />
  );

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        class="icon-btn"
        data-devmenu-button={props.panelId}
        aria-label={t('devmenu.button')}
        title={t('devmenu.button')}
        aria-haspopup="menu"
        aria-expanded={open() ? 'true' : 'false'}
        onMouseDown={(e: MouseEvent) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          if (open()) closeMenu(false);
          else openMenu(false);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            if (open()) focusAt(0);
            else openMenu(true);
          }
        }}
        style={{
          width: '22px',
          height: '22px',
          background: open() ? `${props.accent}30` : 'transparent',
          border: 'none',
          'border-radius': '4px',
          color: open() ? props.accent : 'var(--text-muted)',
          display: 'flex',
          'align-items': 'center',
          'justify-content': 'center',
          cursor: 'pointer',
        }}
      >
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="5" cy="12" r="1.3" fill="currentColor" />
          <circle cx="12" cy="12" r="1.3" fill="currentColor" />
          <circle cx="19" cy="12" r="1.3" fill="currentColor" />
        </svg>
      </button>

      <Show when={open()}>
        <Portal>
          <div
            ref={(el) => {
              menuRef = el;
              requestAnimationFrame(place);
            }}
            data-devmenu={props.panelId}
            data-devmenu-view={view()}
            data-native-placing={placed() ? undefined : ''}
            role="menu"
            aria-label={t('devmenu.title')}
            onKeyDown={onMenuKeyDown}
            style={{
              position: 'fixed',
              left: `${(placed() ?? anchor()).left}px`,
              top: `${(placed() ?? anchor()).top}px`,
              visibility: placed() ? 'visible' : 'hidden',
              width: `${MENU_WIDTH}px`,
              'max-height': '70vh',
              'overflow-y': 'auto',
              padding: '6px',
              background: 'var(--panel-bg)',
              'backdrop-filter': 'var(--panel-blur)',
              border: '1px solid var(--border-default)',
              'border-radius': '10px',
              'box-shadow': '0 12px 40px rgba(0,0,0,0.5)',
              'z-index': '10000',
              'user-select': 'none',
              animation: 'popover-up 140ms cubic-bezier(0.22, 1, 0.36, 1)',
              'box-sizing': 'border-box',
            }}
          >
            <Switch>
              <Match when={view() === 'main'}>
                <Show when={(props.extra?.length ?? 0) > 0}>
                  <div role="group" aria-label={t('devmenu.overflow_heading')} data-devmenu-overflow-group>
                    <Heading text={t('devmenu.overflow_heading')} />
                    <For each={props.extra}>
                      {(entry) => (
                        <Show
                          when={entry.onSelect}
                          fallback={
                            <div
                              role="presentation"
                              data-devmenu-overflow={entry.id}
                              style={{ padding: '5px 8px', 'font-size': '11.5px', color: 'var(--text-secondary)', 'line-height': '1.4' }}
                            >
                              {entry.label}
                            </div>
                          }
                        >
                          <Item
                            id={`overflow-${entry.id}`}
                            label={entry.label}
                            onSelect={() => {
                              closeMenu(false);
                              entry.onSelect?.();
                            }}
                          />
                        </Show>
                      )}
                    </For>
                  </div>
                  <Show when={siteActions()}>
                    <Separator />
                  </Show>
                </Show>
                <Show when={siteActions()}>
                <Item
                  id="new-window"
                  label={t('devmenu.new_window')}
                  tip={t('devmenu.new_window_tip')}
                  onSelect={() => void openInWindow()}
                />
                <Separator />
                <div
                  data-devmenu-profile={profile()?.kind ?? 'default'}
                  style={{ padding: '6px 8px', 'font-size': '11px', color: 'var(--text-secondary)', 'font-weight': '600' }}
                >
                  {t('devmenu.profile_current', { profile: profileName(profile()) })}
                </div>
                <Separator />
                <div role="group" aria-label={t('devmenu.open_in')}>
                  <Heading text={t('devmenu.open_in')} />
                  <Show when={!isDefaultProfile(profile())}>
                    <Item id="open-default" label={t('devmenu.open_in_normal')} onSelect={() => openIn({ kind: 'default' })} />
                  </Show>
                  <Item id="open-ephemeral" label={t('devmenu.open_in_ephemeral')} onSelect={() => openIn({ kind: 'ephemeral' })} />
                  <Item id="open-project" label={t('devmenu.open_in_project')} submenu onSelect={() => go('project')} />
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={closeOld() ? 'true' : 'false'}
                    data-devmenu-item="close-old"
                    onClick={() => setCloseOld((v) => !v)}
                    style={{
                      display: 'flex',
                      'align-items': 'center',
                      gap: '8px',
                      width: '100%',
                      padding: '5px 8px',
                      background: 'transparent',
                      border: 'none',
                      'border-radius': '7px',
                      color: 'var(--text-secondary)',
                      cursor: 'pointer',
                      'font-size': '11px',
                      'font-family': 'inherit',
                      'text-align': 'left',
                    }}
                  >
                    <span
                      aria-hidden="true"
                      style={{
                        width: '12px',
                        height: '12px',
                        'border-radius': '3px',
                        border: `1.5px solid ${closeOld() ? props.accent : 'var(--text-ghost)'}`,
                        background: closeOld() ? props.accent : 'transparent',
                        'flex-shrink': '0',
                      }}
                    />
                    {t('devmenu.close_old')}
                  </button>
                  <Note text={t('devmenu.open_in_note')} />
                </div>
                <Separator />
                <Item
                  id="clear"
                  label={t('devmenu.clear')}
                  submenu
                  disabled={!host()}
                  tip={host() ? t('devmenu.clear') : t('devmenu.clear.no_host')}
                  onSelect={() => go('clear')}
                />
                </Show>
                <Show when={devmcpEnabled() && siteActions()}>
                  <Separator />
                  <Heading text={t('devmenu.dev_heading')} />
                <Item
                  id="hard-reload"
                  label={t('devmenu.hard_reload')}
                  hint={hardReloadShortcutLabel()}
                  tip={t('devmenu.hard_reload_tip')}
                  onSelect={() => void hardReload()}
                />
                <Item
                  id="resources"
                  label={t('devmenu.resources')}
                  onSelect={() => {
                    openResourcesView(props.panelId);
                    closeMenu(false);
                  }}
                />
                <Separator />
                <Item
                  id="devmode"
                  label={t('devmenu.devmode')}
                  onSelect={() => {
                    openSettingsTab(OPEN_SETTINGS_EVENT, 'developer');
                    closeMenu(false);
                  }}
                />
                </Show>
                <Show when={status()}>
                  {(s) => (
                    <div role="status" data-devmenu-status={s().tone}>
                      <Note text={s().text} tone={s().tone} />
                    </div>
                  )}
                </Show>
              </Match>

              <Match when={view() === 'project'}>
                <BackItem to="main" />
                <Heading text={t('devmenu.open_in_project')} />
                <Show when={browserProfiles()} fallback={<Note text={t('devmenu.projects_loading')} />}>
                  {(list) => (
                    <Show when={list().length > 0} fallback={<Note text={t('devmenu.projects_empty')} />}>
                      <For each={list()}>
                        {(p) => {
                          const current = () => {
                            const cur = profile();
                            return cur?.kind === 'project' && canonicalProjectId(cur.id) === p.id;
                          };
                          return (
                            <Item
                              id={`project-${p.id}`}
                              label={projectDisplayName(p)}
                              hint={p.label !== p.id ? p.id : undefined}
                              disabled={current()}
                              onSelect={() => openIn({ kind: 'project', id: p.id, label: p.label })}
                            />
                          );
                        }}
                      </For>
                    </Show>
                  )}
                </Show>
                <Separator />
                <Show
                  when={creating()}
                  fallback={<Item id="project-new" label={t('devmenu.project_new')} onSelect={() => {
                    setCreating(true);
                    requestAnimationFrame(() => {
                      place();
                      menuRef?.querySelector<HTMLInputElement>('[data-devmenu-new-name]')?.focus();
                    });
                  }} />}
                >
                  <div style={{ padding: '4px 8px 6px', display: 'flex', 'flex-direction': 'column', gap: '6px' }}>
                    <label style={{ 'font-size': '10.5px', color: 'var(--text-muted)' }}>
                      {t('devmenu.project_name_label')}
                      <input
                        data-devmenu-new-name
                        type="text"
                        value={newName()}
                        maxLength={80}
                        placeholder={t('devmenu.project_name_placeholder')}
                        spellcheck={false}
                        onInput={(e) => setNewName(e.currentTarget.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            createProject();
                          }
                        }}
                        style={{
                          display: 'block',
                          width: '100%',
                          'box-sizing': 'border-box',
                          'margin-top': '3px',
                          padding: '5px 8px',
                          'border-radius': '6px',
                          border: '1px solid var(--border-subtle)',
                          background: 'var(--surface-2)',
                          color: 'var(--text-primary)',
                          'font-size': '11.5px',
                          'font-family': 'inherit',
                          outline: 'none',
                        }}
                      />
                    </label>
                    <Show when={newName().trim()}>
                      <span class="mono" data-devmenu-new-id style={{ 'font-size': '10px', color: newId() ? 'var(--text-ghost)' : '#ef4444' }}>
                        {newId() ? t('devmenu.project_id_preview', { id: newId()! }) : t('devmenu.project_id_invalid')}
                      </span>
                    </Show>
                    <button
                      type="button"
                      role="menuitem"
                      data-devmenu-item="project-create"
                      disabled={!newId()}
                      onClick={createProject}
                      style={{
                        'align-self': 'flex-end',
                        padding: '4px 10px',
                        'border-radius': '6px',
                        border: `1px solid ${props.accent}66`,
                        background: `${props.accent}18`,
                        color: newId() ? props.accent : 'var(--text-ghost)',
                        cursor: newId() ? 'pointer' : 'not-allowed',
                        'font-size': '11px',
                        'font-weight': '600',
                        'font-family': 'inherit',
                      }}
                    >
                      {t('devmenu.project_create_open')}
                    </button>
                  </div>
                </Show>
              </Match>

              <Match when={view() === 'clear'}>
                <BackItem to="main" />
                <Heading text={t('devmenu.clear')} />
                <For each={CLEAR_CHOICES}>
                  {(choice) => (
                    <Item
                      id={`clear-${choice.key}`}
                      label={t(`devmenu.clear.${choice.key}`)}
                      submenu
                      onSelect={() => {
                        setClearChoice(choice);
                        go('confirm');
                      }}
                    />
                  )}
                </For>
              </Match>

              <Match when={view() === 'confirm'}>
                <BackItem to="clear" />
                <div data-devmenu-confirm style={{ padding: '4px 8px', display: 'flex', 'flex-direction': 'column', gap: '6px' }}>
                  <div style={{ 'font-size': '12px', 'font-weight': '600', color: 'var(--text-primary)', 'word-break': 'break-word' }}>
                    {t('devmenu.clear.confirm_title', {
                      what: t(`devmenu.clear.${clearChoice()?.key ?? 'all'}`).toLowerCase(),
                      host: host() ?? '',
                    })}
                  </div>
                  <div data-devmenu-scope-note style={{ 'font-size': '10.5px', 'line-height': '1.45', color: 'var(--text-muted)' }}>
                    {t('devmenu.clear.scope_note', { host: host() ?? '', profile: profileName(profile()) })}
                  </div>
                </div>
                <Item
                  id="clear-confirm"
                  label={busy() ? t('common.loading') : t('devmenu.clear.confirm')}
                  danger
                  disabled={busy()}
                  onSelect={() => void confirmClear()}
                />
                <Show when={status()}>
                  {(s) => (
                    <div role="status" data-devmenu-status={s().tone}>
                      <Note text={s().text} tone={s().tone} />
                    </div>
                  )}
                </Show>
              </Match>
            </Switch>
          </div>
        </Portal>
      </Show>
    </>
  );
};

export default BrowserDevMenu;
