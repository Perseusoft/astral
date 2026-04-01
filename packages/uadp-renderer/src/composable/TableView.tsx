import { Component, For, createSignal } from 'solid-js';
import type { UadpObject } from '@astral/uadp-core';
import { resolveField, formatValue } from '../components/FieldRenderer';

interface Props {
  items: UadpObject[];
  fields: string[];       // field paths to show as columns
  accent?: string;
  onRowClick?: (item: UadpObject) => void;
}

/**
 * Table composable view — sortable rows/columns for data comparison and export.
 */
export const TableView: Component<Props> = (props) => {
  const [sortField, setSortField] = createSignal<string | null>(null);
  const [sortDir, setSortDir] = createSignal<'asc' | 'desc'>('asc');

  const columnLabel = (field: string) => {
    // Convert "$.price.value" or "author.display_name" to "Price Value" or "Author"
    const clean = field.replace(/^\$\./, '');
    const parts = clean.split('.');
    const last = parts[parts.length - 1];
    return last.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  };

  const handleSort = (field: string) => {
    if (sortField() === field) {
      setSortDir(sortDir() === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortDir('asc');
    }
  };

  const sortedItems = () => {
    const sf = sortField();
    if (!sf) return props.items;
    const dir = sortDir() === 'asc' ? 1 : -1;
    return [...props.items].sort((a, b) => {
      const av = resolveField(a as unknown as Record<string, unknown>, sf);
      const bv = resolveField(b as unknown as Record<string, unknown>, sf);
      if (av === bv) return 0;
      if (av === undefined || av === null) return 1;
      if (bv === undefined || bv === null) return -1;
      if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir;
      return String(av).localeCompare(String(bv)) * dir;
    });
  };

  const getCellValue = (item: UadpObject, field: string): string => {
    const raw = resolveField(item as unknown as Record<string, unknown>, field);
    // Auto-detect format
    if (typeof raw === 'object' && raw !== null && 'value' in (raw as any) && 'currency' in (raw as any)) {
      return formatValue(raw, 'money');
    }
    return formatValue(raw);
  };

  return (
    <div class="overflow-auto rounded-lg border border-gray-200 dark:border-gray-700">
      <table class="w-full text-left text-sm">
        <thead class="bg-gray-50 dark:bg-gray-800">
          <tr>
            <For each={props.fields}>
              {(field) => (
                <th
                  class="cursor-pointer select-none px-3 py-2 text-xs font-medium text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
                  onClick={() => handleSort(field)}
                >
                  <span class="flex items-center gap-1">
                    {columnLabel(field)}
                    {sortField() === field && (
                      <span class="text-[10px]">{sortDir() === 'asc' ? '▲' : '▼'}</span>
                    )}
                  </span>
                </th>
              )}
            </For>
          </tr>
        </thead>
        <tbody class="divide-y divide-gray-100 dark:divide-gray-800">
          <For each={sortedItems()}>
            {(item) => (
              <tr
                class="hover:bg-gray-50 dark:hover:bg-gray-800/50 cursor-pointer transition-colors"
                onClick={() => props.onRowClick?.(item)}
              >
                <For each={props.fields}>
                  {(field) => (
                    <td class="px-3 py-2 text-gray-700 dark:text-gray-300">
                      {getCellValue(item, field)}
                    </td>
                  )}
                </For>
              </tr>
            )}
          </For>
        </tbody>
      </table>
    </div>
  );
};
