import { Component, Show, createSignal } from 'solid-js';
import type { UadpObject, ComponentConfig } from '@astral/uadp-core';
import { rlocale, rt } from '../lib/i18n';

interface Props {
  data: UadpObject;
  config: ComponentConfig;
}

/**
 * Fallback component for any uadp_type that does not have a dedicated renderer.
 * Shows the label, a uadp_type badge, and a collapsible JSON preview.
 */
export const UnknownComponent: Component<Props> = (props) => {
  const [expanded, setExpanded] = createSignal(false);

  const jsonPreview = () => {
    try {
      return JSON.stringify(props.data, null, 2);
    } catch {
      return '{ "error": "Unable to serialize data" }';
    }
  };

  const truncatedJson = () => {
    const full = jsonPreview();
    if (full.length <= 300) return full;
    return full.slice(0, 300) + '\n...';
  };

  return (
    <div
      // `min-w-0` is load-bearing, not tidiness: inside a flex or grid parent a
      // box defaults to its content's intrinsic width, and the <pre> below
      // reports its longest JSON line as a minimum. Without this the panel grows
      // to fit a 400-character line and drags the whole page sideways — the
      // horizontal-scroll bug that shows up whenever an unknown type arrives.
      class="min-w-0 max-w-full rounded-lg border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-800"
      data-uadp-type={props.data.uadp_type}
    >
      {/* Header: label + type badge. Wraps at narrow widths instead of forcing
          the badge off the edge. */}
      <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 class="min-w-0 break-words text-base font-semibold text-gray-900 dark:text-gray-100">
          {props.data.label}
        </h3>
        <span class="inline-flex items-center break-all rounded-full bg-indigo-100 px-2.5 py-0.5 text-xs font-medium text-indigo-800 dark:bg-indigo-900 dark:text-indigo-200">
          {props.data.uadp_type}
        </span>
      </div>

      {/* Meta: id + timestamp. Wraps rather than overflows — an id can be long
          and a 320px panel is a supported width. */}
      <div class="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-500 dark:text-gray-400">
        <span class="break-all">ID: {props.data.id}</span>
        <span>
          {new Date(props.data.ts).toLocaleString(rlocale())}
        </span>
      </div>

      {/* JSON preview toggle. The label used to be a hardcoded English string,
          which put "Show JSON" inside a Spanish UI; it goes through the host's
          dictionary like every other control. 44px of height because this is a
          real tap target on a phone. */}
      <button
        class="mb-2 inline-flex min-h-[44px] items-center text-xs font-medium text-indigo-600 hover:text-indigo-500 dark:text-indigo-400"
        onClick={() => setExpanded((prev) => !prev)}
        title={rt('render.unknown.json_tip')}
        aria-label={expanded() ? rt('render.unknown.hide_json') : rt('render.unknown.show_json')}
        aria-expanded={expanded()}
      >
        {expanded() ? rt('render.unknown.hide_json') : rt('render.unknown.show_json')}
      </button>

      {/* The expanded block scrolls inside itself; the collapsed teaser wraps,
          because a peek at the shape of the data does not need a scrollbar. */}
      <Show when={expanded()}>
        <pre class="mt-1 max-h-64 min-w-0 max-w-full overflow-auto rounded bg-gray-50 p-3 text-xs text-gray-700 dark:bg-gray-900 dark:text-gray-300">
          {jsonPreview()}
        </pre>
      </Show>

      <Show when={!expanded()}>
        <pre class="mt-1 max-h-20 min-w-0 max-w-full overflow-hidden whitespace-pre-wrap break-all rounded bg-gray-50 p-3 text-xs text-gray-500 dark:bg-gray-900 dark:text-gray-400">
          {truncatedJson()}
        </pre>
      </Show>
    </div>
  );
};
