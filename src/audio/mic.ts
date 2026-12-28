import { RESUME_WAIT_MS } from '../config';
import type { MicError, StopReason } from '../types';

export interface MicHandlers {
  onSamples(samples: Float32Array): void;
  onStop(reason: StopReason): void;
}
export interface MicInfo {
  sampleRate: number;
  settings: MediaTrackSettings;
  now(): { context: string; muted: boolean };
}

export class MicFailure extends Error {
  readonly kind: MicError;
  constructor(kind: MicError, cause?: unknown) {
    super(kind, { cause });
    this.kind = kind;
  }
}

/** Waits for `work`, but no longer than `ms`. */
async function atMost(ms: number, work: Promise<unknown>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([work, new Promise((done) => (timer = setTimeout(done, ms)))]);
  clearTimeout(timer);
}

const RAW_AUDIO = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };

/** One start-to-stop run; `Mic.session` pointing elsewhere means this one is over. */
interface Session {
  ctx: AudioContext;
  stream?: MediaStream;
  opened?: Promise<MicInfo | null>;
}

function release({ ctx, stream }: Session): void {
  stream?.getTracks().forEach((track) => track.stop());
  ctx.close().catch(() => {});
}

function toFailure(error: unknown): MicFailure {
  const name = error instanceof Error ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return new MicFailure('denied', error);
  if (name === 'NotFoundError' || name === 'NotReadableError') return new MicFailure('no-mic', error);
  return new MicFailure('unsupported', error);
}

export class Mic {
  private readonly handlers: MicHandlers;
  private session: Session | null = null;

  constructor(handlers: MicHandlers) {
    this.handlers = handlers;
  }

  /** Resolves null when stopped before it finished opening. */
  start(): Promise<MicInfo | null> {
    if (this.session?.opened) return this.session.opened;
    if (!navigator.mediaDevices?.getUserMedia || !globalThis.AudioContext || !globalThis.AudioWorkletNode) {
      return Promise.reject(new MicFailure('unsupported'));
    }
    const session: Session = { ctx: new AudioContext() };
    this.session = session;
    return (session.opened = this.open(session));
  }

  stop(reason: StopReason = 'user'): void {
    const session = this.session;
    if (!session) return;
    this.session = null;
    release(session);
    this.handlers.onStop(reason);
  }

  private async open(session: Session): Promise<MicInfo | null> {
    const { ctx } = session;
    const over = () => this.session !== session;
    const end = (reason: StopReason) => {
      if (!over()) this.stop(reason);
    };
    try {
      // Before the first await: iOS only resumes audio inside the tap.
      const resumed = ctx.resume().catch(() => {});
      const stream = await navigator.mediaDevices.getUserMedia({ audio: RAW_AUDIO });
      session.stream = stream;
      if (over()) {
        stream.getTracks().forEach((track) => track.stop());
        return null;
      }
      const track = stream.getAudioTracks()[0];
      track.onended = () => end('unplugged');
      await ctx.audioWorklet.addModule(`${import.meta.env.BASE_URL}capture-worklet.js`);
      // While audio is interrupted resume() may never settle; checkState below then ends the session.
      await atMost(RESUME_WAIT_MS, resumed);
      if (over()) return null;

      const capture = new AudioWorkletNode(ctx, 'capture');
      capture.port.onmessage = (event: MessageEvent<Float32Array>) => {
        if (!over()) this.handlers.onSamples(event.data);
      };
      // The silent gain keeps the graph running without playing the mic back.
      const mute = ctx.createGain();
      mute.gain.value = 0;
      ctx.createMediaStreamSource(stream).connect(capture);
      capture.connect(mute);
      mute.connect(ctx.destination);

      const checkState = () => {
        // 'interrupted' is Safari's own state, missing from the DOM types.
        if (['interrupted', 'suspended'].includes(ctx.state)) end('interrupted');
      };
      ctx.onstatechange = checkState;
      checkState();
      if (over()) return null;
      const now = () => ({ context: ctx.state, muted: track.muted });
      return { sampleRate: ctx.sampleRate, settings: track.getSettings(), now };
    } catch (error) {
      if (over()) return null;
      this.session = null;
      release(session);
      throw toFailure(error);
    }
  }
}
