import { execFileSync } from 'node:child_process';
import os from 'node:os';
import QRCode from 'qrcode';
import type { RemoteMember } from '../../../server/protocol/wire.ts';
import type { MobileDevice } from '../../shared/types';
import type { Store } from '../store';
import { SyncHttpError, type SyncClient } from '../sync';

/**
 * Phones and tablets, on a CiteSeal Cloud workspace with a paid plan (the contract is the apps' docs/contract.md).
 * A phone is one more device of its member, verified by its code as a computer is; only Cloud's /mobile/ routes
 * say which devices are phones and let one be paired by a QR code. A server without them (a self-hosted one)
 * answers 404, and then nothing here is offered.
 */

export const NO_MOBILE = 'Phones and tablets need a CiteSeal Cloud workspace on a paid plan.';
/** How long the list of phones is kept before it is asked for again. */
const DEVICES_MS = 60_000;

/** This computer as a person knows it: "Rey's MacBook Pro" rather than its network name. */
function computerName(): string {
  if (process.platform === 'darwin') {
    try {
      const name = execFileSync('scutil', ['--get', 'ComputerName'], { encoding: 'utf8', timeout: 2000 }).trim();
      if (name) return name;
    } catch {
      /* the network name below */
    }
  }
  return os.hostname().replace(/\.local$/, '');
}

const base64url = (text: string) => Buffer.from(text, 'utf8').toString('base64url');

export function createMobile(deps: { sync: SyncClient; store: Store }) {
  const { sync } = deps;
  const db = deps.store.db;
  /** The phones last listed, for the server they came from. */
  let listed: { server: string; at: number; devices: MobileDevice[] } | null = null;
  /** A server that answered 404: it has no /mobile/ routes, so it is not asked again. */
  let none: string | null = null;
  /** The pairing under way: this member's devices before it began, so the one that joins can be told apart. */
  let pairing: { server: string; before: Set<string>; expiresAt: string } | null = null;

  const server = () => sync.session?.serverUrl ?? '';
  const missing = (err: unknown) => err instanceof SyncHttpError && err.status === 404;

  return {
    /** Whether phones and tablets can be paired with this workspace, and if not, why in words. */
    async available(): Promise<{ available: boolean; reason?: string }> {
      if (!sync.session || none === server()) return { available: false, reason: NO_MOBILE };
      try {
        const answer = await sync.request<{ available: boolean; reason?: string }>('GET', '/mobile/available');
        return answer.available ? { available: true } : { available: false, reason: answer.reason || NO_MOBILE };
      } catch (err) {
        if (!missing(err)) throw err;
        none = server();
        return { available: false, reason: NO_MOBILE };
      }
    },

    /**
     * A one-time pairing for this member's own new phone or tablet: the citeseal://pair address the app scans
     * (contract §1.3), drawn as a QR code, and when it stops working.
     */
    async pair(): Promise<{ qr: string; expiresAt: string }> {
      const session = sync.session;
      if (!session) throw new Error('Connect to a workspace server first.');
      let answer: { link: string; expiresAt: string };
      try {
        answer = await sync.request<{ link: string; expiresAt: string }>('POST', '/mobile/pair', {});
      } catch (err) {
        if (missing(err)) throw new Error(NO_MOBILE, { cause: err });
        throw err;
      }
      const keys = sync.keys();
      const me = db.workspace.members.find((m) => m.id === session.memberId);
      const payload = {
        v: 1,
        server: session.serverUrl,
        link: answer.link,
        expiresAt: answer.expiresAt,
        member: { id: session.memberId, name: me?.name ?? '' },
        desktop: { deviceId: sync.deviceId, name: computerName(), signPub: keys.signPublic, dhPub: keys.dhPublic },
      };
      pairing = {
        server: session.serverUrl,
        before: new Set(db.devices.filter((d) => d.memberId === session.memberId).map((d) => d.id)),
        expiresAt: answer.expiresAt,
      };
      const address = `citeseal://pair?d=${base64url(JSON.stringify(payload))}`;
      // Error correction M: the address is long, and a code that is still easy to scan from a screen.
      const svg = await QRCode.toString(address, { type: 'svg', errorCorrectionLevel: 'M', margin: 2 });
      return {
        qr: `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`,
        expiresAt: answer.expiresAt,
      };
    },

    /**
     * The device of this member that joined since the pairing began, from the server's member list; null until one
     * has. Only that list is read, not the whole team refresh, since it is asked every few seconds.
     */
    async joined(): Promise<string | null> {
      const session = sync.session;
      if (!session || !pairing || pairing.server !== session.serverUrl) return null;
      const before = pairing.before;
      const members = await sync.request<RemoteMember[]>('GET', '/members');
      const fresh = members
        .find((m) => m.id === session.memberId)
        ?.devices.find((d) => d.id !== sync.deviceId && !before.has(d.id));
      return fresh?.id ?? null;
    },
    endPairing(): void {
      pairing = null;
    },

    /** The workspace's phones and tablets. Empty on a server without them; on a failure, what was last listed. */
    async devices(fresh = false): Promise<MobileDevice[]> {
      const at = server();
      if (!sync.session || none === at) return [];
      if (!fresh && listed?.server === at && Date.now() - listed.at < DEVICES_MS) return listed.devices;
      try {
        const answer = await sync.request<{ devices: MobileDevice[] }>('GET', '/mobile/devices');
        listed = { server: at, at: Date.now(), devices: answer.devices ?? [] };
      } catch (err) {
        if (missing(err)) {
          none = at;
          return [];
        }
        console.warn('[mobile] the list of phones and tablets could not be read', err);
      }
      return listed?.server === at ? listed.devices : [];
    },

    /** The phones and tablets as last listed, without asking the server. */
    known(): MobileDevice[] {
      return listed?.server === server() ? listed.devices : [];
    },
  };
}

export type Mobile = ReturnType<typeof createMobile>;
