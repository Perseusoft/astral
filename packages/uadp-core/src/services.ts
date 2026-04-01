/** Canonical UADP service registry — single source of truth for all service metadata. */

export interface UadpServiceDef {
  id: string;
  label: string;
  port: number;
  color: string;
  category: string;
  description: string;
  keywords: string[];
}

// Port order matches Rust COSMOS_SERVICES in mind.rs — this is the source of truth.
export const UADP_SERVICES: UadpServiceDef[] = [
  { id: 'nova',    label: 'Social',   port: 4001, color: '#3b82f6', category: 'social',         description: 'Social media posts, tweets, timelines, user feeds',                   keywords: ['tweet', 'tweets', 'post', 'posts', 'social', 'feed', 'timeline', 'trending', 'people', 'opinion'] },
  { id: 'pulse',   label: 'Visual',   port: 4002, color: '#fb923c', category: 'visual_social',  description: 'Visual social: photos, reels, stories, Instagram-like',                keywords: ['photo', 'photos', 'reel', 'reels', 'story', 'stories', 'instagram', 'image', 'picture'] },
  { id: 'orbit',   label: 'Banking',  port: 4003, color: '#34d399', category: 'banking',        description: 'Banking: accounts, balances, transactions, transfers',                 keywords: ['saving', 'savings', 'account', 'balance', 'bank', 'transaction', 'money', 'finance', 'spent'] },
  { id: 'zinc',    label: 'Payments', port: 4004, color: '#a78bfa', category: 'payments',       description: 'Payments: send money, payment history, wallets',                       keywords: ['payment', 'pay', 'wallet', 'transfer', 'send money', 'venmo', 'zelle'] },
  { id: 'market',  label: 'Shopping', port: 4005, color: '#f59e0b', category: 'commerce',       description: 'Shopping: products, prices, reviews, purchases',                       keywords: ['product', 'products', 'shop', 'shopping', 'price', 'buy', 'purchase', 'deal', 'cheap', 'expensive', 'compare', 'amazon'] },
  { id: 'stream',  label: 'Video',    port: 4006, color: '#ef4444', category: 'video',          description: 'Video: search videos, trending, tutorials, watch',                     keywords: ['video', 'videos', 'watch', 'stream', 'youtube', 'tutorial', 'review', 'unboxing', 'clip'] },
  { id: 'echo',    label: 'Email',    port: 4007, color: '#818cf8', category: 'messaging',      description: 'Email: inbox, messages, send email, folders',                          keywords: ['email', 'emails', 'mail', 'inbox', 'message', 'compose', 'send', 'write'] },
  { id: 'herald',  label: 'News',     port: 4008, color: '#2dd4bf', category: 'news',           description: 'News: articles, blogs, headlines, topics',                             keywords: ['news', 'article', 'blog', 'blogs', 'headline', 'read', 'reading', 'press', 'journal', 'magazine'] },
  { id: 'lyra',    label: 'Music',    port: 4009, color: '#ec4899', category: 'music',          description: 'Music: songs, playlists, albums, artists',                             keywords: ['music', 'song', 'songs', 'playlist', 'album', 'artist', 'listen', 'hear', 'band', 'track'] },
  { id: 'vortex',  label: 'Cloud',    port: 4010, color: '#c084fc', category: 'cloud',          description: 'Cloud storage: files, folders, documents',                             keywords: ['file', 'files', 'folder', 'document', 'cloud', 'storage', 'drive', 'upload', 'download'] },
  { id: 'beacon',  label: 'Alerts',   port: 4011, color: '#22d3ee', category: 'alerts',         description: 'Alerts: notifications, reminders, location alerts',                    keywords: ['alert', 'notification', 'reminder', 'notify'] },
  { id: 'compass', label: 'Maps',     port: 4012, color: '#a3e635', category: 'maps',           description: 'Maps: directions, places, navigation, restaurants nearby',             keywords: ['map', 'maps', 'direction', 'place', 'navigate', 'nearby', 'location', 'where', 'route', 'taxi', 'uber', 'ride'] },
  { id: 'flame',   label: 'Food',     port: 4013, color: '#f97316', category: 'food',           description: 'Food delivery: restaurants, menus, orders',                            keywords: ['food', 'restaurant', 'menu', 'order', 'delivery', 'eat', 'hungry', 'lunch', 'dinner', 'pizza'] },
  { id: 'atlas',   label: 'Travel',   port: 4014, color: '#38bdf8', category: 'calendar',       description: 'Calendar: events, schedule, travel planning',                          keywords: ['calendar', 'event', 'schedule', 'travel', 'plan', 'meeting', 'appointment', 'trip', 'flight'] },
];

/** Lookup a service by ID. */
export const SERVICE_BY_ID: Record<string, UadpServiceDef> = Object.fromEntries(
  UADP_SERVICES.map(s => [s.id, s])
);

/** Service ID → port mapping. */
export const SERVICE_PORTS: Record<string, number> = Object.fromEntries(
  UADP_SERVICES.map(s => [s.id, s.port])
);

/** Service ID → color mapping. */
export const SERVICE_COLORS: Record<string, string> = Object.fromEntries(
  UADP_SERVICES.map(s => [s.id, s.color])
);

/** All service IDs. */
export const SERVICE_IDS: string[] = UADP_SERVICES.map(s => s.id);
