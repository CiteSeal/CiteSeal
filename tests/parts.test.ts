import { describe, expect, it } from 'vitest';
import { settleWithMade } from '../src/main/forensics/documentParts';
import { exhibitLabel, findParts, type PartPage, type ProposedPart } from '../src/main/forensics/parts';

const LETTER = { width: 612, height: 792 };
const BODY = (n: number) =>
  `Testimony and discussion for item ${n}. The witness described what happened on the night in question, at length, ` +
  `and counsel asked several follow-up questions about the timing, the location, and who else was present. `.repeat(2);

const page = (over: Partial<PartPage> = {}): PartPage => ({
  text: BODY(1),
  stamps: [],
  picture: false,
  ...LETTER,
  ...over,
});
const stamped = (stamp: string, over: Partial<PartPage> = {}) =>
  page({ stamps: [stamp], text: `${BODY(2)}\n[stamp: "${stamp}"]`, ...over });

/** Every page but the export page is in exactly one part, in order, with no overlap and no gap. */
function expectCovers(parts: ProposedPart[], pages: PartPage[]) {
  const exportPages = new Set(
    pages.flatMap((p, i) => (/Comments and findings exported by/.test(p.text) ? [i + 1] : [])),
  );
  const covered: number[] = [];
  for (const p of parts) {
    expect(p.from).toBeLessThanOrEqual(p.to);
    expect(p.confidence).toBeGreaterThanOrEqual(0);
    expect(p.confidence).toBeLessThanOrEqual(1);
    expect(p.reasons.length).toBeGreaterThan(0);
    for (let i = p.from; i <= p.to; i++) covered.push(i);
  }
  const expected = pages.map((_, i) => i + 1).filter((i) => !exportPages.has(i));
  expect(covered).toEqual(expected);
}

describe('exhibitLabel', () => {
  it('names the stamp', () => {
    expect(exhibitLabel("STATE'S EXHIBIT 302")).toBe("State's Exhibit 302");
    expect(exhibitLabel("PEOPLE'S EX. 12")).toBe("People's Exhibit 12");
    expect(exhibitLabel('DEFENDANT’S EXHIBIT A')).toBe("Defendant's Exhibit A");
    expect(exhibitLabel('Exhibit 12')).toBe('Exhibit 12');
    expect(exhibitLabel('EX 7B')).toBe('Exhibit 7B');
  });
  it('accepts a dropped apostrophe', () => {
    expect(exhibitLabel('STATES EXHIBIT 302')).toBe("State's Exhibit 302");
    expect(exhibitLabel('PLAINTIFFS EXHIBIT 4')).toBe("Plaintiff's Exhibit 4");
    expect(exhibitLabel('GOVERNMENT EXHIBIT 9')).toBe("Government's Exhibit 9");
  });
  it('names a sticker that lost its number', () => {
    expect(exhibitLabel("STATE'S EXHIBIT")).toBe("State's Exhibit");
    expect(exhibitLabel('EXHIBIT')).toBe('Exhibit');
    expect(exhibitLabel('PEOPLES EXHIBIT')).toBe("People's Exhibit");
    // A heading is not a sticker.
    expect(exhibitLabel('EXHIBITS')).toBeNull();
    expect(exhibitLabel('LIST OF EXHIBITS')).toBeNull();
  });
  it('is null for other stamps', () => {
    expect(exhibitLabel('FILED')).toBeNull();
    expect(exhibitLabel('RECEIVED 03/04/2021')).toBeNull();
    expect(exhibitLabel('ex is a word')).toBeNull();
    expect(exhibitLabel('')).toBeNull();
  });
});

