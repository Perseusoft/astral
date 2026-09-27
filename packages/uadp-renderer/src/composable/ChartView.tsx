import { Component, For, createMemo } from 'solid-js';
import type { UadpObject } from '@astral/uadp-core';
import { resolveField } from '../components/FieldRenderer';
import { rlocale } from '../lib/i18n';

interface Props {
  items: UadpObject[];
  x: string;              // JSONPath for x-axis label
  y: string;              // JSONPath for y-axis value
  chartType: 'bar' | 'line' | 'pie' | 'area' | 'scatter';
  accent?: string;
}

/**
 * ChartView composable view — CSS-only charts (no external dependencies).
 * Renders bar, horizontal bar, and simple pie charts using pure CSS.
 * For production, this can be swapped for a full charting library.
 */
export const ChartView: Component<Props> = (props) => {
  const accent = () => props.accent ?? '#6366f1';

  const dataPoints = createMemo(() =>
    props.items.map((item) => ({
      label: String(resolveField(item as unknown as Record<string, unknown>, props.x) ?? ''),
      value: Number(resolveField(item as unknown as Record<string, unknown>, props.y) ?? 0),
    })),
  );

  const maxValue = () => Math.max(...dataPoints().map((d) => d.value), 1);

  // Color palette for pie slices
  const colors = ['#6366f1', '#ec4899', '#f59e0b', '#10b981', '#3b82f6', '#8b5cf6', '#ef4444', '#14b8a6'];

  // Bar chart (vertical bars using CSS)
  const BarChart = () => (
    <div class="flex items-end gap-1 h-48">
      <For each={dataPoints()}>
        {(point, i) => {
          const height = () => `${(point.value / maxValue()) * 100}%`;
          return (
            <div class="flex flex-1 flex-col items-center gap-1">
              <span class="text-[10px] text-gray-400 font-mono">
                {point.value > 999 ? `${(point.value / 1000).toFixed(1)}K` : point.value}
              </span>
              <div
                class="w-full rounded-t transition-all duration-300 min-h-[2px]"
                style={{
                  height: height(),
                  background: colors[i() % colors.length],
                  opacity: '0.85',
                }}
              />
              <span class="text-[9px] text-gray-400 truncate max-w-full text-center">
                {point.label.length > 10 ? point.label.slice(0, 10) + '...' : point.label}
              </span>
            </div>
          );
        }}
      </For>
    </div>
  );

  // Horizontal bar chart (for line/area as simple fallback)
  const HorizontalBarChart = () => (
    <div class="flex flex-col gap-2">
      <For each={dataPoints()}>
        {(point, i) => {
          const width = () => `${(point.value / maxValue()) * 100}%`;
          return (
            <div class="flex items-center gap-2">
              <span class="w-24 truncate text-xs text-gray-500 dark:text-gray-400 text-right">
                {point.label}
              </span>
              <div class="flex-1 h-5 bg-gray-100 dark:bg-gray-800 rounded overflow-hidden">
                <div
                  class="h-full rounded transition-all duration-300"
                  style={{
                    width: width(),
                    background: colors[i() % colors.length],
                  }}
                />
              </div>
              <span class="text-xs text-gray-500 w-16 text-right font-mono">
                {point.value.toLocaleString(rlocale())}
              </span>
            </div>
          );
        }}
      </For>
    </div>
  );

  // Pie chart (CSS conic-gradient)
  const PieChart = () => {
    const total = () => dataPoints().reduce((sum, d) => sum + d.value, 0) || 1;
    const segments = createMemo(() => {
      let cumulative = 0;
      return dataPoints().map((point, i) => {
        const start = cumulative;
        const pct = (point.value / total()) * 100;
        cumulative += pct;
        return { ...point, start, pct, color: colors[i % colors.length] };
      });
    });

    const gradient = () => {
      const segs = segments();
      const parts = segs.map((s) => `${s.color} ${s.start}% ${s.start + s.pct}%`);
      return `conic-gradient(${parts.join(', ')})`;
    };

    return (
      <div class="flex items-center gap-4">
        <div
          class="h-32 w-32 shrink-0 rounded-full"
          style={{ background: gradient() }}
        />
        <div class="flex flex-col gap-1">
          <For each={segments()}>
            {(seg) => (
              <div class="flex items-center gap-2 text-xs">
                <div class="h-2.5 w-2.5 rounded-sm" style={{ background: seg.color }} />
                <span class="text-gray-600 dark:text-gray-400">{seg.label}</span>
                <span class="text-gray-400 font-mono">{Math.round(seg.pct)}%</span>
              </div>
            )}
          </For>
        </div>
      </div>
    );
  };

  return (
    <div class="rounded-lg border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
      {props.chartType === 'bar' && <BarChart />}
      {props.chartType === 'pie' && <PieChart />}
      {(props.chartType === 'line' || props.chartType === 'area' || props.chartType === 'scatter') && <HorizontalBarChart />}
    </div>
  );
};
