// Canvas drawing. Sizes are CSS pixels; the caller has scaled the context for the screen.
import { BAND_ALPHA, CHART_PITCH_HZ, HELD_ALPHA, TRAIL_SECONDS } from '../config';
import { LIVE, type Look } from '../look';
import { valueAt } from '../scoring';
import type { Frame, Measure, MeterReading, Zone } from '../types';
import { chartY, liveValue, mapCells, METER_PAD, placeMarkers, runs, type MapPoint } from './markers';

export const COLORS = {
  page: '#FFF0FE',
  card: '#FFFFFF',
  edge: '#F3C4F5',
  masculine: '#93A9FF',
  androgynous: '#D8CCE0',
  feminine: '#F3A7F6', // also buttons and the active switch
  voice: '#A81A9A',
  text: '#4A1450',
  textSecondary: '#7D4A83',
};
export const FONT_FAMILY = "ui-rounded, 'Nunito Variable', system-ui, sans-serif";

const TEXT_PX = 11;
const ZONE_NAMES = ['Masculine', 'Androgynous', 'Feminine'] as const;
// The words above and below each chart, feminine end first.
export const ENDS: Record<Measure, [string, string]> = {
  pitch: ['Feminine', 'Masculine'],
  resonance: ['Small', 'Large'],
  intonation: ['Melodic', 'Flat'],
  weight: ['Light', 'Heavy'],
};

const WORD_ROW = 15; // room for a word above or below a plot
const GUTTER_GAP = 8;
const PLOT_INSET = 8; // room for half a heart where no word rows give it
const PLOT_RADIUS = 10;

export const METER_HEIGHT = 112;
const BAR_TOP = 26;
const BAR_HEIGHT = 28;
const BAR_GAP = 2; // between zones
const DOT_RADIUS = 3;
// From the middle of the bar, by dot row, top to bottom.
const DOT_OFFSETS = [-10.5, -3.5, 3.5, 10.5];
const HEART_Y = 65;
const HEART_RADIUS = 9;
const LABEL_Y = [7, 84]; // marker names above and below the bar
const LABEL_CLEARANCE = 7; // from a name's middle to its leader line
const ZONE_NAME_Y = 104;
const MARKER_NAMES: Record<Measure, string> = {
  pitch: 'Pitch',
  resonance: 'Size',
  intonation: 'Intonation',
  weight: 'Weight',
};

