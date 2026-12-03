import { errorText } from '../../../shared/text';
import { z } from 'zod';
import { clock } from '../../../shared/time';
import { normalizeForMatch } from '../../extract';
import { type AgentTool, defineTool, type ToolKit } from './define';

// Reading a document: acquiring it as evidence, its pages, and where a phrase occurs in it.
export function readTools(kit: ToolKit): AgentTool[] {
  const { ctx, project, evidence, agentActor, sourceById, open } = kit;

  const PAGE_CHAR_BUDGET = 60_000;
  /** Below this, OCR text is more likely wrong than right: handwriting, a poor scan, or a picture with little writing. */
  const LOW_OCR_CONFIDENCE = 60;

  const renderPages = async (evidenceId: string, startPage: number, via: string) => {
    const rec = await open(evidenceId, via);
    const { unit, pages, ocr, times } = await evidence.text(rec);
    if (startPage > pages.length) {
      throw new Error(`start_page ${startPage} is past the end; the document has ${pages.length} ${unit}s.`);
    }
    const parts: string[] = [];
    let used = 0;
    let page = startPage;
    for (; page <= pages.length; page++) {
      const text = pages[page - 1];
      if (parts.length > 0 && used + text.length > PAGE_CHAR_BUDGET) break;
      if (times) {
        // Most frames repeat the one before. After the first, a frame lists only the lines that were not
        // on screen in the previous sample, and is left out when there are none; its number still counts.
        const before = new Set(page > startPage ? pages[page - 2].split('\n').map((l) => l.trim()) : []);
        const fresh = text.split('\n').filter((l) => l.trim() !== '' && !before.has(l.trim()));
        if (fresh.length > 0) parts.push(`--- ${unit} ${page} (${clock(times[page - 1])}) ---\n${fresh.join('\n')}`);
        used += fresh.join('\n').length;
        continue;
      }
      parts.push(`--- ${unit} ${page} ---\n${text}`);
      used += text.length;
    }
    const last = page - 1;
    const empty = pages.every((p) => p.trim() === '');
    const shaky = Object.entries(ocr ?? {})
      .filter(([, c]) => c < LOW_OCR_CONFIDENCE)
      .map(([p]) => Number(p));
    const header = {
      evidence_id: rec.id,
      name: rec.name,
      path: rec.path,
      sha256: rec.sha256,
      version: rec.version,
      unit,
      total: pages.length,
      returned: `${startPage}-${last}`,
      ...(rec.derivedFrom?.evidenceId
        ? {
            derived_from: rec.derivedFrom.evidenceId,
            derived_note:
              'This is the plain-text version of another document, made by OCR. Opening it is recorded against the original as well.',
          }
        : {}),
      ...(evidence.textVersionOf(rec) ? { text_version: evidence.textVersionOf(rec)!.id } : {}),
      ...(last < pages.length ? { next_start_page: last + 1 } : {}),
      ...(times
        ? {
            video_note:
              `Frames were sampled from this video about every ${times.length > 1 ? (times[1] - times[0]).toFixed(1) : '1'} seconds ` +
              'and the writing visible in each was read by OCR. After the first frame, each frame lists only the lines that were not on ' +
              'screen in the frame before, and frames with nothing new are left out; a line stays citable on every frame it is visible in. ' +
              'Speech and sound are not examined. Use video_overview to see what the video shows and view_image with at_seconds to look at one moment.',
          }
        : {}),
      ...(unit === 'sheet'
        ? {
            sheet_note:
              'A spreadsheet: each sheet (a long one in parts of whole rows) starts with a line naming it and what it ' +
              'keeps hidden, then a line of column letters; each row is its row number and its cells, tab-separated. Values ' +
              'are as stored: numbers without their display format (4500.1, not $4,500.10), dates as YYYY-MM-DD. Formulas ' +
              'and comments on cells are listed under the rows. Quote cell values and comments exactly as shown; the check ' +
              'records which cells a quote is in.',
          }
        : {}),
      ...(ocr && Object.keys(ocr).length > 0
        ? {
            ocr_pages: Object.fromEntries(Object.entries(ocr).map(([p, c]) => [p, `confidence ${c}%`])),
            ocr_note:
              'These pages are pictures of text, read by OCR. Characters can be misread, especially digits and names. ' +
              'Quote the text exactly as it appears here, say that it was read by OCR, and use view_image to check anything that matters.',
          }
        : {}),
      ...(shaky.length > 0
        ? {
            low_confidence: shaky,
            low_confidence_note:
              `OCR was unsure on ${unit} ${shaky.join(', ')}. That usually means handwriting, a poor scan or a picture with little writing. ` +
              'The text below for those is unreliable: look with view_image and read it yourself before saying what it says.',
          }
        : {}),
      ...(empty
        ? {
            warning: `No readable text was found, even with OCR. Do not cite it; use ${times ? 'video_overview, ' : ''}view_image or inspect_metadata.`,
          }
        : {}),
    };
    return `${JSON.stringify(header)}\n${parts.join('\n')}`;
  };

  return [
    defineTool(
      'open_document',
      'Acquire a file as evidence and start reading it. The file is downloaded read-only, hashed (SHA-256), checked against ' +
        "the provider's hash and recorded in the chain-of-custody log. Returns an evidence_id plus the text of the first " +
        'pages. Use read_pages with next_start_page to continue. Text is read from PDF, Word (DOCX and DOC, with notes, headers, comments, tracked changes and hidden text), spreadsheets (XLSX, XLS, ' +
        'ODS; one sheet per unit) and plain-text files; ' +
        'photographs and scans of documents are read by OCR on this computer, and so is the writing visible in a video ' +
        '(a screen recording, a filmed document), sampled frame by frame. What is said in a sound recording or a video is ' +
        'read only after transcribe_speech has written it out. A file whose text cannot be read (an unknown ' +
        'format, a video this computer cannot decode) is still acquired and hashed, and the error tells you its evidence_id for inspect_metadata.',
      z.object({ source_id: z.string(), file_id: z.string() }),
      async ({ source_id, file_id }) => {
        const source = sourceById(source_id);
        const rec = await evidence.acquire({
          projectId: project.id,
          source,
          connector: ctx.connectorFor(source.connectionId),
          fileRef: file_id,
          actor: agentActor,
        });
        try {
          return await renderPages(rec.id, 1, 'open_document');
        } catch (err) {
          return {
            evidence_id: rec.id,
            name: rec.name,
            path: rec.path,
            sha256: rec.sha256,
            size: rec.size,
            text_unavailable: errorText(err),
          };
        }
      },
    ),

    defineTool(
      'read_pages',
      'Read more pages of a document already opened with open_document.',
      z.object({ evidence_id: z.string(), start_page: z.number().int().min(1) }),
      async ({ evidence_id, start_page }) => renderPages(evidence_id, start_page, 'read_pages'),
    ),

    defineTool(
      'search_document',
      'Find where a word or phrase occurs inside an opened document. Case-insensitive. Returns page numbers with a short snippet around each hit.',
      z.object({ evidence_id: z.string(), query: z.string().min(1) }),
      async ({ evidence_id, query }) => {
        const rec = await open(evidence_id, 'search_document');
        const { unit, pages } = await evidence.text(rec);
        const needle = normalizeForMatch(query).toLowerCase();
        const hits: { page: number; snippet: string }[] = [];
        pages.forEach((text, i) => {
          const hay = normalizeForMatch(text);
          let from = 0;
          for (let n = 0; n < 3; n++) {
            const at = hay.toLowerCase().indexOf(needle, from);
            if (at < 0) break;
            hits.push({ page: i + 1, snippet: hay.slice(Math.max(0, at - 120), at + needle.length + 120) });
            from = at + needle.length;
          }
        });
        return { unit, total_hits_shown: Math.min(hits.length, 50), hits: hits.slice(0, 50) };
      },
    ),
  ];
}
