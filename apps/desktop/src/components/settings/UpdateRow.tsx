import { type Component, For, Show, createMemo, onMount } from 'solid-js';
import { t, locale } from '../../i18n';
import { Button, Switch } from '@astral/astral-ui';
import { SettingsCallout, SettingsRow } from './SettingsLayout';
import {
  checkForUpdate,
  formatProgress,
  installUpdate,
  installError,
  updateError,
  updatePhase,
  updateProgress,
  updateStatus,
} from '../../store/updates';
import {
  loadWhatsNewEnabled,
  openReleaseNotes,
  setWhatsNewEnabled,
  whatsNewEnabled,
} from '../../store/whats-new';
import { parseReleaseNotes, sectionHeadingKey } from '../../lib/whats-new';
import InlineText from '../shell/InlineText';

/**
 * "What version am I on, and is there a newer one?" — answered in one group of rows.
 *
 * This is the whole update UI. There is no dialog on launch: Tauri 2 ships no
 * built-in prompt (`plugins.updater.dialog` was a Tauri 1 key and is ignored),
 * and a modal on every launch is how software teaches people to dismiss modals
 * unread. What the background check is allowed to do on its own is put a dot on
 * the settings button; everything else happens here, when the user came looking.
 *
 * The one dialog in this area is about the *past*, not the offer: the release
 * notes shown once after an update has already been installed
 * (`WhatsNewDialog`). Its "see what's new" button and its opt-out live at the
 * bottom of this group.
 *
 * The version line is unconditional. It renders before the first check lands,
 * while the check is in flight, and after a check that failed — because the
 * first half of the question has an answer even when the second half does not.
 */

const BUTTON_STYLE = {
  padding: '7px 14px',
  'border-radius': '8px',
  border: '1px solid var(--border-subtle)',
  background: 'transparent',
  color: 'var(--text-secondary)',
  cursor: 'pointer',
  'font-size': 'var(--font-caption)',
  'font-weight': 'var(--font-weight-bold)',
  'font-family': 'inherit',
  'white-space': 'nowrap',
  transition: 'background 150ms ease, color 150ms ease',
} as const;

