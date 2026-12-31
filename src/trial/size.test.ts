/// <reference types="node" />
import { existsSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { synthVoice, tube } from '../../test/synth';
import type { FromWorker, ToWorker } from '../types';
import SENTENCES from '../sentences.json';
import { heard } from './session';
import { BAND, LiveLine, normalWords, parseWeights, positionFrom, Resampler, SizeNet } from './sizeNet';

afterEach(() => vi.unstubAllGlobals());

const HEADER = {
  shape: { bins: 112, channels: 2, stem: [32, 48, 64], d: 320, dil: [1, 2, 4, 8, 1, 2], outputs: 3 },
  input: { sampleRate: 16000, hop: 160, window: 512, bins: 112, lowHz: 150, highHz: 5600, floor: 1e-6, shapeGain: 0.4, levelGain: 0.3, peakFall: 0.01 },
  outputs: [{ range: [-0.6, 0.6] }, { range: [-12, 12] }, { range: [-11, -2] }],
  calibration: { gain: 0.95 },
};
const DATA_BYTES = 2510540;
const REAL = 'public/trial/resonance-p1-a.bin';

/** A file of the right layout whose every weight is zero. */
function blank(header: unknown = HEADER, magic = 'SYXNET01', data = DATA_BYTES): ArrayBuffer {
  let text = JSON.stringify(header);
  text += ' '.repeat((4 - (text.length % 4)) % 4);
  const bytes = Buffer.alloc(16 + text.length + data);
  bytes.write(magic);
  bytes.writeUInt32LE(text.length, 8);
  bytes.writeUInt32LE(DATA_BYTES, 12);
  bytes.write(text, 16);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) as ArrayBuffer;
}

const tone = (hz: number, sampleRate: number, seconds = 0.5): Float32Array =>
  Float32Array.from({ length: seconds * sampleRate }, (_, i) => Math.sin((2 * Math.PI * hz * i) / sampleRate));

function inChunks(resampler: Resampler, samples: Float32Array): number[] {
  const out: number[] = [];
  for (let at = 0, n = 1; at < samples.length; at += n, n = (n * 7) % 997) out.push(...resampler.push(samples.subarray(at, at + n)));
  return out;
}

describe('resampler', () => {
  for (const rate of [16000, 24000, 44100, 48000, 96000]) {
    it(`brings ${rate} Hz to 16 kHz, in step with the input`, () => {
      const out = inChunks(new Resampler(rate), tone(1000, rate));
      expect(out.length).toBeGreaterThan(8000 - 40);
      expect(out.length).toBeLessThanOrEqual(8000);
      const want = tone(1000, 16000);
      for (let i = 100; i < out.length; i++) expect(Math.abs(out[i] - want[i])).toBeLessThan(0.01);
    });
  }

  it('removes what 16 kHz cannot carry', () => {
    const out = inChunks(new Resampler(48000), tone(11000, 48000));
    expect(Math.max(...out.slice(100).map(Math.abs))).toBeLessThan(0.01);
  });

  it('passes 16 kHz through untouched', () => {
    const samples = tone(440, 16000);
    expect(new Resampler(16000).push(samples)).toEqual(samples);
  });

  it('refuses a rate below 16 kHz', () => {
    expect(() => new Resampler(8000)).toThrow('16 kHz');
  });
});

