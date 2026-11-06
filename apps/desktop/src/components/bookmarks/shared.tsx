/**
 * Small pieces shared by the bookmark star, the sidebar section and the
 * import dialog (#35).
 */

import { type Component, For, Show, createSignal } from 'solid-js';

import { t } from '../../i18n';
import type { BookmarkNode } from '../../lib/commands';
import { faviconSrc, folderOptions, rootTitleKey, type FolderOption } from '../../lib/bookmarks';

/** A root's translated title; any other folder's own title. */
export function folderTitle(node: { id: string; title: string }): string {
  const key = rootTitleKey(node.id);
  return key ? t(key) : node.title;
}

const GLOBE = 'M12 2a10 10 0 100 20 10 10 0 000-20zM2 12h20M12 2a15.3 15.3 0 014 10 15.3 15.3 0 01-4 10 15.3 15.3 0 01-4-10 15.3 15.3 0 014-10z';
export const FOLDER_ICON = 'M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z';
export const STAR_ICON = 'M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z';

/**
 * The bookmark's stored favicon, or a generic globe. No favicon is fetched
 * from the site just to draw this list — only the URL an import brought along.
 */
export const BookmarkFavicon: Component<{ faviconUrl: string | null; size?: number }> = (props) => {
  const [broken, setBroken] = createSignal(false);
  const size = () => props.size ?? 12;
  const src = () => (broken() ? null : faviconSrc(props.faviconUrl));
  return (
    <Show
      when={src()}
      fallback={
        <svg
          data-bookmark-favicon="generic"
          width={size()}
          height={size()}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
          aria-hidden="true"
          style={{ 'flex-shrink': '0', color: 'var(--text-ghost)' }}
        >
          <path d={GLOBE} />
        </svg>
      }
    >
      {(url) => (
        <img
          data-bookmark-favicon="image"
          src={url()}
          alt=""
          width={size()}
          height={size()}
          referrerPolicy="no-referrer"
          onError={() => setBroken(true)}
          style={{ 'flex-shrink': '0', 'border-radius': '2px' }}
        />
      )}
    </Show>
  );
};

/** A native `<select>` of every folder, indented by depth. */
export const FolderSelect: Component<{
  tree: readonly BookmarkNode[];
  value: string;
  onChange: (id: string) => void;
  id?: string;
  /** Folder ids not offered (a folder cannot move into itself). */
  exclude?: ReadonlySet<string>;
}> = (props) => {
  const options = (): FolderOption[] => folderOptions(props.tree).filter((o) => !props.exclude?.has(o.id));
  return (
    <select
      id={props.id}
      data-bookmark-folder-select
      value={props.value}
      onChange={(e) => props.onChange(e.currentTarget.value)}
      style={{
        width: '100%',
        padding: '5px 8px',
        'font-size': '12px',
        color: 'var(--text-primary)',
        background: 'var(--surface-2)',
        border: '1px solid var(--border-subtle)',
        'border-radius': '6px',
        'font-family': 'inherit',
      }}
    >
      <For each={options()}>
        {(o) => (
          <option value={o.id} selected={o.id === props.value}>
            {`${'  '.repeat(o.depth)}${folderTitle(o)}`}
          </option>
        )}
      </For>
    </select>
  );
};

export const fieldLabelStyle = {
  display: 'block',
  'font-size': '10px',
  'font-weight': '600',
  'letter-spacing': '0.04em',
  'text-transform': 'uppercase',
  color: 'var(--text-muted)',
  'margin-bottom': '4px',
} as const;

export const textInputStyle = {
  width: '100%',
  'box-sizing': 'border-box',
  padding: '5px 8px',
  'font-size': '12px',
  color: 'var(--text-primary)',
  background: 'var(--surface-2)',
  border: '1px solid var(--border-subtle)',
  'border-radius': '6px',
  outline: 'none',
  'font-family': 'inherit',
} as const;

export const popupBoxStyle = {
  position: 'fixed',
  background: 'var(--panel-bg)',
  'backdrop-filter': 'var(--panel-blur)',
  border: '1px solid var(--border-default)',
  'border-radius': '10px',
  'box-shadow': '0 12px 40px rgba(0,0,0,0.5)',
  'z-index': '10000',
  animation: 'popover-up 140ms cubic-bezier(0.22, 1, 0.36, 1)',
  'box-sizing': 'border-box',
} as const;
