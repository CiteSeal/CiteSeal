import type { Computer } from '../../shared/types';
import { deviceIdOf, sign, verificationCode, wrapKey, wrapSigningInput } from '../e2e';
import type { SecretStore } from '../secrets';
import type { Store } from '../store';
import type { SyncClient } from '../sync';

/**
 * What every part of sharing rests on: the one queue network tasks go through, each project's key,
 * and which computers this one trusts with a key.
 */

export const keyName = (projectId: string) => `sync:pk:${projectId}`;
export const wrapContext = (projectId: string, deviceId: string) => `wrap|${projectId}|${deviceId}`;

export function createShareCore(deps: { store: Store; secrets: SecretStore; sync: SyncClient }) {
  const { secrets, sync } = deps;
  const db = deps.store.db;

  // One network task at a time, so entries are sent and fetched in a single well-defined order.
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task, task);
    queue = run.catch(() => undefined);
    return run;
  };

  const projectKey = (projectId: string): Buffer | null => {
    const raw = secrets.get(keyName(projectId));
    return raw ? Buffer.from(raw, 'base64') : null;
  };
  const isShared = (projectId: string | null): projectId is string =>
    Boolean(projectId) && sync.signedIn && projectKey(projectId!) !== null;

  // ---------- computers and trust ----------

  const codeOf = (d: { signPub: string; dhPub: string }) => verificationCode(d.signPub, d.dhPub);
  const isVerified = (d: { id: string; signPub: string; dhPub: string }) =>
    // The id is derived from the keys, so a server cannot attach different keys to a known computer.
    deviceIdOf(d.signPub, d.dhPub) === d.id && (d.id === sync.deviceId || db.verified[d.id] === codeOf(d));

  const computers = (): Computer[] =>
    db.devices.map((d) => ({
      deviceId: d.id,
      memberId: d.memberId,
      memberName: db.workspace.members.find((m) => m.id === d.memberId)?.name ?? d.memberId,
      code: codeOf(d),
      verified: isVerified(d),
      thisComputer: d.id === sync.deviceId,
      addedAt: d.createdAt,
    }));

  const wrapFor = (projectId: string, key: Buffer, device: { id: string; dhPub: string }) => {
    const wrapped = wrapKey(key, device.dhPub, wrapContext(projectId, device.id));
    return { deviceId: device.id, wrapped, sig: sign(sync.keys(), wrapSigningInput(projectId, device.id, wrapped)) };
  };

  /** Keys for every verified computer of these members. Members with a computer that is not verified are named. */
  const keysFor = (projectId: string, key: Buffer, memberIds: string[], skip: Set<string> = new Set()) => {
    const keys: ReturnType<typeof wrapFor>[] = [];
    const unverified: string[] = [];
    for (const d of db.devices.filter((x) => memberIds.includes(x.memberId) && !skip.has(x.id))) {
      if (isVerified(d)) keys.push(wrapFor(projectId, key, d));
      else unverified.push(d.memberId);
    }
    return { keys, unverified: [...new Set(unverified)] };
  };

  return { serial, projectKey, isShared, codeOf, isVerified, computers, keysFor };
}

export type ShareCore = ReturnType<typeof createShareCore>;
