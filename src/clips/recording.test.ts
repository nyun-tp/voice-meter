import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { synthVoice, tube } from '../../test/synth';
import { readWav } from '../../test/wav';
import { Analyzer } from '../analysis/analyzer';
import { CLIP_MAX_SECONDS, CLIP_MIN_SECONDS } from '../config';
import { Meter } from '../meter';
import type { Frame, MeterReading } from '../types';
import { encodeWav, framesBy, Recording } from './recording';

const RATE = 48000;
const RATES = { sampleRate: RATE, micSampleRate: RATE };
const WAITING: MeterReading = { status: 'waiting', position: null, zone: null, markers: {} };
const voiced = (t: number, values: Partial<Frame> = {}): Frame => ({
  t, voiced: true, pitch: 200, resonance: 1100, intonation: 3, weight: -18, ...values,
});
const unvoiced = (t: number): Frame => ({ t, voiced: false, pitch: null, resonance: null, intonation: null, weight: null });
const live = (position: number): MeterReading => ({ status: 'live', position, zone: 'feminine', markers: {} });

function readBack(wav: ArrayBuffer): ReturnType<typeof readWav> {
  const path = join(mkdtempSync(join(tmpdir(), 'clip-')), 'a.wav');
  writeFileSync(path, Buffer.from(wav));
  return readWav(path);
}

describe('encodeWav', () => {
  it('writes a 16-bit mono PCM header at the given rate', () => {
    const wav = encodeWav([new Float32Array(3)], 44100);
    const view = new DataView(wav);
    const text = (at: number) => String.fromCharCode(...new Uint8Array(wav, at, 4));
    expect(wav.byteLength).toBe(44 + 6);
    expect([text(0), text(8), text(12), text(36)]).toEqual(['RIFF', 'WAVE', 'fmt ', 'data']);
    expect(view.getUint32(4, true)).toBe(wav.byteLength - 8);
    expect([view.getUint32(16, true), view.getUint16(20, true), view.getUint16(22, true)]).toEqual([16, 1, 1]);
    expect([view.getUint32(24, true), view.getUint32(28, true)]).toEqual([44100, 88200]);
    expect([view.getUint16(32, true), view.getUint16(34, true), view.getUint32(40, true)]).toEqual([2, 16, 6]);
  });

  it('clips past +-1 instead of wrapping', () => {
    const view = new DataView(encodeWav([Float32Array.of(2, -2, 1, -1)], RATE));
    expect([0, 1, 2, 3].map((i) => view.getInt16(44 + 2 * i, true))).toEqual([32767, -32767, 32767, -32767]);
  });

  it('reads back what was written, across parts', () => {
    const parts = [Float32Array.of(0, 0.5, -0.5), Float32Array.of(0.25)];
    const { samples, sampleRate } = readBack(encodeWav(parts, RATE));
    expect(sampleRate).toBe(RATE);
    expect(samples).toHaveLength(4);
    [0, 0.5, -0.5, 0.25].forEach((v, i) => expect(samples[i]).toBeCloseTo(v, 4));
  });
});

