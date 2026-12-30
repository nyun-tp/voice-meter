// The ?size trial's two panels: today's size, and the network's against your normal voice. Large is at the top.
import { useId, type ReactNode } from 'react';
import { BAND_ALPHA } from '../config';
import { score } from '../scoring';
import type { Frame } from '../types';
import { Canvas, type Drawing } from '../ui/App';
import { begin, COLORS, heart } from '../ui/draw';
import { liveValue, runs } from '../ui/markers';
import { heard } from './session';
import { BAND, normalWords } from './sizeNet';
import './trial.css';

const WORD_ROW = 15;
const HEART_RADIUS = 7;

/** A chart of positions, 0 (small) to 100 (large), carried where a frame has its resonance; `own` shows your normal. */
function drawSize(ctx: CanvasRenderingContext2D, w: number, h: number, series: Frame[], look: Drawing['look'], own: boolean): void {
  begin(ctx, w, h);
  const now = series[series.length - 1]?.t ?? 0;
  const y = (position: number): number => WORD_ROW + (1 - position / 100) * (h - 2 * WORD_ROW);
  if (own) {
    const [from, to] = BAND;
    ctx.save();
    ctx.globalAlpha *= BAND_ALPHA;
    ctx.fillStyle = COLORS.androgynous;
    ctx.fillRect(0, y(to), w, y(from) - y(to));
    ctx.restore();
  } else {
    ctx.fillStyle = COLORS.edge;
    ctx.fillRect(0, y(50) - 0.5, w, 1);
  }
  ctx.fillStyle = COLORS.textSecondary;
  ctx.fillText('Large', 0, WORD_ROW / 2);
  ctx.fillText('Small', 0, h - WORD_ROW / 2);

  const end = w - HEART_RADIUS - 3;
  const x = (t: number): number => end - ((now - t) / look.CHART_SECONDS) * end;
  const split = runs(series, 'resonance', now - look.CHART_SECONDS, now, look);
  ctx.strokeStyle = ctx.fillStyle = COLORS.voice;
  ctx.lineWidth = 2.5;
  for (const run of split) {
    ctx.beginPath();
    if (run.length === 1) {
      ctx.arc(x(run[0].t), y(run[0].value), 2.5, 0, 2 * Math.PI);
      ctx.fill();
    } else {
      for (const { t, value } of run) ctx.lineTo(x(t), y(value));
      ctx.stroke();
    }
  }
  const live = liveValue(split, now, look);
  if (live) heart(ctx, end, y(live.value), HEART_RADIUS);
  if (own) {
    // Over the line, with a halo, so that the line does not cross its letters as it scrolls by.
    ctx.strokeStyle = COLORS.card;
    ctx.lineWidth = 3;
    ctx.strokeText('Your normal', 4, y(50));
    ctx.fillStyle = COLORS.textSecondary;
    ctx.fillText('Your normal', 4, y(50));
  }
  ctx.restore();
}

function Panel(props: Drawing & { name: string; series: Frame[]; instead?: string; own?: boolean; children?: ReactNode }) {
  const { name, series, instead, own = false, children, ...canvas } = props;
  const id = useId();
  const { look } = canvas;
  const now = series[series.length - 1]?.t ?? 0;
  const current = liveValue(runs(series, 'resonance', now - look.CHART_SECONDS, now, look), now, look);
  let text = 'no reading';
  if (current) text = `${own ? `${normalWords(current.value)}, ` : ''}${Math.round(current.value)} of 100`;
  return (
    <section className={own ? 'panel own' : 'panel'} aria-labelledby={id}>
      <div className="title">
        <h2 id={id}>{name}</h2>
        <p>{text}</p>
      </div>
      {instead ? (
        <p className="instead">{instead}</p>
      ) : (
        <div className="plot">
          <Canvas
            {...canvas}
            source={series}
            label={`${name} chart: ${text}`}
            draw={(ctx, w, h) => drawSize(ctx, w, h, series, look, own)}
          />
        </div>
      )}
      {children}
    </section>
  );
}

export function SizePanels({ replayed, onNormal, ...drawing }: Drawing & { replayed: boolean; onNormal: () => void }) {
  const now = drawing.frames.map((f) => ({
    ...f,
    resonance: f.resonance === null ? null : 100 - score('resonance', f.resonance, drawing.look),
  }));
  const gone = replayed ? 'Live only' : heard.missing ? "The trial's model file is missing" : undefined;
  const learning = heard.learned ? undefined : 'Talk in your normal voice for a few seconds';
  return (
    <>
      <Panel {...drawing} name="Size now" series={now} />
      <Panel {...drawing} name="New size (trial)" own series={gone || learning ? [] : heard.points} instead={gone ?? learning}>
        {!gone && (
          <button type="button" className="again" disabled={drawing.state !== 'listening'} onClick={onNormal}>
            Set normal again
          </button>
        )}
      </Panel>
      <p className="caption">
        The right chart is scaled to you: the middle is your normal voice, so start by talking normally. Hold each voice
        for 3 seconds or more.
      </p>
    </>
  );
}
