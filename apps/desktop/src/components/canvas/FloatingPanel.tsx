import { type Component, Show, For, createSignal, createMemo, createEffect, onCleanup } from 'solid-js';
import type { FloatingPanel as PanelType, DataItem } from '../../store/data';
import { dataStore } from '../../store/data';
import { cartStore } from '../../store/cart';
import { t } from '../../i18n';
import { isTauri } from '../../lib/platform';
import { SERVICE_COLORS } from '@astral/uadp-core';
import { AstralComponent, resolveComponent, UnknownComponent, defaultConfigs } from '@astral/uadp-renderer';

interface Props { panel: PanelType }

const FloatingPanel: Component<Props> = (props) => {
  const [dragging, setDragging] = createSignal(false);
  const [resizing, setResizing] = createSignal(false);
  const [maximized, setMaximized] = createSignal(false);
  const [searchOpen, setSearchOpen] = createSignal(false);
  const [searchQuery, setSearchQuery] = createSignal('');
  let dragStart = { x: 0, y: 0, px: 0, py: 0 };
  let resizeStart = { x: 0, y: 0, w: 0, h: 0 };
  let savedPos = { x: 0, y: 0, w: 0, h: 0 };
  let searchRef: HTMLInputElement | undefined;
  let cleanupDrag: (() => void) | null = null;
  let cleanupResize: (() => void) | null = null;

  onCleanup(() => {
    if (cleanupDrag) cleanupDrag();
    if (cleanupResize) cleanupResize();
  });

  const color = () => SERVICE_COLORS[props.panel.serviceId] || '#FF7A3D';

  // Filter items by search query
  const filteredItems = createMemo(() => {
    const q = searchQuery().toLowerCase().trim();
    if (!q) return props.panel.items;
    return props.panel.items.filter(item => {
      const d = item.data;
      const text = [
        d.title, d.name, d.label, d.body, d.content, d.caption,
        d.description, d.subject, d.summary, d.headline,
        typeof d.artist === 'object' ? (d.artist as any)?.name : d.artist,
        typeof d.author === 'object' ? (d.author as any)?.name || (d.author as any)?.handle : d.author,
        typeof d.channel === 'object' ? (d.channel as any)?.name : d.channel,
        typeof d.album === 'object' ? (d.album as any)?.name : d.album,
        ...(Array.isArray(d.tags) ? d.tags as string[] : []),
        d.category, d.merchant_name, d.merchant,
      ].filter(Boolean).join(' ').toLowerCase();
      return text.includes(q);
    });
  });

  // Auto-detect content type from data
  // Content type driven by UADP type + hints — zero hardcoded service IDs
  const contentType = createMemo(() => {
    const items = props.panel.items;
    if (items.length === 0) return 'empty';
    const hints = props.panel.hints;
    const category = (hints.category || '') as string;

    // 0. Detect from uadp_type directly (most reliable)
    const uType = items[0]?.uadpType;
    if (uType === 'uadp:video') return 'video';
    if (uType === 'uadp:product') return 'product';
    if (uType === 'uadp:media_post' || uType === 'uadp:reel' || uType === 'uadp:story') return 'pulse';

    // 1. Category from manifest (most reliable — the service tells us what it is)
    if (category.includes('banking') || category.includes('finance')) return 'finance';
    if (category.includes('music') || category.includes('audio')) return 'music';
    if (category.includes('visual_social') || category.includes('instagram') || category.includes('tiktok')) return 'pulse';
    if (category.includes('video') || category.includes('stream')) return 'video';
    if (category.includes('social') || category.includes('reading_social') || category.includes('twitter')) return 'social';
    if (category.includes('commerce') || category.includes('shop') || category.includes('market')) return 'product';
    if (category.includes('messag') || category.includes('email') || category.includes('chat')) return 'email';
    if (category.includes('news') || category.includes('blog') || category.includes('article')) return 'article';

    // 2. Rendering hints (secondary signal)
    if (hints.track_card || hints.playlist_card) return 'music';
    if (hints.video_card || hints.thumbnail_display === 'prominent') return 'video';
    if (hints.transaction_list || hints.currency_format) return 'finance';
    if (hints.product_grid || hints.price_highlight) return 'product';

    // 3. Last resort: detect from data shape (unknown services without hints)
    const d = items[0].data;
    if (d.balance !== undefined) return 'finance';
    if (d.artist || d.album) return 'music';
    if (d.saves !== undefined || d.media_type) return 'pulse';
    if (d.youtube_url || (d.channel && d.views !== undefined)) return 'video';
    if (d.body && d.author) return 'social';
    if (d.price !== undefined) return 'product';
    if (d.subject && d.sender) return 'email';
    if (d.body_md || d.headline) return 'article';
    return 'generic';
  });

  function onDragStart(e: MouseEvent) {
    if (maximized()) return;
    e.preventDefault();
    dataStore.bringToFront(props.panel.id);
    setDragging(true);
    dragStart = { x: e.clientX, y: e.clientY, px: props.panel.x, py: props.panel.y };
    const onMove = (ev: MouseEvent) => dataStore.movePanel(props.panel.id, dragStart.px + ev.clientX - dragStart.x, dragStart.py + ev.clientY - dragStart.y);
    const onUp = () => { setDragging(false); window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); cleanupDrag = null; };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    cleanupDrag = () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
  }

  function onResizeStart(e: MouseEvent) {
    e.preventDefault(); e.stopPropagation(); setResizing(true);
    resizeStart = { x: e.clientX, y: e.clientY, w: props.panel.width, h: props.panel.height };
    const onMove = (ev: MouseEvent) => dataStore.resizePanel(props.panel.id, resizeStart.w + ev.clientX - resizeStart.x, resizeStart.h + ev.clientY - resizeStart.y);
    const onUp = () => { setResizing(false); window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); cleanupResize = null; };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    cleanupResize = () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
  }

  function toggleMaximize() {
    if (maximized()) {
      dataStore.movePanel(props.panel.id, savedPos.x, savedPos.y);
      dataStore.resizePanel(props.panel.id, savedPos.w, savedPos.h);
      setMaximized(false);
    } else {
      savedPos = { x: props.panel.x, y: props.panel.y, w: props.panel.width, h: props.panel.height };
      dataStore.movePanel(props.panel.id, 0, 0);
      dataStore.resizePanel(props.panel.id, window.innerWidth - 290, window.innerHeight - 140);
      dataStore.bringToFront(props.panel.id);
      setMaximized(true);
    }
  }

  return (
    <div style={{
      position: 'absolute',
      left: `${props.panel.x}px`, top: `${props.panel.y}px`,
      width: `${props.panel.width}px`,
      height: props.panel.minimized ? '36px' : `${props.panel.height}px`,
      "z-index": props.panel.zIndex,
      background: 'var(--bg)', border: `1px solid ${maximized() ? color() + '40' : 'var(--border-default)'}`,
      "border-radius": maximized() ? '0' : '10px',
      overflow: 'hidden', display: 'flex', "flex-direction": 'column',
      "box-shadow": maximized() ? 'none' : '0 8px 32px rgba(0,0,0,0.5)',
      transition: dragging() || resizing() ? 'none' : 'height 0.15s ease',
    }}
      class="animate-scale-in"
      onMouseDown={() => dataStore.bringToFront(props.panel.id)}
    >

      {/* Header */}
      <div onMouseDown={onDragStart} style={{
        height: '36px', "flex-shrink": '0', display: 'flex', "align-items": 'center', "justify-content": 'space-between',
        padding: '0 10px', background: 'var(--surface-1)',
        "border-bottom": props.panel.minimized ? 'none' : '1px solid var(--border-subtle)',
        cursor: maximized() ? 'default' : 'grab', "user-select": 'none',
      }}>
        <div style={{ display: 'flex', "align-items": 'center', gap: '8px' }}>
          <div style={{ width: '8px', height: '8px', "border-radius": '50%', background: color() }} />
          <span style={{ "font-size": '12px', "font-weight": '500', color: 'var(--text-secondary)' }}>{props.panel.title}</span>
          <span class="mono" style={{ "font-size": '10px', color: 'var(--text-ghost)' }}>
            {searchQuery() ? `${filteredItems().length}/${props.panel.items.length}` : props.panel.items.length}
          </span>
        </div>
        <div style={{ display: 'flex', "align-items": 'center', gap: '2px' }}>
          {/* Service indicator */}
          <div class="icon-btn" style={{ width: '20px', height: '20px', opacity: '0.5', cursor: 'default' }} title={props.panel.serviceId}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke={color()} stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
              <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" />
              <path d="M8 7h6" /><path d="M8 11h4" />
            </svg>
          </div>
          <HdrBtn aria-label="Search" onClick={() => { setSearchOpen(o => !o); setTimeout(() => searchRef?.focus(), 50); }}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
          </HdrBtn>
          <HdrBtn aria-label="Minimize panel" onClick={() => dataStore.toggleMinimize(props.panel.id)}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 12h14"/></svg>
          </HdrBtn>
          <HdrBtn aria-label="Maximize panel" onClick={toggleMaximize}>
            {maximized()
              ? <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/></svg>
              : <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>
            }
          </HdrBtn>
          <HdrBtn aria-label="Close panel" onClick={() => dataStore.closePanel(props.panel.id)}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6 6 18M6 6l12 12"/></svg>
          </HdrBtn>
        </div>
      </div>

      {/* Search bar */}
      <Show when={searchOpen() && !props.panel.minimized}>
        <div style={{
          display: 'flex', "align-items": 'center', gap: '6px',
          padding: '4px 10px', "border-bottom": '1px solid var(--border-subtle)',
          background: 'var(--surface-1)',
        }}>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--text-ghost)" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
          <input
            ref={searchRef}
            type="text"
            placeholder="Filter results..."
            value={searchQuery()}
            onInput={(e) => setSearchQuery(e.currentTarget.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') { setSearchQuery(''); setSearchOpen(false); } }}
            style={{
              flex: '1', background: 'transparent', border: 'none', outline: 'none',
              color: 'var(--text-primary)', "font-size": '11px', "font-family": 'inherit',
            }}
          />
          <Show when={searchQuery()}>
            <button class="icon-btn" onClick={() => setSearchQuery('')} style={{ width: '18px', height: '18px' }}>
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6 6 18M6 6l12 12"/></svg>
            </button>
          </Show>
        </div>
      </Show>

      {/* Body — auto-renders based on content type */}
      {/* Music and video panels use display:none instead of unmount to keep playback alive when minimized */}
      <Show when={!props.panel.minimized || contentType() === 'music' || contentType() === 'video'}>
        <div style={{ display: props.panel.minimized ? 'none' : 'flex', "flex-direction": 'column', flex: '1', overflow: 'hidden' }}>
        {/* No results + ask Astral */}
        <Show when={contentType() !== 'video' && searchQuery() && filteredItems().length === 0}>
          <div style={{
            display: 'flex', "flex-direction": 'column', "align-items": 'center', "justify-content": 'center',
            padding: '24px 16px', gap: '8px',
          }}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="var(--text-ghost)" stroke-width="1.5" style={{ opacity: '0.5' }}><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
            <span style={{ "font-size": '12px', color: 'var(--text-muted)' }}>No results for "{searchQuery()}"</span>
            <button
              onClick={() => {
                const text = `search ${props.panel.title.toLowerCase()} for ${searchQuery()}`;
                window.dispatchEvent(new CustomEvent('astral:submit-query', { detail: { text } }));
                setSearchQuery('');
                setSearchOpen(false);
              }}
              style={{
                padding: '6px 14px', "border-radius": '20px',
                background: `${color()}15`, border: `1px solid ${color()}30`,
                color: color(), cursor: 'pointer', "font-size": '11px', "font-weight": '500',
                transition: 'all 150ms ease',
              }}
              onMouseEnter={(e) => { e.currentTarget.style.background = `${color()}25`; }}
              onMouseLeave={(e) => { e.currentTarget.style.background = `${color()}15`; }}
            >
              Ask Astral to search for "{searchQuery()}" →
            </button>
          </div>
        </Show>

        {/* Video layout handles its own filtering — always show it */}
        <Show when={contentType() === 'video'}>
          <div style={{ flex: '1', overflow: 'hidden', display: 'flex', "flex-direction": 'column' }}>
            <VideoLayout items={props.panel.items} filterQuery={searchQuery()} color={color()} />
          </div>
        </Show>

        <Show when={contentType() !== 'video' && (!searchQuery() || filteredItems().length > 0)}>
        <div style={{ flex: '1', overflow: 'auto' }}>
          {/* Music uses legacy layout (playback state management) */}
          <Show when={contentType() === 'music'}><MusicLayout items={filteredItems()} color={color()} panelId={props.panel.id} /></Show>

          {/* All other types: use AstralComponent ONLY when a real renderer exists, otherwise legacy layouts */}
          <Show when={contentType() !== 'music'}>
            {(() => {
              const items = filteredItems();
              // Check if the first item has a uadp_type with a REAL registered component (not UnknownComponent)
              const uadpType = items.length > 0 ? items[0].uadpType : null;
              const hasRegisteredRenderer = uadpType ? resolveComponent(uadpType) !== UnknownComponent : false;

              if (hasRegisteredRenderer) {
                return (
                  <div style={{ display: 'flex', "flex-direction": 'column', gap: '8px', padding: '8px' }}>
                    <For each={items}>
                      {(item) => {
                        const uadpObj = {
                          ...item.data,
                          uadp_type: item.uadpType,
                          id: item.data.id as string ?? item.id,
                          ts: item.data.ts as number ?? item.receivedAt,
                          label: (item.data.label ?? item.data.title ?? item.data.name ?? item.data.subject ?? '') as string,
                        };
                        const itemConfig = defaultConfigs[item.uadpType] ?? defaultConfigs['uadp:unknown'];
                        const themedConfig = { ...itemConfig, theme: { ...itemConfig.theme, accent: color() } };
                        return <AstralComponent data={uadpObj as any} config={themedConfig} />;
                      }}
                    </For>
                  </div>
                );
              }

              // Fallback to legacy layouts — these already work well for video, finance, etc.
              return (
                <>
                  <Show when={contentType() === 'finance'}><FinanceLayout items={items} color={color()} /></Show>
                  <Show when={contentType() === 'pulse'}><PulseLayout items={items} color={color()} /></Show>
                  <Show when={contentType() === 'social'}><SocialLayout items={items} color={color()} /></Show>
                  <Show when={contentType() === 'product'}><ProductLayout items={items} color={color()} /></Show>
                  <Show when={contentType() === 'email' || contentType() === 'article'}><ArticleLayout items={items} color={color()} /></Show>
                  <Show when={contentType() === 'generic' || contentType() === 'empty'}><GenericLayout items={items} color={color()} /></Show>
                </>
              );
            })()}
          </Show>
        </div>
        </Show>

        <Show when={!maximized()}>
          <div onMouseDown={onResizeStart} style={{ position: 'absolute', right: '0', bottom: '0', width: '16px', height: '16px', cursor: 'se-resize' }}>
            <svg width="10" height="10" viewBox="0 0 10 10" style={{ position: 'absolute', right: '3px', bottom: '3px', opacity: 0.3 }}>
              <path d="M9 1v8H1" fill="none" stroke="var(--text-ghost)" stroke-width="1" />
            </svg>
          </div>
        </Show>
        </div>
      </Show>
    </div>
  );
};

