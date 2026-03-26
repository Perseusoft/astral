import type { ComponentConfig } from '@astral/uadp-core';

// ---------------------------------------------------------------------------
// Default ComponentConfig for uadp:post
// ---------------------------------------------------------------------------

export const postDefault: ComponentConfig = {
  uadp_type: 'uadp:post',
  config_version: '1.0',
  layout: 'card',
  columns: 1,
  density: 'comfortable',
  fields: [
    { field: 'author.display_name', visible: true, position: 'header', style: 'bold' },
    { field: 'author.handle', visible: true, position: 'header', style: 'muted' },
    { field: 'body', visible: true, position: 'body', style: 'normal' },
    { field: 'ts', visible: true, position: 'footer', format: 'relative_time' },
    { field: 'likes', visible: true, position: 'footer', style: 'muted' },
    { field: 'reposts', visible: true, position: 'footer', style: 'muted' },
    { field: 'replies_count', visible: true, position: 'footer', style: 'muted' },
  ],
  theme: {
    accent: '#6366f1',
    surface: 'elevated',
    border_radius: 'medium',
    font_size: 'normal',
    dark_mode: 'auto',
  },
  on_tap: 'expand',
  show_actions: true,
  media_autoplay: false,
};

// ---------------------------------------------------------------------------
// Default ComponentConfig for uadp:transaction
// ---------------------------------------------------------------------------

export const transactionDefault: ComponentConfig = {
  uadp_type: 'uadp:transaction',
  config_version: '1.0',
  layout: 'row',
  density: 'compact',
  fields: [
    { field: 'merchant.name', visible: true, position: 'header', style: 'bold' },
    { field: 'amount', visible: true, position: 'header', style: 'accent', format: 'currency' },
    { field: 'category', visible: true, position: 'body', style: 'muted' },
    { field: 'ts', visible: true, position: 'footer', format: 'relative_time' },
    { field: 'status', visible: true, position: 'meta', style: 'muted' },
    { field: 'balance_after', visible: false, position: 'footer', format: 'currency' },
  ],
  theme: {
    accent: '#10b981',
    surface: 'default',
    border_radius: 'small',
    font_size: 'normal',
    dark_mode: 'auto',
  },
  on_tap: 'open_detail',
  show_actions: false,
  media_autoplay: false,
};

// ---------------------------------------------------------------------------
// Default ComponentConfig for uadp:article
// ---------------------------------------------------------------------------

export const articleDefault: ComponentConfig = {
  uadp_type: 'uadp:article',
  config_version: '1.0',
  layout: 'card',
  columns: 1,
  density: 'comfortable',
  fields: [
    { field: 'title', visible: true, position: 'header', style: 'bold' },
    { field: 'author.display_name', visible: true, position: 'header', style: 'muted' },
    { field: 'summary', visible: true, position: 'body', style: 'normal', format: 'truncate_200' },
    { field: 'ts', visible: true, position: 'footer', format: 'relative_time' },
    { field: 'read_time_s', visible: true, position: 'footer', style: 'muted' },
    { field: 'tags', visible: true, position: 'meta', style: 'accent' },
  ],
  theme: {
    accent: '#8b5cf6',
    surface: 'elevated',
    border_radius: 'medium',
    font_size: 'normal',
    dark_mode: 'auto',
  },
  on_tap: 'open_detail',
  show_actions: true,
  media_autoplay: false,
};

// ---------------------------------------------------------------------------
// Default ComponentConfig for unknown types (fallback)
// ---------------------------------------------------------------------------

export const unknownDefault: ComponentConfig = {
  uadp_type: 'uadp:unknown',
  config_version: '1.0',
  layout: 'card',
  density: 'comfortable',
  fields: [
    { field: 'label', visible: true, position: 'header', style: 'bold' },
    { field: 'ts', visible: true, position: 'footer', format: 'relative_time' },
  ],
  theme: {
    accent: '#6b7280',
    surface: 'default',
    border_radius: 'small',
    font_size: 'normal',
    dark_mode: 'auto',
  },
  on_tap: 'expand',
  show_actions: false,
  media_autoplay: false,
};

// ---------------------------------------------------------------------------
// Lookup map for all defaults
// ---------------------------------------------------------------------------

export const defaultConfigs: Record<string, ComponentConfig> = {
  'uadp:post': postDefault,
  'uadp:transaction': transactionDefault,
  'uadp:article': articleDefault,
  'uadp:unknown': unknownDefault,
};
