import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { extractPages } from '../src/main/extract';
import { readWorkbook, sheetCells } from '../src/main/spreadsheet';
import { FORMULA_NOT_READ } from '../src/main/xls';
import { COMMAND_COUNT, FUNCTION_COUNT, formulaText, type FormulaBook } from '../src/main/xlsformula';
import { xorArray, xorVerifier } from '../src/main/offcrypto';
import { compoundFile } from './helpers';

/**
 * Excel 97–2003 (BIFF8) and Excel 5.0/95 (BIFF5) workbooks built record by record, as [MS-XLS] sets them out, so
 * that each kind of record and each formula token is read against a file whose every byte is known. No program that
 * writes .xls files was to hand (LibreOffice is not installed here), so none of these is a file Excel itself saved.
 * The one real formula Excel wrote that is here, in fixtures/locked/rc4-cryptoapi.xls, is read below.
 */

// ---------- Bytes ----------

type Part = Buffer | number[];
const cat = (...parts: Part[]) => Buffer.concat(parts.map((p) => (Buffer.isBuffer(p) ? p : Buffer.from(p))));
const u8 = (n: number) => Buffer.from([n & 0xff]);
const u16 = (n: number) => {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n & 0xffff);
  return b;
};
const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n >>> 0);
  return b;
};
const f64 = (n: number) => {
  const b = Buffer.alloc(8);
  b.writeDoubleLE(n);
  return b;
};
const wide = (s: string) => /[^\x00-\xff]/.test(s);
const chars = (s: string) => Buffer.from(s, wide(s) ? 'utf16le' : 'latin1');
/** An XLUnicodeString: its count (two bytes, or one for a short one), whether characters are two bytes, the characters. */
const xlString = (s: string, countBytes: 1 | 2 = 2) =>
  cat(countBytes === 2 ? u16(s.length) : u8(s.length), u8(wide(s) ? 1 : 0), chars(s));
const rec = (type: number, ...parts: Part[]) => {
  const data = cat(...parts);
  return cat(u16(type), u16(data.length), data);
};
const utf16z = (s: string) => Buffer.from(`${s}\0`, 'utf16le');

// ---------- Records ----------

const BOF = (dt: number, biff = 0x0600) =>
  biff === 0x0600
    ? rec(0x0809, u16(0x0600), u16(dt), u16(0x0dbb), u16(0x07cc), u32(0), u32(6))
    : rec(0x0809, u16(0x0500), u16(dt), u16(0x0dbb), u16(0x07cc));
const EOF = rec(0x000a);
const CONTINUE = (...parts: Part[]) => rec(0x003c, ...parts);

interface SheetSpec {
  name: string;
  /** 0 worksheet, 1 macro sheet, 2 chart. */
  kind?: number;
  hidden?: number;
  records: Buffer[];
  /** Where BOUNDSHEET says it starts, instead of where it does. */
  at?: number;
}

/** A Workbook (or BIFF5 Book) stream: the globals, a BOUNDSHEET for each sheet, then each sheet's records. */
function stream(globals: Buffer[], sheets: SheetSpec[], biff = 0x0600): Buffer {
  const name = (s: string) => (biff === 0x0600 ? xlString(s, 1) : cat(u8(s.length), Buffer.from(s, 'latin1')));
  const bodies = sheets.map((s) => cat(BOF(s.kind === 2 ? 0x20 : s.kind === 1 ? 0x40 : 0x10, biff), ...s.records, EOF));
  const bound = (at: number[]) =>
    sheets.map((s, i) => rec(0x0085, u32(s.at ?? at[i]), u8(s.hidden ?? 0), u8(s.kind ?? 0), name(s.name)));
  const head = cat(BOF(5, biff), ...globals);
  let at = head.length + cat(...bound(sheets.map(() => 0))).length + EOF.length;
  const offsets = bodies.map((b) => ((at += b.length), at - b.length));
  return cat(head, ...bound(offsets), EOF, ...bodies);
}
const xls = (globals: Buffer[], sheets: SheetSpec[], more: Record<string, Buffer> = {}) =>
  compoundFile({ Workbook: stream(globals, sheets), ...more });

const NUMBER = (r: number, c: number, v: number, xf = 0) => rec(0x0203, u16(r), u16(c), u16(xf), f64(v));
const LABEL = (r: number, c: number, s: string) => rec(0x0204, u16(r), u16(c), u16(0), xlString(s));
/** A FORMULA record: its cell, the value last saved (a number, or 8 bytes as they are), its tokens, and what follows them. */
const FORMULA = (r: number, c: number, rgce: Part, value: number | Buffer = 0, extra: Part = []) => {
  const tokens = cat(rgce);
  return rec(
    0x0006,
    u16(r),
    u16(c),
    u16(0),
    Buffer.isBuffer(value) ? value : f64(value),
    u16(0),
    u32(0),
    u16(tokens.length),
    tokens,
    cat(extra),
  );
};
const STRING_RESULT = Buffer.from([0, 0, 0, 0, 0, 0, 0xff, 0xff]);
/** XF records: format 0 (General), 14 (a date), and 164. */
const XF = (ifmt: number) => rec(0x00e0, u16(0), u16(ifmt), Buffer.alloc(16));