const UpdateRow: Component = () => {
  // Opening Settings is the clearest "tell me now" there is. The store's rate
  // limit keeps this from becoming a request every time the sheet is toggled.
  onMount(() => {
    void checkForUpdate();
    // Also tells us whether this backend has release notes at all: while it is
    // unknown (`null`) the "what's new" row is not drawn.
    void loadWhatsNewEnabled();
  });

  const status = updateStatus;
  const busy = () => updatePhase() !== 'idle';
  const offered = () => status()?.available ?? null;

  /** The one sentence under the heading. Exactly one branch is ever true. */
  const line = createMemo(() => {
    if (updatePhase() === 'downloading') {
      const p = updateProgress();
      return t('settings.update.downloading', {
        progress: p ? formatProgress(p.downloaded, p.total) : '',
      });
    }
    if (updatePhase() === 'installing') return t('settings.update.installing');
    if (updatePhase() === 'checking') return t('settings.update.checking');

    const current = status();
    if (!current) return t('settings.update.unknown');
    switch (current.state) {
      case 'available':
        return t('settings.update.available', { version: current.available?.version ?? '' });
      case 'unsupported':
        return t('settings.update.unsupported');
      case 'error':
        return t('settings.update.failed');
      default:
        return t('settings.update.up_to_date');
    }
  });

  /**
   * The release date, in the user's language.
   *
   * Dropped rather than guessed if it is not a date we can read: a wrong date on
   * a release the user is about to install is worse than no date.
   */
  const released = createMemo(() => {
    const raw = offered()?.date;
    if (!raw) return null;
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) return null;
    return t('settings.update.released', {
      date: parsed.toLocaleDateString(locale(), { year: 'numeric', month: 'long', day: 'numeric' }),
    });
  });

  /** The offered version's notes as sections; empty when there are none. */
  const notesSections = createMemo(() => parseReleaseNotes(offered()?.notes));

  const version = () => status()?.current_version ?? '';

  /** The failure's own sentence, in the user's language; the raw text goes under "Details". */
  const failureMessage = () => (installError() ? t('settings.update.install_failed') : t('settings.update.check_failed'));
  const retry = () => (installError() ? void installUpdate() : void checkForUpdate({ force: true }));

  // The state line already says "could not reach the server" for a failed
  // check; when the callout below carries the failure, the row keeps to the version.
  const statusLine = () => (updateError() ? null : line());

  return (
    <>
      <SettingsRow
        label={t('settings.update.title')}
        description={
          <>
            <Show when={version()}>
              <div>{t('settings.update.current', { version: version() })}</div>
            </Show>
            <Show when={statusLine() || released()}>
              <div
                // Announced so a screen reader hears "an update is available"
                // without the user having to re-read the card.
                aria-live="polite"
                style={{ color: offered() ? 'var(--accent-text, var(--accent))' : undefined }}
              >
                {[statusLine(), released()].filter(Boolean).join(' · ')}
              </div>
            </Show>
            {/* The restart and polkit notes stay visible while an update is
                offered: the user must read them before pressing Install. */}
            <Show when={offered() && !busy()}>
              <div data-update-restart-note>{t('settings.update.restart_note')}</div>
              <Show when={status()?.requires_privileges}>
                <div data-update-privileges-note>{t('settings.update.privileges_note')}</div>
              </Show>
            </Show>
          </>
        }
      >
        <Show
          when={offered()}
          fallback={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void checkForUpdate({ force: true })}
              disabled={busy()}
              title={t('settings.update.check_hint')}
              aria-label={t('settings.update.check_hint')}
              style={{ cursor: busy() ? 'wait' : 'pointer' }}
            >
              {t('settings.update.check')}
            </Button>
          }
        >
          {(update) => (
            <button
              onClick={() => void installUpdate()}
              disabled={busy()}
              title={t('settings.update.install_hint', { version: update().version })}
              aria-label={t('settings.update.install_hint', { version: update().version })}
              style={{
                ...BUTTON_STYLE,
                'flex-shrink': '0',
                border: 'none',
                background: 'var(--accent)',
                color: 'var(--on-accent)',
                opacity: busy() ? '0.6' : '1',
                cursor: busy() ? 'wait' : 'pointer',
              }}
            >
              {t('settings.update.install')}
            </button>
          )}
        </Show>
      </SettingsRow>

      {/* Release notes of the offered version. From latest.json `notes`: the
          version's CHANGELOG.md section (`### Added` + `- item` Markdown), or
          on older manifests a single line, the release commit subject. Parsed
          into sections with the same localized headings and inline `code` as
          the What's-new dialog, and capped in height so a long release does
          not push the install button's context off the card. */}
      <Show when={offered() && notesSections().length > 0}>
        <div data-settings-row style={{ padding: '0 16px 12px' }}>
        <div
          data-update-notes
          role="region"
          tabIndex={0}
          aria-label={t('settings.update.notes_label', { version: offered()?.version ?? '' })}
          style={{
            'font-size': 'var(--font-caption)',
            color: 'var(--text-secondary)',
            'line-height': '1.5',
            padding: '8px 10px',
            background: 'var(--surface-2)',
            'border-radius': '8px',
            'max-height': '160px',
            'overflow-y': 'auto',
            'overscroll-behavior': 'contain',
          }}
        >
          <For each={notesSections()}>
            {(section, i) => (
              <div style={{ 'margin-top': i() === 0 ? '0' : '8px' }}>
                <Show when={section.title}>
                  {(title) => (
                    <div
                      data-update-notes-section
                      style={{
                        'font-weight': 'var(--font-weight-bold)',
                        color: 'var(--accent-text)',
                        'text-transform': 'uppercase',
                        'letter-spacing': '0.06em',
                        'margin-bottom': '2px',
                      }}
                    >
                      {(() => {
                        const key = sectionHeadingKey(title());
                        return key ? t(key) : title();
                      })()}
                    </div>
                  )}
                </Show>
                <Show
                  // A legacy one-line note is a sentence, not a list.
                  when={section.title !== null || section.items.length > 1}
                  fallback={<div><InlineText text={section.items[0]} /></div>}
                >
                  <ul style={{ margin: '0', 'padding-left': '16px', 'list-style': 'disc outside' }}>
                    <For each={section.items}>
                      {(item) => (
                        <li style={{ 'margin-top': '1px' }}>
                          <InlineText text={item} />
                        </li>
                      )}
                    </For>
                  </ul>
                </Show>
              </div>
            )}
          </For>
        </div>
        </div>
      </Show>

      {/* Release notes. Only drawn once the backend has answered — an older
          build without the commands shows nothing rather than a dead button. */}
      <Show when={whatsNewEnabled() !== null}>
        <SettingsRow
          data-whats-new-settings
          nested
          labelId="whats-new-toggle-label"
          label={t('settings.update.whats_new_toggle')}
          description={t('settings.update.whats_new_toggle_desc')}
        >
          <Button
            variant="secondary"
            size="sm"
            data-whats-new-open
            onClick={() => void openReleaseNotes()}
            title={t('settings.update.whats_new_hint')}
          >
            {t('settings.update.whats_new')}
          </Button>
          <Switch
            data-whats-new-toggle
            checked={whatsNewEnabled() === true}
            aria-labelledby="whats-new-toggle-label"
            onChange={(next) => void setWhatsNewEnabled(next)}
          />
        </SettingsRow>
      </Show>

      {/* The raw failure, behind "Details" under a translated sentence. The
          sentence tells the user what to do; the raw text tells whoever reads
          the bug report what broke. */}
      <Show when={updateError()}>
        <SettingsCallout variant="danger" onRetry={retry} details={updateError()}>
          {failureMessage()}
        </SettingsCallout>
      </Show>
    </>
  );
};

export default UpdateRow;
