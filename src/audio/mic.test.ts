import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RESUME_WAIT_MS } from '../config';
import { Mic } from './mic';

class FakeTrack {
  muted = false;
  stop = vi.fn();
  onended: (() => void) | null = null;
  getSettings = () => ({ echoCancellation: false, sampleRate: 44100 });
}

class FakeContext {
  sampleRate = 44100;
  state = 'suspended';
  onstatechange: (() => void) | null = null;
  destination = {};
  audioWorklet = { addModule: vi.fn(async (_url: string) => {}) };
  resume = vi.fn(async () => { this.state = 'running'; });
  close = vi.fn(async () => { this.state = 'closed'; });
  createMediaStreamSource = () => ({ connect: vi.fn() });
  createGain = () => ({ gain: { value: 1 }, connect: vi.fn() });
  constructor() { contexts.push(this); }
  become(state: string) { this.state = state; this.onstatechange?.(); }
}

class FakeWorkletNode {
  port: { onmessage: ((e: { data: Float32Array }) => void) | null } = { onmessage: null };
  connect = vi.fn();
  constructor() { nodes.push(this); }
}

let contexts: FakeContext[];
let nodes: FakeWorkletNode[];
let tracks: FakeTrack[];
let getUserMedia: ReturnType<typeof vi.fn>;

const stream = () => ({ getTracks: () => tracks, getAudioTracks: () => tracks });
const handlers = () => ({ onSamples: vi.fn(), onStop: vi.fn() });

