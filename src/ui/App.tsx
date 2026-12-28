import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { CHART_SECONDS, FONT_WAIT_MS, PRESS_DEBOUNCE_MS, TEXT_REFRESH_MS } from '../config';
import { score, subRange, zoneOf } from '../scoring';
import type { Frame, Measure, MeterReading, MicError, StopReason, Zone } from '../types';
import type { Probe } from './debug';
import { drawChart, drawMeter, ENDS, FONT_FAMILY, METER_HEIGHT } from './draw';
import { liveValue, runs } from './markers';
import { useVoice, type AppState } from './useVoice';

type View = 'even' | 'focus';
const VIEW_KEY = 'voice-meter:view';
const VIEWS: [View, string][] = [['even', 'Even'], ['focus', 'Pitch focus']];

const IDLE = 'Your voice stays on this device';
const KEEP_TALKING = 'Keep talking';
const LOW_QUALITY = "This microphone's sound quality is too low to read resonance. Try another one.";
const ERRORS: Record<MicError, string> = {
  denied: 'Microphone is blocked. Allow it for this page in your browser settings, then reload and tap Start.',
  'no-mic': 'No microphone available. Connect one or close other apps using it, then tap Start.',
  unsupported: "Couldn't start listening. Reload the page, or try the latest Safari or Chrome.",
};
const STOPPED: Record<Exclude<StopReason, 'user'>, string> = {
  hidden: 'Stopped because you left the page.',
  interrupted: 'Stopped because something else used the audio.',
  unplugged: 'Stopped because the microphone disconnected.',
};
const ZONE_WORDS: Record<Zone, string> = { masculine: 'Masculine', androgynous: 'Androgynous', feminine: 'Feminine' };
const NAMES: Record<Measure, string> = {
  pitch: 'Pitch',
  resonance: 'Resonance',
  intonation: 'Intonation',
  weight: 'Vocal weight',
};

/** A value with its unit, and where it sits in the chart's own end words. */
function describe(measure: Measure, value: number, small: boolean): [string, string] {
  if (measure === 'pitch') {
    const hz = Math.round(value);
    return [`${hz} Hz`, `${subRange(hz)} range`];
  }
  const zone = zoneOf(score(measure, value));
  const word = zone === 'androgynous' ? 'medium' : ENDS[measure][zone === 'feminine' ? 0 : 1].toLowerCase();
  const n = Math.round(value);
  if (measure === 'resonance') return [`${n} Hz${small ? '' : ' spacing'}`, word];
  if (measure === 'intonation') return [`${n} semitone${n === 1 ? '' : 's'}`, word];
  return [`${n} dB`, word];
}

function savedView(): View {
  try {
    return localStorage.getItem(VIEW_KEY) === 'focus' ? 'focus' : 'even';
  } catch {
    return 'even';
  }
}

function saveView(view: View): void {
  try {
    localStorage.setItem(VIEW_KEY, view);
  } catch {
    // Storage is off; the choice lasts until the page closes.
  }
}

/** True once the canvas font has loaded, failed or taken too long. */
function useCanvasFont(): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const done = () => setReady(true);
    const timer = setTimeout(done, FONT_WAIT_MS);
    document.fonts.load(`700 11px ${FONT_FAMILY}`).then(done, done);
    return () => clearTimeout(timer);
  }, []);
  return ready;
}

type Draw = (ctx: CanvasRenderingContext2D, width: number, height: number) => void;

/** A canvas filling its box, sharp on any screen; it redraws every frame only while `live`. */
function Canvas(props: { draw: Draw; live: boolean; state: AppState['kind']; ready: boolean; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const draw = useRef(props.draw);
  draw.current = props.draw;
  const { live, state, ready } = props;

  useEffect(() => {
    if (!ready) return;
    const canvas = ref.current!;
    const ctx = canvas.getContext('2d')!;
    const still = matchMedia('(prefers-reduced-motion: reduce)');
    let width = 0;
    let height = 0;
    let painted = 0;
    let request = 0;
    const paint = (): void => {
      if (!width || !height) return;
      const ratio = devicePixelRatio;
      const w = Math.round(width * ratio);
      const h = Math.round(height * ratio);
      if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h });
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      draw.current(ctx, width, height);
    };
    const observer = new ResizeObserver(([entry]) => {
      ({ width, height } = entry.contentRect);
      paint();
    });
    observer.observe(canvas);
    const loop = (ms: number): void => {
      request = requestAnimationFrame(loop);
      if (still.matches && ms - painted < TEXT_REFRESH_MS) return;
      painted = ms;
      paint();
    };
    if (live) request = requestAnimationFrame(loop);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(request);
    };
  }, [live, state, ready]);

  return <canvas ref={ref} role="img" aria-label={props.label} />;
}

interface Drawing {
  frames: Frame[];
  live: boolean;
  state: AppState['kind'];
  ready: boolean;
}

