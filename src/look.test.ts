// A clip keeps the scales it was recorded with. Both "apps" below are mocked, so this holds whatever src/config.ts says.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Frame, Measure, MeterReading } from './types';

const TODAY = {
  SCORE_POINTS: {
    pitch: [[85, 0], [145, 40], [175, 60], [235, 100]],
    resonance: [[950, 0], [1230, 100]],
    intonation: [[1, 0], [11, 100]],
    weight: [[-26, 100], [-10, 0]], // lower is lighter
  },
  ANDROGYNOUS_SCORES: [40, 60],
  SUB_RANGE_FROM_HZ: { baritone: 100, tenor: 125, alto: 160, soprano: 210 },
  CHART_MARGIN: 0.15,
  CHART_SECONDS: 10,
  BRIDGE_FRAMES: 2,
  HOLD_AFTER_S: 0.3,
  PITCH_STEP_S: 0.025,
  RESONANCE_MIN_SAMPLE_RATE: 11000,
  METER_SHARES: { pitch: 40, resonance: 40, intonation: 10, weight: 10 } as Record<string, number>,
  SIZE_ABOVE_ROOM_DB: 5,
};
const LATER = {
  SCORE_POINTS: {
    pitch: [[100, 0], [150, 40], [200, 60], [300, 100]],
    resonance: [[1100, 0], [1400, 100]],
    intonation: [[4, 0], [13, 100]],
    weight: [[-1.5, 0], [10.5, 100]], // higher is lighter
  },
  ANDROGYNOUS_SCORES: [45, 55],
  SUB_RANGE_FROM_HZ: { baritone: 110, tenor: 140, alto: 200, soprano: 250 },
  CHART_MARGIN: 0.3,
  CHART_SECONDS: 5,
  BRIDGE_FRAMES: 0,
  HOLD_AFTER_S: 0.1,
  PITCH_STEP_S: 0.01,
  RESONANCE_MIN_SAMPLE_RATE: 10500,
  METER_SHARES: { pitch: 45, resonance: 45, weight: 10 },
  SIZE_ABOVE_ROOM_DB: 5,
};
const MEASURES: Measure[] = ['pitch', 'resonance', 'intonation', 'weight'];
const VALUES = { pitch: 165, resonance: 1180, intonation: 3, weight: -23 };
// Gaps of 0.075 s and 0.2 s, which TODAY bridges and LATER does not.
const FRAMES: Frame[] = [0.025, 0.1, 0.125, 0.325].map((t) => ({ t, voiced: true, ...VALUES }));
const READING: MeterReading = {
  status: 'live',
  position: 57,
  zone: 'androgynous',
  markers: { pitch: 57, resonance: 82, intonation: 20, weight: 81 },
};

