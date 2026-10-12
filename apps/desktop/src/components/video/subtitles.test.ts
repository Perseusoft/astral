import { describe, expect, it } from 'vitest';
import {
  activeSubtitleLabel,
  defaultSubtitleChoice,
  hasSubtitles,
  hlsSubtitleOptions,
  mergeSubtitleMenus,
  SUBTITLES_OFF,
  textTrackOptions,
} from './subtitles';

/**
 * One menu from two sources that must never be shown together.
 *
 * hls.js mirrors its subtitle renditions into the element's `textTracks`, so a
 * player that lists both ends up with "English", "English" and "en" in the
 * menu and only one of the three working. The precedence rule is what stops
 * that, and it is the thing most worth a test here.
 */

describe('hlsSubtitleOptions', () => {
  it('lists the manifest renditions in order', () => {
    expect(
      hlsSubtitleOptions([
        { name: 'English', lang: 'en' },
        { name: 'Español', lang: 'es' },
      ]),
    ).toEqual([
      { id: 0, label: 'English', lang: 'en', forced: false },
      { id: 1, label: 'Español', lang: 'es', forced: false },
    ]);
  });

  /**
   * A forced-narrative track subtitles only the foreign dialogue. Selecting it
   * by accident looks exactly like subtitles that failed to appear, so it is
   * flagged.
   */
  it('flags a forced track', () => {
    expect(hlsSubtitleOptions([{ name: 'English (forced)', lang: 'en', forced: true }])[0]!.forced).toBe(
      true,
    );
  });

  it('labels a nameless track by its language, then by position', () => {
    expect(hlsSubtitleOptions([{ lang: 'ja' }])[0]!.label).toBe('JA');
    expect(hlsSubtitleOptions([{}, {}])[1]!.label).toBe('Track 2');
  });

  it('is empty for no tracks', () => {
    expect(hlsSubtitleOptions([])).toEqual([]);
    expect(hlsSubtitleOptions(null)).toEqual([]);
  });
});

describe('textTrackOptions', () => {
  it('takes subtitles and captions', () => {
    expect(
      textTrackOptions([
        { label: 'English', language: 'en', kind: 'subtitles' },
        { label: 'English CC', language: 'en', kind: 'captions' },
      ]),
    ).toHaveLength(2);
  });

  /**
   * A metadata track carries ID3 or chapters and is not something a user
   * picks; `descriptions` is audio description and needs a different control.
   */
  it('skips the kinds that are not subtitles', () => {
    const options = textTrackOptions([
      { kind: 'metadata', label: 'id3' },
      { label: 'English', language: 'en', kind: 'subtitles' },
      { kind: 'descriptions', label: 'AD' },
      { kind: 'chapters', label: 'Chapters' },
    ]);
    expect(options).toEqual([{ id: 1, label: 'English', lang: 'en' }]);
  });

  /**
   * The index must stay the index into `video.textTracks`, because that is
   * what `textTracks[id].mode = 'showing'` is applied to. Renumbering after
   * filtering would turn on the wrong track — or the ID3 track.
   */
  it('keeps the original index after filtering', () => {
    const options = textTrackOptions([
      { kind: 'metadata' },
      { kind: 'metadata' },
      { kind: 'subtitles', label: 'English' },
    ]);
    expect(options[0]!.id).toBe(2);
  });

  it('treats a track with no kind as subtitles, which is the HTML default', () => {
    expect(textTrackOptions([{ label: 'English' }])).toHaveLength(1);
  });
});

describe('mergeSubtitleMenus', () => {
  /** The rule: hls.js wins when it has anything, because it mirrors into the
      element's list and only its own switch works for those renditions. */
  it('prefers hls.js and does not append the mirrored copies', () => {
    const merged = mergeSubtitleMenus(
      [{ name: 'English', lang: 'en' }],
      [
        { label: 'English', language: 'en', kind: 'subtitles' },
        { label: 'en', language: 'en', kind: 'subtitles' },
      ],
    );
    expect(merged.via).toBe('hls');
    expect(merged.options).toHaveLength(1);
  });

  it('falls back to the element tracks when hls.js has none', () => {
    const merged = mergeSubtitleMenus([], [{ label: 'English', kind: 'subtitles' }]);
    expect(merged.via).toBe('element');
    expect(merged.options).toHaveLength(1);
  });

  it('says `none` when there is nothing, so the control can be hidden', () => {
    expect(mergeSubtitleMenus([], []).via).toBe('none');
    expect(mergeSubtitleMenus(null, null).options).toEqual([]);
  });
});

describe('hasSubtitles', () => {
  it('gates the control on there being something to pick', () => {
    expect(hasSubtitles([])).toBe(false);
    expect(hasSubtitles([{ id: 0, label: 'English' }])).toBe(true);
  });
});

describe('defaultSubtitleChoice', () => {
  const options = [
    { id: 0, label: 'English (forced)', lang: 'en', forced: true },
    { id: 1, label: 'Español', lang: 'es' },
    { id: 2, label: 'English', lang: 'en' },
  ];

  it('prefers an unforced track in the UI language', () => {
    expect(defaultSubtitleChoice(options, 'en-GB')).toBe(2);
    expect(defaultSubtitleChoice(options, 'es-ES')).toBe(1);
  });

  it('falls back to the first unforced track for a language it does not have', () => {
    expect(defaultSubtitleChoice(options, 'ja')).toBe(1);
  });

  /** A forced track is the last choice: turning it on reads as broken subtitles. */
  it('takes a forced track only when there is nothing else', () => {
    expect(defaultSubtitleChoice([options[0]!], 'en')).toBe(0);
  });

  it('is off when there is nothing to choose', () => {
    expect(defaultSubtitleChoice([], 'en')).toBe(SUBTITLES_OFF);
  });

  it('works with no preferred language at all', () => {
    expect(defaultSubtitleChoice(options)).toBe(1);
  });
});

describe('activeSubtitleLabel', () => {
  const options = [{ id: 0, label: 'English', lang: 'en' }];

  it('names the selected track, or says off', () => {
    expect(activeSubtitleLabel(options, 0)).toBe('English');
    expect(activeSubtitleLabel(options, SUBTITLES_OFF)).toBe('Off');
    expect(activeSubtitleLabel(options, SUBTITLES_OFF, 'Desactivados')).toBe('Desactivados');
  });

  /** A live playlist can drop a rendition while it is selected. */
  it('says off for a selection that no longer exists', () => {
    expect(activeSubtitleLabel(options, 7)).toBe('Off');
  });
});
