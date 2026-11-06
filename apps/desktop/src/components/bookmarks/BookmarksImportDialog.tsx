/**
 * Bookmarks → Import / export (#35). Opened from the BOOKMARKS section's "⋯"
 * and from its empty state; state in `store/bookmarks.ts`.
 *
 * - **From a browser**: `bookmarks_import_sources` lists the browsers and
 *   profiles Rust found, by label (never a path), with a count and an Import
 *   button. A source macOS refuses (`needs_full_disk_access` — Safari always,
 *   other browsers' data folders on recent macOS) says why and offers the two
 *   ways out: grant Full Disk Access in System Settings (opened directly), or
 *   export an HTML file from that browser and import the file.
 * - **From an HTML file**: the open dialog, filtered to .html/.htm, with a
 *   short how-to per browser.
 * - **Export**: the save dialog, then `bookmarks_export_html`.
 *
 * Each import ends in a one-line report: added, duplicates skipped,
 * unsupported skipped.
 *
 * A `position: fixed` `role="dialog"` in a Portal: the occlusion watcher parks
 * the webviews under it. Escape closes from anywhere (capture phase — a native
 * webview can hold the OS focus); Tab cycles inside; focus returns on close.
 */

import { type Component, For, Match, Show, Switch, createEffect, createSignal, onCleanup } from 'solid-js';
import { Portal } from 'solid-js/web';
import { Button } from '@astral/astral-ui';

import { t } from '../../i18n';
import {
  bookmarksImportSources,
  openFullDiskAccessSettings,
  pickBookmarksHtmlToExport,
  pickBookmarksHtmlToImport,
  type ImportReport,
  type ImportSource,
} from '../../lib/commands';
import { bookmarkErrorKey, exportFileName, parseBookmarkError, sortImportSources, type BookmarkError } from '../../lib/bookmarks';
import { isMac } from '../../lib/platform';
import {
  closeBookmarksImportDialog,
  exportBookmarksHtml,
  importBookmarksFromHtml,
  importBookmarksFromSource,
  importDialogOpen,
} from '../../store/bookmarks';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

type Status =
  | { kind: 'report'; report: ImportReport; label: string }
  | { kind: 'exported'; count: number }
  | { kind: 'error'; error: BookmarkError; label?: string };

/** The one-line summary of an import. */
export function importReportText(report: ImportReport, label: string): string {
  const parts: string[] = [];
  parts.push(
    report.added > 0
      ? t('bookmarks.report.added', { n: String(report.added), source: label })
      : t('bookmarks.report.nothing_new', { source: label }),
  );
  if (report.skippedDuplicates > 0) parts.push(t('bookmarks.report.duplicates', { n: String(report.skippedDuplicates) }));
  if (report.skippedUnsupported > 0) parts.push(t('bookmarks.report.unsupported', { n: String(report.skippedUnsupported) }));
  return parts.join(' ');
}

