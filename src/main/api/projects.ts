import fs from 'node:fs';
import path from 'node:path';
import type { Api, Connection, EvidenceRecord, Project, Source } from '../../shared/types';
import { CLOUD_LABEL } from '../../shared/types';
import { fileKey, linkFiles, noteFile } from '../fileindex';
import { allLinks, notesByKey } from '../mentionLinks';
import { textCopiesIn } from '../textCopies';
import { authorize, endpointsFor, resolveVia, TokenManager } from '../oauth';
import { forgetDocumentPasswords } from '../passwords';
import { newId, now, sha256Hex } from '../util';
import { clientInfo, type ApiContext, tokenKey } from './context';

/** Projects, cloud connections, their sources and files, search, and notes on files. */
export function projectMethods(
  ctx: Pick<ApiContext, 'deps' | 'store' | 'secrets' | 'audit' | 'evidence' | 'db' | 'runs' | 'api'> & {
    storage: Pick<
      ApiContext['storage'],
      | 'tokenManagers'
      | 'builtInCloud'
      | 'fileOfDocument'
      | 'walkedFiles'
      | 'forgetFiles'
      | 'folderContents'
      | 'localDrives'
      | 'connectorFor'
      | 'move'
      | 'search'
      | 'uploadsSource'
      | 'places'
    >;
    team: Pick<ApiContext['team'], 'remote' | 'forgetProject' | 'share' | 'freshen'>;
    access: Pick<ApiContext['access'], 'requireRole' | 'requireLocalAdmin' | 'canSee' | 'projectFor'>;
    transcripts: Pick<ApiContext['transcripts'], 'batchFor'>;
  },
): Pick<
  Api,
  | 'connectCloud'
  | 'removeConnection'
  | 'listCloudFolder'
  | 'createProject'
  | 'updateProject'
  | 'deleteProject'
  | 'addSource'
  | 'addLocalFolder'
  | 'removeSource'
  | 'planRelocateSource'
  | 'relocateSource'
  | 'uploadFiles'
  | 'searchProject'
  | 'openSourceFile'
  | 'openSourceFolder'
  | 'searchIndexStatus'
  | 'deleteSearchIndex'
  | 'listFileIndex'
  | 'saveFileNote'
  | 'saveDocumentNote'
  | 'addFileLink'
  | 'removeFileLink'
