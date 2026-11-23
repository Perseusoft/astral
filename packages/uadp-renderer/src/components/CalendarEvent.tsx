import { Component, Show, For } from 'solid-js';
import type { AstralComponentProps } from '../index';
import { rlocale } from '../lib/i18n';

/**
 * Renderer for uadp:calendar_event — calendar events.
 */
export const CalendarEventComponent: Component<AstralComponentProps> = (props) => {
  const d = () => props.data as Record<string, unknown>;
  const accent = () => props.config.theme.accent;
  const attendees = () => (d().attendees ?? []) as Record<string, unknown>[];
  const organizer = () => (d().organizer ?? {}) as Record<string, unknown>;

  const formatEventTime = (ts: number) => {
    const date = new Date(ts < 1e12 ? ts * 1000 : ts);
    return date.toLocaleTimeString(rlocale(), { hour: '2-digit', minute: '2-digit' });
  };

  const formatEventDate = (ts: number) => {
    const date = new Date(ts < 1e12 ? ts * 1000 : ts);
    return date.toLocaleDateString(rlocale(), { weekday: 'short', month: 'short', day: 'numeric' });
  };

  const isAllDay = () => !d().start_ts || !d().end_ts || ((d().end_ts as number) - (d().start_ts as number)) >= 86400;

  return (
    <div style={{
      display: 'flex', gap: '10px', padding: '10px 14px',
      "border-radius": '8px', border: '1px solid var(--border-subtle)',
      background: 'var(--surface-1, rgba(255,255,255,0.03))',
      "border-left": `3px solid ${accent()}`,
    }} data-uadp-type="uadp:calendar_event">
      {/* Time column */}
      <div style={{ "flex-shrink": '0', "min-width": '50px', "text-align": 'right', display: 'flex', "flex-direction": 'column', "align-items": 'flex-end' }}>
        <Show when={d().start_ts} fallback={
          <span style={{ "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)' }}>TBD</span>
        }>
          <span style={{ "font-size": 'calc(12px * var(--uadp-text-scale, 1))', "font-weight": '600', color: accent() }}>
            {isAllDay() ? 'All day' : formatEventTime(d().start_ts as number)}
          </span>
          <span style={{ "font-size": 'max(min(9px, 10px), calc(9px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)' }}>
            {formatEventDate(d().start_ts as number)}
          </span>
        </Show>
      </div>

      {/* Event info */}
      <div style={{ flex: '1', "min-width": '0', display: 'flex', "flex-direction": 'column', gap: '3px' }}>
        <span style={{ "font-size": 'calc(13px * var(--uadp-text-scale, 1))', "font-weight": '500', color: 'var(--text-primary)' }}>
          {(d().title as string) ?? (d().label as string) ?? ''}
        </span>
        <Show when={d().location}>
          <span style={{ "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)', display: 'flex', "align-items": 'center', gap: '3px' }}>
            <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style={{ "flex-shrink": '0' }}>
              <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/>
            </svg>
            {d().location as string}
          </span>
        </Show>
        <Show when={attendees().length > 0}>
          <span style={{ "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)' }}>
            <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style={{ display: 'inline', "vertical-align": '-1px', "margin-right": '3px' }}>
              <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>
            </svg>
            {attendees().length} attendee{attendees().length !== 1 ? 's' : ''}
          </span>
        </Show>
      </div>
    </div>
  );
};
