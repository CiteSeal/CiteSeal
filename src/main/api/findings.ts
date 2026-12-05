import {
  type Api,
  type Disclosure,
  type EvidenceRecord,
  type Finding,
  type TriageReport,
  WORKSPACE_PROFILE_ID,
} from '../../shared/types';
import { annotationsFor } from '../annotations';
import { checkTypedQuotes, originalOf } from '../quoteCheck';
import { runTriage } from '../triage';
import { changedFields, newId, now, sha256Hex, stampReview } from '../util';
import { missingKey, modelOf } from '../../shared/providers';
import { createModelProvider, modelKeyName } from '../models';
import { countRefusals } from '../models/refusal';
import { CLAIM_CHECK_SYSTEM, claimCheckMessage, inContext, parseClaimCheck } from '../claimCheck';
import { clientInfo, type ApiContext } from './context';

/** Findings, cross-checks, highlights, the evidence list and the audit log. */
export function findingMethods(
  ctx: Pick<ApiContext, 'deps' | 'store' | 'audit' | 'evidence' | 'db' | 'runs' | 'crossChecks' | 'secrets'> & {
    models: Pick<ApiContext['models'], 'profileById' | 'modelFor'>;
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
  | 'editFinding'
  | 'deleteFinding'
  | 'addFinding'
  | 'secondCheckFinding'
  | 'listEvidence'
  | 'verifyEvidence'
  | 'listAudit'
  | 'refusalsByProfile'
  | 'verifyAudit'
> {
  const { deps, store, audit, evidence, db, runs, crossChecks, secrets } = ctx;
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
        // The app reads and compares the files, for this person: the log says so, not that they opened each one.
        const access = {
          actor: member.id,
          byApp: true,
          via: 'cross_check',
          user: { id: member.id, name: member.name },
          client: (deps.clientInfo ?? clientInfo)(),
        };
        // Each step starts with what is being done, so the screen can tell the stages apart: "Downloading …" for a file
        // from cloud storage, "Reading …" for one in a folder on this computer, then "Checking …" as documents are compared.
        const step = (done: number, total: number, what: string) => {
          entry.progress = { done, total, step: what };
          deps.emit({ chatId: job, type: 'progress', done, total, step: what });
        };
        const reading = (done: number, total: number, name: string, downloaded: boolean) =>
          step(done, total, `${downloaded ? 'Downloading' : 'Reading'} ${name}`);
        const { project } = projectFor(projectId, false);
        // Every file in the project's folders is downloaded and read first (those not read at this version), so the
        // check compares all of them. Run on its own when a folder is added, only folders on this computer are read.
        const fetched = opts?.download
          ? await ctx.storage.search.readAll(project, access, reading)
          : opts?.readFolders
            ? await ctx.storage.search.readLocalFolders(project, access, reading)
            : null;
        const report = await runTriage(
          store,
          evidence,
          projectId,
          access,
          (done, total, name) => step(done, total, `Checking ${name}`),
          ctx.storage.search.kept,
        );
        const saved: TriageReport = {
          ...report,
          checkedBy: member.id,
          ...(fetched && opts?.download ? { fetched } : {}),
        };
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
            ...(fetched
              ? {
                  folders: {
                    files: fetched.files,
                    read: fetched.read,
                    unchanged: fetched.unchanged,
                    failed: fetched.failed.length,
                    unreachable: fetched.unreachable,
                  },
                }
              : {}),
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
      stampReview(finding, status, member.id);
      store.save();
      audit.append({
        actor: member.id,
        projectId: finding.projectId,
        action: 'finding.review',
        detail: { findingId, status },
      });
    },

    async editFinding(findingId, patch) {
      const finding = db.findings.find((f) => f.id === findingId);
      if (!finding) throw new Error('That finding no longer exists.');
      const { member } = projectFor(finding.projectId, true);
      const next = {
        title: patch.title?.trim() ?? finding.title,
        summary: patch.summary?.trim() ?? finding.summary,
        severity: patch.severity ?? finding.severity,
      };
      if (!next.title) throw new Error('Enter a title.');
      if (!next.summary) throw new Error('Say what was found.');
      const changed = changedFields(finding, next, ['title', 'summary', 'severity']);
      if (Object.keys(changed).length === 0) return finding;
      Object.assign(finding, next);
      const at = now();
      finding.edited = { by: member.id, at };
      // Whoever confirmed it confirmed what it said before. A finding of your own stays confirmed in your name;
      // anyone else's, the assistant's included, goes back to proposed, for someone to confirm as it now reads.
      if (finding.status !== 'rejected')
        stampReview(finding, finding.author === member.id ? 'confirmed' : 'proposed', member.id, at);
      store.save();
      audit.append({
        actor: member.id,
        projectId: finding.projectId,
        action: 'finding.edit',
        detail: { findingId, changed, status: finding.status },
      });
      return finding;
    },

    async deleteFinding(findingId) {
      const finding = db.findings.find((f) => f.id === findingId);
      if (!finding) return;
      const { member } = projectFor(finding.projectId, true);
      db.findings = db.findings.filter((f) => f.id !== findingId);
      store.save();
      // It is kept whole here: what it said, what it quoted, who made and reviewed it.
      audit.append({
        actor: member.id,
        projectId: finding.projectId,
        action: 'finding.delete',
        detail: { findingId, finding },
      });
    },

    async secondCheckFinding(findingId, profileId, modelId) {
      const finding = db.findings.find((f) => f.id === findingId);
      if (!finding) throw new Error('That finding no longer exists.');
      if (finding.citations.length === 0)
        throw new Error('This is a note: it quotes no document, so there is nothing to check it against.');
      const { member } = projectFor(finding.projectId, true);
      // The profile with the model chosen of it: any of its provider's models, not only the one it was set up with.
      const profile = ctx.models.modelFor(profileId, modelId);
      if (!deps.modelProviderFor && missingKey({ ...profile, hasKey: secrets.has(modelKeyName(profile.id)) }))
        throw new Error(`${profile.name} has no API key saved on this computer. Add it under Settings › AI models.`);
      const provider = deps.modelProviderFor?.(profile) ?? createModelProvider(profile, secrets);
      const client = (deps.clientInfo ?? clientInfo)();
      const model = modelOf(profile);
      // Each document quoted is opened for this model, so what it was sent is on that document's record.
      const contexts: string[] = [];
      for (const c of finding.citations) {
        const rec = evidence.open(c.evidenceId, finding.projectId, {
          actor: member.id,
          via: 'second-check',
          user: { id: member.id, name: member.name },
          client,
          model,
        });
        const text = await evidence.text(rec);
        contexts.push(inContext(text.pages[c.page - 1] ?? '', c.quote));
      }
      const message = claimCheckMessage(finding, contexts);
      const evidenceSent = [...new Set(finding.citations.map((c) => c.evidenceId))];
      audit.append({
        actor: member.id,
        projectId: finding.projectId,
        action: 'model.request',
        detail: {
          purpose: 'second-check',
          findingId,
          profile: profile.name,
          requestedModel: profile.model,
          endpoint: model.endpoint,
          access: model.access,
          dataPolicy: profile.dataPolicy,
          charsSent: CLAIM_CHECK_SYSTEM.length + message.length,
          evidenceSent,
          picturesSent: [],
          ...client,
        },
      });
      const res = await provider.run({
        system: CLAIM_CHECK_SYSTEM,
        turns: [{ role: 'user', text: message, by: member.id, at: now() }],
        tools: [],
        signal: new AbortController().signal,
        onText: () => {},
      });
      audit.append({
        actor: member.id,
        projectId: finding.projectId,
        action: 'model.response',
        detail: {
          purpose: 'second-check',
          findingId,
          profile: profile.name,
          kind: profile.kind,
          requestedModel: profile.model,
          servedModel: res.servedModel,
          endpoint: model.endpoint,
          access: model.access,
          stop: res.stop,
          textSha256: sha256Hex(res.text),
          ...(res.usage ? { usage: res.usage } : {}),
        },
      });
      const read = parseClaimCheck(res.text);
      if (!read)
        throw new Error(`${profile.name} did not answer in the form asked for. Try again, or with another model.`);
      finding.secondCheck = {
        ...read,
        profile: profile.name,
        model: res.servedModel || profile.model,
        access: model.access,
        by: member.id,
        at: now(),
        of: { title: finding.title, summary: finding.summary },
      };
      store.save();
      audit.append({
        actor: member.id,
        projectId: finding.projectId,
        action: 'finding.second_check',
        detail: {
          findingId,
          title: finding.title,
          verdict: read.verdict,
          profile: profile.name,
          model: finding.secondCheck.model,
        },
      });
      return finding;
    },

    async addFinding(projectId, input) {
      const { project, member } = projectFor(projectId, true);
      const title = input.title.trim();
      const summary = input.summary.trim();
      if (!title) throw new Error('Enter a title.');
      if (!summary) throw new Error('Say what you found or want to note.');
      // A person's quote is held to the same check as the AI assistant's: word for word on the page named.
      const { citations, problems } = await checkTypedQuotes(
        evidence,
        project.id,
        member,
        'record_finding',
        input.citations,
        true,
      );
      let about: Finding['about'];
      if (input.aboutEvidenceId) {
        const found = db.evidence.find((e) => e.id === input.aboutEvidenceId && e.projectId === project.id);
        // A note about a transcript or text version is about the document it was made from.
        const rec = found && (originalOf(evidence, found) ?? found);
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

    async refusalsByProfile(projectId) {
      projectFor(projectId, false);
      // The whole of the project's log: a shared project's as the team keeps it, otherwise this computer's.
      if (share.isShared(projectId)) await freshen();
      const entries = share.isShared(projectId) ? share.log(projectId) : audit.list(projectId, Infinity);
      // The workspace's own setup, where this computer can use it, counts as a profile too.
      const profiles = [...db.settings.modelProfiles];
      try {
        profiles.push(ctx.models.profileById(WORKSPACE_PROFILE_ID));
      } catch {
        // None set up, or not usable here.
      }
      return countRefusals(entries, profiles);
    },

    async verifyAudit(projectId) {
      me();
      // One project: its own chain only, whatever the rest of the workspace's log holds.
      if (projectId) {
        projectFor(projectId, false);
        if (remote() && share.isShared(projectId)) {
          await freshen();
          return share.verifyReplica(projectId);
        }
        return audit.verifyProject(projectId);
      }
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
