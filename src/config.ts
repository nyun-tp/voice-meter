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
