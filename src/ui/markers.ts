// Where things go, with no canvas and no DOM.
import {
  FULLNESS_OFF,
  CHART_PITCH_HZ,
  MEDIAN_FORGET_AFTER_S,
  PITCH_STEP_S,
  SIZE_LOST_PAUSE_S,
  SIZE_LOST_S,
  TRAIL_SECONDS,
} from '../config';
import { LIVE, type Look } from '../look';
import { score, type fullnessOf } from '../scoring';
import type { Frame, Measure, MeterReading, Zone } from '../types';

export const METER_PAD = 12; // meter track inset, room for half a heart
const LABEL_GAP = 8;
const DOT_CLEARANCE = 8;
const ROUNDING_S = 1e-6;
// Each row holds two labels, so they always fit side by side.
const LABEL_ROW: Record<Measure, 0 | 1> = { pitch: 0, weight: 0, resonance: 1, intonation: 1 };
// Dot rows by label row, so a dot sits on the side of the bar its name is on.
const INNER_DOT_ROW = [1, 2];
const OUTER_DOT_ROW = [0, 3];

export interface PlacedMarker {
  measure: Measure;
  dotX: number;
  dotRow: number; // 0..3 from the top of the bar
  labelX: number; // center of the label
  labelRow: 0 | 1;
}

export function placeMarkers(
  markers: MeterReading['markers'],
  width: number,
  labelWidth: (m: Measure) => number,
): PlacedMarker[] {
  const placed = (Object.keys(markers) as Measure[]).map((measure) => {
    const dotX = METER_PAD + (markers[measure]! / 100) * (width - 2 * METER_PAD);
    return { measure, dotX, dotRow: 0, labelX: dotX, labelRow: LABEL_ROW[measure] };
  });
  placed.sort((a, b) => a.dotX - b.dotX);

  for (const row of [0, 1]) {
    const labels = placed.filter((m) => m.labelRow === row);
    const half = labels.map((m) => labelWidth(m.measure) / 2);
    // Two that collide move apart equally, then the canvas edges have the last word.
    if (labels.length === 2) {
      const short = half[0] + half[1] + LABEL_GAP - (labels[1].labelX - labels[0].labelX);
      if (short > 0) {
        labels[0].labelX -= short / 2;
        labels[1].labelX += short / 2;
      }
    }
    let edge = 0;
    labels.forEach((m, i) => {
      m.labelX = Math.max(m.labelX, edge + half[i]);
      edge = m.labelX + half[i] + LABEL_GAP;
    });
    edge = width;
    for (let i = labels.length - 1; i >= 0; i--) {
      labels[i].labelX = Math.min(labels[i].labelX, edge - half[i]);
      edge = labels[i].labelX - half[i] - LABEL_GAP;
    }

    for (const m of labels) m.dotRow = INNER_DOT_ROW[row];
    // Stacked: the steeper line goes to the outer dot, so neither line runs through the other dot.
    if (labels.length === 2 && labels[1].dotX - labels[0].dotX < DOT_CLEARANCE) {
      const slant = (m: PlacedMarker): number => Math.abs(m.labelX - m.dotX);
      (slant(labels[0]) <= slant(labels[1]) ? labels[0] : labels[1]).dotRow = OUTER_DOT_ROW[row];
    }
  }
  return placed;
}

/** Height of `value` in a chart `height` tall, feminine end up and clamped. */
export function chartY(measure: Measure, value: number, height: number, look: Look = LIVE): number {
  let share: number;
  if (measure === 'pitch') {
    const [bottom, top] = CHART_PITCH_HZ; // the axis is today's for every clip
    share = Math.log(value / bottom) / Math.log(top / bottom);
  } else {
    const at = (score: number): number => look.SCORE_POINTS[measure].find((point) => point[1] === score)![0];
    const span = at(100) - at(0);
    share = (value - at(0) + look.CHART_MARGIN * span) / ((1 + 2 * look.CHART_MARGIN) * span);
  }
  return height * (1 - Math.max(0, Math.min(1, share)));
}

export interface Point {
  t: number;
  value: number;
}

/** The unbroken stretches of one measure between `from` and `to`; `frames` are in time order. */
export function runs(frames: Frame[], measure: Measure, from: number, to: number, look: Look = LIVE): Point[][] {
  // Search from the newest end, so the cost does not grow with the session.
  let first = frames.length;
  while (first > 0 && frames[first - 1].t >= from) first--;
  // Furthest apart two values of one unbroken line can be. The measures other than pitch look back over a second
  // or more, so only a pause long enough to hold the meter breaks them.
  const bridge =
    (measure === 'pitch' ? (look.BRIDGE_FRAMES + 1) * look.PITCH_STEP_S : look.HOLD_AFTER_S) + ROUNDING_S;
  const split: Point[][] = [];
  let last = -Infinity;
  for (let i = first; i < frames.length && frames[i].t <= to; i++) {
    const { t, [measure]: value } = frames[i];
    if (value === null) continue;
    if (t - last > bridge) split.push([]);
    split[split.length - 1].push({ t, value });
    last = t;
  }
  return split;
}

