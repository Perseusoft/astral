/**
 * Ad-blocking shield (#19): a button in a browser panel's toolbar showing whether
 * ads and trackers are blocked on the page, and a small popover to turn blocking
 * on or off for this site. Rust decides everything (`adblock_site_state`,
 * `adblock_set_site`, which also reloads the site's tabs); this only shows it.
 * No blocked count: Rust has none in P1, so none is faked.
 *
 * The popover floats over native webviews. Its root is `data-native-shell` and
 * its blocker is `maskable` (#185): where the platform masks, it is a hole in the
 * live page; elsewhere it hides the pages while open like any other overlay.
 */
import { type Component, Show, createEffect, createSignal, on, onCleanup, onMount } from 'solid-js';
import { Portal } from 'solid-js/web';
import { listen } from '@tauri-apps/api/event';
import { Switch } from '@astral/astral-ui';
import { t } from '../../i18n';
import { adblockSetSite, adblockSiteState, onAdblockState, type AdblockSiteState } from '../../lib/adblock';
import { SHIELD_TIP_KEY, shieldKind, type ShieldKind } from '../../lib/adblock-ui';
import { placePopup, toRect } from '../../lib/native-overlap';
import { openSettingsTab } from '../../lib/connector-intents';
import { OPEN_SETTINGS_EVENT } from '../../lib/tour-steps';
import { adblockState, refreshAdblockStatus, startAdblockStatus } from '../../store/adblock';
import { useBrowserBlocker } from '../../store/browser';
import { nativeOcclusion } from '../../store/native-occlusion';
import { popupBoxStyle } from '../bookmarks/shared';

const WIDTH = 260;

/** Scroll the Settings card into view once the sheet has mounted it. */
export function openContentBlockingSettings(): void {
  openSettingsTab(OPEN_SETTINGS_EVENT, 'general');
  let tries = 0;
  const seek = () => {
    const card = document.querySelector('[data-adblock-card]');
    if (card) card.scrollIntoView({ block: 'center' });
    else if (++tries < 10) setTimeout(seek, 50);
  };
  setTimeout(seek, 50);
}

const ShieldIcon: Component<{ kind: ShieldKind }> = (props) => {
  const filled = () => props.kind === 'on';
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill={filled() ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M12 2 4 5v6c0 5 3.4 9.4 8 11 4.6-1.6 8-6 8-11V5l-8-3z" />
      <Show when={props.kind === 'off'}>
        <path d="M4 4 20 20" />
      </Show>
    </svg>
  );
};