// ============ Header button ============
const HdrBtn: Component<{ onClick: () => void; children: any; 'aria-label'?: string }> = (props) => (
  <button class="icon-btn" aria-label={props['aria-label']} onMouseDown={(e: MouseEvent) => e.stopPropagation()} onClick={props.onClick} style={{
    width: '22px', height: '22px', "font-size": '11px',
  }}>{props.children}</button>
);

// ============ VIDEO LAYOUT — Player + Scrollable list ============
// Architecture: The player (top) is completely independent from the list (bottom).
// Searching/filtering the list does NOT affect the playing video.
// Clicking a video in the list selects it as the active video and starts playback.
const VideoLayout: Component<{ items: DataItem[]; filterQuery?: string; color: string }> = (props) => {
  // The currently selected video — stored as a stable reference, NOT an index into filtered list
  const [activeVideo, setActiveVideo] = createSignal<DataItem>(props.items[0]);

  // Filter the list based on panel search — player is NOT affected
  const listItems = createMemo(() => {
    const q = (props.filterQuery || '').toLowerCase().trim();
    if (!q) return props.items;
    return props.items.filter(item => {
      const d = item.data;
      return [s(d.title), s(d.label), s(d.description), chName(d)]
        .filter(Boolean).join(' ').toLowerCase().includes(q);
    });
  });
  const [playing, setPlaying] = createSignal(false);
  const [playerKey, setPlayerKey] = createSignal(0); // force iframe remount on video change

  const chName = (d: Record<string, unknown>) => {
    const ch = d.channel; if (typeof ch === 'object' && ch) return s((ch as any).name) || ''; return '';
  };

  const ytId = (item: DataItem) => {
    const d = item.data;
    const yt = s(d.youtube_url);
    if (yt) { const m = yt.match(/(?:youtube\.com\/(?:watch\?v=|embed\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/); if (m) return m[1]; }
    const id = s(d.id); const parts = id.split(':'); const last = parts[parts.length - 1];
    if (last && /^[a-zA-Z0-9_-]{11}$/.test(last)) return last;
    return '';
  };

  // Check if a video is playable (has a valid YouTube ID or stream URL)
  const isPlayable = (item: DataItem) => !!ytId(item) || !!s(item.data.stream_url) || !!s(item.data.video_url);

  const fmtDur = (secs: unknown) => {
    const n = Number(secs || 0); if (!n) return '';
    const m = Math.floor(n / 60); const sec = n % 60;
    return m >= 60 ? `${Math.floor(m/60)}:${String(m%60).padStart(2,'0')}:${String(sec).padStart(2,'0')}` : `${m}:${String(sec).padStart(2,'0')}`;
  };

  // Select a video and start playing
  const selectVideo = (item: DataItem) => {
    setActiveVideo(item);
    setPlaying(true);
    setPlayerKey(k => k + 1);
  };

  return (
    <div style={{ display: 'flex', "flex-direction": 'column', height: '100%' }}>
      {/* ─── PLAYER AREA (fixed, never affected by search) ─── */}
      <Show when={activeVideo()}>
        <div style={{ "flex-shrink": '0', background: '#000' }}>
          {/* Playing state with YouTube embed */}
          <Show when={playing() && ytId(activeVideo())}>
            <div style={{ position: 'relative' }}>
              <iframe
                data-key={playerKey()}
                src={`https://www.youtube.com/embed/${ytId(activeVideo())}?autoplay=1&rel=0&modestbranding=1`}
                style={{ width: '100%', "aspect-ratio": '16/9', border: 'none' }}
                allow="autoplay; encrypted-media; fullscreen"
                allowfullscreen
              />
              <button class="icon-btn" onClick={() => setPlaying(false)} style={{
                position: 'absolute', top: '6px', right: '6px', width: '28px', height: '28px',
                "border-radius": '50%', background: 'rgba(0,0,0,0.7)',
              }}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6 6 18M6 6l12 12"/></svg>
              </button>
            </div>
          </Show>
          {/* Thumbnail state — clickable to play (YouTube) or static preview (non-YouTube) */}
          <Show when={!playing() || !ytId(activeVideo())}>
            <div style={{ position: 'relative', cursor: isPlayable(activeVideo()) ? 'pointer' : 'default' }} onClick={() => {
              if (ytId(activeVideo())) setPlaying(true);
            }}>
              <img src={s(activeVideo().data.thumbnail_url)} style={{ width: '100%', "aspect-ratio": '16/9', "object-fit": 'cover', display: 'block' }} />
              <div style={{ position: 'absolute', inset: '0', display: 'flex', "align-items": 'center', "justify-content": 'center', background: 'rgba(0,0,0,0.3)' }}>
                <Show when={isPlayable(activeVideo())} fallback={
                  <div style={{ padding: '6px 14px', "border-radius": '8px', background: 'rgba(0,0,0,0.7)', display: 'flex', "align-items": 'center', gap: '6px' }}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                    <span style={{ color: 'var(--text-muted)', "font-size": '11px' }}>Preview only</span>
                  </div>
                }>
                  <div style={{ width: '48px', height: '48px', "border-radius": '50%', background: props.color, display: 'flex', "align-items": 'center', "justify-content": 'center', "box-shadow": `0 4px 20px ${props.color}60`, transition: 'transform 200ms ease' }}
                    onMouseEnter={(e) => e.currentTarget.style.transform = 'scale(1.1)'}
                    onMouseLeave={(e) => e.currentTarget.style.transform = 'scale(1)'}>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="var(--text-primary)" stroke="none"><polygon points="5 3 19 12 5 21 5 3"/></svg>
                  </div>
                </Show>
              </div>
              <Show when={activeVideo().data.duration_seconds}>
                <span class="mono" style={{ position: 'absolute', bottom: '8px', right: '8px', "font-size": '11px', padding: '2px 8px', "border-radius": '4px', background: 'rgba(0,0,0,0.8)', color: 'var(--text-primary)' }}>
                  {fmtDur(activeVideo().data.duration_seconds)}
                </span>
              </Show>
            </div>
          </Show>
          {/* Now playing info */}
          <div style={{ padding: '8px 12px', "border-bottom": '1px solid rgba(255,255,255,0.06)' }}>
            <div style={{ "font-size": '13px', "font-weight": '600', color: 'var(--text-primary)', "line-height": '1.3' }}>{s(activeVideo().data.title) || s(activeVideo().data.label)}</div>
            <div style={{ display: 'flex', gap: '8px', "margin-top": '3px', "font-size": '11px', color: 'var(--text-muted)' }}>
              <Show when={chName(activeVideo().data)}><span>{chName(activeVideo().data)}</span></Show>
              <Show when={activeVideo().data.views}><span>{Number(activeVideo().data.views).toLocaleString()} views</span></Show>
            </div>
          </div>
        </div>
      </Show>

      {/* ─── VIDEO LIST (scrollable, filtered by panel search — does NOT affect player) ─── */}
      <div style={{ flex: '1', "overflow-y": 'auto', "min-height": '0' }}>
        <Show when={props.filterQuery && listItems().length === 0}>
          <div style={{ display: 'flex', "flex-direction": 'column', "align-items": 'center', padding: '20px 16px', gap: '6px' }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--text-ghost)" stroke-width="1.5" style={{ opacity: '0.5' }}><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
            <span style={{ "font-size": '11px', color: 'var(--text-muted)' }}>No results for "{props.filterQuery}"</span>
          </div>
        </Show>
        <For each={listItems()}>{(item, i) => {
          const isActive = () => activeVideo()?.id === item.id;
          return (
            <div
              style={{
                display: 'flex', gap: '8px', padding: '6px 8px', cursor: 'pointer',
                background: isActive() ? 'rgba(255,255,255,0.06)' : 'transparent',
                "border-left": isActive() ? `2px solid ${props.color}` : '2px solid transparent',
                transition: 'background 150ms ease',
              }}
              onMouseEnter={(e) => { if (!isActive()) e.currentTarget.style.background = 'rgba(255,255,255,0.03)'; }}
              onMouseLeave={(e) => { if (!isActive()) e.currentTarget.style.background = 'transparent'; }}
              onClick={() => selectVideo(item)}
            >
              {/* Thumbnail */}
              <div style={{ position: 'relative', "flex-shrink": '0', width: '120px', "border-radius": '4px', overflow: 'hidden' }}>
                <img src={s(item.data.thumbnail_url)} style={{ width: '100%', height: '68px', "object-fit": 'cover', display: 'block' }} loading="lazy" />
                <Show when={isActive() && playing()}>
                  <div style={{ position: 'absolute', inset: '0', display: 'flex', "align-items": 'center', "justify-content": 'center', background: 'rgba(0,0,0,0.5)' }}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill={props.color} stroke="none"><polygon points="5 3 19 12 5 21 5 3"/></svg>
                  </div>
                </Show>
                <Show when={!isActive() || !playing()}>
                  <div style={{ position: 'absolute', inset: '0', display: 'flex', "align-items": 'center', "justify-content": 'center', background: 'rgba(0,0,0,0.2)' }}>
                    <span style={{ color: '#fff', "font-size": '14px', opacity: '0.8' }}>▶</span>
                  </div>
                </Show>
                <Show when={item.data.duration_seconds}>
                  <span class="mono" style={{ position: 'absolute', bottom: '2px', right: '2px', "font-size": '9px', padding: '1px 4px', "border-radius": '2px', background: 'rgba(0,0,0,0.85)', color: '#fff' }}>
                    {fmtDur(item.data.duration_seconds)}
                  </span>
                </Show>
              </div>
              {/* Info */}
              <div style={{ flex: '1', "min-width": '0', display: 'flex', "flex-direction": 'column', "justify-content": 'center', gap: '2px' }}>
                <div style={{
                  "font-size": '11px', "font-weight": isActive() ? '600' : '500',
                  color: isActive() ? props.color : 'var(--text-primary)',
                  overflow: 'hidden', "text-overflow": 'ellipsis',
                  display: '-webkit-box', "-webkit-line-clamp": '2', "-webkit-box-orient": 'vertical',
                  "line-height": '1.3',
                }}>{s(item.data.title) || s(item.data.label)}</div>
                <div style={{ "font-size": '10px', color: 'var(--text-ghost)' }}>{chName(item.data)}</div>
                <Show when={item.data.views}>
                  <div style={{ "font-size": '9px', color: 'var(--text-ghost)' }}>{Number(item.data.views).toLocaleString()} views</div>
                </Show>
              </div>
            </div>
          );
        }}</For>
      </div>
    </div>
  );
};

// ============ FINANCE LAYOUT — Balance widget ============
const FinanceLayout: Component<{ items: DataItem[]; color: string }> = (props) => {
  const [tab, setTab] = createSignal<'overview' | 'transactions' | 'analytics'>('overview');

  const accounts = createMemo(() => {
    const seen = new Set<string>();
    return props.items.filter(i => {
      if (i.data.balance === undefined && i.data.account_type === undefined) return false;
      const key = String((i.data as any).id || i.id);
      if (seen.has(key)) return false; seen.add(key); return true;
    });
  });
  const transactions = createMemo(() => {
    const seen = new Set<string>();
    return props.items.filter(i => {
      if (i.data.amount === undefined || i.data.balance !== undefined) return false;
      const key = String((i.data as any).id || i.id);
      if (seen.has(key)) return false; seen.add(key); return true;
    });
  });
  const total = createMemo(() => accounts().reduce((s, a) => s + numVal(a.data.balance), 0));

  // Analytics computations
  const spending = createMemo(() => transactions().filter(tx => {
    const amt = numVal(tx.data.amount);
    const isOut = tx.data.direction === 'out' || tx.data.direction === 'debit' || amt < 0;
    return isOut;
  }));

  const income = createMemo(() => transactions().filter(tx => {
    const amt = numVal(tx.data.amount);
    const isIn = tx.data.direction === 'in' || tx.data.direction === 'credit' || amt > 0;
    return isIn;
  }));

  const totalSpending = createMemo(() => spending().reduce((s, tx) => s + Math.abs(numVal(tx.data.amount)), 0));
  const totalIncome = createMemo(() => income().reduce((s, tx) => s + Math.abs(numVal(tx.data.amount)), 0));

  // Group spending by category
  const categoryBreakdown = createMemo(() => {
    const cats: Record<string, { total: number; count: number; color: string }> = {};
    const catColors = ['#ef4444', '#f59e0b', '#3b82f6', '#8b5cf6', '#ec4899', '#14b8a6', '#f97316', '#6366f1'];
    let colorIdx = 0;
    for (const tx of spending()) {
      const cat = s(tx.data.category) || s(tx.data.merchant_category) || 'Other';
      if (!cats[cat]) { cats[cat] = { total: 0, count: 0, color: catColors[colorIdx % catColors.length] }; colorIdx++; }
      cats[cat].total += Math.abs(numVal(tx.data.amount));
      cats[cat].count++;
    }
    return Object.entries(cats).sort((a, b) => b[1].total - a[1].total);
  });

  // Daily spending for sparkline
  const dailySpending = createMemo(() => {
    const days: Record<string, number> = {};
    for (const tx of spending()) {
      const date = s(tx.data.date) || s(tx.data.created_at) || s(tx.data.timestamp) || '';
      const day = date.slice(0, 10) || 'unknown';
      days[day] = (days[day] || 0) + Math.abs(numVal(tx.data.amount));
    }
    return Object.entries(days).sort((a, b) => a[0].localeCompare(b[0]));
  });

  // Sparkline SVG path builder
  const sparklinePath = createMemo(() => {
    const data = dailySpending();
    if (data.length < 2) return '';
    const maxVal = Math.max(...data.map(d => d[1]), 1);
    const w = 280;
    const h = 60;
    const points = data.map((d, i) => {
      const x = (i / (data.length - 1)) * w;
      const y = h - (d[1] / maxVal) * (h - 8);
      return `${x},${y}`;
    });
    return `M${points.join(' L')}`;
  });

  const sparklineArea = createMemo(() => {
    const data = dailySpending();
    if (data.length < 2) return '';
    const maxVal = Math.max(...data.map(d => d[1]), 1);
    const w = 280;
    const h = 60;
    const points = data.map((d, i) => {
      const x = (i / (data.length - 1)) * w;
      const y = h - (d[1] / maxVal) * (h - 8);
      return `${x},${y}`;
    });
    return `M0,${h} L${points.join(' L')} L${w},${h} Z`;
  });

  const tabStyle = (t: string) => ({
    padding: '5px 12px', "border-radius": '6px', border: 'none', cursor: 'pointer',
    "font-size": '10px', "font-weight": tab() === t ? '600' : '400',
    background: tab() === t ? `${props.color}20` : 'transparent',
    color: tab() === t ? props.color : 'var(--text-muted)',
    transition: 'all 150ms',
  });

  return (
    <div style={{ height: '100%', display: 'flex', "flex-direction": 'column' }}>
      {/* Tabs */}
      <div style={{ display: 'flex', gap: '4px', padding: '8px 8px 0', "flex-shrink": '0' }}>
        <button style={tabStyle('overview')} onClick={() => setTab('overview')}>Overview</button>
        <button style={tabStyle('transactions')} onClick={() => setTab('transactions')}>
          Transactions {transactions().length > 0 ? `(${transactions().length})` : ''}
        </button>
        <button style={tabStyle('analytics')} onClick={() => setTab('analytics')}>Analytics</button>
      </div>

      <div style={{ flex: '1', overflow: 'auto' }}>
        {/* ── OVERVIEW TAB ── */}
        <Show when={tab() === 'overview'}>
          {/* Balance card */}
          <div class="animate-pop-in" style={{ padding: '20px', margin: '8px', "border-radius": '14px', background: `linear-gradient(135deg, ${props.color}18, ${props.color}05)`, border: `1px solid ${props.color}25`, position: 'relative', overflow: 'hidden' }}>
            <div style={{ position: 'absolute', top: '-20px', right: '-20px', width: '80px', height: '80px', "border-radius": '50%', background: `${props.color}10`, filter: 'blur(20px)' }} />
            <div style={{ "font-size": '10px', "text-transform": 'uppercase', "letter-spacing": '0.12em', color: 'var(--text-muted)', "margin-bottom": '6px' }}>{t('panel.balance')}</div>
            <div class="mono" style={{ "font-size": '28px', "font-weight": '700', color: 'var(--text-primary)', "line-height": '1.1', position: 'relative' }}>
              ${total().toLocaleString('es-MX', { minimumFractionDigits: 2 })}
            </div>
            <div style={{ "font-size": '10px', color: 'var(--text-muted)', "margin-top": '3px' }}>MXN</div>

            <Show when={accounts().length > 0}>
              <div style={{ display: 'flex', gap: '6px', "margin-top": '12px', "flex-wrap": 'wrap' }}>
                <For each={accounts()}>{(acc, i) => (
                  <div class="animate-fade-up" style={{
                    "animation-delay": `${200 + i() * 100}ms`,
                    padding: '4px 10px', "border-radius": '20px',
                    background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.08)',
                    "font-size": '10px', color: 'var(--text-secondary)',
                    display: 'flex', "align-items": 'center', gap: '6px',
                  }}
                    onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(255,255,255,0.10)'; e.currentTarget.style.borderColor = `${props.color}40`; }}
                    onMouseLeave={(e) => { e.currentTarget.style.background = 'rgba(255,255,255,0.06)'; e.currentTarget.style.borderColor = 'rgba(255,255,255,0.08)'; }}
                  >
                    <span style={{ width: '6px', height: '6px', "border-radius": '50%', background: props.color }} />
                    <span>{s(acc.data.label) || s(acc.data.type) || 'Account'}</span>
                    <span class="mono" style={{ color: 'var(--text-primary)', "font-weight": '600' }}>${numVal(acc.data.balance).toLocaleString('es-MX', { minimumFractionDigits: 2 })}</span>
                  </div>
                )}</For>
              </div>
            </Show>
          </div>

          {/* Quick summary — income vs spending */}
          <Show when={transactions().length > 0}>
            <div style={{ display: 'flex', gap: '8px', padding: '0 8px', margin: '4px 0' }}>
              <div style={{ flex: '1', padding: '10px 12px', "border-radius": '10px', background: 'rgba(29,158,117,0.08)', border: '1px solid rgba(29,158,117,0.15)' }}>
                <div style={{ "font-size": '9px', color: '#1D9E75', "text-transform": 'uppercase', "letter-spacing": '0.08em' }}>Income</div>
                <div class="mono" style={{ "font-size": '16px', "font-weight": '700', color: '#1D9E75', "margin-top": '2px' }}>
                  +${totalIncome().toLocaleString('es-MX', { minimumFractionDigits: 2 })}
                </div>
              </div>
              <div style={{ flex: '1', padding: '10px 12px', "border-radius": '10px', background: 'rgba(226,75,74,0.08)', border: '1px solid rgba(226,75,74,0.15)' }}>
                <div style={{ "font-size": '9px', color: '#E24B4A', "text-transform": 'uppercase', "letter-spacing": '0.08em' }}>Spending</div>
                <div class="mono" style={{ "font-size": '16px', "font-weight": '700', color: '#E24B4A', "margin-top": '2px' }}>
                  -${totalSpending().toLocaleString('es-MX', { minimumFractionDigits: 2 })}
                </div>
              </div>
            </div>

            {/* Sparkline chart */}
            <Show when={dailySpending().length >= 2}>
              <div style={{ padding: '8px 12px' }}>
                <div style={{ "font-size": '9px', color: 'var(--text-ghost)', "text-transform": 'uppercase', "letter-spacing": '0.08em', "margin-bottom": '6px' }}>Spending trend</div>
                <svg width="100%" viewBox="0 0 280 60" style={{ overflow: 'visible' }}>
                  <defs>
                    <linearGradient id="sparkGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stop-color={props.color} stop-opacity="0.3" />
                      <stop offset="100%" stop-color={props.color} stop-opacity="0" />
                    </linearGradient>
                  </defs>
                  <path d={sparklineArea()} fill="url(#sparkGrad)" />
                  <path d={sparklinePath()} fill="none" stroke={props.color} stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
                </svg>
                <div style={{ display: 'flex', "justify-content": 'space-between', "font-size": '8px', color: 'var(--text-ghost)', "margin-top": '2px' }}>
                  <span>{dailySpending()[0]?.[0]?.slice(5) || ''}</span>
                  <span>{dailySpending()[dailySpending().length - 1]?.[0]?.slice(5) || ''}</span>
                </div>
              </div>
            </Show>

            {/* Recent transactions — show last 5 */}
            <div style={{ padding: '4px 8px' }}>
              <div style={{ "font-size": '10px', "text-transform": 'uppercase', "letter-spacing": '0.08em', color: 'var(--text-ghost)', padding: '8px 4px 4px', "font-weight": '500' }}>Recent</div>
              <For each={transactions().slice(0, 5)}>{(tx) => {
                const d = tx.data;
                const amt = numVal(d.amount);
                const isIn = d.direction === 'in' || d.direction === 'credit' || amt > 0;
                return (
                  <div style={{ display: 'flex', "align-items": 'center', gap: '10px', padding: '6px 4px', "border-bottom": '1px solid var(--border-subtle)' }}>
                    <div style={{ width: '24px', height: '24px', "border-radius": '6px', display: 'flex', "align-items": 'center', "justify-content": 'center', background: isIn ? 'rgba(29,158,117,0.15)' : 'rgba(255,255,255,0.04)', "font-size": '11px', color: isIn ? '#1D9E75' : 'var(--text-muted)' }}>
                      {isIn ? '↓' : '↑'}
                    </div>
                    <div style={{ flex: '1', "min-width": '0' }}>
                      <div style={{ "font-size": '11px', "font-weight": '500', color: 'var(--text-primary)', overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap' }}>
                        {s(d.merchant_name) || s(d.merchant) || s(d.label) || 'Transaction'}
                      </div>
                    </div>
                    <span class="mono" style={{ "font-size": '11px', "font-weight": '600', color: isIn ? '#1D9E75' : 'var(--text-primary)' }}>
                      {isIn ? '+' : '-'}${Math.abs(amt).toLocaleString('es-MX', { minimumFractionDigits: 2 })}
                    </span>
                  </div>
                );
              }}</For>
              <Show when={transactions().length > 5}>
                <button
                  onClick={() => setTab('transactions')}
                  style={{ width: '100%', padding: '8px', "margin-top": '4px', "border-radius": '8px', background: 'var(--surface-1)', border: '1px solid var(--border-subtle)', color: props.color, cursor: 'pointer', "font-size": '10px', "font-weight": '500' }}
                >
                  View all {transactions().length} transactions →
                </button>
              </Show>
            </div>
          </Show>
        </Show>

        {/* ── TRANSACTIONS TAB ── */}
        <Show when={tab() === 'transactions'}>
          <div style={{ padding: '4px 8px' }}>
            <Show when={transactions().length === 0}>
              <div style={{ display: 'flex', "align-items": 'center', "justify-content": 'center', height: '120px' }}>
                <span style={{ "font-size": '11px', color: 'var(--text-muted)' }}>No transactions</span>
              </div>
            </Show>
            <For each={transactions()}>{(tx, i) => {
              const d = tx.data;
              const amt = numVal(d.amount);
              const isIn = d.direction === 'in' || d.direction === 'credit' || amt > 0;
              const date = s(d.date) || s(d.created_at) || s(d.timestamp) || '';
              const shortDate = date ? date.slice(5, 10) : '';
              return (
                <div
                  class="animate-fade-up"
                  style={{
                    "animation-delay": `${i() * 40}ms`,
                    display: 'flex', "align-items": 'center', gap: '10px',
                    padding: '8px 4px', "border-bottom": '1px solid var(--border-subtle)',
                    "border-radius": '6px', transition: 'background 150ms ease',
                  }}
                  onMouseEnter={(e) => e.currentTarget.style.background = 'var(--surface-1)'}
                  onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
                >
                  <div style={{
                    width: '28px', height: '28px', "border-radius": '8px',
                    display: 'flex', "align-items": 'center', "justify-content": 'center',
                    background: isIn ? 'rgba(29,158,117,0.15)' : 'rgba(255,255,255,0.04)',
                    "font-size": '13px', color: isIn ? '#1D9E75' : 'var(--text-muted)',
                  }}>
                    {isIn ? '↓' : '↑'}
                  </div>
                  <div style={{ flex: '1', "min-width": '0' }}>
                    <div style={{ "font-size": '11px', "font-weight": '500', color: 'var(--text-primary)', overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap' }}>
                      {s(d.merchant_name) || s(d.merchant) || s(d.label) || 'Transaction'}
                    </div>
                    <div style={{ display: 'flex', gap: '6px', "margin-top": '1px' }}>
                      <Show when={s(d.category)}>
                        <span style={{ "font-size": '9px', color: 'var(--text-ghost)' }}>{s(d.category)}</span>
                      </Show>
                      <Show when={shortDate}>
                        <span style={{ "font-size": '9px', color: 'var(--text-ghost)' }}>{shortDate}</span>
                      </Show>
                    </div>
                  </div>
                  <span class="mono" style={{
                    "font-size": '12px', "font-weight": '600', "flex-shrink": '0',
                    color: isIn ? '#1D9E75' : 'var(--text-primary)',
                  }}>
                    {isIn ? '+' : '-'}${Math.abs(amt).toLocaleString('es-MX', { minimumFractionDigits: 2 })}
                  </span>
                </div>
              );
            }}</For>
          </div>
        </Show>

        {/* ── ANALYTICS TAB ── */}
        <Show when={tab() === 'analytics'}>
          <div style={{ padding: '8px' }}>
            {/* Income vs Spending summary */}
            <div style={{ display: 'flex', gap: '8px', "margin-bottom": '12px' }}>
              <div style={{ flex: '1', padding: '12px', "border-radius": '10px', background: 'rgba(29,158,117,0.08)', border: '1px solid rgba(29,158,117,0.15)', "text-align": 'center' }}>
                <div style={{ "font-size": '9px', color: '#1D9E75', "text-transform": 'uppercase', "letter-spacing": '0.08em' }}>Total Income</div>
                <div class="mono" style={{ "font-size": '18px', "font-weight": '700', color: '#1D9E75', "margin-top": '4px' }}>
                  +${totalIncome().toLocaleString('es-MX', { minimumFractionDigits: 2 })}
                </div>
                <div style={{ "font-size": '9px', color: 'var(--text-ghost)', "margin-top": '2px' }}>{income().length} transactions</div>
              </div>
              <div style={{ flex: '1', padding: '12px', "border-radius": '10px', background: 'rgba(226,75,74,0.08)', border: '1px solid rgba(226,75,74,0.15)', "text-align": 'center' }}>
                <div style={{ "font-size": '9px', color: '#E24B4A', "text-transform": 'uppercase', "letter-spacing": '0.08em' }}>Total Spending</div>
                <div class="mono" style={{ "font-size": '18px', "font-weight": '700', color: '#E24B4A', "margin-top": '4px' }}>
                  -${totalSpending().toLocaleString('es-MX', { minimumFractionDigits: 2 })}
                </div>
                <div style={{ "font-size": '9px', color: 'var(--text-ghost)', "margin-top": '2px' }}>{spending().length} transactions</div>
              </div>
            </div>

            {/* Net balance indicator */}
            <div style={{
              padding: '10px 14px', "border-radius": '10px', "margin-bottom": '12px',
              background: totalIncome() - totalSpending() >= 0 ? 'rgba(29,158,117,0.06)' : 'rgba(226,75,74,0.06)',
              border: `1px solid ${totalIncome() - totalSpending() >= 0 ? 'rgba(29,158,117,0.15)' : 'rgba(226,75,74,0.15)'}`,
              display: 'flex', "justify-content": 'space-between', "align-items": 'center',
            }}>
              <span style={{ "font-size": '11px', color: 'var(--text-secondary)' }}>Net</span>
              <span class="mono" style={{
                "font-size": '15px', "font-weight": '700',
                color: totalIncome() - totalSpending() >= 0 ? '#1D9E75' : '#E24B4A',
              }}>
                {totalIncome() - totalSpending() >= 0 ? '+' : ''}${(totalIncome() - totalSpending()).toLocaleString('es-MX', { minimumFractionDigits: 2 })}
              </span>
            </div>

            {/* Spending by category — bar chart */}
            <Show when={categoryBreakdown().length > 0}>
              <div style={{ "margin-bottom": '12px' }}>
                <div style={{ "font-size": '10px', "text-transform": 'uppercase', "letter-spacing": '0.08em', color: 'var(--text-ghost)', "margin-bottom": '8px', "font-weight": '500' }}>Spending by category</div>

                {/* Horizontal percentage bar */}
                <div style={{ display: 'flex', height: '8px', "border-radius": '4px', overflow: 'hidden', "margin-bottom": '10px', background: 'var(--surface-1)' }}>
                  <For each={categoryBreakdown()}>{([_, info]) => (
                    <div style={{
                      width: `${totalSpending() > 0 ? (info.total / totalSpending()) * 100 : 0}%`,
                      background: info.color, "min-width": '2px',
                      transition: 'width 300ms ease',
                    }} />
                  )}</For>
                </div>

                {/* Category list */}
                <For each={categoryBreakdown()}>{([cat, info]) => {
                  const pct = totalSpending() > 0 ? (info.total / totalSpending()) * 100 : 0;
                  return (
                    <div style={{ display: 'flex', "align-items": 'center', gap: '8px', padding: '5px 4px', "border-bottom": '1px solid var(--border-subtle)' }}>
                      <div style={{ width: '8px', height: '8px', "border-radius": '2px', background: info.color, "flex-shrink": '0' }} />
                      <span style={{ "font-size": '11px', color: 'var(--text-primary)', flex: '1' }}>{cat}</span>
                      <span style={{ "font-size": '9px', color: 'var(--text-muted)', "min-width": '32px', "text-align": 'right' }}>{pct.toFixed(0)}%</span>
                      <span class="mono" style={{ "font-size": '11px', "font-weight": '600', color: 'var(--text-primary)', "min-width": '70px', "text-align": 'right' }}>
                        ${info.total.toLocaleString('es-MX', { minimumFractionDigits: 2 })}
                      </span>
                      <span style={{ "font-size": '9px', color: 'var(--text-ghost)', "min-width": '20px', "text-align": 'right' }}>({info.count})</span>
                    </div>
                  );
                }}</For>
              </div>
            </Show>

            {/* Spending trend chart */}
            <Show when={dailySpending().length >= 2}>
              <div style={{ "margin-bottom": '12px' }}>
                <div style={{ "font-size": '10px', "text-transform": 'uppercase', "letter-spacing": '0.08em', color: 'var(--text-ghost)', "margin-bottom": '6px', "font-weight": '500' }}>Daily spending</div>
                <svg width="100%" viewBox="0 0 280 80" style={{ overflow: 'visible' }}>
                  <defs>
                    <linearGradient id="areaGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stop-color={props.color} stop-opacity="0.25" />
                      <stop offset="100%" stop-color={props.color} stop-opacity="0" />
                    </linearGradient>
                  </defs>
                  {/* Grid lines */}
                  <line x1="0" y1="20" x2="280" y2="20" stroke="var(--border-subtle)" stroke-width="0.5" />
                  <line x1="0" y1="40" x2="280" y2="40" stroke="var(--border-subtle)" stroke-width="0.5" />
                  <line x1="0" y1="60" x2="280" y2="60" stroke="var(--border-subtle)" stroke-width="0.5" />
                  {/* Area + line */}
                  <path d={(() => {
                    const data = dailySpending();
                    if (data.length < 2) return '';
                    const maxVal = Math.max(...data.map(d => d[1]), 1);
                    const w = 280; const h = 80;
                    const pts = data.map((d, i) => `${(i / (data.length - 1)) * w},${h - (d[1] / maxVal) * (h - 12)}`);
                    return `M0,${h} L${pts.join(' L')} L${w},${h} Z`;
                  })()} fill="url(#areaGrad)" />
                  <path d={(() => {
                    const data = dailySpending();
                    if (data.length < 2) return '';
                    const maxVal = Math.max(...data.map(d => d[1]), 1);
                    const w = 280; const h = 80;
                    const pts = data.map((d, i) => `${(i / (data.length - 1)) * w},${h - (d[1] / maxVal) * (h - 12)}`);
                    return `M${pts.join(' L')}`;
                  })()} fill="none" stroke={props.color} stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
                  {/* Data points */}
                  <For each={dailySpending()}>{(d, i) => {
                    const data = dailySpending();
                    const maxVal = Math.max(...data.map(dd => dd[1]), 1);
                    const x = (i() / Math.max(data.length - 1, 1)) * 280;
                    const y = 80 - (d[1] / maxVal) * (80 - 12);
                    return <circle cx={x} cy={y} r="3" fill={props.color} stroke="var(--bg)" stroke-width="1.5" />;
                  }}</For>
                </svg>
                <div style={{ display: 'flex', "justify-content": 'space-between', "font-size": '8px', color: 'var(--text-ghost)', "margin-top": '2px' }}>
                  <span>{dailySpending()[0]?.[0]?.slice(5) || ''}</span>
                  <span>{dailySpending()[Math.floor(dailySpending().length / 2)]?.[0]?.slice(5) || ''}</span>
                  <span>{dailySpending()[dailySpending().length - 1]?.[0]?.slice(5) || ''}</span>
                </div>
              </div>
            </Show>

            {/* Ask Astral for deeper analysis */}
            <button
              onClick={() => {
                const input = document.querySelector('input[placeholder]') as HTMLInputElement;
                if (input) {
                  const text = 'analyze my recent spending and give me a financial summary';
                  const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
                  if (nativeSetter) {
                    nativeSetter.call(input, text);
                    input.dispatchEvent(new Event('input', { bubbles: true }));
                  }
                  input.focus();
                  setTimeout(() => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })), 50);
                }
              }}
              style={{
                width: '100%', padding: '10px', "border-radius": '10px',
                background: `${props.color}15`, border: `1px solid ${props.color}25`,
                color: props.color, cursor: 'pointer',
                "font-size": '11px', "font-weight": '600',
                display: 'flex', "align-items": 'center', "justify-content": 'center', gap: '6px',
              }}
            >
              <span style={{ "font-size": '14px' }}>✦</span> Ask Astral for expense analysis
            </button>
          </div>
        </Show>
      </div>
    </div>
  );
};

// ============ SOCIAL LAYOUT — Responsive: carousel small, feed large, thread on comment ============
const SocialLayout: Component<{ items: DataItem[]; color: string }> = (props) => {
  const [idx, setIdx] = createSignal(0);
  const [expanded, setExpanded] = createSignal<string | null>(null);
  const [threadItem, setThreadItem] = createSignal<DataItem | null>(null);
  const [direction, setDirection] = createSignal<'left' | 'right'>('right');
  const [animKey, setAnimKey] = createSignal(0);
  const [wide, setWide] = createSignal(false);
  let containerRef: HTMLDivElement | undefined;

  // Watch for size changes with ResizeObserver
  const setupObserver = (el: HTMLDivElement) => {
    containerRef = el;
    setWide(el.clientWidth >= 480);
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setWide(entry.contentRect.width >= 480);
      }
    });
    observer.observe(el);
  };

  const isWide = () => wide();

  // Sort by timestamp descending
  const sorted = createMemo(() => [...props.items].sort((a, b) => Number(b.data.ts || 0) - Number(a.data.ts || 0)));

  function go(dir: 'left' | 'right') {
    const next = dir === 'right' ? Math.min(sorted().length - 1, idx() + 1) : Math.max(0, idx() - 1);
    if (next === idx()) return;
    setDirection(dir); setExpanded(null); setIdx(next); setAnimKey(k => k + 1);
  }

  return (
    <div ref={setupObserver} style={{ display: 'flex', "flex-direction": 'column', height: '100%' }}>
      {/* Thread fullscreen view */}
      <Show when={threadItem()}>
        <div style={{ flex: '1', overflow: 'auto' }}>
          <div style={{ padding: '8px 12px', "border-bottom": '1px solid var(--border-subtle)', display: 'flex', "align-items": 'center', gap: '8px' }}>
            <button onClick={() => setThreadItem(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--accent-text)', "font-size": '11px' }}>← Back</button>
            <span style={{ "font-size": '11px', color: 'var(--text-muted)' }}>Thread</span>
          </div>
          <div style={{ padding: '16px', "max-width": '540px', margin: '0 auto' }}>
            <TweetCard item={threadItem()!} color={props.color} full={true} onComment={() => {}} />
          </div>
        </div>
      </Show>

      {/* Normal view — always scrollable feed, adapts card size to width */}
      <Show when={!threadItem()}>
        <div style={{ flex: '1', overflow: 'auto', padding: '8px' }}>
          <For each={sorted()}>{(item, i) => (
            <div class="animate-fade-up" style={{ "animation-delay": `${Math.min(i(), 8) * 60}ms`, "margin-bottom": '8px' }}>
              <TweetCard item={item} color={props.color} full={false} onComment={() => setThreadItem(item)} expanded={expanded() === item.id} onExpand={() => setExpanded(e => e === item.id ? null : item.id)} />
            </div>
          )}</For>
          <Show when={sorted().length > 20}>
            <div style={{ padding: '12px', "text-align": 'center', "font-size": '11px', color: 'var(--text-muted)' }}>
              Showing {sorted().length} posts
            </div>
          </Show>
        </div>
      </Show>
    </div>
  );
};

