// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Ctx } from './App';
import { Composer } from './ChatComposer';
import { WorkspaceProviderSetup } from './WorkspaceProvider';

afterEach(cleanup);

const setup = {
  name: 'Firm DeepSeek',
  kind: 'openai-compatible',
  model: 'deepseek-v4.1-pro',
  baseUrl: 'https://api.deepseek.com/v1',
  dataPolicy: '',
  hasKey: true,
  modelList: { mode: 'removed', models: ['deepseek-v3'] },
  modelAliases: { 'deepseek-v4.1-flash-1017': 'DeepSeek (fast)' },
};

function settings() {
  const saved: unknown[][] = [];
  window.bridge = {
    invoke: async (method: string, ...args: unknown[]) => {
      if (method === 'saveWorkspaceProvider') saved.push(args);
      return { ok: true as const, value: undefined };
    },
    onAgentEvent: () => () => {},
    onStateChanged: () => () => {},
  };
  const ctx = {
    state: {
      workspace: { currentMemberId: 'mem_1', members: [{ id: 'mem_1', name: 'Olive Owner', role: 'owner' }] },
      workspaceProvider: { available: true, setup },
    },
    act: async (work: () => Promise<unknown>) => {
      await work();
      return true;
    },
  } as unknown as Ctx;
  render(<WorkspaceProviderSetup ctx={ctx} />);
  return saved;
}

describe("the workspace setup's model list and names", () => {
  it('are shown with the setup, and saved as the owner leaves them', async () => {
    const saved = settings();
    expect(screen.getByText(/except the removed models/).textContent).toContain('deepseek-v3');
    expect(screen.getByText(/Shown as/).textContent).toContain('DeepSeek (fast) (deepseek-v4.1-flash-1017)');

    fireEvent.click(screen.getByText('Change'));
    const list = screen.getByLabelText(/^Removed models/) as HTMLTextAreaElement;
    expect(list.value).toBe('deepseek-v3');
    fireEvent.change(list, { target: { value: 'deepseek-v3\n deepseek-v2 \n' } });
    fireEvent.click(screen.getByText('Add a name'));
    fireEvent.change(screen.getByLabelText('Model id 2'), { target: { value: 'deepseek-v4.1-pro' } });
    fireEvent.change(screen.getByLabelText('Name shown for model 2'), { target: { value: 'DeepSeek (careful)' } });
    fireEvent.click(screen.getByText('Save for the workspace'));

    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0][0]).toMatchObject({
      model: 'deepseek-v4.1-pro',
      modelList: { mode: 'removed', models: ['deepseek-v3', 'deepseek-v2'] },
      modelAliases: { 'deepseek-v4.1-flash-1017': 'DeepSeek (fast)', 'deepseek-v4.1-pro': 'DeepSeek (careful)' },
    });
  });
});

describe('a model given a name', () => {
  it('is listed under it in the model menu, and found by its id too', () => {
    render(
      <Composer
        value=""
        placeholder="Ask…"
        running={false}
        profiles={[{ id: 'workspace', ...setup }] as never}
        profileId="workspace"
        modelId="deepseek-v4.1-flash-1017"
        offered={[{ profileId: 'workspace', models: ['deepseek-v4.1-pro', 'deepseek-v4.1-flash-1017'] }]}
        attached={[]}
        onChange={() => {}}
        onSend={() => {}}
        onStop={() => {}}
        onProfile={() => {}}
        onAttach={() => {}}
        onDetach={() => {}}
        openSettings={() => {}}
        thinking="high"
        onThinking={() => {}}
      />,
    );
    const button = screen.getByText('DeepSeek (fast)');
    fireEvent.click(button);
    const options = () => screen.getAllByRole('option').map((o) => o.textContent);
    expect(options().some((t) => t?.includes('DeepSeek (fast)'))).toBe(true);
    expect(options().some((t) => t?.includes('deepseek-v4.1-flash-1017'))).toBe(false);
    fireEvent.change(screen.getByLabelText('Find model'), { target: { value: 'flash-1017' } });
    expect(options()).toHaveLength(1);
    expect(options()[0]).toContain('DeepSeek (fast)');
  });
});