> {
  const { deps, store, secrets, audit, evidence, db, runs } = ctx;
  const { remote, forgetProject, share, freshen } = ctx.team;
  const { requireRole, requireLocalAdmin, canSee, projectFor } = ctx.access;
  const {
    tokenManagers,
    builtInCloud,
    fileOfDocument,
    walkedFiles,
    forgetFiles,
    folderContents,
    localDrives,
    connectorFor,
    search,
    uploadsSource,
  } = ctx.storage;
  const { batchFor } = ctx.transcripts;
  /**
   * A part cut from a file, or a file unpacked from an archive, by the key it is a file by: it can be labeled and linked
   * though no folder lists it.
   */
  const partByKey = (projectId: string, key: string) =>
    db.evidence.find(
      (e) =>
        e.projectId === projectId &&
        (e.derivedFrom?.method === 'split-pdf' || e.derivedFrom?.method === 'archive-entry') &&
        fileKey(e.sourceId, e.fileRef) === key,
    );
  /**
   * A folder was added to the project or taken out: its files are listed again from the folders themselves, not from
   * what was found before, and the screens showing them are told.
   */
  const folderChanged = (projectId: string) => {
    forgetFiles(projectId);
    deps.changed?.({ scope: 'files', projectId });
  };
  /**
   * A folder was added: cross-check the project in the background, reading the folders on this computer
   * first so their files are compared too. The Automated checks tab picks the run up if it is open.
   */
  const checkAfterAdding = (projectId: string) => {
    if (deps.crossCheckOnAdd === false) return;
    setTimeout(() => {
      void ctx.api
        .crossCheckFiles(projectId, { readFolders: true })
        .catch((err: unknown) => console.warn('[cross-check] after adding a folder', err));
    }, 0);
  };
  return {
    async connectCloud(provider) {
      const actor = requireRole('owner', 'reviewer');
      // A stand-in drive (tests, demo mode) has no provider to sign in to.
      let ep = endpointsFor(provider, db.settings.cloud, secrets, builtInCloud);
      // Only now, when the person has asked to connect, is the sign-in service contacted.
      if (!deps.connectorFor) ep = await resolveVia(ep);
      const tokens = deps.connectorFor ? null : await authorize(ep, deps.openUrl);
      const conn: Connection = {
        id: newId('conn'),
        provider,
        label: CLOUD_LABEL[provider],
        addedBy: actor.id,
        addedAt: now(),
      };
      if (tokens) {
        TokenManager.save(secrets, tokenKey(conn.id), tokens);
        conn.clientId = ep.clientId;
        if (ep.via) conn.signInVia = ep.via;
      }
      // Whose app registration the provider was asked through: the one that came with the app, or the organization's own.
      const ownId = db.settings.cloud[provider].clientId;
      const registration = ownId ? 'own' : 'built-in';
      db.connections.push(conn);
      try {
        conn.label = await connectorFor(conn.id).account();
      } catch {
        // The label is cosmetic; the connection itself is usable.
      }
      store.save();
      audit.append({
        actor: actor.id,
        projectId: null,
        action: 'connection.add',
        detail: {
          connectionId: conn.id,
          provider,
          account: conn.label,
          ...(tokens ? { registration, ...(ep.via ? { tokenExchangeVia: new URL(ep.via).host } : {}) } : {}),
        },
      });
      return conn;
    },

    async removeConnection(id) {
      const actor = requireLocalAdmin();
      if (db.projects.some((p) => p.sources.some((s) => s.connectionId === id))) {
        throw new Error('This connection is used by a project source. Remove the source first.');
      }
      db.connections = db.connections.filter((c) => c.id !== id);
      secrets.delete(tokenKey(id));
      tokenManagers.delete(id);
      store.save();
      audit.append({ actor: actor.id, projectId: null, action: 'connection.remove', detail: { connectionId: id } });
    },

    async listCloudFolder(connectionId, folderRef, cursor) {
      requireRole('owner', 'reviewer');
      const connector = connectorFor(connectionId);
      const folder = folderRef ? await connector.stat(folderRef) : null;
      return connector.list(folder, cursor);
    },

    async createProject(input) {
      const actor = requireRole('owner', 'reviewer');
      // A shared project is registered with the server first, with its key wrapped for this computer.
      const project: Project = {
        id: remote() ? await share.createProject() : newId('proj'),
        name: input.name.trim() || 'Untitled project',
        description: input.description.trim(),
        createdAt: now(),
        createdBy: actor.id,
        memberIds: [actor.id],
        sources: [],
      };
      db.projects.push(project);
      store.save();
      audit.append({
        actor: actor.id,
        projectId: project.id,
        action: 'project.create',
        detail: { name: project.name },
      });
      return project;
    },

    async updateProject(id, patch) {
      const { project, member } = projectFor(id, true);
      if (remote() && patch.memberIds !== undefined) {
        requireRole('owner');
        // The server is told first: it must accept the keys for the new members' computers.
        await share.setMembers(id, patch.memberIds);
      }
      if (patch.name !== undefined) project.name = patch.name.trim() || project.name;
      if (patch.description !== undefined) project.description = patch.description.trim();
      if (patch.memberIds !== undefined) {
        requireRole('owner');
        project.memberIds = patch.memberIds;
      }
      store.save();
      audit.append({ actor: member.id, projectId: id, action: 'project.update', detail: { ...patch } });
    },

    async deleteProject(id) {
      const actor = requireRole('owner');
      const project = store.project(id);
      if (!canSee(project, actor)) throw new Error('You are not a member of this project.');
      delete db.crossChecks[id];
      // A batch at a provider is stopped there too, not just forgotten here.
      for (const job of db.batchJobs.filter((j) => j.projectId === id && j.stage === 'waiting')) {
        const profile = db.settings.modelProfiles.find((p) => p.id === job.profileId);
        const batch = profile ? batchFor(profile) : null;
        if (batch) {
          await batch.cancel(job.batchId).catch(() => undefined);
          await batch.remove(job.batchId).catch(() => undefined);
        }
      }
      // A copy kept after a move is only this computer's; the team's project is not touched.
      if (remote() && !project.movedTo) await share.deleteProject(id);
      forgetProject(id);
      forgetDocumentPasswords(secrets, id);
      // The log keeps every entry about the project, so its chain still verifies; this one says it was deleted.
      audit.append({
        actor: actor.id,
        projectId: null,
        action: 'project.delete',
        detail: { projectId: id, name: project.name },
      });
    },

    async addSource(projectId, connectionId, root) {
      const { project, member } = projectFor(projectId, true);
      const conn = db.connections.find((c) => c.id === connectionId);
      if (!conn)
        throw new Error('That cloud account is no longer connected. Connect it again under Settings › Cloud storage.');
      // Re-stat the chosen folder so the stored scope comes from the provider, not from the renderer.
      const verifiedRoot = root ? await connectorFor(connectionId).stat(root.ref) : null;
      if (verifiedRoot && verifiedRoot.kind !== 'folder') throw new Error('A source must be a folder.');
      const source: Source = {
        id: newId('src'),
        connectionId,
        provider: conn.provider,
        root: verifiedRoot,
        addedBy: member.id,
        addedAt: now(),
      };
      // Teammates open the shared folder with their own account, which may keep it somewhere else: note which
      // shared folder it is in, so their apps find it there. If that cannot be told now, it is tried again later.
      if (remote())
        await ctx.storage.places
          .anchorChosen(source, connectorFor(connectionId))
          .catch((err: unknown) => console.warn('[sources] not anchored', err));
      project.sources.push(source);
      // Teammates open the shared folder with their own account; this is which of mine opens it.
      if (remote()) db.sourceConnections[source.id] = connectionId;
      store.save();
      audit.append({
        actor: member.id,
        projectId,
        action: 'source.add',
        detail: { sourceId: source.id, provider: conn.provider, account: conn.label, root: verifiedRoot?.path ?? '/' },
      });
      folderChanged(projectId);
      checkAfterAdding(projectId);
    },

    async addLocalFolder(projectId) {
      const { project, member } = projectFor(projectId, true);
      if (remote()) {
        throw new Error(
          'A folder on this computer cannot be added to a shared workspace, because your teammates could not open it. Add a cloud folder instead.',
        );
      }
      const chosen = await deps.chooseFolder?.();
      if (!chosen) return false;
      const folder = fs.realpathSync(chosen);
      if (!fs.statSync(folder).isDirectory()) throw new Error('Choose a folder, not a file.');
      if (project.sources.some((s) => s.localPath === folder))
        throw new Error('That folder is already in this project.');
      // Each local folder is its own read-only "drive": the assistant cannot reach anything outside it.
      const conn: Connection = {
        id: newId('conn'),
        provider: 'local',
        label: folder,
        localPath: folder,
        addedBy: member.id,
        addedAt: now(),
      };
      db.connections.push(conn);
      const source: Source = {
        id: newId('src'),
        connectionId: conn.id,
        provider: 'local',
        root: null,
        localPath: folder,
        addedBy: member.id,
        addedAt: now(),
      };
      project.sources.push(source);
      store.save();
      audit.append({
        actor: member.id,
        projectId,
        action: 'source.add',
        detail: { sourceId: source.id, provider: 'local', folder },
      });
      folderChanged(projectId);
      checkAfterAdding(projectId);
      return true;
    },

    async removeSource(projectId, sourceId) {
      const { project, member } = projectFor(projectId, true);
      const removed = project.sources.find((s) => s.id === sourceId);
      if (removed?.uploads)
        throw new Error('The uploaded files stay with the project. Delete the project to remove them.');
      if (removed?.provider === 'local') {
        db.connections = db.connections.filter((c) => c.id !== removed.connectionId);
        localDrives.delete(removed.connectionId);
      }
      project.sources = project.sources.filter((s) => s.id !== sourceId);
      store.save();
      audit.append({ actor: member.id, projectId, action: 'source.remove', detail: { sourceId } });
      folderChanged(projectId);
    },

    async planRelocateSource(projectId, sourceId, target) {
      projectFor(projectId, true);
      return ctx.storage.move.planRelocate(projectId, sourceId, target);
    },

    async relocateSource(projectId, sourceId, target) {
      const { member } = projectFor(projectId, true);
      const done = await ctx.storage.move.relocateSource(projectId, sourceId, target, member.id);
      deps.changed?.({ scope: 'project', projectId });
      deps.changed?.({ scope: 'files', projectId });
      return done;
    },

    async uploadFiles(projectId) {
      const { project, member } = projectFor(projectId, true);
      const chosen = (await deps.chooseFiles?.()) ?? [];
      if (chosen.length === 0) return [];
      const source = uploadsSource(project, member);
      const names: string[] = [];
      for (const file of chosen) {
        const stat = fs.statSync(file);
        if (!stat.isFile()) continue;
        // Two files of the same name are both kept.
        const { name: base, ext } = path.parse(path.basename(file));
        let name = `${base}${ext}`;
        for (let n = 2; fs.existsSync(path.join(source.localPath!, name)); n++) name = `${base} (${n})${ext}`;
        const target = path.join(source.localPath!, name);
        fs.copyFileSync(file, target);
        fs.chmodSync(target, 0o444);
        audit.append({
          actor: member.id,
          projectId,
          action: 'upload.add',
          detail: { name, size: stat.size, sha256: sha256Hex(fs.readFileSync(target)), from: path.dirname(file) },
        });
        names.push(name);
      }
      return names;
    },

    async searchProject(projectId, query) {
      const { project, member } = projectFor(projectId, false);
      const result = await search.search(project, query, {
        actor: member.id,
        via: 'search',
        user: { id: member.id, name: member.name },
        client: (deps.clientInfo ?? clientInfo)(),
      });
      if (runs.size === 0) evidence.releaseWorkingCopies();
      return result;
    },

    async openSourceFile(projectId, sourceId, fileRef) {
      const { project, member } = projectFor(projectId, false);
      const source = project.sources.find((s) => s.id === sourceId);
      if (!source) throw new Error('That source is not part of this project.');
      const rec = await evidence.acquire({
        projectId: project.id,
        source,
        connector: connectorFor(source.connectionId),
        fileRef,
        actor: member.id,
      });
      // It is opened on screen next: keep what was just fetched for that, rather than fetch it again.
      evidence.holdBriefly(rec);
      if (runs.size === 0) evidence.releaseWorkingCopies();
      return rec.id;
    },

    async openSourceFolder(projectId, sourceId) {
      const { project } = projectFor(projectId, false);
      const source = project.sources.find((s) => s.id === sourceId);
      if (!source) throw new Error('That source is not part of this project.');
      if (source.provider === 'local') throw new Error('This folder is on this computer, not in cloud storage.');
      if (source.unreachable) throw new Error(source.unreachable);
      const url = await connectorFor(source.connectionId).webUrl?.(source.root);
      if (!url) throw new Error(`${CLOUD_LABEL[source.provider]} did not give a web address for this folder.`);
      await deps.openUrl(url);
    },

    async searchIndexStatus(projectId) {
      const { project } = projectFor(projectId, false);
      return search.status(project);
    },

    async deleteSearchIndex(projectId) {
      const { member } = projectFor(projectId, true);
      search.clear(projectId, member.id);
    },

    async listFileIndex(projectId) {
      const { project } = projectFor(projectId, false);
      await freshen();
      const walked = await folderContents(project);
      // A label saved on a folder (the assistant could once label one) is not a file: a folder is a label whose path
      // the folder's own files are under. It is left out of the list and of the links, not deleted.
      const folders = new Set(
        db.fileNotes
          .filter(
            (n) =>
              n.projectId === projectId &&
              walked.files.some(
                (f) => f.sourceId === n.sourceId && f.path.startsWith(`${n.path.replace(/\/+$/, '')}/`),
              ),
          )
          .map((n) => n.key),
      );
      // A labeled file's size is the one its folder reports now; it is not kept with the labels.
      const sizes = new Map(walked.files.map((f) => [f.key, f.size]));
      const files = db.fileNotes
        .filter((n) => n.projectId === projectId && !folders.has(n.key))
        .sort((a, b) => a.path.localeCompare(b.path))
        .map((n) => (sizes.get(n.key) === undefined ? n : { ...n, size: sizes.get(n.key) }));
      const labeled = new Set(files.map((f) => f.key));
      // The file each derived document ultimately came from, as the folder lists it.
      const rootOf = (rec: EvidenceRecord): EvidenceRecord => {
        let r = rec;
        for (let parent = evidence.parentOf(r); parent; parent = evidence.parentOf(r)) r = parent;
        return r;
      };
      const isPart = (e: EvidenceRecord) => e.derivedFrom?.method === 'split-pdf';
      // A text version OCR made is kept as evidence but not listed: the scan, and any formatted transcript, are.
      const derived = db.evidence
        .filter((e) => e.projectId === projectId && e.derivedFrom && e.derivedFrom.method !== 'ocr-text')
        .map((record) => {
          const root = rootOf(record);
          const basedOn = record.derivedFrom!.basedOn?.map(
            (id) => db.evidence.find((e) => e.id === id)?.name ?? 'a document',
          );
          return {
            record,
            parentKey: root === record ? null : fileKey(root.sourceId, root.fileRef),
            parentName: root.name,
            ...(basedOn ? { basedOn } : {}),
          };
        });
      // The parts of a file are listed in page order, in the places parts already take in the list.
      const inOrder = derived
        .filter((d) => isPart(d.record))
        .sort(
          (a, b) =>
            a.record.derivedFrom!.evidenceId.localeCompare(b.record.derivedFrom!.evidenceId) ||
            a.record.derivedFrom!.pages![0] - b.record.derivedFrom!.pages![0],
        );
      let next = 0;
      // Links people stated, then those the mentions in highlights and findings make. Those are worked out here each
      // time and are not kept: they follow the texts.
      const links = allLinks(db, projectId).filter((l) => !folders.has(l.from) && !folders.has(l.to));
      const noteOf = notesByKey(db, projectId);
      return {
        files,
        links,
        mentioned: [...new Set(links.filter((l) => l.mentions).flatMap((l) => [l.from, l.to]))]
          .filter((key) => !labeled.has(key))
          .flatMap((key) => noteOf(key) ?? []),
        others: walked.files.filter((f) => !labeled.has(f.key)),
        derived: derived.map((d) => (isPart(d.record) ? inOrder[next++] : d)),
        textCopies: textCopiesIn(db, evidence, projectId).map(({ copy, of, alike }) => ({ copy, of, alike })),
        unreachable: walked.unreachable,
        truncated: walked.truncated,
      };
    },

    async saveFileNote(projectId, key, patch) {
      const { project, member } = projectFor(projectId, true);
      // A file with no labels yet is labeled for the first time from what its folder listed, or is a part cut from one.
      const note =
        db.fileNotes.find((n) => n.projectId === projectId && n.key === key) ??
        walkedFiles.get(projectId)?.files.find((f) => f.key === key) ??
        partByKey(projectId, key);
      if (!note) throw new Error("That file is not in the project's file list.");
      noteFile(
        store,
        audit,
        member.id,
        project,
        { sourceId: note.sourceId, entry: { ref: note.fileRef, name: note.name, path: note.path } },
        patch,
      );
    },

    async saveDocumentNote(projectId, evidenceId, patch) {
      const { project, member } = projectFor(projectId, true);
      const file = fileOfDocument(projectId, evidenceId);
      noteFile(
        store,
        audit,
        member.id,
        project,
        { sourceId: file.sourceId, entry: { ref: file.fileRef, name: file.name, path: file.path } },
        patch,
      );
    },

    async addFileLink(projectId, evidenceId, toKey, relation, note) {
      const { project, member } = projectFor(projectId, true);
      const from = fileOfDocument(projectId, evidenceId);
      if (relation.trim().length < 3)
        throw new Error('Say how the two files relate, in a few words: "is attached to", "replies to".');
      const to =
        db.fileNotes.find((n) => n.projectId === projectId && n.key === toKey) ??
        (await folderContents(project)).files.find((f) => f.key === toKey) ??
        partByKey(projectId, toKey);
      if (!to) throw new Error("That file is not in the project's file list.");
      return linkFiles(
        store,
        audit,
        member.id,
        project,
        { sourceId: from.sourceId, entry: { ref: from.fileRef, name: from.name, path: from.path } },
        { sourceId: to.sourceId, entry: { ref: to.fileRef, name: to.name, path: to.path } },
        relation,
        note?.slice(0, 2000),
      );
    },

    async removeFileLink(projectId, linkId) {
      const { member } = projectFor(projectId, true);
      const link = db.fileLinks.find((l) => l.projectId === projectId && l.id === linkId);
      if (!link) return;
      db.fileLinks = db.fileLinks.filter((l) => l.id !== linkId);
      store.save();
      audit.append({
        actor: member.id,
        projectId,
        action: 'file.unlink',
        detail: { linkId, from: link.from, to: link.to, relation: link.relation },
      });
    },
  };
}
