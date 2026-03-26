import { Component, Show, createSignal } from 'solid-js';
import type { UadpObject, ComponentConfig } from '@astral/uadp-core';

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
      class="rounded-lg border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-800"
      data-uadp-type={props.data.uadp_type}
    >
      {/* Header: label + type badge */}
      <div class="mb-3 flex items-center justify-between">
        <h3 class="text-base font-semibold text-gray-900 dark:text-gray-100">
          {props.data.label}
        </h3>
        <span class="inline-flex items-center rounded-full bg-indigo-100 px-2.5 py-0.5 text-xs font-medium text-indigo-800 dark:bg-indigo-900 dark:text-indigo-200">
          {props.data.uadp_type}
        </span>
      </div>

      {/* Meta: id + timestamp */}
      <div class="mb-3 flex gap-4 text-xs text-gray-500 dark:text-gray-400">
        <span>ID: {props.data.id}</span>
        <span>
          {new Date(props.data.ts).toLocaleString()}
        </span>
      </div>

      {/* JSON preview toggle */}
      <button
        class="mb-2 text-xs font-medium text-indigo-600 hover:text-indigo-500 dark:text-indigo-400"
        onClick={() => setExpanded((prev) => !prev)}
      >
        {expanded() ? 'Hide JSON' : 'Show JSON'}
      </button>

      <Show when={expanded()}>
        <pre class="mt-1 max-h-64 overflow-auto rounded bg-gray-50 p-3 text-xs text-gray-700 dark:bg-gray-900 dark:text-gray-300">
          {jsonPreview()}
        </pre>
      </Show>

      <Show when={!expanded()}>
        <pre class="mt-1 max-h-20 overflow-hidden rounded bg-gray-50 p-3 text-xs text-gray-500 dark:bg-gray-900 dark:text-gray-400">
          {truncatedJson()}
        </pre>
      </Show>
    </div>
  );
};
