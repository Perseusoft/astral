import { Component, For, Show, createSignal, createMemo } from 'solid-js';
import type { UadpObject } from '@astral/uadp-core';
import { rlocale } from '../lib/i18n';

interface Props {
  events: UadpObject[];
  accent?: string;
  onEventClick?: (event: UadpObject) => void;
  onDayClick?: (date: Date) => void;
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];

/**
 * CalendarGrid — full month view calendar with event markers.
 * Supports month navigation, event dots, and day click.
 */
export const CalendarGrid: Component<Props> = (props) => {
  const accent = () => props.accent ?? '#3b82f6';
  const [viewDate, setViewDate] = createSignal(new Date());
  const [selectedDay, setSelectedDay] = createSignal<number | null>(null);

  const year = () => viewDate().getFullYear();
  const month = () => viewDate().getMonth();

  const prevMonth = () => setViewDate(new Date(year(), month() - 1, 1));
  const nextMonth = () => setViewDate(new Date(year(), month() + 1, 1));
  const goToday = () => { setViewDate(new Date()); setSelectedDay(new Date().getDate()); };

  // Build calendar grid
  const calendarDays = createMemo(() => {
    const first = new Date(year(), month(), 1);
    const lastDay = new Date(year(), month() + 1, 0).getDate();
    // Monday = 0, Sunday = 6
    let startDow = first.getDay() - 1;
    if (startDow < 0) startDow = 6;

    const days: Array<{ day: number; inMonth: boolean; date: Date }> = [];

    // Previous month padding
    const prevLastDay = new Date(year(), month(), 0).getDate();
    for (let i = startDow - 1; i >= 0; i--) {
      const d = prevLastDay - i;
      days.push({ day: d, inMonth: false, date: new Date(year(), month() - 1, d) });
    }

    // Current month
    for (let d = 1; d <= lastDay; d++) {
      days.push({ day: d, inMonth: true, date: new Date(year(), month(), d) });
    }

    // Next month padding to fill 6 rows
    const remaining = 42 - days.length;
    for (let d = 1; d <= remaining; d++) {
      days.push({ day: d, inMonth: false, date: new Date(year(), month() + 1, d) });
    }

    return days;
  });

  // Map events to day numbers
  const eventsByDay = createMemo(() => {
    const map = new Map<string, UadpObject[]>();
    for (const evt of props.events) {
      const e = evt as Record<string, unknown>;
      const ts = (e.start_ts ?? e.ts ?? 0) as number;
      if (!ts) continue;
      const d = new Date(ts < 1e12 ? ts * 1000 : ts);
      const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(evt);
    }
    return map;
  });

  const getEventsForDay = (date: Date) => {
    const key = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
    return eventsByDay().get(key) ?? [];
  };

  const isToday = (date: Date) => {
    const now = new Date();
    return date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
  };

  // Selected day events
  const selectedDayEvents = createMemo(() => {
    if (selectedDay() === null) return [];
    const date = new Date(year(), month(), selectedDay()!);
    return getEventsForDay(date);
  });

  const formatEventTime = (ts: number) => {
    const d = new Date(ts < 1e12 ? ts * 1000 : ts);
    return d.toLocaleTimeString(rlocale(), { hour: '2-digit', minute: '2-digit' });
  };

  // Event colors for variety
  const eventColors = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#14b8a6'];

  return (
    <div style={{
      "border-radius": '10px', border: '1px solid var(--border-subtle)',
      background: 'var(--surface-1, rgba(255,255,255,0.03))',
      overflow: 'hidden',
    }}>
      {/* Header — month nav */}
      <div style={{
        padding: '10px 14px', display: 'flex', "align-items": 'center', "justify-content": 'space-between',
        "border-bottom": '1px solid var(--border-subtle)',
      }}>
        <div style={{ display: 'flex', "align-items": 'center', gap: '8px' }}>
          <button onClick={prevMonth} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)', "font-size": 'calc(14px * var(--uadp-text-scale, 1))', padding: '2px 6px' }}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 18l-6-6 6-6"/></svg>
          </button>
          <span style={{ "font-size": 'calc(13px * var(--uadp-text-scale, 1))', "font-weight": '600', color: 'var(--text-primary)', "min-width": '140px', "text-align": 'center' }}>
            {MONTHS[month()]} {year()}
          </span>
          <button onClick={nextMonth} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)', "font-size": 'calc(14px * var(--uadp-text-scale, 1))', padding: '2px 6px' }}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 18l6-6-6-6"/></svg>
          </button>
        </div>
        <button onClick={goToday} style={{
          "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', "font-weight": '500', color: accent(),
          background: `${accent()}10`, border: 'none', padding: '3px 8px',
          "border-radius": '4px', cursor: 'pointer',
        }}>
          Today
        </button>
      </div>

      {/* Weekday headers */}
      <div style={{ display: 'grid', "grid-template-columns": 'repeat(7, 1fr)', "border-bottom": '1px solid var(--border-subtle)' }}>
        <For each={WEEKDAYS}>
          {(day) => (
            <div style={{
              "text-align": 'center', padding: '6px 0',
              "font-size": 'max(min(9px, 10px), calc(9px * var(--uadp-text-scale, 1)))', "font-weight": '600', color: 'var(--text-muted)',
              "text-transform": 'uppercase', "letter-spacing": '0.5px',
            }}>
              {day}
            </div>
          )}
        </For>
      </div>

      {/* Calendar grid */}
      <div style={{ display: 'grid', "grid-template-columns": 'repeat(7, 1fr)' }}>
        <For each={calendarDays()}>
          {(cell) => {
            const dayEvents = () => getEventsForDay(cell.date);
            const today = () => isToday(cell.date);
            const selected = () => cell.inMonth && cell.day === selectedDay();

            return (
              <div
                onClick={() => {
                  if (cell.inMonth) {
                    setSelectedDay(cell.day === selectedDay() ? null : cell.day);
                    props.onDayClick?.(cell.date);
                  }
                }}
                style={{
                  "min-height": '36px', padding: '3px',
                  "border-bottom": '1px solid var(--border-subtle)',
                  "border-right": '1px solid var(--border-subtle)',
                  cursor: cell.inMonth ? 'pointer' : 'default',
                  background: selected() ? `${accent()}10` : 'transparent',
                  transition: 'background 100ms ease',
                }}
              >
                <div style={{
                  "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', "text-align": 'right', "padding-right": '2px',
                  "font-weight": today() ? '700' : '400',
                  color: !cell.inMonth ? 'var(--text-muted)' : today() ? accent() : 'var(--text-secondary)',
                }}>
                  <Show when={today()}>
                    <span style={{
                      display: 'inline-flex', "align-items": 'center', "justify-content": 'center',
                      width: '18px', height: '18px', "border-radius": '50%',
                      background: accent(), color: '#fff', "font-size": 'max(min(9px, 10px), calc(9px * var(--uadp-text-scale, 1)))',
                    }}>
                      {cell.day}
                    </span>
                  </Show>
                  <Show when={!today()}>
                    {cell.day}
                  </Show>
                </div>
                {/* Event dots */}
                <Show when={dayEvents().length > 0}>
                  <div style={{ display: 'flex', gap: '2px', "margin-top": '1px', "flex-wrap": 'wrap', "justify-content": 'center' }}>
                    <For each={dayEvents().slice(0, 3)}>
                      {(_, i) => (
                        <div style={{
                          width: '4px', height: '4px', "border-radius": '50%',
                          background: eventColors[i() % eventColors.length],
                        }} />
                      )}
                    </For>
                    <Show when={dayEvents().length > 3}>
                      <span style={{ "font-size": 'max(min(7px, 10px), calc(7px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)' }}>+{dayEvents().length - 3}</span>
                    </Show>
                  </div>
                </Show>
              </div>
            );
          }}
        </For>
      </div>

      {/* Selected day detail */}
      <Show when={selectedDay() !== null && selectedDayEvents().length > 0}>
        <div style={{
          padding: '8px 10px', "border-top": '1px solid var(--border-subtle)',
          "max-height": '120px', overflow: 'auto',
        }}>
          <div style={{ "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', "font-weight": '600', color: 'var(--text-muted)', "margin-bottom": '6px', "text-transform": 'uppercase' }}>
            Events on {MONTHS[month()]} {selectedDay()}
          </div>
          <For each={selectedDayEvents()}>
            {(evt, i) => {
              const e = evt as Record<string, unknown>;
              return (
                <div
                  onClick={() => props.onEventClick?.(evt)}
                  style={{
                    display: 'flex', "align-items": 'center', gap: '6px',
                    padding: '4px 6px', "border-radius": '4px', cursor: 'pointer',
                    "margin-bottom": '2px',
                  }}
                >
                  <div style={{
                    width: '3px', height: '16px', "border-radius": '2px', "flex-shrink": '0',
                    background: eventColors[i() % eventColors.length],
                  }} />
                  <div style={{ flex: '1', "min-width": '0' }}>
                    <div style={{ "font-size": 'max(min(11px, 10px), calc(11px * var(--uadp-text-scale, 1)))', "font-weight": '500', color: 'var(--text-primary)' }}>
                      {(e.title ?? e.label ?? '') as string}
                    </div>
                    <Show when={e.start_ts}>
                      <span style={{ "font-size": 'max(min(9px, 10px), calc(9px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)' }}>
                        {formatEventTime(e.start_ts as number)}
                        <Show when={e.location}>
                          {' '}&middot; {e.location as string}
                        </Show>
                      </span>
                    </Show>
                  </div>
                </div>
              );
            }}
          </For>
        </div>
      </Show>

      {/* Empty state for selected day */}
      <Show when={selectedDay() !== null && selectedDayEvents().length === 0}>
        <div style={{ padding: '12px', "text-align": 'center' }}>
          <span style={{ "font-size": 'max(min(11px, 10px), calc(11px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)' }}>
            No events on {MONTHS[month()]} {selectedDay()}
          </span>
        </div>
      </Show>
    </div>
  );
};
