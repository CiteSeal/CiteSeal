// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Composer } from './ChatComposer';

afterEach(cleanup);

const qwen = {
  id: 'model_qwen',
  name: 'Qwen Token Plan',
  kind: 'openai-compatible',
  model: 'qwen3-max',
  baseUrl: 'https://token-plan.maas.qwencloudapi.com/compatible-mode/v1',
  hasKey: true,
};
const local = {
  id: 'model_local',
  name: 'Ollama',
  kind: 'openai-compatible',
  model: 'qwen3',
  baseUrl: 'http://localhost:11434/v1',
};

const box = (over: Record<string, unknown> = {}) =>
  render(
    <Composer
      value=""
      placeholder="Ask…"
      running={false}
      profiles={[qwen, local] as never}
      profileId="model_qwen"
      modelId="qwen3-max"
      offered={[]}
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
      {...over}
    />,
  );

describe('a model whose provider screens what it is sent', () => {
  it('is pointed out before a session starts when it refused text in the project, and another can be chosen', () => {
    box({ starting: true, refusals: { model_qwen: 14 } });
    expect(screen.getByRole('note').textContent).toContain(
      'Qwen Token Plan refused text 14 times in this project. Its provider screens what it is sent; another model may read more.',
    );
    fireEvent.click(screen.getByText('Choose another model'));
    // Every provider's models open, each provider headed by what is known about it.
    const qwenGroup = screen.getByRole('group', { name: 'Qwen Token Plan' });
    expect(qwenGroup.textContent).toContain('public · screens content · refused text 14 times in this project');
    const local = screen.getByRole('group', { name: 'Ollama' });
    expect(local.textContent).toContain('private');
    expect(local.textContent).not.toMatch(/private · screens/);
  });

  it('is not pointed out in a session already under way', () => {
    box({ refusals: { model_qwen: 14 } });
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('is pointed out before it has refused anything, with a backup reader to choose', () => {
    const chosen: (string | null)[] = [];
    box({ starting: true, refusals: {}, onBackup: (id: string | null) => chosen.push(id) });
    expect(screen.getByRole('note').textContent).toContain('provider screens what it is sent and may refuse pages');
    fireEvent.click(screen.getByRole('button', { name: /read what it refuses$/ }));
    expect(chosen).toEqual(['model_local']);
  });

  it('opens on a search of every provider’s models, the one in use chosen, with how hard it thinks under them', () => {
    const picks: string[] = [];
    box({ refusals: { model_qwen: 1 }, onProfile: (id: string, model: string) => picks.push(`${id}/${model}`) });
    fireEvent.click(screen.getByText('qwen3-max'));
    expect(screen.getByText('public · screens content · refused text 1 time in this project')).toBeTruthy();
    expect(screen.getByRole('option', { selected: true }).textContent).toContain('qwen3-max');
    expect(screen.getByRole('slider', { name: 'How hard the model thinks' })).toBeTruthy();
    // A few letters find a model of another provider, and Enter chooses it.
    const find = screen.getByRole('combobox', { name: 'Find model' });
    fireEvent.change(find, { target: { value: 'lla' } });
    fireEvent.keyDown(find, { key: 'Enter' });
    expect(picks).toHaveLength(1);
    expect(picks[0]).toMatch(/^model_local\//);
  });
});
