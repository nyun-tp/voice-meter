import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FromWorker, ToWorker } from '../types';

afterEach(() => vi.unstubAllGlobals());

describe('analysis worker', () => {
  it('ignores samples before start, posts only frames, and starts afresh on a second start', async () => {
    const scope = { postMessage: vi.fn<(m: FromWorker) => void>(), onmessage: null as null | ((e: { data: ToWorker }) => void) };
    vi.stubGlobal('self', scope);
    await import('./worker');
    const send = (data: ToWorker) => scope.onmessage!({ data });
    const samples = (length: number): ToWorker => ({ type: 'samples', samples: new Float32Array(length) });
    const times = () => scope.postMessage.mock.calls.map(([m]) => m.frames.map((f) => f.t));

    send(samples(48000));
    send({ type: 'start', sampleRate: 48000 });
    send(samples(512)); // too little for a frame
    expect(scope.postMessage).not.toHaveBeenCalled();
    send(samples(4800));
    send({ type: 'start', sampleRate: 16000 });
    send(samples(1600));
    expect(scope.postMessage.mock.calls[0][0].type).toBe('frames');
    expect(times()).toHaveLength(2);
    expect(times()[1][0]).toBe(0.025);
  });
});
