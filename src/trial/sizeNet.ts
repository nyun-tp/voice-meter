// A temporary trial, at ?size: how dark or bright a voice is against your own normal, from a small neural network.
// To remove it: delete src/trial/, public/trial/, e2e/size.spec.ts, the ?size test in e2e/mic.spec.ts, its lines in
// useVoice.ts and App.tsx, the exports added for it in App.tsx and draw.ts, the /public/trial/ line in .gitignore and
// the Syrinx entry in public/licenses.txt. Also src/sentences.json and its credit in README.md.
//
// The network and its weights are from Syrinx by Alice Sabrina Ivy (MIT, public/licenses.txt); this code is our own.
import { MEDIAN_FORGET_AFTER_S, PITCH_STEP_S, RESONANCE_WINDOW_S } from '../config';
import type { Frame } from '../types';

export const WEIGHTS_PATH = 'trial/resonance-p1-a.bin'; // under the app's address

const RATE = 16000; // the network's sound
const HOP = 160; // one feature column per 10 ms
const WINDOW = 512;
const BINS = 112;
const STEP_S = 0.02; // one answer per two columns; step n ends at STEP_END_S + n * STEP_S
const STEP_END_S = 0.01;
const MIDDLE_S = WINDOW / RATE / 2; // a step is judged voiced or not this long before its end
// Low-pass for resampling: flat over all the features read, gone by 8 kHz.
const LOWPASS_HZ = 7400;
const LOWPASS_HALF_WIDTH_S = 0.002;
const LINE_STEPS = 75; // the live line averages the latest 1.5 s of voice,
const LINE_MIN_STEPS = 20; // and is shown from this many steps on
const NORMAL_STEPS = 250; // your normal voice is the mean of the first 5 s of voice
// In ln x 100: this far from your normal reaches an end of the scale,
const HALF_SCALE = 9.5;
const NORMAL_HALF_BAND = 2; // and this far either way still counts as your normal

/** 0 (dark) to 100 (bright), with your normal voice at 50; `line` and `normal` in ln x 100, up is a smaller voice. */
export const positionFrom = (line: number, normal: number): number =>
  Math.max(0, Math.min(100, 50 + (50 * (line - normal)) / HALF_SCALE));

/** The positions that count as your normal. */
export const BAND = [positionFrom(-NORMAL_HALF_BAND, 0), positionFrom(NORMAL_HALF_BAND, 0)];

export const normalWords = (position: number): string =>
  position < BAND[0] ? 'darker than your normal' : position > BAND[1] ? 'brighter than your normal' : 'your normal';

// ---- The weight file: "SYXNET01", two lengths, a JSON header, then the numbers. ----

const SHAPE = { bins: BINS, channels: 2, stem: [32, 48, 64], d: 320, dil: [1, 2, 4, 8, 1, 2], outputs: 3 };

/** Rows of 8-bit weights, one scale per row, then one bias per row. */
interface Dense {
  w: Float32Array;
  bias: Float32Array;
}

export interface Weights {
  gain: number;
  range: number[]; // of the network's value
  input: { lowHz: number; highHz: number; floor: number; shapeGain: number; levelGain: number; peakFall: number };
  stem: { w: Float32Array; bias: Float32Array; g: Float32Array; gb: Float32Array; inputs: number; outputs: number }[];
  into: Dense;
  blocks: { dil: number; w: Float32Array; bias: Float32Array; a: Dense; b: Dense }[];
  out: Dense;
}