// ---------- Formula tokens (BIFF8) ----------

/** "B3", "$B$3", "B$3": row and column, and whether each is relative. */
function cellOf(ref: string) {
  const m = /^(\$?)([A-Z]+)(\$?)(\d+)$/.exec(ref)!;
  let col = 0;
  for (const ch of m[2]) col = col * 26 + ch.charCodeAt(0) - 64;
  return { row: Number(m[4]) - 1, col: col - 1, colRel: !m[1], rowRel: !m[3] };
}
const colField = (c: ReturnType<typeof cellOf>) => (c.col & 0x3fff) | (c.colRel ? 0x4000 : 0) | (c.rowRel ? 0x8000 : 0);
const loc = (ref: string) => {
  const c = cellOf(ref);
  return cat(u16(c.row), u16(colField(c)));
};
const areaLoc = (ref: string) => {
  const [a, b] = ref.split(':').map(cellOf);
  return cat(u16(a.row), u16(b.row), u16(colField(a)), u16(colField(b)));
};
const T = {
  int: (n: number) => cat([0x1e], u16(n)),
  num: (n: number) => cat([0x1f], f64(n)),
  str: (s: string) => cat([0x17], u8(s.length), u8(wide(s) ? 1 : 0), chars(s)),
  bool: (v: boolean) => Buffer.from([0x1d, v ? 1 : 0]),
  err: (code: number) => Buffer.from([0x1c, code]),
  miss: Buffer.from([0x16]),
  ref: (r: string) => cat([0x44], loc(r)),
  area: (r: string) => cat([0x25], areaLoc(r)),
  /** Whole columns or rows as BIFF8 keeps them: rows 1 to 65536, or columns A to IV. */
  rawArea: (r1: number, r2: number, c1: number, c2: number) =>
    cat([0x25], u16(r1), u16(r2), u16(c1 | 0xc000), u16(c2 | 0xc000)),
  refN: (dr: number, dc: number) => cat([0x4c], u16(dr), u16((dc & 0xff) | 0xc000)),
  refNabs: (r: string) => cat([0x4c], loc(r)),
  ref3d: (ixti: number, r: string) => cat([0x5a], u16(ixti), loc(r)),
  area3d: (ixti: number, r: string) => cat([0x3b], u16(ixti), areaLoc(r)),
  refErr: Buffer.from([0x2a, 0, 0, 0, 0]),
  name: (i: number) => cat([0x23], u32(i)),
  nameX: (ixti: number, i: number) => cat([0x39], u16(ixti), u32(i)),
  func: (i: number) => cat([0x41], u16(i)),
  funcVar: (argc: number, i: number) => cat([0x42], u8(argc), u16(i)),
  space: (n: number, type = 0) => Buffer.from([0x19, 0x40, type, n]),
  sum: Buffer.from([0x19, 0x10, 0, 0]),
  attrIf: Buffer.from([0x19, 0x02, 9, 0]),
  attrGoto: Buffer.from([0x19, 0x08, 3, 0]),
  choose: (n: number) => cat([0x19, 0x04], u16(n), Buffer.alloc((n + 1) * 2)),
  array: Buffer.from([0x40, 0, 0, 0, 0, 0, 0, 0]),
  memFunc: (cce: number) => cat([0x29], u16(cce)),
  memArea: (cce: number) => cat([0x26], u32(0), u16(cce)),
  exp: (r: number, c: number) => cat([0x01], u16(r), u16(c)),
  paren: Buffer.from([0x15]),
  add: Buffer.from([0x03]),
  mul: Buffer.from([0x05]),
  pow: Buffer.from([0x07]),
  concat: Buffer.from([0x08]),
  gt: Buffer.from([0x0d]),
  ne: Buffer.from([0x0e]),
  eq: Buffer.from([0x0b]),
  isect: Buffer.from([0x0f]),
  union: Buffer.from([0x10]),
  uminus: Buffer.from([0x13]),
  percent: Buffer.from([0x14]),
};
/** An array constant's values, after the formula: columns and rows less one, then each value. */
const arrayValues = (rows: (number | string)[][]) =>
  cat(
    u8(rows[0].length - 1),
    u16(rows.length - 1),
    ...rows.flat().map((v) => (typeof v === 'number' ? cat([0x01], f64(v)) : cat([0x02], xlString(v)))),
  );

/** The lines of a page under a heading ("Formulas:"), up to the blank line after them. */
function listed(page: string, heading: string): string[] {
  const lines = page.split('\n');
  const at = lines.indexOf(heading);
  if (at < 0) return [];
  const end = lines.indexOf('', at);
  return lines.slice(at + 1, end < 0 ? undefined : end);
}
const formulas = (page: string) => Object.fromEntries(listed(page, 'Formulas:').map((l) => l.split('\t')));

