import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createTools } from '../src/main/agent/tools';
import { extractPages } from '../src/main/extract';
import { compareTexts, dateDensity, extractFacts } from '../src/main/forensics/analysis';
import { evidenceImage, imageKey } from '../src/main/forensics/images';
import { inspectMetadata, parsePdfDate } from '../src/main/forensics/metadata';
import { localOcr, OCR_ENGINE, stopOcr } from '../src/main/forensics/ocr';
import { spreadTimes, type VideoOpener } from '../src/main/forensics/video';
import { stripFences, transcribeDocument, transcribeJob, transcriptPages } from '../src/main/forensics/transcribe';
import { finishBatch, submitBatch } from '../src/main/forensics/pagejob';
import type { BatchClient, BatchItem } from '../src/main/models/batch';
import type { ModelProvider, ModelRequest } from '../src/main/models/types';
import { toAnthropicMessages } from '../src/main/models/anthropic';
import { toWireMessages } from '../src/main/models/openaiCompat';
import type { ModelTurn as Turn } from '../src/main/models/types';
import { fixture } from './helpers';

const file = (name: string) => fs.readFileSync(path.join(__dirname, 'fixtures', name));
afterAll(() => stopOcr());

describe('embedded metadata', () => {
  it('reads camera, times, editing software and GPS from a photograph', async () => {
    const r = await inspectMetadata(file('photo.jpg'), 'photo.jpg');
    expect(r.detectedType).toBe('jpeg');
    expect(r.fields).toMatchObject({
      'Camera make': 'Canon',
      'Camera model': 'EOS R6',
      Software: 'Adobe Photoshop 25.0',
    });
    expect(r.fields.Latitude).toBeCloseTo(51.507, 2);
    expect(r.fields.Longitude).toBeCloseTo(-0.1275, 2);
    const notes = r.observations.join('\n');
    expect(notes).toMatch(/editing tool/);
    expect(notes).toMatch(/modified .* after it was taken/);
    expect(notes).toMatch(/GPS/);
  });

  it('says so when a picture has had its metadata removed', async () => {
    const r = await inspectMetadata(file('stripped.jpg'), 'stripped.jpg');
    expect(r.fields).toEqual({});
    expect(r.observations[0]).toMatch(/no embedded metadata/);
  });

  it('reports authors, tracked changes and comments in a Word file', async () => {
    const r = await inspectMetadata(file('tracked.docx'), 'tracked.docx');
    expect(r.fields).toMatchObject({
      Author: 'Alice Author',
      'Last modified by': 'Bob Editor',
      Revision: '7',
      Company: 'Acme Corp',
      'Tracked insertions': 1,
      'Tracked deletions': 1,
      Comments: 1,
    });
    expect(r.observations.join('\n')).toMatch(/2 tracked changes/);
    expect(r.observations.join('\n')).toMatch(/Created by "Alice Author" but last saved by "Bob Editor"/);
  });

  it('reads a PDF and counts how often it was saved', async () => {
    const r = await inspectMetadata(file('scan.pdf'), 'scan.pdf');
    expect(r.fields.Pages).toBe(1);
    expect(r.fields['Times saved (%%EOF markers)']).toBe(1);
    expect(r.fields['Digital signature']).toBe(false);
    expect(parsePdfDate("D:20240131093000+01'00'")).toBe('2024-01-31T09:30:00+01:00');
  });

  it('reads recording time, duration, tracks and encoder from a video', async () => {
    const r = await inspectMetadata(file('clip.mp4'), 'clip.mp4');
    expect(r.detectedType).toBe('mp4');
    expect(r.fields.Created).toBe('2024-03-14T09:15:00.000Z');
    expect(r.fields['Duration (seconds)']).toBeCloseTo(2, 0);
    expect(r.fields.Tracks).toMatch(/video \(avc1\) 320x240/);
    expect(r.fields.Tracks).toMatch(/audio \(mp4a\)/);
    expect(r.observations.join('\n')).toMatch(/conversion software/);
  });

  it('notices content that does not match the file extension', async () => {
    const r = await inspectMetadata(file('photo.jpg'), 'contract.pdf');
    expect(r.observations[0]).toMatch(/ends in "\.pdf" but the content is JPEG/);
  });
});

describe('reading text from pictures', () => {
  it('reads a photographed letter on this computer and marks the page as OCR', async () => {
    const t = await extractPages(file('scan.png'), 'scan.png', { ocr: localOcr });
    expect(t.pages[0]).toContain('Invoice 1042 is due on 14 March 2024');
    expect(t.pages[0]).toContain('51,200.00');
    expect(t.ocr?.[1]).toBeGreaterThan(60);
  }, 60_000);

  it('returns each word with where it sits as a fraction of the picture, and names its settings', async () => {
    const read = await localOcr(file('scan.png'), { width: 1100, height: 520 });
    const words = read.lines.flat();
    expect(words.map((w) => w.text)).toContain('PAYMENT');
    for (const w of words) {
      expect(w.x0).toBeGreaterThanOrEqual(0);
      expect(w.x1).toBeLessThanOrEqual(1);
      expect(w.y1).toBeLessThanOrEqual(1);
      expect(w.x1).toBeGreaterThan(w.x0);
      expect(w.confidence).toBeGreaterThanOrEqual(0);
    }
    // Without the picture's size only the text comes back.
    expect((await localOcr(file('scan.png'))).lines).toEqual([]);
    expect(OCR_ENGINE).toBe('tesseract.js 7, English (best_int), automatic segmentation, 300 dpi, page layout 3');
  }, 60_000);

  it('reads a scanned PDF page that has no text of its own', async () => {
    const without = await extractPages(file('scan.pdf'), 'scan.pdf');
    expect(without.pages[0].trim()).toBe('');
    const t = await extractPages(file('scan.pdf'), 'scan.pdf', { ocr: localOcr });
    expect(t.pages[0]).toContain('Northwind Logistics Ltd');
    expect(t.ocr).toHaveProperty('1');
  }, 60_000);
});

