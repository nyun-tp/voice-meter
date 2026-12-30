import { afterEach, describe, expect, it, vi } from 'vitest';
import { synthVoice, tube } from '../../test/synth';
import type { FromWorker, ToWorker } from '../types';

afterEach(() => vi.unstubAllGlobals());

describe('analysis worker', () => {
  it('passes the rate the mic hears on to the analyzer', async () => {
    const scope = { postMessage: vi.fn<(m: FromWorker) => void>(), onmessage: null as null | ((e: { data: ToWorker }) => void) };
    vi.stubGlobal('self', scope);
    vi.resetModules();
    await import('./worker');
    scope.onmessage!({ data: { type: 'start', sampleRate: 48000, micSampleRate: 8000 } });
    const samples = synthVoice({ f0: 200, formants: tube(1090), seconds: 1, sampleRate: 48000 });
    scope.onmessage!({ data: { type: 'samples', samples } });
    const frames = scope.postMessage.mock.calls[0][0].frames;
    expect(frames.some((f) => f.pitch !== null)).toBe(true);
    expect(frames.every((f) => f.resonance === null)).toBe(true);
  });

  it('ignores samples before start, posts only frames, and starts afresh on a second start', async () => {
    const scope = { postMessage: vi.fn<(m: FromWorker) => void>(), onmessage: null as null | ((e: { data: ToWorker }) => void) };
    vi.stubGlobal('self', scope);
    vi.resetModules();
    await import('./worker');
    const send = (data: ToWorker) => scope.onmessage!({ data });
    const samples = (length: number): ToWorker => ({ type: 'samples', samples: new Float32Array(length) });
    const times = () => scope.postMessage.mock.calls.map(([m]) => m.frames.map((f) => f.t));

    send(samples(48000));
    send({ type: 'start', sampleRate: 48000, micSampleRate: 48000 });
    send(samples(512)); // too little for a frame
    expect(scope.postMessage).not.toHaveBeenCalled();
    send(samples(4800));
    send({ type: 'start', sampleRate: 16000, micSampleRate: 16000 });
    send(samples(1600));
    expect(scope.postMessage.mock.calls[0][0].type).toBe('frames');
    expect(times()).toHaveLength(2);
    expect(times()[1][0]).toBe(0.025);
  });

  it('takes a mic level line, and sends the level and the automatic line with the frames', async () => {
    const scope = { postMessage: vi.fn<(m: FromWorker) => void>(), onmessage: null as null | ((e: { data: ToWorker }) => void) };
    vi.stubGlobal('self', scope);
    vi.resetModules();
    await import('./worker');
    const send = (data: ToWorker) => scope.onmessage!({ data });
    const samples = () => send({ type: 'samples', samples: synthVoice({ f0: 200, formants: tube(1090), seconds: 1, sampleRate: 48000 }) });
    send({ type: 'start', sampleRate: 48000, micSampleRate: 48000 });
    send({ type: 'gate', db: 0 });
    samples();
    send({ type: 'gate', db: null });
    samples();
    const [under, auto] = scope.postMessage.mock.calls.map(([m]) => m);
    expect(under.frames.some((f) => f.voiced)).toBe(false);
    expect(auto.frames.some((f) => f.voiced)).toBe(true);
    expect(under.level).toBeGreaterThan(-30);
    expect(under.level).toBeLessThan(0);
    expect(under.auto).toBeGreaterThanOrEqual(-70);
    expect(under.auto).toBeLessThanOrEqual(-40);
  });
});
