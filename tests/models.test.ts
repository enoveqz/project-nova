import { describe, expect, it } from 'vitest';
import { recommendLocalModel } from '../src/ai/providers';

describe('recommendLocalModel', () => {
  it('picks Qwen 3.5 9B for 32 GB RAM + 8 GB VRAM (GTX 1070)', () => {
    expect(recommendLocalModel({ totalMemGb: 31.9, vramGb: 8 }).id).toBe('qwen3.5:9b');
  });
  it('picks the large model only with a large GPU', () => {
    expect(recommendLocalModel({ totalMemGb: 64, vramGb: 24 }).id).toBe('qwen3.5:27b');
  });
  it('falls back to the small model without GPU info', () => {
    expect(recommendLocalModel({ totalMemGb: 16 }).id).toBe('qwen3.5:4b');
  });
});
