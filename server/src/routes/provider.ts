import {
  type ProviderNotice,
  providerConfigRequest,
  providerKeyScope,
  providerKeysRequest,
  type RemoteProvider,
} from '../../protocol/index.ts';
import { verify, wrapSigningInput } from '../relay.ts';
import type { App, RouteContext } from './context.ts';
import { type DeviceRow, HttpError, log, one, type Principal, type Role } from './context.ts';

/**
 * The workspace's AI provider setup: one model connection (provider, model, address, API key) that
 * owners and reviewers use. It is encrypted with a key of its own, wrapped for writers' computers
 * only, as a shared session's settings are. Owners set it, change it and remove it; an owner's
 * computer makes every new key, so the setup in use is always one an owner's computer signed.
 *
 * An offer is a setup proposed by CiteSeal staff, written straight into the offer tables by CiteSeal
 * Cloud. Owners see it here and accept it (their app stores it again under a new key it makes, with
 * `acceptOffer`) or decline it. No app runs an offer as it is.
 */
export function register(app: App, ctx: RouteContext): void {
  const { db, iso, announce, eventsChannel, requireRole } = ctx;

  interface ProviderRow {
    team_id: string;
    config: string;
    config_version: number;
    key_epoch: number;
    rekey_needed_at: string | null;
    updated_by: string;
    updated_at: string;
  }

  const isWriter = (p: Principal) => p.role === 'owner' || p.role === 'reviewer';
  const requireWriter = (p: Principal) => {
    if (!isWriter(p))
      throw new HttpError(403, "Only the workspace's owners and reviewers can use its AI provider setup.");
  };

  /** Sent after the transaction commits, as a hint: apps read the setup themselves. */
  const notify = (c: { executionCtx: unknown }, p: Principal, change: ProviderNotice['change']) => {
    const at = iso();
    announce(c, eventsChannel(p.teamId), {
      deviceId: p.deviceId,
      memberId: p.memberId,
      ciphertext: '',
      at,
      providerNotice: { kind: 'provider', change, at },
    });
  };

  app.get('/provider', async (c) => {
    const p = c.get('principal');
    requireWriter(p);
    const out = await db.tx(async (sql) => {
      const row = await one<ProviderRow>(sql, 'SELECT * FROM workspace_provider WHERE team_id = $1', [p.teamId]);
      const mine = row
        ? await one<{ wrapped: string; wrapped_by: string; sig: string; epoch: number }>(
            sql,
            'SELECT wrapped, wrapped_by, sig, epoch FROM workspace_provider_keys WHERE team_id = $1 AND device_id = $2',
            [p.teamId, p.deviceId],
          )
        : undefined;
      const holders = row
        ? (
            await sql.query<{ device_id: string }>(
              'SELECT device_id FROM workspace_provider_keys WHERE team_id = $1 AND epoch = $2 ORDER BY device_id',
              [p.teamId, row.key_epoch],
            )
          ).rows.map((r) => r.device_id)
        : [];
      let offer: RemoteProvider['offer'];
      if (p.role === 'owner') {
        const o = await one<{ id: string; config: string; created_by: string; created_at: string }>(
          sql,
          'SELECT id, config, created_by, created_at FROM workspace_provider_offers WHERE team_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1',
          [p.teamId],
        );
        const wrap =
          o &&
          (await one<{ wrapped: string }>(
            sql,
            'SELECT wrapped FROM workspace_provider_offer_keys WHERE team_id = $1 AND offer_id = $2 AND device_id = $3',
            [p.teamId, o.id, p.deviceId],
          ));
        offer = o
          ? { id: o.id, createdBy: o.created_by, createdAt: o.created_at, config: o.config, key: wrap?.wrapped ?? null }
          : null;
      }
      return {
        teamId: p.teamId,
        config: row?.config ?? null,
        configVersion: row?.config_version ?? 0,
        keyEpoch: row?.key_epoch ?? 0,
        rekeyNeeded: Boolean(row?.rekey_needed_at),
        updatedBy: row?.updated_by ?? null,
        updatedAt: row?.updated_at ?? null,
        key:
          row && mine && mine.epoch === row.key_epoch
            ? { wrapped: mine.wrapped, wrappedBy: mine.wrapped_by, sig: mine.sig }
            : null,
        keyHolders: holders,
        ...(offer !== undefined ? { offer } : {}),
      } satisfies RemoteProvider;
    });
    return c.json(out);
  });

  /**
   * Store the provider key wrapped for writers' computers. The next epoch is a new key, made by an
   * owner's computer: the old wraps go, and the setup encrypted with the new key comes in the same
   * request. Accepting an offer is such a request, naming the offer, which is then deleted.
   */
  app.put('/provider/keys', async (c) => {
    const p = c.get('principal');
    requireWriter(p);
    const input = providerKeysRequest.parse(await c.req.json());
    const accepted = await db.tx(async (sql) => {
      const row = await one<ProviderRow>(sql, 'SELECT * FROM workspace_provider WHERE team_id = $1 FOR UPDATE', [
        p.teamId,
      ]);
      const current = row?.key_epoch ?? 0;
      const fresh = input.epoch === current + 1;
      if (!fresh && (input.epoch !== current || !row))
        throw new HttpError(
          409,
          `The provider key is at epoch ${current}; a new key must be epoch ${current + 1}. Read the setup again.`,
          'stale_key',
        );
      if (!fresh && (input.config !== undefined || input.acceptOffer !== undefined))
        throw new HttpError(
          400,
          'A setup comes with a new key only; use PUT /provider/config to change it.',
          'stale_key',
        );
      if (fresh) {
        requireRole(p, 'owner');
        if (input.config === undefined)
          throw new HttpError(400, 'A new provider key needs the setup encrypted with it.');
        if (!input.keys.some((k) => k.deviceId === p.deviceId))
          throw new HttpError(400, 'A new provider key must be wrapped for the computer making it.');
        if (input.configVersion !== undefined && input.configVersion !== (row?.config_version ?? 0))
          throw new HttpError(409, 'The setup changed since it was read.');
      }
      const signer = await one<DeviceRow>(sql, 'SELECT * FROM devices WHERE team_id = $1 AND id = $2', [
        p.teamId,
        p.deviceId,
      ]);
      for (const k of input.keys) {
        const target = await one<{ role: Role }>(
          sql,
          `SELECT m.role FROM devices d JOIN members m ON m.team_id = d.team_id AND m.id = d.member_id
           WHERE d.team_id = $1 AND d.id = $2`,
          [p.teamId, k.deviceId],
        );
        if (!target || target.role === 'viewer')
          throw new HttpError(400, `Computer ${k.deviceId} does not belong to an owner or reviewer of this workspace.`);
        if (!verify(signer!.sign_pub, wrapSigningInput(providerKeyScope(p.teamId), k.deviceId, k.wrapped), k.sig))
          throw new HttpError(400, 'A wrapped key is not signed by this computer.');
      }
      if (input.acceptOffer !== undefined) {
        const gone = await sql.query(
          'DELETE FROM workspace_provider_offers WHERE team_id = $1 AND id = $2 RETURNING id',
          [p.teamId, input.acceptOffer],
        );
        if (gone.rows.length === 0) throw new HttpError(404, 'That offer is no longer there.');
      }
      if (fresh) {
        const at = iso();
        await sql.query('DELETE FROM workspace_provider_keys WHERE team_id = $1', [p.teamId]);
        await sql.query(
          `INSERT INTO workspace_provider (team_id, config, config_version, key_epoch, rekey_needed_at, updated_by, updated_at)
           VALUES ($1,$2,1,$3,NULL,$4,$5)
           ON CONFLICT (team_id) DO UPDATE SET config = EXCLUDED.config, config_version = workspace_provider.config_version + 1,
             key_epoch = EXCLUDED.key_epoch, rekey_needed_at = NULL, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`,
          [p.teamId, input.config, input.epoch, p.memberId, at],
        );
        await log(
          sql,
          p.teamId,
          p.memberId,
          input.acceptOffer !== undefined ? 'provider.accept_offer' : 'provider.key',
          { epoch: input.epoch, deviceId: p.deviceId, ...(input.acceptOffer ? { offerId: input.acceptOffer } : {}) },
          at,
        );
      }
      for (const k of input.keys) {
        await sql.query(
          `INSERT INTO workspace_provider_keys (team_id, device_id, epoch, wrapped, wrapped_by, sig, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)
           ON CONFLICT (team_id, device_id) DO UPDATE SET epoch = EXCLUDED.epoch, wrapped = EXCLUDED.wrapped, wrapped_by = EXCLUDED.wrapped_by, sig = EXCLUDED.sig, created_at = EXCLUDED.created_at`,
          [p.teamId, k.deviceId, input.epoch, k.wrapped, p.deviceId, k.sig, iso()],
        );
      }
      return input.acceptOffer !== undefined;
    });
    notify(c, p, 'setup');
    if (accepted) notify(c, p, 'offer');
    return c.json({ ok: true });
  });

  /** Replace the setup, encrypted with the current provider key. Owners only. */
  app.put('/provider/config', async (c) => {
    const p = c.get('principal');
    requireRole(p, 'owner');
    const input = providerConfigRequest.parse(await c.req.json());
    await db.tx(async (sql) => {
      const row = await one<ProviderRow>(sql, 'SELECT * FROM workspace_provider WHERE team_id = $1 FOR UPDATE', [
        p.teamId,
      ]);
      if (!row) throw new HttpError(404, 'This workspace has no AI provider setup yet.');
      if (input.epoch !== row.key_epoch)
        throw new HttpError(
          409,
          `The provider key is now at epoch ${row.key_epoch}. Read the setup again.`,
          'stale_key',
        );
      if (input.version !== row.config_version)
        throw new HttpError(
          409,
          `Someone changed the setup since it was read (now version ${row.config_version}). Read it again.`,
        );
      const at = iso();
      await sql.query(
        'UPDATE workspace_provider SET config = $1, config_version = config_version + 1, updated_by = $2, updated_at = $3 WHERE team_id = $4',
        [input.config, p.memberId, at, p.teamId],
      );
      await log(sql, p.teamId, p.memberId, 'provider.update', { version: row.config_version + 1 }, at);
    });
    notify(c, p, 'setup');
    return c.json({ ok: true });
  });

  /** Remove the setup and every key wrapped for it. Owners only. */
  app.delete('/provider', async (c) => {
    const p = c.get('principal');
    requireRole(p, 'owner');
    await db.tx(async (sql) => {
      const gone = await sql.query('DELETE FROM workspace_provider WHERE team_id = $1 RETURNING team_id', [p.teamId]);
      if (gone.rows.length === 0) throw new HttpError(404, 'This workspace has no AI provider setup.');
      await log(sql, p.teamId, p.memberId, 'provider.remove', {}, iso());
    });
    notify(c, p, 'setup');
    return c.json({ ok: true });
  });

  /** Turn an offer down. Owners only. */
  app.post('/provider/offers/:id/decline', async (c) => {
    const p = c.get('principal');
    requireRole(p, 'owner');
    const id = c.req.param('id');
    await db.tx(async (sql) => {
      const gone = await sql.query(
        'DELETE FROM workspace_provider_offers WHERE team_id = $1 AND id = $2 RETURNING id',
        [p.teamId, id],
      );
      if (gone.rows.length === 0) throw new HttpError(404, 'That offer is no longer there.');
      await log(sql, p.teamId, p.memberId, 'provider.decline_offer', { offerId: id }, iso());
    });
    notify(c, p, 'offer');
    return c.json({ ok: true });
  });
}
