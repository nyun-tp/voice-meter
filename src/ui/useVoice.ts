// One listening session: the mic, its worker and what they have said so far.
import { useEffect, useRef, useState } from 'react';
import { Mic, MicFailure } from '../audio/mic';
import { Recording, type Clip, type Rates } from '../clips/recording';
import { CHART_SECONDS, RESONANCE_MIN_SAMPLE_RATE } from '../config';
import { Meter } from '../meter';
import { heard, SIZE_TRIAL } from '../trial/session';
import type { FromTrial, ToTrial } from '../trial/sizeWorker';
import type { Frame, FromWorker, MeterReading, MicError, StopReason, ToWorker } from '../types';
import { DEBUG, Probe } from './debug';
import { loadGate, saveGate } from './gate';
import type { Heard } from './MicLevel';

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
  rates?: Rates; // once the worker has been told to start
  sent: number; // samples it has been sent since, which is what its frame times count
  recording?: Recording;
}

/** `onRecorded` gets every finished recording: `build` gives its clip, or null when too short to keep. */
export function useVoice(onRecorded: (build: () => Clip | null) => void) {
  const [state, setState] = useState<AppState>({ kind: 'idle' });
  const [lowQuality, setLowQuality] = useState(false); // the mic's rate cannot carry resonance
  const [meter] = useState(() => new Meter());
  const [probe] = useState(() => (DEBUG ? new Probe() : null));
  const frames = useRef<Frame[]>([]); // last CHART_SECONDS
  const reading = useRef<MeterReading>(meter.read());
  const session = useRef<Session | null>(null);
  const [gate, setGate] = useState(loadGate); // the mic level line; null is automatic
  const gateNow = useRef(gate);
  const level = useRef<Heard | null>(null); // the newest, for the level bar
  const [recording, setRecording] = useState(false);

  const finishRecording = (run = session.current): void => {
    const done = run?.recording;
    if (!done) return;
    run.recording = undefined;
    setRecording(false);
    onRecorded(() => done.finish());
  };

  const record = (): void => {
    const run = session.current;
    if (!run?.rates || run.recording) return;
    run.recording = new Recording(run.rates, run.sent);
    setRecording(true);
  };

  /** Ends `run` if it is still the current one, leaving the mic off and the worker gone. */
  const end = (run: Session, next: AppState): void => {
    if (session.current !== run) return;
    session.current = null;
    heard.next(); // the ?size trial's sentences for the next time are on screen before it starts
    // The mic goes off first, so that nothing after it can leave it on.
    run.worker?.terminate();
    run.mic.stop();
    run.lock?.release();
    finishRecording(run); // what there is of it is kept
    if (next.kind === 'stopped') probe?.stopped(next.reason);
    setState(next);
  };

  const start = (): void => {
    if (session.current) return;
    const mic: Mic = new Mic({
      onSamples: (samples) => {
        probe?.heard(samples); // before the buffer is transferred away
        if (run.rates) {
          run.sent += samples.length;
          if (run.recording?.add(samples)) finishRecording(run); // this copies; the buffer is about to go
        }
        run.worker?.postMessage({ type: 'samples', samples } satisfies ToWorker, [samples.buffer]);
      },
      onStop: (reason) => end(run, { kind: 'stopped', reason }),
    });
    const run: Session = { mic, sent: 0 };
    const fail = (error: unknown): void => {
      if (session.current === run) probe?.failed(error);
      end(run, { kind: 'error', error: error instanceof MicFailure ? error.kind : 'unsupported' });
    };
    session.current = run;
    frames.current = [];
    meter.reset();
    heard.reset();
    level.current = null;
    reading.current = meter.read();
    probe?.started();

    let opening: ReturnType<Mic['start']>;
    let worker: Worker;
    try {
      // First, while still inside the tap: iOS only starts audio there.
      opening = mic.start();
      // At ?size a trial worker gives the same frames and a second reading of size.
      worker = SIZE_TRIAL
        ? new Worker(new URL('../trial/sizeWorker.ts', import.meta.url), { type: 'module' })
        : new Worker(new URL('../analysis/worker.ts', import.meta.url), { type: 'module' });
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
    worker.onmessage = ({ data }: MessageEvent<FromWorker | FromTrial>) => {
      if (session.current !== run) return;
      if (data.type === 'size') return heard.take(data);
      level.current = { level: data.level, auto: data.auto };
      for (const frame of data.frames) {
        frames.current.push(frame);
        meter.push(frame);
      }
      const from = frames.current[frames.current.length - 1].t - CHART_SECONDS;
      while (frames.current[0].t < from) frames.current.shift();
      reading.current = meter.read();
      for (const frame of data.frames) run.recording?.push(frame, reading.current);
    };
    setState({ kind: 'starting' });
    opening.then((info) => {
      if (!info || session.current !== run) return;
      const { sampleRate, settings } = info;
      // A headset can deliver far less than the context's rate.
      const micSampleRate = settings.sampleRate ? Math.min(sampleRate, settings.sampleRate) : sampleRate;
      worker.postMessage({ type: 'start', sampleRate, micSampleRate } satisfies ToWorker);
      worker.postMessage({ type: 'gate', db: gateNow.current } satisfies ToWorker);
      run.rates = { sampleRate, micSampleRate };
      setLowQuality(micSampleRate < RESONANCE_MIN_SAMPLE_RATE);
      probe?.opened(info);
      setState({ kind: 'listening' });
    }, fail);
  };

  const stop = (reason: StopReason = 'user'): void => session.current?.mic.stop(reason);

  /** Sets the mic level line, at once if listening. */
  const moveGate = (db: number | null): void => {
    gateNow.current = db;
    setGate(db);
    saveGate(db);
    session.current?.worker?.postMessage({ type: 'gate', db } satisfies ToWorker);
  };

  // A reload or a closed tab would lose an unfinished recording, so the browser is asked to check first.
  useEffect(() => {
    if (!recording) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [recording]);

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

  return {
    state,
    lowQuality,
    start,
    stop,
    frames,
    reading,
    probe,
    gate,
    moveGate,
    // Only the ?size trial's worker listens for this.
    normalAgain: () => session.current?.worker?.postMessage({ type: 'normal' } satisfies ToTrial),
    level,
    recording,
    recordedSeconds: () => session.current?.recording?.seconds ?? 0,
    record,
    finishRecording: () => finishRecording(),
  };
}
