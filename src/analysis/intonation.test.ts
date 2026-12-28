import { describe, expect, it } from 'vitest';
import { pitchSwing } from './intonation';

const glide = (count: number): number[] => Array.from({ length: count }, (_, i) => 100 * 2 ** (i / (count - 1)));

describe('pitchSwing', () => {
  it('a steady log glide from 100 to 200 Hz swings 9.6 semitones, within 0.2', () => {
    expect(Math.abs(pitchSwing(glide(200))! - 9.6)).toBeLessThanOrEqual(0.2);
  });
  it('does not depend on order, and leaves the input as it was', () => {
    const falling = glide(200).reverse();
    const copy = [...falling];
    expect(pitchSwing(falling)).toBeCloseTo(pitchSwing(glide(200))!);
    expect(falling).toEqual(copy);
  });
  it('a constant pitch swings 0', () => {
    expect(pitchSwing(Array(40).fill(150))).toBe(0);
  });
  it('39 values give null', () => {
    expect(pitchSwing(glide(39))).toBeNull();
  });
});
