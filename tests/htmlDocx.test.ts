import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { readDocx } from '../src/main/docx';
import { encodePng } from '../src/main/forensics/heic';
import { htmlBlocks, htmlToDocx, parseHtml } from '../src/main/htmlDocx';

const PAGE = (body: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>Not text</title><style>.said { white-space: pre-wrap; } p > b { color: red }</style></head><body>${body}</body></html>`;

describe('a report’s HTML read as a tree', () => {
  it('leaves out styles, scripts and the title, reads entities, and closes what is left open', () => {
    const root = parseHtml(PAGE('<p>One &amp; two &lt;three&gt; &#8220;four&#x201d;<p>Next<ul><li>a<li>b</ul>'));
    const text = JSON.stringify(root);
    expect(text).not.toContain('white-space');
    expect(text).not.toContain('Not text');
    expect(text).toContain('One & two <three> “four”');
    const body = root.kids.find((k) => typeof k !== 'string' && k.tag === 'html') as { kids: unknown[] };
    const tags = (JSON.stringify(body).match(/"tag":"(\w+)"/g) ?? []).join(' ');
    // The second paragraph is beside the first, not inside it; the list's items are two.
    expect(tags).toBe(
      '"tag":"html" "tag":"head" "tag":"meta" "tag":"body" "tag":"p" "tag":"p" "tag":"ul" "tag":"li" "tag":"li"',
    );
  });
});

describe('a report’s HTML as the blocks of a Word document', () => {
  it('keeps headings, paragraphs with their emphasis, and spacing as a browser shows it', () => {
    const blocks = htmlBlocks(
      PAGE(`<h1>Review
        report</h1>
      <div class="meta">Exported by <b>Ana</b>   on 5 December</div>
      <p>The fingerprint is <span class="mono">ab12</span>.</p><h4>Deep</h4>`),
    );
    expect(blocks).toEqual([
      { kind: 'heading', level: 1, text: 'Review report' },
      {
        kind: 'paragraph',
        runs: [
          { text: 'Exported by ', muted: true, small: true },
          { text: 'Ana', muted: true, small: true, bold: true },
          { text: ' on 5 December', muted: true, small: true },
        ],
      },
      { kind: 'paragraph', runs: [{ text: 'The fingerprint is ' }, { text: 'ab12', mono: true }, { text: '.' }] },
      { kind: 'heading', level: 3, text: 'Deep' },
    ]);
  });

  it('writes quotations, lists, line breaks, what was said as it was typed, and a link with its address', () => {
    const blocks = htmlBlocks(
      PAGE(`<blockquote>“the deposit was paid”<br>page 2</blockquote>
      <ol><li>First</li><li>Second <i>thing</i></li></ol>
      <div class="said">Line one
  line two</div>
      <p>See <a href="https://example.com/policy">the policy</a>.</p><hr>`),
    );
    expect(blocks[0]).toEqual({
      kind: 'paragraph',
      runs: [{ text: '“the deposit was paid”\npage 2' }],
      indent: 240,
      quote: true,
    });
    expect(blocks[1]).toMatchObject({ indent: 360, runs: [{ text: '1. ' }, { text: 'First' }] });
    expect(blocks[2]).toMatchObject({
      indent: 360,
      runs: [{ text: '2. ' }, { text: 'Second ' }, { text: 'thing', italic: true }],
    });
    expect(blocks[3]).toEqual({ kind: 'paragraph', runs: [{ text: 'Line one\n  line two' }], shade: true });
    expect(blocks[4]).toMatchObject({ runs: [{ text: 'See the policy (https://example.com/policy).' }] });
    expect(blocks[5]).toEqual({ kind: 'rule' });
  });

  it('writes a table as a table: its heading row, cells across columns, and columns as wide as they need', () => {
    const [grid] = htmlBlocks(
      PAGE(`<table><thead><tr><th>When</th><th>What happened</th></tr></thead><tbody>
        <tr><td>2023-03-14</td><td>The deposit was paid into the account named in the ledger, <b>twice</b>.</td></tr>
        <tr><td colspan="2">Nothing on record for 40 days</td></tr></tbody></table>`),
    );
    if (grid.kind !== 'grid') throw new Error('not a grid');
    expect(grid.widths.reduce((a, b) => a + b, 0)).toBe(9638);
    expect(grid.widths[1]).toBeGreaterThan(grid.widths[0] * 2);
    expect(grid.rows[0]).toMatchObject({
      header: true,
      cells: [{ blocks: [{ runs: [{ text: 'When', bold: true, small: true }] }] }, {}],
    });
    expect(grid.rows[1].cells[1].blocks[0]).toMatchObject({ runs: [{}, { text: 'twice', bold: true }, { text: '.' }] });
    expect(grid.rows[2].cells).toEqual([
      { span: 2, blocks: [{ kind: 'paragraph', runs: [{ text: 'Nothing on record for 40 days' }] }] },
    ]);
  });
});

describe('the Word document made of a report', () => {
  const picture = `data:image/png;base64,${encodePng(400, 100, new Uint8Array(400 * 100 * 4).fill(200)).toString('base64')}`;
  const html = PAGE(`<h1>Comments and findings: Memo.pdf</h1>
    <table class="details"><tr><td>SHA-256</td><td class="mono">${'ab'.repeat(32)}</td></tr></table>
    <h2>Highlights and comments (1)</h2>
    <div class="item"><blockquote>“the personal rating”</blockquote><p class="comment">Check this</p>
    <div class="area"><img src="${picture}" alt=""></div></div>`);

  it('reads back as the report’s words, in order, with its picture, its footer and the page’s number', async () => {
    const bytes = await htmlToDocx(
      html,
      'Comments and findings: Memo.pdf',
      'Memo.pdf · comments · exported 2026-12-05',
    );
    const text = await readDocx(bytes);
    const order = [
      'Comments and findings: Memo.pdf',
      'SHA-256',
      'ab'.repeat(32),
      'Highlights and comments (1)',
      '“the personal rating”',
      'Check this',
    ];
    let at = -1;
    for (const part of order) {
      const next = text.indexOf(part, at + 1);
      expect(next, part).toBeGreaterThan(at);
      at = next;
    }
    const zip = await JSZip.loadAsync(bytes);
    // The picture is in the file at the size it was given, and drawn 300 by 75 points: a pixel is three quarters of one.
    expect(Buffer.from(await zip.file('word/media/image1.png')!.async('uint8array')).length).toBeGreaterThan(50);
    const document = await zip.file('word/document.xml')!.async('string');
    expect(document).toContain('<wp:extent cx="3810000" cy="952500"/>');
    expect(document).toContain('r:embed="rIdImage1"');
    expect(document).toContain('<w:pStyle w:val="Heading2"/>');
    const footer = await zip.file('word/footer1.xml')!.async('string');
    expect(footer).toContain('Memo.pdf · comments · exported 2026-12-05 · page ');
    expect(footer).toContain(' PAGE ');
    expect(footer).toContain(' NUMPAGES ');
    expect(await zip.file('[Content_Types].xml')!.async('string')).toContain('Extension="png"');
  });

  it('is the same file each time it is made from the same report', async () => {
    const a = await htmlToDocx(html, 'T', 'F');
    const b = await htmlToDocx(html, 'T', 'F');
    expect(a.equals(b)).toBe(true);
  });
});
