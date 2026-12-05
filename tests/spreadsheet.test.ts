import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { createTools } from '../src/main/agent/tools';
import { extractPages, quoteAppears } from '../src/main/extract';
import { parseCellRef, readWorkbook, serialDate, sheetCells } from '../src/main/spreadsheet';
import { xlsxBytes } from '../src/main/xlsx';
import { fixture } from './helpers';

/** A workbook written the way Excel writes one: shared strings, a date style, formulas, a hidden sheet and row. */
async function ledgerWorkbook(): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    'xl/workbook.xml',
    `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><workbookPr/><sheets><sheet name="Bank 2023" sheetId="1" r:id="rId1"/><sheet name="Notes" sheetId="2" state="hidden" r:id="rId2"/></sheets></workbook>`,
  );
  zip.file(
    'xl/_rels/workbook.xml.rels',
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="ws" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="ws" Target="/xl/worksheets/sheet2.xml"/></Relationships>`,
  );
  zip.file(
    'xl/sharedStrings.xml',
    `<sst><si><t>Date</t></si><si><t>Payee</t></si><si><t>Amount</t></si><si><r><t>Acme </t></r><r><t>Holdings &amp; Co</t></r></si><si><t xml:space="preserve">Consulting
fee</t></si><si><t>Total</t></si></sst>`,
  );
  zip.file(
    'xl/styles.xml',
    `<styleSheet><numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0.00"/></numFmts><cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/></cellXfs></styleSheet>`,
  );
  zip.file(
    'xl/worksheets/sheet1.xml',
    `<worksheet><cols><col min="4" max="4" hidden="1"/></cols><sheetData>
<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>
<row r="2"><c r="A2" s="1"><v>44999</v></c><c r="B2" t="s"><v>3</v></c><c r="C2" s="2"><v>4500.1000000000004</v></c></row>
<row r="3" hidden="1"><c r="A3" s="1"><v>45000</v></c><c r="B3" t="s"><v>4</v></c><c r="C3"><v>0.30000000000000004</v></c><c r="D3" t="b"><v>1</v></c></row>
<row r="5"><c r="B5" t="s"><v>5</v></c><c r="C5"><f>SUM(C2:C3)</f><v>4500.4</v></c></row>
</sheetData></worksheet>`,
  );
  zip.file(
    'xl/worksheets/sheet2.xml',
    `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Do not send to auditors</t></is></c></row></sheetData></worksheet>`,
  );
  return zip.generateAsync({ type: 'nodebuffer' });
}

