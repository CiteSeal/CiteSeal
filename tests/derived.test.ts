// What the app may add to a person's cloud storage, and what it may not. The assistant's tools get a
// connector, which can only read; the one piece that writes can only create new files in the app's
// own folder.
import { describe, expect, it } from 'vitest';
import { createConnector } from '../src/main/connectors';
import {
  aroundDerived,
  createDerivedStore,
  DERIVED_FOLDER,
  derivedFetch,
  derivedName,
} from '../src/main/connectors/derived';
import { ReadOnlyViolation } from '../src/main/connectors/types';
import type { CloudEntry } from '../src/shared/types';
import { derivedKind } from '../src/renderer/src/derived';
import type { EvidenceRecord } from '../src/shared/types';
import { FakeDrive } from './helpers';

interface Sent {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}
const recorder = (answer: (s: Sent) => Response = () => Response.json({})) => {
  const sent: Sent[] = [];
  const fetch = async (url: string, init?: RequestInit) => {
    const s = {
      url,
      method: (init?.method ?? 'GET').toUpperCase(),
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: init?.body,
    };
    sent.push(s);
    return answer(s);
  };
  return { sent, fetch };
};
const token = async () => 'token';
const bytes = Buffer.from('a frozen copy');

describe('saving a copy the app derived', () => {
  it("on Dropbox is an upload that can only add, inside the app's folder", async () => {
    const r = recorder();
    await createDerivedStore('dropbox', token, r.fetch).save(
      { ref: 'id:1', kind: 'folder', name: 'Case', path: '/Matters/Case' },
      'ev_1 Agreement (signé).frozen.pdf',
      bytes,
    );
    expect(r.sent).toHaveLength(1);
    expect(r.sent[0]).toMatchObject({ url: 'https://content.dropboxapi.com/2/files/upload', method: 'POST' });
    expect(JSON.parse(r.sent[0].headers['Dropbox-API-Arg'])).toEqual({
      path: `/Matters/Case/${DERIVED_FOLDER}/ev_1 Agreement (signé).frozen.pdf`,
      mode: 'add',
      autorename: false,
      mute: true,
      strict_conflict: true,
    });
    // The header itself is plain ASCII, as the provider requires.
    expect(/^[\x20-\x7e]*$/.test(r.sent[0].headers['Dropbox-API-Arg'])).toBe(true);
  });

  it("on OneDrive is a create that fails if the name is taken, inside the app's folder", async () => {
    const r = recorder();
    await createDerivedStore('onedrive', token, r.fetch).save(
      { ref: 'drv9|item7', kind: 'folder', name: 'Case', path: '/Case' },
      'ev_1 scan.ocr.txt',
      bytes,
    );
    expect(r.sent.map((s) => [s.method, s.url])).toEqual([
      [
        'PUT',
        `https://graph.microsoft.com/v1.0/drives/drv9/items/item7:/${DERIVED_FOLDER}/ev_1%20scan.ocr.txt:/content?@microsoft.graph.conflictBehavior=fail`,
      ],
    ]);
  });

  it("on Box makes the app's folder once and creates the file in it", async () => {
    const r = recorder((s) => {
      if (s.method === 'GET')
        return Response.json({ entries: [{ type: 'folder', id: '55', name: 'Other' }], total_count: 1 });
      if (s.url.endsWith('/folders')) return Response.json({ id: '900' });
      return Response.json({});
    });
    await createDerivedStore('box', token, r.fetch).save(
      { ref: 'd_12', kind: 'folder', name: 'Case', path: '/Case' },
      'ev_1 clip.mp4.frame-1-23.jpg',
      bytes,
    );
    expect(r.sent.map((s) => [s.method, s.url.split('?')[0]])).toEqual([
      ['GET', 'https://api.box.com/2.0/folders/12/items'],
      ['POST', 'https://api.box.com/2.0/folders'],
      ['POST', 'https://upload.box.com/api/2.0/files/content'],
    ]);
    expect(JSON.parse(String(r.sent[1].body))).toEqual({ name: DERIVED_FOLDER, parent: { id: '12' } });
    expect(JSON.parse(String((r.sent[2].body as FormData).get('attributes')))).toEqual({
      name: 'ev_1 clip.mp4.frame-1-23.jpg',
      parent: { id: '900' },
    });
  });

  it('leaves a file that is already there as it is, and reads one back', async () => {
    const taken = recorder(() => new Response('{"error_summary":"path/conflict/file/."}', { status: 409 }));
    await expect(
      createDerivedStore('dropbox', token, taken.fetch).save(null, 'ev_1 a.pdf', bytes),
    ).resolves.toBeUndefined();
    const there = recorder(() => new Response(new Uint8Array(bytes)));
    expect(await createDerivedStore('onedrive', token, there.fetch).fetch(null, 'ev_1 a.pdf')).toEqual(bytes);
    const missing = recorder(() => new Response('', { status: 404 }));
    expect(await createDerivedStore('onedrive', token, missing.fetch).fetch(null, 'ev_1 a.pdf')).toBeNull();
    // A name that could climb out of the folder is never sent.
    const r = recorder();
    await expect(createDerivedStore('dropbox', token, r.fetch).save(null, '../Original.pdf', bytes)).rejects.toThrow(
      /not a file name/,
    );
    expect(r.sent).toEqual([]);
  });

  it('says to connect again when the sign-in was made before the app could add files', async () => {
    const r = recorder(
      () =>
        new Response('{"error_summary":"missing_scope/..","error":{"required_scope":"files.content.write"}}', {
          status: 401,
        }),
    );
    await expect(createDerivedStore('dropbox', token, r.fetch).save(null, 'ev_1 a.pdf', bytes)).rejects.toThrow(
      /connect the account again/,
    );
  });
});

