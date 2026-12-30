import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { FONT_WAIT_MS, PRESS_DEBOUNCE_MS, TEXT_REFRESH_MS } from '../config';
import { LIVE, lookOf, type Look } from '../look';
import { fullnessOf, zoneOf } from '../scoring';
import type { Frame, Measure, MeterReading, MicError, StopReason, Zone } from '../types';
import type { Probe } from './debug';
import { Clips, EARLIER, minutes } from './Clips';
import { COLORS, drawChart, drawGrid, drawMap, pitchColor, drawMeter, FONT_FAMILY, METER_HEIGHT } from './draw';
import { fullness, gridSpot, keepTrail, liveValue, runs, sizeLost, type GridTrail } from './markers';
import { useClips } from './useClips';
import { useReplay } from './useReplay';
import { useVoice, type AppState } from './useVoice';
import { describe, NAMES, ZONE_WORDS } from './words';

type View = 'fullness' | 'even' | 'focus';
const VIEW_KEY = 'voice-meter:view';
const VIEWS: [View, string][] = [['fullness', 'Fullness'], ['even', 'Even'], ['focus', 'Pitch focus']];

const IDLE = 'Your voice stays on this device';
const KEEP_TALKING = 'Keep talking';
const LOW_QUALITY = "This microphone's sound quality is too low to read size. Try another one.";
const TOO_QUIET = 'Too quiet to read size. Move closer to the mic or find a quieter room.';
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
function savedView(): View {
  try {
    const saved = localStorage.getItem(VIEW_KEY);
    return VIEWS.find(([id]) => id === saved)?.[0] ?? 'fullness';
  } catch {
    return 'fullness';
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

/** A canvas filling its box, sharp on any screen; it redraws every frame only while `live`, and once when `source` changes. */
function Canvas(props: { draw: Draw; live: boolean; state: AppState['kind']; ready: boolean; source: Frame[]; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const draw = useRef(props.draw);
  draw.current = props.draw;
  const { live, state, ready, source } = props;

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
  }, [live, state, ready, source]);

  return <canvas ref={ref} role="img" aria-label={props.label} />;
}

interface Drawing {
  frames: Frame[];
  live: boolean;
  state: AppState['kind'];
  ready: boolean;
  look: Look;
}

function Chart({ measure, small = false, frames, look, ...canvas }: Drawing & { measure: Measure; small?: boolean }) {
  const id = useId();
  const now = frames[frames.length - 1]?.t ?? 0;
  // The same value the chart's heart shows.
  const current = liveValue(runs(frames, measure, now - look.CHART_SECONDS, now, look), now, look);
  const [value, word] = current ? describe(measure, current.value, small, look) : [frames.length ? 'no reading' : '', ''];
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
          source={frames}
          label={`${name} chart: ${text || 'no reading yet'}`}
          draw={(ctx, w, h) => drawChart(ctx, w, h, measure, frames, frames[frames.length - 1]?.t ?? 0, small, look)}
        />
      </div>
    </section>
  );
}

const SHORT_ZONE: Record<Zone, string> = { masculine: 'masc', androgynous: 'andro', feminine: 'fem' };

// Temporary: ?compare shows two trial maps that count pitch, side by side. The one not picked goes, and this with it.
const COMPARE = new URLSearchParams(location.search).has('compare');

/** `zone` is the meter's, so that this word agrees with the meter's; the dot says only how full the voice is. */
function fullnessWord(dot: ReturnType<typeof fullness>['dot'], zone: Zone | null): string {
  const full = dot && fullnessOf(dot.size, dot.weight);
  return full ? (zone ? `${full}-${SHORT_ZONE[zone]}` : full) : 'no reading';
}

function MapPanel(props: { heading: string; text: string; canvas: ReactNode; children: ReactNode }) {
  const id = useId();
  return (
    <section className="panel map" aria-labelledby={id}>
      <div className="title">
        <h2 id={id}>
          {props.heading} <span className="tag">estimate</span>
        </h2>
        <p>{props.text}</p>
      </div>
      <div className="plot">{props.canvas}</div>
      {props.children}
    </section>
  );
}

const CREDIT = 'the Fullness Chart by Clover Grigsby and Zheanna Erose';

