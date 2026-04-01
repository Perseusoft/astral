import { Component, For } from 'solid-js';
import { formatNumber, formatMoney } from '../components/FieldRenderer';

interface StatItem {
  label: string;
  value: number | string | Record<string, unknown>;
  format?: string;  // 'number', 'money', 'percent'
  trend?: 'up' | 'down' | 'flat';
}

interface Props {
  stats: StatItem[];
  accent?: string;
}

/**
 * StatsRow composable view — horizontal row of key metrics.
 * Used for dashboard summaries, quick account overviews.
 */
export const StatsRow: Component<Props> = (props) => {
  const formatStat = (stat: StatItem): string => {
    const v = stat.value;
    switch (stat.format) {
      case 'money': return typeof v === 'object' ? formatMoney(v) : String(v);
      case 'number': return typeof v === 'number' ? formatNumber(v) : String(v);
      case 'percent': return typeof v === 'number' ? `${Math.round(v)}%` : String(v);
      default:
        if (typeof v === 'number') return formatNumber(v);
        if (typeof v === 'object') return formatMoney(v);
        return String(v);
    }
  };

  const trendIcon = (trend?: 'up' | 'down' | 'flat') => {
    switch (trend) {
      case 'up': return '↑';
      case 'down': return '↓';
      default: return '';
    }
  };

  const trendColor = (trend?: 'up' | 'down' | 'flat') => {
    switch (trend) {
      case 'up': return 'text-green-500';
      case 'down': return 'text-red-500';
      default: return 'text-gray-400';
    }
  };

  return (
    <div class="flex gap-3 overflow-x-auto pb-1">
      <For each={props.stats}>
        {(stat) => (
          <div class="flex min-w-[120px] flex-1 flex-col items-center rounded-lg border border-gray-200 bg-white p-3 dark:border-gray-700 dark:bg-gray-800">
            <span class="text-xs text-gray-400 dark:text-gray-500">{stat.label}</span>
            <span class="mt-1 text-lg font-bold text-gray-900 dark:text-gray-100">
              {formatStat(stat)}
            </span>
            {stat.trend && (
              <span class={`text-xs font-medium ${trendColor(stat.trend)}`}>
                {trendIcon(stat.trend)}
              </span>
            )}
          </div>
        )}
      </For>
    </div>
  );
};
