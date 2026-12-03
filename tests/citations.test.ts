// Quotations in a document the assistant saves are held to the same rule as a finding's: each is checked
// word for word against the page it cites, and nothing is saved until every one is found.
import { describe, expect, it } from 'vitest';
import { createTools } from '../src/main/agent/tools';
import type { EvidenceRecord } from '../src/shared/types';
import { describeAudit } from '../src/shared/auditText';
import {
  appCitations,
  CHECKED_TITLE,
  findCitations,
  rewriteCitations,
  savedCitations,
  savedMarkdown,
} from '../src/shared/citations';
import { fixture } from './helpers';

describe('citations as the assistant writes them', () => {
  it('reads a quotation, a link to a page, the other ways of naming a page, and curly quotes', () => {
    const md =
      'Signed [[ev_a p.6 "renews automatically"]].\n' +
      '| 2019 | See [[ev_b page 12]] and [[ev_c, section 3: “Either party”]] |\n' +
      'A frame: [[ev_d frame 2 "EXIT"]]';
    const { citations, malformed } = findCitations(md);
    expect(malformed).toEqual([]);
    expect(citations.map((c) => [c.evidenceId, c.page, c.quote, c.line])).toEqual([
      ['ev_a', 6, 'renews automatically', 1],
      ['ev_b', 12, null, 2],
      ['ev_c', 3, 'Either party', 2],
      ['ev_d', 2, 'EXIT', 3],
    ]);
  });

  it('keeps double quotes inside a quotation, and never lets one run into the next citation', () => {
    expect(findCitations('[[ev_a p.1 "he said "no" twice"]]').citations[0].quote).toBe('he said "no" twice');
    const { citations, malformed } = findCitations('[[ev_a p.1 "unclosed]] then [[ev_b p.2 "fine words"]]');
    expect(citations.map((c) => c.evidenceId)).toEqual(['ev_b']);
    expect(malformed).toEqual([{ line: 1, raw: expect.stringContaining('[[ev_a p.1') }]);
  });

  it('reports what looks like a citation but has no page', () => {
    expect(findCitations('x\n[[ev_a "no page given"]]').malformed).toEqual([
      { line: 2, raw: '[[ev_a "no page given"]]' },
    ]);
  });

  it('writes each one out as readable Markdown with its link, escaped so it cannot format text or break a table', () => {
    const out = savedMarkdown('| 1 | [[ev_a p.6 "a | b *c*"]] |\n\nSee [[ev_b s.2]].', (id) =>
      id === 'ev_a' ? { name: 'P316 [draft].pdf', unit: 'page' } : { name: 'notes.txt', unit: 'section' },
    );
    expect(out.quotations).toBe(1);
    expect(out.pageLinks).toBe(1);
    expect(out.markdown).toContain(
      `| 1 | “a \\| b \\*c\\*” ([P316  draft .pdf, p. 6](citeseal:ev_a/6 "${CHECKED_TITLE}")) |`,
    );
    expect(out.markdown).toContain('See [notes.txt, section 2](citeseal:ev_b/2).');
    expect(out.markdown).toMatch(
      /\n\n---\n\n\*Checked by CiteSeal when this document was saved: the one quotation .*\*\n$/,
    );
    expect(out.markdown).toContain('One link to a page has no quotation');
    // Read back: which were checked, and where each points.
    expect(savedCitations(out.markdown)).toEqual([
      { label: 'P316  draft .pdf, p. 6', evidenceId: 'ev_a', page: 6, checked: true },
      { label: 'notes.txt, section 2', evidenceId: 'ev_b', page: 2, checked: false },
    ]);
    expect(appCitations(out.markdown)).toContain(`(#cite:ev_a:6 "${CHECKED_TITLE}")`);
    expect(appCitations(out.markdown)).toContain('(#cite:ev_b:2)');
    expect(rewriteCitations(out.markdown, (c) => `${c.label}${c.checked ? ' ✓' : ''}`)).toContain(
      '(P316  draft .pdf, p. 6 ✓)',
    );
  });
});

