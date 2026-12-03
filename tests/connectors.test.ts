import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createConnector } from '../src/main/connectors';
import { dropboxContentHash } from '../src/main/connectors/dropbox';
import { fakeDropbox } from './helpers';
import { type FetchLike, FolderNotReachable, readOnlyFetch, ReadOnlyViolation } from '../src/main/connectors/types';

const ok = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
const token = async () => 'test-token';

describe('read-only guard', () => {
  const never: FetchLike = async () => {
    throw new Error('request should not have been sent');
  };
  it.each([
    ['dropbox', 'POST', 'https://api.dropboxapi.com/2/files/delete_v2'],
    ['dropbox', 'POST', 'https://content.dropboxapi.com/2/files/upload'],
    ['dropbox', 'POST', 'https://api.dropboxapi.com/2/files/move_v2'],
    ['onedrive', 'DELETE', 'https://graph.microsoft.com/v1.0/drives/d/items/i'],
    ['onedrive', 'PUT', 'https://graph.microsoft.com/v1.0/drives/d/items/i/content'],
    ['onedrive', 'GET', 'https://evil.example/v1.0/me'],
    ['box', 'POST', 'https://api.box.com/2.0/files/1/copy'],
    ['box', 'DELETE', 'https://api.box.com/2.0/files/1'],
    ['box', 'POST', 'https://upload.box.com/api/2.0/files/content'],
  ] as const)('blocks %s %s %s', (provider, method, url) => {
    expect(() => readOnlyFetch(provider, never)(url, { method })).toThrow(ReadOnlyViolation);
  });

  it('allows read endpoints through', async () => {
    const seen: string[] = [];
    const base: FetchLike = async (url) => {
      seen.push(url);
      return ok({});
    };
    await readOnlyFetch('dropbox', base)('https://api.dropboxapi.com/2/files/list_folder', { method: 'POST' });
    await readOnlyFetch('onedrive', base)('https://graph.microsoft.com/v1.0/me/drive/root/children?$top=5');
    await readOnlyFetch('box', base)('https://api.box.com/2.0/folders/0/items');
    expect(seen).toHaveLength(3);
  });
});

describe('dropbox', () => {
  it('computes the block-wise content hash', () => {
    // Under one 4 MB block the hash is sha256(sha256(bytes)).
    const bytes = Buffer.from('hello evidence');
    const inner = createHash('sha256').update(bytes).digest();
    expect(dropboxContentHash(bytes)).toBe(createHash('sha256').update(inner).digest('hex'));
    // Across a block boundary the per-block digests are concatenated.
    const big = Buffer.alloc(4 * 1024 * 1024 + 10, 7);
    const a = createHash('sha256')
      .update(big.subarray(0, 4 * 1024 * 1024))
      .digest();
    const b = createHash('sha256')
      .update(big.subarray(4 * 1024 * 1024))
      .digest();
    expect(dropboxContentHash(big)).toBe(
      createHash('sha256')
        .update(Buffer.concat([a, b]))
        .digest('hex'),
    );
  });

  it("maps listings and pins downloads to the stat'ed revision", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const base: FetchLike = async (url, init) => {
      calls.push({ url, init });
      if (url.endsWith('/files/list_folder')) {
        return ok({
          has_more: false,
          cursor: 'c',
          entries: [
            { '.tag': 'folder', id: 'id:f1', name: 'Sub', path_display: '/Case/Sub' },
            {
              '.tag': 'file',
              id: 'id:a1',
              name: 'a.pdf',
              path_display: '/Case/a.pdf',
              rev: 'r9',
              size: 3,
              content_hash: 'abc',
            },
          ],
        });
      }
      return new Response(Buffer.from('pdf'), { status: 200 });
    };
    const dbx = createConnector('dropbox', token, base);
    const page = await dbx.list(null);
    expect(page.entries.map((e) => [e.kind, e.path, e.version])).toEqual([
      ['folder', '/Case/Sub', undefined],
      ['file', '/Case/a.pdf', 'r9'],
    ]);
    await dbx.download(page.entries[1]);
    const dl = calls[calls.length - 1];
    expect((dl.init!.headers as Record<string, string>)['Dropbox-API-Arg']).toBe('{"path":"rev:r9"}');
    const root = { ref: 'id:root', kind: 'folder' as const, name: 'Case', path: '/Case' };
    expect(dbx.within(page.entries[1], root)).toBe(true);
    expect(dbx.within({ ...page.entries[1], path: '/CaseOther/a.pdf' }, root)).toBe(false);
  });
});