describe('tables in a picture, read by the real recognizer', () => {
  // Two invented pages (see tests/fixtures/tables/README.md): a table ruled in a grid, and one with no lines at all.
  const read = (name: string) => extractPages(file(`tables/${name}`), name, { ocr: localOcr });

  it('finds a ruled table, keeps its blank cell, and writes it in place in the page text', async () => {
    const t = await read('parts-inventory.png');
    expect(t.grids?.[1]).toHaveLength(1);
    const { rows } = t.grids![1][0];
    expect(rows).toHaveLength(7);
    expect(rows.every((r) => r.length === 5)).toBe(true);
    expect(rows[0]).toEqual(['Part No.', 'Description', 'Qty', 'Unit', 'Bin']);
    expect(rows[1]).toEqual(['A-1001', 'Hex bolt M8 x 40', '120', 'each', 'B-04']);
    expect(rows[4]).toEqual(['B-2215', 'Cable tie, 300 mm', '', 'pack', 'C-14']);
    expect(rows[6][1]).toBe('Work gloves, large');
    // The title and the note under the table stay lines of the page, on either side of it.
    const text = t.pages[0];
    expect(text.indexOf('Parts inventory, east store')).toBeLessThan(text.indexOf('| Part No. | Description |'));
    expect(text.indexOf('| C-3305 |')).toBeLessThan(text.indexOf('Counted on the first of the month'));
    expect(text).toContain('| B-2215 | Cable tie, 300 mm |  | pack | C-14 |');
    expect(t.tables).toEqual({ 1: 1 });
  }, 60_000);

  it('finds a table with no lines, header row and blank cell included', async () => {
    const t = await read('visit-schedule.png');
    expect(t.grids?.[1]).toHaveLength(1);
    const { rows } = t.grids![1][0];
    expect(rows).toHaveLength(7);
    expect(rows.every((r) => r.length === 5)).toBe(true);
    expect(rows[0]).toEqual(['Date', 'Site', 'Crew', 'Start', 'Status']);
    expect(rows[1]).toEqual(['Mon 3 Mar', 'North Depot', 'Crew A', '08:00', 'Done']);
    expect(rows[3]).toEqual(['Wed 5 Mar', 'North Depot', 'Crew A', '08:00', '']);
    expect(rows[6]).toEqual(['Mon 10 Mar', 'River Lock', 'Crew C', '07:30', 'Open']);
    expect(t.pages[0]).toContain('| Wed 5 Mar | North Depot | Crew A | 08:00 |  |');
  }, 60_000);
});

describe('comparing and mining text', () => {
  it('finds what changed between two versions and where', () => {
    const a = [
      'The fee is 48,500 USD per month.\nEither party may terminate on 90 days notice.',
      'Governing law: England.',
    ];
    const b = [
      'The fee is 51,200 USD per month.\nEither party may terminate on 90 days notice.',
      'Governing law: England.\nThis clause was added later.',
    ];
    const d = compareTexts(a, b);
    expect(d.onlyInA).toEqual([{ page: 1, text: 'The fee is 48,500 USD per month.' }]);
    expect(d.onlyInB).toEqual([
      { page: 1, text: 'The fee is 51,200 USD per month.' },
      { page: 2, text: 'This clause was added later.' },
    ]);
    expect(d.similarity).toBeGreaterThan(0.5);
    expect(compareTexts(a, a)).toMatchObject({ similarity: 1, onlyInA: [], onlyInB: [] });
  });

  it('pulls out dates, amounts and contact details with their pages', () => {
    const { facts } = extractFacts([
      'Signed on 3 March 2022. Fee: USD 48,500 monthly.',
      'Invoice dated 2024-03-14 for $51,200.00. Contact billing@northwind.example or +44 20 7946 0958. See https://northwind.example/pay',
    ]);
    const got = facts.map((f) => `${f.kind}:${f.value}@${f.page}`);
    expect(got).toEqual(
      expect.arrayContaining([
        'date:3 March 2022@1',
        'amount:USD 48,500@1',
        'date:2024-03-14@2',
        'amount:$51,200.00@2',
        'email:billing@northwind.example@2',
        'phone:+44 20 7946 0958@2',
        'url:https://northwind.example/pay@2',
      ]),
    );
    expect(facts.find((f) => f.value === '2024-03-14')?.kind).toBe('date');
  });
});

describe('finding dates deep in a long document', () => {
  // 300 pages, each with one date, so the first 200 matches end at page 200.
  const pages = Array.from({ length: 300 }, (_, i) => `Entry on 11/${(i % 28) + 1}/05, page ${i + 1}.`);

  it('lists a limited number of dates and says which page the next call starts at', () => {
    const first = extractFacts(pages, ['date'], 200);
    expect(first.facts).toHaveLength(200);
    expect(first.truncated).toBe(true);
    expect(first.nextPage).toBe(201);
    const rest = extractFacts(pages, ['date'], 200, { from: first.nextPage });
    expect(rest.facts).toHaveLength(100);
    expect(rest.facts[0].page).toBe(201);
    expect(rest.truncated).toBe(false);
    expect(rest.nextPage).toBeUndefined();
  });

  it('looks only at the pages asked for, and lists a page whole or not at all', () => {
    const got = extractFacts(pages, ['date'], 200, { from: 250, to: 252 });
    expect(got.facts.map((f) => f.page)).toEqual([250, 251, 252]);
    const crowded = extractFacts(['1/2/05 and 1/3/05 and 1/4/05', '1/5/05'], ['date'], 2);
    // The first page is listed even though it alone is over the limit; the second would not fit.
    expect(crowded.facts).toHaveLength(3);
    expect(crowded.nextPage).toBe(2);
    expect(extractFacts(['1/2/05', '1/3/05 and 1/4/05'], ['date'], 2).nextPage).toBe(2);
  });

  it('counts the dates of each stretch of pages, leaving out the stretches with none', () => {
    const sparse = [...pages.slice(0, 120)].map((p, i) => (i >= 50 && i < 100 ? 'no dates here' : p));
    expect(dateDensity(sparse, 50)).toEqual([
      { pages: '1-50', dates: 50 },
      { pages: '101-120', dates: 20 },
    ]);
  });
});

