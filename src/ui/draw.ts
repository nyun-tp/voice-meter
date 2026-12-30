// Canvas drawing. Sizes are CSS pixels; the caller has scaled the context for the screen.
import { BAND_ALPHA, CHART_PITCH_HZ, FULLNESS_OFF, HELD_ALPHA, TRAIL_SECONDS } from '../config';
import { LIVE, type Look } from '../look';
import { valueAt, zoneOf } from '../scoring';
import type { Frame, Measure, MeterReading, Zone } from '../types';
import { chartY, fullness, gridCells, liveValue, METER_PAD, placeMarkers, runs, type GridPoint } from './markers';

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

function begin(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.save();
  ctx.clearRect(0, 0, w, h);
  ctx.font = `700 ${TEXT_PX}px ${FONT_FAMILY}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.lineJoin = ctx.lineCap = 'round';
  ctx.setLineDash([]);
}

function heart(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string = COLORS.voice): void {
  ctx.beginPath();
  ctx.moveTo(x, y + r);
  ctx.bezierCurveTo(x - r * 1.7, y - r * 0.1, x - r * 0.9, y - r * 1.25, x, y - r * 0.45);
  ctx.bezierCurveTo(x + r * 0.9, y - r * 1.25, x + r * 1.7, y - r * 0.1, x, y + r);
  ctx.closePath();
  ctx.strokeStyle = COLORS.card;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = color;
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
// Where each region's name is centred, as size and weight positions.
const REGIONS = [
  ['full-', 'fem', 22, 22],
  ['full-', 'andro', 50, 50],
  ['full-', 'masc', 77, 77],
  ['overfull-', 'fem', 10, 50],
  ['overfull-', 'andro', 20, 77],
  ['overfull-', 'masc', 48, 92],
  ['underfull-', 'fem', 50, 10],
  ['underfull-', 'andro', 77, 20],
  ['underfull-', 'masc', 90, 50],
] as const;

type To = (at: number) => number;
type Place = [number, number]; // across and up, each 0 to 100

/** The square both maps are drawn in: the largest that leaves room for the axis words. */
function square(w: number, h: number): { side: number; left: number; top: number; x: To; y: To } {
  const side = Math.max(0, Math.min(w - WORD_ROW - PLOT_INSET, h - WORD_ROW - PLOT_INSET));
  const left = WORD_ROW + (w - side - WORD_ROW - PLOT_INSET) / 2;
  const top = PLOT_INSET;
  return { side, left, top, x: (across) => left + (across / 100) * side, y: (up) => top + (1 - up / 100) * side };
}

/** Text with a halo, so that the lines under it do not cross its letters. */
function say(ctx: CanvasRenderingContext2D, text: string, atX: number, atY: number): void {
  ctx.textAlign = 'center';
  ctx.strokeStyle = COLORS.card;
  ctx.lineWidth = 3;
  ctx.strokeText(text, atX, atY);
  ctx.fillText(text, atX, atY);
}

/** Both axes: each has its end words at the square's ends and its name between them. */
function axes(
  ctx: CanvasRenderingContext2D,
  { side, left, x, y }: ReturnType<typeof square>,
  across: [string, string, string],
  up: [string, string, string],
): void {
  const axis = ([low, name, high]: [string, string, string], atY: number): void => {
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
  axis(across, WORD_ROW / 2 + 1);
  ctx.restore();
  ctx.save();
  ctx.translate(left, y(50));
  ctx.rotate(-Math.PI / 2);
  axis(up, -WORD_ROW / 2);
  ctx.restore();
}

/** The heart's trail, fainter the older it is. */
function trailOf(
  ctx: CanvasRenderingContext2D,
  runs: (GridPoint & { t: number })[][],
  now: number,
  { x, y }: ReturnType<typeof square>,
  color: string,
): void {
  ctx.strokeStyle = ctx.fillStyle = color;
  ctx.lineWidth = 3;
  for (const run of runs) {
    // Each step is drawn on its own.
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
}

/** The fullness map: size across, weight up. */
export function drawMap(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  frames: Frame[],
  now: number,
  look: Look = LIVE,
  color: string = COLORS.voice,
): void {
  begin(ctx, w, h);
  const map = square(w, h);
  const { side, left, top, x, y } = map;
  const path = (...points: Place[]): void => {
    ctx.beginPath();
    for (const [size, weight] of points) ctx.lineTo(x(size), y(weight));
  };

  const [from, to] = look.ANDROGYNOUS_SCORES;
  // Twice the along borders: size plus weight on the lines that bound andro.
  const low = 2 * (100 - to);
  const high = 2 * (100 - from);
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(left, top, side, side, PLOT_RADIUS);
  ctx.clip();
  ctx.globalAlpha *= BAND_ALPHA;
  ctx.fillStyle = COLORS.feminine;
  path([0, 0], [low, 0], [0, low]);
  ctx.fill();
  ctx.fillStyle = COLORS.masculine;
  path([100, 100], [high - 100, 100], [100, high - 100]);
  ctx.fill();
  ctx.globalAlpha /= BAND_ALPHA;
  ctx.strokeStyle = COLORS.edge;
  ctx.lineWidth = 1;
  for (const line of [
    [[0, FULLNESS_OFF], [100 - FULLNESS_OFF, 100]],
    [[FULLNESS_OFF, 0], [100, 100 - FULLNESS_OFF]],
    [[0, low], [low, 0]],
    [[high - 100, 100], [100, high - 100]],
  ] as Place[][]) {
    path(...line);
    ctx.stroke();
  }
  ctx.restore();
  ctx.strokeStyle = COLORS.edge;
  ctx.beginPath();
  ctx.roundRect(left, top, side, side, PLOT_RADIUS);
  ctx.stroke();
  ctx.strokeStyle = COLORS.textSecondary;
  path([0, 0], [100, 100]);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.fillStyle = COLORS.textSecondary;
  ctx.save();
  ctx.translate(x(36), y(36));
  ctx.rotate(-Math.PI / 4);
  say(ctx, 'full voice', 0, -TEXT_PX / 2 - 2);
  ctx.restore();
  ctx.fillStyle = COLORS.text;
  for (const [first, second, size, weight] of REGIONS) {
    say(ctx, first, x(size), y(weight) - TEXT_PX / 2);
    say(ctx, second, x(size), y(weight) + TEXT_PX / 2);
  }

  axes(ctx, map, ['small', 'Size', 'large'], ['light', 'Weight', 'heavy']);

  const { dot, trail } = fullness(frames, now, look);
  trailOf(ctx, trail.map((run) => run.map((p) => ({ t: p.t, across: p.size, up: p.weight }))), now, map, color);
  if (dot) heart(ctx, x(dot.size), y(dot.weight), MAP_DOT_RADIUS, color);
  ctx.restore();
}

// Temporary, for the ?compare trial.

/** Map B's heart by pitch: darker than the zone colors, which would vanish on the tinted corners. */
const PITCH_HEART: Record<Zone, string> = { masculine: '#3B5BDB', androgynous: '#857A91', feminine: '#D6249F' };

/** `score` is the meter's pitch marker. */
export function pitchColor(score: number | undefined, look: Look = LIVE): string {
  return score === undefined ? COLORS.voice : PITCH_HEART[zoneOf(score, look)];
}

const CELL_ZONES: Record<Zone, string> = { masculine: 'masc', androgynous: 'andro', feminine: 'fem' };

/** Map A: the meter across, weight less size up. */
export function drawGrid(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  spot: GridPoint | null,
  trail: (GridPoint & { t: number })[][],
  now: number,
  look: Look = LIVE,
): void {
  begin(ctx, w, h);
  const map = square(w, h);
  const { side, left, top, x, y } = map;
  const cells = gridCells(look);
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(left, top, side, side, PLOT_RADIUS);
  ctx.clip();
  ctx.globalAlpha *= BAND_ALPHA;
  for (const cell of cells) {
    if (cell.zone === 'androgynous') continue;
    ctx.fillStyle = COLORS[cell.zone];
    ctx.fillRect(x(cell.left), y(cell.top), x(cell.right) - x(cell.left), y(cell.bottom) - y(cell.top));
  }
  ctx.restore();
  ctx.strokeStyle = COLORS.edge;
  ctx.lineWidth = 1;
  for (const cell of cells) ctx.strokeRect(x(cell.left), y(cell.top), x(cell.right) - x(cell.left), y(cell.bottom) - y(cell.top));

  ctx.fillStyle = COLORS.text;
  for (const cell of cells) {
    const atX = x((cell.left + cell.right) / 2);
    const atY = y((cell.bottom + cell.top) / 2);
    say(ctx, `${cell.fullness.toLowerCase()}-`, atX, atY - TEXT_PX / 2);
    say(ctx, CELL_ZONES[cell.zone], atX, atY + TEXT_PX / 2);
  }
  axes(ctx, map, ['masc', 'Pitch, size and weight', 'fem'], ['light for size', 'Fullness', 'heavy for size']);
  trailOf(ctx, trail, now, map, COLORS.voice);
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
