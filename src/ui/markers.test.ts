import { describe, expect, it } from 'vitest';
import { PITCH_STEP_S, TRAIL_SECONDS } from '../config';
import { score } from '../scoring';
import type { Frame, Measure } from '../types';
import { chartY, liveValue, METER_PAD, placeMarkers, runs, fullness } from './markers';

const LABEL_WIDTHS: Record<Measure, number> = { pitch: 34, resonance: 60, intonation: 60, weight: 40 };
const labelWidth = (m: Measure): number => LABEL_WIDTHS[m];
const marks = (pitch: number, resonance: number, intonation: number, weight: number) => ({
  pitch,
  resonance,
  intonation,
  weight,
});

const CASES = [214, 740].flatMap((width) =>
  [
    marks(50, 50, 50, 50),
    marks(0, 0, 0, 0),
    marks(100, 100, 100, 100),
    marks(72, 30, 72, 45),
    marks(50, 51, 52, 53),
  ].map((scores) => ({ width, scores, name: `${width} px, ${Object.values(scores).join('/')}` })),
);

// One and three measures ready.
const PARTIAL = [214, 740].flatMap((width) =>
  [
    { pitch: 0 },
    { resonance: 100 },
    { pitch: 50, resonance: 50, weight: 50 },
    { resonance: 0, intonation: 0, weight: 0 },
    { pitch: 100, intonation: 100, weight: 100 },
  ].map((scores) => ({ width, scores, name: `${width} px, ${JSON.stringify(scores)}` })),
);
const LABEL_CASES = [...CASES, ...PARTIAL];
const STACKED = CASES.filter(({ scores }) => [0, 100, 50].includes(scores.pitch));

describe('placeMarkers', () => {
  it.each(LABEL_CASES)('never overlaps labels in the same row ($name)', ({ width, scores }) => {
    const placed = placeMarkers(scores, width, labelWidth);
    expect(placed).toHaveLength(Object.keys(scores).length);
    for (const a of placed) {
      for (const b of placed) {
        if (a === b || a.labelRow !== b.labelRow) continue;
        const gap = Math.abs(a.labelX - b.labelX) - (labelWidth(a.measure) + labelWidth(b.measure)) / 2;
        expect(gap).toBeGreaterThanOrEqual(8 - 1e-9);
      }
    }
  });

  it.each(LABEL_CASES)('keeps labels inside the canvas ($name)', ({ width, scores }) => {
    for (const { measure, labelX } of placeMarkers(scores, width, labelWidth)) {
      expect(labelX - labelWidth(measure) / 2).toBeGreaterThanOrEqual(0);
      expect(labelX + labelWidth(measure) / 2).toBeLessThanOrEqual(width);
    }
  });

  it.each(CASES)('keeps dots at their true position ($name)', ({ width, scores }) => {
    for (const { measure, dotX } of placeMarkers(scores, width, labelWidth)) {
      expect(dotX).toBeCloseTo(METER_PAD + (scores[measure] / 100) * (width - 2 * METER_PAD));
    }
  });

  it.each(CASES)('stacks dots closer than 8 px ($name)', ({ width, scores }) => {
    const placed = placeMarkers(scores, width, labelWidth);
    for (const a of placed) {
      for (const b of placed) {
        if (a !== b && Math.abs(a.dotX - b.dotX) < 8) expect(a.dotRow).not.toBe(b.dotRow);
      }
    }
  });

  // Dot rows count from the top of the bar; names above it take rows 0 and 1, names below take 2 and 3.
  it('puts dots that are apart next to the middle, on the side of their names', () => {
    expect(placeMarkers(marks(10, 40, 70, 100), 214, labelWidth).map((p) => p.dotRow)).toEqual([1, 2, 2, 1]);
  });

  // The more slanted line ends nearer the middle, so it never runs through the other dot.
  it.each(STACKED)('matches stacked dots to their names ($name)', ({ width, scores }) => {
    const placed = placeMarkers(scores, width, labelWidth);
    for (const a of placed) {
      expect(a.labelRow === 0 ? [0, 1] : [2, 3]).toContain(a.dotRow);
      for (const b of placed) {
        if (a === b || a.labelRow !== b.labelRow || Math.abs(a.dotX - b.dotX) >= 8) continue;
        if (Math.abs(a.labelX - a.dotX) > Math.abs(b.labelX - b.dotX)) expect([1, 2]).toContain(a.dotRow);
      }
    }
  });

  it('places only the measures that are ready', () => {
    expect(placeMarkers({ pitch: 20 }, 214, labelWidth).map((p) => p.measure)).toEqual(['pitch']);
    expect(placeMarkers({}, 214, labelWidth)).toEqual([]);
  });
});

