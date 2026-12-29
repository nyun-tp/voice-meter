import {
  F3_F4_MAX_DISAGREEMENT,
  FORMANT_MAX_BANDWIDTH_HZ,
  FORMANT_MAX_HZ,
  FORMANT_MIN_HZ,
  FORMANT_WEIGHTS,
  LPC_ORDER,
  RESONANCE_LOWPASS_HALF_WIDTH_S,
  RESONANCE_LOWPASS_HZ,
  RESONANCE_MIN_SAMPLE_RATE,
  RESONANCE_SAMPLE_RATE,
  SIZE_BANDS_HZ,
} from '../config';

export { RESONANCE_WINDOW_S } from '../config';

type Tap = { first: number; weights: Float64Array };

// Low-pass and resample in one pass: a Hann-windowed sinc evaluated at each output time.
function resamplingTaps(length: number, sampleRate: number): Tap[] {
  const ratio = sampleRate / RESONANCE_SAMPLE_RATE;
  const half = RESONANCE_LOWPASS_HALF_WIDTH_S * sampleRate;
  const cutoff = RESONANCE_LOWPASS_HZ / sampleRate;
  return Array.from({ length: Math.floor(length / ratio) }, (_, n) => {
    const centre = n * ratio;
    const first = Math.max(0, Math.ceil(centre - half));
    const weights = new Float64Array(Math.min(length - 1, Math.floor(centre + half)) - first + 1);
    let gain = 0;
    for (let j = 0; j < weights.length; j++) {
      const offset = first + j - centre;
      const x = 2 * Math.PI * cutoff * offset;
      weights[j] = (x === 0 ? 1 : Math.sin(x) / x) * (0.5 + 0.5 * Math.cos((Math.PI * offset) / half));
      gain += weights[j];
    }
    return { first, weights: weights.map((w) => w / gain) };
  });
}

// The taps depend only on window length and rate, which stay the same from call to call.
let cache = { key: '', taps: [] as Tap[] };

function resample(input: Float32Array, sampleRate: number): Float64Array {
  const key = `${input.length}@${sampleRate}`;
  if (cache.key !== key) cache = { key, taps: resamplingTaps(input.length, sampleRate) };
  return Float64Array.from(cache.taps, ({ first, weights }) => {
    let sum = 0;
    for (let j = 0; j < weights.length; j++) sum += weights[j] * input[first + j];
    return sum;
  });
}

// Pre-emphasis by the frame's own one-step correlation, which flattens its tilt, then Praat's Gaussian window.
function shape(x: Float64Array): void {
  let energy = 0;
  let cross = 0;
  for (let i = 1; i < x.length; i++) {
    energy += x[i] * x[i];
    cross += x[i] * x[i - 1];
  }
  const alpha = energy > 0 ? cross / energy : 0;
  for (let i = x.length - 1; i > 0; i--) x[i] -= alpha * x[i - 1];
  const middle = (x.length - 1) / 2;
  const edge = Math.exp(-12);
  for (let i = 0; i < x.length; i++) {
    const d = (i - middle) / (x.length + 1);
    x[i] *= (Math.exp(-48 * d * d) - edge) / (1 - edge);
  }
}

// Burg linear prediction: returns [1, a1, ..., a_order], or null if there is no signal.
function burg(x: Float64Array, order: number): Float64Array | null {
  const forward = x.slice();
  const backward = x.slice();
  const a = new Float64Array(order + 1);
  a[0] = 1;
  for (let m = 1; m <= order; m++) {
    let cross = 0;
    let energy = 0;
    for (let i = m; i < x.length; i++) {
      cross += forward[i] * backward[i - 1];
      energy += forward[i] ** 2 + backward[i - 1] ** 2;
    }
    if (!(energy > 0)) return null;
    const k = (-2 * cross) / energy;
    for (let i = x.length - 1; i >= m; i--) {
      const f = forward[i];
      const b = backward[i - 1];
      forward[i] = f + k * b;
      backward[i] = b + k * f;
    }
    for (let i = 1; i <= m >> 1; i++) {
      const low = a[i];
      const high = a[m - i];
      a[i] = low + k * high;
      if (i !== m - i) a[m - i] = high + k * low;
    }
    a[m] = k;
  }
  return a;
}

