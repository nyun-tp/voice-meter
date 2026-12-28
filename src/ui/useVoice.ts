// One listening session: the mic, its worker and what they have said so far.
import { useEffect, useRef, useState } from 'react';
import { Mic, MicFailure } from '../audio/mic';
import { CHART_SECONDS, RESONANCE_MIN_SAMPLE_RATE } from '../config';
import { Meter } from '../meter';
import type { Frame, FromWorker, MeterReading, MicError, StopReason, ToWorker } from '../types';
import { DEBUG, Probe } from './debug';

export type AppState =
  | { kind: 'idle' }
  | { kind: 'starting' }
  | { kind: 'listening' }
  | { kind: 'stopped'; reason: StopReason }
  | { kind: 'error'; error: MicError };

interface Session {
  mic: Mic;
  worker?: Worker;
  lock?: WakeLockSentinel; // keeps the screen awake
}

export function useVoice() {
  const [state, setState] = useState<AppState>({ kind: 'idle' });
  const [lowQuality, setLowQuality] = useState(false); // the mic's rate cannot carry resonance
  const [meter] = useState(() => new Meter());
  const [probe] = useState(() => (DEBUG ? new Probe() : null));
  const frames = useRef<Frame[]>([]); // last CHART_SECONDS
  const reading = useRef<MeterReading>(meter.read());
  const session = useRef<Session | null>(null);

  /** Ends `run` if it is still the current one, leaving the mic off and the worker gone. */
  const end = (run: Session, next: AppState): void => {
    if (session.current !== run) return;
    session.current = null;
    run.worker?.terminate();
    run.mic.stop();
    run.lock?.release();
    if (next.kind === 'stopped') probe?.stopped(next.reason);
    setState(next);
  };

  const start = (): void => {
    if (session.current) return;
    const mic: Mic = new Mic({
      onSamples: (samples) => {
        probe?.heard(samples); // before the buffer is transferred away
        run.worker?.postMessage({ type: 'samples', samples } satisfies ToWorker, [samples.buffer]);
      },
      onStop: (reason) => end(run, { kind: 'stopped', reason }),
    });
    const run: Session = { mic };
    const fail = (error: unknown): void => {
      if (session.current === run) probe?.failed(error);
      end(run, { kind: 'error', error: error instanceof MicFailure ? error.kind : 'unsupported' });
    };
    session.current = run;
    frames.current = [];
    meter.reset();
    reading.current = meter.read();
    probe?.started();

    let opening: ReturnType<Mic['start']>;
    let worker: Worker;
    try {
      // First, while still inside the tap: iOS only starts audio there.
      opening = mic.start();
      worker = new Worker(new URL('../analysis/worker.ts', import.meta.url), { type: 'module' });
    } catch (error) {
      fail(error);
      return;
    }
    run.worker = worker;
    // A locked phone ends the session. Refusal or lack of support only means the screen may sleep.
    navigator.wakeLock?.request('screen').then(
      (lock) => {
        if (session.current !== run) return void lock.release();
        run.lock = lock;
        probe?.locked(lock);
      },
      () => {},
    );
    // A worker that cannot load reports no message.
    worker.onerror = (event) => fail(event.message || 'the worker failed to load');
    worker.onmessageerror = () => fail('the worker sent something unreadable');
    worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
      if (session.current !== run) return;
      for (const frame of data.frames) {
        frames.current.push(frame);
        meter.push(frame);
      }
      const from = frames.current[frames.current.length - 1].t - CHART_SECONDS;
      while (frames.current[0].t < from) frames.current.shift();
      reading.current = meter.read();
    };
    setState({ kind: 'starting' });
    opening.then((info) => {
      if (!info || session.current !== run) return;
      const { sampleRate, settings } = info;
      // A headset can deliver far less than the context's rate.
      const micSampleRate = settings.sampleRate ? Math.min(sampleRate, settings.sampleRate) : sampleRate;
      worker.postMessage({ type: 'start', sampleRate, micSampleRate } satisfies ToWorker);
      setLowQuality(micSampleRate < RESONANCE_MIN_SAMPLE_RATE);
      probe?.opened(info);
      setState({ kind: 'listening' });
    }, fail);
  };

  const stop = (reason: StopReason = 'user'): void => session.current?.mic.stop(reason);

  useEffect(() => {
    const hide = () => stop('hidden');
    const change = () => {
      if (document.visibilityState === 'hidden') hide();
    };
    document.addEventListener('visibilitychange', change);
    window.addEventListener('pagehide', hide);
    return () => {
      document.removeEventListener('visibilitychange', change);
      window.removeEventListener('pagehide', hide);
      stop();
    };
    // Both only read refs and state setters, so the first render's copies stay good.
  }, []);

  return { state, lowQuality, start, stop, frames, reading, probe };
}
