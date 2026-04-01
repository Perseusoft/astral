import { Component, Show, Switch, Match } from 'solid-js';
import type { UadpObject, ComposableView } from '@astral/uadp-core';
import { TableView } from './TableView';
import { ComparisonView } from './ComparisonView';
import { ChartView } from './ChartView';
import { StatsRow } from './StatsRow';

interface Props {
  view: ComposableView;
  items: UadpObject[];
  accent?: string;
  onItemClick?: (item: UadpObject) => void;
}

/**
 * ComposableViewRenderer — dispatches to the right composable view component
 * based on the view's layout type.
 */
export const ComposableViewRenderer: Component<Props> = (props) => {
  const fields = () => props.view.fields ?? ['label'];

  return (
    <Switch fallback={
      <TableView
        items={props.items}
        fields={fields()}
        accent={props.accent}
        onRowClick={props.onItemClick}
      />
    }>
      <Match when={props.view.layout === 'table'}>
        <TableView
          items={props.items}
          fields={fields()}
          accent={props.accent}
          onRowClick={props.onItemClick}
        />
      </Match>

      <Match when={props.view.layout === 'comparison'}>
        <ComparisonView
          items={props.items.slice(0, props.view.max_items ?? 5)}
          fields={fields()}
          accent={props.accent}
        />
      </Match>

      <Match when={props.view.layout === 'chart'}>
        <ChartView
          items={props.items}
          x={props.view.x ?? '$.label'}
          y={props.view.y ?? '$.value'}
          chartType={props.view.chart_type ?? 'bar'}
          accent={props.accent}
        />
      </Match>

      <Match when={props.view.layout === 'stats_row'}>
        <StatsRow
          stats={props.items.slice(0, 6).map((item) => ({
            label: item.label,
            value: (item as any).value ?? (item as any).amount ?? (item as any).count ?? 0,
          }))}
          accent={props.accent}
        />
      </Match>
    </Switch>
  );
};

export { TableView } from './TableView';
export { ComparisonView } from './ComparisonView';
export { ChartView } from './ChartView';
export { StatsRow } from './StatsRow';
