import { describe, expect, it } from 'vitest';
import { focusStatus } from './focus-status';
import type { FocusReadout } from './focus-model';

const readout = (over: Partial<FocusReadout> = {}): FocusReadout => ({
  score: 80, state: 'focused', parts: { activity: 100 }, usesCamera: false, ...over,
});
const base = { isAway: false, isCameraActive: false, isCalibrated: false, label: 'Locked in' };

describe('focusStatus', () => {
  it('keeps the away wording the browser walk looks for', () => {
    expect(focusStatus({ ...base, isAway: true, readout: readout() })).toBe('Away on another tab or app');
  });

  it('explains a score made without the camera', () => {
    expect(focusStatus({ ...base, readout: readout() })).toBe(
      'Locked in, judged from how you read and answer. Turn on the camera for a closer read.',
    );
  });

  it('uses the plain label once the camera takes part', () => {
    expect(focusStatus({ ...base, isCameraActive: true, isCalibrated: true, readout: readout({ usesCamera: true }) })).toBe('Locked in');
  });

  it('says when the page has been still for a long while', () => {
    expect(focusStatus({ ...base, readout: readout({ state: 'idle' }) })).toBe('Nothing has moved on the page for a while');
  });

  it('still shows the score while the camera calibrates', () => {
    expect(focusStatus({ ...base, isCameraActive: true, readout: readout() })).toBe('Locked in. Getting to know your face for a closer read.');
    expect(focusStatus({ ...base, isCameraActive: true, readout: null })).toBe('Getting to know your face');
  });

  it('asks for the camera when there is no score at all', () => {
    expect(focusStatus({ ...base, readout: null })).toBe('Turn on the camera to track focus');
  });
});