describe('the check on everything the saving code sends', () => {
  const refused = async (
    provider: 'dropbox' | 'onedrive' | 'box',
    url: string,
    init: RequestInit,
    folders?: Set<string>,
  ) => {
    const r = recorder();
    expect(() => derivedFetch(provider, r.fetch, folders)(url, init)).toThrow(ReadOnlyViolation);
    expect(r.sent).toEqual([]);
  };
  const arg = (a: unknown) => ({ 'Dropbox-API-Arg': JSON.stringify(a) });

  it("refuses to replace, rename, move or delete, and anything outside the app's folder", async () => {
    const up = 'https://content.dropboxapi.com/2/files/upload';
    // Dropbox: overwrite, auto-rename, the original's own path, a deeper path, and other endpoints.
    await refused('dropbox', up, {
      method: 'POST',
      headers: arg({ path: `/Case/${DERIVED_FOLDER}/a.pdf`, mode: 'overwrite', autorename: false }),
    });
    await refused('dropbox', up, {
      method: 'POST',
      headers: arg({
        path: `/Case/${DERIVED_FOLDER}/a.pdf`,
        mode: { '.tag': 'update', update: 'rev' },
        autorename: false,
      }),
    });
    await refused('dropbox', up, {
      method: 'POST',
      headers: arg({ path: `/Case/${DERIVED_FOLDER}/a.pdf`, mode: 'add', autorename: true }),
    });
    await refused('dropbox', up, {
      method: 'POST',
      headers: arg({ path: '/Case/Agreement.pdf', mode: 'add', autorename: false }),
    });
    await refused('dropbox', up, {
      method: 'POST',
      headers: arg({ path: `/Case/${DERIVED_FOLDER}/sub/a.pdf`, mode: 'add', autorename: false }),
    });
    for (const op of ['delete_v2', 'move_v2', 'copy_v2', 'create_folder_v2', 'permanently_delete']) {
      await refused('dropbox', `https://api.dropboxapi.com/2/files/${op}`, {
        method: 'POST',
        headers: arg({ path: `/Case/${DERIVED_FOLDER}/a.pdf` }),
        body: '{}',
      });
    }
    // OneDrive: replacing, deleting, changing an item, and the original's own content.
    const od = `https://graph.microsoft.com/v1.0/drives/d/items/i:/${DERIVED_FOLDER}/a.pdf:/content`;
    await refused('onedrive', `${od}?@microsoft.graph.conflictBehavior=replace`, { method: 'PUT' });
    await refused('onedrive', od, { method: 'PUT' });
    await refused('onedrive', od, { method: 'DELETE' });
    await refused('onedrive', 'https://graph.microsoft.com/v1.0/drives/d/items/i/content', { method: 'PUT' });
    await refused('onedrive', 'https://graph.microsoft.com/v1.0/drives/d/items/i', {
      method: 'PATCH',
      body: '{"name":"x"}',
    });
    await refused(
      'onedrive',
      'https://graph.microsoft.com/v1.0/drives/d/items/i:/Agreement.pdf:/content?@microsoft.graph.conflictBehavior=fail',
      { method: 'PUT' },
    );
    // Box: a new version of an existing file, deleting, renaming, another folder name, and a folder that is not the app's.
    await refused('box', 'https://upload.box.com/api/2.0/files/123/content', { method: 'POST', body: new FormData() });
    await refused('box', 'https://api.box.com/2.0/files/123', { method: 'DELETE' });
    await refused('box', 'https://api.box.com/2.0/files/123', { method: 'PUT', body: '{"name":"x"}' });
    await refused('box', 'https://api.box.com/2.0/folders', {
      method: 'POST',
      body: JSON.stringify({ name: 'Anything else', parent: { id: '1' } }),
    });
    const form = new FormData();
    form.set('attributes', JSON.stringify({ name: 'a.pdf', parent: { id: '12' } }));
    await refused(
      'box',
      'https://upload.box.com/api/2.0/files/content',
      { method: 'POST', body: form },
      new Set(['900']),
    );
  });
});

