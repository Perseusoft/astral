import { Component, Show } from 'solid-js';
import type { FieldConfig, UadpObject } from '@astral/uadp-core';

interface Props {
  field: FieldConfig;
  data: UadpObject;
}

// ---------------------------------------------------------------------------
// Format helpers
// ---------------------------------------------------------------------------

function formatRelativeTime(ts: number): string {
  const diff = Date.now() - ts;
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
  const years = Math.floor(months / 12);
  return `${years}y ago`;
}

function formatCurrency(value: unknown, format: string): string {
  if (typeof value === 'object' && value !== null && 'amount' in value && 'currency' in value) {
    const money = value as { amount: number; currency: string };
    try {
      return new Intl.NumberFormat(undefined, {
        style: 'currency',
        currency: money.currency,
      }).format(money.amount);
    } catch {
      return `${money.amount} ${money.currency}`;
    }
  }
  if (typeof value === 'number') {
    // Extract currency code from format like "currency_pln"
    const currencyCode = format.replace('currency_', '').toUpperCase();
    try {
      return new Intl.NumberFormat(undefined, {
        style: 'currency',
        currency: currencyCode,
      }).format(value);
    } catch {
      return `${value} ${currencyCode}`;
    }
  }
  return String(value ?? '');
}

function truncateText(text: string, format: string): string {
  const maxLen = parseInt(format.replace('truncate_', ''), 10);
  if (isNaN(maxLen) || text.length <= maxLen) return text;
  return text.slice(0, maxLen) + '...';
}

function formatValue(value: unknown, format?: string): string {
  if (value === null || value === undefined) return '';

  if (!format) {
    if (typeof value === 'object') return JSON.stringify(value);
    return String(value);
  }

  if (format === 'relative_time' && typeof value === 'number') {
    return formatRelativeTime(value);
  }

  if (format.startsWith('currency_')) {
    return formatCurrency(value, format);
  }

  if (format === 'currency' && typeof value === 'object') {
    return formatCurrency(value, format);
  }

  if (format.startsWith('truncate_') && typeof value === 'string') {
    return truncateText(value, format);
  }

  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

// ---------------------------------------------------------------------------
// Style mapping
// ---------------------------------------------------------------------------

function styleClasses(style?: string): string {
  switch (style) {
    case 'muted':
      return 'text-gray-400 dark:text-gray-500';
    case 'bold':
      return 'font-semibold text-gray-900 dark:text-gray-100';
    case 'accent':
      return 'font-medium text-indigo-600 dark:text-indigo-400';
    case 'normal':
    default:
      return 'text-gray-700 dark:text-gray-300';
  }
}

function positionClasses(position: string): string {
  switch (position) {
    case 'header':
      return 'text-sm font-medium';
    case 'body':
      return 'text-base';
    case 'footer':
      return 'text-xs';
    case 'meta':
      return 'text-xs italic';
    default:
      return 'text-sm';
  }
}

// ---------------------------------------------------------------------------
// Resolve a dotted field path from the data object
// ---------------------------------------------------------------------------

function resolveField(data: Record<string, unknown>, fieldPath: string): unknown {
  const parts = fieldPath.split('.');
  let current: unknown = data;
  for (const part of parts) {
    if (current === null || current === undefined || typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

// ---------------------------------------------------------------------------
// FieldRenderer component
// ---------------------------------------------------------------------------

/**
 * Renders a single field from a UadpObject according to its FieldConfig.
 * Handles formatting (relative_time, currency, truncate) and styling.
 */
export const FieldRenderer: Component<Props> = (props) => {
  const rawValue = () => resolveField(props.data as unknown as Record<string, unknown>, props.field.field);
  const displayValue = () => formatValue(rawValue(), props.field.format);

  return (
    <Show when={props.field.visible}>
      <span
        class={`${positionClasses(props.field.position)} ${styleClasses(props.field.style)}`}
        data-field={props.field.field}
      >
        {displayValue()}
      </span>
    </Show>
  );
};