describe('forensic tools in a review', () => {
  const setup = () => {
    const fx = fixture();
    fx.evidence.ocr = localOcr;
    fx.drive.put('/Case/scan.png', file('scan.png'));
    fx.drive.put('/Case/photo.jpg', file('photo.jpg'));
    fx.drive.put('/Case/clip.mp4', file('clip.mp4'));
    fx.drive.put(
      '/Case/contract-v2.txt',
      'This Agreement renews automatically for successive two-year terms.\nEither party may terminate on 90 days notice.',
    );
    fx.drive.put('/Case/copy of contract.txt', fx.drive.files.get('/Case/contract.txt')!.bytes);
    const tools = createTools({
      project: fx.project,
      chatId: 'chat_1',
      memberId: 'mem_1',
      modelLabel: 'test / model',
      store: fx.store,
      evidence: fx.evidence,
      audit: fx.audit,
      connectorFor: () => fx.drive,
      loadImage: (ref) => evidenceImage(fx.evidence, fx.evidence.get(ref.evidenceId, fx.project.id), ref),
    });
    const tool = (name: string) => tools.find((t) => t.spec.name === name)!;
    const open = async (p: string) => {
      const out = await tool('open_document').execute({ source_id: 'src_1', file_id: p });
      return (JSON.parse(out.split('\n')[0]) as { evidence_id: string }).evidence_id;
    };
    return { ...fx, tool, open };
  };

  it('records a finding from OCR text and flags it as such', async () => {
    const { tool, open, store } = setup();
    const out = await tool('open_document').execute({ source_id: 'src_1', file_id: '/Case/scan.png' });
    expect(out).toContain('ocr_note');
    const id = (JSON.parse(out.split('\n')[0]) as { evidence_id: string }).evidence_id;
    await tool('record_finding').execute({
      title: 'Invoice due date',
      summary: 'x',
      severity: 'low',
      citations: [{ evidence_id: id, page: 1, quote: 'Invoice 1042 is due on 14 March 2024' }],
    });
    expect(store.db.findings[0].citations[0].ocr).toBe(true);
    void open;
  }, 60_000);

  it('still acquires a video and reports its metadata', async () => {
    const { tool } = setup();
    const opened = JSON.parse(
      await tool('open_document').execute({ source_id: 'src_1', file_id: '/Case/clip.mp4' }),
    ) as { evidence_id: string; text_unavailable: string };
    expect(opened.text_unavailable).toMatch(/video/);
    const meta = JSON.parse(await tool('inspect_metadata').execute({ evidence_id: opened.evidence_id })) as {
      detected_type: string;
      embedded: Record<string, unknown>;
    };
    expect(meta.detected_type).toBe('mp4');
    expect(meta.embedded.Created).toBe('2024-03-14T09:15:00.000Z');
  });

  it('compares versions, spots identical copies and extracts facts', async () => {
    const { tool, open } = setup();
    const v1 = await open('/Case/contract.txt');
    const v2 = await open('/Case/contract-v2.txt');
    const copy = await open('/Case/copy of contract.txt');
    const diff = JSON.parse(await tool('compare_documents').execute({ evidence_id_a: v1, evidence_id_b: v2 })) as {
      a: { only_here: { text: string }[] };
      b: { only_here: { text: string }[] };
    };
    expect(diff.a.only_here[0].text).toContain('one-year');
    expect(diff.b.only_here[0].text).toContain('two-year');
    expect(
      JSON.parse(await tool('compare_documents').execute({ evidence_id_a: v1, evidence_id_b: copy })),
    ).toMatchObject({ identical_files: true });
    const listed = JSON.parse(await tool('list_evidence').execute({})) as { identical_content: { paths: string[] }[] };
    expect(listed.identical_content[0].paths.sort()).toEqual(['/Case/contract.txt', '/Case/copy of contract.txt']);
    const facts = JSON.parse(await tool('extract_facts').execute({ evidence_id: v1 })) as { facts: unknown[] };
    expect(facts.facts).toEqual([]);
  });

  it('shows the same picture twice in a run and refuses a third look, writing nothing for it', async () => {
    const { tool, open, audit } = setup();
    const photo = await open('/Case/photo.jpg').catch(async () => {
      const all = JSON.parse(await tool('list_evidence').execute({})) as {
        documents: { evidence_id: string; name: string }[];
      };
      return all.documents.find((d) => d.name === 'photo.jpg')!.evidence_id;
    });
    const first = await tool('view_image').run({ evidence_id: photo });
    const second = await tool('view_image').run({ evidence_id: photo });
    expect(first.images).toHaveLength(1);
    expect(second.images).toHaveLength(1);
    const logged = audit.readAll().length;
    await expect(tool('view_image').run({ evidence_id: photo })).rejects.toThrow(
      /already shown to you twice in this turn.*what you noted from it stands.*could not be read/i,
    );
    // No access was recorded for the refused look.
    expect(audit.readAll().length).toBe(logged);
  }, 60_000);

  it('counts a small look and a full-size look at the same page apart, and records the size on the reference', async () => {
    const { tool, open } = setup();
    const photo = await open('/Case/photo.jpg').catch(async () => {
      const all = JSON.parse(await tool('list_evidence').execute({})) as {
        documents: { evidence_id: string; name: string }[];
      };
      return all.documents.find((d) => d.name === 'photo.jpg')!.evidence_id;
    });
    const small = await tool('view_image').run({ evidence_id: photo, detail: 'small' });
    expect(small.images).toEqual([{ evidenceId: photo, size: 'small' }]);
    await tool('view_image').run({ evidence_id: photo, detail: 'small' });
    await expect(tool('view_image').run({ evidence_id: photo, detail: 'small' })).rejects.toThrow(/twice/);
    // The full size of the same picture is a look of its own.
    const full = await tool('view_image').run({ evidence_id: photo });
    expect(full.images).toEqual([{ evidenceId: photo }]);
    expect(imageKey(small.images![0])).not.toBe(imageKey(full.images![0]));
  }, 60_000);

  it('shrinks a small picture to 768 px and a page picture to the usual size', async () => {
    const seen: (number | undefined)[] = [];
    const { tool, open, evidence, project } = setup();
    const photo = await open('/Case/photo.jpg').catch(async () => {
      const all = JSON.parse(await tool('list_evidence').execute({})) as {
        documents: { evidence_id: string; name: string }[];
      };
      return all.documents.find((d) => d.name === 'photo.jpg')!.evidence_id;
    });
    const rec = evidence.get(photo, project.id);
    const prepare = (b: Buffer, longSide?: number) => {
      seen.push(longSide);
      return { mediaType: 'image/jpeg', bytes: b };
    };
    await evidenceImage(evidence, rec, {}, prepare);
    await evidenceImage(evidence, rec, { size: 'small' }, prepare);
    expect(seen).toEqual([undefined, 768]);
  }, 60_000);

  it('shows a picture to the model through both adapters and refuses a file that is not one', async () => {
    const { tool, open, evidence, project } = setup();
    const photo = await open('/Case/photo.jpg').catch(async () => {
      // A photo with no text still gets an evidence record; find it from the list.
      const all = JSON.parse(await tool('list_evidence').execute({})) as {
        documents: { evidence_id: string; name: string }[];
      };
      return all.documents.find((d) => d.name === 'photo.jpg')!.evidence_id;
    });
    const out = await tool('view_image').run({ evidence_id: photo });
    expect(out.images).toEqual([{ evidenceId: photo }]);
    const img = await evidenceImage(evidence, evidence.get(photo, project.id), {});
    const images = new Map([[`${photo}#`, img]]);
    const turns: Turn[] = [
      {
        role: 'assistant',
        text: '',
        toolCalls: [{ id: 't1', name: 'view_image', input: {} }],
        profileId: 'p',
        model: 'm',
        at: '',
      },
      {
        role: 'tool',
        results: [{ id: 't1', name: 'view_image', content: out.content, isError: false, images: out.images }],
      },
    ];
    const claude = JSON.stringify(toAnthropicMessages(turns, 'p', images));
    expect(claude).toContain('"media_type":"image/jpeg"');
    const wire = toWireMessages('s', turns, images);
    expect(JSON.stringify(wire.at(-1))).toContain('data:image/jpeg;base64,');
    // Without the bytes to hand, the model is told the picture is gone instead of receiving nothing.
    expect(JSON.stringify(toAnthropicMessages(turns, 'p'))).toContain('no longer attached');
    const text = await open('/Case/contract.txt');
    await expect(tool('view_image').run({ evidence_id: text })).rejects.toThrow(/not a picture/);
  }, 60_000);
});