export function parseWeights(file: ArrayBuffer): Weights {
  const view = new DataView(file);
  const text = (from: number, length: number): string => new TextDecoder().decode(new Uint8Array(file, from, length));
  if (file.byteLength < 16 || text(0, 8) !== 'SYXNET01') throw new Error('not a weight file');
  const headerLength = view.getUint32(8, true);
  const dataLength = view.getUint32(12, true);
  if (file.byteLength !== 16 + headerLength + dataLength) throw new Error('weight file of the wrong length');
  const head = JSON.parse(text(16, headerLength));
  const { input } = head;
  if (
    JSON.stringify(head.shape) !== JSON.stringify(SHAPE) ||
    input.sampleRate !== RATE || input.hop !== HOP || input.window !== WINDOW || input.bins !== BINS
  ) {
    throw new Error('weight file of another shape');
  }

  const data = new DataView(file, 16 + headerLength);
  let at = 0;
  const floats = (n: number): Float32Array => {
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++, at += 4) out[i] = data.getFloat32(at, true);
    return out;
  };
  const dense = (inputs: number, outputs: number): Dense => {
    const scale = floats(outputs);
    const w = new Float32Array(inputs * outputs);
    for (let i = 0; i < w.length; i++) w[i] = data.getInt8(at + i) * scale[(i / inputs) | 0];
    at += Math.ceil(w.length / 4) * 4;
    return { w, bias: floats(outputs) };
  };

  let inputs = SHAPE.channels;
  let bins = BINS;
  const stem = SHAPE.stem.map((outputs) => {
    const layer = {
      w: floats(outputs * inputs * 15),
      bias: floats(outputs),
      g: floats(outputs),
      gb: floats(outputs),
      inputs,
      outputs,
    };
    inputs = outputs;
    bins = (bins + 1) >> 1;
    return layer;
  });
  const { d } = SHAPE;
  const into = dense(inputs * bins, d);
  const blocks = SHAPE.dil.map((dil) => ({ dil, w: floats(d * 5), bias: floats(d), a: dense(d, 2 * d), b: dense(d, d) }));
  const out = { w: floats(SHAPE.outputs * d), bias: floats(SHAPE.outputs) };
  if (at !== dataLength) throw new Error('weight file of another shape');
  return { gain: head.calibration.gain, range: head.outputs[0].range, input, stem, into, blocks, out };
}

// ---- Sound to 16 kHz ----

export class Resampler {
  private readonly rate: number;
  private readonly half: number; // of the filter, in input samples
  private held = new Float32Array(0); // input still needed
  private first = 0; // the input index of held[0]
  private next = 0; // the output sample to make
  private readonly taps = new Map<number, Float64Array>(); // by the output's place between two input samples

  constructor(rate: number) {
    if (rate < RATE) throw new Error('the trial needs sound of 16 kHz or more');
    this.rate = rate;
    this.half = LOWPASS_HALF_WIDTH_S * rate;
  }

  /** The output that `samples` completes; output n is the input's moment n / 16000 s, so nothing is delayed. */
  push(samples: Float32Array): Float32Array {
    if (this.rate === RATE) return samples.slice();
    const held = new Float32Array(this.held.length + samples.length);
    held.set(this.held);
    held.set(samples, this.held.length);
    const end = this.first + held.length;
    const out: number[] = [];
    for (;;) {
      const whole = Math.floor((this.next * this.rate) / RATE);
      const rest = (this.next * this.rate) % RATE;
      const reach = Math.ceil(this.half);
      if (whole + reach >= end) break;
      const taps = this.tapsAt(rest, reach);
      let sum = 0;
      // Before the first sample there was silence.
      for (let j = 0; j < taps.length; j++) sum += taps[j] * (held[whole - reach + j - this.first] ?? 0);
      out.push(sum);
      this.next++;
    }
    const keep = Math.max(this.first, Math.floor((this.next * this.rate) / RATE) - Math.ceil(this.half));
    this.held = held.slice(keep - this.first);
    this.first = keep;
    return Float32Array.from(out);
  }

  /** A Hann-windowed sinc around a point `rest` / 16000 of the way past an input sample. */
  private tapsAt(rest: number, reach: number): Float64Array {
    let taps = this.taps.get(rest);
    if (taps) return taps;
    const cutoff = LOWPASS_HZ / this.rate;
    taps = Float64Array.from({ length: 2 * reach + 1 }, (_, j) => {
      const offset = j - reach - rest / RATE;
      if (Math.abs(offset) >= this.half) return 0;
      const x = 2 * Math.PI * cutoff * offset;
      return (x === 0 ? 1 : Math.sin(x) / x) * (0.5 + 0.5 * Math.cos((Math.PI * offset) / this.half));
    });
    const gain = taps.reduce((sum, w) => sum + w, 0);
    for (let j = 0; j < taps.length; j++) taps[j] /= gain;
    this.taps.set(rest, taps);
    return taps;
  }
}

// ---- Features: per 10 ms, the shape of the spectrum's log bands and how far the level is under its falling peak. ----

/** In place, for a power of two. */
function fft(re: Float64Array, im: Float64Array, cos: Float64Array, sin: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let size = 2; size <= n; size *= 2) {
    const half = size / 2;
    const stride = n / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < half; k++) {
        const a = start + k;
        const b = a + half;
        const c = cos[k * stride];
        const s = sin[k * stride];
        const tr = re[b] * c - im[b] * s;
        const ti = re[b] * s + im[b] * c;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
      }
    }
  }
}

