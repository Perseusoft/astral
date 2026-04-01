import { Component, For, Show } from 'solid-js';
import type { UadpObject } from '@astral/uadp-core';
import { resolveField, formatValue } from '../components/FieldRenderer';

interface Props {
  items: UadpObject[];
  fields: string[];       // fields to compare
  accent?: string;
}

/**
 * Comparison composable view — side-by-side cards with aligned fields.
 * Best for product comparison, plan comparison, etc.
 */
export const ComparisonView: Component<Props> = (props) => {
  const displayItems = () => props.items.slice(0, 5); // max 5 items

  const columnLabel = (field: string) => {
    const clean = field.replace(/^\$\./, '');
    const parts = clean.split('.');
    const last = parts[parts.length - 1];
    return last.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  };

  const getCellValue = (item: UadpObject, field: string): string => {
    const raw = resolveField(item as unknown as Record<string, unknown>, field);
    if (typeof raw === 'object' && raw !== null && 'value' in (raw as any) && 'currency' in (raw as any)) {
      return formatValue(raw, 'money');
    }
    if (typeof raw === 'number') return formatValue(raw, 'number');
    if (typeof raw === 'boolean') return raw ? '✓' : '✗';
    return formatValue(raw);
  };

  // Find the best value for each field (lowest price, highest rating, etc.)
  const bestValue = (field: string): string | null => {
    const values = displayItems().map((item) => {
      const raw = resolveField(item as unknown as Record<string, unknown>, field);
      return typeof raw === 'number' ? raw : null;
    });
    const nums = values.filter((v) => v !== null) as number[];
    if (nums.length === 0) return null;
    const fieldLower = field.toLowerCase();
    // Lower is better for price, higher for rating
    if (fieldLower.includes('price') || fieldLower.includes('cost')) {
      return String(Math.min(...nums));
    }
    return String(Math.max(...nums));
  };

  return (
    <div class="overflow-auto">
      <div class="inline-flex min-w-full gap-3">
        <For each={displayItems()}>
          {(item) => (
            <div class="min-w-[200px] flex-1 rounded-lg border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800">
              {/* Item header */}
              <div
                class="border-b border-gray-100 p-3 dark:border-gray-700"
                style={{ 'border-top': `3px solid ${props.accent ?? '#6366f1'}` }}
              >
                <h4 class="text-sm font-semibold text-gray-900 dark:text-gray-100 line-clamp-2">
                  {(item as any).title ?? (item as any).name ?? item.label}
                </h4>
              </div>

              {/* Comparison fields */}
              <div class="divide-y divide-gray-50 dark:divide-gray-800">
                <For each={props.fields}>
                  {(field) => {
                    const val = getCellValue(item, field);
                    const rawNum = resolveField(item as unknown as Record<string, unknown>, field);
                    const best = bestValue(field);
                    const isBest = best !== null && typeof rawNum === 'number' && String(rawNum) === best;

                    return (
                      <div class="flex items-center justify-between px-3 py-2">
                        <span class="text-xs text-gray-400">{columnLabel(field)}</span>
                        <span
                          class={`text-sm font-medium ${
                            isBest
                              ? 'text-green-600 dark:text-green-400'
                              : 'text-gray-700 dark:text-gray-300'
                          }`}
                        >
                          {isBest && '★ '}{val}
                        </span>
                      </div>
                    );
                  }}
                </For>
              </div>
            </div>
          )}
        </For>
      </div>
    </div>
  );
};
