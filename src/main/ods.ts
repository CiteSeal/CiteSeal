import type JSZip from 'jszip';
import {
  attr,
  type Hidden,
  MAX_COLUMNS,
  MAX_ROWS,
  numberText,
  type ReadSheet,
  SheetBuilder,
  unescapeXml,
} from './spreadsheet';

/**
 * OpenDocument spreadsheets (.ods, as LibreOffice and others save them), read into the same sheets as an Excel
 * workbook: values as stored (office:value, not the text shown), dates written out, formulas, comments
 * (annotations) with their author and date, and hidden sheets, rows and columns.
 */

/** A run of repeated rows or columns that holds something is written out at most this many times. */
const MAX_REPEAT = 1000;

/** The words of a cell's or an annotation's paragraphs, one space between paragraphs. */
function paragraphs(xml: string): string {
  return [...xml.matchAll(/<text:(?:p|h)\b[^>]*?(?:\/>|>([^]*?)<\/text:(?:p|h)>)/g)]
    .map((m) =>
      unescapeXml(
        (m[1] ?? '')
          .replace(/<text:s\b[^>]*?\/>/g, (tag) => ' '.repeat(Number(attr(tag, 'text:c') ?? 1)))
          .replace(/<text:(?:tab|line-break)\b[^>]*?\/>/g, ' ')
          .replace(/<[^>]+>/g, ''),
      ),
    )
    .join(' ');
}

/** "2023-03-14T09:30:00" as the app writes dates: "2023-03-14 09:30", or just the day at midnight. */
function odsDate(v: string): string {
  const m = /^(-?\d{4,}-\d{2}-\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(v);
  if (!m) return v;
  if (!m[2] || (m[2] === '00' && m[3] === '00' && (m[4] ?? '00') === '00')) return m[1];
  return `${m[1]} ${m[2]}:${m[3]}${m[4] && m[4] !== '00' ? `:${m[4]}` : ''}`;
}

/** "PT09H30M00S" as "09:30". */
function odsTime(v: string): string {
  const m = /^-?P(?:(\d+)D)?T(\d+)H(\d+)M(\d+(?:\.\d+)?)S$/.exec(v);
  if (!m) return v;
  const h = Number(m[1] ?? 0) * 24 + Number(m[2]);
  const s = Math.round(Number(m[4]));
  return `${String(h).padStart(2, '0')}:${m[3].padStart(2, '0')}${s ? `:${String(s).padStart(2, '0')}` : ''}`;
}

/** An OpenFormula as Excel writes it: "of:=SUM([.C2:.C3])" as "=SUM(C2:C3)", "[Other.A1]" as "Other!A1". */
function odsFormula(f: string): string {
  return f.replace(/^(?:of|oooc|msoxl):/, '').replace(/\[([^\]]*)\]/g, (_m, inner: string) =>
    inner
      .split(':')
      .map((part) => {
        const dot = part.lastIndexOf('.');
        const sheet = part.slice(0, Math.max(0, dot)).replace(/^\$/, '');
        return sheet ? `${sheet}!${part.slice(dot + 1)}` : part.slice(dot + 1);
      })
      .join(':'),
  );
}

