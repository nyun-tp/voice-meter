import { describe, expect, it } from 'vitest';
import { Meter } from './meter';
import type { Frame } from './types';

// Scores: pitch 85/160/235 Hz = 0/50/100, resonance 955/1117.5/1280 = 0/50/100,
// intonation 1/6/13 = 0/60/100, weight -3/3/18 = 0/50/100. Intonation is scored for its chart but has no share of the meter.
const voiced = (values: Partial<Frame> = {}): Frame => ({
  t: 0,
  voiced: true,
  pitch: 160,
  resonance: 1117.5,
  intonation: 8.5,
  weight: 3,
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

  it('counts only frames with a size toward the 40, and keeps none of the others', () => {
    const meter = feed(new Meter(), 60, voiced({ pitch: 235, resonance: null, weight: null }));
    feed(meter, 39, voiced({ pitch: 85, resonance: 1280 }));
    expect(meter.read()).toEqual(waiting);
    const { markers } = feed(meter, 1, voiced({ pitch: 85, resonance: 1280 })).read();
    expect(markers).toEqual({ pitch: 0, resonance: 100, weight: 50 });
  });

  it('holds still while size cannot be read, and is held after the usual delay', () => {
    const meter = feed(new Meter(), 40, voiced({ resonance: 955 }));
    const live = meter.read();
    const unread = voiced({ pitch: 235, resonance: null, weight: 18 });
    expect(feed(meter, 11, unread).read()).toEqual(live); // 0.275 s
    expect(feed(meter, 1, unread).read()).toEqual({ ...live, status: 'held' }); // 0.3 s
    expect(feed(meter, 400, unread).read()).toEqual({ ...live, status: 'held' });
  });

  it('goes on from where it held when size comes back, without a jump', () => {
    const meter = feed(new Meter(), 120, voiced({ resonance: 955 }));
    let last = meter.read().position!;
    feed(meter, 200, voiced({ resonance: null }));
    for (let i = 0; i < 120; i++) {
      const { position, status } = feed(meter, 1, voiced({ resonance: 1280 })).read();
      expect(status).toBe('live');
      expect(Math.abs(position! - last)).toBeLessThanOrEqual(1);
      last = position!;
    }
    expect(last).toBeGreaterThan(70); // and it did move on
  });

  it('does not blink to held over one or two frames without size', () => {
    const meter = feed(new Meter(), 40, voiced({ resonance: 955 }));
    const live = meter.read();
    for (const count of [1, 2]) {
      expect(feed(meter, count, voiced({ resonance: null })).read()).toEqual(live);
      feed(meter, 1, voiced({ resonance: 955 }));
    }
  });

  it('gives no reading to a voice whose size was never read', () => {
    expect(feed(new Meter(), 500, voiced({ resonance: null })).read()).toEqual(waiting);
  });

  it('blends pitch, resonance and weight 45/45/10', () => {
    const meter = feed(new Meter(), 40, voiced({ pitch: 235, resonance: 955, intonation: 13, weight: -3 }));
    expect(meter.read()).toEqual({
      status: 'live',
      position: 45,
      zone: 'androgynous',
      markers: { pitch: 100, resonance: 0, weight: 0 },
    });
  });

  it.each([
    ['pitch', { pitch: 235 }, 45],
    ['resonance', { resonance: 1280 }, 45],
    ['weight', { weight: 18 }, 10],
  ])('gives %s its own share', (_measure, values, expected) => {
    const low = { pitch: 85, resonance: 955, intonation: 1, weight: -3 };
    expect(feed(new Meter(), 40, voiced({ ...low, ...values })).read().position).toBe(expected);
  });

  it('does not move when only intonation changes, and gives it no marker', () => {
    const readings = [1, 13, null].map((intonation) => feed(new Meter(), 40, voiced({ intonation })).read());
    expect(readings[1]).toEqual(readings[0]);
    expect(readings[2]).toEqual(readings[0]);
    expect(Object.keys(readings[0].markers)).toEqual(['pitch', 'resonance', 'weight']);
  });

  it('shares a missing weight between the other two', () => {
    const { position, markers } = feed(new Meter(), 40, voiced({ pitch: 235, weight: null })).read();
    expect(position).toBe(75);
    expect(markers).toEqual({ pitch: 100, resonance: 50 });
  });

  it('never jumps when weight comes or runs out', () => {
    const high = { pitch: 235, resonance: 1280 }; // 100, against a weight of 0
    const meter = new Meter();
    let last: number | null = null;
    let largest = 0;
    for (const weight of [null, -3, null, -3]) {
      for (let i = 0; i < 150; i++) {
        const { position } = feed(meter, 1, voiced({ ...high, weight })).read();
        if (position !== null && last !== null) largest = Math.max(largest, Math.abs(position - last));
        last = position;
      }
    }
    expect(largest).toBeGreaterThan(0);
    expect(largest).toBeLessThanOrEqual(1);
  });

  it('skips values that are not finite', () => {
    const meter = feed(new Meter(), 40);
    feed(meter, 1, voiced({ pitch: NaN, resonance: Infinity, weight: -Infinity }));
    expect(meter.read().markers).toEqual({ pitch: 50, resonance: 50, weight: 50 });
    expect(feed(new Meter(), 40, voiced({ resonance: NaN })).read()).toEqual(waiting);
  });

  it('averages pitch, resonance and weight over the last 120 voiced frames', () => {
    const meter = feed(new Meter(), 60, voiced({ pitch: 235, resonance: 1280, weight: 18 }));
    feed(meter, 60, voiced({ pitch: 85, resonance: 955, weight: -3 }));
    feed(meter, 30, unvoiced);
    feed(meter, 1, voiced({ pitch: 85, resonance: 955, weight: -3 }));
    const { markers } = meter.read(); // 59 high, 61 low
    for (const measure of ['pitch', 'resonance', 'weight'] as const) expect(markers[measure]).toBeCloseTo(5900 / 120);
  });

  it('averages the scores, not the raw values', () => {
    const meter = feed(new Meter(), 20, voiced({ pitch: 85 }));
    expect(feed(meter, 20, voiced({ pitch: 435 })).read().markers.pitch).toBe(50); // the mean Hz scores 100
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