export const AdblockShield: Component<{ panelId: string; url: string | undefined; disabled?: boolean }> = (props) => {
  let buttonRef: HTMLButtonElement | undefined;
  let boxRef: HTMLDivElement | undefined;
  const [site, setSite] = createSignal<AdblockSiteState | null>(null);
  const [open, setOpen] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [placed, setPlaced] = createSignal<{ left: number; top: number } | null>(null);
  const unlisten: Array<() => void> = [];
  let disposed = false;
  let latest = 0; // only the newest answer may write

  async function refresh() {
    const url = props.url;
    const mine = ++latest;
    if (!url) return setSite(null);
    try {
      const next = await adblockSiteState(url);
      if (!disposed && mine === latest) setSite(next);
    } catch {
      if (!disposed && mine === latest) setSite(null); // not a web page: no shield
    }
  }

  onMount(() => {
    startAdblockStatus();
    const keep = (p: Promise<() => void>) => p.then((u) => (disposed ? u() : unlisten.push(u))).catch(() => {}); // no event bridge (tests)
    keep(onAdblockState((e) => {
      if (!e.tabId || e.tabId === props.panelId) void refresh();
    }));
    keep(listen<{ tab_id: string }>('browser:page-loaded', (e) => {
      if (e.payload.tab_id === props.panelId) void refresh();
    }));
  });
  createEffect(on(() => props.url, () => void refresh()));
  onCleanup(() => {
    disposed = true;
    unlisten.forEach((u) => u());
  });
  useBrowserBlocker(`adblock-${props.panelId}`, open, { maskable: true });

  const kind = (): ShieldKind | null => {
    const s = site();
    return s ? shieldKind(adblockState(), s) : null;
  };
  const locked = () => kind() === 'exempt' || kind() === 'unsupported';

  async function toggle() {
    if (open()) return close();
    setError(null);
    await Promise.all([refresh(), refreshAdblockStatus()]);
    if (site()) setOpen(true);
  }
  function close() {
    setOpen(false);
    if (buttonRef?.isConnected) buttonRef.focus();
  }

  async function change(state: 'inherit' | 'on' | 'off') {
    const s = site();
    if (!s) return;
    setError(null);
    try {
      setSite(await adblockSetSite(s.host, state));
    } catch (e) {
      setError(String(e));
    }
  }

  function place() {
    if (!boxRef || !buttonRef) return;
    const frame = buttonRef.closest<HTMLElement>('.astral-floating-panel');
    const p = placePopup({
      anchor: toRect(buttonRef.getBoundingClientRect()),
      size: { width: WIDTH, height: boxRef.getBoundingClientRect().height || boxRef.offsetHeight },
      viewport: { width: window.innerWidth, height: window.innerHeight },
      obstacles: nativeOcclusion.surfaceRects(),
      frame: frame ? toRect(frame.getBoundingClientRect()) : undefined,
    });
    setPlaced({ left: p.left, top: p.top });
  }
  const fallbackPos = () => {
    const r = buttonRef?.getBoundingClientRect();
    if (!r) return { left: 8, top: 8 };
    return { left: Math.max(8, Math.min(r.right - WIDTH, window.innerWidth - WIDTH - 8)), top: r.bottom + 6 };
  };

  createEffect(() => {
    if (!open()) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && !boxRef?.contains(target) && !buttonRef?.contains(target)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    onCleanup(() => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
    });
  });

  const linkStyle = {
    background: 'none', border: 'none', padding: '4px 0', 'font-family': 'inherit', 'font-size': '12px',
    color: 'var(--accent-text)', cursor: 'pointer', 'text-align': 'left', 'text-decoration': 'underline',
  } as const;

  return (
    <Show when={kind()}>
      {(k) => (
        <>
          <button
            ref={buttonRef}
            type="button"
            data-adblock-shield={props.panelId}
            data-adblock-kind={k()}
            aria-haspopup="dialog"
            aria-expanded={open() ? 'true' : 'false'}
            aria-label={t('adblock.shield.label')}
            title={t(SHIELD_TIP_KEY[k()])}
            disabled={props.disabled}
            onMouseDown={(e: MouseEvent) => e.stopPropagation()}
            onClick={() => void toggle()}
            class="astral-adblock-shield"
            style={{
              display: 'flex', 'align-items': 'center', 'justify-content': 'center',
              width: '26px', height: '26px', 'border-radius': '5px', 'flex-shrink': '0', cursor: 'pointer',
              border: `1px solid ${open() ? 'var(--accent)' : 'var(--border-subtle)'}`,
              background: open() ? 'var(--accent-bg)' : 'transparent',
              color: k() === 'on' ? 'var(--accent-text)' : k() === 'off' ? 'var(--text-secondary)' : 'var(--text-ghost)',
              opacity: locked() || k() === 'lists' ? '0.7' : '1',
            }}
          >
            <ShieldIcon kind={k()} />
          </button>
          <Show when={open() && site()} keyed>
            {(s) => (
              <Portal>
                <div
                  ref={(el) => {
                    boxRef = el;
                    requestAnimationFrame(() => {
                      place();
                      el.querySelector<HTMLElement>('button[role="switch"], button')?.focus();
                    });
                  }}
                  role="dialog"
                  aria-label={t('adblock.popover.title', { host: s.host })}
                  data-adblock-popover={props.panelId}
                  data-native-shell
                  data-native-placing={placed() ? undefined : ''}
                  style={{
                    ...popupBoxStyle,
                    left: `${(placed() ?? fallbackPos()).left}px`,
                    top: `${(placed() ?? fallbackPos()).top}px`,
                    visibility: placed() ? 'visible' : 'hidden',
                    width: `${WIDTH}px`,
                    padding: '10px 12px',
                    display: 'flex',
                    'flex-direction': 'column',
                    gap: '8px',
                  }}
                >
                  <div style={{ 'font-size': '12px', 'font-weight': '600', color: 'var(--text-primary)', 'overflow-wrap': 'anywhere' }}>{s.host}</div>
                  <Show when={k() === 'exempt' || k() === 'unsupported' || k() === 'lists'}>
                    <div data-adblock-note style={{ 'font-size': '12px', color: 'var(--text-muted)' }}>{t(SHIELD_TIP_KEY[k()])}</div>
                  </Show>
                  <div style={{ display: 'flex', 'align-items': 'center', 'justify-content': 'space-between', gap: '8px' }}>
                    <span id={`adblock-switch-${props.panelId}`} style={{ 'font-size': '12px', color: 'var(--text-primary)' }}>{t('adblock.popover.switch')}</span>
                    <Switch
                      data-adblock-switch
                      checked={s.enabled}
                      disabled={locked()}
                      onChange={(next) => void change(next ? 'on' : 'off')}
                      aria-labelledby={`adblock-switch-${props.panelId}`}
                    />
                  </div>
                  <Show when={!locked()}>
                    <div data-adblock-set-by style={{ 'font-size': '11px', color: 'var(--text-muted)' }}>
                      {s.setBy === 'site' ? t('adblock.popover.set_by_site') : t('adblock.popover.set_by_global')}
                    </div>
                    <Show when={s.setBy === 'site'}>
                      <button type="button" data-adblock-reset style={linkStyle} onClick={() => void change('inherit')}>
                        {t('adblock.popover.reset')}
                      </button>
                    </Show>
                  </Show>
                  <Show when={error()}>
                    <div role="alert" style={{ 'font-size': '11px', color: 'var(--red, #ef4444)' }}>{t('adblock.popover.error', { error: error()! })}</div>
                  </Show>
                  <button
                    type="button"
                    data-adblock-settings-link
                    style={linkStyle}
                    onClick={() => {
                      setOpen(false);
                      openContentBlockingSettings();
                    }}
                  >
                    {t('adblock.popover.settings')}
                  </button>
                </div>
              </Portal>
            )}
          </Show>
        </>
      )}
    </Show>
  );
};
