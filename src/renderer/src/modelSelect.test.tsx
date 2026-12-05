// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { AppState, ModelPick } from '../../shared/types';
import { visionKey } from '../../shared/vision';
import { lettersIn, ModelSelect } from './ModelChoice';

afterEach(cleanup);

const settings = {
  modelProfiles: [
    { id: 'q', name: 'Qwen Token Plan', kind: 'openai-compatible', model: 'qwen3.8-flash', hasKey: true },
    { id: 'd', name: 'DeepSeek', kind: 'openai-compatible', model: 'deepseek-flash', hasKey: true },
  ],
  visionModels: {},
} as unknown as AppState['settings'];
const offered = [
  { profileId: 'q', models: ['qwen3.8-flash', 'deepseek-v4.1-flash-1017', 'glm-5.4', 'qwen4-max'] },
  { profileId: 'd', models: ['deepseek-flash', 'deepseek-v4-pro'] },
];

function Picker({ start = null as ModelPick | null }) {
  const [value, setValue] = useState<ModelPick | null>(start);
  return (
    <>
      <ModelSelect
        settings={settings}
        offered={offered}
        from="ocr"
        value={value}
        none="None"
        label="Backup model"
        onChange={setValue}
      />
      <output>{value ? `${value.profileId}/${value.model}` : 'none'}</output>
    </>
  );
}

describe('finding a model by its letters', () => {
  it('finds the letters in order anywhere in the name, and ranks letters next to each other higher', () => {
    expect(lettersIn('v41f', 'deepseek-v4.1-flash-1017')?.at).toEqual([9, 10, 12, 14]);
    expect(lettersIn('v41f', 'qwen3.8-flash')).toBeNull();
    expect(lettersIn('max', 'qwen4-max')!.score).toBeGreaterThan(lettersIn('max', 'm-a-x')!.score);
  });

  it('opens on a typed letter, lists every provider with its models, and Enter chooses the best match', async () => {
    render(<Picker />);
    const trigger = screen.getByRole('button', { name: /Backup model/ });
    fireEvent.keyDown(trigger, { key: 'g' });
    const box = screen.getByRole('combobox', { name: 'Find backup model' }) as HTMLInputElement;
    expect(box.value).toBe('g');
    fireEvent.change(box, { target: { value: 'v4p' } });
    // Only DeepSeek's deepseek-v4-pro has v, 4 and p in that order.
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['deepseek-v4-pro']);
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(screen.getByText('d/deepseek-v4-pro')).toBeTruthy();
    expect(screen.queryByRole('listbox')).toBeNull();
    await act(async () => {});
  });

  it('moves with the arrow keys from the current choice, keeps None, and Escape closes the list only', () => {
    render(<Picker start={{ profileId: 'q', model: 'glm-5.4' }} />);
    fireEvent.click(screen.getByRole('button', { name: /Backup model/ }));
    const box = screen.getByRole('combobox');
    const active = () => document.getElementById(box.getAttribute('aria-activedescendant')!)?.textContent;
    expect(active()).toContain('glm-5.4');
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(active()).toContain('qwen4-max');
    expect(screen.getAllByRole('option')[0].textContent).toBe('None');
    // Each provider heads its models with how many it has.
    expect(screen.getByRole('group', { name: 'Qwen Token Plan' }).querySelector('.ms-count')?.textContent).toBe('4');
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.getByText('q/glm-5.4')).toBeTruthy();
  });

  it('for pictures, says when the models found are known not to read them, rather than finding nothing', () => {
    const blind = {
      ...settings,
      visionModels: { [visionKey({ kind: 'openai-compatible', model: 'qwen4-max' } as never)]: false },
    };
    render(
      <ModelSelect
        settings={blind as never}
        offered={offered}
        from="pictures"
        value={null}
        label="Model for pictures"
        onChange={() => {}}
      />,
    );
    fireEvent.keyDown(screen.getByRole('button', { name: /Model for pictures/ }), { key: 'm' });
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'max' } });
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(screen.getByText('The model with “max” does not read pictures.')).toBeTruthy();
  });
});
