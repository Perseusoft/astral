/**
 * The chooser: what should happen to this link.
 *
 * ## Two cards, because there are two answers and one of them is new
 *
 * (Three, for a link that is a video: `lib/minitv-source.ts` recognises one and
 * the Mini TV becomes a third card. It is appended rather than woven in, and it
 * is never a remembered preference, because most links are not video — see
 * `LinkAction` on why "always use the Mini TV" is not a setting that can mean
 * anything.)
 *
 * Astral can do something with a web page that nothing else can — derive it
 * into a UADP object and render it as a panel, no layout, no ads, no tracking —
 * and it can also just show the page, in a native webview that is a real
 * browser. Both are built. What was missing was a moment where the user is
 * asked which one they meant, and the absence of that moment is why the UADP
 * read lived behind a 10px chip almost nobody pressed while the card itself
 * forwarded the page to Safari.
 *
 * ## Three things in here are not decoration
 *
 * **It must not be hidden by a browser panel.** A native Tauri webview lives in
 * the OS compositor and paints above every pixel of HTML in the window, which
 * means an open browser panel would cover this dialog completely — a modal
 * nobody can see, with focus trapped inside it. The app already has the fix
 * (`useBrowserBlocker`, which moves webviews off-screen while an overlay is
 * up), and this registers as one. That registration is in `App.tsx`, next to
 * where the dialog mounts, so the two cannot drift apart.
 *
 * **It is a keyboard surface.** Arrow keys between the cards, Enter or Space to
 * take one, Escape to dismiss, Tab trapped inside, focus on the first card when
 * it opens and back where it came from when it closes. The pattern is
 * `ArrangeMenu`'s — flat index, `data-index`, one `focusItem` — deliberately the
 * same one rather than a second way of doing the same thing. The difference is
 * Tab: a menu dismisses on Tab, a modal dialog cycles, because there is nothing
 * behind this to walk into.
 *
 * **The system browser is reachable and quiet.** Third row, text-sized, below
 * the cards. Sometimes the OS browser genuinely is right — a bank's 3-D Secure
 * step, an OAuth screen that refuses an embedded webview, a file to download —
 * and a feature that removes the escape turns those into dead ends. It is not a
 * card, it does not get remembered, and it says the modifier that reaches it
 * directly.
 */

import { type Component, For, Show, createEffect, createMemo, createSignal, onCleanup } from 'solid-js';
import { Portal } from 'solid-js/web';
import { t } from '../../i18n';
import { preferenceForChoice, type LinkAction } from '../../lib/link-open';
import { performLinkAction } from '../../lib/link-router';
import { isPlayableLink } from '../../lib/minitv-source';
import { altKeyLabel } from '../../lib/platform';
import { dismissLink, pendingLink, setLinkPreference } from '../../store/link-open';

interface Card {
  action: Extract<LinkAction, 'read' | 'browse' | 'minitv'>;
  title: string;
  desc: string;
  accent: string;
  icon: () => any;
}

const BookIcon = () => (
  <>
    <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
    <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
  </>
);

const BrowserIcon = () => (
  <>
    <rect x="2" y="4" width="20" height="16" rx="2" />
    <path d="M2 9h20" />
    <circle cx="5.5" cy="6.5" r="0.6" fill="currentColor" />
    <circle cx="8" cy="6.5" r="0.6" fill="currentColor" />
  </>
);

/** A screen with a smaller screen tucked into its corner. */
const MiniTvIcon = () => (
  <>
    <rect x="2" y="4" width="20" height="16" rx="2" />
    <rect x="12" y="12" width="8" height="6" rx="1" />
    <path d="M6 8h4" />
  </>
);