export async function readOds(zip: JSZip): Promise<ReadSheet[]> {
  const content = await zip.file('content.xml')?.async('string');
  if (!content || !/<office:spreadsheet\b/.test(content))
    throw new Error('This file is not an OpenDocument spreadsheet: it has no spreadsheet in content.xml.');

  // Which table, row and column styles hide what they style.
  const hiddenTables = new Set<string>();
  for (const m of content.matchAll(/<style:style\b([^>]*)>([^]*?)<\/style:style>/g)) {
    const name = attr(`<x${m[1]}>`, 'style:name');
    const props = /<style:table-properties\b[^>]*>/.exec(m[2])?.[0];
    if (name && props && attr(props, 'table:display') === 'false') hiddenTables.add(name);
  }

  const sheets: ReadSheet[] = [];
  for (const t of content.matchAll(/<table:table(?=[\s>])([^>]*)>([^]*?)<\/table:table>/g)) {
    const tag = `<x${t[1]}>`;
    const hidden: Hidden = hiddenTables.has(attr(tag, 'table:style-name') ?? '') ? 'hidden' : 'visible';
    const b = new SheetBuilder(attr(tag, 'table:name') ?? `Sheet${sheets.length + 1}`, hidden);
    const body = t[2];

    let col = 0;
    for (const c of body.matchAll(/<table:table-column(?=[\s/>])[^>]*>/g)) {
      const repeat = Math.min(Number(attr(c[0], 'table:number-columns-repeated') ?? 1), MAX_COLUMNS);
      if (attr(c[0], 'table:visibility') === 'collapse' || attr(c[0], 'table:visibility') === 'filter')
        for (let k = 0; k < Math.min(repeat, 200); k++) b.sheet.hiddenCols.push(col + k);
      col += repeat;
    }

    let rowN = 1;
    for (const r of body.matchAll(/<table:table-row(?=[\s/>])([^>]*?)(?:\/>|>([^]*?)<\/table:table-row>)/g)) {
      if (rowN > MAX_ROWS) break;
      const rtag = `<x${r[1]}>`;
      const rowRepeat = Number(attr(rtag, 'table:number-rows-repeated') ?? 1);
      const rowHidden = ['collapse', 'filter'].includes(attr(rtag, 'table:visibility') ?? '');
      // Each cell of the row, as it is to be written in every row the row stands for.
      const cells: {
        col: number;
        text: string;
        formula?: string;
        note?: { text: string; author?: string; date?: string };
      }[] = [];
      let c = 0;
      for (const m of (r[2] ?? '').matchAll(
        /<table:(covered-)?table-cell(?=[\s/>])([^>]*?)(?:\/>|>([^]*?)<\/table:(?:covered-)?table-cell>)/g,
      )) {
        const ctag = `<x${m[2]}>`;
        const repeat = Math.min(Number(attr(ctag, 'table:number-columns-repeated') ?? 1), MAX_COLUMNS);
        let inner = m[3] ?? '';
        const annotation = /<office:annotation\b[^>]*>([^]*?)<\/office:annotation>/.exec(inner);
        inner = inner.replace(/<office:annotation\b[^]*?<\/office:annotation>/g, '');
        const type = attr(ctag, 'office:value-type');
        let text: string;
        if (type === 'float' || type === 'percentage' || type === 'currency')
          text = numberText(attr(ctag, 'office:value') ?? paragraphs(inner));
        else if (type === 'date') text = odsDate(attr(ctag, 'office:date-value') ?? '');
        else if (type === 'time') text = odsTime(attr(ctag, 'office:time-value') ?? '');
        else if (type === 'boolean') text = attr(ctag, 'office:boolean-value') === 'true' ? 'TRUE' : 'FALSE';
        else text = attr(ctag, 'office:string-value') ?? paragraphs(inner);
        const formula = attr(ctag, 'table:formula');
        const note = annotation
          ? {
              text: paragraphs(annotation[1]),
              author: /<dc:creator>([^]*?)<\/dc:creator>/.exec(annotation[1])?.[1],
              date: /<dc:date>([^]*?)<\/dc:date>/.exec(annotation[1])?.[1],
            }
          : undefined;
        // A run of empty cells is only skipped over; one with something in it is written out each time.
        if (text.trim() || formula || note)
          for (let k = 0; k < Math.min(repeat, MAX_REPEAT); k++)
            cells.push({ col: c + k, text, ...(formula ? { formula } : {}), ...(note ? { note } : {}) });
        c += repeat;
        if (c >= MAX_COLUMNS) break;
      }
      const times = cells.length ? Math.min(rowRepeat, MAX_REPEAT) : rowRepeat;
      for (let k = 0; k < times && rowN + k <= MAX_ROWS; k++) {
        const row = rowN + k;
        if (rowHidden && cells.length) b.sheet.hiddenRows.push(row);
        for (const cell of cells) {
          b.set(row, cell.col, cell.text);
          if (cell.formula) b.formula(row, cell.col, odsFormula(cell.formula));
          if (cell.note)
            b.comment(
              row,
              cell.col,
              cell.note.text,
              cell.note.author && unescapeXml(cell.note.author),
              cell.note.date && odsDate(cell.note.date),
            );
        }
      }
      // A hidden run of empty rows is still worth naming, when it is not the endless empty tail of a sheet.
      if (rowHidden && !cells.length && rowRepeat <= 200)
        for (let k = 0; k < rowRepeat; k++) b.sheet.hiddenRows.push(rowN + k);
      rowN += rowRepeat;
    }
    sheets.push(b.done());
  }
  return sheets;
}
