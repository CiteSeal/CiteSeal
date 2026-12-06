import { z } from 'zod';
import { CLOUD_LABEL } from '../../../shared/types';
import { compareTexts, DATE_BUCKET, dateDensity, extractFacts, FACT_KINDS } from '../../forensics/analysis';
import { inspectMetadata } from '../../forensics/metadata';
import { runTriage } from '../../triage';
import { LIST_PAGE, pageOf } from './define';
import { type AgentTool, defineTool, type ToolKit } from './define';

// Examining documents already acquired, without reading them through: what is on record, how they relate, what they say about themselves.
export function examineTools(kit: ToolKit): AgentTool[] {
  const { ctx, project, store, evidence, agentActor, open } = kit;

  return [
    defineTool(
      'list_evidence',
      'List every document already acquired in this project with its SHA-256, size, provider version and when it was ' +
        'acquired. Files with identical content (the same SHA-256 under different names or paths) are grouped as duplicates.',
      z.object({
        start: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe('Where to start in the list, from next_start of an earlier call. Omit for the beginning.'),
      }),
      async ({ start }) => {
        const records = store.db.evidence.filter((e) => e.projectId === project.id);
        const { items, more } = pageOf(records, start);
        const byHash = new Map<string, string[]>();
        for (const r of records) byHash.set(r.sha256, [...new Set([...(byHash.get(r.sha256) ?? []), r.path])]);
        return {
          documents: items.map((r) => ({
            evidence_id: r.id,
            name: r.name,
            path: r.path,
            sha256: r.sha256,
            size: r.size,
            version: r.version,
            cloud_modified: r.modifiedAt,
            acquired: r.acquiredAt,
            ...(r.derivedFrom
              ? {
                  ...(r.derivedFrom.evidenceId
                    ? { derived_from: r.derivedFrom.evidenceId }
                    : { based_on: r.derivedFrom.basedOn }),
                  made_by: `${r.derivedFrom.method} (${r.derivedFrom.engine})`,
                  ...(r.derivedFrom.pages
                    ? { pages_of_original: `${r.derivedFrom.pages[0]}-${r.derivedFrom.pages[1]}` }
                    : {}),
                }
              : {}),
          })),
          // Worked out over every document on record, not only the ones listed in this call.
          identical_content: [...byHash.entries()]
            .filter(([, paths]) => paths.length > 1)
            .map(([sha256, paths]) => ({ sha256, paths }))
            .slice(0, LIST_PAGE),
          ...more,
        };
      },
    ),

    defineTool(
      'cross_check_files',
      'Check every document acquired in this project against the others, without a model: files with the same bytes or ' +
        'the same words under different names, files that are versions of one another (sharing most of their wording, ' +
        'oldest first, so compare_documents can show what changed), reference numbers, IBANs, sums of 1,000 or more and ' +
        'email addresses found in more than one file, and points about single files (metadata observations, a date in the ' +
        'text later than the file records being created, versions made with different software). Use it early in a ' +
        'review of many files to decide what to read first and what to compare. Only files already acquired are checked; ' +
        'cloud files never opened are not. Each result is a lead to read and confirm, not a finding.',
      z.object({}),
      async () => {
        const report = await runTriage(
          store,
          evidence,
          project.id,
          { actor: agentActor, via: 'cross_check_files', chatId: ctx.chatId, ...ctx.access },
          undefined,
          ctx.search?.kept,
        );
        return { ...report, shared: report.shared.slice(0, 80) };
      },
    ),

    defineTool(
      'inspect_metadata',
      'Read what a file says about itself: author, creating software, embedded creation and modification dates, PDF save ' +
        'history and signatures, tracked changes and comments in Word files, camera, capture time, editing software and GPS ' +
        'position in photographs, and recording time, duration, codecs and encoder in videos. Also reports whether the ' +
        'content matches the file extension. Works on any acquired file, including ones whose text cannot be read. ' +
        'Embedded metadata can be edited or removed, so treat it as a lead to corroborate, not as proof.',
      z.object({ evidence_id: z.string() }),
      async ({ evidence_id }) => {
        const rec = await open(evidence_id, 'inspect_metadata');
        const report = await inspectMetadata(evidence.readVerified(rec), rec.name);
        return {
          evidence_id: rec.id,
          name: rec.name,
          sha256: rec.sha256,
          size: rec.size,
          cloud_storage: {
            provider: CLOUD_LABEL[rec.provider],
            path: rec.path,
            version: rec.version,
            modified: rec.modifiedAt,
          },
          detected_type: report.detectedType,
          embedded: report.fields,
          observations: report.observations,
        };
      },
    ),

    defineTool(
      'compare_documents',
      'Compare the text of two acquired documents, for example two versions of a contract or a draft and a signed copy. ' +
        'Returns how similar they are and the passages that appear in only one of them, each with its page number. ' +
        'Read the pages named before drawing conclusions; record a finding with quotes from both documents.',
      z.object({ evidence_id_a: z.string(), evidence_id_b: z.string() }),
      async ({ evidence_id_a, evidence_id_b }) => {
        const a = await open(evidence_id_a, 'compare_documents');
        const b = await open(evidence_id_b, 'compare_documents');
        if (a.sha256 === b.sha256)
          return { identical_files: true, sha256: a.sha256, note: 'The two files are byte-for-byte identical.' };
        const [ta, tb] = [await evidence.text(a), await evidence.text(b)];
        const diff = compareTexts(ta.pages, tb.pages);
        const side = (rec: typeof a, unit: string, list: typeof diff.onlyInA) => ({
          evidence_id: rec.id,
          name: rec.name,
          sha256: rec.sha256,
          only_here: list.map((p) => ({ [unit]: p.page, text: p.text })),
        });
        return {
          identical_files: false,
          identical_text: diff.onlyInA.length === 0 && diff.onlyInB.length === 0,
          similarity_percent: Math.round(diff.similarity * 100),
          a: side(a, ta.unit, diff.onlyInA),
          b: side(b, tb.unit, diff.onlyInB),
          ...(diff.truncated
            ? { note: 'More differences exist than are listed. Read the documents for the rest.' }
            : {}),
          ...(ta.ocr || tb.ocr
            ? {
                ocr_note:
                  'At least one side was read by OCR, so small differences may be misread characters rather than real changes.',
              }
            : {}),
        };
      },
    ),

    defineTool(
      'extract_facts',
      'Pull every date, money amount, email address, phone number and web address out of an acquired document, each with ' +
        'its page and the surrounding words. Useful for building timelines and for spotting amounts or dates that disagree ' +
        'between documents. This is pattern matching, so check a value on its page before citing it. At most 200 are ' +
        'listed in a call, from start_page on; when there are more, next_start_page says where to go on. A long document ' +
        'is not covered by one call: dates_by_pages says how many dates each stretch of pages holds, so you can see where ' +
        'the events are and ask for those pages (start_page and end_page) instead of only the first.',
      z.object({
        evidence_id: z.string(),
        kinds: z.array(z.enum(FACT_KINDS)).optional(),
        start_page: z.number().int().min(1).optional().describe('First page to look at. Omit for the first page.'),
        end_page: z
          .number()
          .int()
          .min(1)
          .optional()
          .describe('Last page to look at. Omit for the end of the document.'),
      }),
      async ({ evidence_id, kinds, start_page, end_page }) => {
        const rec = await open(evidence_id, 'extract_facts');
        const { unit, pages, ocr } = await evidence.text(rec);
        if (start_page && start_page > pages.length)
          throw new Error(`start_page ${start_page} is past the end; the document has ${pages.length} ${unit}s.`);
        const { facts, truncated, nextPage } = extractFacts(pages, kinds ?? FACT_KINDS, 200, {
          from: start_page,
          to: end_page,
        });
        return {
          evidence_id: rec.id,
          name: rec.name,
          unit,
          [`${unit}s`]: pages.length,
          facts: facts.map((f) => ({ kind: f.kind, value: f.value, [unit]: f.page, context: f.context })),
          ...(truncated
            ? {
                note: `Only the first ${facts.length} are listed.`,
                next_start_page: nextPage,
              }
            : {}),
          // Over the whole document, so a long one shows where its dates are before any of them is read.
          ...(pages.length > DATE_BUCKET ? { dates_by_pages: dateDensity(pages, DATE_BUCKET) } : {}),
          ...(ocr
            ? {
                ocr_note:
                  'Some of this text was read by OCR; digits in dates and amounts are the characters most often misread.',
              }
            : {}),
        };
      },
    ),
  ];
}
