/**
 * The first-use notice of browser mode, once per chat (#17): what leaves the
 * device and what does not, before the chat may touch a page.
 */

import { type Component } from 'solid-js';

import { t } from '../../i18n';
import { acceptPrivacyNotice, dismissPrivacyNotice } from '../../store/browser-agent';

const BROWSE = '#00C9DB';

const BrowsePrivacyNotice: Component = () => (
  <div
    role="dialog"
    aria-labelledby="browse-notice-title"
    data-browse-notice
    data-native-occluder
    style={{
      width: '320px',
      padding: '14px',
      'border-radius': '12px',
      background: 'var(--surface-1)',
      border: `1px solid ${BROWSE}44`,
      'box-shadow': '0 12px 32px rgba(0,0,0,0.45)',
      display: 'flex',
      'flex-direction': 'column',
      gap: '10px',
      cursor: 'default',
      'text-align': 'left',
    }}
    onClick={(e) => e.stopPropagation()}
  >
    <span id="browse-notice-title" style={{ 'font-size': 'var(--font-small)', 'font-weight': '700', color: 'var(--text-primary)' }}>
      {t('browse.notice.title')}
    </span>
    <ul style={{ margin: '0', padding: '0 0 0 16px', display: 'flex', 'flex-direction': 'column', gap: '6px', 'font-size': 'var(--font-caption)', color: 'var(--text-secondary)', 'line-height': '1.5' }}>
      <li>{t('browse.notice.sent')}</li>
      <li>{t('browse.notice.passwords')}</li>
      <li>{t('browse.notice.confirm')}</li>
    </ul>
    <div style={{ display: 'flex', gap: '8px', 'justify-content': 'flex-end' }}>
      <button
        type="button"
        onClick={() => dismissPrivacyNotice()}
        style={{ height: '28px', padding: '0 12px', 'border-radius': '8px', border: '1px solid var(--border-subtle)', background: 'transparent', color: 'var(--text-secondary)', 'font-family': 'inherit', 'font-size': 'var(--font-caption)', cursor: 'pointer' }}
      >
        {t('common.cancel')}
      </button>
      <button
        type="button"
        data-browse-accept
        onClick={() => acceptPrivacyNotice()}
        style={{ height: '28px', padding: '0 12px', 'border-radius': '8px', border: 'none', background: BROWSE, color: '#0a0a14', 'font-family': 'inherit', 'font-size': 'var(--font-caption)', 'font-weight': '700', cursor: 'pointer' }}
      >
        {t('browse.notice.accept')}
      </button>
    </div>
  </div>
);

export default BrowsePrivacyNotice;
