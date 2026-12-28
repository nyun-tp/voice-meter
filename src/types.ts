export type MicError = 'denied' | 'no-mic' | 'unsupported';
export type StopReason = 'user' | 'hidden' | 'interrupted' | 'unplugged';
export type Measure = 'pitch' | 'resonance' | 'intonation' | 'weight';
export type Zone = 'masculine' | 'androgynous' | 'feminine';

// All four values are null when voiced is false.
export interface Frame {
  t: number; // seconds since start, from the sample count
  voiced: boolean;
  pitch: number | null; // Hz
  resonance: number | null; // Hz spacing, median of the last 1 s since any long silence
  intonation: number | null; // semitones over the last 5 s
  weight: number | null; // dB, median of the last 1 s since any long silence
}
export interface MeterReading {
  status: 'waiting' | 'live' | 'held';
  position: number | null; // 0..100, for drawing only
  zone: Zone | null;
  markers: Partial<Record<Measure, number>>; // only measures that are ready
}
export type ToWorker = { type: 'start'; sampleRate: number; micSampleRate: number } | { type: 'samples'; samples: Float32Array };
export type FromWorker = { type: 'frames'; frames: Frame[] };
