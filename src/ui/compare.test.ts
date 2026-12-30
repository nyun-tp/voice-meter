// The ?compare trial's two maps; goes when the trial does.
import { describe, expect, it } from 'vitest';
import { FULLNESS_OFF } from '../config';
import { LIVE } from '../look';
import { fullnessOf, zoneOf } from '../scoring';
import type { Frame } from '../types';
import { BAND_ALPHA } from '../config';
import { COLORS, pitchColor } from './draw';
import { gridCells, gridSpot, keepTrail, type GridTrail } from './markers';

const at = (off: number, position: number) => gridSpot({ size: 50 - off / 2, weight: 50 + off / 2 }, position);

describe('gridSpot', () => {
  it('puts the meter across and weight less size up, overfull at the top, three equal rows', () => {
    expect(at(0, 25)).toEqual({ across: 25, up: 50 });
    expect(at(FULLNESS_OFF, 0).up).toBeCloseTo((2 / 3) * 100);
    expect(at(-FULLNESS_OFF, 100).up).toBeCloseTo((1 / 3) * 100);
  });

  it('keeps a voice past either end at the edge', () => {
    expect([at(60, 0).up, at(100, 0).up, at(-60, 0).up, at(-100, 0).up]).toEqual([100, 100, 0, 0]);
  });
});

describe('gridCells', () => {
  const cells = gridCells(LIVE);

  it('is nine cells, borders at the androgynous scores', () => {
    expect(cells).toHaveLength(9);
    expect([...new Set(cells.flatMap((c) => [c.left, c.right]))].sort((a, b) => a - b)).toEqual([0, 40, 60, 100]);
  });

  const positions = [0, 12, 39.9, 40, 40.1, 50, 59.9, 60, 60.1, 88, 100];
  const offs = [-100, -60, -35, -20.2, -20, -19.8, 0, 19.8, 20, 20.2, 35, 60, 100];
  it.each(positions.flatMap((position) => offs.map((off) => [position, off])))(
    'the cell under the heart is the word: meter %d, weight less size %d',
    (position, off) => {
      const size = 50 - off / 2;
      const weight = 50 + off / 2;
      const spot = gridSpot({ size, weight }, position);
      const under = cells
        .filter((c) => spot.across >= c.left && spot.across <= c.right && spot.up >= c.bottom && spot.up <= c.top)
        .map((c) => `${c.fullness}-${c.zone}`);
      expect(under).toContain(`${fullnessOf(size, weight)}-${zoneOf(position)}`);
      const onBorder = [40, 60].includes(position) || Math.abs(off) === FULLNESS_OFF;
      if (!onBorder) expect(under).toHaveLength(1);
    },
  );
});

describe('keepTrail', () => {
  const spot = { across: 10, up: 20 };
  const source: Frame[] = [];
  const times = (runs: { t: number }[][]) => runs.map((run) => run.map((p) => p.t));
  const trail = (): GridTrail => ({ source: null, points: [] });
  const feed = (into: GridTrail, ts: number[]) => ts.map((t) => keepTrail(into, source, t, spot)).at(-1)!;

  it('breaks where the heart was absent', () => {
    const kept = trail();
    feed(kept, [1, 1.5]);
    keepTrail(kept, source, 2, null);
    expect(times(feed(kept, [2.5]))).toEqual([[1, 1.5], [2.5]]);
  });

  it('drops points older than 3 s, and counts a moment drawn twice once', () => {
    expect(times(feed(trail(), [1, 2, 2, 4.5]))).toEqual([[2, 4.5]]);
  });

  it('starts again when the clip does, or another one does', () => {
    const kept = trail();
    feed(kept, [1, 2]);
    expect(times(feed(kept, [0.5]))).toEqual([[0.5]]);
    expect(times(keepTrail(kept, [], 2.5, spot))).toEqual([[2.5]]);
  });
});

describe('pitchColor', () => {
  it("takes its three colors from the zone of the meter's pitch marker", () => {
    const [low, andro, , high] = [10, 50, 60, 61].map((score) => pitchColor(score));
    expect(new Set([low, andro, high]).size).toBe(3);
    expect([39.9, 40, 60, 60.1].map((score) => pitchColor(score))).toEqual([low, andro, andro, high]);
    expect(pitchColor(undefined)).toBe(COLORS.voice);
  });

  const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const light = (color: number[]) => {
    const [r, g, b] = color.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const tint = (hex: string) => rgb(hex).map((v) => 255 + (v - 255) * BAND_ALPHA);
  it('stands at least 3:1 off white and off both tinted corners', () => {
    for (const score of [10, 50, 90]) {
      for (const behind of [rgb('#FFFFFF'), tint(COLORS.masculine), tint(COLORS.feminine)]) {
        expect((light(behind) + 0.05) / (light(rgb(pitchColor(score))) + 0.05)).toBeGreaterThanOrEqual(3);
      }
    }
  });
});
