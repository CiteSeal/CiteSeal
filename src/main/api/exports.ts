import { errorText } from '../../shared/text';
import { findingsSheets } from '../findingsExport';
import { xlsxBytes } from '../xlsx';
import fs from 'node:fs';
import type { Api, Chat, PageRegion } from '../../shared/types';
import { annotationsFor } from '../annotations';
import { repliesUnder } from '../threads';
import { fileKey } from '../fileindex';
import { detectType } from '../forensics/metadata';
import { docReviewHtml, type DrawnMark, withOriginal } from '../forensics/docReport';
import { htmlToDocx } from '../htmlDocx';
import { fetchPage, snapshotPage } from '../policyPages';
import { chatHtml, modelsUsed, policyUrls, reportHtml, type ReportInput } from '../report';
import { chronologyCsv, chronologyDocx, chronologyHtml } from '../chronologyReport';
import { tableProgress } from '../../shared/reviewTable';
import { fileNameBase, now, saveChosenFile, sha256Hex } from '../util';
import { clientInfo, type ApiContext } from './context';

/** Exports and reports, and showing saved files. */
export function exportMethods(
  ctx: Pick<ApiContext, 'deps' | 'store' | 'audit' | 'evidence' | 'db' | 'runs' | 'exported'> & {
    team: Pick<ApiContext['team'], 'sync' | 'remote' | 'refreshMirror' | 'projectLog'>;
    storage: Pick<ApiContext['storage'], 'fileOfDocument'>;
    access: Pick<ApiContext['access'], 'projectFor'>;
  } & {
    api: Pick<
      Api,
      | 'listFindings'
      | 'listFacts'
      | 'listPeople'
      | 'listChats'
      | 'getChat'
      | 'listEvidence'
      | 'verifyAudit'
      | 'unreadPassages'
    >;
  },
): Pick<
  Api,
  | 'exportDocumentReview'
  | 'exportProject'
  | 'exportChat'
  | 'exportChronology'
  | 'saveCopyOf'
  | 'saveSearchablePdf'
  | 'showSavedFile'
  | 'showExportedFile'