describe('Recording', () => {
  it('copies the samples it is given, so the originals can be transferred away', () => {
    const recording = new Recording(RATES, 0);
    const batch = new Float32Array(RATE).fill(0.5);
    recording.add(batch);
    batch.fill(0);
    expect(readBack(recording.finish()!.wav).samples[0]).toBeCloseTo(0.5, 4);
  });

  it('counts frame time from its first sample and drops frames from before it', () => {
    const recording = new Recording(RATES, 2 * RATE);
    recording.add(new Float32Array(2 * RATE));
    recording.push(voiced(1.975), WAITING);
    recording.push(voiced(2.025), live(70));
    const { details } = recording.finish()!;
    expect(details.frames).toHaveLength(1);
    expect(details.frames[0].t).toBeCloseTo(0.025, 9);
    expect(details.readings).toEqual([live(70)]);
    expect(details).toMatchObject({ seconds: 2, sampleRate: RATE, micSampleRate: RATE, note: '' });
    expect(details.about).toMatch(/before Record/);
    expect(details.config.CLIP_MAX_SECONDS).toBe(CLIP_MAX_SECONDS);
  });

  it('puts a tone in its frames within 50 ms of where it is in its sound', () => {
    const BATCH = 512;
    const tone = synthVoice({ f0: 200, formants: tube(1090), seconds: 1.5, sampleRate: RATE });
    const onset = Math.round(3.21 * RATE);
    const samples = new Float32Array(onset + tone.length);
    samples.set(tone, onset);

    const analyzer = new Analyzer(RATE);
    const meter = new Meter();
    let recording: Recording | undefined;
    let posted = 0;
    for (let at = 0; at < samples.length; at += BATCH) {
      // Record tapped between two batches, a while before the tone.
      if (!recording && posted >= 2 * RATE) recording = new Recording(RATES, posted);
      const batch = samples.subarray(at, at + BATCH);
      posted += batch.length;
      recording?.add(batch);
      for (const frame of analyzer.push(batch)) {
        meter.push(frame);
        recording?.push(frame, meter.read());
      }
    }
    const { details, wav } = recording!.finish()!;
    const inSound = readBack(wav).samples.findIndex((v) => Math.abs(v) > 0.01) / RATE;
    const inFrames = details.frames.find((f) => f.voiced)!.t;
    expect(inSound).toBeGreaterThan(1);
    expect(Math.abs(inFrames - inSound)).toBeLessThanOrEqual(0.05);
  });

  it('averages each measure over the voiced frames that have it, and zones the live readings', () => {
    const recording = new Recording(RATES, 0);
    recording.add(new Float32Array(RATE));
    recording.push(voiced(0.1, { pitch: 100, resonance: null, intonation: null, weight: -20 }), WAITING);
    recording.push(voiced(0.2, { pitch: 200, resonance: 1000, intonation: null, weight: -10 }), live(20));
    recording.push(unvoiced(0.3), { ...live(90), status: 'held' });
    recording.push(voiced(0.4, { pitch: 300, resonance: 1200, intonation: null, weight: null }), live(30));
    const { details } = recording.finish()!;
    expect(details.averages).toEqual({ pitch: 200, resonance: 1100, intonation: null, weight: -15 });
    expect(details.zone).toBe('masculine'); // 25; the held 90 does not count
  });

  it('saves the swing of its own pitches, not of the live reading that reaches back before Record', () => {
    const recording = new Recording(RATES, 2 * RATE);
    recording.add(new Float32Array(2 * RATE));
    for (let i = 0; i < 40; i++) recording.push(voiced(1 + i * 0.025, { pitch: i % 2 ? 100 : 300 }), WAITING);
    for (let i = 0; i < 40; i++) recording.push(voiced(2 + i * 0.025, { intonation: 19 }), WAITING);
    expect(recording.finish()!.details.averages.intonation).toBe(0);
  });

  it('saves no intonation from fewer voiced frames than a swing needs', () => {
    const recording = new Recording(RATES, 0);
    recording.add(new Float32Array(RATE));
    for (let i = 0; i < 39; i++) recording.push(voiced(i * 0.025, { intonation: 19 }), WAITING);
    expect(recording.finish()!.details.averages.intonation).toBeNull();
  });

  it('has no zone without a live reading', () => {
    const recording = new Recording(RATES, 0);
    recording.add(new Float32Array(RATE));
    recording.push(unvoiced(0.1), WAITING);
    expect(recording.finish()!.details).toMatchObject({
      zone: null,
      averages: { pitch: null, resonance: null, intonation: null, weight: null },
    });
  });

  it('is full at the time limit and keeps no more than that', () => {
    const recording = new Recording({ sampleRate: 100, micSampleRate: 100 }, 0);
    expect(recording.add(new Float32Array(100 * CLIP_MAX_SECONDS - 1))).toBe(false);
    expect(recording.add(new Float32Array(50))).toBe(true);
    expect(recording.seconds).toBe(CLIP_MAX_SECONDS);
    expect(recording.finish()!.wav.byteLength).toBe(44 + 200 * CLIP_MAX_SECONDS);
  });

  it('keeps nothing under the shortest length', () => {
    const short = new Recording(RATES, 0);
    short.add(new Float32Array(CLIP_MIN_SECONDS * RATE - 1));
    expect(short.finish()).toBeNull();
    const enough = new Recording(RATES, 0);
    enough.add(new Float32Array(CLIP_MIN_SECONDS * RATE));
    expect(enough.finish()).not.toBeNull();
  });
});

describe('framesBy', () => {
  const frames = [0.025, 0.05, 0.075].map((t) => voiced(t));

  it('counts the frames due at a playback time', () => {
    expect([0, 0.025, 0.06, 9].map((t) => framesBy(frames, t))).toEqual([0, 1, 2, 3]);
    expect(framesBy([], 1)).toBe(0);
  });

  it('goes on from where it was', () => {
    expect(framesBy(frames, 0.06, 1)).toBe(2);
    expect(framesBy(frames, Infinity, 2)).toBe(3);
  });
});
