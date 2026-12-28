import { ANDROGYNOUS_SCORES, SCORE_POINTS, SUB_RANGE_FROM_HZ } from './config';
import type { Measure, Zone } from './types';

/** 0 to 100, by straight lines between the measure's points. */
export function score(measure: Measure, value: number): number {
  const points = SCORE_POINTS[measure];
  const next = points.findIndex(([x]) => value < x);
  if (next === 0) return points[0][1];
  if (next === -1) return points[points.length - 1][1];
  const [x0, y0] = points[next - 1];
  const [x1, y1] = points[next];
  return y0 + ((value - x0) / (x1 - x0)) * (y1 - y0);
}

export function zoneOf(score: number): Zone {
  const [from, to] = ANDROGYNOUS_SCORES;
  return score < from ? 'masculine' : score > to ? 'feminine' : 'androgynous';
}

export function subRange(hz: number): 'bass' | keyof typeof SUB_RANGE_FROM_HZ {
  const { baritone, tenor, alto, soprano } = SUB_RANGE_FROM_HZ;
  return hz < baritone ? 'bass' : hz < tenor ? 'baritone' : hz < alto ? 'tenor' : hz < soprano ? 'alto' : 'soprano';
}