/** Reusable tweet card */
const TweetCard: Component<{
  item: DataItem; color: string; full: boolean;
  onComment: () => void; expanded?: boolean; onExpand?: () => void;
}> = (props) => {
  const d = () => props.item.data;
  const author = () => {
    const a = d().author;
    if (typeof a === 'object' && a) { const o = a as any; return { name: s(o.display_name) || s(o.name) || '', handle: s(o.handle) || '', avatar: s(o.avatar_url) || '', verified: !!o.verified }; }
    return { name: '', handle: '', avatar: '', verified: false };
  };
  const body = () => s(d().body) || s(d().content) || s(d().text) || '';
  const media = () => s(d().image_url) || s(d().media_url) || s(d().thumbnail_url) || '';
  const tags = () => { const t = d().tags; return Array.isArray(t) ? (t as string[]).slice(0, 4) : []; };
  const timeAgo = () => {
    const ts = Number(d().ts || 0);
    const ms = ts > 1e12 ? ts : ts * 1000;
    if (!ms) return '';
    const diff = Date.now() - ms;
    if (diff < 60000) return 'now';
    if (diff < 3600000) return `${Math.floor(diff / 60000)}m`;
    if (diff < 86400000) return `${Math.floor(diff / 3600000)}h`;
    return `${Math.floor(diff / 86400000)}d`;
  };
  const isLong = () => body().length > (props.full ? 9999 : 240);
  const isExpanded = () => props.full || !!props.expanded;

  return (
    <div style={{
      background: 'var(--surface-1)', "border-radius": '12px',
      border: `1px solid ${props.color}15`, padding: props.full ? '18px' : '14px',
      transition: 'border-color 200ms ease, box-shadow 200ms ease',
    }}>
      {/* Author */}
      <div style={{ display: 'flex', "align-items": 'center', "justify-content": 'space-between', "margin-bottom": '10px' }}>
        <div style={{ display: 'flex', "align-items": 'center', gap: '10px' }}>
          <Show when={author().avatar} fallback={
            <div style={{ width: props.full ? '42px' : '36px', height: props.full ? '42px' : '36px', "border-radius": '50%', background: `linear-gradient(135deg, ${props.color}40, ${props.color}20)`, display: 'flex', "align-items": 'center', "justify-content": 'center', color: props.color, "font-size": props.full ? '17px' : '15px', "font-weight": '600', "flex-shrink": '0' }}>{author().name.charAt(0) || '?'}</div>
          }>
            <img src={author().avatar} style={{ width: props.full ? '42px' : '36px', height: props.full ? '42px' : '36px', "border-radius": '50%', "object-fit": 'cover', "flex-shrink": '0', border: '2px solid var(--border-subtle)' }} />
          </Show>
          <div>
            <div style={{ display: 'flex', "align-items": 'center', gap: '4px' }}>
              <span style={{ "font-size": props.full ? '14px' : '13px', "font-weight": '600', color: 'var(--text-primary)' }}>{author().name}</span>
              <Show when={author().verified}><span style={{ color: props.color, "font-size": '11px' }}>✓</span></Show>
            </div>
            <div style={{ display: 'flex', "align-items": 'center', gap: '6px' }}>
              <Show when={author().handle}><span style={{ "font-size": '11px', color: 'var(--text-muted)' }}>@{author().handle}</span></Show>
              <Show when={timeAgo()}><span style={{ "font-size": '10px', color: 'var(--text-ghost)' }}>· {timeAgo()}</span></Show>
            </div>
          </div>
        </div>
        <div style={{ width: '20px', height: '20px', "border-radius": '4px', background: props.color + '15', display: 'flex', "align-items": 'center', "justify-content": 'center' }}>
          <span style={{ "font-size": '10px', color: props.color }}>𝕏</span>
        </div>
      </div>

      {/* Body */}
      <div style={{
        "font-size": props.full ? '15px' : '14px', "line-height": '1.65', color: 'var(--text-secondary)',
        "white-space": 'pre-wrap', "word-break": 'break-word',
        ...(!isExpanded() && isLong() ? { "max-height": '120px', overflow: 'hidden', "mask-image": 'linear-gradient(to bottom, black 60%, transparent 100%)', "-webkit-mask-image": 'linear-gradient(to bottom, black 60%, transparent 100%)' } : {}),
      }}>{body()}</div>

      <Show when={isLong() && !props.full}>
        <button onClick={() => props.onExpand?.()} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '6px 0', "font-size": '12px', color: 'var(--accent-text)', "font-weight": '500' }}>
          {isExpanded() ? '↑ Show less' : '↓ Read more'}
        </button>
      </Show>

      {/* Images — single or grid */}
      {(() => {
        const images = d().images as string[] | undefined;
        const singleMedia = media();
        if (images && images.length > 1) {
          return (
            <div style={{
              display: 'grid',
              "grid-template-columns": images.length === 2 ? '1fr 1fr' : images.length === 3 ? '2fr 1fr' : '1fr 1fr',
              "grid-template-rows": images.length > 2 ? '1fr 1fr' : '1fr',
              gap: '2px', "margin-top": '10px', "border-radius": '12px', overflow: 'hidden',
              "max-height": props.full ? '350px' : '200px',
            }}>
              <For each={images.slice(0, 4)}>{(img, i) => (
                <img src={img} style={{
                  width: '100%', height: '100%', "object-fit": 'cover',
                  ...(images.length === 3 && i() === 0 ? { "grid-row": '1 / 3' } : {}),
                }} loading="lazy" />
              )}</For>
            </div>
          );
        } else if (singleMedia) {
          return <img src={singleMedia} style={{ width: '100%', "max-height": props.full ? '300px' : '180px', "object-fit": 'cover', "border-radius": '10px', "margin-top": '10px' }} loading="lazy" />;
        }
        return null;
      })()}

      {/* Thread indicator */}
      <Show when={d().thread_id}>
        <div style={{ display: 'flex', "align-items": 'center', gap: '6px', "margin-top": '8px', padding: '6px 10px', "border-radius": '8px', background: props.color + '08', border: `1px solid ${props.color}15` }}>
          <span style={{ "font-size": '12px' }}>🧵</span>
          <span style={{ "font-size": '10px', color: props.color, "font-weight": '500' }}>Part of a thread</span>
        </div>
      </Show>

      {/* Tags */}
      <Show when={tags().length > 0}>
        <div style={{ display: 'flex', gap: '4px', "margin-top": '10px', "flex-wrap": 'wrap' }}>
          <For each={tags()}>{(tag) => (<span style={{ padding: '2px 8px', "border-radius": '10px', "font-size": '10px', background: props.color + '12', color: props.color, "font-weight": '500' }}>#{tag}</span>)}</For>
        </div>
      </Show>

      {/* Inline replies preview */}
      <Show when={props.full && d().replies}>
        {(() => {
          const replies = d().replies as any[] | undefined;
          if (!replies || replies.length === 0) return null;
          return (
            <div style={{ "margin-top": '12px', "padding-top": '10px', "border-top": '1px solid var(--border-subtle)' }}>
              <div style={{ "font-size": '10px', color: 'var(--text-ghost)', "margin-bottom": '8px', "text-transform": 'uppercase', "letter-spacing": '0.05em' }}>Replies</div>
              <For each={replies.slice(0, 5)}>{(reply: any) => (
                <div class="animate-fade-up" style={{ display: 'flex', gap: '8px', padding: '6px 0', "border-bottom": '1px solid var(--border-subtle)' }}>
                  <div style={{ width: '20px', height: '20px', "border-radius": '50%', background: props.color + '20', display: 'flex', "align-items": 'center', "justify-content": 'center', "flex-shrink": '0', "font-size": '8px', color: props.color }}>
                    {(s(reply.author?.name) || '?').charAt(0)}
                  </div>
                  <div style={{ flex: '1' }}>
                    <span style={{ "font-size": '10px', "font-weight": '600', color: 'var(--text-primary)' }}>{s(reply.author?.name) || s(reply.author?.handle)}</span>
                    <p style={{ "font-size": '11px', color: 'var(--text-secondary)', "line-height": '1.4', "margin-top": '2px' }}>{s(reply.body) || s(reply.content)}</p>
                  </div>
                </div>
              )}</For>
            </div>
          );
        })()}
      </Show>

      {/* Engagement */}
      <div style={{ display: 'flex', "align-items": 'center', "margin-top": '12px', "padding-top": '10px', "border-top": '1px solid var(--border-subtle)' }}>
        <Show when={d().likes !== undefined}><EngBtn icon="♡" count={Number(d().likes)} color="var(--text-muted)" hoverColor="#f43f5e" /></Show>
        <EngBtn icon="💬" count={Number(d().replies_count || d().comments_count || 0)} color="var(--text-muted)" hoverColor={props.color} onClick={props.onComment} />
        <Show when={d().reposts !== undefined || d().shares !== undefined}><EngBtn icon="⟲" count={Number(d().shares || d().reposts)} color="var(--text-muted)" hoverColor="#22c55e" /></Show>
        <Show when={d().bookmarks !== undefined}><EngBtn icon="🔖" count={Number(d().bookmarks)} color="var(--text-muted)" hoverColor="#f59e0b" /></Show>
        <Show when={d().views !== undefined}><EngBtn icon="👁" count={Number(d().views)} color="var(--text-ghost)" hoverColor="var(--text-muted)" /></Show>
      </div>
    </div>
  );
};

