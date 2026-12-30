import { describe, expect, it } from 'vitest';
import { roomNoise, synthVoice, tube } from '../../test/synth';
import type { Frame } from '../types';
import { Analyzer } from './analyzer';
import { loudEnough } from './pitch';

const RATE = 48000;
const rmsDb = (x: Float32Array): number => 10 * Math.log10(x.reduce((sum, v) => sum + v * v, 0) / x.length);
/** A voice at `db` dBFS. */
const voice = (seconds: number, db: number, more = {}): Float32Array => {
  const out = synthVoice({ f0: 200, formants: tube(1090), seconds, sampleRate: RATE, ...more });
  const gain = 10 ** ((db - rmsDb(out)) / 20);
  return out.map((v) => v * gain);
};
const run = (analyzer: Analyzer, ...parts: Float32Array[]): Frame[] => parts.flatMap((part) => analyzer.push(part));
const gated = (gate: number | null): Analyzer => Object.assign(new Analyzer(RATE), { gate });
const voiced = (frames: Frame[]): number => frames.filter((f) => f.voiced).length / frames.length;

describe('mic level line', () => {
  it('changes nothing when automatic', () => {
    const sound = [voice(2, -20), new Float32Array(RATE), voice(2, -45)];
    expect(run(gated(null), ...sound)).toStrictEqual(run(new Analyzer(RATE), ...sound));
  });

  it('reads a voice over the line and not one under it', () => {
    expect(voiced(run(gated(-26), voice(2, -20)))).toBeGreaterThan(0.95);
    expect(voiced(run(gated(-14), voice(2, -20)))).toBe(0);
  });

  it('counts a window at the line, and takes a new line at once', () => {
    const tone = Float32Array.from({ length: RATE }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 200 * i) / RATE));
    const analyzer = gated(null);
    run(analyzer, tone);
    expect(loudEnough(-30, -30, -60)).toBe(true);
    expect(loudEnough(-30, null, -30)).toBe(false); // automatic wants more than its line
    analyzer.gate = analyzer.level - 0.001;
    expect(voiced(run(analyzer, tone).slice(2))).toBe(1);
    analyzer.gate = analyzer.level + 0.1;
    expect(voiced(run(analyzer, tone).slice(2))).toBe(0);
  });

  it('keeps reading a held quiet voice with a low line, which automatic drops', () => {
    const quiet = voice(6, -45);
    expect(voiced(run(gated(null), quiet).slice(-40))).toBe(0);
    expect(voiced(run(gated(-60), quiet).slice(-40))).toBe(1);
  });

  it('does not learn the room from talking under the line', () => {
    const analyzer = gated(-21.5);
    run(analyzer, roomNoise({ peaks: [600, 1700, 2800, 4000], seconds: 1, sampleRate: RATE, rms: 0.001 }), voice(2, -20));
    expect(voiced(run(analyzer, voice(6, -23)).slice(2))).toBe(0); // the first windows still hold the louder voice
    const after = run(analyzer, voice(2, -20));
    expect(after.at(-1)!.resonance).not.toBeNull();
  });

  it('still learns the room from sound under the line that has no pitch', () => {
    const sound = roomNoise({ peaks: [600, 1700, 2800, 4000], seconds: 9, sampleRate: RATE, rms: 0.003 });
    voice(8, -38, { tiltDbPerOctave: -18 }).forEach((v, i) => (sound[RATE + i] += v));
    const frames = run(gated(-45), sound);
    expect(voiced(frames.slice(60))).toBeGreaterThan(0.9);
    expect(frames.slice(60).every((f) => f.resonance === null)).toBe(true);
  });

  it('says the level it judged and the automatic line', () => {
    const analyzer = new Analyzer(RATE);
    run(analyzer, new Float32Array(RATE / 10));
    expect(analyzer.level).toBe(-80); // digital silence sits at the bottom
    expect(analyzer.auto).toBe(-50);
    run(analyzer, Float32Array.from({ length: RATE / 10 }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 200 * i) / RATE)));
    expect(analyzer.level).toBeCloseTo(10 * Math.log10(0.125), 1);
  });
});
