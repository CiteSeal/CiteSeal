import { describe, expect, it } from 'vitest';
import { providerKeyScope, wrapSigningInput } from '../protocol/index.ts';
import type { Host } from './host.ts';

export function providerSuite(host: Host): void {
  /** A workspace with an owner, a second owner, a reviewer and a viewer. */
  async function team() {
    const h = await host.harness();
    const owner2 = await h.member('Otto', 'owner');
    const rev = await h.member('Rev', 'reviewer');
    const viewer = await h.member('Vee', 'viewer');
    const teamId = (await h.owner.call('GET', '/me')).body.teamId as string;
    type Pc = typeof rev;
    const key = (by: Pc, deviceId: string, wrapped = `provider-key-for-${deviceId}`) => ({
      deviceId,
      wrapped,
      sig: by.sign(wrapSigningInput(providerKeyScope(teamId), deviceId, wrapped)),
    });
    const read = async (who: Pc) => (await who.call('GET', '/provider')).body as Record<string, unknown>;
    /** What CiteSeal Cloud does for an offer: rows written straight into the database, wraps unsigned. */
    const offer = async (id: string, devices: string[], at = '2026-12-01T10:00:00.000Z') => {
      await h.db.query(
        'INSERT INTO workspace_provider_offers (team_id, id, config, created_by, created_at) VALUES ($1,$2,$3,$4,$5)',
        [teamId, id, `OFFER-${id}`, 'staff@citeseal.example', at],
      );
      for (const d of devices)
        await h.db.query(
          'INSERT INTO workspace_provider_offer_keys (team_id, offer_id, device_id, wrapped) VALUES ($1,$2,$3,$4)',
          [teamId, id, d, `offer-key-${id}-${d}`],
        );
    };
    /** The owner sets up the provider for everyone who writes. */
    const setUp = async () =>
      h.owner.call('PUT', '/provider/keys', {
        epoch: 1,
        keys: [key(h.owner, h.owner.id), key(h.owner, owner2.id), key(h.owner, rev.id)],
        config: 'SETUP-1',
      });
    return { ...h, owner2, rev, viewer, teamId, key, read, offer, setUp };
  }

  describe('the workspace AI provider setup', () => {
    it('starts empty, is kept from viewers, and is set by an owner for the writers', async () => {
      const h = await team();
      expect(await h.read(h.owner)).toMatchObject({
        config: null,
        keyEpoch: 0,
        key: null,
        keyHolders: [],
        offer: null,
      });
      expect(await h.read(h.rev)).not.toHaveProperty('offer');
      expect((await h.viewer.call('GET', '/provider')).status).toBe(403);
      // A reviewer cannot make the key.
      expect(
        (
          await h.rev.call('PUT', '/provider/keys', {
            epoch: 1,
            keys: [h.key(h.rev, h.rev.id)],
            config: 'SETUP-R',
          })
        ).status,
      ).toBe(403);
      // Nor can anyone wrap it for a viewer.
      expect(
        (
          await h.owner.call('PUT', '/provider/keys', {
            epoch: 1,
            keys: [h.key(h.owner, h.owner.id), h.key(h.owner, h.viewer.id)],
            config: 'SETUP-1',
          })
        ).status,
      ).toBe(400);
      // A new key comes with the setup, and is wrapped for the computer making it.
      expect(
        (await h.owner.call('PUT', '/provider/keys', { epoch: 1, keys: [h.key(h.owner, h.owner.id)] })).status,
      ).toBe(400);
      expect(
        (await h.owner.call('PUT', '/provider/keys', { epoch: 1, keys: [h.key(h.owner, h.rev.id)], config: 'S' }))
          .status,
      ).toBe(400);
      // Wraps signed by another computer are refused.
      expect(
        (
          await h.owner.call('PUT', '/provider/keys', {
            epoch: 1,
            keys: [h.key(h.rev, h.owner.id)],
            config: 'SETUP-1',
          })
        ).status,
      ).toBe(400);
      expect((await h.setUp()).status).toBe(200);
      const mine = await h.read(h.rev);
      expect(mine).toMatchObject({
        teamId: h.teamId,
        config: 'SETUP-1',
        configVersion: 1,
        keyEpoch: 1,
        rekeyNeeded: false,
        updatedBy: h.owner.memberId,
        key: { wrapped: `provider-key-for-${h.rev.id}`, wrappedBy: h.owner.id },
        keyHolders: [h.owner.id, h.owner2.id, h.rev.id].sort(),
      });
      expect((await h.viewer.call('GET', '/provider')).status).toBe(403);
    });

    it('takes more wraps at the same epoch from any writer, and a changed setup from owners only', async () => {
      const h = await team();
      await h.setUp();
      const laptop = await h.member('Rex', 'reviewer');
      expect((await h.rev.call('PUT', '/provider/keys', { epoch: 1, keys: [h.key(h.rev, laptop.id)] })).status).toBe(
        200,
      );
      expect((await h.read(laptop)).key).toMatchObject({ wrappedBy: h.rev.id });
      // A setup only comes with a new key.
      expect(
        (await h.owner.call('PUT', '/provider/keys', { epoch: 1, keys: [h.key(h.owner, laptop.id)], config: 'X' }))
          .status,
      ).toBe(400);
      // An epoch too far ahead or behind is stale.
      const stale = await h.owner.call('PUT', '/provider/keys', {
        epoch: 3,
        keys: [h.key(h.owner, h.owner.id)],
        config: 'X',
      });
      expect(stale).toMatchObject({ status: 409, body: { code: 'stale_key' } });

      expect((await h.rev.call('PUT', '/provider/config', { config: 'SETUP-2', version: 1, epoch: 1 })).status).toBe(
        403,
      );
      expect((await h.owner.call('PUT', '/provider/config', { config: 'SETUP-2', version: 0, epoch: 1 })).status).toBe(
        409,
      );
      expect(
        (await h.owner.call('PUT', '/provider/config', { config: 'SETUP-2', version: 1, epoch: 2 })).body.code,
      ).toBe('stale_key');
      expect((await h.owner.call('PUT', '/provider/config', { config: 'SETUP-2', version: 1, epoch: 1 })).status).toBe(
        200,
      );
      expect(await h.read(h.rev)).toMatchObject({ config: 'SETUP-2', configVersion: 2 });

      // A new key replaces every wrap, and the setup moves with it.
      expect(
        (
          await h.owner2.call('PUT', '/provider/keys', {
            epoch: 2,
            keys: [h.key(h.owner2, h.owner2.id)],
            config: 'SETUP-3',
            configVersion: 2,
          })
        ).status,
      ).toBe(200);
      expect(await h.read(h.rev)).toMatchObject({
        keyEpoch: 2,
        key: null,
        keyHolders: [h.owner2.id],
        config: 'SETUP-3',
      });
    });

    it('is removed by an owner only', async () => {
      const h = await team();
      expect((await h.owner.call('DELETE', '/provider')).status).toBe(404);
      await h.setUp();
      expect((await h.rev.call('DELETE', '/provider')).status).toBe(403);
      expect((await h.owner.call('DELETE', '/provider')).status).toBe(200);
      expect(await h.read(h.rev)).toMatchObject({ config: null, keyEpoch: 0, key: null, keyHolders: [] });
      const left = await h.db.query('SELECT 1 FROM workspace_provider_keys WHERE team_id = $1', [h.teamId]);
      expect(left.rows).toHaveLength(0);
      // Set up again from the start.
      expect((await h.setUp()).status).toBe(200);
    });

    it('asks for a new key when someone who held it loses access', async () => {
      const h = await team();
      const fresh = async (...ids: string[]) => {
        const now = await h.read(h.owner);
        const epoch = (now.keyEpoch as number) + 1;
        const res = await h.owner.call('PUT', '/provider/keys', {
          epoch,
          keys: ids.map((id) => h.key(h.owner, id, `K${epoch}-${id}`)),
          config: `C${epoch}`,
          configVersion: now.configVersion,
        });
        expect(res.status).toBe(200);
        expect((await h.read(h.owner)).rekeyNeeded).toBe(false);
      };
      // Made a viewer.
      await fresh(h.owner.id, h.rev.id);
      await h.owner.call('PATCH', `/members/${h.rev.memberId}`, { role: 'viewer' });
      expect(await h.read(h.owner)).toMatchObject({ rekeyNeeded: true, keyHolders: [h.owner.id] });
      // Their computer removed.
      const spare = await h.member('Sam', 'reviewer');
      await fresh(h.owner.id, spare.id);
      expect((await h.owner.call('DELETE', `/devices/${spare.id}`)).status).toBe(200);
      expect(await h.read(h.owner)).toMatchObject({ rekeyNeeded: true, keyHolders: [h.owner.id] });
      // Removed from the workspace.
      const third = await h.member('Tia', 'reviewer');
      await fresh(h.owner.id, third.id);
      expect((await h.owner.call('DELETE', `/members/${third.memberId}`)).status).toBe(200);
      expect(await h.read(h.owner)).toMatchObject({ rekeyNeeded: true, keyHolders: [h.owner.id] });
    });
  });

  describe('offers', () => {
    it('are shown to owners with the wrap for their computer, never to reviewers', async () => {
      const h = await team();
      await h.offer('offer_old', [h.owner.id], '2026-11-01T10:00:00.000Z');
      await h.offer('offer_new', [h.owner.id, h.owner2.id]);
      expect((await h.read(h.owner)).offer).toEqual({
        id: 'offer_new',
        createdBy: 'staff@citeseal.example',
        createdAt: '2026-12-01T10:00:00.000Z',
        config: 'OFFER-offer_new',
        key: `offer-key-offer_new-${h.owner.id}`,
      });
      expect(await h.read(h.rev)).not.toHaveProperty('offer');
      // An owner's computer the offer was not wrapped for sees it without a key.
      const laptop = await h.member('Ola', 'owner');
      expect((await h.read(laptop)).offer).toMatchObject({ id: 'offer_new', key: null });
    });

    it('are accepted with a new key the owner makes, or declined', async () => {
      const h = await team();
      await h.setUp();
      await h.offer('offer_a', [h.owner.id]);
      // Accepting goes with a new key only, made by an owner.
      expect(
        (
          await h.owner.call('PUT', '/provider/keys', {
            epoch: 1,
            keys: [h.key(h.owner, h.rev.id)],
            acceptOffer: 'offer_a',
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await h.owner.call('PUT', '/provider/keys', {
            epoch: 2,
            keys: [h.key(h.owner, h.owner.id)],
            config: 'ACCEPTED',
            acceptOffer: 'offer_missing',
          })
        ).status,
      ).toBe(404);
      expect(
        (
          await h.owner.call('PUT', '/provider/keys', {
            epoch: 2,
            keys: [h.key(h.owner, h.owner.id), h.key(h.owner, h.rev.id)],
            config: 'ACCEPTED',
            configVersion: 1,
            acceptOffer: 'offer_a',
          })
        ).status,
      ).toBe(200);
      expect(await h.read(h.owner)).toMatchObject({ config: 'ACCEPTED', keyEpoch: 2, offer: null });
      const left = await h.db.query('SELECT 1 FROM workspace_provider_offer_keys WHERE team_id = $1', [h.teamId]);
      expect(left.rows).toHaveLength(0);

      await h.offer('offer_b', [h.owner.id]);
      expect((await h.rev.call('POST', '/provider/offers/offer_b/decline')).status).toBe(403);
      expect((await h.owner.call('POST', '/provider/offers/offer_b/decline')).status).toBe(200);
      expect((await h.owner.call('POST', '/provider/offers/offer_b/decline')).status).toBe(404);
      expect(await h.read(h.owner)).toMatchObject({ config: 'ACCEPTED', offer: null });
    });

    it('lose the wraps of a computer whose owner stops being one', async () => {
      const h = await team();
      await h.offer('offer_c', [h.owner.id, h.owner2.id]);
      await h.owner.call('PATCH', `/members/${h.owner2.memberId}`, { role: 'reviewer' });
      const rows = await h.db.query<{ device_id: string }>(
        'SELECT device_id FROM workspace_provider_offer_keys WHERE team_id = $1',
        [h.teamId],
      );
      expect(rows.rows.map((r) => r.device_id)).toEqual([h.owner.id]);
    });
  });
}