beforeEach(() => {
  contexts = [];
  nodes = [];
  tracks = [new FakeTrack()];
  getUserMedia = vi.fn(async () => stream());
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  vi.stubGlobal('AudioContext', FakeContext);
  vi.stubGlobal('AudioWorkletNode', FakeWorkletNode);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Safari during an interruption: resume() neither resolves nor rejects. */
class StuckContext extends FakeContext {
  resume = vi.fn(() => new Promise<void>(() => {}));
}

describe('Mic', () => {
  it('asks for raw audio', async () => {
    await new Mic(handlers()).start();
    expect(getUserMedia).toHaveBeenCalledWith({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
  });

  it('resumes the context inside the tap and reports the real rate and settings', async () => {
    const h = handlers();
    const started = new Mic(h).start();
    // Synchronous on purpose: iOS only allows this before the first await.
    expect(contexts[0].resume).toHaveBeenCalled();
    expect(await started).toEqual({
      sampleRate: 44100,
      settings: { echoCancellation: false, sampleRate: 44100 },
      now: expect.any(Function),
    });
    expect(contexts[0].audioWorklet.addModule).toHaveBeenCalledWith(`${import.meta.env.BASE_URL}capture-worklet.js`);
    const batch = new Float32Array(512);
    nodes[0].port.onmessage!({ data: batch });
    expect(h.onSamples).toHaveBeenCalledWith(batch);
  });

  it('releases the mic when stopped during the permission prompt', async () => {
    let grant!: (s: unknown) => void;
    getUserMedia.mockReturnValue(new Promise((resolve) => (grant = resolve)));
    const h = handlers();
    const mic = new Mic(h);
    const started = mic.start();
    mic.stop();
    grant(stream());
    expect(await started).toBeNull();
    expect(tracks[0].stop).toHaveBeenCalledTimes(1);
    expect(nodes).toHaveLength(0);
    expect(h.onSamples).not.toHaveBeenCalled();
    expect(h.onStop.mock.calls).toEqual([['user']]);
  });

  it('resolves null when the prompt is refused after stop', async () => {
    let refuse!: (e: unknown) => void;
    getUserMedia.mockReturnValue(new Promise((_, reject) => (refuse = reject)));
    const mic = new Mic(handlers());
    const started = mic.start();
    mic.stop();
    refuse(new DOMException('no', 'NotAllowedError'));
    expect(await started).toBeNull();
  });

  it('opens one stream when start is called twice', async () => {
    const mic = new Mic(handlers());
    const [a, b] = await Promise.all([mic.start(), mic.start()]);
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(a).toBe(b);
  });

  it.each([
    ['NotAllowedError', 'denied'],
    ['NotFoundError', 'no-mic'],
  ])('maps %s to %s and can be started again', async (name, kind) => {
    getUserMedia.mockRejectedValueOnce(new DOMException('x', name));
    const h = handlers();
    const mic = new Mic(h);
    await expect(mic.start()).rejects.toMatchObject({ kind });
    expect(contexts[0].close).toHaveBeenCalled();
    expect(h.onStop).not.toHaveBeenCalled();
    expect(await mic.start()).not.toBeNull();
  });

  it.each([
    ['mediaDevices', () => vi.stubGlobal('navigator', {})],
    ['AudioWorklet', () => vi.stubGlobal('AudioWorkletNode', undefined)],
  ])('maps missing %s to unsupported', async (_, remove) => {
    remove();
    await expect(new Mic(handlers()).start()).rejects.toMatchObject({ kind: 'unsupported' });
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it('reports an ended track as unplugged', async () => {
    const h = handlers();
    await new Mic(h).start();
    tracks[0].onended!();
    expect(h.onStop.mock.calls).toEqual([['unplugged']]);
    expect(tracks[0].stop).toHaveBeenCalled();
  });

  it.each(['interrupted', 'suspended'])('reports a context that becomes %s as interrupted', async (state) => {
    const h = handlers();
    await new Mic(h).start();
    contexts[0].become(state);
    expect(h.onStop.mock.calls).toEqual([['interrupted']]);
    expect(tracks[0].stop).toHaveBeenCalled();
  });

  it('calls onStop once per session and stops every track', async () => {
    tracks = [new FakeTrack(), new FakeTrack()];
    const h = handlers();
    const mic = new Mic(h);
    await mic.start();
    const late = nodes[0].port.onmessage!;
    mic.stop('hidden');
    mic.stop();
    tracks[0].onended!();
    contexts[0].become('suspended');
    late({ data: new Float32Array(512) });
    expect(h.onStop.mock.calls).toEqual([['hidden']]);
    expect(h.onSamples).not.toHaveBeenCalled();
    for (const track of tracks) expect(track.stop).toHaveBeenCalledTimes(1);
    expect(contexts[0].close).toHaveBeenCalledTimes(1);
  });

  it('releases the mic when stopped while the worklet loads', async () => {
    const h = handlers();
    const mic = new Mic(h);
    const started = mic.start();
    let loaded!: () => void;
    contexts[0].audioWorklet.addModule.mockReturnValue(new Promise<void>((resolve) => (loaded = resolve)));
    await vi.waitFor(() => expect(contexts[0].audioWorklet.addModule).toHaveBeenCalled());
    mic.stop();
    loaded();
    expect(await started).toBeNull();
    expect(tracks[0].stop).toHaveBeenCalled();
    expect(nodes).toHaveLength(0);
  });

  it('reports a context that never started running as interrupted', async () => {
    const h = handlers();
    const started = new Mic(h).start();
    contexts[0].state = 'suspended';
    expect(await started).toBeNull();
    expect(h.onStop.mock.calls).toEqual([['interrupted']]);
  });

  it('gives up on a resume that never settles, and ends as interrupted', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('AudioContext', StuckContext);
    const h = handlers();
    const started = new Mic(h).start();
    await vi.advanceTimersByTimeAsync(RESUME_WAIT_MS);
    expect(await started).toBeNull();
    expect(h.onStop.mock.calls).toEqual([['interrupted']]);
    expect(tracks[0].stop).toHaveBeenCalled();
  });

  it('does not count the time the permission prompt is open', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('AudioContext', StuckContext);
    let grant!: (s: unknown) => void;
    getUserMedia.mockReturnValue(new Promise((resolve) => (grant = resolve)));
    const h = handlers();
    const started = new Mic(h).start();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.onStop).not.toHaveBeenCalled();
    grant(stream());
    await vi.advanceTimersByTimeAsync(RESUME_WAIT_MS - 1);
    expect(h.onStop).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(await started).toBeNull();
    expect(h.onStop.mock.calls).toEqual([['interrupted']]);
  });

  it('leaves no timer behind when resume settles', async () => {
    vi.useFakeTimers();
    expect(await new Mic(handlers()).start()).not.toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('can say what the context and the track are doing now', async () => {
    const info = (await new Mic(handlers()).start())!;
    expect(info.now()).toEqual({ context: 'running', muted: false });
    tracks[0].muted = true;
    expect(info.now()).toEqual({ context: 'running', muted: true });
  });
});