const LinkOpenDialog: Component = () => {
  const [remember, setRemember] = createSignal(false);
  const [focusIndex, setFocusIndex] = createSignal(0);
  let dialogRef: HTMLDivElement | undefined;

  const link = () => pendingLink();

  const cards = createMemo<Card[]>(() => {
    const out: Card[] = [];
    // The read card is omitted, not disabled, when there is nothing to derive:
    // Shift+click can raise this dialog for a page the user is already reading,
    // and a greyed-out "read it" beside the panel that IS the read would be a
    // control explaining a situation nobody is confused about.
    if (link()?.readable !== false) {
      out.push({
        action: 'read',
        title: t('link.choose.read'),
        desc: t('link.choose.read_desc'),
        accent: 'var(--accent)',
        icon: BookIcon,
      });
    }
    out.push({
      action: 'browse',
      title: t('link.choose.browse'),
      desc: t('link.choose.browse_desc'),
      accent: '#00C9DB',
      icon: BrowserIcon,
    });
    // Third card, and only for a link that is actually a video — see
    // `lib/minitv-source.ts` on why recognition is a tested predicate and not a
    // guess. Offering it for a news article would open a black frame, and a
    // chooser card that does nothing is worse than a chooser with two cards.
    //
    // Last of the three deliberately: the Mini TV is the specialised answer,
    // and the first card keeps focus (see the `ref` below), which should stay
    // the one that keeps the page inside Astral as a readable panel.
    if (isPlayableLink(link()?.url ?? '')) {
      out.push({
        action: 'minitv',
        title: t('minitv.watch'),
        desc: t('minitv.watch_desc'),
        accent: '#B86BFF',
        icon: MiniTvIcon,
      });
    }
    return out;
  });

  /** Every focusable in the dialog, in the order the arrows walk them. */
  const stops = createMemo<number>(() => cards().length + 2); // cards + remember + external

  function focusItem(index: number): void {
    const total = stops();
    const i = ((index % total) + total) % total;
    setFocusIndex(i);
    const el = dialogRef?.querySelector<HTMLElement>(`[data-index="${i}"]`);
    // The dialog itself as the floor. It is `tabIndex={-1}` for exactly this:
    // if the item is not there yet, focus still has to leave wherever it was —
    // which may be a native webview holding the OS keyboard — or the arrow
    // keys land nowhere.
    (el ?? dialogRef)?.focus();
  }

  /**
   * Take a choice.
   *
   * `performLinkAction`, not `routeLink`: the decision has just been made by a
   * person, and re-running the resolver would consult a preference that is not
   * what they pressed.
   *
   * The preference is written BEFORE the action, and the dialog is dismissed
   * before either. `browse` spawns a panel that steals focus, and a dismiss
   * that runs after it would hand focus back to the card the user just left —
   * yanking it out of the thing they asked for.
   */
  function choose(action: LinkAction): void {
    const current = link();
    if (!current) return;
    if (remember()) {
      const pref = preferenceForChoice(action);
      if (pref) setLinkPreference(pref);
    }
    // No focus return: the user is going somewhere, and the place they are
    // going is about to want the focus.
    const intent = { ...current, returnFocus: null };
    dismissLink();
    setRemember(false);
    performLinkAction(action, intent);
  }

  function cancel(): void {
    setRemember(false);
    dismissLink();
  }

  /**
   * Escape, at the document, for as long as the chooser is up.
   *
   * ## Found by running it, not by reading it
   *
   * The handler below is on the dialog element, which means it only fires while
   * focus is INSIDE the dialog — and focus is exactly the thing that is not
   * guaranteed here. A native browser webview holds the OS focus in a surface
   * that is not part of this document; when one of those is on screen,
   * `document.activeElement` is `body` and a keydown there never reaches the
   * dialog. The result was a modal that could not be dismissed by keyboard,
   * and it did not stop at being annoying: while a chooser is open every
   * browser panel hides its webview, and a *new* browser panel created in that
   * state never mounts its webview at all. So one stuck dialog turned the
   * second branch of this whole feature into a blank panel.
   *
   * A document listener is the fix, and the capture phase so nothing between
   * here and `window` can eat it first. Both paths are kept rather than one:
   * this one works regardless of focus, the dialog-scoped one is what makes
   * Escape behave when the dialog genuinely has the keyboard and is also where
   * the arrow keys live.
   */
  createEffect(() => {
    if (!pendingLink()) return;
    const onDocKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      cancel();
    };
    document.addEventListener('keydown', onDocKey, true);
    onCleanup(() => document.removeEventListener('keydown', onDocKey, true));
  });

  function onKeyDown(e: KeyboardEvent): void {
    switch (e.key) {
      case 'ArrowRight':
      case 'ArrowDown':
        e.preventDefault();
        focusItem(focusIndex() + 1);
        break;
      case 'ArrowLeft':
      case 'ArrowUp':
        e.preventDefault();
        focusItem(focusIndex() - 1);
        break;
      case 'Home':
        e.preventDefault();
        focusItem(0);
        break;
      case 'End':
        e.preventDefault();
        focusItem(stops() - 1);
        break;
      case 'Escape':
        e.preventDefault();
        cancel();
        break;
      case 'Tab':
        // Trapped, unlike a menu: there is no sensible "next" behind a modal,
        // and letting Tab escape leaves an invisible dialog holding the
        // keyboard.
        e.preventDefault();
        focusItem(focusIndex() + (e.shiftKey ? -1 : 1));
        break;
      default:
        break;
    }
  }

  return (
    <Show when={link()}>
      {(current) => (
        <Portal>
          {/* Backdrop. Clicking it cancels — the same gesture as Escape, and
              the one every dialog in this app already honours. */}
          <div
            onClick={cancel}
            style={{
              position: 'fixed',
              inset: '0',
              background: 'rgba(0,0,0,0.6)',
              'backdrop-filter': 'blur(8px)',
              'z-index': '10000',
              animation: 'fadeIn 0.18s ease',
            }}
          />

          <div
            ref={(el) => {
              dialogRef = el;
              // One frame, so the Portal has painted. The FIRST card takes
              // focus, not the cancel path: the read is Astral's own answer and
              // the one that keeps the page inside the app, so it is both the
              // safest default and the one worth teaching.
              requestAnimationFrame(() => focusItem(0));
            }}
            role="dialog"
            aria-modal="true"
            aria-label={t('link.choose.title')}
            // Focusable, never tabbable: the fallback target in `focusItem`.
            tabIndex={-1}
            onKeyDown={onKeyDown}
            class="animate-dialog-in"
            style={{
              position: 'fixed',
              top: '50%',
              left: '50%',
              transform: 'translate(-50%, -50%)',
              width: 'min(560px, 92vw)',
              'max-height': '86vh',
              'border-radius': '16px',
              background: 'var(--bg)',
              border: '1px solid var(--border-subtle)',
              'box-shadow': '0 24px 80px rgba(0,0,0,0.5), 0 0 0 1px rgba(255,122,61,0.08)',
              'z-index': '10001',
              overflow: 'auto',
              display: 'flex',
              'flex-direction': 'column',
            }}
          >
            {/* ── What is being opened ───────────────────────────────── */}
            <div
              style={{
                padding: '18px 20px 14px',
                'border-bottom': '1px solid var(--border-subtle)',
                display: 'flex',
                'align-items': 'flex-start',
                gap: '10px',
              }}
            >
              <Show when={current().favicon}>
                <img
                  src={current().favicon}
                  alt=""
                  style={{ width: '18px', height: '18px', 'border-radius': '4px', 'margin-top': '2px', 'flex-shrink': '0' }}
                />
              </Show>
              <div style={{ flex: '1', 'min-width': '0' }}>
                <div
                  style={{
                    'font-size': 'var(--font-small)',
                    'font-weight': 'var(--font-weight-bold)',
                    color: 'var(--text-primary)',
                    'line-height': '1.35',
                    display: '-webkit-box',
                    '-webkit-line-clamp': '2',
                    '-webkit-box-orient': 'vertical',
                    overflow: 'hidden',
                  }}
                >
                  {current().title || current().domain || current().url}
                </div>
                {/* The URL, in full enough to recognise. A dialog that asks
                    "where should this go" without showing where it points is a
                    dialog asking about nothing. */}
                <div
                  style={{
                    'font-size': 'var(--font-caption)',
                    color: 'var(--text-ghost)',
                    'margin-top': '3px',
                    overflow: 'hidden',
                    'text-overflow': 'ellipsis',
                    'white-space': 'nowrap',
                  }}
                  title={current().url}
                >
                  {current().url}
                </div>
              </div>
            </div>

            {/* ── The two answers ────────────────────────────────────── */}
            <div style={{ padding: '14px 16px 6px', display: 'flex', gap: '10px', 'flex-wrap': 'wrap' }}>
              <For each={cards()}>
                {(card, i) => (
                  <button
                    data-index={i()}
                    tabIndex={i() === focusIndex() ? 0 : -1}
                    onFocus={() => setFocusIndex(i())}
                    onClick={() => choose(card.action)}
                    title={card.desc}
                    style={{
                      flex: '1 1 210px',
                      'min-width': '200px',
                      display: 'flex',
                      'flex-direction': 'column',
                      gap: '7px',
                      padding: '14px',
                      'border-radius': '12px',
                      border: '1px solid var(--border-subtle)',
                      background: 'var(--surface-1)',
                      color: 'var(--text-primary)',
                      cursor: 'pointer',
                      'text-align': 'left',
                      font: 'inherit',
                      transition: 'border-color 150ms ease, background 150ms ease, transform 150ms ease',
                    }}
                    onMouseEnter={(e) => {
                      e.currentTarget.style.borderColor = card.accent;
                      e.currentTarget.style.transform = 'translateY(-1px)';
                    }}
                    onMouseLeave={(e) => {
                      e.currentTarget.style.borderColor = 'var(--border-subtle)';
                      e.currentTarget.style.transform = 'translateY(0)';
                    }}
                  >
                    <div
                      style={{
                        width: '30px',
                        height: '30px',
                        'border-radius': '9px',
                        background: `color-mix(in srgb, ${card.accent} 14%, transparent)`,
                        display: 'flex',
                        'align-items': 'center',
                        'justify-content': 'center',
                      }}
                    >
                      <svg
                        width="15"
                        height="15"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke={card.accent}
                        stroke-width="1.6"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        aria-hidden="true"
                      >
                        {card.icon()}
                      </svg>
                    </div>
                    <div
                      style={{
                        'font-size': 'var(--font-small)',
                        'font-weight': 'var(--font-weight-bold)',
                      }}
                    >
                      {card.title}
                    </div>
                    <div
                      style={{
                        'font-size': 'var(--font-caption)',
                        color: 'var(--text-muted)',
                        'line-height': '1.5',
                      }}
                    >
                      {card.desc}
                    </div>
                  </button>
                )}
              </For>
            </div>

            {/* ── Remember it ────────────────────────────────────────── */}
            <div style={{ padding: '6px 18px 2px' }}>
              <button
                role="checkbox"
                aria-checked={remember()}
                data-index={cards().length}
                tabIndex={cards().length === focusIndex() ? 0 : -1}
                onFocus={() => setFocusIndex(cards().length)}
                onClick={() => setRemember((v) => !v)}
                style={{
                  display: 'flex',
                  'align-items': 'center',
                  gap: '9px',
                  width: '100%',
                  padding: '7px 0',
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--text-secondary)',
                  cursor: 'pointer',
                  font: 'inherit',
                  'text-align': 'left',
                }}
              >
                <span
                  aria-hidden="true"
                  style={{
                    width: '15px',
                    height: '15px',
                    'flex-shrink': '0',
                    'border-radius': '4px',
                    border: `1.5px solid ${remember() ? 'var(--accent)' : 'var(--border-default)'}`,
                    background: remember() ? 'var(--accent)' : 'transparent',
                    display: 'flex',
                    'align-items': 'center',
                    'justify-content': 'center',
                  }}
                >
                  <Show when={remember()}>
                    <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3.5" stroke-linecap="round">
                      <path d="M20 6 9 17l-5-5" />
                    </svg>
                  </Show>
                </span>
                <span style={{ 'font-size': 'var(--font-caption)' }}>
                  {t('link.choose.remember')}
                  {/* The way back, said where the commitment is made rather than
                      in a release note. Without this sentence the tick-box is a
                      one-way door. */}
                  <span style={{ display: 'block', color: 'var(--text-ghost)', 'margin-top': '2px' }}>
                    {t('link.choose.remember_hint')}
                  </span>
                </span>
              </button>
            </div>

            {/* ── The escape ─────────────────────────────────────────── */}
            <div
              style={{
                padding: '8px 18px 16px',
                'border-top': '1px solid var(--border-subtle)',
                'margin-top': '6px',
              }}
            >
              <button
                data-index={cards().length + 1}
                tabIndex={cards().length + 1 === focusIndex() ? 0 : -1}
                onFocus={() => setFocusIndex(cards().length + 1)}
                onClick={() => choose('external')}
                title={t('link.choose.external_tip', { key: altKeyLabel() })}
                style={{
                  display: 'flex',
                  'align-items': 'center',
                  gap: '7px',
                  padding: '7px 0 0',
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--text-muted)',
                  cursor: 'pointer',
                  font: 'inherit',
                  'font-size': 'var(--font-caption)',
                }}
                onMouseEnter={(e) => { e.currentTarget.style.color = 'var(--text-primary)'; }}
                onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--text-muted)'; }}
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                  <polyline points="15 3 21 3 21 9" />
                  <line x1="10" y1="14" x2="21" y2="3" />
                </svg>
                <span>
                  {t('link.choose.external')}
                  <span style={{ color: 'var(--text-ghost)', 'margin-left': '6px' }}>
                    {t('link.choose.external_hint', { key: altKeyLabel() })}
                  </span>
                </span>
              </button>
            </div>
          </div>
        </Portal>
      )}
    </Show>
  );
};

export default LinkOpenDialog;
