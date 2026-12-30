/// <reference types="node" />
import { existsSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { synthVoice, tube } from '../../test/synth';
import type { FromWorker, ToWorker } from '../types';
import { LiveLine, parseWeights, position, Resampler, SizeNet, TYPICAL_LARGE, TYPICAL_SMALL } from './sizeNet';

afterEach(() => vi.unstubAllGlobals());

const HEADER = {
  shape: { bins: 112, channels: 2, stem: [32, 48, 64], d: 320, dil: [1, 2, 4, 8, 1, 2], outputs: 3 },
  input: { sampleRate: 16000, hop: 160, window: 512, bins: 112, lowHz: 150, highHz: 5600, floor: 1e-6, shapeGain: 0.4, levelGain: 0.3, peakFall: 0.01 },
  outputs: [{ range: [-0.6, 0.6] }, { range: [-12, 12] }, { range: [-11, -2] }],
  calibration: { gain: 0.95 },
};
const DATA_BYTES = 2510540;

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
    expect(steps[0]).toEqual({ value: 0, logInfo: 0, logVar: 0 });
  });

  const real = 'public/trial/resonance-p1-a.bin';
  it.skipIf(!existsSync(real))(`reads the real file (skipped when ${real} is absent)`, () => {
    const bytes = readFileSync(real);
    const net = new SizeNet(parseWeights(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) as ArrayBuffer));
    const steps = net.push(synthVoice({ f0: 150, formants: tube(1100), seconds: 1, sampleRate: 16000 }));
    expect(steps.every((s) => Object.values(s).every(Number.isFinite))).toBe(true);
    expect(steps[49].value).not.toBe(0);
  });
});

describe('live line', () => {
  const line = () => new LiveLine(2, [[-0.6, 0.6], [-12, 12]]);
  const feed = (to: LiveLine, count: number, value: number, logInfo = 0, from = 0): number => {
    for (let i = 0; i < count; i++) to.push(from + i * 0.02, { value, logInfo, logVar: -5 });
    return from + count * 0.02;
  };

  it('is shown from 20 counting steps on, in ln x 100 times the gain', () => {
    const live = line();
    const t = feed(live, 19, 0.1);
    expect(live.value()).toBeNull();
    feed(live, 1, 0.1, 0, t);
    expect(live.value()).toBeCloseTo(20);
  });

  it('weights each step by its certainty', () => {
    const live = line();
    const t = feed(live, 10, 0);
    feed(live, 10, 0.4, Math.log(3), t);
    expect(live.value()).toBeCloseTo(60);
  });

  it('keeps the latest 75 steps', () => {
    const live = line();
    const t = feed(live, 40, 0.5);
    feed(live, 75, 0.1, 0, t);
    expect(live.value()).toBeCloseTo(20);
  });

  it('forgets after a silence over 5 s, but not a shorter one', () => {
    const live = line();
    const t = feed(live, 20, 0.1);
    feed(live, 1, 0.1, 0, t + 4.9);
    expect(live.value()).toBeCloseTo(20);
    feed(live, 19, 0.3, 0, t + 10);
    expect(live.value()).toBeNull();
    feed(live, 1, 0.3, 0, t + 11);
    expect(live.value()).toBeCloseTo(60);
  });

  it('clips value and certainty to their ranges', () => {
    const live = line();
    const t = feed(live, 10, 9, 0);
    expect(live.value()).toBeNull();
    feed(live, 10, -0.6, 0, t);
    expect(live.value()).toBeCloseTo(0);
    const sure = line();
    const u = feed(sure, 10, 0, 12);
    feed(sure, 10, 0.2, 99, u);
    expect(sure.value()).toBeCloseTo(20);
  });
});

describe('position, 0 small to 100 large', () => {
  it('puts the typical voices at 75 and 25', () => {
    expect(position(TYPICAL_LARGE)).toBeCloseTo(75);
    expect(position(TYPICAL_SMALL)).toBeCloseTo(25);
    expect(position((TYPICAL_LARGE + TYPICAL_SMALL) / 2)).toBeCloseTo(50);
  });

  it('clips at the ends', () => {
    expect(position(-100)).toBe(100);
    expect(position(100)).toBe(0);
  });
});

describe('trial worker', () => {
  async function run(path: string, sampleRate: number, gate?: number) {
    const scope = { postMessage: vi.fn<(m: any) => void>(), onmessage: null as null | ((e: { data: any }) => void) };
    vi.stubGlobal('self', scope);
    vi.resetModules();
    await import(/* @vite-ignore */ path);
    const voice = synthVoice({ f0: 200, formants: tube(1090), seconds: 2, sampleRate, glideSemitones: 2 });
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
      // Zero weights read 0 everywhere, shown once 20 steps of voice have counted.
      expect(points[5].resonance).toBeNull();
      expect(points[points.length - 1].resonance).toBeCloseTo(position(0));
    });
  }
});