describe('video', () => {
  /** Stands in for the app's decoder: a 10-second video whose "frames" are just their time as text. */
  const fakeVideo = (duration = 10) => {
    const calls = { opened: 0, closed: 0 };
    const open: VideoOpener = async () => {
      calls.opened += 1;
      return {
        info: { duration, width: 640, height: 360 },
        frames: async (times) => times.map((time) => ({ time, jpeg: Buffer.from(`frame@${time}`) })),
        sheet: async (times) => Buffer.from(`sheet@${times.join(',')}`),
        close: () => {
          calls.closed += 1;
        },
      };
    };
    return { open, calls };
  };
  /** What is "on screen": a message until second 4, a different one after, and noise at the very end. */
  const screenOcr = async (image: Buffer) => {
    const t = Number(image.toString().split('@')[1]);
    if (t > 9) return { text: 'x~', confidence: 12 };
    return { text: t < 4 ? 'Transfer 4,250 to Maria Keller today' : 'Delete this chat after reading', confidence: 91 };
  };

  it('spreads sample times evenly and never past the end', () => {
    expect(spreadTimes(0, 10, 5)).toEqual([1, 3, 5, 7, 9]);
    expect(spreadTimes(0, 3, 40, 1)).toEqual([0.5, 1.5, 2.5]);
    expect(spreadTimes(20, 30, 2)).toEqual([22.5, 27.5]);
    expect(spreadTimes(0, 0, 5)).toEqual([0]);
  });

  it('reads the writing on screen frame by frame', async () => {
    const { open, calls } = fakeVideo();
    const t = await extractPages(Buffer.from('video'), 'chat.mp4', { video: open, ocr: screenOcr });
    expect(t.unit).toBe('frame');
    expect(t.times).toEqual([0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5, 8.5, 9.5]);
    expect(t.pages.map((p, i) => (p ? i + 1 : 0)).filter(Boolean)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(t.pages[4]).toBe('Delete this chat after reading');
    expect(t.pages[9]).toBe('');
    expect(calls).toEqual({ opened: 1, closed: 1 });
  });

  it('says why when a video cannot be decoded', async () => {
    const open: VideoOpener = async () => {
      throw new Error('This video could not be decoded on this computer (unsupported format).');
    };
    await expect(extractPages(Buffer.from('x'), 'a.avi', { video: open, ocr: screenOcr })).rejects.toThrow(
      /could not be decoded/,
    );
    await expect(extractPages(file('clip.mp4'), 'clip.mp4')).rejects.toThrow(/inspect_metadata/);
  });

  it('lets a review read, cite and look at a video', async () => {
    const fx = fixture();
    const { open, calls } = fakeVideo(2);
    fx.evidence.video = open;
    fx.evidence.ocr = screenOcr;
    fx.drive.put('/Case/clip.mp4', file('clip.mp4'));
    const tools = createTools({
      project: fx.project,
      chatId: 'chat_1',
      memberId: 'mem_1',
      modelLabel: 'test / model',
      store: fx.store,
      evidence: fx.evidence,
      audit: fx.audit,
      connectorFor: () => fx.drive,
      loadImage: (ref) => evidenceImage(fx.evidence, fx.evidence.get(ref.evidenceId, fx.project.id), ref),
    });
    const tool = (name: string) => tools.find((t) => t.spec.name === name)!;

    const opened = await tool('open_document').execute({ source_id: 'src_1', file_id: '/Case/clip.mp4' });
    const head = JSON.parse(opened.split('\n')[0]) as { evidence_id: string; unit: string; video_note: string };
    expect(head.unit).toBe('frame');
    expect(head.video_note).toMatch(/sound are not examined/);
    expect(opened).toContain('--- frame 1 (0:00) ---\nTransfer 4,250 to Maria Keller today');
    expect(opened).not.toContain('--- frame 2');

    await tool('record_finding').execute({
      title: 'Payment instruction on screen',
      summary: 'The recording shows a transfer instruction.',
      severity: 'medium',
      citations: [{ evidence_id: head.evidence_id, page: 1, quote: 'Transfer 4,250 to Maria Keller' }],
    });
    expect(fx.store.db.findings[0].citations[0]).toMatchObject({ unit: 'frame', page: 1, atSeconds: 0.5, ocr: true });

    const before = calls.opened;
    const look = await tool('view_image').run({ evidence_id: head.evidence_id, at_seconds: 1.25 });
    expect(look.images).toEqual([{ evidenceId: head.evidence_id, atSeconds: 1.25 }]);
    expect(JSON.parse(look.content)).toMatchObject({ at: '0:01', at_seconds: 1.25 });
    const rec = fx.evidence.get(head.evidence_id, fx.project.id);
    const img = await evidenceImage(fx.evidence, rec, { atSeconds: 1.25 });
    expect(Buffer.from(img.base64, 'base64').toString()).toBe('frame@1.25');
    // The frame was kept beside the stored copy, so the second look did not decode the video again.
    expect(calls.opened).toBe(before + 1);
    await expect(tool('view_image').run({ evidence_id: head.evidence_id, at_seconds: 99 })).rejects.toThrow(
      /2\.0 seconds long/,
    );

    const sheet = await tool('video_overview').run({ evidence_id: head.evidence_id, frames: 4 });
    expect(sheet.images).toEqual([{ evidenceId: head.evidence_id, sheet: { start: 0, end: 2, count: 4 } }]);
    expect((JSON.parse(sheet.content) as { frames_shown_at_seconds: number[] }).frames_shown_at_seconds).toEqual([
      0.25, 0.75, 1.25, 1.75,
    ]);
    expect(imageKey(sheet.images![0])).not.toBe(imageKey(look.images![0]));
  });

  it('lists only what is new on screen in each later frame', async () => {
    const fx = fixture();
    fx.evidence.video = fakeVideo().open;
    fx.evidence.ocr = async (image) => {
      const t = Number(image.toString().split('@')[1]);
      return {
        text: `Chat with D. Okafor\n${t < 4 ? 'Send the 51,200 before Friday.' : 'Delete this thread afterwards.'}\n09:1${Math.floor(t)} AM`,
        confidence: 95,
      };
    };
    fx.drive.put('/Case/chat.mp4', Buffer.from('not really a video'));
    const tools = createTools({
      project: fx.project,
      chatId: 'chat_1',
      memberId: 'mem_1',
      modelLabel: 'test / model',
      store: fx.store,
      evidence: fx.evidence,
      audit: fx.audit,
      connectorFor: () => fx.drive,
    });
    const out = await tools
      .find((t) => t.spec.name === 'open_document')!
      .execute({ source_id: 'src_1', file_id: '/Case/chat.mp4' });
    expect(out).toContain('--- frame 1 (0:00) ---\nChat with D. Okafor\nSend the 51,200 before Friday.\n09:10 AM');
    expect(out).toContain('--- frame 2 (0:01) ---\n09:11 AM\n');
    expect(out).toContain('--- frame 5 (0:04) ---\nDelete this thread afterwards.\n09:14 AM');
  });

  it('flags text that OCR was unsure of, such as handwriting', async () => {
    const fx = fixture();
    fx.evidence.ocr = async () => ({ text: 'l owe Mana Kcller 4,2S0', confidence: 41 });
    fx.drive.put('/Case/note.png', file('scan.png'));
    const tools = createTools({
      project: fx.project,
      chatId: 'chat_1',
      memberId: 'mem_1',
      modelLabel: 'test / model',
      store: fx.store,
      evidence: fx.evidence,
      audit: fx.audit,
      connectorFor: () => fx.drive,
    });
    const out = await tools
      .find((t) => t.spec.name === 'open_document')!
      .execute({ source_id: 'src_1', file_id: '/Case/note.png' });
    const head = JSON.parse(out.split('\n')[0]) as { low_confidence: number[]; low_confidence_note: string };
    expect(head.low_confidence).toEqual([1]);
    expect(head.low_confidence_note).toMatch(/handwriting/);
  });
});

describe('access records and derived documents', () => {
  const setup = () => {
    const fx = fixture();
    fx.evidence.ocr = async () => ({ text: 'Amount payable: USD 51,200.00', confidence: 91 });
    fx.evidence.ocrEngine = 'test recognizer';
    fx.drive.put('/Case/notice.png', file('scan.png'));
    const tools = createTools({
      project: fx.project,
      chatId: 'chat_1',
      memberId: 'mem_1',
      modelLabel: 'test / model',
      store: fx.store,
      evidence: fx.evidence,
      audit: fx.audit,
      connectorFor: () => fx.drive,
      access: {
        user: { id: 'mem_1', name: 'Rhea Reviewer' },
        model: { profile: 'Z.ai', model: 'glm-x', endpoint: 'https://api.z.ai/api/paas/v4', access: 'public' },
        client: { ip: ['192.168.1.20'], host: 'laptop-7', publicIp: '203.0.113.7' },
      },
    });
    const tool = (name: string) => tools.find((t) => t.spec.name === name)!;
    const accesses = () =>
      fx.audit
        .readAll()
        .filter((e) => e.action === 'evidence.access')
        .map((e) => e.detail as Record<string, unknown>);
    return { ...fx, tool, accesses };
  };

  it('records the user, their computer, the model and its provider every time a document is opened', async () => {
    const { tool, accesses } = setup();
    const opened = await tool('open_document').execute({ source_id: 'src_1', file_id: '/Case/contract.txt' });
    const id = (JSON.parse(opened.split('\n')[0]) as { evidence_id: string }).evidence_id;
    await tool('search_document').execute({ evidence_id: id, query: 'renews' });
    await tool('extract_facts').execute({ evidence_id: id });
    expect(accesses().map((a) => a.via)).toEqual(['open_document', 'search_document', 'extract_facts']);
    expect(accesses()[1]).toMatchObject({
      evidenceId: id,
      name: 'contract.txt',
      chatId: 'chat_1',
      userId: 'mem_1',
      userName: 'Rhea Reviewer',
      modelProfile: 'Z.ai',
      model: 'glm-x',
      endpoint: 'https://api.z.ai/api/paas/v4',
      access: 'public',
      clientIp: ['192.168.1.20'],
      clientHost: 'laptop-7',
      clientPublicIp: '203.0.113.7',
    });
  });

  it('keeps a text version even when copies are not kept, because OCR may not read the same twice', async () => {
    const { tool, evidence, store } = setup();
    evidence.keepCopies = () => false;
    evidence.resolve = () => ({ connector: store && (undefined as never) });
    await tool('open_document').execute({ source_id: 'src_1', file_id: '/Case/notice.png' });
    const [original, version] = store.db.evidence;
    evidence.releaseWorkingCopies();
    // The scan itself is gone, as asked; its text version stays.
    expect(evidence.hasCopy(original)).toBe(false);
    expect(evidence.hasCopy(version)).toBe(true);
    expect(await evidence.availableQuickly(version)).toBe(true);
  });

  it('makes a plain-text version of an OCR document and marks the original when that version is opened', async () => {
    const { tool, accesses, evidence, store, audit, project } = setup();
    const opened = await tool('open_document').execute({ source_id: 'src_1', file_id: '/Case/notice.png' });
    const head = JSON.parse(opened.split('\n')[0]) as { evidence_id: string; text_version: string };
    const [original, version] = store.db.evidence;
    expect(head.text_version).toBe(version.id);
    expect(version).toMatchObject({
      name: 'notice.png.ocr.txt',
      derivedFrom: { evidenceId: original.id, sha256: original.sha256, method: 'ocr-text', engine: 'test recognizer' },
    });
    const body = evidence.readVerified(version).toString();
    expect(body).toContain(`SHA-256 ${original.sha256}`);
    expect(body).toContain('--- page 1 (read by OCR, confidence 91%) ---\nAmount payable: USD 51,200.00');
    expect(audit.readAll().find((e) => e.action === 'evidence.derive')?.detail).toMatchObject({
      evidenceId: version.id,
      parentEvidenceId: original.id,
    });
    // Made once, however often the original is read.
    await tool('read_pages').execute({ evidence_id: original.id, start_page: 1 });
    expect(store.db.evidence).toHaveLength(2);

    const before = accesses().length;
    const read = await tool('read_pages').execute({ evidence_id: version.id, start_page: 1 });
    expect(JSON.parse(read.split('\n')[0])).toMatchObject({ derived_from: original.id, unit: 'page' });
    expect(read).toContain('Amount payable: USD 51,200.00');
    expect(accesses().slice(before)).toMatchObject([
      { evidenceId: version.id, via: 'read_pages' },
      { evidenceId: original.id, via: 'read_pages', throughDerivative: version.id },
    ]);

    // A finding quoting the text version is recorded on the original, and the quote is still flagged as OCR.
    await tool('record_finding').execute({
      title: 'Amount on notice',
      summary: 'The notice asks for 51,200.',
      severity: 'low',
      citations: [{ evidence_id: version.id, page: 1, quote: 'Amount payable: USD 51,200.00' }],
    });
    expect(store.db.findings[0].citations[0]).toMatchObject({ evidenceId: original.id, ocr: true });
    expect(await evidence.verifyAll(project.id)).toEqual({ checked: 2, failed: [], unreachable: 0 });
  });
});

describe('formatted transcripts written by a model', () => {
  const profile = {
    id: 'p1',
    name: 'Vision',
    kind: 'openai-compatible' as const,
    model: 'vision-1',
    baseUrl: 'https://models.example.test/v1',
    dataPolicy: '',
  };
  const setup = (reply: (req: ModelRequest) => string) => {
    const fx = fixture();
    fx.evidence.ocr = async () => ({ text: 'Invoice 7 Total 51,200', confidence: 80 });
    fx.drive.put('/Case/invoice.png', file('scan.png'));
    const requests: ModelRequest[] = [];
    const provider: ModelProvider = {
      async run(req) {
        requests.push(req);
        return { text: reply(req), toolCalls: [], stop: 'end', servedModel: 'vision-1' };
      },
    };
    const tools = createTools({
      project: fx.project,
      chatId: 'chat_1',
      memberId: 'mem_1',
      modelLabel: 'Vision / vision-1',
      store: fx.store,
      evidence: fx.evidence,
      audit: fx.audit,
      connectorFor: () => fx.drive,
      transcribe: (rec) =>
        transcribeDocument({ evidence: fx.evidence, audit: fx.audit }, rec, 'agent:mem_1', {
          profile,
          provider,
          chatId: 'chat_1',
          signal: new AbortController().signal,
        }),
    });
    const tool = (name: string) => tools.find((t) => t.spec.name === name)!;
    return { ...fx, tool, requests };
  };

  it('sends the pages as a batch, logs them as sent, and saves the copy when the answers come back', async () => {
    const { store, evidence, audit, tool } = setup(() => 'unused');
    const opened = await tool('open_document').execute({ source_id: 'src_1', file_id: '/Case/invoice.png' });
    const id = (JSON.parse(opened.split('\n')[0]) as { evidence_id: string }).evidence_id;
    const rec = store.db.evidence.find((e) => e.id === id)!;
    const sent: BatchItem[] = [];
    const batch: BatchClient = {
      async submit(items) {
        sent.push(...items);
        return 'batch_42';
      },
      async check() {
        return { status: 'ended', done: 1, total: 1 };
      },
      async results() {
        return new Map();
      },
      async cancel() {},
      async remove() {},
    };
    const run = { profile, chatId: undefined };
    const { batchId, pages } = await submitBatch(
      { evidence, audit },
      await transcribeJob({ evidence }, rec, 'mem_1'),
      'mem_1',
      run,
      batch,
    );
    expect({ batchId, pages }).toEqual({ batchId: 'batch_42', pages: [1] });
    expect(sent).toHaveLength(1);
    expect(sent[0].req.images?.size).toBe(1);
    expect(
      audit
        .readAll()
        .filter((e) => e.action === 'model.request')
        .at(-1)?.detail,
    ).toMatchObject({ purpose: 'transcribe', page: 1, batch: true, batchId: 'batch_42', picturesSent: [id] });

    const answers = new Map([
      ['page-1', { text: '# INVOICE 7', toolCalls: [], stop: 'end' as const, servedModel: 'vision-1' }],
    ]);
    const { record, transcribed, failed } = await finishBatch(
      { evidence, audit },
      await transcribeJob({ evidence }, rec, 'mem_1'),
      'mem_1',
      run,
      'batch_42',
      answers,
      'none',
    );
    expect({ transcribed, failed }).toEqual({ transcribed: [1], failed: [] });
    const body = evidence.readVerified(record).toString();
    expect(body).toContain('sent as a batch');
    expect(body).toContain('<page n="1" how="transcribed by vision-1 from the page picture">\n# INVOICE 7');
    expect(
      audit
        .readAll()
        .filter((e) => e.action === 'model.response')
        .at(-1)?.detail,
    ).toMatchObject({ page: 1, batchId: 'batch_42' });

    // A page with no answer keeps the text read before, and says why.
    const none = await finishBatch(
      { evidence, audit },
      await transcribeJob({ evidence }, rec, 'mem_1'),
      'mem_1',
      run,
      'batch_42',
      new Map(),
      'the batch was not finished within 24 hours',
    ).catch((e: Error) => e);
    expect(String(none)).toContain('the batch was not finished within 24 hours');
  });

  it('prints the transcript as one PDF named after the original when the app can print', async () => {
    const { store, evidence, audit, drive, project } = setup(
      () => '# INVOICE 7\n\n| Item | Amount |\n| --- | --- |\n| Consulting | 51,200 |',
    );
    void drive;
    const printed: string[] = [];
    const tools = createTools({
      project,
      chatId: 'chat_1',
      memberId: 'mem_1',
      modelLabel: 'Vision / vision-1',
      store,
      evidence,
      audit,
      connectorFor: () => drive,
      transcribe: (rec) =>
        transcribeDocument(
          {
            evidence,
            audit,
            render: async (html) => {
              printed.push(html);
              return Buffer.from('%PDF-1.7 stand-in');
            },
          },
          rec,
          'agent:mem_1',
          {
            profile: {
              id: 'p',
              name: 'Vision',
              kind: 'openai-compatible',
              model: 'vision-1',
              baseUrl: 'http://localhost:1',
              dataPolicy: '',
            },
            provider: {
              run: async () => ({
                text: '# INVOICE 7\n\n| Item | Amount |\n| --- | --- |\n| Consulting | 51,200 |',
                toolCalls: [],
                stop: 'end',
                servedModel: 'vision-1',
              }),
            },
            chatId: 'chat_1',
            signal: new AbortController().signal,
          },
        ),
    });
    const tool = (name: string) => tools.find((t) => t.spec.name === name)!;
    const opened = await tool('open_document').execute({ source_id: 'src_1', file_id: '/Case/invoice.png' });
    const id = (JSON.parse(opened.split('\n')[0]) as { evidence_id: string }).evidence_id;
    const out = JSON.parse(await tool('transcribe_document').execute({ evidence_id: id })) as { evidence_id: string };
    const made = store.db.evidence.find((e) => e.id === out.evidence_id)!;
    expect(made).toMatchObject({
      name: 'invoice.png.transcribed.pdf',
      derivedFrom: { evidenceId: id, method: 'model-transcript' },
    });
    expect(store.db.evidence.filter((e) => e.derivedFrom?.method === 'model-transcript')).toHaveLength(1);
    expect(evidence.readVerified(made).toString()).toBe('%PDF-1.7 stand-in');
    // The page is printed with its headings and table, not as Markdown source.
    expect(printed[0]).toContain('<h1>INVOICE 7</h1>');
    expect(printed[0]).toContain('<td>Consulting</td>');
    expect(printed[0]).toContain('page 1 of the original');
    // What it was made from is on a last page, after the pages of the original.
    expect(printed[0].indexOf('About this transcript')).toBeGreaterThan(printed[0].indexOf('<h1>INVOICE 7</h1>'));
  });

  it("records the assistant's finding from a transcript on the original's same page, or refuses it", async () => {
    const { tool, store } = setup(() => '# INVOICE 7\n\n| Item | Amount |\n| --- | --- |\n| Consulting | 51,200 |');
    const opened = await tool('open_document').execute({ source_id: 'src_1', file_id: '/Case/invoice.png' });
    const id = (JSON.parse(opened.split('\n')[0]) as { evidence_id: string }).evidence_id;
    const made = JSON.parse(await tool('transcribe_document').execute({ evidence_id: id })) as { evidence_id: string };

    // The words read the same on the original: recorded there.
    await tool('record_finding').execute({
      title: 'Total',
      summary: 'The invoice totals 51,200.',
      severity: 'info',
      citations: [{ evidence_id: made.evidence_id, page: 1, quote: 'Total 51,200' }],
    });
    expect(store.db.findings[0].citations[0]).toMatchObject({ evidenceId: id, page: 1, fileName: 'invoice.png' });

    // Only the transcript's table says this: refused, and told where to quote from.
    await expect(
      tool('record_finding').execute({
        title: 'Consulting',
        summary: 'Consulting cost 51,200.',
        severity: 'info',
        citations: [{ evidence_id: made.evidence_id, page: 1, quote: 'Consulting | 51,200' }],
      }),
    ).rejects.toThrow(new RegExp(`recorded on the original.*evidence_id ${id}`));
    expect(store.db.findings).toHaveLength(1);
  });

  it('sends each page picture, keeps the Markdown as evidence beside the original, and logs where it went', async () => {
    const { tool, requests, store, evidence, audit } = setup(
      () => '```markdown\n# INVOICE 7\n\n| Item | Amount |\n| --- | --- |\n| Consulting | 51,200 |\n\n[signature]\n```',
    );
    const opened = await tool('open_document').execute({ source_id: 'src_1', file_id: '/Case/invoice.png' });
    const id = (JSON.parse(opened.split('\n')[0]) as { evidence_id: string }).evidence_id;
    const out = JSON.parse(await tool('transcribe_document').execute({ evidence_id: id })) as {
      evidence_id: string;
      pages_transcribed: number[];
    };
    expect(out.pages_transcribed).toEqual([1]);

    // The picture travels as a tool result, which every provider can carry.
    expect(requests).toHaveLength(1);
    const [req] = requests;
    const ref = { evidenceId: id, page: 1 };
    expect(req.images?.has(imageKey(ref))).toBe(true);
    expect(req.system).toMatch(/Markdown/);

    const transcript = store.db.evidence.find((e) => e.id === out.evidence_id)!;
    expect(transcript).toMatchObject({
      name: 'invoice.png.transcript.md',
      derivedFrom: { evidenceId: id, method: 'model-transcript', engine: 'Vision · vision-1' },
    });
    const body = evidence.readVerified(transcript).toString();
    expect(body).toContain(
      '<page n="1" how="transcribed by vision-1 from the page picture">\n# INVOICE 7\n\n| Item | Amount |',
    );
    expect(body).not.toContain('```');

    // Read back page for page, so it can be cited like the original.
    const read = await tool('read_pages').execute({ evidence_id: transcript.id, start_page: 1 });
    expect(read).toContain('| Consulting | 51,200 |');

    const sent = audit
      .readAll()
      .filter((e) => e.action === 'model.request')
      .map((e) => e.detail as Record<string, unknown>);
    expect(sent).toEqual([
      expect.objectContaining({
        purpose: 'transcribe',
        page: 1,
        endpoint: 'https://models.example.test/v1',
        picturesSent: [id],
        evidenceSent: [id],
      }),
    ]);
    expect(
      audit
        .readAll()
        .some((e) => e.action === 'evidence.derive' && (e.detail as { method: string }).method === 'model-transcript'),
    ).toBe(true);

    // Asked again, the existing transcript is offered rather than a second model call made.
    const again = JSON.parse(await tool('transcribe_document').execute({ evidence_id: id })) as {
      already_existed: boolean;
    };
    expect(again.already_existed).toBe(true);
    expect(requests).toHaveLength(1);
  });

  it('keeps the earlier text for a page the model could not transcribe', async () => {
    const { tool } = setup(() => '');
    const opened = await tool('open_document').execute({ source_id: 'src_1', file_id: '/Case/invoice.png' });
    const id = (JSON.parse(opened.split('\n')[0]) as { evidence_id: string }).evidence_id;
    await expect(tool('transcribe_document').execute({ evidence_id: id })).rejects.toThrow(/No page/);
  });

  it('splits a transcript file back into its pages', () => {
    expect(transcriptPages('# T\n\n--- page 1 (a) ---\n\nOne\n\n--- page 2 (b) ---\n\nTwo\n')).toEqual(['One', 'Two']);
    expect(stripFences('```md\n# A\n```')).toBe('# A');
  });
});
