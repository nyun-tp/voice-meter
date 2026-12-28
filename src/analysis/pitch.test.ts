/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { synthVoice, tube } from '../../test/synth';
import { readWav } from '../../test/wav';
import { dropIsolated, dropOctaveJump, PitchTracker } from './pitch';

const RATE = 48000;
const STEP_S = 0.025;

const rms = (x: Float32Array): number => Math.sqrt(x.reduce((sum, v) => sum + v * v, 0) / x.length);
const atLevel = (x: Float32Array, dbfs: number): Float32Array => {
  const gain = 10 ** (dbfs / 20) / rms(x);
  return x.map((v) => v * gain);
};
const tone = (hz: number, seconds: number, dbfs: number, rate = RATE): Float32Array =>
  atLevel(Float32Array.from({ length: seconds * rate }, (_, i) => Math.sin((2 * Math.PI * hz * i) / rate)), dbfs);
// Seeded, so a failure repeats.
const white = (seconds: number): Float32Array => {
  let seed = 1;
  const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  return Float32Array.from({ length: seconds * RATE }, () => next() * 2 - 1);
};
// Paul Kellet's economy filter: -3 dB per octave.
const pink = (seconds: number): Float32Array => {
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  return white(seconds).map((v) => {
    b0 = 0.99765 * b0 + 0.099046 * v;
    b1 = 0.963 * b1 + 0.2965164 * v;
    b2 = 0.57 * b2 + 1.0526913 * v;
    return b0 + b1 + b2 + 0.1848 * v;
  });
};
// Integrated white noise, leaky so that it cannot drift away.
const brown = (seconds: number): Float32Array => {
  let y = 0;
  return white(seconds).map((v) => (y = 0.999 * y + v));
};
// 4th-order Butterworth high-pass at 500 Hz and low-pass at 3000 Hz.
const breath = (seconds: number): Float32Array => {
  let x = white(seconds);
  for (const [hz, high] of [[500, true], [3000, false]] as const) {
    for (const q of [0.5412, 1.3066]) {
      const k = Math.tan((Math.PI * hz) / RATE);
      const norm = 1 / (1 + k / q + k * k);
      const [b0, b1] = high ? [norm, -2 * norm] : [k * k * norm, 2 * k * k * norm];
      const a1 = 2 * (k * k - 1) * norm;
      const a2 = (1 - k / q + k * k) * norm;
      let z1 = 0;
      let z2 = 0;
      x = x.map((v) => {
        const y = b0 * v + z1;
        z1 = b1 * v - a1 * y + z2;
        z2 = b0 * v - a2 * y;
        return y;
      });
    }
  }
  return x;
};

// Consecutive windows, one step apart, as the worker reads them.
const readAll = (tracker: PitchTracker, samples: Float32Array, rate = RATE): (number | null)[] => {
  const out: (number | null)[] = [];
  for (let i = 0; ; i++) {
    const start = Math.round(i * STEP_S * rate);
    if (start + tracker.windowSize > samples.length) return out;
    out.push(tracker.read(samples.subarray(start, start + tracker.windowSize)));
  }
};
const voiced = (reads: (number | null)[]): number => reads.filter((f) => f !== null).length;

describe('windowSize', () => {
  it.each([[11025, 331], [16000, 480], [44100, 1323], [48000, 1440]])('is 30 ms at %i Hz', (rate, size) => {
    expect(new PitchTracker(rate).windowSize).toBe(size);
  });
});

describe.each([16000, 24000, 44100, 48000])('pitch at %i Hz sample rate', (rate) => {
  const read = (hz: number): number | null => {
    const tracker = new PitchTracker(rate);
    return tracker.read(tone(hz, 1, -20, rate).subarray(0, tracker.windowSize));
  };

  it.each([70, 80, 110, 145, 175, 220, 300, 400])('%i Hz tone within 1%', (hz) => {
    const f0 = read(hz);
    expect(f0).not.toBeNull();
    expect(Math.abs(f0! / hz - 1)).toBeLessThanOrEqual(0.01);
  });

  it('ignores a 60 Hz tone, the mains frequency', () => {
    expect(voiced(readAll(new PitchTracker(rate), tone(60, 1, -20, rate), rate))).toBe(0);
  });

  it.each([65, 68])('%i Hz tone is null or within 3%', (hz) => {
    const tracker = new PitchTracker(rate);
    for (const f0 of readAll(tracker, tone(hz, 1, -20, rate), rate)) {
      if (f0 !== null) expect(Math.abs(f0 / hz - 1)).toBeLessThanOrEqual(0.03);
    }
  });

  it.each([40, 600])('ignores a %i Hz tone, outside the voice range', (hz) => {
    expect(voiced(readAll(new PitchTracker(rate), tone(hz, 1, -20, rate), rate))).toBe(0);
  });
});

