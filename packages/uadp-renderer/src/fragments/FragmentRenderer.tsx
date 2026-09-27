import { Component, Show, For, createSignal } from 'solid-js';
import type { LayoutFragment, LayoutFragments, UadpObject, ComponentConfig } from '@astral/uadp-core';
import { resolveJsonPath } from '../lib/expression';
import { rlocale } from '../lib/i18n';

interface FragmentProps {
  fragment: LayoutFragment;
  data: UadpObject[];
  config: ComponentConfig;
  slot: 'header' | 'main' | 'sidebar' | 'footer';
}

/**
 * Single fragment renderer — renders one section of a layout (header, main, sidebar, footer).
 * Supports collapsible sections and data source filtering via JSONPath.
 */
const Fragment: Component<FragmentProps> = (props) => {
  const isCollapsible = () => props.fragment.collapsible ?? false;
  const [collapsed, setCollapsed] = createSignal(props.fragment.default_collapsed ?? false);

  // If fragment has a data source, filter items through it
  const fragmentData = () => {
    if (!props.fragment.data) return props.data;
    // Try to resolve data path from first item's context
    if (props.data.length > 0) {
      const resolved = resolveJsonPath(
        props.data[0] as unknown as Record<string, unknown>,
        props.fragment.data,
      );
      if (Array.isArray(resolved)) return resolved as UadpObject[];
    }
    return props.data;
  };

  const slotClass = () => {
    switch (props.slot) {
      case 'header': return 'rounded-lg border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800';
      case 'main': return 'flex-1 min-h-0';
      case 'sidebar': return 'w-64 shrink-0 rounded-lg border border-gray-200 bg-white p-3 dark:border-gray-700 dark:bg-gray-800';
      case 'footer': return 'rounded-lg border border-gray-200 bg-white p-3 dark:border-gray-700 dark:bg-gray-800';
    }
  };

  return (
    <div class={slotClass()} data-fragment={props.slot} data-fragment-type={props.fragment.type}>
      {/* Collapse toggle */}
      <Show when={isCollapsible()}>
        <button
          class="mb-2 flex w-full items-center justify-between text-xs font-medium text-gray-500 dark:text-gray-400 hover:text-gray-700"
          onClick={() => setCollapsed(!collapsed())}
        >
          <span class="uppercase tracking-wider">{props.fragment.type.replace(/_/g, ' ')}</span>
          <span>{collapsed() ? '▸' : '▾'}</span>
        </button>
      </Show>

      <Show when={!collapsed()}>
        {/* Fragment content — type-based rendering */}
        <div class="fragment-content">
          {/* Actions fragment */}
          <Show when={props.fragment.actions && props.fragment.actions.length > 0}>
            <div class="flex flex-wrap gap-2">
              <For each={props.fragment.actions!}>
                {(action) => (
                  <button
                    class="rounded-lg px-3 py-1.5 text-xs font-medium text-white transition-colors hover:opacity-90"
                    style={{ background: props.config.theme.accent }}
                  >
                    {action.replace(/\./g, ' ').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
                  </button>
                )}
              </For>
            </div>
          </Show>

          {/* Fields fragment */}
          <Show when={props.fragment.fields && props.fragment.fields.length > 0 && !props.fragment.actions}>
            <div class="flex items-center gap-4">
              <For each={props.fragment.fields!}>
                {(fieldPath) => {
                  const value = () => {
                    if (fragmentData().length === 0) return '';
                    const resolved = resolveJsonPath(
                      fragmentData()[0] as unknown as Record<string, unknown>,
                      fieldPath,
                    );
                    if (typeof resolved === 'object' && resolved !== null && 'value' in (resolved as any)) {
                      const money = resolved as { value: number; currency: string };
                      try {
                        return new Intl.NumberFormat(rlocale(), { style: 'currency', currency: money.currency }).format(money.value);
                      } catch { return `${money.value} ${money.currency}`; }
                    }
                    return String(resolved ?? '');
                  };

                  return (
                    <div class="flex flex-col">
                      <span class="text-xs text-gray-400 uppercase tracking-wider">
                        {fieldPath.replace(/^\$\./, '').replace(/_/g, ' ')}
                      </span>
                      <span class="text-xl font-bold text-gray-900 dark:text-gray-100">
                        {value()}
                      </span>
                    </div>
                  );
                }}
              </For>
            </div>
          </Show>
        </div>
      </Show>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Layout Fragment Renderer — renders all fragments in a layout grid
// ---------------------------------------------------------------------------

interface LayoutProps {
  fragments: LayoutFragments;
  data: UadpObject[];
  config: ComponentConfig;
  capabilities?: { max_columns?: number; platform?: string };
}

/**
 * Renders the full layout fragments grid: header, main + sidebar, footer.
 * Adapts to capabilities (hides sidebar on mobile, etc.)
 */
export const LayoutFragmentRenderer: Component<LayoutProps> = (props) => {
  const showSidebar = () => {
    if (!props.fragments.sidebar) return false;
    // Hide sidebar on mobile
    if (props.capabilities?.platform === 'mobile') return false;
    if (props.capabilities?.max_columns && props.capabilities.max_columns < 2) return false;
    return true;
  };

  return (
    <div class="flex flex-col gap-3">
      {/* Header fragment */}
      <Show when={props.fragments.header}>
        <Fragment
          fragment={props.fragments.header!}
          data={props.data}
          config={props.config}
          slot="header"
        />
      </Show>

      {/* Main + Sidebar row */}
      <div class="flex gap-3">
        <Show when={props.fragments.main}>
          <div class="flex-1 min-w-0">
            <Fragment
              fragment={props.fragments.main!}
              data={props.data}
              config={props.config}
              slot="main"
            />
          </div>
        </Show>

        <Show when={showSidebar()}>
          <Fragment
            fragment={props.fragments.sidebar!}
            data={props.data}
            config={props.config}
            slot="sidebar"
          />
        </Show>
      </div>

      {/* Footer fragment */}
      <Show when={props.fragments.footer}>
        <Fragment
          fragment={props.fragments.footer!}
          data={props.data}
          config={props.config}
          slot="footer"
        />
      </Show>
    </div>
  );
};