> {
  const { deps, store, audit, evidence, db, runs, exported } = ctx;
  const { sync, remote, refreshMirror, projectLog } = ctx.team;
  const { projectFor } = ctx.access;
  const { fileOfDocument } = ctx.storage;
  /**
   * The documents the assistant saved in a session, as they were saved, so the export prints the file
   * with its checked quotations marked. One whose copy cannot be read now is printed from the session.
   */
  const savedTexts = async (chat: Chat): Promise<Record<string, string>> => {
    const out: Record<string, string> = {};
    for (const rec of db.evidence) {
      if (rec.derivedFrom?.method !== 'assistant-document' || rec.derivedFrom.chatId !== chat.id) continue;
      // A workbook it saved is not printed as text.
      if (!/\.md$/i.test(rec.name)) continue;
      try {
        await evidence.ensure(rec);
        out[rec.id] = evidence.readVerified(rec).toString('utf8');
      } catch {
        // Not held here and not reachable: the session's own copy of what was written is printed instead.
      }
    }
    return out;
  };
  return {
    async exportDocumentReview(projectId, evidenceId, extras = {}, format = 'pdf') {
      const { member } = projectFor(projectId, false);
      if (format === 'pdf' && !deps.freeze) throw new Error('A PDF cannot be made in this session.');
      const found = evidence.get(evidenceId, projectId);
      const note = ((file) =>
        db.fileNotes.find((n) => n.projectId === projectId && n.key === fileKey(file.sourceId, file.fileRef)) ?? null)(
        fileOfDocument(projectId, found.id),
      );
      const base = (note?.title || found.name).replace(/[^\w.-]+/g, '_').slice(0, 80);
      const file = await deps.chooseSavePath(format === 'docx' ? `${base}-comments.docx` : `${base}-with-comments.pdf`);
      if (!file) return null;
      const annotations = annotationsFor(store, projectId, found.id);
      const replies = repliesUnder(
        store,
        projectId,
        annotations.map((a) => ({ kind: 'annotation' as const, id: a.id })),
      );
      const findings = (await ctx.api.listFindings(projectId)).filter(
        (f) => f.about?.evidenceId === found.id || f.citations.some((c) => c.evidenceId === found.id),
      );
      // Only pictures of this document's own area highlights, and not too large to print.
      const areaIds = new Set(annotations.filter((a) => a.region || a.point).map((a) => a.id));
      const pictures = Object.fromEntries(
        Object.entries(extras.pictures ?? {}).filter(
          ([id, url]) => areaIds.has(id) && typeof url === 'string' && url.length < 4_000_000,
        ),
      );

      if (format === 'docx') {
        // A Word document holds the comments and findings, not the document's pages: the original is not opened.
        const exportedAt = now();
        const title = note?.title || found.name;
        const bytes = await htmlToDocx(
          docReviewHtml({
            record: found,
            note,
            annotations,
            replies,
            findings,
            pictures,
            exportedAt,
            exportedBy: member.name,
            withPages: false,
            memberName: (id) => db.workspace.members.find((m) => m.id === id)?.name ?? 'someone',
            ...(evidence.partOf(found)
              ? { partOf: ((p) => ({ name: p.parent.name, from: p.from, to: p.to }))(evidence.partOf(found)!) }
              : {}),
          }),
          `Comments and findings: ${title}`,
          `${title} · comments · exported ${exportedAt}`,
        );
        saveChosenFile(file, bytes);
        audit.append({
          actor: member.id,
          projectId,
          action: 'document.export',
          detail: {
            evidenceId: found.id,
            name: found.name,
            format: 'docx',
            originalSha256: found.sha256,
            originalIncluded: false,
            sha256: sha256Hex(bytes),
            bytes: bytes.length,
            highlights: annotations.length,
            findings: findings.length,
          },
        });
        exported.add(file);
        return { file, sha256: sha256Hex(bytes), bytes: bytes.length };
      }

      const freeze = deps.freeze;
      if (!freeze) throw new Error('A PDF cannot be made in this session.');
      // The original goes first when it is a PDF. Reading it for the export is an access like any other.
      const record = evidence.open(found.id, projectId, {
        actor: member.id,
        via: 'export',
        user: { id: member.id, name: member.name },
        client: (deps.clientInfo ?? clientInfo)(),
      });
      await evidence.ensure(record);
      // A file too large for memory (an Outlook data file) is never a PDF, and is not read whole to find that out.
      const original = record.size > evidence.limits.inMemory ? null : evidence.readVerified(record);
      const isPdf = original !== null && detectType(original) === 'pdf';
      // A scan goes out as it can be searched: the words read on it laid over its pages as hidden text. When that
      // cannot be made (its words are not kept here), the scan goes as it is.
      const layer = isPdf ? await evidence.searchableCopy(record).catch(() => null) : null;

      const exportedAt = now();
      const html = (withPages: boolean) =>
        docReviewHtml({
          record,
          note,
          annotations,
          replies,
          findings,
          pictures,
          exportedAt,
          exportedBy: member.name,
          withPages,
          ...(layer ? { searchable: layer.engine } : {}),
          memberName: (id) => db.workspace.members.find((m) => m.id === id)?.name ?? 'someone',
          ...(evidence.partOf(record)
            ? { partOf: ((p) => ({ name: p.parent.name, from: p.from, to: p.to }))(evidence.partOf(record)!) }
            : {}),
        });
      const footer = `${note?.title || record.name} · comments · exported ${exportedAt}`;
      let bytes: Buffer;
      let included = false;
      if (isPdf) {
        // Numbered in the order the list at the end gives them.
        const ordered = [...annotations].sort((a, b) => a.page - b.page || a.at.localeCompare(b.at));
        const valid = (r: PageRegion) =>
          [r.x0, r.y0, r.x1, r.y1].every((v) => typeof v === 'number' && Number.isFinite(v) && v >= -0.01 && v <= 1.01);
        const nameOf = (id: string) => db.workspace.members.find((m) => m.id === id)?.name ?? 'someone';
        const who = (by: string) =>
          by.startsWith('agent:') ? `the AI assistant (for ${nameOf(by.slice(6))})` : nameOf(by);
        const marks: DrawnMark[] = ordered.map((a, i) => ({
          n: i + 1,
          page: a.page,
          color: a.color,
          area: Boolean(a.region),
          ...(a.point && (a.evidenceId === record.id || a.markedOn) ? { point: a.point } : {}),
          // Only marks made on this document are drawn: one made on a copy has its places on the copy's pages. A
          // part's pages are this document's own pages (its marks come listed on the page they are on here).
          boxes:
            a.evidenceId !== record.id && !a.markedOn
              ? []
              : a.region
                ? [a.region]
                : (extras.places?.[a.id] ?? []).filter(valid).slice(0, 50),
          // What the annotation carries, so a PDF reader shows the comment, its writer and its thread.
          id: a.id,
          quote: a.quote,
          comment: a.comment,
          by: who(a.by),
          at: a.updatedAt ?? a.at,
          replies: replies
            .filter((r) => r.target.kind === 'annotation' && r.target.id === a.id && !r.deletedAt)
            .map((r) => ({ id: r.id, by: who(r.by), at: r.at, body: r.body })),
        }));
        try {
          bytes = await withOriginal(layer?.bytes ?? original!, await freeze(html(true), footer), marks);
          included = true;
        } catch {
          // An original that cannot be edited (damaged, or locked against changes) is left out.
          bytes = await freeze(html(false), footer);
        }
      } else {
        bytes = await freeze(html(false), footer);
      }
      if (runs.size === 0) evidence.releaseWorkingCopies();
      saveChosenFile(file, bytes);
      audit.append({
        actor: member.id,
        projectId,
        action: 'document.export',
        detail: {
          evidenceId: record.id,
          name: record.name,
          originalSha256: record.sha256,
          originalIncluded: included,
          ...(included && layer ? { searchable: { engine: layer.engine, sha256: layer.sha256 } } : {}),
          sha256: sha256Hex(bytes),
          bytes: bytes.length,
          highlights: annotations.length,
          findings: findings.length,
        },
      });
      exported.add(file);
      return { file, sha256: sha256Hex(bytes), bytes: bytes.length };
    },

    async exportProject(projectId, format = 'json') {
      const { project, member } = projectFor(projectId, false);
      // The report, printed as a PDF or written as a Word document from the same pages.
      const print: typeof deps.freeze =
        format === 'docx' ? (html, footer) => htmlToDocx(html, `${project.name} · review report`, footer) : deps.freeze;
      const report = format === 'pdf' || format === 'docx';
      if (format === 'pdf' && !print) throw new Error('A PDF report cannot be made in this session.');
      const base = project.name.replace(/[^\w.-]+/g, '_');
      const file = await deps.chooseSavePath(
        report
          ? `${base}-review-report.${format}`
          : format === 'xlsx'
            ? `${base}-findings.xlsx`
            : `${base}-review-export.json`,
      );
      if (!file) return null;
      if (format === 'xlsx') {
        // The findings, and every quotation behind them, to sort and filter in a spreadsheet.
        const findings = await ctx.api.listFindings(projectId);
        const bytes = await xlsxBytes(findingsSheets({ findings, members: db.workspace.members }));
        saveChosenFile(file, bytes);
        const sha256 = sha256Hex(bytes);
        audit.append({
          actor: member.id,
          projectId,
          action: 'project.export',
          detail: {
            format: 'xlsx',
            sha256,
            bytes: bytes.length,
            findings: findings.length,
            quotations: findings.reduce((n, f) => n + f.citations.length, 0),
          },
        });
        exported.add(file);
        return { file, sha256, bytes: bytes.length };
      }
      const memberName = (id: string | null) => db.workspace.members.find((m) => m.id === id)?.name ?? id;
      const shared = remote();
      const recordSource = shared
        ? `shared log, decrypted on this computer (relayed by ${sync.session?.serverUrl})`
        : 'this computer';
      await refreshMirror();

      if (report && print) {
        // What the providers' own pages say now, copied before the trail is read so the copying is in it.
        const models = modelsUsed(projectLog(projectId));
        const fetcher = deps.fetchPage ?? fetchPage;
        const pages = await Promise.all(policyUrls(models).map((url) => snapshotPage(url, fetcher, now())));
        for (const page of pages) {
          audit.append({
            actor: member.id,
            projectId,
            action: 'policy.snapshot',
            detail: {
              url: page.url,
              ok: page.ok,
              ...(page.status ? { status: page.status } : {}),
              ...(page.sha256 ? { sha256: page.sha256, bytes: page.bytes } : {}),
              ...(page.error ? { error: page.error } : {}),
            },
          });
        }
        // Independent reads, so they run together.
        const metas = (await ctx.api.listChats(projectId)).reverse();
        const [chats, findings, facts, people, evidence, verification] = await Promise.all([
          Promise.all(
            metas.map((meta): Promise<ReportInput['chats'][number]> =>
              ctx.api.getChat(meta.id).catch((err) => ({ ...meta, unavailable: errorText(err) })),
            ),
          ),
          ctx.api.listFindings(projectId),
          ctx.api.listFacts(projectId),
          ctx.api.listPeople(projectId),
          ctx.api.listEvidence(projectId),
          ctx.api.verifyAudit(projectId),
        ]);
        const exportedAt = now();
        const html = reportHtml({
          project,
          workspace: db.workspace.name,
          members: db.workspace.members,
          exportedAt,
          exportedBy: member.name,
          recordSource,
          findings,
          facts,
          people,
          reviewTables: db.reviewTables
            .filter((t) => t.projectId === projectId)
            .map((t) => {
              const p = tableProgress(
                t,
                db.reviewCells.filter((c) => c.tableId === t.id),
              );
              return {
                name: t.name,
                documents: t.rows.length,
                questions: t.columns.length,
                confirmed: p.confirmed,
                proposed: p.proposed,
                open: p.empty + p.changed + p.rejected,
              };
            }),
          evidence,
          chats,
          audit: projectLog(projectId),
          verification,
          models,
          pages,
        });
        const bytes = await print(html, `${project.name} · CiteSeal review report · generated ${exportedAt}`);
        saveChosenFile(file, bytes);
        const sha256 = sha256Hex(bytes);
        audit.append({
          actor: member.id,
          projectId,
          action: 'project.export',
          detail: {
            format,
            sha256,
            bytes: bytes.length,
            chats: chats.length,
            policyPages: pages.filter((p) => p.ok).length,
            policyPagesFailed: pages.filter((p) => !p.ok).length,
          },
        });
        exported.add(file);
        return { file, sha256, bytes: bytes.length };
      }

      const projectAudit = projectLog(projectId);
      const bundle = {
        exportedAt: now(),
        exportedBy: member.name,
        workspace: db.workspace.name,
        recordSource,
        project,
        findings: (await ctx.api.listFindings(projectId)).map((f) => ({
          ...f,
          reviewedByName: memberName(f.reviewedBy),
        })),
        facts: (await ctx.api.listFacts(projectId)).map((f) => ({
          ...f,
          reviewedByName: memberName(f.reviewedBy),
        })),
        people: (await ctx.api.listPeople(projectId)).map((p) => ({
          ...p,
          reviewedByName: memberName(p.reviewedBy),
        })),
        reviewTables: db.reviewTables
          .filter((t) => t.projectId === projectId)
          .map((t) => ({
            ...t,
            cells: db.reviewCells
              .filter((c) => c.tableId === t.id)
              .map((c) => ({ ...c, reviewedByName: memberName(c.reviewedBy) })),
          })),
        evidence: await ctx.api.listEvidence(projectId),
        // The project's own chain: the entries below, checked on their own.
        auditChainVerification: await ctx.api.verifyAudit(projectId),
        audit: projectAudit,
      };
      const json = JSON.stringify(bundle, null, 2);
      saveChosenFile(file, json);
      const sha256 = sha256Hex(json);
      audit.append({
        actor: member.id,
        projectId,
        action: 'project.export',
        detail: {
          format: 'json',
          sha256,
          findings: bundle.findings.length,
          facts: bundle.facts.length,
          people: bundle.people.length,
          reviewTables: bundle.reviewTables.length,
          evidence: bundle.evidence.length,
        },
      });
      exported.add(file);
      return { file, sha256, bytes: Buffer.byteLength(json) };
    },

    async exportChat(chatId, format = 'pdf') {
      const chat = await ctx.api.getChat(chatId);
      const { project, member } = projectFor(chat.projectId, false);
      if (format === 'pdf' && !deps.freeze) throw new Error('A PDF cannot be made in this session.');
      const base = fileNameBase(`${project.name}-${chat.title}`);
      const file = await deps.chooseSavePath(`${base}-session.${format}`);
      if (!file) return null;
      const exportedAt = now();
      const html = chatHtml({
        chat,
        project,
        members: db.workspace.members,
        evidence: await ctx.api.listEvidence(project.id),
        saved: await savedTexts(chat),
        exportedAt,
        exportedBy: member.name,
      });
      const footer = `${chat.title} · CiteSeal session · exported ${exportedAt}`;
      const bytes =
        format === 'docx'
          ? await htmlToDocx(html, `${chat.title} · session`, footer)
          : await deps.freeze!(html, footer);
      saveChosenFile(file, bytes);
      const sha256 = sha256Hex(bytes);
      audit.append({
        actor: member.id,
        projectId: project.id,
        action: 'chat.export',
        detail: {
          chatId,
          title: chat.title,
          format,
          sha256,
          bytes: bytes.length,
          turns: chat.turns.filter((t) => t.role !== 'tool' && t.role !== 'summary').length,
          steps: chat.turns.reduce((n, t) => n + (t.role === 'assistant' ? t.toolCalls.length : 0), 0),
        },
      });
      exported.add(file);
      return { file, sha256, bytes: bytes.length };
    },

    async exportChronology(projectId, format) {
      const { project, member } = projectFor(projectId, false);
      if (format === 'pdf' && !deps.freeze) throw new Error('A PDF cannot be made in this session.');
      const facts = await ctx.api.listFacts(projectId);
      const unread = await ctx.api.unreadPassages(projectId);
      const base = fileNameBase(`${project.name}-chronology`);
      const file = await deps.chooseSavePath(`${base}.${format}`);
      if (!file) return null;
      const exportedAt = now();
      const bytes =
        format === 'csv'
          ? Buffer.from(chronologyCsv(facts, db.workspace.members), 'utf8')
          : format === 'docx'
            ? await chronologyDocx({
                project,
                facts,
                members: db.workspace.members,
                exportedAt,
                exportedBy: member.name,
                unread,
              })
            : Buffer.from(
                await deps.freeze!(
                  chronologyHtml({
                    project,
                    facts,
                    members: db.workspace.members,
                    exportedAt,
                    exportedBy: member.name,
                    unread,
                  }),
                  `${project.name} · CiteSeal chronology · exported ${exportedAt}`,
                ),
              );
      saveChosenFile(file, bytes);
      const sha256 = sha256Hex(bytes);
      audit.append({
        actor: member.id,
        projectId,
        action: 'chronology.export',
        detail: { format, sha256, bytes: bytes.length, facts: facts.length },
      });
      exported.add(file);
      return { file, sha256, bytes: bytes.length };
    },

    async saveCopyOf(projectId, evidenceId) {
      const { member } = projectFor(projectId, false);
      const found = evidence.get(evidenceId, projectId);
      if (!found.derivedFrom)
        throw new Error('Only a copy the app made can be saved from here. Open the original where it is stored.');
      const file = await deps.chooseSavePath(found.name);
      if (!file) return null;
      const record = evidence.open(found.id, projectId, {
        actor: member.id,
        via: 'export',
        user: { id: member.id, name: member.name },
        client: (deps.clientInfo ?? clientInfo)(),
      });
      await evidence.ensure(record);
      const bytes = evidence.readVerified(record);
      saveChosenFile(file, bytes);
      audit.append({
        actor: member.id,
        projectId,
        action: 'evidence.save_copy',
        detail: { evidenceId: record.id, name: record.name, sha256: sha256Hex(bytes), bytes: bytes.length },
      });
      exported.add(file);
      return file;
    },

    async saveSearchablePdf(projectId, evidenceId) {
      const { member } = projectFor(projectId, false);
      const found = evidence.get(evidenceId, projectId);
      const file = await deps.chooseSavePath(found.name.replace(/\.pdf$/i, '') + '-searchable.pdf');
      if (!file) return null;
      const record = evidence.open(found.id, projectId, {
        actor: member.id,
        via: 'export',
        user: { id: member.id, name: member.name },
        client: (deps.clientInfo ?? clientInfo)(),
      });
      try {
        const copy = await evidence.searchableCopy(record);
        if (!copy)
          throw new Error(`A searchable PDF can be saved of a PDF read by text recognition, not of "${record.name}".`);
        saveChosenFile(file, copy.bytes);
        audit.append({
          actor: member.id,
          projectId,
          action: 'evidence.save_copy',
          detail: {
            evidenceId: record.id,
            name: record.name,
            sha256: copy.sha256,
            bytes: copy.bytes.length,
            searchable: { engine: copy.engine, originalSha256: record.sha256 },
          },
        });
        exported.add(file);
        return file;
      } finally {
        if (runs.size === 0) evidence.releaseWorkingCopies();
      }
    },

    async showSavedFile(evidenceId) {
      const found = db.evidence.find((e) => e.id === evidenceId);
      if (!found) throw new Error('That document is not on record.');
      projectFor(found.projectId, false);
      const rec = evidence.get(evidenceId, found.projectId);
      if (!rec.savedTo || !fs.existsSync(rec.savedTo))
        throw new Error('That document is not saved as a file on this computer.');
      deps.showInFolder?.(rec.savedTo);
    },

    async showExportedFile(file) {
      // Only what this app saved in this run, so the call cannot be used to probe other paths.
      if (!exported.has(file)) throw new Error('That file was not exported in this session of the app.');
      deps.showInFolder?.(file);
    },
  };
}