describe('chartY', () => {
  it('puts pitch on a log scale', () => {
    expect(chartY('pitch', 80, 200)).toBeCloseTo(200);
    expect(chartY('pitch', 300, 200)).toBeCloseTo(0);
    expect(chartY('pitch', Math.sqrt(80 * 300), 200)).toBeCloseTo(100);
    expect(chartY('pitch', 70, 200)).toBe(200);
    expect(chartY('pitch', 900, 200)).toBe(0);
  });

  // The score 0 and score 100 values sit 15% of their distance inside the ends.
  it.each([
    ['resonance', 955, 1230],
    ['intonation', 1, 13],
    ['weight', 2, 18],
  ] as const)('runs %s linearly, feminine end up, with a margin', (measure, masculine, feminine) => {
    const margin = (feminine - masculine) * 0.15;
    expect([score(measure, masculine), score(measure, feminine)]).toEqual([0, 100]);
    expect(chartY(measure, masculine - margin, 130)).toBeCloseTo(130);
    expect(chartY(measure, masculine, 130)).toBeCloseTo(115);
    expect(chartY(measure, (masculine + feminine) / 2, 130)).toBeCloseTo(65);
    expect(chartY(measure, feminine, 130)).toBeCloseTo(15);
    expect(chartY(measure, feminine + margin, 130)).toBeCloseTo(0);
    expect(chartY(measure, masculine - 3 * margin, 130)).toBe(130);
    expect(chartY(measure, feminine + 3 * margin, 130)).toBe(0);
  });
});

// One frame per step; null is a frame without speech.
const frames = (...pitches: (number | null)[]): Frame[] =>
  pitches.map((pitch, i) => ({
    t: 0.025 + i * PITCH_STEP_S,
    voiced: pitch !== null,
    pitch,
    resonance: null,
    intonation: null,
    weight: null,
  }));
const values = (split: ReturnType<typeof runs>): number[][] => split.map((run) => run.map((p) => p.value));

describe('runs', () => {
  it('bridges up to 2 missing frames of pitch', () => {
    expect(values(runs(frames(1, null, null, 2), 'pitch', 0, 9))).toEqual([[1, 2]]);
  });

  it('breaks pitch at 3 missing frames and keeps a lone point', () => {
    const split = runs(frames(1, null, null, null, 2, null, null, null, 3, 4), 'pitch', 0, 9);
    expect(values(split)).toEqual([[1], [2], [3, 4]]);
  });

  // 11 missing frames are 0.275 s, 12 are the 0.3 s after which the meter holds.
  it.each(['resonance', 'intonation', 'weight'] as const)('breaks %s only at a pause of 0.3 s', (measure) => {
    const split = (missing: number): number[][] => {
      const all = frames(1, ...Array<null>(missing).fill(null), 2).map((f) => ({ ...f, [measure]: f.pitch }));
      return values(runs(all, measure, 0, 9));
    };
    expect(split(3)).toEqual([[1, 2]]);
    expect(split(11)).toEqual([[1, 2]]);
    expect(split(12)).toEqual([[1], [2]]);
  });

  it('treats frames that never arrived as missing', () => {
    const all = frames(1, 2, 3, 4, 5, 6);
    expect(values(runs([all[0], all[1], all[5]], 'pitch', 0, 9))).toEqual([[1, 2], [6]]);
  });

  it('keeps only the frames in view', () => {
    const all = frames(1, 2, 3, 4, 5);
    expect(values(runs(all, 'pitch', all[1].t, all[3].t))).toEqual([[2, 3, 4]]);
  });

  it('is empty without values', () => {
    expect(runs([], 'pitch', 0, 9)).toEqual([]);
    expect(runs(frames(1, 2), 'resonance', 0, 9)).toEqual([]);
  });
});

