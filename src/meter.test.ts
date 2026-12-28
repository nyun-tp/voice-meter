import { describe, expect, it } from 'vitest';
import { Meter } from './meter';
import type { Frame } from './types';

// Scores: pitch 85/160/235 Hz = 0/50/100, resonance 955/1117.5/1280 = 0/50/100,
// intonation 4/13 = 0/100, weight -1.5/10.5 = 0/100.
const voiced = (values: Partial<Frame> = {}): Frame => ({
  t: 0,
  voiced: true,
  pitch: 160,
  resonance: 1117.5,
  intonation: 8.5,
  weight: 4.5,
  ...values,
});
const unvoiced: Frame = { t: 0, voiced: false, pitch: null, resonance: null, intonation: null, weight: null };
const waiting = { status: 'waiting', position: null, zone: null, markers: {} };

const feed = (meter: Meter, count: number, frame: Frame = voiced()): Meter => {
  for (let i = 0; i < count; i++) meter.push(frame);
  return meter;
};

describe('Meter', () => {
  it('waits for 40 voiced frames with pitch and resonance', () => {
    const meter = feed(new Meter(), 39);
    expect(meter.read()).toEqual(waiting);
    expect(feed(meter, 1).read()).toMatchObject({ status: 'live', position: 50, zone: 'androgynous' });
  });

  it('counts only frames with both toward the 40, then stays out of waiting', () => {
    const meter = feed(new Meter(), 60, voiced({ pitch: 235, resonance: null, weight: null }));
    feed(meter, 39, voiced({ pitch: 85, resonance: 1280 }));
    expect(meter.read()).toEqual(waiting);
    const { markers } = feed(meter, 1, voiced({ pitch: 85, resonance: 1280 })).read();
    expect(markers.pitch).toBeCloseTo(60); // all 100 frames
    expect(markers.resonance).toBe(100); // the 40 that have it
    expect(markers.weight).toBeCloseTo(50);
    const later = feed(meter, 120, voiced({ resonance: null })).read();
    expect(later.status).toBe('live');
    expect(later.markers).not.toHaveProperty('resonance');
  });

  it('blends 40/40/10/10', () => {
    const meter = feed(new Meter(), 40, voiced({ pitch: 235, resonance: 955, intonation: 13, weight: -1.5 }));
    expect(meter.read()).toEqual({
      status: 'live',
      position: 50,
      zone: 'androgynous',
      markers: { pitch: 100, resonance: 0, intonation: 100, weight: 0 },
    });
  });

  it.each([
    ['pitch', { pitch: 235 }, 40],
    ['resonance', { resonance: 1280 }, 40],
    ['intonation', { intonation: 13 }, 10],
    ['weight', { weight: 10.5 }, 10],
  ])('gives %s its own share', (_measure, values, expected) => {
    const low = { pitch: 85, resonance: 955, intonation: 4, weight: -1.5 };
    expect(feed(new Meter(), 40, voiced({ ...low, ...values })).read().position).toBe(expected);
  });

  it('shares out a missing measure', () => {
    const { position, markers } = feed(new Meter(), 40, voiced({ intonation: 13, weight: null })).read();
    expect(position).toBeCloseTo(500 / 9);
    expect(markers).toEqual({ pitch: 50, resonance: 50, intonation: 100 });
  });

  it('skips values that are not finite', () => {
    const meter = feed(new Meter(), 40);
    feed(meter, 1, voiced({ pitch: NaN, resonance: Infinity, weight: -Infinity, intonation: NaN }));
    expect(meter.read().markers).toEqual({ pitch: 50, resonance: 50, intonation: 50, weight: 50 });
    expect(feed(new Meter(), 40, voiced({ intonation: NaN })).read().markers).not.toHaveProperty('intonation');
    expect(feed(new Meter(), 40, voiced({ resonance: NaN })).read()).toEqual(waiting);
  });

  it('averages pitch, resonance and weight over the last 120 voiced frames', () => {
    const meter = feed(new Meter(), 60, voiced({ pitch: 235, resonance: 1280, weight: 10.5 }));
    feed(meter, 60, voiced({ pitch: 85, resonance: 955, weight: -1.5 }));
    feed(meter, 30, unvoiced);
    feed(meter, 1, voiced({ pitch: 85, resonance: 955, weight: -1.5 }));
    const { markers } = meter.read(); // 59 high, 61 low
    for (const measure of ['pitch', 'resonance', 'weight'] as const) expect(markers[measure]).toBeCloseTo(5900 / 120);
  });

  it('averages the scores, not the raw values', () => {
    const meter = feed(new Meter(), 20, voiced({ pitch: 85 }));
    expect(feed(meter, 20, voiced({ pitch: 435 })).read().markers.pitch).toBe(50); // the mean Hz scores 100
  });

  it('uses the latest intonation value, not an average', () => {
    const meter = feed(new Meter(), 40, voiced({ intonation: 4 }));
    expect(feed(meter, 1, voiced({ intonation: 13 })).read().markers.intonation).toBe(100);
    expect(feed(meter, 1, voiced({ intonation: NaN })).read().markers.intonation).toBe(100);
    expect(feed(meter, 118, voiced({ intonation: null })).read().markers.intonation).toBe(100);
    expect(feed(meter, 1, voiced({ intonation: null })).read().markers).not.toHaveProperty('intonation');
  });

  it('keeps intonation steady across a pause longer than its window', () => {
    const meter = feed(new Meter(), 40);
    const before = meter.read();
    feed(meter, 240, unvoiced); // 6 s
    for (let i = 0; i < 39; i++) expect(feed(meter, 1, voiced({ intonation: null })).read()).toEqual(before);
    expect(feed(meter, 1, voiced({ intonation: 13 })).read().markers.intonation).toBe(100);
  });

  it('holds the reading after 0.3 s without speech', () => {
    const meter = feed(new Meter(), 40);
    const live = meter.read();
    expect(feed(meter, 8, unvoiced).read()).toEqual(live); // 0.2 s
    expect(feed(meter, 3, unvoiced).read()).toEqual(live); // 0.275 s
    expect(feed(meter, 1, unvoiced).read()).toEqual({ ...live, status: 'held' }); // 0.3 s
    expect(feed(meter, 400, unvoiced).read()).toEqual({ ...live, status: 'held' });
    expect(feed(meter, 1).read().status).toBe('live');
  });

  it('keeps waiting through silence', () => {
    const meter = feed(new Meter(), 39);
    expect(feed(meter, 40, unvoiced).read()).toEqual(waiting);
    expect(feed(meter, 1).read().status).toBe('live');
  });

  it('keeps at most 120 voiced frames', () => {
    expect(feed(new Meter(), 500)['frames']).toHaveLength(120);
  });

  it('reset returns to waiting', () => {
    const meter = feed(feed(new Meter(), 40), 20, unvoiced);
    meter.reset();
    expect(meter.read()).toEqual(waiting);
    expect(feed(meter, 39).read()).toEqual(waiting);
    expect(feed(meter, 1).read().status).toBe('live');
  });
});
