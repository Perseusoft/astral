import { type Component, type JSX, Show } from 'solid-js';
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
import { altKeyLabel, isTauri } from '../../lib/platform';
import { t } from '../../i18n';
import { Button, Segmented, Switch } from '@astral/astral-ui';
import UpdateRow from './UpdateRow';
import DefaultBrowserRow from './DefaultBrowserRow';
import SearchEngineRow from './SearchEngineRow';
import HistoryCard from './HistoryCard';
import AdblockCard from './AdblockCard';
import ErrorReportsCard from './ErrorReportsCard';
import { SettingsCallout, SettingsGroup, SettingsPage, SettingsRow } from './SettingsLayout';
import { chatEnabled, setChatEnabled } from '../../store/chat-enabled';
import { STARTUP_MODES, setStartupMode, startupMode } from '../../store/startup';
import { openBookmarksImportDialog } from '../../store/bookmarks';

interface SegmentedRowProps<T extends string> {
  title: string;
  hint: string;
  options: readonly T[];
  value: () => T;
  onSelect: (value: T) => void;
  /** i18n key prefix: `${prefix}.${option}` labels, `${prefix}.${option}_tip` tooltips. */
  keyPrefix: string;
  /** Longer copy behind "More information", when the hint is only a summary. */
  details?: string;
  /** Put the control under the text (more than three options, or a wide one). */
  stacked?: boolean;
  /** Something that belongs with the control, shown under it. */
  extra?: JSX.Element;
}

/**
 * One preference, a few named choices.
 *
 * Every option carries its own tooltip because "Colours" and "Ask" are shorter
 * than what they mean, and a setting the user cannot predict the effect of is a
 * setting they will not touch.
 */
function SegmentedRow<T extends string>(props: SegmentedRowProps<T>) {
  return (
    <SettingsRow label={props.title} description={props.hint} details={props.details} stacked={props.stacked}>
      <Show when={props.stacked} fallback={<SegmentedControl {...props} />}>
        <div style={{ display: 'flex', 'flex-direction': 'column', gap: 'var(--space-3)', width: '100%' }}>
          <div><SegmentedControl {...props} /></div>
          {props.extra}
        </div>
      </Show>
    </SettingsRow>
  );
}

function SegmentedControl<T extends string>(props: SegmentedRowProps<T>) {
  return (
    <Segmented
      aria-label={props.title}
      style={{ width: 'fit-content' }}
      value={props.value()}
      onChange={props.onSelect}
      options={props.options.map((option) => ({
        value: option,
        label: t(`${props.keyPrefix}.${option}`),
        tip: t(`${props.keyPrefix}.${option}_tip`),
      }))}
    />
  );
}