/** Engagement button with hover color */
const EngBtn: Component<{ icon: string; count: number; color: string; hoverColor: string; onClick?: () => void }> = (props) => {
  const fmt = () => {
    if (props.count >= 1000000) return `${(props.count / 1000000).toFixed(1)}M`;
    if (props.count >= 1000) return `${(props.count / 1000).toFixed(1)}K`;
    return props.count.toLocaleString();
  };
  return (
    <div
      onClick={() => props.onClick?.()}
      style={{
        flex: '1', display: 'flex', "align-items": 'center', "justify-content": 'center',
        gap: '4px', padding: '4px', "border-radius": '6px', cursor: 'pointer',
        "font-size": '11px', color: props.color, transition: 'color 150ms ease',
      }}
      onMouseEnter={(e) => e.currentTarget.style.color = props.hoverColor}
      onMouseLeave={(e) => e.currentTarget.style.color = props.color}
    >
      <span style={{ "font-size": '13px' }}>{props.icon}</span>
      <span class="mono" style={{ "font-size": '10px' }}>{fmt()}</span>
    </div>
  );
};

// ============ PULSE LAYOUT — Instagram/TikTok grid ============
const PulseLayout: Component<{ items: DataItem[]; color: string }> = (props) => {
  const [selectedId, setSelectedId] = createSignal<string | null>(null);
  const [carouselIdx, setCarouselIdx] = createSignal(0);
  const selected = () => props.items.find(i => i.id === selectedId());

  const photos = createMemo(() => props.items.filter(i => i.data.media_type === 'image' || (!i.data.video_url && !i.data.duration_seconds)));
  const videos = createMemo(() => props.items.filter(i => i.data.media_type === 'video' || !!i.data.video_url || !!i.data.duration_seconds));

  return (
    <div style={{ display: 'flex', "flex-direction": 'column', height: '100%' }}>
      {/* Detail view */}
      <Show when={selected()}>
        <div class="animate-scale-in" style={{ flex: '1', overflow: 'auto' }}>
          <div style={{ padding: '8px 12px', "border-bottom": '1px solid var(--border-subtle)', display: 'flex', "align-items": 'center', "justify-content": 'space-between' }}>
            <button onClick={() => { setSelectedId(null); setCarouselIdx(0); }} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--accent-text)', "font-size": '11px' }}>← Back</button>
            <span class="mono" style={{ "font-size": '9px', color: 'var(--text-ghost)' }}>{selected()!.data.media_type as string || 'post'}</span>
          </div>

          {/* Media */}
          {(() => {
            const d = selected()!.data;
            const mediaItems = d.media_items as string[] | undefined;
            const img = s(d.image_url) || s(d.thumbnail_url) || '';

            if (mediaItems && mediaItems.length > 1) {
              // Carousel
              return (
                <div>
                  <img src={mediaItems[carouselIdx()]} style={{ width: '100%', "max-height": '400px', "object-fit": 'contain', background: '#000' }} />
                  <div style={{ display: 'flex', "align-items": 'center', "justify-content": 'center', gap: '4px', padding: '8px' }}>
                    <For each={mediaItems}>{(_, i) => (
                      <div onClick={() => setCarouselIdx(i())} style={{ width: carouselIdx() === i() ? '12px' : '5px', height: '5px', "border-radius": '3px', background: carouselIdx() === i() ? props.color : 'var(--text-ghost)', cursor: 'pointer', transition: 'all 200ms ease' }} />
                    )}</For>
                  </div>
                </div>
              );
            } else if (d.video_url) {
              return (
                <div style={{ background: '#000', display: 'flex', "align-items": 'center', "justify-content": 'center', "min-height": '300px' }}>
                  <div style={{ "text-align": 'center' }}>
                    <img src={img} style={{ width: '100%', "max-height": '350px', "object-fit": 'contain' }} />
                    <div style={{ padding: '10px', color: 'var(--text-muted)', "font-size": '10px' }}>Video · {fmtDuration(Number(d.duration_seconds || 0))}</div>
                  </div>
                </div>
              );
            } else if (img) {
              return <img src={img} style={{ width: '100%', "max-height": '400px', "object-fit": 'contain', background: '#000' }} />;
            }
            return null;
          })()}

          {/* Caption + engagement */}
          <div style={{ padding: '12px' }}>
            {/* Author */}
            {(() => {
              const d = selected()!.data;
              const a = d.author as any;
              if (a) {
                return (
                  <div style={{ display: 'flex', "align-items": 'center', gap: '8px', "margin-bottom": '8px' }}>
                    <Show when={s(a.avatar_url)} fallback={<div style={{ width: '28px', height: '28px', "border-radius": '50%', background: props.color + '20', "flex-shrink": '0' }} />}>
                      <img src={s(a.avatar_url)} style={{ width: '28px', height: '28px', "border-radius": '50%', "object-fit": 'cover', "flex-shrink": '0' }} />
                    </Show>
                    <span style={{ "font-size": '12px', "font-weight": '600', color: 'var(--text-primary)' }}>{s(a.name) || s(a.handle)}</span>
                  </div>
                );
              }
              return null;
            })()}

            <p style={{ "font-size": '13px', "line-height": '1.5', color: 'var(--text-secondary)', "white-space": 'pre-wrap' }}>
              {s(selected()!.data.caption) || s(selected()!.data.body) || s(selected()!.data.label)}
            </p>

            {/* Stats row */}
            <div style={{ display: 'flex', gap: '16px', "margin-top": '10px', "font-size": '11px', color: 'var(--text-muted)' }}>
              <Show when={selected()!.data.likes !== undefined}><span>♡ {Number(selected()!.data.likes).toLocaleString()}</span></Show>
              <Show when={selected()!.data.comments_count || selected()!.data.comments}><span>💬 {Number(selected()!.data.comments_count || (selected()!.data.comments as any[])?.length || 0).toLocaleString()}</span></Show>
              <Show when={selected()!.data.saves !== undefined}><span>🔖 {Number(selected()!.data.saves).toLocaleString()}</span></Show>
              <Show when={selected()!.data.views !== undefined}><span>👁 {Number(selected()!.data.views).toLocaleString()}</span></Show>
            </div>

            {/* Comments */}
            <Show when={selected()!.data.comments}>
              {(() => {
                const comments = selected()!.data.comments as any[];
                if (!comments || comments.length === 0) return null;
                return (
                  <div style={{ "margin-top": '12px', "padding-top": '10px', "border-top": '1px solid var(--border-subtle)' }}>
                    <For each={comments.slice(0, 6)}>{(c: any) => (
                      <div style={{ display: 'flex', gap: '6px', padding: '4px 0' }}>
                        <span style={{ "font-size": '11px', "font-weight": '600', color: 'var(--text-primary)', "flex-shrink": '0' }}>{s(c.author?.name) || s(c.author?.handle) || 'user'}</span>
                        <span style={{ "font-size": '11px', color: 'var(--text-secondary)' }}>{s(c.body) || s(c.content) || s(c.text)}</span>
                      </div>
                    )}</For>
                  </div>
                );
              })()}
            </Show>
          </div>
        </div>
      </Show>

      {/* Feed/Grid view */}
      <Show when={!selected()}>
        <div style={{ flex: '1', overflow: 'auto' }}>
          {/* Vertical feed — like TikTok/Instagram scroll */}
          <For each={props.items}>{(item, i) => {
            const d = item.data;
            const img = s(d.image_url) || s(d.thumbnail_url) || '';
            const isVideo = d.media_type === 'video' || !!d.video_url;
            const author = (() => {
              const a = d.author as any;
              if (a) return { name: s(a.name) || s(a.handle) || '', avatar: s(a.avatar_url) || '' };
              return { name: '', avatar: '' };
            })();
            const caption = s(d.caption) || s(d.body) || s(d.label) || '';

            return (
              <div class="animate-fade-up" style={{
                "animation-delay": `${i() * 40}ms`,
                "border-bottom": '1px solid var(--border-subtle)',
              }}>
                {/* Author row */}
                <div style={{ display: 'flex', "align-items": 'center', gap: '8px', padding: '8px 10px' }}>
                  <Show when={author.avatar} fallback={
                    <div style={{ width: '26px', height: '26px', "border-radius": '50%', background: props.color + '20', "flex-shrink": '0' }} />
                  }>
                    <img src={author.avatar} style={{ width: '26px', height: '26px', "border-radius": '50%', "object-fit": 'cover', "flex-shrink": '0' }} />
                  </Show>
                  <span style={{ "font-size": '11px', "font-weight": '600', color: 'var(--text-primary)' }}>{author.name}</span>
                  <Show when={isVideo}>
                    <span style={{ "font-size": '9px', color: 'var(--text-ghost)', padding: '1px 5px', "border-radius": '3px', background: 'var(--surface-2)' }}>Reel</span>
                  </Show>
                </div>

                {/* Media — click to open detail */}
                <div style={{ position: 'relative', cursor: 'pointer', background: '#000' }} onClick={() => setSelectedId(item.id)}>
                  <Show when={img}>
                    <img src={img} style={{
                      width: '100%',
                      "aspect-ratio": isVideo ? '9/16' : '1',
                      "max-height": '500px',
                      "object-fit": 'cover', display: 'block',
                    }} loading="lazy" />
                  </Show>
                  <Show when={isVideo}>
                    <div style={{ position: 'absolute', inset: '0', display: 'flex', "align-items": 'center', "justify-content": 'center', background: 'rgba(0,0,0,0.15)' }}>
                      <div style={{ width: '40px', height: '40px', "border-radius": '50%', background: 'rgba(255,255,255,0.9)', display: 'flex', "align-items": 'center', "justify-content": 'center' }}>
                        <span style={{ "font-size": '16px', color: '#000', "margin-left": '2px' }}>▶</span>
                      </div>
                    </div>
                  </Show>
                  <Show when={d.duration_seconds}>
                    <span class="mono" style={{ position: 'absolute', bottom: '6px', right: '6px', "font-size": '10px', padding: '2px 6px', "border-radius": '4px', background: 'rgba(0,0,0,0.75)', color: 'var(--text-primary)' }}>
                      {fmtDuration(Number(d.duration_seconds))}
                    </span>
                  </Show>
                </div>

                {/* Engagement + caption */}
                <div style={{ padding: '8px 10px' }}>
                  {/* Action buttons */}
                  <div style={{ display: 'flex', gap: '14px', "margin-bottom": '6px' }}>
                    <Show when={d.likes !== undefined}>
                      <span style={{ "font-size": '12px', color: 'var(--text-muted)', cursor: 'pointer' }}>♡ {Number(d.likes as number) > 1000 ? `${(Number(d.likes as number) / 1000).toFixed(1)}K` : String(d.likes)}</span>
                    </Show>
                    <Show when={d.comments_count || d.comments}>
                      <span style={{ "font-size": '12px', color: 'var(--text-muted)', cursor: 'pointer' }}>💬 {String(d.comments_count || (d.comments as any[])?.length || 0)}</span>
                    </Show>
                    <Show when={d.saves !== undefined}>
                      <span style={{ "font-size": '12px', color: 'var(--text-muted)', cursor: 'pointer' }}>🔖 {String(d.saves)}</span>
                    </Show>
                    <Show when={d.views !== undefined}>
                      <span style={{ "font-size": '12px', color: 'var(--text-ghost)' }}>👁 {Number(d.views as number) > 1000 ? `${(Number(d.views as number) / 1000).toFixed(0)}K` : String(d.views)}</span>
                    </Show>
                  </div>

                  {/* Caption */}
                  <Show when={caption}>
                    <p style={{ "font-size": '12px', color: 'var(--text-secondary)', "line-height": '1.5' }}>
                      <Show when={author.name}><span style={{ "font-weight": '600', color: 'var(--text-primary)' }}>{author.name} </span></Show>
                      {caption.length > 300 ? caption.slice(0, 300) + '...' : caption}
                    </p>
                  </Show>

                  {/* Tags */}
                  <Show when={d.tags && (d.tags as string[]).length > 0}>
                    <div style={{ display: 'flex', "flex-wrap": 'wrap', gap: '4px', "margin-top": '4px' }}>
                      <For each={(d.tags as string[]).slice(0, 6)}>{(tag) => (
                        <span style={{ "font-size": '11px', color: props.color }}>{`#${tag}`}</span>
                      )}</For>
                    </div>
                  </Show>

                  {/* Location */}
                  <Show when={d.location}>
                    <div style={{ "font-size": '10px', color: 'var(--text-muted)', "margin-top": '4px' }}>
                      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style={{ display: 'inline', "vertical-align": 'middle', "margin-right": '3px' }}><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>
                      {s(d.location as unknown)}
                    </div>
                  </Show>
                </div>
              </div>
            );
          }}</For>
        </div>
      </Show>
    </div>
  );
};

