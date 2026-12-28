// The ?debug panel's figures. Kept in memory only, and gathered only when asked for.
import { MicFailure, type MicInfo } from '../audio/mic';
import { RESONANCE_WINDOW_S } from '../config';
import type { StopReason } from '../types';

export const DEBUG = new URLSearchParams(location.search).has('debug');

const SECOND_MS = 1000;

export class Probe {
  private info: MicInfo | null = null;
  private lock: WakeLockSentinel | null = null;
  private error = 'none';
  private lastStop = 'none';
  private received = 0; // samples this session
  private arrived = 0; // when the newest batch of them did
  private levels: { at: number; squares: number; count: number }[] = [];
  private draws: number[] = [];
  private age: number | null = null;

  started(): void {
    this.info = null;
    this.lock = null;
    this.error = 'none';
    this.received = 0;
    this.levels = [];
    this.age = null;
  }

  opened(info: MicInfo): void {
    // Testers share screenshots of this, so the ids that name their devices are left out.
    const { deviceId: _device, groupId: _group, ...settings } = info.settings;
    this.info = { ...info, settings };
  }

  locked(lock: WakeLockSentinel): void {
    this.lock = lock;
  }

  heard(samples: Float32Array): void {
    this.arrived = performance.now();
    this.received += samples.length;
    let squares = 0;
    for (const sample of samples) squares += sample * sample;
    this.levels.push({ at: this.arrived, squares, count: samples.length });
    while (this.levels[0].at <= this.arrived - SECOND_MS) this.levels.shift();
  }

  /** A frame was drawn; `newest` is the time of the latest analysis frame on it. */
  drew(newest: number | undefined): void {
    const now = performance.now();
    this.draws.push(now);
    while (this.draws[0] <= now - SECOND_MS) this.draws.shift();
    if (newest === undefined || !this.info) return;
    // The frame's window ends half a window after its time; the newest sample is taken to be as old as its batch.
    const behind = this.received / this.info.sampleRate - (newest + RESONANCE_WINDOW_S / 2);
    this.age = now - this.arrived + behind * SECOND_MS;
  }

  stopped(reason: StopReason): void {
    this.lastStop = reason;
  }

  failed(failure: unknown): void {
    const cause = failure instanceof MicFailure ? (failure.cause ?? failure) : failure;
    this.error = cause instanceof Error || cause instanceof DOMException ? `${cause.name}: ${cause.message}` : String(cause);
  }

  report(state: string): string {
    const since = performance.now() - SECOND_MS;
    const recent = this.levels.filter((l) => l.at > since);
    const count = recent.reduce((sum, l) => sum + l.count, 0);
    const squares = recent.reduce((sum, l) => sum + l.squares, 0);
    const level = count ? `${Math.round(10 * Math.log10(squares / count))} dBFS` : '-';
    const now = this.info?.now();
    const micRate = this.info?.settings.sampleRate;
    return [
      `state: ${state}`,
      `last stop reason: ${this.lastStop}`,
      `error: ${this.error}`,
      `frames drawn per second: ${this.draws.filter((at) => at > since).length}`,
      `newest frame age, without the phone's own mic delay: ${this.age === null ? '-' : `${Math.round(this.age)} ms`}`,
      `input level, last second: ${level}`,
      `audio context: ${now?.context ?? '-'}`,
      `mic track muted: ${now ? (now.muted ? 'yes' : 'no') : '-'}`,
      `context sample rate: ${this.info ? `${this.info.sampleRate} Hz` : '-'}`,
      `mic sample rate: ${micRate ? `${micRate} Hz` : '-'}`,
      `screen lock: ${this.lock && !this.lock.released ? 'held' : 'not held'}`,
      `mic settings: ${this.info ? JSON.stringify(this.info.settings, null, 2) : '-'}`,
    ].join('\n');
  }
}
