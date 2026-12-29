import { fileURLToPath } from 'node:url';

export const VOICES = {
  high: { f0: 220, spacing: 1180 },
  low: { f0: 100, spacing: 970 },
  // For the fullness map: a weak first harmonic reads heavy, a strong one light.
  smallHeavy: { f0: 200, spacing: 1450, h1Db: -12 },
  largeLight: { f0: 110, spacing: 950, h1Db: 18 },
  // Clear for 4 s, then 12 s with F3 and F4 under a room's noise: setup.ts builds it.
  fading: { f0: 200, spacing: 1400 },
  // Under that noise from the start, so that size is never read.
  buried: { f0: 200, spacing: 1400 },
};

export const wavPath = (voice: keyof typeof VOICES): string =>
  fileURLToPath(new URL(`../node_modules/.cache/voice-meter/${voice}.wav`, import.meta.url));

/** Chromium switches that play a WAV into the microphone; `allow` answers the permission prompt. */
export const fakeMic = (voice: keyof typeof VOICES, allow = true): string[] => [
  '--use-fake-device-for-media-stream',
  `--use-file-for-fake-audio-capture=${wavPath(voice)}`,
  ...(allow ? ['--use-fake-ui-for-media-stream'] : []),
];