describe('speech gate', () => {
  const voice = (dbfs: number) =>
    atLevel(synthVoice({ f0: 180, formants: tube(1090), seconds: 3, sampleRate: RATE, glideSemitones: 4 }), dbfs);
  const share = (reads: (number | null)[]) => voiced(reads) / reads.length;

  it('ignores silence', () => {
    expect(voiced(readAll(new PitchTracker(RATE), new Float32Array(2 * RATE)))).toBe(0);
  });

  it.each([['white', white], ['pink', pink], ['brown', brown], ['breath', breath]])(
    'calls at most 2%% of %s noise at -30 dBFS speech, and 1%% after dropping isolated reads',
    (name, make) => {
      const reads = readAll(new PitchTracker(RATE), atLevel(make(20), -30));
      const cleaned = reads.map((f, i) => dropIsolated(reads[i - 1] ?? null, f, reads[i + 1] ?? null));
      console.log(`${name} noise: ${voiced(reads)} of ${reads.length} windows non-null, ${voiced(cleaned)} cleaned`);
      expect(share(reads)).toBeLessThanOrEqual(0.02);
      expect(share(cleaned)).toBeLessThanOrEqual(0.01);
    },
  );

  it('ignores a steady 120 Hz hum at -65 dBFS', () => {
    expect(voiced(readAll(new PitchTracker(RATE), tone(120, 12, -65)))).toBe(0);
  });

  // A mains tone with its 2nd and 3rd harmonics at -6 and -12 dB.
  const hum = (hz: number, dbfs: number): Float32Array =>
    atLevel(
      Float32Array.from({ length: 10 * RATE }, (_, i) =>
        [0, -6, -12].reduce((sum, db, n) => sum + 10 ** (db / 20) * Math.sin((2 * Math.PI * (n + 1) * hz * i) / RATE), 0),
      ),
      dbfs,
    );

  it.each([60, 50])('ignores a %i Hz hum with harmonics at -55 dBFS', (hz) => {
    expect(voiced(readAll(new PitchTracker(RATE), hum(hz, -55)))).toBe(0);
  });

  it.each([60, 50])('ignores a %i Hz hum with harmonics at -45 dBFS from 4 s on', (hz) => {
    const reads = readAll(new PitchTracker(RATE), hum(hz, -45));
    expect(voiced(reads.slice(4 / STEP_S))).toBe(0);
  });

  // Mains slightly above 60 Hz, loud enough to pass the level gate before the floor adapts.
  it('ignores a 60.5 Hz hum at -48 dBFS', () => {
    expect(voiced(readAll(new PitchTracker(RATE), hum(60.5, -48)))).toBe(0);
  });

  it('tracks an 80 Hz voice with a 60 Hz hum 30 dB below it', () => {
    const speech = atLevel(synthVoice({ f0: 80, formants: tube(1090), seconds: 3, sampleRate: RATE }), -25);
    const noise = hum(60, -55);
    const reads = readAll(new PitchTracker(RATE), speech.map((v, i) => v + noise[i]));
    const close = reads.filter((f) => f !== null && Math.abs(f / 80 - 1) <= 0.02);
    expect(close.length / reads.length).toBeGreaterThan(0.8);
  });

  it('hears a quiet voice at -38 dBFS after 1 s of silence', () => {
    const tracker = new PitchTracker(RATE);
    readAll(tracker, new Float32Array(RATE));
    expect(share(readAll(tracker, voice(-38)))).toBeGreaterThan(0.8);
  });

  it('hears quiet phrases at -45 dBFS with short pauses, from the first read', () => {
    const phrase = atLevel(
      synthVoice({ f0: 180, formants: tube(1090), seconds: 0.8, sampleRate: RATE, glideSemitones: 4 }),
      -45,
    );
    const pause = atLevel(white(1), -65).subarray(0, 0.25 * RATE);
    const period = phrase.length + pause.length;
    const speech = Float32Array.from({ length: 10 * RATE }, (_, i) =>
      i % period < phrase.length ? phrase[i % period] : pause[(i % period) - phrase.length],
    );
    const tracker = new PitchTracker(RATE);
    const inside = readAll(tracker, speech).filter(
      (_, i) => (Math.round(i * STEP_S * RATE) % period) + tracker.windowSize <= phrase.length,
    );
    expect(share(inside)).toBeGreaterThan(0.8);
  });

  it('raises the floor in a noisy room and lowers it again in a quiet one', () => {
    const tracker = new PitchTracker(RATE);
    const soft = tone(120, 1, -45).subarray(0, tracker.windowSize);
    readAll(tracker, atLevel(white(10), -30));
    expect(tracker.read(soft)).toBeNull();
    readAll(tracker, atLevel(white(11), -75));
    expect(tracker.read(soft)).not.toBeNull();
  });

  // The floor is a low percentile, so it is the quiet level that lasts the whole history.
  it('remembers a quiet room for 8 s of noise and has forgotten it after 10 s', () => {
    const tracker = new PitchTracker(RATE);
    const soft = tone(120, 1, -45).subarray(0, tracker.windowSize);
    const noise = atLevel(white(10), -30);
    readAll(tracker, atLevel(white(10), -75));
    readAll(tracker, noise.subarray(0, 8 * RATE));
    expect(tracker.read(soft)).not.toBeNull();
    readAll(tracker, noise.subarray(8 * RATE));
    expect(tracker.read(soft)).toBeNull();
  });

  it('keeps the floor after digital zeros, as some microphones send at start-up', () => {
    const tracker = new PitchTracker(RATE);
    readAll(tracker, new Float32Array(2 * RATE));
    expect(voiced(readAll(tracker, tone(120, 12, -65)))).toBe(0);
  });

  it('is not affected by a NaN window, or by many', () => {
    const tracker = new PitchTracker(RATE);
    const control = new PitchTracker(RATE);
    const broken = new Float32Array(tracker.windowSize).fill(NaN);
    const speech = atLevel(synthVoice({ f0: 180, formants: tube(1090), seconds: 1, sampleRate: RATE }), -38);
    expect(tracker.read(broken)).toBeNull();
    expect(readAll(tracker, speech)).toEqual(readAll(control, speech));
    for (let i = 0; i < 400; i++) tracker.read(broken);
    expect(tracker.read(speech.subarray(0, tracker.windowSize))).not.toBeNull();
  });
});

