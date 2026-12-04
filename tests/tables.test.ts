import { describe, expect, it } from 'vitest';
import { findTables, pageTextWithTables, tableMarkdown } from '../src/main/forensics/tables';
import type { ScanWord } from '../src/shared/types';

type Align = 'l' | 'r' | 'c';

/** A string laid out as words one character wide each, a character apart, starting at x and y. */
function line(text: string, x: number, y: number, cw = 0.01, height = 0.02): ScanWord[] {
  const out: ScanWord[] = [];
  let at = x;
  for (const t of text.split(' ')) {
    const w = t.length * cw;
    out.push({ text: t, x0: at, y0: y, x1: at + w, y1: y + height });
    at += w + cw;
  }
  return out;
}

const widthOf = (text: string, cw: number) => text.length * cw;

/** A paragraph: each string is one line, set under the last at the usual pitch. */
function paragraph(rows: string[], x: number, y: number, pitch = 0.03): ScanWord[][] {
  return rows.map((r, i) => line(r, x, y + i * pitch));
}

interface GridOptions {
  x?: number;
  y?: number;
  cw?: number;
  height?: number;
  pitch?: number;
  /** Gutter between columns, in character widths. */
  gutter?: number;
  align?: Align[];
  headerAlign?: Align[];
  /** Move each cell up or down by a few thousandths, as a skewed scan does. */
  jitter?: boolean;
}

interface Placed {
  r: number;
  c: number;
  words: ScanWord[];
}

/** Lays a grid of cell strings out in columns as wide as their widest cell; blank cells have no words. */
function layoutGrid(cells: string[][], o: GridOptions = {}): Placed[] {
  const { x = 0.05, y = 0.2, cw = 0.01, height = 0.02, pitch = 0.035, gutter = 4, jitter = true } = o;
  const columns = cells[0].length;
  const widths = Array.from({ length: columns }, (_, c) => Math.max(...cells.map((row) => widthOf(row[c], cw))));
  const lefts: number[] = [];
  let at = x;
  for (let c = 0; c < columns; c++) {
    lefts.push(at);
    at += widths[c] + gutter * cw;
  }
  const out: Placed[] = [];
  cells.forEach((row, r) =>
    row.forEach((text, c) => {
      if (text === '') return;
      const align = (r === 0 ? o.headerAlign?.[c] : undefined) ?? o.align?.[c] ?? 'l';
      const w = widthOf(text, cw);
      const left = align === 'l' ? lefts[c] : align === 'r' ? lefts[c] + widths[c] - w : lefts[c] + (widths[c] - w) / 2;
      const dy = jitter ? (((r * 7 + c * 3) % 5) - 2) * 0.0015 : 0;
      out.push({ r, c, words: line(text, left, y + r * pitch + dy, cw, height) });
    }),
  );
  return out;
}

/** The grid as the recognizer reads a plain table: one line per row. */
function byRows(cells: string[][], o?: GridOptions): ScanWord[][] {
  const placed = layoutGrid(cells, o);
  return cells.map((_, r) => placed.filter((p) => p.r === r).flatMap((p) => p.words));
}

/** The grid as the recognizer often reads it: one line per column, top to bottom. */
function byColumns(cells: string[][], o?: GridOptions): ScanWord[][] {
  const placed = layoutGrid(cells, o);
  return cells[0].map((_, c) => placed.filter((p) => p.c === c).flatMap((p) => p.words));
}

/** The grid read one cell to a line, the way a table in a scan with ruling comes back. */
function byCells(cells: string[][], o?: GridOptions): ScanWord[][] {
  return layoutGrid(cells, o).map((p) => p.words);
}

const textOf = (l: ScanWord[]) => l.map((w) => w.text).join(' ');
const wordsOf = (lines: ScanWord[][]) => lines.flatMap((l) => l.map((w) => w.text)).sort();

// The three real tables.
const DECISIONS = [
  ['YEAR', 'APPROVED', 'DENIED', 'PENDING'],
  ['2020', '30', '5', ''],
  ['2021', '31', '4', ''],
  ['2022', '36', '8', ''],
  ['2023', '25', '10', ''],
  ['2024', '4', '9', '3'],
];

