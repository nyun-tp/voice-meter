// What a reading looks like depends on these. A clip is shown with the ones it was recorded with.
import * as config from './config';

export type Look = Pick<
  typeof config,
  | 'SCORE_POINTS'
  | 'ANDROGYNOUS_SCORES'
  | 'SUB_RANGE_FROM_HZ'
  | 'CHART_PITCH_HZ'
  | 'CHART_MARGIN'
  | 'CHART_SECONDS'
  | 'BRIDGE_FRAMES'
  | 'HOLD_AFTER_S'
  | 'PITCH_STEP_S'
  | 'RESONANCE_MIN_SAMPLE_RATE'
  | 'METER_SHARES'
  | 'SIZE_ABOVE_ROOM_DB'
>;
export const LIVE: Look = config;

// A difference in these changes what a value means; the rest is only timing.
const SCALES = ['SCORE_POINTS', 'ANDROGYNOUS_SCORES', 'SUB_RANGE_FROM_HZ', 'CHART_PITCH_HZ', 'CHART_MARGIN', 'METER_SHARES', 'SIZE_ABOVE_ROOM_DB'] as const;

const number = (v: unknown): boolean => Number.isFinite(v);
const pair = (v: unknown): boolean => Array.isArray(v) && v.length === 2 && v.every(number);

/** Whether stored data, which may be from any version or damaged, can be drawn with. */
function usable(v: any): v is Look {
  return (
    Object.keys(LIVE.SCORE_POINTS).every((measure) => {
      const points = v?.SCORE_POINTS?.[measure];
      return Array.isArray(points) && points.every(pair) && [0, 100].every((end) => points.some((p) => p[1] === end));
    }) &&
    pair(v.ANDROGYNOUS_SCORES) &&
    pair(v.CHART_PITCH_HZ) &&
    Object.keys(LIVE.SUB_RANGE_FROM_HZ).every((name) => number(v.SUB_RANGE_FROM_HZ?.[name])) &&
    [v.CHART_MARGIN, v.CHART_SECONDS, v.BRIDGE_FRAMES, v.HOLD_AFTER_S, v.PITCH_STEP_S, v.RESONANCE_MIN_SAMPLE_RATE].every(
      number,
    )
  );
}

/** The look for a clip's stored config, and whether to say it was measured with an earlier version. */
export function lookOf(stored: unknown): { look: Look; earlier: boolean } {
  if (!usable(stored)) return { look: LIVE, earlier: true };
  return { look: stored, earlier: SCALES.some((key) => JSON.stringify(stored[key]) !== JSON.stringify(LIVE[key])) };
}
