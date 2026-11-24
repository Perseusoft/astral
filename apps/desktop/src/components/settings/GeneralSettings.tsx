import { type Component, For, Show } from 'solid-js';
import { TEXT_SIZES, textSizeVars } from '@astral/uadp-renderer';
import { demoMode, setDemoMode } from '../../store/demoMode';
import { LANGUAGES, language, setLanguage } from '../../store/language';
import {
  TRANSLATE_CONTENT_MODES,
  setTranslateContent,
  translateContent,
} from '../../store/content-language';
import {
  SERVICE_THEME_LEVELS,
  motionReduced,
  osReducedMotion,
  reduceMotionPref,
  serviceTheme,
  setReduceMotion,
  setServiceTheme,
  setTextSize,
  textSize,
} from '../../store/render-prefs';
import { LINK_PREFERENCES } from '../../lib/link-open';
import { linkPreference, setLinkPreference } from '../../store/link-open';
import { altKeyLabel } from '../../lib/platform';
import { t } from '../../i18n';
import { Button } from '@astral/astral-ui';
import UpdateRow from './UpdateRow';
import DefaultBrowserRow from './DefaultBrowserRow';
import SearchEngineRow from './SearchEngineRow';
import ErrorReportsCard from './ErrorReportsCard';
import { openBookmarksImportDialog } from '../../store/bookmarks';

/** The card every row in this pane is built out of. */
const ROW_STYLE = {
  background: 'var(--surface-1)',
  border: '1px solid var(--border-subtle)',
  'border-radius': '12px',
  padding: '14px 16px',
  display: 'flex',
  'align-items': 'center',
  gap: '12px',
} as const;

interface SegmentedRowProps<T extends string> {
  title: string;
  hint: string;
  options: readonly T[];
  value: () => T;
  onSelect: (value: T) => void;
  /** i18n key prefix: `${prefix}.${option}` labels, `${prefix}.${option}_tip` tooltips. */
  keyPrefix: string;
  /** An extra line under the hint, e.g. "your system already asks for this". */
  note?: () => string | null;
}

/**
 * One preference, three named choices.
 *
 * Every option carries its own tooltip because "Colours" and "Ask" are shorter
 * than what they mean, and a setting the user cannot predict the effect of is a
 * setting they will not touch.
 */
function SegmentedRow<T extends string>(props: SegmentedRowProps<T>) {
  return (
    <div style={ROW_STYLE}>
      <div style={{ flex: '1', 'min-width': '0' }}>
        <div style={{ 'font-size': 'var(--font-small)', 'font-weight': 'var(--font-weight-bold)', color: 'var(--text-primary)', 'margin-bottom': '2px' }}>
          {props.title}
        </div>
        <div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'line-height': '1.5' }}>
          {props.hint}
        </div>
        <Show when={props.note?.()}>
          <div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-ghost)', 'line-height': '1.5', 'margin-top': '4px' }}>
            {props.note!()}
          </div>
        </Show>
      </div>

      <div
        role="radiogroup"
        aria-label={props.title}
        style={{
          'flex-shrink': '0',
          display: 'flex',
          gap: '2px',
          padding: '2px',
          'border-radius': '9px',
          background: 'rgba(255,255,255,0.06)',
        }}
      >
        <For each={props.options}>
          {(option) => {
            const active = () => props.value() === option;
            const tip = t(`${props.keyPrefix}.${option}_tip`);
            return (
              <button
                role="radio"
                aria-checked={active()}
                title={tip}
                aria-label={tip}
                onClick={() => props.onSelect(option)}
                style={{
                  padding: '6px 12px',
                  'border-radius': '7px',
                  border: 'none',
                  cursor: 'pointer',
                  'font-size': 'var(--font-caption)',
                  'font-weight': 'var(--font-weight-bold)',
                  'font-family': 'inherit',
                  color: active() ? '#fff' : 'var(--text-secondary)',
                  background: active() ? 'var(--accent)' : 'transparent',
                  transition: 'background 200ms ease, color 200ms ease',
                  'white-space': 'nowrap',
                }}
              >
                {t(`${props.keyPrefix}.${option}`)}
              </button>
            );
          }}
        </For>
      </div>
    </div>
  );
}