describe('weight file', () => {
  it('is read when the layout is right', () => {
    expect(parseWeights(blank()).gain).toBe(0.95);
  });

  it('is refused when it is something else', () => {
    expect(() => parseWeights(new TextEncoder().encode('<!doctype html><html></html>').buffer as ArrayBuffer)).toThrow('not a weight file');
    expect(() => parseWeights(new ArrayBuffer(3))).toThrow('not a weight file');
    expect(() => parseWeights(blank(HEADER, 'SYXNET02'))).toThrow('not a weight file');
  });

  it('is refused when cut short or too long', () => {
    expect(() => parseWeights(blank(HEADER, 'SYXNET01', DATA_BYTES - 4))).toThrow('length');
    expect(() => parseWeights(blank(HEADER, 'SYXNET01', DATA_BYTES + 4))).toThrow('length');
  });

  it('is refused when the network has another shape', () => {
    expect(() => parseWeights(blank({ ...HEADER, shape: { ...HEADER.shape, d: 160 } }))).toThrow('shape');
  });

  it('gives one answer per 20 ms', () => {
    const net = new SizeNet(parseWeights(blank()));
    const steps = [...net.push(new Float32Array(1000)), ...net.push(new Float32Array(15000))];
    expect(steps).toHaveLength(50);
    expect(steps[0]).toBe(0);
  });

  it.skipIf(!existsSync(REAL))(`reads the real file (skipped when ${REAL} is absent)`, () => {
    const bytes = readFileSync(REAL);
    const net = new SizeNet(parseWeights(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) as ArrayBuffer));
    const steps = net.push(synthVoice({ f0: 150, formants: tube(1100), seconds: 1, sampleRate: 16000 }));
    expect(steps.every(Number.isFinite)).toBe(true);
    expect(steps[49]).not.toBe(0);
  });
});

describe('live line', () => {
  const line = () => new LiveLine(2, [-0.6, 0.6]);
  const feed = (to: LiveLine, count: number, value: number, from = 0): number => {
    for (let i = 0; i < count; i++) to.push(from + i * 0.02, value);
    return from + count * 0.02;
  };

  it('is shown from 20 counting steps on, in ln x 100 times the gain', () => {
    const live = line();
    const t = feed(live, 19, 0.1);
    expect(live.value()).toBeNull();
    feed(live, 1, 0.1, t);
    expect(live.value()).toBeCloseTo(20);
  });

  it('weighs every step the same', () => {
    const live = line();
    feed(live, 15, 0.4, feed(live, 5, 0));
    expect(live.value()).toBeCloseTo(60);
  });

  it('keeps the latest 75 steps', () => {
    const live = line();
    feed(live, 75, 0.1, feed(live, 40, 0.5));
    expect(live.value()).toBeCloseTo(20);
  });

  it('forgets after a silence over 5 s, but not a shorter one', () => {
    const live = line();
    const t = feed(live, 20, 0.1);
    feed(live, 1, 0.1, t + 4.9);
    expect(live.value()).toBeCloseTo(20);
    feed(live, 19, 0.3, t + 10);
    expect(live.value()).toBeNull();
    feed(live, 1, 0.3, t + 11);
    expect(live.value()).toBeCloseTo(60);
  });

  it('clips the values to their range', () => {
    const live = line();
    feed(live, 20, 9);
    expect(live.value()).toBeCloseTo(120);
  });

  it('learns your normal from the first 250 counting steps, and no others', () => {
    const live = line();
    let t = feed(live, 125, 0.1);
    t = feed(live, 124, 0.3, t);
    expect(live.normal).toBeNull();
    t = feed(live, 1, 0.3, t);
    expect(live.normal).toBeCloseTo(40);
    feed(live, 200, 0.5, t);
    expect(live.normal).toBeCloseTo(40);
  });

  it('keeps your normal through a silence over 5 s, also half learned', () => {
    const live = line();
    feed(live, 100, 0.3, feed(live, 150, 0.1) + 10);
    expect(live.normal).toBeCloseTo(36);
    feed(live, 20, 0.5, 100);
    expect(live.normal).toBeCloseTo(36);
  });

  it('learns again when asked, while the line goes on', () => {
    const live = line();
    let t = feed(live, 250, 0.1);
    live.relearn();
    expect(live.normal).toBeNull();
    expect(live.value()).toBeCloseTo(20);
    t = feed(live, 249, 0.3, t);
    expect(live.normal).toBeNull();
    feed(live, 1, 0.3, t);
    expect(live.normal).toBeCloseTo(60);
  });
});

