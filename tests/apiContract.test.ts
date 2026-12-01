import { describe, expect, it } from 'vitest';
import { apiArgsProblem } from '../src/main/apiArgs';
import { API_METHODS, API_READS } from '../src/shared/types';

describe('the list of calls the screens can make', () => {
  it('names each call once, and marks as read-only only calls that exist', () => {
    expect(new Set(API_METHODS).size).toBe(API_METHODS.length);
    expect([...API_READS].filter((m) => !API_METHODS.includes(m))).toEqual([]);
  });

  it('checks what a call carries before it runs', () => {
    expect(apiArgsProblem('viewDocument', ['proj_1', 'ev_1'])).toBeNull();
    expect(apiArgsProblem('openDocumentWindow', ['proj_1', 'ev_1'])).toBeNull();
    expect(apiArgsProblem('listAudit', [null, 50])).toBeNull();
    expect(apiArgsProblem('sendMessage', ['chat_1', 'hello', { thinking: 'high' }])).toBeNull();
    // An object where an id belongs, a missing argument, one too many, and something that is not a plain object.
    expect(apiArgsProblem('viewDocument', ['proj_1', { path: '/etc/passwd' }])).toMatch(/argument 2/);
    expect(apiArgsProblem('viewDocument', ['proj_1'])).toMatch(/argument 2/);
    expect(apiArgsProblem('getState', ['extra'])).toMatch(/at most 0/);
    expect(apiArgsProblem('createProject', [['name']])).toMatch(/argument 1/);
    expect(apiArgsProblem('setFindingStatus', ['f_1', 'approved'])).toMatch(/argument 2/);
    expect(apiArgsProblem('listAudit', [null, Number.NaN])).toMatch(/argument 2/);
  });
});