export interface Column {
  shape: Float32Array;
  level: number;
}

export class Features {
  private readonly input: Weights['input'];
  private readonly window = new Float32Array(WINDOW); // starts as silence
  private filled = WINDOW - HOP;
  private peak = -Infinity;
  private readonly hann = Float64Array.from({ length: WINDOW }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WINDOW));
  private readonly cos = Float64Array.from({ length: WINDOW / 2 }, (_, i) => Math.cos((-2 * Math.PI * i) / WINDOW));
  private readonly sin = Float64Array.from({ length: WINDOW / 2 }, (_, i) => Math.sin((-2 * Math.PI * i) / WINDOW));
  private readonly bands: { from: number; weights: Float64Array }[];

  constructor(input: Weights['input']) {
    this.input = input;
    const step = Math.log(input.highHz / input.lowHz) / (BINS - 1);
    const spacing = RATE / WINDOW;
    this.bands = Array.from({ length: BINS }, (_, i) => {
      const centre = input.lowHz * Math.exp(step * i);
      const width = Math.max(centre * step, spacing);
      const all = Array.from({ length: WINDOW / 2 + 1 }, (_, k) => Math.max(0, 1 - Math.abs(k * spacing - centre) / width));
      const from = all.findIndex((w) => w > 0);
      const to = all.reduce((last, w, k) => (w > 0 ? k : last), from);
      const weights = Float64Array.from(all.slice(from, to + 1));
      const sum = weights.reduce((a, b) => a + b, 0);
      return { from, weights: weights.map((w) => w / sum) };
    });
  }

  /** The columns that `samples`, at 16 kHz, completes. */
  push(samples: Float32Array): Column[] {
    const columns: Column[] = [];
    for (let at = 0; at < samples.length; ) {
      const part = samples.subarray(at, at + WINDOW - this.filled);
      this.window.set(part, this.filled);
      this.filled += part.length;
      at += part.length;
      if (this.filled < WINDOW) break;
      columns.push(this.column());
      this.window.copyWithin(0, HOP);
      this.filled -= HOP;
    }
    return columns;
  }

  private column(): Column {
    const { floor, shapeGain, levelGain, peakFall } = this.input;
    const re = Float64Array.from(this.window, (v, i) => v * this.hann[i]);
    const im = new Float64Array(WINDOW);
    fft(re, im, this.cos, this.sin);
    const logs = Float64Array.from(this.bands, ({ from, weights }) => {
      let power = floor;
      for (let j = 0; j < weights.length; j++) power += weights[j] * (re[from + j] ** 2 + im[from + j] ** 2);
      return Math.log(power);
    });
    const mean = logs.reduce((a, b) => a + b, 0) / BINS;
    this.peak = Math.max(this.peak - peakFall, mean);
    return { shape: Float32Array.from(logs, (l) => (l - mean) * shapeGain), level: Math.fround((mean - this.peak) * levelGain) };
  }
}

// ---- The network, one column at a time. It looks only at the past, so each layer keeps the little of it it reads. ----

// By a Chebyshev fit of erfc, to about 1e-7.
function erf(x: number): number {
  const z = Math.abs(x);
  const t = 1 / (1 + 0.5 * z);
  const tail =
    t *
    Math.exp(
      -z * z - 1.26551223 +
        t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 +
        t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))),
    );
  return x >= 0 ? 1 - tail : tail - 1;
}
const gelu = (x: number): number => 0.5 * x * (1 + erf(x / Math.SQRT2));

/** 5 bins by 3 columns, every 2nd bin, then each column normalised over itself. */
class Conv {
  private readonly layer: Weights['stem'][number];
  private readonly bins: number;
  private readonly dense: Dense; // one output bin's weights, in the order of `patch`
  private readonly patch: Float32Array; // [column, bin, input]: what one output bin reads
  private readonly one: Float32Array;
  // The last three columns, oldest first, with two silent bins at each side.
  private readonly past: Float32Array[];
  readonly out: Float32Array; // [bin, output]

  constructor(layer: Weights['stem'][number], bins: number) {
    this.layer = layer;
    this.bins = bins;
    const { inputs, outputs, w } = layer;
    const ordered = new Float32Array(w.length);
    for (let o = 0, i = 0; o < outputs; o++) {
      for (let c = 0; c < inputs; c++) {
        for (let q = 0; q < 5; q++) {
          for (let k = 0; k < 3; k++) ordered[o * 15 * inputs + (k * 5 + q) * inputs + c] = w[i++];
        }
      }
    }
    this.dense = { w: ordered, bias: layer.bias };
    this.patch = new Float32Array(15 * inputs);
    this.one = new Float32Array(outputs);
    this.past = [0, 1, 2].map(() => new Float32Array((bins + 4) * inputs));
    this.out = new Float32Array(((bins + 1) >> 1) * outputs);
  }