describe('position, 0 dark to 100 bright', () => {
  it('is 50 at your normal and goes up as the voice gets smaller, which is brighter', () => {
    expect(positionFrom(3, 3)).toBe(50);
    expect(positionFrom(3 + 4.75, 3)).toBeCloseTo(75);
    expect(positionFrom(3 - 4.75, 3)).toBeCloseTo(25);
  });

  it('clips at the ends', () => {
    expect(positionFrom(20, 3)).toBe(100);
    expect(positionFrom(-20, 3)).toBe(0);
  });

  it('counts 2 either way as your normal, edges included', () => {
    expect(BAND.map(Math.round)).toEqual([39, 61]);
    expect(normalWords(positionFrom(2, 0))).toBe('your normal');
    expect(normalWords(positionFrom(-2, 0))).toBe('your normal');
    expect(normalWords(positionFrom(2.01, 0))).toBe('brighter than your normal');
    expect(normalWords(positionFrom(-2.01, 0))).toBe('darker than your normal');
  });
});

describe('what the page has heard', () => {
  it('has no line until your normal is known, and starts over with a session', () => {
    const point = { t: 1, voiced: true, pitch: 200, resonance: 50, intonation: null, weight: null };
    heard.reset();
    heard.take({ type: 'size', points: [point], learned: true });
    expect(heard).toMatchObject({ learned: true, points: [point] });
    heard.take({ type: 'size', points: [], learned: false });
    expect(heard).toMatchObject({ learned: false, points: [] });
    heard.take({ type: 'size', points: [point], learned: true });
    heard.reset();
    expect(heard).toMatchObject({ learned: false, points: [] });
  });
});

describe('sentences to read', () => {
  const point = { t: 1, voiced: true, pitch: 200, resonance: 50, intonation: null, weight: null };
  const learn = (learned: boolean) => heard.take({ type: 'size', points: learned ? [point] : [], learned });

  it('are 72 lists of 10, in order', () => {
    expect(SENTENCES).toHaveLength(720);
    expect(SENTENCES.every((s) => s === s.trim() && s.length > 0 && !/[<&\n]| {2}/.test(s))).toBe(true);
    expect(SENTENCES[0]).toBe('The birch canoe slid on the smooth planks.');
    expect(SENTENCES[719]).toBe('When you hear the bell, come quickly.');
  });

  it('give five in a row, new at a Stop or when asked, and at no other time', () => {
    const five = (at: number) => SENTENCES.slice(at, at + 5);
    const random = vi.spyOn(Math, 'random').mockReturnValue(0);
    heard.next(); // a Stop
    expect(heard.prompt).toEqual(five(0));
    random.mockReturnValue(0.9999999);
    heard.reset(); // a Start
    learn(false);
    learn(true);
    learn(true);
    heard.reset();
    learn(false);
    expect(heard.prompt).toEqual(five(0));
    learn(true);
    learn(false); // "Set normal again"
    expect(heard.prompt).toEqual(five(715));
    random.mockReturnValue(0.5);
    learn(false);
    learn(true);
    expect(heard.prompt).toEqual(five(715));
    heard.next(); // a Stop, learned or not
    expect(heard.prompt).toEqual(five(360));
    random.mockRestore();
  });
});

