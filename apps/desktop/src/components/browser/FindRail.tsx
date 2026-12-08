/**
 * Find in page (#156): a slim rail on the panel's right edge, a map of where
 * the matches are in the document. It sits in the layout beside the page (the
 * panel body reserves its width), never over the native webview. Ticks that
 * fall on the same pixel merge (`railTicks`); a click goes to that match.
 */

import { type Component, For, Show, createSignal, onCleanup, onMount } from 'solid-js';
import { t } from '../../i18n';
import { railTicks } from '../../lib/browser-find';
import { findGo, findState } from '../../store/browser-find';

/** Width the panel body reserves for the rail, in px. */
export const FIND_RAIL_WIDTH = 14;

export const FindRail: Component<{ panelId: string }> = (props) => {
  let trackRef: HTMLDivElement | undefined;
  const [height, setHeight] = createSignal(0);
  const result = () => findState(props.panelId)?.result ?? null;
  const ticks = () => {
    const r = result();
    return r ? railTicks(r.matches, r.current, height()) : [];
  };

  onMount(() => {
    const measure = () => setHeight(trackRef?.clientHeight ?? 0);
    measure();
    if (typeof ResizeObserver === 'undefined' || !trackRef) return;
    const ro = new ResizeObserver(measure);
    ro.observe(trackRef);
    onCleanup(() => ro.disconnect());
  });

  return (
    <div
      ref={trackRef}
      role="group"
      aria-label={t('browser.find.rail')}
      data-find-rail={props.panelId}
      style={{
        position: 'absolute',
        top: '6px',
        right: '2px',
        bottom: '6px',
        width: `${FIND_RAIL_WIDTH - 4}px`,
        'border-radius': '4px',
        background: 'var(--surface-2)',
        border: '1px solid var(--border-subtle)',
      }}
    >
      <Show when={height() > 0}>
        <For each={ticks()}>
          {(tick) => (
            <button
              type="button"
              data-find-tick={tick.index}
              data-merged={tick.size > 1 ? tick.size : undefined}
              data-current={tick.current ? '' : undefined}
              aria-label={t('browser.find.tick', { index: String(tick.index + 1) })}
              title={t('browser.find.tick', { index: String(tick.index + 1) })}
              aria-current={tick.current ? 'true' : undefined}
              onClick={() => void findGo(props.panelId, tick.index)}
              style={{
                position: 'absolute',
                left: '0',
                right: '0',
                top: `${tick.top}px`,
                height: tick.current ? '4px' : '3px',
                'margin-top': '-1px',
                padding: '0',
                border: 'none',
                'border-radius': '1px',
                cursor: 'pointer',
                background: tick.current ? 'var(--accent)' : 'var(--text-muted)',
                opacity: tick.current ? '1' : '0.65',
                'z-index': tick.current ? '1' : '0',
              }}
            />
          )}
        </For>
      </Show>
    </div>
  );
};
