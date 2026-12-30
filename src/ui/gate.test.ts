import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadGate, saveGate, unheard } from './gate';

afterEach(() => vi.unstubAllGlobals());

function storage(initial?: string) {
  const items = new Map<string, string>(initial === undefined ? [] : [['voice-meter:mic-gate', initial]]);
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  });
}

describe('the kept line', () => {
  it('comes back as it was, and automatic by default', () => {
    storage();
    expect(loadGate()).toBeNull();
    saveGate(-42);
    expect(loadGate()).toBe(-42);
    saveGate(null);
    expect(loadGate()).toBeNull();
  });

  it.each(['', 'abc', 'NaN', '5', '-81', 'Infinity', '{}'])('takes %j for automatic', (stored) => {
    storage(stored);
    expect(loadGate()).toBeNull();
  });

  it('is automatic when storage is off', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(loadGate()).toBeNull();
    expect(() => saveGate(-40)).not.toThrow();
  });
});

describe('a line above everything', () => {
  const watch = () => ({ line: null as number | null, from: 0, sounded: false });

  it('is said after 5 s of sound under it', () => {
    const w = watch();
    expect(unheard(w, 1000, -30, -20, -50)).toBe(false);
    expect(unheard(w, 5900, -30, -20, -50)).toBe(false);
    expect(unheard(w, 6000, -70, -20, -50)).toBe(true);
  });

  it('starts over when something reaches it or it moves', () => {
    const w = watch();
    unheard(w, 0, -30, -20, -50);
    unheard(w, 4000, -20, -20, -50);
    expect(unheard(w, 8000, -30, -20, -50)).toBe(false);
    expect(unheard(w, 9000, -30, -20, -50)).toBe(true);
    expect(unheard(w, 9100, -30, -25, -50)).toBe(false);
  });

  it('is not said of a quiet room, nor when automatic', () => {
    const w = watch();
    unheard(w, 0, -70, -20, -50);
    expect(unheard(w, 9000, -60, -20, -50)).toBe(false);
    unheard(w, 10000, -30, null, -50);
    expect(unheard(w, 20000, -30, null, -50)).toBe(false);
  });
});
