import { type Component, Show, For } from 'solid-js';
import { type ComparisonTable, UNKNOWN_CELL } from '../../lib/comparison-table';

/**
 * Renders a parsed markdown comparison table as a real <table>, so synthesis
 * panels stop showing raw pipes and dashes.
 *
 * Visual language follows ChartView in FloatingPanel.tsx: theme tokens only
 * (no hardcoded hex — the app has light and dark themes), the panel accent
 * colour for the one highlight, and the same muted trailing line for the
 * closing sentence that ChartView uses for its insight.
 *
 * Narrow panels scroll horizontally rather than squashing columns: the table
 * sizes to `max-content` inside an `overflow-x: auto` wrapper, and the
 * attribute column sticks to the left edge so rows stay identifiable while
 * scrolling.
 */
export const ComparisonTableView: Component<{ parsed: ComparisonTable; color: string }> = (props) => {
  const isUnknown = (cell: string) => cell.trim() === UNKNOWN_CELL;

  /** Opaque background for the sticky attribute column (panels are glassy). */
  const stickyBg = 'var(--panel-bg)';

  return (
    <div>
      {/* Framing line above the table */}
      <Show when={props.parsed.intro}>
        <div
          style={{
            'font-size': 'var(--font-small)',
            color: 'var(--text-secondary)',
            'line-height': '1.6',
            'margin-bottom': '12px',
            'white-space': 'pre-wrap',
          }}
        >
          {props.parsed.intro}
        </div>
      </Show>

      {/* Scroll container — never squash columns, scroll instead */}
      <div
        style={{
          overflow: 'auto',
          'max-width': '100%',
          border: '1px solid var(--border-subtle)',
          'border-radius': '10px',
          background: 'var(--surface-1)',
        }}
      >
        <table
          style={{
            'border-collapse': 'collapse',
            width: 'max-content',
            'min-width': '100%',
            'font-size': 'var(--font-small)',
            'line-height': '1.5',
            'text-align': 'left',
          }}
        >
          <thead>
            <tr>
              <For each={props.parsed.headers}>
                {(header, i) => (
                  <th
                    style={{
                      padding: '9px 12px',
                      'font-size': 'var(--font-caption)',
                      'font-weight': 'var(--font-weight-semibold)',
                      'letter-spacing': 'var(--letter-spacing-wide)',
                      'text-transform': 'uppercase',
                      'white-space': 'nowrap',
                      'text-align': 'left',
                      // Accent underline marks the header band, matching the
                      // way ChartView tints its active controls with the panel
                      // colour.
                      'border-bottom': `2px solid ${props.color}`,
                      color: i() === 0 ? 'var(--text-muted)' : 'var(--text-primary)',
                      background: i() === 0 ? stickyBg : 'var(--surface-2)',
                      // Attribute column stays visible while scrolling across
                      position: i() === 0 ? 'sticky' : 'static',
                      left: i() === 0 ? '0' : 'auto',
                      'z-index': i() === 0 ? '2' : '1',
                      'min-width': i() === 0 ? '104px' : '120px',
                    }}
                  >
                    {header}
                  </th>
                )}
              </For>
            </tr>
          </thead>
          <tbody>
            <For each={props.parsed.rows}>
              {(row) => (
                <tr>
                  <For each={row}>
                    {(cell, i) => (
                      <td
                        style={{
                          padding: '9px 12px',
                          'vertical-align': 'top',
                          'border-top': '1px solid var(--border-subtle)',
                          'word-break': 'break-word',
                          // First column reads as a row header
                          'font-weight': i() === 0 ? 'var(--font-weight-semibold)' : 'var(--font-weight-regular)',
                          color: isUnknown(cell)
                            ? 'var(--text-muted)'
                            : i() === 0
                              ? 'var(--text-primary)'
                              : 'var(--text-secondary)',
                          'font-style': isUnknown(cell) ? 'italic' : 'normal',
                          position: i() === 0 ? 'sticky' : 'static',
                          left: i() === 0 ? '0' : 'auto',
                          background: i() === 0 ? stickyBg : 'transparent',
                          'z-index': i() === 0 ? '1' : 'auto',
                          'min-width': i() === 0 ? '104px' : '120px',
                          'max-width': '320px',
                        }}
                      >
                        {cell}
                      </td>
                    )}
                  </For>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </div>

      {/* Verdict — same treatment ChartView gives its insight line */}
      <Show when={props.parsed.verdict}>
        <div
          style={{
            'font-size': 'var(--font-small)',
            color: 'var(--text-secondary)',
            'margin-top': '16px',
            'line-height': '1.6',
          }}
        >
          {props.parsed.verdict}
        </div>
      </Show>
    </div>
  );
};
