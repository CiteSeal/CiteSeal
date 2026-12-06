import { beforeEach, describe, expect, it, vi } from 'vitest';
import { deviceIdOf, generateDeviceKeys } from '../src/main/e2e';
import { createMobile, NO_MOBILE } from '../src/main/share/mobile';
import type { Store } from '../src/main/store';
import { SyncHttpError, type SyncClient } from '../src/main/sync';

// Pairing a phone or tablet with a CiteSeal Cloud workspace, against a stand-in for Cloud's /mobile/ routes.

const drawn: string[] = [];
vi.mock('qrcode', () => ({
  default: {
    toString: async (text: string) => {
      drawn.push(text);
      return '<svg/>';
    },
  },
}));

const SERVER = 'https://cloud.citeseal.org/acme';

function setup(answer: (method: string, path: string) => unknown) {
  const keys = generateDeviceKeys();
  const deviceId = deviceIdOf(keys.signPublic, keys.dhPublic);
  const calls: string[] = [];
  const sync = {
    deviceId,
    keys: () => keys,
    session: { serverUrl: SERVER, memberId: 'mem_1', deviceId, team: 'Acme' },
    async request(method: string, path: string) {
      calls.push(`${method} ${path}`);
      return answer(method, path);
    },
  } as unknown as SyncClient;
  const store = {
    db: {
      workspace: { members: [{ id: 'mem_1', name: 'Rey Rodrigues' }] },
      devices: [{ id: deviceId, memberId: 'mem_1', signPub: keys.signPublic, dhPub: keys.dhPublic }],
    },
  } as unknown as Store;
  return { mobile: createMobile({ sync, store }), calls, store, keys, deviceId };
}

beforeEach(() => {
  drawn.length = 0;
});

describe('phones and tablets on a workspace', () => {
  it('are not offered by a server without the routes, and that server is not asked again', async () => {
    const { mobile, calls } = setup(() => {
      throw new SyncHttpError(404, 'Not found', undefined, true);
    });
    expect(await mobile.available()).toEqual({ available: false, reason: NO_MOBILE });
    expect(await mobile.available()).toEqual({ available: false, reason: NO_MOBILE });
    expect(await mobile.devices()).toEqual([]);
    expect(calls).toEqual(['GET /mobile/available']);
  });

  it("say Cloud's own reason when the plan does not include them", async () => {
    const { mobile } = setup(() => ({
      available: false,
      reason: 'Phones and tablets come with a paid CiteSeal Cloud plan.',
    }));
    expect(await mobile.available()).toEqual({
      available: false,
      reason: 'Phones and tablets come with a paid CiteSeal Cloud plan.',
    });
  });

  it('pair by a QR code of the citeseal://pair address the contract names, and find the device that joins', async () => {
    const members: { id: string; devices: { id: string }[] }[] = [];
    const { mobile, keys, deviceId } = setup((method, path) =>
      method === 'POST' && path === '/mobile/pair'
        ? { link: `${SERVER}/join#tok`, expiresAt: '2026-12-06T12:10:00.000Z' }
        : path === '/members'
          ? members
          : {},
    );
    members.push({ id: 'mem_1', devices: [{ id: deviceId }] });
    const paired = await mobile.pair();
    expect(paired.expiresAt).toBe('2026-12-06T12:10:00.000Z');
    expect(paired.qr).toMatch(/^data:image\/svg\+xml;base64,/);
    const [address] = drawn;
    expect(address).toMatch(/^citeseal:\/\/pair\?d=[\w-]+$/);
    const payload = JSON.parse(Buffer.from(address.split('d=')[1], 'base64url').toString('utf8'));
    expect(payload).toMatchObject({
      v: 1,
      server: SERVER,
      link: `${SERVER}/join#tok`,
      expiresAt: '2026-12-06T12:10:00.000Z',
      member: { id: 'mem_1', name: 'Rey Rodrigues' },
      desktop: { deviceId, signPub: keys.signPublic, dhPub: keys.dhPublic },
    });
    expect(typeof payload.desktop.name).toBe('string');

    // Nothing has joined yet; a teammate's new laptop is not this person's phone.
    expect(await mobile.joined()).toBeNull();
    members.push({ id: 'mem_2', devices: [{ id: 'dev_theirs' }] });
    expect(await mobile.joined()).toBeNull();
    members[0].devices.push({ id: 'dev_phone' });
    expect(await mobile.joined()).toBe('dev_phone');
    mobile.endPairing();
    expect(await mobile.joined()).toBeNull();
  });

  it('are listed from Cloud and kept a minute, unless asked for afresh', async () => {
    const phone = {
      deviceId: 'dev_phone',
      memberId: 'mem_1',
      kind: 'phone',
      platform: 'ios',
      model: 'iPhone 16 Pro',
      name: "Rey's iPhone",
      createdAt: '2026-12-06T12:00:00.000Z',
      lastSeenAt: null,
    };
    const { mobile, calls } = setup(() => ({ devices: [phone] }));
    expect(await mobile.devices()).toEqual([phone]);
    expect(await mobile.devices()).toEqual([phone]);
    expect(calls).toEqual(['GET /mobile/devices']);
    await mobile.devices(true);
    expect(calls).toHaveLength(2);
    expect(mobile.known()).toEqual([phone]);
  });
});