describe('findParts', () => {
  it('models a 250-page exhibit volume', () => {
    const pages: PartPage[] = [];
    const sticker = (n: number) => `STATE'S EXHIBIT ${n}`;
    for (let i = 1; i <= 250; i++) pages.push(page({ text: BODY(i), picture: i >= 6 }));
    pages[0] = page({ text: 'People v. Smith\nExhibit Volume 2' });
    pages[1] = page({ text: 'EXHIBITS' });
    pages[2] = stamped(sticker(302));
    pages[4] = page({ text: `${BODY(5)}\nRespectfully submitted,\nJ. Counsel`, picture: false });
    const starts: Record<number, number> = {
      161: 305,
      164: 306,
      165: 307,
      166: 308,
      167: 309,
      168: 310,
      170: 311,
      171: 312,
      172: 318,
    };
    for (const [p, n] of Object.entries(starts)) pages[Number(p) - 1] = stamped(sticker(n), { picture: true });

    const parts = findParts(pages);
    expectCovers(parts, pages);
    const byFrom = new Map(parts.map((p) => [p.from, p]));
    expect(byFrom.get(1)?.title).toBe('Cover');
    expect(byFrom.get(3)).toMatchObject({ to: 5, title: "State's Exhibit 302" });
    expect(byFrom.get(6)).toMatchObject({ to: 160, title: 'Pages 6–160' });
    expect(byFrom.get(6)!.confidence).toBeLessThan(0.6);
    expect(byFrom.get(161)).toMatchObject({ to: 163, title: "State's Exhibit 305" });
    for (const [p, n] of Object.entries(starts)) expect(byFrom.get(Number(p))?.title).toBe(`State's Exhibit ${n}`);
    expect(byFrom.get(164)).toMatchObject({ to: 164 });
    expect(byFrom.get(168)).toMatchObject({ to: 169 });
    expect(byFrom.get(172)).toMatchObject({ to: 250 });
    expect(byFrom.get(3)!.reasons[0]).toBe('Page 3 carries the stamp "STATE\'S EXHIBIT 302".');
    expect(byFrom.get(3)!.confidence).toBeGreaterThanOrEqual(0.9);
  });

  it('keeps a repeated sticker on consecutive pages as one part', () => {
    const pages = [page(), stamped('EXHIBIT 5'), stamped('EXHIBIT 5'), stamped('EXHIBIT 6'), page()];
    const parts = findParts(pages);
    expectCovers(parts, pages);
    expect(parts.filter((p) => p.title === 'Exhibit 5')).toEqual([expect.objectContaining({ from: 2, to: 3 })]);
    expect(parts.find((p) => p.title === 'Exhibit 6')).toMatchObject({ from: 4, to: 5 });
  });

  it('merges repeated placeholder pages into one part', () => {
    const hold = (n: number) => page({ text: `Excluded from Public Access\n[footer] Page ${n}` });
    const pages = [stamped("STATE'S EXHIBIT 1"), page(), hold(3), hold(4), hold(5), stamped("STATE'S EXHIBIT 2")];
    const parts = findParts(pages);
    expectCovers(parts, pages);
    const holds = parts.filter((p) => p.title === 'Excluded from Public Access');
    expect(holds).toHaveLength(1);
    expect(holds[0]).toMatchObject({ from: 3, to: 5 });
    expect(holds[0].confidence).toBeGreaterThan(0.6);
    expect(holds[0].placeholder).toBe(true);
    expect(parts.filter((p) => p.placeholder)).toHaveLength(1);
    expect(holds[0].reasons[0]).toContain('Pages 3–5 carry only the line "Excluded from Public Access"');
  });

  it('leaves the export page out of every part', () => {
    const pages = [
      stamped("STATE'S EXHIBIT 1"),
      page(),
      stamped("STATE'S EXHIBIT 2"),
      page({ text: 'Comments and findings exported by CiteSeal' }),
    ];
    const parts = findParts(pages);
    expectCovers(parts, pages);
    expect(parts.at(-1)!.to).toBe(3);
  });

  it('gives a plain letter one part', () => {
    const pages = Array.from({ length: 10 }, (_, i) =>
      page({ text: i === 9 ? `${BODY(i)}\nSincerely,\nDated: May 1, 2020` : BODY(i) }),
    );
    const parts = findParts(pages);
    expectCovers(parts, pages);
    expect(parts).toHaveLength(1);
    expect(parts[0]).toMatchObject({ from: 1, to: 10, title: 'Pages 1–10' });
    expect(parts[0].confidence).toBeLessThan(0.5);
  });

  it('ignores a lone weak sign when stronger evidence exists, and uses it when nothing else does', () => {
    const withStamp = [stamped('EXHIBIT 1'), page(), page({ picture: true }), page({ picture: true })];
    expect(findParts(withStamp)).toHaveLength(1);
    const alone = [page(), page(), page({ picture: true }), page({ picture: true })];
    const parts = findParts(alone);
    expectCovers(parts, alone);
    expect(parts.map((p) => [p.from, p.to])).toEqual([
      [1, 2],
      [3, 4],
    ]);
    expect(parts[1].confidence).toBeCloseTo(0.4);
  });

  it('does not shatter a file whose pages alternate', () => {
    const pages = Array.from({ length: 12 }, (_, i) => page({ picture: i % 2 === 0, text: BODY(i) }));
    const parts = findParts(pages);
    expectCovers(parts, pages);
    expect(parts).toHaveLength(1);
  });

  it('splits where two weak signs coincide', () => {
    const pages = [
      page(),
      page({ text: `${BODY(2)}\nRespectfully submitted,` }),
      page({ picture: true }),
      page({ picture: true }),
      stamped('EXHIBIT 9'),
    ];
    const parts = findParts(pages);
    expectCovers(parts, pages);
    expect(parts.map((p) => p.from)).toEqual([1, 3, 5]);
    expect(parts[1].confidence).toBeCloseTo(0.5);
  });

  it('uses bookmarks alone', () => {
    const pages = Array.from({ length: 8 }, (_, i) => page({ text: BODY(i) }));
    const parts = findParts(pages, [
      { title: 'Complaint', page: 1 },
      { title: 'Answer', page: 4 },
      { title: 'Order', page: 7 },
      { title: 'Nowhere', page: 99 },
    ]);
    expectCovers(parts, pages);
    expect(parts.map((p) => [p.from, p.to, p.title])).toEqual([
      [1, 3, 'Complaint'],
      [4, 6, 'Answer'],
      [7, 8, 'Order'],
    ]);
    expect(parts[1].confidence).toBeCloseTo(0.9);
  });

  it('is surer where a bookmark and a stamp agree', () => {
    const pages = [page(), stamped("STATE'S EXHIBIT 4"), page(), page()];
    const parts = findParts(pages, [{ title: 'Photographs', page: 2 }]);
    expectCovers(parts, pages);
    const part = parts.find((p) => p.from === 2)!;
    expect(part.title).toBe('Photographs');
    expect(part.reasons).toHaveLength(2);
    expect(part.confidence).toBeGreaterThan(0.95);
  });

  it('names a stretch with no evidence by its pages, even a single page', () => {
    const pages = [page(), page(), stamped('EXHIBIT 1'), page(), stamped('EXHIBIT 2')];
    const parts = findParts(pages);
    expectCovers(parts, pages);
    expect(parts[0]).toMatchObject({ from: 1, to: 2, title: 'Pages 1–2', confidence: 0.3 });
    expect(parts[2]).toMatchObject({ from: 5, to: 5, title: 'Exhibit 2' });
  });

  it('returns nothing for no pages and one part for one page', () => {
    expect(findParts([])).toEqual([]);
    expect(findParts([page()])).toHaveLength(1);
  });

  it('covers every page without overlap across varied fixtures', () => {
    const fixtures: PartPage[][] = [
      Array.from({ length: 30 }, (_, i) =>
        page({ picture: i > 10 && i < 20, width: i > 25 ? 792 : 612, height: i > 25 ? 612 : 792 }),
      ),
      Array.from({ length: 30 }, (_, i) =>
        i % 7 === 0 ? stamped(`EXHIBIT ${i}`) : page({ text: i % 5 === 0 ? 'Withheld' : BODY(i) }),
      ),
      [page({ text: 'Comments and findings exported by CiteSeal' })],
      [page(), page({ text: 'Comments and findings exported by CiteSeal' }), stamped('EXHIBIT 3'), page()],
    ];
    for (const pages of fixtures)
      expectCovers(findParts(pages, [{ title: 'Middle', page: Math.ceil(pages.length / 2) }]), pages);
    for (const pages of fixtures) expectCovers(findParts(pages), pages);
  });

  describe('stickers that were read badly', () => {
    it('starts a part at a stamp with no number, and two such pages are two parts', () => {
      const pages = [
        page(),
        stamped("STATE'S EXHIBIT"),
        stamped("STATE'S EXHIBIT"),
        stamped("STATE'S EXHIBIT"),
        page(),
      ];
      const parts = findParts(pages);
      expectCovers(parts, pages);
      expect(parts.map((p) => [p.from, p.to, p.title])).toEqual([
        [1, 1, 'Cover'],
        [2, 2, "State's Exhibit"],
        [3, 3, "State's Exhibit"],
        [4, 5, "State's Exhibit"],
      ]);
      expect(parts[1].reasons[0]).toContain('The number was not read');
      expect(parts[1].confidence).toBeGreaterThanOrEqual(0.9);
    });

    it('does not merge a numberless sticker into a numbered one on the page before', () => {
      const pages = [stamped('EXHIBIT 7'), stamped("STATE'S EXHIBIT"), page()];
      expect(findParts(pages).map((p) => [p.from, p.title])).toEqual([
        [1, 'Exhibit 7'],
        [2, "State's Exhibit"],
      ]);
    });

    it('says a number read by text recognition should be checked against the page', () => {
      const pages = [page(), stamped("STATE'S EXHIBIT 202", { picture: true }), page({ picture: true })];
      const part = findParts(pages).find((p) => p.from === 2)!;
      expect(part.title).toBe("State's Exhibit 202");
      expect(part.reasons[0]).toContain('check the number against the page');
    });

    it('takes a sticker left in the body as a sticker, and a lone party word on a scanned page as one that lost its number', () => {
      const body = (text: string) => page({ text: `${text}\n${BODY(3)}`, picture: true });
      const pages = [
        page({ picture: true }),
        body("STATE'S\nEXHIBIT\n12"),
        body("STATE'S"),
        body('A sentence about the state of things.'),
        page({ text: "STATE'S\nwords", picture: false }),
      ];
      const parts = findParts(pages);
      expectCovers(parts, pages);
      expect(parts.find((p) => p.from === 2)).toMatchObject({ title: "State's Exhibit 12", to: 2 });
      expect(parts.find((p) => p.from === 3)).toMatchObject({ title: "State's Exhibit" });
      expect(parts.find((p) => p.from === 3)!.reasons[0]).toContain('start of an exhibit sticker');
      // A line of ordinary words, or a party word on a page that is digital text, starts nothing.
      expect(parts.some((p) => p.from === 4 || p.from === 5)).toBe(false);
    });
  });

  describe('a line that runs through the whole file', () => {
    const RUNNING = 'Excluded from Public Access Per Rules on Access to Court Records';
    const margin = Array.from({ length: 25 }, (_, i) => i + 1).join('\n');
    /** A pleading page with nothing of its own: line numbers down the margin, the running line, a page number. */
    const empty = (n: number, noise = '') =>
      page({ picture: true, text: `${margin}\n${RUNNING}\nPage ${n}\n${noise}\n${RUNNING}\n[footer] Page ${n}` });
    /** A page of the file with text of its own and the running line low on it. */
    const filled = (n: number) => page({ picture: true, text: `${BODY(n)}\n${RUNNING}\n[footer] Page ${n}` });

    it('does not make the volume one part, or a part for every page', () => {
      const pages: PartPage[] = [];
      for (let i = 1; i <= 120; i++)
        pages.push(i % 3 === 0 ? filled(i) : empty(i, i % 2 ? 'Ww nN OO nn A' : 'BE SS 4 ) ~'));
      pages[4] = stamped("STATE'S EXHIBIT 9", {
        picture: true,
        text: `${BODY(5)}\n${RUNNING}\n[stamp: "STATE'S EXHIBIT 9"]`,
      });
      const parts = findParts(pages);
      expectCovers(parts, pages);
      // Pages that have text of their own and pages that have none run side by side; each run is one part.
      expect(parts.length).toBeGreaterThan(2);
      expect(parts.length).toBeLessThan(120);
      const empties = parts.filter((p) => p.title === RUNNING);
      expect(empties.length).toBeGreaterThan(0);
      expect(empties.every((p) => p.confidence === 0.75 && p.placeholder === true)).toBe(true);
      // A part with a sticker is a document, not a placeholder, even when it carries the running line too.
      expect(parts.find((p) => p.title === "State's Exhibit 9")?.placeholder).toBeUndefined();
    });

    it('treats a run of empty pages as one part however many pages it has, titled with the line as it is mostly read', () => {
      const pages = [
        filled(1),
        ...Array.from({ length: 10 }, (_, i) => empty(i + 2, 'Ww nN OO')),
        page({
          picture: true,
          text: `${margin}\nExcluded from Public Access Per Rules en Access to Court Records\nPage 12`,
        }),
        filled(13),
        filled(14),
      ];
      const parts = findParts(pages);
      expectCovers(parts, pages);
      const run = parts.find((p) => p.from === 2)!;
      expect(run).toMatchObject({ to: 12, title: RUNNING });
      expect(run.reasons[0]).toBe(
        `Pages 2–12 carry only the line "${RUNNING}" and a page number, as many other pages of the file do.`,
      );
      expect(parts.find((p) => p.from === 13)).toBeDefined();
    });

    it('does not take a page with text of its own as empty, whatever else it carries', () => {
      const pages = [empty(1), filled(2), empty(3)];
      const parts = findParts(pages);
      expectCovers(parts, pages);
      expect(parts.map((p) => p.from)).toEqual([1, 2, 3]);
    });
  });
});

