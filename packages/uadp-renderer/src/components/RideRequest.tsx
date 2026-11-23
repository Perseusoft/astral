import { Component, Show, For, createSignal } from 'solid-js';
import type { AstralComponentProps } from '../index';
import { formatMoney } from './FieldRenderer';
import { rlocale } from '../lib/i18n';

/**
 * Renderer for uadp:transport — ride requests (Uber, Bolt, Lyft, etc.)
 */
export const RideRequestComponent: Component<AstralComponentProps> = (props) => {
  const d = () => props.data as Record<string, unknown>;
  const accent = () => props.config.theme.accent;
  const from = () => (d().from ?? d().origin ?? {}) as Record<string, unknown>;
  const to = () => (d().to ?? d().destination ?? {}) as Record<string, unknown>;
  const price = () => d().price as Record<string, unknown> | undefined;

  const statusStyle = () => {
    switch ((d().status as string)?.toLowerCase()) {
      case 'arriving': return { color: '#f59e0b', bg: 'rgba(245,158,11,0.1)', label: 'Arriving' };
      case 'in_progress': case 'en_route': return { color: '#3b82f6', bg: 'rgba(59,130,246,0.1)', label: 'En route' };
      case 'completed': return { color: '#10b981', bg: 'rgba(16,185,129,0.1)', label: 'Completed' };
      case 'cancelled': return { color: '#ef4444', bg: 'rgba(239,68,68,0.1)', label: 'Cancelled' };
      default: return { color: 'var(--text-muted)', bg: 'var(--border-subtle)', label: (d().status as string) ?? 'Available' };
    }
  };

  const typeIcon = () => {
    switch ((d().type as string)?.toLowerCase()) {
      case 'bus': return 'M4 19V5a2 2 0 012-2h12a2 2 0 012 2v14M4 11h16M8 22v-3M16 22v-3';
      case 'train': return 'M4 19V5a2 2 0 012-2h12a2 2 0 012 2v14M4 15h16M9 22l-2-3M15 22l2-3M12 15v-4';
      case 'flight': return 'M17.8 19.2L16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z';
      default: return 'M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5a2.5 2.5 0 010-5 2.5 2.5 0 010 5z';
    }
  };

  const durationMinutes = () => {
    const secs = d().duration_s as number;
    if (!secs) return null;
    return `${Math.ceil(secs / 60)} min`;
  };

  const distanceKm = () => {
    const m = d().distance_m as number;
    if (!m) return null;
    return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${m} m`;
  };

  return (
    <div style={{
      "border-radius": '10px', border: '1px solid var(--border-subtle)',
      background: 'var(--surface-1, rgba(255,255,255,0.03))',
      padding: '14px', display: 'flex', "flex-direction": 'column', gap: '10px',
    }} data-uadp-type="uadp:transport">
      {/* Header — type + status */}
      <div style={{ display: 'flex', "justify-content": 'space-between', "align-items": 'center' }}>
        <div style={{ display: 'flex', "align-items": 'center', gap: '6px' }}>
          <div style={{
            width: '28px', height: '28px', "border-radius": '8px', "flex-shrink": '0',
            background: `${accent()}10`, display: 'flex', "align-items": 'center', "justify-content": 'center',
          }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={accent()} stroke-width="1.5">
              <path d={typeIcon()} />
            </svg>
          </div>
          <span style={{ "font-size": 'calc(12px * var(--uadp-text-scale, 1))', "font-weight": '600', color: 'var(--text-primary)', "text-transform": 'capitalize' }}>
            {(d().type as string) ?? 'Ride'}
          </span>
        </div>
        <span style={{
          "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', "font-weight": '600', padding: '2px 8px', "border-radius": '4px',
          color: statusStyle().color, background: statusStyle().bg,
        }}>
          {statusStyle().label}
        </span>
      </div>

      {/* Route — origin to destination */}
      <div style={{ display: 'flex', gap: '10px', "align-items": 'stretch' }}>
        {/* Vertical line connector */}
        <div style={{ display: 'flex', "flex-direction": 'column', "align-items": 'center', width: '12px', "flex-shrink": '0', padding: '2px 0' }}>
          <div style={{ width: '8px', height: '8px', "border-radius": '50%', background: '#10b981', "flex-shrink": '0' }} />
          <div style={{ width: '2px', flex: '1', background: 'var(--border-subtle)', margin: '2px 0' }} />
          <div style={{ width: '8px', height: '8px', "border-radius": '50%', background: accent(), "flex-shrink": '0' }} />
        </div>

        <div style={{ flex: '1', display: 'flex', "flex-direction": 'column', gap: '8px' }}>
          {/* From */}
          <div>
            <span style={{ "font-size": 'max(min(9px, 10px), calc(9px * var(--uadp-text-scale, 1)))', "font-weight": '600', color: '#10b981', "text-transform": 'uppercase', "letter-spacing": '0.5px' }}>From</span>
            <div style={{ "font-size": 'calc(12px * var(--uadp-text-scale, 1))', color: 'var(--text-primary)' }}>
              {(from().name ?? from().address ?? d().from ?? '') as string}
            </div>
          </div>
          {/* To */}
          <div>
            <span style={{ "font-size": 'max(min(9px, 10px), calc(9px * var(--uadp-text-scale, 1)))', "font-weight": '600', color: accent(), "text-transform": 'uppercase', "letter-spacing": '0.5px' }}>To</span>
            <div style={{ "font-size": 'calc(12px * var(--uadp-text-scale, 1))', color: 'var(--text-primary)' }}>
              {(to().name ?? to().address ?? d().to ?? '') as string}
            </div>
          </div>
        </div>
      </div>

      {/* Details row */}
      <div style={{ display: 'flex', "justify-content": 'space-between', "align-items": 'center', "padding-top": '4px', "border-top": '1px solid var(--border-subtle)' }}>
        <div style={{ display: 'flex', gap: '12px' }}>
          <Show when={durationMinutes()}>
            <span style={{ "font-size": 'max(min(11px, 10px), calc(11px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)', display: 'flex', "align-items": 'center', gap: '3px' }}>
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
                <circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>
              </svg>
              {durationMinutes()}
            </span>
          </Show>
          <Show when={distanceKm()}>
            <span style={{ "font-size": 'max(min(11px, 10px), calc(11px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)' }}>
              {distanceKm()}
            </span>
          </Show>
          <Show when={d().seats}>
            <span style={{ "font-size": 'max(min(11px, 10px), calc(11px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)' }}>
              {d().seats as number} seats
            </span>
          </Show>
        </div>
        <Show when={price()}>
          <span style={{ "font-size": 'calc(14px * var(--uadp-text-scale, 1))', "font-weight": '700', color: accent() }}>
            {formatMoney(price())}
          </span>
        </Show>
      </div>

      {/* Departure time */}
      <Show when={d().departs_ts}>
        <div style={{ "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)' }}>
          Departs: {new Date(((d().departs_ts as number) < 1e12 ? (d().departs_ts as number) * 1000 : (d().departs_ts as number))).toLocaleString(rlocale())}
        </div>
      </Show>
    </div>
  );
};