  hear(column: Float32Array): void {
    const oldest = this.past.shift()!;
    oldest.set(column, 2 * this.layer.inputs);
    this.past.push(oldest);
  }

  run(): Float32Array {
    const { inputs, outputs, g, gb } = this.layer;
    const { out, patch, one } = this;
    for (let f = 0; f < (this.bins + 1) >> 1; f++) {
      for (let k = 0, at = 0; k < 3; k++) {
        const x = this.past[k];
        for (let from = 2 * f * inputs, end = from + 5 * inputs; from < end; from++) patch[at++] = x[from];
      }
      out.set(apply(this.dense, patch, one), f * outputs);
    }
    normalise(out);
    for (let i = 0; i < out.length; i++) out[i] = gelu(out[i] * g[i % outputs] + gb[i % outputs]);
    return out;
  }
}

function normalise(x: Float32Array): void {
  let mean = 0;
  for (let i = 0; i < x.length; i++) mean += x[i];
  mean /= x.length;
  let variance = 0;
  for (let i = 0; i < x.length; i++) variance += (x[i] - mean) ** 2;
  const scale = 1 / Math.sqrt(variance / x.length + 1e-5);
  for (let i = 0; i < x.length; i++) x[i] = (x[i] - mean) * scale;
}

// Where the time goes. Four rows at once, which share each read of `x`; `out.length` is a multiple of four.
function apply({ w, bias }: Dense, x: Float32Array, out: Float32Array): Float32Array {
  const n = x.length;
  for (let r = 0; r < out.length; r += 4) {
    let a = 0;
    let b = 0;
    let c = 0;
    let d = 0;
    for (let i = 0, p = r * n, q = p + n, s = q + n, t = s + n; i < n; i++) {
      const v = x[i];
      a += w[p + i] * v;
      b += w[q + i] * v;
      c += w[s + i] * v;
      d += w[t + i] * v;
    }
    out[r] = a + bias[r];
    out[r + 1] = b + bias[r + 1];
    out[r + 2] = c + bias[r + 2];
    out[r + 3] = d + bias[r + 3];
  }
  return out;
}

export class Network {
  private readonly weights: Weights;
  private readonly convs: Conv[];
  // Each block's inputs as far back as it reaches.
  private readonly past: Float32Array[][];
  private readonly x = new Float32Array(BINS * SHAPE.channels);
  private readonly flat: Float32Array;
  private readonly h = new Float32Array(SHAPE.d);
  private readonly z = new Float32Array(SHAPE.d);
  private readonly u = new Float32Array(2 * SHAPE.d);
  private readonly gated = new Float32Array(SHAPE.d);
  private readonly add = new Float32Array(SHAPE.d);
  private columns = 0;

  constructor(weights: Weights) {
    this.weights = weights;
    let bins = BINS;
    this.convs = weights.stem.map((layer) => {
      const conv = new Conv(layer, bins);
      bins = (bins + 1) >> 1;
      return conv;
    });
    this.flat = new Float32Array(this.convs[2].out.length);
    this.past = weights.blocks.map(({ dil }) => Array.from({ length: 4 * dil + 1 }, () => new Float32Array(SHAPE.d)));
  }

  /**
   * An answer for every second column, the first included: ln of the formants' place, up being a smaller voice. The
   * file's other two outputs, how sure the network is, are not computed.
   */
  hear({ shape, level }: Column): number | null {
    const { x, convs, flat, h, z, u, gated, add } = this;
    for (let f = 0; f < BINS; f++) {
      x[2 * f] = shape[f];
      x[2 * f + 1] = level;
    }
    const [first, second, third] = convs;
    first.hear(x);
    second.hear(first.run());
    if (this.columns++ % 2) return null;
    third.hear(second.run());
    const y = third.run();
    const channels = SHAPE.stem[2];
    const bins = y.length / channels;
    for (let f = 0; f < bins; f++) for (let c = 0; c < channels; c++) flat[c * bins + f] = y[f * channels + c];
    apply(this.weights.into, flat, h);

    this.weights.blocks.forEach(({ dil, w, bias, a, b }, n) => {
      const past = this.past[n];
      const newest = past.shift()!;
      newest.set(h);
      past.push(newest);
      z.set(bias);
      for (let j = 0; j < 5; j++) {
        const then = past[j * dil];
        for (let i = 0; i < z.length; i++) z[i] += then[i] * w[5 * i + j];
      }
      normalise(z);
      apply(a, z, u);
      for (let i = 0; i < gated.length; i++) gated[i] = u[i] / (1 + Math.exp(-u[z.length + i]));
      apply(b, gated, add);
      for (let i = 0; i < h.length; i++) h[i] += add[i];
    });
    z.set(h);
    normalise(z);
    const { w, bias } = this.weights.out;
    let value = bias[0];
    for (let i = 0; i < z.length; i++) value += w[i] * z[i];
    return value;
  }
}

