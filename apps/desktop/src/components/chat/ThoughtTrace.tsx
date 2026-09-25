/**
 * ThoughtTrace — collapsible timeline of agent reasoning phases.
 *
 * Rendered inside assistant message bubbles to make the agentic loop
 * transparent to the user.  Phases are populated from Tauri events emitted
 * by AstralMind (agent:searching, agent:discovering, agent:action_result,
 * agent:response) — see ChatPanel.tsx for the wiring.
 */

import { type Component, For, Show } from 'solid-js';
import type { ThoughtPhase } from '../../store/chat';
import { t } from '../../i18n';

interface Props {
  phases: ThoughtPhase[];
  /** Start collapsed once the agent is done (all phases = 'done'). */
  allDone?: boolean;
}

/** Icon paths per phase type — 12×12 stroked SVG viewBox 0 0 24 24. */
const PHASE_ICON: Record<ThoughtPhase['type'], string> = {
  identify:   'M21 21l-4.35-4.35M17 11A6 6 0 1 1 5 11a6 6 0 0 1 12 0z',
  fetch:      'M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2z M12 6v6l4 2',
  auth:       'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z',
  parse:      'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z M14 2v6h6 M16 13H8 M16 17H8 M10 9H8',
  synthesize: 'M12 20h9 M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z',
  discover:   'M3 12a9 9 0 1 0 18 0 9 9 0 0 0-18 0z M12 8v4l3 3',
  'tool-call':   'M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z M12 9v4 M12 17h.01',
  'tool-result': 'M22 11.08V12a10 10 0 1 1-5.93-9.14 M22 4L12 14.01l-3-3',
};

const STATUS_COLOR: Record<ThoughtPhase['status'], string> = {
  pending: 'var(--border-default, #444)',
  active:  'var(--accent, #ff7a3d)',
  done:    'var(--text-secondary, #aaa)',
  error:   '#ef4444',
};

const ThoughtTrace: Component<Props> = (props) => {
  const hasPhases = () => props.phases.length > 0;

  return (
    <Show when={hasPhases()}>
      <details
        open={!props.allDone}
        style={{
          margin: '0 0 8px 0',
          padding: '6px 10px 8px 10px',
          background: 'rgba(255,255,255,0.03)',
          border: '1px solid var(--border-subtle, rgba(255,255,255,0.06))',
          'border-radius': '8px',
          'font-size': '11px',
          'line-height': '1.5',
        }}
      >
        <summary
          style={{
            cursor: 'pointer',
            color: 'var(--text-muted, #888)',
            'font-weight': '500',
            'list-style': 'none',
            display: 'flex',
            'align-items': 'center',
            gap: '5px',
            'user-select': 'none',
            outline: 'none',
          }}
        >
          {/* Clock icon */}
          <svg
            width="11"
            height="11"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            style={{ 'flex-shrink': '0' }}
          >
            <circle cx="12" cy="12" r="10" />
            <polyline points="12 6 12 12 16 14" />
          </svg>
          <span>{t('trace.title')}</span>
          <span style={{
            'margin-left': '2px',
            padding: '0 5px',
            background: 'rgba(255,255,255,0.06)',
            'border-radius': '999px',
            'font-size': '9px',
            color: 'var(--text-ghost, #666)',
          }}>
            {props.phases.length}
          </span>
        </summary>

        {/* Timeline list */}
        <ol
          style={{
            margin: '8px 0 0 0',
            padding: '0 0 0 18px',
            'list-style': 'none',
            'border-left': '1px dashed var(--border-subtle, rgba(255,255,255,0.08))',
            display: 'flex',
            'flex-direction': 'column',
            gap: '2px',
          }}
        >
          <For each={props.phases}>
            {(phase) => {
              const dotColor = STATUS_COLOR[phase.status];
              const isActive = phase.status === 'active';
              const isError = phase.status === 'error';
              const iconPath = PHASE_ICON[phase.type] ?? PHASE_ICON.fetch;

              return (
                <li
                  style={{
                    position: 'relative',
                    padding: '3px 0 3px 8px',
                    color: isError
                      ? '#ef4444'
                      : isActive
                      ? 'var(--text-primary, #fff)'
                      : 'var(--text-muted, #888)',
                  }}
                >
                  {/* Timeline dot */}
                  <span
                    style={{
                      position: 'absolute',
                      left: '-23px',
                      top: '6px',
                      width: '8px',
                      height: '8px',
                      'border-radius': '50%',
                      background: dotColor,
                      'box-shadow': isActive
                        ? `0 0 0 3px color-mix(in srgb, ${dotColor} 20%, transparent)`
                        : 'none',
                      transition: 'all 200ms ease',
                      'flex-shrink': '0',
                    }}
                  />

                  {/* Phase icon + label row */}
                  <div style={{ display: 'flex', 'align-items': 'center', gap: '5px' }}>
                    <svg
                      width="10"
                      height="10"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke={isError ? '#ef4444' : isActive ? 'var(--accent, #ff7a3d)' : 'var(--text-muted, #888)'}
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      style={{ 'flex-shrink': '0' }}
                    >
                      <path d={iconPath} />
                    </svg>
                    <span style={{
                      'font-weight': isActive ? '600' : '500',
                      color: isError
                        ? '#ef4444'
                        : isActive
                        ? 'var(--text-primary, #fff)'
                        : 'var(--text-secondary, #aaa)',
                    }}>
                      {phase.label}
                    </span>
                    <Show when={isActive}>
                      {/* Pulsing indicator for active phase */}
                      <span style={{
                        width: '4px', height: '4px', 'border-radius': '50%',
                        background: 'var(--accent, #ff7a3d)',
                        animation: 'thought-pulse 1s ease-in-out infinite',
                        'flex-shrink': '0',
                      }} />
                    </Show>
                    <Show when={phase.status === 'done'}>
                      <svg
                        width="9"
                        height="9"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="var(--text-muted, #888)"
                        stroke-width="2.5"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                      >
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                    </Show>
                  </div>

                  {/* Optional detail text */}
                  <Show when={phase.detail}>
                    <div style={{
                      'margin-top': '1px',
                      'font-size': '10px',
                      color: 'var(--text-ghost, #666)',
                      'padding-left': '15px',
                      overflow: 'hidden',
                      'text-overflow': 'ellipsis',
                      'white-space': 'nowrap',
                    }}>
                      {phase.detail}
                    </div>
                  </Show>
                </li>
              );
            }}
          </For>
        </ol>
      </details>
    </Show>
  );
};

export default ThoughtTrace;
