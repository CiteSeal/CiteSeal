import { describe, expect, it } from 'vitest';
import { API_METHODS, apiArgsProblem } from '../src/main/apiArgs';
import { API_READS } from '../src/shared/types';

describe('the list of calls the screens can make', () => {
  it('names each call once, and marks as read-only only calls that exist', () => {
    expect(new Set(API_METHODS).size).toBe(API_METHODS.length);
    expect([...API_READS].filter((m) => !API_METHODS.includes(m))).toEqual([]);
  });

  it('lists finding the parts of a file as a read and splitting it as a change', () => {
    expect(API_READS.has('findDocumentParts')).toBe(true);
    expect(API_READS.has('splitDocument')).toBe(false);
    expect(API_METHODS).toContain('splitDocument');
    const parts = [{ from: 3, to: 5, title: "State's Exhibit 302" }];
    expect(apiArgsProblem('findDocumentParts', ['proj_1', 'ev_1'])).toBeNull();
    expect(apiArgsProblem('splitDocument', ['proj_1', 'ev_1', parts])).toBeNull();
    expect(apiArgsProblem('splitDocument', ['proj_1', 'ev_1', [{ ...parts[0], proposedBy: 'detector' }]])).toBeNull();
    expect(apiArgsProblem('splitDocument', ['proj_1', 'ev_1', []])).toMatch(/argument 3/);
    expect(apiArgsProblem('splitDocument', ['proj_1', 'ev_1', [{ ...parts[0], from: 0 }]])).toMatch(/argument 3/);
    expect(apiArgsProblem('splitDocument', ['proj_1', 'ev_1', [{ ...parts[0], from: 1.5 }]])).toMatch(/argument 3/);
    expect(apiArgsProblem('splitDocument', ['proj_1', 'ev_1', [{ ...parts[0], title: '' }]])).toMatch(/argument 3/);
    expect(apiArgsProblem('splitDocument', ['proj_1', 'ev_1', [{ ...parts[0], proposedBy: 'robot' }]])).toMatch(
      /argument 3/,
    );
    expect(apiArgsProblem('splitDocument', ['proj_1', 'ev_1', 'pages 3 to 5'])).toMatch(/argument 3/);
  });

  it('lists reading labels from page pictures as a read, and checks the pages it names', () => {
    expect(API_READS.has('readPartLabels')).toBe(true);
    expect(API_READS.has('cancelReadingLabels')).toBe(true);
    expect(apiArgsProblem('readPartLabels', ['proj_1', 'ev_1', 'model_1', [1, 3]])).toBeNull();
    expect(apiArgsProblem('readPartLabels', ['proj_1', 'ev_1', 'model_1', []])).toMatch(/argument 4/);
    expect(apiArgsProblem('readPartLabels', ['proj_1', 'ev_1', 'model_1', [0]])).toMatch(/argument 4/);
    expect(
      apiArgsProblem('readPartLabels', ['proj_1', 'ev_1', 'model_1', Array.from({ length: 601 }, (_, i) => i + 1)]),
    ).toMatch(/argument 4/);
    expect(
      apiArgsProblem('splitDocument', [
        'proj_1',
        'ev_1',
        [{ from: 3, to: 5, title: 'X', titleReadBy: 'Vision Co · m' }],
      ]),
    ).toBeNull();
  });

  it('lists saving a searchable PDF as its neighbor, saving a copy, is listed, and checks what it names', () => {
    expect(API_READS.has('saveSearchablePdf')).toBe(API_READS.has('saveCopyOf'));
    expect(API_METHODS).toContain('saveSearchablePdf');
    expect(apiArgsProblem('saveSearchablePdf', ['proj_1', 'ev_1'])).toBeNull();
    expect(apiArgsProblem('saveSearchablePdf', ['proj_1'])).toMatch(/argument 2/);
    expect(apiArgsProblem('saveSearchablePdf', ['proj_1', { path: '/etc/passwd' }])).toMatch(/argument 2/);
  });

  it('checks what a call carries before it runs', () => {
    expect(apiArgsProblem('viewDocument', ['proj_1', 'ev_1'])).toBeNull();
    expect(apiArgsProblem('openDocumentWindow', ['proj_1', 'ev_1'])).toBeNull();
    expect(apiArgsProblem('pageTableCsv', ['proj_1', 'ev_1', 3, 0])).toBeNull();
    expect(apiArgsProblem('pageTableCsv', ['proj_1', 'ev_1', 3])).toMatch(/argument 4/);
    expect(apiArgsProblem('exportPageTable', ['proj_1', 'ev_1', '3', 0])).toMatch(/argument 3/);
    expect(apiArgsProblem('listAudit', [null, 50])).toBeNull();
    expect(apiArgsProblem('sendMessage', ['chat_1', 'hello', { thinking: 'high' }])).toBeNull();
    // An object where an id belongs, a missing argument, one too many, and something that is not a plain object.
    expect(apiArgsProblem('viewDocument', ['proj_1', { path: '/etc/passwd' }])).toMatch(/argument 2/);
    expect(apiArgsProblem('viewDocument', ['proj_1'])).toMatch(/argument 2/);
    expect(apiArgsProblem('getState', ['extra'])).toMatch(/at most 0/);
    const model = { name: 'Local', kind: 'openai-compatible', model: 'm', baseUrl: 'http://x/v1', dataPolicy: '' };
    expect(apiArgsProblem('saveModelProfile', [{ ...model, contextWindow: 64_000, compactPercent: 80 }])).toBeNull();
    expect(apiArgsProblem('saveModelProfile', [{ ...model, contextWindow: 500 }])).toMatch(/argument 1/);
    expect(apiArgsProblem('saveModelProfile', [{ ...model, compactPercent: 99 }])).toMatch(/argument 1/);
    expect(apiArgsProblem('saveModelProfile', [{ ...model, skipReasoning: true }])).toBeNull();
    expect(apiArgsProblem('createProject', [['name']])).toMatch(/argument 1/);
    // Inside an object: a field of the wrong type, at any depth.
    expect(apiArgsProblem('createProject', [{ name: 'A', description: 7 }])).toMatch(/argument 1 \(description\)/);
    expect(apiArgsProblem('saveSettings', [{ cloud: { box: { clientId: ['x'] } } }])).toMatch(
      /argument 1 \(cloud\.box\.clientId\)/,
    );
    expect(
      apiArgsProblem('addSource', ['proj_1', 'conn_1', { ref: 'r', kind: 'symlink', name: 'n', path: 'p' }]),
    ).toMatch(/argument 3 \(kind\)/);
    expect(
      apiArgsProblem('saveAnnotation', [
        'proj_1',
        { evidenceId: 'ev_1', page: 2, quote: 'q', color: 'yellow', comment: '' },
      ]),
    ).toBeNull();
    expect(apiArgsProblem('setFindingStatus', ['f_1', 'approved'])).toMatch(/argument 2/);
    expect(apiArgsProblem('listAudit', [null, Number.NaN])).toMatch(/argument 2/);
  });
});