describe('dropOctaveJump', () => {
  it('drops a one-frame octave jump', () => {
    expect(dropOctaveJump(200, 400, 202)).toBeNull();
    expect(dropOctaveJump(200, 100, 202)).toBeNull();
    expect(dropOctaveJump(200, 210, 220)).toBe(210);
    expect(dropOctaveJump(null, 200, 201)).toBe(200);
    expect(dropOctaveJump(200, 400, 405)).toBe(400);
    expect(dropOctaveJump(200, null, 202)).toBeNull();
  });

  it('at the edge of a voiced stretch, judges a frame by its one voiced neighbor', () => {
    expect(dropOctaveJump(200, 400, null)).toBeNull();
    expect(dropOctaveJump(null, 100, 200)).toBeNull();
    expect(dropOctaveJump(200, 210, null)).toBe(210);
    expect(dropOctaveJump(null, 400, null)).toBe(400); // left to dropIsolated
  });
});

describe('dropIsolated', () => {
  it('drops a read with no voiced neighbor', () => {
    expect(dropIsolated(null, 200, null)).toBeNull();
    expect(dropIsolated(200, 210, null)).toBe(210);
    expect(dropIsolated(null, 210, 220)).toBe(210);
    expect(dropIsolated(200, null, 202)).toBeNull();
  });
});

describe('speech clips against Praat', () => {
  const root = fileURLToPath(new URL('../../test/fixtures/', import.meta.url));
  const clips = ['bdl', 'rms', 'slt', 'clb'].flatMap((voice) =>
    readdirSync(join(root, voice))
      .filter((file) => file.endsWith('.wav'))
      .map((file) => `${voice}/${file}`),
  );

  it('has two clips per voice', () => expect(clips).toHaveLength(8));

  it.each(clips)('%s: within 2 percent of Praat on at least 90 percent of frames both call voiced', (clip) => {
    const { samples, sampleRate } = readWav(join(root, clip));
    const praat: { t: number; f0: number | null }[] = JSON.parse(
      readFileSync(join(root, clip.replace(/\.wav$/, '.praat.json')), 'utf8'),
    );
    const tracker = new PitchTracker(sampleRate);
    let praatVoiced = 0;
    let ourVoiced = 0;
    let both = 0;
    let close = 0;
    for (const { t, f0 } of praat) {
      const start = Math.round(t * sampleRate - tracker.windowSize / 2);
      if (start < 0 || start + tracker.windowSize > samples.length) continue;
      const ours = tracker.read(samples.subarray(start, start + tracker.windowSize));
      if (ours !== null) ourVoiced++;
      if (f0 === null) continue;
      praatVoiced++;
      if (ours === null) continue;
      both++;
      if (Math.abs(ours / f0 - 1) <= 0.02) close++;
    }
    console.log(
      `${clip}: voiced Praat ${praatVoiced}, ours ${ourVoiced}, both ${both} ` +
        `(kept ${((100 * both) / praatVoiced).toFixed(1)}%), within 2% ${close} (${((100 * close) / both).toFixed(1)}%)`,
    );
    expect(close / both).toBeGreaterThanOrEqual(0.9);
    expect(both / praatVoiced).toBeGreaterThanOrEqual(0.8);
  });
});