describe('liveValue', () => {
  const all = frames(1, 2);

  it.each(['pitch', 'weight'] as const)('keeps the newest %s for as long as the meter stays live', (measure) => {
    const split = runs(all.map((f) => ({ ...f, weight: f.pitch })), measure, 0, 9);
    expect(liveValue(split, all[1].t)?.value).toBe(2);
    expect(liveValue(split, all[1].t + 11 * PITCH_STEP_S)?.value).toBe(2);
    expect(liveValue(split, all[1].t + 12 * PITCH_STEP_S)).toBeNull();
  });

  it('is nothing without values', () => {
    expect(liveValue([], 1)).toBeNull();
  });
});

describe('fullness', () => {
  // Resonance 1092.5 and weight 7 are both score 50; 955 and 2 are score 0, so positions 100.
  const both = (n: number, values: Partial<Frame> = {}): Frame[] =>
    Array.from({ length: n }, (_, i) => ({
      t: (i + 1) * PITCH_STEP_S,
      voiced: true,
      pitch: 200,
      resonance: 1092.5,
      intonation: null,
      weight: 7,
      ...values,
    }));
  const at = (frames: Frame[]) => fullness(frames, frames[frames.length - 1]?.t ?? 0);

  it('places the dot by size and weight positions, 100 less each score', () => {
    expect(at(both(4, { resonance: 955 })).dot).toEqual({ size: 100, weight: 50 });
    expect(at(both(4, { weight: 2 })).dot).toEqual({ size: 50, weight: 100 });
  });

  it('keeps a voice heavier than the scale at the edge of the map and inside the chart', () => {
    for (const weight of [2, 1, -20]) expect(at(both(4, { weight })).dot).toEqual({ size: 50, weight: 100 });
    expect(chartY('weight', 2, 130)).toBeCloseTo(115); // score 0, with the chart's margin under it
    expect(chartY('weight', -20, 130)).toBe(130);
  });

  it('keeps a size past either end of the scale at the edge of the map and inside the chart', () => {
    for (const resonance of [955, 800]) expect(at(both(4, { resonance })).dot).toEqual({ size: 100, weight: 50 });
    for (const resonance of [1230, 1500]) expect(at(both(4, { resonance })).dot).toEqual({ size: 0, weight: 50 });
    expect(chartY('resonance', 800, 130)).toBe(130);
    expect(chartY('resonance', 1500, 130)).toBe(0);
  });

  it.each(['resonance', 'weight'] as const)('has no dot and no trail without %s', (measure) => {
    expect(at(both(8, { [measure]: null }))).toEqual({ dot: null, trail: [] });
    expect(at([])).toEqual({ dot: null, trail: [] });
  });

  it.each(['resonance', 'weight'] as const)('drops the dot when %s has been missing for 0.3 s', (measure) => {
    const frames = [...both(4), ...both(20).slice(4).map((f) => ({ ...f, [measure]: null }))];
    expect(at(frames.slice(0, 15)).dot).not.toBeNull();
    expect(at(frames).dot).toBeNull();
  });

  it.each(['resonance', 'weight'] as const)('breaks the trail where %s is missing', (measure) => {
    const frames = both(40).map((f, i) => (i >= 10 && i < 22 ? { ...f, [measure]: null } : f));
    expect(at(frames).trail.map((run) => run.length)).toEqual([10, 18]);
  });

  it('keeps only the last 3 s of trail', () => {
    const { trail } = at(both(200));
    expect(trail).toHaveLength(1);
    expect(trail[0][0].t).toBeCloseTo(200 * PITCH_STEP_S - TRAIL_SECONDS);
  });
});
