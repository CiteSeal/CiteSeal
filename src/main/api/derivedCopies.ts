import { errorText } from '../../shared/text';
import path from 'node:path';
import type { CloudEntry, CloudProvider, Connection, EvidenceRecord } from '../../shared/types';
import { CLOUD_LABEL } from '../../shared/types';
import { isArchiveEntry } from '../../shared/parts';
import type { AuditLog } from '../audit';
import { createDerivedStore, DERIVED_FOLDER, derivedName, type DerivedStore } from '../connectors/derived';
import { saveLocalNew } from '../connectors/localDerived';
import { CloudApiError } from '../connectors/types';
import type { EvidenceStore } from '../evidence';
import { TokenManager } from '../oauth';
import type { Store } from '../store';
import type { ApiDeps } from '../api';

/** A cloud service that refused to take a file (401/403) is remembered so the app stops offering to save there. */
function noteSaveRefusal(conn: { cannotSave?: string }, err: unknown): void {
  if (err instanceof CloudApiError && (err.status === 401 || err.status === 403)) conn.cannotSave = err.message;
}

/** Copies the app derived, saved beside the originals in the project's cloud folder. */
export function createDerivedCopies({
  deps,
  store,
  evidence,
  audit,
  tokensFor,
}: {
  deps: ApiDeps;
  store: Store;
  evidence: EvidenceStore;
  audit: AuditLog;
  tokensFor(conn: Connection): TokenManager;
}) {
  const db = store.db;
  // ---------- copies the app derived, saved beside the originals ----------
  // A frozen PDF, a text read by OCR or by a model, a frame captured from a video. Each is saved as
  // a new file in the app's own folder inside the project's cloud folder, so it is kept with the
  // documents it came from and teammates open the same copy. This is the only thing the app ever
  // adds to anyone's storage, it is done here and not by the assistant's tools, and the code that
  // does it can create a file and nothing else (connectors/derived.ts).

  /** Where a derived document belongs: the app's folder in the cloud folder its original came from. Null for a folder on this computer. */
  const derivedPlace = (
    rec: EvidenceRecord,
  ): { conn: Connection; store: DerivedStore; root: CloudEntry | null } | null => {
    const source = db.projects.find((p) => p.id === rec.projectId)?.sources.find((s) => s.id === rec.sourceId);
    const conn = source && db.connections.find((c) => c.id === source.connectionId);
    // A shared folder this person's account has no access to: nothing is saved or read by someone else's path.
    if (!source || !conn || conn.provider === 'local' || source.unreachable) return null;
    const made = deps.derivedStoreFor
      ? deps.derivedStoreFor(conn)
      : deps.connectorFor
        ? null
        : createDerivedStore(conn.provider, tokensFor(conn).getToken);
    return made ? { conn, store: made, root: source.root ?? null } : null;
  };
  let saving: Promise<void> = Promise.resolve();
  const saveDerivedOnce = async (): Promise<void> => {
    for (const id of [...db.dirtyDerived]) {
      const rec = db.evidence.find((e) => e.id === id);
      // Its folder cannot be reached from here for now: it stays queued, for when it can.
      const from = rec && db.projects.find((p) => p.id === rec.projectId)?.sources.find((s) => s.id === rec.sourceId);
      if (from?.unreachable) continue;
      const place = rec?.derivedFrom ? derivedPlace(rec) : null;
      const settled = () => {
        db.dirtyDerived = db.dirtyDerived.filter((x) => x !== id);
        if (!db.savedDerived.includes(id)) db.savedDerived.push(id);
        store.save();
      };
      // Nowhere to save it (a folder on this computer), or the copy is no longer held here: nothing to do.
      if (!rec || !place || !evidence.hasCopy(rec)) {
        settled();
        continue;
      }
      const file = storedName(rec);
      try {
        await place.store.save(place.root, file, evidence.readVerified(rec));
        // A text version's word positions go beside it, under its name.
        const positions = evidence.positionsBytes(rec);
        if (positions) await place.store.save(place.root, positionsName(rec), positions);
        delete place.conn.cannotSave;
        settled();
        audit.append({
          actor: 'system',
          projectId: rec.projectId,
          action: 'evidence.save_derived',
          detail: {
            evidenceId: rec.id,
            name: rec.name,
            sha256: rec.sha256,
            size: rec.size,
            provider: place.conn.provider,
            folder: DERIVED_FOLDER,
            file,
            ...(rec.derivedFrom!.evidenceId ? { parentEvidenceId: rec.derivedFrom!.evidenceId } : {}),
          },
        });
      } catch (err) {
        // Refused for this sign-in, or the provider cannot be reached: it stays on this computer and is tried again later.
        noteSaveRefusal(place.conn, err);
        store.save();
      }
    }
  };
  const saveDerived = (): Promise<void> => (saving = saving.then(saveDerivedOnce, saveDerivedOnce));
  function queueDerived(evidenceId: string): void {
    const rec = db.evidence.find((e) => e.id === evidenceId);
    // A file unpacked from an archive is in the archive, which is beside the originals already: it is taken from there
    // again, never saved a second time.
    if (!rec?.derivedFrom || isArchiveEntry(rec) || db.dirtyDerived.includes(rec.id)) return;
    db.dirtyDerived.push(rec.id);
    store.save();
    void saveDerived();
  }
  /** The name of a text version's positions file in the app's folder: the version's own, with its ending added. */
  const positionsName = (rec: EvidenceRecord) => `${storedName(rec).slice(0, 160)}.positions.json.gz`;
  /** The name a copy has in the app's folder: the record's id and name, or for a document the assistant wrote, its own name. */
  const storedName = (rec: EvidenceRecord) =>
    rec.derivedFrom?.method === 'assistant-document' ? rec.name : derivedName(rec.id, rec.name);

  /**
   * A document the assistant wrote (Markdown text, or a workbook's bytes saved as .xlsx): saved first, as a new file in the `_CiteSeal` folder of the
   * project's folder under its own title (" (2)" and so on when that is taken), then recorded under
   * the name it got, so the record every teammate receives names the file that is there. In cloud
   * storage by the create-only code in connectors/derived.ts, in a folder on this computer by
   * saveLocalNew. Says where it went, in words for the assistant to repeat, with no internal ids.
   */
  const saveAssistantDocument = async (
    basedOn: EvidenceRecord[],
    title: string,
    content: string | { xlsx: Buffer },
    memberId: string,
    engine: string,
    chatId: string,
    checked?: { quotations: number; pageLinks: number },
  ): Promise<{ record: EvidenceRecord; location: string }> => {
    const first = basedOn[0];
    if (!first) throw new Error('A saved document must name at least one document it is based on.');
    const bytes = typeof content === 'string' ? Buffer.from(content, 'utf8') : content.xlsx;
    const wanted = `${
      title
        .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 120)
        .replace(/[. ]+$/, '') || 'Document'
    }${typeof content === 'string' ? '.md' : '.xlsx'}`;
    const source = db.projects.find((p) => p.id === first.projectId)?.sources.find((s) => s.id === first.sourceId);
    const conn = source && db.connections.find((c) => c.id === source.connectionId);
    const rootPath = (source?.root?.path ?? '').replace(/\/+$/, '');
    const record = (name: string, extra: { savedTo?: string } = {}) =>
      evidence.addAssistantDocument({
        basedOn,
        name,
        path: `${rootPath}/${DERIVED_FOLDER}/${name}`,
        bytes,
        actor: `agent:${memberId}`,
        engine,
        chatId,
        ...(checked ? { checked } : {}),
        ...extra,
      });
    const saved = (rec: EvidenceRecord, provider: string, file: string) =>
      audit.append({
        actor: 'system',
        projectId: rec.projectId,
        action: 'evidence.save_derived',
        detail: {
          evidenceId: rec.id,
          name: rec.name,
          sha256: rec.sha256,
          size: rec.size,
          provider,
          folder: DERIVED_FOLDER,
          file,
        },
      });

    if (conn?.provider === 'local' && conn.localPath) {
      const file = saveLocalNew(path.join(conn.localPath, `.${path.posix.normalize(`/${rootPath}`)}`), wanted, bytes);
      const rec = record(path.basename(file), { savedTo: file });
      saved(rec, 'local', file);
      return { record: rec, location: `a new file on this computer, ${file}` };
    }
    const place = conn
      ? deps.derivedStoreFor
        ? deps.derivedStoreFor(conn)
        : deps.connectorFor
          ? null
          : createDerivedStore(conn.provider as CloudProvider, tokensFor(conn).getToken)
      : null;
    if (!conn || !place) {
      const rec = record(wanted);
      return {
        record: rec,
        location: `"${rec.name}", kept in the app on this computer only: there is no folder to save it in`,
      };
    }
    const where = `the "${DERIVED_FOLDER}" folder in ${rootPath || 'the top folder'} on ${CLOUD_LABEL[conn.provider as CloudProvider] ?? conn.provider}`;
    try {
      const name = await place.saveNew(source!.root ?? null, wanted, bytes);
      const rec = record(name);
      db.savedDerived.push(rec.id);
      store.save();
      saved(rec, conn.provider, name);
      return { record: rec, location: `a new file named "${name}" in ${where}` };
    } catch (err) {
      // Not reachable now: recorded here and saved under the same name when it can be.
      noteSaveRefusal(conn, err);
      const rec = record(wanted);
      queueDerived(rec.id);
      return {
        record: rec,
        location: `"${rec.name}", kept in the app on this computer for now. It could not be saved to ${where} yet (${errorText(err)}); the app will try again`,
      };
    }
  };
  return { derivedPlace, saveDerived, queueDerived, storedName, positionsName, saveAssistantDocument };
}