/** A canvas context that writes down everything done to it. */
function recorder(): { ctx: CanvasRenderingContext2D; log: unknown[] } {
  const log: unknown[] = [];
  const ctx = new Proxy({} as Record<string | symbol, unknown>, {
    get: (held, name) =>
      name in held
        ? held[name]
        : (...args: unknown[]) => {
            log.push([name, ...args]);
            return { width: String(args[0]).length * 6 };
          },
    set: (held, name, value) => {
      log.push([name, value]);
      held[name] = value;
      return true;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, log };
}

/** The app as built with `config`. */
async function app(config: typeof TODAY) {
  vi.resetModules();
  vi.doMock('./config', async (real) => ({ ...(await real<object>()), ...config }));
  return {
    ...(await import('./scoring')),
    ...(await import('./ui/markers')),
    ...(await import('./ui/draw')),
    ...(await import('./ui/words')),
    ...(await import('./look')),
  };
}
afterEach(() => vi.doUnmock('./config'));

/** Everything on screen that depends on scales, seen with `look`, or with the app's own when there is none. */
function seen(a: Awaited<ReturnType<typeof app>>, look?: ReturnType<typeof a.lookOf>['look']) {
  const drawn = (paint: (ctx: CanvasRenderingContext2D) => void) => {
    const { ctx, log } = recorder();
    paint(ctx);
    return log;
  };
  return MEASURES.map((measure) => {
    const split = a.runs(FRAMES, measure, 0, 0.45, look);
    return {
      words: [a.describe(measure, VALUES[measure], true, look), a.describe(measure, VALUES[measure], false, look)],
      height: a.chartY(measure, VALUES[measure], 100, look),
      bands: [40, 60].map((s) => a.valueAt(measure, s, look)),
      zone: a.zoneOf(a.score(measure, VALUES[measure], look), look),
      split,
      live: a.liveValue(split, 0.45, look),
      chart: drawn((ctx) => a.drawChart(ctx, 400, 200, measure, FRAMES, 0.325, false, look)),
    };
  }).concat(drawn((ctx) => a.drawMeter(ctx, 400, 112, READING, look)) as never);
}

describe('a clip recorded with other scales', () => {
  it('reads and draws exactly as it did', async () => {
    const then = await app(TODAY);
    const before = seen(then);
    const later = await app(LATER);
    const { look, earlier } = later.lookOf(TODAY);
    expect(earlier).toBe(true);
    expect(seen(later, look)).toEqual(before);
    // And the live view is the later app's own.
    expect(seen(later)).not.toEqual(before);
    expect(later.describe('weight', -23, true)).toEqual(['-23 dB', 'heavy']);
    expect(later.describe('weight', -23, true, look)).toEqual(['-23 dB', 'light']);
  });

  it('is not called earlier when its scales are the live ones', async () => {
    const then = await app(TODAY);
    expect(then.lookOf(TODAY).earlier).toBe(false);
    // Timing is not a scale.
    expect(then.lookOf({ ...TODAY, HOLD_AFTER_S: 0.5 }).earlier).toBe(false);
    expect(then.lookOf({ ...TODAY, CHART_MARGIN: 0.2 }).earlier).toBe(true);
  });

  it('is called earlier when made with the previous intonation and weight points', async () => {
    vi.resetModules();
    const { LIVE, lookOf } = await import('./look');
    const previous = { ...LIVE.SCORE_POINTS, intonation: [[4, 0], [13, 100]], weight: [[-3, 0], [9, 100]] };
    const then = { ...LIVE, SCORE_POINTS: previous };
    expect(lookOf(then)).toEqual({ look: then, earlier: true });
  });

  it('keeps its own vocal weight scale when saved before 2 dB became the heaviest', async () => {
    vi.resetModules();
    const { LIVE, lookOf } = await import('./look');
    const { describe: words } = await import('./ui/words');
    const then = { ...LIVE, SCORE_POINTS: { ...LIVE.SCORE_POINTS, weight: [[-3, 0], [3, 50], [18, 100]] } };
    const { look, earlier } = lookOf(then);
    expect(earlier).toBe(true);
    expect(words('weight', 4, true, look)).toEqual(['4 dB', 'medium']);
    expect(words('weight', 4, true)).toEqual(['4 dB', 'heavy']);
  });

  it('keeps its own size scale when saved before 1230 Hz became the smallest', async () => {
    vi.resetModules();
    const { LIVE, lookOf } = await import('./look');
    const { describe: words } = await import('./ui/words');
    const then = { ...LIVE, SCORE_POINTS: { ...LIVE.SCORE_POINTS, resonance: [[955, 0], [1280, 100]] } };
    const { look, earlier } = lookOf(then);
    expect(earlier).toBe(true);
    expect(words('resonance', 1140, true, look)).toEqual(['1140 Hz', 'medium']);
    expect(words('resonance', 1140, true)).toEqual(['1140 Hz', 'small']);
  });

  it('is not called earlier over the pitch axis a clip was stored with, or without one', async () => {
    vi.resetModules();
    const { LIVE, lookOf } = await import('./look');
    const then: Record<string, unknown> = { ...LIVE, CHART_PITCH_HZ: [60, 400] };
    expect(lookOf(then)).toEqual({ look: then, earlier: false });
    delete then.CHART_PITCH_HZ;
    expect(lookOf(then)).toEqual({ look: then, earlier: false });
  });

  it('is called earlier when size was read with the room in it', async () => {
    const then = await app(TODAY);
    expect(then.lookOf({ ...TODAY, SIZE_ABOVE_ROOM_DB: undefined }).earlier).toBe(true);
  });

  it('is called earlier when the meter was blended differently, or does not say how', async () => {
    const later = await app(LATER);
    expect(later.lookOf(LATER).earlier).toBe(false);
    expect(later.lookOf({ ...LATER, METER_SHARES: TODAY.METER_SHARES }).earlier).toBe(true);
    const { look, earlier } = later.lookOf({ ...LATER, METER_SHARES: undefined });
    expect(earlier).toBe(true);
    expect(look.SCORE_POINTS).toBe(LATER.SCORE_POINTS); // its own scales still draw it
  });

  it.each([
    ['missing', undefined],
    ['null', null],
    ['not an object', 'x'],
    ['empty', {}],
    ['without a measure', { ...TODAY, SCORE_POINTS: { pitch: TODAY.SCORE_POINTS.pitch } }],
    ['with a single point', { ...TODAY, SCORE_POINTS: { ...TODAY.SCORE_POINTS, weight: [[1, 0]] } }],
    ['with no 100 point', { ...TODAY, SCORE_POINTS: { ...TODAY.SCORE_POINTS, weight: [[1, 0], [2, 50]] } }],
    ['with text for a number', { ...TODAY, SUB_RANGE_FROM_HZ: { ...TODAY.SUB_RANGE_FROM_HZ, alto: '160' } }],
    ['with one zone edge', { ...TODAY, ANDROGYNOUS_SCORES: [40] }],
    ['without a timing', { ...TODAY, HOLD_AFTER_S: undefined }],
  ])('falls back to the live scales when its config is %s', async (_, stored) => {
    const now = await app(TODAY);
    const { look, earlier } = now.lookOf(stored);
    expect(earlier).toBe(true);
    expect(seen(now, look)).toEqual(seen(now));
  });
});