// ============ PRODUCT LAYOUT — Grid cards ============
const ProductLayout: Component<{ items: DataItem[]; color: string }> = (props) => {
  const [selectedId, setSelectedId] = createSignal<string | null>(null);
  const [imgIdx, setImgIdx] = createSignal(0);

  const selected = createMemo(() => {
    const id = selectedId();
    return id ? props.items.find(i => i.id === id) : null;
  });

  // Detail View
  const DetailView: Component<{ item: DataItem }> = (detailProps) => {
    const d = detailProps.item.data;
    const images = (): string[] => {
      const list: string[] = [];
      if (Array.isArray(d.images)) for (const img of d.images as string[]) { if (img) list.push(img); }
      const main = s(d.image_url) || s(d.thumbnail_url) || s(d.cover_url);
      if (main && !list.includes(main)) list.unshift(main);
      return list.length > 0 ? list : [];
    };
    const price = numVal(d.price);
    const rating = numVal(d.rating);
    const reviews = numVal(d.review_count || d.reviews_count);
    const brand = s(d.brand) || s(d.manufacturer) || s(d.seller);
    const desc = s(d.description) || s(d.summary) || s(d.details);
    const specs = d.specifications || d.specs || d.attributes;
    const inStock = d.in_stock !== false && d.availability !== 'out_of_stock';
    const category = s(d.category) || s(d.department);

    return (
      <div style={{ padding: '12px', overflow: 'auto', height: '100%' }}>
        {/* Back button */}
        <button
          onClick={() => { setSelectedId(null); setImgIdx(0); }}
          style={{ background: 'none', border: 'none', color: 'var(--accent-text)', cursor: 'pointer', "font-size": '12px', "margin-bottom": '8px', padding: '4px 0' }}
        >
          ← Back to products
        </button>

        {/* Image gallery */}
        <Show when={images().length > 0}>
          <div style={{ position: 'relative', "border-radius": '10px', overflow: 'hidden', background: '#fff', "margin-bottom": '12px' }}>
            <img
              src={images()[imgIdx()] || images()[0]}
              style={{ width: '100%', height: '220px', "object-fit": 'contain', padding: '8px' }}
            />
            <Show when={images().length > 1}>
              <div style={{ display: 'flex', gap: '4px', padding: '6px', "justify-content": 'center', background: 'rgba(0,0,0,0.3)' }}>
                <For each={images()}>{(img, idx) => (
                  <div
                    onClick={() => setImgIdx(idx())}
                    style={{
                      width: '36px', height: '36px', "border-radius": '4px', overflow: 'hidden', cursor: 'pointer',
                      border: imgIdx() === idx() ? `2px solid ${props.color}` : '2px solid transparent',
                    }}
                  >
                    <img src={img} style={{ width: '100%', height: '100%', "object-fit": 'cover' }} />
                  </div>
                )}</For>
              </div>
            </Show>
          </div>
        </Show>

        {/* Category breadcrumb */}
        <Show when={category}>
          <div style={{ "font-size": '10px', color: 'var(--text-muted)', "margin-bottom": '4px' }}>{category}</div>
        </Show>

        {/* Title */}
        <div style={{ "font-size": '15px', "font-weight": '600', color: 'var(--text-primary)', "line-height": '1.3', "margin-bottom": '6px' }}>
          {s(d.title) || s(d.name)}
        </div>

        {/* Brand */}
        <Show when={brand}>
          <div style={{ "font-size": '11px', color: 'var(--accent-text)', "margin-bottom": '6px' }}>by {brand}</div>
        </Show>

        {/* Rating */}
        <Show when={rating > 0}>
          <div style={{ display: 'flex', "align-items": 'center', gap: '6px', "margin-bottom": '8px' }}>
            <div style={{ display: 'flex', gap: '1px' }}>
              <For each={[1,2,3,4,5]}>{(star) => (
                <span style={{ color: star <= Math.round(rating) ? '#f59e0b' : 'var(--text-ghost)', "font-size": '12px' }}>★</span>
              )}</For>
            </div>
            <span style={{ "font-size": '11px', color: 'var(--text-secondary)' }}>{rating.toFixed(1)}</span>
            <Show when={reviews > 0}>
              <span style={{ "font-size": '10px', color: 'var(--text-muted)' }}>({reviews.toLocaleString()} reviews)</span>
            </Show>
          </div>
        </Show>

        {/* Price */}
        <div style={{ display: 'flex', "align-items": 'baseline', gap: '8px', "margin-bottom": '12px' }}>
          <span class="mono" style={{ "font-size": '22px', "font-weight": '700', color: 'var(--text-primary)' }}>
            ${price.toLocaleString('es-MX', { minimumFractionDigits: 2 })}
          </span>
          <Show when={d.original_price || d.compare_at_price}>
            <span class="mono" style={{ "font-size": '13px', color: 'var(--text-muted)', "text-decoration": 'line-through' }}>
              ${numVal(d.original_price || d.compare_at_price).toLocaleString('es-MX', { minimumFractionDigits: 2 })}
            </span>
          </Show>
        </div>

        {/* Stock status */}
        <div style={{ "font-size": '11px', color: inStock ? 'var(--green)' : 'var(--red)', "margin-bottom": '12px', "font-weight": '500' }}>
          {inStock ? 'In Stock' : 'Out of Stock'}
        </div>

        {/* Add to cart */}
        <button
          onClick={() => {
            cartStore.addToCart(d, detailProps.item.serviceId, detailProps.item.serviceId);
          }}
          disabled={!inStock}
          style={{
            width: '100%', padding: '10px', "border-radius": '8px',
            background: inStock ? props.color : 'var(--surface-2)',
            color: inStock ? '#fff' : 'var(--text-muted)',
            border: 'none', cursor: inStock ? 'pointer' : 'not-allowed',
            "font-size": '13px', "font-weight": '600',
            transition: 'opacity 150ms',
          }}
        >
          {inStock ? 'Add to Cart' : 'Unavailable'}
        </button>

        {/* Description */}
        <Show when={desc}>
          <div style={{ "margin-top": '16px', "border-top": '1px solid var(--border-subtle)', "padding-top": '12px' }}>
            <div style={{ "font-size": '12px', "font-weight": '600', color: 'var(--text-primary)', "margin-bottom": '6px' }}>About this item</div>
            <div style={{ "font-size": '11px', color: 'var(--text-secondary)', "line-height": '1.6', "white-space": 'pre-wrap' }}>{desc}</div>
          </div>
        </Show>

        {/* Specs */}
        <Show when={specs && typeof specs === 'object'}>
          <div style={{ "margin-top": '12px', "border-top": '1px solid var(--border-subtle)', "padding-top": '12px' }}>
            <div style={{ "font-size": '12px', "font-weight": '600', color: 'var(--text-primary)', "margin-bottom": '6px' }}>Specifications</div>
            <div style={{ display: 'grid', "grid-template-columns": 'auto 1fr', gap: '4px 12px' }}>
              <For each={Object.entries(specs as Record<string, unknown>)}>{([key, val]) => (
                <>
                  <span style={{ "font-size": '10px', color: 'var(--text-muted)', "text-transform": 'capitalize' }}>{key.replace(/_/g, ' ')}</span>
                  <span style={{ "font-size": '10px', color: 'var(--text-secondary)' }}>{String(val)}</span>
                </>
              )}</For>
            </div>
          </div>
        </Show>
      </div>
    );
  };

  return (
    <div style={{ height: '100%', overflow: 'auto' }}>
      <Show when={selected()} fallback={
        <div style={{ display: 'grid', "grid-template-columns": 'repeat(auto-fill, minmax(160px, 1fr))', gap: '8px', padding: '8px' }}>
          <For each={props.items}>{(item) => {
            const d = item.data;
            const img = s(d.thumbnail_url) || s(d.image_url) || s(d.cover_url) || (Array.isArray(d.images) ? s((d.images as string[])[0]) : '');
            const price = numVal(d.price);
            const rating = numVal(d.rating);
            const brand = s(d.brand) || s(d.manufacturer);
            return (
              <div
                class="hover-lift"
                style={{
                  background: 'var(--surface-1)', "border-radius": '10px', overflow: 'hidden',
                  border: '1px solid var(--border-subtle)', cursor: 'pointer',
                }}
                onClick={() => { setSelectedId(item.id); setImgIdx(0); }}
              >
                {/* Product image */}
                <div style={{ position: 'relative', background: '#fff', height: '120px', display: 'flex', "align-items": 'center', "justify-content": 'center' }}>
                  <Show when={img} fallback={
                    <div style={{ width: '100%', height: '100%', display: 'flex', "align-items": 'center', "justify-content": 'center', background: 'var(--surface-2)' }}>
                      <span style={{ "font-size": '24px', opacity: '0.3' }}>📦</span>
                    </div>
                  }>
                    <img src={img} style={{ "max-width": '90%', "max-height": '100px', "object-fit": 'contain' }} loading="lazy" />
                  </Show>
                </div>

                {/* Product info */}
                <div style={{ padding: '8px 10px' }}>
                  {/* Title — 2 lines max */}
                  <div style={{
                    "font-size": '11px', "font-weight": '500', color: 'var(--text-primary)',
                    overflow: 'hidden', display: '-webkit-box',
                    "-webkit-line-clamp": '2', "-webkit-box-orient": 'vertical',
                    "line-height": '1.3', height: '28px',
                  }}>
                    {s(d.title) || s(d.name)}
                  </div>

                  {/* Brand */}
                  <Show when={brand}>
                    <div style={{ "font-size": '9px', color: 'var(--text-muted)', "margin-top": '2px' }}>{brand}</div>
                  </Show>

                  {/* Rating */}
                  <Show when={rating > 0}>
                    <div style={{ display: 'flex', "align-items": 'center', gap: '2px', "margin-top": '3px' }}>
                      <For each={[1,2,3,4,5]}>{(star) => (
                        <span style={{ color: star <= Math.round(rating) ? '#f59e0b' : 'var(--text-ghost)', "font-size": '9px' }}>★</span>
                      )}</For>
                      <span style={{ "font-size": '9px', color: 'var(--text-muted)', "margin-left": '2px' }}>{rating.toFixed(1)}</span>
                    </div>
                  </Show>

                  {/* Price */}
                  <div style={{ display: 'flex', "align-items": 'baseline', gap: '4px', "margin-top": '4px' }}>
                    <span class="mono" style={{ "font-size": '14px', "font-weight": '700', color: 'var(--text-primary)' }}>
                      ${price.toLocaleString('es-MX', { minimumFractionDigits: 2 })}
                    </span>
                    <Show when={d.original_price || d.compare_at_price}>
                      <span class="mono" style={{ "font-size": '10px', color: 'var(--text-muted)', "text-decoration": 'line-through' }}>
                        ${numVal(d.original_price || d.compare_at_price).toLocaleString('es-MX', { minimumFractionDigits: 2 })}
                      </span>
                    </Show>
                  </div>

                  {/* Quick add to cart */}
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      cartStore.addToCart(d, item.serviceId, item.serviceId);
                    }}
                    style={{
                      width: '100%', padding: '5px', "margin-top": '6px', "border-radius": '6px',
                      background: `${props.color}20`, color: props.color,
                      border: `1px solid ${props.color}30`, cursor: 'pointer',
                      "font-size": '10px', "font-weight": '600',
                    }}
                  >
                    + Add to Cart
                  </button>
                </div>
              </div>
            );
          }}</For>
        </div>
      }>
        <DetailView item={selected()!} />
      </Show>
    </div>
  );
};