describe('trial worker', () => {
  async function run(path: string, sampleRate: number, gate?: number) {
    const scope = { postMessage: vi.fn<(m: any) => void>(), onmessage: null as null | ((e: { data: any }) => void) };
    vi.stubGlobal('self', scope);
    vi.resetModules();
    await import(/* @vite-ignore */ path);
    const voice = synthVoice({ f0: 200, formants: tube(1090), seconds: 7, sampleRate, glideSemitones: 2 });
    const send = (data: unknown) => scope.onmessage!({ data });
    send({ type: 'start', sampleRate, micSampleRate: sampleRate } satisfies ToWorker);
    if (gate !== undefined) send({ type: 'gate', db: gate });
    const half = voice.length >> 1;
    send({ type: 'samples', samples: voice.slice(0, half) }); // before the weights have arrived
    await new Promise((done) => setTimeout(done, 50));
    send({ type: 'samples', samples: voice.slice(half) });
    const posted = scope.postMessage.mock.calls.map(([m]) => m);
    return {
      levels: (posted as FromWorker[]).filter((m) => m.type === 'frames').map(({ level, auto }) => [level, auto]),
      frames: (posted as FromWorker[]).filter((m) => m.type === 'frames').flatMap((m) => m.frames),
      sizes: posted.filter((m) => m.type === 'size'),
      send,
      voice,
      mock: scope.postMessage,
    };
  }

  it('takes a mic level line as the normal worker does', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response(blank())));
    const normal = await run('../analysis/worker.ts', 48000, 0);
    const trial = await run('./sizeWorker.ts', 48000, 0);
    expect(trial.frames.some((f) => f.voiced)).toBe(false);
    expect(trial.frames).toStrictEqual(normal.frames);
    expect(trial.levels).toStrictEqual(normal.levels);
    expect(trial.sizes.flatMap((m) => m.points).every((p) => p.resonance === null)).toBe(true);
  });

  for (const [name, respond] of [
    ['with weights', () => Promise.resolve(new Response(blank()))],
    ['without', () => Promise.resolve(new Response('no', { status: 404 }))],
  ] as const) {
    it(`gives the very frames the normal worker gives, ${name}`, async () => {
      const normal = await run('../analysis/worker.ts', 48000);
      vi.stubGlobal('fetch', respond);
      const trial = await run('./sizeWorker.ts', 48000);
      expect(normal.frames.length).toBeGreaterThan(70);
      expect(trial.frames).toStrictEqual(normal.frames);
      if (name === 'without') return expect(trial.sizes).toEqual([{ type: 'size', missing: true }]);
      const points = trial.sizes.flatMap((m) => m.points);
      expect(points.map((p) => p.t)).toEqual(normal.frames.map((f) => f.t));
      // Zero weights read 0 everywhere. Nothing is shown until 5 s of voice have given your normal.
      const first = points.findIndex((p) => p.resonance !== null);
      expect(points[first].t).toBeGreaterThan(4.9);
      expect(points[first].t).toBeLessThan(5.3);
      expect(points[points.length - 1].resonance).toBe(50);
      expect(trial.sizes[0].learned).toBe(false);
      expect(trial.sizes[trial.sizes.length - 1].learned).toBe(true);
    });
  }

  it.skipIf(!existsSync(REAL))(`reads a smaller voice as brighter than your normal (skipped when ${REAL} is absent)`, async () => {
    const bytes = readFileSync(REAL);
    vi.stubGlobal('fetch', () => Promise.resolve(new Response(bytes)));
    const { send, mock } = await run('./sizeWorker.ts', 48000); // learns from a voice of 1090 Hz spacing
    const last = (spacing: number): number => {
      mock.mockClear();
      const samples = synthVoice({ f0: 200, formants: tube(spacing), seconds: 3, sampleRate: 48000, glideSemitones: 2 });
      send({ type: 'samples', samples });
      return mock.mock.calls.map(([m]) => m).filter((m) => m.type === 'size').at(-1).points.at(-1).resonance;
    };
    expect(last(1200)).toBeGreaterThan(BAND[1]);
    expect(last(1000)).toBeLessThan(BAND[0]);
  });

  it('learns your normal again when asked, and at a new start', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response(blank())));
    const { send, voice, mock } = await run('./sizeWorker.ts', 48000);
    const after = async (): Promise<boolean[]> => {
      mock.mockClear();
      const sizes = () => mock.mock.calls.map(([m]) => m).filter((m) => m.type === 'size');
      // 3 s of voice are not enough, 7 more are.
      send({ type: 'samples', samples: voice.slice(0, 3 * 48000) });
      const short = sizes().at(-1).learned;
      send({ type: 'samples', samples: voice.slice() });
      return [short, sizes().at(-1).learned];
    };
    send({ type: 'normal' });
    expect(mock.mock.calls.at(-1)![0]).toEqual({ type: 'size', points: [], learned: false });
    expect(await after()).toEqual([false, true]);
    send({ type: 'start', sampleRate: 48000, micSampleRate: 48000 });
    await new Promise((done) => setTimeout(done, 50));
    expect(await after()).toEqual([false, true]);
  });
});
