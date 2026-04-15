import { createStore, produce } from 'solid-js/store';
import { SERVICE_BY_ID } from '@astral/uadp-core';

export interface DataItem {
  id: string;
  serviceId: string;
  uadpType: string;
  data: Record<string, unknown>;
  receivedAt: number;
}

export interface RenderHints {
  category?: string;
  default_view?: string;
  thumbnail_display?: string;
  video_card?: string;
  duration_format?: string;
  currency_format?: string;
  transaction_list?: string;
  product_grid?: string;
  track_card?: string;
  playlist_card?: string;
  date_format?: string;
  image_display?: string;
  price_highlight?: string;
  description?: string;
  [key: string]: unknown;
}

export interface FloatingPanel {
  id: string;
  serviceId: string;
  title: string;
  items: DataItem[];
  viewMode: 'list' | 'cards' | 'carousel' | 'table';
  hints: RenderHints;
  x: number;
  y: number;
  width: number;
  height: number;
  minimized: boolean;
  zIndex: number;
}

export interface DataState {
  panels: FloatingPanel[];
  nextZ: number;
}

function createDataStore() {
  const [state, setState] = createStore<DataState>({
    panels: [],
    nextZ: 10,
  });

  function addRawData(serviceId: string, data: unknown, hints?: RenderHints) {
    const items = extractItems(serviceId, data);
    if (items.length === 0) return;

    const renderHints: RenderHints = hints || {};

    // Find existing panel for this service — replace items (don't accumulate duplicates)
    const existing = state.panels.find(p => p.serviceId === serviceId);
    if (existing) {
      const newDataIds = new Set(items.map(i => (i.data as any).id || i.id));
      const kept = existing.items.filter(old => !newDataIds.has((old.data as any).id || old.id));
      setState('panels', p => p.id === existing.id, 'items', [...items, ...kept]);
      // Update hints if new ones provided
      if (hints) setState('panels', p => p.id === existing.id, 'hints', renderHints);
    } else {
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
      const defaultW = Math.max(360, Math.min(480, Math.round(vw * 0.32)));
      const defaultH = Math.max(320, Math.min(720, Math.round(vh * 0.72)));
      const pos = findEmptySlot(state.panels, defaultW, defaultH);
      const panel: FloatingPanel = {
        id: `panel-${serviceId}-${Date.now()}`,
        serviceId,
        title: SERVICE_BY_ID[serviceId]?.label || serviceId.charAt(0).toUpperCase() + serviceId.slice(1),
        items,
        viewMode: hintsToViewMode(renderHints, items),
        hints: renderHints,
        x: pos.x,
        y: pos.y,
        width: defaultW,
        height: defaultH,
        minimized: false,
        zIndex: state.nextZ,
      };
      setState('panels', prev => [...prev, panel]);
      setState('nextZ', z => z + 1);
    }
  }

  function bringToFront(panelId: string) {
    setState('panels', p => p.id === panelId, 'zIndex', state.nextZ);
    setState('nextZ', z => z + 1);
  }

  function movePanel(panelId: string, x: number, y: number) {
    setState('panels', p => p.id === panelId, produce(p => { p.x = x; p.y = y; }));
  }

  function resizePanel(panelId: string, w: number, h: number) {
    setState('panels', p => p.id === panelId, produce(p => { p.width = Math.max(280, w); p.height = Math.max(200, h); }));
  }

  function toggleMinimize(panelId: string) {
    setState('panels', p => p.id === panelId, 'minimized', m => !m);
  }

  function closePanel(panelId: string) {
    setState('panels', prev => prev.filter(p => p.id !== panelId));
  }

  function setViewMode(panelId: string, mode: FloatingPanel['viewMode']) {
    setState('panels', p => p.id === panelId, 'viewMode', mode);
  }

  function clear() {
    setState('panels', []);
  }

  return {
    get panels() { return state.panels; },
    addRawData,
    bringToFront,
    movePanel,
    resizePanel,
    toggleMinimize,
    closePanel,
    setViewMode,
    clear,
    // Legacy compat
    get items() { return state.panels.flatMap(p => p.items); },
    get filter() { return null; },
    get filteredItems() { return state.panels.flatMap(p => p.items); },
    setFilter(_id: string | null) {},
  };
}

function extractItems(serviceId: string, data: unknown): DataItem[] {
  const wrap = (arr: unknown[]): DataItem[] => arr.map((r: any, i) => ({
    id: `${serviceId}-${Date.now()}-${i}`,
    serviceId,
    uadpType: r?.uadp_type || detectType(r),
    data: r as Record<string, unknown>,
    receivedAt: Date.now(),
  }));

  if (Array.isArray(data)) return wrap(data);
  if (typeof data === 'object' && data !== null) {
    const obj = data as Record<string, unknown>;
    for (const key of ['items', 'posts', 'videos', 'tracks', 'products', 'transactions', 'accounts', 'emails', 'results', 'data', 'content', 'feed']) {
      if (Array.isArray(obj[key])) return wrap(obj[key] as unknown[]);
    }
    return wrap([data]);
  }
  return [];
}

function detectType(d: any): string {
  if (!d || typeof d !== 'object') return 'unknown';
  if (d.uadp_type) return d.uadp_type;
  if (d.video_url || d.stream_url) return 'video';
  if (d.amount !== undefined || d.balance !== undefined) return 'transaction';
  if (d.body && d.author) return 'post';
  if (d.title && d.artist) return 'track';
  if (d.price !== undefined) return 'product';
  if (d.subject && d.sender) return 'email';
  return 'generic';
}

/** Find an empty slot on the canvas that doesn't overlap existing panels */
function findEmptySlot(panels: FloatingPanel[], w: number, h: number): { x: number; y: number } {
  // Canvas area (approximate — leave room for topbar/inputbar/chat sidebar)
  const canvasW = Math.max(window.innerWidth - 310, 600); // 280 chat + 30 padding
  const canvasH = Math.max(window.innerHeight - 180, 400); // topbar + inputbar
  const pad = 16; // gap between panels

  // Try grid positions — scan left-to-right, top-to-bottom
  for (let y = 10; y + h < canvasH; y += 40) {
    for (let x = 10; x + w < canvasW; x += 40) {
      const candidate = { x, y, w, h };
      const overlaps = panels.some(p => {
        if (p.minimized) return false;
        return !(
          candidate.x + candidate.w + pad < p.x ||
          p.x + p.width + pad < candidate.x ||
          candidate.y + candidate.h + pad < p.y ||
          p.y + p.height + pad < candidate.y
        );
      });
      if (!overlaps) return { x, y };
    }
  }

  // Fallback: cascade from last panel
  const last = panels[panels.length - 1];
  if (last) {
    return { x: (last.x + 40) % Math.max(canvasW - w, 100), y: (last.y + 40) % Math.max(canvasH - h, 100) };
  }
  return { x: 20, y: 20 };
}

/** Use service hints to pick the best view mode — driven by manifest, not hardcoded */
function hintsToViewMode(hints: RenderHints, _items: DataItem[]): FloatingPanel['viewMode'] {
  const dv = hints.default_view;
  if (dv === 'timeline' || dv === 'list') return 'list';
  if (dv === 'grid' || dv === 'cards') return 'cards';
  if (dv === 'carousel') return 'carousel';
  if (dv === 'table') return 'table';
  // Default to list — the FloatingPanel will auto-render based on content type anyway
  return 'list';
}

export const dataStore = createDataStore();
