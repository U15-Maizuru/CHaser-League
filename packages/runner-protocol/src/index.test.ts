import { describe, expect, it } from 'vitest';
import { MAX_LOG_CHARS, truncateLog } from './index.js';

describe('truncateLog', () => {
  it('短いログはそのまま', () => {
    expect(truncateLog('abc')).toBe('abc');
  });
  it('長いログは後ろを残して、上限の長さにする', () => {
    const text = 'x'.repeat(MAX_LOG_CHARS) + 'Traceback: end';
    const out = truncateLog(text);
    expect(out.length).toBe(MAX_LOG_CHARS);
    expect(out.endsWith('Traceback: end')).toBe(true);
    expect(out.startsWith('…(前略)…')).toBe(true);
  });
});