// Durand-Kerner: all complex roots of the monic polynomial a[0] z^n + ... + a[n].
function roots(a: Float64Array): { re: Float64Array; im: Float64Array } {
  const n = a.length - 1;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const angle = (2 * Math.PI * i) / n + 0.4; // off the real axis, so conjugates can separate
    re[i] = 0.9 * Math.cos(angle);
    im[i] = 0.9 * Math.sin(angle);
  }
  for (let iteration = 0; iteration < 200; iteration++) {
    let largest = 0;
    for (let i = 0; i < n; i++) {
      let pr = 1;
      let pi = 0;
      for (let k = 1; k <= n; k++) {
        const next = pr * re[i] - pi * im[i] + a[k];
        pi = pr * im[i] + pi * re[i];
        pr = next;
      }
      let qr = 1;
      let qi = 0;
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        const dr = re[i] - re[j];
        const di = im[i] - im[j];
        const next = qr * dr - qi * di;
        qi = qr * di + qi * dr;
        qr = next;
      }
      const scale = qr * qr + qi * qi;
      const stepRe = (pr * qr + pi * qi) / scale;
      const stepIm = (pi * qr - pr * qi) / scale;
      re[i] -= stepRe;
      im[i] -= stepIm;
      largest = Math.max(largest, Math.abs(stepRe) + Math.abs(stepIm));
    }
    if (largest < 1e-10) break;
  }
  return { re, im };
}

// Up to four formant frequencies in ascending Hz.
export function findFormants(window: Float32Array, sampleRate: number): number[] {
  if (sampleRate < RESONANCE_MIN_SAMPLE_RATE) return [];
  const x = resample(window, sampleRate);
  shape(x);
  const a = burg(x, LPC_ORDER);
  if (!a) return [];
  const { re, im } = roots(a);
  const formants: number[] = [];
  for (let i = 0; i < re.length; i++) {
    if (!(im[i] > 0)) continue;
    const frequency = (Math.atan2(im[i], re[i]) * RESONANCE_SAMPLE_RATE) / (2 * Math.PI);
    const bandwidth = (-Math.log(Math.hypot(re[i], im[i])) * RESONANCE_SAMPLE_RATE) / Math.PI;
    if (frequency >= FORMANT_MIN_HZ && frequency <= FORMANT_MAX_HZ && bandwidth < FORMANT_MAX_BANDWIDTH_HZ) {
      formants.push(frequency);
    }
  }
  return formants.sort((p, q) => p - q).slice(0, FORMANT_WEIGHTS.length);
}

let waves = { length: 0, bands: [] as Float64Array[][] };

/** Level in dB around F3 and around F4, for telling voice from room. */
export function sizeBandLevels(window: Float32Array, sampleRate: number): number[] {
  const x = resample(window, sampleRate);
  if (waves.length !== x.length) {
    const step = RESONANCE_SAMPLE_RATE / x.length;
    const wave = (hz: number, shift: number): Float64Array =>
      Float64Array.from(x, (_, i) => (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (x.length - 1))) * Math.cos((2 * Math.PI * hz * i) / RESONANCE_SAMPLE_RATE - shift));
    waves = {
      length: x.length,
      bands: SIZE_BANDS_HZ.map(([from, to]) =>
        Array.from({ length: Math.floor((to - from) / step) }, (_, k) => [wave(from + k * step, 0), wave(from + k * step, Math.PI / 2)]).flat(),
      ),
    };
  }
  return waves.bands.map((band) => {
    let power = 0;
    for (const w of band) {
      let sum = 0;
      for (let i = 0; i < x.length; i++) sum += w[i] * x[i];
      power += sum * sum;
    }
    return 10 * Math.log10(power / band.length + 1e-12);
  });
}

// Formant spacing: weighted least-squares line through zero over F(i) = spacing * (i - 0.5).
export function formantSpacing(formants: number[]): number | null {
  const [, , f3, f4] = formants;
  if (f3 === undefined) return null;
  if (f4 !== undefined) {
    const third = f3 / 2.5;
    const fourth = f4 / 3.5;
    if (Math.abs(third - fourth) > (F3_F4_MAX_DISAGREEMENT * (third + fourth)) / 2) return null;
  }
  let numerator = 0;
  let denominator = 0;
  formants.slice(0, FORMANT_WEIGHTS.length).forEach((frequency, i) => {
    numerator += FORMANT_WEIGHTS[i] * frequency * (i + 0.5);
    denominator += FORMANT_WEIGHTS[i] * (i + 0.5) ** 2;
  });
  return numerator / denominator;
}
