import { describe, expect, it } from 'vitest';
import { systemPrompt } from '../src/main/agent/loop';
import fs from 'node:fs';
import path from 'node:path';
import { plainTools, TOOL_LABEL, TOOL_PLAIN } from '../src/shared/toolLabels';
import type { Project } from '../src/shared/types';

const project: Project = {
  id: 'proj_1',
  name: 'SFFA',
  description: '',
  createdAt: '',
  createdBy: 'm',
  memberIds: [],
  sources: [],
};

describe('how the assistant talks to the reviewer', () => {
  it('shows a tool name that slips through as what the app calls it', () => {
    expect(plainTools('Same list, plus label_files authored dates.')).toBe(
      'Same list, plus file labels authored dates.',
    );
    expect(plainTools('Also `highlight_passage` on each page, then freeze_document().')).toBe(
      'Also highlights on each page, then a frozen copy.',
    );
    // Ordinary words that merely contain a tool name are left alone.
    expect(plainTools('relabel_files_now and the label files')).toBe('relabel_files_now and the label files');
  });

  it('has a plain name and an on-screen label for every tool', () => {
    // Each tool is declared by a call to defineTool, its name first.
    const dir = path.join(__dirname, '../src/main/agent/tools');
    const source = fs
      .readdirSync(dir)
      .map((file) => fs.readFileSync(path.join(dir, file), 'utf8'))
      .join('\n');
    const names = [...source.matchAll(/defineTool\(\s*'([a-z_]+)',/g)].map((m) => m[1]);
    expect(names.length).toBeGreaterThan(15);
    for (const name of names) {
      expect(TOOL_PLAIN[name], name).toBeTruthy();
      expect(TOOL_LABEL[name], name).toBeTruthy();
    }
  });

  it('is told to name actions plainly and to write briefly, without dashes or stock phrases', () => {
    const prompt = systemPrompt(project);
    expect(prompt).toContain('"file labels" for label_files');
    expect(prompt).toContain("never a tool's name");
    expect(prompt).toContain('Be brief and dry.');
    expect(prompt).toContain('Do not use em dashes or en dashes');
    expect(prompt).toContain('Do not group things in threes');
    expect(prompt).not.toMatch(/[—–]/);
  });
});