const GeneralSettings: Component = () => {
  return (
    <SettingsPage title={t('settings.general.title')} subtitle={t('settings.general.subtitle')}>
      <SettingsGroup label={t('settings.group.language_appearance')}>
        {/* Language: the single source of truth for UI copy, speech recognition and TTS. */}
        <SettingsRow label={t('settings.language.title')} description={t('settings.language.desc')}>
          <Segmented
            aria-label={t('settings.language.title')}
            value={language()}
            onChange={setLanguage}
            options={LANGUAGES.map((lang) => ({ value: lang.code, label: lang.label, tip: lang.hint }))}
          />
        </SettingsRow>

        {/* Text size of UADP content. The preview is scoped with the same
            variables the renderer applies inside a themed region; the app's own
            chrome, this row included, does not change. */}
        <SegmentedRow
          stacked
          title={t('settings.text_size')}
          hint={t('settings.text_size.hint')}
          options={TEXT_SIZES}
          value={textSize}
          onSelect={setTextSize}
          keyPrefix="settings.text_size"
          extra={
            <div
              data-testid="text-size-preview"
              style={{
                ...textSizeVars(textSize()),
                background: 'var(--surface-2)',
                'border-radius': 'var(--radius-md)',
                padding: '10px 12px',
              }}
            >
              <div style={{ 'font-size': 'var(--font-h2)', 'font-weight': 'var(--font-weight-bold)', color: 'var(--text-primary)' }}>
                {t('settings.text_size.preview_title')}
              </div>
              <div style={{ 'font-size': 'var(--font-body)', color: 'var(--text-secondary)', 'line-height': '1.5' }}>
                {t('settings.text_size.preview_body')}
              </div>
            </div>
          }
        />

        {/* Service appearance (§17) — how much of a service's declared identity
            becomes paint. Taste, not safety: the contrast, motion and font floors
            apply at every level, and attribution is never optional. */}
        <SegmentedRow
          title={t('settings.service_theme')}
          hint={t('settings.service_theme.summary')}
          details={t('settings.service_theme.hint')}
          options={SERVICE_THEME_LEVELS}
          value={serviceTheme}
          onSelect={setServiceTheme}
          keyPrefix="settings.service_theme"
        />

        {/* Reduce motion. The switch reflects the user's own setting, but the row
            shows the effective answer and says why when the system overrules it:
            the two compose upward only. */}
        <SettingsRow
          labelId="reduce-motion-label"
          label={t('settings.reduce_motion')}
          description={t('settings.reduce_motion.summary')}
          details={t('settings.reduce_motion.hint')}
        >
          <Switch
            checked={reduceMotionPref()}
            onChange={setReduceMotion}
            disabled={osReducedMotion()}
            title={t(reduceMotionPref() ? 'settings.reduce_motion.off_hint' : 'settings.reduce_motion.on_hint')}
            aria-labelledby="reduce-motion-label"
          />
        </SettingsRow>
        <Show when={osReducedMotion()}>
          <SettingsCallout variant="info">{t('settings.reduce_motion.os_note')}</SettingsCallout>
        </Show>
      </SettingsGroup>

      <SettingsGroup label={t('settings.group.navigation')}>
        {/* What launching does with the last session's tabs and panels (#209). */}
        <SegmentedRow
          title={t('settings.startup')}
          hint={t('settings.startup.hint')}
          options={STARTUP_MODES}
          value={startupMode}
          onSelect={setStartupMode}
          keyPrefix="settings.startup"
        />

        {/* Web search engine and optional suggestions (#120). */}
        <SearchEngineRow />

        {/* Where links go. The same three values the chooser's "remember this"
            writes, in the one place a user who ticked it can take it back — a
            remembered preference with no visible home is a setting the app made
            on their behalf and then hid. `external` is deliberately absent: see
            `lib/link-open.ts#LinkPreference`. Astral is the browser; "always use
            a different one" is not a preference it offers. */}
        <SegmentedRow
          stacked
          title={t('settings.link_open')}
          hint={t('settings.link_open.hint')}
          details={t('settings.link_open.note', { key: altKeyLabel() })}
          options={LINK_PREFERENCES}
          value={linkPreference}
          onSelect={setLinkPreference}
          keyPrefix="settings.link_open"
        />

        {/* Default browser (#83): shown inside the desktop app only. */}
        <DefaultBrowserRow />

        {/* Bookmarks (#35): the same Import / export dialog as the sidebar's. */}
        <SettingsRow
          data-settings-bookmarks
          label={t('settings.bookmarks.title')}
          description={t('settings.bookmarks.summary')}
        >
          <Button variant="secondary" size="sm" data-settings-bookmarks-open onClick={() => openBookmarksImportDialog()}>
            {t('bookmarks.action.import_export')}
          </Button>
        </SettingsRow>
      </SettingsGroup>

      {/* Local history for the address-bar suggestions (#132). Desktop only. */}
      <Show when={isTauri()}>
        <HistoryCard />
        <AdblockCard />
      </Show>

      <SettingsGroup label={t('settings.group.content_ai')}>
        {/* Translate content (§19.8) — what Astral does when a service has no
            content in the user's language. `ask` is the protocol default: sending
            someone's content to a language model is not something to discover
            after the fact. */}
        <SegmentedRow
          title={t('settings.translate_content')}
          hint={t('settings.translate_content.summary')}
          options={TRANSLATE_CONTENT_MODES}
          value={translateContent}
          onSelect={setTranslateContent}
          keyPrefix="settings.translate_content"
        />

        {/* The agentic chat is opt-in (#209). Saving a BYOK key turns it on too. */}
        <SettingsRow
          labelId="agentic-chat-label"
          label={t('settings.agentic_chat.title')}
          description={t('settings.agentic_chat.summary')}
          details={t('settings.agentic_chat.hint')}
        >
          <Switch
            checked={chatEnabled()}
            onChange={setChatEnabled}
            title={t(chatEnabled() ? 'settings.agentic_chat.off_hint' : 'settings.agentic_chat.on_hint')}
            aria-labelledby="agentic-chat-label"
          />
        </SettingsRow>

        <SettingsRow
          labelId="demo-mode-label"
          label={t('settings.demo.title')}
          description={t('settings.demo.summary')}
        >
          <Switch
            checked={demoMode()}
            onChange={setDemoMode}
            title={t(demoMode() ? 'settings.demo.off_hint' : 'settings.demo.on_hint')}
            aria-labelledby="demo-mode-label"
          />
        </SettingsRow>
      </SettingsGroup>

      {/* Error reports (#94): consent, Share logs…, Send a report…. Desktop only,
          so the group is only drawn there. */}
      <Show when={isTauri()}>
        <SettingsGroup label={t('settings.group.privacy')}>
          <ErrorReportsCard />
        </SettingsGroup>
      </Show>

      {/* Version & updates: the dot on the settings button sends people here. */}
      <SettingsGroup label={t('settings.group.about')}>
        <UpdateRow />
      </SettingsGroup>
    </SettingsPage>
  );
};

export default GeneralSettings;