/** The newest value, until the silence after it is long enough to hold the meter. */
export function liveValue(split: Point[][], now: number, look: Look = LIVE): Point | null {
  const run = split[split.length - 1];
  const point = run?.[run.length - 1];
  return point && now - point.t < look.HOLD_AFTER_S - ROUNDING_S ? point : null;
}

/** A place on the fullness map, each way 0 (small, light) to 100 (large, heavy). */
export interface Spot {
  size: number;
  weight: number;
}

/** The fullness map's dot and trail at `now`. The dot is where the two charts' live values are; both are needed. */
export function fullness(
  frames: Frame[],
  now: number,
  look: Look = LIVE,
): { dot: Spot | null; trail: (Spot & { t: number })[][] } {
  const position = (measure: 'resonance' | 'weight', value: number): number => 100 - score(measure, value, look);
  const live = (measure: 'resonance' | 'weight') =>
    liveValue(runs(frames, measure, now - look.CHART_SECONDS, now, look), now, look);
  const size = live('resonance');
  const weight = live('weight');
  const dot = size && weight ? { size: position('resonance', size.value), weight: position('weight', weight.value) } : null;
  // Only frames with both, so that the two split into the same runs.
  const both = frames.map((f) => (f.resonance === null || f.weight === null ? { ...f, resonance: null, weight: null } : f));
  const from = now - TRAIL_SECONDS - ROUNDING_S;
  const weights = runs(both, 'weight', from, now, look);
  const trail = runs(both, 'resonance', from, now, look).map((run, i) =>
    run.map(({ t, value }, j) => ({ t, size: position('resonance', value), weight: position('weight', weights[i][j].value) })),
  );
  return { dot, trail };
}

/** Whether there is voice and it has gone SIZE_LOST_S without a size; `frames` are in time order. */
export function sizeLost(frames: Frame[]): boolean {
  let voiced = 0;
  let silent = 0;
  for (let i = frames.length - 1; i >= 0; i--) {
    if (!frames[i].voiced) {
      // Silent now, or a silence so long that what came before it says nothing about the voice now.
      const most = voiced ? MEDIAN_FORGET_AFTER_S : SIZE_LOST_PAUSE_S;
      if (++silent * PITCH_STEP_S >= most) break;
    } else if (frames[i].resonance !== null) {
      break;
    } else {
      voiced++;
      silent = 0;
    }
  }
  return voiced * PITCH_STEP_S >= SIZE_LOST_S;
}

// Temporary, for the ?compare trial: map A has the meter across and weight less size up.
const GRID_REACH = 3 * FULLNESS_OFF; // past this each way a voice sits at the edge

/** A place on map A, each way 0 to 100: `across` is the meter's position, `up` runs from underfull to overfull. */
export interface GridPoint {
  across: number;
  up: number;
}

const gridUp = (off: number): number => 50 + (Math.max(-GRID_REACH, Math.min(GRID_REACH, off)) / GRID_REACH) * 50;

export function gridSpot(dot: Spot, position: number): GridPoint {
  return { across: position, up: gridUp(dot.weight - dot.size) };
}

export interface GridCell {
  fullness: ReturnType<typeof fullnessOf>;
  zone: Zone;
  left: number;
  right: number;
  bottom: number;
  top: number;
}

export function gridCells(look: Look = LIVE): GridCell[] {
  const [from, to] = look.ANDROGYNOUS_SCORES;
  const columns = [['masculine', 0, from], ['androgynous', from, to], ['feminine', to, 100]] as const;
  const rows = [
    ['Overfull', gridUp(FULLNESS_OFF), 100],
    ['Full', gridUp(-FULLNESS_OFF), gridUp(FULLNESS_OFF)],
    ['Underfull', 0, gridUp(-FULLNESS_OFF)],
  ] as const;
  return rows.flatMap(([fullness, bottom, top]) =>
    columns.map(([zone, left, right]) => ({ fullness, zone, left, right, bottom, top })),
  );
}

/** Where map A's heart has been: the meter's past positions are not kept with the frames. */
export interface GridTrail {
  source: Frame[] | null;
  points: { t: number; at: GridPoint | null }[];
}

/** Notes where the heart is at `t`, and gives the last TRAIL_SECONDS in unbroken runs. */
export function keepTrail(trail: GridTrail, source: Frame[], t: number, at: GridPoint | null): (GridPoint & { t: number })[][] {
  const last = trail.points[trail.points.length - 1];
  // Another clip or session has its own frames; a replay begun again goes back in time.
  if (trail.source !== source || (last && t < last.t)) trail.points = [];
  else if (last?.t === t) trail.points.pop();
  trail.source = source;
  trail.points.push({ t, at });
  while (trail.points[0].t < t - TRAIL_SECONDS - ROUNDING_S) trail.points.shift();
  const runs: (GridPoint & { t: number })[][] = [[]];
  for (const point of trail.points) {
    if (point.at) runs[runs.length - 1].push({ t: point.t, ...point.at });
    else runs.push([]);
  }
  return runs.filter((run) => run.length);
}
