import { describe, expect, it } from 'vitest';
import { hasTypeView, musicCan, musicPlayerConfig, pluginViews, readPlaylists, readTrackPage, resultConfig } from './plugin-views';
import { fixtureGenericSummary, fixtureMusicSummary, fixtureTrack } from './plugin-fixtures';
import en from '../i18n/en';
import es from '../i18n/es';

describe('plugin type → views → ComponentConfig', () => {
  it('music: now playing, library, playlists and search when declared and granted', () => {
    const views = pluginViews(fixtureMusicSummary());
    expect(views.map((v) => v.id)).toEqual(['now', 'library', 'playlists', 'search']);
    for (const v of views) {
      expect(en[v.labelKey], v.labelKey).toBeTruthy();
      expect(es[v.labelKey], v.labelKey).toBeTruthy();
    }
  });

  it('music without the optional actions keeps only now playing', () => {
    const s = fixtureMusicSummary({ actions: ['playback.state', 'playback.control'] });
    expect(pluginViews(s).map((v) => v.id)).toEqual(['now']);
    expect(musicCan(s, 'queueList')).toBe(false);
  });

  it('a declared action whose scope was not granted is not offered', () => {
    const s = fixtureMusicSummary({ scopes: ['player:read', 'player:control'] });
    expect(pluginViews(s).map((v) => v.id)).toEqual(['now']);
    expect(musicCan(s, 'queueAdd')).toBe(false);
    expect(musicCan(s, 'queuePlay')).toBe(true);
  });

  it('video has no playlists tab', () => {
    const s = fixtureMusicSummary({ type: 'video' });
    expect(pluginViews(s).map((v) => v.id)).not.toContain('playlists');
  });

  it('generic and not-yet-drawn types fall to the actions floor', () => {
    expect(pluginViews(fixtureGenericSummary()).map((v) => v.id)).toEqual(['actions']);
    expect(pluginViews(fixtureMusicSummary({ type: 'tasks' })).map((v) => v.id)).toEqual(['actions']);
    expect(hasTypeView(fixtureMusicSummary({ type: 'notes' }))).toBe(false);
    expect(hasTypeView(fixtureMusicSummary())).toBe(true);
  });

  it('music_player config takes the plugin accent only when it is a plain colour', () => {
    expect(musicPlayerConfig(fixtureMusicSummary()).theme.accent).toBe('#0891B2');
    expect(musicPlayerConfig(fixtureMusicSummary({ accent: 'url(javascript:x)' })).theme.accent).toBe('#0891B2');
    expect(musicPlayerConfig(fixtureMusicSummary({ accent: '#ff0000' }), 'compact')).toMatchObject({
      uadp_type: 'uadp:playback_state',
      layout: 'compact',
      density: 'compact',
      theme: { accent: '#ff0000' },
    });
  });

  it('results draw with their type default, or Unknown', () => {
    expect(resultConfig('uadp:playlist').uadp_type).toBe('uadp:playlist');
    expect(resultConfig('uadp:never_heard').uadp_type).toBe('uadp:unknown');
  });
});

describe('lists from plugin answers', () => {
  it('reads a page of tracks and its cursor', () => {
    const page = readTrackPage({ items: [fixtureTrack(0), fixtureTrack(1)], cursor: '5', total: 23 });
    expect(page.cursor).toBe('5');
    expect(page.items[0]).toEqual({ id: 'trk_1000', title: 'Flowers', artist: 'Miley Cyrus', duration: 200 });
  });

  it('drops items it could not name back to the plugin, and keeps markup as text', () => {
    const page = readTrackPage({
      items: [{ id: '../../etc/passwd x' }, { id: 'ok', title: '<script>alert(1)</script>' }, { title: 'no id' }, 'x'],
      cursor: '',
    });
    expect(page.items).toEqual([{ id: 'ok', title: '<script>alert(1)</script>', artist: '', duration: null }]);
    expect(page.cursor).toBeNull();
  });

  it('reads playlists as uadp:playlist objects only', () => {
    const lists = readPlaylists({ items: [{ id: 'a', name: 'Focus' }, { uadp_type: 'uadp:post', id: 'b' }, null] });
    expect(lists).toEqual([{ id: 'a', name: 'Focus', uadp_type: 'uadp:playlist' }]);
  });
});

