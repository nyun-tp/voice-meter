import { describe, expect, it } from 'vitest';
import { roomNoise, synthVoice, tube } from '../../test/synth';
import { Meter } from '../meter';
import type { Frame } from '../types';
import { fullness, liveValue, runs, sizeLost } from '../ui/markers';
import { Analyzer } from './analyzer';
import { PitchTracker } from './pitch';

const voice = (sampleRate: number, seconds: number, f0 = 200, spacing = 1090): Float32Array =>
  synthVoice({ f0, formants: tube(spacing), seconds, sampleRate });

const join = (...parts: Float32Array[]): Float32Array => {
  const out = new Float32Array(parts.reduce((sum, p) => sum + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};

const analyze = (samples: Float32Array, sampleRate: number, batch = 512): Frame[] => {
  const analyzer = new Analyzer(sampleRate);
  const frames: Frame[] = [];
  for (let at = 0; at < samples.length; at += batch) frames.push(...analyzer.push(samples.subarray(at, at + batch)));
  return frames;
};

const median = (values: number[]): number => [...values].sort((a, b) => a - b)[values.length >> 1];
const within = (measured: number, expected: number, share: number): void =>
  expect(Math.abs(measured / expected - 1)).toBeLessThanOrEqual(share);
const nulls = { voiced: false, pitch: null, resonance: null, intonation: null, weight: null };

describe('Analyzer', () => {
  it('emits 40 frames a second whatever the batch size', () => {
    const samples = voice(48000, 3);
    const frames = analyze(samples, 48000, 128);
    expect(analyze(samples, 48000, 512)).toEqual(frames);
    expect(analyze(samples, 48000, 5000)).toEqual(frames);
    expect(frames.length).toBeGreaterThanOrEqual(118);
    expect(frames.length).toBeLessThanOrEqual(120);
    frames.slice(1).forEach((frame, i) => expect(frame.t - frames[i].t).toBeCloseTo(0.025, 9));
  });

  it('does not drift at 44.1 kHz, where the hop is not a whole number', () => {
    const frames = analyze(new Float32Array(60 * 44100), 44100);
    expect(frames).toHaveLength(2398);
    expect(frames.at(-1)!.t).toBeCloseTo(0.025 + 2397 * 0.025, 9);
  });

  it.each([16000, 24000, 44100, 48000])('agrees at %i Hz', (rate) => {
    const frames = analyze(voice(rate, 3), rate);
    within(median(frames.flatMap((f) => f.pitch ?? [])), 200, 0.01);
    within(frames.at(-1)!.resonance!, 1090, 0.03);
  });

  it('reports no resonance when the mic hears less than the context rate says', () => {
    const samples = voice(48000, 2);
    const narrow = new Analyzer(48000, 8000).push(samples);
    const full = analyze(samples, 48000);
    expect(narrow.every((f) => f.resonance === null)).toBe(true);
    expect(narrow).toEqual(full.map((f) => ({ ...f, resonance: null })));
    expect(new Analyzer(48000, 10500).push(samples)).toEqual(full);
    expect(new Analyzer(48000, 10499).push(samples)).toEqual(narrow);
  });

  it('reports medians of weight from the 5th voiced frame, of size from the 8th, and intonation from the 40th', () => {
    const frames = analyze(voice(48000, 2), 48000);
    expect(frames.slice(0, 40).every((f) => f.voiced)).toBe(true);
    expect(frames.findIndex((f) => f.resonance !== null)).toBe(7);
    expect(frames.findIndex((f) => f.weight !== null)).toBe(4);
    expect(frames.findIndex((f) => f.intonation !== null)).toBe(39);
  });

  it('flips size after half of its 40 readings, and weight after half of its 2 s, when the voice changes', () => {
    const frames = analyze(join(voice(48000, 3, 200, 1000), voice(48000, 2, 200, 1180)), 48000);
    const at = (t: number): Frame => frames.find((f) => f.t >= t)!;
    within(at(3.35).resonance!, 1000, 0.03); // 20 readings would have flipped by now
    within(at(3.65).resonance!, 1180, 0.03); // 80 would not have
  });

  it('drops a one-frame octave jump, and the edge frame left beside it', () => {
    const rate = 48000;
    // 200 Hz, with 400 Hz filling the pitch window of frame 20 and silence after frame 21.
    const samples = voice(rate, 1);
    samples.set(voice(rate, 0.03, 400), 0.51 * rate);
    samples.fill(0, 0.561 * rate);
    const tracker = new PitchTracker(rate);
    const raw = Array.from({ length: 23 }, (_, i) => {
      const start = (0.01 + i * 0.025) * rate;
      return tracker.read(samples.subarray(Math.round(start), Math.round(start) + tracker.windowSize));
    });
    within(raw[19]!, 200, 0.03);
    within(raw[20]!, 400, 0.03);
    within(raw[21]!, 200, 0.03);
    expect(raw[22]).toBeNull();

    const frames = analyze(samples, rate);
    expect(frames[20].voiced).toBe(false);
    // Silence follows, so its one neighbor is the raw 400 Hz.
    expect(frames[21].voiced).toBe(false);
    expect(frames[19].voiced).toBe(true);
  });

  it('takes medians over the latest voice and intonation over the last 10 s', () => {
    const frames = analyze(join(voice(48000, 2, 150, 1000), voice(48000, 12, 200, 1180)), 48000);
    const at = (t: number): Frame => frames.find((f) => f.t >= t)!;
    within(at(1.9).resonance!, 1000, 0.03);
    within(at(4.1).resonance!, 1180, 0.03);
    expect(at(10.5).intonation).toBeGreaterThan(4); // 150 to 200 Hz is 5 semitones
    expect(at(12.5).intonation).toBeLessThan(0.5);
  });

  it('gives pure zeros unvoiced frames with no NaN', () => {
    const frames = analyze(new Float32Array(2 * 48000), 48000);
    expect(frames).toHaveLength(78);
    for (const frame of frames) expect(frame).toEqual({ t: frame.t, ...nulls });
  });

  it('leaves a gap for a pause', () => {
    const frames = analyze(join(voice(48000, 1), new Float32Array(24000), voice(48000, 1)), 48000);
    for (const frame of frames) {
      if (frame.t > 1.03 && frame.t < 1.47) expect(frame).toEqual({ t: frame.t, ...nulls });
      else if (frame.t < 0.97 || frame.t > 1.53) expect(frame.voiced).toBe(true);
    }
  });

  it('keeps nothing from a frame that clean-up drops', () => {
    const rate = 48000;
    // One 30 ms burst filling the pitch window of frame 8, then 0.4 s of silence and a voice.
    const start = 0.21 * rate;
    const lead = new Float32Array(0.625 * rate);
    lead.set(voice(rate, 0.03), start);
    const tracker = new PitchTracker(rate);
    const raw = (at: number) => tracker.read(lead.subarray(at, at + tracker.windowSize));
    expect(raw(start - 0.025 * rate)).toBeNull();
    expect(raw(start)).not.toBeNull();
    expect(raw(start + 0.025 * rate)).toBeNull();

    const frames = analyze(join(lead, voice(rate, 1)), rate);
    expect(frames.filter((f) => f.t < 0.6).some((f) => f.voiced)).toBe(false);
    const first = frames.findIndex((f) => f.voiced);
    expect(frames.findIndex((f) => f.resonance !== null)).toBe(first + 7);
    expect(frames.findIndex((f) => f.weight !== null)).toBe(first + 4);
  });

  it('averages resonance and weight over voice, not time, so a long pause changes neither', () => {
    const frames = analyze(join(voice(48000, 3, 150, 1000), new Float32Array(3 * 48000), voice(48000, 2, 150, 1180)), 48000);
    const before = frames.filter((f) => f.t < 2.9).at(-1)!;
    const after = frames.filter((f) => f.t > 3.5 && f.voiced);
    // The first frames back repeat the voice from before the pause: no restart on a handful of onsets.
    for (const frame of after.slice(0, 10)) {
      within(frame.resonance!, before.resonance!, 0.01);
      expect(Math.abs(frame.weight! - before.weight!)).toBeLessThan(0.5);
    }
    // Then they move to the new voice without leaving the range between the two.
    for (const frame of after) {
      expect(frame.resonance).toBeGreaterThan(0.97 * 1000);
      expect(frame.resonance).toBeLessThan(1.03 * 1180);
    }
    within(after.at(-1)!.resonance!, 1180, 0.03);
  });

  it('stays steady for a steady voice with pauses', () => {
    const phrase = join(voice(48000, 1.5), new Float32Array(48000));
    const frames = analyze(join(phrase, phrase, phrase, phrase, phrase, phrase), 48000);
    const settled = frames.filter((f) => f.t > 2 && f.voiced);
    for (const measure of ['resonance', 'weight', 'intonation'] as const) {
      expect(settled.every((f) => f[measure] !== null)).toBe(true);
    }
    const spread = (values: number[]): number => Math.max(...values) - Math.min(...values);
    expect(spread(settled.map((f) => f.resonance!))).toBeLessThan(11); // 3 points
    expect(spread(settled.map((f) => f.weight!))).toBeLessThan(0.6); // 5 points
    expect(Math.max(...settled.map((f) => f.intonation!))).toBeLessThan(0.5);
  });

  it('reads a breathy voice well above a pressed one, and a neutral one near its known weight', () => {
    const weightOf = (h1Db: number): number => {
      const samples = synthVoice({ f0: 120, formants: tube(1090), seconds: 2, sampleRate: 48000, h1Db });
      return analyze(samples, 48000).at(-1)!.weight!;
    };
    // The source falls 12 dB per octave and the lips give 6 back: 6 dB from the first harmonic to the second.
    expect(Math.abs(weightOf(0) - 6)).toBeLessThan(1.2);
    expect(weightOf(4) - weightOf(-4)).toBeGreaterThan(4);
  });

  const DARK = () => voice(16000, 3, 150, 1000);
  const BRIGHT = () => voice(16000, 3, 150, 1180);

  it('forgets the old voice after a long silence, and waits for 20 readings of the new one', () => {
    const frames = analyze(join(DARK(), new Float32Array(60 * 16000), BRIGHT()), 16000);
    const after = frames.filter((f) => f.t > 4 && f.voiced);
    for (const measure of ['resonance', 'weight'] as const) {
      const first = after.findIndex((f) => f[measure] !== null);
      expect(first).toBeGreaterThanOrEqual(19);
      expect(first).toBeLessThan(30);
    }
    for (const frame of after) if (frame.resonance !== null) within(frame.resonance, 1180, 0.03);
  });

  it('keeps the old voice through a 3 s pause', () => {
    const frames = analyze(join(DARK(), new Float32Array(3 * 16000), BRIGHT()), 16000);
    const first = frames.find((f) => f.t > 4 && f.voiced)!;
    within(first.resonance!, 1000, 0.03);
    expect(first.weight).not.toBeNull();
  });

  it('shows its first reading as early when a long silence comes before it', () => {
    // 75 ms of voice is too short to show anything.
    const frames = analyze(join(voice(16000, 0.1), new Float32Array(8 * 16000), BRIGHT()), 16000);
    const voiced = frames.filter((f) => f.t > 4 && f.voiced);
    expect(voiced.findIndex((f) => f.resonance !== null)).toBe(7);
    expect(voiced.findIndex((f) => f.weight !== null)).toBe(4);
  });

  it('drops weight from the chart and the meter while "ee" is held at a high pitch', () => {
    const vowel = (formants: number[], seconds: number): Float32Array =>
      synthVoice({ f0: 230, formants, seconds, sampleRate: 16000 });
    const speech = vowel([730, 1090, 2440, 3400, 4500], 4);
    const frames = analyze(join(speech, vowel([270, 2290, 3010, 3600, 4500], 10)), 16000);
    const meter = new Meter();
    const seen = frames.map((frame) => {
      meter.push(frame);
      const now = frame.t;
      return { t: now, chart: liveValue(runs(frames, 'weight', 0, now), now), marker: meter.read().markers.weight };
    });
    const speaking = seen.filter((s) => s.t < 3.9).at(-1)!;
    expect(speaking.chart).not.toBeNull();
    expect(speaking.marker).toBeDefined();
    // The medians hold 2 s of voice and the meter 3 s more.
    for (const s of seen.filter((s) => s.t > 6.5)) expect(s.chart).toBeNull();
    for (const s of seen.filter((s) => s.t > 9.5)) expect(s.marker).toBeUndefined();
    expect(meter.read().markers.resonance).toBeDefined();
  });

  it('brings weight back after a long silence to a voice that rarely has a usable one', () => {
    const vowel = (formants: number[], seconds: number): Float32Array =>
      synthVoice({ f0: 230, formants, seconds, sampleRate: 16000 });
    // 0.3 s of "ah" to 1.7 s of "ee": weight is usable in under a quarter of the frames.
    const two = join(vowel([730, 1090, 2440, 3400, 4500], 0.3), vowel([270, 2290, 3010, 3600, 4500], 1.7));
    const speech = join(two, two, two, two);
    const frames = analyze(join(speech, new Float32Array(6 * 16000), speech), 16000);
    const usable = (from: number, to: number) => frames.filter((f) => f.t > from && f.t < to && f.weight !== null);
    expect(usable(0, 8).length).toBeGreaterThan(0);
    expect(usable(16, 22).length).toBeGreaterThan(0);
  });

  it('keeps bounded history over 30 minutes', () => {
    const rate = 16000;
    const analyzer = new Analyzer(rate);
    // 10 s: speech with a pause, so that both voiced and unvoiced paths run.
    const loop = join(voice(rate, 2), new Float32Array(8 * rate));
    let last: Frame | undefined;
    for (let i = 0; i < 180; i++) last = analyzer.push(loop).at(-1);
    expect(last!.t).toBeCloseTo(1800, 0);

    const seen = new Set<object>();
    const check = (value: unknown): void => {
      if (typeof value !== 'object' || value === null || seen.has(value)) return;
      seen.add(value);
      // Sample buffers may hold 10 s of samples, per-frame records 10 s of frames, plain number
      // arrays little more than pitchy's 2048-entry FFT table.
      if (ArrayBuffer.isView(value)) expect((value as Float32Array).length).toBeLessThanOrEqual(10 * rate);
      else {
        if (Array.isArray(value)) expect(value.length).toBeLessThanOrEqual(typeof value[0] === 'object' ? 400 : 4096);
        expect(value instanceof Map || value instanceof Set).toBe(false);
        Object.values(value).forEach(check);
      }
    };
    check(analyzer);
    expect(seen.size).toBeGreaterThan(3);
  }, 120_000);
});

// A room with peaks of its own, about 1150 Hz spacing, under a voice of 1400. `loud` stands clear of it; in `quiet`
// the spectrum falls faster and F3 and F4 are under it.
const RATE = 16000;
const loud = (seconds: number): Float32Array => voice(RATE, seconds, 200, 1400);
const quiet = (seconds: number): Float32Array =>
  synthVoice({ f0: 200, formants: tube(1400), seconds, sampleRate: RATE, tiltDbPerOctave: -18 }).map((v) => v * 0.1);
const hush = (seconds: number): Float32Array => new Float32Array(seconds * RATE);
const inRoom = (...parts: Float32Array[]): Frame[] => {
  const out = join(hush(1), ...parts);
  const room = roomNoise({ peaks: [600, 1700, 2800, 4000], seconds: out.length / RATE, sampleRate: RATE, rms: 0.003 });
  return analyze(out.map((v, i) => v + room[i]), RATE);
};
const upTo = (frames: Frame[], t: number): Frame[] => frames.filter((f) => f.t <= t);

describe('size in a room', () => {
  it("gives the voice's size or none, never the room's", () => {
    const frames = inRoom(quiet(4));
    expect(frames.filter((f) => f.voiced).length).toBeGreaterThan(100);
    for (const { resonance } of frames) if (resonance !== null) within(resonance, 1400, 0.1);
  });

  it('still gives the size of a voice that stands over the room', () => {
    const frames = inRoom(loud(2), hush(1), loud(2));
    within(frames.filter((f) => f.voiced).at(-1)!.resonance!, 1400, 0.05);
  });

  it('says size is lost after about 1.5 s of voice without it, not in silence, and no longer once it is back', () => {
    const frames = inRoom(quiet(5), hush(1), quiet(1), hush(6), loud(2));
    const at = (t: number): boolean => sizeLost(upTo(frames, t));
    expect(at(2.3)).toBe(false); // 1.3 s of voice
    expect(at(2.8)).toBe(true);
    expect(at(6.9)).toBe(true); // a short pause does not blink it
    expect(at(8)).toBe(true);
    expect(at(10.5)).toBe(true); // 2.5 s of silence
    expect(at(13.5)).toBe(false); // over 5 s of it
    expect(at(16)).toBe(false); // size is back
  });

  it('keeps a shown size down to 2 readings, so the gate edge does not blink it', () => {
    const last = inRoom(loud(3), quiet(10)).filter((f) => f.resonance !== null).at(-1)!;
    // Quiet from 4 s. The 2nd latest reading leaves the 1.5 s reach at about 5.45 s; with 8 to stay it would be 5.2 s.
    expect(last.t).toBeGreaterThan(5.2);
    expect(last.t).toBeLessThan(5.7);
  });

  it('says so too when the voice had a size before it went quiet', () => {
    const frames = inRoom(loud(3), quiet(10));
    expect(sizeLost(upTo(frames, 6))).toBe(false); // the last size is still shown
    expect(sizeLost(frames)).toBe(true);
  });

  // `parts` from the start of the signal, over a room whose level is `rms(t)`.
  const over = (rms: (t: number) => number, more: (t: number) => number, ...parts: Float32Array[]): Frame[] => {
    const out = join(...parts);
    const peaks = [600, 1700, 2800, 4000];
    const room = roomNoise({ peaks, seconds: out.length / RATE, sampleRate: RATE, rms: 1 });
    return analyze(out.map((v, i) => v + room[i] * rms(i / RATE) + more(i / RATE)), RATE);
  };
  const soft = (seconds: number): Float32Array => loud(seconds).map((v) => v * 0.2);
  const sizes = (frames: Frame[], from = 0): number[] => frames.flatMap((f) => (f.t > from ? (f.resonance ?? []) : []));

  it('hears the room come down again when a fan stops', () => {
    const fan = (t: number): number => (t < 6 ? 0.03 : 0.0003);
    // Under the fan the voice has no size.
    expect(sizes(over(() => 0.03, () => 0, hush(1), soft(3)))).toEqual([]);
    const after = sizes(over(fan, () => 0, hush(8), soft(3)));
    expect(after.length).toBeGreaterThan(50);
    within(after.at(-1)!, 1400, 0.05);
  });

  it.each([2600, 4000])('gives no size when only the band around %i Hz is under the room', (hz) => {
    const whine = (t: number): number => 0.03 * Math.sin(2 * Math.PI * hz * t);
    const frames = over(() => 0.0003, whine, hush(2), soft(3));
    expect(frames.filter((f) => f.voiced).length).toBeGreaterThan(100);
    expect(sizes(frames)).toEqual([]);
  });

  it('does not learn digital zeros as the room', () => {
    // Noise suppression or a muted mic gives exact zeros, long enough here to fill all the room's windows.
    const on = (t: number): number => (t > 1 && t < 4 ? 0 : 0.003);
    const frames = over(on, () => 0, hush(4), quiet(4));
    expect(frames.filter((f) => f.voiced).length).toBeGreaterThan(100);
    for (const size of sizes(frames)) within(size, 1400, 0.1);
  });

  it('keeps the map\'s heart through a short loss, and the meter from jumping as size comes and goes', () => {
    const turn = join(loud(3), quiet(1), loud(3), quiet(9));
    const frames = inRoom(turn, turn);
    const meter = new Meter();
    let last: number | null = null;
    let largest = 0;
    frames.forEach((frame, i) => {
      meter.push(frame);
      const { position, status } = meter.read();
      if (position !== null && last !== null && status === 'live') largest = Math.max(largest, Math.abs(position - last));
      last = position;
      if (frame.voiced && frame.t > 1.5 && frame.t < 8) expect(fullness(frames.slice(0, i + 1), frame.t).dot).not.toBeNull();
    });
    expect(frames.some((f) => f.voiced && f.resonance === null && f.t > 8)).toBe(true); // size did go
    expect(largest).toBeLessThanOrEqual(1);
  });
});
