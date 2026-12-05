// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Project, UnreadPassage } from '../../shared/types';
import type { Ctx } from './App';
import { UnreadPassages } from './UnreadPassages';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const passage = (over: Partial<UnreadPassage> = {}): UnreadPassage =>
  ({
    evidenceId: 'ev_1',
    name: 'Report.pdf',
    pages: '561-615',
    refusedBy: 'Qwen Token Plan',
    code: 'data_inspection_failed',
    chatId: 'chat_1',
    chatTitle: 'Chronology',
    readLater: { by: 'DeepSeek' },
    ...over,
  }) as UnreadPassage;

const calls: [string, unknown[]][] = [];

function show(gaps: UnreadPassage[]) {
  calls.length = 0;
  window.bridge = {
    invoke: async (name: string, ...args: unknown[]) => {
      calls.push([name, args]);
      if (name === 'unreadPassages') return { ok: true, value: gaps };
      if (name === 'backupReader') return { ok: true, value: 'model_ds' };
      if (name === 'listProviderModels')
        return { ok: true, value: [{ profileId: 'model_ds', models: ['deepseek-flash', 'deepseek-pro'] }] };
      if (name === 'createChat') return { ok: true, value: { id: 'chat_new' } };
      return { ok: true, value: null };
    },
    onAgentEvent: () => () => {},
    onStateChanged: () => () => {},
  } as unknown as typeof window.bridge;
  const ctx = {
    state: {
      settings: {
        visionModels: {},
        modelProfiles: [
          {
            id: 'model_qw',
            name: 'Qwen Token Plan',
            model: 'qwen',
            baseUrl: 'https://qwen.example',
            hasKey: true,
            kind: 'openai-compatible',
          },
          {
            id: 'model_ds',
            name: 'DeepSeek',
            model: 'deepseek-flash',
            baseUrl: 'https://api.deepseek.com',
            hasKey: true,
            kind: 'openai-compatible',
          },
        ],
      },
    },
    notify: () => {},
  } as unknown as Ctx;
  return render(
    <UnreadPassages
      ctx={ctx}
      project={{ id: 'prj_1' } as Project}
      readOnly={false}
      openDocument={() => {}}
      openSession={() => {}}
    />,
  );
}

describe('the note on passages a provider refused', () => {
  it('can be put away once all were read, stays away, and comes back for a new refusal', async () => {
    const first = show([passage()]);
    expect(await screen.findByText(/has been read since/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByLabelText('Pages not read')).toBeNull();
    first.unmount();

    // Opened again with nothing new: still away.
    const again = show([passage()]);
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByLabelText('Pages not read')).toBeNull();
    again.unmount();

    // A provider refused another passage, not read yet: the note is back, and cannot be put away while it stands.
    show([
      passage(),
      passage({ evidenceId: 'ev_2', name: 'Log.pdf', pages: '3', chatId: 'chat_2', readLater: undefined }),
    ]);
    expect(await screen.findByText(/Not read: 1 page/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull();
  });

  it("reads unread passages with any of another provider's models, never the one that refused them", async () => {
    show([passage({ readLater: undefined })]);
    const choice = await screen.findByRole('button', { name: /^Model to read them with/ });
    fireEvent.click(choice);
    const options = (await screen.findAllByRole('option')).map((o) => o.textContent ?? '');
    expect(options.some((o) => o.includes('deepseek-pro'))).toBe(true);
    expect(options.some((o) => o.includes('qwen'))).toBe(false);
    fireEvent.click(screen.getAllByRole('option').find((o) => o.textContent?.includes('deepseek-pro'))!);
    fireEvent.click(screen.getByRole('button', { name: 'Read these with DeepSeek' }));
    await new Promise((r) => setTimeout(r, 20));
    expect(calls.find(([n]) => n === 'createChat')?.[1]).toEqual(['prj_1', 'model_ds', 'deepseek-pro']);
  });
});
