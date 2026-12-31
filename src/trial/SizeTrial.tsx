// The ?size trial's panel: how dark or bright the voice is against your normal. Bright is at the top.
import { useId } from 'react';
import { BAND_ALPHA } from '../config';
import type { Frame } from '../types';
import { Canvas, type Drawing } from '../ui/App';
import { begin, COLORS, heart } from '../ui/draw';
import { liveValue, runs } from '../ui/markers';
import { heard } from './session';
import { BAND, normalWords } from './sizeNet';
import './trial.css';

const WORD_ROW = 15;
const HEART_RADIUS = 7;

/** A chart of positions, 0 (dark) to 100 (bright), carried where a frame has its resonance. */
function drawSize(ctx: CanvasRenderingContext2D, w: number, h: number, series: Frame[], look: Drawing['look']): void {
  begin(ctx, w, h);
  const now = series[series.length - 1]?.t ?? 0;
  const y = (position: number): number => WORD_ROW + (1 - position / 100) * (h - 2 * WORD_ROW);
  const [from, to] = BAND;
  ctx.save();
  ctx.globalAlpha *= BAND_ALPHA;
  ctx.fillStyle = COLORS.androgynous;
  ctx.fillRect(0, y(to), w, y(from) - y(to));
  ctx.restore();
  ctx.fillStyle = COLORS.textSecondary;
  ctx.fillText('Bright', 0, WORD_ROW / 2);
  ctx.fillText('Dark', 0, h - WORD_ROW / 2);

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
  // Over the line, with a halo, so that the line does not cross its letters as it scrolls by.
  ctx.strokeStyle = COLORS.card;
  ctx.lineWidth = 3;
  ctx.strokeText('Your normal', 4, y(50));
  ctx.fillStyle = COLORS.textSecondary;
  ctx.fillText('Your normal', 4, y(50));
  ctx.restore();
}

const NAME = 'Dark to bright';

export function SizePanel({ replayed, onNormal, ...drawing }: Drawing & { replayed: boolean; onNormal: () => void }) {
  const id = useId();
  const { look } = drawing;
  const gone = replayed ? 'Live only' : heard.missing ? "The trial's model file is missing" : undefined;
  const instead = gone ?? (heard.learned ? undefined : 'Talk in your normal voice for a few seconds');
  const series = instead ? [] : heard.points;
  const now = series[series.length - 1]?.t ?? 0;
  const current = liveValue(runs(series, 'resonance', now - look.CHART_SECONDS, now, look), now, look);
  const text = current ? `${normalWords(current.value)}, ${Math.round(current.value)} of 100` : 'no reading';
  return (
    <>
      <section className="panel" aria-labelledby={id}>
        <div className="title">
          <h2 id={id}>{NAME}</h2>
          <p>{text}</p>
        </div>
        {instead ? (
          <p className="instead">{instead}</p>
        ) : (
          <div className="plot">
            <Canvas
              {...drawing}
              source={series}
              label={`${NAME} chart: ${text}`}
              draw={(ctx, w, h) => drawSize(ctx, w, h, series, look)}
            />
          </div>
        )}
        {!gone && (
          <button type="button" className="again" disabled={drawing.state !== 'listening'} onClick={onNormal}>
            Set normal again
          </button>
        )}
      </section>
      <p className="caption">
        The middle is your normal voice, so start by talking normally. Use whole sentences: a held vowel can read wrong.
      </p>
    </>
  );
}