describe('onedrive', () => {
  it('derives paths and confines by drive and path', async () => {
    const base: FetchLike = async () =>
      ok({
        value: [
          {
            id: 'I1',
            name: 'b.docx',
            size: 9,
            cTag: 'c1',
            file: { hashes: { quickXorHash: 'q==' } },
            parentReference: { driveId: 'D1', path: '/drives/D1/root:/Case/Sub%20Folder' },
          },
          { id: 'I2', name: 'orphan.txt', file: {}, parentReference: {} },
        ],
      });
    const od = createConnector('onedrive', token, base);
    const { entries } = await od.list(null);
    expect(entries).toHaveLength(1); // the item with no location cannot be scope-checked, so it is dropped
    expect(entries[0]).toMatchObject({ ref: 'D1|I1', path: '/Case/Sub Folder/b.docx', version: 'c1' });
    expect(od.recomputeHash('quickXorHash', Buffer.from('x'))).toBeNull();
    const root = { ref: 'D1|R', kind: 'folder' as const, name: 'Case', path: '/Case' };
    expect(od.within(entries[0], root)).toBe(true);
    expect(od.within(entries[0], { ...root, ref: 'D2|R' })).toBe(false);
  });
});

describe('box', () => {
  it('builds paths from the ancestor chain and confines by ancestor id', async () => {
    const base: FetchLike = async () =>
      ok({
        total_count: 1,
        entries: [
          {
            type: 'file',
            id: '55',
            name: 'c.pdf',
            size: 4,
            sha1: 'ABCDEF',
            file_version: { id: '900' },
            path_collection: {
              entries: [
                { id: '0', name: 'All Files' },
                { id: '7', name: 'Case' },
              ],
            },
          },
        ],
      });
    const box = createConnector('box', token, base);
    const { entries } = await box.list(null);
    expect(entries[0]).toMatchObject({
      ref: 'f_55',
      path: '/Case/c.pdf',
      version: '900',
      providerHash: { algo: 'sha1', value: 'abcdef' },
    });
    expect(box.within(entries[0], { ref: 'd_7', kind: 'folder', name: 'Case', path: '/Case' })).toBe(true);
    expect(box.within(entries[0], { ref: 'd_8', kind: 'folder', name: 'Other', path: '/Other' })).toBe(false);
  });
});

describe("opening a source folder on the provider's website", () => {
  const token = async () => 'tok';
  const folder = (ref: string, path: string) => ({ ref, kind: 'folder' as const, name: path.split('/').pop()!, path });
  it('builds Dropbox and Box addresses, and asks OneDrive for its own', async () => {
    const none: FetchLike = async () => {
      throw new Error('no request expected');
    };
    expect(await createConnector('dropbox', token, none).webUrl!(folder('id:1', '/Apps/Case Files'))).toBe(
      'https://www.dropbox.com/home/Apps/Case%20Files',
    );
    expect(await createConnector('dropbox', token, none).webUrl!(null)).toBe('https://www.dropbox.com/home');
    expect(await createConnector('box', token, none).webUrl!(folder('d_123', '/Case'))).toBe(
      'https://app.box.com/folder/123',
    );
    const asked: string[] = [];
    const graph: FetchLike = async (url) => {
      asked.push(String(url));
      return new Response(JSON.stringify({ webUrl: 'https://contoso-my.sharepoint.com/personal/x/Documents/Case' }));
    };
    expect(await createConnector('onedrive', token, graph).webUrl!(folder('drive1|item9', '/Case'))).toBe(
      'https://contoso-my.sharepoint.com/personal/x/Documents/Case',
    );
    expect(asked[0]).toContain('/drives/drive1/items/item9?$select=webUrl');
  });
});

describe('a Dropbox shared folder', () => {
  const files = { '/Contracts/2024/a.pdf': 'a' };

  it('is anchored by its shared folder, wherever the member keeps it and however deep the chosen folder is', async () => {
    const { connector } = fakeDropbox({ mount: '/Clients/Acme', ids: 'olive', files });
    const folder = await connector.stat('/Clients/Acme/Contracts/2024');
    expect(await connector.anchorOf!(folder)).toEqual({
      sharedFolderId: '77',
      inside: '/Contracts/2024',
      seenAt: '/Clients/Acme/Contracts/2024',
    });
    expect(await connector.anchorOf!(await connector.stat('/Clients/Acme'))).toEqual({
      sharedFolderId: '77',
      inside: '',
      seenAt: '/Clients/Acme',
    });
  });

  it("is found in another member's Dropbox by its anchor when their ids differ", async () => {
    const { connector, asked } = fakeDropbox({ mount: '/Shared/Acme', ids: 'rev', files });
    const anchor = { sharedFolderId: '77', inside: '/Contracts', seenAt: '/Clients/Acme/Contracts' };
    expect(await connector.locate!(anchor, 'id:olive/Contracts')).toMatchObject({
      kind: 'folder',
      path: '/Shared/Acme/Contracts',
      ref: 'id:rev/Contracts',
    });
    expect(asked).toEqual(['id:olive/Contracts', 'ns:77/Contracts']);
  });

  it('is not found, with what to do, by a member who has not been given it', async () => {
    const { connector } = fakeDropbox({ mount: null, ids: 'vic', files });
    await expect(connector.locate!({ sharedFolderId: '77', inside: '', seenAt: '/Clients/Acme' })).rejects.toThrow(
      FolderNotReachable,
    );
  });
});
