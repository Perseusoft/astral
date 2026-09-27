import { Component, Show } from 'solid-js';
import type { FieldConfig, UadpObject } from '@astral/uadp-core';
import { evaluateExpression, resolveJsonPath } from '../lib/expression';
import { rlocale } from '../lib/i18n';

interface Props {
  field: FieldConfig;
  data: UadpObject;
}

// ---------------------------------------------------------------------------
// Format helpers
// ---------------------------------------------------------------------------

function formatRelativeTime(ts: number): string {
  const diff = Date.now() - ts * (ts < 1e12 ? 1000 : 1); // handle seconds vs ms
  const seconds = Math.floor(diff / 1000);
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.floor(months / 12)}y ago`;
}

function formatAbsoluteDate(ts: number): string {
  const d = new Date(ts < 1e12 ? ts * 1000 : ts);
  return d.toLocaleDateString(rlocale(), { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatDuration(seconds: number): string {
  if (seconds < 60) return `0:${String(seconds).padStart(2, '0')}`;
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  if (mins < 60) return `${mins}:${String(secs).padStart(2, '0')}`;
  const hours = Math.floor(mins / 60);
  return `${hours}h ${mins % 60}m`;
}

function formatNumber(value: number): string {
  if (Math.abs(value) >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (Math.abs(value) >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return value.toLocaleString(rlocale());
}

function formatMoney(value: unknown): string {
  if (typeof value === 'object' && value !== null) {
    const money = value as Record<string, unknown>;
    const amount = (money.value ?? money.amount) as number;
    const currency = money.currency as string;
    if (typeof amount === 'number' && currency) {
      try {
        return new Intl.NumberFormat(rlocale(), { style: 'currency', currency }).format(amount);
      } catch {
        return `${amount} ${currency}`;
      }
    }
  }
  // No declared currency: localise the number and stop there. Adding a symbol
  // here would be Astral inventing a denomination the service never stated.
  if (typeof value === 'number') return value.toLocaleString(rlocale());
  return String(value ?? '');
}

function formatStars(value: number): string {
  const full = Math.max(0, Math.min(5, Math.floor(Number(value) || 0)));
  const empty = 5 - full;
  return '★'.repeat(full) + '☆'.repeat(Math.max(0, empty));
}

function formatInitials(value: string): string {
  return value
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .toUpperCase()
    .slice(0, 2);
}

function formatPercent(value: number): string {
  return `${Math.round(value)}%`;
}

function truncateText(text: string, format: string): string {
  const maxLen = parseInt(format.replace('truncate_', ''), 10);
  if (isNaN(maxLen) || text.length <= maxLen) return text;
  return text.slice(0, maxLen) + '...';
}

function formatCurrency(value: unknown, format: string): string {
  if (typeof value === 'object' && value !== null && ('amount' in (value as any) || 'value' in (value as any))) {
    return formatMoney(value);
  }
  if (typeof value === 'number') {
    const currencyCode = format.replace('currency_', '').toUpperCase();
    try {
      return new Intl.NumberFormat(rlocale(), { style: 'currency', currency: currencyCode }).format(value);
    } catch {
      return `${value} ${currencyCode}`;
    }
  }
  return String(value ?? '');
}

// ---------------------------------------------------------------------------
// Master format dispatcher
// ---------------------------------------------------------------------------

function formatValue(value: unknown, format?: string): string {
  if (value === null || value === undefined) return '';

  if (!format) {
    if (Array.isArray(value)) return value.join(', ');
    if (typeof value === 'object') return JSON.stringify(value);
    return String(value);
  }

  // v3 format pipes
  switch (format) {
    case 'relative_time': return typeof value === 'number' ? formatRelativeTime(value) : String(value);
    case 'date': return typeof value === 'number' ? formatRelativeTime(value) : String(value);
    case 'date_abs': return typeof value === 'number' ? formatAbsoluteDate(value) : String(value);
    case 'duration': return typeof value === 'number' ? formatDuration(value) : String(value);
    case 'number': return typeof value === 'number' ? formatNumber(value) : String(value);
    case 'money': case 'currency': return formatMoney(value);
    case 'stars': return typeof value === 'number' ? formatStars(value) : String(value);
    case 'initials': return typeof value === 'string' ? formatInitials(value) : String(value);
    case 'percent': return typeof value === 'number' ? formatPercent(value) : String(value);
  }

  // Parameterized formats
  if (format.startsWith('currency_')) return formatCurrency(value, format);
  if (format.startsWith('truncate_') && typeof value === 'string') return truncateText(value, format);

  // AI pipes — rendered with placeholder (actual AI call happens upstream)
  if (format.startsWith('ai:')) return String(value);

  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

// ---------------------------------------------------------------------------
// Style classes
// ---------------------------------------------------------------------------

function styleClasses(style?: string): string {
  switch (style) {
    case 'muted': return 'text-gray-400 dark:text-gray-500';
    case 'bold': return 'font-semibold text-gray-900 dark:text-gray-100';
    case 'accent': return 'font-medium text-[var(--accent,#6366f1)]';
    case 'normal': default: return 'text-gray-700 dark:text-gray-300';
  }
}

function positionClasses(position: string): string {
  switch (position) {
    case 'header': return 'text-sm font-medium';
    case 'body': return 'text-base';
    case 'footer': return 'text-xs';
    case 'meta': return 'text-xs italic';
    default: return 'text-sm';
  }
}

// ---------------------------------------------------------------------------
// Resolve a dotted field path from the data object
// ---------------------------------------------------------------------------

function resolveField(data: Record<string, unknown>, fieldPath: string): unknown {
  return resolveJsonPath(data, fieldPath.startsWith('$.') ? fieldPath : `$.${fieldPath}`);
}

// ---------------------------------------------------------------------------
// FieldRenderer component
// ---------------------------------------------------------------------------

export const FieldRenderer: Component<Props> = (props) => {
  const rawValue = () => resolveField(props.data as unknown as Record<string, unknown>, props.field.field);
  const displayValue = () => formatValue(rawValue(), props.field.format);

  // Conditional visibility — evaluate show_when expression
  const shouldShow = () => {
    if (!props.field.visible) return false;
    if (!props.field.show_when) return true;
    return evaluateExpression(
      props.field.show_when,
      props.data as unknown as Record<string, unknown>,
    );
  };

  return (
    <Show when={shouldShow()}>
      <span
        class={`${positionClasses(props.field.position)} ${styleClasses(props.field.style)}`}
        data-field={props.field.field}
      >
        {displayValue()}
      </span>
    </Show>
  );
};

// Export format helpers for use in composable views
export { formatValue, formatMoney, formatNumber, formatRelativeTime, formatDuration, resolveField };
