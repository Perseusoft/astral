import { describe, expect, it } from 'vitest';
import { ERROR_NOTICE_BOTTOM_PX, LAYER } from './layers';

describe('shell layers (#110)', () => {
  it('stacks the error report notice and its viewer above the input row', () => {
    expect(LAYER.errorReportsNotice).toBeGreaterThan(LAYER.inputRow);
    expect(LAYER.errorReportsViewer).toBeGreaterThan(LAYER.inputRow);
  });

  it('keeps the notice below the modal dialogs', () => {
    expect(LAYER.errorReportsNotice).toBeLessThan(LAYER.modal);
    expect(LAYER.errorReportsViewer).toBeLessThan(LAYER.modal);
  });

  it('places the notice clear of the 80px input row', () => {
    expect(ERROR_NOTICE_BOTTOM_PX).toBeGreaterThan(80);
  });
});