describe('the proposal laid against documents already made', () => {
  const proposal = (from: number, to: number, title: string, extra: object = {}) => ({
    from,
    to,
    title,
    reasons: ['a stamp'],
    confidence: 0.9,
    firstWords: '',
    ...extra,
  });
  const texts = Array.from({ length: 12 }, (_, i) => `page ${i + 1}`);

  it('marks a part made from exactly the proposed pages, as before', () => {
    const out = settleWithMade([proposal(3, 5, 'Exhibit 302')], [{ from: 3, to: 5, id: 'ev_1', name: 'a.pdf' }], texts);
    expect(out).toHaveLength(1);
    expect(out[0].splitAs).toEqual({ evidenceId: 'ev_1', name: 'a.pdf' });
  });

  it('lists a run a person split into smaller documents as those documents, never as one to split again', () => {
    const made = [
      { from: 6, to: 6, id: 'ev_1', name: 'Exhibit 308.pdf' },
      { from: 7, to: 7, id: 'ev_2', name: 'Exhibit 309.pdf' },
      { from: 8, to: 9, id: 'ev_3', name: 'Exhibit 310.pdf' },
    ];
    const out = settleWithMade([proposal(1, 2, 'Cover'), proposal(6, 9, 'Exhibit')], made, texts);
    expect(out.map((p) => [p.from, p.to, p.splitAs?.name])).toEqual([
      [1, 2, undefined],
      [6, 6, 'Exhibit 308.pdf'],
      [7, 7, 'Exhibit 309.pdf'],
      [8, 9, 'Exhibit 310.pdf'],
    ]);
  });

  it('keeps the pages of a proposal that no document covers as parts of their own', () => {
    const out = settleWithMade([proposal(6, 10, 'Exhibit')], [{ from: 7, to: 8, id: 'ev_1', name: 'b.pdf' }], texts);
    expect(out.map((p) => [p.from, p.to, p.title, p.splitAs?.name])).toEqual([
      [6, 6, 'Exhibit', undefined],
      [7, 8, 'b', 'b.pdf'],
      [9, 10, 'Pages 9–10', undefined],
    ]);
  });
});
