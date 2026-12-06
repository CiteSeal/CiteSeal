import { describe, expect, it } from 'vitest';
import { describeAudit } from '../src/shared/auditText';
import { cleanTags } from '../src/shared/tags';
import { fixture, freshStore, LAPTOP, testApi } from './helpers';

describe('tags on highlights, passages linked to each other, and boards', () => {
  const setup = async () => {
    const { store, audit, evidence } = freshStore();
    const fx = fixture();
    fx.drive.put('/Case/statement.txt', 'I was at home all evening on the 4th and saw nobody.');
    fx.drive.put('/Case/phone.txt', 'Cell site 114 (Harbor Road) at 21:40 on the 4th.');
    const api = testApi({ store, audit, evidence }, fx.drive, {
      clientInfo: () => LAPTOP,
    });
    store.db.connections.push({ id: 'conn_1', provider: 'box', label: 'x', addedBy: 'x', addedAt: '' });
    const project = await api.createProject({ name: 'Acme', description: '' });
    await api.addSource(project.id, 'conn_1', { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' });
    const sourceId = store.db.projects.find((p) => p.id === project.id)!.sources[0].id;
    const statement = await api.openSourceFile(project.id, sourceId, '/Case/statement.txt');
    const phone = await api.openSourceFile(project.id, sourceId, '/Case/phone.txt');
    const mark = (evidenceId: string, quote: string, tags?: string[]) =>
      api.saveAnnotation(project.id, {
        evidenceId,
        page: 1,
        quote,
        color: 'yellow',
        comment: '',
        ...(tags ? { tags } : {}),
      });
    const names = { member: () => 'Ana', evidence: (id: string) => (id === statement ? 'statement.txt' : 'phone.txt') };
    return { api, store, audit, project, statement, phone, mark, names };
  };

  it('keeps tags cleaned, keeps them through an edit, and counts them for the project', async () => {
    expect(cleanTags(['  Alibi ', 'alibi', 'Cell  site', ''])).toEqual(['alibi', 'cell site']);
    const { api, audit, project, statement, phone, mark, names } = await setup();
    const a = await mark(statement, 'at home all evening', ['Alibi', ' timeline ']);
    expect(a.tags).toEqual(['alibi', 'timeline']);
    // Changing the color without saying the tags keeps them.
    const recolored = await api.saveAnnotation(project.id, {
      id: a.id,
      evidenceId: statement,
      page: 1,
      quote: a.quote,
      color: 'pink',
      comment: '',
    });
    expect(recolored.tags).toEqual(['alibi', 'timeline']);
    // Giving none takes them all off.
    const bare = await api.saveAnnotation(project.id, {
      id: a.id,
      evidenceId: statement,
      page: 1,
      quote: a.quote,
      color: 'pink',
      comment: '',
      tags: [],
    });
    expect(bare.tags).toBeUndefined();
    await mark(statement, 'saw nobody', ['alibi']);
    await mark(phone, 'Cell site 114', ['alibi', 'phone']);
    expect(await api.listHighlightTags(project.id)).toEqual([
      { tag: 'alibi', count: 2 },
      { tag: 'phone', count: 1 },
    ]);
    const saved = audit
      .readAll()
      .filter((e) => e.action === 'annotation.save')
      .at(-1)!;
    expect(describeAudit(saved, names as never)).toMatch(/tagged “alibi” and “phone”/);
  });

  it('links two passages once, lists the link from either end, and drops it with a highlight', async () => {
    const { api, audit, project, statement, phone, mark, names } = await setup();
    const claim = await mark(statement, 'at home all evening');
    const record = await mark(phone, 'Harbor Road) at 21:40');
    const link = await api.linkPassages(project.id, claim.id, record.id, '  contradicts   the alibi ');
    expect(link).toMatchObject({ from: claim.id, to: record.id, note: 'contradicts the alibi' });
    await expect(api.linkPassages(project.id, record.id, claim.id)).rejects.toThrow(/already linked/);
    await expect(api.linkPassages(project.id, claim.id, claim.id)).rejects.toThrow(/itself/);
    await expect(api.linkPassages(project.id, claim.id, 'ann_gone')).rejects.toThrow(/no longer exists/);

    const fromPhone = await api.listPassageLinks(project.id, [record.id]);
    expect(fromPhone).toHaveLength(1);
    expect(fromPhone[0].ends.map((e) => e.fileName)).toEqual(['statement.txt', 'phone.txt']);
    expect(await api.listPassageLinks(project.id, ['ann_other'])).toEqual([]);
    const linked = audit.readAll().find((e) => e.action === 'passage.link')!;
    expect(describeAudit(linked, names as never)).toMatch(
      /linked “at home all evening” on page 1 of .*statement\.txt.* to “Harbor Road\) at 21:40” on page 1 of .*phone\.txt.*, because “contradicts the alibi”/,
    );

    // Why can be said or changed later, and taken away; each change is logged with what it said before.
    await api.notePassageLink(project.id, link.id, ' confirms ');
    expect((await api.listPassageLinks(project.id))[0].note).toBe('confirms');
    expect(describeAudit(audit.readAll().at(-1)!, names as never)).toMatch(
      /said “at home all evening” .* are linked because “confirms”, where it said “contradicts the alibi”/,
    );
    await api.notePassageLink(project.id, link.id, '');
    expect((await api.listPassageLinks(project.id))[0].note).toBeUndefined();
    expect(audit.readAll().at(-1)).toMatchObject({ action: 'passage.note', detail: { was: 'confirms' } });
    expect(describeAudit(audit.readAll().at(-1)!, names as never)).toMatch(/took away why .* are linked/);
    await expect(api.notePassageLink(project.id, 'plink_gone', 'x')).rejects.toThrow(/no longer exists/);

    await api.removeAnnotation(project.id, record.id);
    expect(await api.listPassageLinks(project.id)).toEqual([]);
    expect(audit.readAll().at(-1)).toMatchObject({ action: 'annotation.remove', detail: { links: 1 } });

    const again = await mark(phone, 'Cell site 114');
    const second = await api.linkPassages(project.id, claim.id, again.id);
    await api.unlinkPassages(project.id, second.id);
    expect(await api.listPassageLinks(project.id)).toEqual([]);
    expect(describeAudit(audit.readAll().at(-1)!, names as never)).toMatch(/removed the link between/);
  });

  it('makes a board of highlights and notes, checks its cards, and logs what changed', async () => {
    const { api, audit, project, statement, mark, names } = await setup();
    const claim = await mark(statement, 'at home all evening');
    const board = await api.createBoard(project.id, '  Alibi  ', [
      { id: 'c1', kind: 'excerpt', annotationId: claim.id, x: 10.4, y: 20 },
      // The same highlight twice is kept once.
      { id: 'c2', kind: 'excerpt', annotationId: claim.id, x: 300, y: 20 },
    ]);
    expect(board.name).toBe('Alibi');
    expect(board.items).toEqual([{ id: 'c1', kind: 'excerpt', annotationId: claim.id, x: 10, y: 20 }]);
    await expect(api.createBoard(project.id, '   ')).rejects.toThrow(/name/);
    await expect(
      api.saveBoard(project.id, {
        id: board.id,
        items: [{ id: 'x', kind: 'excerpt', annotationId: 'ann_none', x: 0, y: 0 }],
      }),
    ).rejects.toThrow(/no longer exists/);

    const saved = await api.saveBoard(project.id, {
      id: board.id,
      name: 'The alibi',
      items: [
        { id: 'c1', kind: 'excerpt', annotationId: claim.id, x: 50, y: 20, w: 99_999 },
        { id: 'n1', kind: 'note', text: 'Ask about the 4th', color: 'green', x: 400, y: 20 },
        { id: 'g1', kind: 'group', title: 'Where he was', x: 0, y: 0, h: 10 },
      ],
    });
    expect(saved.items[0]).toMatchObject({ x: 50, w: 1200 });
    expect(saved.items[2]).toMatchObject({ h: 80 });
    const entry = audit.readAll().at(-1)!;
    expect(entry).toMatchObject({
      action: 'board.save',
      detail: { renamedFrom: 'Alibi', moved: 1, notesAdded: 1, notes: ['Ask about the 4th'] },
    });
    expect(describeAudit(entry, names as never)).toBe(
      'Ana changed the board “The alibi”: renamed it from “Alibi”, wrote 1 note, made 1 group and moved 1 card.',
    );
    expect((await api.listBoards(project.id)).map((b) => b.name)).toEqual(['The alibi']);

    // A card whose highlight was removed may stay where it is when the board is saved again.
    await api.removeAnnotation(project.id, claim.id);
    await api.saveBoard(project.id, { id: board.id, items: saved.items });

    await api.deleteBoard(project.id, board.id);
    expect(await api.listBoards(project.id)).toEqual([]);
    expect(audit.readAll().at(-1)).toMatchObject({ action: 'board.delete', detail: { notes: ['Ask about the 4th'] } });
  });
});
