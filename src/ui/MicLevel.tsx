// The mic's level as a live bar, with the line under which sound is ignored.
import { useId, useRef, useState, type RefObject } from 'react';
import { MIC_BAR_DBFS } from '../config';
import { Canvas, type Drawing } from './App';
import { COLORS } from './draw';
import { unheard } from './gate';

/** The newest level the gate judged, and the automatic line for it, in dBFS. */
export interface Heard {
  level: number;
  auto: number;
}

const [LOW, HIGH] = MIC_BAR_DBFS;
const BEFORE_FIRST: Heard = { level: LOW, auto: -50 }; // until the worker has said
const THUMB_PX = 24; // as in styles.css: the thumb's middle travels this much less than the slider is wide
const TRACK_PX = 12;

export function MicLevel(props: Pick<Drawing, 'frames' | 'state' | 'ready'> & {
  on: boolean; // listening; otherwise the row is unseen but keeps its room, so that nothing moves at Start and Stop
  gate: number | null;
  onGate: (db: number | null) => void;
  heard: RefObject<Heard | null>;
}) {
  const { on, gate, onGate, heard, frames, state, ready } = props;
  const hint = useId();
  const slider = useRef<HTMLInputElement>(null);
  const watch = useRef({ line: null as number | null, from: 0, sounded: false });
  const [tooHigh, setTooHigh] = useState(false);

  const draw = (ctx: CanvasRenderingContext2D, w: number, h: number): void => {
    if (!heard.current) watch.current.line = null; // a new session starts its 5 s over
    const { level, auto } = heard.current ?? BEFORE_FIRST;
    const line = Math.round(gate ?? auto);
    const input = slider.current!;
    input.value = String(line); // on automatic the thumb follows the line
    input.setAttribute('aria-valuetext', `${line} dB${gate === null ? ', automatic' : ''}`);
    setTooHigh(unheard(watch.current, performance.now(), level, gate, auto));

    const x = (db: number): number => THUMB_PX / 2 + ((Math.max(LOW, Math.min(HIGH, db)) - LOW) / (HIGH - LOW)) * (w - THUMB_PX);
    const top = (h - TRACK_PX) / 2;
    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x(LOW), top, x(HIGH) - x(LOW), TRACK_PX, TRACK_PX / 2);
    ctx.fillStyle = COLORS.page;
    ctx.strokeStyle = COLORS.edge;
    ctx.fill();
    ctx.stroke();
    ctx.clip();
    // Muted up to the line, pink past it.
    ctx.fillStyle = COLORS.androgynous;
    ctx.fillRect(x(LOW), top, x(Math.min(level, line)) - x(LOW), TRACK_PX);
    ctx.fillStyle = COLORS.feminine;
    if (level > line) ctx.fillRect(x(line), top, x(level) - x(line), TRACK_PX);
    ctx.restore();
  };

  return (
    <div className="mic" style={on ? undefined : { visibility: 'hidden' }}>
      <div className="row">
        <span>Mic level</span>
        <div className="bar">
          <Canvas draw={draw} live={on} state={state} ready={ready} source={frames} label="Mic level" />
          <input
            ref={slider}
            type="range"
            min={LOW}
            max={HIGH}
            step={1}
            defaultValue={gate ?? BEFORE_FIRST.auto}
            aria-label="Mic level threshold"
            aria-describedby={hint}
            onChange={(event) => onGate(Number(event.target.value))}
          />
        </div>
        <label>
          <input
            type="checkbox"
            checked={gate === null}
            onChange={(event) => onGate(event.target.checked ? null : Math.round((heard.current ?? BEFORE_FIRST).auto))}
          />
          Automatic
        </label>
      </div>
      {/* Both are laid in one place, so that the longer one's room is always held. */}
      <p id={hint} className="hint">
        {/* Shown by leaving visibility alone, so that the row's own hiding holds for them. */}
        <span style={tooHigh ? { visibility: 'hidden' } : undefined}>Sound quieter than the line is ignored.</span>
        <span style={tooHigh ? undefined : { visibility: 'hidden' }}>
          Nothing is louder than the line. Lower it to be heard.
        </span>
      </p>
    </div>
  );
}
