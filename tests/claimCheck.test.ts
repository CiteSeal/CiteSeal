import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createApi } from '../src/main/api';
import { AuditLog } from '../src/main/audit';
import { inContext, parseClaimCheck } from '../src/main/claimCheck';
import { EvidenceStore } from '../src/main/evidence';
import type { ModelRequest } from '../src/main/models/types';
import { MemorySecretStore } from '../src/main/secrets';
import { Store } from '../src/main/store';
import { describeAudit } from '../src/shared/auditText';
import { fixture, tempDir } from './helpers';

describe('a second check on a finding', () => {
  it('sends each quotation in its context and reads the answer', () => {
    const page = `${'Preamble. '.repeat(80)}This Agreement renews automatically for successive one-year terms. ${'Boilerplate. '.repeat(80)}`;
    const context = inContext(page, 'renews automatically');
    expect(context).toContain('This Agreement ⟪renews automatically⟫ for successive one-year terms.');
    expect(context.startsWith('…')).toBe(true);
    expect(context.length).toBeLessThan(1300);
    expect(
      parseClaimCheck(
        'Sure:\n{"verdict": "partly", "reasons": "Quotation 1 shows renewal, not its length.", "against": "None."}',
      ),
    ).toEqual({ verdict: 'partly', reasons: 'Quotation 1 shows renewal, not its length.', against: 'None.' });
    expect(parseClaimCheck('{"verdict": "maybe", "reasons": "x"}')).toBeNull();
    expect(parseClaimCheck('I cannot say.')).toBeNull();
  });

  it('keeps the model’s reading on the finding, logs the call, and refuses a note or an answer out of form', async () => {
    const dir = tempDir();
    const store = new Store(dir);
    const audit = new AuditLog(path.join(dir, 'audit.jsonl'));
    const evidence = new EvidenceStore(dir, store, audit);
    const fx = fixture();
    const requests: ModelRequest[] = [];
    /** The model each provider was made for, in order. */
    const built: string[] = [];
    const good =
      '{"verdict": "supports", "reasons": "Quotation 1 says the term renews.", "against": "It does not say who may stop it."}';
    let answer = good;
    const api = createApi({
      store,
      audit,
      secrets: new MemorySecretStore(),
      evidence,
      openUrl: async () => {},
      emit: () => {},
      chooseSavePath: async () => null,
      connectorFor: () => fx.drive,
      publicIp: async () => null,
      modelProviderFor: (profile) => ({
        async run(req) {
          built.push(profile.model);
          requests.push(req);
          return { text: answer, toolCalls: [], stop: 'end', servedModel: 'checker-model' };
        },
      }),
    });
    store.db.connections.push({ id: 'conn_1', provider: 'box', label: 'x', addedBy: 'x', addedAt: '' });
    const project = await api.createProject({ name: 'Acme', description: '' });
    await api.addSource(project.id, 'conn_1', { ref: '/Case', kind: 'folder', name: 'Case', path: '/Case' });
    const source = store.db.projects[0].sources[0];
    const contract = await api.openSourceFile(project.id, source.id, '/Case/contract.txt');
    await api.addFinding(project.id, {
      title: 'Auto-renewal',
      summary: 'The contract renews every year unless ended.',
      severity: 'medium',
      citations: [{ evidenceId: contract, page: 1, quote: 'renews automatically for successive one-year terms' }],
    });
    const finding = store.db.findings[0];
    const profileId = store.db.settings.modelProfiles[0].id;
    const usual = store.db.settings.modelProfiles[0].model;

    const checked = await api.secondCheckFinding(finding.id, profileId);
    expect(checked.secondCheck).toMatchObject({
      verdict: 'supports',
      reasons: 'Quotation 1 says the term renews.',
      against: 'It does not say who may stop it.',
      model: 'checker-model',
      of: { title: 'Auto-renewal', summary: 'The contract renews every year unless ended.' },
    });
    const sent = requests[0].turns[0];
    expect(sent.role === 'user' && sent.text).toMatch(
      /This Agreement ⟪renews automatically for successive one-year terms⟫\./,
    );
    const log = audit.readAll();
    expect(log.find((e) => e.action === 'model.request')).toMatchObject({
      detail: { purpose: 'second-check', findingId: finding.id, evidenceSent: [contract] },
    });
    expect(log.find((e) => e.action === 'model.response')).toMatchObject({ detail: { servedModel: 'checker-model' } });
    const entry = log.find((e) => e.action === 'finding.second_check')!;
    expect(describeAudit(entry, { evidence: () => undefined, member: () => 'Ana' })).toBe(
      `Ana had checker-model check whether the quotations behind the finding “Auto-renewal” support it: it said they do. The model's reading, not a verification.`,
    );

    answer = 'They seem fine to me.';
    await expect(api.secondCheckFinding(finding.id, profileId)).rejects.toThrow(/did not answer in the form asked for/);
    expect(store.db.findings[0].secondCheck?.verdict).toBe('supports');

    await api.addFinding(project.id, { title: 'A call', summary: 'Told by phone.', severity: 'low', citations: [] });
    const note = store.db.findings.find((f) => f.title === 'A call')!;
    await expect(api.secondCheckFinding(note.id, profileId)).rejects.toThrow(/This is a note/);

    // Asked of another of the provider's models, that model answers; left out, the profile's own.
    answer = good;
    await api.secondCheckFinding(finding.id, profileId, 'checker-large');
    expect(built.at(-1)).toBe('checker-large');
    expect(built[0]).toBe(usual);

    // Your own finding, changed, stays confirmed in your name.
    const mine = await api.editFinding(finding.id, { title: 'Renews every year' });
    expect(mine).toMatchObject({ title: 'Renews every year', status: 'confirmed', edited: { by: mine.reviewedBy } });
    // The assistant's, once confirmed, goes back to proposed when changed: it was confirmed as it read before.
    store.db.findings.push({ ...finding, id: 'fnd_ai', author: undefined, proposedBy: 'Model', status: 'confirmed' });
    const theirs = await api.editFinding('fnd_ai', { severity: 'high' });
    expect(theirs.status).toBe('proposed');
    expect(
      audit
        .readAll()
        .filter((e) => e.action === 'finding.edit')
        .at(-1)?.detail,
    ).toMatchObject({
      findingId: 'fnd_ai',
      changed: { severity: { from: 'medium', to: 'high' } },
      status: 'proposed',
    });
    // Deleted: gone from the project, kept whole in the log.
    await api.deleteFinding('fnd_ai');
    expect(store.db.findings.some((f) => f.id === 'fnd_ai')).toBe(false);
    expect(audit.readAll().find((e) => e.action === 'finding.delete')?.detail).toMatchObject({
      findingId: 'fnd_ai',
      finding: { id: 'fnd_ai', severity: 'high' },
    });
  });
});
