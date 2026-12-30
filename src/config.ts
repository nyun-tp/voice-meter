// Every tunable number lives here.

// Resonance: formants by Burg linear prediction.
export const RESONANCE_WINDOW_S = 0.05;
// The highest frequency the formant finder models; LPC_ORDER / 2 formants are expected below it.
export const RESONANCE_CEILING_HZ = 5250;
export const RESONANCE_SAMPLE_RATE = 2 * RESONANCE_CEILING_HZ;
// Lower input rates cannot fill the band up to the ceiling, so no formants are reported.
export const RESONANCE_MIN_SAMPLE_RATE = RESONANCE_SAMPLE_RATE;
export const RESONANCE_LOWPASS_HZ = (RESONANCE_CEILING_HZ * 21) / 22;
export const RESONANCE_LOWPASS_HALF_WIDTH_S = 0.002;
export const LPC_ORDER = 10;
export const FORMANT_MIN_HZ = 90;
export const FORMANT_MAX_HZ = (RESONANCE_CEILING_HZ * 10) / 11;
// Below about 1000, real F2s are dropped and F3 is counted as F2; from about 1500, spurious poles count as F1.
export const FORMANT_MAX_BANDWIDTH_HZ = 1200;
export const FORMANT_WEIGHTS = [0.5, 0.5, 1, 1]; // F1 to F4
export const F3_F4_MAX_DISAGREEMENT = 0.2;

// Size is read only from windows where the voice stands above the room around F3 and around F4. In a light or quiet
// voice those two sink under the room's own noise, and the formant finder then reads the room instead of the voice.
export const SIZE_BANDS_HZ = [[2000, 3200], [3200, 4800]]; // where F3 and F4 are looked for
export const SIZE_ABOVE_ROOM_DB = 5; // how far over the room each band must be: less lets the room's formants in
export const SIZE_ROOM_PERCENTILE = 0.3; // the room's level: low enough that breaths and consonants do not raise it
export const SIZE_ROOM_WINDOWS = 60; // latest windows without voice that the room is learned from, so it can change
export const SIZE_ROOM_MIN_WINDOWS = 8; // until this many are heard every window counts, as too little is known
export const SIZE_READINGS = 40; // size is the median of this many of the latest readings, to follow a change
export const SIZE_REACH_S = 1.5; // of voice they may come from: any longer and an old size stays on after the voice has changed
export const SIZE_MIN_READINGS = 8; // fewer is no size: few windows from a marginal voice scatter widely
export const SIZE_KEEP_READINGS = 2; // but a shown size stays with this few, or a voice at the gate's edge blinks
// The screen says size cannot be read after this much voice without it,
export const SIZE_LOST_S = 1.5;
export const SIZE_LOST_PAUSE_S = 5; // and stops saying so in a silence this long; shorter pauses must not blink it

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

// The mic level bar, bottom and top in dBFS, which is also where the user's own line can be set.
export const MIC_BAR_DBFS = [-80, 0];
export const UNHEARD_AFTER_S = 5; // of sound under the user's line before the screen says so

// Weight gives no reading below this F1 to pitch ratio: F1 then sits among the two harmonics being compared,
// where a small error in F1 or its width moves the result so far that it can come out reversed.
export const WEIGHT_MIN_F1_PER_PITCH = 2.5;

// Intonation: distance between two percentiles of the voiced pitches.
export const SWING_PERCENTILES = [0.1, 0.9];
export const SWING_MIN_VALUES = 40;

// The frame stream, one frame per PITCH_STEP_S. Frame values look back this far.
export const MEDIAN_WINDOW_S = 2; // resonance and weight: this much voice, however long the pauses in it
export const MEDIAN_MIN_VALUES = 5; // single windows can be off by a third
// A silence longer than this empties those 2 s, and the next values wait for this many readings.
export const MEDIAN_FORGET_AFTER_S = 5;
export const MEDIAN_MIN_VALUES_AFTER_FORGET = 20;
export const INTONATION_WINDOW_S = 10; // of listening, pauses included

// Scoring, from 0 (masculine) to 100 (feminine): [value, score] points by ascending value, flat past the ends.
// The ends of intonation are wide, so that normal talking does not read as flat, and so is the light end of weight, so
// that light voices do not sit past the top; both checked against 40 public audiobook readers. The rest of weight is by
// choice: 2 dB is the heaviest it goes, under 5 dB reads heavy, 5 to 9 medium, and above that light.
// The small end of size is by choice too: at 1230 Hz, so that a small voice sits near it.
export const SCORE_POINTS = {
  pitch: [[85, 0], [145, 40], [175, 60], [235, 100]], // Hz
  resonance: [[955, 0], [1230, 100]], // formant spacing, Hz
  intonation: [[1, 0], [6, 60], [13, 100]], // semitones
  weight: [[2, 0], [5, 40], [9, 60], [18, 100]], // H1*-H2*, dB: heavy to light
};
// Scores from the first to the second, both included, are androgynous.
export const ANDROGYNOUS_SCORES = [40, 60];
// Lowest pitch in Hz of each sub-range above bass.
export const SUB_RANGE_FROM_HZ = { baritone: 100, tenor: 125, alto: 160, soprano: 210 };

// The meter: each measure's share of the blend. A missing weight's share goes to the other two;
// a frame without size is left out altogether.
// Intonation is charted but not blended: in our tests it did not tell voices labelled female from voices labelled male.
export const METER_SHARES = { pitch: 45, resonance: 45, weight: 10 };
export const METER_FRAMES = 120; // voiced frames with a size, averaged
export const METER_MIN_FRAMES = 40; // with pitch and resonance, before the first reading
export const HOLD_AFTER_S = 0.3; // of silence the charts' smoothed lines break; of silence or voice without size the meter holds

// How strongly things are drawn, from 0 to 1.
export const BAND_ALPHA = 0.38; // zone bands behind the charts
export const HELD_ALPHA = 0.6; // the meter's heart, dots and lines while it holds

// Charts.
export const CHART_SECONDS = 10;
export const CHART_PITCH_HZ = [80, 300]; // bottom and top, on a log scale
// Other charts reach this far past their score 0 and score 100 values, as a share of the distance between them.
export const CHART_MARGIN = 0.15;
// The pitch line crosses this many missing frames. The smoothed lines and the live heart wait HOLD_AFTER_S instead.
export const BRIDGE_FRAMES = 2;

// Fullness map. A voice whose weight and size positions (0 to 100) differ by more than this is over- or underfull.
export const FULLNESS_OFF = 20;
export const TRAIL_SECONDS = 3; // of the map's fading trail

// Screen.
export const TEXT_REFRESH_MS = 250; // text, and with reduced motion the drawings too
export const FONT_WAIT_MS = 1000; // drawing waits this long at most for the font
export const PRESS_DEBOUNCE_MS = 500; // a second press this soon is the same tap
export const RESUME_WAIT_MS = 2000; // Start waits this long at most for audio to resume

// Clips.
export const CLIP_MAX_SECONDS = 60; // recording finishes by itself
export const CLIP_MIN_SECONDS = 1; // anything shorter is not kept
export const CLIP_NOTE_MAX_LENGTH = 500;
export const CLIP_NEAR_PX = 200; // a listed clip this close to the screen has its sound loaded
export const DOWNLOAD_URL_LIFE_MS = 60_000; // Safari reads a download's blob URL after the click
