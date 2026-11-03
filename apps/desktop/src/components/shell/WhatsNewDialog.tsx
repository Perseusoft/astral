/**
 * "What's new in Astral {version}" — release notes after an update, and on
 * demand from Settings. State lives in `store/whats-new.ts`.
 *
 * ## Visible above native webviews
 *
 * Browser and streaming panels are native webviews that paint above the DOM.
 * The dialog box is `position: fixed` with `role="dialog"`, which is exactly
 * what `watchNativeOccluders` (store/native-occlusion.ts, installed by `App`)
 * tracks: every webview the box crosses is parked while it is open and comes
 * back when it closes. Webviews it does not cross keep playing — a release
 * note is not a reason to blank a film on the other side of the canvas.
 *
 * ## Keyboard
 *
 * Focus moves to "Got it" on open and back to where it was on close. Tab and
 * Shift+Tab cycle inside the dialog. Escape closes from anywhere — a document
 * listener in the capture phase, because a native webview can hold the OS focus
 * and then a keydown never reaches the dialog (the same finding as
 * `LinkOpenDialog`). The notes body is a focusable scroll region so it can be
 * read with the arrow keys.
 */

import { type Component, For, Show, createEffect, createSignal, onCleanup } from 'solid-js';
import { Portal } from 'solid-js/web';
import { Button } from '@astral/astral-ui';
import { locale, t } from '../../i18n';
import { formatReleaseDate, sectionHeadingKey, splitInlineCode } from '../../lib/whats-new';
import { closeWhatsNew, setWhatsNewEnabled, whatsNewView } from '../../store/whats-new';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])';

const InlineText: Component<{ text: string }> = (props) => (
  <For each={splitInlineCode(props.text)}>
    {(seg) =>
      seg.code ? (
        <code
          style={{
            'font-family': "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
            'font-size': '0.92em',
            padding: '1px 5px',
            'border-radius': '4px',
            background: 'var(--surface-2)',
            border: '1px solid var(--border-subtle)',
            color: 'var(--text-primary)',
            'word-break': 'break-word',
          }}
        >
          {seg.text}
        </code>
      ) : (
        seg.text
      )
    }
  </For>
);

export interface WhatsNewDialogProps {
  /**
   * True while something must come first — the welcome dialog, the tour.
   * Pending notes wait; notes the user asked for from Settings do not.
   */
  suppressed?: boolean;
}