const BADGES = [
  ['Last Name', 'First Name', 'Reason', 'Card Number', 'Source', 'Date Time', 'Emp. ID'],
  ['Alvarez', 'Maria', 'Access Granted', '00481516', 'Door 12', '03/14/2023 08:15:22 AM', '40211'],
  ['Brandt', 'Tom', 'Access Granted', '00481517', 'Door 3', '03/14/2023 08:17:02 AM', '40212'],
  ['Chen', 'Wei', 'Access Denied', '00481518', 'Door 12', '03/14/2023 08:21:45 AM', '40213'],
  ['Dubois', 'Anne', 'Access Granted', '00481519', 'Lobby', '03/14/2023 08:22:10 AM', '40214'],
  ['Evans', 'Kyle', 'Access Denied', '00481520', 'Door 7', '03/14/2023 08:30:31 AM', '40215'],
  ['Fischer', 'Ida', 'Access Granted', '00481521', 'Door 3', '03/14/2023 08:41:09 AM', '40216'],
  ['Gomez', 'Luis', 'Access Granted', '00481522', 'Garage', '03/14/2023 08:55:57 AM', '40217'],
  ['Hughes', 'Nora', 'Access Denied', '00481523', 'Door 12', '03/14/2023 09:02:18 AM', '40218'],
  ['Ito', 'Sam', 'Access Granted', '00481524', 'Lobby', '03/14/2023 09:10:44 AM', '40219'],
  ['Jones', 'Pat', 'Access Granted', '00481525', 'Door 7', '03/14/2023 09:12:03 AM', '40220'],
];

const STR_PROFILE = [
  ['Locus', 'Evidence 1', 'Evidence 2', 'Reference A'],
  ['D3S1358', '16,18', '**15,16,18', '16,18'],
  ['vWA', '17,19', '17,(18),19', '17,19'],
  ['FGA', '21,24', '', '21,24'],
  ['D8S1179', '12,14', '12,13,14', '12,14'],
  ['D21S11', '28,34.2', '28,(29),30', '28,34.2'],
  ['D18S51', '', 'INC', '13,15'],
  ['D5S818', '11,12', '11,12', '11,12'],
  ['D13S317', '9,11', '9,(10),11', ''],
  ['D7S820', '8,10', '8,10', '8,10'],
  ['Amelogenin', 'X,Y', 'X,Y', 'X,Y'],
];

const BADGE_OPTIONS: GridOptions = { cw: 0.008, height: 0.016, pitch: 0.03, x: 0.01 };
const NUMERIC_OPTIONS: GridOptions = { align: ['l', 'r', 'r', 'r'] };

describe('a grid of words the recognizer was unsure of', () => {
  const sureOf = (lines: ScanWord[][], confidence: (w: ScanWord) => number) =>
    lines.map((l) => l.map((w) => ({ ...w, confidence: confidence(w) })));

  it('is not a table when its words are mostly low in confidence: a figure or screenshot read as noise', () => {
    const lines = byRows(STR_PROFILE);
    expect(findTables(sureOf(lines, () => 91))).toHaveLength(1);
    expect(findTables(sureOf(lines, () => 35))).toEqual([]);
    // Just under the line, as most of the words of a chart's labels are.
    expect(findTables(sureOf(lines, () => 59))).toEqual([]);
    expect(findTables(sureOf(lines, () => 60))).toHaveLength(1);
  });

  it('is kept when a few words are unsure but most are not, and when no confidence is given', () => {
    const lines = byRows(STR_PROFILE);
    let n = 0;
    expect(findTables(sureOf(lines, () => (n++ % 4 === 0 ? 20 : 92)))).toHaveLength(1);
    expect(findTables(lines)).toHaveLength(1);
  });

  it('leaves the words as lines of the page when it is not a table', () => {
    const lines = sureOf(byRows(STR_PROFILE), () => 30);
    const { text, tables } = pageTextWithTables(lines, textOf);
    expect(tables).toEqual([]);
    expect(text).toBe(lines.map(textOf).join('\n'));
  });
});

