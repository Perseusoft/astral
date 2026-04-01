import type { ComponentConfig } from '@astral/uadp-core';

// ---------------------------------------------------------------------------
// Default ComponentConfig for uadp:post
// ---------------------------------------------------------------------------

export const postDefault: ComponentConfig = {
  uadp_type: 'uadp:post',
  config_version: '2.0',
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
  config_version: '2.0',
  layout: 'row',
  density: 'compact',
  fields: [
    { field: 'merchant.name', visible: true, position: 'header', style: 'bold' },
    { field: 'amount', visible: true, position: 'header', style: 'accent', format: 'money' },
    { field: 'category', visible: true, position: 'body', style: 'muted' },
    { field: 'ts', visible: true, position: 'footer', format: 'relative_time' },
    { field: 'status', visible: true, position: 'meta', style: 'muted' },
    { field: 'balance_after', visible: true, position: 'footer', format: 'money',
      show_when: "$.direction == 'out' && $.amount.value > 500" },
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
  config_version: '2.0',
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
// Default ComponentConfig for uadp:product
// ---------------------------------------------------------------------------

export const productDefault: ComponentConfig = {
  uadp_type: 'uadp:product',
  config_version: '2.0',
  layout: 'card',
  columns: 2,
  density: 'comfortable',
  fields: [
    { field: 'title', visible: true, position: 'header', style: 'bold' },
    { field: 'price', visible: true, position: 'header', style: 'accent', format: 'money' },
    { field: 'rating', visible: true, position: 'body', format: 'stars' },
    { field: 'review_count', visible: true, position: 'body', style: 'muted', format: 'number' },
    { field: 'seller.name', visible: true, position: 'footer', style: 'muted' },
  ],
  theme: {
    accent: '#f59e0b',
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
// Default ComponentConfig for uadp:media_post
// ---------------------------------------------------------------------------

export const mediaPostDefault: ComponentConfig = {
  uadp_type: 'uadp:media_post',
  config_version: '2.0',
  layout: 'card',
  columns: 3,
  density: 'compact',
  fields: [
    { field: 'author.display_name', visible: true, position: 'header', style: 'bold' },
    { field: 'caption', visible: true, position: 'body', style: 'normal', format: 'truncate_100' },
    { field: 'likes', visible: true, position: 'footer', style: 'muted', format: 'number' },
    { field: 'comments_count', visible: true, position: 'footer', style: 'muted', format: 'number' },
  ],
  theme: {
    accent: '#ec4899',
    surface: 'default',
    border_radius: 'medium',
    font_size: 'normal',
    dark_mode: 'auto',
  },
  on_tap: 'expand',
  show_actions: true,
  media_autoplay: false,
};

// ---------------------------------------------------------------------------
// Default ComponentConfig for uadp:search_result
// ---------------------------------------------------------------------------

export const searchResultDefault: ComponentConfig = {
  uadp_type: 'uadp:search_result',
  config_version: '2.0',
  layout: 'row',
  columns: 1,
  density: 'comfortable',
  fields: [
    { field: 'title', visible: true, position: 'header', style: 'accent' },
    { field: 'snippet', visible: true, position: 'body', style: 'normal' },
    { field: 'site_name', visible: true, position: 'footer', style: 'muted' },
    { field: 'url', visible: true, position: 'footer', style: 'muted' },
  ],
  theme: {
    accent: '#3b82f6',
    surface: 'default',
    border_radius: 'none',
    font_size: 'normal',
    dark_mode: 'auto',
  },
  on_tap: 'open_detail',
  show_actions: false,
  media_autoplay: false,
};

// ---------------------------------------------------------------------------
// Default ComponentConfig for uadp:account
// ---------------------------------------------------------------------------

export const accountDefault: ComponentConfig = {
  uadp_type: 'uadp:account',
  config_version: '2.0',
  layout: 'card',
  density: 'comfortable',
  fields: [
    { field: 'name', visible: true, position: 'header', style: 'bold' },
    { field: 'balance', visible: true, position: 'body', style: 'accent', format: 'money' },
    { field: 'iban_masked', visible: true, position: 'footer', style: 'muted' },
    { field: 'type', visible: true, position: 'meta', style: 'muted' },
    { field: 'status', visible: true, position: 'meta', style: 'muted' },
  ],
  theme: {
    accent: '#10b981',
    surface: 'elevated',
    border_radius: 'large',
    font_size: 'normal',
    dark_mode: 'auto',
  },
  on_tap: 'open_detail',
  show_actions: false,
  media_autoplay: false,
};

// ---------------------------------------------------------------------------
// Default ComponentConfig for uadp:web_result
// ---------------------------------------------------------------------------

export const webResultDefault: ComponentConfig = {
  uadp_type: 'uadp:web_result',
  config_version: '2.0',
  layout: 'row',
  columns: 1,
  density: 'comfortable',
  fields: [
    { field: 'title', visible: true, position: 'header', style: 'accent' },
    { field: 'snippet', visible: true, position: 'body', style: 'normal' },
    { field: 'source_domain', visible: true, position: 'footer', style: 'muted' },
  ],
  theme: {
    accent: '#3b82f6',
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
// Default ComponentConfig for unknown types (fallback)
// ---------------------------------------------------------------------------

export const unknownDefault: ComponentConfig = {
  uadp_type: 'uadp:unknown',
  config_version: '2.0',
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
// Default ComponentConfig for uadp:card
// ---------------------------------------------------------------------------

export const cardDefault: ComponentConfig = {
  uadp_type: 'uadp:card',
  config_version: '2.0',
  layout: 'card',
  density: 'comfortable',
  fields: [
    { field: 'last4', visible: true, position: 'header', style: 'bold' },
    { field: 'type', visible: true, position: 'meta', style: 'muted' },
    { field: 'status', visible: true, position: 'meta', style: 'accent' },
  ],
  theme: { accent: '#6366f1', surface: 'elevated', border_radius: 'large', font_size: 'normal', dark_mode: 'auto' },
  on_tap: 'open_detail', show_actions: false, media_autoplay: false,
};

// ---------------------------------------------------------------------------
// Default ComponentConfig for uadp:order
// ---------------------------------------------------------------------------

export const orderDefault: ComponentConfig = {
  uadp_type: 'uadp:order',
  config_version: '2.0',
  layout: 'card',
  density: 'compact',
  fields: [
    { field: 'status', visible: true, position: 'header', style: 'accent' },
    { field: 'total', visible: true, position: 'header', style: 'bold', format: 'money' },
    { field: 'placed_ts', visible: true, position: 'footer', format: 'relative_time' },
  ],
  theme: { accent: '#f59e0b', surface: 'elevated', border_radius: 'medium', font_size: 'normal', dark_mode: 'auto' },
  on_tap: 'open_detail', show_actions: false, media_autoplay: false,
};

// ---------------------------------------------------------------------------
// Default ComponentConfig for uadp:email
// ---------------------------------------------------------------------------

export const emailDefault: ComponentConfig = {
  uadp_type: 'uadp:email',
  config_version: '2.0',
  layout: 'row',
  density: 'compact',
  fields: [
    { field: 'from.name', visible: true, position: 'header', style: 'bold' },
    { field: 'subject', visible: true, position: 'body', style: 'normal' },
    { field: 'ts', visible: true, position: 'footer', format: 'relative_time' },
  ],
  theme: { accent: '#ef4444', surface: 'default', border_radius: 'small', font_size: 'normal', dark_mode: 'auto' },
  on_tap: 'open_detail', show_actions: false, media_autoplay: false,
};

// ---------------------------------------------------------------------------
// Default ComponentConfig for uadp:calendar_event
// ---------------------------------------------------------------------------

export const calendarEventDefault: ComponentConfig = {
  uadp_type: 'uadp:calendar_event',
  config_version: '2.0',
  layout: 'row',
  density: 'comfortable',
  fields: [
    { field: 'title', visible: true, position: 'header', style: 'bold' },
    { field: 'location', visible: true, position: 'body', style: 'muted' },
    { field: 'start_ts', visible: true, position: 'footer', format: 'date_abs' },
  ],
  theme: { accent: '#3b82f6', surface: 'default', border_radius: 'small', font_size: 'normal', dark_mode: 'auto' },
  on_tap: 'open_detail', show_actions: false, media_autoplay: false,
};

// ---------------------------------------------------------------------------
// Default ComponentConfig for uadp:playlist
// ---------------------------------------------------------------------------

export const playlistDefault: ComponentConfig = {
  uadp_type: 'uadp:playlist',
  config_version: '2.0',
  layout: 'card',
  density: 'comfortable',
  fields: [
    { field: 'name', visible: true, position: 'header', style: 'bold' },
    { field: 'owner.name', visible: true, position: 'header', style: 'muted' },
  ],
  theme: { accent: '#ec4899', surface: 'elevated', border_radius: 'medium', font_size: 'normal', dark_mode: 'auto' },
  on_tap: 'expand', show_actions: false, media_autoplay: false,
};

// ---------------------------------------------------------------------------
// Default ComponentConfig for uadp:conversation
// ---------------------------------------------------------------------------

export const conversationDefault: ComponentConfig = {
  uadp_type: 'uadp:conversation',
  config_version: '2.0',
  layout: 'row',
  density: 'compact',
  fields: [
    { field: 'name', visible: true, position: 'header', style: 'bold' },
    { field: 'last_message.body', visible: true, position: 'body', style: 'muted' },
  ],
  theme: { accent: '#10b981', surface: 'default', border_radius: 'small', font_size: 'normal', dark_mode: 'auto' },
  on_tap: 'open_detail', show_actions: false, media_autoplay: false,
};

// ---------------------------------------------------------------------------
// Default ComponentConfig for uadp:place
// ---------------------------------------------------------------------------

export const placeDefault: ComponentConfig = {
  uadp_type: 'uadp:place',
  config_version: '2.0',
  layout: 'card',
  density: 'comfortable',
  fields: [
    { field: 'name', visible: true, position: 'header', style: 'bold' },
    { field: 'category', visible: true, position: 'body', style: 'accent' },
    { field: 'rating', visible: true, position: 'footer', format: 'stars' },
  ],
  theme: { accent: '#14b8a6', surface: 'elevated', border_radius: 'medium', font_size: 'normal', dark_mode: 'auto' },
  on_tap: 'open_detail', show_actions: false, media_autoplay: false,
};

// ---------------------------------------------------------------------------
// Lookup map for all defaults
// ---------------------------------------------------------------------------

export const defaultConfigs: Record<string, ComponentConfig> = {
  'uadp:post': postDefault,
  'uadp:thread': postDefault,
  'uadp:link_post': postDefault,
  'uadp:transaction': transactionDefault,
  'uadp:article': articleDefault,
  'uadp:wiki_article': articleDefault,
  'uadp:breaking_news': articleDefault,
  'uadp:news_feed': articleDefault,
  'uadp:product': productDefault,
  'uadp:media_post': mediaPostDefault,
  'uadp:reel': mediaPostDefault,
  'uadp:story': mediaPostDefault,
  'uadp:search_result': searchResultDefault,
  'uadp:knowledge_panel': searchResultDefault,
  'uadp:featured_snippet': searchResultDefault,
  'uadp:web_result': webResultDefault,
  'uadp:account': accountDefault,
  'uadp:card': cardDefault,
  'uadp:order': orderDefault,
  'uadp:booking': orderDefault,
  'uadp:email': emailDefault,
  'uadp:calendar_event': calendarEventDefault,
  'uadp:playlist': playlistDefault,
  'uadp:conversation': conversationDefault,
  'uadp:message': conversationDefault,
  'uadp:inbox_summary': conversationDefault,
  'uadp:place': placeDefault,
  'uadp:route': placeDefault,
  'uadp:transport': placeDefault,
  'uadp:unknown': unknownDefault,
};