/** 16 kHz sound in, an answer every 20 ms out. */
export class SizeNet {
  private readonly features: Features;
  private readonly network: Network;

  constructor(weights: Weights) {
    this.features = new Features(weights.input);
    this.network = new Network(weights);
  }

  push(samples: Float32Array): number[] {
    return this.features.push(samples).flatMap((column) => this.network.hear(column) ?? []);
  }
}

// ---- The live line: the mean of the latest steps of voice. Your normal: the mean of the first ones. ----

export class LiveLine {
  private readonly gain: number;
  private readonly range: number[];
  private steps: { t: number; value: number }[] = [];
  private learned = { sum: 0, steps: 0 };

  constructor(gain: number, range: number[]) {
    this.gain = gain;
    this.range = range;
  }

  /** A step of voice ending at `t` seconds. A silence as long as the app forgets after empties the line. */
  push(t: number, value: number): void {
    const [low, high] = this.range;
    const clipped = Math.max(low, Math.min(high, value));
    const last = this.steps[this.steps.length - 1];
    if (last && t - last.t > MEDIAN_FORGET_AFTER_S) this.steps = [];
    this.steps.push({ t, value: clipped });
    if (this.steps.length > LINE_STEPS) this.steps.shift();
    if (this.learned.steps < NORMAL_STEPS) {
      this.learned.sum += clipped;
      this.learned.steps++;
    }
  }

  /** In ln x 100; up is smaller. */
  value(): number | null {
    if (this.steps.length < LINE_MIN_STEPS) return null;
    return (100 * this.gain * this.steps.reduce((sum, s) => sum + s.value, 0)) / this.steps.length;
  }

  /** Your normal voice, in the line's units, once enough of it has been heard. */
  get normal(): number | null {
    const { sum, steps } = this.learned;
    return steps < NORMAL_STEPS ? null : (100 * this.gain * sum) / steps;
  }

  /** Learns your normal again from the voice that comes next; the line goes on. */
  relearn(): void {
    this.learned = { sum: 0, steps: 0 };
  }
}

/** Follows a session: it hears the same sound as the analyzer, and takes from its frames which moments are voice. */
export class SizeTrial {
  private readonly resampler: Resampler;
  private readonly net: SizeNet;
  private readonly line: LiveLine;
  private readonly waiting: { frame: number; t: number; value: number }[] = []; // steps whose frame is not out yet
  private steps = 0;

  constructor(weights: Weights, sampleRate: number) {
    this.resampler = new Resampler(sampleRate);
    this.net = new SizeNet(weights);
    this.line = new LiveLine(weights.gain, weights.range);
  }

  hear(samples: Float32Array): void {
    for (const value of this.net.push(this.resampler.push(samples))) {
      const t = STEP_END_S + this.steps++ * STEP_S;
      const frame = Math.max(0, Math.round((t - MIDDLE_S - RESONANCE_WINDOW_S / 2) / PITCH_STEP_S));
      this.waiting.push({ frame, t, value });
    }
  }

  get learned(): boolean {
    return this.line.normal !== null;
  }

  relearn(): void {
    this.line.relearn();
  }

  /** The frames again, with the position against your normal (0 dark to 100 bright) in place of the resonance. */
  judge(frames: Frame[]): Frame[] {
    return frames.map((f) => {
      const index = Math.round((f.t - RESONANCE_WINDOW_S / 2) / PITCH_STEP_S);
      while (this.waiting.length && this.waiting[0].frame <= index) {
        const { frame, t, value } = this.waiting.shift()!;
        if (f.voiced && frame === index) this.line.push(t, value);
      }
      const { normal } = this.line;
      const line = f.voiced ? this.line.value() : null;
      return { ...f, resonance: line === null || normal === null ? null : positionFrom(line, normal) };
    });
  }
}