function Chart({ measure, small = false, frames, ...canvas }: Drawing & { measure: Measure; small?: boolean }) {
  const id = useId();
  const now = frames[frames.length - 1]?.t ?? 0;
  // The same value the chart's heart shows.
  const current = liveValue(runs(frames, measure, now - CHART_SECONDS, now), now);
  const [value, word] = current ? describe(measure, current.value, small) : [frames.length ? 'no reading' : '', ''];
  const text = word ? `${value}, ${word}` : value;
  const name = small && measure === 'weight' ? 'Weight' : NAMES[measure];
  return (
    <section className={`panel chart ${measure}${small ? ' small' : ''}`} aria-labelledby={id}>
      <div className="title">
        <h2 id={id}>
          {name}
          {measure === 'weight' && <> <span className="tag">estimate</span></>}
        </h2>
        {!small && <p>{text}</p>}
      </div>
      {small && (
        // Two lines, held open when empty so nothing jumps.
        <p className="value">
          <span>{value || '\u00a0'}</span>
          <span>{word || '\u00a0'}</span>
        </p>
      )}
      <div className="plot">
        <Canvas
          {...canvas}
          label={`${name} chart: ${text || 'no reading yet'}`}
          draw={(ctx, w, h) => drawChart(ctx, w, h, measure, frames, frames[frames.length - 1]?.t ?? 0, small)}
        />
      </div>
    </section>
  );
}

/** Refreshes whatever reads from refs a few times a second while `on`. */
function useTicking(on: boolean): void {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => setTick((n) => n + 1), TEXT_REFRESH_MS);
    return () => clearInterval(timer);
  }, [on]);
}

/** Whether the element's content is taller than it is, so it needs to be reachable by keyboard. */
function useScrolls(view: View) {
  const ref = useRef<HTMLElement>(null);
  const [scrolls, setScrolls] = useState(false);
  useEffect(() => {
    const element = ref.current!;
    const observer = new ResizeObserver(() => setScrolls(element.scrollHeight - element.clientHeight > 1));
    for (const each of [element, ...element.children]) observer.observe(each);
    return () => observer.disconnect();
  }, [view]);
  return [ref, scrolls] as const;
}

function DebugPanel({ probe, state }: { probe: Probe; state: AppState['kind'] }) {
  useTicking(true);
  return <pre className="debug">{probe.report(state)}</pre>;
}

function meterLabel({ zone, markers }: MeterReading): string {
  if (!zone) return 'Meter: no reading yet';
  const each = (Object.keys(markers) as Measure[]).map((m) => `${NAMES[m]} ${ZONE_WORDS[zoneOf(markers[m]!)]}`);
  return `Meter: ${ZONE_WORDS[zone]}. ${each.join(', ')}`;
}

export function App() {
  const { state, lowQuality, start, stop, frames, reading, probe } = useVoice();
  const [view, setView] = useState(savedView);
  const ready = useCanvasFont();
  const listening = state.kind === 'listening';

  const running = listening || state.kind === 'starting'; // Stop also cancels the permission prompt
  const [charts, scrolls] = useScrolls(view);
  const pressedAt = useRef(-Infinity);
  // Frames arrive in refs; the text catches up with them.
  useTicking(listening);

  const { zone, status } = reading.current;
  const stopped = state.kind === 'stopped' && state.reason !== 'user' ? STOPPED[state.reason] : null;
  // What stands where the meter's word goes, and whether it is the reading itself.
  let headline: ReactNode;
  let isWord = false;
  if (state.kind === 'error') headline = ERRORS[state.error];
  else if (zone) [headline, isWord] = [ZONE_WORDS[zone], true];
  else if (listening) headline = lowQuality ? LOW_QUALITY : KEEP_TALKING;
  else headline = stopped ?? IDLE;

  const drawing = { frames: frames.current, live: listening, state: state.kind, ready };
  const chart = (measure: Measure, small = false) => (
    <Chart key={`${view}-${measure}`} measure={measure} small={small} {...drawing} />
  );
  const choose = (next: View): void => {
    setView(next);
    saveView(next);
  };

  return (
    <>
      <div className="app">
        <header>
          <h1>voice meter</h1>
          <div className="switch" role="group" aria-label="View">
            {VIEWS.map(([id, label]) => (
              <button key={id} type="button" aria-pressed={view === id} onClick={() => choose(id)}>
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="go"
            onClick={() => {
              // A second tap this soon is part of the first, not a new wish. Timed, as iOS counts taps unreliably.
              if (performance.now() - pressedAt.current < PRESS_DEBOUNCE_MS) return;
              pressedAt.current = performance.now();
              if (running) stop();
              else start();
            }}
          >
            {running ? 'Stop' : 'Start'}
          </button>
        </header>
        <section className="panel meter" aria-labelledby="meter-title">
          <h2 id="meter-title">Your voice right now</h2>
          <p className={isWord ? `headline word ${status}` : 'headline'} aria-live="polite">
            {headline}
          </p>
          <p className="notice" role="status">
            {isWord && stopped}
          </p>
          <div className="plot" style={{ height: METER_HEIGHT }}>
            <Canvas
              {...drawing}
              label={meterLabel(reading.current)}
              draw={(ctx, w, h) => {
                drawMeter(ctx, w, h, reading.current);
                if (listening) probe?.drew(frames.current[frames.current.length - 1]?.t);
              }}
            />
          </div>
        </section>
        <main ref={charts} className={`charts ${view}`} aria-label="Charts" tabIndex={scrolls ? 0 : undefined}>
          {view === 'even' ? (
            (['pitch', 'resonance', 'intonation', 'weight'] as const).map((measure) => chart(measure))
          ) : (
            <>
              {chart('pitch')}
              <div className="trio">
                {(['resonance', 'intonation', 'weight'] as const).map((measure) => chart(measure, true))}
              </div>
            </>
          )}
        </main>
      </div>
      {probe && <DebugPanel probe={probe} state={state.kind} />}
    </>
  );
}
