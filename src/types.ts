export type MicError = 'denied' | 'no-mic' | 'unsupported';
export type StopReason = 'user' | 'hidden' | 'interrupted' | 'unplugged';
export type Measure = 'pitch' | 'resonance' | 'intonation' | 'weight';
export type Zone = 'masculine' | 'androgynous' | 'feminine';

// All four values are null when voiced is false.
export interface Frame {
  t: number; // seconds since start, from the sample count
  voiced: boolean;
  pitch: number | null; // Hz
  resonance: number | null; // Hz spacing, median of up to 40 readings clear of the room, from the last 1.5 s of voice
  intonation: number | null; // semitones over the last 10 s
  weight: number | null; // H1*-H2* in dB, median of the last 2 s of voice since any silence over 5 s; higher is lighter
}
export interface MeterReading {
  status: 'waiting' | 'live' | 'held';
  position: number | null; // 0..100, for drawing only
  zone: Zone | null;
  markers: Partial<Record<Measure, number>>; // only measures that are ready
}
export type ToWorker =
  | { type: 'start'; sampleRate: number; micSampleRate: number }
  | { type: 'samples'; samples: Float32Array }
  | { type: 'gate'; db: number | null }; // null is automatic
// `level` is the newest window's, in dBFS, as the speech gate judged it; `auto` the automatic threshold for it.
export type FromWorker = { type: 'frames'; frames: Frame[]; level: number; auto: number };
