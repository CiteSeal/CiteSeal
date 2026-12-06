import { describe, expect, it } from 'vitest';
import type { CloudEntry, CloudPage } from '../src/shared/types';
import type { Connector } from '../src/main/connectors/types';
import { walkFolder } from '../src/main/connectors/walk';
import { abortableSleep } from '../src/main/models/types';
import { columnName, sizeText } from '../src/main/util';

const file = (path: string): CloudEntry =>
  ({ id: path, ref: path, name: path.split('/').pop()!, path, kind: 'file' }) as CloudEntry;
const folder = (path: string): CloudEntry =>
  ({ id: path, ref: path, name: path.split('/').pop()!, path, kind: 'folder' }) as CloudEntry;

/** A folder tree served two entries to a page. */
function tree(contents: Record<string, CloudEntry[]>): Connector {
  const list = async (at: CloudEntry | null, cursor?: string): Promise<CloudPage> => {
    const all = contents[at?.path ?? ''] ?? [];
    const from = Number(cursor ?? 0);
    const next = from + 2;
    return { entries: all.slice(from, next), ...(next < all.length ? { nextCursor: String(next) } : {}) };
  };
  return { list, within: () => true } as unknown as Connector;
}

const walked = async (gen: AsyncGenerator<CloudEntry>) => {
  const out: string[] = [];
  for await (const e of gen) out.push(e.path);
  return out;
};

describe('walkFolder', () => {
  const connector = tree({
    '': [file('a'), folder('d'), file('b'), folder('_CiteSeal'), file('c')],
    d: [file('d/x')],
    _CiteSeal: [file('_CiteSeal/copy')],
  });

  it('follows every page and every subfolder, files only', async () => {
    expect(await walked(walkFolder(connector, null, null))).toEqual(['a', 'b', 'c', 'd/x', '_CiteSeal/copy']);
  });

  it('leaves out the folder of the app’s own copies when asked', async () => {
    expect(await walked(walkFolder(connector, null, null, { skipDerived: true }))).toEqual(['a', 'b', 'c', 'd/x']);
  });

  it('stops between pages: the page in hand is given in full, the next is not read', async () => {
    let n = 0;
    const got: string[] = [];
    for await (const e of walkFolder(connector, null, null, { stop: () => n >= 1 })) {
      got.push(e.path);
      n += 1;
    }
    expect(got).toEqual(['a']);
  });
});

describe('shared small helpers', () => {
  it('names columns', () => {
    expect([0, 25, 26, 701, 702].map(columnName)).toEqual(['A', 'Z', 'AA', 'ZZ', 'AAA']);
  });

  it('keeps the two size shapes apart', () => {
    expect(sizeText(1536)).toBe('1.5 KB');
    expect(sizeText(1536, 'listing')).toBe('2 KB');
    expect(sizeText(200 * 1024 * 1024)).toBe('200 MB');
    expect(sizeText(200 * 1024 * 1024, 'listing')).toBe('200.0 MB');
    expect(sizeText(812, 'listing')).toBe('812 bytes');
  });

  it('does not wait on a call that is already stopped', async () => {
    const stopped = new AbortController();
    stopped.abort();
    await abortableSleep(60_000, stopped.signal);
    const later = new AbortController();
    const waiting = abortableSleep(60_000, later.signal);
    later.abort();
    await waiting;
  });
});