describe('findTables', () => {
  const layouts: [string, typeof byRows][] = [
    ['one line per row', byRows],
    ['one line per column', byColumns],
    ['one line per cell', byCells],
  ];

  for (const [name, read] of layouts) {
    describe(`read as ${name}`, () => {
      it('finds the decisions table with its blank PENDING cells, flush left', () => {
        const found = findTables(read(DECISIONS));
        expect(found).toHaveLength(1);
        expect(found[0].rows).toEqual(DECISIONS);
      });

      it('finds it with the numbers flush right under flush-left headings', () => {
        const found = findTables(read(DECISIONS, NUMERIC_OPTIONS));
        expect(found).toHaveLength(1);
        expect(found[0].rows).toEqual(DECISIONS);
      });

      it('finds it with every column centered', () => {
        const found = findTables(read(DECISIONS, { align: ['c', 'c', 'c', 'c'] }));
        expect(found).toHaveLength(1);
        expect(found[0].rows).toEqual(DECISIONS);
      });

      it('finds the 11 by 7 table with its multi-word headings and cells', () => {
        const found = findTables(read(BADGES, BADGE_OPTIONS));
        expect(found).toHaveLength(1);
        expect(found[0].rows).toEqual(BADGES);
        expect(found[0].rows[1][5]).toBe('03/14/2023 08:15:22 AM');
        expect(found[0].rows[3][2]).toBe('Access Denied');
      });

      it('finds the STR profile with its stars, parentheses and blank cells exactly as read', () => {
        const found = findTables(read(STR_PROFILE));
        expect(found).toHaveLength(1);
        expect(found[0].rows).toEqual(STR_PROFILE);
        expect(found[0].rows[1][2]).toBe('**15,16,18');
        expect(found[0].rows[2][2]).toBe('17,(18),19');
        expect(found[0].rows[3][2]).toBe('');
      });
    });
  }

  it('lists every line a table was read from, and gives its box', () => {
    const lines = byColumns(DECISIONS);
    const [table] = findTables(lines);
    expect(table.lines).toEqual([0, 1, 2, 3]);
    expect(table.x0).toBeCloseTo(0.05, 3);
    expect(table.y0).toBeGreaterThan(0.19);
    expect(table.y1).toBeLessThan(0.2 + 5 * 0.035 + 0.03);
    expect(table.x1).toBeGreaterThan(table.x0 + 0.2);
  });

  it('keeps a caption above and a footnote below out of the table', () => {
    const lines = [
      line('Table 1. Decisions by year', 0.05, 0.14),
      ...byRows(DECISIONS),
      line('* Counts as of the close of the year.', 0.05, 0.2 + 6 * 0.035 + 0.01),
    ];
    const [table] = findTables(lines);
    expect(table.rows).toEqual(DECISIONS);
    expect(table.lines).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('finds a ruled table, dropping rule characters read as words', () => {
    const base = byRows(DECISIONS);
    const ruled: ScanWord[][] = [[{ text: '____________', x0: 0.05, y0: 0.185, x1: 0.35, y1: 0.195 }]];
    base.forEach((row, i) => {
      const y = row[0].y0;
      const bars: ScanWord[] = [{ text: '[', x0: 0.03, y0: y, x1: 0.035, y1: y + 0.02 }];
      for (let k = 0; k < row.length - 1; k++) {
        const gapAt = (row[k].x1 + row[k + 1].x0) / 2;
        bars.push({ text: '|', x0: gapAt - 0.002, y0: y, x1: gapAt + 0.002, y1: y + 0.02 });
      }
      ruled.push([...row, ...bars].sort((a, b) => a.x0 - b.x0));
      if (i === 0) ruled.push([{ text: '——————', x0: 0.05, y0: y + 0.0225, x1: 0.35, y1: y + 0.0275 }]);
    });
    const [table] = findTables(ruled);
    expect(table.rows).toEqual(DECISIONS);
    // Every line is accounted for: rows, the top border and the rule under the heading.
    expect(table.lines).toEqual(ruled.map((_, i) => i));
  });

  it('keeps a sparse column of a table whose rows skip cells', () => {
    const [table] = findTables(byRows(STR_PROFILE));
    expect(table.rows.map((r) => r.length)).toEqual(STR_PROFILE.map(() => 4));
  });

  describe('is not fooled by layouts that are not tables', () => {
    const none = (lines: ScanWord[][]) => expect(findTables(lines)).toEqual([]);

    it('ordinary left-aligned prose', () => {
      none(
        paragraph(
          [
            'The witness testified that she arrived at the office',
            'shortly after eight and found the door unlocked and',
            'the lights on in the back room where the files are',
            'kept. She did not touch anything and called the',
            'police at once from the front desk telephone there.',
          ],
          0.1,
          0.2,
        ),
      );
    });

    it('justified prose with wide gaps between words', () => {
      // Every line is stretched to the same measure, so the gaps run past two characters on some lines.
      const lines = [
        ['The', 'court', 'finds', 'that', 'the', 'motion', 'is', 'timely', 'and'],
        ['that', 'the', 'moving', 'party', 'has', 'shown', 'good', 'cause'],
        ['for', 'relief', 'from', 'the', 'order', 'entered', 'on', 'May', 'fifth', 'of', 'this'],
        ['year', 'in', 'the', 'matter', 'above', 'so', 'it', 'is'],
        ['ordered', 'that', 'the', 'hearing', 'proceed', 'as', 'set', 'for', 'ten', 'a', 'm'],
      ];
      const page = lines.map((words, i) => {
        const chars = words.reduce((n, w) => n + w.length, 0);
        const gap = (0.8 - chars * 0.01) / (words.length - 1);
        let at = 0.1;
        return words.map((t) => {
          const w: ScanWord = { text: t, x0: at, y0: 0.2 + i * 0.03, x1: at + t.length * 0.01, y1: 0.22 + i * 0.03 };
          at += t.length * 0.01 + gap;
          return w;
        });
      });
      const gaps = page.map((l) => l[1].x0 - l[0].x1);
      expect(Math.max(...gaps)).toBeGreaterThan(0.025);
      none(page);
    });

    it('a pleading caption: party names, a column of ")" and the case number', () => {
      const left = [
        'JOHN DOE and JANE ROE,',
        'Plaintiffs,',
        'v.',
        'ACME CORPORATION, a',
        'Delaware corporation,',
        'Defendant.',
      ];
      const right = ['Case No. 23-CV-01234', '', 'COMPLAINT FOR', 'DAMAGES AND', '', 'JURY DEMANDED'];
      const rows = left.map((t, i) => [
        ...line(t, 0.08, 0.2 + i * 0.035),
        ...line(')', 0.45, 0.2 + i * 0.035),
        ...(right[i] ? line(right[i], 0.52, 0.2 + i * 0.035) : []),
      ]);
      none(rows);
      // Read block by block, the way the recognizer often does.
      none([
        left.flatMap((t, i) => line(t, 0.08, 0.2 + i * 0.035)),
        left.flatMap((_, i) => line(')', 0.45, 0.2 + i * 0.035)),
        right.flatMap((t, i) => (t ? line(t, 0.52, 0.2 + i * 0.035) : [])),
      ]);
    });

    it('a signature block', () => {
      none([
        ...paragraph(['Respectfully submitted,'], 0.55, 0.3),
        line('Dated: May 5, 2024', 0.1, 0.4).concat(line('/s/ Jane Roe', 0.55, 0.4)),
        line('____________________', 0.55, 0.43),
        line('Jane Roe, Esq.', 0.55, 0.46).concat(line('Bar No. 12345', 0.1, 0.46)),
        line('Attorney for Plaintiff', 0.55, 0.49),
        line('123 Main Street, Springfield', 0.55, 0.52),
      ]);
    });

    it('a numbered list of full sentences', () => {
      const items = [
        'Review the affidavit filed on March 3 and note every date.',
        'Compare the dates with the access log for the same week.',
        'Interview the custodian about the missing entries in it.',
        'Prepare a summary of the differences for the hearing.',
      ];
      none(items.map((t, i) => [...line(`${i + 1}.`, 0.1, 0.2 + i * 0.035), ...line(t, 0.16, 0.2 + i * 0.035)]));
    });

    it('a numbered list of short items set well apart from their numbers', () => {
      const items = ['Apples', 'Pears', 'Plums', 'Cherries'];
      none(items.map((t, i) => [...line(`${i + 1}.`, 0.1, 0.2 + i * 0.035), ...line(t, 0.16, 0.2 + i * 0.035)]));
    });

    it('a transcript page with line numbers 1 to 25 down the margin', () => {
      const talk = [
        'Q. And what did you see when you walked in?',
        'A. The door was open and the lights were on.',
        'Q. Was anyone else in the room with you?',
        'A. No.',
        'Q. Did you touch anything on the desk?',
        'A. I picked up the phone to call the police.',
      ];
      const page = Array.from({ length: 25 }, (_, i) => [
        ...line(String(i + 1), 0.07, 0.1 + i * 0.03),
        ...line(talk[i % talk.length], 0.15, 0.1 + i * 0.03),
      ]);
      none(page);
      // And as two blocks: the numbers, then the testimony.
      none([page.flatMap((l) => l.slice(0, 1)), ...page.map((l) => l.slice(1))]);
    });

    it('two columns of running text, newspaper style', () => {
      const words =
        'the committee heard from several residents who said the plan would close the road for most of the summer and cost local shops a good deal of trade'.split(
          ' ',
        );
      const columnLine = (n: number) => {
        let text = '';
        for (let k = 0; text.length < 36; k++) text += (text ? ' ' : '') + words[(n * 5 + k) % words.length];
        return text;
      };
      const rows = Array.from({ length: 12 }, (_, i) => [
        ...line(columnLine(i), 0.06, 0.2 + i * 0.03),
        ...line(columnLine(i + 20), 0.54, 0.2 + i * 0.03),
      ]);
      none(rows);
      none([rows.flatMap((r) => r.filter((w) => w.x0 < 0.5)), rows.flatMap((r) => r.filter((w) => w.x0 >= 0.5))]);
    });

    it('an address block', () => {
      none([
        line('Jane Roe', 0.1, 0.2),
        line('123 Main Street, Apt 4', 0.1, 0.23),
        line('Springfield, IL 62701', 0.1, 0.26),
        line('Tel: 555-0100', 0.1, 0.29).concat(line('Fax: 555-0101', 0.4, 0.29)),
      ]);
    });

    it('a heading, a date and a page number set apart on the same lines', () => {
      none([
        line('Page 3', 0.1, 0.1).concat(line('Case 23-1234', 0.7, 0.1)),
        ...paragraph(['Body of the page runs on and on here.', 'More of the same body text follows.'], 0.1, 0.2),
      ]);
    });
  });
});

describe('tableMarkdown', () => {
  const table = (rows: string[][]) => ({ rows, x0: 0, y0: 0, x1: 1, y1: 1, lines: [] as number[] });

  it('writes a GitHub-style table with the first row as the header', () => {
    expect(tableMarkdown(table(DECISIONS))).toBe(
      [
        '| YEAR | APPROVED | DENIED | PENDING |',
        '| --- | --- | --- | --- |',
        '| 2020 | 30 | 5 |  |',
        '| 2021 | 31 | 4 |  |',
        '| 2022 | 36 | 8 |  |',
        '| 2023 | 25 | 10 |  |',
        '| 2024 | 4 | 9 | 3 |',
      ].join('\n'),
    );
  });

  it('escapes pipes in cell text and leaves the rest as read', () => {
    expect(
      tableMarkdown(
        table([
          ['A', 'B'],
          ['x | y', '**15,16,18'],
          ['16,(17),18', ''],
        ]),
      ),
    ).toBe(['| A | B |', '| --- | --- |', '| x \\| y | **15,16,18 |', '| 16,(17),18 |  |'].join('\n'));
  });
});

describe('pageTextWithTables', () => {
  const intro = paragraph(
    [
      'The access log for the building shows the entries below.',
      'Each row is one badge swipe at a door.',
      'The decisions follow.',
    ],
    0.05,
    0.05,
  );
  const caption = line('Table 1. Decisions by year', 0.05, 0.16);
  const footnote = paragraph(
    ['* Counts as of the close of the year.', 'Source: Office of Records.'],
    0.05,
    0.2 + 6 * 0.035 + 0.01,
  );

  const expected = [
    'The access log for the building shows the entries below.',
    'Each row is one badge swipe at a door.',
    'The decisions follow.',
    'Table 1. Decisions by year',
    '',
    '| YEAR | APPROVED | DENIED | PENDING |',
    '| --- | --- | --- | --- |',
    '| 2020 | 30 | 5 |  |',
    '| 2021 | 31 | 4 |  |',
    '| 2022 | 36 | 8 |  |',
    '| 2023 | 25 | 10 |  |',
    '| 2024 | 4 | 9 | 3 |',
    '',
    '* Counts as of the close of the year.',
    'Source: Office of Records.',
  ].join('\n');

  for (const [name, read] of [
    ['rows', byRows],
    ['columns', byColumns],
  ] as const) {
    it(`writes the table in place, nothing repeated or lost, read as ${name}`, () => {
      const lines = [...intro, caption, ...read(DECISIONS), ...footnote];
      const { text, tables } = pageTextWithTables(lines, textOf);
      expect(tables).toHaveLength(1);
      expect(text).toBe(expected);

      // The words kept as text and the words in the table are the words that went in.
      const kept = lines.filter((_, i) => !tables[0].lines.includes(i));
      const out = [...wordsOf(kept), ...tables[0].rows.flat().flatMap((c) => (c ? c.split(' ') : []))].sort();
      expect(out).toEqual(wordsOf(lines));
    });
  }

  it('returns the lines as they were when there is no table', () => {
    const lines = [...intro, caption, ...footnote];
    const { text, tables } = pageTextWithTables(lines, textOf);
    expect(tables).toEqual([]);
    expect(text).toBe(lines.map(textOf).join('\n'));
  });

  it('writes two tables each in its own place', () => {
    const second = byRows(STR_PROFILE, { y: 0.5 });
    const lines = [...intro, ...byRows(DECISIONS), line('Profiles:', 0.05, 0.45), ...second];
    const { text, tables } = pageTextWithTables(lines, textOf);
    expect(tables.map((t) => t.rows.length)).toEqual([6, 11]);
    const at = (s: string) => text.indexOf(s);
    expect(at('| YEAR')).toBeGreaterThan(at('The decisions follow.'));
    expect(at('Profiles:')).toBeGreaterThan(at('| 2024'));
    expect(at('| Locus')).toBeGreaterThan(at('Profiles:'));
    expect(text).toContain('| D3S1358 | 16,18 | **15,16,18 | 16,18 |');
  });

  it('passes ruled-table rule characters out of the text', () => {
    const lines = [...intro, [{ text: '______', x0: 0.05, y0: 0.19, x1: 0.3, y1: 0.195 }], ...byRows(DECISIONS)];
    const { text } = pageTextWithTables(lines, textOf);
    expect(text).not.toContain('______');
  });
});

/** One word with its own box: x and width as fractions of the page, y its top. */
const box = (text: string, x: number, y: number, width: number, height = 0.012): ScanWord => ({
  text,
  x0: x,
  y0: y,
  x1: x + width,
  y1: y + height,
});

describe('tables as scans really lay them out', () => {
  it('puts a cell set on two lines in one cell, and a number tight against it in its own', () => {
    // Report columns: the date and its time are two lines of one cell; the next column's value begins a hair after them.
    const lines: ScanWord[][] = [
      [
        box('Name', 0.1, 0.1, 0.05),
        box('Place', 0.3, 0.1, 0.05),
        box('Date', 0.6, 0.1, 0.04),
        box('Time', 0.635, 0.1, 0.04),
        box('Code', 0.705, 0.1, 0.05),
      ],
    ];
    for (let r = 0; r < 5; r++) {
      const y = 0.13 + r * 0.05;
      lines.push([
        box('Smith', 0.1, y, 0.05),
        box('Annex', 0.3, y, 0.05),
        box('2/13/2017', 0.62, y, 0.075),
        box('4105', 0.703, y, 0.04),
      ]);
      lines.push([box('5:41:44', 0.62, y + 0.016, 0.055), box('AM', 0.68, y + 0.016, 0.02)]);
    }
    const [table] = findTables(lines);
    expect(table.rows).toHaveLength(6);
    expect(table.rows[0]).toEqual(['Name', 'Place', 'Date Time', 'Code']);
    expect(table.rows[1]).toEqual(['Smith', 'Annex', '2/13/2017 5:41:44 AM', '4105']);
  });

  it('joins a heading set over three lines into one row, and a line under a heading into its cell', () => {
    const lines: ScanWord[][] = [
      [box('Genetic', 0.1, 0.1, 0.06), box('Item', 0.3, 0.1, 0.04), box('Item', 0.5, 0.1, 0.04)],
      [box('marker', 0.1, 0.114, 0.06), box('(swab)', 0.3, 0.114, 0.06), box('(swab)', 0.5, 0.114, 0.06)],
      [box('Ann', 0.3, 0.128, 0.04), box('Bob', 0.5, 0.128, 0.04)],
    ];
    ['A1', 'B2', 'C3', 'D4', 'E5'].forEach((n, k) =>
      lines.push([
        box(n, 0.1, 0.157 + k * 0.015, 0.03),
        box('16,18', 0.3, 0.157 + k * 0.015, 0.05),
        box('9.3', 0.5, 0.157 + k * 0.015, 0.03),
      ]),
    );
    const [table] = findTables(lines);
    expect(table.rows[0]).toEqual(['Genetic marker', 'Item (swab) Ann', 'Item (swab) Bob']);
    expect(table.rows).toHaveLength(6);
  });

  it('puts a heading line under another into the same cell without moving the rows', () => {
    const lines: ScanWord[][] = [
      [box('Marker', 0.1, 0.1, 0.06), box('Item B2', 0.4, 0.1, 0.06), box('Item CE', 0.7, 0.1, 0.06)],
      [box('Major component', 0.37, 0.113, 0.12)],
    ];
    for (let r = 0; r < 5; r++) {
      const y = 0.128 + r * 0.014;
      lines.push([box('X1', 0.1, y, 0.03), box('16,18', 0.4, y, 0.05), box('9,11', 0.7, y, 0.04)]);
    }
    const [table] = findTables(lines);
    expect(table.rows[0]).toEqual(['Marker', 'Item B2 Major component', 'Item CE']);
    expect(table.rows).toHaveLength(6);
  });

  it('drops specks of ruling read as dots and dashes, but keeps a real dash and cuts a pipe stuck to a word', () => {
    const lines = byRows(DECISIONS);
    lines[2].push(box('.', 0.31, 0.3, 0.001), box(':', 0.45, 0.3, 0.001));
    lines[3].push(box('-', 0.2, 0.32, 0.006));
    lines[4].push(box('2022|', 0.05, 0.4, 0));
    const [table] = findTables(lines);
    expect(table.rows[1].join(' ')).not.toMatch(/[.:]/);
    expect(table.rows.flat().join(' ')).toContain('-');
  });

  it('leaves out a legend set apart under the table that reads like two cells', () => {
    const lines = [...byRows(DECISIONS), [box('X - female', 0.1, 0.5, 0.12), box('Y - male', 0.3, 0.5, 0.1)]];
    const [table] = findTables(lines);
    expect(table.rows).toEqual(DECISIONS);
    expect(table.lines).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('is not fooled by a letterhead: an address block beside "Label: value" lines', () => {
    const lines: ScanWord[][] = [
      [box('Sheriff Jerry Pagel', 0.1, 0.1, 0.2), box('Date: March 31, 2006', 0.6, 0.1, 0.25)],
      [box('Attn: Matthew Joy', 0.1, 0.12, 0.18)],
      [box('Calumet County Office', 0.1, 0.14, 0.22), box('Case No: M05-2467', 0.6, 0.14, 0.2)],
      [box('206 Court Street', 0.1, 0.16, 0.18), box('Agency No: 05-0157', 0.6, 0.16, 0.2)],
      [box('Chilton WI 53014', 0.1, 0.18, 0.17), box('Analyst: Culhane', 0.6, 0.18, 0.18)],
    ];
    expect(findTables(lines)).toEqual([]);
  });

  it('is not fooled by a few lines of running text whose gaps fall together', () => {
    const lines: ScanWord[][] = [0, 1, 2].map((r) =>
      ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'].map((t, k) =>
        box(t, 0.05 + k * 0.11, 0.2 + r * 0.03, 0.05),
      ),
    );
    expect(findTables(lines)).toEqual([]);
  });
});