const WhatsNewDialog: Component<WhatsNewDialogProps> = (props) => {
  const view = () => whatsNewView(!!props.suppressed);
  const [optOut, setOptOut] = createSignal(false);
  let dialogRef: HTMLDivElement | undefined;

  function focusables(): HTMLElement[] {
    return dialogRef ? [...dialogRef.querySelectorAll<HTMLElement>(FOCUSABLE)] : [];
  }

  // Open/close bookkeeping: remember and restore focus, Escape from anywhere.
  createEffect(() => {
    if (!view()) return;
    const returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setOptOut(false);

    const onDocKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      closeWhatsNew();
    };
    document.addEventListener('keydown', onDocKey, true);

    onCleanup(() => {
      document.removeEventListener('keydown', onDocKey, true);
      if (returnTo?.isConnected) returnTo.focus();
    });
  });

  function onKeyDown(e: KeyboardEvent): void {
    if (e.key !== 'Tab') return;
    const items = focusables();
    if (items.length === 0) {
      e.preventDefault();
      dialogRef?.focus();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    const inside = !!active && !!dialogRef?.contains(active);
    if (e.shiftKey && (active === first || !inside)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (active === last || !inside)) {
      e.preventDefault();
      first.focus();
    }
  }

  function toggleOptOut(): void {
    const next = !optOut();
    setOptOut(next);
    void setWhatsNewEnabled(!next);
  }

  return (
    <Show when={view()}>
      {(current) => (
        <Portal>
          <div
            data-whats-new-backdrop
            onClick={() => closeWhatsNew()}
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
              requestAnimationFrame(() => {
                const primary = el.querySelector<HTMLElement>('[data-whats-new-ok]');
                (primary ?? el).focus();
              });
            }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="whats-new-title"
            data-whats-new-dialog={current().mode}
            tabIndex={-1}
            onKeyDown={onKeyDown}
            class="animate-dialog-in"
            style={{
              position: 'fixed',
              top: '50%',
              left: '50%',
              transform: 'translate(-50%, -50%)',
              width: 'min(560px, 92vw)',
              'max-height': '82vh',
              'border-radius': '16px',
              background: 'var(--bg)',
              border: '1px solid var(--border-subtle)',
              'box-shadow': '0 24px 80px rgba(0,0,0,0.5), 0 0 0 1px rgba(255,122,61,0.08)',
              'z-index': '10001',
              display: 'flex',
              'flex-direction': 'column',
              overflow: 'hidden',
              outline: 'none',
            }}
          >
            {/* ── Header ─────────────────────────────────────────────── */}
            <div
              style={{
                padding: '18px 20px 14px',
                'border-bottom': '1px solid var(--border-subtle)',
                display: 'flex',
                'align-items': 'flex-start',
                gap: '12px',
                'flex-shrink': '0',
              }}
            >
              <div
                aria-hidden="true"
                style={{
                  width: '30px',
                  height: '30px',
                  'border-radius': '9px',
                  background: 'var(--accent-bg)',
                  display: 'flex',
                  'align-items': 'center',
                  'justify-content': 'center',
                  'flex-shrink': '0',
                }}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" />
                  <path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" />
                </svg>
              </div>
              <div style={{ flex: '1', 'min-width': '0' }}>
                <h2
                  id="whats-new-title"
                  style={{
                    margin: '0',
                    'font-size': 'var(--font-h2)',
                    'font-weight': 'var(--font-weight-bold)',
                    color: 'var(--text-primary)',
                    'line-height': '1.3',
                  }}
                >
                  {t('whats_new.title', { version: current().data.currentVersion })}
                </h2>
                <Show when={current().mode === 'pending' && current().data.previousVersion}>
                  <div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'margin-top': '3px' }}>
                    {t('whats_new.updated_from', { version: current().data.previousVersion ?? '' })}
                  </div>
                </Show>
              </div>
              <button
                data-whats-new-close
                onClick={() => closeWhatsNew()}
                aria-label={t('whats_new.close')}
                title={t('whats_new.close')}
                style={{
                  width: '28px',
                  height: '28px',
                  'flex-shrink': '0',
                  'border-radius': '8px',
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--text-muted)',
                  cursor: 'pointer',
                  display: 'flex',
                  'align-items': 'center',
                  'justify-content': 'center',
                }}
                onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--surface-2)'; }}
                onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </div>

            {/* ── Notes ──────────────────────────────────────────────── */}
            <div
              data-whats-new-body
              tabIndex={0}
              role="region"
              aria-label={t('whats_new.body_label')}
              style={{
                flex: '1 1 auto',
                'min-height': '0',
                overflow: 'auto',
                padding: '6px 20px 14px',
                outline: 'none',
              }}
            >
              <For each={current().data.entries}>
                {(entry) => (
                  <section data-whats-new-entry={entry.version} style={{ 'padding-top': '12px' }}>
                    <div style={{ display: 'flex', 'align-items': 'baseline', gap: '10px', 'flex-wrap': 'wrap' }}>
                      <h3
                        style={{
                          margin: '0',
                          'font-size': 'var(--font-body)',
                          'font-weight': 'var(--font-weight-bold)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        {t('whats_new.version', { version: entry.version })}
                      </h3>
                      <Show when={formatReleaseDate(entry.date, locale())}>
                        {(date) => (
                          <span style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)' }}>{date()}</span>
                        )}
                      </Show>
                    </div>
                    <For each={entry.sections}>
                      {(section) => (
                        <div style={{ 'margin-top': '10px' }}>
                          <h4
                            data-whats-new-section
                            style={{
                              margin: '0 0 4px',
                              'font-size': 'var(--font-caption)',
                              'font-weight': 'var(--font-weight-bold)',
                              color: 'var(--accent-text)',
                              'text-transform': 'uppercase',
                              'letter-spacing': '0.06em',
                            }}
                          >
                            {(() => {
                              const key = sectionHeadingKey(section.title);
                              return key ? t(key) : section.title;
                            })()}
                          </h4>
                          <ul
                            style={{
                              margin: '0',
                              'padding-left': '18px',
                              // The global reset strips list markers; bullets
                              // are the point of a changelog.
                              'list-style': 'disc outside',
                              color: 'var(--text-secondary)',
                              'font-size': 'var(--font-small)',
                              'line-height': '1.6',
                            }}
                          >
                            <For each={section.items}>
                              {(item) => (
                                <li style={{ 'margin-top': '2px' }}>
                                  <InlineText text={item} />
                                </li>
                              )}
                            </For>
                          </ul>
                        </div>
                      )}
                    </For>
                  </section>
                )}
              </For>
            </div>

            {/* ── Footer ─────────────────────────────────────────────── */}
            <div
              style={{
                padding: '12px 20px 16px',
                'border-top': '1px solid var(--border-subtle)',
                display: 'flex',
                'align-items': 'center',
                gap: '12px',
                'flex-shrink': '0',
              }}
            >
              <div style={{ flex: '1', 'min-width': '0' }}>
                <Show when={current().mode === 'pending'}>
                  <button
                    role="checkbox"
                    aria-checked={optOut()}
                    data-whats-new-optout
                    onClick={toggleOptOut}
                    style={{
                      display: 'flex',
                      'align-items': 'center',
                      gap: '9px',
                      padding: '6px 0',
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
                        border: `1.5px solid ${optOut() ? 'var(--accent)' : 'var(--border-default)'}`,
                        background: optOut() ? 'var(--accent)' : 'transparent',
                        display: 'flex',
                        'align-items': 'center',
                        'justify-content': 'center',
                      }}
                    >
                      <Show when={optOut()}>
                        <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="#0a0a14" stroke-width="3.5" stroke-linecap="round">
                          <path d="M20 6 9 17l-5-5" />
                        </svg>
                      </Show>
                    </span>
                    <span style={{ 'font-size': 'var(--font-caption)' }}>{t('whats_new.opt_out')}</span>
                  </button>
                </Show>
              </div>
              <Button data-whats-new-ok variant="primary" onClick={() => closeWhatsNew()}>
                {t('whats_new.ok')}
              </Button>
            </div>
          </div>
        </Portal>
      )}
    </Show>
  );
};

export default WhatsNewDialog;
