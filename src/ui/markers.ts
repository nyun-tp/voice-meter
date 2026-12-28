// Where things go, with no canvas and no DOM.
import {
  BRIDGE_FRAMES,
  CHART_MARGIN,
  CHART_PITCH_HZ,
  HOLD_AFTER_S,
  PITCH_STEP_S,
  SCORE_POINTS,
} from '../config';
import type { Frame, Measure, MeterReading } from '../types';

export const METER_PAD = 12; // meter track inset, room for half a heart
const LABEL_GAP = 8;
const DOT_CLEARANCE = 8;
const ROUNDING_S = 1e-6;
// Furthest apart two values of one unbroken line can be.
const PITCH_BRIDGE_S = (BRIDGE_FRAMES + 1) * PITCH_STEP_S + ROUNDING_S;
// The other measures look back over a second or more, so only a pause long enough to hold the meter breaks them.
const SMOOTHED_BRIDGE_S = HOLD_AFTER_S + ROUNDING_S;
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
export function chartY(measure: Measure, value: number, height: number): number {
  let share: number;
  if (measure === 'pitch') {
    const [bottom, top] = CHART_PITCH_HZ;
    share = Math.log(value / bottom) / Math.log(top / bottom);
  } else {
    const at = (score: number): number => SCORE_POINTS[measure].find((point) => point[1] === score)![0];
    // Signed: for weight the feminine end is the smaller number.
    const span = at(100) - at(0);
    share = (value - at(0) + CHART_MARGIN * span) / ((1 + 2 * CHART_MARGIN) * span);
  }
  return height * (1 - Math.max(0, Math.min(1, share)));
}

export interface Point {
  t: number;
  value: number;
}

/** The unbroken stretches of one measure between `from` and `to`; `frames` are in time order. */
export function runs(frames: Frame[], measure: Measure, from: number, to: number): Point[][] {
  // Search from the newest end, so the cost does not grow with the session.
  let first = frames.length;
  while (first > 0 && frames[first - 1].t >= from) first--;
  const bridge = measure === 'pitch' ? PITCH_BRIDGE_S : SMOOTHED_BRIDGE_S;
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
export function liveValue(split: Point[][], now: number): Point | null {
  const run = split[split.length - 1];
  const point = run?.[run.length - 1];
  return point && now - point.t < HOLD_AFTER_S - ROUNDING_S ? point : null;
}