// ---------- A workbook that refers to other sheets, workbooks, names and add-ins ----------

/**
 * Two sheets, "Ledger" and "My Sheet"; another workbook, C:\Docs\Book2.xls, with a sheet "Rates" and a defined name
 * "TaxRate"; the Analysis ToolPak's WORKDAY; and defined names: "Total" (the whole workbook's), "Rate" ("My Sheet"
 * only), Print_Area on Ledger, and a hidden Auto_Open macro.
 */
const references = [
  rec(0x01ae, u16(2), u16(0x0401)), // SUPBOOK 0: this workbook, two sheets
  rec(
    0x01ae,
    u16(1),
    u16(17),
    cat(u8(0), Buffer.from('\u0001C\u0003Docs\u0003Book2.xls', 'latin1')),
    xlString('Rates'),
  ),
  rec(0x0023, u16(0), u32(0), xlString('TaxRate', 1), u16(0)), // EXTERNNAME in Book2.xls
  rec(0x01ae, u16(1), u16(0x3a01)), // SUPBOOK 2: add-ins
  rec(0x0023, u16(0), u32(0), xlString('WORKDAY', 1), u16(0)),
  // EXTERNSHEET: 0 "My Sheet"; 1 Ledger to "My Sheet"; 2 Book2's Rates; 3 the add-ins; 4 Ledger.
  rec(
    0x0017,
    u16(5),
    u16(0),
    u16(1),
    u16(1),
    u16(0),
    u16(0),
    u16(1),
    u16(1),
    u16(0),
    u16(0),
    u16(2),
    u16(0xfffe),
    u16(0xfffe),
    u16(0),
    u16(0),
    u16(0),
  ),
];
const NAME = (name: string, rgce: Buffer, opts: { itab?: number; flags?: number } = {}) =>
  rec(
    0x0018,
    u16(opts.flags ?? 0),
    u8(0),
    u8(name.length),
    u16(rgce.length),
    u16(0),
    u16(opts.itab ?? 0),
    u32(0),
    u8(0),
    chars(name),
    rgce,
  );
const names = [
  NAME('Total', T.area3d(4, '$B$2:$B$9')),
  NAME('Rate', T.num(0.2), { itab: 2 }),
  NAME('\u0006', T.area3d(4, '$A$1:$D$40'), { itab: 1, flags: 0x20 }),
  NAME('\u0001', cat([0x3a], u16(0), u16(0), u16(0)), { flags: 0x20 | 0x01 | 0x02 }),
];

