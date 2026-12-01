import { describe, expect, it } from 'vitest';
import { API_METHODS, API_READS } from '../src/shared/types';

describe('the list of calls the screens can make', () => {
  it('names each call once, and marks as read-only only calls that exist', () => {
    expect(new Set(API_METHODS).size).toBe(API_METHODS.length);
    expect([...API_READS].filter((m) => !API_METHODS.includes(m))).toEqual([]);
  });
});
