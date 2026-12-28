// Vocal weight is H1*-H2*: how far the first harmonic stands above the second, with the formants taken out.
// It replaced the balance of energy above and below 1 kHz, which followed the vowel more than the voice.

import { WEIGHT_MIN_F1_PER_PITCH } from '../config';

// What one formant adds at `hz`, in dB over what it adds at 0 Hz (Iseli and Alwan, 2004).
function lift(hz: number, formant: number, sampleRate: number): number {
  const bandwidth = 80 + (120 * formant) / 5000; // the authors' estimate; measured ones are too noisy
  const r = Math.exp((-Math.PI * bandwidth) / sampleRate);
  const w = (2 * Math.PI * formant) / sampleRate;
  const o = (2 * Math.PI * hz) / sampleRate;
  const distance = (angle: number): number => 1 - 2 * r * Math.cos(angle) + r * r;
  return 10 * Math.log10(distance(w) ** 2 / (distance(o + w) * distance(o - w)));
}

// Power of a Hann-windowed window at one frequency.
function powerAt(window: Float32Array, sampleRate: number, hz: number): number {
  const step = (2 * Math.PI * hz) / sampleRate;
  const taper = (2 * Math.PI) / (window.length - 1);
  let re = 0;
  let im = 0;
  for (let i = 0; i < window.length; i++) {
    const v = window[i] * (0.5 - 0.5 * Math.cos(taper * i));
    re += v * Math.cos(step * i);
    im += v * Math.sin(step * i);
  }
  return re * re + im * im;
}

/** H1*-H2* in dB, higher is lighter; null without a pitch, two formants, sound, or F1 well above the pitch. */
export function h1h2(window: Float32Array, sampleRate: number, pitch: number | null, formants: number[]): number | null {
  if (pitch === null || formants.length < 2 || formants[0] < WEIGHT_MIN_F1_PER_PITCH * pitch) return null;
  const level = (hz: number): number =>
    formants.reduce((db, f) => db - lift(hz, f, sampleRate), 10 * Math.log10(powerAt(window, sampleRate, hz)));
  const difference = level(pitch) - level(2 * pitch);
  return Number.isFinite(difference) ? difference : null;
}
