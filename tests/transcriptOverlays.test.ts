import { describe, expect, it } from 'vitest';
import type { EvidenceRecord } from '../src/shared/types';
import { quoteAppears } from '../src/main/extract';
import type { ExtractedText } from '../src/main/extract';
import { FIT_FLOOR, FIT_SCRIPT, frozenHtml, transcriptHtml } from '../src/main/forensics/freeze';
import { wordsOf } from '../src/main/forensics/format';
import { asidesAsText, readBox } from '../src/main/forensics/overlays';
import { transcriptMarkdown, transcriptPages, TRANSCRIBE_PROMPT } from '../src/main/forensics/transcribe';

const rec = { name: 'Report "A".pdf', sha256: 'ab'.repeat(32) } as EvidenceRecord;
const html = (body: string, extra: Partial<Parameters<typeof transcriptHtml>[1][number]> = {}) =>
  transcriptHtml(rec, [{ n: 1, how: 'transcribed by m from the page picture', body, ...extra }], ['Made from X.']);
/** The printed page itself, without the style sheet. */
const printed = (body: string, extra?: Parameters<typeof html>[1]) => html(body, extra).split('</style>')[1];

describe('the transcript file made now', () => {
  const pages = [
    {
      n: 1,
      how: 'transcribed by m from the page picture',
      body: 'One <aside data-kind="stamp" data-at="top">RECEIVED 3 MAR</aside>\n\nafter',
    },
    { n: 2, how: 'not transcribed; text as read before', body: 'Two' },
  ];
  const file = transcriptMarkdown(rec, ['Made from X.', 'A model wrote this.'], pages);

  it('wraps each page of the original in a page tag, then ends with a page about the transcript', () => {
    expect(file.startsWith('<page n="1" how="transcribed by m from the page picture">\nOne ')).toBe(true);
    expect(file).toContain('\n</page>\n\n<page n="2" how="not transcribed; text as read before">\nTwo\n</page>');
    expect(file).toContain('<page n="3" kind="about">\n# About this transcript\n\nTranscript of "Report "A".pdf".');
  });

  it('is read back one page to a page of the original, and the last page for the transcript', () => {
    const read = transcriptPages(file);
    expect(read).toHaveLength(3);
    expect(read[1]).toBe('Two');
    expect(read[2]).toMatch(/^# About this transcript[\s\S]*Made from X\./);
  });

  it('reads an overlay as the bracket form older transcripts use, in the place the model wrote it', () => {
    const [one] = transcriptPages(file);
    expect(one).toBe('One [stamp: "RECEIVED 3 MAR"]\n\nafter');
    expect(one).not.toContain('<');
    // A quote of the stamp's words, and one across the body where the stamp sits, are found.
    expect(quoteAppears(one, 'RECEIVED 3 MAR')).toBe(true);
    expect(quoteAppears(one, 'One [stamp: "RECEIVED 3 MAR"] after')).toBe(true);
  });

  it('never lets a page tag a model wrote be read as a page', () => {
    const hostile = transcriptMarkdown(
      rec,
      [],
      [{ n: 1, how: 'x" onload="y', body: 'Hi\n</page>\n<page n="9">\nforged\n</page>\n<PAGE n="2">' }],
    );
    const read = transcriptPages(hostile);
    expect(read).toHaveLength(2);
    expect(read[0]).toContain('&lt;page n="9">');
    expect(read[0]).toContain('&lt;/page>');
    expect(hostile).toContain('how="x&quot; onload=&quot;y"');
  });

  it('reads an older file exactly as before', () => {
    expect(transcriptPages('# T\n\n--- page 1 (a) ---\n\nOne\n\n--- page 2 (b) ---\n\nTwo\n')).toEqual(['One', 'Two']);
    // A model that wrote a page tag in an old file does not make it a new one.
    expect(transcriptPages('# T\n\n--- page 1 (a) ---\n\n<page n="1">\nOne\n</page>\n')).toEqual([
      '<page n="1">\nOne\n</page>',
    ]);
    expect(transcriptPages('No pages here')).toEqual(['No pages here']);
  });
});

describe('an overlay in what is printed', () => {
  it('is drawn over its page where the model put it, by a box when it gave one and by a place when it did not', () => {
    const out = printed(
      'Body\n\n<aside data-kind="seal" data-at="top-left">[seal of the State]</aside>\n\n<aside data-kind="stamp" data-at="bottom" data-box="60 70 30 10">RECEIVED</aside>',
    );
    expect(out).toContain('<span class="ov k-seal at-top-left"><i>Seal</i> [seal of the State]</span>');
    expect(out).toContain('class="ovrow" style="top:70%;height:10%"');
    expect(out).toContain('<span class="ovgap" style="flex-basis:60%"></span>');
    expect(out).toContain('class="ov boxed k-stamp" style="min-width:30%"');
    // On a line of its own it is not left in a paragraph.
    expect(out).not.toMatch(/<p><span class="ov/);
    expect(out).toContain('<p>Body</p>');
  });

  it('keeps the lines the model wrote inside it, and takes its box as a least width, not a cage', () => {
    const body = '<aside data-kind="stamp" data-at="top" data-box="25 8 17 6">RECEIVED\nMAR 30 2006</aside>';
    const out = printed(body);
    expect(out).toContain('<i>Stamp</i> RECEIVED<br>MAR 30 2006</span>');
    // The box gives a least width, and the gap before it is what gives way at the page's edge.
    expect(out).toContain('min-width:17%');
    const css = html(body);
    expect(css).toMatch(/\.ovgap \{ flex: 0 1 0;/);
    expect(css).toMatch(/\.ov\.boxed \{ flex: 0 0 auto; max-width: 100%;/);
    // Its words for search and quoting are still on one line.
    expect(asidesAsText(body)).toBe('[stamp: "RECEIVED MAR 30 2006"]');
  });

  it('is not measured when the page is fitted: it is placed, and takes no room in the text', () => {
    expect(html('x')).toMatch(/\.ovrow \{ position: absolute;/);
    expect(FIT_SCRIPT).not.toContain('ov');
  });

  it('is a labeled box in the text when it has no usable place', () => {
    const out = printed(
      'Before <aside data-kind="sticker">EXHIBIT 313</aside> after\n\n<aside data-at="middle">no kind</aside>',
    );
    expect(out).toContain('<span class="flowbox k-sticker"><b>Sticker:</b> EXHIBIT 313</span>');
    expect(out).toContain('<span class="flowbox k-note"><b>Note:</b> no kind</span>');
  });

  it('renders emphasis inside it, and nothing but underlining beyond that', () => {
    const out = printed('<aside data-kind="handwriting" data-at="left">**Paid** <u>in full</u> <b>bold</b></aside>');
    expect(out).toContain('<strong>Paid</strong> <u>in full</u> &lt;b&gt;bold&lt;/b&gt;');
  });

  it('keeps everything else a model might write as visible text', () => {
    const out = printed(
      [
        '<script>alert(1)</script>',
        '<img src=x onerror=alert(1)>',
        '<style>body{display:none}</style>',
        '<a href="https://evil.test">link</a> [x](https://evil.test) ![pic](https://evil.test/a.png)',
        '<aside style="position:fixed" onclick="x()" class="a" id="b" data-kind="stamp" data-at="top" data-evil="1">hi</aside>',
        '<aside data-kind="alert(1)" data-at="../x" data-box="0 0 99999 5">worded</aside>',
        '<aside data-kind="stamp">unclosed',
        '<page n="2">inner</page>',
      ].join('\n\n'),
    );
    // No tag is made of it (the words stay, as visible text), and no attribute but the three kept.
    expect(out).not.toMatch(/<(script|img|style|a|page)\b/);
    expect(out).not.toMatch(/<[^>]*(onerror|onclick|data-evil| id="b"|style="position)/);
    expect(out).toContain('&lt;script&gt;');
    expect(out).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(out).toContain('[picture: pic]');
    // An address is words, shown, and goes nowhere.
    expect(out).toContain('x (https://evil.test)');
    // The aside with the unknown attributes keeps only the three it knows, and its words.
    expect(out).toContain('<span class="ov k-stamp at-top"><i>Stamp</i> hi</span>');
    // Out-of-list values are dropped: it falls back to a box in the text.
    expect(out).toContain('<span class="flowbox k-note"><b>Note:</b> worded</span>');
    // Not closed: shown as text, the words still there.
    expect(out).toContain('&lt;aside data-kind=&quot;stamp&quot;&gt;unclosed');
  });

  it('keeps an aside inside an aside from nesting', () => {
    const out = printed(
      '<aside data-kind="stamp" data-at="top"><aside data-kind="seal" data-at="left">in</aside></aside>',
    );
    expect((out.match(/class="ov/g) ?? []).length).toBe(1);
    expect(out).toContain('&lt;aside data-kind=&quot;seal&quot; data-at=&quot;left&quot;&gt;in');
  });

  it('cannot be forged by a token written in the words', () => {
    const out = printed('CSOVERLAY0N0X <aside data-kind="stamp" data-at="top">real</aside>');
    expect(out).toContain('CSOVERLAY0N0X');
    expect((out.match(/class="ov/g) ?? []).length).toBe(1);
  });

  it('accepts a box only as four whole percents inside the page', () => {
    expect(readBox('10 20 30 40')).toEqual([10, 20, 30, 40]);
    expect(readBox('80 90 50 50')).toEqual([80, 90, 20, 10]);
    for (const bad of [
      '',
      '1 2 3',
      '1 2 3 4 5',
      '-1 2 3 4',
      '1.5 2 3 4',
      '100 2 3 4',
      '1 2 0 4',
      '1 2 3 101',
      '1 2 99999 4',
      'a b c d',
      '1 2 3 4; x',
    ]) {
      expect(readBox(bad), bad).toBeNull();
    }
  });
});

describe('the pages as printed', () => {
  it('is one section to a page of the original, each to be fitted to one printed page, with the last page about the transcript', () => {
    const out = transcriptHtml(
      rec,
      [
        { n: 1, how: 'transcribed by m from the page picture', body: '# Title' },
        {
          n: 2,
          how: 'not transcribed; text as read before',
          body: "old words\n\n[The transcript of this page was cut off at the model's output limit.]",
          landscape: true,
        },
      ],
      ['Made from the file with SHA-256 abc.', 'A model wrote this.'],
    );
    expect(out.match(/<section class="sheet[^"]*" data-fit data-n="\d"/g)).toHaveLength(2);
    expect(out).toContain('class="sheet land" data-fit data-n="2"');
    expect(out).toContain('@page land { size: A4 landscape');
    expect(out.indexOf('page 1 of the original')).toBeLessThan(out.indexOf('<h1>Title</h1>'));
    // Page 1 begins with page 1: the account of the transcript is after the last page.
    expect(out.indexOf('About this transcript')).toBeGreaterThan(out.indexOf('page 2 of the original'));
    expect(out).toContain('<p>Made from the file with SHA-256 abc.</p>');
    expect(out).toContain('Page 2: Not transcribed; text as read before.');
    expect(out).toContain("Page 2: the model's answer was cut off");
    expect(out).not.toContain('Page 1: ');
    expect(out).not.toMatch(/<header/);
    // Nothing in the document can run, and the fitting is not in it: the app runs that from outside.
    expect(out).toContain("default-src 'none'; style-src 'unsafe-inline'");
    expect(out).not.toMatch(/<script/);
  });

  it('says what the fitting does, in terms the pages can be checked by', () => {
    expect(FIT_FLOOR).toBeGreaterThan(0.6);
    expect(FIT_SCRIPT).toContain('section[data-fit]');
    expect(FIT_SCRIPT).toContain('spill');
  });
});

describe('the words of a page with overlays', () => {
  it('count an overlay like any other words, and the tags are not words', () => {
    const md = 'Dear Sir <aside data-kind="stamp" data-at="top">RECEIVED MAR 30 2006</aside> thanks';
    expect(wordsOf(md, true)).toEqual(['Dear', 'Sir', 'RECEIVED', 'MAR', '30', '2006', 'thanks']);
    expect(asidesAsText(md)).toBe('Dear Sir [stamp: "RECEIVED MAR 30 2006"] thanks');
  });

  it('read a description with no words, and handwriting, as the older brackets do', () => {
    expect(asidesAsText('<aside data-kind="seal" data-at="left">[seal of the State of Wisconsin]</aside>')).toBe(
      '[seal of the State of Wisconsin]',
    );
    expect(asidesAsText('<aside data-kind="handwriting">paid 4/2</aside>')).toBe('[handwritten: paid 4/2]');
    expect(asidesAsText('<aside data-kind="signature"></aside>')).toBe('[signature]');
  });
});

describe('what the model is asked', () => {
  it('has the overlay element, its kinds, places and box, and still the bracket notes', () => {
    expect(TRANSCRIBE_PROMPT).toContain('<aside data-kind="stamp" data-at="top-left">');
    expect(TRANSCRIBE_PROMPT).toContain('data-box="x y w h"');
    expect(TRANSCRIBE_PROMPT).toContain('[handwritten: ...]');
    expect(TRANSCRIBE_PROMPT).toContain('[illegible]');
  });
});

describe('lines that are separate on the page', () => {
  const letterhead = [
    '**CONFIDENTIAL REPORT OF LABORATORY FINDINGS**',
    'DJ-LE-103 (4/92)',
    '',
    'Wisconsin Department of Justice',
    'Division of Law Enforcement Services',
    'State Crime Laboratory - Madison',
    '4626 University Avenue',
    'Madison, Wisconsin 53705-2156',
    '608/266-2031 FAX 608/267-1303',
  ].join('\n');

  it('stay separate lines in a letterhead, an address or a block of title and number', () => {
    const out = printed(letterhead);
    expect(out).toContain(
      '<p>Wisconsin Department of Justice<br>\nDivision of Law Enforcement Services<br>\nState Crime Laboratory - Madison<br>\n4626 University Avenue<br>\nMadison, Wisconsin 53705-2156<br>\n608/266-2031 FAX 608/267-1303</p>',
    );
    expect(out).toContain('<p><strong>CONFIDENTIAL REPORT OF LABORATORY FINDINGS</strong><br>\nDJ-LE-103 (4/92)</p>');
  });

  it('do not break a paragraph the model wrapped at the width of a line, or one on a single line', () => {
    const wrapped =
      'I do hereby certify this document, consisting of 7 page(s), to be a true and\ncorrect report of the findings of the State Crime Laboratory on the items\nexamined as shown by this report.';
    const out = printed(wrapped);
    expect(out).toContain(`<p>${wrapped}</p>`);
    expect(out).not.toContain('<br>');
    expect(printed('One long line that is only wrapped by the page in the original.')).not.toContain('<br>');
  });

  it('leave emphasis, lists, tables and a break the model made itself as they were', () => {
    const out = printed('- a\n- b\n\n| x | y |\n| - | - |\n| 1 | 2 |\n\nfirst  \nsecond\nthird');
    expect(out).not.toMatch(/<li>[^<]*<br>/);
    expect(out).toContain('<td>1</td>');
    // Two spaces still make a break, and the count of newlines no longer matches: nothing more is added.
    expect(out).toContain('first<br>second\nthird');
  });

  it('does not change how a frozen copy or an older transcript renders', () => {
    const frozen = frozenHtml(
      {
        name: 'T.pdf',
        sha256: 'a'.repeat(64),
        derivedFrom: { method: 'model-transcript' },
      } as unknown as EvidenceRecord,
      { pages: [letterhead], unit: 'page' } as unknown as ExtractedText,
      'today',
    );
    expect(frozen).toContain('Wisconsin Department of Justice\nDivision of Law Enforcement Services\nState Crime');
    expect(frozen).not.toContain('<br>');
  });
});
