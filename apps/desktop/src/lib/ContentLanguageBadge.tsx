import { For, Show, createMemo, createSignal } from 'solid-js';
import { t } from '../i18n';
import { language, resolveLanguage } from '../store/language';
import { shouldNoticeService, translateContent } from '../store/content-language';
import {
  languageName,
  objectLang,
  objectNotice,
  reportNotice,
  translationStatusText,
  translationTargets,
  type ContentLanguageReport,
} from './content-language';

/**
 * The visible half of §19: the mark a user recognises on content that is not in
 * their language, or is not the service's own words.
 *
 * Three rules the protocol fixes and this component implements:
 *
 *   1. **A machine translation is always marked** ("Translated from English"),
 *      with who translated it and a way back to the original. §19.7 puts the
 *      provenance on the object precisely so the mark cannot be lost; putting it
 *      only in chrome would lose it the moment the object is quoted in chat.
 *   2. **Foreign content is marked, never delayed.** The content renders in its
 *      own language immediately; this badge says which language, and offers a
 *      translation instead of blocking on one.
 *   3. **"This service has no Spanish" is said once** per service and session —
 *      the user learns it rather than inferring it from an inconsistency.
 *
 * It lives in client chrome (§17.8: outside the area a service paints) and every
 * control carries a tooltip through the house primitive, which is `title` plus a
 * matching `aria-label`.
 */

export interface ContentLanguageBadgeProps {
  /** The object this badge is about, when it is about one. Its stamp wins. */
  item?: unknown;
  /** The service's negotiation report, for the panel-level case. */
  report?: ContentLanguageReport | null;
  serviceId?: string;
  /**
   * The user asked for a translation, optionally into a language other than
   * the one Astral's UI is in. No argument means "the UI language", which is
   * what the plain Translate button has always meant.
   */
  onTranslate?: (to?: string) => void;
  /**
   * The user asked the PUBLISHER for this in another language, rather than a
   * model. Offered only for languages the service declares it has.
   */
  onAskService?: (tag: string) => void;
  /** `languages.content` from the manifest, when the client knows it. */
  contentLanguages?: readonly string[];
  /** The publisher's name, for the "ask them instead" tooltip. */
  serviceName?: string;
  /** True while the original text is being shown instead of the translation. */
  showingOriginal?: boolean;
  /** Toggle between the translation and the service's own words. */
  onToggleOriginal?: (showOriginal: boolean) => void;
  /** Busy state while a translation is in flight. */
  translating?: boolean;
}

