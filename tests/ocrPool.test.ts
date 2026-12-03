import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { extractPages } from '../src/main/extract';
import { WorkerPool } from '../src/main/forensics/ocr';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('the pool of text recognizers', () => {
  it('reads as many pictures at once as it has workers, starting them as needed', async () => {
    let made = 0;
    let at = 0;
    let most = 0;
    const pool = new WorkerPool(
      async () => ({ n: ++made }),
      async () => {},
      3,
    );
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        pool.run(async (w) => {
          at += 1;
          most = Math.max(most, at);
          await wait(15);
          at -= 1;
          return `${i} by ${w.n}`;
        }),
      ),
    );
    expect(results.map((r) => Number(r.split(' ')[0]))).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(made).toBe(3);
    expect(most).toBe(3);
    await pool.close();
  });

  it('stops the workers beyond the first when nothing comes for them, and keeps the first', async () => {
    const stopped: number[] = [];
    let made = 0;
    const pool = new WorkerPool(
      async () => ({ n: ++made }),
      async (w) => void stopped.push(w.n),
      3,
      30,
    );
    await Promise.all([1, 2, 3].map(() => pool.run(() => wait(10))));
    expect(pool.workers).toBe(3);
    await wait(80);
    expect(pool.workers).toBe(1);
    expect(stopped).toHaveLength(2);
    await pool.close();
  });

  it('fails the job a worker could not be started for, and goes on working', async () => {
    let tries = 0;
    const pool = new WorkerPool(
      async () => {
        if (++tries === 1) throw new Error('no recognizer');
        return { n: tries };
      },
      async () => {},
      1,
    );
    await expect(pool.run(async () => 'x')).rejects.toThrow('no recognizer');
    await expect(pool.run(async (w) => `read by ${w.n}`)).resolves.toBe('read by 2');
    await pool.close();
  });
});

describe('a scan read in parallel', () => {
  it('reads several pages at once and puts each page’s text on its own page', async () => {
    const png = fs.readFileSync(path.join(__dirname, 'fixtures', 'scan.png'));
    const doc = await PDFDocument.create();
    const image = await doc.embedPng(png);
    for (let i = 0; i < 6; i++) doc.addPage([image.width, image.height]).drawImage(image, { x: 0, y: 0 });
    const bytes = Buffer.from(await doc.save());
    let at = 0;
    let most = 0;
    let calls = 0;
    const ocr = async () => {
      at += 1;
      most = Math.max(most, at);
      const n = ++calls;
      await wait(20);
      at -= 1;
      return { text: `words read ${n}`, confidence: 90 };
    };
    const text = await extractPages(bytes, 'scan.pdf', { ocr, parallel: 3 });
    expect(text.pages).toHaveLength(6);
    expect(text.pages.every((p) => /^words read \d$/.test(p))).toBe(true);
    expect(new Set(text.pages).size).toBe(6);
    expect(Object.keys(text.ocr!)).toEqual(['1', '2', '3', '4', '5', '6']);
    expect(most).toBe(3);
    // One at a time, as before, when no more are asked for.
    at = 0;
    most = 0;
    await extractPages(bytes, 'scan.pdf', { ocr });
    expect(most).toBe(1);
  });
});
