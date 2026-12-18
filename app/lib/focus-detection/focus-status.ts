import type { FocusReadout } from './focus-model';

/** The line under the score. The score itself works with or without the camera. */
export function focusStatus({ isAway, isCameraActive, isCalibrated, readout, label }: {
  isAway: boolean;
  isCameraActive: boolean;
  isCalibrated: boolean;
  readout: FocusReadout | null;
  label: string;
}): string {
  if (isAway) return 'Away on another tab or app';
  if (readout?.state === 'idle') return 'Nothing has moved on the page for a while';
  if (isCameraActive && !isCalibrated) {
    return readout ? `${label}. Getting to know your face for a closer read.` : 'Getting to know your face';
  }
  if (!readout) return isCameraActive ? label : 'Turn on the camera to track focus';
  if (!readout.usesCamera) return `${label}, judged from how you read and answer. Turn on the camera for a closer read.`;
  return label;
}