/** `pitch`, given only in the ?compare trial, is the reading whose pitch marker colors the heart. */
function FullnessMap({ frames, look, zone, pitch, ...canvas }: Drawing & { zone: Zone | null; pitch?: RefObject<MeterReading> }) {
  // The same place the map's dot is.
  const text = fullnessWord(fullness(frames, frames[frames.length - 1]?.t ?? 0, look).dot, zone);
  return (
    <MapPanel
      heading={pitch ? 'B: map, heart colored by pitch' : 'Fullness'}
      text={text}
      canvas={
        <Canvas
          {...canvas}
          source={frames}
          label={`${pitch ? 'Map with pitch color' : 'Fullness map'}: ${text}`}
          draw={(ctx, w, h) => {
            const color = pitch ? pitchColor(pitch.current.markers.pitch, look) : COLORS.voice;
            drawMap(ctx, w, h, frames, frames[frames.length - 1]?.t ?? 0, look, color);
          }}
        />
      }
    >
      {pitch && <p className="credit">Heart color is pitch: blue low, gray androgynous, pink high</p>}
      <p className="credit">After {CREDIT}</p>
    </MapPanel>
  );
}

function GridMap({ frames, look, reading, ...canvas }: Drawing & { reading: RefObject<MeterReading> }) {
  const trail = useRef<GridTrail>({ source: null, points: [] });
  const place = () => {
    const now = frames[frames.length - 1]?.t ?? 0;
    const { dot } = fullness(frames, now, look);
    const { position, zone } = reading.current;
    return { now, dot, zone, spot: dot && position !== null ? gridSpot(dot, position) : null };
  };
  const { now, dot, zone, spot } = place();
  const text = spot ? fullnessWord(dot, zone) : 'no reading';
  // Size and weight as their charts say them.
  const values = (['resonance', 'weight'] as const).flatMap((measure) => {
    const current = liveValue(runs(frames, measure, now - look.CHART_SECONDS, now, look), now, look);
    return current ? [`${NAMES[measure].replace('Vocal weight', 'Weight')} ${describe(measure, current.value, false, look).join(', ')}`] : [];
  });
  return (
    <MapPanel
      heading="A: grid with pitch"
      text={text}
      canvas={
        <Canvas
          {...canvas}
          source={frames}
          label={`Grid with pitch: ${text}`}
          draw={(ctx, w, h) => {
            const { now, spot } = place();
            drawGrid(ctx, w, h, spot, keepTrail(trail.current, frames, now, spot), now, look);
          }}
        />
      }
    >
      <p className="credit values">{values.join(' · ') || '\u00a0'}</p>
      <p className="credit">Adapted from {CREDIT}</p>
    </MapPanel>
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

const timeOfDay = (ms: number): string => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

function meterLabel({ zone, markers }: MeterReading, look: Look): string {
  if (!zone) return 'Meter: no reading yet';
  const each = (Object.keys(markers) as Measure[]).map((m) => `${NAMES[m]} ${ZONE_WORDS[zoneOf(markers[m]!, look)]}`);
  return `Meter: ${ZONE_WORDS[zone]}. ${each.join(', ')}`;
}

export function App() {
  const clips = useClips();
  const voice = useVoice(clips.add);
  const { state, lowQuality, start, stop, probe } = voice;
  const replay = useReplay();
  const [listing, setListing] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const startButton = useRef<HTMLButtonElement>(null);
  const playButton = useRef<HTMLButtonElement>(null);
  const [view, setView] = useState(savedView);
  const ready = useCanvasFont();
  const listening = state.kind === 'listening';

  const running = listening || state.kind === 'starting'; // Stop also cancels the permission prompt
  const [charts, scrolls] = useScrolls(view);
  const pressedAt = useRef(-Infinity);
  // Record and Finish are one button with its own guard: Finish then a quick Stop must still stop.
  const recordPressedAt = useRef(-Infinity);
  // A recording that ends by itself turns Finish into Record under a finger already on its way.
  const wasRecording = useRef(false);
  useLayoutEffect(() => {
    if (wasRecording.current && !voice.recording) recordPressedAt.current = performance.now();
    wasRecording.current = voice.recording;
  }, [voice.recording]);
  // Frames arrive in refs; the text catches up with them.
  useTicking(listening || replay.playing);

  // A replay stands in for the session: its stored readings go where the live ones went.
  const replayed = replay.clip;
  const { look, earlier } = replayed ? lookOf(replayed.config) : { look: LIVE, earlier: false };
  const { frames, reading } = replayed ? replay : voice;
  const { zone, status } = reading.current;
  const stopped = !replayed && state.kind === 'stopped' && state.reason !== 'user' ? STOPPED[state.reason] : null;
  const quiet = listening && !replayed && !lowQuality && sizeLost(voice.frames.current) && TOO_QUIET;
  // What stands where the meter's word goes, and whether it is the reading itself.
  let headline: ReactNode;
  let isWord = false;
  if (state.kind === 'error' && !replayed) headline = ERRORS[state.error];
  else if (zone) [headline, isWord] = [ZONE_WORDS[zone], true];
  else if (replayed) headline = replayed.micSampleRate < look.RESONANCE_MIN_SAMPLE_RATE ? LOW_QUALITY : KEEP_TALKING;
  else if (listening) headline = lowQuality ? LOW_QUALITY : quiet || KEEP_TALKING;
  else headline = stopped ?? IDLE;

  const drawing = { frames: frames.current, live: listening || replay.playing, state: state.kind, ready, look };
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
            ref={startButton}
            type="button"
            className="go"
            onClick={() => {
              // A second tap this soon is part of the first, not a new wish. Timed, as iOS counts taps unreliably.
              if (performance.now() - pressedAt.current < PRESS_DEBOUNCE_MS) return;
              pressedAt.current = performance.now();
              if (running) {
                clips.clearNotice(); // before stop(), which may have something to say about a recording
                stop();
              } else {
                start(); // first: the mic must be asked for inside the tap
                replay.close();
                setListing(false);
                clips.clearNotice();
              }
            }}
          >
            {running ? 'Stop' : 'Start'}
          </button>
        </header>
        <section className="panel meter" aria-labelledby="meter-title">
          <div className="top">
            <div className="says">
              <div className="heading">
                <h2 id="meter-title">{replayed ? `Clip from ${timeOfDay(replayed.recordedAt)}` : 'Your voice right now'}</h2>
                {replayed && (
                  <span className="elapsed">
                    {minutes(replay.elapsed())} / {minutes(replayed.seconds)}
                  </span>
                )}
              </div>
              <p className={isWord ? `headline word ${status}` : 'headline'} aria-live="polite">
                {headline}
              </p>
            </div>
            {replayed ? (
              <div className="controls">
                <button ref={playButton} type="button" className="go" onClick={replay.toggle}>
                  {replay.playing ? 'Pause' : 'Play'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    flushSync(replay.close);
                    opener.current?.focus();
                  }}
                >
                  Close
                </button>
              </div>
            ) : listening ? (
              <button
                type="button"
                className={voice.recording ? 'recording' : undefined}
                onClick={() => {
                  if (performance.now() - recordPressedAt.current < PRESS_DEBOUNCE_MS) return;
                  recordPressedAt.current = performance.now();
                  clips.clearNotice();
                  if (voice.recording) voice.finishRecording();
                  else voice.record();
                }}
              >
                {voice.recording ? `Finish ${minutes(voice.recordedSeconds())}` : 'Record'}
              </button>
            ) : (
              !running &&
              clips.clips.length > 0 && (
                <button
                  ref={opener}
                  type="button"
                  onClick={() => {
                    clips.clearNotice();
                    // Opened once read, so that a late answer cannot undo what is typed into it,
                    // unless Start was pressed meanwhile.
                    const press = pressedAt.current;
                    void clips.refresh().then(() => pressedAt.current === press && setListing(true));
                  }}
                >
                  Clips ({clips.clips.length})
                </button>
              )
            )}
          </div>
          <p className="notice" role="status">
            {(!listing && clips.notice) || (earlier && EARLIER) || (isWord && (stopped || quiet))}
          </p>
          <div className="plot" style={{ height: METER_HEIGHT }}>
            <Canvas
              {...drawing}
              source={frames.current}
              label={meterLabel(reading.current, look)}
              draw={(ctx, w, h) => {
                drawMeter(ctx, w, h, reading.current, look);
                if (listening) probe?.drew(frames.current[frames.current.length - 1]?.t);
              }}
            />
          </div>
        </section>
        <main ref={charts} className={`charts ${view}${COMPARE ? ' compare' : ''}`} aria-label="Charts" tabIndex={scrolls ? 0 : undefined}>
          {view === 'fullness' ? (
            <>
              {COMPARE && <GridMap {...drawing} reading={reading} />}
              <FullnessMap {...drawing} zone={zone} pitch={COMPARE ? reading : undefined} />
              {chart('pitch')}
              {chart('intonation')}
            </>
          ) : view === 'even' ? (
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
      {listing && (
        <Clips
          clips={clips.clips}
          notice={clips.notice}
          onPlay={(clip, sound) => {
            replay.open(clip, sound);
            setListing(false);
            // A frame later: after a click, Safari refuses focus until the closed list has left the screen.
            requestAnimationFrame(() => playButton.current?.focus());
          }}
          onNote={clips.setNote}
          onDelete={clips.remove}
          onClose={() => {
            setListing(false);
            clips.clearNotice();
            // Said outright: Safari does not focus a button that was clicked, so the dialog alone would forget it.
            // With the last clip gone there is only Start to give it to, and during a replay neither applies.
            (clips.clips.length ? opener : startButton).current?.focus();
          }}
        />
      )}
      {probe && <DebugPanel probe={probe} state={state.kind} />}
    </>
  );
}