const BookmarksImportDialog: Component = () => {
  const [sources, setSources] = createSignal<ImportSource[] | null>(null);
  const [sourcesError, setSourcesError] = createSignal<BookmarkError | null>(null);
  const [busy, setBusy] = createSignal<string | null>(null);
  const [status, setStatus] = createSignal<Status | null>(null);
  const [fdaFailed, setFdaFailed] = createSignal(false);
  let dialogRef: HTMLDivElement | undefined;

  async function loadSources() {
    setSourcesError(null);
    try {
      const list = await bookmarksImportSources();
      setSources(sortImportSources(Array.isArray(list) ? list : []));
    } catch (error) {
      setSources([]);
      setSourcesError(parseBookmarkError(error));
    }
  }

  createEffect(() => {
    if (!importDialogOpen()) return;
    setSources(null);
    setStatus(null);
    setBusy(null);
    setFdaFailed(false);
    void loadSources();

    const returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const onDocKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      closeBookmarksImportDialog();
    };
    document.addEventListener('keydown', onDocKey, true);
    onCleanup(() => {
      document.removeEventListener('keydown', onDocKey, true);
      if (returnTo?.isConnected) returnTo.focus();
    });
  });

  function onKeyDown(e: KeyboardEvent) {
    if (e.key !== 'Tab' || !dialogRef) return;
    const items = [...dialogRef.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (items.length === 0) return;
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
  }

  async function importSource(source: ImportSource) {
    if (busy()) return;
    setBusy(source.id);
    setStatus(null);
    try {
      const report = await importBookmarksFromSource(source.id);
      setStatus({ kind: 'report', report, label: source.label });
    } catch (error) {
      setStatus({ kind: 'error', error: error as BookmarkError, label: source.label });
      // The OS may have changed its mind (or the profile vanished): re-list.
      void loadSources();
    } finally {
      setBusy(null);
    }
  }

  async function importHtml() {
    if (busy()) return;
    let path: string | null = null;
    try {
      path = await pickBookmarksHtmlToImport(t('bookmarks.import.html_pick_title'));
    } catch (error) {
      setStatus({ kind: 'error', error: parseBookmarkError(error) });
      return;
    }
    if (!path) return;
    setBusy('html');
    setStatus(null);
    const name = path.split(/[\\/]/).pop() ?? path;
    try {
      const report = await importBookmarksFromHtml(path);
      setStatus({ kind: 'report', report, label: name });
    } catch (error) {
      setStatus({ kind: 'error', error: error as BookmarkError, label: name });
    } finally {
      setBusy(null);
    }
  }

  async function exportHtml() {
    if (busy()) return;
    let path: string | null = null;
    try {
      path = await pickBookmarksHtmlToExport(t('bookmarks.export.pick_title'), exportFileName());
    } catch (error) {
      setStatus({ kind: 'error', error: parseBookmarkError(error) });
      return;
    }
    if (!path) return;
    setBusy('export');
    setStatus(null);
    try {
      const count = await exportBookmarksHtml(path);
      setStatus({ kind: 'exported', count });
    } catch (error) {
      setStatus({ kind: 'error', error: error as BookmarkError });
    } finally {
      setBusy(null);
    }
  }

  async function openFda() {
    setFdaFailed(false);
    try {
      await openFullDiskAccessSettings();
    } catch {
      setFdaFailed(true);
    }
  }

  const needsFda = () =>
    (sources() ?? []).some((s) => s.reason === 'needs_full_disk_access') ||
    (status()?.kind === 'error' && (status() as { error: BookmarkError }).error.code === 'needs_full_disk_access');

  const sectionTitle = (text: string) => (
    <h3 style={{ margin: '0 0 8px', 'font-size': '11px', 'font-weight': '700', 'letter-spacing': '0.06em', 'text-transform': 'uppercase', color: 'var(--text-muted)' }}>
      {text}
    </h3>
  );

  const note = { 'font-size': '11.5px', color: 'var(--text-secondary)', 'line-height': '1.5', margin: '0' } as const;

  return (
    <Show when={importDialogOpen()}>
      <Portal>
        <div
          data-bookmarks-dialog-backdrop
          onClick={() => closeBookmarksImportDialog()}
          style={{ position: 'fixed', inset: '0', background: 'rgba(0,0,0,0.6)', 'backdrop-filter': 'blur(8px)', 'z-index': '10000' }}
        />
        <div
          ref={(el) => {
            dialogRef = el;
            requestAnimationFrame(() => el.querySelector<HTMLElement>('[data-bookmarks-dialog-close]')?.focus());
          }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="bookmarks-dialog-title"
          data-bookmarks-dialog
          tabIndex={-1}
          onKeyDown={onKeyDown}
          class="animate-dialog-in"
          style={{
            position: 'fixed',
            top: '50%',
            left: '50%',
            transform: 'translate(-50%, -50%)',
            width: 'min(560px, 92vw)',
            'max-height': '84vh',
            'overflow-y': 'auto',
            'border-radius': '16px',
            background: 'var(--bg)',
            border: '1px solid var(--border-subtle)',
            'box-shadow': '0 24px 80px rgba(0,0,0,0.5)',
            'z-index': '10001',
            outline: 'none',
            'box-sizing': 'border-box',
          }}
        >
          <div style={{ padding: '16px 20px 12px', 'border-bottom': '1px solid var(--border-subtle)', display: 'flex', 'align-items': 'center', gap: '12px' }}>
            <h2 id="bookmarks-dialog-title" style={{ margin: '0', flex: '1', 'font-size': 'var(--font-h2)', 'font-weight': 'var(--font-weight-bold)', color: 'var(--text-primary)' }}>
              {t('bookmarks.dialog.title')}
            </h2>
            <button
              type="button"
              data-bookmarks-dialog-close
              aria-label={t('common.close')}
              title={t('common.close')}
              onClick={() => closeBookmarksImportDialog()}
              style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', display: 'flex', padding: '4px' }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </div>

          <div style={{ padding: '14px 20px 18px', display: 'flex', 'flex-direction': 'column', gap: '18px' }}>
            <p style={note}>{t('bookmarks.dialog.local_note')}</p>

            <Show when={status()}>
              {(s) => (
                <div
                  role="status"
                  data-bookmarks-status={s().kind}
                  style={{
                    padding: '8px 10px',
                    'border-radius': '8px',
                    'font-size': '12px',
                    'line-height': '1.45',
                    border: `1px solid ${s().kind === 'error' ? 'rgba(239,68,68,0.35)' : 'rgba(16,185,129,0.35)'}`,
                    background: s().kind === 'error' ? 'rgba(239,68,68,0.08)' : 'rgba(16,185,129,0.08)',
                    color: s().kind === 'error' ? '#ef4444' : 'var(--text-primary)',
                  }}
                >
                  <Switch>
                    <Match when={s().kind === 'report' && (s() as Extract<Status, { kind: 'report' }>)}>
                      {(r) => importReportText(r().report, r().label)}
                    </Match>
                    <Match when={s().kind === 'exported' && (s() as Extract<Status, { kind: 'exported' }>)}>
                      {(r) => t('bookmarks.export.done', { n: String(r().count) })}
                    </Match>
                    <Match when={s().kind === 'error' && (s() as Extract<Status, { kind: 'error' }>)}>
                      {(r) => t(bookmarkErrorKey(r().error.code))}
                    </Match>
                  </Switch>
                </div>
              )}
            </Show>

            {/* ── From a browser ─────────────────────────────────────── */}
            <section aria-labelledby="bookmarks-import-browsers">
              <div id="bookmarks-import-browsers">{sectionTitle(t('bookmarks.import.from_browser'))}</div>
              <Switch>
                <Match when={sources() === null}>
                  <p style={note}>{t('bookmarks.import.detecting')}</p>
                </Match>
                <Match when={sourcesError()}>
                  {(err) => <p style={{ ...note, color: '#ef4444' }}>{t(bookmarkErrorKey(err().code))}</p>}
                </Match>
                <Match when={(sources() ?? []).length === 0}>
                  <p style={note} data-bookmarks-no-sources>
                    {t('bookmarks.import.none_found')}
                  </p>
                </Match>
                <Match when={true}>
                  <ul style={{ margin: '0', padding: '0', 'list-style': 'none', display: 'flex', 'flex-direction': 'column', gap: '6px' }}>
                    <For each={sources()}>
                      {(source) => (
                        <li
                          data-bookmarks-source={source.id}
                          data-available={source.available ? 'true' : 'false'}
                          style={{
                            display: 'flex',
                            'align-items': 'center',
                            gap: '10px',
                            padding: '8px 10px',
                            'border-radius': '8px',
                            border: '1px solid var(--border-subtle)',
                            background: 'var(--surface-1)',
                          }}
                        >
                          <div style={{ flex: '1', 'min-width': '0' }}>
                            <div style={{ 'font-size': '12.5px', color: 'var(--text-primary)', 'font-weight': '600' }}>{source.label}</div>
                            <div style={{ 'font-size': '11px', color: 'var(--text-muted)' }}>
                              <Show
                                when={source.available}
                                fallback={t(`bookmarks.import.reason.${source.reason ?? 'unreadable'}`)}
                              >
                                {source.countEstimate === null
                                  ? t('bookmarks.import.count_unknown')
                                  : t('bookmarks.import.count', { n: String(source.countEstimate) })}
                              </Show>
                            </div>
                          </div>
                          <Show when={source.available}>
                            <Button
                              variant="secondary"
                              size="sm"
                              data-bookmarks-import={source.id}
                              disabled={busy() !== null}
                              aria-label={t('bookmarks.import.button_for', { source: source.label })}
                              onClick={() => void importSource(source)}
                            >
                              {busy() === source.id ? t('bookmarks.import.importing') : t('bookmarks.import.button')}
                            </Button>
                          </Show>
                        </li>
                      )}
                    </For>
                  </ul>
                </Match>
              </Switch>

              <Show when={needsFda()}>
                <div
                  data-bookmarks-fda
                  style={{ 'margin-top': '10px', padding: '10px 12px', 'border-radius': '8px', background: 'var(--surface-1)', border: '1px solid var(--border-subtle)' }}
                >
                  <p style={{ ...note, 'margin-bottom': '8px' }}>{t('bookmarks.fda.explain')}</p>
                  <div style={{ display: 'flex', gap: '8px', 'flex-wrap': 'wrap' }}>
                    <Show when={isMac()}>
                      <Button variant="secondary" size="sm" data-bookmarks-open-fda onClick={() => void openFda()}>
                        {t('bookmarks.fda.open_settings')}
                      </Button>
                    </Show>
                    <Button variant="ghost" size="sm" data-bookmarks-recheck onClick={() => void loadSources()}>
                      {t('bookmarks.fda.check_again')}
                    </Button>
                  </div>
                  <Show when={fdaFailed() || !isMac()}>
                    <p style={{ ...note, 'margin-top': '8px', color: 'var(--text-muted)' }}>{t('bookmarks.fda.manual_path')}</p>
                  </Show>
                  <p style={{ ...note, 'margin-top': '8px', color: 'var(--text-muted)' }}>{t('bookmarks.fda.or_html')}</p>
                </div>
              </Show>
            </section>

            {/* ── From an HTML file ──────────────────────────────────── */}
            <section aria-labelledby="bookmarks-import-html">
              <div id="bookmarks-import-html">{sectionTitle(t('bookmarks.import.from_html'))}</div>
              <ul style={{ ...note, 'padding-left': '18px', margin: '0 0 10px', color: 'var(--text-muted)' }}>
                <li>{t('bookmarks.howto.safari')}</li>
                <li>{t('bookmarks.howto.chrome')}</li>
                <li>{t('bookmarks.howto.firefox')}</li>
              </ul>
              <Button variant="secondary" size="sm" data-bookmarks-import-html disabled={busy() !== null} onClick={() => void importHtml()}>
                {busy() === 'html' ? t('bookmarks.import.importing') : t('bookmarks.import.html_button')}
              </Button>
            </section>

            {/* ── Export ─────────────────────────────────────────────── */}
            <section aria-labelledby="bookmarks-export">
              <div id="bookmarks-export">{sectionTitle(t('bookmarks.export.title'))}</div>
              <p style={{ ...note, 'margin-bottom': '10px' }}>{t('bookmarks.export.explain')}</p>
              <Button variant="secondary" size="sm" data-bookmarks-export disabled={busy() !== null} onClick={() => void exportHtml()}>
                {busy() === 'export' ? t('bookmarks.export.exporting') : t('bookmarks.export.button')}
              </Button>
            </section>
          </div>
        </div>
      </Portal>
    </Show>
  );
};

export default BookmarksImportDialog;
