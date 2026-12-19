import { describe, expect, it } from 'vitest';
import { FocusEngine } from './focus-engine';
import type { CalibrationData, FocusEvent } from './types';

const saved: CalibrationData = { baselineEar: 0.22, baselineGazeCenter: { x: 0.48, y: 0.41 }, baselineBlinkRate: 26, isCalibrated: true };

describe('FocusEngine calibration', () => {
  it('uses a saved baseline in place of the five second calibration', () => {
    const engine = new FocusEngine();
    const events: FocusEvent[] = [];
    engine.on((e) => events.push(e));

    engine.applyCalibration(saved);
    expect(engine.getCalibration()).toEqual(saved);
    expect(events.map((e) => e.type)).toEqual(['calibration_complete']);

    // The camera asks to calibrate when it starts. With a saved baseline it
    // answers at once, so the "Look at the screen" overlay never sticks.
    engine.startCalibration();
    expect(engine.getIsCalibrating()).toBe(false);
    expect(events.map((e) => e.type)).toEqual(['calibration_complete', 'calibration_complete']);
    expect(events[1].data).toEqual(saved);
  });

  it('still runs the quick calibration when nothing is saved', () => {
    const engine = new FocusEngine();
    engine.startCalibration();
    expect(engine.getIsCalibrating()).toBe(true);
  });
});