export function ContentLanguageBadge(props: ContentLanguageBadgeProps) {
  // Evaluated once per badge instance: this both reads and consumes the
  // once-per-session flag, so it must not run on every re-render.
  const [firstTimeForService] = createSignal(
    props.serviceId ? shouldNoticeService(props.serviceId) : false,
  );

  const notice = createMemo(() =>
    props.item !== undefined
      ? objectNotice(props.item, props.report)
      : reportNotice(props.report),
  );
  const status = createMemo(() => translationStatusText(props.report));
  const tip = createMemo(() => [notice().tip, status()].filter(Boolean).join(' · '));

  const [pickerOpen, setPickerOpen] = createSignal(false);

  /** What the plain Translate button means: the language Astral is in. */
  const defaultTarget = (): string => resolveLanguage(language());

  /**
   * The language this content is in now — the one target that must never be
   * offered, because `/v1/uadp/translate` refuses to translate a language into
   * itself and an option that always errors is worse than no option.
   */
  const source = (): string | null =>
    props.item !== undefined
      ? objectLang(props.item, props.report)
      : (props.report?.served ?? props.report?.content_language ?? props.report?.body_lang ?? null);

  const targets = createMemo(() =>
    translationTargets({
      served: source(),
      ...(props.contentLanguages ? { contentLanguages: props.contentLanguages } : {}),
    }).filter((target) => {
      // A target with no handler is not a target. `onAskService` is optional,
      // so a host that only wired translation still gets a clean menu instead
      // of chips that do nothing.
      if (target.kind === 'service') return props.onAskService !== undefined;
      if (props.onTranslate === undefined) return false;
      // The plain Translate button already IS "into the language Astral is in".
      // Listing it again is a second way to press the same thing, and the caret
      // then disappears when there is genuinely no choice left to make — which
      // is the correct behaviour, not a missing feature.
      return target.tag !== defaultTarget();
    }),
  );

  const dot = (): string =>
    notice().kind === 'translated' ? 'var(--accent-cyan, #00C9DB)' : 'var(--text-ghost)';

  return (
    <Show when={notice().kind !== 'none'}>
      <div
        style={{
          display: 'inline-flex',
          'align-items': 'center',
          gap: '6px',
          'flex-wrap': 'wrap',
          padding: '2px 8px',
          'border-radius': '999px',
          background: 'var(--surface-2)',
          border: '1px solid var(--border-subtle)',
          'font-size': '10px',
          color: 'var(--text-muted)',
          'line-height': '1.6',
        }}
        title={tip()}
        aria-label={tip()}
        data-content-language={notice().kind}
      >
        <span
          aria-hidden="true"
          style={{
            width: '5px',
            height: '5px',
            'border-radius': '50%',
            background: dot(),
            'flex-shrink': '0',
          }}
        />
        <span>{props.showingOriginal ? t('language.showing_original') : notice().label}</span>

        {/* Back to the service's own wording. A price, a name or a command must
            always be reachable in the words the service actually used. */}
        <Show when={notice().canShowOriginal && props.onToggleOriginal}>
          <button
            type="button"
            onClick={() => props.onToggleOriginal?.(!props.showingOriginal)}
            title={props.showingOriginal ? t('language.show_translation_tip') : t('language.show_original_tip')}
            aria-label={props.showingOriginal ? t('language.show_translation') : t('language.show_original')}
            style={{
              background: 'none',
              border: 'none',
              padding: '0',
              color: 'var(--accent-cyan, #00C9DB)',
              cursor: 'pointer',
              'font-size': '10px',
              'text-decoration': 'underline',
            }}
          >
            {props.showingOriginal ? t('language.show_translation') : t('language.show_original')}
          </button>
        </Show>

        {/* The `ask` branch: the offer, never the silent translation. Hidden
            entirely when the user chose `never`. */}
        <Show when={notice().offerTranslation && props.onTranslate && translateContent() !== 'never'}>
          <button
            type="button"
            disabled={props.translating}
            onClick={() => props.onTranslate?.()}
            title={t('language.translate_tip', { language: languageName(defaultTarget()) })}
            aria-label={t('language.translate')}
            style={{
              background: 'none',
              border: 'none',
              padding: '0',
              color: 'var(--accent-cyan, #00C9DB)',
              cursor: props.translating ? 'progress' : 'pointer',
              'font-size': '10px',
              'text-decoration': 'underline',
            }}
          >
            {props.translating ? t('language.translating') : t('language.translate')}
          </button>

          {/* Into WHICH language. The moment someone wants a different target
              is the moment they are looking at foreign content, so the choice
              lives on the control rather than in a settings screen they would
              have to go and find. */}
          <Show when={targets().length > 0}>
            <button
              type="button"
              onClick={() => setPickerOpen((open) => !open)}
              title={t('language.target_tip')}
              aria-label={t('language.target')}
              aria-expanded={pickerOpen()}
              style={{
                display: 'inline-flex',
                'align-items': 'center',
                'justify-content': 'center',
                'min-width': '20px',
                'min-height': '20px',
                background: 'none',
                border: 'none',
                padding: '0',
                color: 'var(--text-muted)',
                cursor: 'pointer',
              }}
            >
              <svg aria-hidden="true" width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
                <path d="m6 9 6 6 6-6" />
              </svg>
            </button>
          </Show>
        </Show>
      </div>

      {/* The target list. `service` first and never as a translation: a
          language the publisher already has is the author's own words, costs no
          model call, and arrives with no translation stamp because nothing was
          translated. Offering a machine version of a language the service
          publishes would be offering the worse of two things it already has. */}
      <Show when={pickerOpen() && targets().length > 0}>
        <ul
          aria-label={t('language.target')}
          style={{
            display: 'flex',
            'flex-wrap': 'wrap',
            gap: '4px',
            margin: '4px 0 0',
            padding: '0',
            'list-style': 'none',
          }}
        >
          <For each={targets()}>
            {(target) => (
              <li>
                <button
                  type="button"
                  disabled={props.translating}
                  onClick={() => {
                    setPickerOpen(false);
                    if (target.kind === 'service') props.onAskService?.(target.tag);
                    else props.onTranslate?.(target.tag);
                  }}
                  title={t(
                    target.kind === 'service' ? 'language.target_service_tip' : 'language.target_machine_tip',
                    { language: languageName(target.tag), service: props.serviceName ?? t('common.unknown') },
                  )}
                  aria-label={t(
                    target.kind === 'service' ? 'language.target_service_tip' : 'language.target_machine_tip',
                    { language: languageName(target.tag), service: props.serviceName ?? t('common.unknown') },
                  )}
                  style={{
                    display: 'inline-flex',
                    'align-items': 'center',
                    gap: '4px',
                    'min-height': '28px',
                    padding: '4px 10px',
                    'border-radius': '999px',
                    border: '1px solid var(--border-subtle)',
                    background: 'var(--surface-2)',
                    color: 'var(--text-secondary)',
                    font: 'inherit',
                    'font-size': '10px',
                    cursor: props.translating ? 'progress' : 'pointer',
                  }}
                >
                  <span>{languageName(target.tag)}</span>
                  <span style={{ color: 'var(--text-ghost)' }}>
                    {t(target.kind === 'service' ? 'language.target_service' : 'language.target_machine')}
                  </span>
                </button>
              </li>
            )}
          </For>
        </ul>
      </Show>

      {/* Once per service per session: the user is told, rather than left to
          work it out from a Spanish menu over English content. */}
      <Show when={firstTimeForService() && props.report?.state === 'unsupported'}>
        <div
          style={{ 'font-size': '10px', color: 'var(--text-ghost)', 'margin-top': '4px' }}
          title={notice().tip}
        >
          {notice().tip}
        </div>
      </Show>
    </Show>
  );
}

export default ContentLanguageBadge;