describe('what reads the storage', () => {
  it('has no way to write: a connector offers reading only, and its requests are held to read endpoints', async () => {
    const r = recorder();
    const connector = createConnector('dropbox', token, r.fetch);
    const offered = new Set([
      ...Object.getOwnPropertyNames(Object.getPrototypeOf(connector)),
      ...Object.keys(connector),
    ]);
    for (const name of ['save', 'put', 'write', 'upload', 'delete', 'remove', 'move', 'rename', 'createFolder'])
      expect(offered.has(name)).toBe(false);
    // Even handed the address, its own fetch refuses it.
    const { readOnlyFetch } = await import('../src/main/connectors/types');
    expect(() =>
      readOnlyFetch('dropbox', r.fetch)('https://content.dropboxapi.com/2/files/upload', { method: 'POST' }),
    ).toThrow(ReadOnlyViolation);
    expect(() =>
      readOnlyFetch('onedrive', r.fetch)('https://graph.microsoft.com/v1.0/me/drive/root:/a:/content', {
        method: 'PUT',
      }),
    ).toThrow(ReadOnlyViolation);
    expect(() =>
      readOnlyFetch('box', r.fetch)('https://upload.box.com/api/2.0/files/content', { method: 'POST' }),
    ).toThrow(ReadOnlyViolation);
    expect(r.sent).toEqual([]);
  });

  it("passes over the app's own folder, so a copy is never taken for an original", async () => {
    const drive = new FakeDrive();
    drive.put('/Case/contract.txt', 'the original');
    drive.put(`/Case/${DERIVED_FOLDER}/ev_1 contract.txt.frozen.pdf`, 'a copy');
    const seen = aroundDerived(drive);
    const root: CloudEntry = { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' };
    expect((await seen.list(root)).entries.map((e) => e.name)).toEqual(['contract.txt']);
    expect((await seen.search('copy', root)).map((e) => e.name)).not.toContain('ev_1 contract.txt.frozen.pdf');
    await expect(seen.stat(`/Case/${DERIVED_FOLDER}/ev_1 contract.txt.frozen.pdf`)).rejects.toThrow(
      /Open the original/,
    );
    await expect(
      seen.list({
        ref: `/Case/${DERIVED_FOLDER}`,
        kind: 'folder',
        name: DERIVED_FOLDER,
        path: `/Case/${DERIVED_FOLDER}`,
      }),
    ).rejects.toThrow(/Open the original/);
  });

  it('names a copy after its record, in characters every provider accepts', () => {
    expect(derivedName('ev_0a1b', 'Notes: "draft" <v2>?.pdf.frozen.pdf')).toBe(
      'ev_0a1b Notes_ _draft_ _v2__.pdf.frozen.pdf',
    );
  });
});

describe('what a copy the app made is called in a list', () => {
  const made = (derivedFrom: Partial<NonNullable<EvidenceRecord['derivedFrom']>>) =>
    ({
      derivedFrom: { evidenceId: 'ev_1', sha256: '', engine: 'e', method: 'ocr-text', ...derivedFrom },
    }) as EvidenceRecord;
  it('names the pages a part holds', () => {
    expect(derivedKind(made({ method: 'split-pdf', pages: [3, 5] }))).toBe('Pages 3–5 of the file');
    expect(derivedKind(made({ method: 'split-pdf', pages: [7, 7] }))).toBe('Page 7 of the file');
    expect(derivedKind(made({ method: 'split-pdf' }))).toBe('Part of the file');
    expect(derivedKind(made({ method: 'email-attachment' }))).toBe('Attachment, unpacked from the email');
    expect(derivedKind(made({ method: 'ocr-pdf' }))).toBe('Searchable PDF copy, with the OCR text laid over its pages');
  });
});
