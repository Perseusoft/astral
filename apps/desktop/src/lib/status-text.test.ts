import { describe, expect, it } from 'vitest';
import { splitStatusText } from './status-text';

describe('splitStatusText', () => {
  it('splits the idle line at the dash', () => {
    expect(splitStatusText('ready — ask me anything')).toEqual({ head: 'ready', hint: 'ask me anything' });
  });
  it('keeps a line without a dash whole', () => {
    expect(splitStatusText('generating response')).toEqual({ head: 'generating response', hint: '' });
  });
});
