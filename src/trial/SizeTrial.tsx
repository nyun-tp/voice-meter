// The ?size trial's two panels: today's size and the network's, on one scale, large at the top.
import { useId } from 'react';
import { score } from '../scoring';
import type { Frame } from '../types';
import { Canvas, type Drawing } from '../ui/App';
import { begin, COLORS, heart } from '../ui/draw';
import { liveValue, runs } from '../ui/markers';
import { heard } from './session';
import './trial.css';

const WORD_ROW = 15;
const HEART_RADIUS = 7;

/** A chart of positions, 0 (small) to 100 (large), carried where a frame has its resonance. */
function drawSize(ctx: CanvasRenderingContext2D, w: number, h: number, series: Frame[], look: Drawing['look']): void {
  begin(ctx, w, h);
  const now = series[series.length - 1]?.t ?? 0;
  const y = (position: number): number => WORD_ROW + (1 - position / 100) * (h - 2 * WORD_ROW);
  ctx.fillStyle = COLORS.edge;
  ctx.fillRect(0, y(50) - 0.5, w, 1);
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
  ctx.restore();
}

function Panel({ name, series, instead, ...canvas }: Drawing & { name: string; series: Frame[]; instead?: string }) {
  const id = useId();
  const { look } = canvas;
  const now = series[series.length - 1]?.t ?? 0;
  const current = liveValue(runs(series, 'resonance', now - look.CHART_SECONDS, now, look), now, look);
  const text = current ? `${Math.round(current.value)} of 100` : 'no reading';
  return (
    <section className="panel" aria-labelledby={id}>
      <div className="title">
        <h2 id={id}>{name}</h2>
        {!instead && <p>{text}</p>}
      </div>
      {instead ? (
        <p className="instead">{instead}</p>
      ) : (
        <div className="plot">
          <Canvas
            {...canvas}
            source={series}
            label={`${name} chart: ${text}`}
            draw={(ctx, w, h) => drawSize(ctx, w, h, series, look)}
          />
        </div>
      )}
    </section>
  );
}

export function SizePanels({ replayed, ...drawing }: Drawing & { replayed: boolean }) {
  const now = drawing.frames.map((f) => ({
    ...f,
    resonance: f.resonance === null ? null : 100 - score('resonance', f.resonance, drawing.look),
  }));
  const instead = replayed ? 'Live only' : heard.missing ? "The trial's model file is missing" : undefined;
  return (
    <>
      <Panel {...drawing} name="Size now" series={now} />
      <Panel {...drawing} name="New size (trial)" series={heard.points} instead={instead} />
      <p className="caption">
        0 is small, 100 is large. The two scales differ, so compare how they move, not the numbers. Hold each voice for 3
        seconds or more.
      </p>
    </>
  );
}