// ============ MUSIC LAYOUT — Music player with now playing + track list ============
const MusicLayout: Component<{ items: DataItem[]; color: string; panelId?: string }> = (props) => {
  const [playingIdx, setPlayingIdx] = createSignal<number | null>(null);

  const nowPlaying = () => playingIdx() !== null ? props.items[playingIdx()!] : null;
  const npData = () => nowPlaying()?.data || {};
  const npArtist = () => {
    const a = npData().artist;
    return typeof a === 'object' && a ? s((a as any).name) : s(a as unknown) || '';
  };
  const npAlbum = () => {
    const a = npData().album;
    return typeof a === 'object' && a ? s((a as any).name) : s(a as unknown) || '';
  };
  const npCover = () => {
    const al = npData().album;
    const cover = typeof al === 'object' && al ? s((al as any).cover_url) : '';
    return cover || s(npData().cover_url) || s(npData().thumbnail_url) || s(npData().image_url) || '';
  };
  const npSc = () => s(npData().soundcloud_url);

  const [shuffle, setShuffle] = createSignal(false);
  const [repeat, setRepeat] = createSignal<'off' | 'all' | 'one'>('off');
  const [paused, setPaused] = createSignal(false);
  const [elapsed, setElapsed] = createSignal(0);
  let progressTimer: ReturnType<typeof setInterval> | null = null;

  function startProgress() {
    stopProgress();
    setPaused(false);
    progressTimer = setInterval(() => setElapsed(e => e + 1), 1000);
  }
  function stopProgress() {
    if (progressTimer) { clearInterval(progressTimer); progressTimer = null; }
  }
  function resumeProgress() {
    stopProgress();
    setPaused(false);
    progressTimer = setInterval(() => setElapsed(e => e + 1), 1000);
  }

  onCleanup(() => stopProgress());

  const isPlaying = () => playingIdx() !== null && !paused();
  const hasTrack = () => playingIdx() !== null;

  const progressPct = () => {
    const dur = Number(npData().duration_seconds || 0);
    if (!dur || !hasTrack()) return 0;
    return Math.min(100, (elapsed() / dur) * 100);
  };

  const elapsedFmt = () => fmtDuration(elapsed());

  // Export now-playing info for the mini player in Topbar
  createEffect(() => {
    if (hasTrack()) {
      (window as any).__astral_now_playing = {
        title: s(npData().title) || s(npData().name) || '',
        artist: npArtist(),
        cover: npCover(),
        playing: isPlaying(),
        elapsed: elapsed(),
        duration: Number(npData().duration_seconds || 0),
        color: props.color,
        panelId: props.panelId,
        onToggle: () => togglePlay(),
        onNext: () => next(),
        onPrev: () => prev(),
      };
    } else {
      (window as any).__astral_now_playing = null;
    }
    // Dispatch event so Topbar can react
    window.dispatchEvent(new CustomEvent('astral:nowplaying'));
  });

  function play(idx: number) {
    if (playingIdx() === idx) {
      // Toggle pause/resume on same track
      togglePlay();
    } else {
      setPlayingIdx(idx);
      setElapsed(0);
      startProgress();
    }
  }

  function togglePlay() {
    if (paused()) {
      resumeProgress();
    } else {
      setPaused(true);
      stopProgress();
    }
  }
  function next() {
    const cur = playingIdx();
    if (cur === null) return;
    if (shuffle()) {
      setPlayingIdx(Math.floor(Math.random() * props.items.length));
    } else if (cur < props.items.length - 1) {
      setPlayingIdx(cur + 1);
    } else if (repeat() === 'all') {
      setPlayingIdx(0);
    }
    startProgress();
  }
  function prev() {
    const cur = playingIdx();
    if (cur !== null && cur > 0) { setPlayingIdx(cur - 1); startProgress(); }
  }
  function toggleRepeat() {
    setRepeat(r => r === 'off' ? 'all' : r === 'all' ? 'one' : 'off');
  }

  return (
    <div style={{ display: 'flex', "flex-direction": 'column', height: '100%' }}>
      {/* Now Playing card — shows when a track is selected (even if paused) */}
      <Show when={hasTrack() && nowPlaying()}>
        <div class="animate-scale-in" style={{
          margin: '8px', "border-radius": '14px', overflow: 'hidden',
          background: `linear-gradient(145deg, ${props.color}20, #0a0a12)`,
          border: `1px solid ${props.color}25`,
        }}>
          <div style={{ display: 'flex', gap: '12px', padding: '12px' }}>
            {/* Album art */}
            <div style={{ position: 'relative', width: '72px', height: '72px', "flex-shrink": '0' }}>
              <Show when={npCover()} fallback={
                <div style={{ width: '72px', height: '72px', "border-radius": '10px', background: `linear-gradient(135deg, ${props.color}40, ${props.color}15)`, display: 'flex', "align-items": 'center', "justify-content": 'center' }}>
                  <span style={{ "font-size": '28px', opacity: '0.6' }}>♫</span>
                </div>
              }>
                <img src={npCover()} style={{ width: '72px', height: '72px', "border-radius": '10px', "object-fit": 'cover', "box-shadow": `0 4px 16px ${props.color}30` }} />
              </Show>
              {/* Spinning indicator when playing */}
              <div style={{
                position: 'absolute', inset: '-3px', "border-radius": '13px',
                border: `2px solid ${props.color}40`,
                "border-top-color": props.color,
                animation: isPlaying() ? 'spin 3s linear infinite' : 'none',
              }} />
            </div>

            {/* Track info */}
            <div style={{ flex: '1', "min-width": '0', display: 'flex', "flex-direction": 'column', "justify-content": 'center' }}>
              <div style={{ "font-size": '13px', "font-weight": '600', color: 'var(--text-primary)', overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap' }}>
                {s(npData().title) || s(npData().name)}
              </div>
              <div style={{ "font-size": '11px', color: props.color, "margin-top": '2px' }}>{npArtist()}</div>
              <Show when={npAlbum()}><div style={{ "font-size": '10px', color: 'var(--text-muted)', "margin-top": '1px' }}>{npAlbum()}</div></Show>

              {/* Controls */}
              <div style={{ display: 'flex', "align-items": 'center', gap: '4px', "margin-top": '8px' }}>
                <MusicBtn onClick={() => setShuffle(s => !s)} size={22} active={shuffle()}>⇄</MusicBtn>
                <MusicBtn onClick={prev} size={24}>⏮</MusicBtn>
                <MusicBtn onClick={togglePlay} size={32} accent={props.color}>
                  {isPlaying() ? '⏸' : '▶'}
                </MusicBtn>
                <MusicBtn onClick={next} size={24}>⏭</MusicBtn>
                <MusicBtn onClick={toggleRepeat} size={22} active={repeat() !== 'off'}>
                  {repeat() === 'one' ? '🔂' : '🔁'}
                </MusicBtn>
                <div style={{ flex: '1' }} />
                <Show when={npData().duration_seconds}>
                  <span class="mono" style={{ "font-size": '10px', color: 'var(--text-ghost)' }}>{fmtDuration(Number(npData().duration_seconds))}</span>
                </Show>
              </div>
            </div>
          </div>

          {/* Progress bar + time */}
          <div style={{ padding: '0 12px 6px', display: 'flex', "align-items": 'center', gap: '8px' }}>
            <span class="mono" style={{ "font-size": '9px', color: 'var(--text-ghost)', "min-width": '30px' }}>{elapsedFmt()}</span>
            <div style={{ flex: '1', height: '3px', background: 'var(--surface-2)', "border-radius": '2px', overflow: 'hidden', cursor: 'pointer' }}
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const pct = (e.clientX - rect.left) / rect.width;
                const dur = Number(npData().duration_seconds || 0);
                if (dur) setElapsed(Math.floor(pct * dur));
              }}>
              <div style={{ height: '100%', width: `${progressPct()}%`, background: props.color, "border-radius": '2px', transition: 'width 1s linear' }} />
            </div>
            <span class="mono" style={{ "font-size": '9px', color: 'var(--text-ghost)', "min-width": '30px', "text-align": 'right' }}>
              {npData().duration_seconds ? fmtDuration(Number(npData().duration_seconds)) : ''}
            </span>
          </div>

          {/* SoundCloud embed (hidden visual, plays audio) */}
          <Show when={npSc() && isPlaying()}>
            <iframe
              width="100%" height="0" scrolling="no" frameborder="no" allow="autoplay"
              src={`https://w.soundcloud.com/player/?url=${encodeURIComponent(npSc())}&color=%23${props.color.replace('#','')}&auto_play=true&hide_related=true&show_comments=false&show_user=false&show_reposts=false&visual=false`}
              style={{ border: 'none', height: '1px', opacity: '0', position: 'absolute' }}
            />
          </Show>
        </div>
      </Show>

      {/* Track list — responsive: list when narrow, album grid when wide */}
      <TrackList items={props.items} color={props.color} playingIdx={playingIdx()} onPlay={play} />
    </div>
  );
};

