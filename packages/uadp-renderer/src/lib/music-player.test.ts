import { describe, expect, it } from 'vitest';
import {
  controlRequest,
  formatClock,
  nextRepeat,
  plainText,
  progressPercent,
  readMusicPlayer,
  safeArtwork,
  seekTarget,
  stateAllows,
} from './music-player';
import { defaultConfigs } from '../defaults/index';

/** The SDK §6.3 example, verbatim in shape. */
const STATE = {
  uadp_type: 'uadp:playback_state',
  uadp_version: '1.0',
  id: 'homefi:playback',
  ts: 1762250123,
  label: 'Flowers — Miley Cyrus',
  item_id: 'tidal:251380837',
  position_s: 42.3,
  playing: true,
  device: 'MacBook Pro speakers',
  item: {
    uadp_type: 'uadp:media_item',
    id: 'tidal:251380837',
    type: 'track',
    title: 'Flowers',
    creator: { name: 'Miley Cyrus' },
    duration_s: 200,
    thumbnail_url: 'http://127.0.0.1:49731/uadp/v1/cover/dGlkYWw6MjUx',
    ext: { homefi: { album: 'Endless Summer Vacation', quality: 'FLAC' } },
  },
  capabilities: { seek: true, volume: true, shuffle: true, repeat: true, previous: true },
  volume: 0.8,
  shuffle: false,
  repeat: 'off',
};

describe('readMusicPlayer — a plugin state, read defensively', () => {
  it('reads the canonical example', () => {
    const v = readMusicPlayer(STATE)!;
    expect(v.label).toBe('Flowers — Miley Cyrus');
    expect(v.playing).toBe(true);
    expect(v.item).toMatchObject({ id: 'tidal:251380837', title: 'Flowers', artist: 'Miley Cyrus', album: 'Endless Summer Vacation', duration: 200 });
    expect(v.position).toBeCloseTo(42.3);
    expect(v.capabilities).toEqual({ seek: true, volume: true, shuffle: true, repeat: true, previous: true });
    expect(v.volume).toBe(0.8);
    expect(v.device).toBe('MacBook Pro speakers');
  });

  it('never keeps a cover URL the webview would need the token (or the Internet) for', () => {
    expect(readMusicPlayer(STATE)!.item!.artwork).toBeNull();
    const inline = { ...STATE, item: { ...STATE.item, thumbnail_url: 'data:image/png;base64,AAAA' } };
    expect(readMusicPlayer(inline)!.item!.artwork).toBe('data:image/png;base64,AAAA');
    expect(safeArtwork('https://evil.example/x.png')).toBeNull();
    expect(safeArtwork('javascript:alert(1)')).toBeNull();
    expect(safeArtwork('data:text/html;base64,PHNjcmlwdD4=')).toBeNull();
    expect(safeArtwork('data:image/svg+xml;utf8,<svg/>')).toBe('data:image/svg+xml;utf8,<svg/>');
  });

  it('treats "nothing loaded" as a state, not an error', () => {
    const v = readMusicPlayer({ ...STATE, item: null, playing: true })!;
    expect(v.item).toBeNull();
    // `playing` with nothing loaded is a contradiction; nothing is playing.
    expect(v.playing).toBe(false);
    expect(progressPercent(v)).toBeNull();
  });

  it('refuses what is not a playback state, and survives garbage fields', () => {
    expect(readMusicPlayer(null)).toBeNull();
    expect(readMusicPlayer('x')).toBeNull();
    expect(readMusicPlayer({ uadp_type: 'uadp:task_summary' })).toBeNull();
    const v = readMusicPlayer({
      uadp_type: 'uadp:playback_state',
      playing: 'yes',
      position_s: 'NaN',
      volume: 7,
      repeat: 'forever',
      capabilities: { seek: 'true' },
      item: { id: 3, title: { html: '<b>x</b>' } },
    })!;
    expect(v.playing).toBe(false);
    expect(v.position).toBe(0);
    expect(v.volume).toBe(1);
    expect(v.repeat).toBe('off');
    expect(v.capabilities.seek).toBe(false);
    expect(v.item).toBeNull();
  });

  it('keeps markup as text and strips bidi/control characters', () => {
    const v = readMusicPlayer({ ...STATE, item: { ...STATE.item, title: '<img src=x onerror=alert(1)>‮\u0007ok' } })!;
    expect(v.item!.title).toBe('<img src=x onerror=alert(1)>ok');
    expect(plainText('a'.repeat(400)).length).toBeLessThanOrEqual(300);
  });

  it('clamps the playhead into the item', () => {
    expect(readMusicPlayer({ ...STATE, position_s: 999 })!.position).toBe(200);
    expect(readMusicPlayer({ ...STATE, position_s: -5 })!.position).toBe(0);
  });
});

describe('controls', () => {
  it('follows the declared capabilities', () => {
    const v = readMusicPlayer({ ...STATE, capabilities: { seek: false, volume: false, previous: false } })!;
    expect(stateAllows(v, 'toggle')).toBe(true);
    expect(stateAllows(v, 'next')).toBe(true);
    expect(stateAllows(v, 'previous')).toBe(false);
    expect(stateAllows(v, 'seek')).toBe(false);
    expect(stateAllows(v, 'volume')).toBe(false);
    expect(stateAllows(v, 'shuffle')).toBe(false);
  });

  it('bounds every parameter it sends', () => {
    expect(controlRequest('toggle')).toEqual({ action: 'playback.control', params: { action: 'toggle' } });
    expect(controlRequest('seek', -3).params.position_s).toBe(0);
    expect(controlRequest('volume', 1.7).params.value).toBe(1);
    expect(controlRequest('volume', 0.333).params.value).toBe(0.33);
    expect(controlRequest('repeat', 'one').params.mode).toBe('one');
    expect(controlRequest('shuffle', true).params.on).toBe(true);
  });

  it('maps a click on the bar onto the item length', () => {
    const v = readMusicPlayer(STATE)!;
    expect(seekTarget(v, 0.5)).toBe(100);
    expect(seekTarget(v, 2)).toBe(200);
    expect(seekTarget(readMusicPlayer({ ...STATE, item: null })!, 0.5)).toBeNull();
  });

  it('cycles repeat and formats clocks', () => {
    expect(nextRepeat('off')).toBe('all');
    expect(nextRepeat('all')).toBe('one');
    expect(nextRepeat('one')).toBe('off');
    expect(formatClock(42.3)).toBe('0:42');
    expect(formatClock(3725)).toBe('1:02:05');
    expect(progressPercent(readMusicPlayer(STATE)!)).toBeCloseTo(21.15);
  });
});

describe('the music_player ComponentConfig', () => {
  it('has a default for uadp:playback_state', () => {
    expect(defaultConfigs['uadp:playback_state']).toMatchObject({ uadp_type: 'uadp:playback_state', media_autoplay: false });
  });
});
