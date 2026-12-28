import FFT from 'fft.js';
import { WEIGHT_HIGH_TO_HZ, WEIGHT_LOW_FROM_HZ, WEIGHT_SPLIT_HZ } from '../config';

// Built once per window length, which stays the same from call to call.
function prepare(length: number) {
  const size = 2 ** Math.ceil(Math.log2(length));
  const fft = new FFT(size);
  return {
    length,
    size,
    fft,
    hann: Float64Array.from({ length }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (length - 1))),
    input: new Float64Array(size), // zero past `length`
    spectrum: fft.createComplexArray(),
  };
}
let cache: ReturnType<typeof prepare> | undefined;

/** Energy from 1 to 5 kHz relative to 50 Hz to 1 kHz, in dB; null for silence or a rate that cannot hold 5 kHz. */
export function bandBalance(window: Float32Array, sampleRate: number): number | null {
  if (sampleRate < 2 * WEIGHT_HIGH_TO_HZ) return null;
  if (cache?.length !== window.length) cache = prepare(window.length);
  const { size, fft, hann, input, spectrum } = cache;
  for (let i = 0; i < window.length; i++) input[i] = window[i] * hann[i];
  fft.realTransform(spectrum, input);
  const binHz = sampleRate / size;
  let low = 0;
  let high = 0;
  for (let k = Math.ceil(WEIGHT_LOW_FROM_HZ / binHz); k * binHz <= WEIGHT_HIGH_TO_HZ; k++) {
    const energy = spectrum[2 * k] ** 2 + spectrum[2 * k + 1] ** 2;
    if (k * binHz < WEIGHT_SPLIT_HZ) low += energy;
    else high += energy;
  }
  return low > 0 && high > 0 ? 10 * Math.log10(high / low) : null;
}