/** Responsive track list — list view when narrow, album card grid when wide */
const TrackList: Component<{ items: DataItem[]; color: string; playingIdx: number | null; onPlay: (idx: number) => void }> = (props) => {
  const [wide, setWide] = createSignal(false);
  const setup = (el: HTMLDivElement) => {
    setWide(el.clientWidth >= 500);
    new ResizeObserver((entries) => { for (const e of entries) setWide(e.contentRect.width >= 500); }).observe(el);
  };

  return (
    <div ref={setup} style={{ flex: '1', overflow: 'auto' }}>
      <Show when={wide()} fallback={
        /* NARROW — compact list */
        <For each={props.items}>{(item, i) => {
          const d = item.data;
          const artist = (() => { const a = d.artist; return typeof a === 'object' && a ? s((a as any).name) : s(a as unknown) || ''; })();
          const album = (() => { const a = d.album; return typeof a === 'object' && a ? (a as any) : null; })();
          const cover = album?.cover_url || s(d.cover_url) || s(d.thumbnail_url) || '';
          const isActive = () => props.playingIdx === i();
          const hasSc = !!s(d.soundcloud_url);
          return (
            <div class="animate-fade-up" style={{
              "animation-delay": `${i() * 35}ms`,
              display: 'flex', "align-items": 'center', gap: '10px',
              padding: '6px 10px', cursor: 'pointer',
              background: isActive() ? `${props.color}10` : 'transparent',
              "border-left": isActive() ? `3px solid ${props.color}` : '3px solid transparent',
              transition: 'all 150ms ease',
            }} onClick={() => props.onPlay(i())}
              onMouseEnter={(e) => { if (!isActive()) e.currentTarget.style.background = 'var(--surface-1)'; }}
              onMouseLeave={(e) => { if (!isActive()) e.currentTarget.style.background = 'transparent'; }}
            >
              <div style={{ width: '20px', "text-align": 'center', "flex-shrink": '0' }}>
                <Show when={isActive()} fallback={<span class="mono" style={{ "font-size": '10px', color: 'var(--text-ghost)' }}>{i() + 1}</span>}>
                  <span style={{ color: props.color, "font-size": '12px' }}>♫</span>
                </Show>
              </div>
              <Show when={cover} fallback={<div style={{ width: '36px', height: '36px', "border-radius": '6px', background: props.color + '15', "flex-shrink": '0', display: 'flex', "align-items": 'center', "justify-content": 'center' }}><span style={{ "font-size": '14px', opacity: '0.4' }}>♪</span></div>}>
                <img src={cover} style={{ width: '36px', height: '36px', "border-radius": '6px', "object-fit": 'cover', "flex-shrink": '0', "box-shadow": isActive() ? `0 2px 8px ${props.color}30` : 'none', transition: 'box-shadow 200ms ease' }} loading="lazy" />
              </Show>
              <div style={{ flex: '1', "min-width": '0' }}>
                <div style={{ "font-size": '12px', "font-weight": isActive() ? '600' : '500', color: isActive() ? props.color : 'var(--text-primary)', overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap' }}>{s(d.title) || s(d.name)}</div>
                <div style={{ "font-size": '10px', color: 'var(--text-muted)' }}>{artist}{album ? ` · ${s(album.name)}` : ''}</div>
              </div>
              <Show when={hasSc}><span style={{ "font-size": '8px', padding: '1px 4px', "border-radius": '3px', background: '#ff550015', color: '#ff5500', "flex-shrink": '0' }}>SC</span></Show>
              <Show when={d.duration_seconds}><span class="mono" style={{ "font-size": '10px', color: 'var(--text-ghost)', "flex-shrink": '0' }}>{fmtDuration(Number(d.duration_seconds))}</span></Show>
            </div>
          );
        }}</For>
      }>
        {/* WIDE — album art grid cards */}
        <div style={{ display: 'grid', "grid-template-columns": 'repeat(auto-fill, minmax(140px, 1fr))', gap: '8px', padding: '10px' }}>
          <For each={props.items}>{(item, i) => {
            const d = item.data;
            const artist = (() => { const a = d.artist; return typeof a === 'object' && a ? s((a as any).name) : s(a as unknown) || ''; })();
            const album = (() => { const a = d.album; return typeof a === 'object' && a ? (a as any) : null; })();
            const cover = album?.cover_url || s(d.cover_url) || s(d.thumbnail_url) || '';
            const isActive = () => props.playingIdx === i();
            const hasSc = !!s(d.soundcloud_url);

            return (
              <div
                class="animate-fade-up hover-lift"
                style={{
                  "animation-delay": `${i() * 40}ms`,
                  "border-radius": '10px', overflow: 'hidden', cursor: 'pointer',
                  background: isActive() ? `${props.color}12` : 'var(--surface-1)',
                  border: isActive() ? `2px solid ${props.color}` : '2px solid transparent',
                  transition: 'all 200ms ease',
                }}
                onClick={() => props.onPlay(i())}
              >
                {/* Cover art — large */}
                <div style={{ position: 'relative', "aspect-ratio": '1', background: '#111' }}>
                  <Show when={cover} fallback={
                    <div style={{ width: '100%', height: '100%', background: `linear-gradient(135deg, ${props.color}30, ${props.color}08)`, display: 'flex', "align-items": 'center', "justify-content": 'center' }}>
                      <span style={{ "font-size": '36px', opacity: '0.3' }}>♫</span>
                    </div>
                  }>
                    <img src={cover} style={{ width: '100%', height: '100%', "object-fit": 'cover' }} loading="lazy" />
                  </Show>

                  {/* Play overlay */}
                  <div style={{
                    position: 'absolute', inset: '0',
                    display: 'flex', "align-items": 'center', "justify-content": 'center',
                    background: isActive() ? 'rgba(0,0,0,0.35)' : 'rgba(0,0,0,0)',
                    transition: 'background 200ms ease',
                  }}
                    onMouseEnter={(e) => e.currentTarget.style.background = 'rgba(0,0,0,0.35)'}
                    onMouseLeave={(e) => { if (!isActive()) e.currentTarget.style.background = 'rgba(0,0,0,0)'; }}
                  >
                    <Show when={isActive()}>
                      <div style={{
                        width: '36px', height: '36px', "border-radius": '50%',
                        background: props.color, display: 'flex', "align-items": 'center', "justify-content": 'center',
                        "box-shadow": `0 4px 12px ${props.color}50`,
                        animation: 'spin 3s linear infinite',
                      }}>
                        <span style={{ color: 'var(--text-primary)', "font-size": '14px' }}>♫</span>
                      </div>
                    </Show>
                  </div>

                  {/* Duration badge */}
                  <Show when={d.duration_seconds}>
                    <span class="mono" style={{ position: 'absolute', bottom: '4px', right: '4px', "font-size": '9px', padding: '1px 5px', "border-radius": '3px', background: 'rgba(0,0,0,0.75)', color: 'var(--text-primary)' }}>
                      {fmtDuration(Number(d.duration_seconds))}
                    </span>
                  </Show>

                  {/* SC badge */}
                  <Show when={hasSc}>
                    <span style={{ position: 'absolute', top: '4px', right: '4px', "font-size": '7px', padding: '1px 4px', "border-radius": '3px', background: '#ff5500', color: 'var(--text-primary)', "font-weight": '600' }}>SC</span>
                  </Show>
                </div>

                {/* Track info */}
                <div style={{ padding: '8px' }}>
                  <div style={{
                    "font-size": '11px', "font-weight": '600',
                    color: isActive() ? props.color : 'var(--text-primary)',
                    overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap',
                  }}>{s(d.title) || s(d.name)}</div>
                  <div style={{ "font-size": '10px', color: 'var(--text-muted)', "margin-top": '2px', overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap' }}>
                    {artist}
                  </div>
                  <Show when={album}>
                    <div style={{ "font-size": '9px', color: 'var(--text-ghost)', "margin-top": '1px' }}>{s(album.name)}</div>
                  </Show>
                </div>
              </div>
            );
          }}</For>
        </div>
      </Show>
    </div>
  );
};

/** Music control button */
const MusicBtn: Component<{ onClick: () => void; size: number; accent?: string; active?: boolean; children: any }> = (props) => (
  <button onClick={props.onClick} style={{
    width: `${props.size}px`, height: `${props.size}px`, "border-radius": '50%',
    display: 'flex', "align-items": 'center', "justify-content": 'center',
    background: props.accent ? props.accent : props.active ? 'var(--accent)' : 'var(--surface-2)',
    border: 'none', cursor: 'pointer',
    color: props.accent || props.active ? '#fff' : 'var(--text-secondary)',
    "font-size": `${props.size * 0.4}px`, transition: 'transform 100ms ease, background 150ms ease',
  }}
    onMouseDown={(e) => e.currentTarget.style.transform = 'scale(0.9)'}
    onMouseUp={(e) => e.currentTarget.style.transform = 'scale(1)'}
  >{props.children}</button>
);

// ============ ARTICLE LAYOUT — List + inline reader ============
const ArticleLayout: Component<{ items: DataItem[]; color: string }> = (props) => {
  const [readingId, setReadingId] = createSignal<string | null>(null);
  const readingItem = () => props.items.find(i => i.id === readingId());

  return (
    <div style={{ display: 'flex', "flex-direction": 'column', height: '100%' }}>
      {/* Reading mode — full article */}
      <Show when={readingItem()}>
        <div class="animate-slide-right" style={{ flex: '1', overflow: 'auto' }}>
          {/* Back button */}
          <div style={{ padding: '8px 12px', "border-bottom": '1px solid var(--border-subtle)', display: 'flex', "align-items": 'center', gap: '8px' }}>
            <button onClick={() => setReadingId(null)} style={{
              background: 'none', border: 'none', cursor: 'pointer', color: 'var(--accent-text)',
              "font-size": '11px', display: 'flex', "align-items": 'center', gap: '4px',
            }}>← Back to list</button>
          </div>

          {/* Article hero image */}
          <Show when={s(readingItem()!.data.image_url)}>
            <img src={s(readingItem()!.data.image_url)} style={{ width: '100%', height: '160px', "object-fit": 'cover' }} />
          </Show>

          {/* Article content */}
          <div style={{ padding: '16px 20px', "max-width": '640px', margin: '0 auto' }}>
            {/* Category badge */}
            <Show when={s(readingItem()!.data.category)}>
              <span style={{ "font-size": '9px', "text-transform": 'uppercase', "letter-spacing": '0.08em', color: props.color, "font-weight": '600' }}>
                {s(readingItem()!.data.category)}
              </span>
            </Show>

            {/* Title */}
            <h1 style={{ "font-size": '18px', "font-weight": '700', color: 'var(--text-primary)', "line-height": '1.3', "margin-top": '6px', "margin-bottom": '8px' }}>
              {s(readingItem()!.data.title) || s(readingItem()!.data.headline)}
            </h1>

            {/* Author + read time */}
            <div style={{ display: 'flex', "align-items": 'center', gap: '8px', "margin-bottom": '16px', "font-size": '11px', color: 'var(--text-muted)' }}>
              <Show when={s(readingItem()!.data.author_name)}>
                <span>By {s(readingItem()!.data.author_name)}</span>
              </Show>
              <Show when={readingItem()!.data.read_time_s}>
                <span>· {String(readingItem()!.data.read_time_s)}s read</span>
              </Show>
            </div>

            {/* Body — render markdown as text (basic) */}
            <div style={{ "font-size": '13px', "line-height": '1.75', color: 'var(--text-secondary)', "white-space": 'pre-wrap', "word-break": 'break-word' }}>
              {renderMarkdown(s(readingItem()!.data.body_md) || s(readingItem()!.data.body_markdown) || s(readingItem()!.data.body) || s(readingItem()!.data.content) || s(readingItem()!.data.summary))}
            </div>
          </div>
        </div>
      </Show>

      {/* Article list with staggered entrance + hover effects */}
      <Show when={!readingItem()}>
        <div style={{ flex: '1', overflow: 'auto', padding: '6px' }}>
          <For each={props.items}>{(item, i) => {
            const d = item.data;
            const img = s(d.image_url) || s(d.thumbnail_url) || s(d.cover_url) || '';
            const hasBody = !!(d.body_md || d.body_markdown || d.body || d.content);

            return (
              <div
                class="animate-fade-up"
                style={{
                  "animation-delay": `${i() * 70}ms`,
                  display: 'flex', gap: '10px', padding: '10px', "margin-bottom": '6px',
                  background: 'var(--surface-1)', "border-radius": '10px',
                  border: '1px solid var(--border-subtle)',
                  cursor: hasBody ? 'pointer' : 'default',
                  transition: 'transform 150ms ease, border-color 150ms ease, box-shadow 150ms ease',
                }}
                onClick={() => hasBody && setReadingId(item.id)}
                onMouseEnter={(e) => {
                  if (hasBody) {
                    e.currentTarget.style.transform = 'translateY(-1px)';
                    e.currentTarget.style.borderColor = `${props.color}30`;
                    e.currentTarget.style.boxShadow = `0 4px 12px rgba(0,0,0,0.2)`;
                  }
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.transform = 'translateY(0)';
                  e.currentTarget.style.borderColor = 'var(--border-subtle)';
                  e.currentTarget.style.boxShadow = 'none';
                }}
              >
                <Show when={img}>
                  <img src={img} style={{
                    width: '90px', height: '65px', "border-radius": '8px',
                    "object-fit": 'cover', "flex-shrink": '0',
                    transition: 'transform 200ms ease',
                  }} loading="lazy" />
                </Show>
                <div style={{ flex: '1', "min-width": '0' }}>
                  <div style={{ "font-size": '12px', "font-weight": '600', color: 'var(--text-primary)', "line-height": '1.35', "margin-bottom": '4px' }}>
                    {s(d.title) || s(d.headline) || s(d.subject)}
                  </div>
                  <Show when={s(d.summary)}>
                    <div style={{ "font-size": '10px', color: 'var(--text-muted)', "line-height": '1.4', overflow: 'hidden', "text-overflow": 'ellipsis', display: '-webkit-box', "-webkit-line-clamp": '2', "-webkit-box-orient": 'vertical' }}>
                      {s(d.summary)}
                    </div>
                  </Show>
                  <div style={{ display: 'flex', "align-items": 'center', gap: '6px', "margin-top": '5px' }}>
                    <Show when={s(d.author_name)}><span style={{ "font-size": '9px', color: 'var(--text-ghost)' }}>{s(d.author_name)}</span></Show>
                    <Show when={s(d.category)}><span style={{ "font-size": '9px', padding: '2px 6px', "border-radius": '4px', background: props.color + '15', color: props.color, "font-weight": '500' }}>{s(d.category)}</span></Show>
                    <Show when={d.read_time_s}><span class="mono" style={{ "font-size": '9px', color: 'var(--text-ghost)' }}>{String(d.read_time_s)}s</span></Show>
                    <Show when={hasBody}><span style={{ "font-size": '9px', color: 'var(--accent-text)', "font-weight": '500' }}>Read →</span></Show>
                  </div>
                </div>
              </div>
            );
          }}</For>
        </div>
      </Show>
    </div>
  );
};

/** Basic markdown to text renderer — strips # headers, keeps paragraphs */
function renderMarkdown(md: string): string {
  if (!md) return '';
  return md
    .replace(/^#{1,6}\s+/gm, '')  // strip header markers
    .replace(/\*\*(.*?)\*\*/g, '$1')  // bold
    .replace(/\*(.*?)\*/g, '$1')  // italic
    .replace(/`(.*?)`/g, '$1')  // inline code
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')  // links → text only
    .trim();
}

// ============ GENERIC LAYOUT ============
const GenericLayout: Component<{ items: DataItem[]; color: string }> = (props) => (
  <div style={{ padding: '8px' }}>
    <For each={props.items}>{(item) => (
      <div style={{ padding: '6px 8px', "border-bottom": '1px solid var(--border-subtle)' }}>
        <div style={{ "font-size": '11px', "font-weight": '500', color: 'var(--text-primary)' }}>{s(item.data.title) || s(item.data.name) || s(item.data.label) || 'Item'}</div>
        <Show when={s(item.data.description) || s(item.data.body)}><div style={{ "font-size": '10px', color: 'var(--text-muted)', "margin-top": '2px', overflow: 'hidden', "text-overflow": 'ellipsis', "white-space": 'nowrap' }}>{s(item.data.description) || s(item.data.body)}</div></Show>
      </div>
    )}</For>
  </div>
);

// ============ NAV BUTTON ============
const NavBtn: Component<{ onClick: () => void; disabled: boolean; children: any }> = (props) => (
  <button onClick={props.onClick} disabled={props.disabled} style={{
    width: '26px', height: '26px', "border-radius": '50%', display: 'flex', "align-items": 'center', "justify-content": 'center',
    background: props.disabled ? 'transparent' : 'var(--surface-2)', border: 'none',
    cursor: props.disabled ? 'default' : 'pointer', color: props.disabled ? 'var(--text-ghost)' : 'var(--text-secondary)',
    "font-size": '13px', opacity: props.disabled ? '0.3' : '1',
  }}>{props.children}</button>
);

// ============ HELPERS ============
function s(v: unknown): string { return typeof v === 'string' && v.length > 0 ? v : ''; }
function numVal(v: unknown): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'object' && v !== null) { const o = v as Record<string, unknown>; return Number(o.value ?? o.amount ?? 0) || 0; }
  return Number(v) || 0;
}
function fmtDuration(secs: number): string {
  const m = Math.floor(secs / 60); const s = secs % 60;
  return m >= 60 ? `${Math.floor(m/60)}:${String(m%60).padStart(2,'0')}:${String(s).padStart(2,'0')}` : `${m}:${String(s).padStart(2,'0')}`;
}

export default FloatingPanel;