describe('formulas in an .xls workbook', () => {
  it('writes each kind of token back as Excel writes the formula', async () => {
    const cells: [string, Part, Part?][] = [
      [
        '=IF(A1>0,"Yes ""quoted""",)',
        cat(
          T.ref('A1'),
          T.int(0),
          T.gt,
          T.attrIf,
          T.str('Yes "quoted"'),
          T.attrGoto,
          T.miss,
          T.attrGoto,
          T.funcVar(3, 1),
        ),
      ],
      ['=ROUND(-$B$2*10%,2)', cat(T.ref('$B$2'), T.uminus, T.int(10), T.percent, T.mul, T.int(2), T.func(27))],
      [
        '=SUM(A1:A3,C:C,2:2)',
        cat(T.area('A1:A3'), T.rawArea(0, 0xffff, 2, 2), T.rawArea(1, 1, 0, 0xff), T.funcVar(3, 4)),
      ],
      [
        '=(A1+B$1)^2&" units"',
        cat(T.ref('A1'), T.ref('B$1'), T.add, T.paren, T.int(2), T.pow, T.str(' units'), T.concat),
      ],
      ['=SUM(A1:B2 B2:C3)', cat(T.area('A1:B2'), T.area('B2:C3'), T.isect, T.sum)],
      ['=SUM((A1,B1))', cat(T.ref('A1'), T.ref('B1'), T.union, T.paren, T.funcVar(1, 4))],
      [
        '=CHOOSE(2,"a","b")',
        cat(T.int(2), T.choose(2), T.str('a'), T.attrGoto, T.str('b'), T.attrGoto, T.funcVar(3, 100)),
      ],
      ['=A1 <> B1', cat(T.ref('A1'), T.space(1), T.ref('B1'), T.space(1), T.ne)],
      ['=TRUE=NOT(FALSE)', cat(T.bool(true), T.bool(false), T.func(38), T.eq)],
      ['=#DIV/0!', T.err(0x07)],
      ['=0.3+1.5E-07', cat(T.num(0.30000000000000004), T.num(1.5e-7), T.add)],
      [
        '=SUM({1,2;3,"x"})',
        cat(T.array, T.funcVar(1, 4)),
        arrayValues([
          [1, 2],
          [3, 'x'],
        ]),
      ],
      ['=#REF!+1', cat(T.refErr, T.int(1), T.add)],
      ["='My Sheet'!A1", T.ref3d(0, 'A1')],
      ["='Ledger:My Sheet'!$A$1:$B$2", T.area3d(1, '$A$1:$B$2')],
      ['=[Book2.xls]Rates!$A$1*Book2.xls!TaxRate', cat(T.ref3d(2, '$A$1'), T.nameX(2, 1), T.mul)],
      ['=WORKDAY(A1,5)', cat(T.nameX(3, 1), T.ref('A1'), T.int(5), T.funcVar(3, 255))],
      ["=Total*'My Sheet'!Rate", cat(T.name(1), T.name(2), T.mul)],
      ['=SUM(Ledger!$A$1:$A$2)', cat(T.memFunc(11), T.area3d(4, '$A$1:$A$2'), T.funcVar(1, 4))],
      ['=SUM(A1:A2)', cat(T.memArea(9), T.area('A1:A2'), T.funcVar(1, 4)), cat(u16(1), u16(0), u16(1), u16(0), u16(0))],
      ['=UPPER(" naïve ""ok""")', cat(T.str(' naïve "ok"'), T.func(113))],
    ];
    const bytes = xls(
      [...references, ...names],
      [
        { name: 'Ledger', records: cells.map(([, rgce, extra], i) => FORMULA(i, 4, rgce, i, extra ?? [])) },
        { name: 'My Sheet', records: [NUMBER(0, 0, 1)] },
      ],
    );
    const pages = await readWorkbook(bytes);
    const got = formulas(pages[0]);
    cells.forEach(([expected], i) => expect(got[`E${i + 1}`]).toBe(expected));
    // The values are read as before, beside the formulas.
    expect(pages[0]).toContain('\n2\t\t\t\t\t1\n');
    expect(pages[0]).not.toMatch(/could not be read/);
  });

  it('lists the defined names, the files the workbook links to, and Excel 4.0 macro sheets with their formulas', async () => {
    const bytes = xls(
      [...references, ...names],
      [
        { name: 'Ledger', records: [NUMBER(0, 0, 1)] },
        { name: 'My Sheet', records: [] },
        {
          name: 'Macro1',
          kind: 1,
          records: [
            FORMULA(0, 0, cat(T.str('Hi'), T.funcVar(1, 0x8000 | 118))),
            FORMULA(1, 0, cat([0x42, 0x80], u16(0x8000 | 26))),
            FORMULA(2, 0, cat(T.funcVar(0, 55))),
          ],
        },
      ],
    );
    const pages = await readWorkbook(bytes);
    expect(listed(pages[0], 'Defined names:')).toEqual([
      'Total: =Ledger!$B$2:$B$9',
      'Rate (sheet My Sheet only): =0.2',
      'Print_Area (sheet Ledger only): =Ledger!$A$1:$D$40',
      "Auto_Open (hidden; a macro): ='My Sheet'!$A$1",
    ]);
    expect(listed(pages[0], 'Links to other files:')).toEqual(['C:\\Docs\\Book2.xls (sheets Rates)']);
    expect(listed(pages[0], 'Macros:')).toEqual([
      'Excel 4.0 macro sheet: Macro1. Their formulas are listed with their sheets; nothing is run.',
    ]);
    expect(pages[2]).toMatch(/^Sheet "Macro1" \(sheet 3 of 3; rows 1–3; Excel 4\.0 macro sheet\)/);
    expect(formulas(pages[2])).toEqual({ A1: '=ALERT("Hi")', A2: '=FONT?()', A3: '=RETURN()' });
  });

  it('works out a shared formula for each cell that shares it, from the offsets it keeps', async () => {
    // C2:C4 share =A2+B2*$A$1, kept once with C2 as offsets: two columns left, one column left, and $A$1 fixed.
    const shared = rec(
      0x04bc,
      u16(1),
      u16(3),
      u8(2),
      u8(2),
      u8(0),
      u8(3),
      ...(() => {
        const rgce = cat(T.refN(0, -2), T.refN(0, -1), T.refNabs('$A$1'), T.mul, T.add);
        return [u16(rgce.length), rgce];
      })(),
    );
    const bytes = xls(
      [],
      [
        {
          name: 'Ledger',
          records: [
            FORMULA(1, 2, T.exp(1, 2), 5),
            shared,
            FORMULA(2, 2, T.exp(1, 2), 6),
            FORMULA(3, 2, T.exp(1, 2), 7),
          ],
        },
      ],
    );
    const [page] = await readWorkbook(bytes);
    expect(formulas(page)).toEqual({ C2: '=A2+B2*$A$1', C3: '=A3+B3*$A$1', C4: '=A4+B4*$A$1' });
    expect(page).toContain('\n3\t\t\t6\n');
  });

  it('shows an array formula in braces on each of its cells, and a data table as TABLE', async () => {
    const arrayRgce = cat(T.area('A2:A3'), T.area('B2:B3'), T.mul, T.funcVar(1, 4));
    const array = rec(0x0221, u16(1), u16(2), u8(3), u8(3), u16(0), u32(0), u16(arrayRgce.length), arrayRgce);
    // E2:E3 a one-input data table whose row input cell is A1; F2 a two-input one.
    const table = rec(0x0236, u16(1), u16(2), u8(4), u8(4), u8(0x04), u8(0), u16(0), u16(0), u16(0), u16(0));
    const table2 = rec(0x0236, u16(1), u16(1), u8(5), u8(5), u8(0x08), u8(0), u16(0), u16(0), u16(1), u16(0));
    const bytes = xls(
      [],
      [
        {
          name: 'Ledger',
          records: [
            FORMULA(1, 3, T.exp(1, 3), 10),
            array,
            FORMULA(2, 3, T.exp(1, 3), 10),
            FORMULA(1, 4, cat([0x02], u16(1), u16(4)), 1),
            table,
            FORMULA(2, 4, cat([0x02], u16(1), u16(4)), 2),
            FORMULA(1, 5, cat([0x02], u16(1), u16(5)), 3),
            table2,
          ],
        },
      ],
    );
    const [page] = await readWorkbook(bytes);
    expect(formulas(page)).toEqual({
      D2: '{=SUM(A2:A3*B2:B3)}',
      E2: '{=TABLE(A1,)}',
      F2: '{=TABLE(A1,A2)}',
      D3: '{=SUM(A2:A3*B2:B3)}',
      E3: '{=TABLE(A1,)}',
    });
  });

  it('never writes a formula it cannot be sure of: the cell says so, keeps its value, and the sheet counts them', async () => {
    const bad: Part[] = [
      [0xff], // a token no formula has
      [0x1e, 0x01], // PtgInt cut short
      cat(T.int(1), T.int(2)), // two operands and no operator
      T.func(4), // SUM as a function of a fixed number of arguments, which it is not
      T.name(99), // a name the workbook does not have
      T.refN(0, 1), // an offset in a cell's own formula
      T.exp(40, 40), // a shared formula that is not there
      cat(T.ref3d(9, 'A1')), // a sheet reference the workbook does not list
      cat(T.array, T.funcVar(1, 4)), // an array whose values are missing
      T.funcVar(1, 0x8000 | 9999), // a macro command Excel does not have
    ];
    const bytes = xls([], [{ name: 'Ledger', records: bad.map((rgce, i) => FORMULA(i, 0, rgce, 100 + i)) }]);
    const [page] = await readWorkbook(bytes);
    expect(page.split('\n')[0]).toBe('Sheet "Ledger" (sheet 1 of 1; rows 1–10; 10 formulas could not be read)');
    expect(Object.values(formulas(page))).toEqual(Array(10).fill(FORMULA_NOT_READ));
    expect(page).toContain('\n1\t100\n');
    expect(page).toContain('\n10\t109\n');
  });

  it('stops at the end of a formula whatever its tokens say, and never reads past it', () => {
    const book: FormulaBook = {
      biff: 8,
      sheets: ['S'],
      xti: [{ book: 0, first: 0, last: 0 }],
      books: [{ kind: 'self', sheets: [], names: [] }],
      names: [],
      bytes: (b) => b.toString('latin1'),
    };
    const place = { kind: 'cell' as const, row: 0, col: 0, sheet: 0 };
    const whole = cat(T.str('abcdef'), T.num(2), T.ref('A1'), T.area3d(0, 'A1:B2'), T.funcVar(4, 4));
    const read = (n: number) => formulaText(whole.subarray(0, n), Buffer.alloc(0), place, book);
    expect(read(whole.length)).toBe('SUM("abcdef",2,A1,S!A1:B2)');
    // Every shorter run of the same bytes is read as nothing, but the one that ends after the string, which is a
    // whole formula of its own: cut inside a token, the token is not read; cut between two, what is left is not
    // one formula.
    for (let n = 0; n < whole.length; n++) expect(read(n)).toBe(n === 9 ? '"abcdef"' : null);
    // An array constant whose count of values runs past the bytes after the formula.
    expect(formulaText(T.array, cat([0xff], u16(0xffff), [0x01]), place, book)).toBeNull();
    expect(formulaText(T.str('x'), Buffer.alloc(0), place, book)).toBe('"x"');
  });

  it('reads only fixed references where it cannot be sure what a relative one is relative to', () => {
    const book: FormulaBook = {
      biff: 8,
      sheets: ['S'],
      xti: [],
      books: [],
      names: [],
      bytes: (b) => b.toString('latin1'),
    };
    for (const kind of ['name', 'rule', 'chart', 'shared'] as const) {
      const place = { kind, row: 4, col: 4, sheet: 0 };
      expect(formulaText(T.ref('$A$1'), Buffer.alloc(0), place, book)).toBe('$A$1');
      expect(formulaText(T.ref('A1'), Buffer.alloc(0), place, book)).toBeNull();
    }
  });

  it('knows every built-in function and macro command in Excel’s tables', () => {
    expect(FUNCTION_COUNT).toBe(477);
    expect(COMMAND_COUNT).toBe(395);
  });
});