describe('saving a document with citations', () => {
  async function tools() {
    const fx = fixture();
    const rec = await fx.evidence.acquire({
      projectId: fx.project.id,
      source: fx.source,
      connector: fx.drive,
      fileRef: '/Case/contract.txt',
      actor: 'mem_1',
    });
    const saved: { markdown: string; basedOn: string[]; checked?: unknown }[] = [];
    const all = createTools({
      project: fx.project,
      chatId: 'chat_1',
      memberId: 'mem_1',
      modelLabel: 'm',
      store: fx.store,
      evidence: fx.evidence,
      audit: fx.audit,
      connectorFor: () => fx.drive,
      saveDocument: async ({ markdown, basedOn, checked }) => {
        saved.push({ markdown: markdown as string, basedOn: basedOn.map((b) => b.id), checked });
        return { record: basedOn[0], location: 'x' };
      },
    });
    const save = all.find((t) => t.spec.name === 'save_document')!;
    return { ...fx, rec, saved, save };
  }

  it('checks each quotation against its page, saves the document written out, and adds the documents cited', async () => {
    const f = await tools();
    const other: EvidenceRecord = await f.evidence.acquire({
      projectId: f.project.id,
      source: f.source,
      connector: f.drive,
      fileRef: '/Case/notes.md',
      actor: 'mem_1',
    });
    const out = JSON.parse(
      await f.save.execute({
        title: 'Timeline',
        markdown: `- 2022: the term [[${f.rec.id} p.1 "renews automatically for successive one-year terms"]]; see [[${f.rec.id} p.1]].`,
        based_on: [other.id],
      }),
    ) as { quotations_checked: number; page_links: number };
    expect(out).toMatchObject({ quotations_checked: 1, page_links: 1 });
    expect(f.saved).toHaveLength(1);
    expect(f.saved[0].basedOn).toEqual([other.id, f.rec.id]);
    expect(f.saved[0].checked).toEqual({ quotations: 1, pageLinks: 1 });
    expect(f.saved[0].markdown).toContain(
      `the term “renews automatically for successive one-year terms” ([contract.txt, section 1](citeseal:${f.rec.id}/1 "${CHECKED_TITLE}"));`,
    );
    expect(f.saved[0].markdown).not.toContain('[[');
    // Opening the document cited to check it is logged as any opening is, once.
    expect(
      f.audit.readAll().filter((e) => e.action === 'evidence.access' && e.detail.via === 'save_document'),
    ).toHaveLength(1);
  });

  it('saves nothing when a quotation is not on its page, a page does not exist, a document is unknown or a citation is malformed, and says which', async () => {
    const f = await tools();
    const md = [
      `[[${f.rec.id} p.1 "renews automatically"]]`,
      `[[${f.rec.id} p.1 "renews every month for ever"]]`,
      `[[${f.rec.id} p.9 "renews automatically"]]`,
      `[[${f.rec.id} p.1 "Either"]]`,
      '[[ev_nope p.1 "renews automatically"]]',
      `[[${f.rec.id} "no page"]]`,
    ].join('\n');
    const err = await f.save.execute({ title: 'T', markdown: md, based_on: [f.rec.id] }).then(
      () => null,
      (e: Error) => e.message,
    );
    expect(err).toMatch(/^Nothing was saved: 5 citations could not be checked/);
    expect(err).toContain('Line 6:');
    expect(err).toMatch(
      /Citation 2 \(line 2, "renews every month for ever"\): the quotation does not appear verbatim on section 1 of "contract.txt"/,
    );
    expect(err).toMatch(/Citation 3 \(line 3.*section 9 does not exist/);
    expect(err).toMatch(/Citation 4 \(line 4.*too short/);
    expect(err).toMatch(/Citation 5 \(line 5.*No evidence record/);
    expect(err).not.toContain('Citation 1 ');
    expect(f.saved).toEqual([]);
    const refused = f.audit.readAll().find((e) => e.action === 'document.rejected_unverified')!;
    expect(refused.detail).toMatchObject({ chatId: 'chat_1', title: 'T', citations: 5 });
    expect(describeAudit(refused, { evidence: () => undefined, member: () => undefined })).toContain(
      "refused to save the assistant's document “T” because 5 citations in it could not be found",
    );
  });

  it('saves a document with no citation, saying in it that nothing was checked', async () => {
    const f = await tools();
    await f.save.execute({ title: 'T', markdown: 'Just a list of files.', based_on: [f.rec.id] });
    expect(f.saved[0].markdown).toMatch(
      /^Just a list of files\.\n\n---\n\n\*Checked by CiteSeal .*nothing in it was checked/,
    );
  });
});
