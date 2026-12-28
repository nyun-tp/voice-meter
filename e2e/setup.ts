import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { synthVoice, tube } from '../test/synth';
import { writeWav } from '../test/wav';
import { VOICES, wavPath } from './voices';

export default function setup(): void {
  const sampleRate = 48000;
  for (const [name, { f0, spacing }] of Object.entries(VOICES)) {
    const path = wavPath(name as keyof typeof VOICES);
    mkdirSync(dirname(path), { recursive: true });
    const voice = synthVoice({ f0, formants: tube(spacing), seconds: 6, sampleRate, glideSemitones: 2 });
    writeWav(path, voice, sampleRate);
  }
}
