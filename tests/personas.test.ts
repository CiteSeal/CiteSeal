import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { systemPrompt } from '../src/main/agent/loop';
import { createApi } from '../src/main/api';
import { AuditLog } from '../src/main/audit';
import { EvidenceStore } from '../src/main/evidence';
import { MemorySecretStore } from '../src/main/secrets';
import { Store } from '../src/main/store';
import { FIELDS, reviewerBrief } from '../src/shared/personas';
import type { Project } from '../src/shared/types';
import { tempDir } from './helpers';

const project: Project = {
  id: 'proj_1',
  name: 'Lab file 22-0413',
  description: 'Defense review',
  createdAt: '',
  createdBy: 'm',
  memberIds: [],
  sources: [],
};

describe("the reviewer's field", () => {
  it('tells the assistant how that field reviews and what to leave aside, without their name or organization', () => {
    const prompt = systemPrompt(project, {
      company: 'Northwind Forensics',
      field: 'dna',
      uses: ['interpretation', 'peer'],
      purpose: 'Defense reviews of state lab files',
    });
    expect(prompt).toContain('About the reviewer:');
    expect(prompt).toContain(
      'The reviewer works in DNA and forensic biology (DNA analysts, forensic biologists, technical and defense reviewers).',
    );
    expect(prompt).toContain(
      'check interpretation and statistics; technical, peer or defense review of another analysis',
    );
    expect(prompt).toContain('Defense reviews of state lab files');
    expect(prompt).toMatch(/Look first at items and samples.*likelihood ratios/);
    expect(prompt).toMatch(
      /Do not analyze, summarize, label or record findings about aspects of the material that do not, such as matters of the case/,
    );
    expect(prompt).toContain('mention it in one line');
    expect(prompt).not.toContain('Northwind');
    // It comes before the project, after the general standards.
    expect(prompt.indexOf('About the reviewer:')).toBeLessThan(prompt.indexOf('Project: Lab file 22-0413'));
  });

  it('adds nothing when no field was chosen, and uses their own words for another field', () => {
    expect(systemPrompt(project)).not.toContain('About the reviewer');
    // A greeting is answered, not taken as the start of a review.
    expect(systemPrompt(project)).toMatch(/greeting, thanks, small talk.*no tools/);
    expect(systemPrompt(project, { company: 'Acme' })).not.toContain('About the reviewer');
    const other = reviewerBrief({ field: 'other', fieldOther: 'Fire investigation', uses: ['report'] });
    expect(other).toContain('works in Fire investigation.');
    expect(other).toContain('prepare or check a report');
    expect(other).toContain('as they have described it');
  });

  it('gives every field uses, and every named field a focus and what to set aside', () => {
    for (const f of FIELDS) {
      expect(f.uses.length).toBeGreaterThan(0);
      if (f.id !== 'other') expect([f.focus.length > 40, f.setAside.length > 20]).toEqual([true, true]);
    }
  });

  it('is saved on this computer, keeping only uses that belong to the field, and recorded in the log', async () => {
    const dir = tempDir();
    const store = new Store(dir);
    const audit = new AuditLog(path.join(dir, 'audit.jsonl'));
    const api = createApi({
      store,
      audit,
      secrets: new MemorySecretStore(),
      evidence: new EvidenceStore(dir, store, audit),
      openUrl: async () => {},
      emit: () => {},
      chooseSavePath: async () => null,
    });
    await api.setReviewer({
      company: '  Northwind  ',
      field: 'audit',
      fieldOther: 'ignored',
      uses: ['fraud', 'autopsy'],
      purpose: 'Vendor fraud',
    });
    expect((await api.getState()).settings.reviewer).toEqual({
      company: 'Northwind',
      field: 'audit',
      uses: ['fraud'],
      purpose: 'Vendor fraud',
    });
    const entry = audit.readAll().find((e) => e.action === 'settings.reviewer')!;
    expect(entry.detail).toMatchObject({ field: 'audit', uses: ['fraud'] });
    expect(JSON.stringify(entry)).not.toContain('Vendor fraud');
  });
});