describe('what else an .xls workbook holds', () => {
  it('reads dates in the 1904 system and time counted past a day as Excel shows them', async () => {
    const bytes = xls(
      [rec(0x0022, u16(1)), rec(0x041e, u16(164), xlString('[h]:mm')), XF(0), XF(14), XF(164)],
      [
        {
          name: 'Times',
          records: [NUMBER(0, 0, 0, 1), NUMBER(0, 1, 44999 - 1462, 1), NUMBER(0, 2, 1.25, 2), NUMBER(0, 3, 0.25)],
        },
      ],
    );
    const [page] = await readWorkbook(bytes);
    expect(page).toContain('\n1\t1904-01-01\t2023-03-14\t30:00\t0.25');
  });

  it('reads text with formatting, shared strings and formula results that run on into CONTINUE records', async () => {
    const sst = rec(0x00fc, u32(2), u32(2), xlString('Short'), u16(12), u8(0), Buffer.from('Long sh', 'latin1'));
    const sstRest = CONTINUE(u8(1), Buffer.from('ared!', 'utf16le'));
    const result = rec(0x0207, u16(9), u8(0), Buffer.from('Payee ', 'latin1'));
    const resultRest = CONTINUE(u8(1), Buffer.from('Ünî', 'utf16le'));
    const bytes = xls(
      [sst, sstRest],
      [
        {
          name: 'Text',
          records: [
            rec(0x00fd, u16(0), u16(0), u16(0), u32(1)),
            rec(0x00d6, u16(0), u16(1), u16(0), xlString('Rich text'), u16(0)),
            FORMULA(0, 2, T.str('x'), STRING_RESULT),
            result,
            resultRest,
          ],
        },
      ],
    );
    const [page] = await readWorkbook(bytes);
    expect(page).toContain('\n1\tLong shared!\tRich text\tPayee Ünî');
  });

  it('reads notes and text boxes whose words run across several CONTINUE records', async () => {
    const long = 'Paid twice; see the bank statement for March. '.repeat(6).trim();
    const half = Math.floor(long.length / 2);
    const OBJ = (kind: number, id: number) =>
      rec(0x005d, u16(0x15), u16(0x12), u16(kind), u16(id), Buffer.alloc(14), u32(0));
    const TXO = (cch: number) => rec(0x01b6, u16(0x0212), u16(0), Buffer.alloc(6), u16(cch), u16(16), u32(0));
    const words = (s: string) => [
      CONTINUE(u8(0), Buffer.from(s.slice(0, half), 'latin1')),
      CONTINUE(u8(0), Buffer.from(s.slice(half), 'latin1')),
      CONTINUE(Buffer.alloc(16)),
    ];
    const bytes = xls(
      [],
      [
        {
          name: 'Notes',
          records: [
            NUMBER(1, 1, 5),
            OBJ(0x19, 1),
            TXO(long.length),
            ...words(long),
            OBJ(0x06, 2),
            TXO(long.length),
            ...words(long),
            rec(0x001c, u16(1), u16(1), u16(0), u16(1), xlString('J. Smith'), u8(0)),
          ],
        },
      ],
    );
    const [page] = await readWorkbook(bytes);
    expect(listed(page, 'Comments:')).toEqual([`B2\tJ. Smith: ${long}`]);
    expect(listed(page, 'Text boxes and shapes:')).toEqual([`Text box: ${long}`]);
  });

  it('reads hyperlinks, data validation rules and their messages, page headers and footers', async () => {
    const url = 'https://bank.example/statement?id=7';
    const HLINK_URL = rec(
      0x01b8,
      u16(2),
      u16(2),
      u16(0),
      u16(1),
      Buffer.alloc(16),
      u32(2),
      u32(0x03),
      Buffer.from('e0c9ea79f9bace118c8200aa004ba90b', 'hex'),
      u32(utf16z(url).length),
      utf16z(url),
    );
    const HLINK_PLACE = rec(
      0x01b8,
      u16(3),
      u16(3),
      u16(0),
      u16(0),
      Buffer.alloc(16),
      u32(2),
      u32(0x08),
      u32(9),
      utf16z('Notes!A1'),
    );
    const TOOLTIP = rec(0x0800, u16(0x0800), u16(3), u16(3), u16(0), u16(0), utf16z('Go to the notes'));
    const list = cat([0x17], u8(11), u8(0), Buffer.from('Open\0Closed', 'latin1'));
    const DV = rec(
      0x01be,
      u32(3 | 0x80 | 0x40000),
      xlString('Status'),
      xlString('\0'),
      xlString('Pick one'),
      xlString('\0'),
      u16(list.length),
      u16(0),
      list,
      u16(0),
      u16(0),
      u16(1),
      u16(1),
      u16(9),
      u16(2),
      u16(2),
    );
    const whole = cat(T.int(1), T.int(100));
    const DV2 = rec(
      0x01be,
      u32(1 | (0 << 20)),
      xlString('\0'),
      xlString('Too big'),
      xlString('\0'),
      xlString('Between 1 and 100'),
      u16(3),
      u16(0),
      T.int(1),
      u16(3),
      u16(0),
      whole.subarray(3),
      u16(1),
      u16(1),
      u16(9),
      u16(3),
      u16(3),
    );
    const bytes = xls(
      [],
      [
        {
          name: 'Ledger',
          records: [
            rec(0x0014, xlString('&LDraft&RPage &P of &N')),
            rec(0x0015, xlString('&"Arial,Bold"&12Confidential &&co')),
            LABEL(2, 0, 'Statement'),
            LABEL(3, 0, 'Notes'),
            HLINK_URL,
            HLINK_PLACE,
            TOOLTIP,
            DV,
            DV2,
          ],
        },
      ],
    );
    const [page] = await readWorkbook(bytes);
    expect(listed(page, 'Hyperlinks:')).toEqual([
      `A3:B3\t${url}`,
      'A4\tNotes!A1 (in this workbook) (tooltip: "Go to the notes")',
    ]);
    expect(listed(page, 'Data validation:')).toEqual([
      'C2:C10\tallows a value from the list Open, Closed; input message "Status: Pick one"',
      'D2:D10\tallows a whole number between 1 and 100; error message "Too big: Between 1 and 100"',
    ]);
    expect(listed(page, 'Page header and footer:')).toEqual([
      'Header: left: Draft; right: Page [page] of [pages]',
      'Footer: Confidential &co',
    ]);
    // A quotation from a hyperlink or a rule is cited with its cells.
    expect(sheetCells(page, 'bank.example/statement')).toBe('Ledger!A3:B3 (hyperlink)');
    expect(sheetCells(page, 'Pick one')).toBe('Ledger!C2:C10 (data validation)');
  });

  it('says what a chart plots, and names the VBA modules a workbook holds without running them', async () => {
    const SERIESTEXT = (s: string) => rec(0x100d, u16(0), u8(s.length), u8(0), Buffer.from(s, 'latin1'));
    const BRAI = (id: number, rgce: Buffer) => rec(0x1051, u8(id), u8(2), u16(0), u16(0), u16(rgce.length), rgce);
    const project = Buffer.from(
      'ID="{00000000}"\r\nDocument=ThisWorkbook/&H00000000\r\nModule=Payments\r\nName="VBAProject"\r\n',
    );
    const bytes = xls(
      [rec(0x01ae, u16(2), u16(0x0401)), rec(0x0017, u16(1), u16(0), u16(0), u16(0))],
      [
        {
          name: 'Data',
          records: [
            NUMBER(0, 0, 1),
            BOF(0x20),
            SERIESTEXT('Payments by month'),
            BRAI(1, T.area3d(0, '$A$1:$A$12')),
            EOF,
          ],
        },
        {
          name: 'Chart1',
          kind: 2,
          records: [SERIESTEXT('Totals'), BRAI(1, T.area3d(0, '$B$1:$B$12')), BRAI(2, T.area3d(0, '$A$1:$A$12'))],
        },
      ],
      { '_VBA_PROJECT_CUR/VBA/_VBA_PROJECT': Buffer.alloc(8), '_VBA_PROJECT_CUR/PROJECT': project },
    );
    const pages = await readWorkbook(bytes);
    expect(listed(pages[0], 'Charts:')).toEqual([
      'Chart 1, series values: =Data!$A$1:$A$12',
      'Chart 1: words "Payments by month"',
    ]);
    expect(listed(pages[0], 'Macros:')).toEqual([
      'This workbook holds Visual Basic (VBA) macros, in modules ThisWorkbook (document), Payments. Their code is not read or run.',
    ]);
    expect(pages[1].split('\n').slice(1)).toEqual([
      'A chart sheet: it has no cells.',
      '',
      'Chart:',
      'series values: =Data!$B$1:$B$12',
      'categories: =Data!$A$1:$A$12',
      'words "Totals"',
    ]);
  });

  it('reads an Excel 5.0/95 workbook, its text in the code page it names, and its formulas', async () => {
    // А–я in Windows-1251.
    const cp1251 = (s: string) =>
      Buffer.from(
        [...s].map((ch) => (ch.codePointAt(0)! < 0x80 ? ch.codePointAt(0)! : ch.codePointAt(0)! - 0x0410 + 0xc0)),
      );
    const LABEL5 = (r: number, c: number, s: string) => rec(0x0204, u16(r), u16(c), u16(0), u16(s.length), cp1251(s));
    // BIFF5 tokens: a reference keeps its flags with the row and its column in one byte; a 3-D one names its sheets.
    const ref5 = (row: number, col: number) => cat([0x44], u16(row | 0xc000), u8(col));
    const ref3d5 = (sheet: number, row: number, col: number) =>
      cat([0x3a], u16(0xffff), Buffer.alloc(8), u16(sheet), u16(sheet), u16(row | 0xc000), u8(col));
    const str5 = (s: string) => cat([0x17], u8(s.length), cp1251(s));
    const book = stream(
      [rec(0x0042, u16(1251))],
      [
        {
          name: 'Data',
          records: [
            LABEL5(0, 0, 'Счет'),
            NUMBER(0, 1, 2),
            FORMULA(0, 2, cat(ref5(0, 1), ref3d5(0, 0, 1), T.add, str5('руб'), T.concat), 4),
          ],
        },
      ],
      0x0500,
    );
    const [page] = await readWorkbook(compoundFile({ Book: book }));
    expect(page).toContain('\n1\tСчет\t2\t4');
    expect(formulas(page)).toEqual({ C1: '=B1+Data!B1&"руб"' });
  });

  it('opens a workbook Excel encrypted only to protect it against changes, with Excel’s own password', async () => {
    const plain = stream(
      [],
      [{ name: 'Ledger', records: [NUMBER(0, 0, 42), FORMULA(0, 1, cat(T.ref('A1'), T.int(2), T.mul), 84)] }],
    );
    // FILEPASSWORD after the BOF, with XOR obfuscation keyed to "VelvetSweatshop"; then every record after it
    // obfuscated as Excel does, each byte at its own place in the 16-byte array.
    const bof = plain.subarray(0, 20);
    const filePass = rec(0x002f, u16(0), u16(0x1234), u16(xorVerifier('VelvetSweatshop')));
    const body = Buffer.from(plain.subarray(20));
    // The BOUNDSHEET offset moves by the length of the record put in before it.
    const locked = cat(bof, filePass, body);
    for (let at = 0; at + 4 <= locked.length;) {
      const type = locked.readUInt16LE(at);
      const len = locked.readUInt16LE(at + 2);
      if (type === 0x0085) locked.writeUInt32LE(locked.readUInt32LE(at + 4) + filePass.length, at + 4);
      at += 4 + len;
    }
    const array = xorArray('VelvetSweatshop');
    const rol = (b: number) => ((b << 5) | (b >> 3)) & 0xff;
    for (let at = 0; at + 4 <= locked.length;) {
      const type = locked.readUInt16LE(at);
      const len = locked.readUInt16LE(at + 2);
      const end = at + 4 + len;
      const clear = type === 0x0085 ? 4 : 0;
      if (![0x0809, 0x002f].includes(type))
        for (let n = 0; n < len - clear; n++)
          locked[at + 4 + clear + n] = rol(locked[at + 4 + clear + n]) ^ array[(((end + clear) % 16) + n) % 16];
      at = end;
    }
    const [page] = await readWorkbook(compoundFile({ Workbook: locked }));
    expect(page).toContain('\n1\t42\t84');
    expect(formulas(page)).toEqual({ B1: '=A1*2' });
  });

  it('reads the text of a formula Excel itself wrote, in a workbook it encrypted with a password to open', async () => {
    // fixtures/locked/rc4-cryptoapi.xls: Excel's own file, whose B1 holds a formula typed with spaces around its parts.
    const file = fs.readFileSync(path.join(__dirname, 'fixtures', 'locked', 'rc4-cryptoapi.xls'));
    const { pages } = await extractPages(file, 'rc4-cryptoapi.xls', { passwords: ['Password1234_'] });
    expect(pages[0].split('\n')).toEqual([
      'Sheet "Sheet1" (sheet 1 of 1; rows 1–1)',
      'row\tA\tB',
      '1\tlorem ipsum\t3',
      '',
      'Formulas:',
      'B1\t= 1 + 2',
    ]);
  });

  it('reads what is there of a damaged workbook and says what is missing, without reading past the end', async () => {
    const whole = stream(
      [],
      [
        { name: 'A', records: [NUMBER(0, 0, 1)] },
        { name: 'B', records: [NUMBER(0, 0, 2), NUMBER(1, 0, 3)] },
      ],
    );
    // Cut partway through B's last record.
    const pages = await readWorkbook(compoundFile({ Workbook: whole.subarray(0, whole.length - 10) }));
    expect(pages[0]).toContain('\n1\t1');
    expect(pages[1].split('\n')[0]).toBe(
      'Sheet "B" (sheet 2 of 2; rows 1–1; the file ends partway through this sheet, so what came after is missing)',
    );
    // A sheet said to start past the end of the stream.
    const away = await readWorkbook(xls([], [{ name: 'Gone', at: 99_999, records: [] }]));
    expect(away[0]).toContain('could not be read');
    // Globals cut short before their end.
    await expect(readWorkbook(compoundFile({ Workbook: whole.subarray(0, 30) }))).rejects.toThrow(/damaged/);
  });

  it('reads a workbook stream saved outside a compound file, and says plainly that Excel 2.x–4.0 files are not read', async () => {
    const raw = stream([], [{ name: 'Raw', records: [NUMBER(0, 0, 7)] }]);
    expect((await readWorkbook(raw))[0]).toContain('\n1\t7');
    const biff4 = cat(rec(0x0409, u16(0), u16(0x10), u16(0)), EOF);
    await expect(readWorkbook(biff4)).rejects.toThrow(/Excel 2\.x–4\.0 workbook/);
  });
});
