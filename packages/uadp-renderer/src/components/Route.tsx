import { Component, Show, For } from 'solid-js';
import type { AstralComponentProps } from '../index';

/**
 * Renderer for uadp:route — navigation directions (Google Maps, Waze, etc.)
 */
export const RouteComponent: Component<AstralComponentProps> = (props) => {
  const d = () => props.data as Record<string, unknown>;
  const accent = () => props.config.theme.accent;
  const origin = () => (d().origin ?? d().from ?? {}) as Record<string, unknown>;
  const dest = () => (d().destination ?? d().to ?? {}) as Record<string, unknown>;
  const steps = () => (d().steps ?? []) as Record<string, unknown>[];

  const durationStr = () => {
    const s = d().duration_s as number;
    if (!s) return null;
    if (s < 60) return `${s}s`;
    const mins = Math.floor(s / 60);
    if (mins < 60) return `${mins} min`;
    const hrs = Math.floor(mins / 60);
    return `${hrs}h ${mins % 60}m`;
  };

  const distanceStr = () => {
    const m = d().distance_m as number;
    if (!m) return null;
    if (m >= 1000) return `${(m / 1000).toFixed(1)} km`;
    return `${m} m`;
  };

  const modeIcon = () => {
    switch ((d().transport_mode as string)?.toLowerCase()) {
      case 'driving': case 'car': return 'M7 17a2 2 0 01-2-2V9h14v6a2 2 0 01-2 2M7 17h10M7 17H5.5M17 17h1.5M5 9l2-4h10l2 4';
      case 'walking': case 'walk': return 'M13 4a1.5 1.5 0 110-3 1.5 1.5 0 010 3zM7 21l3-7 2.5 2V21M14 9l-2.5 3.5L8 10';
      case 'cycling': case 'bike': return 'M5.5 17a2.5 2.5 0 100-5 2.5 2.5 0 000 5zM18.5 17a2.5 2.5 0 100-5 2.5 2.5 0 000 5zM15 6l-3 6h-4l3-6';
      case 'transit': case 'bus': return 'M4 19V5a2 2 0 012-2h12a2 2 0 012 2v14M4 11h16M8 22v-3M16 22v-3';
      default: return 'M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z';
    }
  };

  return (
    <div style={{
      "border-radius": '10px', border: '1px solid var(--border-subtle)',
      background: 'var(--surface-1, rgba(255,255,255,0.03))',
      overflow: 'hidden',
    }} data-uadp-type="uadp:route">
      {/* Header — mode + time + distance */}
      <div style={{
        padding: '12px 14px', display: 'flex', "align-items": 'center', "justify-content": 'space-between',
        background: `${accent()}06`,
      }}>
        <div style={{ display: 'flex', "align-items": 'center', gap: '8px' }}>
          <div style={{
            width: '28px', height: '28px', "border-radius": '8px',
            background: `${accent()}15`, display: 'flex', "align-items": 'center', "justify-content": 'center',
          }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={accent()} stroke-width="1.5">
              <path d={modeIcon()} />
            </svg>
          </div>
          <div>
            <span style={{ "font-size": 'calc(12px * var(--uadp-text-scale, 1))', "font-weight": '600', color: 'var(--text-primary)', "text-transform": 'capitalize' }}>
              {(d().transport_mode as string) ?? 'Route'}
            </span>
            <div style={{ display: 'flex', gap: '8px', "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)' }}>
              <Show when={distanceStr()}>
                <span>{distanceStr()}</span>
              </Show>
            </div>
          </div>
        </div>
        <Show when={durationStr()}>
          <span style={{ "font-size": 'calc(16px * var(--uadp-text-scale, 1))', "font-weight": '700', color: accent() }}>
            {durationStr()}
          </span>
        </Show>
      </div>

      {/* Route line */}
      <div style={{ padding: '10px 14px', display: 'flex', gap: '10px' }}>
        <div style={{ display: 'flex', "flex-direction": 'column', "align-items": 'center', width: '12px', "flex-shrink": '0', padding: '2px 0' }}>
          <div style={{ width: '8px', height: '8px', "border-radius": '50%', background: '#10b981', "flex-shrink": '0' }} />
          <div style={{ width: '2px', flex: '1', background: 'var(--border-subtle)', margin: '2px 0', "min-height": '20px' }} />
          <div style={{ width: '8px', height: '8px', "border-radius": '50%', background: accent(), "flex-shrink": '0' }} />
        </div>
        <div style={{ flex: '1', display: 'flex', "flex-direction": 'column', "justify-content": 'space-between', gap: '16px' }}>
          <div>
            <span style={{ "font-size": 'max(min(9px, 10px), calc(9px * var(--uadp-text-scale, 1)))', "font-weight": '600', color: '#10b981', "text-transform": 'uppercase' }}>Origin</span>
            <div style={{ "font-size": 'calc(12px * var(--uadp-text-scale, 1))', color: 'var(--text-primary)' }}>
              {(origin().name ?? origin().address ?? d().origin ?? d().label ?? '') as string}
            </div>
          </div>
          <div>
            <span style={{ "font-size": 'max(min(9px, 10px), calc(9px * var(--uadp-text-scale, 1)))', "font-weight": '600', color: accent(), "text-transform": 'uppercase' }}>Destination</span>
            <div style={{ "font-size": 'calc(12px * var(--uadp-text-scale, 1))', color: 'var(--text-primary)' }}>
              {(dest().name ?? dest().address ?? d().destination ?? '') as string}
            </div>
          </div>
        </div>
      </div>

      {/* Steps preview */}
      <Show when={steps().length > 0}>
        <div style={{ padding: '0 14px 10px', "border-top": '1px solid var(--border-subtle)', "padding-top": '8px' }}>
          <For each={steps().slice(0, 3)}>
            {(step, i) => (
              <div style={{ display: 'flex', "align-items": 'center', gap: '6px', padding: '3px 0', "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', color: 'var(--text-muted)' }}>
                <span style={{ width: '14px', "text-align": 'center', color: 'var(--text-muted)', "font-weight": '600' }}>
                  {i() + 1}
                </span>
                <span>{((step as any).instruction ?? (step as any).text ?? '') as string}</span>
              </div>
            )}
          </For>
          <Show when={steps().length > 3}>
            <span style={{ "font-size": 'max(min(10px, 10px), calc(10px * var(--uadp-text-scale, 1)))', color: accent(), cursor: 'pointer' }}>
              +{steps().length - 3} more steps
            </span>
          </Show>
        </div>
      </Show>
    </div>
  );
};
