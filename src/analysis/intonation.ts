import { SWING_MIN_VALUES, SWING_PERCENTILES } from '../config';

/** Semitones between the 10th and 90th percentile pitch, or null with too few values. */
export function pitchSwing(voicedHz: number[]): number | null {
  if (voicedHz.length < SWING_MIN_VALUES) return null;
  const sorted = Float64Array.from(voicedHz).sort();
  const [low, high] = SWING_PERCENTILES.map((p) => {
    const at = p * (sorted.length - 1);
    const below = Math.floor(at);
    const above = Math.ceil(at);
    return sorted[below] + (at - below) * (sorted[above] - sorted[below]);
  });
  return 12 * Math.log2(high / low);
}