describe('reading Excel workbooks', () => {
  it('reads each sheet as rows of cells, with dates, numbers, formulas and what is hidden', async () => {
    const pages = await readWorkbook(await ledgerWorkbook());
    expect(pages).toHaveLength(2);
    expect(pages[0].split('\n')).toEqual([
      'Sheet "Bank 2023" (sheet 1 of 2; rows 1–5; hidden rows 3; hidden columns D)',
      'row\tA\tB\tC\tD',
      '1\tDate\tPayee\tAmount',
      '2\t2023-03-14\tAcme Holdings & Co\t4500.1',
      '3\t2023-03-15\tConsulting fee\t0.3\tTRUE',
      '5\t\tTotal\t4500.4',
      '',
      'Formulas:',
      'C5\t=SUM(C2:C3)',
    ]);
    expect(pages[1]).toContain('Sheet "Notes" (sheet 2 of 2; rows 1–1; hidden sheet)');
    expect(pages[1]).toContain('1\tDo not send to auditors');
  });

  it('reads comments on cells, threaded ones with their author and time, each only once', async () => {
    const zip = await JSZip.loadAsync(await ledgerWorkbook());
    zip.file(
      'xl/worksheets/_rels/sheet1.xml.rels',
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="../comments1.xml"/><Relationship Id="rId2" Type="http://schemas.microsoft.com/office/2017/10/relationships/threadedComment" Target="../threadedComments/threadedComment1.xml"/></Relationships>`,
    );
    zip.file(
      'xl/comments1.xml',
      `<comments><authors><author>J. Smith</author><author>tc={1}</author></authors><commentList><comment ref="B3" authorId="0"><text><r><t>J. Smith:</t></r><r><t xml:space="preserve">
Not in the contract</t></r></text></comment><comment ref="C2" authorId="1"><text><t>[Threaded comment] Your version of Excel allows you to read this threaded comment</t></text></comment></commentList></comments>`,
    );
    zip.file(
      'xl/threadedComments/threadedComment1.xml',
      `<ThreadedComments><threadedComment ref="C2" dT="2023-04-02T10:15:31.00" personId="{P1}" id="{1}"><text>Paid twice &amp; booked once</text></threadedComment></ThreadedComments>`,
    );
    zip.file('xl/persons/person.xml', `<personList><person displayName="A. Auditor" id="{P1}"/></personList>`);
    const [page] = await readWorkbook(await zip.generateAsync({ type: 'nodebuffer' }));
    expect(page.split('\n').slice(-3)).toEqual([
      'Comments:',
      'C2\tA. Auditor, 2023-04-02 10:15: Paid twice & booked once',
      'B3\tJ. Smith: Not in the contract',
    ]);
    expect(sheetCells(page, 'booked once')).toBe("'Bank 2023'!C2 (comment)");
  });

  it('is read as sheets by the text extractor, and a broken workbook says so', async () => {
    const text = await extractPages(await ledgerWorkbook(), 'Ledger.XLSX');
    expect(text.unit).toBe('sheet');
    expect(quoteAppears(text.pages[0], 'Acme Holdings & Co 4500.1')).toBe(true);
    await expect(extractPages(Buffer.from('not a zip'), 'broken.xlsx')).rejects.toThrow(
      /not a valid Excel or OpenDocument file/,
    );
  });

  it('reads the workbooks the app itself writes', async () => {
    const bytes = await xlsxBytes([
      {
        name: 'Answers',
        rows: [
          ['Document', 'Answer'],
          ['lease.pdf', 'Yes'],
          ['n', 12.5],
        ],
      },
    ]);
    const [page] = await readWorkbook(bytes);
    expect(page).toContain('2\tlease.pdf\tYes');
    expect(page).toContain('3\tn\t12.5');
  });

  it('splits a long sheet into parts of whole rows', async () => {
    const rows = Array.from({ length: 3000 }, (_, i) => [`Payment ${i + 1}`, 'x'.repeat(20)]);
    const pages = await readWorkbook(await xlsxBytes([{ name: 'Long', rows }]));
    expect(pages.length).toBeGreaterThan(1);
    expect(pages[0]).toMatch(/rows 1–\d+, part 1 of \d+/);
    expect(pages[1].split('\n')[1]).toBe('row\tA\tB');
    expect(pages.join('\n').match(/^\d+\tPayment/gm)).toHaveLength(3000);
  });

  it('writes Excel dates out', () => {
    expect(serialDate(44999, false)).toBe('2023-03-14');
    expect(serialDate(44999.5, false)).toBe('2023-03-14 12:00');
    expect(serialDate(0.25, false, true)).toBe('06:00');
    expect(serialDate(0, true)).toBe('1904-01-01');
    expect(parseCellRef('$AB$12')).toEqual({ col: 27, row: 12 });
  });

  it('names the cells a quotation was taken from', async () => {
    const [page] = await readWorkbook(await ledgerWorkbook());
    expect(sheetCells(page, 'Acme Holdings')).toBe("'Bank 2023'!B2");
    expect(sheetCells(page, 'Acme Holdings & Co 4500.1')).toBe("'Bank 2023'!B2:C2");
    expect(sheetCells(page, '4500.1 2023-03-15 Consulting')).toBe("'Bank 2023'!A2:C3");
    expect(sheetCells(page, '=SUM(C2:C3)')).toBeNull();
    expect(sheetCells('plain text', 'plain')).toBeNull();
  });
});

describe('quoting a workbook in a finding', () => {
  it('records the sheet and the cells the quotation is in', async () => {
    const f = fixture();
    f.drive.put('/Case/ledger.xlsx', await ledgerWorkbook());
    const tools = createTools({
      project: f.project,
      chatId: 'chat_1',
      memberId: 'mem_1',
      modelLabel: 'Scripted / test-model',
      store: f.store,
      evidence: f.evidence,
      audit: f.audit,
      connectorFor: () => f.drive,
    });
    const tool = (name: string) => tools.find((t) => t.spec.name === name)!;
    const opened: string = await tool('open_document').execute({ source_id: 'src_1', file_id: '/Case/ledger.xlsx' });
    const head = JSON.parse(opened.split('\n')[0]);
    expect(head).toMatchObject({ name: 'ledger.xlsx', unit: 'sheet', total: 2 });
    expect(opened).toContain('--- sheet 1 ---\nSheet "Bank 2023"');

    await tool('record_finding').execute({
      title: 'Fee hidden from view',
      summary: 'A consulting fee sits on a hidden row.',
      severity: 'high',
      citations: [{ evidence_id: head.evidence_id, page: 1, quote: 'Consulting fee' }],
    });
    expect(f.store.db.findings[0].citations[0]).toMatchObject({ unit: 'sheet', page: 1, cells: "'Bank 2023'!B3" });

    await expect(
      tool('record_finding').execute({
        title: 'Wrong amount',
        summary: 'Formatted amount.',
        severity: 'low',
        citations: [{ evidence_id: head.evidence_id, page: 1, quote: '$4,500.10' }],
      }),
    ).rejects.toThrow(/does not appear word for word on sheet 1/);
  });
});
