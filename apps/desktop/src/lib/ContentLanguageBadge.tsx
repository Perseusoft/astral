import { Show, createMemo, createSignal } from 'solid-js';
import { t } from '../i18n';
import { shouldNoticeService, translateContent } from '../store/content-language';
import {
  objectNotice,
  reportNotice,
  translationStatusText,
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
  /** The user asked for a translation. Absent hides the offer. */
  onTranslate?: () => void;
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
            title={t('language.translate_tip')}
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
        </Show>
      </div>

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
