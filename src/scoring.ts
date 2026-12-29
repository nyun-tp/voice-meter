import { FULLNESS_OFF, type SUB_RANGE_FROM_HZ } from './config';
import { LIVE, type Look } from './look';
import type { Measure, Zone } from './types';

/** 0 to 100, by straight lines between the measure's points. */
export function score(measure: Measure, value: number, look: Look = LIVE): number {
  const points = look.SCORE_POINTS[measure];
  const next = points.findIndex(([x]) => value < x);
  if (next === 0) return points[0][1];
  if (next === -1) return points[points.length - 1][1];
  const [x0, y0] = points[next - 1];
  const [x1, y1] = points[next];
  return y0 + ((value - x0) / (x1 - x0)) * (y1 - y0);
}

/** The value that scores `target`, which must lie between the scores of the measure's end points. */
export function valueAt(measure: Measure, target: number, look: Look = LIVE): number {
  const points = look.SCORE_POINTS[measure];
  const next = points.findIndex(([, y], i) => i > 0 && (target - points[i - 1][1]) * (target - y) <= 0);
  const [x0, y0] = points[next - 1];
  const [x1, y1] = points[next];
  return x0 + ((target - y0) / (y1 - y0)) * (x1 - x0);
}

export function zoneOf(score: number, look: Look = LIVE): Zone {
  const [from, to] = look.ANDROGYNOUS_SCORES;
  return score < from ? 'masculine' : score > to ? 'feminine' : 'androgynous';
}

export function subRange(hz: number, look: Look = LIVE): 'bass' | keyof typeof SUB_RANGE_FROM_HZ {
  const { baritone, tenor, alto, soprano } = look.SUB_RANGE_FROM_HZ;
  return hz < baritone ? 'bass' : hz < tenor ? 'baritone' : hz < alto ? 'tenor' : hz < soprano ? 'alto' : 'soprano';
}

export type Region = `${'full' | 'overfull' | 'underfull'}-${'fem' | 'andro' | 'masc'}`;

/** The fullness map's region at a size and weight position, each 0 (small, light) to 100 (large, heavy). */
export function regionOf(size: number, weight: number, look: Look = LIVE): Region {
  const [from, to] = look.ANDROGYNOUS_SCORES;
  // Positions run opposite to scores, so the borders are mirrored.
  const along = (size + weight) / 2;
  const off = weight - size;
  const fullness = off > FULLNESS_OFF ? 'overfull' : off < -FULLNESS_OFF ? 'underfull' : 'full';
  return `${fullness}-${along < 100 - to ? 'fem' : along > 100 - from ? 'masc' : 'andro'}`;
}