const GeneralSettings: Component = () => {
  return (
    <div style={{
      display: 'flex',
      'flex-direction': 'column',
      gap: '14px',
      padding: '20px',
      'max-width': '640px',
      width: '100%',
      margin: '0 auto',
      'box-sizing': 'border-box',
    }}>
      {/* Section heading */}
      <div>
        <div style={{ display: 'flex', 'align-items': 'center', gap: '8px', 'margin-bottom': '4px' }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="3"/>
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
          </svg>
          <span style={{ 'font-size': 'var(--font-h1)', 'font-weight': 'var(--font-weight-bold)', color: 'var(--text-primary)' }}>
            {t('settings.general.title')}
          </span>
        </div>
        <p style={{ 'font-size': 'var(--font-small)', color: 'var(--text-muted)', margin: '0' }}>
          {t('settings.general.subtitle')}
        </p>
      </div>

      {/* Version & updates. First because it is the only row here that answers a
          question rather than offering a choice, and because the dot on the
          settings button sends people straight to it. */}
      <UpdateRow />

      {/* Web search engine and optional suggestions (#120). */}
      <SearchEngineRow />

      {/* Default browser (#83): shown inside the desktop app only. */}
      <DefaultBrowserRow />

      {/* Error reports (#94): consent, Share logs…, Send a report…. Desktop only. */}
      <ErrorReportsCard />

      {/* Language row — segmented picker, same card language as Demo Mode.
          This is the single source of truth: UI copy, speech recognition and TTS. */}
      <div style={{
        background: 'var(--surface-1)',
        border: '1px solid var(--border-subtle)',
        'border-radius': '12px',
        padding: '14px 16px',
        display: 'flex',
        'align-items': 'center',
        gap: '12px',
      }}>
        <div style={{ flex: '1', 'min-width': '0' }}>
          <div style={{ 'font-size': 'var(--font-small)', 'font-weight': 'var(--font-weight-bold)', color: 'var(--text-primary)', 'margin-bottom': '2px' }}>
            {t('settings.language.title')}
          </div>
          <div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'line-height': '1.5' }}>
            {t('settings.language.desc')}
          </div>
        </div>

        {/* Segmented control */}
        <div
          role="radiogroup"
          aria-label={t('settings.language.title')}
          style={{
            'flex-shrink': '0',
            display: 'flex',
            gap: '2px',
            padding: '2px',
            'border-radius': '9px',
            background: 'rgba(255,255,255,0.06)',
          }}
        >
          <For each={LANGUAGES}>
            {(lang) => {
              const active = () => language() === lang.code;
              return (
                <button
                  role="radio"
                  aria-checked={active()}
                  title={lang.hint}
                  onClick={() => setLanguage(lang.code)}
                  style={{
                    padding: '6px 12px',
                    'border-radius': '7px',
                    border: 'none',
                    cursor: 'pointer',
                    'font-size': 'var(--font-caption)',
                    'font-weight': 'var(--font-weight-bold)',
                    'font-family': 'inherit',
                    color: active() ? '#fff' : 'var(--text-secondary)',
                    background: active() ? 'var(--accent)' : 'transparent',
                    transition: 'background 200ms ease, color 200ms ease',
                    'white-space': 'nowrap',
                  }}
                >
                  {lang.label}
                </button>
              );
            }}
          </For>
        </div>
      </div>

      {/* Demo Mode row */}
      <div style={{
        background: 'var(--surface-1)',
        border: demoMode()
          ? '1px solid rgba(0, 201, 219, 0.2)'
          : '1px solid var(--border-subtle)',
        'border-radius': '12px',
        padding: '14px 16px',
        display: 'flex',
        'align-items': 'center',
        gap: '12px',
        transition: 'border-color 200ms ease',
      }}>
        <div style={{ flex: '1', 'min-width': '0' }}>
          <div style={{ 'font-size': 'var(--font-small)', 'font-weight': 'var(--font-weight-bold)', color: 'var(--text-primary)', 'margin-bottom': '2px' }}>
            {t('settings.demo.title')}
          </div>
          <div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'line-height': '1.5' }}>
            {t('settings.demo.desc')}
          </div>
        </div>

        {/* Toggle switch */}
        <button
          role="switch"
          aria-checked={demoMode()}
          title={t(demoMode() ? 'settings.demo.off_hint' : 'settings.demo.on_hint')}
          aria-label={t(demoMode() ? 'settings.demo.off_hint' : 'settings.demo.on_hint')}
          onClick={() => setDemoMode(!demoMode())}
          style={{
            'flex-shrink': '0',
            width: '40px',
            height: '22px',
            'border-radius': '11px',
            border: 'none',
            cursor: 'pointer',
            background: demoMode() ? 'var(--accent)' : 'rgba(255,255,255,0.12)',
            position: 'relative',
            transition: 'background 200ms ease',
            padding: '0',
          }}
        >
          <div style={{
            position: 'absolute',
            top: '3px',
            left: demoMode() ? '21px' : '3px',
            width: '16px',
            height: '16px',
            'border-radius': '50%',
            background: '#fff',
            transition: 'left 200ms ease',
            'box-shadow': '0 1px 3px rgba(0,0,0,0.3)',
          }} />
        </button>
      </div>

      {/* Translate content (§19.8) — what Astral does when a service has no
          content in the user's language. `ask` is the protocol default: sending
          someone's content to a language model is not something to discover
          after the fact. */}
      <SegmentedRow
        title={t('settings.translate_content')}
        hint={t('settings.translate_content.hint')}
        options={TRANSLATE_CONTENT_MODES}
        value={translateContent}
        onSelect={setTranslateContent}
        keyPrefix="settings.translate_content"
      />

      {/* Where links go. The same three values the chooser's "remember this"
          writes, in the one place a user who ticked it can take it back — a
          remembered preference with no visible home is a setting the app made
          on their behalf and then hid. `external` is deliberately absent: see
          `lib/link-open.ts#LinkPreference`. Astral is the browser; "always use
          a different one" is not a preference it offers. */}
      <SegmentedRow
        title={t('settings.link_open')}
        hint={t('settings.link_open.hint')}
        options={LINK_PREFERENCES}
        value={linkPreference}
        onSelect={setLinkPreference}
        keyPrefix="settings.link_open"
        note={() => t('settings.link_open.note', { key: altKeyLabel() })}
      />

      {/* Service appearance (§17) — how much of a service's declared identity
          becomes paint. Taste, not safety: the contrast, motion and font floors
          apply at every level, and attribution is never optional. */}
      <SegmentedRow
        title={t('settings.service_theme')}
        hint={t('settings.service_theme.hint')}
        options={SERVICE_THEME_LEVELS}
        value={serviceTheme}
        onSelect={setServiceTheme}
        keyPrefix="settings.service_theme"
      />

      {/* Text size of UADP content. The preview is scoped with the same
          variables the renderer applies inside a themed region; the app's own
          chrome, this row included, does not change. */}
      <SegmentedRow
        title={t('settings.text_size')}
        hint={t('settings.text_size.hint')}
        options={TEXT_SIZES}
        value={textSize}
        onSelect={setTextSize}
        keyPrefix="settings.text_size"
      />
      <div
        data-testid="text-size-preview"
        style={{ ...ROW_STYLE, ...textSizeVars(textSize()), display: 'block' }}
      >
        <div style={{ 'font-size': 'var(--font-h2)', 'font-weight': 'var(--font-weight-bold)', color: 'var(--text-primary)' }}>
          {t('settings.text_size.preview_title')}
        </div>
        <div style={{ 'font-size': 'var(--font-body)', color: 'var(--text-secondary)', 'line-height': '1.5' }}>
          {t('settings.text_size.preview_body')}
        </div>
      </div>

      {/* Reduce motion. The switch reflects the user's own setting, but the row
          shows the effective answer and says why when the system overrules it:
          the two compose upward only. */}
      <div style={{ ...ROW_STYLE, 'border-color': motionReduced() ? 'rgba(0, 201, 219, 0.2)' : undefined }}>
        <div style={{ flex: '1', 'min-width': '0' }}>
          <div style={{ 'font-size': 'var(--font-small)', 'font-weight': 'var(--font-weight-bold)', color: 'var(--text-primary)', 'margin-bottom': '2px' }}>
            {t('settings.reduce_motion')}
          </div>
          <div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'line-height': '1.5' }}>
            {t('settings.reduce_motion.hint')}
          </div>
          <Show when={osReducedMotion()}>
            <div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-ghost)', 'line-height': '1.5', 'margin-top': '4px' }}>
              {t('settings.reduce_motion.os_note')}
            </div>
          </Show>
        </div>

        <button
          role="switch"
          aria-checked={reduceMotionPref()}
          disabled={osReducedMotion()}
          title={t(reduceMotionPref() ? 'settings.reduce_motion.off_hint' : 'settings.reduce_motion.on_hint')}
          aria-label={t(reduceMotionPref() ? 'settings.reduce_motion.off_hint' : 'settings.reduce_motion.on_hint')}
          onClick={() => setReduceMotion(!reduceMotionPref())}
          style={{
            'flex-shrink': '0',
            width: '40px',
            height: '22px',
            'border-radius': '11px',
            border: 'none',
            cursor: osReducedMotion() ? 'not-allowed' : 'pointer',
            opacity: osReducedMotion() ? '0.6' : '1',
            background: motionReduced() ? 'var(--accent)' : 'rgba(255,255,255,0.12)',
            position: 'relative',
            transition: 'background 200ms ease',
            padding: '0',
          }}
        >
          <div style={{
            position: 'absolute',
            top: '3px',
            left: motionReduced() ? '21px' : '3px',
            width: '16px',
            height: '16px',
            'border-radius': '50%',
            background: '#fff',
            transition: 'left 200ms ease',
            'box-shadow': '0 1px 3px rgba(0,0,0,0.3)',
          }} />
        </button>
      </div>

      {/* Bookmarks (#35): the same Import / export dialog as the sidebar's. */}
      <div data-settings-bookmarks style={ROW_STYLE}>
        <div style={{ flex: '1', 'min-width': '0' }}>
          <div style={{ 'font-size': 'var(--font-small)', 'font-weight': 'var(--font-weight-bold)', color: 'var(--text-primary)', 'margin-bottom': '2px' }}>
            {t('settings.bookmarks.title')}
          </div>
          <div style={{ 'font-size': 'var(--font-caption)', color: 'var(--text-muted)', 'line-height': '1.5' }}>
            {t('settings.bookmarks.desc')}
          </div>
        </div>
        <Button variant="secondary" size="sm" data-settings-bookmarks-open onClick={() => openBookmarksImportDialog()}>
          {t('bookmarks.action.import_export')}
        </Button>
      </div>
    </div>
  );
};

export default GeneralSettings;