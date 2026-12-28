// Every tunable number lives here.

// Resonance: formants by Burg linear prediction.
export const RESONANCE_WINDOW_S = 0.05;
export const RESONANCE_SAMPLE_RATE = 11000;
// Lower input rates cannot hold F4 (above 4 kHz), so no formants are reported.
export const RESONANCE_MIN_SAMPLE_RATE = 11000;
export const RESONANCE_LOWPASS_HZ = 5250;
export const RESONANCE_LOWPASS_HALF_WIDTH_S = 0.002;
export const PREEMPHASIS_FROM_HZ = 50;
export const LPC_ORDER = 10;
export const FORMANT_MIN_HZ = 90;
export const FORMANT_MAX_HZ = 5000;
// Below about 1000, real F2s are dropped and F3 is counted as F2; from about 1500, spurious poles count as F1.
export const FORMANT_MAX_BANDWIDTH_HZ = 1200;
export const FORMANT_WEIGHTS = [0.5, 0.5, 1, 1]; // F1 to F4
export const F3_F4_MAX_DISAGREEMENT = 0.2;

// Pitch and the speech gate.
export const PITCH_WINDOW_S = 0.03;
export const PITCH_STEP_S = 0.025; // between reads
export const PITCH_MIN_HZ = 65; // above 60 Hz mains hum
export const PITCH_MAX_HZ = 500;
// The detector reads a low-passed copy of the window; the level gate reads the window itself.
export const PITCH_LOWPASS_HZ = 1000;
export const PITCH_MIN_CLARITY = 0.6;
// Speech is this far above the noise floor: a low percentile of recent window levels, kept within limits.
export const SPEECH_ABOVE_FLOOR_DB = 10;
// Known limit: a held note under -40 dBFS with no pauses is gated after about 2.5 s.
export const FLOOR_HISTORY_S = 10;
export const FLOOR_PERCENTILE = 0.1;
export const FLOOR_MIN_DBFS = -80;
export const FLOOR_MAX_DBFS = -50;
// The level history starts filled with this much of this level.
export const FLOOR_START_DBFS = -60;
export const FLOOR_START_S = 0.25;
export const OCTAVE_JUMP_SEMITONES = 10;
