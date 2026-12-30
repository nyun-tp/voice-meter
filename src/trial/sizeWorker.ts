// The ?size trial's worker: the normal worker's frames, unchanged, and then the network's reading of the same sound.
import { Analyzer } from '../analysis/analyzer';
import type { Frame, FromWorker, ToWorker } from '../types';
import { parseWeights, SizeTrial, WEIGHTS_PATH } from './sizeNet';

export type FromTrial = { type: 'size'; points: Frame[] } | { type: 'size'; missing: true };

let analyzer: Analyzer | undefined;
let trial: SizeTrial | undefined;
let missing = false;
// What was heard while the weights were on their way.
let early: { samples: Float32Array; frames: Frame[] }[] = [];

function read(samples: Float32Array, frames: Frame[]): void {
  trial!.hear(samples);
  if (frames.length) self.postMessage({ type: 'size', points: trial!.judge(frames) } satisfies FromTrial);
}

async function load(sampleRate: number): Promise<void> {
  try {
    const response = await fetch(import.meta.env.BASE_URL + WEIGHTS_PATH);
    if (!response.ok) throw new Error(`weights: ${response.status}`);
    trial = new SizeTrial(parseWeights(await response.arrayBuffer()), sampleRate);
  } catch {
    missing = true;
    early = [];
    self.postMessage({ type: 'size', missing: true } satisfies FromTrial);
    return;
  }
  for (const { samples, frames } of early) read(samples, frames);
  early = [];
}

// The page starts one worker per session, so there is one start.
self.onmessage = ({ data }: MessageEvent<ToWorker>) => {
  if (data.type === 'start') {
    analyzer = new Analyzer(data.sampleRate, data.micSampleRate);
    void load(data.sampleRate);
    return;
  }
  if (!analyzer) return;
  if (data.type === 'gate') {
    analyzer.gate = data.db;
    return;
  }
  const frames = analyzer.push(data.samples);
  const { level, auto } = analyzer;
  if (frames.length) self.postMessage({ type: 'frames', frames, level, auto } satisfies FromWorker);
  if (trial) read(data.samples, frames);
  else if (!missing) early.push({ samples: data.samples, frames });
};