export function begin(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.save();
  ctx.clearRect(0, 0, w, h);
  ctx.font = `700 ${TEXT_PX}px ${FONT_FAMILY}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.lineJoin = ctx.lineCap = 'round';
  ctx.setLineDash([]);
}

export function heart(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x, y + r);
  ctx.bezierCurveTo(x - r * 1.7, y - r * 0.1, x - r * 0.9, y - r * 1.25, x, y - r * 0.45);
  ctx.bezierCurveTo(x + r * 0.9, y - r * 1.25, x + r * 1.7, y - r * 0.1, x, y + r);
  ctx.closePath();
  ctx.strokeStyle = COLORS.card;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = COLORS.voice;
  ctx.fill();
}

export function drawChart(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  measure: Measure,
  frames: Frame[],
  now: number,
  small: boolean,
  look: Look = LIVE,
): void {
  begin(ctx, w, h);
  // Words never share space with the plot, so the line cannot cross them. The large pitch chart
  // has width to spare for side columns: zone names on the left, sub-ranges on the right.
  const columns = measure === 'pitch' && !small;
  const left = columns ? Math.ceil(ctx.measureText(ZONE_NAMES[1]).width) + GUTTER_GAP : 0;
  const right = columns ? w - Math.ceil(ctx.measureText('Baritone').width) - GUTTER_GAP : w;
  const top = columns ? PLOT_INSET : WORD_ROW;
  const bottom = h - top;
  const y = (value: number): number => top + chartY(measure, value, bottom - top, look);

  const [from, to] = look.ANDROGYNOUS_SCORES.map((score) => y(valueAt(measure, score, look)));
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(left, top, right - left, bottom - top, PLOT_RADIUS);
  ctx.clip();
  ctx.globalAlpha *= BAND_ALPHA;
  for (const [color, above, below] of [
    [COLORS.feminine, top, to],
    [COLORS.androgynous, to, from],
    [COLORS.masculine, from, bottom],
  ] as const) {
    ctx.fillStyle = color;
    ctx.fillRect(left, above, right - left, below - above);
  }
  ctx.restore();

  ctx.fillStyle = COLORS.textSecondary;
  if (columns) {
    ctx.fillText(ZONE_NAMES[2], 0, (top + to) / 2);
    ctx.fillText(ZONE_NAMES[1], 0, (to + from) / 2);
    ctx.fillText(ZONE_NAMES[0], 0, (from + bottom) / 2);
    const edges = [CHART_PITCH_HZ[0], ...Object.values(look.SUB_RANGE_FROM_HZ), CHART_PITCH_HZ[1]];
    ['Bass', 'Baritone', 'Tenor', 'Alto', 'Soprano'].forEach((name, i) => {
      ctx.fillStyle = COLORS.edge;
      if (i) ctx.fillRect(right, y(edges[i]) - 0.5, w - right, 1);
      ctx.fillStyle = COLORS.textSecondary;
      ctx.fillText(name, right + GUTTER_GAP, (y(edges[i]) + y(edges[i + 1])) / 2);
    });
  } else {
    ctx.fillText(ENDS[measure][0], 0, WORD_ROW / 2);
    ctx.fillText(ENDS[measure][1], 0, h - WORD_ROW / 2);
  }

  const radius = small ? 5 : 7;
  const end = right - radius - 3;
  const x = (t: number): number => end - ((now - t) / look.CHART_SECONDS) * (end - left);
  const split = runs(frames, measure, now - look.CHART_SECONDS, now, look);
  const width = small ? 2 : 2.5;
  ctx.strokeStyle = ctx.fillStyle = COLORS.voice;
  ctx.lineWidth = width;
  for (const run of split) {
    ctx.beginPath();
    if (run.length === 1) {
      // A path of one point strokes nothing, so it is a dot.
      ctx.arc(x(run[0].t), y(run[0].value), width, 0, 2 * Math.PI);
      ctx.fill();
    } else {
      for (const { t, value } of run) ctx.lineTo(x(t), y(value));
      ctx.stroke();
    }
  }
  const live = liveValue(split, now, look);
  // The heart keeps its place through a short silence; only its line scrolls on.
  if (live) heart(ctx, end, y(live.value), radius);
  ctx.restore();
}

const MAP_DOT_RADIUS = 8;
export const SHORT_ZONE: Record<Zone, string> = { masculine: 'masc', androgynous: 'andro', feminine: 'fem' };

/** The fullness map, in the largest square that leaves room for the axis words. */
export function drawMap(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  spot: MapPoint | null,
  trail: (MapPoint & { t: number })[][],
  now: number,
  look: Look = LIVE,
): void {
  begin(ctx, w, h);
  const side = Math.max(0, Math.min(w - WORD_ROW - PLOT_INSET, h - WORD_ROW - PLOT_INSET));
  const left = WORD_ROW + (w - side - WORD_ROW - PLOT_INSET) / 2;
  const top = PLOT_INSET;
  const x = (across: number): number => left + (across / 100) * side;
  const y = (up: number): number => top + (1 - up / 100) * side;
  const cells = mapCells(look).map((c) => ({ ...c, atX: x(c.left), atY: y(c.top), wide: x(c.right) - x(c.left), high: y(c.bottom) - y(c.top) }));

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(left, top, side, side, PLOT_RADIUS);
  ctx.clip();
  ctx.globalAlpha *= BAND_ALPHA;
  for (const { zone, atX, atY, wide, high } of cells) {
    if (zone === 'androgynous') continue;
    ctx.fillStyle = COLORS[zone];
    ctx.fillRect(atX, atY, wide, high);
  }
  ctx.restore();
  ctx.strokeStyle = COLORS.edge;
  ctx.lineWidth = 1;
  for (const { atX, atY, wide, high } of cells) ctx.strokeRect(atX, atY, wide, high);

  ctx.textAlign = 'center';
  ctx.fillStyle = COLORS.text;
  ctx.strokeStyle = COLORS.card;
  ctx.lineWidth = 3;
  // The longest name, which every column has to hold.
  const longest = ctx.measureText('underfull-').width;
  for (const { fullness, zone, atX, atY, wide, high } of cells) {
    // Smaller only in a column too narrow for it.
    ctx.font = `700 ${Math.min(TEXT_PX, (TEXT_PX * (wide - 4)) / longest)}px ${FONT_FAMILY}`;
    [`${fullness.toLowerCase()}-`, SHORT_ZONE[zone]].forEach((text, i) => {
      const at = [atX + wide / 2, atY + high / 2 + (i - 0.5) * TEXT_PX] as const;
      // A halo, so that the trail and lines under it do not cross its letters.
      ctx.strokeText(text, ...at);
      ctx.fillText(text, ...at);
    });
  }
  ctx.font = `700 ${TEXT_PX}px ${FONT_FAMILY}`;

  /** An axis: its end words at `side`'s ends and its name between them, along a line at height `atY`. */
  const axis = (low: string, name: string, high: string, atY: number): void => {
    ctx.fillStyle = COLORS.textSecondary;
    ctx.textAlign = 'left';
    ctx.fillText(low, -side / 2, atY);
    ctx.textAlign = 'right';
    ctx.fillText(high, side / 2, atY);
    ctx.fillStyle = COLORS.text;
    ctx.textAlign = 'center';
    ctx.fillText(name, 0, atY);
  };
  ctx.save();
  ctx.translate(x(50), y(0));
  axis('masc', 'Pitch, size and weight', 'fem', WORD_ROW / 2 + 1);
  ctx.restore();
  ctx.save();
  ctx.translate(left, y(50));
  ctx.rotate(-Math.PI / 2);
  axis('light for size', 'Fullness', 'heavy for size', -WORD_ROW / 2);
  ctx.restore();

  ctx.strokeStyle = ctx.fillStyle = COLORS.voice;
  ctx.lineWidth = 3;
  for (const run of trail) {
    // Each step is drawn on its own, fainter the older it is.
    for (let i = run.length === 1 ? 0 : 1; i < run.length; i++) {
      const a = run[Math.max(0, i - 1)];
      const b = run[i];
      ctx.globalAlpha = Math.max(0, 1 - (now - b.t) / TRAIL_SECONDS);
      ctx.beginPath();
      ctx.moveTo(x(a.across), y(a.up));
      ctx.lineTo(x(b.across), y(b.up));
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
  if (spot) heart(ctx, x(spot.across), y(spot.up), MAP_DOT_RADIUS);
  ctx.restore();
}

export function drawMeter(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  reading: MeterReading,
  look: Look = LIVE,
): void {
  begin(ctx, w, h);
  const x = (score: number): number => METER_PAD + (score / 100) * (w - 2 * METER_PAD);
  const [from, to] = look.ANDROGYNOUS_SCORES;

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x(0), BAR_TOP, x(100) - x(0), BAR_HEIGHT, BAR_HEIGHT / 2);
  ctx.clip();
  for (const [color, start, stop] of [
    [COLORS.masculine, x(0), x(from) - BAR_GAP / 2],
    [COLORS.androgynous, x(from) + BAR_GAP / 2, x(to) - BAR_GAP / 2],
    [COLORS.feminine, x(to) + BAR_GAP / 2, x(100)],
  ] as const) {
    ctx.fillStyle = color;
    ctx.fillRect(start, BAR_TOP, stop - start, BAR_HEIGHT);
  }
  ctx.restore();

  ctx.fillStyle = COLORS.textSecondary;
  ctx.fillText(ZONE_NAMES[0], 0, ZONE_NAME_Y);
  ctx.textAlign = 'center';
  ctx.fillText(ZONE_NAMES[1], x((from + to) / 2), ZONE_NAME_Y);
  ctx.textAlign = 'right';
  ctx.fillText(ZONE_NAMES[2], w, ZONE_NAME_Y);
  ctx.textAlign = 'center';

  if (reading.status !== 'waiting') {
    // A held meter fades what points at the bar; the names stay readable in the quieter text color.
    const held = reading.status === 'held';
    const alpha = held ? HELD_ALPHA : 1;
    const placed = placeMarkers(reading.markers, w, (m) => ctx.measureText(MARKER_NAMES[m]).width);
    const dotY = (dotRow: number): number => BAR_TOP + BAR_HEIGHT / 2 + DOT_OFFSETS[dotRow];
    ctx.fillStyle = held ? COLORS.textSecondary : COLORS.text;
    for (const { measure, labelX, labelRow } of placed) ctx.fillText(MARKER_NAMES[measure], labelX, LABEL_Y[labelRow]);

    ctx.globalAlpha *= alpha;
    ctx.strokeStyle = ctx.fillStyle = COLORS.text;
    ctx.lineWidth = 1;
    for (const { dotX, dotRow, labelX, labelRow } of placed) {
      ctx.beginPath();
      ctx.moveTo(labelX, LABEL_Y[labelRow] + (labelRow === 0 ? LABEL_CLEARANCE : -LABEL_CLEARANCE));
      ctx.lineTo(dotX, dotY(dotRow));
      ctx.stroke();
    }
    // Dots go on last, so no other marker's line runs over them.
    for (const { dotX, dotRow } of placed) {
      ctx.beginPath();
      ctx.arc(dotX, dotY(dotRow), DOT_RADIUS, 0, 2 * Math.PI);
      ctx.fill();
    }
    if (reading.position !== null) heart(ctx, x(reading.position), HEART_Y, HEART_RADIUS);
  }
  ctx.restore();
}
