import type { Api, Citation, Disclosure, EvidenceRecord, Finding, TriageReport } from '../../shared/types';
import { annotationsFor } from '../annotations';
import { isMarkdownName, quoteAppears } from '../extract';
import { runTriage } from '../triage';
import { newId, now } from '../util';
import { clientInfo, type ApiContext } from './context';

/** Findings, cross-checks, highlights, the evidence list and the audit log. */
export function findingMethods(
  ctx: Pick<ApiContext, 'deps' | 'store' | 'audit' | 'evidence' | 'db' | 'runs' | 'crossChecks'> & {
    team: Pick<ApiContext['team'], 'remote' | 'share' | 'freshen' | 'projectLog'>;
    access: Pick<ApiContext['access'], 'me' | 'requireRole' | 'projectFor'>;
    storage: Pick<ApiContext['storage'], 'search'>;
  },
): Pick<
  Api,
  | 'listHighlights'
  | 'crossCheckFiles'
  | 'crossCheckProgress'
  | 'lastCrossCheck'
  | 'listFindings'
  | 'setFindingStatus'
  | 'addFinding'
  | 'listEvidence'
  | 'verifyEvidence'
  | 'listAudit'
  | 'verifyAudit'
> {
  const { deps, store, audit, evidence, db, runs, crossChecks } = ctx;
  const { remote, share, freshen, projectLog } = ctx.team;
  const { me, requireRole, projectFor } = ctx.access;
  return {
    async listHighlights(projectId) {
      projectFor(projectId, false);
      await freshen();
      return db.annotations
        .filter((a) => a.projectId === projectId)
        .sort((a, b) => (b.updatedAt ?? b.at).localeCompare(a.updatedAt ?? a.at))
        .map((a) => {
          const rec = db.evidence.find((e) => e.id === a.evidenceId && e.projectId === projectId);
          const unit = rec ? (evidence.textIfRead(rec)?.unit ?? 'page') : 'page';
          const replies = db.threadReplies.filter(
            (r) => r.projectId === projectId && r.target.kind === 'annotation' && r.target.id === a.id && !r.deletedAt,
          ).length;
          return { ...a, fileName: rec?.name ?? 'A document no longer in the project', unit, replies };
        });
    },

    async crossCheckFiles(projectId, opts) {
      const { member } = projectFor(projectId, false);
      // A check keeps running when its tab is left; asking again joins the one under way.
      const running = crossChecks.get(projectId);
      if (running) return running.promise;
      const entry: { promise: Promise<TriageReport>; progress: { done: number; total: number; step: string } } = {
        promise: null!,
        progress: { done: 0, total: 0, step: '' },
      };
      const job = `crosscheck:${projectId}`;
      entry.promise = (async () => {
        const access = {
          actor: member.id,
          via: 'cross_check',
          user: { id: member.id, name: member.name },
          client: (deps.clientInfo ?? clientInfo)(),
        };
        if (opts?.readFolders) {
          // Files never opened are read here first, so a new folder is compared in full. Shown as "Reading …".
          await ctx.storage.search.readLocalFolders(projectFor(projectId, false).project, access, (done, name) => {
            entry.progress = { done, total: 0, step: name };
            deps.emit({ chatId: job, type: 'progress', done, total: 0, step: name });
          });
        }
        const report = await runTriage(store, evidence, projectId, access, (done, total, step) => {
          entry.progress = { done, total, step };
          deps.emit({ chatId: job, type: 'progress', done, total, step });
        });
        const saved = { ...report, checkedBy: member.id };
        db.crossChecks[projectId] = saved;
        store.save();
        // In a shared project the entry carries the results, so teammates' computers show the same check.
        audit.append({
          actor: member.id,
          projectId,
          action: 'crosscheck.run',
          detail: {
            documents: report.documents,
            skipped: report.skipped.length,
            flags: report.flags.length,
            versions: report.versions.length,
            shared: report.shared.length,
          },
        });
        return saved;
      })().finally(() => crossChecks.delete(projectId));
      crossChecks.set(projectId, entry);
      return entry.promise;
    },

    async crossCheckProgress(projectId) {
      projectFor(projectId, false);
      return crossChecks.get(projectId)?.progress ?? null;
    },

    async lastCrossCheck(projectId) {
      projectFor(projectId, false);
      // A teammate's check arrives with the project's shared log; fetch what is new first.
      await freshen();
      return db.crossChecks[projectId] ?? null;
    },

    async listFindings(projectId) {
      projectFor(projectId, false);
      // Teammates' findings arrive through the shared log; fetch what is new before listing.
      await freshen();
      return db.findings
        .filter((f) => f.projectId === projectId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },

    async setFindingStatus(findingId, status) {
      const finding = db.findings.find((f) => f.id === findingId);
      if (!finding) throw new Error('That finding no longer exists.');
      const { member } = projectFor(finding.projectId, true);
      finding.status = status;
      finding.reviewedBy = status === 'proposed' ? null : member.id;
      finding.reviewedAt = status === 'proposed' ? null : now();
      store.save();
      audit.append({
        actor: member.id,
        projectId: finding.projectId,
        action: 'finding.review',
        detail: { findingId, status },
      });
    },

    async addFinding(projectId, input) {
      const { project, member } = projectFor(projectId, true);
      const title = input.title.trim();
      const summary = input.summary.trim();
      if (!title) throw new Error('Enter a title.');
      if (!summary) throw new Error('Say what you found or want to note.');
      // A person's quote is held to the same check as the AI assistant's: word for word on the page named.
      const citations: Citation[] = [];
      const problems: string[] = [];
      for (const c of input.citations) {
        const quote = c.quote.trim();
        try {
          if (quote.length < 8) throw new Error('A quote needs at least 8 characters.');
          const rec = evidence.open(c.evidenceId, project.id, {
            actor: member.id,
            via: 'record_finding',
            user: { id: member.id, name: member.name },
          });
          const { unit, pages, ocr, times } = await evidence.text(rec);
          const pageText = pages[c.page - 1];
          if (pageText === undefined) problems.push(`"${rec.name}" has no ${unit} ${c.page}; it has ${pages.length}.`);
          else if (!quoteAppears(pageText, quote, isMarkdownName(rec.name)))
            problems.push(`The quote does not appear word for word on ${unit} ${c.page} of "${rec.name}".`);
          else {
            citations.push({
              evidenceId: rec.id,
              page: c.page,
              quote,
              fileName: rec.name,
              filePath: rec.path,
              sha256: rec.sha256,
              version: rec.version,
              unit,
              ...(times ? { atSeconds: times[c.page - 1] } : {}),
              ...(ocr?.[c.page] !== undefined ? { ocr: true } : {}),
            });
          }
        } catch (err) {
          problems.push((err as Error).message);
        }
      }
      let about: Finding['about'];
      if (input.aboutEvidenceId) {
        const rec = db.evidence.find((e) => e.id === input.aboutEvidenceId && e.projectId === project.id);
        if (!rec) problems.push('The document this is about is not in this project.');
        else about = { evidenceId: rec.id, fileName: rec.name, filePath: rec.path, sha256: rec.sha256 };
      }
      if (runs.size === 0) evidence.releaseWorkingCopies();
      if (problems.length > 0) throw new Error(`Not saved. ${problems.join(' ')}`);
      // Writing it is putting your name to it, so it starts confirmed by its author. Anyone on the project can still reject it.
      const at = now();
      const finding: Finding = {
        id: newId('fnd'),
        projectId,
        chatId: '',
        title,
        summary,
        severity: input.severity,
        citations,
        status: 'confirmed',
        createdAt: at,
        proposedBy: member.name,
        author: member.id,
        reviewedBy: member.id,
        reviewedAt: at,
        ...(about ? { about } : {}),
      };
      db.findings.push(finding);
      store.save();
      audit.append({
        actor: member.id,
        projectId,
        action: 'finding.record',
        detail: {
          findingId: finding.id,
          title,
          severity: finding.severity,
          by: 'person',
          citations: citations.map((c) => ({ evidenceId: c.evidenceId, sha256: c.sha256, page: c.page })),
        },
      });
      return finding;
    },

    async listEvidence(projectId) {
      projectFor(projectId, false);
      // Which endpoints each document went to, from the model calls logged on this computer.
      const sent = new Map<string, Map<string, Disclosure>>();
      await freshen();
      const entries = projectLog(projectId);
      for (const e of entries) {
        if (e.action !== 'model.request') continue;
        const d = e.detail as {
          profile: string;
          endpoint: string;
          access: Disclosure['access'];
          evidenceSent?: string[];
          picturesSent?: string[];
        };
        for (const id of new Set([...(d.evidenceSent ?? []), ...(d.picturesSent ?? [])])) {
          const byEndpoint = sent.get(id) ?? new Map<string, Disclosure>();
          sent.set(id, byEndpoint);
          const key = `${d.profile}\n${d.endpoint}`;
          const row = byEndpoint.get(key) ?? {
            profile: d.profile,
            endpoint: d.endpoint,
            access: d.access,
            calls: 0,
            picture: false,
            lastAt: e.ts,
          };
          row.calls += 1;
          row.picture ||= Boolean(d.picturesSent?.includes(id));
          row.lastAt = e.ts;
          byEndpoint.set(key, row);
        }
      }
      // How often each document was opened. An access through a derived document is logged against the original too.
      const opened = new Map<string, NonNullable<EvidenceRecord['opened']>>();
      const names = new Map(db.workspace.members.map((m) => [m.id, m.name]));
      for (const e of entries) {
        if (e.action !== 'evidence.access') continue;
        const d = e.detail as { evidenceId: string; userName?: string; modelProfile?: string };
        const row = opened.get(d.evidenceId) ?? { count: 0, lastAt: e.ts, lastBy: '' };
        row.count += 1;
        row.lastAt = e.ts;
        row.lastBy = d.userName ?? names.get(e.actor.replace(/^agent:/, '')) ?? e.actor;
        row.lastModel = d.modelProfile;
        opened.set(d.evidenceId, row);
      }
      const records = db.evidence.filter((e) => e.projectId === projectId);
      // Two acquisitions of the same file at the same provider version must hash the same. If they do
      // not, one of the copies is not what the provider holds. Derived documents are made locally, so
      // they are not compared.
      const hashes = new Map<string, Set<string>>();
      const versionKey = (r: EvidenceRecord) => `${r.sourceId}\u0000${r.fileRef}\u0000${r.version}`;
      for (const r of records) {
        if (r.version === null || r.derivedFrom) continue;
        hashes.set(versionKey(r), (hashes.get(versionKey(r)) ?? new Set()).add(r.sha256));
      }
      return records
        .sort((a, b) => b.acquiredAt.localeCompare(a.acquiredAt))
        .map((r) => ({
          ...r,
          sentTo: [...(sent.get(r.id)?.values() ?? [])],
          ...(opened.has(r.id) ? { opened: opened.get(r.id) } : {}),
          kept: evidence.isKept(r),
          annotations: annotationsFor(store, projectId, r.id).length,
          ...(r.version !== null && !r.derivedFrom && (hashes.get(versionKey(r))?.size ?? 0) > 1
            ? { hashConflict: true }
            : {}),
        }));
    },

    async verifyEvidence(projectId) {
      const { member } = projectFor(projectId, false);
      const result = await evidence.verifyAll(projectId);
      if (runs.size === 0) evidence.releaseWorkingCopies();
      audit.append({ actor: member.id, projectId, action: 'evidence.verify', detail: { ...result } });
      return result;
    },

    async listAudit(projectId, limit) {
      if (projectId) projectFor(projectId, false);
      else requireRole('owner');
      if (projectId && share.isShared(projectId)) {
        await freshen();
        return share.log(projectId).slice(-limit).reverse();
      }
      return audit.list(projectId, limit);
    },

    async verifyAudit() {
      me();
      const local = audit.verify();
      if (!local.ok || !remote()) return local;
      // Shared projects: recheck the copy of each project's log held here against the server's chain.
      const shared = share.verifyReplicas();
      return shared.ok
        ? { ok: true, count: local.count + shared.count }
        : { ok: false, count: local.count + shared.count, reason: shared.reason };
    },
  };
}
