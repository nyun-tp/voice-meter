import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { roomNoise, synthVoice, tube } from '../test/synth';
import { writeWav } from '../test/wav';
import { VOICES, wavPath } from './voices';

export default function setup(): void {
  const sampleRate = 48000;
  for (const [name, { spacing, ...source }] of Object.entries(VOICES)) {
    const path = wavPath(name as keyof typeof VOICES);
    mkdirSync(dirname(path), { recursive: true });
    const say = (seconds: number, more = {}) =>
      synthVoice({ ...source, ...more, formants: tube(spacing), seconds, sampleRate, glideSemitones: 2 });
    let voice = say(6);
    if (name === 'fading' || name === 'buried') {
      // 1 s of the room alone, so that the app can learn it.
      voice = roomNoise({ peaks: [600, 1700, 2800, 4000], seconds: 17, sampleRate, rms: 0.003 });
      const quiet = say(12, { tiltDbPerOctave: -18 }).map((v) => v * 0.1);
      [...(name === 'fading' ? say(4) : []), ...quiet].forEach((v, i) => (voice[sampleRate + i] += v));
    }
    writeWav(path, voice, sampleRate);
  }
}
