// Source-filter voice: harmonics with a sloped spectrum, one resonator per formant, lip radiation.
const BANDWIDTHS = [80, 90, 120, 175, 250];
const GLIDE_HZ = 0.5;

export function synthVoice(o: {
  f0: number;
  formants: number[];
  seconds: number;
  sampleRate: number;
  glideSemitones?: number; // slow sine, total swing; default 0
  tiltDbPerOctave?: number; // source slope; default -12
  h1Db?: number; // gain on the first harmonic: up is breathier, down is more pressed
  trebleDbPerOctave?: number; // slope added above 1 kHz, as a microphone would
}): Float32Array {
  const { f0, formants, seconds, sampleRate, glideSemitones = 0, tiltDbPerOctave = -12 } = o;
  const { h1Db = 0, trebleDbPerOctave = 0 } = o;
  const exponent = tiltDbPerOctave / (20 * Math.log10(2));
  const amplitudes = Array.from({ length: Math.ceil(sampleRate / 2 / f0) }, (_, k) => {
    const gainDb = (k === 0 ? h1Db : 0) + trebleDbPerOctave * Math.log2(Math.max((k + 1) * f0, 1000) / 1000);
    return (k + 1) ** exponent * 10 ** (gainDb / 20);
  });
  const signal = new Float64Array(Math.round(seconds * sampleRate));
  let phase = 0;
  for (let i = 0; i < signal.length; i++) {
    const semitones = (glideSemitones / 2) * Math.sin((2 * Math.PI * GLIDE_HZ * i) / sampleRate);
    const f = f0 * 2 ** (semitones / 12);
    phase = (phase + (2 * Math.PI * f) / sampleRate) % (2 * Math.PI);
    for (let k = 1; k <= amplitudes.length && k * f < sampleRate / 2; k++) {
      signal[i] += amplitudes[k - 1] * Math.sin(k * phase);
    }
  }
  formants.forEach((frequency, n) => {
    const radius = Math.exp((-Math.PI * (BANDWIDTHS[n] ?? 250)) / sampleRate);
    const b = 2 * radius * Math.cos((2 * Math.PI * frequency) / sampleRate);
    const c = -radius * radius;
    for (let i = 0, y1 = 0, y2 = 0; i < signal.length; i++) {
      const y = (1 - b - c) * signal[i] + b * y1 + c * y2;
      y2 = y1;
      y1 = y;
      signal[i] = y;
    }
  });
  // Lip radiation is a first difference; the result is scaled to a 0.5 peak.
  const out = new Float32Array(signal.length);
  let peak = 0;
  for (let i = 0; i < out.length; i++) {
    out[i] = signal[i] - (signal[i - 1] ?? 0);
    peak = Math.max(peak, Math.abs(out[i]));
  }
  return out.map((v) => (v / peak) * 0.5);
}

export const tube = (spacing: number): number[] => [0.5, 1.5, 2.5, 3.5, 4.5].map((n) => n * spacing);

/** A room's own background sound: seeded white noise through resonators, at `rms`. */
export function roomNoise(o: { peaks: number[]; seconds: number; sampleRate: number; rms: number }): Float32Array {
  const signal = new Float64Array(Math.round(o.seconds * o.sampleRate));
  let seed = 1;
  for (let i = 0; i < signal.length; i++) {
    seed = (seed * 48271) % 2147483647;
    signal[i] = seed / 2147483647 - 0.5;
  }
  for (const frequency of o.peaks) {
    const radius = Math.exp((-Math.PI * 300) / o.sampleRate);
    const b = 2 * radius * Math.cos((2 * Math.PI * frequency) / o.sampleRate);
    const c = -radius * radius;
    for (let i = 0, y1 = 0, y2 = 0; i < signal.length; i++) {
      const y = (1 - b - c) * signal[i] + b * y1 + c * y2;
      y2 = y1;
      y1 = y;
      signal[i] = y;
    }
  }
  const scale = o.rms / Math.sqrt(signal.reduce((sum, v) => sum + v * v, 0) / signal.length);
  return Float32Array.from(signal, (v) => v * scale);
}
